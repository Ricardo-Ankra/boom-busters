// @vitest-environment node

import {
  createChannel,
  currentBible,
  FIXTURE_PROJECT_ID,
  fixtureProject,
  getPublishRecord,
  insertRender,
  insertShort,
  mergePublishMetadata,
  projects,
  publishRecords,
  publishVariants,
  renders,
  requireTestDatabase,
  seed,
  recordChannelYoutubeVerify,
  saveChannelYoutubeConnection,
  shorts,
  thumbnails,
  titleCandidates,
  truncateRunMirror,
  updateRender,
  updateChannelSettings,
  updatePublishRecord,
  updateShort,
} from '@boom-busters/db'
import {
  DEFAULT_SETTINGS,
  FIRST_CHANNEL_BIBLE,
  FIRST_CHANNEL_ID,
  newId,
} from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { TITLE_ON_VIDEO_WAITS } from '@/lib/publish-record-rules'
import { nextQuotaDay } from '@/lib/quota-day'
import { presignGet } from '@/lib/storage'
import { setThumbnail } from '@/lib/youtube'
import { forgetRunRows } from '../middleware/run-mirror'
import { nextUploadRound, publishRunner } from './publish-runner'

/**
 * The publish-runner against the real database. The live path is asserted
 * up to the media-utils submit (the harness cannot drive past a wait); what
 * matters here: preconditions refuse in words and leave the record in
 * `draft`, the §5 atomic claim stamps the quota-day counter, the daily
 * budget defers, and the wire job carries `privacyStatus: 'private'` with
 * the SHORT-LIVED token.
 */

const broker = vi.hoisted(() => ({
  configured: true,
  submitMediaJob: vi.fn(),
}))
vi.mock('@/lib/broker', () => ({
  brokerConfigured: () => broker.configured,
  brokerCallbackUrl: () => 'http://localhost:3000/api/hooks/broker',
  submitMediaJob: broker.submitMediaJob,
  submitRender: vi.fn(),
  fetchRenderProgress: vi.fn(),
  cancelRender: vi.fn(),
}))

const storage = vi.hoisted(() => ({ configured: true }))
vi.mock('@/lib/storage', () => ({
  storageConfigured: () => storage.configured,
  presignGet: vi.fn().mockResolvedValue('https://r2.example.com/presigned'),
  putObject: vi.fn(),
}))

const providers = vi.hoisted(() => ({ mock: true }))
vi.mock('@boom-busters/providers', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, mockProvidersEnabled: () => providers.mock }
})

const google = vi.hoisted(() => ({
  refreshAccessToken: vi.fn(),
}))
vi.mock('@/lib/youtube', () => ({
  refreshAccessToken: google.refreshAccessToken,
  setThumbnail: vi.fn().mockResolvedValue({ ok: true }),
  videoProcessed: vi.fn().mockResolvedValue(true),
  YoutubeAuthError: class extends Error {
    needsReconnect = false
  },
}))

const notify = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notify', () => ({ notify }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const CHAPTER = '01HQ0000000000000000000CH1'

