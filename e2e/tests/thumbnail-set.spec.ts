import { expect, test, type Locator, type Page } from '@playwright/test'
import type * as DbModule from '@boom-busters/db'
import type { createDb } from '@boom-busters/db'
import { PUBLISH_PROJECT_TITLE } from '../global-setup'
import { channelPath, signIn } from './fixtures'

/**
 * A master's titles, thumbnails, line-up and test kit (design 2026-11-28, 7.8),
 * walked end to end through the Publish screen's visible labelled buttons.
 *
 * No Inngest runs in this suite and there is no object storage, so two things
 * cannot happen on their own. Pressing "Generate a set" can only prove the
 * action accepted the request: the run that would plan and paint the three
 * thumbnails never starts, so the spec writes the three ready thumbnails (each
 * with a composed key and a paired title candidate) a finished run leaves, and
 * clears the planning claim. And the upload never happens, so after the
 * schedule press proves the slot was written, the record is moved to
 * `scheduled` with a video id, and later to `live`, directly.
 *
 * The spec borrows the seeded publish project and puts back everything it
 * changed (stage, the master's record, its thumbnails, titles and variants) in
 * `finally`: other specs read the same project (decision 459).
 */

test.setTimeout(300_000)

const TITLES = [
  'The auditors signed for eighteen years (E2E line-up)',
  'Where the 1.9 billion never was (E2E line-up)',
  'The week the cash vanished (E2E line-up)',
]
const TYPED_TITLE = 'A title typed by the owner (E2E line-up)'

type RecordRow = {
  status: string
  publish_at: Date | null
  uploaded_thumb_keys: string[]
  metadata: Record<string, unknown>
  youtube_video_id: string | null
  privacy_status: string
  upload_started_at: Date | null
  error: Record<string, unknown> | null
  test_reminder_sent_at: Date | null
  test_started_at: Date | null
  test_ended_at: Date | null
}

type CandidateRow = {
  id: string
  text: string
  origin: string
  score: number | null
  scored_at: Date | null
  created_at: Date
}

type Saved = {
  projectId: string
  stage: string
  stageStatus: string
  record: RecordRow | null
  candidates: CandidateRow[]
  thumbnailIds: string[]
}

