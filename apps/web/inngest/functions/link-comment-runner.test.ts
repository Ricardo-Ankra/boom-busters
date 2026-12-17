// @vitest-environment node

import {
  channelYoutubeConnected,
  fixtureProject,
  getPublishRecord,
  insertShort,
  projects,
  publishRecords,
  recordChannelYoutubeVerify,
  requireTestDatabase,
  saveChannelYoutubeConnection,
  seed,
  shorts,
} from '@boom-busters/db'
import { FIRST_CHANNEL_ID, newId } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { eq, inArray } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { linkCommentRunner, linkCommentText } from './link-comment-runner'

type Swept = { result?: unknown }

/**
 * Decision 538: the link-comment poster against the real database. Every test
 * makes its own project, Shorts and publish records, and removes them; the
 * shared fixture project is never touched. YouTube is a mock, never called.
 */

const providers = vi.hoisted(() => ({ mock: true }))
vi.mock('@boom-busters/providers', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, mockProvidersEnabled: () => providers.mock }
})

const google = vi.hoisted(() => {
  class YoutubeAuthError extends Error {
    needsReconnect: boolean
    constructor(message: string, needsReconnect = false) {
      super(message)
      this.needsReconnect = needsReconnect
    }
  }
  class YoutubeCommentError extends Error {
    kind: 'permanent' | 'not_yet' | 'retryable'
    constructor(message: string, kind: 'permanent' | 'not_yet' | 'retryable') {
      super(message)
      this.kind = kind
    }
  }
  return {
    YoutubeAuthError,
    YoutubeCommentError,
    refreshAccessToken: vi.fn(),
    insertComment: vi.fn(),
  }
})
vi.mock('@/lib/youtube', () => google)

const notify = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notify', () => ({ notify }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const CHAPTER = '01HQ0000000000000000000CH1'
const HOUR = 3600 * 1000

