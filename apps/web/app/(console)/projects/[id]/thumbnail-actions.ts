'use server'

import { createHash } from 'node:crypto'
import {
  claimThumbnailSetRequest,
  clearThumbnailSetRequest,
  ensurePublishRecord,
  getThumbnail,
  landPaintedPicture,
  listCastMembers,
  listDismissedCastNames,
  listThumbnails,
  listVariants,
  publishRecords,
  removeThumbnail,
  swapThumbnailPictures,
  updateThumbnail,
  visualCredentials,
} from '@boom-busters/db'
import type { PublishRecordRow, ThumbnailRow } from '@boom-busters/db'
import {
  HIGHLIGHT_MAX,
  THUMBNAIL_IDEAS,
  UlidSchema,
  benchLocked,
  changeNoteIssue,
  freePlaces,
  headlineHighlight,
  ownerBrief,
  thumbnailInFlight,
  thumbnailLocked,
  setBeingPlanned,
} from '@boom-busters/schemas'
import type { PictureBrief, ThumbnailIdea } from '@boom-busters/schemas'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { eq } from 'drizzle-orm'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import {
  completeFrozenBible,
  parseTarget,
  projectIdOf,
  requireOwner,
  textRunReason,
} from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'
import { metadataGrounding } from '@/lib/publish-grounding'
import { deleteObject, putObject, storageConfigured, thumbnailPictureKey } from '@/lib/storage'
import { readThumbnailUpload } from '@/lib/thumbnail-upload-file'
import { inngest } from '@/inngest/client'
import { events } from '@/inngest/events'

/**
 * The Publish card's thumbnail buttons (design 2026-11-24, 7.1 and 7.7). The
 * actions only validate, write rows and send an event; the slow work (planning,
 * painting, composing) is the `thumbnail-set-runner`'s. Masters only.
 *
 * Every action that takes a thumbnail id derives the project and the record from
 * the thumbnail, never from the client, and applies the line-up's lock rules to
 * it: nothing changes while the video uploads, and a thumbnail that is on
 * YouTube or in a test can no longer change here.
 */

// Words the card shows; copied verbatim from the design and the task brief.
const SHORT_REFUSAL = "Generated sets are for the full film. A Short's thumbnail is an upload."
const IN_FLIGHT_REFUSAL = 'A set is being made. Wait for it to finish.'
const NOT_COMPOSED_REFUSAL = 'Compose this thumbnail again first. It is free.'
const UNKNOWN_THUMBNAIL = 'Unknown thumbnail'
const HEADLINE_MAX = 60
const BENCH_REFUSAL = 'The video is uploading. Wait for it to finish.'
const LOCKED_REFUSAL = 'This is on YouTube or in a test. It can no longer change here.'
const ALL_HELD_REFUSAL =
  'All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.'
const IN_LINE_UP_REFUSAL = 'That thumbnail is in the line-up. Take it out first.'
const HIGHLIGHT_REFUSAL = 'The highlight must be words from the headline.'

/** Whether a Generate claim on this record is fresh: the set is still being planned. */
function planning(record: PublishRecordRow, now: Date): boolean {
  // The one key, read on its own: a draft another field makes unreadable still holds its claim.
  const claimed = (record.metadata as Record<string, unknown>)['thumbnailSetRequestedAt']
  return setBeingPlanned(typeof claimed === 'string' ? claimed : undefined, now)
}

const unknownThumbnail = (): ActionResult => ({ ok: false, error: UNKNOWN_THUMBNAIL })

/** A thumbnail with the master record it belongs to, once the lock rules have passed. */
type Loaded = { row: ThumbnailRow; record: PublishRecordRow; projectId: string }

async function loadPackage(
  thumbnailId: string,
  // A label on an uploaded thumbnail changes nothing on YouTube: only the bench lock applies.
  options: { labelOnly?: boolean } = {},
): Promise<Loaded | ActionResult> {
  if (!UlidSchema.safeParse(thumbnailId).success) return unknownThumbnail()
  const row = await getThumbnail(db, thumbnailId)
  if (!row) return unknownThumbnail()
  const [record] = await db
    .select()
    .from(publishRecords)
    .where(eq(publishRecords.id, row.publishRecordId))
  if (!record || record.targetType !== 'master') return unknownThumbnail()
  const projectId = await projectIdOf('master', record.targetId)
  if (!projectId) return unknownThumbnail()
  if (benchLocked(record)) return { ok: false, error: BENCH_REFUSAL }
  if (!options.labelOnly) {
    const variants = await listVariants(db, record.id)
    if (thumbnailLocked(record, variants, thumbnailId)) {
      return { ok: false, error: LOCKED_REFUSAL }
    }
  }
  return { row, record, projectId }
}

