// @vitest-environment node

import {
  addVariant,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  ensurePublishRecord,
  insertRender,
  insertShort,
  mergePublishMetadata,
  renders,
  requireTestDatabase,
  saveChapter,
  thumbnails,
  titleCandidates,
  updatePublishRecord,
  shorts,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS, EMPTY_BIBLE } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { schedulePublish } from '@/app/(console)/projects/[id]/publish-actions'
import { db } from './db'
import { publishModel } from './publish-review'
import { uploadDescription, viewOf } from './publish-view'
import type { MissingKey } from './publish-view'
import { composeUploadText } from './upload-text'

/**
 * Every reason the server refuses a schedule for is on the screen before the
 * press: the same stored state is refused by the action and named by the view.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/inngest/client', () => ({ inngest: { send: vi.fn() } }))

const HOOK = 'On a June morning in 2020, 1.9 billion euros stopped existing.'
const AT = () => new Date(Date.now() + 3 * 86_400_000).toISOString()

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('what the server refuses, the screen already says', () => {
  let projectId = ''

  beforeEach(async () => {
    const channel = await createChannel(db, {
      name: 'Refusals',
      handle: null,
      slug: `refusals-${Math.random().toString(36).slice(2, 10)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    const kase = await createCase(db, { channelId: channel.id, title: 'R', category: 'con' })
    projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'Refusals' })).id
    const script = await createScriptVersion(db, projectId)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The hole',
      contentMd: `${HOOK}\n\nNobody knew where it was.`,
      estRuntimeSec: 12,
    })
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
  })

  async function render(kind: 'master' | 'short') {
    const row = await insertRender(db, { projectId, timelineVersion: 1, kind })
    await db
      .update(renders)
      .set({ status: 'done', outputS3Key: 'boom-busters/renders/x.mp4' })
      .where(eq(renders.id, row.id))
    return row.id
  }

  /** A film the server would upload. */
  async function film(options: { render?: boolean; lineUp?: boolean } = {}) {
    if (options.render !== false) await render('master')
    const record = await ensurePublishRecord(db, 'master', projectId)
    await mergePublishMetadata(db, record.id, { descriptionBody: 'How it went.', tags: ['Fraud'] })
    if (options.lineUp === false) return { recordId: record.id, thumbnailId: '' }
    const [thumbnail] = await db
      .insert(thumbnails)
      .values({
        publishRecordId: record.id,
        position: 0,
        source: 'generated',
        state: 'ready',
        composedKey: 'boom-busters/thumbs/x.jpg',
      })
      .returning()
    const [title] = await db
      .insert(titleCandidates)
      .values({ publishRecordId: record.id, text: 'The hole', origin: 'owner' })
      .returning()
    const added = await addVariant(db, record.id, {
      thumbnailId: thumbnail!.id,
      titleId: title!.id,
    })
    if (!added.ok) throw new Error(added.reason)
    return { recordId: record.id, thumbnailId: thumbnail!.id }
  }

  /** A Short the server would upload. */
  async function short(kind: 'excerpt' | 'point' = 'excerpt', rendered = true) {
    const row = await insertShort(db, {
      projectId,
      ...(kind === 'point' ? { pointId: 'point-a', sourceTimeline: {} } : {}),
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      title: 'EY would not sign',
      kind,
    })
    if (rendered) {
      const renderId = await render('short')
      await db.update(shorts).set({ renderId }).where(eq(shorts.id, row.id))
    }
    const record = await ensurePublishRecord(db, 'short', row.id)
    await mergePublishMetadata(db, record.id, { descriptionBody: 'The auditors said no.' })
    return { id: row.id, recordId: record.id }
  }

  async function both(type: 'master' | 'short', targetId: string) {
    const model = await publishModel(db, projectId, { presign: null })
    const item = model.items.find((i) => i.targetType === type && i.targetId === targetId)!
    const missing = viewOf(item, model, new Date()).missing.map((m) => m.key)
    return { missing, answer: await schedulePublish(type, targetId, AT()) }
  }

  const FILM: [MissingKey, string, () => Promise<unknown>][] = [
    ['render', 'no finished render', () => film({ render: false })],
    ['title', 'no title chosen', () => film({ lineUp: false })],
    [
      'picture',
      'its picture failed',
      async () => {
        const { thumbnailId } = await film()
        await db.update(thumbnails).set({ state: 'failed' }).where(eq(thumbnails.id, thumbnailId))
      },
    ],
    [
      'picture',
      'its first title waits for a picture',
      async () => {
        const { recordId } = await film()
        const [title] = await db
          .insert(titleCandidates)
          .values({ publishRecordId: recordId, text: 'Waits', origin: 'owner' })
          .returning()
        await mergePublishMetadata(db, recordId, {
          waitingTitles: [{ titleId: title!.id, place: 0 }],
        })
      },
    ],
    [
      'writing',
      'its text is being written',
      async () => {
        const { recordId } = await film()
        const now = new Date().toISOString()
        await mergePublishMetadata(db, recordId, {
          textJob: { state: 'running', step: 'Writing', error: '', requestedAt: now },
        })
      },
    ],
    [
      'painting',
      'a set is being planned',
      async () => {
        const { recordId } = await film()
        await mergePublishMetadata(db, recordId, {
          thumbnailSetRequestedAt: new Date().toISOString(),
        })
      },
    ],
    [
      'painting',
      'its picture is being painted',
      async () => {
        const { thumbnailId } = await film()
        await db
          .update(thumbnails)
          .set({ state: 'painting', updatedAt: new Date() })
          .where(eq(thumbnails.id, thumbnailId))
      },
    ],
    [
      'limits',
      'its description is too long',
      async () => {
        const { recordId } = await film()
        // The opening alone fits; with the hashtags under it the whole does not.
        await mergePublishMetadata(db, recordId, {
          descriptionBody: 'x'.repeat(4995),
          hashtags: ['#Wirecard'],
        })
      },
    ],
    [
      'limits',
      'its tags are too long',
      async () => {
        const { recordId } = await film()
        await mergePublishMetadata(db, recordId, {
          tags: Array.from({ length: 50 }, (_, n) => `a long tag number ${n}`),
        })
      },
    ],
  ]

  it.each(FILM)('%s: a film where %s', async (key, _state, build) => {
    await build()
    const { missing, answer } = await both('master', projectId)
    expect(answer.ok).toBe(false)
    // With no title there is no picture for it either.
    expect(missing).toEqual(key === 'title' ? ['title', 'picture'] : [key])
  })

  it('render: a Short with none', async () => {
    const { id } = await short('excerpt', false)
    const { missing, answer } = await both('short', id)
    expect(answer.ok).toBe(false)
    expect(missing).toEqual(['render'])
  })

  it.each([['nothing'], [HOOK]])('description: a Short with %s for one', async (body) => {
    const { id, recordId } = await short()
    await mergePublishMetadata(db, recordId, { descriptionBody: body === 'nothing' ? '' : body })
    const { missing, answer } = await both('short', id)
    expect(answer.ok).toBe(false)
    expect(missing).toEqual(['description'])
  })

  it('film-time: a point Short before the film has a time, and not after', async () => {
    const { id } = await short('point')
    const { recordId } = await film()
    const before = await both('short', id)
    expect(before.answer.ok).toBe(false)
    expect(before.missing).toEqual(['film-time'])
    await updatePublishRecord(db, recordId, {
      status: 'scheduled',
      youtubeVideoId: 'abc',
      publishAt: new Date(Date.now() + 86_400_000),
    })
    expect(await both('short', id)).toEqual({ missing: [], answer: { ok: true } })
  })

  it('a complete film and a complete Short are let through by both', async () => {
    await film()
    expect(await both('master', projectId)).toEqual({ missing: [], answer: { ok: true } })
    const { id } = await short()
    const model = await publishModel(db, projectId, { presign: null })
    const item = model.items.find((i) => i.targetId === id)!
    expect(viewOf(item, model, new Date()).missing).toEqual([])
    // Another moment: the film holds the first.
    const later = new Date(Date.now() + 4 * 86_400_000).toISOString()
    expect(await schedulePublish('short', id, later)).toEqual({ ok: true })
  })

  it('a film whose description was emptied goes out with the opening, as the screen warns', async () => {
    const { recordId } = await film()
    await mergePublishMetadata(db, recordId, { descriptionBody: '  ' })
    const model = await publishModel(db, projectId, { presign: null })
    const item = model.items[0]!
    const composed = await composeUploadText(db, {
      type: 'master',
      projectId,
      metadata: { descriptionBody: '  ' },
    })
    expect(composed).toMatchObject({ ok: true, description: expect.stringContaining(HOOK) })
    expect(uploadDescription(item, model).description).toContain(HOOK)
    expect(viewOf(item, model, new Date()).warnings[0]).toMatch(/the script's opening/)
  })
})
