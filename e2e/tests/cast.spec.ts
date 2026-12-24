import { expect, test, type Page } from '@playwright/test'
import { VISUAL_PLAN_TITLE } from '../global-setup'
import { channelPath, signIn } from './fixtures'

/**
 * The Cast card (decision 253) on a project past the dossier: a person is
 * added, their identity string edited and saved, and the card survives a
 * reload. Both photo routes need R2, which mock storage does not have, so
 * uploading and fetching by address are covered by the action and component
 * suites; here their controls are present and the guidance is on screen.
 */

const NAME = `Emad Mostaque ${Date.now()}`

async function openProject(page: Page): Promise<void> {
  await page.goto(channelPath('/projects'))
  await expect(async () => {
    await page
      .getByRole('listitem')
      .filter({ hasText: VISUAL_PLAN_TITLE })
      .getByRole('link')
      .first()
      .click()
    await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 8_000 })
  }).toPass({ timeout: 30_000 })
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
  await openProject(page)
})

test.describe('the cast', () => {
  // The default 30 s is less than the sign-in and openProject (up to 30 s on
  // its own) plus an add, a save, a reload and a removal on a cold dev
  // server: the removal ran out of time with the row already saved.
  test.setTimeout(90_000)

  test('shows the Cast and Sets cards on the Visuals stage only (decision 563)', async ({
    page,
  }) => {
    await expect(page.getByLabel('Cast', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('div[aria-label="Sets"]')).toBeVisible()

    const project = new URL(page.url()).pathname
    await page.goto(`${project}?stage=script`)
    await expect(page.locator('a[aria-current="page"]', { hasText: 'Script' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.getByLabel('Cast', { exact: true })).toHaveCount(0)
    await expect(page.locator('div[aria-label="Sets"]')).toHaveCount(0)
  })

  test('adds a person, saves an identity string by hand, and keeps it across a reload', async ({
    page,
  }) => {
    const card = page.getByLabel('Cast', { exact: true })
    await expect(card.getByText(/The real people this film shows\./)).toBeVisible()

    // An empty cast, or one with someone still unphotographed, opens straight
    // onto the rows and the add form; a fully photographed one needs Edit cast.
    const edit = card.getByRole('button', { name: 'Edit cast' })
    if (await edit.isVisible().catch(() => false)) await edit.click()

    await card.getByLabel('Full name').fill(NAME)
    await card.getByLabel('Role').fill('Founder and former CEO, Stability AI')
    await card.getByRole('button', { name: 'Add person' }).click()

    const row = card.getByRole('region', { name: NAME })
    await expect(row).toBeVisible({ timeout: 15_000 })
    await expect(row.getByRole('button', { name: 'Add photo' })).toBeVisible()
    await expect(row.getByLabel('Or paste an image address')).toBeVisible()
    await expect(row.getByRole('button', { name: 'Add from address' })).toBeVisible()
    await expect(row.getByText(/One clear front view is enough/)).toBeVisible()

    await row.getByLabel('Identity string').fill('oval face, short dark hair, close-cropped beard')
    await row.getByRole('button', { name: 'Save' }).click()
    // `.first()`: the toast body and its aria-live announcer both say it, and
    // under a full-suite load the assertion lands while both are mounted.
    await expect(page.getByText(`${NAME} saved`).first()).toBeVisible({ timeout: 15_000 })

    await page.reload()
    const again = page.getByLabel('Cast', { exact: true })
    const reopen = again.getByRole('button', { name: 'Edit cast' })
    if (await reopen.isVisible().catch(() => false)) await reopen.click()
    await expect(
      again.getByRole('region', { name: NAME }).getByLabel('Identity string'),
    ).toHaveValue('oval face, short dark hair, close-cropped beard')

    // Leave the seeded project as it was found.
    const remove = again.getByRole('region', { name: NAME })
    await remove.getByRole('button', { name: 'Remove person' }).click()
    await remove.getByRole('button', { name: `Remove ${NAME}` }).click()
    await expect(again.getByRole('region', { name: NAME })).toHaveCount(0, { timeout: 15_000 })
  })
})

/**
 * The invented cast: a channel whose bible says `castMode: 'invented'` shows
 * the Cast card for made-up characters. The suite blanks R2, so no portrait
 * can be stored: Maya has none and offers Generate portrait, and Sam's own
 * portrait is not made, which the add action reports and tolerates.
 *
 * The channel and project are this describe's own, removed afterwards.
 */
const INVENTED_SLUG = 'e2e-invented-cast'
let inventedProjectId = ''

async function removeInventedChannel(): Promise<void> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const slug = INVENTED_SLUG
    // Harmless safety net: with storage off no portrait is bought, so no row is expected.
    await connection.sql`delete from cost_ledger where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from cast_members where project_id in (select id from projects where channel_id in (select id from channels where slug = ${slug}))`
    await connection.sql`delete from projects where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from cases where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from vidiq_credits where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`update channels set current_bible_id = null where slug = ${slug}`
    await connection.sql`delete from channel_bibles where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from channels where slug = ${slug}`
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

async function seedInventedCast(): Promise<void> {
  await removeInventedChannel()
  const {
    createDb,
    createChannel,
    createCase,
    createProjectFromCase,
    setProjectStage,
    insertCastMember,
  } = await import('@boom-busters/db')
  const { DEFAULT_SETTINGS, EMPTY_BIBLE } = await import('@boom-busters/schemas')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const channel = await createChannel(connection.db, {
      name: 'Invented Cast Channel',
      handle: null,
      slug: INVENTED_SLUG,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, castMode: 'invented' },
    })
    const kase = await createCase(connection.db, {
      channelId: channel.id,
      title: 'Invented cast case (E2E)',
      category: 'psychology',
    })
    const project = await createProjectFromCase(connection.db, {
      caseId: kase.id,
      title: 'Invented cast film (E2E)',
    })
    inventedProjectId = project.id
    // The Cast card shows only on the Visuals stage (decision 563).
    await setProjectStage(connection.db, project.id, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    await insertCastMember(connection.db, {
      projectId: project.id,
      name: '[mock] Maya',
      role: 'a first-time investor',
      kind: 'invented',
      identityString: 'woman in her thirties, short black hair, green coat',
    })
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

test.describe('the invented cast', () => {
  test.setTimeout(120_000)

  test.beforeAll(async () => {
    await seedInventedCast()
  })

  test.afterAll(async () => {
    await removeInventedChannel()
  })

  test('shows the invented card, offers a portrait, and adds a character', async ({ page }) => {
    await page.goto(`/projects/${inventedProjectId}`)

    const card = page.getByLabel('Cast', { exact: true })
    await expect(card.getByText('Cast (invented for this film)')).toBeVisible({ timeout: 30_000 })

    const maya = card.getByRole('region', { name: '[mock] Maya' })
    await expect(maya).toBeVisible()
    await expect(maya.getByRole('button', { name: 'Generate portrait' })).toBeVisible()

    const form = card.getByRole('form', { name: 'Add a character' })
    await form.getByLabel('Name').fill('Sam')
    await form.getByLabel('Role').fill('the partner')
    await form.getByLabel('Look').fill('denim jacket')
    await form.getByRole('button', { name: 'Add a character' }).click()

    await expect(card.getByRole('region', { name: 'Sam' })).toBeVisible({ timeout: 30_000 })
  })
})
