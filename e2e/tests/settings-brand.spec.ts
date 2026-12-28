import { expect, test } from '@playwright/test'
import { channelPath, signIn } from './fixtures'

/**
 * Chapter marking (decision 457): the Brand Kit tab offers cards, title or
 * none as a labelled select, and the choice survives a reload. The test puts
 * the setting back to `cards` at the end.
 */

test('the Brand Kit tab offers Chapter marking as a labelled select and keeps the choice', async ({
  page,
}) => {
  await signIn(page)
  await page.goto(channelPath('/settings?tab=brand-kit'))

  const select = page.getByLabel('Chapter marking')
  await expect(select).toBeVisible()
  await expect(select).toHaveValue('cards')
  await select.selectOption('none')
  await expect(page.getByText('Saved').first()).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Chapter marking')).toHaveValue('none')

  await page.getByLabel('Chapter marking').selectOption('cards')
  await expect(page.getByText('Saved').first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Chapter marking')).toHaveValue('cards')
})

/** The numbered picture card (decision 572); put back to `full` at the end. */
test('the Brand Kit tab offers the numbered picture card and keeps the choice', async ({
  page,
}) => {
  await signIn(page)
  await page.goto(channelPath('/settings?tab=brand-kit'))

  await expect(page.getByLabel('Chapter card')).toHaveValue('full')
  await page.getByLabel('Chapter card').selectOption('picture')
  await expect(page.getByText('Saved').first()).toBeVisible()
  await expect(
    page.getByText("Chapter card · number, title and a picture from each film's chapter"),
  ).toBeVisible()
  if (process.env['E2E_SHOTS']) {
    await page.screenshot({ path: `${process.env['E2E_SHOTS']}/chapter-card.png`, fullPage: true })
  }

  await page.reload()
  await expect(page.getByLabel('Chapter card')).toHaveValue('picture')
  await page.getByLabel('Chapter card').selectOption('full')
  await expect(page.getByText('Saved').first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Chapter card')).toHaveValue('full')
})

/** The numbered seal card (decision 587); put back to `full` at the end. */
test('the Brand Kit tab offers the numbered seal card, plays it and keeps the choice', async ({
  page,
}) => {
  await signIn(page)
  await page.goto(channelPath('/settings?tab=brand-kit'))

  await expect(page.getByLabel('Chapter card')).toHaveValue('full')
  await page.getByLabel('Chapter card').selectOption('seal')
  await expect(page.getByText('Saved').first()).toBeVisible()
  await expect(
    page.getByText('Chapter card · number in a banknote seal, and the title'),
  ).toBeVisible()
  if (process.env['E2E_SHOTS']) {
    await page.getByRole('button', { name: 'Portrait 9:16' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${process.env['E2E_SHOTS']}/seal-card.png`, fullPage: true })
  }

  await page.reload()
  await expect(page.getByLabel('Chapter card')).toHaveValue('seal')
  await page.getByLabel('Chapter card').selectOption('full')
  await expect(page.getByText('Saved').first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Chapter card')).toHaveValue('full')
})

/**
 * The font picker (decision 493): every Google font, browsable and
 * searchable from a Change font button, not only the names matching what is
 * already in a field. Set E2E_SHOTS to a folder to keep screenshots of it.
 */
test('the Typography card picks any Google font from a searchable list', async ({ page }) => {
  const shots = process.env['E2E_SHOTS']
  await signIn(page)
  await page.goto(channelPath('/settings?tab=brand-kit'))

  await expect(page.getByTestId('font-heading')).toHaveText('Inter')
  await page.getByRole('button', { name: 'Change Headings font' }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose the Headings font' })
  await expect(dialog.getByText(/Google fonts, A to Z/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Use / })).toHaveCount(60)
  if (shots) {
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${shots}/picker-open.png` })
  }

  await dialog.getByLabel('Search Google Fonts').fill('playfair')
  if (shots) {
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${shots}/picker-search.png` })
  }
  await dialog.getByRole('button', { name: 'Use Playfair Display', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Saved').first()).toBeVisible()

  await page.reload()
  await expect(page.getByTestId('font-heading')).toHaveText('Playfair Display')
  if (shots) {
    await page.waitForTimeout(1500)
    await page.getByTestId('font-heading').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${shots}/card-after.png` })
  }

  // Put the fixture back.
  await page.getByRole('button', { name: 'Change Headings font' }).click()
  await page.getByLabel('Search Google Fonts').fill('inter')
  await page.getByRole('button', { name: 'Use Inter', exact: true }).click()
  await expect(page.getByText('Saved').first()).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('font-heading')).toHaveText('Inter')
})
