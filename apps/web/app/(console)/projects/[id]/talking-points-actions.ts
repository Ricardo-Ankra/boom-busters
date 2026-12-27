'use server'

import {
  approvedTalkingPointSet,
  approveTalkingPointSet,
  claimShortsCheckpoint,
  getProject,
  hasLiveRun,
  insertTalkingPointSet,
  latestTalkingPointSet,
  listShorts,
  pointShortsInTheWay,
  removeReplacedPointShorts,
  claimShortsReplan,
  setProjectStage,
  unstampTalkingPointSet,
} from '@boom-busters/db'
import type { ProjectSummary, StageStatus } from '@boom-busters/db'
import { shortRulesFor, talkingPointSetFormat, UlidSchema } from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { events } from '@/inngest/events'
import { inngest } from '@/inngest/client'
import { db } from '@/lib/db'
import { recordRepairs } from '@/lib/notices'
import { inTheWayWords, TALKING_POINTS_RUNNER } from '@/lib/talking-points-review'

/**
 * The Talking points screen's actions (playbook Shorts design 3.3): approve a
 * set, ask for the whole set or one point to be redone, add a point, remove
 * one. Only the first four spend; a removal writes a new version directly.
 * Plan these Shorts again proposes a fresh set for a film that has its Shorts,
 * and they are removed only when that set is approved.
 *
 * The runner queues per project instead of cancelling, so a second request
 * would be a second paid call. Every action that would send one therefore
 * refuses first while a `talking-points-runner` run is live.
 */

export interface ActionResult {
  ok: boolean
  error?: string
}

const ALREADY_REDOING = 'Talking points are already being redone.'
const INNGEST_UNREACHABLE = 'Could not reach Inngest to redo the talking points.'
const RUN_ON_SHORTS = 'A run is still working on these Shorts. Try again once it has finished.'

/** The runs that write to a point Short, so none may be removed under them. */
const SHORT_RUNNERS = ['point-short-runner', 'point-studio-runner', 'short-render-runner']
/** And those that are still choosing or writing the set. */
const REPLAN_BLOCKERS = [TALKING_POINTS_RUNNER, 'point-script-runner', ...SHORT_RUNNERS]

/**
 * The statuses at which the talking points are the owner's to act on. A failed
 * or stopped proposal leaves the previous set on screen, and its buttons work.
 */
const PARKED: readonly StageStatus[] = ['awaiting_review', 'failed', 'cancelled']

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

function refresh(projectId: string): void {
  revalidatePath(`/projects/${projectId}`)
}

/** The note as the runner takes it: trimmed, and null when nothing was written. */
function noteOf(note: string): string | null {
  const trimmed = note.trim()
  return trimmed === '' ? null : trimmed
}

async function runnerIsLive(projectId: string): Promise<boolean> {
  return hasLiveRun(db, projectId, { functionName: TALKING_POINTS_RUNNER })
}

async function anyLive(projectId: string, functions: readonly string[]): Promise<boolean> {
  const live = await Promise.all(
    functions.map((functionName) => hasLiveRun(db, projectId, { functionName })),
  )
  return live.includes(true)
}

async function hasPointShorts(projectId: string): Promise<boolean> {
  return (await listShorts(db, projectId)).some((short) => short.kind === 'point')
}

/**
 * Move a parked talking-points stage on, by compare-and-set: of two presses one
 * wins. Answers how to put it back exactly as it was, or null when lost.
 */
async function claimPoints(
  project: ProjectSummary,
  to: { shortsPhase: 'points' | 'scripts' | 'review'; stageStatus: StageStatus },
): Promise<(() => Promise<boolean>) | null> {
  if (!PARKED.includes(project.stageStatus)) return null
  const from = { shortsPhase: 'points' as const, stageStatus: project.stageStatus }
  const won = await claimShortsCheckpoint(db, project.id, { from, to })
  return won ? () => claimShortsCheckpoint(db, project.id, { from: to, to: from }) : null
}

