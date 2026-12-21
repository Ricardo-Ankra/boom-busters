'use server'

import { currentBible, getActiveChannelCharacter, getBibleDraft } from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import {
  BudgetExceededError,
  castPhotoExtension,
  CastPhotoMimeSchema,
  UlidSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { BibleDraft, SlotCandidate, StylePicture } from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { errorSection } from '@/lib/bible-draft-keys'
import { openForChange, writeChange } from '@/lib/bible-draft-change'
import { candidateBytes } from '@/lib/candidate-bytes'
import { styleSourceOf } from '@/lib/channel-character'
import { findChannel, writeRefusalFor } from '@/lib/channel-lookup'
import { db } from '@/lib/db'
import { drawStyleScenes, styleCandidatePrefix } from '@/lib/style-picture'
import {
  channelStylePictureKey,
  copyObject,
  deleteObject,
  getObjectBytes,
  headObject,
  presignPut,
  putObject,
  storageConfigured,
} from '@/lib/storage'

/**
 * The Look card's style picture buttons (spec 2026-12-21): upload one, draw
 * three person-free style scenes and pick one, or take it off. Each is a POST
 * endpoint of its own, so each re-checks the session and the channel.
 *
 * A write goes into the working draft through the same two steps as every
 * owner edit, marks the look section approved, and leaves saving the version
 * to the owner's Save. This is a `'use server'` file: it exports async
 * actions only.
 */

type Failure = { ok: false; error: string }
type Changed = { ok: true; draft: BibleDraft } | Failure

const NO_STORAGE = 'Picture uploads need R2 configured; there is nowhere to store them.'
const NO_SOURCE = 'Upload a style picture or a picture of the recurring character first.'

/** Same ceiling as the character card's picture: small by nature, with room for a full-frame JPEG. */
const MAX_PICTURE_BYTES = 15 * 1024 * 1024

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

function failure(error: unknown, fallback: string): Failure {
  if (error instanceof ValidationError) return { ok: false, error: error.message }
  if (error instanceof BudgetExceededError) {
    return { ok: false, error: `The budget stopped the drawing. ${error.message}` }
  }
  return { ok: false, error: fallback }
}

/** The fingerprint the browser sends: 64 hex characters. */
function badFingerprint(contentHash: string): Failure | null {
  return /^[0-9a-f]{64}$/.test(contentHash)
    ? null
    : { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
}

async function writableSlug(channelId: string): Promise<{ slug: string } | Failure> {
  if (!UlidSchema.safeParse(channelId).success) return { ok: false, error: 'Unknown channel' }
  const channel = await findChannel(channelId)
  const refusal = writeRefusalFor(channel)
  if (refusal) return refusal
  return { slug: channel!.slug }
}

/** The type a stored candidate is, from its key, when the object names none we accept. */
function mimeOfKey(key: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  return key.endsWith('.jpg') ? 'image/jpeg' : key.endsWith('.webp') ? 'image/webp' : 'image/png'
}

function dimension(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : null
}

/** Put the picture (or none) in the draft, mark the look approved, and clear the look's old errors. */
async function writePicture(
  channelId: string,
  slug: string,
  stylePicture: StylePicture | null,
): Promise<Changed> {
  const open = await openForChange(channelId)
  if (!open.ok) return open
  const written = await writeChange(channelId, (draft) => ({
    ...draft,
    bible: { ...draft.bible, stylePicture },
    statuses: { ...draft.statuses, look: 'approved' },
    errors: Object.fromEntries(
      Object.entries(draft.errors).filter(([key]) => errorSection(key) !== 'look'),
    ),
  }))
  if (written.ok) revalidatePath(`/c/${slug}/settings`)
  return written
}

/**
 * Step one of an upload: a presigned PUT for exactly this file. The key is
 * derived from the fingerprint, so finalise can recompute it and only ever
 * record an object this flow issued the URL for.
 */
export async function createStylePictureUploadAction(
  channelId: string,
  input: { mimeType: string; fileSize: number; contentHash: string },
): Promise<{ ok: true; url: string } | Failure> {
  await requireOwner()
  const channel = await writableSlug(channelId)
  if ('ok' in channel) return channel
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  if (!mime.success) return { ok: false, error: 'Only a JPEG, PNG or WebP picture can be used.' }
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, error: 'That file looks empty.' }
  }
  if (input.fileSize > MAX_PICTURE_BYTES) {
    return { ok: false, error: 'That picture is over the 15 MB limit.' }
  }
  const bad = badFingerprint(input.contentHash)
  if (bad) return bad
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  const key = channelStylePictureKey({
    channelId,
    hash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  return { ok: true, url: await presignPut(key, mime.data) }
}

/** Step two: the object landed at the recomputed key, so record it as the draft's style picture. */
export async function finaliseStylePictureAction(
  channelId: string,
  input: { mimeType: string; contentHash: string; width: number; height: number },
): Promise<Changed> {
  await requireOwner()
  const channel = await writableSlug(channelId)
  if ('ok' in channel) return channel
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  if (!mime.success) return { ok: false, error: 'That picture could not be recorded.' }
  const bad = badFingerprint(input.contentHash)
  if (bad) return bad
  const width = dimension(input.width)
  const height = dimension(input.height)
  if (width === null || height === null) {
    return { ok: false, error: 'That picture could not be recorded.' }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }

  const key = channelStylePictureKey({
    channelId,
    hash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  const head = await headObject(key)
  if (!head) return { ok: false, error: 'The upload never arrived in storage. Try again.' }
  if (head.size > MAX_PICTURE_BYTES) {
    await deleteObject(key).catch(() => undefined)
    return { ok: false, error: 'That picture is over the 15 MB limit.' }
  }
  return writePicture(channelId, channel.slug, {
    r2Key: key,
    contentHash: input.contentHash,
    mimeType: mime.data,
    width,
    height,
  })
}

/**
 * Three person-free style scenes drawn from the draft's style picture, else
 * the recurring character's picture, else its kept front. Nothing is stored
 * in the bible: the owner picks one, or draws again.
 */
export async function drawStyleScenesAction(
  channelId: string,
): Promise<{ ok: true; candidates: SlotCandidate[] } | Failure> {
  await requireOwner()
  const channel = await writableSlug(channelId)
  if ('ok' in channel) return channel
  try {
    // The look the owner is editing, else the saved one: no draft is opened by a draw.
    const draft = await getBibleDraft(db, channelId)
    const bible = draft ? draft.bible : (await currentBible(db, channelId)).bible
    if (bible.medium !== 'painting') {
      return { ok: false, error: 'Style scenes are for a painted channel.' }
    }
    const character = await getActiveChannelCharacter(db, channelId)
    const picked = styleSourceOf(character, bible.stylePicture)
    if (!picked) return { ok: false, error: NO_SOURCE }
    if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
    const source: StylePicture = {
      r2Key: picked.r2Key,
      contentHash: picked.contentHash,
      mimeType: picked.mimeType,
      width: picked.width,
      height: picked.height,
    }
    return { ok: true, candidates: await drawStyleScenes(channelId, source) }
  } catch (error) {
    return failure(error, 'The style scenes could not be drawn.')
  }
}

/** The type a data: URL names for itself, when it is one a style picture may be; else PNG, the generator's own. */
function mimeOfDataUrl(url: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const named = /^data:([^;,]+)/.exec(url)?.[1]
  const parsed = CastPhotoMimeSchema.safeParse(named)
  return parsed.success ? parsed.data : 'image/png'
}

/**
 * Keep one drawn scene as the style picture. The client names the candidate,
 * never a place to read from: a key must sit under this channel's own
 * style-candidates prefix once normalised, and a key outside it is refused
 * whatever else comes with it. Under mock providers only, a candidate with no
 * key is read from its own `data:` thumbnail (decoded in place, never fetched)
 * and stored at the style key. The size comes from the client; the type comes
 * from the stored object, or the data URL's own type, never from the client.
 */
export async function chooseStyleSceneAction(
  channelId: string,
  candidate: { r2Key?: string | null; sourceUrl?: string; width: number; height: number },
): Promise<Changed> {
  await requireOwner()
  const channel = await writableSlug(channelId)
  if ('ok' in channel) return channel
  const NOT_OURS: Failure = { ok: false, error: 'That style scene is not one this channel drew.' }
  const hasKey = typeof candidate.r2Key === 'string' && candidate.r2Key !== ''
  const key = hasKey ? candidate.r2Key! : ''
  const inline =
    !hasKey &&
    mockProvidersEnabled() &&
    typeof candidate.sourceUrl === 'string' &&
    candidate.sourceUrl.startsWith('data:')
  if (hasKey) {
    if (
      key.includes('\\') ||
      posix.normalize(key) !== key ||
      !key.startsWith(styleCandidatePrefix(channelId))
    ) {
      return NOT_OURS
    }
  } else if (!inline) {
    return NOT_OURS
  }
  const width = dimension(candidate.width)
  const height = dimension(candidate.height)
  if (width === null || height === null) {
    return { ok: false, error: 'That style scene could not be recorded.' }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }

  let picture: StylePicture
  try {
    if (inline) {
      const bytes = await candidateBytes('', { r2Key: null, sourceUrl: candidate.sourceUrl! })
      if (!bytes) throw new Error('unreadable')
      const mimeType = mimeOfDataUrl(candidate.sourceUrl!)
      const contentHash = createHash('sha256').update(bytes).digest('hex')
      const target = channelStylePictureKey({
        channelId,
        hash: contentHash,
        ext: castPhotoExtension(mimeType),
      })
      await putObject(target, bytes, mimeType)
      picture = { r2Key: target, contentHash, mimeType, width, height }
    } else {
      const object = await getObjectBytes(key)
      const stored = CastPhotoMimeSchema.safeParse(object.contentType)
      const mimeType = stored.success ? stored.data : mimeOfKey(key)
      const contentHash = createHash('sha256').update(object.bytes).digest('hex')
      const target = channelStylePictureKey({
        channelId,
        hash: contentHash,
        ext: castPhotoExtension(mimeType),
      })
      await copyObject(key, target)
      picture = { r2Key: target, contentHash, mimeType, width, height }
    }
  } catch {
    return { ok: false, error: 'That style scene is no longer available; draw them again.' }
  }
  return writePicture(channelId, channel.slug, picture)
}

/** Take the style picture off the draft. The object stays, since a saved version may still point at it. */
export async function removeStylePictureAction(channelId: string): Promise<Changed> {
  await requireOwner()
  const channel = await writableSlug(channelId)
  if ('ok' in channel) return channel
  return writePicture(channelId, channel.slug, null)
}
