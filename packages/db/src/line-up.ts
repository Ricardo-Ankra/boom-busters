import {
  THUMBNAIL_IDEAS,
  VARIANTS_MAX,
  duplicateVariant,
  onVideoVariant,
  phaseOf,
  variantLocked,
} from '@boom-busters/schemas'
import type { RecordState, TestResult, ThumbnailIdea } from '@boom-busters/schemas'
import { and, asc, eq, gte, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { Database } from './client'
import { lockRecord } from './publish-lock'
import type { Tx } from './publish-lock'
import { publishRecords, publishVariants, thumbnails, titleCandidates } from './schema'

/** A video older than this is not reminded about: its first days, when a test is worth running, are gone. */
export const TEST_REMINDER_MAX_AGE_DAYS = 14

/**
 * A long-form video's line-up: up to three variants, each naming one thumbnail
 * and one title. Variant 1 (position 0) is what uploads.
 *
 * Two rules with teeth:
 *
 * 1. **`syncOnVideo` is the only writer of a master record's `metadata.title`
 *    and `uploaded_thumb_keys`.** Every mutation here ends with it, inside the
 *    same transaction, under the record's lock.
 * 2. **Positions stay closed up to 0, 1, 2.** The lock rules of the schemas
 *    package read position 0 as variant 1, so every write that moves a variant
 *    rewrites the whole set.
 *
 * This file queries the thumbnail and title tables through the schema objects
 * and imports neither `./thumbnails` helpers nor `./title-candidates`, because
 * `title-candidates.ts` imports this file.
 */

type Executor = Database | Tx

export type VariantRow = typeof publishVariants.$inferSelect

export type LineUpRefusal = 'locked' | 'full' | 'duplicate' | 'not-ready' | 'missing'
export type LineUpResult = { ok: true } | { ok: false; reason: LineUpRefusal }

type VariantInput = { thumbnailId: string; titleId: string }

export async function listVariants(db: Executor, publishRecordId: string): Promise<VariantRow[]> {
  return db
    .select()
    .from(publishVariants)
    .where(eq(publishVariants.publishRecordId, publishRecordId))
    .orderBy(asc(publishVariants.position))
}

async function loadState(
  tx: Executor,
  publishRecordId: string,
): Promise<{
  record: RecordState & { targetType: 'master' | 'short' }
  variants: VariantRow[]
} | null> {
  const [record] = await tx
    .select({
      targetType: publishRecords.targetType,
      status: publishRecords.status,
      testStartedAt: publishRecords.testStartedAt,
      testEndedAt: publishRecords.testEndedAt,
    })
    .from(publishRecords)
    .where(eq(publishRecords.id, publishRecordId))
  if (!record) return null
  return { record, variants: await listVariants(tx, publishRecordId) }
}

/** The record's phase inputs and its variants, in position order. */
export async function lineUpState(
  tx: Executor,
  publishRecordId: string,
): Promise<{ record: RecordState; variants: VariantRow[] }> {
  const state = await loadState(tx, publishRecordId)
  if (!state) throw new Error(`The publish record ${publishRecordId} does not exist`)
  return state
}

/**
 * Writes what is on the video from the line-up, in the caller's transaction.
 * Master records only: for a Short it returns without writing.
 * With a variant on the video (the winner of an ended test, else the first),
 * `metadata.title` is merged in SQL with that variant's title and
 * `uploaded_thumb_keys` is its thumbnail's composed key alone (empty when it
 * has none). With no variant and phase `open` the `title` key is removed and
 * the keys emptied. With no variant in any other phase nothing is written.
 * The metadata is only ever merged or trimmed in SQL: other writers put keys
 * there concurrently, so an object read earlier is never written back.
 */
export async function syncOnVideo(tx: Tx, publishRecordId: string): Promise<void> {
  const state = await loadState(tx, publishRecordId)
  // A Short keeps its own title and thumbnails; only a master's follow the line-up.
  if (!state || state.record.targetType !== 'master') return
  const onVideo = onVideoVariant(state.variants, state.record)
  if (!onVideo) {
    if (phaseOf(state.record) !== 'open') return
    await tx
      .update(publishRecords)
      .set({
        metadata: sql`(${publishRecords.metadata} - 'title'::text)`,
        uploadedThumbKeys: [],
      })
      .where(eq(publishRecords.id, publishRecordId))
    return
  }
  const [thumbnail] = await tx
    .select({ composedKey: thumbnails.composedKey })
    .from(thumbnails)
    .where(eq(thumbnails.id, onVideo.thumbnailId))
  const [title] = await tx
    .select({ text: titleCandidates.text })
    .from(titleCandidates)
    .where(eq(titleCandidates.id, onVideo.titleId))
  if (!title) return
  const keys = thumbnail?.composedKey ? [thumbnail.composedKey] : []
  await tx
    .update(publishRecords)
    .set({
      metadata: sql`(${publishRecords.metadata} || ${JSON.stringify({ title: title.text })}::jsonb)`,
      uploadedThumbKeys: keys,
    })
    .where(eq(publishRecords.id, publishRecordId))
}

/**
 * Puts what is on the video back in step with the line-up: one transaction,
 * the record's lock, then `syncOnVideo`. For a caller outside this module that
 * changed what is on the video without changing the line-up (starting over on
 * YouTube returns the record to `draft`, so variant 1 is on the video again).
 */
export async function resyncOnVideo(db: Database, publishRecordId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    await syncOnVideo(tx, publishRecordId)
  })
}

