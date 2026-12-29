import {
  THUMBNAILS_MAX,
  THUMBNAIL_STALE_MS,
  replaceableThumbnails,
  thumbnailInFlight,
  thumbnailLocked,
} from '@boom-busters/schemas'
import type { PlannedPackage } from '@boom-busters/schemas'
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { Database } from './client'
import {
  joinWaitingTitles,
  lineUpState,
  listVariants,
  syncOnVideo,
  waitingTitleIds,
} from './line-up'
import { lockRecord } from './publish-lock'
import type { Tx } from './publish-lock'
import { publishRecords, publishVariants, thumbnails, titleCandidates } from './schema'
import type { ThumbnailRow } from './schema'
import { upsertTitleCandidate } from './title-candidates'

/**
 * A master's thumbnails (generated and uploaded). Two rules with teeth:
 *
 * 1. **`publish_records.uploaded_thumb_keys` stays the only thing the upload
 *    runner reads.** For a master its one writer is `syncOnVideo` in
 *    `./line-up`, which every line-up change and every landing composite ends
 *    with, inside the same transaction and under the record's lock. Nothing in
 *    this file writes that column for a master.
 * 2. **At most three thumbnails exist.** A generation plans only the places
 *    free, counted under a row lock on the publish record, so two simultaneous
 *    plans cannot both fill the same place.
 */

type Executor = Database | Tx

export type ThumbnailPatch = Partial<
  Omit<typeof thumbnails.$inferInsert, 'id' | 'publishRecordId' | 'createdAt'>
>

/** Every package of one record, in the order the owner arranged them. */
export async function listThumbnails(
  db: Executor,
  publishRecordId: string,
): Promise<ThumbnailRow[]> {
  return db
    .select()
    .from(thumbnails)
    .where(eq(thumbnails.publishRecordId, publishRecordId))
    .orderBy(asc(thumbnails.position), asc(thumbnails.createdAt))
}

export async function getThumbnail(db: Executor, id: string): Promise<ThumbnailRow | undefined> {
  const [row] = await db.select().from(thumbnails).where(eq(thumbnails.id, id))
  return row
}

/**
 * Merges a patch into the record's `metadata` in SQL (`metadata || patch`), so
 * the owner's draft fields saved a moment ago are never overwritten by a stale
 * read. Never read the metadata and write the whole object back.
 */
export async function mergePublishMetadata(
  db: Executor,
  publishRecordId: string,
  patch: Record<string, unknown>,
  removeKeys: readonly string[] = [],
): Promise<void> {
  let merged = sql`(${publishRecords.metadata} || ${JSON.stringify(patch)}::jsonb)`
  for (const key of removeKeys) merged = sql`(${merged} - ${key}::text)`
  await db
    .update(publishRecords)
    .set({ metadata: merged, updatedAt: new Date() })
    .where(eq(publishRecords.id, publishRecordId))
}

const SET_REQUESTED_KEY = 'thumbnailSetRequestedAt'

/**
 * Takes the right to plan a set, so a second "Generate a set" before the first
 * plan has written its rows cannot buy the set twice. Under the record's lock:
 * refused when a claim younger than `THUMBNAIL_STALE_MS` stands or any package is
 * in flight; otherwise stamps `metadata.thumbnailSetRequestedAt` (merged in
 * SQL) and returns true.
 */
export async function claimThumbnailSetRequest(
  db: Database,
  publishRecordId: string,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const [record] = await tx
      .select({
        claimed: sql<string | null>`${publishRecords.metadata}->>'thumbnailSetRequestedAt'`,
      })
      .from(publishRecords)
      .where(eq(publishRecords.id, publishRecordId))
    if (!record) return false
    const claimedAt = record.claimed === null ? Number.NaN : Date.parse(record.claimed)
    if (!Number.isNaN(claimedAt) && now.getTime() - claimedAt <= THUMBNAIL_STALE_MS) return false
    const rows = await listThumbnails(tx, publishRecordId)
    if (rows.some((row) => thumbnailInFlight(row, now))) return false
    await mergePublishMetadata(tx, publishRecordId, { [SET_REQUESTED_KEY]: now.toISOString() })
    return true
  })
}

/** Gives the claim back: the plan finished, the send failed or the run died. */
export async function clearThumbnailSetRequest(
  db: Executor,
  publishRecordId: string,
): Promise<void> {
  await mergePublishMetadata(db, publishRecordId, {}, [SET_REQUESTED_KEY])
}

/**
 * A stopped project's thumbnail work ends with it: the master record's claim is
 * given back and every package still planned or painting is failed with the
 * reason, so Generate is not blocked for fifteen minutes by a run that was
 * cancelled and will never report. Finished packages are left as they are.
 */
