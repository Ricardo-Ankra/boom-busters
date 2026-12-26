import { FIRST_CHANNEL_ID, TITLE_CANDIDATES_MAX } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createCase } from './cases'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import { addVariant, chooseTitle } from './line-up'
import { createProjectFromCase } from './projects'
import { ensurePublishRecord } from './publish'
import { cases, projects, publishRecords, shorts, thumbnails } from './schema'
import { insertShort } from './shorts'
import { requireTestDatabase } from './test-database'
import {
  addTitleCandidate,
  editTitleCandidate,
  findTitleCandidate,
  getTitleCandidate,
  listTitleCandidates,
  removeTitleCandidate,
  removeUnusedSearchCandidates,
  replaceSearchCandidates,
  setTitleScores,
  unscoredTitleCandidates,
  upsertTitleCandidate,
} from './title-candidates'

/**
 * A master's title candidates against a real database. Each test makes its own
 * project and record and removes them in `finally`; the shared fixture project
 * is never touched.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('title candidates', () => {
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
      title: 'Title candidates case',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'On titles' })
    const record = await ensurePublishRecord(db, 'master', project.id)
    try {
      await run({ id: record.id, targetId: project.id })
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.id, record.id))
      await db.delete(projects).where(eq(projects.id, project.id))
      await db.delete(cases).where(eq(cases.id, kase.id))
    }
  }

  async function seedThumbnail(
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

  async function added(recordId: string, text: string, origin: 'search' | 'thumbnail' | 'owner') {
    const result = await addTitleCandidate(db, recordId, { text, origin })
    if (!result.ok) throw new Error(`could not add ${text}: ${result.reason}`)
    return result.row
  }

  it('finds a candidate whatever its case and spacing', async () => {
    await withRecord(async (record) => {
      const row = await added(record.id, '  The Fall   of Ada ', 'owner')
      expect(row.text).toBe('The Fall of Ada')

      const found = await findTitleCandidate(db, record.id, 'the fall OF   ada')
      expect(found?.id).toBe(row.id)
      expect(await findTitleCandidate(db, record.id, 'The Rise of Ada')).toBeUndefined()
      expect((await getTitleCandidate(db, row.id))?.text).toBe('The Fall of Ada')
      expect((await listTitleCandidates(db, record.id)).map((r) => r.id)).toEqual([row.id])
    })
  })

  it('refuses a second candidate with the same words', async () => {
    await withRecord(async (record) => {
      await added(record.id, 'The Fall of Ada', 'search')
      const second = await addTitleCandidate(db, record.id, {
        text: 'the  fall of ADA',
        origin: 'owner',
      })
      expect(second).toEqual({ ok: false, reason: 'duplicate' })

      const empty = await addTitleCandidate(db, record.id, { text: '   ', origin: 'owner' })
      expect(empty).toEqual({ ok: false, reason: 'empty' })
    })
  })

  it('refuses the 25th candidate', async () => {
    await withRecord(async (record) => {
      for (let i = 0; i < TITLE_CANDIDATES_MAX; i += 1) {
        await added(record.id, `Title number ${i}`, i % 2 === 0 ? 'search' : 'owner')
      }
      const over = await addTitleCandidate(db, record.id, { text: 'One too many', origin: 'owner' })
      expect(over).toEqual({ ok: false, reason: 'full' })
      expect(await listTitleCandidates(db, record.id)).toHaveLength(TITLE_CANDIDATES_MAX)
    })
  })

  it('an upsert past the cap still lands', async () => {
    await withRecord(async (record) => {
      for (let i = 0; i < TITLE_CANDIDATES_MAX; i += 1) {
        await added(record.id, `Title number ${i}`, 'search')
      }
      const landed = await db.transaction((tx) =>
        upsertTitleCandidate(tx, record.id, 'A thumbnail brought this', 'thumbnail'),
      )
      expect(landed.origin).toBe('thumbnail')
      expect(await listTitleCandidates(db, record.id)).toHaveLength(TITLE_CANDIDATES_MAX + 1)

      const again = await db.transaction((tx) =>
        upsertTitleCandidate(tx, record.id, 'a thumbnail  brought this', 'owner'),
      )
      expect(again.id).toBe(landed.id)
      expect(await listTitleCandidates(db, record.id)).toHaveLength(TITLE_CANDIDATES_MAX + 1)
    })
  })

  it('editing clears the score and keeps the pairing', async () => {
    await withRecord(async (record) => {
      const title = await added(record.id, 'Before the edit', 'search')
      const thumb = await seedThumbnail(record.id, 0, { pairedTitleId: title.id })
      await setTitleScores(db, [{ id: title.id, text: title.text, score: 71 }], new Date())
      expect((await getTitleCandidate(db, title.id))?.score).toBe(71)

      const edited = await editTitleCandidate(db, title.id, '  After   the edit ')
      expect(edited.ok).toBe(true)
      const row = await getTitleCandidate(db, title.id)
      expect(row?.text).toBe('After the edit')
      expect(row?.score).toBeNull()
      expect(row?.scoredAt).toBeNull()
      // The words are the owner's now: no later round of suggestions may take them away.
      expect(row?.origin).toBe('owner')
      const [kept] = await db.select().from(thumbnails).where(eq(thumbnails.id, thumb.id))
      expect(kept?.pairedTitleId).toBe(title.id)

      expect(await editTitleCandidate(db, title.id, '   ')).toEqual({
        ok: false,
        reason: 'empty',
      })
      expect(await editTitleCandidate(db, 'no-such-id', 'Anything')).toEqual({
        ok: false,
        reason: 'missing',
      })
    })
  })

  it("refuses to edit onto another candidate's words", async () => {
    await withRecord(async (record) => {
      await added(record.id, 'First wording', 'search')
      const second = await added(record.id, 'Second wording', 'search')
      const result = await editTitleCandidate(db, second.id, 'FIRST   wording')
      expect(result).toEqual({ ok: false, reason: 'duplicate' })
      expect((await getTitleCandidate(db, second.id))?.text).toBe('Second wording')

      // A change of case alone is an edit of itself, not a duplicate.
      const recased = await editTitleCandidate(db, second.id, 'SECOND wording')
      expect(recased.ok).toBe(true)
    })
  })

  it('keeps an edited suggestion, and the text it is told to keep, when a new round lands', async () => {
    await withRecord(async (record) => {
      const edited = await added(record.id, 'As suggested', 'search')
      await added(record.id, 'The saved title', 'search')
      await added(record.id, 'Not used', 'search')
      await editTitleCandidate(db, edited.id, 'As the owner put it')
      await replaceSearchCandidates(db, record.id, ['New one'], { keepText: 'the saved title' })
      expect((await listTitleCandidates(db, record.id)).map((row) => row.text).sort()).toEqual([
        'As the owner put it',
        'New one',
        'The saved title',
      ])
    })
  })

  it('refuses to remove a title a variant uses', async () => {
    await withRecord(async (record) => {
      const title = await added(record.id, 'On the video', 'owner')
      const thumb = await seedThumbnail(record.id, 0)
      expect(await addVariant(db, record.id, { thumbnailId: thumb.id, titleId: title.id })).toEqual(
        { ok: true },
      )
      expect(await removeTitleCandidate(db, title.id)).toEqual({ ok: false, reason: 'in-use' })
      expect(await removeTitleCandidate(db, 'no-such-id')).toEqual({
        ok: false,
        reason: 'missing',
      })
      expect(await getTitleCandidate(db, title.id)).toBeDefined()
    })
  })

  it('removing a paired title leaves the thumbnail unpaired', async () => {
    await withRecord(async (record) => {
      const title = await added(record.id, 'Paired once', 'thumbnail')
      const thumb = await seedThumbnail(record.id, 0, { pairedTitleId: title.id })
      expect(await removeTitleCandidate(db, title.id)).toEqual({ ok: true })
      const [row] = await db.select().from(thumbnails).where(eq(thumbnails.id, thumb.id))
      expect(row?.pairedTitleId).toBeNull()
      expect(await getTitleCandidate(db, title.id)).toBeUndefined()
    })
  })

  it('a new batch replaces unused search titles and keeps used, paired, typed and planned ones', async () => {
    await withRecord(async (record) => {
      const used = await added(record.id, 'Used on the video', 'search')
      const paired = await added(record.id, 'Paired with a thumbnail', 'search')
      const typed = await added(record.id, 'Typed by the owner', 'owner')
      const planned = await added(record.id, 'Planned with a thumbnail', 'thumbnail')
      const stale = await added(record.id, 'Stale search title', 'search')
      const thumb = await seedThumbnail(record.id, 0, { pairedTitleId: paired.id })
      const other = await seedThumbnail(record.id, 1)
      expect(await addVariant(db, record.id, { thumbnailId: other.id, titleId: used.id })).toEqual({
        ok: true,
      })

      const result = await replaceSearchCandidates(db, record.id, [
        'Fresh idea one',
        'USED on the  video',
        'Fresh idea two',
        '   ',
      ])

      expect(result.inserted.map((r) => r.text)).toEqual(['Fresh idea one', 'Fresh idea two'])
      expect(result.kept).toBe(1)
      expect(result.dropped).toBe(0)
      const left = (await listTitleCandidates(db, record.id)).map((r) => r.id)
      expect(left).toContain(used.id)
      expect(left).toContain(paired.id)
      expect(left).toContain(typed.id)
      expect(left).toContain(planned.id)
      expect(left).not.toContain(stale.id)
      expect(thumb.id).toBeDefined()
    })
  })

  it('new suggestions never delete a chosen title', async () => {
    await withRecord(async (record) => {
      const chosen = await added(record.id, 'Chosen before its picture', 'search')
      const stale = await added(record.id, 'Never chosen', 'search')
      expect(await chooseTitle(db, record.id, chosen.id)).toEqual({ ok: true })
      await replaceSearchCandidates(db, record.id, ['Fresh idea'])
      await removeUnusedSearchCandidates(db, record.id, [chosen.id])
      const left = (await listTitleCandidates(db, record.id)).map((r) => r.id)
      expect(left).toContain(chosen.id)
      expect(left).not.toContain(stale.id)
    })
  })

  it('a second round adds to the first and deletes nothing', async () => {
    await withRecord(async (record) => {
      const first = await added(record.id, 'From the first round', 'search')
      const result = await replaceSearchCandidates(
        db,
        record.id,
        ['From the first round', 'From the second'],
        { append: true },
      )
      expect(result.inserted.map((r) => r.text)).toEqual(['From the second'])
      expect((await listTitleCandidates(db, record.id)).map((r) => r.id)).toContain(first.id)
    })
  })

  it('drops only unused suggestions, whatever ids it is given', async () => {
    await withRecord(async (record) => {
      const unused = await added(record.id, 'Unused', 'search')
      const kept = await added(record.id, 'Not asked for', 'search')
      const typed = await added(record.id, 'Typed', 'owner')
      const paired = await added(record.id, 'Paired', 'search')
      await seedThumbnail(record.id, 0, { pairedTitleId: paired.id })
      await removeUnusedSearchCandidates(db, record.id, [unused.id, typed.id, paired.id])
      const left = (await listTitleCandidates(db, record.id)).map((r) => r.id).sort()
      expect(left).toEqual([kept.id, typed.id, paired.id].sort())
    })
  })

  it('stops a new batch at the cap and counts what it left out', async () => {
    await withRecord(async (record) => {
      for (let i = 0; i < TITLE_CANDIDATES_MAX - 1; i += 1) {
        await added(record.id, `Typed title ${i}`, 'owner')
      }
      const result = await replaceSearchCandidates(db, record.id, ['One fits', 'Two does not'])
      expect(result.inserted.map((r) => r.text)).toEqual(['One fits'])
      expect(result.dropped).toBe(1)
      expect(await listTitleCandidates(db, record.id)).toHaveLength(TITLE_CANDIDATES_MAX)
    })
  })

  it("editing a Short's candidate leaves the Short's saved title alone", async () => {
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
          .set({
            metadata: { title: 'Saved Short title' },
            uploadedThumbKeys: ['s1.jpg', 's2.jpg'],
          })
          .where(eq(publishRecords.id, shortRecord.id))
        const candidate = await added(shortRecord.id, 'A candidate', 'owner')

        const result = await editTitleCandidate(db, candidate.id, 'A reworded candidate')

        expect(result.ok).toBe(true)
        const [stored] = await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, shortRecord.id))
        expect(stored?.metadata['title']).toBe('Saved Short title')
        expect(stored?.uploadedThumbKeys).toEqual(['s1.jpg', 's2.jpg'])
      } finally {
        await db.delete(publishRecords).where(eq(publishRecords.targetId, short.id))
        await db.delete(shorts).where(eq(shorts.id, short.id))
      }
    })
  })

  it('scores titles and lists the unscored ones', async () => {
    await withRecord(async (record) => {
      const a = await added(record.id, 'Scored one', 'search')
      const b = await added(record.id, 'Not scored yet', 'search')
      const at = new Date('2026-11-01T10:00:00Z')
      await setTitleScores(db, [{ id: a.id, text: a.text, score: 64 }], at)
      expect((await getTitleCandidate(db, a.id))?.scoredAt?.toISOString()).toBe(at.toISOString())
      expect((await unscoredTitleCandidates(db, record.id)).map((r) => r.id)).toEqual([b.id])
    })
  })

  it('a score bought for old words is not stored on new words', async () => {
    await withRecord(async (record) => {
      const a = await added(record.id, 'Words bought for', 'search')
      const edited = await editTitleCandidate(db, a.id, 'Words it became')
      expect(edited.ok).toBe(true)
      await setTitleScores(db, [{ id: a.id, text: a.text, score: 77 }], new Date())
      const row = await getTitleCandidate(db, a.id)
      expect(row?.text).toBe('Words it became')
      expect(row?.score).toBeNull()
      expect(row?.scoredAt).toBeNull()
    })
  })

  it('a title VidIQ gave no number is stored as scored', async () => {
    await withRecord(async (record) => {
      const a = await added(record.id, 'No number came back', 'search')
      const at = new Date('2026-11-01T10:00:00Z')
      await setTitleScores(db, [{ id: a.id, text: a.text, score: null }], at)
      const row = await getTitleCandidate(db, a.id)
      expect(row?.score).toBeNull()
      expect(row?.scoredAt?.toISOString()).toBe(at.toISOString())
      expect(await unscoredTitleCandidates(db, record.id)).toEqual([])
    })
  })
})
