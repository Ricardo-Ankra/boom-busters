import 'server-only'

import type { ChannelCharacter } from '@boom-busters/schemas'
import { presignGet, storageConfigured } from '@/lib/storage'

/** A link to look at each of the character's photos, by content hash; null when storage cannot serve one. */
export async function characterPhotoUrls(
  character: Pick<ChannelCharacter, 'photos'>,
): Promise<Record<string, string | null>> {
  const urls: Record<string, string | null> = {}
  for (const photo of character.photos) {
    urls[photo.contentHash] =
      storageConfigured() && !photo.r2Key.startsWith('mock://')
        ? await presignGet(photo.r2Key)
        : null
  }
  return urls
}
