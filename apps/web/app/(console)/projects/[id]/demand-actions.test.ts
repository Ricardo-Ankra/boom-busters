// @vitest-environment node

import {
  archiveChannel,
  cases,
  channelBibles,
  channels,
  createCase,
  createChannel,
  createProjectFromCase,
  deleteProject,
  listDemandChecks,
  projects,
  requireTestDatabase,
  seed,
} from '@boom-busters/db'
import {
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  SearchBriefSchema,
  defaultFormat,
} from '@boom-busters/schemas'
import type { FieldCheck, SearchBrief, SearchKeyword } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { recheckDemandAction } from './demand-actions'

/** The publish screen's Re-check demand button, against the test database. */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const seam = vi.hoisted(() => {
  class CapReached extends Error {}
  return { CapReached, measureKeyword: vi.fn(), searchField: vi.fn() }
})
vi.mock('@/lib/case-evidence', () => ({
  measureKeyword: (...args: unknown[]) => seam.measureKeyword(...args),
  searchField: (...args: unknown[]) => seam.searchField(...args),
  CapReached: seam.CapReached,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const KEYWORD: SearchKeyword = {
  keyword: 'wework collapse',
  volume: 50,
  competition: 40,
  overall: 50,
  estimatedMonthlySearch: 1000,
  growthPct: 0,
}
const FIELD: FieldCheck = {
  keyword: 'wework collapse',
  checkedAt: '2026-12-01T12:00:00.000Z',
  results: [],
}

const BRIEF: SearchBrief = SearchBriefSchema.parse({
  subject: 'WeWork',
  measuredAt: '2026-11-02T12:00:00.000Z',
  targetKeyword: KEYWORD,
  secondaryKeywords: [],
  searchedQuestions: [],
  outliers: [],
  titlePatterns: [],
  toldAlready: [],
  angleOptions: [],
  chosenAngle: null,
  formatKey: null,
  fit: null,
  searchedTitles: [],
  otherLanguages: [],
  recommendedAngle: null,
  recommendationReason: null,
  ownAngle: false,
})

describeDb('recheckDemandAction', () => {
  let channelId = ''
  let projectId = ''
  let caseId = ''

  beforeEach(async () => {
    seam.measureKeyword.mockReset()
    seam.searchField.mockReset()
    await seed(db)
    const channel = await createChannel(db, {
      name: 'Demand',
      handle: null,
      slug: `dm-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, language: 'en', formats: [defaultFormat('Main')] },
    })
    channelId = channel.id
    const kase = await createCase(db, { title: 'WeWork', category: 'collapse', channelId })
    caseId = kase.id
    projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'WeWork' })).id
  })

  // This file's own rows go in the order the db suites use; the shared fixture is never touched.
  afterEach(async () => {
    vi.restoreAllMocks()
    await deleteProject(db, projectId)
    await db.delete(cases).where(eq(cases.id, caseId))
    await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, channelId))
    await db.delete(channelBibles).where(eq(channelBibles.channelId, channelId))
    await db.delete(channels).where(eq(channels.id, channelId))
  })

  const quietErrors = () => vi.spyOn(console, 'error').mockImplementation(() => {})

  const setBrief = (value: SearchBrief | null) =>
    db.update(projects).set({ searchBrief: value }).where(eq(projects.id, projectId))

  it('measures then checks the field and stores both', async () => {
    await setBrief(BRIEF)
    seam.measureKeyword.mockResolvedValue(KEYWORD)
    seam.searchField.mockResolvedValue(FIELD)

    expect(await recheckDemandAction(projectId)).toEqual({
      ok: true,
      message: 'Demand re-checked.',
    })
    expect(seam.measureKeyword).toHaveBeenCalledWith(
      'wework collapse',
      channelId,
      'demand-recheck',
      projectId,
    )
    expect(seam.searchField).toHaveBeenCalledWith(
      'wework collapse',
      channelId,
      'demand-recheck',
      projectId,
    )
    const checks = await listDemandChecks(db, projectId)
    expect(checks).toHaveLength(1)
    expect(checks[0]).toMatchObject({ keyword: KEYWORD, field: FIELD, skipped: [] })
  })

  it('stores a capped measure as a skip and still reports ok', async () => {
    await setBrief(BRIEF)
    seam.measureKeyword.mockRejectedValue(new seam.CapReached('cap'))
    seam.searchField.mockResolvedValue(FIELD)

    expect(await recheckDemandAction(projectId)).toEqual({
      ok: true,
      message: 'Re-checked, but the demand was skipped: credit cap.',
    })
    const checks = await listDemandChecks(db, projectId)
    expect(checks[0]).toMatchObject({
      keyword: null,
      field: FIELD,
      skipped: ['demand: credit cap'],
    })
  })

  it('says the field check was skipped when only that one failed', async () => {
    await setBrief(BRIEF)
    seam.measureKeyword.mockResolvedValue(KEYWORD)
    quietErrors()
    seam.searchField.mockRejectedValue(new Error('boom'))

    expect(await recheckDemandAction(projectId)).toEqual({
      ok: true,
      message: 'Re-checked, but the field check was skipped: VidIQ failed.',
    })
    expect((await listDemandChecks(db, projectId))[0]).toMatchObject({
      keyword: KEYWORD,
      field: null,
      skipped: ['field check: VidIQ failed'],
    })
  })

  it('records no figures as a skip of its own, not as a failure', async () => {
    await setBrief(BRIEF)
    seam.measureKeyword.mockResolvedValue(null)
    seam.searchField.mockResolvedValue(FIELD)

    expect(await recheckDemandAction(projectId)).toEqual({
      ok: true,
      message: 'Re-checked, but the demand was skipped: VidIQ had no figures.',
    })
    expect((await listDemandChecks(db, projectId))[0]).toMatchObject({
      keyword: null,
      field: FIELD,
      skipped: ['demand: VidIQ had no figures'],
    })
  })

  it('stores both skips and fails when both calls fail', async () => {
    await setBrief(BRIEF)
    quietErrors()
    seam.measureKeyword.mockRejectedValue(new Error('down'))
    seam.searchField.mockRejectedValue(new seam.CapReached('cap'))

    expect(await recheckDemandAction(projectId)).toEqual({
      ok: false,
      error: 'Nothing was re-checked: VidIQ failed.',
    })
    expect((await listDemandChecks(db, projectId))[0]).toMatchObject({
      keyword: null,
      field: null,
      skipped: ['demand: VidIQ failed', 'field check: credit cap'],
    })
  })

  it('refuses an unknown project, no brief and no target without a seam call', async () => {
    expect(await recheckDemandAction('01J0000000000000000000ZZZZ')).toEqual({
      ok: false,
      error: 'Unknown project',
    })
    expect(await recheckDemandAction(projectId)).toEqual({
      ok: false,
      error: 'This project has no research to re-check.',
    })
    await setBrief({ ...BRIEF, targetKeyword: null })
    expect(await recheckDemandAction(projectId)).toEqual({
      ok: false,
      error: "This project's research has no target keyword.",
    })
    expect(seam.measureKeyword).not.toHaveBeenCalled()
    expect(seam.searchField).not.toHaveBeenCalled()
    expect(await listDemandChecks(db, projectId)).toHaveLength(0)
  })

  it('refuses an archived channel before any spend', async () => {
    await setBrief(BRIEF)
    await archiveChannel(db, channelId)
    expect(await recheckDemandAction(projectId)).toEqual({
      ok: false,
      error: 'This channel is archived',
    })
    expect(seam.measureKeyword).not.toHaveBeenCalled()
  })

  it('keeps only the newest ten after eleven re-checks', async () => {
    await setBrief(BRIEF)
    seam.measureKeyword.mockResolvedValue(KEYWORD)
    seam.searchField.mockResolvedValue(FIELD)
    for (let i = 0; i < 11; i++) await recheckDemandAction(projectId)
    expect(await listDemandChecks(db, projectId)).toHaveLength(10)
  })
})
