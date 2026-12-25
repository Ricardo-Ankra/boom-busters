import { expect, test, type Page } from '@playwright/test'
import type { createDb } from '@boom-busters/db'
import { PUBLISH_PROJECT_TITLE } from '../global-setup'
import { channelPath, expectHitTargets, signIn } from './fixtures'

/**
 * The publish flow — the fifth gate (build spec sections 11.3 and 13),
 * driven from the Shorts screen's handover through metadata, the composed
 * description, the thumbnail precondition and a Short's schedule click, all
 * through visible labelled buttons. YouTube is never contacted: the schedule
 * action writes the record FIRST and only then asks the orchestrator, so
 * what this suite asserts after the click is the row's truth on reload.
 *
 * Runs in order within this file (workers: 1): the first test moves the
 * seeded project from `shorts` to `publish`, exactly as a human would.
 */

const READY_SHORT_TITLE = 'The auditors said yes for eighteen years (E2E)'

/** Words the seeded Short says. */
const SPOKEN_PHRASE = 'signed the accounts'

type ShortTitleState = {
  shortId: string
  /** The Short's publish record before the test, or null when there was none. */
  record: { metadata: Record<string, unknown> } | null
  /** The ids of the record's title candidates before the test. */
  candidateIds: string[]
}

async function withDb<T>(
  work: (sql: ReturnType<typeof createDb>['sql']) => Promise<T>,
): Promise<T> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    return await work(connection.sql)
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

/** What the seeded Short's publish record holds before a test saves a title on it. */
async function readShortTitleState(): Promise<ShortTitleState> {
  return withDb(async (sql) => {
    const [short] = await sql<{ id: string }[]>`
      select s.id from shorts s join projects p on p.id = s.project_id
      where s.title = ${READY_SHORT_TITLE} and p.title = ${PUBLISH_PROJECT_TITLE}`
    if (!short) throw new Error('the seeded Short is missing')
    const [record] = await sql<{ metadata: Record<string, unknown> }[]>`
      select metadata from publish_records
      where target_type = 'short' and target_id = ${short.id}`
    const candidates = await sql<{ id: string }[]>`
      select id from title_candidates
      where publish_record_id in (
        select id from publish_records where target_type = 'short' and target_id = ${short.id})`
    return {
      shortId: short.id,
      record: record ?? null,
      candidateIds: candidates.map((row) => row.id),
    }
  })
}

/** Put the record back as it was: its metadata (a title that was absent stays absent), or no record at all. */
async function restoreShortTitleState(saved: ShortTitleState): Promise<void> {
  await withDb(async (sql) => {
    if (saved.record === null) {
      await sql`delete from publish_records where target_type = 'short' and target_id = ${saved.shortId}`
    } else {
      await sql`
        update publish_records set metadata = ${JSON.stringify(saved.record.metadata)}::text::jsonb
        where target_type = 'short' and target_id = ${saved.shortId}`
      // "Generate 3 titles" adds candidate rows; take away the new ones.
      // (A record that did not exist is deleted above and its candidates go
      // with it: title_candidates.publish_record_id cascades.)
      await sql`
        delete from title_candidates
        where publish_record_id in (
          select id from publish_records where target_type = 'short' and target_id = ${saved.shortId})
          and id <> all(${saved.candidateIds}::text[])`
    }
  })
}

async function openProject(page: Page): Promise<void> {
  await page.goto(channelPath('/projects'))
  await expect(async () => {
    await page
      .getByRole('listitem')
      .filter({ hasText: PUBLISH_PROJECT_TITLE })
      .getByRole('link')
      .first()
      .click()
    await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 8_000 })
  }).toPass({ timeout: 30_000 })
}

// Dev-server reloads run 6-9 s each and several tests here reload inside a
// toPass loop; the default 30 s per-test budget is not enough headroom.
test.setTimeout(120_000)

test.beforeEach(async ({ page }) => {
  await signIn(page)
  await openProject(page)
})

