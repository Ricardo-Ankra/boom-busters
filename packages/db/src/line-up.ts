import {
  PublishDraftSchema,
  THUMBNAIL_IDEAS,
  VARIANTS_MAX,
  duplicateVariant,
  joinWaiting,
  onVideoVariant,
  phaseOf,
  thumbnailInFlight,
  titlePlaces,
  variantLocked,
} from '@boom-busters/schemas'
import type {
  RecordState,
  TestResult,
  ThumbnailIdea,
  TitlePlace,
  WaitingTitle,
} from '@boom-busters/schemas'
import { and, asc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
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
 * 3. **`writePlaces` is the only writer of order.** The three places hold the
 *    variants and the titles chosen before their picture exists
 *    (`metadata.waitingTitles`); each is written with the other in view, so
 *    neither can push the other out of its place (decision 581).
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
  waiting: WaitingTitle[]
} | null> {
  const [found] = await tx
    .select({
      waitingTitles: sql<unknown>`${publishRecords.metadata}->'waitingTitles'`,
      targetType: publishRecords.targetType,
      status: publishRecords.status,
      testStartedAt: publishRecords.testStartedAt,
      testEndedAt: publishRecords.testEndedAt,
    })
    .from(publishRecords)
    .where(eq(publishRecords.id, publishRecordId))
  if (!found) return null
  const { waitingTitles, ...record } = found
  return {
    record,
    variants: await listVariants(tx, publishRecordId),
    waiting: PublishDraftSchema.shape.waitingTitles.parse(waitingTitles ?? undefined),
  }
}

type LoadedState = NonNullable<Awaited<ReturnType<typeof loadState>>>

/** The ids of every title the record holds. */
async function titleIdsOf(tx: Executor, publishRecordId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ id: titleCandidates.id })
    .from(titleCandidates)
    .where(eq(titleCandidates.publishRecordId, publishRecordId))
  return new Set(rows.map((row) => row.id))
}

async function placesOf(
  tx: Executor,
  publishRecordId: string,
  state: LoadedState,
): Promise<TitlePlace[]> {
  const titleIds = await titleIdsOf(tx, publishRecordId)
  return titlePlaces(phaseOf(state.record), state.variants, state.waiting, titleIds)
}

/** The record's three places: its variants and the titles still waiting for a picture. */
export async function listPlaces(db: Executor, publishRecordId: string): Promise<TitlePlace[]> {
  const state = await loadState(db, publishRecordId)
  return state ? placesOf(db, publishRecordId, state) : []
}

