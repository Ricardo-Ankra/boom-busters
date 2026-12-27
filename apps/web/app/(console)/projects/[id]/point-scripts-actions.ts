'use server'

import {
  claimShortsCheckpoint,
  getProject,
  listProjectNotices,
  replaceNotices,
} from '@boom-busters/db'
import type { StageStatus } from '@boom-busters/db'
import { noticesFor, UlidSchema } from '@boom-busters/schemas'
import type { NewNotice, NoticeTarget } from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { inngest } from '@/inngest/client'
import { events } from '@/inngest/events'
import { settleScripts } from '@/inngest/functions/point-script-runner'
import { db } from '@/lib/db'
import { pointScriptsModel, STOPPED_WRITING } from '@/lib/point-scripts-review'
import { shownScripts } from '@/lib/point-scripts-shown'

/**
 * The scripts screen's actions (study Shorts design): approve the set, which
 * starts the paid voice, pictures and build of every ready script, and write
 * one failed script again. Editing and rewriting a script are the point
 * studio's own actions.
 */

export interface ActionResult {
  ok: boolean
  error?: string
}

const NOT_WAITING = 'These scripts are not waiting for approval.'
const CHANGED = 'These scripts have changed. Read them again.'

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

/** The project while its scripts screen is open, or undefined. */
async function atScripts(projectId: string) {
  if (!UlidSchema.safeParse(projectId).success) return undefined
  const project = await getProject(db, projectId)
  return project?.stage === 'shorts' && project.shortsPhase === 'scripts' ? project : undefined
}

const isStop = (notice: NewNotice): boolean =>
  notice.kind === 'skipped' || notice.kind === 'stopped'

/** A point's open notices as they were, to be written back. */
type Before = [NoticeTarget, NewNotice[]]

/**
 * Rewrites the open notices of some points, noting in `before` what each held,
 * so a press that fails can put them back. `next` answers undefined to leave a
 * point alone.
 */
async function rewriteNotices(
  projectId: string,
  pointIds: readonly string[],
  next: (open: NewNotice[], pointId: string) => NewNotice[] | undefined,
  before: Before[],
): Promise<void> {
  const all = await listProjectNotices(db, projectId)
  for (const pointId of pointIds) {
    const target: NoticeTarget = { projectId, subject: 'short', subjectId: pointId }
    const open = noticesFor(all, 'short', pointId).map(({ kind, message }) => ({ kind, message }))
    const list = next(open, pointId)
    if (list === undefined) continue
    await replaceNotices(db, target, list)
    before.push([target, open])
  }
}

async function putBack(before: readonly Before[]): Promise<void> {
  for (const [target, open] of before) await replaceNotices(db, target, open)
}

export async function approvePointScripts(
  projectId: string,
  /** The scripts the owner had on screen, as `shownScripts` names them. */
  shown: string,
): Promise<ActionResult> {
  await requireOwner()
  const project = await atScripts(projectId)
  if (!project) return { ok: false, error: NOT_WAITING }
  if (project.stageStatus === 'running') {
    return {
      ok: false,
      error: 'A script is still being written. Approve once they have all appeared.',
    }
  }

  const { cards } = await pointScriptsModel(db, projectId)
  // A tab left open must not buy words, or a Short, that it never showed.
  if (shownScripts(cards) !== shown) return { ok: false, error: CHANGED }

  const ready = cards.filter((card) => card.state === 'ready')
  const scripts = { shortsPhase: 'scripts' as const, stageStatus: project.stageStatus }
  const after: StageStatus = ready.length > 0 ? 'running' : 'awaiting_review'
  const review = { shortsPhase: 'review' as const, stageStatus: after }
  // Won before anything is sent: a second press arriving together loses here.
  const won = await claimShortsCheckpoint(db, projectId, { from: scripts, to: review })
  if (!won) return { ok: false, error: 'These scripts are already being approved.' }

  const before: Before[] = []
  try {
    // The stage is finished once each point has a Short or a skip. So a skip
    // left from an earlier try must not stand on a script about to be built,
    // and a point with no script must have one.
    await rewriteNotices(
      projectId,
      cards.map((card) => card.pointId),
      (open, pointId) => {
        const card = cards.find((candidate) => candidate.pointId === pointId)!
        const stopped = open.some(isStop)
        if (card.state === 'ready') {
          return stopped ? open.filter((notice) => !isStop(notice)) : undefined
        }
        const message = `The Short "${card.title}" was skipped: ${card.failure}`
        return stopped ? undefined : [...open, { kind: 'skipped', message }]
      },
      before,
    )
    if (ready.length > 0) {
      await inngest.send(
        ready.map((card) =>
          events.shortsPointBuildRequested.create({ projectId, pointId: card.pointId }),
        ),
      )
    }
  } catch (error) {
    console.error('[point scripts] could not send the build requests', error)
    await putBack(before)
    await claimShortsCheckpoint(db, projectId, { from: review, to: scripts })
    return { ok: false, error: 'Could not reach Inngest to start building the Shorts.' }
  }
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

export async function writePointScriptAgain(
  projectId: string,
  pointId: string,
): Promise<ActionResult> {
  await requireOwner()
  const project = await atScripts(projectId)
  if (!project || !UlidSchema.safeParse(pointId).success) {
    return { ok: false, error: 'These scripts are not open for changes.' }
  }
  const { cards } = await pointScriptsModel(db, projectId)
  const card = cards.find((candidate) => candidate.pointId === pointId)
  if (card?.state !== 'failed') {
    return {
      ok: false,
      error:
        card?.state === 'writing'
          ? 'That script is already being written.'
          : 'That script is already written.',
    }
  }

  const setRunning = (from: StageStatus) =>
    claimShortsCheckpoint(db, projectId, {
      from: { shortsPhase: 'scripts', stageStatus: from },
      to: { shortsPhase: 'scripts', stageStatus: 'running' },
    })
  const before: Before[] = []
  let moved = false
  try {
    // Cleared first: a skip still on file would count the point as settled
    // while its script is being written.
    await rewriteNotices(
      projectId,
      [pointId],
      (open) => (open.some(isStop) ? open.filter((notice) => !isStop(notice)) : undefined),
      before,
    )
    // Already running when other cards are still being written: nothing to move.
    if (project.stageStatus !== 'running') {
      // Nothing is writing the other failed cards. Without a reason on file
      // each would read as being written once the stage runs, and the stage
      // could never settle.
      await rewriteNotices(
        projectId,
        cards
          .filter((other) => other.state === 'failed' && other.pointId !== pointId)
          .map((other) => other.pointId),
        (open) =>
          open.some(isStop) ? undefined : [...open, { kind: 'skipped', message: STOPPED_WRITING }],
        before,
      )
      moved = await setRunning(project.stageStatus)
    }
    await inngest.send(events.shortsPointScriptRequested.create({ projectId, pointId }))
  } catch (error) {
    console.error('[point scripts] could not send the script request', error)
    await putBack(before)
    if (moved) {
      await claimShortsCheckpoint(db, projectId, {
        from: { shortsPhase: 'scripts', stageStatus: 'running' },
        to: { shortsPhase: 'scripts', stageStatus: project.stageStatus },
      })
    } else {
      // Other cards may still be writing, and they could not have parked the
      // stage while this point had no skip.
      await settleScripts(projectId)
    }
    return { ok: false, error: 'Could not reach Inngest to write the script again.' }
  }
  // Another card's run may have read this point's old skip just before it was
  // cleared, and parked the stage.
  await setRunning('awaiting_review')
  await settleScripts(projectId)
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}
