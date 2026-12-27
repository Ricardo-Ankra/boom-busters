import { sql as dsql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, EMPTY_BIBLE, FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import { createCase } from './cases'
import { createChannel, ensureFirstChannel, getChannelBySlug } from './channels'
import { createDb } from './client'
import { FIXTURE_PROJECT_ID, fixtureCase, fixtureProject } from './fixtures'
import { createProjectFromCase } from './projects'
import { globalPulse, projectPulse } from './pulse'
import { beginUpload, ensurePublishRecord, updatePublishRecord } from './publish'
import { cases, projects, runs } from './schema'
import { insertShort } from './shorts'
import { requireTestDatabase } from './test-database'
import { mergePublishMetadata } from './thumbnails'

/**
 * The pulse against a real database: it must move when the page-visible
 * state moves (project row, run mirror) and hold still otherwise — its
 * whole purpose is to let LiveRefresh SKIP re-reading the page.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('pulse', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  beforeEach(async () => {
    await db.execute(dsql`truncate table ${cases} restart identity cascade`)
    await ensureFirstChannel(db)
    await db.insert(cases).values(fixtureCase)
    await db.insert(projects).values(fixtureProject)
  })

  afterAll(async () => {
    await sql.end()
  })

  it('holds still while nothing changes', async () => {
    const first = await projectPulse(db, FIXTURE_PROJECT_ID)
    expect(first).not.toBe('')
    expect(await projectPulse(db, FIXTURE_PROJECT_ID)).toBe(first)
  })

  it('moves when the project row changes', async () => {
    const before = await projectPulse(db, FIXTURE_PROJECT_ID)
    // updatedAt's $onUpdate stamps a fresh clock reading on any update.
    await new Promise((resolve) => setTimeout(resolve, 5))
    await db
      .update(projects)
      .set({ stageStatus: 'running' })
      .where(dsql`${projects.id} = ${FIXTURE_PROJECT_ID}`)
    const after = await projectPulse(db, FIXTURE_PROJECT_ID)
    expect(after).not.toBe(before)
  })

  it('moves when the run mirror changes', async () => {
    const before = await projectPulse(db, FIXTURE_PROJECT_ID)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await db.insert(runs).values({
      inngestRunId: 'run-pulse-1',
      functionName: 'assembly-runner',
      projectId: FIXTURE_PROJECT_ID,
      status: 'running',
    })
    const after = await projectPulse(db, FIXTURE_PROJECT_ID)
    expect(after).not.toBe(before)
  })

  it("moves when an upload changes state, the film's or a Short's", async () => {
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'A Short',
      segmentRef: { chapterId: 'c1', fromParagraph: 0, toParagraph: 0 },
    })
    const film = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    // The film's record has no foreign key, so the truncate keeps it and an
    // earlier run leaves it `scheduled`; `beginUpload` acts on drafts only.
    await updatePublishRecord(db, film.id, { status: 'draft' })
    const clip = await ensurePublishRecord(db, 'short', short.id)
    let last = await projectPulse(db, FIXTURE_PROJECT_ID)
    const moves = async (change: () => Promise<unknown>) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      await change()
      const next = await projectPulse(db, FIXTURE_PROJECT_ID)
      expect(next).not.toBe(last)
      last = next
    }
    await moves(() => mergePublishMetadata(db, film.id, { uploadWaitsUntil: 'x' }))
    await moves(() => beginUpload(db, film.id))
    await moves(() => updatePublishRecord(db, film.id, { status: 'scheduled' }))
    await moves(() => beginUpload(db, clip.id))
  })

  it('answers empty for an unknown project rather than throwing', async () => {
    expect(await projectPulse(db, '01HQ00000000000000000NOPE1')).toBe('')
  })

  it("the channel pulse covers that channel's projects", async () => {
    const before = await globalPulse(db, FIRST_CHANNEL_ID)
    expect(before).not.toBe('')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await db
      .update(projects)
      .set({ stageStatus: 'failed' })
      .where(dsql`${projects.id} = ${FIXTURE_PROJECT_ID}`)
    expect(await globalPulse(db, FIRST_CHANNEL_ID)).not.toBe(before)
  })

  it("holds still for another channel's project, and moves for a run with no channel", async () => {
    const other =
      (await getChannelBySlug(db, 'pulse-test')) ??
      (await createChannel(db, {
        name: 'Pulse test channel',
        handle: null,
        slug: 'pulse-test',
        settings: DEFAULT_SETTINGS,
        bible: EMPTY_BIBLE,
      }))
    const otherCase = await createCase(db, { channelId: other.id, title: 'B', category: 'con' })
    const otherProject = await createProjectFromCase(db, { caseId: otherCase.id, title: 'On B' })

    const before = await globalPulse(db, FIRST_CHANNEL_ID)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await db
      .update(projects)
      .set({ stageStatus: 'failed' })
      .where(dsql`${projects.id} = ${otherProject.id}`)
    expect(await globalPulse(db, FIRST_CHANNEL_ID)).toBe(before)

    await db.insert(runs).values({ inngestRunId: 'run-pulse-cron', functionName: 'cron' })
    expect(await globalPulse(db, FIRST_CHANNEL_ID)).not.toBe(before)
  })
})
