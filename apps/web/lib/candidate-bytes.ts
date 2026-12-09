/**
 * The bytes of a generated candidate, read the one safe way (decisions 274,
 * 275): a live candidate sits in R2 under `r2Key`, a mock candidate's
 * `sourceUrl` is a self-contained `data:` thumbnail. The server never fetches
 * a client-supplied URL, and the key is the client's to name, so only a still
 * this project generated may be read back.
 */

import { getObjectBytes, stillKey } from '@/lib/storage'

/**
 * Where this project's generated stills live, taken from the key helper
 * itself so there is one spelling of the prefix in the app.
 */
export function projectStillsPrefix(projectId: string): string {
  const key = stillKey({ projectId, contentHash: 'x' })
  return key.slice(0, key.lastIndexOf('/') + 1)
}

/** The candidate's bytes, or null when they are no longer available. */
export async function candidateBytes(
  projectId: string,
  candidate: { r2Key?: string | null; sourceUrl: string },
): Promise<Buffer | null> {
  if (candidate.r2Key) {
    if (!candidate.r2Key.startsWith(projectStillsPrefix(projectId))) return null
    try {
      const object = await getObjectBytes(candidate.r2Key)
      return Buffer.from(object.bytes)
    } catch {
      return null
    }
  }
  if (candidate.sourceUrl.startsWith('data:')) {
    return Buffer.from(candidate.sourceUrl.slice(candidate.sourceUrl.indexOf(',') + 1), 'base64')
  }
  return null
}
