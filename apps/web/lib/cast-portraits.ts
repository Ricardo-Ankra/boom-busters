/**
 * Casting portraits for invented characters (spec section 4): a plain
 * generated head-and-shoulders photograph that is stored as a cast photo with
 * `origin: 'generated'`, so every later still carries it as a reference
 * exactly like an uploaded one.
 */

import { getProject, setCastPhotos } from '@boom-busters/db'
import { DirectorsBookSchema, MAX_CAST_PHOTOS, ValidationError } from '@boom-busters/schemas'
import type { CastMember, CastPhoto, SlotCandidate, StillBrief } from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { candidateBytes } from '@/lib/candidate-bytes'
import { db } from '@/lib/db'
import { castPhotoKey, deleteObject, putObject, storageConfigured } from '@/lib/storage'
import { generateStillCandidates } from '@/lib/visual-assets'

export type PortraitView = 'front' | 'three-quarter'

/**
 * A front view drawn from the owner's own picture of a channel character
 * (decision 533): the picture rides as the reference, and the channel's look
 * leads over the picture's own style.
 */
export type PortraitBriefView = PortraitView | 'front-from-reference'

/**
 * The brief for one portrait. A front portrait comes from the look alone; a
 * three-quarter view, and a front view drawn from a reference picture, name
 * the character in `depicts`, so the member's photo travels with it as the
 * reference.
 */
export function portraitBrief(
  member: Pick<CastMember, 'name' | 'identityString' | 'photos'>,
  view: PortraitBriefView,
  eraRules: readonly string[] = [],
): StillBrief {
  const look = member.identityString.trim()
  const period =
    eraRules.length > 0 ? ` Clothing and hair fit the period: ${eraRules.join('; ')}.` : ''
  const single =
    view === 'front-from-reference'
      ? ''
      : ' One single portrait: no panels, captions, dates or timelines.'
  const framing =
    view === 'three-quarter'
      ? `A three-quarter view of the same character as the reference image, head and shoulders, turned partly to one side.`
      : view === 'front-from-reference'
        ? `A front view of the same character as the reference image, head and shoulders, in this channel's look rather than the reference image's own style.`
        : `A front view, head and shoulders.`
  return {
    type: 'still',
    coversText: member.name,
    description: look,
    shotSize: 'close',
    motion: { kind: 'static' },
    transition: 'cut',
    ...(view === 'front' ? {} : { depicts: [member.name] }),
    // A picture alone may arrive before any look is written.
    prompt: look ? `${look}. ${framing}${single}${period}` : `${framing}${single}${period}`,
  }
}

/** The film's era locks as clothing and hair rules; none when the project has no readable book. */
export async function portraitEraRules(projectId: string): Promise<string[]> {
  const project = await getProject(db, projectId)
  const book = DirectorsBookSchema.safeParse(project?.direction)
  return book.success ? book.data.eraLocks.map((lock) => lock.rules) : []
}

export async function generatePortraitCandidates(
  member: CastMember,
  view: PortraitView,
): Promise<SlotCandidate[]> {
  return generateStillCandidates(
    portraitBrief(member, view, await portraitEraRules(member.projectId)),
    member.projectId,
    undefined,
    'portrait',
  )
}

/** The member's generated front portrait, if any: the only photo a new face may replace. */
export function generatedFrontOf(member: Pick<CastMember, 'photos'>): CastPhoto | undefined {
  return member.photos.find((photo) => photo.view === 'front' && photo.origin === 'generated')
}

/** The member's uploaded front photo, if any: the producer's own face, never replaced by a generated one. */
export function uploadedFrontOf(member: Pick<CastMember, 'photos'>): CastPhoto | undefined {
  return member.photos.find((photo) => photo.view === 'front' && photo.origin === 'uploaded')
}

/**
 * Keep a chosen candidate as a generated cast photo. A generated front photo
 * may be replaced on request (`replaceGeneratedFront`), or the generated photo
 * of whichever view is kept (`replaceGeneratedView`); an uploaded one never is.
 * `styleKey` is the style the portrait was drawn under, stored on the photo. Refuses past the
 * photo limit; the same bytes twice change nothing.
 */
export async function storeCastPortrait(
  member: CastMember,
  candidate: { r2Key?: string | null; sourceUrl: string; width: number; height: number },
  view: PortraitView,
  options: {
    replaceGeneratedFront?: boolean
    replaceGeneratedView?: boolean
    styleKey?: string
  } = {},
): Promise<CastMember> {
  // A redraw replaces the generated photo of its own view; the older option
  // names only the front, and stays for the callers that use it.
  const replacing =
    options.replaceGeneratedView || (options.replaceGeneratedFront && view === 'front')
  const kept = replacing
    ? member.photos.filter((photo) => !(photo.view === view && photo.origin === 'generated'))
    : member.photos
  if (kept.length >= MAX_CAST_PHOTOS) {
    throw new ValidationError(`${member.name} can keep at most ${MAX_CAST_PHOTOS} photos.`, {
      field: 'photos',
    })
  }
  if (!storageConfigured()) {
    throw new ValidationError('Photo uploads need R2 configured; there is nowhere to store them.', {
      field: 'storage',
    })
  }
  const bytes = await candidateBytes(member.projectId, candidate)
  if (!bytes) {
    throw new ValidationError(
      'That candidate is no longer available; generate the portrait again.',
      {
        field: 'candidate',
      },
    )
  }
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  if (member.photos.some((photo) => photo.contentHash === contentHash)) return member

  const key = castPhotoKey({ projectId: member.projectId, contentHash, ext: 'png' })
  await putObject(key, bytes, 'image/png')
  const photo: CastPhoto = {
    r2Key: key,
    contentHash,
    mimeType: 'image/png',
    width: candidate.width,
    height: candidate.height,
    view,
    origin: 'generated',
    ...(options.styleKey ? { styleKey: options.styleKey } : {}),
  }
  const updated = await setCastPhotos(db, member.id, [...kept, photo])
  // The replaced portraits' objects are orphans now; a failed delete costs
  // storage, never the save.
  for (const old of member.photos.filter((entry) => !kept.includes(entry))) {
    if (old.r2Key === key) continue
    await deleteObject(old.r2Key).catch((error: unknown) => {
      console.error('[cast] could not delete a replaced portrait', old.r2Key, error)
    })
  }
  return updated
}
