import { expect, test, type Page } from '@playwright/test'
import { VISUAL_PLAN_TITLE } from '../global-setup'
import { channelPath, signIn } from './fixtures'

/**
 * A set's occupants (decision 549): the people who belong to one room, typed
 * on the Set card and shown in a still with the "Occupants in shot" toggle.
 *
 * The occupied view (the generated plate of the room with its people) is not
 * attempted here: e2e runs without storage (R2 is blanked on purpose), so a
 * generated or uploaded plate cannot be stored. That path is covered by the
 * set-card and occupants-row component tests and the live occupants test.
 */

const OCCUPANTS = 'the father: 50s, grey beard, cardigan\nthe mother: 40s, dark hair, apron'

async function openPlan(page: Page): Promise<void> {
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

/** Types the occupants into the seeded set and saves them, when they are not saved already. */
async function saveOccupants(page: Page): Promise<void> {
  const card = page.locator('div[aria-label="Sets"]')
  await card.getByRole('button', { name: 'Edit sets' }).click({ timeout: 30_000 })
  const set = card.getByRole('region', { name: 'Venture Capital Boardroom' })
  const field = set.getByLabel('Occupants', { exact: true })
  // A fill straight after a reload can join old text; retry until it holds.
  await expect(async () => {
    await field.fill(OCCUPANTS)
    await expect(field).toHaveValue(OCCUPANTS, { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  const save = set.getByRole('button', { name: 'Save occupants' })
  if (await save.isEnabled()) {
    await save.click()
    await expect(page.getByText('Occupants saved', { exact: true }).first()).toBeVisible()
  }
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
  await openPlan(page)
})

test.describe('set occupants (decision 549)', () => {
  // This spec can be the first to hit each page on a fresh dev server, which
  // compiles for several seconds per page; the default 30 s is too tight.
  test.setTimeout(90_000)

  test('two occupants save on the set and survive a reload', async ({ page }) => {
    await saveOccupants(page)

    await page.reload()
    const card = page.locator('div[aria-label="Sets"]')
    await card.getByRole('button', { name: 'Edit sets' }).click({ timeout: 30_000 })
    await expect(
      card
        .getByRole('region', { name: 'Venture Capital Boardroom' })
        .getByLabel('Occupants', { exact: true }),
    ).toHaveValue(OCCUPANTS)
  })

  test('a still in that set can show the occupants, and the choice persists', async ({ page }) => {
    // Saves the occupants itself, so the test also passes when run alone.
    await saveOccupants(page)

    const still = page.locator('[id^="slot-"]').first()
    const toggle = still.getByRole('button', { name: 'Occupants in shot' })
    await expect(toggle).toBeVisible({ timeout: 30_000 })
    // A retry starts from the flag the first attempt left, so turn it off
    // first when it is on, then press it on.
    if ((await toggle.getAttribute('aria-pressed')) === 'true') {
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 })
    }
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })

    await page.reload()
    await expect(
      page.locator('[id^="slot-"]').first().getByRole('button', { name: 'Occupants in shot' }),
    ).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
  })
})