describeDb('link-comment-runner (decision 538)', () => {
  const projectIds: string[] = []
  let shortCounter = 0

  /** The sweep's report, narrowed to this test's own records: other due rows may exist. */
  function mine(swept: Swept, ...recordIds: string[]) {
    const results = (swept.result as { results: { recordId: string; outcome: string }[] }).results
    return results.filter((entry) => recordIds.includes(entry.recordId))
  }

  /** YouTube comment calls for this test's own Short videos. */
  function callsFor(videoId: string) {
    return google.insertComment.mock.calls.filter((call) => call[1] === videoId)
  }

  function sweep() {
    // A fresh engine per event: a second execute replays the first's step results.
    return new InngestTestEngine({ function: linkCommentRunner }).execute({
      events: [{ name: 'inngest/scheduled.timer', data: {} }],
    })
  }

  function requested(recordId: string) {
    return new InngestTestEngine({ function: linkCommentRunner }).execute({
      events: [{ name: 'publish/link_comment.requested', data: { recordId } }],
    })
  }

  async function makeProject(title = 'The audit that lied') {
    const id = newId<'project'>()
    await db.insert(projects).values({ ...fixtureProject, id, title })
    projectIds.push(id)
    return id
  }

  async function makeMaster(
    projectId: string,
    overrides: Partial<typeof publishRecords.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(publishRecords)
      .values({
        channelId: FIRST_CHANNEL_ID,
        targetType: 'master',
        targetId: projectId,
        status: 'live',
        privacyStatus: 'public',
        youtubeVideoId: 'MASTERvid01',
        publishAt: new Date(Date.now() - 2 * HOUR),
        metadata: { title: 'Wirecard: The Audit That Lied' },
        ...overrides,
      })
      .returning()
    return row!
  }

  async function makeShort(
    projectId: string,
    overrides: Partial<typeof publishRecords.$inferInsert> = {},
  ) {
    shortCounter += 1
    const short = await insertShort(db, {
      projectId,
      title: 'x',
      segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
    })
    const [row] = await db
      .insert(publishRecords)
      .values({
        channelId: FIRST_CHANNEL_ID,
        targetType: 'short',
        targetId: short.id,
        status: 'live',
        youtubeVideoId: `SHORTvid${String(shortCounter).padStart(3, '0')}`,
        publishAt: new Date(Date.now() - HOUR),
        linkCommentStatus: 'pending',
        ...overrides,
      })
      .returning()
    return row!
  }

  async function stored(shortRecordId: string) {
    const [row] = await db.select().from(publishRecords).where(eq(publishRecords.id, shortRecordId))
    return row!
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    providers.mock = true
    google.refreshAccessToken.mockResolvedValue({ accessToken: 'ya29.comment', expiresInSec: 3599 })
    google.insertComment.mockResolvedValue('Ugw-thread-1')
    await seed(db)
  })

  afterEach(async () => {
    if (projectIds.length === 0) return
    const owned = await db
      .select({ id: shorts.id })
      .from(shorts)
      .where(inArray(shorts.projectId, projectIds))
    const targets = [...owned.map((row) => row.id), ...projectIds]
    await db.delete(publishRecords).where(inArray(publishRecords.targetId, targets))
    await db.delete(shorts).where(inArray(shorts.projectId, projectIds))
    await db.delete(projects).where(inArray(projects.id, projectIds))
    projectIds.length = 0
  })

  it('builds the exact comment text', () => {
    expect(linkCommentText('The Title')).toBe(
      'Full documentary: The Title\nTap the related video link on this Short, or find it on our channel.',
    )
  })

  describe('mock mode', () => {
    it(
      'the cron does nothing: real rows are never marked posted',
      { timeout: 60_000 },
      async () => {
        const projectId = await makeProject()
        await makeMaster(projectId)
        const short = await makeShort(projectId)

        const { result } = await sweep()

        expect(result).toMatchObject({ outcome: 'none-due', results: [] })
        expect((await stored(short.id)).linkCommentStatus).toBe('pending')
        expect(google.insertComment).not.toHaveBeenCalled()
      },
    )

    it(
      'the button records posted with a mock id and never calls YouTube',
      { timeout: 60_000 },
      async () => {
        const projectId = await makeProject()
        await makeMaster(projectId)
        const short = await makeShort(projectId)

        const { result } = await requested(short.id)

        expect(result).toMatchObject({ results: [{ recordId: short.id, outcome: 'mock-posted' }] })
        const row = await stored(short.id)
        expect(row.linkCommentStatus).toBe('posted')
        expect(row.linkCommentId).toBe(`mock-comment-${short.id.slice(-8)}`)
        expect(row.linkCommentPostedAt).not.toBeNull()
        expect(google.insertComment).not.toHaveBeenCalled()
        expect(google.refreshAccessToken).not.toHaveBeenCalled()
      },
    )
  })

  describe('live mode', () => {
    beforeEach(async () => {
      providers.mock = false
      await saveChannelYoutubeConnection(db, FIRST_CHANNEL_ID, {
        refreshToken: '1//refresh-token',
        encryptionKey: env.SECRETS_ENCRYPTION_KEY,
        youtubeChannelId: 'UC-first',
        youtubeChannelTitle: 'First',
      })
      await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'ok', 'UC-first')
    })

    it('posts a due Short and stores the thread id', { timeout: 60_000 }, async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'posted' }])
      expect(google.insertComment).toHaveBeenCalledWith(
        'ya29.comment',
        short.youtubeVideoId,
        'Full documentary: Wirecard: The Audit That Lied\nTap the related video link on this Short, or find it on our channel.',
      )
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('posted')
      expect(row.linkCommentId).toBe('Ugw-thread-1')
      expect(row.linkCommentPostedAt).not.toBeNull()
      expect(row.linkCommentError).toBeNull()
    })

    it('falls back to the project title when the master has no draft title', async () => {
      const projectId = await makeProject('The project title')
      await makeMaster(projectId, { metadata: {} })
      const short = await makeShort(projectId)

      await sweep()

      expect(google.insertComment).toHaveBeenCalledWith(
        'ya29.comment',
        short.youtubeVideoId,
        'Full documentary: The project title\nTap the related video link on this Short, or find it on our channel.',
      )
    })

    it('an event run posts only its own record', { timeout: 60_000 }, async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const first = await makeShort(projectId)
      const second = await makeShort(projectId)

      await requested(second.id)

      expect((await stored(first.id)).linkCommentStatus).toBe('pending')
      expect((await stored(second.id)).linkCommentStatus).toBe('posted')
      expect(callsFor(first.youtubeVideoId!)).toHaveLength(0)
      expect(callsFor(second.youtubeVideoId!)).toHaveLength(1)
    })

    it('leaves the Short pending while the documentary is not public yet', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { publishAt: new Date(Date.now() + 5 * HOUR) })
      const short = await makeShort(projectId)

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([
        { recordId: short.id, outcome: 'documentary-not-public' },
      ])
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(callsFor(short.youtubeVideoId!)).toHaveLength(0)
    })

    it('a documentary within the grace margin of its publish moment is not public yet', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { publishAt: new Date(Date.now() - 9 * 60_000) })
      const short = await makeShort(projectId)

      const swept = await sweep()
      expect(mine(swept, short.id)).toEqual([
        { recordId: short.id, outcome: 'documentary-not-public' },
      ])

      const project2 = await makeProject()
      await makeMaster(project2, { publishAt: new Date(Date.now() - 11 * 60_000) })
      const short2 = await makeShort(project2)
      const swept2 = await sweep()
      expect(mine(swept2, short2.id)).toEqual([{ recordId: short2.id, outcome: 'posted' }])
    })

    it('leaves the Short pending when the master has no video or is still a draft', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { status: 'draft', youtubeVideoId: null })
      const short = await makeShort(projectId)

      await sweep()
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(callsFor(short.youtubeVideoId!)).toHaveLength(0)
    })

    it('the cron leaves a publish-now private master alone; the button posts for it', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, {
        privacyStatus: 'private',
        uploadStartedAt: new Date(Date.now() - 1 * HOUR),
        publishAt: new Date(Date.now() - 2 * HOUR),
      })
      const short = await makeShort(projectId)

      const swept = await sweep()
      expect(mine(swept, short.id)).toEqual([
        { recordId: short.id, outcome: 'documentary-not-public' },
      ])
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')

      const { result } = await requested(short.id)
      expect(result).toMatchObject({ results: [{ recordId: short.id, outcome: 'posted' }] })
      expect((await stored(short.id)).linkCommentStatus).toBe('posted')
    })

    it('the cron posts for a private master with a real schedule', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, {
        privacyStatus: 'private',
        uploadStartedAt: new Date(Date.now() - 30 * HOUR),
        publishAt: new Date(Date.now() - 2 * HOUR),
      })
      const short = await makeShort(projectId)

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'posted' }])
    })

    it('skips a Short that is still private (publish moment ahead), event run included', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId, {
        status: 'scheduled',
        publishAt: new Date(Date.now() + 5 * HOUR),
      })

      await sweep()
      await requested(short.id)

      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(callsFor(short.youtubeVideoId!)).toHaveLength(0)
    })

    it('a Short inside the grace margin is not due, one past it is', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const early = await makeShort(projectId, { publishAt: new Date(Date.now() - 9 * 60_000) })
      const late = await makeShort(projectId, { publishAt: new Date(Date.now() - 11 * 60_000) })

      const swept = await sweep()

      expect(mine(swept, early.id, late.id)).toEqual([{ recordId: late.id, outcome: 'posted' }])
      expect((await stored(early.id)).linkCommentStatus).toBe('pending')
    })

    it('a permanent error marks the comment failed with the message', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockRejectedValue(
        new google.YoutubeCommentError('Comments are disabled on this video.', 'permanent'),
      )

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'failed' }])
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('failed')
      expect(row.linkCommentError).toBe('Comments are disabled on this video.')
    })

    it('not-yet leaves it pending with no error stored', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockRejectedValue(new google.YoutubeCommentError('Not yet.', 'not_yet'))

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'not-yet' }])
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('pending')
      expect(row.linkCommentError).toBeNull()
    })

    it('not-yet gives up 48 hours after the publish moment: failed, in words', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { publishAt: new Date(Date.now() - 60 * HOUR) })
      const inside = await makeShort(projectId, { publishAt: new Date(Date.now() - 47 * HOUR) })
      const outside = await makeShort(projectId, { publishAt: new Date(Date.now() - 49 * HOUR) })
      google.insertComment.mockRejectedValue(new google.YoutubeCommentError('Not yet.', 'not_yet'))

      await sweep()

      expect((await stored(inside.id)).linkCommentStatus).toBe('pending')
      const row = await stored(outside.id)
      expect(row.linkCommentStatus).toBe('failed')
      expect(row.linkCommentError).toBe('YouTube cannot find this Short.')
    })

    it('a retryable error leaves it pending inside 48 hours of the publish moment', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId, { publishAt: new Date(Date.now() - 47 * HOUR) })
      google.insertComment.mockRejectedValue(new google.YoutubeCommentError('Quota.', 'retryable'))

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'retrying' }])
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('pending')
      expect(row.linkCommentError).toBeNull()
    })

    it('a retryable error past 48 hours marks it failed with the message', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { publishAt: new Date(Date.now() - 60 * HOUR) })
      const short = await makeShort(projectId, { publishAt: new Date(Date.now() - 49 * HOUR) })
      google.insertComment.mockRejectedValue(
        new google.YoutubeCommentError('Insufficient permissions.', 'retryable'),
      )

      await sweep()

      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('failed')
      expect(row.linkCommentError).toBe('Insufficient permissions.')
    })

    it('a 401 refreshes the token once and retries the post', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockImplementation(async (_token: string, videoId: string) => {
        if (videoId !== short.youtubeVideoId) return 'Ugw-other'
        return callsFor(videoId).length === 1
          ? Promise.reject(new google.YoutubeAuthError('expired'))
          : 'Ugw-thread-2'
      })

      await sweep()

      expect(callsFor(short.youtubeVideoId!)).toHaveLength(2)
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('posted')
      expect(row.linkCommentId).toBe('Ugw-thread-2')
    })

    it('a second 401 is a dead token: connection invalid, one notice, still pending', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockRejectedValue(new google.YoutubeAuthError('expired'))

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'reconnect' }])
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(notify).toHaveBeenCalledTimes(1)
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reconnect-youtube' }))

      // The connection is now invalid: a second sweep posts nothing and says nothing.
      notify.mockClear()
      google.insertComment.mockClear()
      await sweep()
      expect(callsFor(short.youtubeVideoId!)).toHaveLength(0)
      expect(notify).not.toHaveBeenCalled()
    })

    it('a token endpoint 503 is transient: pending, connection kept, no notice', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.refreshAccessToken.mockRejectedValue(
        new google.YoutubeAuthError('token endpoint answered 503'),
      )

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'retrying' }])
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(callsFor(short.youtubeVideoId!)).toHaveLength(0)
      expect(await channelYoutubeConnected(db, FIRST_CHANNEL_ID)).toBe(true)
      expect(notify).not.toHaveBeenCalled()
    })

    it('a refresh token the endpoint refuses is a dead token', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.refreshAccessToken.mockRejectedValue(
        new google.YoutubeAuthError('invalid_grant', true),
      )

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'reconnect' }])
      expect(await channelYoutubeConnected(db, FIRST_CHANNEL_ID)).toBe(false)
      expect(notify).toHaveBeenCalledTimes(1)
    })

    it('never posts with a token on an unverified connection', async () => {
      await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'invalid')
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)

      const swept = await sweep()

      expect(mine(swept, short.id)).toEqual([{ recordId: short.id, outcome: 'not-connected' }])
      expect(callsFor(short.youtubeVideoId!)).toHaveLength(0)
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
    })
  })

  it('ignores a Short with no pending comment', async () => {
    const projectId = await makeProject()
    await makeMaster(projectId)
    const short = await makeShort(projectId, { linkCommentStatus: null })

    const swept = await sweep()

    expect(mine(swept, short.id)).toEqual([])
    expect((await getPublishRecord(db, 'short', short.targetId))?.linkCommentStatus).toBeNull()
  })
})
