// @vitest-environment node

import {
  addVariant,
  channelForProject,
  castMembers,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  getProject,
  getPublishRecord,
  insertRender,
  insertShort,
  truncateRunMirror,
  insertTimeline,
  listThumbnails,
  listVariants,
  mergePublishMetadata,
  recordLineUpOutcome,
  listCastMembers,
  recordChannelYoutubeVerify,
  saveChannelYoutubeConnection,
  updatePublishRecord,
  projects,
  publishRecords,
  publishVariants,
  renders,
  requireTestDatabase,
  saveChapter,
  scripts,
  shorts,
  seed,
  setProjectStage,
  thumbnails,
  timelines,
  titleCandidates,
  updateWorkspace,
  vidiqCredits,
} from '@boom-busters/db'
import {
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SETTINGS,
  EMPTY_BIBLE,
  FIRST_CHANNEL_ID,
  resolveBrandKit,
  THUMBNAIL_STALE_MS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import type { SearchBrief, Timeline } from '@boom-busters/schemas'
import type * as DbModule from '@boom-busters/db'
import type * as StorageLib from '@/lib/storage'
import type * as YoutubeLib from '@/lib/youtube'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FROZEN_BIBLE_INCOMPLETE_MESSAGE } from '@/lib/bible-gate'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import {
  advanceToPublish,
  generateDescription,
  publishNow,
  requestLinkCommentAction,
  reschedulePublish,
  scoreTags,
  schedulePublish,
  savePublishDraft,
  unlinkPublishRecord,
  uploadThumbnail,
} from './publish-actions'

/**
 * The publish actions against the test database. The title actions have their
 * own files (`title-actions.test.ts`, `title-actions.llm.test.ts`).
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const inngestSeam = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({ inngest: { send: inngestSeam.send } }))
const storageSeam = vi.hoisted(() => ({ putObject: vi.fn(), deleteObject: vi.fn() }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof StorageLib>()),
  putObject: storageSeam.putObject,
  deleteObject: storageSeam.deleteObject,
  storageConfigured: () => true,
}))
const youtube = vi.hoisted(() => ({
  movePublishAt: vi.fn(),
  refreshAccessToken: vi.fn(),
}))
vi.mock('@/lib/youtube', async (importOriginal) => ({
  ...(await importOriginal<typeof YoutubeLib>()),
  movePublishAt: youtube.movePublishAt,
  refreshAccessToken: youtube.refreshAccessToken,
}))
const callLlm = vi.hoisted(() => vi.fn())
const creditsSeam = vi.hoisted(() => ({ calls: 0, failOn: 0 }))
const readSeam = vi.hoisted(() => ({ after: undefined as undefined | (() => Promise<void>) }))
const credentialSeam = vi.hoisted(() => ({ fail: false, message: 'the credential store is down' }))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>()
  return {
    ...original,
    // The Nth read of the month's credits fails: the budget check is the first, each purchase another.
    vidiqCreditsThisMonth: (...args: Parameters<typeof original.vidiqCreditsThisMonth>) => {
      creditsSeam.calls += 1
      if (creditsSeam.calls === creditsSeam.failOn) throw new Error('the ledger is unreachable')
      return original.vidiqCreditsThisMonth(...args)
    },
    // Runs once, after an action has read its record: another writer's turn.
    latestTimeline: async (...args: Parameters<typeof original.latestTimeline>) => {
      const hook = readSeam.after
      readSeam.after = undefined
      await hook?.()
      return original.latestTimeline(...args)
    },
    vidiqCredential: (...args: Parameters<typeof original.vidiqCredential>) => {
      if (credentialSeam.fail) throw new Error(credentialSeam.message)
      return original.vidiqCredential(...args)
    },
  }
})
// A written description is followed by the fact check (decision 579), which passes
// everything here and is kept out of `callLlm`'s count: `lib/description-writing.test.ts`
// covers it.
vi.mock('@/lib/llm', () => ({
  callLlm: async (request: { system: string }, meta: unknown) =>
    request.system.startsWith('You check YouTube')
      ? { text: '{"verdicts": [{"n": 1, "ok": true, "reason": ""}]}' }
      : callLlm(request, meta),
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

/** A thumbnail and a title lined up as the next variant of the record; `addVariant` syncs the record. */
async function lineUp(
  recordId: string,
  text: string,
  composedKey: string,
): Promise<{ thumbnailId: string; titleId: string }> {
  const existing = await db
    .select()
    .from(thumbnails)
    .where(eq(thumbnails.publishRecordId, recordId))
  const [thumbnail] = await db
    .insert(thumbnails)
    .values({
      publishRecordId: recordId,
      position: existing.length,
      source: 'generated',
      state: 'ready',
      composedKey,
    })
    .returning()
  const [title] = await db
    .insert(titleCandidates)
    .values({ publishRecordId: recordId, text, origin: 'owner' })
    .returning()
  const added = await addVariant(db, recordId, { thumbnailId: thumbnail!.id, titleId: title!.id })
  if (!added.ok) throw new Error(`could not add a variant: ${added.reason}`)
  return { thumbnailId: thumbnail!.id, titleId: title!.id }
}

/** A finished master render on the shared fixture project; delete it in `finally`. */
async function finishedRender() {
  const render = await insertRender(db, {
    projectId: FIXTURE_PROJECT_ID,
    timelineVersion: 1,
    kind: 'master',
  })
  await db
    .update(renders)
    .set({ status: 'done', outputS3Key: 'boom-busters/renders/master.mp4' })
    .where(eq(renders.id, render.id))
  return render
}

/** A PNG header with the given size: all the upload action reads. */
function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'ascii')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

/** A JPEG start, one APP0 segment, then the frame header with the given size. */
function jpegBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(48)
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(bytes, 0)
  bytes.writeUInt16BE(16, 4)
  bytes.write('JFIF', 6, 'ascii')
  Buffer.from([0xff, 0xc0]).copy(bytes, 20)
  bytes.writeUInt16BE(17, 22)
  bytes[24] = 8
  bytes.writeUInt16BE(height, 25)
  bytes.writeUInt16BE(width, 27)
  return bytes
}

function thumbForm(bytes: Buffer, name: string): FormData {
  const form = new FormData()
  form.set('targetType', 'master')
  form.set('targetId', FIXTURE_PROJECT_ID)
  form.set('file', new File([new Uint8Array(bytes)], name))
  return form
}

function pngForm(): FormData {
  return thumbForm(pngBytes(1280, 720), 'thumb.png')
}

/** A one-chapter master: enough for the description to gloss one chapter. */
function masterTimeline(chapterId: string): Timeline {
  return {
    version: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    brand: resolveBrandKit(DEFAULT_SETTINGS),
    narration: [0, 1].map((index) => ({
      r2Key: `mock://voice/p${index}.wav`,
      startMs: index * 6000,
      durationMs: 6000,
      chapterId,
      paragraphIndex: index,
    })),
    music: null,
    captions: { words: [], style: 'karaoke' },
    slots: [
      {
        type: 'still',
        startMs: 0,
        durationMs: 12_000,
        transition: 'cut',
        motion: { kind: 'static' },
        payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/x.png' } },
      },
    ],
    overlays: [],
  }
}

describeDb('a project frozen to an incomplete bible (decision 293)', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    await seed(db)
    // A record another suite scheduled would refuse the edit.
    await db.delete(publishRecords)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(['', '1'])(
    'refuses the description with the gate message and no call (MOCK_PROVIDERS=%j)',
    async (mock) => {
      vi.stubEnv('MOCK_PROVIDERS', mock)
      const channel = await createChannel(db, {
        name: 'Blank channel',
        handle: null,
        slug: `blank-${Math.random().toString(36).slice(2, 8)}`,
        settings: DEFAULT_SETTINGS,
        bible: EMPTY_BIBLE,
      })
      const kase = await createCase(db, { channelId: channel.id, title: 'T', category: 'collapse' })
      const blank = await createProjectFromCase(db, { caseId: kase.id, title: 'T' })

      expect(await generateDescription('master', blank.id)).toEqual({
        ok: false,
        error: FROZEN_BIBLE_INCOMPLETE_MESSAGE,
      })
      expect(callLlm).not.toHaveBeenCalled()
    },
  )
})

/**
 * Decision 303: titles are grounded in the claim list; the search description
 * is written from the claims and the script, stamped with the script version
 * it was written for; and an opening the owner rewrites is stamped too.
 */
