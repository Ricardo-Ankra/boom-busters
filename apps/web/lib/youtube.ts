import 'server-only'

import { hasEnvGroup, requireEnv } from '@boom-busters/schemas'
import { sameVideoText } from './video-text'
import type { VideoText } from './video-text'

/**
 * The YouTube OAuth client (build spec section 9): connect once in Settings,
 * exactly these scopes, refresh token stored AES-GCM encrypted, connection
 * health surfaced as a status chip off a `channels.list` ping.
 *
 * The refresh token never leaves this server: media-utils gets short-lived
 * ACCESS tokens minted here (`refreshAccessToken`), passed in job payloads
 * by the publish-runner (M7.6).
 */

export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
  // commentThreads.insert takes only this scope; `youtube` alone is refused
  // with "insufficient authentication scopes" (decision 538, the link comment).
  'https://www.googleapis.com/auth/youtube.force-ssl',
] as const

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const CHANNELS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/channels'

export function youtubeConfigured(): boolean {
  return hasEnvGroup('youtube')
}

export function youtubeRedirectUri(): string {
  const origin = (process.env['AUTH_URL'] ?? 'http://localhost:3000').replace(/\/$/, '')
  return `${origin}/api/youtube/callback`
}

/**
 * Where the Connect button sends the browser. `access_type=offline` +
 * `prompt=consent` together guarantee a refresh token comes back — Google
 * omits it on a repeat consent otherwise, which would store nothing and
 * read as connected.
 */
export function youtubeAuthUrl(state: string): string {
  const { YOUTUBE_CLIENT_ID } = requireEnv('youtube')
  const params = new URLSearchParams({
    client_id: YOUTUBE_CLIENT_ID,
    redirect_uri: youtubeRedirectUri(),
    response_type: 'code',
    scope: YOUTUBE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  })
  return `${AUTH_ENDPOINT}?${params.toString()}`
}

export interface TokenGrant {
  accessToken: string
  /** Present on the initial code exchange; never on a refresh. */
  refreshToken?: string
  expiresInSec: number
}

export class YoutubeAuthError extends Error {
  /** True when the stored refresh token is dead and only re-consent helps. */
  readonly needsReconnect: boolean
  constructor(message: string, needsReconnect = false) {
    super(message)
    this.name = 'YoutubeAuthError'
    this.needsReconnect = needsReconnect
  }
}

async function tokenRequest(body: Record<string, string>): Promise<TokenGrant> {
  const { YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET } = requireEnv('youtube')
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...body,
      client_id: YOUTUBE_CLIENT_ID,
      client_secret: YOUTUBE_CLIENT_SECRET,
    }).toString(),
  })

  const payload = (await response.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    error?: string
    error_description?: string
  }

  if (!response.ok || !payload.access_token) {
    // invalid_grant is Google for "this refresh token is revoked or
    // expired" — the one failure a retry can never fix.
    const needsReconnect = payload.error === 'invalid_grant'
    throw new YoutubeAuthError(
      `token endpoint answered ${response.status}` +
        (payload.error
          ? ` (${payload.error}${payload.error_description ? `: ${payload.error_description}` : ''})`
          : ''),
      needsReconnect,
    )
  }

  return {
    accessToken: payload.access_token,
    ...(payload.refresh_token !== undefined ? { refreshToken: payload.refresh_token } : {}),
    expiresInSec: payload.expires_in ?? 3600,
  }
}

/** The callback's half: authorisation code → tokens. */
export function exchangeCode(code: string): Promise<TokenGrant> {
  return tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: youtubeRedirectUri(),
  })
}

/** The publish-runner's half: stored refresh token → short-lived access token. */
export function refreshAccessToken(refreshToken: string): Promise<TokenGrant> {
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken })
}

export interface ChannelPing {
  ok: boolean
  channelId?: string
  channelTitle?: string
  error?: string
  /**
   * The failure is Google's side and passing (5xx, 429): the connection's
   * standing is unknown, not bad, so callers record nothing.
   */
  retriable?: boolean
}

/**
 * `thumbnails.set` with the Canva-exported PNG (spec section 9). Masters
 * only — Shorts get no thumbnail call. Returns an error string rather than
 * throwing: a master whose thumbnail call failed is still a scheduled
 * master, and the caller decides how loudly to say so.
 */
export async function setThumbnail(
  accessToken: string,
  videoId: string,
  bytes: Buffer,
  contentType: 'image/png' | 'image/jpeg',
): Promise<{ ok: boolean; error?: string }> {
  const params = new URLSearchParams({ videoId })
  const response = await fetch(
    `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?${params.toString()}`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': contentType },
      body: new Uint8Array(bytes),
    },
  )
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string }
    }
    return {
      ok: false,
      error: payload.error?.message ?? `thumbnails.set answered ${response.status}`,
    }
  }
  return { ok: true }
}