/** Remove the replaced Shorts; answers why they are all still there, or null. */
async function removeReplaced(projectId: string, keep: readonly string[]): Promise<string | null> {
  try {
    const [held] = (await removeReplacedPointShorts(db, projectId, keep)).inTheWay
    return held === undefined ? null : `"${held}" is now waiting to upload, scheduled or on YouTube`
  } catch (error) {
    console.error('[talking-points] could not remove the replaced Shorts', error)
    return 'the database did not answer'
  }
}

export async function approveTalkingPoints(
  projectId: string,
  version: number,
): Promise<ActionResult> {
  await requireOwner()
  if (!UlidSchema.safeParse(projectId).success) return { ok: false, error: 'Unknown project' }
  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  if (project.stage !== 'shorts' || project.shortsPhase !== 'points') {
    return { ok: false, error: 'These talking points are not waiting for approval.' }
  }
  if (project.stageStatus === 'running' || (await runnerIsLive(projectId))) {
    return {
      ok: false,
      error: 'Talking points are being redone. Approve once the new set appears.',
    }
  }

  // Approving a set the Shorts were not built from removes them, so what is in
  // the way is asked before anything is stamped or sent.
  const offered = await latestTalkingPointSet(db, projectId)
  // True when built point Shorts stand outside this set: only then is there
  // anything to remove.
  let replacing = false
  if (offered?.version === version) {
    // Already approved, with Shorts built from it: there is nothing to approve,
    // and taking a failed send back would strip the approval they stand on.
    if (offered.approvedAt && (await hasPointShorts(projectId))) {
      return {
        ok: false,
        error:
          'These are the talking points of the current Shorts. Keep the current Shorts instead.',
      }
    }
    const keep = offered.points.map((point) => point.id)
    const [held] = await pointShortsInTheWay(db, projectId, keep)
    if (held) {
      return {
        ok: false,
        error:
          `${inTheWayWords(held)}, so the current Shorts cannot be removed. ` +
          'Keep the current Shorts instead.',
      }
    }
    replacing = (await listShorts(db, projectId)).some(
      (short) => short.kind === 'point' && !(short.pointId && keep.includes(short.pointId)),
    )
    if (replacing && (await anyLive(projectId, SHORT_RUNNERS))) {
      return { ok: false, error: RUN_ON_SHORTS }
    }
  }

  // Win the points to scripts transition before anything is stamped or sent:
  // a second approval arriving together loses here and sends nothing.
  const backToPoints = await claimPoints(project, {
    shortsPhase: 'scripts',
    stageStatus: 'running',
  })
  if (!backToPoints) {
    return { ok: false, error: 'These talking points are already being approved.' }
  }

  const outcome = await approveTalkingPointSet(db, projectId, version)
  if (outcome === 'stale') {
    await backToPoints()
    return {
      ok: false,
      error: 'A newer set of talking points exists. Review it before approving.',
    }
  }
  if (outcome === 'missing') {
    await backToPoints()
    return { ok: false, error: 'That set of talking points no longer exists.' }
  }

  // The version just stamped, not the latest: a removal racing this approval
  // may have written a newer one the owner never approved.
  const set = await approvedTalkingPointSet(db, projectId)
  const points = set?.points ?? []
  try {
    // A skip left from an earlier try would count the point as settled while
    // its script is being written.
    for (const point of points) {
      await recordRepairs({ projectId, subject: 'short', subjectId: point.id }, [])
    }
    // Scripts only: the owner reads them before any voice is bought.
    await inngest.send(
      points.map((point) =>
        events.shortsPointScriptRequested.create({ projectId, pointId: point.id }),
      ),
    )
  } catch (error) {
    console.error('[talking-points] could not send the script requests', error)
    // Back to where the owner can press Approve again, and the stamp taken
    // back: a later master.ready must not write a set that was never sent.
    await unstampTalkingPointSet(db, projectId, version)
    await backToPoints()
    return { ok: false, error: 'Could not reach Inngest to start writing the scripts.' }
  }

  // Last, so nothing is lost while the new set could still fail to start. If
  // the removal cannot run whole, the approval is taken back: the old Shorts
  // all stand and the new set waits to be approved. A run just requested that
  // has not loaded its point yet finds it unapproved and does nothing. One
  // that already has will still write its script, and pay for it, and keep it
  // as a draft the next approval of that point reuses. A draft is no Short: no
  // screen lists it or counts it.
  if (replacing) {
    const kept = await removeReplaced(
      projectId,
      points.map((point) => point.id),
    )
    if (kept) {
      try {
        await unstampTalkingPointSet(db, projectId, version)
        await backToPoints()
      } catch (error) {
        console.error('[talking-points] could not take the approval back', error)
        return {
          ok: false,
          error:
            'The current Shorts were not removed, and the approval may have gone through. ' +
            'Reload the page before you press anything else.',
        }
      }
      refresh(projectId)
      return {
        ok: false,
        error:
          `The current Shorts were not removed, because ${kept}. ` +
          'The new talking points are still here.',
      }
    }
  }
  refresh(projectId)
  return { ok: true }
}

