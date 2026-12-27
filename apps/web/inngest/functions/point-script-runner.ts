import {
  approvedTalkingPointSet,
  claimShortsCheckpoint,
  getProject,
  isAssembledShort,
  listProjectNotices,
  shortForPoint,
} from '@boom-busters/db'
import { noticesFor, parseEventData, PointScriptRecordSchema } from '@boom-busters/schemas'
import type { NoticeTarget, TalkingPoint } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { recordRepairs, recordSkip } from '@/lib/notices'
import { inngest } from '../client'
import { events } from '../events'
import {
  asBridgeStep,
  isPending,
  NO_ANSWER,
  untilAnswered,
  type StepRunner,
} from '../lib/bridge-jobs'
import { markStageFailed, type GateContext } from '../lib/gates'
import { savePointProgress, writeOrReusePointScript } from '../lib/point-build'
import type { PointWriteResult } from '../lib/point-build'
import { settleColdRead } from '../lib/point-cold-read'

/**
 * point-script-runner (study Shorts design): `shorts/point.script.requested`
 * writes one approved talking point's script, reads it cold and saves it on the
 * point's draft row. It buys no voice and no picture: the stage stops at
 * `scripts` so the owner reads the whole set first. One run per point, with the
 * build runner's concurrency, retries and cancel rules.
 *
 * The runs of a set finish in any order, several at once, so each one asks to
 * settle the stage after saving its own result (`settleScripts`). A script that
 * could not be written leaves a skip notice on its point and holds up nothing.
 */

const FUNCTION_ID = 'point-script-runner'

/**
 * Parks the Shorts stage for the owner once every approved point without an
 * assembled Short has a finished script or a recorded skip. Safe to call from
 * any number of runs: the move from (`scripts`, `running`) is one guarded
 * update, so only one of them makes it, and a stage that has failed, moved on
 * or already parked is left alone. Each caller saves before it calls, so the
 * last to save sees every result.
 */
export async function settleScripts(projectId: string): Promise<boolean> {
  const project = await getProject(db, projectId)
  if (project?.stage !== 'shorts' || project.shortsPhase !== 'scripts') return false
  const approved = await approvedTalkingPointSet(db, projectId)
  if (!approved) return false
  const open = await listProjectNotices(db, projectId)
  for (const point of approved.points) {
    const row = await shortForPoint(db, projectId, point.id)
    if (row && isAssembledShort(row)) continue
    const stopped = noticesFor(open, 'short', point.id).some(
      (notice) => notice.kind === 'skipped' || notice.kind === 'stopped',
    )
    if (stopped) continue
    const script = PointScriptRecordSchema.safeParse(row?.pointScript)
    // `drafting`: its run has saved the words and is still reading them cold.
    if (!script.success || script.data.pointId !== point.id || script.data.drafting) return false
  }
  return claimShortsCheckpoint(db, projectId, {
    from: { shortsPhase: 'scripts', stageStatus: 'running' },
    to: { shortsPhase: 'scripts', stageStatus: 'awaiting_review' },
  })
}

/**
 * Whether the scripts screen is still the stage's checkpoint. Once the owner has
 * approved, a run still in flight (after a budget stop) must not touch the
 * point's notices: clearing the skip approval wrote would leave the stage
 * waiting on a Short nobody builds.
 */
async function stillAtScripts(projectId: string): Promise<boolean> {
  return (await getProject(db, projectId))?.shortsPhase === 'scripts'
}

/**
 * Takes the `drafting` mark off the stored script: its words are now the ones to
 * read. False when the point has no script stored. `unfinished` says the run
 * stopped here, so a formatted script with no cold read on it was never read,
 * which the screen says as it does of a read that was skipped.
 */
async function markRead(
  projectId: string,
  pointId: string,
  { unfinished = false } = {},
): Promise<boolean> {
  const row = await shortForPoint(db, projectId, pointId)
  const stored = PointScriptRecordSchema.safeParse(row?.pointScript)
  if (!stored.success || stored.data.pointId !== pointId) return false
  if (!stored.data.drafting) return true
  const script = { ...stored.data }
  delete script.drafting
  if (unfinished && script.format && !script.coldRead) {
    script.coldRead = { state: 'skipped', open: [] }
  }
  await savePointProgress({ projectId, pointId, script })
  return true
}