export async function releaseThumbnailWork(
  db: Database,
  projectId: string,
  reason: string,
): Promise<void> {
  const [record] = await db
    .select({
      id: publishRecords.id,
      claimed: sql<string | null>`${publishRecords.metadata}->>'thumbnailSetRequestedAt'`,
    })
    .from(publishRecords)
    .where(and(eq(publishRecords.targetType, 'master'), eq(publishRecords.targetId, projectId)))
  if (!record) return
  // Only a record that holds a claim is written: the clear stamps `updatedAt`,
  // which a live video's "went public" date can fall back to.
  if (record.claimed !== null) await clearThumbnailSetRequest(db, record.id)
  await db
    .update(thumbnails)
    .set({ state: 'failed', error: reason, updatedAt: new Date() })
    .where(
      and(
        eq(thumbnails.publishRecordId, record.id),
        inArray(thumbnails.state, ['planned', 'painting']),
      ),
    )
}

async function nextPosition(tx: Tx, publishRecordId: string): Promise<number> {
  const [row] = await tx
    .select({ highest: sql<number | null>`max(${thumbnails.position})` })
    .from(thumbnails)
    .where(eq(thumbnails.publishRecordId, publishRecordId))
  return row?.highest === null || row?.highest === undefined ? 0 : row.highest + 1
}

/**
 * A fresh plan replaces the generated thumbnails no variant uses, and never an
 * uploaded one or one the line-up holds. Under the record's lock: the
 * replaceable rows are deleted, the places free then are `THUMBNAILS_MAX` less
 * the rows that remain, and only that many of `planned` (in order) are
 * inserted; `cut` is how many were left out. `orphanedKeys` are the images of
 * the rows deleted, for the caller to remove from storage.
 */
export async function replaceUnusedGenerated(
  db: Database,
  publishRecordId: string,
  planned: PlannedPackage[],
): Promise<{ inserted: ThumbnailRow[]; orphanedKeys: string[]; cut: number }> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const rows = await listThumbnails(tx, publishRecordId)
    const variants = await listVariants(tx, publishRecordId)
    const replaceable = replaceableThumbnails(rows, variants)
    const deleted =
      replaceable.length === 0
        ? []
        : await tx.delete(thumbnails).where(inArray(thumbnails.id, replaceable)).returning({
            pictureKey: thumbnails.pictureKey,
            previousPictureKey: thumbnails.previousPictureKey,
            composedKey: thumbnails.composedKey,
            pairedTitleId: thumbnails.pairedTitleId,
          })
    const orphanedKeys = deleted.flatMap((row) =>
      [row.pictureKey, row.previousPictureKey, row.composedKey].filter(
        (key): key is string => key !== null,
      ),
    )
    const wasPaired = [
      ...new Set(deleted.flatMap((row) => (row.pairedTitleId === null ? [] : [row.pairedTitleId]))),
    ]

    const free = Math.max(0, THUMBNAILS_MAX - (rows.length - replaceable.length))
    const kept = planned.slice(0, free)
    const first = await nextPosition(tx, publishRecordId)
    const inserted = kept.length === 0 ? [] : await insertPlanned(tx, publishRecordId, kept, first)
    await removeOrphanedTitles(tx, publishRecordId, wasPaired)
    return { inserted, orphanedKeys, cut: planned.length - kept.length }
  })
}

/** Inserts the planned rows, each paired with the candidate holding its title (made when none does). */
async function insertPlanned(
  tx: Tx,
  publishRecordId: string,
  planned: PlannedPackage[],
  first: number,
): Promise<ThumbnailRow[]> {
  const inserted = await tx
    .insert(thumbnails)
    .values(
      planned.map((item, index) => ({
        publishRecordId,
        position: first + index,
        source: 'generated' as const,
        state: 'planned' as const,
        idea: item.idea,
        angle: item.angle,
        headline: item.headline,
        highlight: item.highlight ?? '',
        picture: item.picture,
        claimIds: item.claimIds,
        depicts: item.picture.depicts,
        textSide: item.picture.textSide,
      })),
    )
    .returning()
  inserted.sort((a, b) => a.position - b.position)
  const paired: ThumbnailRow[] = []
  for (const row of inserted) {
    const title = planned[row.position - first]?.title ?? ''
    if (title.trim() === '') {
      paired.push(row)
      continue
    }
    const candidate = await upsertTitleCandidate(tx, publishRecordId, title, 'thumbnail')
    const [updated] = await tx
      .update(thumbnails)
      .set({ pairedTitleId: candidate.id })
      .where(eq(thumbnails.id, row.id))
      .returning()
    paired.push(updated ?? { ...row, pairedTitleId: candidate.id })
  }
  return paired
}

