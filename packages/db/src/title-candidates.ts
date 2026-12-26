import { TITLE_CANDIDATES_MAX, titleLocked } from '@boom-busters/schemas'
import type { TitleOrigin } from '@boom-busters/schemas'
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm'
import type { Database } from './client'
import { lineUpState, syncOnVideo, waitingTitleIds } from './line-up'
import { lockRecord } from './publish-lock'
import type { Tx } from './publish-lock'
import { publishVariants, thumbnails, titleCandidates } from './schema'

/**
 * A master's title candidates: every wording the owner may put on the video.
 * Text is trimmed and every run of whitespace collapsed to one space before
 * any compare or write. Comparison is on the lower-cased text, as the unique
 * index on record and `lower(text)` has it; the stored text keeps its case.
 */

type Executor = Database | Tx

export type TitleCandidateRow = typeof titleCandidates.$inferSelect

/** The wording a candidate is stored and compared by. */
function normalise(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

export async function listTitleCandidates(
  db: Executor,
  publishRecordId: string,
): Promise<TitleCandidateRow[]> {
  return db
    .select()
    .from(titleCandidates)
    .where(eq(titleCandidates.publishRecordId, publishRecordId))
    .orderBy(asc(titleCandidates.createdAt), asc(titleCandidates.id))
}

export async function getTitleCandidate(
  db: Executor,
  id: string,
): Promise<TitleCandidateRow | undefined> {
  const [row] = await db.select().from(titleCandidates).where(eq(titleCandidates.id, id))
  return row
}

/** The candidate holding these words, whatever their case and spacing. */
export async function findTitleCandidate(
  db: Executor,
  publishRecordId: string,
  text: string,
): Promise<TitleCandidateRow | undefined> {
  const [row] = await db
    .select()
    .from(titleCandidates)
    .where(
      and(
        eq(titleCandidates.publishRecordId, publishRecordId),
        sql`lower(${titleCandidates.text}) = lower(${normalise(text)})`,
      ),
    )
  return row
}

/** Adds a candidate. The cap of `TITLE_CANDIDATES_MAX` applies to every origin. */
export async function addTitleCandidate(
  db: Database,
  publishRecordId: string,
  input: { text: string; origin: TitleOrigin },
): Promise<
  { ok: true; row: TitleCandidateRow } | { ok: false; reason: 'duplicate' | 'full' | 'empty' }
> {
  const text = normalise(input.text)
  if (text === '') return { ok: false, reason: 'empty' }
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    if (await findTitleCandidate(tx, publishRecordId, text)) {
      return { ok: false as const, reason: 'duplicate' as const }
    }
    const [held] = await tx
      .select({ total: count() })
      .from(titleCandidates)
      .where(eq(titleCandidates.publishRecordId, publishRecordId))
    if ((held?.total ?? 0) >= TITLE_CANDIDATES_MAX) {
      return { ok: false as const, reason: 'full' as const }
    }
    const [row] = await tx
      .insert(titleCandidates)
      .values({ publishRecordId, text, origin: input.origin })
      .returning()
    if (!row) throw new Error('The title candidate could not be created')
    return { ok: true as const, row }
  })
}

/**
 * Finds the candidate holding these words or inserts it, with no cap: a title a
 * thumbnail was planned with must always land. The caller's transaction decides
 * the record's lock; it is taken here too, which costs nothing when held.
 */
export async function upsertTitleCandidate(
  tx: Tx,
  publishRecordId: string,
  text: string,
  origin: TitleOrigin,
): Promise<TitleCandidateRow> {
  const wording = normalise(text)
  if (wording === '') throw new Error('A title candidate needs some words')
  await lockRecord(tx, publishRecordId)
  const found = await findTitleCandidate(tx, publishRecordId, wording)
  if (found) return found
  const [row] = await tx
    .insert(titleCandidates)
    .values({ publishRecordId, text: wording, origin })
    .returning()
  if (!row) throw new Error('The title candidate could not be created')
  return row
}

