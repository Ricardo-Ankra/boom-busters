import { upsertAssetByHash } from '@boom-busters/db'
import { SlotCandidateSchema } from '@boom-busters/schemas'
import type { SlotCandidate } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { deleteObject, headObject, presignPut, R2_PREFIX, storageConfigured } from '@/lib/storage'

/**
 * The owner's own picture for a point Short's shot (decision 560) or a
 * teaser's beat (decision 561), server side. The bytes go from the browser to
 * R2 on a presigned PUT and never through a server action (decision 213's
 * shape: Vercel refuses bodies over about 4.5 MB). The key is the long form's
 * own upload key, so one file is one object and one asset across a film and
 * its Shorts.
 *
 * Each studio checks its own Short and shot or beat first, then calls these.
 */

/** The long form's Upload own limit for a picture. */
export const PICTURE_UPLOAD_MAX_BYTES = 8 * 1024 * 1024

const PICTURE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

const OVER_LIMIT = `That file is over the ${PICTURE_UPLOAD_MAX_BYTES / 1024 / 1024} MB limit.`

export interface PictureFile {
  fileType: string
  contentHash: string
}

type Refusal = { ok: false; error: string }

/** Where the file goes in the bucket, or why it cannot be uploaded. */
export function pictureUploadKey(projectId: string, file: PictureFile): { key: string } | Refusal {
  const extension = PICTURE_TYPES[file.fileType]
  if (!extension) {
    return { ok: false, error: 'Only PNG, JPEG or WebP images can be uploaded for a shot.' }
  }
  if (!/^[0-9a-f]{64}$/.test(file.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Uploads need R2 configured: there is nowhere to store the file.' }
  }
  return { key: `${R2_PREFIX}/uploads/${projectId}/${file.contentHash}.${extension}` }
}

/** Step one: a presigned PUT for the file. */
export async function presignPictureUpload(
  projectId: string,
  file: PictureFile & { fileSize: number },
): Promise<{ ok: true; url: string } | Refusal> {
  const target = pictureUploadKey(projectId, file)
  if ('error' in target) return target
  if (!Number.isFinite(file.fileSize) || file.fileSize <= 0) {
    return { ok: false, error: 'That file looks empty.' }
  }
  if (file.fileSize > PICTURE_UPLOAD_MAX_BYTES) return { ok: false, error: OVER_LIMIT }
  return { ok: true, url: await presignPut(target.key, file.fileType) }
}

/**
 * Step two: check the object landed at a legal size (one over the limit is
 * deleted), record it as an asset, and return it as an upload candidate. The
 * candidate's id is the fingerprint's, so the same file uploaded again
 * replaces its own entry in a pool rather than adding a second.
 */
export async function storePictureUpload(
  projectId: string,
  file: PictureFile & { fileName: string; width?: number; height?: number },
): Promise<{ ok: true; candidate: SlotCandidate } | Refusal> {
  const target = pictureUploadKey(projectId, file)
  if ('error' in target) return target
  const { key } = target

  const head = await headObject(key)
  if (!head) return { ok: false, error: 'The upload never arrived in storage. Try again.' }
  if (head.size > PICTURE_UPLOAD_MAX_BYTES) {
    await deleteObject(key)
    return { ok: false, error: OVER_LIMIT }
  }

  const dims = {
    ...(file.width && file.width > 0 ? { width: Math.round(file.width) } : {}),
    ...(file.height && file.height > 0 ? { height: Math.round(file.height) } : {}),
  }
  const asset = await upsertAssetByHash(db, {
    kind: 'image',
    r2Key: key,
    licence: 'Uploaded by owner',
    contentHash: file.contentHash,
    ...dims,
  })
  const candidate = SlotCandidateSchema.parse({
    id: `upload-${file.contentHash.slice(0, 12)}`,
    provider: 'upload',
    kind: 'image',
    sourceUrl: `upload://${file.contentHash}`,
    assetId: asset.id,
    r2Key: key,
    licence: asset.licence,
    summary: file.fileName.slice(0, 200) || 'Uploaded picture',
    ...dims,
  })
  return { ok: true, candidate }
}
