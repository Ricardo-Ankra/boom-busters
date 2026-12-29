import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import type { PlannedPackage } from '@boom-busters/schemas'
import { eq, sql as statement } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createCase } from './cases'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import { createProjectFromCase } from './projects'
import { ensurePublishRecord, getPublishRecord } from './publish'
import { addVariant, chooseTitle } from './line-up'
import { cases, projects, publishRecords, thumbnails, titleCandidates } from './schema'
import { requireTestDatabase } from './test-database'
import { listTitleCandidates } from './title-candidates'
import {
  addUploadedThumbnail,
  claimThumbnailSetRequest,
  clearThumbnailSetRequest,
  getThumbnail,
  listThumbnails,
  mergePublishMetadata,
  releaseThumbnailWork,
  removeThumbnail,
  replaceUnusedGenerated,
  landComposedThumbnail,
  landPaintedPicture,
  swapThumbnailPictures,
  updateThumbnail,
} from './thumbnails'

/**
 * The packages of a master's publish record against a real database. Each test
 * makes its own project and record and removes them in `finally`; the shared
 * fixture project is never touched.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

function planned(title: string, depicts: string[] = []): PlannedPackage {
  return {
    idea: 'person',
    angle: `Angle for ${title}`,
    title,
    headline: 'THE FALL',
    picture: {
      subject: 'A man at a desk',
      framing: '',
      textSide: 'left',
      stillSlotIds: [],
      depicts,
    },
    claimIds: ['claim-1'],
  }
}

suite('thumbnail packages', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  afterAll(async () => {
    await sql.end()
  })

  /** A project and its master publish record of its own, removed afterwards. */
  async function withRecord(
    run: (record: { id: string; targetId: string }) => Promise<void>,
  ): Promise<void> {
    await ensureFirstChannel(db)
    const kase = await createCase(db, {
      channelId: FIRST_CHANNEL_ID,
      title: 'Thumbnail packages case',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'On packages' })
    const record = await ensurePublishRecord(db, 'master', project.id)
    try {
      await run({ id: record.id, targetId: project.id })
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.id, record.id))
      await db.delete(projects).where(eq(projects.id, project.id))
      await db.delete(cases).where(eq(cases.id, kase.id))
    }
  }

  async function seedRow(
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
        composedKey: `composed-${position}.jpg`,
        ...values,
      })
      .returning()
    return row!
  }

  async function storedKeys(recordId: string): Promise<string[]> {
    const [row] = await db.select().from(publishRecords).where(eq(publishRecords.id, recordId))
    return row!.uploadedThumbKeys
  }

  /** Makes a title candidate and lines the thumbnail up with it as the next variant. */
  async function lineUp(recordId: string, thumbnailId: string, text: string) {
    const [title] = await db
      .insert(titleCandidates)
      .values({ publishRecordId: recordId, text, origin: 'owner' })
      .returning()
    const added = await addVariant(db, recordId, { thumbnailId, titleId: title!.id })
    expect(added).toEqual({ ok: true })
    return title!
  }

  it('a planned row keeps its marked words, and has none when none were named', async () => {
    await withRecord(async (record) => {
      const { inserted } = await replaceUnusedGenerated(db, record.id, [
        { ...planned('Marked'), highlight: 'FALL' },
        { ...planned('Plain'), idea: 'object' },
      ])
      expect(inserted.map((row) => row.highlight)).toEqual(['FALL', ''])
    })
  })

  it('replaces generated thumbnails no variant uses and keeps uploaded and lined-up ones', async () => {
    await withRecord(async (record) => {
      const lined = await seedRow(record.id, 0, { pictureKey: 'p0.png', composedKey: 'c0.jpg' })
      await lineUp(record.id, lined.id, 'Held by a variant')
      const uploaded = await seedRow(record.id, 1, { source: 'uploaded', composedKey: 'up.png' })
      await seedRow(record.id, 2, { pictureKey: 'p2.png', composedKey: 'c2.jpg' })

      const result = await replaceUnusedGenerated(db, record.id, [
        planned('One', ['Ada']),
        planned('Two'),
      ])

      expect(result.orphanedKeys.sort()).toEqual(['c2.jpg', 'p2.png'])
      expect(result.cut).toBe(1)
      expect(result.inserted.map((r) => r.position)).toEqual([2])
      for (const r of result.inserted) {
        expect(r.state).toBe('planned')
        expect(r.source).toBe('generated')
      }
      expect(result.inserted[0]?.depicts).toEqual(['Ada'])
      expect(result.inserted[0]?.textSide).toBe('left')

      const rows = await listThumbnails(db, record.id)
      expect(rows.map((r) => r.id)).toEqual([
        lined.id,
        uploaded.id,
        ...result.inserted.map((r) => r.id),
      ])
    })
  })

  it('a planned title becomes a candidate paired with its thumbnail', async () => {
    await withRecord(async (record) => {
      const result = await replaceUnusedGenerated(db, record.id, [
        planned('The  Fall of Atlas'),
        planned('   '),
      ])

      const candidates = await listTitleCandidates(db, record.id)
      expect(candidates.map((c) => [c.text, c.origin])).toEqual([
        ['The Fall of Atlas', 'thumbnail'],
      ])
      expect(result.inserted[0]?.pairedTitleId).toBe(candidates[0]?.id)
      expect(result.inserted[1]?.pairedTitleId).toBeNull()
      const stored = await listThumbnails(db, record.id)
      expect(stored.map((r) => r.pairedTitleId)).toEqual([candidates[0]?.id, null])
    })
  })

  it('a planned title that exists reuses the candidate', async () => {
    await withRecord(async (record) => {
      const [found] = await db
        .insert(titleCandidates)
        .values({
          publishRecordId: record.id,
          text: 'Who paid for Atlas?',
          origin: 'search',
          score: 64,
          scoredAt: new Date(),
        })
        .returning()

      const result = await replaceUnusedGenerated(db, record.id, [planned('who paid  for atlas?')])

      const candidates = await listTitleCandidates(db, record.id)
      expect(candidates).toHaveLength(1)
      expect(candidates[0]).toMatchObject({
        id: found!.id,
        text: 'Who paid for Atlas?',
        origin: 'search',
        score: 64,
      })
      expect(result.inserted[0]?.pairedTitleId).toBe(found!.id)
    })
  })

  it('replacing a thumbnail removes its orphaned title', async () => {
    await withRecord(async (record) => {
      const first = await replaceUnusedGenerated(db, record.id, [
        planned('Gone with the plan'),
        planned('Kept by the new plan'),
        planned('Searched title'),
      ])
      await db
        .update(titleCandidates)
        .set({ origin: 'search' })
        .where(eq(titleCandidates.id, first.inserted[2]!.pairedTitleId!))
      await db
        .insert(titleCandidates)
        .values({ publishRecordId: record.id, text: 'Typed by hand', origin: 'owner' })

      const second = await replaceUnusedGenerated(db, record.id, [
        planned('Kept by the new plan'),
        planned('A fresh one'),
      ])

      const texts = (await listTitleCandidates(db, record.id)).map((c) => c.text).sort()
      expect(texts).toEqual(
        ['A fresh one', 'Kept by the new plan', 'Searched title', 'Typed by hand'].sort(),
      )
      expect(second.inserted[0]?.pairedTitleId).toBe(first.inserted[1]!.pairedTitleId)
    })
  })

  it('a chosen title outlives the picture it was planned with', async () => {
    await withRecord(async (record) => {
      const { inserted } = await replaceUnusedGenerated(db, record.id, [planned('Chosen, waiting')])
      const titleId = inserted[0]!.pairedTitleId!
      expect(await chooseTitle(db, record.id, titleId)).toEqual({ ok: true })
      await replaceUnusedGenerated(db, record.id, [planned('Another plan')])
      expect((await listTitleCandidates(db, record.id)).map((c) => c.id)).toContain(titleId)
    })
  })

  it('a paired title in the line-up survives its thumbnail', async () => {
    await withRecord(async (record) => {
      const first = await replaceUnusedGenerated(db, record.id, [
        planned('Used in a variant'),
        planned('Used nowhere'),
      ])
      const usedTitleId = first.inserted[0]!.pairedTitleId!
      const kept = await seedRow(record.id, 9, {})
      const added = await addVariant(db, record.id, { thumbnailId: kept.id, titleId: usedTitleId })
      expect(added).toEqual({ ok: true })

      await replaceUnusedGenerated(db, record.id, [planned('Something else')])

      const texts = (await listTitleCandidates(db, record.id)).map((c) => c.text).sort()
      expect(texts).toEqual(['Something else', 'Used in a variant'])
    })
  })

  it('a new picture keeps the one it replaced', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'a', state: 'ready', error: 'old' })

      expect(await landPaintedPicture(db, row.id, 'b')).toEqual({ landed: true, deleteKeys: [] })

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'b',
        previousPictureKey: 'a',
        state: 'painting',
        error: null,
      })
    })
  })

  it('the older previous picture is named for deletion', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'a', previousPictureKey: 'z' })

      expect(await landPaintedPicture(db, row.id, 'b')).toEqual({
        landed: true,
        deleteKeys: ['z'],
      })
      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'b',
        previousPictureKey: 'a',
      })
    })
  })

  it('the same key rotates nothing', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'a', previousPictureKey: 'z' })

      expect(await landPaintedPicture(db, row.id, 'a')).toEqual({ landed: true, deleteKeys: [] })

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'a',
        previousPictureKey: 'z',
        state: 'painting',
        error: null,
      })
    })
  })

  it('a picture that returns to an earlier key deletes nothing still named', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'a', previousPictureKey: 'z' })

      expect(await landPaintedPicture(db, row.id, 'z')).toEqual({ landed: true, deleteKeys: [] })

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'z',
        previousPictureKey: 'a',
      })
    })
  })

  it('a first picture has no previous', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: null })

      expect(await landPaintedPicture(db, row.id, 'a')).toEqual({ landed: true, deleteKeys: [] })

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'a',
        previousPictureKey: null,
      })
    })
  })

  it("a new picture's people replace the old, which are kept with their picture", async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, {
        pictureKey: 'a',
        depicts: ['Old Person'],
        previousDepicts: ['Older Person'],
      })

      await landPaintedPicture(db, row.id, 'b', { depicts: ['New Person'] })

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'b',
        previousPictureKey: 'a',
        depicts: ['New Person'],
        previousDepicts: ['Old Person'],
      })
    })
  })

  it("a package holds its headline's highlight", async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0)
      expect(row.highlight).toBe('')

      const updated = await updateThumbnail(db, row.id, { highlight: 'crash' })

      expect(updated).toMatchObject({ highlight: 'crash' })
      expect(await getThumbnail(db, row.id)).toMatchObject({ highlight: 'crash' })
    })
  })

  it('a picture landed without its people keeps the ones the row holds', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'a', depicts: ['Old Person'] })

      await landPaintedPicture(db, row.id, 'b')

      expect(await getThumbnail(db, row.id)).toMatchObject({
        depicts: ['Old Person'],
        previousDepicts: ['Old Person'],
      })
    })
  })

  it('the same key takes the new people and rotates nothing', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, {
        pictureKey: 'a',
        previousPictureKey: 'z',
        depicts: ['Old Person'],
        previousDepicts: ['Older Person'],
      })

      await landPaintedPicture(db, row.id, 'a', { depicts: ['New Person'] })

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'a',
        previousPictureKey: 'z',
        depicts: ['New Person'],
        previousDepicts: ['Older Person'],
      })
    })
  })

  it('the swap takes the people with the pictures', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, {
        pictureKey: 'b',
        previousPictureKey: 'a',
        depicts: ['New Person'],
        previousDepicts: ['Old Person'],
      })

      expect(await swapThumbnailPictures(db, row.id)).toMatchObject({
        pictureKey: 'a',
        previousPictureKey: 'b',
        depicts: ['Old Person'],
        previousDepicts: ['New Person'],
      })
      expect(await swapThumbnailPictures(db, row.id)).toMatchObject({
        pictureKey: 'b',
        depicts: ['New Person'],
        previousDepicts: ['Old Person'],
      })
    })
  })

  it('migration 0058 gives a row from before it the people of its previous picture', async () => {
    // Before 0058 a package's people were never rewritten, so both of its pictures
    // show the row's `depicts`. Without the backfill, going back on such a row would
    // empty the list while the picture still shows them.
    const file = resolve(import.meta.dirname, '../drizzle/0058_thumbnail_previous_depicts.sql')
    // 0058 predates migration 0060, which renamed the table: replay it against the new name.
    const backfill = readFileSync(file, 'utf8')
      .replaceAll('"thumbnail_packages"', '"thumbnails"')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .find((part) => /^update\s/i.test(part))
    expect(backfill).toBeDefined()

    await withRecord(async (record) => {
      const withPrevious = await seedRow(record.id, 0, {
        pictureKey: 'b',
        previousPictureKey: 'a',
        depicts: ['Old Person'],
      })
      const without = await seedRow(record.id, 1, { pictureKey: 'c', depicts: ['Other Person'] })

      // Rolled back: the statement touches every row of the table, and other suites share it.
      const read = await db
        .transaction(async (tx) => {
          await tx.execute(statement.raw(backfill!))
          const rows = await tx
            .select()
            .from(thumbnails)
            .where(eq(thumbnails.publishRecordId, record.id))
          throw Object.assign(new Error('roll back'), { rows })
        })
        .catch((error: Error & { rows?: (typeof thumbnails.$inferSelect)[] }) => {
          if (!error.rows) throw error
          return error.rows
        })

      expect(read.find((row) => row.id === withPrevious.id)?.previousDepicts).toEqual([
        'Old Person',
      ])
      expect(read.find((row) => row.id === without.id)?.previousDepicts).toEqual([])
      expect((await getThumbnail(db, withPrevious.id))?.previousDepicts).toEqual([])
    })
  })

  it('a package that is gone lands nothing', async () => {
    expect(await landPaintedPicture(db, '01HQ0000000000000000000000', 'b')).toEqual({
      landed: false,
      deleteKeys: ['b'],
    })
  })

  it('swaps the two pictures and swaps them back', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'b', previousPictureKey: 'a' })

      const first = await swapThumbnailPictures(db, row.id, { state: 'painting', error: null })
      expect(first).toMatchObject({
        pictureKey: 'a',
        previousPictureKey: 'b',
        state: 'painting',
      })

      const second = await swapThumbnailPictures(db, row.id)
      expect(second).toMatchObject({ pictureKey: 'b', previousPictureKey: 'a' })
      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'b',
        previousPictureKey: 'a',
      })
    })
  })

  it('there is nothing to swap without a previous picture', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { pictureKey: 'a', state: 'ready' })

      expect(await swapThumbnailPictures(db, row.id, { state: 'painting' })).toBeUndefined()
      expect(await swapThumbnailPictures(db, '01HQ0000000000000000000000')).toBeUndefined()

      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'a',
        previousPictureKey: null,
        state: 'ready',
      })
    })
  })

  it('removing a package names its previous picture', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, {
        pictureKey: 'p.png',
        previousPictureKey: 'q.png',
        composedKey: 'c.jpg',
      })

      const result = await removeThumbnail(db, row.id)

      expect(result.ok && result.orphanedKeys.sort()).toEqual(['c.jpg', 'p.png', 'q.png'])
    })
  })

  it('a fresh plan names the previous pictures of what it replaces', async () => {
    await withRecord(async (record) => {
      await seedRow(record.id, 0, {
        pictureKey: 'p.png',
        previousPictureKey: 'q.png',
        composedKey: 'c.jpg',
      })

      const result = await replaceUnusedGenerated(db, record.id, [])

      expect(result.orphanedKeys.sort()).toEqual(['c.jpg', 'p.png', 'q.png'])
    })
  })

  it('a composite landing on a record that is uploading changes nothing and asks for the new object to be deleted', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, {
        composedKey: 'old.jpg',
        state: 'painting',
      })
      await db
        .update(publishRecords)
        .set({ uploadedThumbKeys: ['old.jpg'], status: 'uploading' })
        .where(eq(publishRecords.id, record.id))

      const landed = await landComposedThumbnail(db, row.id, {
        composedKey: 'new.jpg',
        warnings: [],
      })

      expect(landed).toEqual({ landed: false, deleteKeys: ['new.jpg'] })
      expect(await storedKeys(record.id)).toEqual(['old.jpg'])
      expect(await getThumbnail(db, row.id)).toMatchObject({
        composedKey: 'old.jpg',
        state: 'ready',
      })
    })
  })

  it('a composite for a package that is gone is deleted, and an identical one is kept', async () => {
    await withRecord(async (record) => {
      expect(
        await landComposedThumbnail(db, '01HQ0000000000000000000000', {
          composedKey: 'x.jpg',
          warnings: [],
        }),
      ).toEqual({ landed: false, deleteKeys: ['x.jpg'] })

      const row = await seedRow(record.id, 0, { composedKey: 'same.jpg' })
      await lineUp(record.id, row.id, 'On the video')
      await updateThumbnail(db, row.id, { state: 'painting' })
      await db
        .update(publishRecords)
        .set({ status: 'scheduled' })
        .where(eq(publishRecords.id, record.id))
      expect(
        await landComposedThumbnail(db, row.id, { composedKey: 'same.jpg', warnings: [] }),
      ).toEqual({ landed: false, deleteKeys: [] })
    })
  })

  it('updates a package and adds an uploaded one after the highest position', async () => {
    await withRecord(async (record) => {
      const first = await seedRow(record.id, 0)

      const updated = await updateThumbnail(db, first.id, {
        headline: 'NEW',
        state: 'failed',
      })
      expect(updated?.headline).toBe('NEW')
      expect(updated?.state).toBe('failed')
      expect(await updateThumbnail(db, '01HQ0000000000000000000000', { headline: 'x' })).toBe(
        undefined,
      )

      const added = await addUploadedThumbnail(db, record.id, 'mine.png')
      expect(added.source).toBe('uploaded')
      expect(added.composedKey).toBe('mine.png')
      expect(added.position).toBe(1)
      expect(added.state).toBe('ready')
    })
  })

  it('a second claim inside fifteen minutes is refused, a stale one is taken', async () => {
    await withRecord(async (record) => {
      await db
        .update(publishRecords)
        .set({ metadata: { title: 'Kept' } })
        .where(eq(publishRecords.id, record.id))
      const start = new Date('2026-11-25T10:00:00.000Z')
      const metadata = async () => (await getPublishRecord(db, 'master', record.targetId))!.metadata

      expect(await claimThumbnailSetRequest(db, record.id, start)).toBe(true)
      expect(await metadata()).toEqual({
        title: 'Kept',
        thumbnailSetRequestedAt: start.toISOString(),
      })

      const fourteen = new Date(start.getTime() + 14 * 60_000)
      expect(await claimThumbnailSetRequest(db, record.id, fourteen)).toBe(false)
      expect((await metadata())['thumbnailSetRequestedAt']).toBe(start.toISOString())

      const sixteen = new Date(start.getTime() + 16 * 60_000)
      expect(await claimThumbnailSetRequest(db, record.id, sixteen)).toBe(true)
      expect((await metadata())['thumbnailSetRequestedAt']).toBe(sixteen.toISOString())

      await clearThumbnailSetRequest(db, record.id)
      expect(await metadata()).toEqual({ title: 'Kept' })
      expect(await claimThumbnailSetRequest(db, record.id, sixteen)).toBe(true)
    })
  })

  it('a claim is refused while a package is in flight', async () => {
    await withRecord(async (record) => {
      await seedRow(record.id, 0, { state: 'painting' })

      expect(await claimThumbnailSetRequest(db, record.id, new Date())).toBe(false)
      const stored = (await getPublishRecord(db, 'master', record.targetId))!
      expect(stored.metadata['thumbnailSetRequestedAt']).toBeUndefined()

      // A package stuck for sixteen minutes no longer holds it.
      expect(
        await claimThumbnailSetRequest(db, record.id, new Date(Date.now() + 16 * 60_000)),
      ).toBe(true)
    })
  })

  it('releasing a project gives back the claim and fails what is in flight', async () => {
    await withRecord(async (record) => {
      await mergePublishMetadata(db, record.id, {
        title: 'Kept',
        thumbnailSetRequestedAt: new Date().toISOString(),
      })
      const planned = await seedRow(record.id, 0, { state: 'planned' })
      const painting = await seedRow(record.id, 1, { state: 'painting' })
      const ready = await seedRow(record.id, 2, { state: 'ready' })

      await releaseThumbnailWork(db, record.targetId, 'The project was stopped.')

      const metadata = (await getPublishRecord(db, 'master', record.targetId))!.metadata
      expect(metadata).toEqual({ title: 'Kept' })
      for (const id of [planned.id, painting.id]) {
        expect(await getThumbnail(db, id)).toMatchObject({
          state: 'failed',
          error: 'The project was stopped.',
        })
      }
      expect(await getThumbnail(db, ready.id)).toMatchObject({ state: 'ready', error: null })
    })
  })

  it('releasing a project that holds no claim leaves its record as it was', async () => {
    await withRecord(async (record) => {
      const before = (await getPublishRecord(db, 'master', record.targetId))!.updatedAt

      await releaseThumbnailWork(db, record.targetId, 'The project was stopped.')

      const after = (await getPublishRecord(db, 'master', record.targetId))!.updatedAt
      expect(after).toEqual(before)
    })
  })

  it('releasing a project with no publish record does not throw', async () => {
    await expect(
      releaseThumbnailWork(db, '01JZZZZZZZZZZZZZZZZZZZZZZZ', 'The project was stopped.'),
    ).resolves.toBeUndefined()
  })

  it('merges a metadata patch without replacing the rest', async () => {
    await withRecord(async (record) => {
      await db
        .update(publishRecords)
        .set({ metadata: { title: 'Kept', tags: ['a'] } })
        .where(eq(publishRecords.id, record.id))

      await mergePublishMetadata(db, record.id, { thumbnailSetNote: 'Said' })

      const stored = (await getPublishRecord(db, 'master', record.targetId))!
      expect(stored.metadata).toEqual({ title: 'Kept', tags: ['a'], thumbnailSetNote: 'Said' })
    })
  })

  it('a plan keeps a thumbnail lined up while it was written', async () => {
    await withRecord(async (record) => {
      const rows = [
        await seedRow(record.id, 0),
        await seedRow(record.id, 1),
        await seedRow(record.id, 2),
      ]
      await lineUp(record.id, rows[1]!.id, 'Lined up')

      const result = await replaceUnusedGenerated(db, record.id, [
        planned('One'),
        planned('Two'),
        planned('Three'),
      ])

      expect(result.cut).toBe(1)
      expect(result.inserted).toHaveLength(2)
      const stored = await listThumbnails(db, record.id)
      expect(stored).toHaveLength(3)
      expect(stored.map((r) => r.id)).toContain(rows[1]!.id)
      expect(result.orphanedKeys.sort()).toEqual(['composed-0.jpg', 'composed-2.jpg'])
    })
  })

  it('a plan is cut to the places free when it lands', async () => {
    await withRecord(async (record) => {
      await seedRow(record.id, 0, { source: 'uploaded' })
      const lined = await seedRow(record.id, 1)
      await lineUp(record.id, lined.id, 'Lined up')

      const result = await replaceUnusedGenerated(db, record.id, [
        planned('One'),
        planned('Two'),
        planned('Three'),
      ])

      expect(result.inserted).toHaveLength(1)
      expect(result.cut).toBe(2)
      expect(await listThumbnails(db, record.id)).toHaveLength(3)
    })
  })

  it('a late composite never changes a locked thumbnail', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { composedKey: 'old.jpg' })
      await lineUp(record.id, row.id, 'On the video')
      await updateThumbnail(db, row.id, { state: 'painting' })
      await db
        .update(publishRecords)
        .set({ status: 'live' })
        .where(eq(publishRecords.id, record.id))

      const landed = await landComposedThumbnail(db, row.id, {
        composedKey: 'new.jpg',
        warnings: [],
      })

      expect(landed).toEqual({ landed: false, deleteKeys: ['new.jpg'] })
      expect(await getThumbnail(db, row.id)).toMatchObject({
        composedKey: 'old.jpg',
        state: 'ready',
      })
    })
  })

  it('a late picture never changes a locked thumbnail', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, {
        pictureKey: 'p-old.png',
        composedKey: 'old.jpg',
      })
      await lineUp(record.id, row.id, 'On the video')
      await updateThumbnail(db, row.id, { state: 'painting' })
      await db
        .update(publishRecords)
        .set({ status: 'live' })
        .where(eq(publishRecords.id, record.id))

      const landed = await landPaintedPicture(db, row.id, 'p-new.png')

      expect(landed).toEqual({ landed: false, deleteKeys: ['p-new.png'] })
      expect(await getThumbnail(db, row.id)).toMatchObject({
        pictureKey: 'p-old.png',
        composedKey: 'old.jpg',
        state: 'ready',
      })
    })
  })

  it("a composite for variant 1's thumbnail re-points the record's key", async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0, { composedKey: 'old.jpg' })
      await lineUp(record.id, row.id, 'Variant one title')
      await updateThumbnail(db, row.id, { state: 'painting' })
      expect(await storedKeys(record.id)).toEqual(['old.jpg'])

      const landed = await landComposedThumbnail(db, row.id, {
        composedKey: 'new.jpg',
        warnings: [],
      })

      expect(landed).toEqual({ landed: true, deleteKeys: ['old.jpg'] })
      expect(await storedKeys(record.id)).toEqual(['new.jpg'])
      const stored = (await getPublishRecord(db, 'master', record.targetId))!
      expect(stored.metadata['title']).toBe('Variant one title')
    })
  })

  it('refuses to remove a thumbnail in the line-up', async () => {
    await withRecord(async (record) => {
      const row = await seedRow(record.id, 0)
      await lineUp(record.id, row.id, 'In use')

      expect(await removeThumbnail(db, row.id)).toEqual({ ok: false, reason: 'in-use' })
      expect(await getThumbnail(db, row.id)).toBeDefined()
      expect(await removeThumbnail(db, '01HQ0000000000000000000000')).toEqual({
        ok: false,
        reason: 'missing',
      })
    })
  })

  it('removing a thumbnail removes its orphaned paired title', async () => {
    await withRecord(async (record) => {
      const { inserted } = await replaceUnusedGenerated(db, record.id, [
        planned('Paired and alone'),
        planned('Paired and kept'),
      ])
      const [first, second] = inserted
      // The second candidate is also paired with an uploaded row, so it stays.
      await seedRow(record.id, 9, { source: 'uploaded', pairedTitleId: second!.pairedTitleId })
      await updateThumbnail(db, first!.id, { pictureKey: 'p.png' })

      const removed = await removeThumbnail(db, first!.id)
      expect(removed).toEqual({ ok: true, orphanedKeys: ['p.png'] })
      const second2 = await removeThumbnail(db, second!.id)
      expect(second2).toMatchObject({ ok: true })

      const texts = (await listTitleCandidates(db, record.id)).map((c) => c.text)
      expect(texts).toEqual(['Paired and kept'])
    })
  })
})
