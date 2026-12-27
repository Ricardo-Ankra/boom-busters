import { copyFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import type { createDb, Database } from '@boom-busters/db'
import { expect, test, type Page } from '@playwright/test'
import {
  PLAYBOOK_POINT_ID_PREFIX,
  PLAYBOOK_SHORTS_TITLE,
  RENDER_ARTIFACTS_DIR,
  RENDER_LOCAL_DIR,
} from '../global-setup'
import { channelPath, expectHitTargets, signIn } from './fixtures'
import { bar, openStep, openVideo, videos } from './publish-helpers'

/**
 * The playbook Shorts flow (design sections 3 and 8), driven from the seeded
 * project parked at the talking points checkpoint to the publish guard, all
 * through visible labelled buttons.
 *
 * No Inngest Dev Server runs in this suite, so a redo or an approve cannot
 * start its runner: the action answers with the honest "Could not reach
 * Inngest" copy and puts the checkpoint back. The tests press those buttons
 * and assert that refusal. What the runners would then have left (proposal
 * version 2; the approved set with its three written scripts; the three built
 * Shorts) is written straight to the database, the way publish.spec.ts promotes a scheduled
 * upload, and everything after it is read through the real screens.
 *
 * Runs in order within this file (workers: 1): later tests need the state
 * the earlier ones leave.
 */

test.setTimeout(180_000)

const POINT_IDS = [1, 2, 3].map((n) => `${PLAYBOOK_POINT_ID_PREFIX}${n}`)

/** The studio's names for a story Short's parts, by the phase id stored. */
const LABELS: Record<string, string> = {
  hook: 'Hook',
  stakes: 'Stakes',
  delivery: 'Delivery',
  resolution: 'Resolution',
  bridge: 'Last line',
}

const EDITED_HOOK = 'Eighteen years of clean audits. Nobody checked the cash.'

/** The three scripts the writer would have left, by talking point title. */
const SCRIPTS: Record<string, Record<string, string>> = {
  'Eighteen clean audits': {
    hook: 'A German company passed eighteen audits in a row. Its cash was never checked.',
    stakes:
      'Auditors are paid to test whether the money in a company’s accounts is really there. Investors, lenders and regulators all relied on their signature.',
    delivery:
      'Year after year, the auditors accepted paperwork saying large sums sat in accounts in Asia. They did not ask the banks holding those accounts to confirm it for themselves.',
    resolution:
      'You would expect a missing fortune to need a clever disguise. But one direct question to a bank would have shown that the money was not there.',
    bridge: 'A signature on the accounts only means as much as the checks behind it.',
  },
  'The hole, said more sharply': {
    hook: 'A company lost a billion euros that nobody had stolen.',
    stakes:
      'When money disappears from a firm, people look for a thief. Police follow transfers, and newspapers ask who got rich from it.',
    delivery:
      'Here the company said the cash was held for it in Manila. Its own reports listed the balance every year, and the balance kept growing.',
    resolution:
      'You would expect the search to end at somebody’s private account. But the money had never existed, so there was nothing for anyone to take.',
    bridge: 'The numbers were written down, and for years that was treated as proof.',
  },
  'The answer nobody wanted': {
    hook: 'The first person to ask where the cash was got an awkward answer.',
    stakes:
      'A company’s value rests on what it really owns. If the cash on its books is missing, the share price, the loans and the jobs all rest on nothing.',
    delivery:
      'So the question was put to the places that were meant to be holding the money. They were asked to confirm the accounts and the balances in them.',
    resolution:
      'Everyone expected a delay or a paperwork mistake. But the answer was that the accounts did not exist, and that they never had.',
    bridge: 'One plain question undid what eighteen years of signatures had built.',
  },
}

async function openProject(page: Page): Promise<void> {
  await page.goto(channelPath('/projects'))
  await expect(async () => {
    await page
      .getByRole('listitem')
      .filter({ hasText: PLAYBOOK_SHORTS_TITLE })
      .getByRole('link')
      .first()
      .click()
    await expect(page).toHaveURL(/\/projects\/[0-9A-Z]{26}/, { timeout: 8_000 })
  }).toPass({ timeout: 60_000 })
}

test.beforeEach(async ({ page }) => {
  await signIn(page)
  await openProject(page)
})

test.describe('the playbook Shorts flow', () => {
  test('the checkpoint shows three cards and the redo buttons refuse in words without Inngest', async ({
    page,
  }) => {
    await expect(page.getByRole('heading', { name: 'Talking points', exact: true })).toBeVisible()
    await expect(page.getByText('Version 1', { exact: true }).first()).toBeVisible()
    for (const title of [
      'Eighteen clean audits',
      'The hole was never a theft',
      'The answer nobody wanted',
    ]) {
      await expect(page.getByRole('article', { name: title })).toBeVisible()
    }
    await expect(page.getByRole('article')).toHaveCount(3)
    await expect(page.getByRole('button', { name: 'Approve talking points' })).toBeVisible()
    await expectHitTargets(page)

    // Redo the whole set with a note: nothing can run it here.
    await page.getByLabel('Suggest changes').fill('make one about the auditors')
    await page.getByRole('button', { name: 'Redo talking points' }).click()
    await expect(
      page.getByText('Could not reach Inngest to redo the talking points.').first(),
    ).toBeVisible({ timeout: 15_000 })

    // Redo one card (card 2): the per-card note box and its own Redo button.
    const second = page.getByRole('article', { name: 'The hole was never a theft' })
    await second.getByRole('button', { name: 'Redo this one' }).click()
    await second.getByLabel('Note for this point').fill('sharper hook')
    await second.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(
      page.getByText('Could not reach Inngest to redo the talking points.').first(),
    ).toBeVisible({ timeout: 15_000 })

    // Approve: the same refusal, and the checkpoint is back where it was.
    await page.getByRole('button', { name: 'Approve talking points' }).click()
    await expect(
      page.getByText('Could not reach Inngest to start writing the scripts.').first(),
    ).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Version 1', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve talking points' })).toBeEnabled()
  })

  test('a redone proposal lands as Version 2', async ({ page }) => {
    await proposeVersionTwo()
    await expect(async () => {
      await page.reload()
      await expect(page.getByText('Version 2', { exact: true }).first()).toBeVisible({
        timeout: 5_000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(page.getByRole('article', { name: 'The hole, said more sharply' })).toBeVisible()
    await expect(page.getByRole('article')).toHaveCount(3)
    await expect(page.getByText('sharper hook')).toBeVisible()
  })

  test('the scripts screen shows every script, saves an edit and refuses approval without Inngest', async ({
    page,
  }) => {
    await approveAndWriteScripts()
    await expect(async () => {
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Scripts', exact: true })).toBeVisible({
        timeout: 5_000,
      })
    }).toPass({ timeout: 30_000 })

    // All three scripts, in full.
    await expect(page.getByRole('article')).toHaveCount(3)
    for (const [title, paragraphs] of Object.entries(SCRIPTS)) {
      const card = page.getByRole('article', { name: title })
      for (const [label, text] of Object.entries(paragraphs)) {
        await expect(card.getByRole('textbox', { name: LABELS[label]!, exact: true })).toHaveValue(
          text,
        )
      }
    }
    await expect(page.getByText(/^Estimated cost: \$\d+\.\d\d for .* of 3 Shorts/)).toBeVisible()
    await expectHitTargets(page)

    // An edit holds approval back until it is saved, and survives a reload.
    const card = page.getByRole('article', { name: 'Eighteen clean audits' })
    const hook = card.getByRole('textbox', { name: 'Hook', exact: true })
    const approve = page.getByRole('button', { name: 'Approve scripts' })
    await expect(async () => {
      await hook.fill(EDITED_HOOK)
      await expect(hook).toHaveValue(EDITED_HOOK, { timeout: 1_000 })
      await expect(card.getByRole('button', { name: 'Save the script' })).toBeVisible({
        timeout: 1_000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(page.getByText('Save or discard your edits first.')).toBeVisible()
    await expect(approve).toBeDisabled()
    await card.getByRole('button', { name: 'Save the script' }).click()
    await expect(page.getByText('Script saved').first()).toBeVisible({ timeout: 15_000 })
    await expect(card.getByRole('button', { name: 'Save the script' })).toHaveCount(0)
    await page.reload()
    await expect(hook).toHaveValue(EDITED_HOOK)

    // Approve takes two presses, and the second names what it buys. There is a
    // way back, and without Inngest the stage stays where it was.
    await approve.click()
    const consequence = page.getByText(
      /^This buys the voice, pictures and build of 3 Shorts, about \$\d+\.\d\d \(estimate\)\.$/,
    )
    await expect(consequence).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(consequence).toHaveCount(0)
    await approve.click()
    await page.getByRole('button', { name: 'Build 3 Shorts' }).click()
    await expect(
      page.getByText('Could not reach Inngest to start building the Shorts.').first(),
    ).toBeVisible({ timeout: 15_000 })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Scripts', exact: true })).toBeVisible()
    await expect(approve).toBeEnabled()
  })

  test('approved: the Shorts screen shows three point cards, and a card opens its studio', async ({
    page,
  }) => {
    await approveAndBuild()
    await expect(async () => {
      await page.reload()
      await expect(page.getByText(/^Point Short · its own narration/).first()).toBeVisible({
        timeout: 5_000,
      })
    }).toPass({ timeout: 30_000 })
    await expect(page.getByText(/^Point Short · its own narration/)).toHaveCount(3)
    await expect(page.getByRole('button', { name: 'Open the Short studio' })).toHaveCount(3)

    await page.getByRole('button', { name: 'Open the Short studio' }).first().click()
    const studio = page.getByLabel('Point Short studio')
    await expect(studio).toBeVisible()
    await expect(studio.getByRole('heading', { name: 'Findings' })).toBeVisible()
    await expect(studio.getByRole('button', { name: /^Assemble and render/ })).toBeVisible()

    // Rewrite with AI (decision 478): a proposal comes back through the real
    // server action and is discarded, so the stored script is untouched.
    const rewrite = studio.getByRole('region', { name: 'Rewrite with AI' })
    await rewrite.getByRole('button', { name: 'Hook' }).click()
    await rewrite.getByRole('button', { name: 'Rewrite with AI (mock)' }).click()
    const proposal = rewrite.getByLabel('Rewrite proposal')
    await expect(proposal.getByText(/^MOCK REWRITE: /)).toHaveCount(1)
    await proposal.getByRole('button', { name: 'Discard' }).click()
    await expect(proposal).toHaveCount(0)
  })

  test('Plan these Shorts again is offered until one of them is scheduled', async ({ page }) => {
    const plan = page.getByRole('button', { name: 'Plan these Shorts again' })
    await expect(plan).toBeEnabled()

    // It asks first, and without Inngest the Shorts stay as they are.
    await plan.click()
    await page.getByRole('button', { name: 'Plan again' }).click()
    await expect(
      page.getByText('Could not reach Inngest to propose new talking points.').first(),
    ).toBeVisible({ timeout: 15_000 })
    await page.reload()
    await expect(page.getByRole('button', { name: 'Open the Short studio' })).toHaveCount(3)
    await expect(plan).toBeEnabled()

    // Scheduled and then taken away again: the Publish test below, and the
    // other specs, must not find a schedule this test made.
    await withScheduledShort('The answer nobody wanted', async () => {
      await page.reload()
      await expect(plan).toBeDisabled()
      await expect(
        page.getByText(
          'The Short "The answer nobody wanted" is scheduled, so these Shorts cannot be planned again.',
        ),
      ).toBeVisible()
    })
  })

  test('the Publish screen refuses a point Short before its long form is scheduled', async ({
    page,
  }) => {
    await page.getByRole('button', { name: 'Continue to Publish' }).click()
    await expect(page.getByText(/on to the publish screen/i).first()).toBeVisible()
    await expect(async () => {
      await page.reload()
      await expect(videos(page)).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 30_000 })

    // The rendered point Short says what it waits for, and the bar leads there.
    await openVideo(page, 'Eighteen clean audits')
    await expect(page.getByRole('heading', { name: 'Eighteen clean audits' })).toBeVisible()
    await openStep(page, 'Schedule')
    await expect(bar(page).getByText(/^Missing: .*a time for the full video\.$/)).toBeVisible()
    await expect(bar(page).getByRole('button', { name: 'Schedule' })).toBeDisabled()
    await expect(page.getByText('Publish now opens once the full video is live.')).toBeVisible()
  })
})

// ---------------------------------------------------------------------------
// What the runners leave behind, written the way they would
// ---------------------------------------------------------------------------

type Sql = ReturnType<typeof createDb>['sql']

async function withDb<T>(
  work: (db: Database, projectId: string, sql: Sql) => Promise<T>,
): Promise<T> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const [row] = await connection.sql<{ id: string }[]>`
      select id from projects where title = ${PLAYBOOK_SHORTS_TITLE}`
    if (!row) throw new Error('the playbook Shorts project was not seeded')
    return await work(connection.db, row.id, connection.sql)
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

/** The talking-points runner's output for "redo": version 2, card 2 rewritten. */
async function proposeVersionTwo(): Promise<void> {
  await withDb(async (db, projectId) => {
    const { insertTalkingPointSet, latestTalkingPointSet } = await import('@boom-busters/db')
    const latest = await latestTalkingPointSet(db, projectId)
    if (!latest || latest.version !== 1) throw new Error('expected proposal version 1')
    await insertTalkingPointSet(db, {
      projectId,
      scriptVersion: latest.scriptVersion,
      points: latest.points.map((point) =>
        point.id === POINT_IDS[1] ? { ...point, title: 'The hole, said more sharply' } : point,
      ),
      note: 'sharper hook',
    })
  })
}

/**
 * Approve version 2 and leave what the point-script runners leave: the stage
 * parked at phase `scripts`, and on each point's row a written script that has
 * been read cold, with no timeline yet. A row left by a failed try gets the
 * seeded words back, so a retry does not start from the saved edit.
 */
async function approveAndWriteScripts(): Promise<void> {
  await withDb(async (db, projectId) => {
    const {
      approveTalkingPointSet,
      insertShort,
      latestTalkingPointSet,
      setProjectStage,
      shortForPoint,
      updateShort,
    } = await import('@boom-busters/db')
    const { PointScriptRecordSchema } = await import('@boom-busters/schemas')
    const set = await latestTalkingPointSet(db, projectId)
    if (!set) throw new Error('no talking points to approve')
    if ((await approveTalkingPointSet(db, projectId, set.version)) !== 'approved') {
      throw new Error('the seeded set could not be approved')
    }

    for (const point of set.points) {
      const paragraphs = SCRIPTS[point.title]
      if (!paragraphs) throw new Error(`no seeded script for "${point.title}"`)
      const script = PointScriptRecordSchema.parse({
        title: point.title,
        paragraphs: Object.entries(paragraphs).map(([phase, text]) => ({
          phase,
          text,
          chapterIndex: point.sourceChapters[0] ?? 0,
        })),
        scriptVersion: set.scriptVersion,
        pointId: point.id,
        format: 'story',
        coldRead:
          point.id === POINT_IDS[1]
            ? { state: 'open', open: ['"Manila" is named before anything says why it matters.'] }
            : { state: 'clear', open: [] },
      })
      const row = await shortForPoint(db, projectId, point.id)
      if (row) {
        await updateShort(db, row.id, { pointScript: script })
        continue
      }
      await insertShort(db, {
        projectId,
        title: script.title,
        segmentRef: { chapterId: '0P01NTP01NTP01NTP01NTP01NT', fromParagraph: 0, toParagraph: 4 },
        kind: 'point',
        pointId: point.id,
        pointScript: script,
      })
    }

    await setProjectStage(db, projectId, {
      stage: 'shorts',
      stageStatus: 'awaiting_review',
      shortsPhase: 'scripts',
    })
  })
}

/**
 * Leave what the point-short runners leave once the scripts are approved: the
 * stage at phase `review`, one assembled point Short per point (its mini master
 * set), the first one rendered so the Publish screen offers it a slot.
 */
async function approveAndBuild(): Promise<void> {
  await withDb(async (db, projectId) => {
    const {
      approvedTalkingPointSet,
      insertRender,
      latestTimeline,
      setProjectStage,
      updateRender,
      updateShort,
      shortForPoint,
    } = await import('@boom-busters/db')
    const set = await approvedTalkingPointSet(db, projectId)
    if (!set) throw new Error('no approved talking points to build')
    const master = await latestTimeline(db, projectId)
    if (!master) throw new Error('the seeded master timeline is missing')

    for (const [index, point] of set.points.entries()) {
      const row = await shortForPoint(db, projectId, point.id)
      if (!row) throw new Error(`no script was seeded for "${point.title}"`)
      if (row.sourceTimeline) continue
      await updateShort(db, row.id, { sourceTimeline: master.json as Record<string, unknown> })
      if (index !== 0) continue
      const render = await insertRender(db, {
        projectId,
        timelineVersion: master.version,
        kind: 'short',
        shortId: row.id,
        costUsd: '0',
      })
      const cached = path.join(RENDER_ARTIFACTS_DIR, 'fixture-master.mp4')
      if (existsSync(cached)) {
        copyFileSync(cached, path.join(RENDER_LOCAL_DIR, `${render.id}.mp4`))
      }
      await updateRender(db, render.id, {
        status: 'done',
        progressPct: 100,
        outputS3Key: `local://${render.id}.mp4`,
        completedAt: new Date(Date.now() - 30_000),
      })
      await updateShort(db, row.id, { renderId: render.id, relatedLinkChecked: true })
    }

    await setProjectStage(db, projectId, {
      stage: 'shorts',
      stageStatus: 'awaiting_review',
      shortsPhase: 'review',
    })
  })
}

/** One Short holding a publish slot for as long as `work` runs. */
async function withScheduledShort(title: string, work: () => Promise<void>): Promise<void> {
  const recordId = await withDb(async (db, projectId) => {
    const { ensurePublishRecord, listShorts, updatePublishRecord } =
      await import('@boom-busters/db')
    const short = (await listShorts(db, projectId)).find((row) => row.title === title)
    if (!short) throw new Error(`no Short called "${title}"`)
    const record = await ensurePublishRecord(db, 'short', short.id)
    await updatePublishRecord(db, record.id, {
      status: 'scheduled',
      publishAt: new Date(Date.now() + 86_400_000),
    })
    return record.id
  })
  try {
    await work()
  } finally {
    await withDb(async (_db, _projectId, sql) => {
      await sql`delete from publish_records where id = ${recordId}`
    })
  }
}
