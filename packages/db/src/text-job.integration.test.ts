import { FIRST_CHANNEL_ID, PublishDraftSchema, TEXT_JOB_STALE_MS } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createCase } from './cases'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import { createProjectFromCase } from './projects'
import { ensurePublishRecord, getPublishRecord } from './publish'
import { cases, projects, publishRecords, shorts } from './schema'
import { insertShort } from './shorts'
import { requireTestDatabase } from './test-database'
import { claimTextJob, releaseTextJobs, updateTextJob } from './text-job'
import { mergePublishMetadata } from './thumbnails'

/** The "Write title, description and tags" run's place on its record (decision 579). */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('the text job', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  afterAll(async () => {
    await sql.end()
  })

  async function withRecord(run: (projectId: string, recordId: string) => Promise<void>) {
    await ensureFirstChannel(db)
    const kase = await createCase(db, {
      channelId: FIRST_CHANNEL_ID,
      title: 'Text job case',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'On text' })
    const record = await ensurePublishRecord(db, 'master', project.id)
    try {
      await run(project.id, record.id)
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.targetId, project.id))
      await db.delete(shorts).where(eq(shorts.projectId, project.id))
      await db.delete(projects).where(eq(projects.id, project.id))
      await db.delete(cases).where(eq(cases.id, kase.id))
    }
  }
  const metadataOf = async (type: 'master' | 'short', id: string) =>
    (await getPublishRecord(db, type, id))!.metadata
  const jobOf = async (projectId: string) =>
    PublishDraftSchema.parse(await metadataOf('master', projectId)).textJob

  const START = new Date('2026-12-25T10:00:00.000Z')

  it('is taken once, and again when the first run has died', async () => {
    await withRecord(async (projectId, recordId) => {
      await mergePublishMetadata(db, recordId, { title: 'Kept' })
      expect(await claimTextJob(db, recordId, START, 'Starting')).toBe(true)
      expect(await claimTextJob(db, recordId, START, 'Starting')).toBe(false)
      const late = new Date(START.getTime() + TEXT_JOB_STALE_MS + 1000)
      expect(await claimTextJob(db, recordId, late, 'Starting')).toBe(true)
      expect(await jobOf(projectId)).toEqual({
        state: 'running',
        step: 'Starting',
        requestedAt: late.toISOString(),
        heartbeatAt: late.toISOString(),
        error: '',
      })
      expect(await metadataOf('master', projectId)).toMatchObject({ title: 'Kept' })
    })
  })

  it('lets only one of two presses through', async () => {
    await withRecord(async (_, recordId) => {
      const taken = await Promise.all([
        claimTextJob(db, recordId, START, 'a'),
        claimTextJob(db, recordId, START, 'b'),
      ])
      expect(taken.filter(Boolean)).toHaveLength(1)
    })
  })

  it('is written only by the run that holds it', async () => {
    await withRecord(async (projectId, recordId) => {
      await claimTextJob(db, recordId, START, 'Starting')
      const held = START.toISOString()
      const soon = new Date(START.getTime() + 60_000)
      expect(await updateTextJob(db, recordId, held, { step: 'Writing titles' }, soon)).toBe(true)
      expect(await jobOf(projectId)).toMatchObject({ state: 'running', step: 'Writing titles' })
      expect(
        await updateTextJob(db, recordId, '2026-12-25T09:00:00.000Z', { state: 'failed' }, soon),
      ).toBe(false)
      expect(await updateTextJob(db, recordId, held, { state: 'done', step: '' }, soon)).toBe(true)
      // A finished run is over: nothing it left behind may move it again.
      expect(await updateTextJob(db, recordId, held, { step: 'Writing titles' }, soon)).toBe(false)
      expect(await jobOf(projectId)).toMatchObject({ state: 'done' })
    })
  })

  it('stays with a run that keeps reporting, and never comes back to one given up on', async () => {
    await withRecord(async (_, recordId) => {
      await claimTextJob(db, recordId, START, 'Starting')
      const held = START.toISOString()
      const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000)
      expect(await updateTextJob(db, recordId, held, { step: 'a' }, at(10))).toBe(true)
      // Twenty minutes after the press, ten after it last reported.
      expect(await claimTextJob(db, recordId, at(20), 'Another')).toBe(false)
      expect(await updateTextJob(db, recordId, held, { step: 'b' }, at(20))).toBe(true)
      // The screen gave it up: the owner may have written the text by hand since.
      expect(await updateTextJob(db, recordId, held, { step: 'c' }, at(36))).toBe(false)
    })
  })

  it("ends a stopped project's runs, its film's and its Shorts', and touches nothing else", async () => {
    await withRecord(async (projectId, recordId) => {
      const short = await insertShort(db, {
        projectId,
        title: 'A Short',
        segmentRef: { chapterId: '01HQ0000000000000000000CH1', fromParagraph: 0, toParagraph: 0 },
      })
      const shortRecord = await ensurePublishRecord(db, 'short', short.id)
      try {
        await claimTextJob(db, shortRecord.id, new Date(), 'Writing titles')
        const before = (await getPublishRecord(db, 'master', projectId))!.updatedAt
        await releaseTextJobs(db, projectId, 'The project was stopped.')
        expect(PublishDraftSchema.parse(await metadataOf('short', short.id)).textJob).toMatchObject(
          { state: 'failed', error: 'The project was stopped.' },
        )
        expect((await getPublishRecord(db, 'master', projectId))!.updatedAt).toEqual(before)
        expect(recordId).not.toBe(shortRecord.id)
      } finally {
        await db.delete(publishRecords).where(eq(publishRecords.id, shortRecord.id))
      }
    })
  })
})
