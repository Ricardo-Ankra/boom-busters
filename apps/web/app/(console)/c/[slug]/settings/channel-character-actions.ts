'use server'

import {
  createChannelCharacter,
  dismissChannelCharacter,
  getActiveChannelCharacter,
  setChannelCharacterPhotos,
  updateChannelCharacter,
} from '@boom-busters/db'
import {
  BudgetExceededError,
  MAX_CAST_PHOTOS,
  UlidSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { CastPhoto, ChannelCharacter, SlotCandidate } from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { characterCandidateBytes, drawCharacterCandidates } from '@/lib/channel-character'
import { characterPhotoUrls } from '@/lib/channel-character-photos'
import { findChannel, writeRefusalFor } from '@/lib/channel-lookup'
import { db } from '@/lib/db'
import { channelCharacterPhotoKey, putObject, storageConfigured } from '@/lib/storage'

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
type Saved = { ok: true; character: ChannelCharacter; photoUrls: Record<string, string | null> }

const NO_STORAGE = 'Photo uploads need R2 configured; there is nowhere to store them.'
const NO_CHARACTER = 'This character no longer exists.'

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

async function saved(character: ChannelCharacter): Promise<Saved> {
  return { ok: true, character, photoUrls: await characterPhotoUrls(character) }
}

function refresh(slug: string): void {
  revalidatePath(`/c/${slug}/settings`)
}

/** Add the character, or change the one the channel already has. */
export async function saveChannelCharacterAction(
  channelId: string,
  input: { name: string; role: string; identityString: string; guardrail: string },
): Promise<Saved | Failure> {
  await requireOwner()
  const channel = await writableChannel(channelId)
  if ('ok' in channel) return channel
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
  if (character.identityString.trim() === '') {
    return {
      ok: false,
      error: 'Describe the character first; the drawing follows the description.',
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
    const front: CastPhoto = {
      r2Key: key,
      contentHash,
      mimeType: 'image/png',
      width: candidate.width,
      height: candidate.height,
      view: 'front',
      origin: 'generated',
    }
    const updated = await setChannelCharacterPhotos(db, characterId, [front])
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The photo could not be saved.')
  }
}

/**
 * One three-quarter view, conditioned on the front photo, appended to the
 * photos (at most `MAX_CAST_PHOTOS`). It is stored straight away: the front is
 * the face the owner chose, and this is the same face turned.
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
  if (character.photos.length >= MAX_CAST_PHOTOS) {
    return {
      ok: false,
      error: `${character.name} already has ${MAX_CAST_PHOTOS} photos. Choose a new front picture to start again.`,
    }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  try {
    const [view] = await drawCharacterCandidates(channelId, character, 'three-quarter')
    if (!view) return { ok: false, error: 'No picture came back. Try again.' }
    const bytes = await characterCandidateBytes(channelId, characterId, view)
    if (!bytes) return { ok: false, error: 'The picture could not be read back. Try again.' }
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    if (character.photos.some((photo) => photo.contentHash === contentHash)) {
      return await saved(character)
    }
    const key = channelCharacterPhotoKey({ channelId, characterId, hash: contentHash, ext: 'png' })
    await putObject(key, bytes, 'image/png')
    const photo: CastPhoto = {
      r2Key: key,
      contentHash,
      mimeType: 'image/png',
      width: view.width ?? 1024,
      height: view.height ?? 1024,
      view: 'three-quarter',
      origin: 'generated',
    }
    const updated = await setChannelCharacterPhotos(db, characterId, [...character.photos, photo])
    refresh(channel.slug)
    return await saved(updated)
  } catch (error) {
    return failure(error, 'The three-quarter view could not be drawn.')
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
