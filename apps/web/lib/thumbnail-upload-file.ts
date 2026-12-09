import { imageDimensions, sniffImageMime } from '@/lib/remote-image'
import {
  THUMB_MAX_BYTES,
  thumbnailDimensionError,
  type ThumbnailTarget,
} from '@/lib/thumbnail-rules'

/**
 * The server's check of an uploaded thumbnail image, shared by the finished
 * thumbnail upload and a generated card's own picture (decisions 523 and 524).
 * The format is read from the file's first bytes, never its name or type: PNG
 * and JPEG, the two YouTube's thumbnails.set takes. The stored key keeps the
 * extension, which is how the publish run picks the content type it sends.
 */

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' } as const

export type ThumbnailUploadMime = keyof typeof EXTENSIONS

export const THUMBNAIL_FORMAT_REFUSAL =
  'Only PNG or JPEG files can be dropped here. Export one from Canva.'

export type ThumbnailUpload =
  | {
      ok: true
      bytes: Buffer
      mime: ThumbnailUploadMime
      ext: (typeof EXTENSIONS)[ThumbnailUploadMime]
    }
  | { ok: false; error: string }

export async function readThumbnailUpload(
  file: unknown,
  target: ThumbnailTarget,
): Promise<ThumbnailUpload> {
  if (!(file instanceof File)) return { ok: false, error: 'No file arrived.' }
  if (file.size > THUMB_MAX_BYTES) {
    return { ok: false, error: 'YouTube thumbnails must be 2 MB or less.' }
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const sniffed = sniffImageMime(bytes)
  const mime = sniffed === 'image/png' || sniffed === 'image/jpeg' ? sniffed : null
  const dimensions = mime ? imageDimensions(bytes, mime) : null
  if (!mime || !dimensions) return { ok: false, error: THUMBNAIL_FORMAT_REFUSAL }

  // Per target type: a Short's thumbnail is vertical, and enforcing the
  // master's 16:9 floor on one refused the correct file (decision 251).
  const tooSmall = thumbnailDimensionError(target, dimensions)
  if (tooSmall) return { ok: false, error: tooSmall }

  return { ok: true, bytes, mime, ext: EXTENSIONS[mime] }
}