/**
 * Move a scheduled video to a new publish moment (`videos.update`,
 * part=status). Read-then-write, not a blind PUT: an update replaces the
 * whole status object, so writing only `publishAt` would silently reset
 * embeddability, licence and the made-for-kids declaration to defaults.
 * The read also lets this refuse honestly — a video that is already public
 * cannot be re-scheduled, only edited in Studio.
 */
export async function movePublishAt(
  accessToken: string,
  videoId: string,
  publishAtIso: string,
): Promise<{ ok: boolean; error?: string }> {
  const readParams = new URLSearchParams({ part: 'status', id: videoId })
  const read = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?${readParams.toString()}`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
    },
  )
  const current = (await read.json().catch(() => ({}))) as {
    items?: { status?: Record<string, unknown> }[]
    error?: { message?: string }
  }
  if (!read.ok) {
    return {
      ok: false,
      error: current.error?.message ?? `videos.list answered ${read.status}`,
    }
  }
  const status = current.items?.[0]?.status
  if (!status) {
    return { ok: false, error: 'YouTube no longer knows this video — was it deleted in Studio?' }
  }
  if (status['privacyStatus'] !== 'private') {
    return { ok: false, error: 'This video is already public — its moment cannot be moved.' }
  }

  const writeParams = new URLSearchParams({ part: 'status' })
  const write = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?${writeParams.toString()}`,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ id: videoId, status: { ...status, publishAt: publishAtIso } }),
    },
  )
  if (!write.ok) {
    const payload = (await write.json().catch(() => ({}))) as {
      error?: { message?: string }
    }
    return {
      ok: false,
      error: payload.error?.message ?? `videos.update answered ${write.status}`,
    }
  }
  return { ok: true }
}

const VIDEOS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/videos'

interface VideoSnippet {
  title?: string
  description?: string
  tags?: string[]
  categoryId?: string
  defaultLanguage?: string
  defaultAudioLanguage?: string
}

/** One `videos` call, its failure in words: Google's own where it gave any. */
async function videosCall(
  url: string,
  init: RequestInit,
  name: string,
): Promise<{ ok: true; items: { snippet?: VideoSnippet }[] } | { ok: false; error: string }> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    return { ok: false, error: 'Could not reach YouTube. Try again.' }
  }
  const payload = (await response.json().catch(() => ({}))) as {
    items?: { snippet?: VideoSnippet }[]
    error?: { message?: string }
  }
  if (!response.ok) {
    return { ok: false, error: payload.error?.message ?? `${name} answered ${response.status}` }
  }
  return { ok: true, items: payload.items ?? [] }
}

async function readSnippet(
  accessToken: string,
  videoId: string,
): Promise<{ ok: true; snippet: VideoSnippet } | { ok: false; error: string }> {
  const params = new URLSearchParams({ part: 'snippet', id: videoId })
  const read = await videosCall(
    `${VIDEOS_ENDPOINT}?${params.toString()}`,
    { headers: { authorization: `Bearer ${accessToken}` } },
    'videos.list',
  )
  if (!read.ok) return read
  const snippet = read.items[0]?.snippet
  return snippet
    ? { ok: true, snippet }
    : { ok: false, error: 'YouTube no longer knows this video — was it deleted in Studio?' }
}

const textOf = (snippet: VideoSnippet): VideoText & { title: string } => ({
  title: snippet.title ?? '',
  description: snippet.description ?? '',
  tags: snippet.tags ?? [],
})

/** A video's title, description and tags as they are on YouTube (decision 573). */
export async function readVideoText(
  accessToken: string,
  videoId: string,
): Promise<{ ok: true; text: VideoText & { title: string } } | { ok: false; error: string }> {
  const read = await readSnippet(accessToken, videoId)
  return read.ok ? { ok: true, text: textOf(read.snippet) } : read
}

/**
 * Replace a video's description and tags (`videos.update`, part=snippet).
 * Read-then-write like `movePublishAt`: the update replaces the whole snippet,
 * so the title, category and languages go back exactly as YouTube holds them.
 * `seen` is the text the owner was shown; anything else there now is an edit
 * they have not seen, and is never overwritten.
 */
export async function writeVideoText(
  accessToken: string,
  videoId: string,
  next: VideoText,
  seen: VideoText,
): Promise<{ ok: boolean; error?: string }> {
  const read = await readSnippet(accessToken, videoId)
  if (!read.ok) return read
  const { snippet } = read
  if (!sameVideoText(textOf(snippet), seen)) {
    return {
      ok: false,
      error: 'The text on YouTube changed since you compared. Compare again before you send it.',
    }
  }
  const { title, categoryId, defaultLanguage, defaultAudioLanguage } = snippet
  const params = new URLSearchParams({ part: 'snippet' })
  const write = await videosCall(
    `${VIDEOS_ENDPOINT}?${params.toString()}`,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      // A field YouTube did not answer with is undefined, which JSON leaves out.
      body: JSON.stringify({
        id: videoId,
        snippet: {
          title,
          categoryId,
          defaultLanguage,
          defaultAudioLanguage,
          description: next.description,
          tags: next.tags,
        },
      }),
    },
    'videos.update',
  )
  return write.ok ? { ok: true } : write
}