describeDb('the search description (decision 303)', () => {
  const DESCRIPTION = JSON.stringify({
    body: 'How Wirecard, the German payments company, collapsed in June 2020.',
    chapterGlosses: ['The trustee accounts that never existed'],
    hashtags: ['#Wirecard', '#Fraud', '#Documentary'],
    tags: ['Wirecard', 'Markus Braun'],
  })

  let chapterId = ''

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(timelines)
    await db.delete(scripts)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: '[pause] EY refused to sign the accounts.\n\nThe shares collapsed in nine days.',
      estRuntimeSec: 12,
    })
    chapterId = chapter.id
    await insertTimeline(db, {
      projectId: FIXTURE_PROJECT_ID,
      json: masterTimeline(chapter.id),
      s3Key: '',
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('writes the opening, the chapter glosses, the hashtags and tags, stamped with the script version', async () => {
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await savePublishDraft('master', FIXTURE_PROJECT_ID, {
      title: '',
      descriptionBody: '',
      tags: 'Owner tag',
    })
    callLlm.mockResolvedValueOnce({ text: DESCRIPTION })

    expect(await generateDescription('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

    const request = callLlm.mock.calls[0]![0] as { messages: { content: string }[] }
    const sent = request.messages.map((m) => m.content).join('\n')
    expect(sent).toContain('1. The audit')
    expect(sent).toContain('Wirecard AG filed for insolvency')
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).toMatchObject({
      descriptionBody: 'How Wirecard, the German payments company, collapsed in June 2020.',
      bodyScriptVersion: 1,
      // Keyed by chapter id: a rewritten script drops a gloss rather than
      // moving it under another chapter (decision 303, review).
      chapterGlosses: { [chapterId]: 'The trustee accounts that never existed' },
      hashtags: ['#Wirecard', '#Fraud', '#Documentary'],
      // The owner's tag is kept, first; the written ones join it.
      tags: ['Owner tag', 'Wirecard', 'Markus Braun'],
    })
  })

  it("sends the description no fixed line of the project's format", async () => {
    const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
    const format = { ...bible.formats[0]!, introLine: 'Settle in.', outroLine: 'Sleep well.' }
    const channel = await createChannel(db, {
      name: 'Fixed-line description channel',
      handle: null,
      slug: `fixed-desc-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...bible, formats: [format] },
    })
    const kase = await createCase(db, {
      channelId: channel.id,
      title: 'Wirecard',
      category: 'collapse',
    })
    const projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })).id
    const script = await createScriptVersion(db, projectId)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'Settle in.\n\nA billion euros was never there.\n\nSleep well.',
      estRuntimeSec: 12,
    })
    await insertTimeline(db, { projectId, json: masterTimeline(chapter.id), s3Key: '' })
    callLlm.mockResolvedValueOnce({ text: DESCRIPTION })

    expect(await generateDescription('master', projectId)).toEqual({ ok: true })

    const request = callLlm.mock.calls[0]![0] as { messages: { content: string }[] }
    const sent = request.messages.map((m) => m.content).join('\n')
    expect(sent).toContain('A billion euros was never there.')
    expect(sent).not.toContain('Settle in.')
    expect(sent).not.toContain('Sleep well.')
  })

  it("writes a Short's description from the clip, not the film's opening", async () => {
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Nine days',
      segmentRef: { chapterId, fromParagraph: 1, toParagraph: 1 },
    })
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({
        body: 'Wirecard shares collapsed in nine days.',
        chapterGlosses: [],
        hashtags: ['#Wirecard'],
        tags: ['Wirecard'],
      }),
    })

    expect(await generateDescription('short', short.id)).toEqual({ ok: true })

    for (const [request] of callLlm.mock.calls as [{ messages: { content: string }[] }][]) {
      const sent = request.messages.map((m) => m.content).join('\n')
      expect(sent).toContain('What this Short says:\nThe shares collapsed in nine days.')
      // The film's opening is another paragraph; it is not this Short.
      expect(sent).not.toContain('EY refused to sign the accounts')
    }
  })

  it('a description written while a set was claimed keeps the claim', async () => {
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const stamp = new Date().toISOString()
    // The model call is the slow part: a Generate press lands while it runs.
    callLlm.mockImplementationOnce(async () => {
      const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      await mergePublishMetadata(db, record.id, { thumbnailSetRequestedAt: stamp })
      return { text: DESCRIPTION }
    })

    expect(await generateDescription('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).toMatchObject({
      thumbnailSetRequestedAt: stamp,
      descriptionBody: 'How Wirecard, the German payments company, collapsed in June 2020.',
    })
  })

  it('stamps an opening the owner rewrites, and leaves the stamp when only the tags change', async () => {
    await savePublishDraft('master', FIXTURE_PROJECT_ID, {
      title: '',
      descriptionBody: 'My own opening.',
      tags: '',
    })
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).toMatchObject({
      bodyScriptVersion: 1,
    })
    await createScriptVersion(db, FIXTURE_PROJECT_ID)
    await savePublishDraft('master', FIXTURE_PROJECT_ID, {
      title: '',
      descriptionBody: 'My own opening.',
      tags: 'one more',
      hashtags: '#Wirecard, AI Documentary',
      chapterGlosses: { [chapterId]: '  The audit that said no  ' },
    })
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).toMatchObject({
      bodyScriptVersion: 1,
      hashtags: ['#Wirecard', '#AIDocumentary'],
      chapterGlosses: { [chapterId]: 'The audit that said no' },
    })
  })
})

describeDb('savePublishDraft saves one piece at a time', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await seed(db)
    await db.delete(publishRecords)
  })

  it('saving only the description leaves the title alone', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await mergePublishMetadata(db, record.id, { title: 'Kept title' })
    await savePublishDraft('master', FIXTURE_PROJECT_ID, {
      descriptionBody: 'Old opening.',
      tags: 'kept tag',
    })
    expect(
      await savePublishDraft('master', FIXTURE_PROJECT_ID, {
        descriptionBody: 'New opening.',
      }),
    ).toEqual({ ok: true })
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).toMatchObject({
      title: 'Kept title',
      descriptionBody: 'New opening.',
      tags: ['kept tag'],
    })
  })

  it("saving a master's draft never writes a title", async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await mergePublishMetadata(db, record.id, { title: 'The line-up title' })
    await savePublishDraft('master', FIXTURE_PROJECT_ID, {
      descriptionBody: 'My opening.',
      tags: 'kept tag',
    })
    expect(await savePublishDraft('master', FIXTURE_PROJECT_ID, { title: 'New title' })).toEqual({
      ok: true,
    })
    expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata).toMatchObject({
      title: 'The line-up title',
      descriptionBody: 'My opening.',
      tags: ['kept tag'],
    })
  })

  it("saving a Short's draft still writes its title", async () => {
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'A point',
      segmentRef: { chapterId: 'c1', fromParagraph: 0, toParagraph: 0 },
    })
    try {
      expect(await savePublishDraft('short', short.id, { title: 'A Short title' })).toEqual({
        ok: true,
      })
      expect((await getPublishRecord(db, 'short', short.id))?.metadata).toMatchObject({
        title: 'A Short title',
      })
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.targetId, short.id))
      await db.delete(shorts).where(eq(shorts.id, short.id))
    }
  })
})

describeDb('reschedulePublish on an unverified connection', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    vi.clearAllMocks()
    await seed(db)
    await db.delete(publishRecords)
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, record.id, {
      status: 'scheduled',
      youtubeVideoId: 'vid-1',
      publishAt: new Date(Date.now() + 86_400_000),
    })
    await saveChannelYoutubeConnection(db, FIRST_CHANNEL_ID, {
      refreshToken: '1//refresh',
      encryptionKey: env.SECRETS_ENCRYPTION_KEY,
      youtubeChannelId: 'UC-first',
      youtubeChannelTitle: 'First',
    })
    youtube.refreshAccessToken.mockResolvedValue({ accessToken: 'ya29.x' })
    youtube.movePublishAt.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const later = () => new Date(Date.now() + 3 * 86_400_000).toISOString()

  it('refuses, and never mints a token, when the connection is invalid', async () => {
    await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'invalid')

    const result = await reschedulePublish('master', FIXTURE_PROJECT_ID, later())

    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/reconnecting/) })
    expect(youtube.refreshAccessToken).not.toHaveBeenCalled()
    expect(youtube.movePublishAt).not.toHaveBeenCalled()
  })

  it('moves the slot when the connection is ok', async () => {
    await recordChannelYoutubeVerify(db, FIRST_CHANNEL_ID, 'ok', 'UC-first')

    expect(await reschedulePublish('master', FIXTURE_PROJECT_ID, later())).toEqual({ ok: true })
    expect(youtube.movePublishAt).toHaveBeenCalledTimes(1)
  })
})

describeDb('point Shorts publish only after their long form', () => {
  const day = 86_400_000
  let pointShortId: string
  let teaserShortId: string
  let excerptShortId: string

  async function masterAt(status: 'draft' | 'scheduled' | 'live', publishAt: Date | null) {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, record.id, { status, publishAt })
  }

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    youtube.movePublishAt.mockReset()
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(shorts)
    const base = {
      projectId: FIXTURE_PROJECT_ID,
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
    }
    pointShortId = (
      await insertShort(db, { ...base, title: 'A point', kind: 'point', pointId: 'p1' })
    ).id
    teaserShortId = (await insertShort(db, { ...base, title: 'A teaser', kind: 'teaser' })).id
    excerptShortId = (await insertShort(db, { ...base, title: 'An excerpt' })).id
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const at = (offset: number) => new Date(Date.now() + offset).toISOString()

  it('takes no upload of a point Short while the Shorts are being planned again', async () => {
    await masterAt('live', new Date(Date.now() - day))
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'shorts',
      stageStatus: 'awaiting_review',
      shortsPhase: 'points',
    })
    const refusal = {
      ok: false,
      error:
        'These Shorts are being planned again, so this one cannot go out. Keep the current ' +
        'Shorts first, or approve the new talking points.',
    }

    expect(await schedulePublish('short', pointShortId, at(3 * day))).toEqual(refusal)
    expect(await publishNow('short', pointShortId)).toEqual(refusal)
    expect(await getPublishRecord(db, 'short', pointShortId)).toBeUndefined()
    // A teaser is not being replaced.
    expect(await publishNow('short', teaserShortId)).not.toEqual(refusal)
  })

  it('goes back to Publish after the current Shorts are kept, the long film untouched', async () => {
    const publishAt = new Date(Date.now() + 2 * day)
    await masterAt('scheduled', publishAt)
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'shorts',
      stageStatus: 'awaiting_review',
      shortsPhase: 'review',
    })
    // A run another file left in the mirror would read as one still in flight.
    await truncateRunMirror(db)

    expect(await advanceToPublish(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)).toMatchObject({
      status: 'scheduled',
      publishAt,
    })
  })

  it('refuses to schedule while the long form has no publish time', async () => {
    expect(await schedulePublish('short', pointShortId, at(3 * day))).toEqual({
      ok: false,
      error: 'Schedule the long-form video first.',
    })
    await masterAt('draft', null)
    expect(await schedulePublish('short', pointShortId, at(3 * day))).toEqual({
      ok: false,
      error: 'Schedule the long-form video first.',
    })
  })

  it("refuses a time that is not after the long form's, and names that time", async () => {
    const master = new Date(Date.now() + 5 * day)
    await masterAt('scheduled', master)
    const expected = `A Short goes out after its long-form video, which is scheduled for ${master.toLocaleString('en-ZA', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC.`

    expect(await schedulePublish('short', pointShortId, at(2 * day))).toEqual({
      ok: false,
      error: expected,
    })
    // The very same instant is not after it either.
    expect(await schedulePublish('short', pointShortId, master.toISOString())).toEqual({
      ok: false,
      error: expected,
    })
  })

  it('lets a time after the long form through the guard', async () => {
    await masterAt('scheduled', new Date(Date.now() + 2 * day))
    // Past the guard it meets the ordinary readiness check: no render yet.
    expect(await schedulePublish('short', pointShortId, at(3 * day))).toEqual({
      ok: false,
      error: 'This Short has no finished render to upload.',
    })
  })

  it('applies the same guard to a reschedule', async () => {
    const master = new Date(Date.now() + 5 * day)
    await masterAt('scheduled', master)
    const record = await ensurePublishRecord(db, 'short', pointShortId)
    await updatePublishRecord(db, record.id, {
      status: 'scheduled',
      youtubeVideoId: 'vid-s',
      publishAt: new Date(Date.now() + 6 * day),
    })

    const result = await reschedulePublish('short', pointShortId, at(2 * day))

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^A Short goes out after its long-form video/),
    })
    expect(youtube.movePublishAt).not.toHaveBeenCalled()
  })

  it('refuses Publish now unless the long form is live', async () => {
    const refusal = { ok: false, error: 'The long-form video has to be live first.' }
    expect(await publishNow('short', pointShortId)).toEqual(refusal)
    await masterAt('scheduled', new Date(Date.now() + day))
    expect(await publishNow('short', pointShortId)).toEqual(refusal)
    await masterAt('live', new Date(Date.now() - day))
    expect(await publishNow('short', pointShortId)).toEqual({
      ok: false,
      error: 'This Short has no finished render to upload.',
    })
  })

  describe('the long form cannot move past its Shorts', () => {
    const sayAt = (at: Date) =>
      `${at.toLocaleString('en-ZA', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC`

    async function scheduledShort(id: string, publishAt: Date) {
      const record = await ensurePublishRecord(db, 'short', id)
      await updatePublishRecord(db, record.id, {
        status: 'scheduled',
        youtubeVideoId: `vid-${id}`,
        publishAt,
      })
    }
    async function scheduledMaster(publishAt: Date) {
      const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      await updatePublishRecord(db, record.id, {
        status: 'scheduled',
        youtubeVideoId: 'vid-master',
        publishAt,
      })
    }

    it('refuses moving the long form to or past the earliest scheduled point Short', async () => {
      const earliest = new Date(Date.now() + 6 * day)
      const masterAt0 = new Date(Date.now() + 2 * day)
      await scheduledMaster(masterAt0)
      await scheduledShort(pointShortId, earliest)
      const refusal = {
        ok: false,
        error: `Move its Shorts first: the earliest goes out ${sayAt(earliest)}.`,
      }

      expect(await reschedulePublish('master', FIXTURE_PROJECT_ID, at(7 * day))).toEqual(refusal)
      // The very same instant is not before it either.
      expect(await reschedulePublish('master', FIXTURE_PROJECT_ID, earliest.toISOString())).toEqual(
        refusal,
      )
      expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.publishAt?.getTime()).toBe(
        masterAt0.getTime(),
      )
    })

    it('lets the long form move to a time before its Shorts', async () => {
      await scheduledMaster(new Date(Date.now() + 2 * day))
      await scheduledShort(pointShortId, new Date(Date.now() + 6 * day))
      const moved = new Date(Date.now() + 4 * day)

      expect(await reschedulePublish('master', FIXTURE_PROJECT_ID, moved.toISOString())).toEqual({
        ok: true,
      })
      expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.publishAt).toEqual(moved)
    })

    it('refuses unscheduling the long form while a point Short is scheduled, then allows it', async () => {
      const earliest = new Date(Date.now() + 6 * day)
      await scheduledMaster(new Date(Date.now() + 2 * day))
      await scheduledShort(pointShortId, earliest)

      expect(await unlinkPublishRecord('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: `Its Shorts are scheduled, so move or unlink them first: the earliest goes out ${sayAt(earliest)}.`,
      })
      expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.status).toBe('scheduled')

      // The Short is unlinked first, as the sentence says.
      expect(await unlinkPublishRecord('short', pointShortId)).toEqual({ ok: true })
      expect(await unlinkPublishRecord('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    })

    it('does not count teasers or excerpts', async () => {
      await scheduledMaster(new Date(Date.now() + 2 * day))
      await scheduledShort(teaserShortId, new Date(Date.now() + 3 * day))
      await scheduledShort(excerptShortId, new Date(Date.now() + 3 * day))

      expect(await reschedulePublish('master', FIXTURE_PROJECT_ID, at(9 * day))).toEqual({
        ok: true,
      })
    })
  })

  it('leaves teasers and excerpts unguarded', async () => {
    // No master record at all: a point Short would be refused here.
    for (const id of [teaserShortId, excerptShortId]) {
      const expected = { ok: false, error: 'This Short has no finished render to upload.' }
      expect(await schedulePublish('short', id, at(day))).toEqual(expected)
      expect(await publishNow('short', id)).toEqual(expected)
    }
  })
})

/**
 * Decision 568: the publish slots are the channel's. A moment another item on
 * the channel holds, from any project, is refused on schedule and on move.
 */
describeDb('one video per moment across the channel', () => {
  const day = 86_400_000
  let projectA: string
  let projectB: string
  let channelId: string

  beforeEach(async () => {
    vi.clearAllMocks()
    const channel = await createChannel(db, {
      name: 'Slot channel',
      handle: null,
      slug: `slots-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    channelId = channel.id
    const caseA = await createCase(db, { channelId, title: 'A', category: 'collapse' })
    const caseB = await createCase(db, { channelId, title: 'B', category: 'collapse' })
    projectA = (await createProjectFromCase(db, { caseId: caseA.id, title: 'Project A' })).id
    projectB = (await createProjectFromCase(db, { caseId: caseB.id, title: 'Project B' })).id
  })

  async function masterOf(projectId: string, status: 'scheduled' | 'failed' | 'draft', at: Date) {
    const record = await ensurePublishRecord(db, 'master', projectId)
    await updatePublishRecord(db, record.id, {
      status,
      youtubeVideoId: status === 'scheduled' ? `vid-${projectId}` : null,
      publishAt: at,
    })
  }

  const taken = {
    ok: false,
    error: 'That moment is already taken by the long-form video "Project B". Pick another time.',
  }

  it("refuses to schedule at a moment another project's video holds", async () => {
    const at = new Date(Date.now() + 4 * day)
    await masterOf(projectB, 'scheduled', at)

    expect(await schedulePublish('master', projectA, at.toISOString())).toEqual(taken)
    expect(inngestSeam.send).not.toHaveBeenCalled()
  })

  it("refuses to move onto a moment another project's video holds", async () => {
    const at = new Date(Date.now() + 4 * day)
    await masterOf(projectB, 'scheduled', at)
    await masterOf(projectA, 'scheduled', new Date(Date.now() + 2 * day))

    expect(await reschedulePublish('master', projectA, at.toISOString())).toEqual(taken)
    expect(youtube.movePublishAt).not.toHaveBeenCalled()
  })

  it('lets a failed record free its moment, and an item never clash with itself', async () => {
    const at = new Date(Date.now() + 4 * day)
    await masterOf(projectB, 'failed', at)
    // Its own draft at the same moment: re-pressing its slot retries the upload.
    await masterOf(projectA, 'draft', at)

    const result = await schedulePublish('master', projectA, at.toISOString())

    // Past the clash check, the ordinary readiness checks answer instead.
    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).not.toMatch(/already taken/)
  })

  it('leaves a moment held on another channel alone', async () => {
    const at = new Date(Date.now() + 4 * day)
    const other = await createChannel(db, {
      name: 'Other slot channel',
      handle: null,
      slug: `slots-other-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    const kase = await createCase(db, { channelId: other.id, title: 'C', category: 'collapse' })
    const elsewhere = await createProjectFromCase(db, { caseId: kase.id, title: 'Project C' })
    await masterOf(elsewhere.id, 'scheduled', at)

    const result = await schedulePublish('master', projectA, at.toISOString())
    expect((result as { error?: string }).error ?? '').not.toMatch(/already taken/)
  })
})

/**
 * The frozen search brief: the prompts carry it, the tags lead with it, and a
 * master's first three titles are scored with VidIQ (mock client here, so no
 * credit is spent), each call a ledger row. A cap refusal keeps the titles.
 */
describeDb('the search brief in titles, description and tags', () => {
  const keyword = (word: string) => ({
    keyword: word,
    volume: 50,
    competition: 40,
    overall: 50,
    estimatedMonthlySearch: 1000,
    growthPct: 0,
  })
  const BRIEF: SearchBrief = {
    subject: 'Wirecard',
    measuredAt: '2026-11-02T12:00:00.000Z',
    targetKeyword: keyword('wirecard scandal'),
    secondaryKeywords: [keyword('wirecard documentary')],
    searchedQuestions: ['Where did the missing billion go?'],
    outliers: [],
    titlePatterns: [],
    toldAlready: [],
    angleOptions: [],
    chosenAngle: null,
    formatKey: null,
    fit: null,
    searchedTitles: [],
    otherLanguages: [],
    recommendedAngle: null,
    recommendationReason: null,
    ownAngle: false,
  }
  const DESCRIPTION = JSON.stringify({
    body: 'How Wirecard collapsed in June 2020.',
    chapterGlosses: ['The audit'],
    hashtags: ['#Wirecard', '#Fraud', '#Documentary'],
    tags: ['Wirecard', 'wirecard scandal', 'fintech fraud'],
  })
  const setBrief = (value: SearchBrief | null) => db.update(projects).set({ searchBrief: value })
  const draft = async () =>
    (await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata as Record<string, unknown>

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(vidiqCredits)
    // Cast and a brief left by another suite would show up in the tags this suite asserts.
    await db.delete(castMembers)
    await setBrief(null)
    await updateWorkspace(db, DEFAULT_WORKSPACE_SETTINGS)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'EY refused to sign the accounts.',
      estRuntimeSec: 12,
    })
  })

  afterEach(async () => {
    creditsSeam.calls = 0
    creditsSeam.failOn = 0
    credentialSeam.fail = false
    credentialSeam.message = 'the credential store is down'
    await setBrief(null)
    vi.unstubAllEnvs()
  })

  it('sends the brief to the description prompt', async () => {
    await setBrief(BRIEF)
    callLlm.mockResolvedValueOnce({ text: DESCRIPTION })
    await generateDescription('master', FIXTURE_PROJECT_ID)
    const [description] = callLlm.mock.calls.map(([request]) => request as { system: string })
    expect(description!.system).toContain('in the first 150 characters')
    expect(description!.system).toContain('"Where did the missing billion go?"')
    expect(await db.select().from(vidiqCredits)).toHaveLength(0)
  })

  it('leads the tags with the owner, then the brief, then the model, and stores which came from the brief', async () => {
    await setBrief(BRIEF)
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await savePublishDraft('master', FIXTURE_PROJECT_ID, {
      title: '',
      descriptionBody: '',
      tags: 'Owner tag',
    })
    callLlm.mockResolvedValueOnce({ text: DESCRIPTION })
    expect(await generateDescription('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    // The project's cast follows the brief's keywords, before the model's tags.
    const cast = (await listCastMembers(db, FIXTURE_PROJECT_ID)).map((member) => member.name)
    const fromBrief = ['wirecard scandal', 'wirecard documentary', ...cast]
    expect(await draft()).toMatchObject({
      tags: ['Owner tag', ...fromBrief, 'Wirecard', 'fintech fraud'],
      searchTags: fromBrief,
    })
  })

  it('writes the model tags and stores no search tags without a brief', async () => {
    callLlm.mockResolvedValueOnce({ text: DESCRIPTION })
    expect(await generateDescription('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await draft()).toMatchObject({
      tags: ['Wirecard', 'wirecard scandal', 'fintech fraud'],
      searchTags: [],
    })
  })

  describe('writing again replaces the tags it wrote before (decision 575)', () => {
    const answer = (tags: string[]) => ({
      text: JSON.stringify({
        body: 'How Wirecard collapsed in June 2020.',
        chapterGlosses: [],
        hashtags: [],
        tags,
      }),
    })
    const write = async (tags: string[]) => {
      callLlm.mockResolvedValueOnce(answer(tags))
      expect(await generateDescription('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
      return (await draft())['tags']
    }
    const long = (kind: string) =>
      Array.from({ length: 15 }, (_, n) =>
        `${kind} tag ${String(n).padStart(2, '0')} `.padEnd(30, 'x'),
      )

    it('makes room for every new tag when the last write filled the limit', async () => {
      expect(await write(long('first'))).toEqual(long('first'))
      expect(await write(long('second'))).toEqual(long('second'))
    })

    it("keeps the owner's tags, whether typed before the first write or after it", async () => {
      await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      await savePublishDraft('master', FIXTURE_PROJECT_ID, { tags: 'typed before' })
      expect(await write(['old one', 'old two'])).toEqual(['typed before', 'old one', 'old two'])
      await savePublishDraft('master', FIXTURE_PROJECT_ID, {
        tags: 'typed before, old one, typed after',
      })
      expect(await write(['new one'])).toEqual(['typed before', 'typed after', 'new one'])
    })

    it('on a draft written before writes were recorded, replaces only what the brief and channel gave', async () => {
      const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      await mergePublishMetadata(db, record.id, {
        tags: ['unknown origin', 'from the brief', 'from the channel'],
        searchTags: ['From the brief'],
        channelTags: ['from the channel'],
      })
      expect(await write(['new one'])).toEqual(['unknown origin', 'new one'])
    })
  })

  /** Thirty characters, with a space, so YouTube counts thirty-two. */
  const spacedTag = (kind: string, n: number) =>
    `${kind} tag ${String(n).padStart(2, '0')} `.padEnd(30, 'x')

  it('refuses to save tags over 500 as YouTube counts them, though their plain join fits', async () => {
    const tags = Array.from({ length: 16 }, (_, n) => spacedTag('owner', n))
    expect(tags.join(',').length).toBeLessThanOrEqual(500)
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(
      await savePublishDraft('master', FIXTURE_PROJECT_ID, {
        title: '',
        descriptionBody: '',
        tags: tags.join(', '),
      }),
    ).toEqual({
      ok: false,
      error: expect.stringContaining("527 of YouTube's 500 characters") as unknown as string,
    })
  })

  it('stops joining written tags at 500 as YouTube counts them, quotes included', async () => {
    const owner = Array.from({ length: 14 }, (_, n) => spacedTag('owner', n))
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(
      await savePublishDraft('master', FIXTURE_PROJECT_ID, {
        title: '',
        descriptionBody: '',
        tags: owner.join(', '),
      }),
    ).toEqual({ ok: true })
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({
        body: 'How Wirecard collapsed in June 2020.',
        chapterGlosses: [],
        hashtags: [],
        tags: Array.from({ length: 5 }, (_, n) => spacedTag('model', n)),
      }),
    })
    expect(await generateDescription('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    const tags = (await draft())['tags'] as string[]
    // The plain join would have let a sixteenth in at 495; quoted, that is 527.
    expect(tags).toEqual([...owner, spacedTag('model', 0)])
    expect(youtubeTagChars(tags)).toBe(494)
  })

  describe('a channel with tags, a format, a pillar and a hashtag', () => {
    const FILLER = ['a', 'b', 'c', 'd', 'e'].map((letter) => letter.repeat(30))
    /** Channel tags worth 174 characters joined: the last cannot fit in 150. */
    const CHANNEL_TAGS = ['history', 'sleep', ...FILLER]
    const ANSWER = JSON.stringify({
      body: 'How Wirecard collapsed in June 2020.',
      chapterGlosses: [],
      hashtags: ['#Wirecard', '#Fraud', '#Documentary'],
      tags: ['fintech fraud', 'HISTORY FOR SLEEP'],
    })

    async function channelProject(hashtag: string): Promise<string> {
      const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
      const format = {
        ...bible.formats[0]!,
        keywords: ['History', 'history for sleep'],
      }
      const channel = await createChannel(db, {
        name: 'Tagged channel',
        handle: null,
        slug: `tagged-${Math.random().toString(36).slice(2, 8)}`,
        settings: DEFAULT_SETTINGS,
        bible: {
          ...bible,
          formats: [format],
          channelTags: CHANNEL_TAGS,
          channelHashtag: hashtag,
          caseCategories: bible.caseCategories.map((c) =>
            c.key === 'collapse' ? { ...c, keywords: ['empire'] } : c,
          ),
        },
      })
      const kase = await createCase(db, {
        channelId: channel.id,
        title: 'Wirecard',
        category: 'collapse',
      })
      return (await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })).id
    }
    const draftOf = async (projectId: string, type: 'master' | 'short' = 'master') =>
      (await getPublishRecord(db, type, projectId))?.metadata as Record<string, unknown>

    it('orders the tags, drops case-insensitive repeats, stays within 500, and records the channel tags', async () => {
      const projectId = await channelProject('')
      await ensurePublishRecord(db, 'master', projectId)
      await savePublishDraft('master', projectId, {
        title: '',
        descriptionBody: '',
        tags: 'My Tag',
      })
      await setBrief(BRIEF)
      callLlm.mockResolvedValueOnce({ text: ANSWER })
      expect(await generateDescription('master', projectId)).toEqual({ ok: true })
      const stored = await draftOf(projectId)
      const tags = stored['tags'] as string[]
      expect(tags[0]).toBe('My Tag')
      expect(tags.slice(1, 7)).toEqual(['history', 'sleep', ...FILLER.slice(0, 4)])
      expect(tags.slice(7, 9)).toEqual(['history for sleep', 'empire'])
      expect(new Set(tags.map((t) => t.toLowerCase())).size).toBe(tags.length)
      expect(youtubeTagChars(tags)).toBeLessThanOrEqual(500)
      expect(stored['channelTags']).toEqual([
        'history',
        'sleep',
        ...FILLER.slice(0, 4),
        'history for sleep',
        'empire',
      ])
      expect(stored['channelTagsDropped']).toEqual([FILLER[4]])
    })

    it('leads the hashtags with the channel hashtag and keeps three in all', async () => {
      const projectId = await channelProject('HistoryForSleep')
      callLlm.mockResolvedValueOnce({ text: ANSWER })
      expect(await generateDescription('master', projectId)).toEqual({ ok: true })
      expect((await draftOf(projectId))['hashtags']).toEqual([
        '#HistoryForSleep',
        '#Wirecard',
        '#Fraud',
      ])
    })

    it('does not repeat the channel hashtag when the model wrote it too', async () => {
      const projectId = await channelProject('Wirecard')
      callLlm.mockResolvedValueOnce({ text: ANSWER })
      expect(await generateDescription('master', projectId)).toEqual({ ok: true })
      expect((await draftOf(projectId))['hashtags']).toEqual([
        '#Wirecard',
        '#Fraud',
        '#Documentary',
      ])
    })

    it('keeps the format and pillar keywords out of the prompt: they are tags (decision 579)', async () => {
      const projectId = await channelProject('')
      callLlm.mockResolvedValueOnce({ text: ANSWER })
      await generateDescription('master', projectId)
      const request = callLlm.mock.calls[0]![0] as { system: string }
      expect(request.system).not.toContain('history for sleep')
      expect((await draftOf(projectId))['tags']).toContain('history for sleep')
    })

    it("leaves a Short's tags, hashtags and prompt as they were", async () => {
      const projectId = await channelProject('HistoryForSleep')
      const short = await insertShort(db, {
        projectId,
        title: 'Nine days',
        segmentRef: { chapterId: '01HQ0000000000000000000CH1', fromParagraph: 0, toParagraph: 0 },
      })
      callLlm.mockResolvedValueOnce({ text: ANSWER })
      expect(await generateDescription('short', short.id)).toEqual({ ok: true })
      const stored = await draftOf(short.id, 'short')
      expect(stored['tags']).toEqual(['fintech fraud', 'HISTORY FOR SLEEP'])
      expect(stored['hashtags']).toEqual(['#Wirecard', '#Fraud', '#Documentary'])
      expect(stored['channelTags']).toEqual([])
    })
  })

  describe("a Short's tags (decision 564)", () => {
    const scoredKeyword = (word: string, overall: number) => ({ ...keyword(word), overall })
    const SHORT_BRIEF: SearchBrief = {
      ...BRIEF,
      targetKeyword: scoredKeyword('wirecard scandal', 80),
      secondaryKeywords: [
        scoredKeyword('wirecard documentary', 20),
        scoredKeyword('wirecard explained', 60),
        scoredKeyword('markus braun', 70),
        scoredKeyword('enron vs wirecard', 10),
        scoredKeyword('fintech fraud', 55),
        scoredKeyword('wirecard collapse', 40),
      ],
    }
    const SHORT_ANSWER = JSON.stringify({
      body: 'The auditors asked for the Manila bank statements.',
      chapterGlosses: [],
      hashtags: ['#Wirecard'],
      tags: ['manila bank statements', 'german fintech', 'Wirecard'],
    })

    async function shortOnItsOwnChapter() {
      const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
      const chapter = await saveChapter(db, {
        scriptId: script.id,
        index: 0,
        title: 'The audit',
        contentMd: '[pause] The auditors at EY asked Wirecard for the Manila bank statements.',
        estRuntimeSec: 12,
      })
      return insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'The statements',
        segmentRef: { chapterId: chapter.id, fromParagraph: 0, toParagraph: 0 },
      })
    }
    const shortDraft = async (id: string) =>
      (await getPublishRecord(db, 'short', id))?.metadata as Record<string, unknown>

    it('puts what the Short names first and keeps the five best-scored film-wide tags', async () => {
      await setBrief(SHORT_BRIEF)
      const short = await shortOnItsOwnChapter()
      callLlm.mockResolvedValueOnce({ text: SHORT_ANSWER })
      expect(await generateDescription('short', short.id)).toEqual({ ok: true })
      const stored = await shortDraft(short.id)
      expect(stored['tags']).toEqual([
        'manila bank statements',
        'Wirecard',
        'german fintech',
        'wirecard scandal',
        'markus braun',
        'wirecard explained',
        'fintech fraud',
        'wirecard collapse',
      ])
      // Every brief tag is still recorded as the brief's, kept or not.
      expect(stored['searchTags']).toEqual([
        'wirecard scandal',
        ...SHORT_BRIEF.secondaryKeywords.map((row) => row.keyword),
      ])
    })

    it('ranks film-wide tags by the Score tags reading first, and reorders a list written before', async () => {
      await setBrief(SHORT_BRIEF)
      const short = await shortOnItsOwnChapter()
      callLlm.mockResolvedValueOnce({ text: SHORT_ANSWER })
      await generateDescription('short', short.id)
      const record = await getPublishRecord(db, 'short', short.id)
      await mergePublishMetadata(db, record!.id, {
        tagScores: {
          'wirecard documentary': {
            overall: 99,
            volume: 90,
            competition: 10,
            checkedAt: '2026-12-24T10:00:00.000Z',
          },
        },
      })
      callLlm.mockResolvedValueOnce({ text: SHORT_ANSWER })
      expect(await generateDescription('short', short.id)).toEqual({ ok: true })
      const tags = (await shortDraft(short.id))['tags'] as string[]
      expect(tags.slice(0, 4)).toEqual([
        'manila bank statements',
        'Wirecard',
        'german fintech',
        'wirecard documentary',
      ])
      expect(tags).toHaveLength(8)
      expect(tags).not.toContain('wirecard collapse')
      expect(tags).not.toContain('enron vs wirecard')
    })

    it("replaces the model's tags from the last write", async () => {
      const short = await shortOnItsOwnChapter()
      callLlm.mockResolvedValueOnce({ text: SHORT_ANSWER })
      await generateDescription('short', short.id)
      callLlm.mockResolvedValueOnce({
        text: SHORT_ANSWER.replace('german fintech', 'missing billions'),
      })
      await generateDescription('short', short.id)
      expect((await shortDraft(short.id))['tags']).toEqual([
        'manila bank statements',
        'Wirecard',
        'missing billions',
      ])
    })

    it("keeps the owner's own tags, after what the Short names", async () => {
      await setBrief(SHORT_BRIEF)
      const short = await shortOnItsOwnChapter()
      await ensurePublishRecord(db, 'short', short.id)
      await savePublishDraft('short', short.id, { tags: 'my own tag, EY auditors' })
      callLlm.mockResolvedValueOnce({ text: SHORT_ANSWER })
      expect(await generateDescription('short', short.id)).toEqual({ ok: true })
      const tags = (await shortDraft(short.id))['tags'] as string[]
      expect(tags.slice(0, 5)).toEqual([
        'EY auditors',
        'manila bank statements',
        'Wirecard',
        'my own tag',
        'german fintech',
      ])
    })
  })

  it("seeds the description from the first paragraph after the format's fixed line", async () => {
    const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
    const format = { ...bible.formats[0]!, introLine: 'Settle in.', outroLine: 'Sleep well.' }
    const channel = await createChannel(db, {
      name: 'Fixed-line channel',
      handle: null,
      slug: `fixed-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...bible, formats: [format] },
    })
    const kase = await createCase(db, {
      channelId: channel.id,
      title: 'Wirecard',
      category: 'collapse',
    })
    const projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })).id
    const script = await createScriptVersion(db, projectId)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'Settle in.\n\nA billion euros was never there.\n\nSleep well.',
      estRuntimeSec: 12,
    })

    const { descriptionIngredients } = await import('@/lib/publish-review')
    expect((await descriptionIngredients(db, projectId)).hook).toBe(
      'A billion euros was never there.',
    )
  })
})