async function withDb<T>(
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

/** Park the seeded project at Publish and remember what was there. */
async function prepare(): Promise<Saved> {
  return withDb(async ({ db, sql }, lib) => {
    const [project] = await sql<{ id: string; stage: string; stage_status: string }[]>`
      select id, stage, stage_status from projects where title = ${PUBLISH_PROJECT_TITLE}`
    if (!project) throw new Error('the publish fixture project is missing')
    const [record] = await sql<RecordRow[]>`
      select status, publish_at, uploaded_thumb_keys, metadata, youtube_video_id, privacy_status,
        upload_started_at, error, test_reminder_sent_at, test_started_at, test_ended_at
      from publish_records where target_type = 'master' and target_id = ${project.id}`
    const candidates = await sql<CandidateRow[]>`
      select id, text, origin, score, scored_at, created_at from title_candidates
      where publish_record_id in (
        select id from publish_records where target_type = 'master' and target_id = ${project.id})`
    const thumbnailRows = await sql<{ id: string }[]>`
      select id from thumbnails
      where publish_record_id in (
        select id from publish_records where target_type = 'master' and target_id = ${project.id})`
    await lib.setProjectStage(db, project.id, { stage: 'publish', stageStatus: 'awaiting_review' })
    return {
      projectId: project.id,
      stage: project.stage,
      stageStatus: project.stage_status,
      record: record ?? null,
      candidates,
      thumbnailIds: thumbnailRows.map((row) => row.id),
    }
  })
}

/**
 * What a finished run leaves: three ready generated thumbnails on three
 * different ideas, each with a composed key and a paired `thumbnail` title
 * candidate (the helper inserts the candidates), and the planning claim given
 * back.
 */
async function seedReadyThumbnails(projectId: string): Promise<void> {
  await withDb(async ({ db }, lib) => {
    const record = await lib.ensurePublishRecord(db, 'master', projectId)
    const ideas = ['person', 'figure', 'moment'] as const
    const { inserted } = await lib.replaceUnusedGenerated(
      db,
      record.id,
      ideas.map((idea, index) => ({
        idea,
        angle: `Promises the ${idea} of the story (E2E ${index + 1})`,
        title: TITLES[index]!,
        headline: ['Eighteen years', 'Nobody asked', 'It never existed'][index]!,
        picture: {
          subject: 'A tired auditor over a ledger',
          framing: 'Close, eye level',
          textSide: 'left' as const,
          stillSlotIds: [],
          depicts: [],
        },
        claimIds: ['01E2EC000000000000000000AA'],
      })),
    )
    for (const row of inserted) {
      await lib.updateThumbnail(db, row.id, {
        state: 'ready',
        pictureKey: `boom-busters/thumbs/${projectId}/mock-picture-${row.id}.png`,
        composedKey: `boom-busters/thumbs/${projectId}/mock-${row.id}.jpg`,
      })
    }
    await lib.clearThumbnailSetRequest(db, record.id)
  })
}

/** Put back everything the spec changed. */
async function restore(saved: Saved): Promise<void> {
  await withDb(async ({ db, sql }, lib) => {
    // First, so no later statement that throws can skip it: a failure between
    // the "Generate a set" press and the seed leaves the planning claim on the
    // record, and it is given back whatever state the record was in (safe when
    // none is set; a record that did not exist is deleted below).
    const [claimed] = await sql<{ id: string }[]>`
      select id from publish_records where target_type = 'master' and target_id = ${saved.projectId}`
    if (claimed) await lib.clearThumbnailSetRequest(db, claimed.id)
    if (saved.record === null) {
      // The record did not exist: everything under it goes with it (cascade).
      await sql`delete from publish_records where target_type = 'master' and target_id = ${saved.projectId}`
    } else {
      const r = saved.record
      await sql`
        update publish_records set
          status = ${r.status}::publish_status,
          publish_at = ${r.publish_at},
          uploaded_thumb_keys = ${r.uploaded_thumb_keys}::text[],
          metadata = ${JSON.stringify(r.metadata)}::text::jsonb,
          youtube_video_id = ${r.youtube_video_id},
          privacy_status = ${r.privacy_status}::privacy_status,
          upload_started_at = ${r.upload_started_at},
          error = ${r.error === null ? null : JSON.stringify(r.error)}::text::jsonb,
          test_reminder_sent_at = ${r.test_reminder_sent_at},
          test_started_at = ${r.test_started_at},
          test_ended_at = ${r.test_ended_at}
        where target_type = 'master' and target_id = ${saved.projectId}`
      const recordIds = sql`
        select id from publish_records where target_type = 'master' and target_id = ${saved.projectId}`
      // Variants hold their thumbnail and title (restrict), so they go first.
      await sql`delete from publish_variants where publish_record_id in (${recordIds})`
      await sql`
        delete from thumbnails
        where publish_record_id in (${recordIds}) and id <> all(${saved.thumbnailIds}::text[])`
      await sql`
        delete from title_candidates
        where publish_record_id in (${recordIds})
          and id <> all(${saved.candidates.map((row) => row.id)}::text[])`
      for (const row of saved.candidates) {
        await sql`
          insert into title_candidates (id, publish_record_id, text, origin, score, scored_at, created_at)
          select ${row.id}, id, ${row.text}, ${row.origin}, ${row.score}, ${row.scored_at}, ${row.created_at}
          from publish_records where target_type = 'master' and target_id = ${saved.projectId}
          on conflict (id) do update set
            text = excluded.text,
            origin = excluded.origin,
            score = excluded.score,
            scored_at = excluded.scored_at,
            created_at = excluded.created_at`
      }
    }
    await lib.setProjectStage(db, saved.projectId, {
      stage: saved.stage as never,
      stageStatus: saved.stageStatus as never,
    })
  })
}

async function openPublish(page: Page): Promise<void> {
  await page.goto(channelPath('/projects'))
  // One click and a long wait: a cold dev-server compile of the project page
  // outlasts a short wait, and a second click would land on the wrong page.
  await page
    .getByRole('listitem')
    .filter({ hasText: PUBLISH_PROJECT_TITLE })
    .getByRole('link')
    .first()
    .click()
  await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 60_000 })
}

/** One of the master panel's four numbered sections, by its heading. */
function section(page: Page, heading: string): Locator {
  return page.locator(`xpath=//h3[normalize-space()="${heading}"]/parent::section`)
}

