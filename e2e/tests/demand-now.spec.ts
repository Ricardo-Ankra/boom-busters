import { expect, test } from '@playwright/test'
import { signIn } from './fixtures'
import { pressAndConfirm, unfold } from './publish-helpers'

/**
 * The Demand now card on the publish screen: an old-style brief (research
 * measured worldwide demand only), a re-check in mock mode, then the Now
 * column beside it. Mock mode, no spend: the re-check measures the target at
 * 24,000 worldwide and 9,600 in the US, and searches the mock field.
 *
 * The project is this file's own (created here, removed afterwards), so the
 * publish flow's fixture and its record counts stay untouched.
 */

const TITLE = 'Demand now (E2E)'
const DAY_MS = 86_400_000

let projectId = ''

async function seed(): Promise<void> {
  const { createDb, createProjectFromCase, setProjectStage, FIXTURE_CASE_ID } =
    await import('@boom-busters/db')
  const { SearchBriefSchema } = await import('@boom-busters/schemas')
  const { e2eDatabaseUrl } = await import('../database')

  // Twenty days and an hour old, so the nudge reads exactly 20 days.
  const measuredAt = new Date(Date.now() - 20 * DAY_MS - 3_600_000).toISOString()
  const brief = SearchBriefSchema.parse({
    subject: 'WeWork',
    measuredAt,
    // No `market`: research did not measure the US, as in a brief saved before the feature.
    targetKeyword: {
      keyword: 'wework collapse',
      volume: 60,
      competition: 40,
      overall: 70,
      estimatedMonthlySearch: 18_000,
      growthPct: 12,
    },
    secondaryKeywords: [],
    searchedQuestions: [],
    outliers: [],
    titlePatterns: [],
    toldAlready: [],
    angleOptions: [],
    chosenAngle: null,
  })

  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const project = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: TITLE,
    })
    projectId = project.id
    await setProjectStage(connection.db, project.id, {
      stage: 'publish',
      stageStatus: 'awaiting_review',
    })
    await connection.sql`update projects set search_brief = ${JSON.stringify(brief)}::text::jsonb where id = ${project.id}`
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

async function cleanUp(): Promise<void> {
  if (!projectId) return
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    await connection.sql`delete from publish_records where target_id = ${projectId}`
    await connection.sql`delete from projects where id = ${projectId}`
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

test.setTimeout(120_000)

test.beforeAll(async () => {
  await seed()
})

test.afterAll(async () => {
  await cleanUp()
})

test.describe('the Demand now card', () => {
  test('a re-check puts today beside the research and clears the nudge', async ({ page }) => {
    await signIn(page)
    await page.goto(`/projects/${projectId}`)

    // Folded in the film's Text step, which is what a new film opens on.
    await unfold(page, /^Keyword check and demand/)
    await expect(page.getByText('Demand now', { exact: true })).toBeVisible({ timeout: 30_000 })
    const nudge = 'Research is 20 days old. Re-check before you publish.'
    await expect(page.getByText(nudge)).toBeVisible()

    await pressAndConfirm(
      page,
      page.getByRole('button', { name: 'Re-check demand', exact: true }),
      'Re-check now',
    )

    await expect(page.getByRole('columnheader', { name: /^Now \(/ })).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.getByText('~24,000').first()).toBeVisible()
    await expect(page.getByText('~9,600 (40%)').first()).toBeVisible()
    await expect(
      page.getByText('United States 40% · United Kingdom 8% · Canada 6%').first(),
    ).toBeVisible()
    await expect(page.getByText('not measured then').first()).toBeVisible()

    await expect(page.getByText(nudge)).toHaveCount(0)
  })
})
