import { styleKeyOf } from '@boom-busters/schemas'
import type { CastMember, CastPhoto, ChannelCharacter, ImageLook } from '@boom-busters/schemas'

/**
 * Whether a generated portrait was drawn under a style other than the one the
 * channel draws in now, so the owner can be offered a redraw.
 *
 * Never a picture the owner supplied: an upload is their own face, and so is
 * the copy of one that the cast seed stores as `generated` (`ownPictures` holds
 * its hash). A photograph look has no style to drift from. A portrait with a
 * key is judged by it; one without a key (drawn before keys existed) is out of
 * style only when the look now has a style picture it never saw.
 */
export function isOutOfStyle(
  photo: CastPhoto,
  look: ImageLook,
  ownPictures: ReadonlySet<string>,
): boolean {
  if (photo.origin === 'uploaded') return false
  if (ownPictures.has(photo.contentHash)) return false
  const current = styleKeyOf(look)
  if (current === null) return false
  if (photo.styleKey) return photo.styleKey !== current
  return look.medium === 'painting' && look.stylePicture !== undefined
}

/**
 * The owner's own pictures among a member's photos: the content hashes of the
 * channel character's uploaded photos and its reference, when the member is the
 * copy of that character. Anyone else holds none.
 */
export function ownPicturesOf(
  member: Pick<CastMember, 'channelCharacterId'>,
  character: Pick<ChannelCharacter, 'id' | 'photos' | 'reference'> | null,
): Set<string> {
  const own = new Set<string>()
  if (!character || member.channelCharacterId !== character.id) return own
  for (const photo of character.photos) {
    if (photo.origin === 'uploaded') own.add(photo.contentHash)
  }
  if (character.reference) own.add(character.reference.contentHash)
  return own
}
