import { expect, type Locator, type Page } from '@playwright/test'
import type * as DbModule from '@boom-busters/db'
import type { createDb } from '@boom-busters/db'
import { channelPath, expectHitTargets } from './fixtures'

/** The Publish screen's parts, by the names a person reads (design 2026-12-26). */

export const videos = (page: Page): Locator => page.getByRole('region', { name: 'Videos' })
export const row = (page: Page, text: string | RegExp): Locator =>
  videos(page).getByRole('listitem').filter({ hasText: text })
/** The bar under the open video: one sentence and the one main button. */
export const bar = (page: Page): Locator => page.getByRole('region', { name: 'Next step' })
export const part = (page: Page, name: string): Locator =>
  page.getByRole('region', { name, exact: true })

export async function openProject(page: Page, title: string): Promise<void> {
  await page.goto(channelPath('/projects'))
  await expect(async () => {
    await page.getByRole('listitem').filter({ hasText: title }).getByRole('link').first().click()
    await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 8_000 })
  }).toPass({ timeout: 60_000 })
}

/** Presses a video in the list until it is the open one: a press before hydration is lost. */
export async function openVideo(page: Page, text: string | RegExp): Promise<void> {
  const button = row(page, text).getByRole('button')
  await expect(async () => {
    await button.click({ timeout: 5_000 })
    await expect(button).toHaveAttribute('aria-current', 'true', { timeout: 2_000 })
  }).toPass({ timeout: 60_000 })
}

export async function openStep(
  page: Page,
  name: 'Text' | 'Thumbnails' | 'Schedule',
): Promise<void> {
  const button = page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name })
  await expect(async () => {
    await button.click({ timeout: 5_000 })
    await expect(button).toHaveAttribute('aria-current', 'step', { timeout: 2_000 })
  }).toPass({ timeout: 60_000 })
}

/** Opens a folded part when it is closed. */
export async function unfold(scope: Page | Locator, label: string | RegExp): Promise<void> {
  const summary = scope.locator('summary').filter({ hasText: label })
  await expect(async () => {
    const open = await summary.evaluate((el) => (el.parentElement as HTMLDetailsElement).open)
    if (!open) await summary.click()
    expect(await summary.evaluate((el) => (el.parentElement as HTMLDetailsElement).open)).toBe(true)
  }).toPass({ timeout: 30_000 })
}

/** A press that asks first: the button, then the answer in the bar. */
export async function pressAndConfirm(page: Page, button: Locator, confirm: string): Promise<void> {
  await button.click()
  await expect(bar(page).getByText(/^Mock mode: nothing is spent or sent\./)).toBeVisible()
  await bar(page).getByRole('button', { name: confirm, exact: true }).click()
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `the page scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1)
}

/** What is on screen now: every control 40 px tall, and nothing wider than the screen, on a phone too. */
export async function expectFits(page: Page): Promise<void> {
  await expectHitTargets(page)
  await expectNoSidewaysScroll(page)
  const before = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  try {
    await expectHitTargets(page)
    await expectNoSidewaysScroll(page)
    // The list stands above the video there; the bar is at the bottom of the
    // window from the moment the video is in view.
    await page.locator('#open-video').evaluate((heading) => heading.scrollIntoView())
    await expect(bar(page)).toBeInViewport()
    // Only the console's own area scrolls. When the document can scroll too, a
    // jump to a part of the page slides the whole console up.
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
    ).toBeLessThanOrEqual(1)
    // While the video goes on below it, the bar stands on the navigation: a
    // strip of the page showing between the two reads as a second row.
    const gap = await bar(page).evaluate((section) => {
      const nav = Array.from(document.querySelectorAll('nav[aria-label="Primary"]')).find(
        (one) => one.getBoundingClientRect().height > 0,
      )!
      const top = nav.getBoundingClientRect().top
      const goesOn = section.parentElement!.getBoundingClientRect().bottom > top
      return goesOn ? Math.abs(top - section.getBoundingClientRect().bottom) : 0
    })
    expect(gap).toBeLessThanOrEqual(2)
  } finally {
    if (before) await page.setViewportSize(before)
  }
}

export async function withDb<T>(
  work: (connection: ReturnType<typeof createDb>, db: typeof DbModule) => Promise<T>,
): Promise<T> {
  const db = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = db.createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    return await work(connection, db)
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}
