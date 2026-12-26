import { expect, test } from '@playwright/test'
import { channelPath, signIn } from './fixtures'

test.describe('authentication', () => {
  test('an unauthenticated visitor is redirected to sign in', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/\/signin/)
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  })

  test('every console route is protected, not just the dashboard', async ({ page }) => {
    for (const path of ['/projects', '/cases', '/calendar', '/costs', '/settings'].flatMap((p) => [
      p,
      channelPath(p),
    ])) {
      await page.goto(path)
      await expect(page, `${path} should be protected`).toHaveURL(/\/signin/)
    }
  })

  test('the privacy policy is public — Google reads it without a session', async ({ page }) => {
    // The OAuth consent screen cannot leave Testing mode without a live
    // privacy-policy URL (decision 229); a redirect to /signin here would
    // put the 7-day refresh-token expiry back.
    await page.goto('/privacy')
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(page.getByRole('heading', { name: /privacy policy/i })).toBeVisible()
  })

  test('the intended destination survives the sign-in round trip', async ({ page }) => {
    // The first visit to Settings in the whole suite, so the dev server compiles
    // it here: 20 s on two cores with a cold cache, which is what CI has. The
    // address only changes once the page is ready.
    test.slow()
    await page.goto(channelPath('/settings'))
    await expect(page).toHaveURL(/callbackUrl=%2Fc%2Fboom-busters%2Fsettings/)

    await page.getByRole('button', { name: 'Sign in as owner (mock mode)' }).click()
    await page.waitForURL((url) => url.pathname === channelPath('/settings'))
  })

  test('signing in reaches the console, and signing out returns to sign in', async ({ page }) => {
    await signIn(page)
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible()

    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page).toHaveURL(/\/signin/)

    // The session is really gone, not just the page.
    await page.goto('/settings')
    await expect(page).toHaveURL(/\/signin/)
  })

  test('a signed-in visitor is bounced off the sign-in page', async ({ page }) => {
    await signIn(page)
    await page.goto('/signin')
    await expect(page).toHaveURL(/\/c\/boom-busters$/)
  })
})
