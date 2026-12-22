'use server'

import {
  createChannelCharacter,
  currentBible,
  getBibleDraft,
  dismissChannelCharacter,
  getActiveChannelCharacter,
  setChannelCharacterPhotos,
  setChannelCharacterReference,
  updateChannelCharacter,
} from '@boom-busters/db'
import {
  BudgetExceededError,
  castPhotoExtension,
  CastPhotoMimeSchema,
  CHANNEL_CHARACTER_ROLE,
  imageLookOf,
  styleKeyOf,
  UlidSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { CastPhoto, ChannelCharacter, SlotCandidate } from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import {
  characterCandidateBytes,
  describeCharacterLook,
  describeCharacterStyle,
  drawCharacterCandidates,
} from '@/lib/channel-character'
import { characterPhotoUrls } from '@/lib/channel-character-photos'
import { findChannel, writeRefusalFor } from '@/lib/channel-lookup'
import { db } from '@/lib/db'
import {
  channelCharacterPhotoKey,
  channelCharacterReferenceKey,
  deleteObject,
  getObjectBytes,
  headObject,
  presignPut,
  putObject,
  storageConfigured,
} from '@/lib/storage'

/**
 * The Recurring character card's actions (spec 2026-12-10). Each is a POST
 * endpoint of its own, so each re-checks the session, that the channel exists
 * and is not archived, and that the character is this channel's own.
 *
 * Drawing follows the Set card's plate pattern: a draw returns candidates and
 * stores nothing; choosing one re-reads its bytes from R2 (only under this
 * character's candidate prefix) and stores them as the front photo.
 */

type Failure = { ok: false; error: string }

/** What the card needs after a change: the character and a link to look at each photo. */
type Saved = {
  ok: true
  character: ChannelCharacter
  photoUrls: Record<string, string | null>
  /** The change was saved but a part of it did not happen; the card says so. */
  warning?: string
}

const NO_STORAGE = 'Photo uploads need R2 configured; there is nowhere to store them.'
const NO_CHARACTER = 'This character no longer exists.'

/** The Cast card's ceiling: a reference picture is small by nature; 15 MB leaves room for a full-frame JPEG. */
const MAX_REFERENCE_BYTES = 15 * 1024 * 1024

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

function failure(error: unknown, fallback: string): Failure {
  if (error instanceof ValidationError) return { ok: false, error: error.message }
  // The spend ceiling (and the subscription bridge's park, a subclass) is a refusal the
  // owner can act on, not a failure of the drawing.
  if (error instanceof BudgetExceededError) {
    return { ok: false, error: `The budget stopped the drawing. ${error.message}` }
  }
  return { ok: false, error: fallback }
}

/** The channel's slug when it may be written to, else why not. */
async function writableChannel(channelId: string): Promise<{ slug: string } | Failure> {
  if (!UlidSchema.safeParse(channelId).success) return { ok: false, error: 'Unknown channel' }
  const channel = await findChannel(channelId)
  const refusal = writeRefusalFor(channel)
  if (refusal) return refusal
  return { slug: channel!.slug }
}

/** The channel's active character, only when it is the one named. */
async function ownCharacter(
  channelId: string,
  characterId: string,
): Promise<ChannelCharacter | Failure> {
  if (!UlidSchema.safeParse(characterId).success) return { ok: false, error: NO_CHARACTER }
  const character = await getActiveChannelCharacter(db, channelId)
  if (!character || character.id !== characterId) return { ok: false, error: NO_CHARACTER }
  return character
}

/** The style the channel's portraits are drawn under now (its CURRENT bible; no film is involved). */
async function currentStyleKey(channelId: string): Promise<string | null> {
  const channel = await findChannel(channelId)
  return channel ? styleKeyOf(imageLookOf(channel.bible)) : null
}

async function saved(character: ChannelCharacter): Promise<Saved> {
  return { ok: true, character, photoUrls: await characterPhotoUrls(character) }
}

function refresh(slug: string): void {
  revalidatePath(`/c/${slug}/settings`)
}

/**
 * Add the character, or change the one the channel already has. The role is
 * not asked for (decision 533): every channel character is the viewer.
 */
export async function saveChannelCharacterAction(
  channelId: string,
  form: { name: string; identityString: string; guardrail: string },
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const input = {
    name: form.name,
    role: CHANNEL_CHARACTER_ROLE,
    identityString: form.identityString,
    guardrail: form.guardrail,
  }
  try {
    const existing = await getActiveChannelCharacter(db, channelId)
    const character = existing
      ? await updateChannelCharacter(db, existing.id, input)
      : await createChannelCharacter(db, { channelId, ...input })
    refresh(channel.slug)
    return await saved(character)
  } catch (error) {
    return failure(error, 'The character could not be saved.')
  }
}

/** Three front candidates. Nothing is stored until one is chosen. */
export async function drawCharacterCandidatesAction(
  channelId: string,
  characterId: string,
): Promise<{ ok: true; candidates: SlotCandidate[] } | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  if (character.identityString.trim() === '' && !character.reference) {
    return {
      ok: false,
      error: 'Upload a picture or describe the character first; the drawing follows one of them.',
    }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  try {
    return { ok: true, candidates: await drawCharacterCandidates(channelId, character, 'front') }
  } catch (error) {
    return failure(error, 'The character could not be drawn.')
  }
}

/**
 * Keep the chosen candidate as the character's front photo. The client names
 * the candidate, never a place to read from: its bytes are read back through
 * the channel-scoped guard, which refuses any key outside this character's own
 * candidate prefix. A new front replaces the old photos, since a three-quarter
 * view of a different face would contradict it.
 */
export async function chooseCharacterCandidateAction(
  channelId: string,
  characterId: string,
  candidate: { r2Key?: string | null; sourceUrl: string; width: number; height: number },
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  if (
    !Number.isInteger(candidate.width) ||
    candidate.width <= 0 ||
    !Number.isInteger(candidate.height) ||
    candidate.height <= 0
  ) {
    return { ok: false, error: 'That candidate could not be recorded.' }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }

  const bytes = await characterCandidateBytes(channelId, characterId, candidate)
  if (!bytes) {
    return { ok: false, error: 'That candidate is no longer available; draw the character again.' }
  }
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  const key = channelCharacterPhotoKey({ channelId, characterId, hash: contentHash, ext: 'png' })
  try {
    await putObject(key, bytes, 'image/png')
    const styleKey = await currentStyleKey(channelId)
    const front: CastPhoto = {
      r2Key: key,
      contentHash,
      mimeType: 'image/png',
      width: candidate.width,
      height: candidate.height,
      view: 'front',
      origin: 'generated',
      ...(styleKey ? { styleKey } : {}),
    }
    const updated = await setChannelCharacterPhotos(db, characterId, [front])
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The photo could not be saved.')
  }
}

/**
 * One three-quarter view, conditioned on the front photo, replacing any
 * earlier three-quarter view (so drawing again is how a bad one is redrawn).
 * It is stored straight away: the front is the face the owner chose, and this
 * is the same face turned. The replaced object stays in storage, since films
 * that already copied the character point at it.
 */
export async function drawThreeQuarterAction(
  channelId: string,
  characterId: string,
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  if (!character.photos.some((photo) => photo.view === 'front')) {
    return { ok: false, error: 'The three-quarter view needs the front picture first.' }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  const kept = character.photos.filter((photo) => photo.view !== 'three-quarter')
  try {
    const [view] = await drawCharacterCandidates(channelId, character, 'three-quarter')
    if (!view) return { ok: false, error: 'No picture came back. Try again.' }
    const bytes = await characterCandidateBytes(channelId, characterId, view)
    if (!bytes) return { ok: false, error: 'The picture could not be read back. Try again.' }
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    if (kept.some((photo) => photo.contentHash === contentHash)) {
      return await saved(character)
    }
    const key = channelCharacterPhotoKey({ channelId, characterId, hash: contentHash, ext: 'png' })
    await putObject(key, bytes, 'image/png')
    const styleKey = await currentStyleKey(channelId)
    const photo: CastPhoto = {
      r2Key: key,
      contentHash,
      mimeType: 'image/png',
      width: view.width ?? 1024,
      height: view.height ?? 1024,
      view: 'three-quarter',
      origin: 'generated',
      ...(styleKey ? { styleKey } : {}),
    }
    const updated = await setChannelCharacterPhotos(db, characterId, [...kept, photo])
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The three-quarter view could not be drawn.')
  }
}

/**
 * Take the three-quarter view off the character, keeping the front. The
 * object stays in storage, since films that already copied the character
 * point at it.
 */
export async function removeThreeQuarterAction(
  channelId: string,
  characterId: string,
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  const kept = character.photos.filter((photo) => photo.view !== 'three-quarter')
  if (kept.length === character.photos.length) return await saved(character)
  try {
    const updated = await setChannelCharacterPhotos(db, characterId, kept)
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The three-quarter view could not be removed.')
  }
}

/** The fingerprint the browser sends: 64 hex characters. */
function badFingerprint(contentHash: string): Failure | null {
  return /^[0-9a-f]{64}$/.test(contentHash)
    ? null
    : { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
}

/**
 * Step one of a reference upload (decision 533): a presigned PUT for exactly
 * this file. The key is derived from the fingerprint, so finalise can
 * recompute it and only ever record an object this flow issued the URL for.
 */
export async function createCharacterReferenceUploadAction(
  channelId: string,
  characterId: string,
  input: { mimeType: string; fileSize: number; contentHash: string },
): Promise<{ ok: true; url: string } | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  if (!mime.success) {
    return { ok: false, error: 'Only a JPEG, PNG or WebP picture can be used.' }
  }
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, error: 'That file looks empty.' }
  }
  if (input.fileSize > MAX_REFERENCE_BYTES) {
    return { ok: false, error: 'That picture is over the 15 MB limit.' }
  }
  const bad = badFingerprint(input.contentHash)
  if (bad) return bad
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  const key = channelCharacterReferenceKey({
    channelId,
    characterId,
    hash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  return { ok: true, url: await presignPut(key, mime.data) }
}

/** Write the look from the picture over the old one; a failure is the card's warning, never a lost picture. */
async function lookFromReference(
  channelId: string,
  character: ChannelCharacter,
): Promise<{ character: ChannelCharacter; warning?: string }> {
  try {
    const { look } = await describeCharacterLook(channelId, character)
    return { character: await updateChannelCharacter(db, character.id, { identityString: look }) }
  } catch (error) {
    const reason = failure(error, 'the request to the model failed').error
    return { character, warning: `The look could not be written from the picture: ${reason}` }
  }
}

/** A reference object no longer held is deleted, unless a photo shares its key; a failed delete costs storage only. */
async function dropReferenceObject(
  character: ChannelCharacter,
  keep: string | null,
): Promise<void> {
  const old = character.reference
  if (!old || old.r2Key === keep) return
  if (character.photos.some((photo) => photo.r2Key === old.r2Key)) return
  await deleteObject(old.r2Key).catch((error: unknown) => {
    console.error('[channel-character] could not delete a replaced reference', old.r2Key, error)
  })
}

/**
 * Step two: the browser uploaded the bytes and read the dimensions. The
 * server checks the object landed, records it as the reference (replacing any
 * earlier one), then writes the look from it, replacing the old look.
 */
export async function finaliseCharacterReferenceAction(
  channelId: string,
  characterId: string,
  input: { mimeType: string; contentHash: string; width: number; height: number },
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  if (!mime.success) return { ok: false, error: 'That picture could not be recorded.' }
  const bad = badFingerprint(input.contentHash)
  if (bad) return bad
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }

  const key = channelCharacterReferenceKey({
    channelId,
    characterId,
    hash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  const head = await headObject(key)
  if (!head) return { ok: false, error: 'The upload never arrived in storage. Try again.' }
  if (head.size > MAX_REFERENCE_BYTES) {
    await deleteObject(key).catch(() => undefined)
    return { ok: false, error: 'That picture is over the 15 MB limit.' }
  }

  let recorded: ChannelCharacter
  try {
    recorded = await setChannelCharacterReference(db, characterId, {
      r2Key: key,
      contentHash: input.contentHash,
      mimeType: mime.data,
      width: Math.max(1, Math.round(input.width)),
      height: Math.max(1, Math.round(input.height)),
      view: 'front',
      origin: 'uploaded',
    })
  } catch (error) {
    return failure(error, 'The picture could not be recorded.')
  }
  await dropReferenceObject(character, key)
  const described = await lookFromReference(channelId, recorded)
  refresh(channel.slug)
  const result = await saved(described.character)
  return described.warning ? { ...result, warning: described.warning } : result
}

/** Write the look from the picture again, over whatever the card holds now. */
export async function describeCharacterAction(
  channelId: string,
  characterId: string,
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  if (!character.reference) {
    return { ok: false, error: 'Upload a picture of the character first.' }
  }
  const described = await lookFromReference(channelId, character)
  if (described.warning) return { ok: false, error: described.warning }
  refresh(channel.slug)
  return await saved(described.character)
}

/**
 * Keep the owner's picture itself as the front view, replacing the photos as
 * choosing a candidate does: for a picture that is already a finished sheet
 * in the channel's look. It is copied under the photo keys, so removing or
 * replacing the reference later leaves the face in place.
 */
export async function useReferenceAsFrontAction(
  channelId: string,
  characterId: string,
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  const reference = character.reference
  if (!reference) return { ok: false, error: 'Upload a picture of the character first.' }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  try {
    const object = await getObjectBytes(reference.r2Key)
    const key = channelCharacterPhotoKey({
      channelId,
      characterId,
      hash: reference.contentHash,
      ext: castPhotoExtension(reference.mimeType),
    })
    await putObject(key, Buffer.from(object.bytes), reference.mimeType)
    const updated = await setChannelCharacterPhotos(db, characterId, [
      { ...reference, r2Key: key, view: 'front', origin: 'uploaded' },
    ])
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The picture could not be kept as the front view.')
  }
}

/** Take the picture off the character. The photos and the look stay as they are. */
export async function removeCharacterReferenceAction(
  channelId: string,
  characterId: string,
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  if (!character.reference) return await saved(character)
  try {
    const updated = await setChannelCharacterReference(db, characterId, null)
    await dropReferenceObject(character, null)
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The picture could not be removed.')
  }
}

/**
 * Remove the character. The row is dismissed, not deleted, and its photos stay
 * in storage, so every film that already copied it keeps its own readable copy.
 */
export async function removeChannelCharacterAction(
  channelId: string,
  characterId: string,
): Promise<{ ok: true } | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  const character = await ownCharacter(channelId, characterId)
  if ('ok' in character) return character
  try {
    await dismissChannelCharacter(db, characterId)
    refresh(channel.slug)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The character could not be removed.')
  }
}

/**
 * A painted style line read from the channel's style picture, else the
 * recurring character's picture, for the Look form's Painted style field.
 * Nothing is saved: the line fills the form, and the owner saves the bible as
 * with any other edit.
 */
export async function styleFromCharacterAction(
  channelId: string,
): Promise<{ ok: true; styleLine: string } | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
  try {
    const character = await getActiveChannelCharacter(db, channelId)
    // The picture the owner is editing wins over the saved one, as the form does.
    const draft = await getBibleDraft(db, channelId)
    const stylePicture = draft
      ? draft.bible.stylePicture
      : (await currentBible(db, channelId)).bible.stylePicture
    const { styleLine } = await describeCharacterStyle(channelId, character, stylePicture)
    return { ok: true, styleLine }
  } catch (error) {
    return failure(error, 'The style could not be written from the picture.')
  }
}