/** The titles chosen for a place and still waiting: a clean-up must not delete them. */
export async function waitingTitleIds(db: Executor, publishRecordId: string): Promise<string[]> {
  const places = await listPlaces(db, publishRecordId)
  return places.flatMap((p) => (p.kind === 'waiting' ? [p.titleId] : []))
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

/** One place, as an order is written: a variant, or a title still waiting. */
type PlaceRef = { variantId: string } | { titleId: string }

const refsOf = (places: readonly TitlePlace[]): PlaceRef[] =>
  places.map((p) => (p.kind === 'pair' ? { variantId: p.variantId } : { titleId: p.titleId }))

/**
 * Writes the order of the places: the variants' positions (closed up among
 * themselves) and, in SQL, the waiting titles with the place each holds.
 */
async function writePlaces(
  tx: Tx,
  publishRecordId: string,
  order: readonly PlaceRef[],
): Promise<void> {
  await setPositions(
    tx,
    order.flatMap((ref) => ('variantId' in ref ? [ref.variantId] : [])),
  )
  const waiting: WaitingTitle[] = order.flatMap((ref, place) =>
    'titleId' in ref ? [{ titleId: ref.titleId, place }] : [],
  )
  await tx
    .update(publishRecords)
    .set({
      metadata:
        waiting.length === 0
          ? sql`(${publishRecords.metadata} - 'waitingTitles'::text)`
          : sql`(${publishRecords.metadata} || ${JSON.stringify({ waitingTitles: waiting })}::jsonb)`,
    })
    .where(eq(publishRecords.id, publishRecordId))
}

/**
 * Inserts a variant and gives it its place: the one its title was waiting in,
 * else the next. `order` is changed in place, for `writePlaces` afterwards.
 */
async function insertPair(
  tx: Tx,
  publishRecordId: string,
  order: PlaceRef[],
  pair: VariantInput,
): Promise<void> {
  const position = order.filter((ref) => 'variantId' in ref).length
  const [row] = await tx
    .insert(publishVariants)
    .values({ publishRecordId, position, ...pair })
    .returning({ id: publishVariants.id })
  if (!row) throw new Error('The variant could not be created')
  const waited = order.findIndex((ref) => 'titleId' in ref && ref.titleId === pair.titleId)
  if (waited >= 0) order[waited] = { variantId: row.id }
  else order.push({ variantId: row.id })
}

/**
 * Gives waiting titles the pictures that are ready and in no pair, in the
 * caller's transaction, under the record's lock. Ends with `syncOnVideo` when
 * it made a pair, and otherwise leaves the record as it was.
 * Until `final`, a title is left for the picture still being made for it.
 * Nothing joins while the record's phase locks the line-up. Returns how many
 * pairs were made.
 */
export async function joinWaitingTitles(
  tx: Tx,
  publishRecordId: string,
  final = false,
): Promise<number> {
  const state = await loadState(tx, publishRecordId)
  if (!state) return 0
  let joined = 0
  if (state.waiting.length > 0 && !variantLocked(state.record, state.variants.length)) {
    const places = await placesOf(tx, publishRecordId, state)
    const inPairs = new Set(state.variants.map((v) => v.thumbnailId))
    const now = new Date()
    const rows = await tx
      .select()
      .from(thumbnails)
      .where(eq(thumbnails.publishRecordId, publishRecordId))
    const unused = rows
      .filter((row) => !inPairs.has(row.id))
      .map((row) => ({
        id: row.id,
        position: row.position,
        ready: row.state === 'ready' && row.composedKey !== null,
        pending: thumbnailInFlight(row, now),
        pairedTitleId: row.pairedTitleId,
      }))
    const joins = joinWaiting(places, unused, final)
    if (joins.length > 0) {
      await clearHeldResults(tx, publishRecordId, state)
      const order = refsOf(places)
      for (const { thumbnailId, titleId } of joins) {
        await insertPair(tx, publishRecordId, order, { thumbnailId, titleId })
      }
      await writePlaces(tx, publishRecordId, order)
      await syncOnVideo(tx, publishRecordId)
      joined = joins.length
    }
  }
  return joined
}

/**
 * Chooses a title for the next free place. It waits there until a finished
 * picture takes it, which may be at once. A title already chosen is fine.
 */
export async function chooseTitle(
  db: Database,
  publishRecordId: string,
  titleId: string,
): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    if (!state || state.record.targetType !== 'master') return { ok: false, reason: 'missing' }
    if (!(await titleIdsOf(tx, publishRecordId)).has(titleId)) {
      return { ok: false, reason: 'missing' }
    }
    const places = await placesOf(tx, publishRecordId, state)
    if (places.some((p) => p.titleId === titleId)) return { ok: true }
    if (variantLocked(state.record, state.variants.length)) return { ok: false, reason: 'locked' }
    if (places.length >= VARIANTS_MAX) return { ok: false, reason: 'full' }

    await clearHeldResults(tx, publishRecordId, state)
    await writePlaces(tx, publishRecordId, [...refsOf(places), { titleId }])
    await joinWaitingTitles(tx, publishRecordId)
    return { ok: true }
  })
}

/**
 * Takes a title out of the places: it stops waiting, or every pair that uses
 * it goes. The pictures stay. Refused when one of those pairs is locked.
 */
export async function takeTitleOut(
  db: Database,
  publishRecordId: string,
  titleId: string,
): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    if (!state) return { ok: false, reason: 'missing' }
    const going = state.variants.filter((v) => v.titleId === titleId)
    if (going.some((v) => variantLocked(state.record, v.position))) {
      return { ok: false, reason: 'locked' }
    }
    const places = await placesOf(tx, publishRecordId, state)
    if (going.length > 0) {
      await clearHeldResults(tx, publishRecordId, state)
      await tx.delete(publishVariants).where(
        inArray(
          publishVariants.id,
          going.map((v) => v.id),
        ),
      )
    }
    await writePlaces(tx, publishRecordId, refsOf(places.filter((p) => p.titleId !== titleId)))
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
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

/** A thumbnail and a title become a variant: in the place the title waits in, else the next. */
export async function addVariant(
  db: Database,
  publishRecordId: string,
  input: VariantInput,
): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    if (!state) return { ok: false, reason: 'missing' }
    if (variantLocked(state.record, state.variants.length)) return { ok: false, reason: 'locked' }
    const places = await placesOf(tx, publishRecordId, state)
    const waits = places.some((p) => p.kind === 'waiting' && p.titleId === input.titleId)
    if (places.length >= VARIANTS_MAX && !waits) return { ok: false, reason: 'full' }
    const refused = await checkPair(tx, publishRecordId, input)
    if (refused) return { ok: false, reason: refused }
    if (duplicateVariant(state.variants, input)) return { ok: false, reason: 'duplicate' }

    await clearHeldResults(tx, publishRecordId, state)
    const order = refsOf(places)
    await insertPair(tx, publishRecordId, order, input)
    await writePlaces(tx, publishRecordId, order)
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

