// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  exchangeCode,
  insertComment,
  movePublishAt,
  pingChannel,
  readVideoText,
  refreshAccessToken,
  writeVideoText,
  YOUTUBE_SCOPES,
  YoutubeAuthError,
  YoutubeCommentError,
  youtubeAuthUrl,
  youtubeRedirectUri,
} from './youtube'

/**
 * The OAuth client against a mocked Google. What matters: the scopes are
 * EXACTLY the three the spec names (section 9), the consent parameters
 * guarantee a refresh token, and `invalid_grant` — the one failure a retry
 * cannot fix — is distinguished from everything else.
 */

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('YOUTUBE_CLIENT_ID', 'client-id.apps.googleusercontent.com')
  vi.stubEnv('YOUTUBE_CLIENT_SECRET', 'client-secret')
  vi.stubEnv('AUTH_URL', 'https://boom-busters.example.com')
  fetchMock.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status })
}

describe('youtubeAuthUrl', () => {
  it('asks for exactly the four scopes, offline, with forced consent', () => {
    const url = new URL(youtubeAuthUrl('state-123'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('scope')?.split(' ')).toEqual([...YOUTUBE_SCOPES])
    expect(YOUTUBE_SCOPES).toHaveLength(4)
    // commentThreads.insert takes only youtube.force-ssl, not youtube (decision 538).
    expect(YOUTUBE_SCOPES).toContain('https://www.googleapis.com/auth/youtube.force-ssl')
    // Together these guarantee the refresh token comes back — Google omits
    // it on a repeat consent otherwise.
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(url.searchParams.get('state')).toBe('state-123')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://boom-busters.example.com/api/youtube/callback',
    )
  })

  it('the redirect URI follows AUTH_URL, trailing slash tolerated', () => {
    vi.stubEnv('AUTH_URL', 'https://app.example.com/')
    expect(youtubeRedirectUri()).toBe('https://app.example.com/api/youtube/callback')
  })
})

describe('exchangeCode', () => {
  it('posts the code and returns the full grant', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        access_token: 'ya29.access',
        refresh_token: '1//refresh',
        expires_in: 3599,
      }),
    )

    const grant = await exchangeCode('4/the-code')

    expect(grant).toEqual({
      accessToken: 'ya29.access',
      refreshToken: '1//refresh',
      expiresInSec: 3599,
    })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://oauth2.googleapis.com/token')
    const body = new URLSearchParams(init.body as string)
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('4/the-code')
    expect(body.get('client_secret')).toBe('client-secret')
  })
})

describe('refreshAccessToken', () => {
  it('returns a short-lived access token without a refresh token', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { access_token: 'ya29.fresh', expires_in: 3600 }))

    const grant = await refreshAccessToken('1//refresh')
    expect(grant.accessToken).toBe('ya29.fresh')
    expect(grant.refreshToken).toBeUndefined()
  })

  it('marks invalid_grant as needing reconnection — a retry cannot fix it', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, { error: 'invalid_grant', error_description: 'Token has been revoked.' }),
    )

    const failure = await refreshAccessToken('1//dead').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(YoutubeAuthError)
    expect((failure as YoutubeAuthError).needsReconnect).toBe(true)
    expect((failure as YoutubeAuthError).message).toContain('invalid_grant')
  })

  it('any other failure is retriable, not a reconnect demand', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'internal_failure' }))

    const failure = await refreshAccessToken('1//refresh').catch((error: unknown) => error)
    expect((failure as YoutubeAuthError).needsReconnect).toBe(false)
  })
})

describe('pingChannel', () => {
  it('answers with the channel title on success', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { items: [{ id: 'UC-first', snippet: { title: 'Boom & Busters' } }] }),
    )

    expect(await pingChannel('ya29.access')).toEqual({
      ok: true,
      channelId: 'UC-first',
      channelTitle: 'Boom & Busters',
    })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('part=id%2Csnippet')
    expect(url).toContain('mine=true')
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer ya29.access')
  })

  it('a Google account with no channel is a stated failure, not a crash', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { items: [] }))
    const ping = await pingChannel('ya29.access')
    expect(ping.ok).toBe(false)
    expect(ping.error).toContain('no YouTube channel')
  })

  it('surfaces the API error message on a refused ping', async () => {
    fetchMock.mockResolvedValue(jsonResponse(403, { error: { message: 'Access Not Configured.' } }))
    const ping = await pingChannel('ya29.access')
    expect(ping).toEqual({ ok: false, error: 'Access Not Configured.' })
  })

  it.each([500, 503, 429])('a %i is a retriable failure', async (status) => {
    fetchMock.mockResolvedValue(jsonResponse(status, { error: { message: 'try later' } }))
    expect(await pingChannel('ya29.access')).toEqual({
      ok: false,
      error: 'try later',
      retriable: true,
    })
  })

  it.each([401, 403])('a %i is not retriable', async (status) => {
    fetchMock.mockResolvedValue(jsonResponse(status, { error: { message: 'no' } }))
    expect((await pingChannel('ya29.access')).retriable).toBeUndefined()
  })
})