/**
 * Starting over clears what the earlier test recorded: in phase `open`, when
 * any variant holds a result, every variant of the record loses its result and
 * watch time share. Called after a mutation has passed its checks.
 */
async function clearHeldResults(
  tx: Tx,
  publishRecordId: string,
  state: { record: RecordState; variants: VariantRow[] },
): Promise<void> {
  if (phaseOf(state.record) !== 'open') return
  if (!state.variants.some((v) => v.result !== null)) return
  await tx
    .update(publishVariants)
    .set({ result: null, watchTimeShare: null })
    .where(eq(publishVariants.publishRecordId, publishRecordId))
}

/**
 * Gives the variants these positions, in this order. Two passes (each plus
 * ten, then final) so the unique index on record and position never sees a
 * duplicate part-way.
 */
async function setPositions(tx: Tx, orderedIds: readonly string[]): Promise<void> {
  for (const [index, id] of orderedIds.entries()) {
    await tx
      .update(publishVariants)
      .set({ position: index + 10 })
      .where(eq(publishVariants.id, id))
  }
  for (const [index, id] of orderedIds.entries()) {
    await tx.update(publishVariants).set({ position: index }).where(eq(publishVariants.id, id))
  }
}

/** The thumbnail and the title both belong to this record, and the thumbnail is ready with an image. */
async function checkPair(
  tx: Tx,
  publishRecordId: string,
  input: VariantInput,
): Promise<'missing' | 'not-ready' | null> {
  const [thumbnail] = await tx
    .select({ state: thumbnails.state, composedKey: thumbnails.composedKey })
    .from(thumbnails)
    .where(
      and(eq(thumbnails.id, input.thumbnailId), eq(thumbnails.publishRecordId, publishRecordId)),
    )
  const [title] = await tx
    .select({ id: titleCandidates.id })
    .from(titleCandidates)
    .where(
      and(
        eq(titleCandidates.id, input.titleId),
        eq(titleCandidates.publishRecordId, publishRecordId),
      ),
    )
  if (!thumbnail || !title) return 'missing'
  if (thumbnail.state !== 'ready' || !thumbnail.composedKey) return 'not-ready'
  return null
}

/** A thumbnail and a title become the next variant. */
export async function addVariant(
  db: Database,
  publishRecordId: string,
  input: VariantInput,
): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    if (!state) return { ok: false, reason: 'missing' }
    const position = state.variants.length
    if (variantLocked(state.record, position)) return { ok: false, reason: 'locked' }
    if (position >= VARIANTS_MAX) return { ok: false, reason: 'full' }
    const refused = await checkPair(tx, publishRecordId, input)
    if (refused) return { ok: false, reason: refused }
    if (duplicateVariant(state.variants, input)) return { ok: false, reason: 'duplicate' }

    await clearHeldResults(tx, publishRecordId, state)
    await tx.insert(publishVariants).values({ publishRecordId, position, ...input })
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

