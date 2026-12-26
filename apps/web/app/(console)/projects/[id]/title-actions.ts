'use server'

import {
  addTitleCandidate,
  channelForProject,
  chooseTitle,
  editTitleCandidate,
  ensurePublishRecord,
  getTitleCandidate,
  lineUpState,
  mergePublishMetadata,
  publishRecords,
  removeTitleCandidate,
  takeTitleOut,
  unscoredTitleCandidates,
} from '@boom-busters/db'
import type { LineUpRefusal, PublishRecordRow, TitleCandidateRow } from '@boom-busters/db'
import { titleLocked, UlidSchema } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import {
  editableReason,
  parseTarget,
  projectIdOf,
  requireOwner,
  textRunReason,
  titleListReason,
} from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'
import { loadTextContext } from '@/lib/text-context'
import { holdingText } from '@/lib/text-job'
import { TEXT_STEP } from '@/lib/text-steps'
import { scoreTitles, writeTitles } from '@/lib/title-steps'

/**
 * The Publish card's title candidates: the titles a video may carry. Master
 * and Short records both have them, and both are scored, with or without a
 * search brief (decisions 565 and 579), a Short's as a Short. A master
 * is refused only while it uploads (a title may still be added to a video that
 * is live). A title in the line-up is changed or removed through the db
 * helpers, which know what a variant and the video's phase lock.
 */

const TITLE_MAX_CHARS = 100
const UNKNOWN_TITLE = 'Unknown title'
const NONE_PASSED =
  'None of the new titles passed the fact check, so your list is as it was. The reasons are under it.'

type Target = {
  type: 'master' | 'short'
  targetId: string
  projectId: string
  record: PublishRecordRow
}

function tooLong(text: string): boolean {
  return text.trim().replace(/\s+/g, ' ').length > TITLE_MAX_CHARS
}

async function resolveTarget(targetType: string, targetId: string): Promise<Target | ActionResult> {
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  const record = await ensurePublishRecord(db, type, targetId)
  return { type, targetId, projectId, record }
}