describe('movePublishAt', () => {
  const CURRENT_STATUS = {
    privacyStatus: 'private',
    publishAt: '2026-09-04T15:00:00.000Z',
    selfDeclaredMadeForKids: false,
    embeddable: true,
    license: 'youtube',
  }

  it('reads the whole status first and writes it back with only the moment changed', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { items: [{ status: CURRENT_STATUS }] }))
      .mockResolvedValueOnce(jsonResponse(200, { id: 'vid-1' }))

    const moved = await movePublishAt('ya29.access', 'vid-1', '2026-09-11T15:00:00.000Z')

    expect(moved).toEqual({ ok: true })
    const [readUrl] = fetchMock.mock.calls[0] as [string]
    expect(readUrl).toContain('part=status')
    expect(readUrl).toContain('id=vid-1')

    const [writeUrl, writeInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(writeUrl).toContain('part=status')
    expect(writeInit.method).toBe('PUT')
    // The read-back status travels whole: a bare {publishAt} would reset
    // embeddability, licence and the made-for-kids declaration to defaults.
    expect(JSON.parse(writeInit.body as string)).toEqual({
      id: 'vid-1',
      status: { ...CURRENT_STATUS, publishAt: '2026-09-11T15:00:00.000Z' },
    })
  })

  it('refuses a video that is already public — nothing is written', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { items: [{ status: { privacyStatus: 'public' } }] }),
    )

    const moved = await movePublishAt('ya29.access', 'vid-1', '2026-09-11T15:00:00.000Z')

    expect(moved.ok).toBe(false)
    expect(moved.error).toContain('already public')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a video deleted in Studio is a stated failure, not a crash', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }))

    const moved = await movePublishAt('ya29.access', 'vid-gone', '2026-09-11T15:00:00.000Z')

    expect(moved.ok).toBe(false)
    expect(moved.error).toContain('no longer knows this video')
  })

  it('surfaces the API error message on a refused update', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { items: [{ status: CURRENT_STATUS }] }))
      .mockResolvedValueOnce(jsonResponse(403, { error: { message: 'The request is forbidden.' } }))

    const moved = await movePublishAt('ya29.access', 'vid-1', '2026-09-11T15:00:00.000Z')

    expect(moved).toEqual({ ok: false, error: 'The request is forbidden.' })
  })
})

describe('insertComment (decision 538)', () => {
  function failure(status: number, reason: string, message = 'nope'): Response {
    return jsonResponse(status, { error: { message, errors: [{ reason }] } })
  }

  it('posts the thread body and returns the new thread id', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { id: 'thread-9' }))
    await expect(insertComment('tok', 'vid-1', 'Full film: https://x.test')).resolves.toBe(
      'thread-9',
    )
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://www.googleapis.com/youtube/v3/commentThreads?part=snippet')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer tok')
    expect(JSON.parse(init.body as string)).toEqual({
      snippet: {
        videoId: 'vid-1',
        topLevelComment: { snippet: { textOriginal: 'Full film: https://x.test' } },
      },
    })
  })

  it('maps a 401 to the auth error', async () => {
    fetchMock.mockResolvedValueOnce(failure(401, 'authError', 'Invalid Credentials'))
    const error = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(YoutubeAuthError)
    expect((error as YoutubeAuthError).needsReconnect).toBe(false)
  })

  it('stores the plain message for disabled comments, permanent', async () => {
    fetchMock.mockResolvedValueOnce(failure(403, 'commentsDisabled'))
    const error = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(YoutubeCommentError)
    expect((error as YoutubeCommentError).kind).toBe('permanent')
    expect((error as Error).message).toBe('Comments are turned off on this Short.')
  })

  it('treats forbidden and 400 as permanent with the API message', async () => {
    fetchMock.mockResolvedValueOnce(failure(403, 'forbidden', 'Not allowed'))
    const forbidden = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect((forbidden as YoutubeCommentError).kind).toBe('permanent')
    expect((forbidden as Error).message).toBe('Not allowed')

    fetchMock.mockResolvedValueOnce(failure(400, 'invalidCriteria', 'Bad text'))
    const bad = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect((bad as YoutubeCommentError).kind).toBe('permanent')
    expect((bad as Error).message).toBe('Bad text')
  })

  it('asks for a reconnect when the connection lacks the comment permission, permanent', async () => {
    fetchMock.mockResolvedValueOnce(
      failure(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.'),
    )
    const error = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(YoutubeCommentError)
    expect((error as YoutubeCommentError).kind).toBe('permanent')
    expect((error as Error).message).toBe(
      'YouTube has not allowed this app to post comments. Reconnect YouTube in Settings, Connections, then press Try again.',
    )
  })

  it('treats a 400 processingFailure as retryable', async () => {
    fetchMock.mockResolvedValueOnce(failure(400, 'processingFailure', 'Still processing'))
    const error = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect((error as YoutubeCommentError).kind).toBe('retryable')
  })

  it('maps videoNotFound to not_yet', async () => {
    fetchMock.mockResolvedValueOnce(failure(404, 'videoNotFound'))
    const error = await insertComment('tok', 'v', 't').catch((e: unknown) => e)
    expect((error as YoutubeCommentError).kind).toBe('not_yet')
  })

  it('maps 5xx, other 403s and network failures to retryable', async () => {
    fetchMock.mockResolvedValueOnce(failure(503, 'backendError'))
    expect(
      ((await insertComment('t', 'v', 'x').catch((e: unknown) => e)) as YoutubeCommentError).kind,
    ).toBe('retryable')
    fetchMock.mockResolvedValueOnce(failure(403, 'quotaExceeded'))
    expect(
      ((await insertComment('t', 'v', 'x').catch((e: unknown) => e)) as YoutubeCommentError).kind,
    ).toBe('retryable')
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(
      ((await insertComment('t', 'v', 'x').catch((e: unknown) => e)) as YoutubeCommentError).kind,
    ).toBe('retryable')
  })
})

