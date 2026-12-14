import 'server-only'

import type { CastPhoto, ChannelCharacter } from '@boom-busters/schemas'
import { presignGet, storageConfigured } from '@/lib/storage'

/**
 * A link to look at each of the character's photos and its reference picture
 * (decision 533), by content hash; null when storage cannot serve one.
 */
export async function characterPhotoUrls(
  character: Pick<ChannelCharacter, 'photos'> & { reference?: CastPhoto | null },
): Promise<Record<string, string | null>> {
  const urls: Record<string, string | null> = {}
  const pictures = character.reference
    ? [...character.photos, character.reference]
    : character.photos
  for (const photo of pictures) {
    urls[photo.contentHash] =
      storageConfigured() && !photo.r2Key.startsWith('mock://')
        ? await presignGet(photo.r2Key)
        : null
  }
  return urls
}