async function variantRecordId(db: Executor, variantId: string): Promise<string | null> {
  const [row] = await db
    .select({ publishRecordId: publishVariants.publishRecordId })
    .from(publishVariants)
    .where(eq(publishVariants.id, variantId))
  return row?.publishRecordId ?? null
}

/** Points a variant at another thumbnail and title. */
export async function saveVariant(
  db: Database,
  variantId: string,
  input: VariantInput,
): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    const publishRecordId = await variantRecordId(tx, variantId)
    if (!publishRecordId) return { ok: false, reason: 'missing' }
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    const variant = state?.variants.find((v) => v.id === variantId)
    if (!state || !variant) return { ok: false, reason: 'missing' }
    if (variantLocked(state.record, variant.position)) return { ok: false, reason: 'locked' }
    const refused = await checkPair(tx, publishRecordId, input)
    if (refused) return { ok: false, reason: refused }
    if (duplicateVariant(state.variants, input, variantId)) {
      return { ok: false, reason: 'duplicate' }
    }

    await clearHeldResults(tx, publishRecordId, state)
    await tx.update(publishVariants).set(input).where(eq(publishVariants.id, variantId))
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

/** The variant becomes variant 1; the rest keep their order. Only while the record is open. */
export async function moveVariantFirst(db: Database, variantId: string): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    const publishRecordId = await variantRecordId(tx, variantId)
    if (!publishRecordId) return { ok: false, reason: 'missing' }
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    const variant = state?.variants.find((v) => v.id === variantId)
    if (!state || !variant) return { ok: false, reason: 'missing' }
    if (phaseOf(state.record) !== 'open') return { ok: false, reason: 'locked' }
    if (variant.position === 0) return { ok: true }

    await clearHeldResults(tx, publishRecordId, state)
    const ordered = [variant, ...state.variants.filter((v) => v.id !== variantId)]
    await setPositions(
      tx,
      ordered.map((v) => v.id),
    )
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

/** Takes a variant out; the ones after it close up. */
export async function removeVariant(db: Database, variantId: string): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    const publishRecordId = await variantRecordId(tx, variantId)
    if (!publishRecordId) return { ok: false, reason: 'missing' }
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    const variant = state?.variants.find((v) => v.id === variantId)
    if (!state || !variant) return { ok: false, reason: 'missing' }
    if (variantLocked(state.record, variant.position)) return { ok: false, reason: 'locked' }

    await clearHeldResults(tx, publishRecordId, state)
    await tx.delete(publishVariants).where(eq(publishVariants.id, variantId))
    await setPositions(
      tx,
      state.variants.filter((v) => v.id !== variantId).map((v) => v.id),
    )
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

/**
 * Fills the empty places from the thumbnails' own pairings, in card order: each
 * thumbnail that is ready with an image, is used by no variant and has a paired
 * title becomes the next variant, until three exist. A pair that would copy a
 * variant is skipped.
 */