describeDb('a Test & Compare that is running', () => {
  beforeEach(async () => {
    inngestSeam.send.mockClear()
    await seed(db)
    await db.delete(publishRecords)
  })
  afterEach(async () => {
    await db.delete(publishRecords)
  })

  it('refuses a new schedule while a test runs', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, record.id, { testStartedAt: new Date() })
    const refusal = {
      ok: false,
      error:
        'A Test & Compare is running on this video. YouTube stops the test if its title or thumbnail changes; record how it ended first.',
    }
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual(refusal)
    expect(await publishNow('master', FIXTURE_PROJECT_ID)).toEqual(refusal)
  })

  it('refuses to schedule while the set is being planned', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    // A Generate claim is fresh and no package row exists yet.
    await updatePublishRecord(db, record.id, {
      uploadedThumbKeys: ['boom-busters/thumbs/a.png'],
      metadata: {
        ...(record.metadata as object),
        thumbnailSetRequestedAt: new Date().toISOString(),
      },
    })
    const refusal = { ok: false, error: 'A set is being made. Wait for it to finish.' }
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual(refusal)
    expect(await publishNow('master', FIXTURE_PROJECT_ID)).toEqual(refusal)
  })

  it('refuses to schedule a master with no line-up', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, record.id, { uploadedThumbKeys: ['boom-busters/thumbs/a.png'] })
    await mergePublishMetadata(db, record.id, { title: 'A hand-written title' })
    const render = await finishedRender()
    const refusal = { ok: false, error: 'Line up a title and a thumbnail first.' }
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    try {
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual(refusal)
      expect(await publishNow('master', FIXTURE_PROJECT_ID)).toEqual(refusal)
      expect(inngestSeam.send).not.toHaveBeenCalled()
    } finally {
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it('refuses to schedule while the title on the video has no picture', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const [title] = await db
      .insert(titleCandidates)
      .values({ publishRecordId: record.id, text: 'Chosen first', origin: 'owner' })
      .returning()
    await mergePublishMetadata(db, record.id, {
      waitingTitles: [{ titleId: title!.id, place: 0 }],
    })
    await lineUp(record.id, 'The second title', 'boom-busters/thumbs/second.png')
    const render = await finishedRender()
    const refusal = { ok: false, error: 'The title on the video has no finished picture yet.' }
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    try {
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual(refusal)
      expect(await publishNow('master', FIXTURE_PROJECT_ID)).toEqual(refusal)
      expect(inngestSeam.send).not.toHaveBeenCalled()
    } finally {
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it("schedules with variant 1's title and thumbnail", async () => {
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    // A title written by hand is not what goes up: the line-up's is.
    // Scheduling again clears the wait of the upload it replaces.
    await mergePublishMetadata(db, record.id, {
      title: 'A hand-written title',
      uploadWaitsUntil: later,
    })
    await lineUp(record.id, 'The title of variant one', 'boom-busters/thumbs/variant-one.png')
    const render = await finishedRender()
    try {
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual({ ok: true })

      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send.mock.calls[0]![0]).toMatchObject({
        name: 'publish/requested',
        data: { targetType: 'master', targetId: FIXTURE_PROJECT_ID },
      })
      const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      expect(stored?.metadata).toMatchObject({ title: 'The title of variant one' })
      expect(stored?.metadata).not.toHaveProperty('uploadWaitsUntil')
      expect(stored?.uploadedThumbKeys).toEqual(['boom-busters/thumbs/variant-one.png'])
      expect(stored?.publishAt).not.toBeNull()
    } finally {
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it('waits for variant 1 and not for a thumbnail no variant uses', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const first = await lineUp(record.id, 'On the video', 'boom-busters/thumbs/a.png')
    await db.insert(thumbnails).values({
      publishRecordId: record.id,
      position: 1,
      source: 'generated',
      state: 'painting',
    })
    const render = await finishedRender()
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    try {
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual({ ok: true })
      await db
        .update(publishRecords)
        .set({ status: 'draft' })
        .where(eq(publishRecords.id, record.id))
      await db
        .update(thumbnails)
        .set({ state: 'painting' })
        .where(eq(thumbnails.id, first.thumbnailId))
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual({
        ok: false,
        error: 'A set is being made. Wait for it to finish.',
      })
    } finally {
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it("refuses to schedule while variant 1's thumbnail failed to compose", async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const first = await lineUp(record.id, 'On the video', 'boom-busters/thumbs/a.png')
    await db
      .update(thumbnails)
      .set({ state: 'failed', error: 'The compose step failed.' })
      .where(eq(thumbnails.id, first.thumbnailId))
    const render = await finishedRender()
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    try {
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual({
        ok: false,
        error:
          "Variant 1's thumbnail did not finish. Compose it again or regenerate it, then schedule.",
      })
      expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.status).toBe('draft')
      expect(inngestSeam.send).not.toHaveBeenCalled()
    } finally {
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it("refuses to schedule when variant 1's thumbnail died mid-compose", async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const first = await lineUp(record.id, 'On the video', 'boom-busters/thumbs/a.png')
    await db
      .update(thumbnails)
      .set({ state: 'painting', updatedAt: new Date(Date.now() - THUMBNAIL_STALE_MS - 60_000) })
      .where(eq(thumbnails.id, first.thumbnailId))
    const render = await finishedRender()
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    try {
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual({
        ok: false,
        error:
          "Variant 1's thumbnail did not finish. Compose it again or regenerate it, then schedule.",
      })
      expect((await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.status).toBe('draft')
      expect(inngestSeam.send).not.toHaveBeenCalled()
    } finally {
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it('scheduling keeps a set note written meanwhile', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await lineUp(record.id, 'On the video', 'boom-busters/thumbs/a.png')
    const render = await finishedRender()
    // The note lands after the action has read the record.
    readSeam.after = async () => {
      await mergePublishMetadata(db, record.id, { thumbnailSetNote: 'Keep the red one.' })
    }
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()

    try {
      await schedulePublish('master', FIXTURE_PROJECT_ID, later)

      const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      expect(stored?.publishAt).not.toBeNull()
      expect(stored?.metadata).toMatchObject({ thumbnailSetNote: 'Keep the red one.' })
    } finally {
      // The fixture project is shared: its finished render must not outlive the test.
      readSeam.after = undefined
      await db.delete(renders).where(eq(renders.id, render.id))
    }
  })

  it('unlinking a video clears its test stamps and frees a new upload', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const held = await lineUp(record.id, 'Title 1', 'composed-1.jpg')
    await updatePublishRecord(db, record.id, {
      status: 'live',
      youtubeVideoId: 'abc123',
      testStartedAt: new Date(Date.now() - 86_400_000),
      testReminderSentAt: new Date(),
    })
    await db
      .update(publishVariants)
      .set({ result: 'won', watchTimeShare: 60 })
      .where(eq(publishVariants.publishRecordId, record.id))
    expect(held.thumbnailId).toBeTruthy()

    expect(await unlinkPublishRecord('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

    const after = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(after?.testStartedAt).toBeNull()
    expect(after?.testEndedAt).toBeNull()
    expect(after?.testReminderSentAt).toBeNull()
    const [variant] = await listVariants(db, record.id)
    expect(variant?.result).toBe('won')
    expect(variant?.watchTimeShare).toBe(60)
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    const scheduled = await schedulePublish('master', FIXTURE_PROJECT_ID, later)
    expect(JSON.stringify(scheduled)).not.toContain('A Test & Compare is running')
  })

  it('starting over puts variant 1 back on the record', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await lineUp(record.id, 'Title of variant one', 'boom-busters/thumbs/one.png')
    await lineUp(record.id, 'Title of variant two', 'boom-busters/thumbs/two.png')
    await updatePublishRecord(db, record.id, {
      status: 'live',
      youtubeVideoId: 'abc123',
      testStartedAt: new Date(Date.now() - 86_400_000),
    })
    const [first, second] = await listVariants(db, record.id)
    await recordLineUpOutcome(db, record.id, {
      results: { [first!.id]: 'lost', [second!.id]: 'won' },
      shares: {},
      endedAt: new Date(),
    })
    const before = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(before?.metadata).toMatchObject({ title: 'Title of variant two' })
    expect(before?.uploadedThumbKeys).toEqual(['boom-busters/thumbs/two.png'])

    expect(await unlinkPublishRecord('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

    const after = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(after?.status).toBe('draft')
    expect(after?.metadata).toMatchObject({ title: 'Title of variant one' })
    expect(after?.uploadedThumbKeys).toEqual(['boom-busters/thumbs/one.png'])
  })
})

describeDb('uploading a thumbnail', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    inngestSeam.send.mockReset()
    storageSeam.putObject.mockReset()
    storageSeam.deleteObject.mockReset()
    await seed(db)
    await db.delete(publishRecords)
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await db.delete(publishRecords)
  })

  it('an uploaded PNG is a thumbnail and not yet a variant', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await mergePublishMetadata(db, record.id, { title: 'Untouched title' })

    expect(await uploadThumbnail(pngForm())).toEqual({ ok: true })

    const rows = await listThumbnails(db, record.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'uploaded', state: 'ready' })
    expect(storageSeam.putObject).toHaveBeenCalledTimes(1)
    expect(await listVariants(db, record.id)).toEqual([])
    const stored = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(stored?.uploadedThumbKeys).toEqual([])
    expect(stored?.metadata).toMatchObject({ title: 'Untouched title' })

    // The same file twice is refused.
    expect(await uploadThumbnail(pngForm())).toEqual({
      ok: false,
      error: 'That exact image is already uploaded.',
    })
  })

  it('takes a JPEG and stores it as one', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)

    expect(await uploadThumbnail(thumbForm(jpegBytes(1280, 720), 'thumb.jpg'))).toEqual({
      ok: true,
    })

    const [row] = await listThumbnails(db, record.id)
    expect(row).toMatchObject({ source: 'uploaded', state: 'ready' })
    expect(row?.composedKey).toMatch(/^boom-busters\/thumbs\/.+\.jpg$/)
    expect(storageSeam.putObject).toHaveBeenCalledWith(
      row?.composedKey,
      expect.anything(),
      'image/jpeg',
    )
  })

  it('refuses a JPEG under 1280×720 the way it refuses a PNG', async () => {
    const small = await uploadThumbnail(thumbForm(jpegBytes(640, 360), 'small.jpg'))
    const smallPng = await uploadThumbnail(thumbForm(pngBytes(640, 360), 'small.png'))
    expect(small.ok).toBe(false)
    expect(small).toEqual(smallPng)
    expect(storageSeam.putObject).not.toHaveBeenCalled()
  })

  it('refuses a format that is neither PNG nor JPEG', async () => {
    const webp = Buffer.alloc(32)
    webp.write('RIFF', 0, 'ascii')
    webp.write('WEBPVP8 ', 8, 'ascii')
    expect(await uploadThumbnail(thumbForm(webp, 'thumb.webp'))).toEqual({
      ok: false,
      error: 'Only PNG or JPEG files can be dropped here. Export one from Canva.',
    })
    expect(storageSeam.putObject).not.toHaveBeenCalled()
  })

  it('refuses a fourth thumbnail', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    for (const position of [0, 1, 2]) {
      await db.insert(thumbnails).values({
        publishRecordId: record.id,
        position,
        source: 'uploaded',
        state: 'ready',
        composedKey: `k${position}.png`,
      })
    }
    expect(await uploadThumbnail(pngForm())).toEqual({
      ok: false,
      error: 'Three thumbnails at most. Remove one first.',
    })
    expect(storageSeam.putObject).not.toHaveBeenCalled()
  })

  it('takes an upload on a live video and refuses one while uploading', async () => {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, record.id, { status: 'uploading' })
    expect(await uploadThumbnail(pngForm())).toEqual({
      ok: false,
      error: 'The video is uploading. Wait for it to finish.',
    })
    await updatePublishRecord(db, record.id, { status: 'live' })
    expect(await uploadThumbnail(pngForm())).toEqual({ ok: true })
  })
})

describeDb('requestLinkCommentAction (decision 538)', () => {
  let shortId: string

  beforeEach(async () => {
    inngestSeam.send.mockReset()
    inngestSeam.send.mockResolvedValue(undefined)
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(shorts)
    shortId = (
      await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
        title: 'A Short',
      })
    ).id
  })

  afterEach(async () => {
    await db.delete(publishRecords)
    await db.delete(shorts)
  })

  it('refuses in words when the Short is not on YouTube', async () => {
    await ensurePublishRecord(db, 'short', shortId)
    const result = await requestLinkCommentAction(shortId)
    expect(result).toEqual({
      ok: false,
      error: 'This Short is not on YouTube yet, so there is nothing to comment on.',
    })
    expect(inngestSeam.send).not.toHaveBeenCalled()
  })

  it('queues the comment and sends publish/link_comment.requested', async () => {
    const record = await ensurePublishRecord(db, 'short', shortId)
    await updatePublishRecord(db, record.id, { youtubeVideoId: 'short123' })

    expect(await requestLinkCommentAction(shortId)).toEqual({ ok: true })

    const after = await getPublishRecord(db, 'short', shortId)
    expect(after?.linkCommentStatus).toBe('pending')
    expect(inngestSeam.send).toHaveBeenCalledTimes(1)
    expect(inngestSeam.send.mock.calls[0]![0]).toMatchObject({
      name: 'publish/link_comment.requested',
      data: { recordId: record.id },
    })
  })

  it('clears the last error when asked again after a failure', async () => {
    const record = await ensurePublishRecord(db, 'short', shortId)
    await updatePublishRecord(db, record.id, { youtubeVideoId: 'short123' })
    await db
      .update(publishRecords)
      .set({ linkCommentStatus: 'failed', linkCommentError: 'Comments are off' })
      .where(eq(publishRecords.id, record.id))

    expect(await requestLinkCommentAction(shortId)).toEqual({ ok: true })

    const after = await getPublishRecord(db, 'short', shortId)
    expect(after?.linkCommentStatus).toBe('pending')
    expect(after?.linkCommentError).toBeNull()
  })

  it('refuses a comment that is already posted', async () => {
    const record = await ensurePublishRecord(db, 'short', shortId)
    await updatePublishRecord(db, record.id, { youtubeVideoId: 'short123' })
    await db
      .update(publishRecords)
      .set({ linkCommentStatus: 'posted' })
      .where(eq(publishRecords.id, record.id))

    expect(await requestLinkCommentAction(shortId)).toEqual({
      ok: false,
      error: 'The link comment is already posted.',
    })
    expect(inngestSeam.send).not.toHaveBeenCalled()
  })
})

