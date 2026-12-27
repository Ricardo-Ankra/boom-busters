import {
  approvedTalkingPointSet,
  deleteShorts,
  getProject,
  isAssembledShort,
  latestTalkingPointSet,
  latestTimeline,
  listShorts,
  setProjectStage,
  shortForPoint,
} from '@boom-busters/db'
import {
  parseEventData,
  PointScriptRecordSchema,
  serialiseError,
  TimelineSchema,
} from '@boom-busters/schemas'
import { segmentInMaster } from '@boom-busters/timeline'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { recordRepairs } from '@/lib/notices'
import { inngest } from '../client'
import { events } from '../events'
import { markStageFailed } from '../lib/gates'

/**
 * shorts-runner: `project/master.ready` hands the Shorts stage to talking
 * points (playbook Shorts design 3.1 and 3.5). With no approved set it asks
 * the talking-points runner for a proposal, and that runner parks the stage
 * at `points`. With an approved set, a project already at `review` whose points
 * without a Short all have their scripts requests one build for each. Otherwise
 * (study Shorts design) it requests a script per point that has none and leaves
 * the stage at `scripts`, so no voice is bought until the owner has read them. A newer set
 * waiting at `points` is left for the owner, and nothing is sent.
 *
 * Re-entry (the master re-rendered, `master.ready` fired again): an approved
 * set means the stage never pauses at `points` again, a built Short is kept
 * exactly as curated and never re-bought, and only points with no Short are
 * built. Legacy `excerpt` and `teaser` rows are left as they are; the one
 * thing done to them is decision 300's clean-up of excerpts cut from an
 * earlier script, which can never render against the rebuilt master.
 */

const FUNCTION_ID = 'shorts-runner'

/** A script that is stored and finished, so no run has anything left to do for it. */
function hasScript(row: { pointScript: unknown } | undefined, pointId: string): boolean {
  const script = PointScriptRecordSchema.safeParse(row?.pointScript)
  return script.success && script.data.pointId === pointId && !script.data.drafting
}

type Plan =
  | { approved: false; replaced: number }
  | {
      approved: true
      replaced: number
      total: number
      toBuild: string[]
      /** Absent when the run goes on to its builds. */
      next?: 'points' | 'scripts'
      /** The points whose scripts are still to be written; only with `next: 'scripts'`. */
      toWrite?: string[]
    }

export const shortsRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Shorts',
    retries: 4,
    // One live run per project: a duplicate trigger cancels the run it
    // duplicates rather than stacking beside it (decision 233, amended).
    singleton: { key: 'event.data.projectId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      await markStageFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        serialiseError(event.data.error),
      )
    },
    triggers: [events.projectMasterReady],
  },
  async ({ event, step }) => {
    const { projectId } = parseEventData('project/master.ready', event.data)

    const plan = await step.run('plan-shorts-stage', async (): Promise<Plan> => {
      const project = await getProject(db, projectId)
      if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)

      await setProjectStage(db, projectId, { stage: 'shorts', stageStatus: 'running' })

      // Decision 300: an excerpt cut from an earlier script points at
      // narration the rebuilt master no longer has and can never render.
      const timelineRow = await latestTimeline(db, projectId)
      const master = timelineRow ? TimelineSchema.safeParse(timelineRow.json) : null
      let replaced = 0
      if (master?.success) {
        const stale = (await listShorts(db, projectId)).filter(
          (row) => row.kind === 'excerpt' && !segmentInMaster(master.data, row.segmentRef),
        )
        await deleteShorts(
          db,
          stale.map((row) => row.id),
        )
        replaced = stale.length
      }

      const approved = await approvedTalkingPointSet(db, projectId)
      if (!approved) return { approved: false as const, replaced }

      const toBuild: string[] = []
      const toWrite: string[] = []
      for (const point of approved.points) {
        // A draft row (build cut off after its script or voice) is not a Short yet.
        const row = await shortForPoint(db, projectId, point.id)
        if (row && isAssembledShort(row)) continue
        toBuild.push(point.id)
        if (!hasScript(row, point.id)) toWrite.push(point.id)
      }
      const found = { approved: true as const, replaced, total: approved.points.length }

      // `next` is absent from a result replayed from before there were script
      // screens: that run goes on to its builds, as it would have.
      if (project.shortsPhase === 'points') {
        const latest = await latestTalkingPointSet(db, projectId)
        if (latest && latest.version > approved.version) {
          await setProjectStage(db, projectId, { stageStatus: 'awaiting_review' })
          return { ...found, toBuild, next: 'points' as const }
        }
      }
      // At review a build goes on only for a point whose script is stored.
      // The build runner would write a missing one, read it cold and buy its
      // voice and pictures at once, so words nobody read would be paid for:
      // such a set goes back to the scripts screen, as at any other phase.
      if (toBuild.length === 0 || (project.shortsPhase === 'review' && toWrite.length === 0)) {
        return { ...found, toBuild }
      }

      // The phase is set before any request goes out, so the run that finishes
      // last finds the stage it is to settle.
      await setProjectStage(db, projectId, {
        stageStatus: toWrite.length > 0 ? 'running' : 'awaiting_review',
        shortsPhase: 'scripts',
      })
      // A skip left from an earlier try would count the point as settled while
      // it is being written again.
      for (const pointId of toWrite) {
        await recordRepairs({ projectId, subject: 'short', subjectId: pointId }, [])
      }
      return { ...found, toBuild, toWrite, next: 'scripts' as const }
    })

    if (!plan.approved) {
      // The talking-points runner proposes and parks the stage at `points`.
      await step.sendEvent('request-talking-points', [
        events.shortsPointsRequested.create({ projectId, mode: 'all', note: null }),
      ])
      return { projectId, outcome: 'points-requested' as const, replaced: plan.replaced }
    }

    if (plan.next === 'points') {
      return { projectId, outcome: 'points-waiting' as const, replaced: plan.replaced }
    }
    if (plan.next === 'scripts') {
      const toWrite = plan.toWrite ?? []
      if (toWrite.length > 0) {
        await step.sendEvent(
          'request-point-scripts',
          toWrite.map((pointId) =>
            events.shortsPointScriptRequested.create({ projectId, pointId }),
          ),
        )
      }
      return {
        projectId,
        outcome: toWrite.length > 0 ? ('scripts-requested' as const) : ('scripts-waiting' as const),
        requested: toWrite.length,
        replaced: plan.replaced,
      }
    }

    if (plan.toBuild.length > 0) {
      await step.sendEvent(
        'request-point-builds',
        plan.toBuild.map((pointId) =>
          events.shortsPointBuildRequested.create({ projectId, pointId }),
        ),
      )
    }

    await step.run('shorts-ready', () =>
      setProjectStage(db, projectId, {
        stage: 'shorts',
        stageStatus: 'awaiting_review',
        shortsPhase: 'review',
      }),
    )

    return {
      projectId,
      outcome:
        plan.toBuild.length > 0 ? ('builds-requested' as const) : ('reused-existing' as const),
      requested: plan.toBuild.length,
      kept: plan.total - plan.toBuild.length,
      replaced: plan.replaced,
    }
  },
)
