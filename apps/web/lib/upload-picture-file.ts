import { readImageSize, toUploadableImage } from '@/lib/client-image'

/**
 * The owner's own picture for a point Short's shot (decision 560) or a
 * teaser's beat (decision 562), browser side: presign, PUT straight to R2,
 * then finalise. The two steps are the studio's own server actions, so each
 * checks its own Short; this helper only moves the bytes. An AVIF becomes a
 * JPEG first, as on the long form's board, and a browser that reports no type
 * for a plain PNG or JPEG still has the file's name to go by.
 */

export interface UploadResult {
  ok: boolean
  error?: string
}

export interface PictureUploadSteps {
  create: (file: {
    fileType: string
    fileSize: number
    contentHash: string
  }) => Promise<UploadResult & { url?: string }>
  finalise: (file: {
    fileType: string
    fileName: string
    contentHash: string
    width: number
    height: number
  }) => Promise<UploadResult>
}

/** Repeated server-side: a big file fails here, before it uploads. */
const MAX_BYTES = 8 * 1024 * 1024

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

/** What the picker's file input accepts. */
export const PICTURE_ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,.avif'

export async function uploadPictureFile(
  picked: File,
  steps: PictureUploadSteps,
): Promise<UploadResult> {
  const ready = await toUploadableImage(picked)
  if (!ready.ok) return ready
  const file = ready.file
  const fileType =
    file.type || TYPE_BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() ?? ''] || ''
  if (file.size > MAX_BYTES) {
    return { ok: false, error: `That file is over the ${MAX_BYTES / 1024 / 1024} MB limit.` }
  }

  // The Uint8Array view matters: digest() rejects an ArrayBuffer from
  // another realm (jsdom in tests), and a fresh view is always local.
  const bytes = new Uint8Array(await file.arrayBuffer())
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const contentHash = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

  const created = await steps.create({ fileType, fileSize: file.size, contentHash })
  if (!created.ok || !created.url) return created

  const put = await fetch(created.url, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': fileType },
  })
  if (!put.ok) {
    return { ok: false, error: `Storage refused the upload (${put.status}). Try again.` }
  }

  const size = await readImageSize(file)
  return steps.finalise({
    fileType,
    fileName: file.name,
    contentHash,
    width: size.width,
    height: size.height,
  })
}