/** A candidate named by the client: the id is checked before any query. */
async function resolveCandidate(
  titleId: string,
): Promise<(Target & { candidate: TitleCandidateRow }) | ActionResult> {
  if (!UlidSchema.safeParse(titleId).success) return { ok: false, error: UNKNOWN_TITLE }
  const candidate = await getTitleCandidate(db, titleId)
  if (!candidate) return { ok: false, error: UNKNOWN_TITLE }
  const [record] = await db
    .select()
    .from(publishRecords)
    .where(eq(publishRecords.id, candidate.publishRecordId))
  if (!record) return { ok: false, error: UNKNOWN_TITLE }
  const type = record.targetType
  const projectId = await projectIdOf(type, record.targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  return { type, targetId: record.targetId, projectId, record, candidate }
}

function isTarget(value: object): value is Target {
  return 'record' in value
}

const ADD_REFUSALS = {
  duplicate: 'That title is already in the list.',
  full: '24 titles at most. Remove some first.',
  empty: 'Write a title first.',
} as const

const EDIT_REFUSALS = {
  duplicate: ADD_REFUSALS.duplicate,
  empty: ADD_REFUSALS.empty,
  missing: UNKNOWN_TITLE,
  locked: 'This is on YouTube or in a test. It can no longer change here.',
} as const

const LOCKED = EDIT_REFUSALS.locked
const CHOOSE_REFUSALS: Record<LineUpRefusal, string> = {
  full: 'Three titles are chosen. Take one out first.',
  locked: LOCKED,
  missing: UNKNOWN_TITLE,
  duplicate: ADD_REFUSALS.duplicate,
  'not-ready': UNKNOWN_TITLE,
}
const IN_USE = 'That title is in the line-up. Take it out first.'

/** Scores the given candidates and stores what came back; the scoring's own note. */
async function scoreCandidates(
  target: Target,
  candidates: readonly TitleCandidateRow[],
): Promise<string> {
  const channel = await channelForProject(db, target.projectId)
  return scoreTitles(
    { ...target, frozen: channel },
    candidates.map((candidate) => candidate.id),
  )
}

/**
 * One round of new titles (decision 579): eight for a master, three for a
 * Short, each checked against the research and then scored by VidIQ. The full
 * run ("Write title, description and tags") writes a second round as well.
 */
export async function suggestTitles(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const target = await resolveTarget(targetType, targetId)
  if (!isTarget(target)) return target
  const { type, projectId, record } = target
  const blocked = titleListReason(type, record)
  if (blocked) return { ok: false, error: blocked }

  return holdingText(record.id, TEXT_STEP.titles, async () => {
    const loaded = await loadTextContext(type, targetId)
    if (!loaded.ok) return loaded
    const { context } = loaded
    const written = await writeTitles(context, { round: 1 })
    if (!written.ok) return written
    const lead =
      written.dropped === 0
        ? ''
        : `${written.dropped} suggested ${written.dropped === 1 ? 'title was' : 'titles were'} left out: 24 titles at most.`
    await scoreTitles(context, written.ids, { lead })
    revalidatePath(`/projects/${projectId}`)
    return written.ids.length === 0 && written.dropped === 0 && written.refused > 0
      ? { ok: false, error: NONE_PASSED }
      : { ok: true }
  })
}

/** The words a record's upload title holds now; a Short's one title is chosen by them. */
const uploadTitle = (record: PublishRecordRow): string => {
  const title = record.metadata['title']
  return typeof title === 'string' ? title : ''
}

/**
 * The owner's own title, kept beside the suggested ones, and chosen when a film
 * has a free place or a Short has no title yet.
 */
export async function addTitle(
  targetType: string,
  targetId: string,
  text: string,
): Promise<ActionResult> {
  await requireOwner()
  const target = await resolveTarget(targetType, targetId)
  if (!isTarget(target)) return target
  const blocked = titleListReason(target.type, target.record)
  if (blocked) return { ok: false, error: blocked }
  if (tooLong(text)) return { ok: false, error: 'A title is at most 100 characters.' }

  const added = await addTitleCandidate(db, target.record.id, { text, origin: 'owner' })
  if (!added.ok) return { ok: false, error: ADD_REFUSALS[added.reason] }
  if (target.type === 'master') {
    // Refused when three are chosen or the video is in a test: the title is then only listed.
    await chooseTitle(db, target.record.id, added.row.id)
  } else if (uploadTitle(target.record) === '') {
    await mergePublishMetadata(db, target.record.id, { title: added.row.text })
  }
  revalidatePath(`/projects/${target.projectId}`)
  return { ok: true }
}

/**
 * Chooses a title: for a film's next free place, where it waits until a picture
 * takes it, or as the one title a Short has.
 */
export async function chooseTitleAction(titleId: string): Promise<ActionResult> {
  await requireOwner()
  const found = await resolveCandidate(titleId)
  if (!isTarget(found)) return found
  if (found.type === 'short') {
    const blocked = editableReason(found.record) ?? textRunReason(found.record)
    if (blocked) return { ok: false, error: blocked }
    await mergePublishMetadata(db, found.record.id, { title: found.candidate.text })
  } else {
    const chosen = await chooseTitle(db, found.record.id, titleId)
    if (!chosen.ok) return { ok: false, error: CHOOSE_REFUSALS[chosen.reason] }
  }
  revalidatePath(`/projects/${found.projectId}`)
  return { ok: true }
}

/** Takes a chosen title out of a film's places. Its pictures stay. */
export async function takeTitleOutAction(titleId: string): Promise<ActionResult> {
  await requireOwner()
  const found = await resolveCandidate(titleId)
  if (!isTarget(found)) return found
  if (found.type === 'short') return { ok: false, error: 'Choose another title instead.' }
  const taken = await takeTitleOut(db, found.record.id, titleId)
  if (!taken.ok) return { ok: false, error: CHOOSE_REFUSALS[taken.reason] }
  revalidatePath(`/projects/${found.projectId}`)
  return { ok: true }
}

/** Rewords a title. Its score is cleared: it scored other words. A Short that uses it follows. */
export async function editTitle(titleId: string, text: string): Promise<ActionResult> {
  await requireOwner()
  const found = await resolveCandidate(titleId)
  if (!isTarget(found)) return found
  const blocked = titleListReason(found.type, found.record)
  if (blocked) return { ok: false, error: blocked }
  if (tooLong(text)) return { ok: false, error: 'A title is at most 100 characters.' }

  const edited = await editTitleCandidate(db, titleId, text)
  if (!edited.ok) return { ok: false, error: EDIT_REFUSALS[edited.reason] }
  if (
    found.type === 'short' &&
    uploadTitle(found.record).toLowerCase() === found.candidate.text.toLowerCase()
  ) {
    await mergePublishMetadata(db, found.record.id, { title: edited.row.text })
  }
  revalidatePath(`/projects/${found.projectId}`)
  return { ok: true }
}

/** Takes a title out of the list. One in the line-up stays until it is taken out there. */
export async function removeTitle(titleId: string): Promise<ActionResult> {
  await requireOwner()
  const found = await resolveCandidate(titleId)
  if (!isTarget(found)) return found
  const blocked = titleListReason(found.type, found.record)
  if (blocked) return { ok: false, error: blocked }

  const state = await lineUpState(db, found.record.id)
  if (titleLocked(state.record, state.variants, titleId)) return { ok: false, error: LOCKED }
  const removed = await removeTitleCandidate(db, titleId)
  if (!removed.ok) {
    return { ok: false, error: removed.reason === 'in-use' ? IN_USE : UNKNOWN_TITLE }
  }
  revalidatePath(`/projects/${found.projectId}`)
  return { ok: true }
}

/** Scores one title the model or the owner wrote, when it has no score yet. */
export async function scoreTitle(titleId: string): Promise<ActionResult> {
  await requireOwner()
  const found = await resolveCandidate(titleId)
  if (!isTarget(found)) return found
  const blocked = titleListReason(found.type, found.record) ?? textRunReason(found.record)
  if (blocked) return { ok: false, error: blocked }
  const { candidate } = found
  if (candidate.score !== null || candidate.scoredAt !== null) {
    return { ok: false, error: 'That title is already scored.' }
  }

  const note = await scoreCandidates(found, [candidate])
  revalidatePath(`/projects/${found.projectId}`)
  return note === '' ? { ok: true } : { ok: false, error: note }
}

/**
 * Scores every title VidIQ has not scored yet. The estimate is checked against
 * the cap and the balance before any call; a failure part-way keeps what was
 * scored and says why.
 */
export async function scoreAllTitles(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const target = await resolveTarget(targetType, targetId)
  if (!isTarget(target)) return target
  const blocked = titleListReason(target.type, target.record) ?? textRunReason(target.record)
  if (blocked) return { ok: false, error: blocked }
  const unscored = await unscoredTitleCandidates(db, target.record.id)
  if (unscored.length === 0) return { ok: false, error: 'Every title is already scored.' }

  const note = await scoreCandidates(target, unscored)
  revalidatePath(`/projects/${target.projectId}`)
  return note === '' ? { ok: true } : { ok: false, error: note }
}