test.describe('the publish flow', () => {
  test('the Shorts screen curates, then hands over with its own button', async ({ page }) => {
    // The cards, with the seeded curation on show.
    await expect(page.getByText('The auditors said yes for eighteen years (E2E)')).toBeVisible()
    await expect(page.getByText('Where the cash never was (E2E)')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Related video link set in Studio' }),
    ).toBeVisible()

    // The handover — a button, not a gate. Wait for the action's own toast
    // before reloading: a reload mid-POST would abort the stage change.
    await page.getByRole('button', { name: 'Continue to Publish' }).click()
    await expect(page.getByText(/on to the publish screen/i).first()).toBeVisible()

    // The action's router.refresh can lose a race with the dev server's
    // recompile of the publish screen (same trap as the preview spec).
    await expect(async () => {
      await page.reload()
      await expect(page.getByText(/going public is a manual step/i)).toBeVisible({
        timeout: 5_000,
      })
    }).toPass({ timeout: 30_000 })
  })

  test('the Publish screen: checklist, budget, one item per publishable thing', async ({
    page,
  }) => {
    // The private-until-audit checklist, ending in the Studio step.
    await expect(page.getByText(/going public is a manual step/i)).toBeVisible()
    await expect(page.getByText(/flip it to public in YouTube Studio/i)).toBeVisible()

    // The budget line.
    await expect(page.getByText(/of 6 upload starts used/i)).toBeVisible()

    // The items: the master, the schedulable Short, and the one that is not.
    await expect(page.getByText('Full video', { exact: true })).toBeVisible()
    await expect(page.getByText('This Short has no finished render yet.')).toBeVisible()

    await expectHitTargets(page)
  })

  test('a Short title options arrive as radios; picking one is saved explicitly', async ({
    page,
  }) => {
    const saved = await readShortTitleState()
    try {
      // The master is the default selection and has its own titles section: pick
      // the Short, whose editor keeps the radio options and the Save title button.
      await page.getByRole('button', { name: 'Edit metadata' }).first().click()
      await expect(page.getByRole('button', { name: 'Editing' })).toBeVisible()
      await expect(
        page.getByRole('heading', { name: `Excerpt short: ${READY_SHORT_TITLE}` }),
      ).toBeVisible()

      // Mock mode: one click, no confirm, no spend. The toast says the action
      // finished; the radios then arrive with the refresh (or our reload).
      await page.getByRole('button', { name: /generate 3 titles \(mock\)/i }).click()
      await expect(page.getByText(/titles generated/i).first()).toBeVisible()

      const option = page.getByRole('radio', { name: /\[mock\].*the whole story/i })
      await expect(async () => {
        await page.reload()
        await page.getByRole('button', { name: 'Edit metadata' }).first().click()
        await expect(option).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 30_000 })

      await option.check()
      await page.getByRole('button', { name: 'Save title' }).click()
      await expect(page.getByText(/title saved/i).first()).toBeVisible()

      // Persisted, not optimistic theatre.
      await expect(async () => {
        await page.reload()
        await page.getByRole('button', { name: 'Edit metadata' }).first().click()
        await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
          /\[mock\].*the whole story/,
          { timeout: 5_000 },
        )
      }).toPass({ timeout: 30_000 })
    } finally {
      await restoreShortTitleState(saved)
    }
  })

  test('writes the whole text on one press, around a phrase the owner can choose (decision 579)', async ({
    page,
  }) => {
    const saved = await readShortTitleState()
    const write = page.getByRole('button', { name: 'Write title, description and tags (mock)' })
    try {
      // The film is selected first; the Short has the same button.
      await expect(write).toBeVisible()
      await page.getByRole('button', { name: 'Edit metadata' }).first().click()
      await expect(
        page.getByRole('heading', { name: `Excerpt short: ${READY_SHORT_TITLE}` }),
      ).toBeVisible()
      await expect(write).toBeEnabled()
      await expect(page.getByText(/No search phrase yet/)).toBeVisible()

      await page.getByRole('button', { name: 'Choose a search phrase' }).click()
      const field = page.getByRole('textbox', { name: 'Another search phrase' })
      const measure = page.getByRole('button', { name: 'Measure and use it (mock)' })
      // A Short is never written around words it does not say.
      await field.fill('emad mostaque')
      await measure.click()
      await expect(page.getByText(/This Short never says "emad mostaque"/).first()).toBeVisible()
      await field.fill(SPOKEN_PHRASE)
      await measure.click()
      await expect(page.getByText('Search phrase chosen').first()).toBeVisible()
      await expect(async () => {
        await page.reload()
        await page.getByRole('button', { name: 'Edit metadata' }).first().click()
        await expect(page.getByText(SPOKEN_PHRASE, { exact: true })).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 30_000 })

      // No Inngest runs here, so the run cannot start: the screen says so and
      // gives the button back.
      await write.click()
      await expect(page.getByText(/The run could not be started/).first()).toBeVisible({
        timeout: 15_000,
      })
      await expect(write).toBeEnabled({ timeout: 15_000 })
    } finally {
      await restoreShortTitleState(saved)
      await withDb((sql) => sql`delete from vidiq_credits where purpose = 'search-phrase'`)
    }
  })

  test("a Short's tags: the tag check marks them, and Score tags reads them on a press (decision 564)", async ({
    page,
  }) => {
    const saved = await readShortTitleState()
    try {
      await page.getByRole('button', { name: 'Edit metadata' }).first().click()
      await expect(
        page.getByRole('heading', { name: `Excerpt short: ${READY_SHORT_TITLE}` }),
      ).toBeVisible()

      const tags = page.getByRole('textbox', { name: /Tags, comma-separated/ })
      await tags.fill('e2e tag one, e2e tag two')
      const check = page.getByRole('list', { name: 'Tag check' })
      await expect(check.getByRole('listitem').filter({ hasText: 'e2e tag one' })).toContainText(
        'not scored',
      )
      // Only saved tags are scored.
      const score = page.getByRole('button', { name: 'Score tags with VidIQ (mock)' })
      await expect(score).toBeDisabled()
      await page.getByRole('button', { name: 'Save draft' }).click()
      await expect(page.getByText(/draft saved/i).first()).toBeVisible()

      await expect(score).toBeEnabled({ timeout: 15_000 })
      await score.click()
      await expect(page.getByText(/tags scored/i).first()).toBeVisible()

      await expect(async () => {
        await page.reload()
        await page.getByRole('button', { name: 'Edit metadata' }).first().click()
        await expect(
          page
            .getByRole('list', { name: 'Tag check' })
            .getByRole('listitem')
            .filter({ hasText: 'e2e tag two' }),
        ).toContainText('VidIQ 68 · volume 66 · competition 30', { timeout: 5_000 })
      }).toPass({ timeout: 30_000 })
      await expect(page.getByText('Every saved tag is scored.')).toBeVisible()
    } finally {
      await restoreShortTitleState(saved)
      await withDb(
        (sql) =>
          sql`delete from vidiq_credits where purpose = 'tag-score' and args::text like '%e2e tag%'`,
      )
    }
  })

  test('the description preview composes hook, chapters, sources and disclaimer', async ({
    page,
  }) => {
    await expect(page.getByText(/description preview/i)).toBeVisible()
    const preview = page.locator('pre')
    await expect(preview).toContainText('Chapters:')
    await expect(preview).toContainText('0:00 The rise')
    await expect(preview).toContainText('Sources:')
    await expect(preview).toContainText('https://example.com/e2e-ft-report')
    await expect(preview).toContainText('not financial advice')
  })

  test('a master without a line-up is refused at the slot, in words', async ({ page }) => {
    // The master is the default selection; every offered slot is long-form.
    await page.getByRole('button', { name: 'Schedule here' }).first().click()
    await expect(page.getByText('Line up a title and a thumbnail first.').first()).toBeVisible()
  })

  test('scheduling a Short writes the record first — the slot survives reload', async ({
    page,
  }) => {
    // Select the schedulable Short: the master is the default selection, so
    // the first "Edit metadata" button belongs to the first Short card.
    await page.getByRole('button', { name: 'Edit metadata' }).first().click()
    await expect(page.getByRole('button', { name: 'Editing' })).toBeVisible()
    await expect(
      page.getByRole('heading', { name: `Excerpt short: ${READY_SHORT_TITLE}` }),
    ).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
      READY_SHORT_TITLE,
    )

    // Its slots are the Short ones; the long-form cells say why they refuse.
    await expect(page.getByText('Wrong format for this slot').first()).toBeVisible()

    // Decision 575: a Short never goes out with the film's description.
    await page.getByRole('button', { name: 'Schedule here' }).first().click()
    await expect(page.getByText(/no description of its own yet/).nth(1)).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('textbox', { name: /^Description/ }).fill('The auditors never asked.')
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect(page.getByText(/draft saved/i).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeHidden({ timeout: 15_000 })

    await page.getByRole('button', { name: 'Schedule here' }).first().click()

    // Wait for the action to answer — a reload mid-POST aborts it. Either
    // toast is fine: the row is written BEFORE the orchestrator is asked,
    // so "could not reach Inngest" still means the slot was saved.
    await expect(page.getByText(/the upload starts now|that did not work/i).first()).toBeVisible({
      timeout: 15_000,
    })

    // The record-first proof: after a reload the card carries its moment.
    await expect(async () => {
      await page.reload()
      await expect(page.getByText(/goes public/i).first()).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 30_000 })
  })

  test('a scheduled item can be moved to a different slot, and the move survives reload', async ({
    page,
  }) => {
    // The runner never runs here (no Inngest Dev Server), so the previous
    // test's record parked at draft-with-slot. Promote it to what the runner
    // would have left — scheduled, with a video id — the only state the
    // Move buttons appear for.
    await markShortScheduled()
    await page.reload()

    const moment = page.getByText(/goes public/i).first()
    await expect(moment).toBeVisible()
    const before = await moment.textContent()

    // Arm the scheduled item, then press an empty slot of its format. Its
    // own slot shows the title and offers nothing — nowhere to move to.
    await page.getByRole('button', { name: 'Move the slot or edit the text' }).click()
    await page.getByRole('button', { name: 'Move here' }).first().click()
    await expect(page.getByText(/it goes public at the new time/i).first()).toBeVisible({
      timeout: 15_000,
    })

    // Persisted, not optimistic theatre: the new moment survives a reload
    // and the item still wears its Scheduled chip.
    await expect(async () => {
      await page.reload()
      const after = await page
        .getByText(/goes public/i)
        .first()
        .textContent({ timeout: 5_000 })
      expect(after).not.toBe(before)
      await expect(page.getByText('Scheduled', { exact: true }).first()).toBeVisible()
    }).toPass({ timeout: 30_000 })
  })

  test('Update on YouTube shows both texts, then replaces the one there (decision 575)', async ({
    page,
  }) => {
    // The Short is on YouTube as far as the record says; mock mode contacts nobody.
    await page.getByRole('button', { name: 'Move the slot or edit the text' }).click()
    await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeDisabled()
    const field = page.getByRole('textbox', { name: /^Description/ })
    await field.fill('Nobody asked where the cash sat.')
    const update = page.getByRole('button', { name: 'Update on YouTube (mock)' })
    await expect(update).toBeDisabled()
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect(update).toBeEnabled({ timeout: 15_000 })

    await update.click()
    const now = page.getByRole('region', { name: 'On YouTube now' })
    await expect(now).toContainText('The auditors never asked.', { timeout: 15_000 })
    await expect(page.getByRole('region', { name: 'From the app' })).toContainText(
      'Nobody asked where the cash sat.',
    )
    await expectHitTargets(page)
    await page.getByRole('button', { name: 'Replace the text on YouTube' }).click()
    await expect(page.getByText('Text updated on YouTube').first()).toBeVisible({ timeout: 15_000 })
    await expect(now).toBeHidden()

    // A second look finds nothing left to send.
    await expect(update).toBeEnabled({ timeout: 15_000 })
    await update.click()
    await expect(page.getByText('YouTube already has this text.')).toBeVisible({ timeout: 15_000 })
  })

  // Last in the file on purpose: after this the project has left the
  // pipeline, and every test above needs it parked at publish.
  test('the pipeline ends on a button: Mark project as Done (decision 226)', async ({ page }) => {
    await page.getByRole('button', { name: 'Mark project as Done' }).click()
    await page.getByRole('button', { name: 'Mark it Done' }).click()
    await expect(page.getByText(/marked as done/i).first()).toBeVisible({ timeout: 15_000 })

    // The stage change survives a reload, and the header stops promising
    // motion that is never coming.
    await expect(async () => {
      await page.reload()
      await expect(page.getByText(/every screen stays reachable from the rail/i)).toBeVisible({
        timeout: 5_000,
      })
    }).toPass({ timeout: 30_000 })
  })
})

/**
 * Flip the Short the schedule test parked at draft-with-slot to the state a
 * completed upload leaves behind. Direct DB, same pattern as
 * `touchQueuedProject`: `scheduled` is unreachable through the UI without a
 * live orchestrator, and moving a slot is exactly the feature that only
 * exists for that state.
 */
async function markShortScheduled(): Promise<void> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')

  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    await connection.sql`
      update publish_records
      set status = 'scheduled', youtube_video_id = 'mock-e2e-moved'
      where status = 'draft' and publish_at is not null`
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}
