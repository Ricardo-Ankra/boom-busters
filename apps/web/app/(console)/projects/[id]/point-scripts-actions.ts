'use server'

import { claimShortsCheckpoint, getProject, listProjectNotices } from '@boom-busters/db'
import type { StageStatus } from '@boom-busters/db'
import { noticesFor, UlidSchema } from '@boom-busters/schemas'
import type { NoticeTarget } from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { inngest } from '@/inngest/client'
import { events } from '@/inngest/events'
import { settleScripts } from '@/inngest/functions/point-script-runner'
import { db } from '@/lib/db'
import { recordRepairs, recordSkip } from '@/lib/notices'
import { pointScriptsModel } from '@/lib/point-scripts-review'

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

/** The reason the point has on file for having no script, if any. */
async function skipReason(projectId: string, pointId: string): Promise<string | undefined> {
  return noticesFor(await listProjectNotices(db, projectId), 'short', pointId).find(
    (notice) => notice.kind === 'skipped' || notice.kind === 'stopped',
  )?.message
}

export async function approvePointScripts(projectId: string): Promise<ActionResult> {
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
  const ready = cards.filter((card) => card.state === 'ready')
  const scripts = { shortsPhase: 'scripts' as const, stageStatus: project.stageStatus }
  const after: StageStatus = ready.length > 0 ? 'running' : 'awaiting_review'
  const review = { shortsPhase: 'review' as const, stageStatus: after }
  // Won before anything is sent: a second press arriving together loses here.
  const won = await claimShortsCheckpoint(db, projectId, { from: scripts, to: review })
  if (!won) return { ok: false, error: 'These scripts are already being approved.' }

  // The stage is finished once each point has a Short or a skip. So a skip left
  // from an earlier try must not stand on a script about to be built, and a
  // point with no script must have one.
  for (const card of cards) {
    const target: NoticeTarget = { projectId, subject: 'short', subjectId: card.pointId }
    const reason = await skipReason(projectId, card.pointId)
    if (card.state === 'ready') {
      if (reason !== undefined) await recordRepairs(target, [])
    } else if (reason === undefined) {
      await recordSkip(target, `The Short "${card.title}" was skipped: ${card.failure}`)
    }
  }

  if (ready.length > 0) {
    try {
      await inngest.send(
        ready.map((card) =>
          events.shortsPointBuildRequested.create({ projectId, pointId: card.pointId }),
        ),
      )
    } catch (error) {
      console.error('[point scripts] could not send the build requests', error)
      await claimShortsCheckpoint(db, projectId, { from: review, to: scripts })
      return { ok: false, error: 'Could not reach Inngest to start building the Shorts.' }
    }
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
  const card = (await pointScriptsModel(db, projectId)).cards.find(
    (candidate) => candidate.pointId === pointId,
  )
  if (card?.state !== 'failed') {
    return {
      ok: false,
      error:
        card?.state === 'writing'
          ? 'That script is already being written.'
          : 'That script is already written.',
    }
  }

  const target: NoticeTarget = { projectId, subject: 'short', subjectId: pointId }
  const previous = await skipReason(projectId, pointId)
  // Cleared first: a skip still on file would count the point as settled while
  // its script is being written.
  await recordRepairs(target, [])
  const setRunning = (from: StageStatus) =>
    claimShortsCheckpoint(db, projectId, {
      from: { shortsPhase: 'scripts', stageStatus: from },
      to: { shortsPhase: 'scripts', stageStatus: 'running' },
    })
  // Already running when other cards are still being written: nothing to move.
  const moved = project.stageStatus !== 'running' && (await setRunning(project.stageStatus))

  try {
    await inngest.send(events.shortsPointScriptRequested.create({ projectId, pointId }))
  } catch (error) {
    console.error('[point scripts] could not send the script request', error)
    if (previous !== undefined) await recordSkip(target, previous)
    if (moved && project.stageStatus !== 'awaiting_review') {
      await claimShortsCheckpoint(db, projectId, {
        from: { shortsPhase: 'scripts', stageStatus: 'running' },
        to: { shortsPhase: 'scripts', stageStatus: project.stageStatus },
      })
    } else {
      // Not a plain move back: other cards may still be writing, and they
      // could not have parked the stage while this point had no skip.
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