type Loaded = { state: 'exists' } | { state: 'unknown' } | { state: 'write'; point: TalkingPoint }

export const pointScriptRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Point script',
    retries: 3,
    // As the build runner: two at a time, one per point, and never a singleton.
    concurrency: [{ limit: 2 }, { key: 'event.data.pointId', limit: 1 }],
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event, error }) => {
      const projectId = event.data.event.data['projectId']
      const pointId = event.data.event.data['pointId']
      if (typeof projectId !== 'string' || typeof pointId !== 'string') return
      if (!(await stillAtScripts(projectId))) return
      // `write-script` stores the whole script, so a run that failed after it
      // has one for the owner to read, and nothing was skipped.
      if (!(await markRead(projectId, pointId, { unfinished: true }))) {
        await recordSkip(
          { projectId, subject: 'short', subjectId: pointId },
          `The Short was skipped: writing its script stopped: ${error.message}`,
        )
      }
      await settleScripts(projectId).catch(() => false)
    },
    triggers: [events.shortsPointScriptRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, pointId } = parseEventData('shorts/point.script.requested', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }
    const target: NoticeTarget = { projectId, subject: 'short', subjectId: pointId }

    const loaded = await step.run('load-point', async (): Promise<Loaded> => {
      const project = await getProject(db, projectId)
      if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)
      const existing = await shortForPoint(db, projectId, pointId)
      if (existing && isAssembledShort(existing)) return { state: 'exists' }
      const point = (await approvedTalkingPointSet(db, projectId))?.points.find(
        (candidate) => candidate.id === pointId,
      )
      return point ? { state: 'write', point } : { state: 'unknown' }
    })

    if (loaded.state !== 'write') {
      // Nothing to write, but this may be the run the stage was waiting for.
      const ready = await step.run('settle-scripts', () => settleScripts(projectId))
      const outcome = loaded.state === 'exists' ? ('exists' as const) : ('unknown-point' as const)
      return { projectId, pointId, outcome, stageReady: ready }
    }
    const { point } = loaded

    const run: StepRunner = (id, fn) => step.run(id, fn) as never
    const writing = await untilAnswered(run, 'write-script', () =>
      asBridgeStep(`${runId}/write-script`, (job) =>
        writeOrReusePointScript(projectId, point, job, { drafting: true }),
      ),
    )
    const drafted: PointWriteResult = isPending(writing)
      ? { ok: false, skipped: `its script could not be written: ${NO_ANSWER}` }
      : (writing as PointWriteResult)
    if (!drafted.ok && 'gate' in drafted) {
      await step.run('script-over-budget', async () => {
        // A late run must not fail a stage the owner has already moved past.
        if (await stillAtScripts(projectId)) await markStageFailed(ctx, drafted.gate)
      })
      return { projectId, pointId, outcome: 'over-budget' as const }
    }
    if (!drafted.ok) {
      const reason = drafted.skipped
      const ready = await step.run('point-skipped', async () => {
        if (await stillAtScripts(projectId)) {
          await recordSkip(target, `The Short "${point.title}" was skipped: ${reason}`)
        }
        return settleScripts(projectId)
      })
      return { projectId, pointId, outcome: 'skipped' as const, reason, stageReady: ready }
    }

    const written = await settleColdRead(run, runId, { projectId, point, written: drafted })

    const ready = await step.run('script-ready', async () => {
      await markRead(projectId, pointId)
      // What the script's repairs trimmed, for the screen it is read on; the
      // build replaces it once the Short has a row of its own to carry it.
      if (await stillAtScripts(projectId)) await recordRepairs(target, written.repairs)
      return settleScripts(projectId)
    })

    return { projectId, pointId, outcome: 'written' as const, stageReady: ready }
  },
)