describe("a video's text (decision 575)", () => {
  const SNIPPET = {
    title: 'The title on YouTube',
    description: 'Old words.',
    tags: ['old'],
    categoryId: '27',
    defaultLanguage: 'en',
    defaultAudioLanguage: 'en',
    // Read-only fields the API answers with; they are not sent back.
    channelTitle: 'Channel',
    publishedAt: '2026-12-01T13:00:00Z',
    thumbnails: {},
  }
  const next = { description: 'New words.', tags: ['new', 'newer'] }
  const seen = { description: 'Old words.', tags: ['old'] }

  it('reads the title, description and tags', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [{ snippet: SNIPPET }] }))
    expect(await readVideoText('ya29.access', 'vid-1')).toEqual({
      ok: true,
      text: { title: 'The title on YouTube', description: 'Old words.', tags: ['old'] },
    })
    const [url] = fetchMock.mock.calls[0] as [string]
    expect(url).toContain('part=snippet')
    expect(url).toContain('id=vid-1')
  })

  it('reads a video with no tags as having none', async () => {
    const { tags: _tags, ...untagged } = SNIPPET
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [{ snippet: untagged }] }))
    expect(await readVideoText('ya29.access', 'vid-1')).toMatchObject({ text: { tags: [] } })
  })

  it('says when YouTube no longer has the video, or answers an error', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { items: [] }))
    expect(await readVideoText('ya29.access', 'vid-1')).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no longer knows this video/),
    })
    fetchMock.mockResolvedValueOnce(jsonResponse(403, { error: { message: 'quota spent' } }))
    expect(await readVideoText('ya29.access', 'vid-1')).toEqual({ ok: false, error: 'quota spent' })
  })

  it('answers in words when the network fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('socket hang up'))
    expect(await readVideoText('ya29.access', 'vid-1')).toMatchObject({ ok: false })
  })

  it('writes the new description and tags and keeps the title, category and languages', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { items: [{ snippet: SNIPPET }] }))
      .mockResolvedValueOnce(jsonResponse(200, { id: 'vid-1' }))
    expect(await writeVideoText('ya29.access', 'vid-1', next, seen)).toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(url).toContain('part=snippet')
    expect(url).not.toContain('status')
    expect(init.method).toBe('PUT')
    // videos.update replaces the whole snippet: what is left out is erased.
    expect(JSON.parse(init.body as string)).toEqual({
      id: 'vid-1',
      snippet: {
        title: 'The title on YouTube',
        categoryId: '27',
        defaultLanguage: 'en',
        defaultAudioLanguage: 'en',
        ...next,
      },
    })
  })

  it('writes nothing when the text on YouTube is not what the owner was shown', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { items: [{ snippet: { ...SNIPPET, description: 'Edited in Studio.' } }] }),
    )
    expect(await writeVideoText('ya29.access', 'vid-1', next, seen)).toEqual({
      ok: false,
      error: 'The text on YouTube changed since you compared. Compare again before you send it.',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("passes on YouTube's refusal of the write", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { items: [{ snippet: SNIPPET }] }))
      .mockResolvedValueOnce(jsonResponse(400, { error: { message: 'invalid description' } }))
    expect(await writeVideoText('ya29.access', 'vid-1', next, seen)).toEqual({
      ok: false,
      error: 'invalid description',
    })
  })
})