/**
 * Deletes the `thumbnail` candidates that were paired with rows just deleted
 * and are now paired with no row, used by no variant and not chosen for a
 * place. Searched and owner titles are never touched.
 */
async function removeOrphanedTitles(
  tx: Tx,
  publishRecordId: string,
  candidateIds: string[],
): Promise<void> {
  const waiting = await waitingTitleIds(tx, publishRecordId)
  const going = candidateIds.filter((id) => !waiting.includes(id))
  if (going.length === 0) return
  await tx
    .delete(titleCandidates)
    .where(
      and(
        inArray(titleCandidates.id, going),
        eq(titleCandidates.publishRecordId, publishRecordId),
        eq(titleCandidates.origin, 'thumbnail'),
        sql`not exists (select 1 from ${thumbnails} where ${thumbnails.pairedTitleId} = ${titleCandidates.id})`,
        sql`not exists (select 1 from ${publishVariants} where ${publishVariants.titleId} = ${titleCandidates.id})`,
      ),
    )
}

export async function updateThumbnail(
  db: Executor,
  id: string,
  patch: ThumbnailPatch,
): Promise<ThumbnailRow | undefined> {
  const [row] = await db.update(thumbnails).set(patch).where(eq(thumbnails.id, id)).returning()
  return row
}

/** The owner's own picture, as a ready thumbnail after the last one. A waiting title takes it. */
export async function addUploadedThumbnail(
  db: Database,
  publishRecordId: string,
  key: string,
): Promise<ThumbnailRow> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const [row] = await tx
      .insert(thumbnails)
      .values({
        publishRecordId,
        position: await nextPosition(tx, publishRecordId),
        source: 'uploaded',
        state: 'ready',
        composedKey: key,
      })
      .returning()
    if (!row) throw new Error('The uploaded package could not be created')
    await joinWaitingTitles(tx, publishRecordId)
    return row
  })
}

/**
 * Deletes a thumbnail unless a variant uses it (`in-use`). In the same
 * transaction, under the record's lock, its paired candidate goes too when that
 * candidate came from a thumbnail and no variant and no other thumbnail uses
 * it. `orphanedKeys` are its images, for the caller to remove from storage.
 * It never touches `uploaded_thumb_keys` or `metadata.title`: a thumbnail no
 * variant uses is on neither.
 */
export async function removeThumbnail(
  db: Database,
  id: string,
): Promise<{ ok: true; orphanedKeys: string[] } | { ok: false; reason: 'missing' | 'in-use' }> {
  return db.transaction(async (tx) => {
    const found = await getThumbnail(tx, id)
    if (!found) return { ok: false as const, reason: 'missing' as const }
    await lockRecord(tx, found.publishRecordId)
    const variants = await listVariants(tx, found.publishRecordId)
    if (variants.some((variant) => variant.thumbnailId === id)) {
      return { ok: false as const, reason: 'in-use' as const }
    }
    const [removed] = await tx.delete(thumbnails).where(eq(thumbnails.id, id)).returning()
    if (!removed) return { ok: false as const, reason: 'missing' as const }
    if (removed.pairedTitleId !== null) {
      await removeOrphanedTitles(tx, removed.publishRecordId, [removed.pairedTitleId])
    }
    return {
      ok: true as const,
      orphanedKeys: [removed.pictureKey, removed.previousPictureKey, removed.composedKey].filter(
        (key): key is string => key !== null,
      ),
    }
  })
}

/**
 * Lands a finished composite, the one write a compose makes. Under the record's
 * lock it re-reads the thumbnail and the line-up, so a change that happened
 * while the browser worked is seen:
 * - the thumbnail is gone: nothing lands, the new object is for deletion;
 * - the thumbnail is locked at that moment (`thumbnailLocked`): nothing
 *   changes (a late composite never alters what is on YouTube or in a test),
 *   the new object is for deletion, and a `painting` row that already has a
 *   composite goes back to `ready`;
 * - otherwise the composite lands (`composedKey`, `warnings`, `ready`) and
 *   `joinWaitingTitles` gives it to a title that waits for one, and
 *   `syncOnVideo` re-points the record when this is variant 1's thumbnail.
 * `deleteKeys` are the objects to remove from storage afterwards: the old
 * composite when it is a different object.
 */
