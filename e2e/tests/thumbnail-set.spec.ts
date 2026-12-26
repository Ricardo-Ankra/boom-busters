import { expect, test, type Locator, type Page } from '@playwright/test'
import { PUBLISH_PROJECT_TITLE } from '../global-setup'
import { signIn } from './fixtures'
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
  withDb,
} from './publish-helpers'

/**
 * The film on the Publish screen, from nothing written to a finished title and
 * thumbnail test (design 2026-12-26), through visible labelled buttons only.
 *
 * No Inngest runs in this suite and there is no object storage, so two things
 * cannot happen on their own. Pressing "Make a set of three" can only prove the
 * action answered: the run that would plan and paint the three pictures never
 * starts, so the spec writes the three ready pictures a finished run leaves,
 * gives them to the titles that wait, and clears the planning claim. And the
 * upload never happens, so after the schedule press proves the time was
 * written, the record is moved to `scheduled` with a video id, and later to
 * `live`, directly.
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
 * candidate (the helper inserts the candidates), given to the titles that wait
 * for one, and the planning claim given back.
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
    await db.transaction((tx) => lib.joinWaitingTitles(tx, record.id, true))
    await lib.clearThumbnailSetRequest(db, record.id)
  })
}

/** Put back everything the spec changed. */
async function restore(saved: Saved): Promise<void> {
  await withDb(async ({ db, sql }, lib) => {
    // First, so no later statement that throws can skip it: a failure between
    // the "Make them" press and the seed leaves the planning claim on the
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

const pair = (page: Page, name: 'On the video' | 'Test 2' | 'Test 3'): Locator =>
  page.getByRole('article', { name, exact: true })

/** Reload until the page has caught up with a row written behind its back. */
async function reloadUntil(page: Page, seen: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.reload()
    await seen()
  }).toPass({ timeout: 60_000 })
}

test('a film goes from nothing to scheduled, then through its title test', async ({ page }) => {
  const saved = await prepare()
  try {
    await signIn(page)
    await openProject(page, PUBLISH_PROJECT_TITLE)
    await expect(row(page, 'Full video')).toContainText('Needs its text', { timeout: 60_000 })

    // 1. Text. Nothing is written: a run is offered, and each part by itself.
    await openVideo(page, 'Full video')
    await expect(page.getByRole('heading', { name: 'Nothing written yet' })).toBeVisible()
    await expect(
      bar(page).getByRole('button', { name: 'Write title, description and tags' }),
    ).toBeVisible()
    await unfold(page, 'Write one part yourself')
    await pressAndConfirm(
      page,
      page.getByRole('button', { name: 'Suggest 8 titles' }),
      'Suggest them',
    )
    await expect(page.getByText('Titles suggested').first()).toBeVisible({ timeout: 15_000 })
    const titles = part(page, 'Titles')
    const list = titles.getByRole('listitem')
    await reloadUntil(page, async () => {
      // The best three first, the rest on a press (decision 579).
      await expect(list).toHaveCount(3, { timeout: 5_000 })
      await titles.getByRole('button', { name: 'Show 5 more' }).click()
      await expect(list).toHaveCount(8, { timeout: 5_000 })
    })
    await expect(list.first().getByText('Best')).toBeVisible()
    const scores = (await titles.getByText(/^VidIQ \d+$/).allTextContents()).map((text) =>
      Number(text.replace('VidIQ ', '')),
    )
    expect(scores).toHaveLength(8)
    expect(scores).toEqual([...scores].sort((a, b) => b - a))

    // 2. Choose three: the first goes on the video, the others are tested.
    // The owner's own title takes the third place by itself.
    const words = async (nth: number) =>
      (
        (await list.nth(nth).getByRole('button', { name: /^Use / }).getAttribute('aria-label')) ??
        ''
      ).replace('Use ', '')
    const first = await words(0)
    const second = await words(1)
    await titles.getByRole('button', { name: `Use ${first}`, exact: true }).click()
    await expect(
      titles.getByRole('button', { name: `On the video: ${first}`, exact: true }),
    ).toBeVisible({ timeout: 15_000 })
    await titles.getByRole('button', { name: `Use ${second}`, exact: true }).click()
    await expect(
      titles.getByRole('button', { name: `Test 2: ${second}`, exact: true }),
    ).toBeVisible({ timeout: 15_000 })
    await unfold(page, 'Write one part again')
    await page.getByRole('textbox', { name: 'Your own title' }).fill(TYPED_TITLE)
    await page.getByRole('button', { name: 'Add it' }).click()
    await expect(
      titles.getByRole('button', { name: `Test 3: ${TYPED_TITLE}`, exact: true }),
    ).toBeVisible({ timeout: 15_000 })
    // Three at most: the rest wait until one is taken out.
    await expect(titles.getByText('Take one out to choose another.')).toBeVisible()
    await expect(titles.getByRole('button', { name: /^Use / }).first()).toBeDisabled()

    await page.getByRole('button', { name: 'Edit the description' }).click()
    await page.getByRole('textbox', { name: 'Description' }).fill('The cash was never there.')
    await bar(page).getByRole('button', { name: 'Save the text' }).click()
    await expect(bar(page).getByText('The text is ready.')).toBeVisible({ timeout: 15_000 })
    await expectFits(page)
    await bar(page).getByRole('button', { name: 'Next: Thumbnails' }).click()

    // 3. Thumbnails. The action is accepted, or says plainly why it was not.
    // The run that would paint the pictures never starts here: with no Inngest
    // the send always fails, and the bar says so.
    await expect(pair(page, 'On the video')).toContainText(first)
    await expect(pair(page, 'Test 3')).toContainText('No picture yet')
    await pressAndConfirm(
      page,
      bar(page).getByRole('button', { name: 'Make a set of three' }),
      'Make them',
    )
    await expect(
      bar(page)
        .getByText(/making the pictures|could not reach inngest to start the set/i)
        .first(),
    ).toBeVisible({ timeout: 15_000 })

    // What a finished run leaves behind: every chosen title with a picture.
    await seedReadyThumbnails(saved.projectId)
    await reloadUntil(page, async () => {
      await openStep(page, 'Thumbnails')
      await expect(bar(page).getByText('Three pairs are ready.')).toBeVisible({ timeout: 5_000 })
    })
    await expect(pair(page, 'On the video')).toContainText(first)
    await expect(pair(page, 'Test 2')).toContainText(second)
    await expect(pair(page, 'Test 3')).toContainText(TYPED_TITLE)
    await expect(page.getByText('This is a title and thumbnail test.')).toBeVisible()
    await expectFits(page)

    // 4. Take the third pair out: its picture is spare, and the title takes it
    // back by itself when it is chosen again.
    const takeThirdOut = async () => {
      await pair(page, 'Test 3').getByRole('button', { name: 'Change picture: Test 3' }).click()
      await expectFits(page)
      await part(page, 'Change the picture: Test 3')
        .getByRole('button', { name: 'Take this pair out' })
        .click()
      await expect(pair(page, 'Test 3')).toHaveCount(0, { timeout: 15_000 })
    }
    const chooseTyped = async () => {
      await openStep(page, 'Text')
      await titles.getByRole('button', { name: `Use ${TYPED_TITLE}`, exact: true }).click()
      await expect(
        titles.getByRole('button', { name: `Test 3: ${TYPED_TITLE}`, exact: true }),
      ).toBeVisible({ timeout: 15_000 })
      await openStep(page, 'Thumbnails')
    }
    const spare = part(page, 'Not in use')
    await takeThirdOut()
    await expect(spare.getByRole('listitem')).toHaveCount(1)
    await chooseTyped()
    await expect(spare).toHaveCount(0)
    await expect(bar(page).getByText('Three pairs are ready.')).toBeVisible()

    // With that picture removed, the title borrows the one on the video, so
    // only the words are tested against each other.
    await takeThirdOut()
    await spare.getByRole('button', { name: /^Remove: / }).click()
    await expect(spare).toHaveCount(0, { timeout: 15_000 })
    await chooseTyped()
    const borrow = pair(page, 'Test 3').getByRole('button', {
      name: 'Use the picture that is on the video',
    })
    await expect(borrow).toBeVisible()
    await borrow.click()
    await expect(
      pair(page, 'Test 3').getByRole('button', { name: 'Change picture: Test 3' }),
    ).toBeVisible({ timeout: 15_000 })
    await bar(page).getByRole('button', { name: 'Next: Schedule' }).click()

    // 5. Schedule. The time is written before the runner is asked, so with no
    // Inngest the row carries it; then the record is moved to what a finished
    // upload leaves.
    await part(page, 'Schedule').getByRole('listitem').locator('button:enabled').first().click()
    await expectFits(page)
    await pressAndConfirm(
      page,
      bar(page).getByRole('button', { name: 'Schedule', exact: true }),
      'Schedule it',
    )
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

    // 6. On YouTube: the test, with what to carry to Studio.
    const kit = part(page, 'Title and thumbnail test')
    await reloadUntil(page, async () => {
      await openVideo(page, 'Full video')
      await expect(kit).toBeVisible({ timeout: 5_000 })
    })
    await expect(row(page, 'Full video')).toContainText('Goes out')
    await expect(kit.getByRole('article')).toHaveCount(3)
    await expect(pair(page, 'Test 2').getByRole('button', { name: 'Copy title' })).toBeVisible()
    await expect(pair(page, 'Test 2').getByText('Download')).toBeVisible()
    // The third shares the picture on the video: a title to copy, nothing to download.
    await expect(pair(page, 'Test 3').getByRole('button', { name: 'Copy title' })).toBeVisible()
    await expect(pair(page, 'Test 3').getByText('Download')).toHaveCount(0)
    await expect(kit.getByText('In Studio choose "Title and thumbnail".')).toBeVisible()
    // The pair on the video is fixed; another can still be swapped.
    await expect(
      pair(page, 'On the video').getByRole('button', { name: /^Change picture/ }),
    ).toHaveCount(0)
    await expectFits(page)
    await pair(page, 'Test 2').getByRole('button', { name: 'Change picture: Test 2' }).click()
    await page.getByRole('button', { name: 'Take this pair out' }).click()
    await expect(kit.getByRole('article')).toHaveCount(2, { timeout: 15_000 })
    await unfold(page, 'Everything else made for this video')
    await spare
      .getByRole('button', { name: /^Use this picture/ })
      .first()
      .click()
    await expect(kit.getByRole('article')).toHaveCount(3, { timeout: 15_000 })
    // It joined at the end, with a title of its own.
    const challenger = (await pair(page, 'Test 3').getByRole('paragraph').first().textContent())!
    expect([first, TYPED_TITLE]).not.toContain(challenger)

    // 7. The video must be public for a test: the suite has no YouTube to
    // flip it, so the record is made live directly.
    await withDb(async ({ sql }) => {
      await sql`
        update publish_records set status = 'live'
        where target_type = 'master' and target_id = ${saved.projectId}`
    })
    const started = bar(page).getByRole('button', { name: 'I have started the test' })
    await reloadUntil(page, async () => {
      await openVideo(page, 'Full video')
      await expect(started).toBeVisible({ timeout: 5_000 })
    })
    await started.click()
    await expect(page.getByRole('heading', { name: 'How did the test end?' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(row(page, 'Full video')).toContainText('To do: record the test result')
    // Nothing in a running test can change.
    await expect(kit.getByRole('button', { name: /^Change picture/ })).toHaveCount(0)
    await expectFits(page)

    // 8. The third pair won: the screen says so, and it is what the video carries now.
    await kit.getByRole('button', { name: 'Test 3 won', exact: true }).click()
    await expect(page.getByText('Result recorded').first()).toBeVisible({ timeout: 15_000 })
    await expect(kit.getByRole('heading', { name: `"${challenger}" won.` })).toBeVisible({
      timeout: 30_000,
    })
    await expect(pair(page, 'On the video')).toContainText(challenger)
    await expect(row(page, 'Full video')).toContainText(challenger)
  } finally {
    // Put back the record, the rows the spec made and the stage.
    await restore(saved)
  }
})

test('a set made before any title was chosen is put to use on one press', async ({ page }) => {
  const saved = await prepare()
  try {
    await seedReadyThumbnails(saved.projectId)
    await signIn(page)
    await openProject(page, PUBLISH_PROJECT_TITLE)
    await openVideo(page, 'Full video')
    await openStep(page, 'Thumbnails')
    const spare = part(page, 'Not in use')
    for (const title of TITLES) await expect(spare.getByText(`Made for: ${title}`)).toBeVisible()

    await bar(page).getByRole('button', { name: 'Use these pictures' }).click()
    await expect(bar(page).getByText('Three pairs are ready.')).toBeVisible({ timeout: 15_000 })
    await expect(pair(page, 'On the video')).toContainText(TITLES[0]!)
    await expect(pair(page, 'Test 2')).toContainText(TITLES[1]!)
    await expect(pair(page, 'Test 3')).toContainText(TITLES[2]!)
    await expect(spare).toHaveCount(0)
  } finally {
    await restore(saved)
  }
})
