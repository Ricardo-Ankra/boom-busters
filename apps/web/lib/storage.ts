import 'server-only'

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { hasEnvGroup, requireEnv, ValidationError } from '@boom-busters/schemas'

/**
 * Cloudflare R2, through the S3 SDK (build spec section 2).
 *
 * Design principle 2 is the shape of this module: "all media flows R2/S3 ↔
 * Lambda via presigned URLs". The browser is never handed bytes by the app — it
 * is handed a short-lived URL and fetches the object from R2 directly, so a
 * review screen playing sixty paragraphs of narration costs the web layer
 * sixty redirects rather than sixty megabytes of proxying.
 *
 * The write side is the one place the app does hold audio, and only for as long
 * as a `PutObject` takes: the TTS vendors answer over HTTP into the Inngest
 * function, and until media-utils exists (M6) there is nowhere else for the
 * response to go. `packages/providers/src/tts/audio.ts` explains why that is
 * acceptable and what it deliberately does not do.
 *
 * **Keys, never URLs, are what gets stored.** Section 8.2 makes this critical
 * for timelines and the same rule applies here: a presigned URL expires, so a
 * `voice_takes.r2Key` holding one would break the day after it was written.
 */

/** Every key this app writes lives under one prefix (spec section 3 naming). */
export const R2_PREFIX = 'boom-busters'

/**
 * `MOCK_KEY_PREFIX`, `isMockKey` and `mockVoiceTakeKey` live in
 * `packages/db/src/voice.ts`, beside the column they are written into: the
 * runner, the audio route and the E2E seed all have to agree on the shape, and
 * the seed cannot import from `apps/web`.
 */

/** How long a playback URL lives. Long enough to listen through a chapter. */
export const PLAYBACK_URL_TTL_SEC = 60 * 60

let cached: { client: S3Client; bucket: string } | undefined

/**
 * The S3 client for R2, built on first use rather than at import.
 *
 * R2 is a deferred env group (spec section 4): M1-M3 boot and run without it,
 * and it must fail at the moment narration is first stored, naming the missing
 * keys — not at import time, which would take the whole app down for a stage
 * nobody has reached yet.
 */
export function r2(): { client: S3Client; bucket: string } {
  if (cached) return cached

  const env = requireEnv('r2')

  cached = {
    client: new S3Client({
      // R2 has no regions; the SDK insists on one and "auto" is what
      // Cloudflare's own documentation passes.
      region: 'auto',
      endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    }),
    bucket: env.R2_BUCKET,
  }

  return cached
}

/** Whether object storage is configured at all — for status chips and skips. */
export function storageConfigured(): boolean {
  return hasEnvGroup('r2')
}

/** Where a bought take's bytes go. */
export type TakeStorage =
  /** Uploaded to R2, and the take holds the key. */
  | 'r2'
  /** The mock made them, so the audio route re-derives them on play. */
  | 'regenerated'

/**
 * Where the next take's audio can be put — or a refusal to buy it.
 *
 * This exists because of a bug that cost real money and produced narration that
 * was not narration. The runner used to choose the `mock://` key whenever R2 was
 * absent:
 *
 *     const key = storageConfigured() ? (await putObject(...)).key
 *                                     : mockVoiceTakeKey(take.id)
 *
 * which reads as "no bucket, so nothing to upload" and was written for
 * `MOCK_PROVIDERS=1`, where there genuinely is nothing to upload. But the
 * condition is about the *bucket*, and the audio route's condition is about the
 * *provider*: it treats any `mock://` key as a mock take and regenerates the
 * bytes from `mockNarrationPcm`. Put a live provider behind an unconfigured
 * bucket and the two disagree — every paragraph was synthesised by Google,
 * charged at Chirp's rate, thrown away unstored, and then played back as the
 * mock's tone bursts. The waveform strip above the player was drawn from the
 * real audio, so the screen showed speech and the speaker produced beeps.
 *
 * `mock://` now means one thing only: **the mock made this**. Live providers
 * with nowhere to store the result is not a fallback, it is a configuration
 * error, and it is raised before the first character is paid for.
 */
export function takeStorage(): TakeStorage {
  if (storageConfigured()) return 'r2'
  if (mockProvidersEnabled()) return 'regenerated'

  throw new ValidationError(
    'Narration has nowhere to be stored. R2 is not configured and the providers are live, so ' +
      'every paragraph would be bought from the vendor and then discarded. Set R2_ACCOUNT_ID, ' +
      'R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET, or set MOCK_PROVIDERS=1 to run the ' +
      'stage without spending anything.',
    { field: 'env.R2_BUCKET' },
  )
}

/**
 * Where a take's audio lives.
 *
 * The take id is in the key rather than only the paragraph coordinates, so a
 * retake never overwrites the take it is being compared against — losing the
 * original the moment its replacement arrives would make the A/B toggle a lie.
 */
