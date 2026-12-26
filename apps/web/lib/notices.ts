import { addNotice, addNotices, listProjectNotices, replaceNotices } from '@boom-busters/db'
import { describeRepairs } from '@boom-busters/providers'
import type { Repair } from '@boom-busters/providers'
import { noticesFor, serialiseError } from '@boom-busters/schemas'
import type { NewNotice, NoticeTarget } from '@boom-busters/schemas'
import { db } from '@/lib/db'

/**
 * Notices (decision 293). An answer that lands for a subject replaces that
 * subject's open notices with one line of its repairs, or with none, so a
 * clean answer retires the old note. A stop is added beside what is there:
 * the notes of the answer the owner still has stay true. A skip, where
 * nothing was made, replaces them (decision 294).
 *
 * All three are best-effort, as `notify()` is: a notice must never fail or
 * retry the work it reports, and they run after paid work in the same step.
 */
export async function recordRepairs(
  target: NoticeTarget,
  repairs: readonly Repair[] = [],
  extra: readonly NewNotice[] = [],
): Promise<void> {
  const message = describeRepairs(repairs)
  const kind: NewNotice['kind'] = repairs.some((repair) => repair.action === 'dropped')
    ? 'dropped'
    : 'trimmed'
  try {
    await replaceNotices(db, target, [...(message === null ? [] : [{ kind, message }]), ...extra])
  } catch (error) {
    console.error('[notices] could not record a notice', target, serialiseError(error))
  }
}

/**
 * Notices added beside the subject's open ones, retiring none: Script
 * Studio's recheck adds its notes to the strip, where the run's list of
 * automatic changes still describes the script. Best-effort, as the others.
 */
export async function recordNotices(
  target: NoticeTarget,
  list: readonly NewNotice[],
): Promise<void> {
  if (list.length === 0) return
  try {
    await addNotices(db, target, list)
  } catch (error) {
    console.error('[notices] could not record a notice', target, serialiseError(error))
  }
}

/**
 * A subject's open notices without those `stale` names, the rest left as they
 * are: work that put one thing right must not retire what is still true of
 * the others. Best-effort, as the others.
 */
export async function retireNotices(
  target: NoticeTarget & { projectId: string },
  stale: (message: string) => boolean,
): Promise<void> {
  try {
    const open = noticesFor(
      await listProjectNotices(db, target.projectId),
      target.subject,
      target.subjectId,
    )
    const kept = open.filter((notice) => !stale(notice.message))
    if (kept.length === open.length) return
    await replaceNotices(
      db,
      target,
      kept.map(({ kind, message }) => ({ kind, message })),
    )
  } catch (error) {
    console.error('[notices] could not retire a notice', target, serialiseError(error))
  }
}

/** The notice line for a film's cards; its own id, so another project notice is left alone. */
export const CARD_NOTICE_ID = 'cards'

/**
 * The approved card designs this assembly skipped (decision 577), in place of
 * the last assembly's. Best-effort, as the others.
 */
export async function recordCardNotes(projectId: string, notes: readonly string[]): Promise<void> {
  const target: NoticeTarget = { projectId, subject: 'project', subjectId: CARD_NOTICE_ID }
  try {
    await replaceNotices(
      db,
      target,
      notes.map((note) => ({ kind: 'skipped', message: `${note}.` })),
    )
  } catch (error) {
    console.error('[notices] could not record a notice', target, serialiseError(error))
  }
}

export async function recordStop(
  target: NoticeTarget,
  kind: 'stopped' | 'skipped',
  message: string,
): Promise<void> {
  try {
    await addNotice(db, target, { kind, message })
  } catch (error) {
    console.error('[notices] could not record a notice', target, serialiseError(error))
  }
}

/**
 * A skip: the thing was not made at all (today only the Shorts stage's
 * teaser, when no teaser row exists). It replaces the subject's open
 * notices, since nothing is left for an older note to describe, so a retry
 * that skips again leaves one line, not two. Only for a subject with
 * nothing made: a skip beside a thing that exists would retire its notes.
 */
export async function recordSkip(target: NoticeTarget, message: string): Promise<void> {
  try {
    await replaceNotices(db, target, [{ kind: 'skipped', message }])
  } catch (error) {
    console.error('[notices] could not record a notice', target, serialiseError(error))
  }
}