const isLoaded = (value: Loaded | ActionResult): value is Loaded => 'row' in value

/** Sends one event for a package; a failure to reach Inngest is said in words. */
async function sendPackageEvent(
  loaded: Loaded,
  mode: 'paint' | 'compose' | 'change',
  extra: { note?: string; baseKey?: string | null } = {},
): Promise<ActionResult | null> {
  try {
    await inngest.send(
      events.thumbnailSetRequested.create({
        projectId: loaded.projectId,
        targetId: loaded.record.targetId,
        mode,
        thumbnailId: loaded.row.id,
        // Only what was given: a compose carries neither key.
        ...(extra.note === undefined ? {} : { note: extra.note }),
        ...(extra.baseKey === undefined ? {} : { baseKey: extra.baseKey }),
      }),
    )
    return null
  } catch (error) {
    console.error('[thumbnails] could not request the work', error)
    return { ok: false, error: 'Could not reach Inngest to start the work.' }
  }
}

async function deleteOrphans(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    try {
      await deleteObject(key)
    } catch {
      // Bytes left behind cost fractions of a cent; no row points at them.
    }
  }
}

export async function generateThumbnailSet(
  targetType: string,
  targetId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  if (targetType === 'short') return { ok: false, error: SHORT_REFUSAL }
  const projectId = await projectIdOf('master', targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const record = await ensurePublishRecord(db, 'master', targetId)
  if (benchLocked(record)) return { ok: false, error: BENCH_REFUSAL }
  // The planner takes the best title, and a run may be writing and scoring them now.
  const writing = textRunReason(record)
  if (writing) return { ok: false, error: writing }

  const rows = await listThumbnails(db, record.id)
  if (freePlaces(rows, await listVariants(db, record.id)) === 0) {
    return { ok: false, error: ALL_HELD_REFUSAL }
  }
  const now = new Date()
  if (rows.some((row) => thumbnailInFlight(row, now))) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }

  const bibleGate = await completeFrozenBible(projectId)
  if (!('frozen' in bibleGate)) return bibleGate

  if (!mockProvidersEnabled()) {
    const provider = bibleGate.frozen.settings.modelRouting.thumbnails.provider
    const keys = await visualCredentials(db, env.SECRETS_ENCRYPTION_KEY)
    const stored = provider === 'google' ? keys.google : keys.fal
    if (!stored) {
      const name = provider === 'google' ? 'Gemini' : 'fal.ai'
      return {
        ok: false,
        error: `Thumbnails run on ${name}, but no ${name} key is stored in Settings, Connections.`,
      }
    }
    if ((await metadataGrounding(projectId)).claims.length === 0) {
      return { ok: false, error: 'There are no verified claims to build a thumbnail on.' }
    }
  }

  // The plan writes no rows for 10 to 30 seconds: until it does, this claim is
  // what tells a second press that a set is being made.
  if (!(await claimThumbnailSetRequest(db, record.id, now))) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }
  try {
    // The run plans only while the record still holds this stamp.
    await inngest.send(
      events.thumbnailSetRequested.create({
        projectId,
        targetId,
        mode: 'set',
        requestedAt: now.toISOString(),
      }),
    )
  } catch (error) {
    console.error('[thumbnails] could not request the set', error)
    await clearThumbnailSetRequest(db, record.id)
    return { ok: false, error: 'Could not reach Inngest to start the set.' }
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * Paints a generated package's picture again. With a `brief` that differs from
 * the stored one, the owner's words become the package's brief first: the cast
 * members they name are who the picture shows, and the planner's film stills,
 * chosen for its own scene, no longer travel.
 */
export async function regenerateThumbnailPicture(
  thumbnailId: string,
  brief?: { subject: string; framing: string },
): Promise<ActionResult> {
  await requireOwner()
  // A server action takes whatever the client sends.
  if (
    brief !== undefined &&
    (typeof brief !== 'object' ||
      brief === null ||
      typeof brief.subject !== 'string' ||
      typeof brief.framing !== 'string')
  ) {
    return { ok: false, error: 'Write what the picture shows.' }
  }
  const loaded = await loadPackage(thumbnailId)
  if (!isLoaded(loaded)) return loaded
  const { row } = loaded
  if (row.source !== 'generated') {
    return { ok: false, error: 'Only a generated thumbnail has a picture to paint again.' }
  }
  const now = new Date()
  if (thumbnailInFlight(row, now) || planning(loaded.record, now)) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }
  // A picture the owner has not seen composed must not become the previous one.
  if (row.pictureKey !== null && row.state !== 'ready') {
    return { ok: false, error: NOT_COMPOSED_REFUSAL }
  }

  // Fields the owner opened and left alone are not a new brief: the planner's stills stay.
  const subject = brief?.subject.trim() ?? ''
  const framing = brief?.framing.trim() ?? ''
  const rewritten =
    brief !== undefined &&
    (row.picture === null || subject !== row.picture.subject || framing !== row.picture.framing)

  // Only the brief is written here. Who the picture on screen shows (`depicts`) stays
  // as it is until the new picture lands: a failed paint, or going back to the
  // previous picture, must leave the people the stored picture really shows.
  let picture: PictureBrief | null = row.picture
  if (rewritten) {
    const [cast, dismissed] = await Promise.all([
      listCastMembers(db, loaded.projectId),
      listDismissedCastNames(db, loaded.projectId),
    ])
    const { shown, issue } = ownerBrief({
      subject,
      framing,
      cast: cast.map((member) => ({ name: member.name, hasPortrait: member.photos.length > 0 })),
      dismissed: dismissed.map((name) => ({ name })),
    })
    if (issue) return { ok: false, error: issue }
    picture = {
      textSide: row.picture?.textSide ?? (row.textSide === 'right' ? 'right' : 'left'),
      subject,
      framing,
      stillSlotIds: [],
      depicts: shown,
    }
  }

  // Marked at once, so a second click before the run starts is refused. The brief
  // goes in with the mark: the card never holds one no paint was asked for.
  await updateThumbnail(db, thumbnailId, {
    state: 'painting',
    error: null,
    ...(rewritten ? { picture } : {}),
  })
  // The run paints only while the row still holds the picture it was asked to replace.
  const failed = await sendPackageEvent(loaded, 'paint', { baseKey: row.pictureKey })
  if (failed) {
    await updateThumbnail(db, thumbnailId, {
      state: row.state,
      error: row.error,
      ...(rewritten ? { picture: row.picture } : {}),
    })
    return failed
  }

  revalidatePath(`/projects/${loaded.projectId}`)
  return { ok: true }
}