/** Points a variant at another thumbnail and title. A title that was waiting stops waiting. */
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
    const places = await placesOf(tx, publishRecordId, state)
    await writePlaces(
      tx,
      publishRecordId,
      refsOf(places.filter((p) => p.kind === 'pair' || p.titleId !== input.titleId)),
    )
    await tx.update(publishVariants).set(input).where(eq(publishVariants.id, variantId))
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

/**
 * The variant takes the first place; the rest, waiting titles included, move
 * down in order. Only while the record is open.
 */
export async function moveVariantFirst(db: Database, variantId: string): Promise<LineUpResult> {
  return db.transaction(async (tx): Promise<LineUpResult> => {
    const publishRecordId = await variantRecordId(tx, variantId)
    if (!publishRecordId) return { ok: false, reason: 'missing' }
    await lockRecord(tx, publishRecordId)
    const state = await loadState(tx, publishRecordId)
    const variant = state?.variants.find((v) => v.id === variantId)
    if (!state || !variant) return { ok: false, reason: 'missing' }
    if (phaseOf(state.record) !== 'open') return { ok: false, reason: 'locked' }
    const places = await placesOf(tx, publishRecordId, state)
    const isIt = (p: TitlePlace) => p.kind === 'pair' && p.variantId === variantId
    if (places.findIndex(isIt) === 0) return { ok: true }

    await clearHeldResults(tx, publishRecordId, state)
    await writePlaces(tx, publishRecordId, [
      { variantId },
      ...refsOf(places.filter((p) => !isIt(p))),
    ])
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

/** Takes a variant out; the places after it close up. Its picture joins nothing by itself. */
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
    const places = await placesOf(tx, publishRecordId, state)
    await tx.delete(publishVariants).where(eq(publishVariants.id, variantId))
    await writePlaces(
      tx,
      publishRecordId,
      refsOf(places.filter((p) => p.kind === 'waiting' || p.variantId !== variantId)),
    )
    await syncOnVideo(tx, publishRecordId)
    return { ok: true }
  })
}

/**
 * Fills the free places from the thumbnails' own pairings, in card order: each
 * thumbnail that is ready with an image, is used by no variant and has a paired
 * title becomes the next variant, until the three places are taken. A waiting
 * title holds its place, so it is not free; the picture made for it takes it.
 * Returns how many were added.
 */
async function fillPlaces(tx: Tx, publishRecordId: string): Promise<number> {
  const state = await loadState(tx, publishRecordId)
  if (!state) return 0
  const titleIds = await titleIdsOf(tx, publishRecordId)
  const order = refsOf(await placesOf(tx, publishRecordId, state))
  const waits = (titleId: string) =>
    order.some((ref) => 'titleId' in ref && ref.titleId === titleId)
  const rows = await tx
    .select()
    .from(thumbnails)
    .where(eq(thumbnails.publishRecordId, publishRecordId))
    .orderBy(asc(thumbnails.position), asc(thumbnails.createdAt))

  const inPairs = new Set(state.variants.map((v) => v.thumbnailId))
  let added = 0
  for (const row of rows) {
    if (variantLocked(state.record, state.variants.length + added)) break
    if (inPairs.has(row.id) || row.state !== 'ready' || !row.composedKey) continue
    if (row.pairedTitleId === null || !titleIds.has(row.pairedTitleId)) continue
    if (order.length >= VARIANTS_MAX && !waits(row.pairedTitleId)) continue
    if (added === 0) await clearHeldResults(tx, publishRecordId, state)
    await insertPair(tx, publishRecordId, order, {
      thumbnailId: row.id,
      titleId: row.pairedTitleId,
    })
    added += 1
  }
  if (added > 0) await writePlaces(tx, publishRecordId, order)
  await syncOnVideo(tx, publishRecordId)
  return added
}

/** Fills the free places from the thumbnails' own pairings (`fillPlaces`). */
export async function lineUpPairs(
  db: Database,
  publishRecordId: string,
): Promise<{ added: number }> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    return { added: await fillPlaces(tx, publishRecordId) }
  })
}

/**
 * The end of a set run: what still waits takes a finished picture whatever it
 * was made for, then free places fill from the pictures' own titles.
 */
export async function settleSet(db: Database, publishRecordId: string): Promise<{ added: number }> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const joined = await joinWaitingTitles(tx, publishRecordId, true)
    return { added: joined + (await fillPlaces(tx, publishRecordId)) }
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