export function voiceTakeKey(input: {
  projectId: string
  chapterId: string
  paragraphIndex: number
  takeId: string
  /**
   * The speed this copy is stretched to. Absent or 1 names the plain key, which
   * always holds the vendor's own audio (the source a speed change starts from).
   */
  speed?: number
}): string {
  const paragraph = String(input.paragraphIndex).padStart(3, '0')
  const suffix = input.speed !== undefined && input.speed !== 1 ? `@${input.speed.toFixed(2)}` : ''
  return `${R2_PREFIX}/voice/${input.projectId}/${input.chapterId}/${paragraph}-${input.takeId}${suffix}.wav`
}

/** Where an audition sample lives — kept for later comparison (spec §10.1). */
export function auditionKey(input: { provider: string; voiceId: string; hash: string }): string {
  return `${R2_PREFIX}/auditions/${input.provider}/${encodeURIComponent(input.voiceId)}/${input.hash}.wav`
}

/**
 * Where a generated still lives. Keyed by content hash rather than by slot:
 * `assets.contentHash` dedupes identical bytes, and a key that named the slot
 * would give the same frame two homes the first time two briefs converged.
 */
export function stillKey(input: { projectId: string; contentHash: string }): string {
  return `${R2_PREFIX}/stills/${input.projectId}/${input.contentHash}.png`
}

/**
 * Where a cast member's reference photo lives (decision 253). Content-hash
 * keyed under the project: the same photo uploaded twice is one object, and a
 * project's cast goes with the project.
 */
export function castPhotoKey(input: {
  projectId: string
  contentHash: string
  ext: 'jpg' | 'png' | 'webp'
}): string {
  return `${R2_PREFIX}/cast/${input.projectId}/${input.contentHash}.${input.ext}`
}

/**
 * Where a channel's recurring character's photo lives. Content-hash keyed under
 * the channel and the character, so a redrawn character never overwrites the
 * one a film already copied from.
 */
export function channelCharacterPhotoKey(input: {
  channelId: string
  characterId: string
  hash: string
  ext: string
}): string {
  return `${R2_PREFIX}/channels/${input.channelId}/characters/${input.characterId}/${input.hash}.${input.ext}`
}

/**
 * Where a drawn but not yet chosen candidate of a channel's recurring
 * character lives. Under the character's own prefix, one level down, so the
 * choose action can prove a client-named key is one this character's draw
 * made. Remove only dismisses the row; it does not sweep this prefix.
 */
export function channelCharacterCandidateKey(input: {
  channelId: string
  characterId: string
  hash: string
}): string {
  return `${R2_PREFIX}/channels/${input.channelId}/characters/${input.characterId}/candidates/${input.hash}.png`
}

/**
 * Where the owner's own picture of a channel's recurring character lives
 * (decision 533). Content-hash keyed under the character's own `reference/`
 * folder, so finalise recomputes it from the fingerprint and only ever
 * records an object this flow issued the URL for.
 */
export function channelCharacterReferenceKey(input: {
  channelId: string
  characterId: string
  hash: string
  ext: 'jpg' | 'png' | 'webp'
}): string {
  return `${R2_PREFIX}/channels/${input.channelId}/characters/${input.characterId}/reference/${input.hash}.${input.ext}`
}

/**
 * Where a channel's style picture lives (the one picture every painted image
 * is drawn beside). Content-hash keyed under the channel, so finalise
 * recomputes it from the fingerprint and a replaced picture never overwrites
 * one a film already copied into its frozen bible.
 */
export function channelStylePictureKey(input: {
  channelId: string
  hash: string
  ext: 'jpg' | 'png' | 'webp'
}): string {
  return `${R2_PREFIX}/channels/${input.channelId}/style/${input.hash}.${input.ext}`
}

/**
 * Where a drawn but not yet chosen style scene lives. One level beside the
 * style folder, so the choose action can prove a client-named key is one this
 * channel's own draw made. The generator stores PNG, hence the fixed extension.
 */
export function channelStyleCandidateKey(input: { channelId: string; hash: string }): string {
  return `${R2_PREFIX}/channels/${input.channelId}/style-candidates/${input.hash}.png`
}

/**
 * A set's reference plates (decision 264), content-hash keyed under the
 * project: the same plate uploaded twice is one object, and a film's rooms
 * go with the film.
 */
export function setPlateKey(input: {
  projectId: string
  contentHash: string
  ext: 'jpg' | 'png' | 'webp'
}): string {
  return `${R2_PREFIX}/sets/${input.projectId}/${input.contentHash}.${input.ext}`
}

/**
 * Where a music bed lives. Content-hash keyed like stills: the same track
 * uploaded twice is one object, and no project owns it — the library is
 * channel-wide by design (spec section 10.1).
 */
export function musicKey(input: { contentHash: string; ext: string }): string {
  return `${R2_PREFIX}/music/${input.contentHash}.${input.ext}`
}

/**
 * Where a logo mark lives (decision 268). Content-hash keyed and channel-wide
 * like music: the same mark uploaded for two films is one object, owned by
 * neither.
 */
export function logoKey(input: { contentHash: string; ext: 'png' | 'webp' | 'jpg' }): string {
  return `${R2_PREFIX}/logos/${input.contentHash}.${input.ext}`
}