/** Asks for a change to a generated package's stored picture, in the owner's words. */
export async function changeThumbnailPicture(
  thumbnailId: string,
  note: string,
): Promise<ActionResult> {
  await requireOwner()
  // A server action takes whatever the client sends.
  if (typeof note !== 'string') return { ok: false, error: 'Write what to change.' }
  const loaded = await loadPackage(thumbnailId)
  if (!isLoaded(loaded)) return loaded
  const { row } = loaded
  if (row.source !== 'generated' || row.pictureKey === null) {
    return { ok: false, error: 'There is no picture to change. Regenerate the picture.' }
  }
  const now = new Date()
  if (thumbnailInFlight(row, now) || planning(loaded.record, now)) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }
  if (row.state !== 'ready') return { ok: false, error: NOT_COMPOSED_REFUSAL }

  // The cast the way the planner vets it: those still in, and those removed.
  const [cast, dismissed] = await Promise.all([
    listCastMembers(db, loaded.projectId),
    listDismissedCastNames(db, loaded.projectId),
  ])
  const issue = changeNoteIssue({
    note,
    depicts: row.depicts,
    cast,
    dismissed: dismissed.map((name) => ({ name })),
  })
  if (issue) return { ok: false, error: issue }

  await updateThumbnail(db, thumbnailId, { state: 'painting', error: null })
  const failed = await sendPackageEvent(loaded, 'change', {
    note: note.trim(),
    baseKey: row.pictureKey,
  })
  if (failed) {
    await updateThumbnail(db, thumbnailId, { state: row.state, error: row.error })
    return failed
  }

  revalidatePath(`/projects/${loaded.projectId}`)
  return { ok: true }
}

/**
 * Puts the previous picture back: the two swap, and the type is set on the one
 * now in place. The in-flight check before the swap and the compose after it are
 * what keep the swap safe without a lock.
 */
