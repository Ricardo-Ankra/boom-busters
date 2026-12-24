// @vitest-environment node

import {
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  getPublishRecord,
  insertRender,
  insertShort,
  mergePublishMetadata,
  publishRecords,
  requireTestDatabase,
  saveChapter,
  seed,
  shorts,
  updatePublishRecord,
  updateRender,
  updateShort,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS, EMPTY_BIBLE } from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { publishNow, retryPublish, schedulePublish } from './publish-actions'

/**
 * What is sent to YouTube and when it may be (decision 573): a Short goes out
 * with its own description, and a retry passes the guards a schedule does.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const send = vi.hoisted(() => vi.fn())
vi.mock('@/inngest/client', () => ({ inngest: { send } }))

const describeDb = requireTestDatabase() ? describe : describe.skip
const DAY = 86_400_000
const FILM_OPENING = 'In June 2020 the auditors of Wirecard refused to sign the accounts.'

async function readyShort(
  projectId = FIXTURE_PROJECT_ID,
  over: Partial<Parameters<typeof insertShort>[1]> = {},
) {
  const short = await insertShort(db, {
    projectId,
    title: 'The statements',
    segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
    ...over,
  })
  const render = await insertRender(db, {
    projectId,
    timelineVersion: 1,
    kind: 'short',
    shortId: short.id,
  })
  await updateRender(db, render.id, { status: 'done', outputS3Key: 'renders/short.mp4' })
  await updateShort(db, short.id, { renderId: render.id })
  return short
}

const metadataOf = async (id: string) =>
  (await getPublishRecord(db, 'short', id))?.metadata as Record<string, unknown>

beforeEach(async () => {
  if (!requireTestDatabase()) return
  vi.stubEnv('MOCK_PROVIDERS', '1')
  send.mockReset()
  send.mockResolvedValue(undefined)
  await seed(db)
  await db.delete(publishRecords)
  await db.delete(shorts)
  const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
  await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'The audit',
    contentMd: FILM_OPENING,
    estRuntimeSec: 12,
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describeDb('a Short goes out with its own description', () => {
  const at = () => new Date(Date.now() + 3 * DAY).toISOString()
  const refusal = {
    ok: false,
    error:
      "This Short has no description of its own yet. Write one first, or it goes out with the film's.",
  }

  it('refuses to schedule or publish a Short nobody wrote a description for', async () => {
    const short = await readyShort()
    expect(await schedulePublish('short', short.id, at())).toEqual(refusal)
    expect(await publishNow('short', short.id)).toEqual(refusal)
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    ['an empty one', '   '],
    ["the film's opening, word for word", ` ${FILM_OPENING} `],
  ])('refuses %s', async (_name, descriptionBody) => {
    const short = await readyShort()
    const record = await ensurePublishRecord(db, 'short', short.id)
    await mergePublishMetadata(db, record.id, { descriptionBody })
    expect(await schedulePublish('short', short.id, at())).toEqual(refusal)
  })

  it('schedules a Short with its own, marked as made for a slot', async () => {
    const short = await readyShort()
    const record = await ensurePublishRecord(db, 'short', short.id)
    await mergePublishMetadata(db, record.id, { descriptionBody: 'Manila never had the money.' })
    expect(await schedulePublish('short', short.id, at())).toEqual({ ok: true })
    expect(send.mock.calls[0]![0]).toMatchObject({
      name: 'publish/requested',
      data: { targetId: short.id, slotted: true },
    })
    expect((await metadataOf(short.id))['description']).toMatch(/^Manila never had the money\./)
  })

  it('Publish now is not marked as made for a slot', async () => {
    const short = await readyShort()
    const record = await ensurePublishRecord(db, 'short', short.id)
    await mergePublishMetadata(db, record.id, { descriptionBody: 'Manila never had the money.' })
    expect(await publishNow('short', short.id)).toEqual({ ok: true })
    expect((send.mock.calls[0]![0] as { data: object }).data).not.toHaveProperty('slotted')
  })
})

describeDb('Retry upload passes the guards a schedule does', () => {
  async function failedShort(over: Partial<Parameters<typeof insertShort>[1]> = {}) {
    const publishAt = new Date(Date.now() + 3 * DAY)
    const short = await readyShort(FIXTURE_PROJECT_ID, over)
    const record = await ensurePublishRecord(db, 'short', short.id)
    await mergePublishMetadata(db, record.id, {
      title: 'The statements',
      descriptionBody: 'Manila never had the money.',
      description: 'What the failed upload carried.',
    })
    await updatePublishRecord(db, record.id, { status: 'failed', publishAt })
    return { short, record, publishAt }
  }

  it('retries onto the same slot, with the text as it is now', async () => {
    const { short, publishAt } = await failedShort()
    expect(await retryPublish('short', short.id)).toEqual({ ok: true })
    const stored = await getPublishRecord(db, 'short', short.id)
    expect(stored?.status).toBe('draft')
    expect(stored?.publishAt?.getTime()).toBe(publishAt.getTime())
    expect((await metadataOf(short.id))['description']).toMatch(/^Manila never had the money\./)
    expect(send.mock.calls[0]![0]).toMatchObject({ data: { slotted: true } })
  })

  it('refuses a slot another video took while this one was failed', async () => {
    const { short, publishAt } = await failedShort()
    const other = await readyShort(FIXTURE_PROJECT_ID, { title: 'The other one' })
    const taken = await ensurePublishRecord(db, 'short', other.id)
    await updatePublishRecord(db, taken.id, {
      status: 'scheduled',
      youtubeVideoId: 'vid-other',
      publishAt,
    })
    expect(await retryPublish('short', short.id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/already taken/),
    })
    expect((await getPublishRecord(db, 'short', short.id))?.status).toBe('failed')
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses a point Short whose long form has no slot', async () => {
    const { short } = await failedShort({ kind: 'point', pointId: 'p1' })
    expect(await retryPublish('short', short.id)).toEqual({
      ok: false,
      error: 'Schedule the long-form video first.',
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses while a Test & Compare runs', async () => {
    const { short, record } = await failedShort()
    await updatePublishRecord(db, record.id, { testStartedAt: new Date() })
    expect(await retryPublish('short', short.id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Test & Compare is running/),
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses a slot that has passed', async () => {
    const { short, record } = await failedShort()
    await updatePublishRecord(db, record.id, { publishAt: new Date(Date.now() - 1000) })
    expect(await retryPublish('short', short.id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/slot has passed/),
    })
  })
})

describeDb('the other channel stays untouched', () => {
  it("another channel's video at the same moment does not block a retry", async () => {
    const publishAt = new Date(Date.now() + 5 * DAY)
    const other = await createChannel(db, {
      name: 'Elsewhere',
      handle: null,
      slug: `send-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    const kase = await createCase(db, { channelId: other.id, title: 'C', category: 'collapse' })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Project C' })
    const held = await ensurePublishRecord(db, 'master', project.id)
    await updatePublishRecord(db, held.id, {
      status: 'scheduled',
      youtubeVideoId: 'vid-c',
      publishAt,
    })
    const short = await readyShort()
    const record = await ensurePublishRecord(db, 'short', short.id)
    await mergePublishMetadata(db, record.id, { descriptionBody: 'Manila never had the money.' })
    await updatePublishRecord(db, record.id, { status: 'failed', publishAt })
    expect(await retryPublish('short', short.id)).toEqual({ ok: true })
  })
})