/**
 * Rewords a candidate. Its score is cleared (it scored other words), its
 * pairings stay, and it becomes the owner's, so no new round removes it. Refused when a variant locked by the record's phase uses it.
 * Ends with the sync, so a title on the video follows the new words.
 */
export async function editTitleCandidate(
  db: Database,
  id: string,
  text: string,
): Promise<
  | { ok: true; row: TitleCandidateRow }
  | { ok: false; reason: 'duplicate' | 'missing' | 'locked' | 'empty' }
> {
  const wording = normalise(text)
  return db.transaction(async (tx) => {
    const found = await getTitleCandidate(tx, id)
    if (!found) return { ok: false as const, reason: 'missing' as const }
    await lockRecord(tx, found.publishRecordId)
    const current = await getTitleCandidate(tx, id)
    if (!current) return { ok: false as const, reason: 'missing' as const }
    if (wording === '') return { ok: false as const, reason: 'empty' as const }
    const state = await lineUpState(tx, current.publishRecordId)
    if (titleLocked(state.record, state.variants, id)) {
      return { ok: false as const, reason: 'locked' as const }
    }
    const [other] = await tx
      .select({ id: titleCandidates.id })
      .from(titleCandidates)
      .where(
        and(
          eq(titleCandidates.publishRecordId, current.publishRecordId),
          ne(titleCandidates.id, id),
          sql`lower(${titleCandidates.text}) = lower(${wording})`,
        ),
      )
    if (other) return { ok: false as const, reason: 'duplicate' as const }

    const [row] = await tx
      .update(titleCandidates)
      .set({ text: wording, origin: 'owner', score: null, scoredAt: null })
      .where(eq(titleCandidates.id, id))
      .returning()
    if (!row) return { ok: false as const, reason: 'missing' as const }
    await syncOnVideo(tx, current.publishRecordId)
    return { ok: true as const, row }
  })
}

/** Deletes a candidate no variant uses. A thumbnail paired with it is left unpaired. */
export async function removeTitleCandidate(
  db: Database,
  id: string,
): Promise<{ ok: true } | { ok: false; reason: 'missing' | 'in-use' }> {
  return db.transaction(async (tx) => {
    const found = await getTitleCandidate(tx, id)
    if (!found) return { ok: false as const, reason: 'missing' as const }
    await lockRecord(tx, found.publishRecordId)
    const [used] = await tx
      .select({ id: publishVariants.id })
      .from(publishVariants)
      .where(eq(publishVariants.titleId, id))
      .limit(1)
    if (used) return { ok: false as const, reason: 'in-use' as const }
    const removed = await tx.delete(titleCandidates).where(eq(titleCandidates.id, id)).returning()
    if (removed.length === 0) return { ok: false as const, reason: 'missing' as const }
    return { ok: true as const }
  })
}

/** The record's `search` titles in no place that no thumbnail is paired with. */
async function unusedSearchIds(tx: Tx, publishRecordId: string): Promise<string[]> {
  const usedByVariants = await tx
    .select({ id: publishVariants.titleId })
    .from(publishVariants)
    .where(eq(publishVariants.publishRecordId, publishRecordId))
  const pairedWithThumbnails = await tx
    .select({ id: thumbnails.pairedTitleId })
    .from(thumbnails)
    .where(eq(thumbnails.publishRecordId, publishRecordId))
  const searchRows = await tx
    .select({ id: titleCandidates.id })
    .from(titleCandidates)
    .where(
      and(
        eq(titleCandidates.publishRecordId, publishRecordId),
        eq(titleCandidates.origin, 'search'),
      ),
    )
  const used = new Set(usedByVariants.map((row) => row.id))
  for (const id of await waitingTitleIds(tx, publishRecordId)) used.add(id)
  for (const row of pairedWithThumbnails) if (row.id !== null) used.add(row.id)
  return searchRows.map((row) => row.id).filter((rowId) => !used.has(rowId))
}

