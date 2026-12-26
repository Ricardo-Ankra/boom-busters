import { expect, test } from '@playwright/test'
import { channelPath, SECOND_SLUG, signIn } from './fixtures'

/**
 * Short pictures (decision 548): the Models tab offers "From the film" by
 * default, "New for the Short" and "Graphics only" (decision 581), and the
 * choice survives a reload.
 *
 * Runs on the second channel, dropped and made again blank before and after,
 * because channels.spec.ts expects a second channel that starts empty and a
 * choice saved on the shared fixture channel would leak into other specs.
 */
test.describe.configure({ mode: 'serial' })
test.setTimeout(120_000)

const modelsTab = channelPath('/settings?tab=models', SECOND_SLUG)

/** The second channel as global setup leaves it: blank, with default settings. */
async function resetSecondChannel(): Promise<void> {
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
      bible: EMPTY_BIBLE,
    })
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

test.beforeAll(async () => {
  await resetSecondChannel()
})

test.afterAll(async () => {
  await resetSecondChannel()
})

test('a channel chooses new pictures for its Shorts and keeps the choice', async ({ page }) => {
  await signIn(page)
  await page.goto(modelsTab)

  const select = page.getByRole('combobox', { name: 'Short pictures' })
  await expect(select).toHaveValue('film')
  await expect(
    page.getByText(/designs a graphic for each figure the Short says: up to 8 new stills and 3/),
  ).toBeVisible()

  // A change straight after the load can be reset by hydration, which then
  // saves the old value and still says "Saved": retry until the new one holds.
  await expect(async () => {
    await select.selectOption('new')
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 3_000 })
    await expect(select).toHaveValue('new', { timeout: 1_000 })
  }).toPass({ timeout: 30_000 })

  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Short pictures' })).toHaveValue('new')
})

test('a channel makes its Shorts from graphics alone and keeps the choice', async ({ page }) => {
  await signIn(page)
  await page.goto(modelsTab)

  const select = page.getByRole('combobox', { name: 'Short pictures' })
  await expect(page.getByText(/makes every shot a motion graphic/)).toBeVisible()
  await expect(async () => {
    await select.selectOption('graphics')
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 3_000 })
    await expect(select).toHaveValue('graphics', { timeout: 1_000 })
  }).toPass({ timeout: 30_000 })

  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Short pictures' })).toHaveValue('graphics')
})
