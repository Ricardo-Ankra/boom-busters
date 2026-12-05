import { expect, test, type Page } from '@playwright/test'
import { RECHECK_TITLE } from '../global-setup'
import { channelPath, signIn } from './fixtures'

/**
 * Script Studio's Recheck and fix (spec 3.4), against the seeded project whose
 * script waits at its gate.
 *
 * Like stretch-replan.spec, this runs without Inngest: a sent event never
 * runs, so the request is refused with the "Could not reach Inngest" copy and
 * clears the busy mark it set. The review loop itself is proven by the
 * `script-review` function's own tests. What is asserted here is what the
 * owner sees: the button, the refused send, the locked editor and Approve
 * while a recheck holds the script (set and cleared directly in the
 * database, as the function would), and the page picking up the clear.
 */

async function openStudio(page: Page): Promise<void> {
  await page.goto(channelPath('/projects'))
  await expect(async () => {
    await page
      .getByRole('listitem')
      .filter({ hasText: RECHECK_TITLE })
      .getByRole('link')
      .first()
      .click()
    await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 8_000 })
  }).toPass({ timeout: 30_000 })
}

/** Set or clear the busy mark on the project's script, as the review function does. */
async function setMark(mark: 'now' | 'clear'): Promise<void> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    if (mark === 'now') {
      await connection.sql`
        update scripts set review_started_at = now()
        where project_id = (select id from projects where title = ${RECHECK_TITLE})`
    } else {
      await connection.sql`
        update scripts set review_started_at = null
        where project_id = (select id from projects where title = ${RECHECK_TITLE})`
    }
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

test.describe.configure({ mode: 'serial' })

test.afterEach(async () => {
  await setMark('clear')
})

test('a refused send leaves the editor free and the button offered again', async ({ page }) => {
  await signIn(page)
  await openStudio(page)

  const recheck = page.getByRole('button', { name: 'Recheck and fix' })
  await expect(recheck).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled()

  await recheck.click()
  await expect(
    page.getByLabel('Notifications (F8)').getByText(/Could not reach Inngest to start the recheck/),
  ).toBeVisible()

  // The mark the action wrote was cleared again: the button is back and the
  // editor takes typing.
  await expect(page.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled()
  const editor = page.getByLabel('The audit narration')
  await expect(editor).toHaveAttribute('contenteditable', 'true')
  await editor.click()
  await page.keyboard.type(' Still typing.')
  await expect(editor).toContainText('Still typing.')
})

test('a running recheck locks the editor and Approve, and the page unlocks when it clears', async ({
  page,
}) => {
  await signIn(page)
  await setMark('now')
  await openStudio(page)

  await expect(page.getByRole('button', { name: 'Rechecking...' })).toBeDisabled()
  await expect(page.getByLabel('The audit narration')).toHaveAttribute('contenteditable', 'false')
  await expect(page.getByRole('button', { name: 'Approve' })).toBeDisabled()
  // Approve's reason, and the outline's note that reordering waits for the recheck.
  await expect(page.getByText('A recheck is running', { exact: true })).toBeVisible()
  const reorderNote = page.getByText(
    'A recheck is running: the chapters can be reordered again when it finishes.',
    { exact: true },
  )
  await expect(reorderNote).toBeVisible()

  // The function clears the mark when it ends; the page's poll sees it within
  // 5 s and refreshes, so both unlock without a manual reload.
  await setMark('clear')
  await expect(page.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled({
    timeout: 15_000,
  })
  await expect(page.getByLabel('The audit narration')).toHaveAttribute('contenteditable', 'true')
  await expect(page.getByRole('button', { name: 'Approve' })).toBeEnabled()
  await expect(page.getByText('A recheck is running', { exact: true })).toHaveCount(0)
  await expect(reorderNote).toHaveCount(0)
})

test('the header fits a phone while a recheck runs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page)
  await setMark('now')
  await openStudio(page)

  await expect(page.getByRole('button', { name: 'Rechecking...' })).toBeVisible()
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `script studio overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(1)
})
