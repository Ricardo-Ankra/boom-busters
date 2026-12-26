import { FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import type { TitlePlace } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createCase } from './cases'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import {
  addVariant,
  chooseTitle,
  lineUpDepicts,
  lineUpPairs,
  lineUpState,
  listPlaces,
  listVariants,
  moveVariantFirst,
  recordLineUpOutcome,
  recordsAwaitingLineUpReminder,
  resyncOnVideo,
  removeVariant,
  saveVariant,
  settleSet,
  syncOnVideo,
  takeTitleOut,
  variantFinishedTests,
  variantIdeaResults,
} from './line-up'
import { createProjectFromCase } from './projects'
import { ensurePublishRecord } from './publish'
import { cases, projects, publishRecords, publishVariants, shorts, thumbnails } from './schema'
import { insertShort } from './shorts'
import { requireTestDatabase } from './test-database'
import { addUploadedThumbnail, landComposedThumbnail } from './thumbnails'
import { addTitleCandidate } from './title-candidates'

/**
 * A master's line-up against a real database. Each test makes its own project
 * and record and removes them in `finally`; the shared fixture project is never
 * touched.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('the line-up', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  afterAll(async () => {
    await sql.end()
  })

  async function withRecord(
    run: (record: { id: string; targetId: string }) => Promise<void>,
  ): Promise<void> {
    await ensureFirstChannel(db)
    const kase = await createCase(db, {
      channelId: FIRST_CHANNEL_ID,
      title: 'Line-up case',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'On the line-up' })
    const record = await ensurePublishRecord(db, 'master', project.id)
    try {
      await run({ id: record.id, targetId: project.id })
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.id, record.id))
      await db.delete(projects).where(eq(projects.id, project.id))
      await db.delete(cases).where(eq(cases.id, kase.id))
    }
  }

  async function thumb(
    publishRecordId: string,
    position: number,
    values: Partial<typeof thumbnails.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(thumbnails)
      .values({
        publishRecordId,
        position,
        source: 'generated',
        state: 'ready',
        composedKey: `composed-${publishRecordId}-${position}.jpg`,
        ...values,
      })
      .returning()
    return row!
  }

  async function title(publishRecordId: string, text: string) {
    const result = await addTitleCandidate(db, publishRecordId, { text, origin: 'owner' })
    if (!result.ok) throw new Error(`could not add ${text}: ${result.reason}`)
    return result.row
  }

  async function recordRow(id: string) {
    const [row] = await db.select().from(publishRecords).where(eq(publishRecords.id, id))
    return row!
  }

  async function put(recordId: string, thumbnailId: string, titleId: string) {
    const result = await addVariant(db, recordId, { thumbnailId, titleId })
    if (!result.ok) throw new Error(`could not add a variant: ${result.reason}`)
  }

  /** A record with three thumbnails and three titles; returns them in order. */
  async function bench(recordId: string) {
    const thumbs = [
      await thumb(recordId, 0, { idea: 'person' }),
      await thumb(recordId, 1, { idea: 'moment' }),
      await thumb(recordId, 2, { idea: 'object' }),
    ]
    const titles = [
      await title(recordId, 'Title A'),
      await title(recordId, 'Title B'),
      await title(recordId, 'Title C'),
    ]
    return { thumbs, titles }
  }

  it("adding the first variant writes the record's title and single key", async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      expect(
        await addVariant(db, record.id, { thumbnailId: thumbs[0]!.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: true })

      const stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Title A')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[0]!.composedKey])
      const variants = await listVariants(db, record.id)
      expect(variants.map((v) => v.position)).toEqual([0])

      expect(
        await addVariant(db, 'no-such-record', {
          thumbnailId: thumbs[0]!.id,
          titleId: titles[0]!.id,
        }),
      ).toEqual({ ok: false, reason: 'missing' })
      expect(
        await addVariant(db, record.id, { thumbnailId: 'nope', titleId: titles[1]!.id }),
      ).toEqual({ ok: false, reason: 'missing' })
    })
  })

  it('refuses a fourth variant', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      const extra = await thumb(record.id, 3)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await put(record.id, thumbs[2]!.id, titles[2]!.id)
      expect(
        await addVariant(db, record.id, { thumbnailId: extra.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: false, reason: 'full' })
      expect(await listVariants(db, record.id)).toHaveLength(3)
    })
  })

  it('refuses a copy', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      expect(
        await addVariant(db, record.id, { thumbnailId: thumbs[0]!.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: false, reason: 'duplicate' })
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      const second = (await listVariants(db, record.id))[1]!
      expect(
        await saveVariant(db, second.id, { thumbnailId: thumbs[0]!.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: false, reason: 'duplicate' })
      // A save that changes nothing is not a copy of another variant.
      expect(
        await saveVariant(db, second.id, { thumbnailId: thumbs[1]!.id, titleId: titles[1]!.id }),
      ).toEqual({ ok: true })
    })
  })

  it('refuses a thumbnail that is still painting', async () => {
    await withRecord(async (record) => {
      const { titles } = await bench(record.id)
      const painting = await thumb(record.id, 3, { state: 'painting', composedKey: null })
      const noImage = await thumb(record.id, 4, { state: 'ready', composedKey: null })
      expect(
        await addVariant(db, record.id, { thumbnailId: painting.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: false, reason: 'not-ready' })
      expect(
        await addVariant(db, record.id, { thumbnailId: noImage.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: false, reason: 'not-ready' })
      expect(await listVariants(db, record.id)).toHaveLength(0)
    })
  })

  it('moving a variant first re-points the record', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await put(record.id, thumbs[2]!.id, titles[2]!.id)
      const third = (await listVariants(db, record.id))[2]!

      expect(await moveVariantFirst(db, third.id)).toEqual({ ok: true })

      const variants = await listVariants(db, record.id)
      expect(variants.map((v) => v.thumbnailId)).toEqual([
        thumbs[2]!.id,
        thumbs[0]!.id,
        thumbs[1]!.id,
      ])
      expect(variants.map((v) => v.position)).toEqual([0, 1, 2])
      const stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Title C')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[2]!.composedKey])
      expect(await moveVariantFirst(db, 'no-such-variant')).toEqual({
        ok: false,
        reason: 'missing',
      })
    })
  })

  it('removing the first variant promotes the next and syncs', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await put(record.id, thumbs[2]!.id, titles[2]!.id)
      const first = (await listVariants(db, record.id))[0]!

      expect(await removeVariant(db, first.id)).toEqual({ ok: true })

      const variants = await listVariants(db, record.id)
      expect(variants.map((v) => v.position)).toEqual([0, 1])
      expect(variants.map((v) => v.thumbnailId)).toEqual([thumbs[1]!.id, thumbs[2]!.id])
      const stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Title B')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[1]!.composedKey])
    })
  })

  it("removing the last variant clears the record's title and key", async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      const only = (await listVariants(db, record.id))[0]!
      expect((await recordRow(record.id)).metadata['title']).toBe('Title A')

      expect(await removeVariant(db, only.id)).toEqual({ ok: true })

      const stored = await recordRow(record.id)
      expect('title' in stored.metadata).toBe(false)
      expect(stored.uploadedThumbKeys).toEqual([])
      expect(await removeVariant(db, only.id)).toEqual({ ok: false, reason: 'missing' })
    })
  })

  it('a published record keeps variant 1 and lets variant 2 change', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await db
        .update(publishRecords)
        .set({ status: 'live' })
        .where(eq(publishRecords.id, record.id))
      const [first, second] = await listVariants(db, record.id)

      expect(
        await saveVariant(db, first!.id, { thumbnailId: thumbs[2]!.id, titleId: titles[2]!.id }),
      ).toEqual({ ok: false, reason: 'locked' })
      expect(await removeVariant(db, first!.id)).toEqual({ ok: false, reason: 'locked' })
      expect(await moveVariantFirst(db, second!.id)).toEqual({ ok: false, reason: 'locked' })
      expect(
        await saveVariant(db, second!.id, { thumbnailId: thumbs[2]!.id, titleId: titles[2]!.id }),
      ).toEqual({ ok: true })

      const variants = await listVariants(db, record.id)
      expect(variants[1]!.thumbnailId).toBe(thumbs[2]!.id)
      expect(variants[1]!.titleId).toBe(titles[2]!.id)
      const stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Title A')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[0]!.composedKey])

      // Variant 2 may also leave and a new one may take its place.
      expect(await removeVariant(db, second!.id)).toEqual({ ok: true })
      expect(
        await addVariant(db, record.id, { thumbnailId: thumbs[1]!.id, titleId: titles[1]!.id }),
      ).toEqual({ ok: true })
    })
  })

  it('a marked test locks every variant', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await db
        .update(publishRecords)
        .set({ status: 'live', testStartedAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      const [first, second] = await listVariants(db, record.id)
      const next = { thumbnailId: thumbs[2]!.id, titleId: titles[2]!.id }

      expect(await saveVariant(db, first!.id, next)).toEqual({ ok: false, reason: 'locked' })
      expect(await saveVariant(db, second!.id, next)).toEqual({ ok: false, reason: 'locked' })
      expect(await removeVariant(db, second!.id)).toEqual({ ok: false, reason: 'locked' })
      expect(await moveVariantFirst(db, second!.id)).toEqual({ ok: false, reason: 'locked' })
      expect(await addVariant(db, record.id, next)).toEqual({ ok: false, reason: 'locked' })
      expect(await listVariants(db, record.id)).toHaveLength(2)
    })
  })

  it('line up the pairs fills the empty places in card order and skips a thumbnail with no paired title', async () => {
    await withRecord(async (record) => {
      const a = await title(record.id, 'Pair A')
      const b = await title(record.id, 'Pair B')
      const c = await title(record.id, 'Pair C')
      const d = await title(record.id, 'Pair D')
      const t0 = await thumb(record.id, 0, { pairedTitleId: a.id })
      const t1 = await thumb(record.id, 1)
      const t2 = await thumb(record.id, 2, { pairedTitleId: b.id })
      await thumb(record.id, 3, { pairedTitleId: c.id, state: 'painting', composedKey: null })
      const t4 = await thumb(record.id, 4, { pairedTitleId: d.id })
      // t4 is already lined up, with another title.
      await put(record.id, t4.id, a.id)

      const result = await lineUpPairs(db, record.id)

      expect(result).toEqual({ added: 2 })
      const variants = await listVariants(db, record.id)
      expect(variants.map((v) => v.thumbnailId)).toEqual([t4.id, t0.id, t2.id])
      expect(variants.map((v) => v.titleId)).toEqual([a.id, a.id, b.id])
      expect(variants.map((v) => v.position)).toEqual([0, 1, 2])
      expect(variants.some((v) => v.thumbnailId === t1.id)).toBe(false)

      // Full: nothing more to add.
      expect(await lineUpPairs(db, record.id)).toEqual({ added: 0 })
      expect(await lineUpPairs(db, 'no-such-record')).toEqual({ added: 0 })
    })
  })

  it('a winner moves what is on the video and a changed result moves it back', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await db
        .update(publishRecords)
        .set({ status: 'live', testStartedAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      const [first, second] = await listVariants(db, record.id)

      await recordLineUpOutcome(db, record.id, {
        results: { [first!.id]: 'lost', [second!.id]: 'won' },
        shares: { [first!.id]: 0.4, [second!.id]: 0.6 },
        endedAt: new Date(),
      })
      let stored = await recordRow(record.id)
      expect(stored.testEndedAt).not.toBeNull()
      expect(stored.metadata['title']).toBe('Title B')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[1]!.composedKey])
      const held = await listVariants(db, record.id)
      expect(held.map((v) => v.result)).toEqual(['lost', 'won'])
      expect(held.map((v) => v.watchTimeShare)).toEqual([0.4, 0.6])

      await recordLineUpOutcome(db, record.id, {
        results: { [first!.id]: 'same', [second!.id]: 'same' },
        shares: {},
        endedAt: new Date(),
      })
      stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Title A')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[0]!.composedKey])
    })
  })

  it('the first change after starting over clears the held results', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      const [first, second] = await listVariants(db, record.id)
      await db
        .update(publishVariants)
        .set({ result: 'won', watchTimeShare: 0.7 })
        .where(eq(publishVariants.id, first!.id))
      await db
        .update(publishVariants)
        .set({ result: 'lost', watchTimeShare: 0.3 })
        .where(eq(publishVariants.id, second!.id))
      await db
        .update(publishRecords)
        .set({ testEndedAt: new Date() })
        .where(eq(publishRecords.id, record.id))

      // A refused change leaves the results alone.
      expect(
        await addVariant(db, record.id, { thumbnailId: thumbs[0]!.id, titleId: titles[0]!.id }),
      ).toEqual({ ok: false, reason: 'duplicate' })
      expect((await listVariants(db, record.id)).map((v) => v.result)).toEqual(['won', 'lost'])

      await put(record.id, thumbs[2]!.id, titles[2]!.id)

      const after = await listVariants(db, record.id)
      expect(after.map((v) => v.result)).toEqual([null, null, null])
      expect(after.map((v) => v.watchTimeShare)).toEqual([null, null, null])
    })
  })

  it('lists who the lined-up generated thumbnails show', async () => {
    await withRecord(async (record) => {
      const t0 = await thumb(record.id, 0, { depicts: ['Ada Lovelace', 'Charles Babbage'] })
      const t1 = await thumb(record.id, 1, { depicts: ['Ada Lovelace'] })
      const unused = await thumb(record.id, 2, { depicts: ['Not Lined Up'] })
      const uploaded = await thumb(record.id, 3, { source: 'uploaded', depicts: ['An Uploader'] })
      const a = await title(record.id, 'Depict A')
      const b = await title(record.id, 'Depict B')
      await put(record.id, t0.id, a.id)
      await put(record.id, t1.id, b.id)
      await put(record.id, uploaded.id, a.id)
      expect(unused.id).toBeDefined()

      expect((await lineUpDepicts(db, record.id)).sort()).toEqual([
        'Ada Lovelace',
        'Charles Babbage',
      ])
    })
  })

  it('a title-only test counts as finished and for no idea', async () => {
    await withRecord(async (record) => {
      const ideasBefore = await variantIdeaResults(db, FIRST_CHANNEL_ID)
      const finishedBefore = await variantFinishedTests(db, FIRST_CHANNEL_ID)

      const shared = await thumb(record.id, 0, { idea: 'person' })
      const a = await title(record.id, 'Same picture A')
      const b = await title(record.id, 'Same picture B')
      await put(record.id, shared.id, a.id)
      await put(record.id, shared.id, b.id)
      await db
        .update(publishRecords)
        .set({ status: 'live', testStartedAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      const [first, second] = await listVariants(db, record.id)
      await recordLineUpOutcome(db, record.id, {
        results: { [first!.id]: 'won', [second!.id]: 'lost' },
        shares: {},
        endedAt: new Date(),
      })

      const finishedMid = await variantFinishedTests(db, FIRST_CHANNEL_ID)
      expect(finishedMid.withWinner).toBe(finishedBefore.withWinner + 1)
      expect(await variantIdeaResults(db, FIRST_CHANNEL_ID)).toEqual(ideasBefore)
    })

    // A test between two thumbnails counts once for each idea in it.
    await withRecord(async (record) => {
      const before = await variantIdeaResults(db, FIRST_CHANNEL_ID)
      const t0 = await thumb(record.id, 0, { idea: 'person' })
      const t1 = await thumb(record.id, 1, { idea: 'person' })
      const t2 = await thumb(record.id, 2, { idea: 'contrast' })
      const a = await title(record.id, 'Both A')
      const b = await title(record.id, 'Both B')
      await put(record.id, t0.id, a.id)
      await put(record.id, t1.id, b.id)
      await put(record.id, t2.id, a.id)
      await db
        .update(publishRecords)
        .set({ status: 'live', testStartedAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      const [v0, v1, v2] = await listVariants(db, record.id)
      await recordLineUpOutcome(db, record.id, {
        results: { [v0!.id]: 'won', [v1!.id]: 'lost', [v2!.id]: 'lost' },
        shares: {},
        endedAt: new Date(),
      })

      const after = await variantIdeaResults(db, FIRST_CHANNEL_ID)
      const row = (rows: typeof after, idea: string) => rows.find((r) => r.idea === idea)!
      expect(row(after, 'person').tests).toBe(row(before, 'person').tests + 1)
      expect(row(after, 'person').wins).toBe(row(before, 'person').wins + 1)
      expect(row(after, 'contrast').tests).toBe(row(before, 'contrast').tests + 1)
      expect(row(after, 'contrast').wins).toBe(row(before, 'contrast').wins)
    })
  })

  it('finds live masters with two variants and no reminder', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await db
        .update(publishRecords)
        .set({ status: 'live', youtubeVideoId: 'abc123', publishAt: new Date() })
        .where(eq(publishRecords.id, record.id))

      const ids = async () =>
        (await recordsAwaitingLineUpReminder(db, FIRST_CHANNEL_ID)).map((r) => r.id)
      expect(await ids()).not.toContain(record.id)

      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      expect(await ids()).toContain(record.id)
      const found = (await recordsAwaitingLineUpReminder(db, FIRST_CHANNEL_ID)).find(
        (r) => r.id === record.id,
      )
      expect(found).toEqual({
        id: record.id,
        targetId: record.targetId,
        youtubeVideoId: 'abc123',
      })

      await db
        .update(publishRecords)
        .set({ testReminderSentAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      expect(await ids()).not.toContain(record.id)
    })
  })

  it('syncOnVideo keeps other metadata keys', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await db
        .update(publishRecords)
        .set({ metadata: { descriptionBody: 'The body', thumbnailSetNote: 'A note' } })
        .where(eq(publishRecords.id, record.id))

      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      let stored = await recordRow(record.id)
      expect(stored.metadata).toMatchObject({
        title: 'Title A',
        descriptionBody: 'The body',
        thumbnailSetNote: 'A note',
      })

      await db.transaction((tx) => syncOnVideo(tx, record.id))
      stored = await recordRow(record.id)
      expect(stored.metadata['descriptionBody']).toBe('The body')
      expect(stored.metadata['thumbnailSetNote']).toBe('A note')

      const [only] = await listVariants(db, record.id)
      await removeVariant(db, only!.id)
      stored = await recordRow(record.id)
      expect(stored.metadata).toEqual({ descriptionBody: 'The body', thumbnailSetNote: 'A note' })
    })
  })

  it("a Short's title and keys are never touched by a sync", async () => {
    await withRecord(async (master) => {
      const short = await insertShort(db, {
        projectId: master.targetId,
        title: 'A Short',
        segmentRef: { chapterId: '01HQ00000000000000000000C1', fromParagraph: 0, toParagraph: 1 },
      })
      try {
        const shortRecord = await ensurePublishRecord(db, 'short', short.id)
        await db
          .update(publishRecords)
          .set({ metadata: { title: 'Short title' }, uploadedThumbKeys: ['a.jpg', 'b.jpg'] })
          .where(eq(publishRecords.id, shortRecord.id))

        await db.transaction((tx) => syncOnVideo(tx, shortRecord.id))

        const stored = await recordRow(shortRecord.id)
        expect(stored.metadata).toEqual({ title: 'Short title' })
        expect(stored.uploadedThumbKeys).toEqual(['a.jpg', 'b.jpg'])
      } finally {
        await db.delete(publishRecords).where(eq(publishRecords.targetId, short.id))
        await db.delete(shorts).where(eq(shorts.id, short.id))
      }
    })
  })

  it('syncOnVideo writes nothing for an empty line-up once the video is uploading', async () => {
    await withRecord(async (record) => {
      await db
        .update(publishRecords)
        .set({
          status: 'uploading',
          metadata: { title: 'Already there' },
          uploadedThumbKeys: ['kept.jpg'],
        })
        .where(eq(publishRecords.id, record.id))
      await db.transaction((tx) => syncOnVideo(tx, record.id))
      const stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Already there')
      expect(stored.uploadedThumbKeys).toEqual(['kept.jpg'])
      const state = await db.transaction((tx) => lineUpState(tx, record.id))
      expect(state.variants).toEqual([])
      expect(state.record.status).toBe('uploading')
    })
  })

  it('a resync after starting over puts variant 1 back on the record', async () => {
    await withRecord(async (record) => {
      const { thumbs, titles } = await bench(record.id)
      await put(record.id, thumbs[0]!.id, titles[0]!.id)
      await put(record.id, thumbs[1]!.id, titles[1]!.id)
      await db
        .update(publishRecords)
        .set({ status: 'live', testStartedAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      const [first, second] = await listVariants(db, record.id)
      await recordLineUpOutcome(db, record.id, {
        results: { [first!.id]: 'lost', [second!.id]: 'won' },
        shares: {},
        endedAt: new Date(),
      })
      expect((await recordRow(record.id)).metadata['title']).toBe('Title B')

      await db
        .update(publishRecords)
        .set({ status: 'draft', testStartedAt: null, testEndedAt: null })
        .where(eq(publishRecords.id, record.id))
      await resyncOnVideo(db, record.id)

      const stored = await recordRow(record.id)
      expect(stored.metadata['title']).toBe('Title A')
      expect(stored.uploadedThumbKeys).toEqual([thumbs[0]!.composedKey])
    })
  })

  describe('the three places', () => {
    /** Four titles, by letter. */
    async function titles(recordId: string) {
      return {
        a: (await title(recordId, 'Title A')).id,
        b: (await title(recordId, 'Title B')).id,
        c: (await title(recordId, 'Title C')).id,
        d: (await title(recordId, 'Title D')).id,
      }
    }

    /** A picture still being painted, made for this title. */
    const painting = (recordId: string, position: number, pairedTitleId: string) =>
      thumb(recordId, position, { state: 'painting', composedKey: null, pairedTitleId })

    const land = (id: string) =>
      landComposedThumbnail(db, id, { composedKey: `landed-${id}.jpg`, warnings: [] })

    const shape = (places: TitlePlace[]) => places.map((p) => [p.kind, p.titleId])

    it('a title chosen before any picture waits, in order', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        for (const each of [t.a, t.b, t.c]) {
          expect(await chooseTitle(db, id, each)).toEqual({ ok: true })
        }
        expect(await chooseTitle(db, id, t.a)).toEqual({ ok: true })
        expect(shape(await listPlaces(db, id))).toEqual([
          ['waiting', t.a],
          ['waiting', t.b],
          ['waiting', t.c],
        ])
        expect(await chooseTitle(db, id, t.d)).toEqual({ ok: false, reason: 'full' })
        expect(await chooseTitle(db, id, 'no-such-title')).toEqual({ ok: false, reason: 'missing' })
      })
    })

    it('a finished picture joins the title it was made for', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        for (const each of [t.a, t.b, t.c]) await chooseTitle(db, id, each)
        await painting(id, 0, t.a)
        const forB = await painting(id, 1, t.b)
        await land(forB.id)
        expect(shape(await listPlaces(db, id))).toEqual([
          ['waiting', t.a],
          ['pair', t.b],
          ['waiting', t.c],
        ])
        expect((await listVariants(db, id)).map((v) => [v.position, v.titleId])).toEqual([[0, t.b]])
      })
    })

    it('the first title comes back to the video when its picture is repaired', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        for (const each of [t.a, t.b, t.c]) await chooseTitle(db, id, each)
        const forA = await thumb(id, 0, { state: 'failed', composedKey: null, pairedTitleId: t.a })
        const forB = await painting(id, 1, t.b)
        const forC = await painting(id, 2, t.c)
        await land(forC.id)
        await land(forB.id)
        expect(shape(await listPlaces(db, id))).toEqual([
          ['waiting', t.a],
          ['pair', t.b],
          ['pair', t.c],
        ])
        await land(forA.id)
        expect((await listVariants(db, id)).map((v) => v.titleId)).toEqual([t.a, t.b, t.c])
        const stored = await recordRow(id)
        expect(stored.metadata['title']).toBe('Title A')
        expect(stored.metadata).not.toHaveProperty('waitingTitles')
        expect(stored.uploadedThumbKeys).toEqual([`landed-${forA.id}.jpg`])
      })
    })

    it('two pictures landing at once take two titles', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await chooseTitle(db, id, t.a)
        await chooseTitle(db, id, t.b)
        const one = await painting(id, 0, t.d)
        const two = await painting(id, 1, t.d)
        await Promise.all([land(one.id), land(two.id)])
        const variants = await listVariants(db, id)
        expect(variants.map((v) => v.position)).toEqual([0, 1])
        expect(variants.map((v) => v.titleId)).toEqual([t.a, t.b])
        expect(new Set(variants.map((v) => v.thumbnailId))).toEqual(new Set([one.id, two.id]))
      })
    })

    it('choosing a title takes a finished picture that is not in use', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        const ready = await thumb(id, 0)
        await chooseTitle(db, id, t.a)
        expect(await listPlaces(db, id)).toMatchObject([
          { kind: 'pair', titleId: t.a, thumbnailId: ready.id },
        ])
      })
    })

    it("the owner's own picture takes the title that waits", async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await chooseTitle(db, id, t.a)
        await addUploadedThumbnail(db, id, 'own.jpg')
        expect(shape(await listPlaces(db, id))).toEqual([['pair', t.a]])
        expect((await recordRow(id)).uploadedThumbKeys).toEqual(['own.jpg'])
      })
    })

    it('taking a pair out does not bring it back', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        const ready = await thumb(id, 0, { pairedTitleId: t.a })
        await chooseTitle(db, id, t.a)
        const [variant] = await listVariants(db, id)
        expect(await removeVariant(db, variant!.id)).toEqual({ ok: true })
        expect(await listPlaces(db, id)).toEqual([])
        const [kept] = await db.select().from(thumbnails).where(eq(thumbnails.id, ready.id))
        expect(kept?.state).toBe('ready')
      })
    })

    it('taking a title out removes every pair that uses it', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await put(id, (await thumb(id, 0)).id, t.a)
        await put(id, (await thumb(id, 1)).id, t.a)
        expect(await takeTitleOut(db, id, t.a)).toEqual({ ok: true })
        expect(await listVariants(db, id)).toEqual([])
        await chooseTitle(db, id, t.b)
        expect(await takeTitleOut(db, id, t.b)).toEqual({ ok: true })
        expect(await listPlaces(db, id)).toEqual([])
      })
    })

    it('the title on a published video cannot be taken out, and a waiting one can', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await put(id, (await thumb(id, 0)).id, t.a)
        await db.update(publishRecords).set({ status: 'live' }).where(eq(publishRecords.id, id))
        expect(await chooseTitle(db, id, t.b)).toEqual({ ok: true })
        expect(await takeTitleOut(db, id, t.a)).toEqual({ ok: false, reason: 'locked' })
        expect(await takeTitleOut(db, id, t.b)).toEqual({ ok: true })
        expect(shape(await listPlaces(db, id))).toEqual([['pair', t.a]])
      })
    })

    it('put on the video moves a waiting title down', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await chooseTitle(db, id, t.a)
        await put(id, (await thumb(id, 0)).id, t.b)
        expect(shape(await listPlaces(db, id))).toEqual([
          ['waiting', t.a],
          ['pair', t.b],
        ])
        const [b] = await listVariants(db, id)
        expect(await moveVariantFirst(db, b!.id)).toEqual({ ok: true })
        expect(shape(await listPlaces(db, id))).toEqual([
          ['pair', t.b],
          ['waiting', t.a],
        ])
      })
    })

    it('a waiting title given a picture by hand keeps its place, and counts to three', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        for (const each of [t.a, t.b, t.c]) await chooseTitle(db, id, each)
        const picture = await thumb(id, 0)
        expect(await addVariant(db, id, { thumbnailId: picture.id, titleId: t.d })).toEqual({
          ok: false,
          reason: 'full',
        })
        await put(id, picture.id, t.b)
        expect(shape(await listPlaces(db, id))).toEqual([
          ['waiting', t.a],
          ['pair', t.b],
          ['waiting', t.c],
        ])
        const [b] = await listVariants(db, id)
        await saveVariant(db, b!.id, { thumbnailId: picture.id, titleId: t.c })
        expect(shape(await listPlaces(db, id))).toEqual([
          ['waiting', t.a],
          ['pair', t.c],
        ])
      })
    })

    it('settleSet fills free places and no more', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await chooseTitle(db, id, t.a)
        // Still painting, so a waits; then the run dies and all three are found ready.
        for (const [at, made] of [t.b, t.c, t.d].entries()) await painting(id, at, made)
        await db
          .update(thumbnails)
          .set({ state: 'ready', composedKey: 'late.jpg' })
          .where(eq(thumbnails.publishRecordId, id))
        expect(await settleSet(db, id)).toEqual({ added: 3 })
        expect(shape(await listPlaces(db, id))).toEqual([
          ['pair', t.a],
          ['pair', t.c],
          ['pair', t.d],
        ])
        expect(await settleSet(db, id)).toEqual({ added: 0 })
      })
    })

    it('nothing joins once a test has started', async () => {
      await withRecord(async ({ id }) => {
        const t = await titles(id)
        await put(id, (await thumb(id, 0)).id, t.a)
        const forB = await painting(id, 1, t.b)
        await db.update(publishRecords).set({ status: 'live' }).where(eq(publishRecords.id, id))
        await chooseTitle(db, id, t.b)
        await db
          .update(publishRecords)
          .set({ testStartedAt: new Date() })
          .where(eq(publishRecords.id, id))
        await land(forB.id)
        expect(await listVariants(db, id)).toHaveLength(1)
        expect(await chooseTitle(db, id, t.c)).toEqual({ ok: false, reason: 'locked' })
      })
    })
  })
})