/**
 * Whether YouTube has finished processing an upload — the §7.2 item 8
 * "poll processing status" read. Errors count as "not yet": the poll's
 * caller gives up after a bounded wait either way.
 */
export async function videoProcessed(accessToken: string, videoId: string): Promise<boolean> {
  const params = new URLSearchParams({ part: 'processingDetails', id: videoId })
  const response = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?${params.toString()}`,
    {
      headers: { authorization: `Bearer ${accessToken}` },
    },
  )
  if (!response.ok) return false
  const payload = (await response.json().catch(() => ({}))) as {
    items?: { processingDetails?: { processingStatus?: string } }[]
  }
  return payload.items?.[0]?.processingDetails?.processingStatus === 'succeeded'
}

/**
 * How a failed `commentThreads.insert` should be treated (decision 538):
 * `permanent` stores its message on the record and stops, `not_yet` leaves the
 * comment pending (YouTube does not know the video yet), `retryable` is
 * Google's side or the network and passing.
 */
export class YoutubeCommentError extends Error {
  readonly kind: 'permanent' | 'not_yet' | 'retryable'
  constructor(message: string, kind: 'permanent' | 'not_yet' | 'retryable') {
    super(message)
    this.name = 'YoutubeCommentError'
    this.kind = kind
  }
}

/**
 * Post a top-level comment on a video (`commentThreads.insert`, 50 quota
 * units) and return the new thread id. Throws `YoutubeAuthError` on a 401,
 * and `YoutubeCommentError` for everything else, classified for the caller.
 */
export async function insertComment(
  accessToken: string,
  videoId: string,
  text: string,
): Promise<string> {
  let response: Response
  try {
    response = await fetch('https://www.googleapis.com/youtube/v3/commentThreads?part=snippet', {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        snippet: { videoId, topLevelComment: { snippet: { textOriginal: text } } },
      }),
    })
  } catch (cause) {
    throw new YoutubeCommentError(
      `commentThreads.insert could not reach YouTube: ${cause instanceof Error ? cause.message : String(cause)}`,
      'retryable',
    )
  }

  const payload = (await response.json().catch(() => ({}))) as {
    id?: string
    error?: { message?: string; errors?: { reason?: string }[] }
  }
  if (response.ok) {
    if (!payload.id) {
      throw new YoutubeCommentError(
        'commentThreads.insert answered without a thread id',
        'retryable',
      )
    }
    return payload.id
  }

  const reason = payload.error?.errors?.[0]?.reason
  const detail = payload.error?.message ?? `commentThreads.insert answered ${response.status}`
  if (response.status === 401) {
    // An expired or revoked access token; the caller refreshes, and only a
    // dead refresh token (invalid_grant, mapped in tokenRequest) needs the owner.
    throw new YoutubeAuthError(detail, false)
  }
  if (response.status === 403 && (reason === 'commentsDisabled' || reason === 'forbidden')) {
    throw new YoutubeCommentError(
      reason === 'commentsDisabled' ? 'Comments are turned off on this Short.' : detail,
      'permanent',
    )
  }
  if (response.status === 403 && reason === 'insufficientPermissions') {
    // The stored connection predates the comment scope: only a reconnect
    // fixes it, so retrying would only spend quota.
    throw new YoutubeCommentError(
      'YouTube has not allowed this app to post comments. Reconnect YouTube in Settings, Connections, then press Try again.',
      'permanent',
    )
  }
  if (response.status === 404 && reason === 'videoNotFound') {
    throw new YoutubeCommentError(detail, 'not_yet')
  }
  if (response.status === 400) {
    // YouTube is still working on the video: passing, not the owner's problem.
    throw new YoutubeCommentError(
      detail,
      reason === 'processingFailure' ? 'retryable' : 'permanent',
    )
  }
  throw new YoutubeCommentError(detail, 'retryable')
}

/**
 * The connection-health ping (spec section 9): the cheapest authenticated
 * read there is — `channels.list mine=true`, 1 quota unit.
 */
export async function pingChannel(accessToken: string): Promise<ChannelPing> {
  const params = new URLSearchParams({ part: 'id,snippet', mine: 'true' })
  const response = await fetch(`${CHANNELS_ENDPOINT}?${params.toString()}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  })

  const payload = (await response.json().catch(() => ({}))) as {
    items?: { id?: string; snippet?: { title?: string } }[]
    error?: { message?: string }
  }

  if (!response.ok) {
    return {
      ok: false,
      error: payload.error?.message ?? `channels.list answered ${response.status}`,
      ...(response.status >= 500 || response.status === 429 ? { retriable: true } : {}),
    }
  }
  const title = payload.items?.[0]?.snippet?.title
  if (!title) {
    return { ok: false, error: 'The Google account has no YouTube channel.' }
  }
  return { ok: true, channelId: payload.items?.[0]?.id, channelTitle: title }
}
