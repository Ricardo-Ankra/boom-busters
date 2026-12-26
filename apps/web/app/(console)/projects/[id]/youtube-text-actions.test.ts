// @vitest-environment node

import {
  createScriptVersion,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  getPublishRecord,
  insertShort,
  insertTimeline,
  mergePublishMetadata,
  publishRecords,
  recordChannelYoutubeVerify,
  requireTestDatabase,
  saveChannelYoutubeConnection,
  saveChapter,
  seed,
  shorts,
  timelines,
  updatePublishRecord,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS, FIRST_CHANNEL_ID, resolveBrandKit } from '@boom-busters/schemas'
import type { Timeline } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import type * as YoutubeLib from '@/lib/youtube'
import { savePublishDraft } from './publish-actions'
import { compareWithYoutube, updateOnYoutube } from './youtube-text-actions'

/**
 * "Update on YouTube" (decision 575): the owner compares the video's text with
 * the app's, and a second press sends the description and tags. YouTube is
 * mocked; the request itself is asserted in `lib/youtube.test.ts`.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/inngest/client', () => ({ inngest: { send: vi.fn() } }))
const youtube = vi.hoisted(() => ({
  refreshAccessToken: vi.fn(),
  readVideoText: vi.fn(),
  writeVideoText: vi.fn(),
}))
vi.mock('@/lib/youtube', async (importOriginal) => ({
  ...(await importOriginal<typeof YoutubeLib>()),
  ...youtube,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip
const LIVE = {
  title: 'The title on YouTube',
  description: 'This documentary examines a company.',
  tags: ['finance'],
}

const TIMELINE: Timeline = {
  version: 1,
  fps: 30,
  width: 1920,
  height: 1080,
  brand: resolveBrandKit(DEFAULT_SETTINGS),
  narration: [
    {
      r2Key: 'mock://voice/p0.wav',
      startMs: 0,
      durationMs: 6000,
      chapterId: '01HQ0000000000000000000CH1',
      paragraphIndex: 0,
    },
  ],
  music: null,
  captions: { words: [], style: 'karaoke' },
  slots: [
    {
      type: 'still',
      startMs: 0,
      durationMs: 6000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/x.png' } },
    },
  ],
  overlays: [],
}

describeDb('Update on YouTube', () => {
  let shortId: string
  let recordId: string

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    vi.clearAllMocks()
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(shorts)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'The auditors refused to sign.',
      estRuntimeSec: 12,
    })
    shortId = (
      await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'The statements',
        segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      })
    ).id
    const record = await ensurePublishRecord(db, 'short', shortId)
    recordId = record.id
    await mergePublishMetadata(db, recordId, {
      title: 'The title in the app',
      descriptionBody: 'Manila never had the money.',
      tags: ['manila', 'wirecard'],
    })
    await updatePublishRecord(db, recordId, { status: 'live', youtubeVideoId: 'vid-1' })
    await saveChannelYoutubeConnection(db, FIRST_CHANNEL_ID, {
      refreshToken: '1//refresh',
      encryptionKey: env.SECRETS_ENCRYPTION_KEY,
      youtubeChannelId: 'UC-first',
      youtubeChannelTitle: 'First',
    })
    await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'ok', 'UC-first')
    youtube.refreshAccessToken.mockResolvedValue({ accessToken: 'ya29.x' })
    youtube.readVideoText.mockResolvedValue({ ok: true, text: LIVE })
    youtube.writeVideoText.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  async function compared() {
    const result = await compareWithYoutube('short', shortId)
    if (!result.ok) throw new Error(result.error)
    return result.comparison
  }

  it("shows YouTube's text beside the app's, and writes nothing", async () => {
    const comparison = await compared()
    expect(youtube.readVideoText).toHaveBeenCalledWith('ya29.x', 'vid-1')
    expect(comparison.live).toEqual(LIVE)
    expect(comparison.next.description).toMatch(/^Manila never had the money\./)
    // The disclaimer the live text lost comes back with it.
    expect(comparison.next.description).toContain('Narration is AI-generated')
    expect(comparison.next.tags).toEqual(['manila', 'wirecard'])
    expect(comparison.same).toBe(false)
    expect(youtube.writeVideoText).not.toHaveBeenCalled()
  })

  it('says when YouTube already has this text', async () => {
    const { next } = await compared()
    youtube.readVideoText.mockResolvedValue({
      ok: true,
      text: {
        title: 'Any title',
        description: `${next.description.replace(/\n/g, '\r\n')}\n`,
        tags: [...next.tags].reverse(),
      },
    })
    expect((await compared()).same).toBe(true)
  })

  it('sends the description and tags that were shown, and records what went', async () => {
    const comparison = await compared()
    expect(await updateOnYoutube('short', shortId, comparison)).toEqual({ ok: true })
    expect(youtube.writeVideoText).toHaveBeenCalledWith(
      'ya29.x',
      'vid-1',
      comparison.next,
      expect.objectContaining({ description: LIVE.description, tags: LIVE.tags }),
    )
    const stored = await getPublishRecord(db, 'short', shortId)
    expect(stored?.status).toBe('live')
    expect(stored?.metadata).toMatchObject({
      title: 'The title in the app',
      description: comparison.next.description,
    })
  })

  it('refuses when the draft changed after the comparison', async () => {
    const comparison = await compared()
    expect(
      await savePublishDraft('short', shortId, { descriptionBody: 'Something else now.' }),
    ).toEqual({ ok: true })
    expect(await updateOnYoutube('short', shortId, comparison)).toEqual({
      ok: false,
      error: 'The draft changed since you compared. Compare again before you send it.',
    })
    expect(youtube.writeVideoText).not.toHaveBeenCalled()
  })

  it("passes on YouTube's refusal and records nothing", async () => {
    const comparison = await compared()
    youtube.writeVideoText.mockResolvedValue({ ok: false, error: 'The video has gone.' })
    expect(await updateOnYoutube('short', shortId, comparison)).toEqual({
      ok: false,
      error: 'The video has gone.',
    })
    const stored = await getPublishRecord(db, 'short', shortId)
    expect(stored?.metadata).not.toHaveProperty('description')
  })

  it('refuses a comparison that is not one', async () => {
    expect(
      await updateOnYoutube('short', shortId, { live: LIVE } as unknown as Parameters<
        typeof updateOnYoutube
      >[2]),
    ).toMatchObject({ ok: false })
    expect(youtube.writeVideoText).not.toHaveBeenCalled()
  })

  it('refuses a Short with no description of its own', async () => {
    await mergePublishMetadata(db, recordId, { descriptionBody: '' })
    expect(await compareWithYoutube('short', shortId)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/no description of its own/),
    })
  })

  it.each(['draft', 'failed', 'uploading', 'uploaded'] as const)(
    'refuses while the item is %s',
    async (status) => {
      await updatePublishRecord(db, recordId, { status })
      expect(await compareWithYoutube('short', shortId)).toEqual({
        ok: false,
        error: 'Only a video that is scheduled or live on YouTube can be updated.',
      })
      expect(youtube.refreshAccessToken).not.toHaveBeenCalled()
    },
  )

  it('refuses while a Test & Compare runs', async () => {
    await updatePublishRecord(db, recordId, { testStartedAt: new Date() })
    expect(await compareWithYoutube('short', shortId)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Test & Compare is running/),
    })
  })

  it('never uses a token on an unverified connection', async () => {
    await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'invalid')
    expect(await compareWithYoutube('short', shortId)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/reconnecting/),
    })
    expect(youtube.refreshAccessToken).not.toHaveBeenCalled()
  })

  it('warns that chapter times may be off when the film was assembled after the upload', async () => {
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, master.id, {
      status: 'live',
      youtubeVideoId: 'vid-m',
    })
    await db
      .update(publishRecords)
      .set({ uploadStartedAt: new Date(Date.now() - 60_000) })
      .where(eq(publishRecords.id, master.id))
    // Another suite's timelines on the shared fixture are not this test's.
    await db.delete(timelines).where(eq(timelines.projectId, FIXTURE_PROJECT_ID))
    const before = await compareWithYoutube('master', FIXTURE_PROJECT_ID)
    expect(before).toMatchObject({ ok: true, comparison: { warning: null } })
    const timeline = await insertTimeline(db, {
      projectId: FIXTURE_PROJECT_ID,
      json: TIMELINE,
      s3Key: '',
    })
    try {
      const after = await compareWithYoutube('master', FIXTURE_PROJECT_ID)
      expect(after).toMatchObject({
        ok: true,
        comparison: { warning: expect.stringMatching(/chapter times/) },
      })
    } finally {
      await db.delete(timelines).where(eq(timelines.id, timeline.id))
    }
  })

  it('in mock mode compares with what was last sent and contacts nobody', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    const comparison = await compared()
    expect(comparison.live.description).toBe('')
    expect(await updateOnYoutube('short', shortId, comparison)).toEqual({ ok: true })
    expect((await compared()).same).toBe(true)
    expect(youtube.refreshAccessToken).not.toHaveBeenCalled()
    expect(youtube.writeVideoText).not.toHaveBeenCalled()
  })

  it('unlocks the text and not the title once the item is on YouTube', async () => {
    expect(await savePublishDraft('short', shortId, { tags: 'one, two' })).toEqual({ ok: true })
    expect(await savePublishDraft('short', shortId, { title: 'New', tags: 'x' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/edit it in Studio/),
    })
    await updatePublishRecord(db, recordId, { status: 'uploading' })
    expect(await savePublishDraft('short', shortId, { tags: 'three' })).toEqual({
      ok: false,
      error: 'This item is uploading right now.',
    })
  })

  const pending = async () =>
    (await getPublishRecord(db, 'short', shortId))?.metadata['youtubeTextPending']

  it('saving tags on a live video marks its text as not on YouTube yet', async () => {
    await savePublishDraft('short', shortId, { tags: 'one, two' })
    expect(await pending()).toBe(true)
  })

  it('saving a title does not, nor does text saved before the upload', async () => {
    await updatePublishRecord(db, recordId, { status: 'draft', youtubeVideoId: null })
    await savePublishDraft('short', shortId, { title: 'Another title' })
    await savePublishDraft('short', shortId, { tags: 'one, two' })
    expect(await pending()).toBeUndefined()
  })

  it('keeps the mark for text saved while the update was on its way (decision 585)', async () => {
    const comparison = await compared()
    youtube.writeVideoText.mockImplementationOnce(async () => {
      await savePublishDraft('short', shortId, { tags: 'saved, meanwhile' })
      return { ok: true }
    })
    expect(await updateOnYoutube('short', shortId, comparison)).toEqual({ ok: true })
    expect(await pending()).toBe(true)
    const stored = await getPublishRecord(db, 'short', shortId)
    // The record still says what the video carries.
    expect(stored?.metadata).toMatchObject({
      tags: ['saved', 'meanwhile'],
      description: comparison.next.description,
    })
  })

  it('keeps it too for text saved while YouTube was read and found the same', async () => {
    const { next } = await compared()
    await mergePublishMetadata(db, recordId, { youtubeTextPending: true })
    youtube.readVideoText.mockImplementationOnce(async () => {
      await savePublishDraft('short', shortId, { tags: 'saved, meanwhile' })
      return { ok: true, text: { title: 'x', ...next } }
    })
    expect((await compared()).same).toBe(true)
    expect(await pending()).toBe(true)
  })

  it('updating clears the mark, and so does finding both texts the same', async () => {
    await savePublishDraft('short', shortId, { tags: 'one, two' })
    expect(await updateOnYoutube('short', shortId, await compared())).toEqual({ ok: true })
    expect(await pending()).toBe(false)

    await savePublishDraft('short', shortId, { tags: 'one, two' })
    expect(await pending()).toBe(true)
    await compared()
    expect(await pending()).toBe(true)
    const { next } = await compared()
    youtube.readVideoText.mockResolvedValue({ ok: true, text: { title: 'x', ...next } })
    expect((await compared()).same).toBe(true)
    expect(await pending()).toBe(false)
  })
})