/** Reload until the master's test kit shows, selecting the master when a Short is the default. */
async function openTestKit(page: Page): Promise<Locator> {
  const kit = page.getByRole('region', { name: 'Test kit' })
  await expect(async () => {
    await page.reload()
    const open = page.getByRole('button', { name: 'Open the test kit' })
    if (await open.isVisible()) await open.click()
    await expect(kit).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  return kit
}

test('titles, thumbnails, the line-up and the test kit', async ({ page }) => {
  const saved = await prepare()
  try {
    await signIn(page)
    await openPublish(page)

    // 1. The master's panel, with its four numbered sections.
    await expect(page.getByRole('heading', { name: '1 Titles' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: '2 Thumbnails' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '3 Line-up for YouTube' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '4 Description and tags' })).toBeVisible()
    const titles = page.getByRole('region', { name: 'Titles', exact: true })
    const lineUp = section(page, '3 Line-up for YouTube')
    // The variant rows only: a row's warnings are a nested list.
    const variants = lineUp.locator('xpath=./div/ul/li')

    // 2. Suggest eight titles, then type one.
    await page.getByRole('button', { name: 'Suggest 8 titles (mock)' }).click()
    await expect(page.getByText('Titles suggested').first()).toBeVisible({ timeout: 15_000 })
    await expect(async () => {
      await page.reload()
      // The best three first, the rest on a press (decision 579).
      await expect(titles.getByRole('listitem')).toHaveCount(3, { timeout: 5_000 })
      await titles.getByRole('button', { name: 'Show 5 more titles' }).click()
      await expect(titles.getByRole('listitem')).toHaveCount(8, { timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await expect(titles.getByRole('listitem').first().getByText('Best')).toBeVisible()
    const scores = (await titles.getByText(/^VidIQ \d+$/).allTextContents()).map((text) =>
      Number(text.replace('VidIQ ', '')),
    )
    expect(scores).toHaveLength(8)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))

    const typed = page.getByLabel('Add a title', { exact: true })
    await expect(async () => {
      await typed.fill(TYPED_TITLE)
      await expect(typed).toHaveValue(TYPED_TITLE, { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(page.getByText('Title added').first()).toBeVisible({ timeout: 15_000 })
    const typedRow = titles.getByRole('listitem').filter({ hasText: TYPED_TITLE })
    await expect(typedRow).toBeVisible({ timeout: 15_000 })
    await expect(typedRow.getByText('typed', { exact: true })).toBeVisible()

    // 3. Generate a set: the action is accepted (or says plainly why it was
    // not). The run that would paint the thumbnails never starts here.
    const generate = page.getByRole('button', { name: /^Generate a set/ })
    await expect(generate).toBeVisible()
    await generate.click()
    // With no Inngest here the send always fails ("fetch failed"), so the
    // action's only possible answer is the unreachable message; the accepted
    // toast ("Making the set") needs a live Inngest, hence both are listed.
    await expect(
      page
        .getByText(/making the set|planning the set|could not reach inngest to start the set/i)
        .first(),
    ).toBeVisible({ timeout: 15_000 })

    // What a finished run leaves behind: three ready thumbnails, each paired.
    await seedReadyThumbnails(saved.projectId)
    await expect(async () => {
      await page.reload()
      await expect(page.getByRole('article', { name: /^Thumbnail [123]$/ })).toHaveCount(3, {
        timeout: 5_000,
      })
    }).toPass({ timeout: 60_000 })

    // 4. Each card names its paired title; line up the pairs.
    for (const [index, title] of TITLES.entries()) {
      await expect(
        page
          .getByRole('article', { name: `Thumbnail ${index + 1}` })
          .getByText(`Paired title: ${title}`),
      ).toBeVisible()
    }
    await page.getByRole('button', { name: 'Line up the pairs' }).click()
    await expect(page.getByText('Pairs lined up').first()).toBeVisible({ timeout: 15_000 })
    await expect(variants).toHaveCount(3, { timeout: 30_000 })
    await expect(lineUp.getByText('goes up with the video')).toBeVisible()
    await expect(page.getByText('This is a title and thumbnail test.')).toBeVisible()

    // 5. With three variants the screen offers no way to add a fourth: every
    // "Add as a variant" button is gone (the server's "Three variants at most."
    // refusal is covered by its own unit test, no button reaches it).
    await expect(page.getByRole('button', { name: 'Add as a variant' })).toHaveCount(0)

    // 6. Remove variant 3, then add a suggested title as a variant: it lands
    // on variant 1's thumbnail.
    await variants.nth(2).getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.getByText('Variant removed').first()).toBeVisible({ timeout: 15_000 })
    await expect(variants).toHaveCount(2, { timeout: 30_000 })

    const suggested = titles
      .getByRole('listitem')
      .filter({ has: page.getByText('search', { exact: true }) })
      .first()
    const suggestedText = ((await suggested.locator('span').first().textContent()) ?? '').trim()
    expect(suggestedText).not.toBe('')
    await suggested.getByRole('button', { name: 'Add as a variant' }).click()
    await expect(page.getByText('Added to the line-up').first()).toBeVisible({ timeout: 15_000 })
    await expect(variants).toHaveCount(3, { timeout: 30_000 })
    const firstThumbnail = await lineUp.getByLabel('Thumbnail for variant 1').inputValue()
    await expect(lineUp.getByLabel('Thumbnail for variant 3')).toHaveValue(firstThumbnail)
    // The chooser shows each title with its VidIQ score (decision 579).
    await expect(lineUp.getByLabel('Title for variant 3').locator('option:checked')).toHaveText(
      `${suggestedText} (VidIQ 80)`,
    )

    // 7. Schedule the master on a slot. The slot is written before the runner
    // is asked, so with no Inngest the row carries the moment; then the record
    // is moved to what a finished upload leaves.
    await page.getByRole('button', { name: 'Schedule here' }).first().click()
    await expect(page.getByText(/the upload starts now|that did not work/i).first()).toBeVisible({
      timeout: 15_000,
    })
    await expect(async () => {
      const rows = await withDb(
        ({ sql }) => sql<{ publish_at: Date | null }[]>`
          select publish_at from publish_records
          where target_type = 'master' and target_id = ${saved.projectId}`,
      )
      expect(rows[0]?.publish_at).not.toBeNull()
    }).toPass({ timeout: 15_000 })
    await withDb(async ({ sql }) => {
      await sql`
        update publish_records
        set status = 'scheduled', youtube_video_id = 'mock-e2e-line-up'
        where target_type = 'master' and target_id = ${saved.projectId}`
    })

    // 8. The test kit, with what to carry to Studio.
    const kit = await openTestKit(page)
    const kitRows = kit.getByRole('list').first().getByRole('listitem')
    await expect(kitRows).toHaveCount(3)
    await expect(kitRows.nth(0).getByText('On the video')).toBeVisible()
    await expect(kitRows.nth(1).getByRole('button', { name: 'Download thumbnail' })).toBeVisible()
    await expect(kitRows.nth(1).getByRole('button', { name: 'Copy title' })).toBeVisible()
    // Variant 3 shares variant 1's thumbnail: a title to copy, nothing to download.
    await expect(kitRows.nth(2).getByRole('button', { name: 'Copy title' })).toBeVisible()
    await expect(kitRows.nth(2).getByRole('button', { name: 'Download thumbnail' })).toHaveCount(0)
    await expect(kit.getByText('In Studio choose "Title and thumbnail".')).toBeVisible()

    // 9. On the scheduled video: variant 1 is fixed, variant 3 can still be swapped.
    await expect(variants).toHaveCount(3)
    const firstRow = variants.nth(0)
    await expect(firstRow.getByLabel('Thumbnail for variant 1')).toHaveCount(0)
    await expect(firstRow.getByLabel('Title for variant 1')).toHaveCount(0)
    await expect(firstRow.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0)
    await variants.nth(2).getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.getByText('Variant removed').first()).toBeVisible({ timeout: 15_000 })
    await expect(variants).toHaveCount(2, { timeout: 30_000 })
    const spare = kit
      .getByRole('heading', { name: 'Also made, not in the line-up' })
      .locator('xpath=following-sibling::div[1]')
    await spare.getByRole('button', { name: 'Add as a variant' }).first().click()
    await expect(page.getByText('Added to the line-up').first()).toBeVisible({ timeout: 15_000 })
    await expect(variants).toHaveCount(3, { timeout: 30_000 })

    // 10. The video must be public for a test: the suite has no YouTube to
    // flip it, so the record is made live directly.
    await withDb(async ({ sql }) => {
      await sql`
        update publish_records set status = 'live'
        where target_type = 'master' and target_id = ${saved.projectId}`
    })
    await openTestKit(page)
    await page.getByRole('button', { name: 'I have started the test' }).click()
    await expect(page.getByText('Test marked as started').first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('heading', { name: 'How did the test end?' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(lineUp.getByRole('button', { name: 'Remove' })).toHaveCount(0)

    // 11. Variant 2 won: the kit says so, the mark moves, the item card follows.
    await page.getByRole('button', { name: '2 won', exact: true }).click()
    await expect(page.getByText('Result recorded').first()).toBeVisible({ timeout: 15_000 })
    await expect(kit.getByText('Variant 2 won.')).toBeVisible({ timeout: 30_000 })
    await expect(kitRows.nth(1).getByText('On the video')).toBeVisible()
    await expect(kitRows.nth(0).getByText('On the video')).toHaveCount(0)
    await expect(
      page
        .locator('xpath=//span[normalize-space()="Full video"]/parent::*')
        .filter({ hasText: TITLES[1]! }),
    ).toBeVisible()
  } finally {
    // 12. Put back the record, the rows the spec made and the stage.
    await restore(saved)
  }
})