/**
 * Deletes the given titles that are still unused suggestions (decision 579): a
 * run keeps its best and drops the rest. An owner's title, one written for a
 * thumbnail, and one a variant or a thumbnail uses all stay, whatever is asked.
 */
export async function removeUnusedSearchCandidates(
  db: Database,
  publishRecordId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return
  await db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const unused = new Set(await unusedSearchIds(tx, publishRecordId))
    const going = ids.filter((id) => unused.has(id))
    if (going.length > 0) {
      await tx.delete(titleCandidates).where(inArray(titleCandidates.id, going))
    }
  })
}

/**
 * A new batch of search titles, in one transaction under the record's lock.
 * Deletes the `search` candidates that no variant uses and no thumbnail is
 * paired with (owner, thumbnail and in-use or paired titles stay), then
 * inserts each text no remaining candidate holds, in order, up to the cap.
 * `kept` counts the texts a remaining candidate already held; `dropped` those
 * the cap left out. With `append` nothing is deleted: a second round adds to
 * the first (decision 579). `keepText` is a title that is in use by its words
 * alone, as a Short's saved title is.
 */
export async function replaceSearchCandidates(
  db: Database,
  publishRecordId: string,
  texts: string[],
  options: { append?: boolean; keepText?: string } = {},
): Promise<{ inserted: TitleCandidateRow[]; kept: number; dropped: number }> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const keep = options.keepText
      ? await findTitleCandidate(tx, publishRecordId, options.keepText)
      : undefined
    const stale = options.append
      ? []
      : (await unusedSearchIds(tx, publishRecordId)).filter((id) => id !== keep?.id)
    if (stale.length > 0) {
      await tx.delete(titleCandidates).where(inArray(titleCandidates.id, stale))
    }

    const held = new Set(
      (await listTitleCandidates(tx, publishRecordId)).map((row) => row.text.toLowerCase()),
    )
    let total = held.size
    const seen = new Set<string>()
    const inserted: TitleCandidateRow[] = []
    let kept = 0
    let dropped = 0
    for (const raw of texts) {
      const text = normalise(raw)
      if (text === '' || seen.has(text.toLowerCase())) continue
      seen.add(text.toLowerCase())
      if (held.has(text.toLowerCase())) {
        kept += 1
        continue
      }
      if (total >= TITLE_CANDIDATES_MAX) {
        dropped += 1
        continue
      }
      const [row] = await tx
        .insert(titleCandidates)
        .values({ publishRecordId, text, origin: 'search' })
        .returning()
      if (!row) throw new Error('The title candidate could not be created')
      inserted.push(row)
      total += 1
    }
    return { inserted, kept, dropped }
  })
}

/**
 * Writes the scores a scoring pass returned. A null score (VidIQ gave no number)
 * still counts as scored. Each entry carries the words the score was bought for
 * and lands only on a row that still holds exactly those words, so an edit made
 * while the scoring ran never receives the old words' score.
 */
export async function setTitleScores(
  db: Database,
  scores: readonly { id: string; text: string; score: number | null }[],
  at: Date,
): Promise<void> {
  if (scores.length === 0) return
  await db.transaction(async (tx) => {
    for (const { id, text, score } of scores) {
      await tx
        .update(titleCandidates)
        .set({ score, scoredAt: at })
        .where(and(eq(titleCandidates.id, id), eq(titleCandidates.text, normalise(text))))
    }
  })
}

/** The record's candidates with no score yet, oldest first. */
export async function unscoredTitleCandidates(
  db: Executor,
  publishRecordId: string,
): Promise<TitleCandidateRow[]> {
  return db
    .select()
    .from(titleCandidates)
    .where(
      and(
        eq(titleCandidates.publishRecordId, publishRecordId),
        sql`${titleCandidates.scoredAt} is null`,
      ),
    )
    .orderBy(asc(titleCandidates.createdAt), asc(titleCandidates.id))
}