export async function lineUpPairs(
  db: Database,
  publishRecordId: string,
): Promise<{ added: number }> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    if (!state) return { added: 0 }
    const rows = await tx
      .select()
      .from(thumbnails)
      .where(eq(thumbnails.publishRecordId, publishRecordId))
      .orderBy(asc(thumbnails.position), asc(thumbnails.createdAt))
    const titleIds = new Set(
      (
        await tx
          .select({ id: titleCandidates.id })
          .from(titleCandidates)
          .where(eq(titleCandidates.publishRecordId, publishRecordId))
      ).map((row) => row.id),
    )

    const variants = [...state.variants]
    const toAdd: (VariantInput & { position: number })[] = []
    for (const row of rows) {
      if (variants.length + toAdd.length >= VARIANTS_MAX) break
      const position = variants.length + toAdd.length
      if (variantLocked(state.record, position)) break
      if (row.state !== 'ready' || !row.composedKey) continue
      if (row.pairedTitleId === null || !titleIds.has(row.pairedTitleId)) continue
      const used = [...variants, ...toAdd].some((v) => v.thumbnailId === row.id)
      if (used) continue
      const next = { thumbnailId: row.id, titleId: row.pairedTitleId }
      const refs = [...variants, ...toAdd].map((v, index) => ({
        id: `ref-${index}`,
        position: v.position,
        thumbnailId: v.thumbnailId,
        titleId: v.titleId,
        result: null,
      }))
      if (duplicateVariant(refs, next)) continue
      toAdd.push({ ...next, position })
    }

    if (toAdd.length > 0) {
      await clearHeldResults(tx, publishRecordId, state)
      await tx.insert(publishVariants).values(toAdd.map((entry) => ({ publishRecordId, ...entry })))
    }
    await syncOnVideo(tx, publishRecordId)
    return { added: toAdd.length }
  })
}

/**
 * What a finished test wrote: each given variant's result and watch time share
 * (null when none was given) and the record's end stamp, then the sync, so the
 * winner is what is on the video. Keyed by variant id.
 */
export async function recordLineUpOutcome(
  db: Database,
  publishRecordId: string,
  input: {
    results: Record<string, TestResult>
    shares: Record<string, number | null>
    endedAt: Date
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    for (const [id, result] of Object.entries(input.results)) {
      await tx
        .update(publishVariants)
        .set({ result, watchTimeShare: input.shares[id] ?? null })
        .where(
          and(eq(publishVariants.id, id), eq(publishVariants.publishRecordId, publishRecordId)),
        )
    }
    await tx
      .update(publishRecords)
      .set({ testEndedAt: input.endedAt })
      .where(eq(publishRecords.id, publishRecordId))
    await syncOnVideo(tx, publishRecordId)
  })
}

/** The distinct people the lined-up generated thumbnails show. */
export async function lineUpDepicts(db: Executor, publishRecordId: string): Promise<string[]> {
  const rows = await db
    .select({ depicts: thumbnails.depicts })
    .from(publishVariants)
    .innerJoin(thumbnails, eq(thumbnails.id, publishVariants.thumbnailId))
    .where(
      and(eq(publishVariants.publishRecordId, publishRecordId), eq(thumbnails.source, 'generated')),
    )
  return [...new Set(rows.flatMap((row) => row.depicts))]
}

/**
 * Every variant of the channel's masters that carries a recorded result, with
 * the idea of its thumbnail. A record whose video was later unlinked keeps its
 * results, so this does not look at `test_ended_at`.
 */
async function recordedResults(
  db: Executor,
  channelId: string,
): Promise<
  { recordId: string; thumbnailId: string; idea: ThumbnailIdea | null; result: TestResult }[]
> {
  const rows = await db
    .select({
      recordId: publishVariants.publishRecordId,
      thumbnailId: publishVariants.thumbnailId,
      idea: thumbnails.idea,
      result: publishVariants.result,
    })
    .from(publishVariants)
    .innerJoin(thumbnails, eq(thumbnails.id, publishVariants.thumbnailId))
    .innerJoin(publishRecords, eq(publishRecords.id, publishVariants.publishRecordId))
    .where(
      and(
        eq(publishRecords.channelId, channelId),
        eq(publishRecords.targetType, 'master'),
        isNotNull(publishVariants.result),
      ),
    )
  return rows.flatMap((row) =>
    row.result === null
      ? []
      : [
          {
            recordId: row.recordId,
            thumbnailId: row.thumbnailId,
            idea: row.idea,
            result: row.result,
          },
        ],
  )
}

/**
 * Per idea, in the order of `THUMBNAIL_IDEAS`: the videos in which a variant
 * of that idea took part in a recorded test (`tests`) and those in which one
 * won (`wins`). A video counts once per idea however many of its variants
 * share it; a thumbnail with no idea counts for none, and a record whose
 * result-carrying variants all share one thumbnail (a title-only test) counts
 * for no idea at all.
 */