type PointsRequest =
  | { mode: 'all'; note: string | null }
  | { mode: 'one'; pointId: string; note: string | null }
  | { mode: 'add'; note: string | null }

async function requestPoints(projectId: string, request: PointsRequest): Promise<ActionResult> {
  if (await runnerIsLive(projectId)) return { ok: false, error: ALREADY_REDOING }
  // The run mirror only shows a run seconds after `send`, so the guard that
  // closes the gap is this compare-and-set: one press wins `awaiting_review`
  // to `running`, and a second finds nothing to claim. The runner sets
  // `running` itself at its start and `awaiting_review` when it parks.
  const project = await getProject(db, projectId)
  const restore =
    project && (await claimPoints(project, { shortsPhase: 'points', stageStatus: 'running' }))
  if (!restore) return { ok: false, error: ALREADY_REDOING }
  try {
    await inngest.send(events.shortsPointsRequested.create({ projectId, ...request }))
  } catch (error) {
    console.error('[talking-points] could not send the request', error)
    await restore()
    return { ok: false, error: INNGEST_UNREACHABLE }
  }
  refresh(projectId)
  return { ok: true }
}

async function ownedProject(projectId: string) {
  if (!UlidSchema.safeParse(projectId).success) return undefined
  return getProject(db, projectId)
}

export async function redoTalkingPoints(projectId: string, note: string): Promise<ActionResult> {
  await requireOwner()
  if (!(await ownedProject(projectId))) return { ok: false, error: 'Unknown project' }
  return requestPoints(projectId, { mode: 'all', note: noteOf(note) })
}

export async function redoTalkingPoint(
  projectId: string,
  pointId: string,
  note: string,
): Promise<ActionResult> {
  await requireOwner()
  if (!(await ownedProject(projectId))) return { ok: false, error: 'Unknown project' }
  const latest = await latestTalkingPointSet(db, projectId)
  if (!latest?.points.some((point) => point.id === pointId)) {
    return { ok: false, error: 'That talking point is no longer in the set.' }
  }
  // The live-run refusal comes first inside `requestPoints`, so a redo and an
  // add pressed together cannot both pass this read and both be paid for.
  return requestPoints(projectId, { mode: 'one', pointId, note: noteOf(note) })
}

export async function addTalkingPoint(projectId: string, note: string): Promise<ActionResult> {
  await requireOwner()
  if (!(await ownedProject(projectId))) return { ok: false, error: 'Unknown project' }
  const latest = await latestTalkingPointSet(db, projectId)
  const { pointsMax } = shortRulesFor(talkingPointSetFormat(latest?.points ?? []))
  if (latest && latest.points.length >= pointsMax) {
    return {
      ok: false,
      error:
        `There are already ${latest.points.length} talking points, the most allowed. ` +
        'Remove one first.',
    }
  }
  return requestPoints(projectId, { mode: 'add', note: noteOf(note) })
}