export async function switchThumbnailPicture(thumbnailId: string): Promise<ActionResult> {
  await requireOwner()
  const loaded = await loadPackage(thumbnailId)
  if (!isLoaded(loaded)) return loaded
  const { row } = loaded
  if (row.source !== 'generated' || row.previousPictureKey === null) {
    return { ok: false, error: 'There is no previous picture.' }
  }
  const now = new Date()
  if (thumbnailInFlight(row, now) || planning(loaded.record, now)) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }

  const swapped = await swapThumbnailPictures(db, thumbnailId, { state: 'painting', error: null })
  if (!swapped) return { ok: false, error: 'There is no previous picture.' }
  const failed = await sendPackageEvent(loaded, 'compose')
  if (failed) {
    await swapThumbnailPictures(db, thumbnailId, { state: row.state, error: row.error })
    return failed
  }

  revalidatePath(`/projects/${loaded.projectId}`)
  return { ok: true }
}

/**
 * The owner's own picture for a generated package (decision 525): it takes the
 * painted picture's place, which becomes the previous one, and the package's
 * headline is set on it by the same compose. Free: nothing is painted. Who the
 * photo shows is unknown, so `depicts` empties; Back to previous picture brings
 * the painted picture back with its people.
 */
export async function uploadThumbnailPicture(formData: FormData): Promise<ActionResult> {
  await requireOwner()
  const loaded = await loadPackage(String(formData.get('thumbnailId') ?? ''))
  if (!isLoaded(loaded)) return loaded
  const { row } = loaded
  if (row.source !== 'generated') {
    return { ok: false, error: 'Only a generated thumbnail takes a picture of your own.' }
  }
  const now = new Date()
  if (thumbnailInFlight(row, now) || planning(loaded.record, now)) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }
  // A picture the owner has not seen composed must not become the previous one.
  if (row.pictureKey !== null && row.state !== 'ready') {
    return { ok: false, error: NOT_COMPOSED_REFUSAL }
  }

  const upload = await readThumbnailUpload(formData.get('file'), 'master')
  if (!upload.ok) return upload
  if (!storageConfigured()) {
    return { ok: false, error: 'Uploads need R2 configured. There is nowhere to store the image.' }
  }

  const contentHash = createHash('sha256').update(upload.bytes).digest('hex').slice(0, 16)
  const pictureKey = thumbnailPictureKey({
    targetId: loaded.record.targetId,
    contentHash,
    ext: upload.ext,
  })
  await putObject(pictureKey, upload.bytes, upload.mime)
  // Under the record's lock: a thumbnail that went onto the video meanwhile stores nothing.
  const { landed, deleteKeys } = await landPaintedPicture(db, row.id, pictureKey, { depicts: [] })
  await deleteOrphans(deleteKeys)
  if (!landed) return { ok: false, error: LOCKED_REFUSAL }

  const failed = await sendPackageEvent(loaded, 'compose')
  if (failed) {
    // The picture stays; failed, the card offers the free compose.
    await updateThumbnail(db, row.id, { state: 'failed', error: failed.error ?? null })
    return failed
  }

  revalidatePath(`/projects/${loaded.projectId}`)
  return { ok: true }
}

/**
 * Sets the type on a package's stored picture again, for free: the way out of a
 * failed compose, or of a run that died after the picture was stored.
 */
export async function recomposeThumbnail(thumbnailId: string): Promise<ActionResult> {
  await requireOwner()
  const loaded = await loadPackage(thumbnailId)
  if (!isLoaded(loaded)) return loaded
  if (loaded.row.source !== 'generated' || loaded.row.pictureKey === null) {
    return { ok: false, error: 'There is no picture to compose. Regenerate the picture.' }
  }
  const now = new Date()
  if (thumbnailInFlight(loaded.row, now) || planning(loaded.record, now)) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }

  await updateThumbnail(db, thumbnailId, { state: 'painting', error: null })
  const failed = await sendPackageEvent(loaded, 'compose')
  if (failed) {
    await updateThumbnail(db, thumbnailId, {
      state: loaded.row.state,
      error: loaded.row.error,
    })
    return failed
  }

  revalidatePath(`/projects/${loaded.projectId}`)
  return { ok: true }
}