describeDb('publish-runner', () => {
  let engine: InngestTestEngine

  function requestedEvent(
    targetType: 'master' | 'short',
    targetId: string,
  ): [{ name: string; data: Record<string, unknown> }] {
    return [
      {
        name: 'publish/requested',
        data: { projectId: FIXTURE_PROJECT_ID, targetType, targetId },
      },
    ]
  }

  async function draftRecord(
    targetType: 'master' | 'short',
    targetId: string,
    overrides: Partial<typeof publishRecords.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(publishRecords)
      .values({
        channelId: FIRST_CHANNEL_ID,
        targetType,
        targetId,
        // A moment genuinely ahead: a hardcoded date rotted into the past
        // and quietly turned every fixture into a publish-now (decision 226).
        publishAt: new Date(Date.now() + 48 * 3600 * 1000),
        metadata: {
          title: 'The audit that lied',
          descriptionBody: 'Wirecard.',
          description: 'Wirecard.',
          tags: ['finance'],
        },
        ...overrides,
      })
      .returning()
    return row!
  }

  async function doneMasterRender() {
    const render = await insertRender(db, {
      projectId: FIXTURE_PROJECT_ID,
      timelineVersion: 1,
      kind: 'master',
    })
    await updateRender(db, render.id, { status: 'done', outputS3Key: 'renders/master.mp4' })
    return render
  }

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: publishRunner })
    vi.clearAllMocks()
    providers.mock = true
    broker.configured = true
    storage.configured = true
    google.refreshAccessToken.mockResolvedValue({ accessToken: 'ya29.short', expiresInSec: 3599 })
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await db.delete(publishRecords)
    await db.delete(renders)
    await db.delete(shorts)
    await updateChannelSettings(db, FIRST_CHANNEL_ID, { publish: { dailyUploadBudget: 4 } })
  })

  it(
    'mock mode: preconditions, atomic claim, scheduled with the stamp',
    { timeout: 120_000 },
    async () => {
      await doneMasterRender()
      const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
        uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
      })

      const { result } = await engine.execute({
        events: requestedEvent('master', FIXTURE_PROJECT_ID),
      })

      expect(result).toMatchObject({ outcome: 'mock-scheduled' })
      const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      expect(stored?.id).toBe(record.id)
      expect(stored?.status).toBe('scheduled')
      expect(stored?.youtubeVideoId).toContain('mock-')
      // The quota-day counter was stamped by the atomic claim.
      expect(stored?.uploadStartedAt).not.toBeNull()
      expect(broker.submitMediaJob).not.toHaveBeenCalled()
      // Decision 538: a master never gets a link comment.
      expect(stored?.linkCommentStatus).toBeNull()
    },
  )

  it('refusals leave the record in draft, with the reason in words', async () => {
    await doneMasterRender()
    await draftRecord('master', FIXTURE_PROJECT_ID, {
      uploadedThumbKeys: [], // masters need a thumbnail first
    })

    const { result } = await engine.execute({
      events: requestedEvent('master', FIXTURE_PROJECT_ID),
    })

    expect(result).toMatchObject({ outcome: 'refused' })
    expect((result as { reason: string }).reason).toContain('thumbnail')
    const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(stored?.status).toBe('draft')
    expect(stored?.error).toMatchObject({ message: expect.stringContaining('thumbnail') })
  })

  it('refuses a film while the title on the video has no picture', async () => {
    await doneMasterRender()
    const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
      uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
    })
    const [title] = await db
      .insert(titleCandidates)
      .values({ publishRecordId: record.id, text: 'Chosen first', origin: 'owner' })
      .returning()
    await mergePublishMetadata(db, record.id, {
      waitingTitles: [{ titleId: title!.id, place: 0 }],
    })

    const { result } = await engine.execute({
      events: requestedEvent('master', FIXTURE_PROJECT_ID),
    })
    expect(result).toMatchObject({ outcome: 'refused', reason: TITLE_ON_VIDEO_WAITS })
  })

  it("refuses a master with no line-up in the line-up's words", async () => {
    await doneMasterRender()
    await draftRecord('master', FIXTURE_PROJECT_ID, { metadata: {} })

    const { result } = await engine.execute({
      events: requestedEvent('master', FIXTURE_PROJECT_ID),
    })

    expect(result).toMatchObject({
      outcome: 'refused',
      reason: 'Line up a title and a thumbnail first.',
    })
    const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(stored?.status).toBe('draft')
    expect(stored?.error).toMatchObject({ message: 'Line up a title and a thumbnail first.' })
  })

  it(
    'a Short schedules without its related-link tick — the chip reminds after upload (decision 226)',
    { timeout: 120_000 },
    async () => {
      // The Studio act the chip records is only possible once the Short is
      // ON YouTube, so refusing the upload on it was a deadlock.
      const short = await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'x',
        segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
      })
      const render = await insertRender(db, {
        projectId: FIXTURE_PROJECT_ID,
        timelineVersion: 1,
        kind: 'short',
        shortId: short.id,
      })
      await updateRender(db, render.id, { status: 'done', outputS3Key: 'renders/short.mp4' })
      await updateShort(db, short.id, { renderId: render.id })
      await draftRecord('short', short.id)

      const { result } = await engine.execute({ events: requestedEvent('short', short.id) })

      expect(result).toMatchObject({ outcome: 'mock-scheduled' })
      const scheduled = await getPublishRecord(db, 'short', short.id)
      expect(scheduled?.status).toBe('scheduled')
      // Decision 538: a scheduled Short is waiting to post its link comment.
      expect(scheduled?.linkCommentStatus).toBe('pending')
    },
  )

  describe('the link comment waits only for a Short that goes public by itself (decision 538)', () => {
    async function readyShort(overrides: Partial<typeof publishRecords.$inferInsert>) {
      const short = await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'x',
        segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
      })
      const render = await insertRender(db, {
        projectId: FIXTURE_PROJECT_ID,
        timelineVersion: 1,
        kind: 'short',
        shortId: short.id,
      })
      await updateRender(db, render.id, { status: 'done', outputS3Key: 'renders/short.mp4' })
      await updateShort(db, short.id, { renderId: render.id })
      await draftRecord('short', short.id, overrides)
      return short
    }

    it('a publish-now private Short stays null: the owner uses the button once it is public', async () => {
      const short = await readyShort({
        privacyStatus: 'private',
        publishAt: new Date(Date.now() - 1000),
      })
      await engine.execute({ events: requestedEvent('short', short.id) })
      const stored = await getPublishRecord(db, 'short', short.id)
      expect(stored?.status).toBe('scheduled')
      expect(stored?.linkCommentStatus).toBeNull()
    })

    it('a publish-now public Short is queued', async () => {
      const short = await readyShort({
        privacyStatus: 'public',
        publishAt: new Date(Date.now() - 1000),
      })
      await engine.execute({ events: requestedEvent('short', short.id) })
      expect((await getPublishRecord(db, 'short', short.id))?.linkCommentStatus).toBe('pending')
    })

    it('a scheduled-ahead private Short is queued', async () => {
      const short = await readyShort({ privacyStatus: 'private' })
      await engine.execute({ events: requestedEvent('short', short.id) })
      expect((await getPublishRecord(db, 'short', short.id))?.linkCommentStatus).toBe('pending')
    })
  })

  it('a record already past draft is left exactly alone', async () => {
    await doneMasterRender()
    await draftRecord('master', FIXTURE_PROJECT_ID, {
      status: 'scheduled',
      uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
    })

    const { result } = await engine.execute({
      events: requestedEvent('master', FIXTURE_PROJECT_ID),
    })

    expect(result).toMatchObject({ outcome: 'already-handled', status: 'scheduled' })
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.status).toBe('scheduled')
  })

  it('the spent daily budget defers instead of uploading', { timeout: 120_000 }, async () => {
    await updateChannelSettings(db, FIRST_CHANNEL_ID, { publish: { dailyUploadBudget: 1 } })
    await doneMasterRender()
    // One upload already started in this quota day.
    await draftRecord('short', '01HQ00000000000000000000T9', {
      status: 'scheduled',
      uploadStartedAt: new Date(),
    })
    await draftRecord('master', FIXTURE_PROJECT_ID, {
      uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
    })

    // The overnight sleep is stubbed — the engine would otherwise
    // honour it in real time.
    let waits: unknown
    const { result } = await engine.execute({
      events: requestedEvent('master', FIXTURE_PROJECT_ID),
      steps: [
        {
          id: 'wait-quota-day',
          handler: async () => {
            waits = (await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata[
              'uploadWaitsUntil'
            ]
          },
        },
      ],
    })

    // An upload over the budget says when it starts by itself (decision 583).
    expect(waits).toBe(nextQuotaDay(new Date()).toISOString())
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).not.toHaveProperty(
      'uploadWaitsUntil',
    )

    // The budget is still spent on the re-check, so the item defers
    // rather than blowing the cap.
    expect(result).toMatchObject({ outcome: 'budget-deferred' })
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.status).toBe('draft')
  })

  describe('live path', () => {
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

    it(
      'hands media-utils the job with a SHORT-LIVED token, private, scheduled',
      { timeout: 120_000 },
      async () => {
        await doneMasterRender()
        const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
        })

        await engine.executeStep('submit-upload', {
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
        })

        expect(google.refreshAccessToken).toHaveBeenCalledWith('1//refresh-token')
        expect(broker.submitMediaJob).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'upload-youtube',
            videoS3Key: 'renders/master.mp4',
            accessToken: 'ya29.short',
            title: 'The audit that lied',
            privacyStatus: 'private',
            publishAt: record.publishAt!.toISOString(),
          }),
        )
        // The first channel sends today's job: none of the bible's category or language keys.
        const sent = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
        expect(sent).not.toHaveProperty('categoryId')
        expect(sent).not.toHaveProperty('defaultLanguage')
        expect(sent).not.toHaveProperty('defaultAudioLanguage')
        // The claim happened before the spend: the record is uploading.
        const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
        expect(stored?.status).toBe('uploading')
      },
    )

    it.each([
      { language: 'en', sent: true },
      { language: '', sent: false },
    ])(
      'sends a second channel its bible category, and its language only when set ($language)',
      { timeout: 120_000 },
      async ({ language, sent }) => {
        const second = await createChannel(db, {
          name: 'Second channel',
          handle: null,
          slug: `publish-second-${Math.random().toString(36).slice(2, 8)}`,
          settings: DEFAULT_SETTINGS,
          bible: { ...FIRST_CHANNEL_BIBLE, youtubeCategoryId: '27', language },
        })
        const bible = await currentBible(db, second.id)
        // A project of the second channel, frozen on that channel's bible.
        const secondProject = newId<'project'>()
        await db
          .insert(projects)
          .values({ ...fixtureProject, id: secondProject, channelId: second.id, bibleId: bible.id })
        await saveChannelYoutubeConnection(db, second.id, {
          refreshToken: '1//second-refresh',
          encryptionKey: env.SECRETS_ENCRYPTION_KEY,
          youtubeChannelId: `UC-second-${secondProject}`,
          youtubeChannelTitle: 'Second',
        })
        await recordChannelYoutubeVerify(db, second.id, 'ok', `UC-second-${secondProject}`)
        const render = await insertRender(db, {
          projectId: secondProject,
          timelineVersion: 1,
          kind: 'master',
        })
        await updateRender(db, render.id, { status: 'done', outputS3Key: 'renders/second.mp4' })
        await draftRecord('master', secondProject, {
          channelId: second.id,
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
        })

        await engine.executeStep('submit-upload', {
          events: [
            {
              name: 'publish/requested',
              data: { projectId: secondProject, targetType: 'master', targetId: secondProject },
            },
          ],
        })

        expect(broker.submitMediaJob).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'upload-youtube', categoryId: '27' }),
        )
        const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
        if (sent) {
          expect(job).toMatchObject({ defaultLanguage: language, defaultAudioLanguage: language })
        } else {
          expect(job).not.toHaveProperty('defaultLanguage')
          expect(job).not.toHaveProperty('defaultAudioLanguage')
        }
      },
    )

    it(
      'refuses with the reconnect message, and calls nothing, when the connection is invalid',
      { timeout: 120_000 },
      async () => {
        await doneMasterRender()
        await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
        })
        // A token is still stored (it may belong to the wrong YouTube account).
        await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'invalid')

        const { result } = await engine.execute({
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
        })

        expect(result).toMatchObject({ outcome: 'refused' })
        expect((result as { reason: string }).reason).toContain('needs reconnecting')
        expect(google.refreshAccessToken).not.toHaveBeenCalled()
        expect(broker.submitMediaJob).not.toHaveBeenCalled()
        const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
        expect(stored?.status).toBe('draft')
      },
    )

    it(
      'fails the claimed record instead of uploading when the connection went invalid after the preflight',
      { timeout: 120_000 },
      async () => {
        await doneMasterRender()
        await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
        })

        // Pre-flight ran against an ok connection; it then went invalid.
        const { result } = await engine.execute({
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
          steps: [
            {
              id: 'claim',
              handler: async () => {
                await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'invalid')
                return true
              },
            },
          ],
        })

        expect(result).toMatchObject({ outcome: 'reconnect' })
        expect(google.refreshAccessToken).not.toHaveBeenCalled()
        expect(broker.submitMediaJob).not.toHaveBeenCalled()
        const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
        expect(stored?.status).toBe('failed')
        expect(stored?.error).toMatchObject({
          message: expect.stringContaining('needs reconnecting'),
        })
      },
    )

    it(
      'a publish-now record uploads public, with no publishAt at all (decision 226)',
      { timeout: 120_000 },
      async () => {
        await doneMasterRender()
        await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          privacyStatus: 'public',
          publishAt: new Date(Date.now() - 1000),
        })

        await engine.executeStep('submit-upload', {
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
        })

        const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
        expect(job['privacyStatus']).toBe('public')
        // YouTube pairs publishAt with private; a public upload carries none.
        expect(job).not.toHaveProperty('publishAt')
      },
    )

    describe('text saved between the checks and the start (decision 585)', () => {
      /** The checks have passed and the record is not taken yet: the draft is still open. */
      const savedInBetween = (recordId: string, patch: Record<string, unknown>) => ({
        id: 'check-budget',
        handler: async () => {
          await mergePublishMetadata(db, recordId, patch)
          return { ok: true, wakeAtIso: null }
        },
      })

      it('is what goes up', { timeout: 120_000 }, async () => {
        await doneMasterRender()
        const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
        })
        await engine.executeStep('submit-upload', {
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
          steps: [
            savedInBetween(record.id, {
              title: 'Saved in between',
              descriptionBody: 'The last words.',
              tags: ['last tag'],
            }),
          ],
        })
        const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
        expect(job['title']).toBe('Saved in between')
        expect(job['description']).toMatch(/^The last words\./)
        expect(job['tags']).toEqual(['last tag'])
        const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
        expect(stored?.metadata['description']).toBe(job['description'])
      })

      /** The whole live path, with the wait for the upload answered at once. */
      async function uploaded(
        steps: { id: string; handler: () => unknown }[],
        meanwhile: () => Promise<void> = async () => {},
      ) {
        const answering = new InngestTestEngine({
          function: publishRunner,
          transformCtx: (ctx) => ({
            ...ctx,
            step: {
              ...ctx.step,
              waitForEvent: (async () => {
                await meanwhile()
                return {
                  name: 'media/job.completed',
                  data: {
                    projectId: FIXTURE_PROJECT_ID,
                    jobId: newId<'run'>(),
                    kind: 'upload-youtube',
                    ok: true,
                    result: { videoId: 'vid1', status: 'uploaded' },
                  },
                }
              }) as never,
            },
          }),
        })
        const { result } = await answering.execute({
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
          steps: [...steps, { id: 'set-thumbnail', handler: () => null }],
        })
        expect(result).toMatchObject({ outcome: 'scheduled' })
        return (await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))!.metadata
      }

      it(
        'is left as a To do when it cannot go up, and the checked text goes',
        { timeout: 120_000 },
        async () => {
          await doneMasterRender()
          const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          })
          const metadata = await uploaded([
            savedInBetween(record.id, { descriptionBody: 'x'.repeat(4990) }),
          ])
          const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
          expect(job['description']).toMatch(/^Wirecard\./)
          expect(metadata).toMatchObject({
            youtubeTextPending: true,
            description: job['description'],
          })
        },
      )

      it(
        'is a To do when its save landed after the upload read the text',
        { timeout: 120_000 },
        async () => {
          await doneMasterRender()
          const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          })
          const metadata = await uploaded([], () =>
            mergePublishMetadata(db, record.id, { tags: ['landed late'] }),
          )
          expect(metadata).toMatchObject({ tags: ['landed late'], youtubeTextPending: true })
        },
      )

      it('leaves no To do when nothing was saved', { timeout: 120_000 }, async () => {
        await doneMasterRender()
        providers.mock = true
        await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
        })
        await engine.execute({ events: requestedEvent('master', FIXTURE_PROJECT_ID) })
        const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
        expect(stored?.status).toBe('scheduled')
        expect(stored?.metadata).toMatchObject({ youtubeTextPending: false })
      })
    })

    describe('an upload that waited (decision 575)', () => {
      const HOUR = 3_600_000
      const slottedEvent = (targetType: 'master' | 'short', targetId: string) => {
        const [event] = requestedEvent(targetType, targetId)
        return [{ ...event, data: { ...event.data, slotted: true } }] as [typeof event]
      }

      /** The day's one upload is spent, so the next has to wait. */
      async function spentBudget() {
        await updateChannelSettings(db, FIRST_CHANNEL_ID, { publish: { dailyUploadBudget: 1 } })
        await draftRecord('short', '01HQ00000000000000000000T9', {
          status: 'scheduled',
          uploadStartedAt: new Date(),
        })
        await doneMasterRender()
      }

      it(
        'sends the title, description, tags and slot as they are after the wait',
        { timeout: 120_000 },
        async () => {
          await spentBudget()
          const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          })
          const moved = new Date(Date.now() + 72 * HOUR)
          await engine.executeStep('submit-upload', {
            events: slottedEvent('master', FIXTURE_PROJECT_ID),
            steps: [
              {
                id: 'wait-quota-day',
                handler: async () => {
                  // The draft is edited, not the description composed at scheduling.
                  await mergePublishMetadata(db, record.id, {
                    title: 'Edited while waiting',
                    descriptionBody: 'The new opening.',
                    tags: ['new tag'],
                  })
                  await updatePublishRecord(db, record.id, { publishAt: moved })
                  await db
                    .delete(publishRecords)
                    .where(eq(publishRecords.targetId, '01HQ00000000000000000000T9'))
                },
              },
            ],
          })
          const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
          expect(job['title']).toBe('Edited while waiting')
          expect(job['description']).toMatch(/^The new opening\./)
          expect(job['tags']).toEqual(['new tag'])
          expect(job['publishAt']).toBe(moved.toISOString())
          // The record says what was sent, and no longer that it waits.
          const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
          expect(stored?.metadata).toMatchObject({ youtubeTextPending: false })
          expect(stored?.metadata).not.toHaveProperty('uploadWaitsUntil')
          expect((stored?.metadata as { description: string }).description).toBe(job['description'])
          // When, not "tomorrow": the quota day can end later the same day.
          expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({
              title: 'Upload queued',
              body: expect.stringMatching(/starts by itself after \d{4}-\d\d-\d\d \d\d:\d\d UTC/),
            }),
          )
        },
      )

      it(
        'does not upload when the slot passed during the wait, and says so',
        { timeout: 120_000 },
        async () => {
          await spentBudget()
          const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          })
          const { result } = await engine.execute({
            events: slottedEvent('master', FIXTURE_PROJECT_ID),
            steps: [
              {
                id: 'wait-quota-day',
                handler: async () => {
                  await updatePublishRecord(db, record.id, {
                    publishAt: new Date(Date.now() - HOUR),
                  })
                  await db
                    .delete(publishRecords)
                    .where(eq(publishRecords.targetId, '01HQ00000000000000000000T9'))
                },
              },
            ],
          })
          expect(result).toMatchObject({ outcome: 'refused' })
          expect(broker.submitMediaJob).not.toHaveBeenCalled()
          const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
          expect(stored?.status).toBe('draft')
          expect(stored?.error).toMatchObject({
            message: expect.stringContaining('publish time passed'),
          })
          expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'The upload did not run' }),
          )
        },
      )

      it(
        'tells the owner when it is refused after the wait for any other reason',
        { timeout: 120_000 },
        async () => {
          await spentBudget()
          const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          })
          const { result } = await engine.execute({
            events: slottedEvent('master', FIXTURE_PROJECT_ID),
            steps: [
              {
                id: 'wait-quota-day',
                handler: async () => {
                  await updatePublishRecord(db, record.id, { uploadedThumbKeys: [] })
                  await db
                    .delete(publishRecords)
                    .where(eq(publishRecords.targetId, '01HQ00000000000000000000T9'))
                },
              },
            ],
          })
          expect(result).toMatchObject({ outcome: 'refused' })
          expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({
              title: 'The upload did not run',
              body: expect.stringContaining('No thumbnail is uploaded yet'),
            }),
          )
          // A queued upload that is refused stops saying it waits.
          const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
          expect(stored?.metadata).not.toHaveProperty('uploadWaitsUntil')
        },
      )

      it(
        'says at once when uploads start again after the slot, and does not wait',
        { timeout: 120_000 },
        async () => {
          await spentBudget()
          await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
            publishAt: new Date(Date.now() + 5 * 60_000),
          })
          // Uploads start again ten minutes after the quota day turns, at the soonest.
          const waited = vi.fn()
          const { result } = await engine.execute({
            events: slottedEvent('master', FIXTURE_PROJECT_ID),
            steps: [{ id: 'wait-quota-day', handler: waited }],
          })
          expect(result).toMatchObject({ outcome: 'slot-before-budget' })
          expect(waited).not.toHaveBeenCalled()
          const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
          expect(stored?.status).toBe('draft')
          expect(stored?.error).toMatchObject({
            message: expect.stringMatching(/Pick a later slot/),
          })
          expect(notify).toHaveBeenCalledTimes(1)
        },
      )

      it(
        "says at once when YouTube's own quota outlasts the slot, and queues nothing",
        { timeout: 120_000 },
        async () => {
          await doneMasterRender()
          await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
            publishAt: new Date(Date.now() + 5 * 60_000),
          })
          // The harness cannot hand a waitForEvent result through its step mocks.
          const answering = new InngestTestEngine({
            function: publishRunner,
            transformCtx: (ctx) => ({
              ...ctx,
              step: {
                ...ctx.step,
                waitForEvent: (async () => ({
                  name: 'media/job.completed',
                  data: { ok: false, error: 'quotaExceeded' },
                })) as never,
              },
            }),
          })
          const { result } = await answering.execute({
            events: slottedEvent('master', FIXTURE_PROJECT_ID),
          })
          expect(result).toMatchObject({ outcome: 'slot-before-budget' })
          const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
          expect(stored?.status).toBe('draft')
          expect(stored?.error).toMatchObject({
            message: expect.stringMatching(/Pick a later slot/),
          })
        },
      )

      it(
        'an upload made for a slot that already passed is refused, not sent',
        { timeout: 120_000 },
        async () => {
          await doneMasterRender()
          await draftRecord('master', FIXTURE_PROJECT_ID, {
            uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
            publishAt: new Date(Date.now() - HOUR),
          })
          const { result } = await engine.execute({
            events: slottedEvent('master', FIXTURE_PROJECT_ID),
          })
          expect(result).toMatchObject({ outcome: 'refused' })
          expect(broker.submitMediaJob).not.toHaveBeenCalled()
        },
      )
    })

    it(
      "refuses a Short that would go out with the film's description",
      { timeout: 120_000 },
      async () => {
        const short = await insertShort(db, {
          projectId: FIXTURE_PROJECT_ID,
          title: 'x',
          segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
        })
        const render = await insertRender(db, {
          projectId: FIXTURE_PROJECT_ID,
          timelineVersion: 1,
          kind: 'short',
          shortId: short.id,
        })
        await updateRender(db, render.id, { status: 'done', outputS3Key: 'renders/short.mp4' })
        await updateShort(db, short.id, { renderId: render.id })
        await draftRecord('short', short.id, {
          metadata: { title: 'x', description: "The film's opening.", tags: [] },
        })
        const { result } = await engine.execute({ events: requestedEvent('short', short.id) })
        expect(result).toMatchObject({
          outcome: 'refused',
          reason: expect.stringMatching(/no description of its own/),
        })
        expect(broker.submitMediaJob).not.toHaveBeenCalled()
      },
    )

    it(
      'a pre-audit publish-now uploads private with no moment — the Studio flip stays human',
      { timeout: 120_000 },
      async () => {
        await doneMasterRender()
        await draftRecord('master', FIXTURE_PROJECT_ID, {
          uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
          privacyStatus: 'private',
          publishAt: new Date(Date.now() - 1000),
        })

        await engine.executeStep('submit-upload', {
          events: requestedEvent('master', FIXTURE_PROJECT_ID),
        })

        const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
        expect(job['privacyStatus']).toBe('private')
        // YouTube publishes a video at once on a past publishAt, so it is omitted.
        expect(job).not.toHaveProperty('publishAt')
      },
    )

    it('the label counts lined-up generated likenesses only', { timeout: 120_000 }, async () => {
      await doneMasterRender()
      const record = await draftRecord('master', FIXTURE_PROJECT_ID, {
        uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
      })
      // The film's slots hold no generated likeness; only a thumbnail does.
      const [thumbnail] = await db
        .insert(thumbnails)
        .values({
          publishRecordId: record.id,
          position: 0,
          source: 'generated',
          state: 'ready',
          composedKey: 'boom-busters/thumbs/a.png',
          depicts: ['Jan Marsalek'],
        })
        .returning()

      // On the bench and in no variant: it does not set the label.
      await engine.executeStep('submit-upload', {
        events: requestedEvent('master', FIXTURE_PROJECT_ID),
      })
      const bare = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
      expect(bare).not.toHaveProperty('containsSyntheticMedia')

      // Lined up: it does. A fresh engine, because a reused one replays its steps.
      const [title] = await db
        .insert(titleCandidates)
        .values({ publishRecordId: record.id, text: 'A title', origin: 'owner' })
        .returning()
      await db.insert(publishVariants).values({
        publishRecordId: record.id,
        position: 0,
        thumbnailId: thumbnail!.id,
        titleId: title!.id,
      })
      broker.submitMediaJob.mockClear()
      await db
        .update(publishRecords)
        .set({ status: 'draft' })
        .where(eq(publishRecords.id, record.id))
      engine = new InngestTestEngine({ function: publishRunner })
      await engine.executeStep('submit-upload', {
        events: requestedEvent('master', FIXTURE_PROJECT_ID),
      })

      expect(broker.submitMediaJob).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'upload-youtube', containsSyntheticMedia: true }),
      )
    })

    it('waits twenty minutes for a round, not hours', { timeout: 120_000 }, async () => {
      await doneMasterRender()
      await draftRecord('master', FIXTURE_PROJECT_ID, {
        uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
      })

      const { ctx } = await engine.executeStep('await-upload', {
        events: requestedEvent('master', FIXTURE_PROJECT_ID),
      })

      // A round is one Lambda of at most 15 minutes; a round killed without a
      // callback must not stall the publish for hours.
      expect(ctx.step.waitForEvent).toHaveBeenCalledWith(
        'await-upload',
        expect.objectContaining({ timeout: '20m' }),
      )
    })

    it('sends the budget and no resume on the first round', { timeout: 120_000 }, async () => {
      await doneMasterRender()
      await draftRecord('master', FIXTURE_PROJECT_ID, {
        uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
      })

      await engine.executeStep('submit-upload', {
        events: requestedEvent('master', FIXTURE_PROJECT_ID),
      })

      const job = broker.submitMediaJob.mock.calls[0]![0] as Record<string, unknown>
      expect(job['budgetMs']).toBe(720000)
      expect(job).not.toHaveProperty('resume')
    })

    describe('set-thumbnail', () => {
      const OLD_KEY = 'boom-busters/thumbs/old.jpg'
      const NEW_KEY = 'boom-busters/thumbs/new.jpg'

      // Runs the whole live path with the upload round answered at once. The
      // harness cannot hand a waitForEvent result through its step mocks, so
      // the wait is replaced on the context. It is also where the record's
      // first key changes: after the request and the preflight, before
      // set-thumbnail runs.
      async function runToThumbnail(change: () => Promise<void>) {
        await doneMasterRender()
        await draftRecord('master', FIXTURE_PROJECT_ID, { uploadedThumbKeys: [OLD_KEY] })
        const answering = new InngestTestEngine({
          function: publishRunner,
          transformCtx: (ctx) => ({
            ...ctx,
            step: {
              ...ctx.step,
              waitForEvent: (async () => {
                await change()
                return {
                  name: 'media/job.completed',
                  data: {
                    projectId: FIXTURE_PROJECT_ID,
                    jobId: newId<'run'>(),
                    kind: 'upload-youtube',
                    ok: true,
                    result: { videoId: 'vid1', status: 'uploaded' },
                  },
                }
              }) as never,
            },
          }),
        })
        return answering.execute({ events: requestedEvent('master', FIXTURE_PROJECT_ID) })
      }

      const changeFirstKey = () =>
        db
          .update(publishRecords)
          .set({ uploadedThumbKeys: [NEW_KEY] })
          .where(eq(publishRecords.targetId, FIXTURE_PROJECT_ID))
          .then(() => undefined)

      it(
        'sets the thumbnail the record lists when the upload runs',
        { timeout: 120_000 },
        async () => {
          vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }),
          )
          try {
            await runToThumbnail(changeFirstKey)
          } finally {
            vi.unstubAllGlobals()
          }

          expect(presignGet).toHaveBeenCalledWith(NEW_KEY)
          expect(presignGet).not.toHaveBeenCalledWith(OLD_KEY)
          expect(setThumbnail).toHaveBeenCalledWith(
            'ya29.short',
            'vid1',
            expect.any(Buffer),
            'image/jpeg',
          )
        },
      )

      it(
        'a thumbnail that cannot be read is reported and not sent',
        { timeout: 120_000 },
        async () => {
          vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))
          const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
          try {
            await runToThumbnail(async () => undefined)
          } finally {
            vi.unstubAllGlobals()
            errorLog.mockRestore()
          }

          expect(setThumbnail).not.toHaveBeenCalled()
          expect(notify).toHaveBeenCalledWith(
            expect.objectContaining({
              title: 'Thumbnail did not stick',
              body: 'The video is scheduled, but its stored thumbnail could not be read. Set it in Studio.',
            }),
          )
        },
      )
    })
  })
})

describe('nextUploadRound', () => {
  it('reads a finished upload as done', () => {
    expect(nextUploadRound({ videoId: 'abc', status: 'uploaded' })).toEqual({
      kind: 'done',
      videoId: 'abc',
    })
  })

  it('reads an in-progress result as a resume from where it stopped', () => {
    expect(
      nextUploadRound({
        status: 'in-progress',
        uploadUrl: 'https://upload.example.com/session/1',
        offset: 8388608,
        total: 1000000000,
      }),
    ).toEqual({
      kind: 'resume',
      resume: { uploadUrl: 'https://upload.example.com/session/1', offset: 8388608 },
    })
  })

  it('reads anything else as unreadable', () => {
    expect(nextUploadRound({ nonsense: true })).toEqual({ kind: 'unreadable' })
    expect(nextUploadRound(undefined)).toEqual({ kind: 'unreadable' })
  })
})