export async function removeTalkingPoint(
  projectId: string,
  pointId: string,
): Promise<ActionResult> {
  await requireOwner()
  if (!(await ownedProject(projectId))) return { ok: false, error: 'Unknown project' }
  // A removal writes a version too, so it must not race the runner's.
  const project = await ownedProject(projectId)
  if (
    (await runnerIsLive(projectId)) ||
    (project?.shortsPhase === 'points' && project.stageStatus === 'running')
  ) {
    return { ok: false, error: ALREADY_REDOING }
  }
  // Once the set is approved the builds are under way for it: a newer version
  // here would be one the owner never approved.
  if (
    project?.stage !== 'shorts' ||
    project.shortsPhase !== 'points' ||
    !PARKED.includes(project.stageStatus)
  ) {
    return { ok: false, error: 'These talking points are not open for changes.' }
  }

  const latest = await latestTalkingPointSet(db, projectId)
  const removed = latest?.points.find((point) => point.id === pointId)
  if (!latest || !removed)
    return { ok: false, error: 'That talking point is no longer in the set.' }
  const { pointsMin } = shortRulesFor(talkingPointSetFormat(latest.points))
  if (latest.points.length <= pointsMin) {
    return {
      ok: false,
      error:
        `A set needs at least ${pointsMin} talking point${pointsMin === 1 ? '' : 's'}. ` +
        'Redo one instead of removing it.',
    }
  }

  // Keep the owner's order, closed up so it still reads 1, 2, 3.
  const kept = latest.points
    .filter((point) => point.id !== pointId)
    .sort((a, b) => a.order - b.order)
    .map((point, index) => ({ ...point, order: index + 1 }))
  await insertTalkingPointSet(db, {
    projectId,
    scriptVersion: latest.scriptVersion,
    points: kept,
    note: `Removed: ${removed.title}`,
  })
  refresh(projectId)
  return { ok: true }
}

/**
 * Propose a new set for a film that has its Shorts. The current ones stay, with
 * their publish records, until the new set is approved.
 */
export async function planShortsAgain(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const project = await ownedProject(projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  if (!(await hasPointShorts(projectId))) {
    return { ok: false, error: 'There are no Shorts to plan again.' }
  }
  const [held] = await pointShortsInTheWay(db, projectId)
  if (held) {
    return {
      ok: false,
      error: `${inTheWayWords(held)}, so these Shorts cannot be planned again.`,
    }
  }
  if (await anyLive(projectId, REPLAN_BLOCKERS)) return { ok: false, error: RUN_ON_SHORTS }
  if (!(await claimShortsReplan(db, projectId))) {
    return { ok: false, error: 'These Shorts cannot be planned again right now.' }
  }
  try {
    await inngest.send(
      events.shortsPointsRequested.create({ projectId, mode: 'all', note: null, fresh: true }),
    )
  } catch (error) {
    console.error('[talking-points] could not send the request', error)
    await setProjectStage(db, projectId, {
      stage: project.stage,
      stageStatus: project.stageStatus,
      shortsPhase: project.shortsPhase,
      cancelledAt: project.cancelledAt,
    })
    return { ok: false, error: 'Could not reach Inngest to propose new talking points.' }
  }
  refresh(projectId)
  revalidatePath('/c/[slug]', 'layout')
  return { ok: true }
}

/**
 * Leave the new set and go back to the Shorts as they are. The set stays in the
 * history, unapproved, and nothing the Shorts were built from changes.
 */
export async function keepCurrentShorts(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const project = await ownedProject(projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  if (project.stage !== 'shorts' || project.shortsPhase !== 'points') {
    return { ok: false, error: 'These talking points are not open for changes.' }
  }
  if (project.stageStatus === 'running' || (await runnerIsLive(projectId))) {
    return { ok: false, error: ALREADY_REDOING }
  }
  if (!(await approvedTalkingPointSet(db, projectId)) || !(await hasPointShorts(projectId))) {
    return { ok: false, error: 'There are no current Shorts to go back to.' }
  }
  const won = await claimPoints(project, {
    shortsPhase: 'review',
    stageStatus: 'awaiting_review',
  })
  if (!won) return { ok: false, error: ALREADY_REDOING }
  await setProjectStage(db, projectId, { stageStatus: 'awaiting_review', cancelledAt: null })
  // Why a proposal stopped is nothing to the Shorts being kept.
  await recordRepairs({ projectId, subject: 'points', subjectId: null }, [])
  refresh(projectId)
  revalidatePath('/c/[slug]', 'layout')
  return { ok: true }
}