/**
 * Score tags (decision 564): VidIQ measures each saved tag without a score, on
 * the owner's press, through the cap and the ledger (mock client here, so no
 * credit is spent; each call is still a ledger row).
 */
describeDb('Score tags', () => {
  const tagDraft = async () =>
    (await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID))?.metadata as Record<string, unknown>
  const saveTags = async (tags: string) => {
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(await savePublishDraft('master', FIXTURE_PROJECT_ID, { tags })).toEqual({ ok: true })
  }
  const ledger = () => db.select().from(vidiqCredits)

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(vidiqCredits)
    await updateWorkspace(db, DEFAULT_WORKSPACE_SETTINGS)
  })

  afterEach(async () => {
    creditsSeam.calls = 0
    creditsSeam.failOn = 0
    await updateWorkspace(db, DEFAULT_WORKSPACE_SETTINGS)
    vi.unstubAllEnvs()
  })

  it('scores each saved tag once, keyed lower-case, one ledger row apiece', async () => {
    await saveTags('Wirecard Scandal, markus braun, wirecard scandal')
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    const scores = (await tagDraft())['tagScores'] as Record<string, Record<string, unknown>>
    expect(Object.keys(scores).sort()).toEqual(['markus braun', 'wirecard scandal'])
    // The mock client's reading of any phrase, measured in the US as Demand now is.
    for (const score of Object.values(scores)) {
      expect(score).toMatchObject({ overall: 68, volume: 66, competition: 30 })
      expect(typeof score['checkedAt']).toBe('string')
    }
    const rows = await ledger()
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.purpose === 'tag-score')).toBe(true)
    expect(rows.every((row) => row.projectId === FIXTURE_PROJECT_ID)).toBe(true)
    expect((await tagDraft())['tagScoreNote']).toBe('')
  })

  it('buys only the tags not scored yet, and says when every tag is', async () => {
    await saveTags('wirecard scandal')
    await scoreTags('master', FIXTURE_PROJECT_ID)
    await saveTags('wirecard scandal, markus braun')
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await ledger()).toHaveLength(2)
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'Every tag is already scored.',
    })
    expect(await ledger()).toHaveLength(2)
  })

  it('keeps a score when its tag leaves the list, so putting it back buys nothing', async () => {
    await saveTags('wirecard scandal')
    await scoreTags('master', FIXTURE_PROJECT_ID)
    await saveTags('markus braun')
    await scoreTags('master', FIXTURE_PROJECT_ID)
    await saveTags('wirecard scandal, markus braun')
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'Every tag is already scored.',
    })
    expect(await ledger()).toHaveLength(2)
  })

  it('scores a tag spelt like an object method, rather than taking it as scored', async () => {
    await saveTags('constructor, toString')
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await ledger()).toHaveLength(2)
    const scores = (await tagDraft())['tagScores'] as Record<string, unknown>
    expect(Object.keys(scores).sort()).toEqual(['constructor', 'tostring'])
  })

  it('refuses with no saved tags, and spends nothing', async () => {
    await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'There are no saved tags to score.',
    })
    expect(await ledger()).toHaveLength(0)
  })

  it('a cap that cannot cover the lot buys nothing and says why', async () => {
    await updateWorkspace(db, { ...DEFAULT_WORKSPACE_SETTINGS, vidiq: { monthlyCreditCap: 5 } })
    await saveTags('wirecard scandal, markus braun')
    const result = await scoreTags('master', FIXTURE_PROJECT_ID)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toMatch(
      /^VidIQ did not score the tags: This run needs about 10 credits/,
    )
    expect((await tagDraft())['tagScores']).toEqual({})
    expect((await tagDraft())['tagScoreNote']).toMatch(/needs about 10 credits/)
    expect(await ledger()).toHaveLength(0)
  })

  it('after a failure part-way, keeps what was bought and does not buy it again', async () => {
    await saveTags('wirecard scandal, markus braun')
    // Reads: the budget check, the first purchase, then the second purchase fails.
    creditsSeam.calls = 0
    creditsSeam.failOn = 3
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'VidIQ scored 1 of 2 tags, then stopped: the ledger is unreachable',
    })
    expect(Object.keys((await tagDraft())['tagScores'] as object)).toEqual(['wirecard scandal'])
    creditsSeam.failOn = 0
    expect(await scoreTags('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await ledger()).toHaveLength(2)
    expect((await tagDraft())['tagScoreNote']).toBe('')
  })

  it("scores a Short's tags, on YouTube too, and refuses while it uploads", async () => {
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Nine days',
      segmentRef: { chapterId: '01HQ0000000000000000000CH1', fromParagraph: 0, toParagraph: 0 },
    })
    const record = await ensurePublishRecord(db, 'short', short.id)
    expect(await savePublishDraft('short', short.id, { tags: 'wirecard scandal' })).toEqual({
      ok: true,
    })
    expect(await scoreTags('short', short.id)).toEqual({ ok: true })
    expect(await ledger()).toHaveLength(1)

    await savePublishDraft('short', short.id, { tags: 'wirecard scandal, markus braun' })
    await updatePublishRecord(db, record.id, { status: 'uploading' })
    expect(await scoreTags('short', short.id)).toEqual({
      ok: false,
      error: 'This item is uploading right now.',
    })
    expect(await ledger()).toHaveLength(1)

    // Its text can be updated on YouTube, so its tags are still worth scoring.
    await updatePublishRecord(db, record.id, { status: 'live' })
    expect(await scoreTags('short', short.id)).toEqual({ ok: true })
    expect(await ledger()).toHaveLength(2)
  })
})

describeDb('leaving the Shorts stage', () => {
  it('is refused while talking points or scripts are waiting for the owner', async () => {
    // Its own channel and project: the shared fixture is never changed.
    const own = await createChannel(db, {
      name: 'Advance',
      handle: null,
      slug: `advance-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    const kase = await createCase(db, {
      title: 'Advance',
      category: 'collapse',
      channelId: own.id,
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Advance' })

    for (const shortsPhase of ['points', 'scripts'] as const) {
      await setProjectStage(db, project.id, {
        stage: 'shorts',
        stageStatus: 'awaiting_review',
        shortsPhase,
      })
      expect(await advanceToPublish(project.id)).toEqual({
        ok: false,
        error: 'Approve the talking points and scripts before moving on to Publish.',
      })
      expect(await getProject(db, project.id)).toMatchObject({ stage: 'shorts' })
    }
  })
})