export async function saveThumbnail(
  thumbnailId: string,
  patch: {
    headline?: string
    textSide?: 'left' | 'right'
    highlight?: string
    idea?: ThumbnailIdea | null
  },
): Promise<ActionResult> {
  await requireOwner()
  // An uploaded thumbnail's idea label changes nothing on YouTube, so only the bench lock applies.
  const labelOnly =
    patch.idea !== undefined &&
    patch.headline === undefined &&
    patch.textSide === undefined &&
    patch.highlight === undefined
  const loaded = await loadPackage(thumbnailId, { labelOnly })
  if (!isLoaded(loaded)) return loaded
  const { row, projectId } = loaded
  const uploaded = row.source === 'uploaded'

  const changes: Parameters<typeof updateThumbnail>[2] = {}

  let retype = false
  if (patch.headline !== undefined) {
    const headline = patch.headline.trim()
    if (headline.length > HEADLINE_MAX) {
      return { ok: false, error: `A headline is at most ${HEADLINE_MAX} characters.` }
    }
    // More than HEADLINE_WORDS_MAX words is allowed here: the card warns, it does not block.
    if (headline !== row.headline) {
      if (uploaded) return { ok: false, error: 'An uploaded thumbnail has no headline to edit.' }
      changes.headline = headline
      retype = true
    }
  }

  if (patch.textSide !== undefined) {
    if (patch.textSide !== 'left' && patch.textSide !== 'right') {
      return { ok: false, error: 'The text side is left or right.' }
    }
    if (patch.textSide !== row.textSide) {
      if (uploaded) return { ok: false, error: 'An uploaded thumbnail has no text side to change.' }
      changes.textSide = patch.textSide
      retype = true
    }
  }

  if (patch.highlight !== undefined) {
    if (typeof patch.highlight !== 'string') {
      return { ok: false, error: HIGHLIGHT_REFUSAL }
    }
    const highlight = patch.highlight.trim()
    if (highlight.length > HIGHLIGHT_MAX) {
      return { ok: false, error: `A highlight is at most ${HIGHLIGHT_MAX} characters.` }
    }
    if (highlight !== row.highlight) {
      if (uploaded) {
        return { ok: false, error: 'An uploaded thumbnail has no headline to highlight.' }
      }
      changes.highlight = highlight
      retype = true
    }
  }

  // The pair that would be stored must still name words of the headline. A save that
  // touches neither is not checked, so an idea label is never held up by an old pair.
  if (changes.headline !== undefined || changes.highlight !== undefined) {
    const headline = changes.headline ?? row.headline
    const highlight = changes.highlight ?? row.highlight
    if (highlight !== '' && headlineHighlight(headline, highlight) === null) {
      return { ok: false, error: HIGHLIGHT_REFUSAL }
    }
  }

  if (patch.idea !== undefined) {
    if (!uploaded) {
      return { ok: false, error: 'Only an uploaded thumbnail takes an idea label.' }
    }
    if (patch.idea !== null && !(THUMBNAIL_IDEAS as readonly string[]).includes(patch.idea)) {
      return { ok: false, error: 'Unknown idea.' }
    }
    if (patch.idea !== row.idea) changes.idea = patch.idea
  }

  if (retype && thumbnailInFlight(row, new Date())) {
    return { ok: false, error: IN_FLIGHT_REFUSAL }
  }
  if (Object.keys(changes).length === 0) return { ok: true }

  // A retype of a painted package sends a compose. The row is marked at once, so
  // Approve and Schedule cannot take the old composite while the new one is made.
  const recomposing = retype && row.source === 'generated' && row.pictureKey !== null
  await updateThumbnail(
    db,
    thumbnailId,
    recomposing ? { ...changes, state: 'painting', error: null } : changes,
  )

  if (recomposing) {
    const failed = await sendPackageEvent(loaded, 'compose')
    if (failed) {
      // The type goes back with the state: a ready row would otherwise keep the new
      // headline over the old composite.
      await updateThumbnail(db, thumbnailId, {
        state: row.state,
        error: row.error,
        headline: row.headline,
        textSide: row.textSide,
        highlight: row.highlight,
      })
      return failed
    }
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

export async function removeThumbnailAction(thumbnailId: string): Promise<ActionResult> {
  await requireOwner()
  const loaded = await loadPackage(thumbnailId)
  if (!isLoaded(loaded)) return loaded
  if (thumbnailInFlight(loaded.row, new Date())) return { ok: false, error: IN_FLIGHT_REFUSAL }

  const removed = await removeThumbnail(db, thumbnailId)
  if (!removed.ok) {
    return removed.reason === 'in-use'
      ? { ok: false, error: IN_LINE_UP_REFUSAL }
      : unknownThumbnail()
  }
  await deleteOrphans(removed.orphanedKeys)

  revalidatePath(`/projects/${loaded.projectId}`)
  return { ok: true }
}
