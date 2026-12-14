import { spawnSync } from 'node:child_process'
import path from 'node:path'
import type { Database } from '@boom-busters/db'
import type { ChannelBible } from '@boom-busters/schemas'
import { expect, test, type Page } from '@playwright/test'
import { channelPath, SECOND_SLUG, signIn } from './fixtures'

/**
 * Voice speed and the paragraph pause (decision 532): set on a format in the
 * Bible tab, then offered as "Re-speed narration to 1.15x" on a project whose
 * takes were made at 1.00x.
 *
 * Runs on the second channel with its own full bible and its own project, so
 * nothing on the shared fixture channel is touched. The channel is put back to
 * its blank state afterwards, because channels.spec.ts expects a second channel
 * that starts with an empty bible and no project (bible.spec.ts does the same).
 * No Inngest runs in this suite, so the re-speed itself is not pressed.
 */
test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const PROJECT_TITLE = 'Narrated at one speed, format now faster (E2E voice speed)'
const bibleTab = channelPath('/settings?tab=bible', SECOND_SLUG)

function mockBible(): ChannelBible {
  const repoRoot = path.join(import.meta.dirname, '..', '..')
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', path.join(import.meta.dirname, '..', 'mock-bible.ts')],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  if (result.status !== 0) throw new Error(`the mock bible could not be built: ${result.stderr}`)
  const { bible } = JSON.parse(result.stdout) as { bible: ChannelBible }
  // The mock draft leaves the starting format without a keyword, which reads Empty.
  return { ...bible, formats: bible.formats.map((f) => ({ ...f, keywords: ['psychology cases'] })) }
}

async function withDb<T>(work: (db: Database) => Promise<T>): Promise<T> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    return await work(connection.db)
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

/** The second channel with a full bible (version 1), no project, no case. */
async function seedChannel(): Promise<void> {
  await resetSecondChannel(mockBible())
}

/** The second channel as global setup leaves it when no bible is given: blank. */
async function resetSecondChannel(bible?: ChannelBible): Promise<void> {
  const { createDb, createChannel } = await import('@boom-busters/db')
  const { DEFAULT_SETTINGS, EMPTY_BIBLE } = await import('@boom-busters/schemas')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const slug = SECOND_SLUG
    await connection.sql`delete from projects where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from cases where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from vidiq_credits where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from bible_drafts where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`update channels set current_bible_id = null where slug = ${slug}`
    await connection.sql`delete from channel_bibles where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from youtube_connections where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from channels where slug = ${slug}`
    await createChannel(connection.db, {
      name: 'Second Channel',
      handle: null,
      slug,
      settings: DEFAULT_SETTINGS,
      bible: bible ?? EMPTY_BIBLE,
    })
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

/** A project on the second channel, parked at the voice review with takes made at 1.00x. */
async function seedNarratedProject(): Promise<void> {
  const {
    claimTake,
    createCase,
    createProjectFromCase,
    createScriptVersion,
    getChannelBySlug,
    mockVoiceTakeKey,
    saveChapter,
    saveDossier,
    setProjectStage,
    setProjectVoiceSpeed,
    storeTakeAudio,
  } = await import('@boom-busters/db')
  const { takeIdempotencyKey } = await import('@boom-busters/schemas')
  const text = [
    'The auditors signed the accounts for eighteen straight years.',
    'Nobody asked the obvious question about where the cash actually sat.',
  ]
  await withDb(async (db) => {
    const channel = await getChannelBySlug(db, SECOND_SLUG)
    if (!channel) throw new Error('the second channel was not seeded')
    const kase = await createCase(db, {
      channelId: channel.id,
      title: PROJECT_TITLE,
      category: 'psychology',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: PROJECT_TITLE })
    await saveDossier(db, { projectId: project.id, contentMd: '# Research.', claims: [] })
    const script = await createScriptVersion(db, project.id)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: text.join('\n\n'),
      estRuntimeSec: 60,
    })
    for (const [paragraphIndex, paragraph] of text.entries()) {
      const key = takeIdempotencyKey({
        projectId: project.id,
        chapterId: chapter.id,
        paragraphIndex,
        text: paragraph,
        voiceId: 'mock-narrator',
      })
      const claimed = await claimTake(db, {
        projectId: project.id,
        chapterId: chapter.id,
        paragraphIndex,
        idempotencyKey: key,
        provider: 'elevenlabs',
        voiceId: 'mock-narrator',
        builtFromScriptVersion: script.version,
      })
      const r2Key = mockVoiceTakeKey(claimed.take.id)
      await storeTakeAudio(db, claimed.take.id, {
        r2Key,
        durationMs: 6_000,
        costUsd: 0.0009,
        waveform: Array.from({ length: 32 }, (_, i) => (i * 7) % 100),
        speed: 1,
        source: { r2Key, durationMs: 6_000, timings: null },
      })
    }
    await setProjectVoiceSpeed(db, project.id, 1, { resped: false })
    await setProjectStage(db, project.id, { stage: 'voice', stageStatus: 'awaiting_review' })
  })
}

async function openCard(page: Page, label: string): Promise<void> {
  const summary = page.locator('summary').filter({ hasText: label })
  const details = page.locator('details').filter({ has: summary })
  if ((await details.getAttribute('open')) === null) await summary.click()
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
})

test.beforeAll(async () => {
  await seedChannel()
})

test.afterAll(async () => {
  await resetSecondChannel()
})

test('the Bible tab sets Voice speed 1.15x and pause 652 ms, and the read-only card shows both', async ({
  page,
}) => {
  await page.goto(bibleTab)
  await openCard(page, 'Formats')
  await page.getByRole('button', { name: 'Edit Formats', exact: true }).click()

  await page.getByLabel('Voice speed').selectOption('1.15')
  await page.getByLabel('Pause between paragraphs (ms)').fill('652')
  await page.getByRole('button', { name: 'Done editing Formats', exact: true }).click()
  await expect(page.getByText('Voice speed: 1.15x', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({
    timeout: 15_000,
  })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved as a new version').first()).toBeVisible({ timeout: 15_000 })

  await page.reload()
  await expect(page.getByText('Version 2 is what the channel runs on.')).toBeVisible({
    timeout: 15_000,
  })
  await openCard(page, 'Formats')
  await expect(page.getByText('Voice speed: 1.15x', { exact: true })).toBeVisible()
  await expect(page.getByText('Pause between paragraphs: 652 ms', { exact: true })).toBeVisible()
})

test('a project narrated at 1.00x under a 1.15x format offers Re-speed narration to 1.15x', async ({
  page,
}) => {
  await seedNarratedProject()
  await page.goto(channelPath('/projects', SECOND_SLUG))
  await expect(async () => {
    await page
      .getByRole('listitem')
      .filter({ hasText: PROJECT_TITLE })
      .getByRole('link')
      .first()
      .click()
    await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 8_000 })
  }).toPass({ timeout: 60_000 })

  await expect(
    page.getByText(/This narration is at 1\.00x\. The format now says 1\.15x\./),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Re-speed narration to 1.15x' })).toBeVisible()
})