export async function variantIdeaResults(
  db: Executor,
  channelId: string,
): Promise<{ idea: ThumbnailIdea; tests: number; wins: number }[]> {
  const byRecord = new Map<string, Awaited<ReturnType<typeof recordedResults>>>()
  for (const row of await recordedResults(db, channelId)) {
    byRecord.set(row.recordId, [...(byRecord.get(row.recordId) ?? []), row])
  }
  const tested = new Map<ThumbnailIdea, Set<string>>()
  const won = new Map<ThumbnailIdea, Set<string>>()
  const note = (map: Map<ThumbnailIdea, Set<string>>, idea: ThumbnailIdea, recordId: string) => {
    const records = map.get(idea) ?? new Set<string>()
    records.add(recordId)
    map.set(idea, records)
  }
  for (const [recordId, rows] of byRecord) {
    if (new Set(rows.map((row) => row.thumbnailId)).size < 2) continue
    for (const row of rows) {
      if (row.idea === null) continue
      note(tested, row.idea, recordId)
      if (row.result === 'won') note(won, row.idea, recordId)
    }
  }
  return THUMBNAIL_IDEAS.map((idea) => ({
    idea,
    tests: tested.get(idea)?.size ?? 0,
    wins: won.get(idea)?.size ?? 0,
  }))
}

/**
 * The channel's videos with recorded results, each counted once: with a
 * winner when any variant won, else the same, else inconclusive. A title-only
 * test counts here.
 */
export async function variantFinishedTests(
  db: Executor,
  channelId: string,
): Promise<{ withWinner: number; same: number; inconclusive: number }> {
  const byRecord = new Map<string, Set<TestResult>>()
  for (const row of await recordedResults(db, channelId)) {
    const seen = byRecord.get(row.recordId) ?? new Set<TestResult>()
    seen.add(row.result)
    byRecord.set(row.recordId, seen)
  }
  const totals = { withWinner: 0, same: 0, inconclusive: 0 }
  for (const results of byRecord.values()) {
    if (results.has('won')) totals.withWinner += 1
    else if (results.has('same')) totals.same += 1
    else totals.inconclusive += 1
  }
  return totals
}

/**
 * Live masters whose test is ready to start: a video on YouTube that went out
 * within `TEST_REMINDER_MAX_AGE_DAYS` (by its publish time, else its upload
 * start; a record with neither counts as recent), two or more variants to
 * compare, no test already marked started and no reminder sent yet.
 */
export async function recordsAwaitingLineUpReminder(
  db: Executor,
  channelId: string,
): Promise<{ id: string; targetId: string; youtubeVideoId: string }[]> {
  const cutoff = new Date(Date.now() - TEST_REMINDER_MAX_AGE_DAYS * 24 * 60 * 60_000)
  const rows = await db
    .select({
      id: publishRecords.id,
      targetId: publishRecords.targetId,
      youtubeVideoId: publishRecords.youtubeVideoId,
    })
    .from(publishRecords)
    .where(
      and(
        eq(publishRecords.channelId, channelId),
        eq(publishRecords.targetType, 'master'),
        eq(publishRecords.status, 'live'),
        isNull(publishRecords.testReminderSentAt),
        isNull(publishRecords.testStartedAt),
        isNotNull(publishRecords.youtubeVideoId),
        or(
          and(isNull(publishRecords.publishAt), isNull(publishRecords.uploadStartedAt)),
          gte(
            sql`coalesce(${publishRecords.publishAt}, ${publishRecords.uploadStartedAt})`,
            cutoff.toISOString(),
          ),
        ),
        sql`(select count(*) from ${publishVariants} where ${publishVariants.publishRecordId} = ${publishRecords.id}) >= 2`,
      ),
    )
  return rows.flatMap((row) =>
    row.youtubeVideoId === null
      ? []
      : [{ id: row.id, targetId: row.targetId, youtubeVideoId: row.youtubeVideoId }],
  )
}