export async function landComposedThumbnail(
  db: Database,
  thumbnailId: string,
  input: { composedKey: string; warnings: string[] },
): Promise<{ landed: boolean; deleteKeys: string[] }> {
  return db.transaction(async (tx) => {
    const found = await getThumbnail(tx, thumbnailId)
    if (!found) return { landed: false, deleteKeys: [input.composedKey] }
    await lockRecord(tx, found.publishRecordId)
    const row = await getThumbnail(tx, thumbnailId)
    if (!row) return { landed: false, deleteKeys: [input.composedKey] }
    const { record, variants } = await lineUpState(tx, row.publishRecordId)

    const old = row.composedKey
    const sameObject = old === input.composedKey
    if (thumbnailLocked(record, variants, thumbnailId)) {
      if (row.state === 'painting' && old !== null) {
        await tx
          .update(thumbnails)
          .set({ state: 'ready', error: null })
          .where(eq(thumbnails.id, thumbnailId))
      }
      return { landed: false, deleteKeys: sameObject ? [] : [input.composedKey] }
    }

    await tx
      .update(thumbnails)
      .set({
        composedKey: input.composedKey,
        warnings: input.warnings,
        state: 'ready',
        error: null,
      })
      .where(eq(thumbnails.id, thumbnailId))
    await joinWaitingTitles(tx, row.publishRecordId)
    await syncOnVideo(tx, row.publishRecordId)
    return { landed: true, deleteKeys: old !== null && !sameObject ? [old] : [] }
  })
}

/**
 * Lands a newly painted picture. Under the record's lock and a lock on the
 * thumbnail row, the picture it replaces becomes `previousPictureKey` and the
 * state goes to `painting` (the composite follows). The same key rotates
 * nothing. A thumbnail that is locked at that moment (`thumbnailLocked`) stores
 * nothing: `landed` is false, the new object is for deletion (unless it is the
 * stored picture) and a `painting` row with a composite goes back to `ready`.
 * `deleteKeys` are the objects to remove from storage afterwards: the old
 * previous picture when neither key of the row names it now, or the new object
 * when the thumbnail is gone or locked.
 *
 * `depicts` is who the new picture shows. The row's `depicts` describes the
 * stored picture, so it changes here and nowhere earlier, and the people of the
 * picture it replaces go to `previousDepicts` with that picture. Left out, the
 * new picture shows who the old one did.
 */
export async function landPaintedPicture(
  db: Database,
  thumbnailId: string,
  pictureKey: string,
  options: { depicts?: string[] } = {},
): Promise<{ landed: boolean; deleteKeys: string[] }> {
  return db.transaction(async (tx) => {
    const found = await getThumbnail(tx, thumbnailId)
    if (!found) return { landed: false, deleteKeys: [pictureKey] }
    await lockRecord(tx, found.publishRecordId)
    const [row] = await tx
      .select()
      .from(thumbnails)
      .where(eq(thumbnails.id, thumbnailId))
      .for('update')
    if (!row) return { landed: false, deleteKeys: [pictureKey] }
    const { record, variants } = await lineUpState(tx, row.publishRecordId)
    if (thumbnailLocked(record, variants, thumbnailId)) {
      if (row.state === 'painting' && row.composedKey !== null) {
        await tx
          .update(thumbnails)
          .set({ state: 'ready', error: null })
          .where(eq(thumbnails.id, thumbnailId))
      }
      return { landed: false, deleteKeys: row.pictureKey === pictureKey ? [] : [pictureKey] }
    }
    const depicts = options.depicts ?? row.depicts

    if (row.pictureKey === pictureKey) {
      await tx
        .update(thumbnails)
        .set({ state: 'painting', error: null, depicts })
        .where(eq(thumbnails.id, thumbnailId))
      return { landed: true, deleteKeys: [] }
    }

    await tx
      .update(thumbnails)
      .set({
        pictureKey,
        previousPictureKey: row.pictureKey,
        depicts,
        // A first picture replaces none, so there are no people to keep.
        previousDepicts: row.pictureKey === null ? [] : row.depicts,
        state: 'painting',
        error: null,
      })
      .where(eq(thumbnails.id, thumbnailId))
    const older = row.previousPictureKey
    const stillNamed = older === pictureKey || older === row.pictureKey
    return { landed: true, deleteKeys: older !== null && !stillNamed ? [older] : [] }
  })
}

/**
 * Swaps the picture and the previous picture, and the people each shows, in one
 * statement (Postgres reads every `SET` expression from the old row). Undefined
 * when there is no previous picture, or no such package.
 */
export async function swapThumbnailPictures(
  db: Executor,
  thumbnailId: string,
  patch: Pick<ThumbnailPatch, 'state' | 'error'> = {},
): Promise<ThumbnailRow | undefined> {
  const [row] = await db
    .update(thumbnails)
    .set({
      pictureKey: thumbnails.previousPictureKey,
      previousPictureKey: thumbnails.pictureKey,
      depicts: thumbnails.previousDepicts,
      previousDepicts: thumbnails.depicts,
      ...patch,
    })
    .where(and(eq(thumbnails.id, thumbnailId), isNotNull(thumbnails.previousPictureKey)))
    .returning()
  return row
}
