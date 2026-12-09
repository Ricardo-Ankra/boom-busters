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
import { castPhotoKey, putObject, storageConfigured } from '@/lib/storage'
import { generateStillCandidates } from '@/lib/visual-assets'

export type PortraitView = 'front' | 'three-quarter'

/**
 * The brief for one portrait. A front portrait comes from the look alone; a
 * three-quarter view names the character in `depicts`, so the front portrait
 * travels with it as the reference.
 */
export function portraitBrief(
  member: Pick<CastMember, 'name' | 'identityString' | 'photos'>,
  view: PortraitView,
  eraRules: readonly string[] = [],
): StillBrief {
  const look = member.identityString.trim()
  const period =
    eraRules.length > 0 ? ` Clothing and hair fit the period: ${eraRules.join('; ')}.` : ''
  const framing =
    view === 'three-quarter'
      ? `A three-quarter view of the same person as the reference photograph, head and shoulders.`
      : `A front view, head and shoulders.`
  return {
    type: 'still',
    coversText: member.name,
    description: look,
    shotSize: 'close',
    motion: { kind: 'static' },
    transition: 'cut',
    ...(view === 'three-quarter' ? { depicts: [member.name] } : {}),
    prompt: `${look}. ${framing}${period}`,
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

/**
 * Keep a chosen candidate as a generated cast photo. A generated front photo
 * may be replaced on request; an uploaded one never is. Refuses past the
 * photo limit; the same bytes twice change nothing.
 */
export async function storeCastPortrait(
  member: CastMember,
  candidate: { r2Key?: string | null; sourceUrl: string; width: number; height: number },
  view: PortraitView,
  options: { replaceGeneratedFront?: boolean } = {},
): Promise<CastMember> {
  const kept =
    options.replaceGeneratedFront && view === 'front'
      ? member.photos.filter((photo) => !(photo.view === 'front' && photo.origin === 'generated'))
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
  }
  return setCastPhotos(db, member.id, [...kept, photo])
}
