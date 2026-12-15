// @vitest-environment node

import {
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

/**
 * Decision 536: the link-comment poster against the real database. Every test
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

describeDb('link-comment-runner (decision 536)', () => {
  const projectIds: string[] = []

  function sweep() {
    // A fresh engine per event: a second execute replays the first's step results.
    return new InngestTestEngine({ function: linkCommentRunner }).execute({
      events: [{ name: 'inngest/scheduled.timer', data: {} }],
    })
  }

  function requested(recordId: string) {
    return new InngestTestEngine({ function: linkCommentRunner }).execute({
      events: [{ name: 'publish/link-comment.requested', data: { recordId } }],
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
        youtubeVideoId: 'SHORTvid001',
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
    expect(linkCommentText('The Title', 'abc123')).toBe(
      'Watch the full documentary: The Title\nhttps://www.youtube.com/watch?v=abc123',
    )
  })

  describe('mock mode', () => {
    it('records posted with a mock id and never calls YouTube', { timeout: 60_000 }, async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ recordId: short.id, outcome: 'mock-posted' }] })
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('posted')
      expect(row.linkCommentId).toBe(`mock-comment-${short.id.slice(-8)}`)
      expect(row.linkCommentPostedAt).not.toBeNull()
      expect(google.insertComment).not.toHaveBeenCalled()
      expect(google.refreshAccessToken).not.toHaveBeenCalled()
    })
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

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ recordId: short.id, outcome: 'posted' }] })
      expect(google.insertComment).toHaveBeenCalledWith(
        'ya29.comment',
        'SHORTvid001',
        'Watch the full documentary: Wirecard: The Audit That Lied\nhttps://www.youtube.com/watch?v=MASTERvid01',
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
      await makeShort(projectId)

      await sweep()

      expect(google.insertComment).toHaveBeenCalledWith(
        'ya29.comment',
        'SHORTvid001',
        'Watch the full documentary: The project title\nhttps://www.youtube.com/watch?v=MASTERvid01',
      )
    })

    it('an event run posts only its own record', { timeout: 60_000 }, async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const first = await makeShort(projectId)
      const second = await makeShort(projectId, { youtubeVideoId: 'SHORTvid002' })

      await requested(second.id)

      expect((await stored(first.id)).linkCommentStatus).toBe('pending')
      expect((await stored(second.id)).linkCommentStatus).toBe('posted')
      expect(google.insertComment).toHaveBeenCalledTimes(1)
    })

    it('leaves the Short pending while the documentary is not public yet', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { publishAt: new Date(Date.now() + 5 * HOUR) })
      const short = await makeShort(projectId)

      const { result } = await sweep()

      expect(result).toMatchObject({
        results: [{ recordId: short.id, outcome: 'documentary-not-public' }],
      })
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(google.insertComment).not.toHaveBeenCalled()
    })

    it('leaves the Short pending when the master has no video or is still a draft', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId, { status: 'draft', youtubeVideoId: null })
      const short = await makeShort(projectId)

      await sweep()
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(google.insertComment).not.toHaveBeenCalled()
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
      expect(google.insertComment).not.toHaveBeenCalled()
    })

    it('a permanent error marks the comment failed with the message', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockRejectedValue(
        new google.YoutubeCommentError('Comments are disabled on this video.', 'permanent'),
      )

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ outcome: 'failed' }] })
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('failed')
      expect(row.linkCommentError).toBe('Comments are disabled on this video.')
    })

    it('not-yet leaves it pending with no error stored', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockRejectedValue(new google.YoutubeCommentError('Not yet.', 'not_yet'))

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ outcome: 'not-yet' }] })
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('pending')
      expect(row.linkCommentError).toBeNull()
    })

    it('a retryable error leaves it pending inside 48 hours of the publish moment', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId, { publishAt: new Date(Date.now() - 47 * HOUR) })
      google.insertComment.mockRejectedValue(new google.YoutubeCommentError('Quota.', 'retryable'))

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ outcome: 'retrying' }] })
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
      google.insertComment
        .mockRejectedValueOnce(new google.YoutubeAuthError('expired'))
        .mockResolvedValueOnce('Ugw-thread-2')

      await sweep()

      expect(google.insertComment).toHaveBeenCalledTimes(2)
      expect(google.refreshAccessToken).toHaveBeenCalledTimes(2)
      const row = await stored(short.id)
      expect(row.linkCommentStatus).toBe('posted')
      expect(row.linkCommentId).toBe('Ugw-thread-2')
    })

    it('a second 401 is a dead token: connection invalid, one notice, still pending', async () => {
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)
      google.insertComment.mockRejectedValue(new google.YoutubeAuthError('expired'))

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ outcome: 'reconnect' }] })
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
      expect(notify).toHaveBeenCalledTimes(1)
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reconnect-youtube' }))

      // The connection is now invalid: a second sweep posts nothing and says nothing.
      notify.mockClear()
      google.insertComment.mockClear()
      await sweep()
      expect(google.insertComment).not.toHaveBeenCalled()
      expect(notify).not.toHaveBeenCalled()
    })

    it('never posts with a token on an unverified connection', async () => {
      await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'invalid')
      const projectId = await makeProject()
      await makeMaster(projectId)
      const short = await makeShort(projectId)

      const { result } = await sweep()

      expect(result).toMatchObject({ results: [{ outcome: 'not-connected' }] })
      expect(google.refreshAccessToken).not.toHaveBeenCalled()
      expect(google.insertComment).not.toHaveBeenCalled()
      expect((await stored(short.id)).linkCommentStatus).toBe('pending')
    })
  })

  it('ignores a Short with no pending comment', async () => {
    const projectId = await makeProject()
    await makeMaster(projectId)
    const short = await makeShort(projectId, { linkCommentStatus: null })

    const { result } = await sweep()

    expect(result).toMatchObject({ outcome: 'none-due' })
    expect((await getPublishRecord(db, 'short', short.targetId))?.linkCommentStatus).toBeNull()
  })
})
