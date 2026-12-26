import { expect, test, type Page } from '@playwright/test'
import { PUBLISH_PROJECT_TITLE } from '../global-setup'
import { expectHitTargets, signIn } from './fixtures'
import {
  bar,
  expectFits,
  openProject,
  openStep,
  openVideo,
  part,
  pressAndConfirm,
  row,
  unfold,
  videos,
  withDb,
} from './publish-helpers'

/**
 * The publish flow, the fifth gate (build spec sections 11.3 and 13), driven
 * from the Shorts screen's handover through a Short's text, its schedule and
 * what matters once it is on YouTube, all through visible labelled buttons.
 * YouTube is never contacted: the schedule action writes the record FIRST and
 * only then asks the orchestrator, so what this suite asserts after the press
 * is the row's truth on reload. The film's own way there is in
 * `thumbnail-set.spec.ts`.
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

/** What the seeded Short's publish record holds before a test saves a title on it. */
async function readShortTitleState(): Promise<ShortTitleState> {
  return withDb(async ({ sql }) => {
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
  await withDb(async ({ sql }) => {
    if (saved.record === null) {
      await sql`delete from publish_records where target_type = 'short' and target_id = ${saved.shortId}`
    } else {
      await sql`
        update publish_records set metadata = ${JSON.stringify(saved.record.metadata)}::text::jsonb
        where target_type = 'short' and target_id = ${saved.shortId}`
      // "Suggest 3 titles" adds candidate rows; take away the new ones.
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

const UNRENDERED_SHORT_TITLE = 'Where the cash never was (E2E)'

/** The seeded Short, whatever title it goes out with: it stands under the film. */
const READY_SHORT = /auditors said yes for eighteen years|\[mock\]/

// Dev-server reloads run 6-9 s each and several tests here reload inside a
// toPass loop; the default 30 s per-test budget is not enough headroom.
test.setTimeout(150_000)

test.beforeEach(async ({ page }) => {
  await signIn(page)
  await openProject(page, PUBLISH_PROJECT_TITLE)
})

/** Reload and open the Short again, so what follows reads the stored row. */
async function reloadShort(page: Page): Promise<void> {
  await page.reload()
  await openVideo(page, READY_SHORT)
}

test.describe('the publish flow', () => {
  test('the Shorts screen curates, then hands over with its own button', async ({ page }) => {
    // The cards, with the seeded curation on show.
    await expect(page.getByText(READY_SHORT_TITLE)).toBeVisible()
    await expect(page.getByText(UNRENDERED_SHORT_TITLE)).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Related video link set in Studio' }),
    ).toBeVisible()

    // The handover: a button, not a gate. Wait for the action's own toast
    // before reloading: a reload mid-POST would abort the stage change.
    await page.getByRole('button', { name: 'Continue to Publish' }).click()
    await expect(page.getByText(/on to the publish screen/i).first()).toBeVisible()

    // The action's router.refresh can lose a race with the dev server's
    // recompile of the publish screen (same trap as the preview spec).
    await expect(async () => {
      await page.reload()
      await expect(videos(page)).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 30_000 })
  })

  test('the list says where every video stands, and the open one is reached in steps', async ({
    page,
  }) => {
    // Private until the audit: one line, and what to do about it inside it.
    const line = 'Uploads stay private for now. You make each one public in YouTube Studio.'
    await expect(page.getByText(line)).toBeVisible()
    await unfold(page, line)
    await expect(page.getByText('At its time, make it public in YouTube Studio.')).toBeVisible()

    // The budget line, and one row per video.
    await expect(videos(page).getByText(/of 6 uploads used today/)).toBeVisible()
    await expect(videos(page).getByRole('listitem')).toHaveCount(3)
    await expect(row(page, 'Full video')).toContainText('Needs its text')
    await expect(row(page, READY_SHORT)).toContainText('Needs its text')
    await expect(row(page, UNRENDERED_SHORT_TITLE)).toContainText('Not rendered yet')

    // The film is open first. Every step of every kind of video fits.
    await expect(row(page, 'Full video').getByRole('button')).toHaveAttribute(
      'aria-current',
      'true',
    )
    for (const step of ['Text', 'Thumbnails', 'Schedule'] as const) {
      await openStep(page, step)
      await expectFits(page)
    }
    // A Short has no Thumbnails step. One without a render is sent to where renders are made.
    await openVideo(page, UNRENDERED_SHORT_TITLE)
    await expect(page.getByRole('navigation', { name: 'Steps' }).getByRole('button')).toHaveCount(2)
    await openStep(page, 'Schedule')
    await expect(bar(page).getByText(/^Missing: a finished render/)).toBeVisible()
    await expect(bar(page).getByRole('link', { name: 'Go to the Shorts step' })).toBeVisible()
    await expectFits(page)
  })

  test("a Short's titles are suggested on a confirmed press, and the chosen one is kept", async ({
    page,
  }) => {
    const saved = await readShortTitleState()
    try {
      await openVideo(page, READY_SHORT)
      await unfold(page, 'Write one part yourself')
      await pressAndConfirm(
        page,
        page.getByRole('button', { name: 'Suggest 3 titles' }),
        'Suggest them',
      )
      await expect(page.getByText('Titles suggested').first()).toBeVisible({ timeout: 15_000 })

      const use = part(page, 'Titles').getByRole('button', {
        name: /^Use \[mock\].*the whole story/i,
      })
      await expect(async () => {
        await reloadShort(page)
        await expect(use).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      await use.click()
      await expect(page.getByText('Title chosen').first()).toBeVisible({ timeout: 15_000 })

      // Persisted, not optimistic theatre: the list calls the video by it.
      await expect(async () => {
        await reloadShort(page)
        await expect(row(page, /\[mock\].*the whole story/i)).toBeVisible({ timeout: 5_000 })
        await expect(
          part(page, 'Titles').getByRole('button', { name: /^In use: \[mock\].*the whole story/i }),
        ).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })
      await expectFits(page)
    } finally {
      await restoreShortTitleState(saved)
    }
  })

  test('writes the whole text on one press, around a phrase the owner can choose (decision 579)', async ({
    page,
  }) => {
    const saved = await readShortTitleState()
    const write = bar(page).getByRole('button', { name: 'Write title, description and tags' })
    try {
      // The film is open first; the Short has the same button.
      await expect(write).toBeVisible()
      await openVideo(page, READY_SHORT)
      await expect(write).toBeEnabled()
      await expect(page.getByText(/None yet\. Writing the text finds one/)).toBeVisible()

      await page.getByRole('button', { name: 'Choose one' }).click()
      const field = page.getByRole('textbox', { name: 'Another search phrase' })
      const measure = page.getByRole('button', { name: 'Measure and use it' })
      // A Short is never written around words it does not say.
      await field.fill('emad mostaque')
      await pressAndConfirm(page, measure, 'Measure it')
      await expect(bar(page).getByText(/This Short never says "emad mostaque"/)).toBeVisible({
        timeout: 15_000,
      })
      await field.fill(SPOKEN_PHRASE)
      await pressAndConfirm(page, measure, 'Measure it')
      await expect(page.getByText('Search phrase chosen').first()).toBeVisible({ timeout: 15_000 })
      await expect(async () => {
        await reloadShort(page)
        await expect(
          part(page, 'Search phrase').getByText(SPOKEN_PHRASE, { exact: true }),
        ).toBeVisible({ timeout: 5_000 })
      }).toPass({ timeout: 60_000 })

      // No Inngest runs here, so the run cannot start: the screen says so and
      // gives the button back.
      await pressAndConfirm(page, write, 'Write it')
      await expect(page.getByText(/The run could not be started/).first()).toBeVisible({
        timeout: 15_000,
      })
      await expect(write).toBeEnabled({ timeout: 15_000 })
    } finally {
      await restoreShortTitleState(saved)
      await withDb(({ sql }) => sql`delete from vidiq_credits where purpose = 'search-phrase'`)
    }
  })

  test("a Short's tags: the tag check marks them, and they are scored on a press (decision 564)", async ({
    page,
  }) => {
    const saved = await readShortTitleState()
    try {
      await openVideo(page, READY_SHORT)
      // Nothing is written yet, so the description opens the fields.
      await unfold(page, 'Write one part yourself')
      await page.getByRole('button', { name: 'Write the description yourself' }).click()
      await page.getByRole('button', { name: 'Edit the tags' }).click()
      await page.getByRole('textbox', { name: /^Tags, a comma/ }).fill('e2e tag one, e2e tag two')
      const check = page.getByRole('list', { name: 'Tag check' })
      await expect(check.getByRole('listitem').filter({ hasText: 'e2e tag one' })).toContainText(
        'not scored',
      )
      // Only saved tags are scored.
      await unfold(page, 'Write one part again')
      const score = page.getByRole('button', { name: 'Score 2 tags' })
      await expect(score).toHaveCount(0)
      await bar(page).getByRole('button', { name: 'Save the text' }).click()
      await expect(page.getByText('Text saved').first()).toBeVisible({ timeout: 15_000 })

      await expect(score).toBeEnabled({ timeout: 15_000 })
      await pressAndConfirm(page, score, 'Score them')
      await expect(page.getByText('Tags scored').first()).toBeVisible({ timeout: 15_000 })

      await expect(async () => {
        await reloadShort(page)
        await page.getByRole('button', { name: 'Edit the tags' }).click()
        await expect(check.getByRole('listitem').filter({ hasText: 'e2e tag two' })).toContainText(
          'VidIQ 68 · volume 66 · competition 30',
          { timeout: 5_000 },
        )
      }).toPass({ timeout: 60_000 })
      // Every saved tag is scored: nothing is left to press.
      await unfold(page, 'Write one part again')
      await expect(page.getByRole('button', { name: /^Score \d+ tags?$/ })).toHaveCount(0)
      await expectFits(page)
    } finally {
      await restoreShortTitleState(saved)
      await withDb(
        ({ sql }) =>
          sql`delete from vidiq_credits where purpose = 'tag-score' and args::text like '%e2e tag%'`,
      )
    }
  })

  test("the film's description as YouTube gets it: opening, chapters, sources and disclaimer", async ({
    page,
  }) => {
    await openStep(page, 'Text')
    await unfold(page, 'Write one part yourself')
    await page.getByRole('button', { name: 'Write the description yourself' }).click()
    await page.getByRole('textbox', { name: 'Description' }).fill('An opening typed here (E2E).')
    await unfold(page, 'See it as YouTube gets it')
    const whole = page.getByLabel('The description as YouTube gets it')
    await expect(whole).toContainText('An opening typed here (E2E).')
    await expect(whole).toContainText('Chapters:')
    await expect(whole).toContainText('0:00 The rise')
    await expect(whole).toContainText('Sources:')
    await expect(whole).toContainText('https://example.com/e2e-ft-report')
    await expect(whole).toContainText('not financial advice')

    // Typed and not saved: the list and the bar say so, and Undo forgets it.
    await expect(row(page, 'Full video')).toContainText('Unsaved text')
    await bar(page).getByRole('button', { name: 'Undo my changes' }).click()
    await expect(row(page, 'Full video')).not.toContainText('Unsaved text')
  })

  test('a film with no title and no picture cannot be scheduled, and the bar says why', async ({
    page,
  }) => {
    await openStep(page, 'Schedule')
    await expect(
      bar(page).getByText('Missing: a title and a finished picture for the title on the video.'),
    ).toBeVisible()
    await expect(bar(page).getByRole('button', { name: 'Schedule' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Publish now' })).toBeDisabled()
    await bar(page).getByRole('button', { name: 'Go to Text' }).click()
    await expect(part(page, 'Text')).toBeVisible()
  })

  test('a Short goes from nothing to scheduled, and the time survives a reload', async ({
    page,
  }) => {
    await openVideo(page, READY_SHORT)
    await expect(page.getByRole('heading', { name: 'Nothing written yet' })).toBeVisible()

    // Decision 575: a Short never goes out with the film's description.
    await openStep(page, 'Schedule')
    await expect(bar(page).getByText('Missing: a description of its own.')).toBeVisible()
    await expect(bar(page).getByRole('button', { name: 'Schedule' })).toBeDisabled()
    await bar(page).getByRole('button', { name: 'Go to Text' }).click()

    await unfold(page, 'Write one part yourself')
    await page.getByRole('textbox', { name: 'Your own title' }).fill(READY_SHORT_TITLE)
    await page.getByRole('button', { name: 'Add it' }).click()
    await expect(
      part(page, 'Titles').getByRole('button', { name: `In use: ${READY_SHORT_TITLE}` }),
    ).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: 'Edit the description' }).click()
    await page.getByRole('textbox', { name: 'Description' }).fill('The auditors never asked.')
    await bar(page).getByRole('button', { name: 'Save the text' }).click()
    await expect(bar(page).getByText('The text is ready.')).toBeVisible({ timeout: 15_000 })
    await bar(page).getByRole('button', { name: 'Next: Schedule' }).click()

    // Only the Shorts' own times are offered. A press picks; the bar schedules.
    const schedule = part(page, 'Schedule')
    await expect(bar(page).getByText('Pick a time above.')).toBeVisible()
    await freeTimes(page).first().click()
    await expect(bar(page).getByText(/^Going out/)).toBeVisible()
    await expect(schedule.locator('button[aria-pressed="true"]')).toHaveCount(1)
    await expectFits(page)
    await pressAndConfirm(
      page,
      bar(page).getByRole('button', { name: 'Schedule', exact: true }),
      'Schedule it',
    )

    // Wait for the action to answer: a reload mid-POST aborts it. Either
    // answer is fine: the row is written BEFORE the orchestrator is asked,
    // so "could not reach Inngest" still means the time was saved.
    await expect(
      page.getByText(/^Scheduled$|that did not work|could not reach/i).first(),
    ).toBeVisible({ timeout: 15_000 })

    // The record-first proof: after a reload the Schedule step carries its moment.
    await expect(async () => {
      await reloadShort(page)
      await expect(
        page
          .getByRole('navigation', { name: 'Steps' })
          .getByRole('button', { name: /Schedule/ })
          .locator('time'),
      ).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
  })

  test('on a phone, the scheduled Short moves to another time, and the move survives a reload', async ({
    page,
  }) => {
    // The runner never runs here (no Inngest Dev Server), so the previous
    // test's record parked at draft with a time. Promote it to what the runner
    // would have left: scheduled, with a video id, the only state Move is for.
    await markShortScheduled()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await openVideo(page, READY_SHORT)
    const moment = row(page, READY_SHORT).locator('time')
    await expect(row(page, READY_SHORT)).toContainText('Goes out')
    const before = await moment.getAttribute('datetime')
    await expectFits(page)

    await part(page, 'On YouTube').getByRole('button', { name: 'Move', exact: true }).click()
    const times = part(page, 'Move to another time')
    // Its own time says so and cannot be pressed: nowhere to move to.
    await expect(times.getByRole('button', { name: /the time it has$/ })).toBeDisabled()
    await freeTimes(page, times).first().click()
    await expect(bar(page).getByText(/^New time:/)).toBeVisible()
    await expectFits(page)
    await pressAndConfirm(
      page,
      bar(page).getByRole('button', { name: 'Move', exact: true }),
      'Move it',
    )
    await expect(page.getByText('Time changed').first()).toBeVisible({ timeout: 15_000 })

    // Persisted, not optimistic theatre.
    await expect(async () => {
      await page.reload()
      await expect(row(page, READY_SHORT)).toContainText('Goes out', { timeout: 5_000 })
      expect(await moment.getAttribute('datetime')).not.toBe(before)
    }).toPass({ timeout: 60_000 })
  })

  test('Update on YouTube shows both texts, then replaces the one there (decision 575)', async ({
    page,
  }) => {
    // The Short is on YouTube as far as the record says; mock mode contacts nobody.
    await openVideo(page, READY_SHORT)
    // Its title is YouTube's now: nothing here can change it.
    await expect(page.getByRole('textbox', { name: 'Your own title' })).toHaveCount(0)
    await expect(part(page, 'Titles')).toHaveCount(0)
    await page.getByRole('button', { name: 'Edit the description' }).click()
    await page
      .getByRole('textbox', { name: 'Description' })
      .fill('Nobody asked where the cash sat.')
    const update = bar(page).getByRole('button', { name: 'Update on YouTube' })
    await expect(update).toHaveCount(0)
    await bar(page).getByRole('button', { name: 'Save the text' }).click()
    await expect(update).toBeEnabled({ timeout: 15_000 })
    await expect(row(page, READY_SHORT)).toContainText('To do: put the new text on YouTube')

    await update.click()
    const now = part(page, 'On YouTube now')
    await expect(now).toContainText('The auditors never asked.', { timeout: 15_000 })
    await expect(part(page, 'From the app')).toContainText('Nobody asked where the cash sat.')
    await expectFits(page)
    await bar(page).getByRole('button', { name: 'Replace the text' }).click()
    await expect(page.getByText('Text updated on YouTube').first()).toBeVisible({ timeout: 15_000 })
    await expect(now).toBeHidden()
    await expect(row(page, READY_SHORT)).not.toContainText('To do: put the new text')

    // A second look finds nothing left to send.
    const compare = page.getByRole('button', { name: 'Compare with YouTube' })
    await expect(compare).toBeEnabled({ timeout: 15_000 })
    await compare.click()
    await expect(bar(page).getByText('YouTube already has this text.')).toBeVisible({
      timeout: 15_000,
    })
  })

  // Last in the file on purpose: after this the project has left the
  // pipeline, and every test above needs it parked at publish.
  test('the pipeline ends on a button: Mark project as Done (decision 226)', async ({ page }) => {
    await videos(page).getByRole('button', { name: 'Mark project as Done' }).click()
    await expectHitTargets(page)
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

/** The channel's times that can still be picked. */
function freeTimes(page: Page, scope = part(page, 'Schedule')) {
  return scope.getByRole('listitem').locator('button:enabled')
}

/**
 * Flip the Short the schedule test parked at draft with a time to the state a
 * completed upload leaves behind. Direct DB: `scheduled` is unreachable
 * through the UI without a live orchestrator, and moving a time is exactly the
 * feature that only exists for that state.
 */
async function markShortScheduled(): Promise<void> {
  await withDb(
    ({ sql }) => sql`
      update publish_records
      set status = 'scheduled', youtube_video_id = 'mock-e2e-moved'
      where status = 'draft' and publish_at is not null`,
  )
}