/** The picture the image model painted for a thumbnail, before any type is set on it. */
export function thumbnailPictureKey(input: {
  targetId: string
  contentHash: string
  ext: string
}): string {
  return `${R2_PREFIX}/thumbs/${input.targetId}/art-${input.contentHash}.${input.ext}`
}

/** The composed thumbnail: the picture with its headline and the channel's mark. */
export function thumbnailComposedKey(input: { targetId: string; contentHash: string }): string {
  return `${R2_PREFIX}/thumbs/${input.targetId}/${input.contentHash}.jpg`
}

/** A style reference the owner kept for a channel's thumbnails. */
export function thumbnailReferenceKey(input: {
  channelId: string
  contentHash: string
  ext: string
}): string {
  return `${R2_PREFIX}/thumb-refs/${input.channelId}/${input.contentHash}.${input.ext}`
}

/**
 * Where ingested stock/archival bytes live. Content-hash keyed and
 * channel-wide like music: the same Pexels clip chosen in two projects is
 * one object, owned by neither.
 */
export function stockKey(input: { contentHash: string; ext: string }): string {
  return `${R2_PREFIX}/stock/${input.contentHash}.${input.ext}`
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType: string,
): Promise<{ key: string }> {
  const { client, bucket } = r2()

  await client.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  )

  return { key }
}

/**
 * Copy one object to another key inside the bucket, without the bytes passing
 * through the app. A film's cast copy of the channel character uses it, so the
 * film keeps its own photos when the channel's are redrawn.
 */
export async function copyObject(fromKey: string, toKey: string): Promise<void> {
  const { client, bucket } = r2()
  await client.send(
    new CopyObjectCommand({ Bucket: bucket, CopySource: `${bucket}/${fromKey}`, Key: toKey }),
  )
}

/** Best-effort removal — a failed delete leaves bytes for lifecycle rules. */
export async function deleteObject(key: string): Promise<void> {
  const { client, bucket } = r2()
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
}

/**
 * How coarsely GET presigns round their signing time (decision 237). SigV4
 * puts the signing instant into the URL, so a naive presign mints a NEW url
 * for the same bytes on every request. The screens re-render every few
 * seconds while a run moves, so the browser's cache never hit and R2 egress
 * was paid again for thumbnails it already had. Flooring the signing time
 * means the same key presigns to the SAME url for a while; the price is that
 * a url's remaining life is the TTL minus at most one bucket.
 */
const PRESIGN_BUCKET_MS = 15 * 60 * 1000

/** A short-lived URL the browser can fetch the object from directly. */
export async function presignGet(key: string, ttlSec = PLAYBACK_URL_TTL_SEC): Promise<string> {
  const { client, bucket } = r2()
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
    expiresIn: ttlSec,
    signingDate: new Date(Math.floor(Date.now() / PRESIGN_BUCKET_MS) * PRESIGN_BUCKET_MS),
  })
}

/** How long an upload URL lives: long enough for 25 MB on a slow line. */
export const UPLOAD_URL_TTL_SEC = 15 * 60

/**
 * A short-lived URL the browser can PUT an object to directly.
 *
 * Uploads cannot travel through the app: Vercel rejects request bodies over
 * about 4.5 MB at its edge (a hard 413, measured — see decision 205), and a
 * music bed is routinely twice that. So design principle 2 applies on the way
 * in exactly as it does on the way out: the browser is handed a URL, the bytes
 * flow browser → R2, and the app only ever sees the key. The content type is
 * part of the signature so the URL uploads the one thing it was issued for.
 */
export async function presignPut(
  key: string,
  contentType: string,
  ttlSec = UPLOAD_URL_TTL_SEC,
): Promise<string> {
  const { client, bucket } = r2()
  return getSignedUrl(
    client,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
    { expiresIn: ttlSec },
  )
}

/**
 * Whether an object exists, and how big it is. The finalise step of a direct
 * upload calls this before writing a row: a row pointing at a key nobody
 * uploaded would be a library entry that plays nothing.
 */
export async function headObject(
  key: string,
): Promise<{ size: number; contentType: string | undefined } | undefined> {
  const { client, bucket } = r2()
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return { size: head.ContentLength ?? 0, contentType: head.ContentType }
  } catch {
    return undefined
  }
}

/**
 * The bytes of one object, for the few callers that must hold them: the
 * image adapters take reference photos inline (decision 253), so the cast's
 * photos are read here and handed over as base64. Without a bucket this
 * throws a `ValidationError`, and callers fall back to text-only generation
 * rather than fail the still.
 */
export async function getObjectBytes(
  key: string,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!storageConfigured()) {
    throw new ValidationError('Storage is not configured, so no reference photo can be read.', {
      field: 'R2_BUCKET',
    })
  }
  const { client, bucket } = r2()
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
  const bytes = await object.Body?.transformToByteArray()
  if (!bytes) throw new ValidationError(`Object ${key} has no body`, { field: 'key' })
  return { bytes, contentType: object.ContentType ?? 'application/octet-stream' }
}
