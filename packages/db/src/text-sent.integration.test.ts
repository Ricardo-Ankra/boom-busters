import { FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createCase } from './cases'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import { createProjectFromCase } from './projects'
import { ensurePublishRecord, getPublishRecord } from './publish'
import { cases, projects, publishRecords } from './schema'
import { requireTestDatabase } from './test-database'
import { recordTextSent, sentTextOf } from './text-sent'
import { mergePublishMetadata } from './thumbnails'

/** What a video carries, against a draft that may have changed while it was sent (decision 585). */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('the text YouTube has', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  afterAll(async () => {
    await sql.end()
  })

  const DRAFT = {
    title: 'Kept',
    descriptionBody: 'How it happened.',
    tags: ['wirecard'],
    hashtags: ['#fraud'],
    chapterGlosses: { a: 'The rise', b: 'The fall' },
    youtubeTextPending: true,
  }

  async function withDraft(
    run: (recordId: string, metadata: () => Promise<Record<string, unknown>>) => Promise<void>,
  ) {
    await ensureFirstChannel(db)
    const kase = await createCase(db, {
      channelId: FIRST_CHANNEL_ID,
      title: 'Sent text case',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'On sending' })
    const record = await ensurePublishRecord(db, 'master', project.id)
    try {
      await mergePublishMetadata(db, record.id, DRAFT)
      await run(record.id, async () => (await getPublishRecord(db, 'master', project.id))!.metadata)
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.targetId, project.id))
      await db.delete(projects).where(eq(projects.id, project.id))
      await db.delete(cases).where(eq(cases.id, kase.id))
    }
  }

  it('is up to date when the draft is the one that was sent', async () => {
    await withDraft(async (recordId, metadata) => {
      // Step output comes back with its keys in another order.
      const sent = sentTextOf({ ...DRAFT, chapterGlosses: { b: 'The fall', a: 'The rise' } })
      expect(await recordTextSent(db, recordId, sent, 'As sent.')).toBe(true)
      expect(await metadata()).toMatchObject({
        title: 'Kept',
        description: 'As sent.',
        youtubeTextPending: false,
      })
    })
  })

  it.each([
    ['descriptionBody', 'Another opening.'],
    ['tags', ['wirecard', 'ey']],
    ['hashtags', []],
    ['chapterGlosses', { a: 'The rise', b: 'The end' }],
  ])('is behind when %s was saved meanwhile', async (field, value) => {
    await withDraft(async (recordId, metadata) => {
      const sent = sentTextOf(DRAFT)
      // Not marked by the save itself: one made before the upload has no reason to.
      await mergePublishMetadata(db, recordId, { [field]: value, youtubeTextPending: false })
      expect(await recordTextSent(db, recordId, sent, 'As sent.')).toBe(false)
      expect(await metadata()).toMatchObject({
        [field]: value,
        description: 'As sent.',
        youtubeTextPending: true,
      })
    })
  })

  it('is not behind over a new title, or a field that was never written', async () => {
    await withDraft(async (recordId, metadata) => {
      await mergePublishMetadata(db, recordId, { title: 'Another' }, ['hashtags'])
      const sent = sentTextOf({ ...DRAFT, hashtags: undefined })
      expect(await recordTextSent(db, recordId, sent, 'As sent.')).toBe(true)
      expect(await metadata()).toMatchObject({ title: 'Another', youtubeTextPending: false })
    })
  })

  it('is behind when the text that went is not known', async () => {
    await withDraft(async (recordId, metadata) => {
      expect(await recordTextSent(db, recordId, null, 'As sent.')).toBe(false)
      expect(await metadata()).toMatchObject({ youtubeTextPending: true })
    })
  })
})
