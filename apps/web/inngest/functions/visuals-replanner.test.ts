// @vitest-environment node

import {
  castMembers,
  createScriptVersion,
  deleteCastMember,
  deleteProjectSet,
  dismissCastMember,
  dismissProjectSet,
  FIXTURE_PROJECT_ID,
  getProject,
  insertCastMember,
  insertProjectSet,
  listCastMembers,
  listProjectNotices,
  listProjectSets,
  listShotSlots,
  projectSets,
  replaceNotices,
  replaceShotList,
  requireTestDatabase,
  runEvents,
  saveChapter,
  seed,
  setCastPhotos,
  setProjectDirection,
  setProjectStage,
  clearVoiceResped,
  setProjectVoiceSpeed,
  setVisualsJob,
  setVisualsPhase,
  shotSlots,
  truncateRunMirror,
  updateProjectSet,
  updateSlotBrief,
} from '@boom-busters/db'
import { mockDirectorsBook } from '@boom-busters/providers'
import { eq } from 'drizzle-orm'
import { BridgeAnswerPending, BudgetExceededError, newId, noticesFor } from '@boom-busters/schemas'
import type { ShotBrief } from '@boom-busters/schemas'
import type * as Notices from '@/lib/notices'
import { InngestTestEngine } from '@inngest/test'
import type * as Db from '@boom-busters/db'
import type * as Storage from '@/lib/storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { forgetRunRows } from '../middleware/run-mirror'
import { bookKept, replannerFailure, visualsReplanner } from './visuals-replanner'

/**
 * The visuals-replanner against the real database, in mock-provider mode
 * (decision 252): `shots` replaces the plan and keeps the owner's book,
 * `direction` replaces the book and leaves the plan alone, and neither runs
 * outside the plan checkpoint.
 */

vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))

// The frozen bible's castMode, set per test; every other read is the real one.
const frozenCastMode = vi.hoisted(() => ({ value: undefined as 'real' | 'invented' | undefined }))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const actual = await importOriginal<typeof Db>()
  return {
    ...actual,
    channelForProject: async (...args: Parameters<typeof actual.channelForProject>) => {
      const frozen = await actual.channelForProject(...args)
      return frozenCastMode.value
        ? { ...frozen, bible: { ...frozen.bible, castMode: frozenCastMode.value } }
        : frozen
    },
  }
})
// A portrait is bought only where it can be kept, and CI configures no bucket:
// the portrait tests say there is one, every other test reads the environment.
const bucket = vi.hoisted(() => ({ configured: false }))
vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof Storage>()
  return { ...actual, storageConfigured: () => bucket.configured || actual.storageConfigured() }
})
// The portrait provider and storage, never paid for here.
const portraitCalls = vi.hoisted(() => ({
  generate: vi.fn(),
  store: vi.fn(),
}))
vi.mock('@/lib/cast-portraits', () => ({
  generatePortraitCandidates: portraitCalls.generate,
  storeCastPortrait: portraitCalls.store,
}))
const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

// The stop is asserted, not stored; recording an answer's repairs stays real.
const recordStop = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof Notices>()),
  recordStop,
}))

describe('replannerFailure (decision 293)', () => {
  it('puts a dead redraft on the Direction card', () => {
    expect(replannerFailure('direction')).toEqual({
      title: 'The redraft failed',
      subject: { subject: 'direction' },
    })
  })

  it('keeps the fix and re-plan titles on the project', () => {
    expect(replannerFailure('repair')).toEqual({ title: 'The fix failed' })
    expect(replannerFailure('shots')).toEqual({ title: 'The re-plan failed' })
  })
})

describe('bookKept (decision 293)', () => {
  it('keeps a reason that ends in the letter s whole', () => {
    expect(bookKept('the plan names no shots')).toBe(
      'the plan names no shots. The book you had is kept.',
    )
  })

  it('drops a trailing full stop and spaces before adding its own', () => {
    expect(bookKept('the answer was cut off. ')).toBe(
      'the answer was cut off. The book you had is kept.',
    )
  })
})

const describeDb = requireTestDatabase() ? describe : describe.skip

/**
 * A text-only design (decision 295), as the visuals-runner tests use: it shows
 * no digit, so it passes whatever the fixture's claims say.
 */
const TEXT_DESIGN = {
  source: `function Graphic(props) {
  const frame = Remotion.useCurrentFrame()
  const { durationInFrames } = Remotion.useVideoConfig()
  const opacity = Remotion.interpolate(frame, [0, 12], [0, 1], { easing: motion.ease.enter, extrapolateRight: 'clamp' })
  const spacing = Remotion.interpolate(frame, [0, durationInFrames], [0, 0.08], { easing: motion.ease.linear })
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: props.brand.colors.background }}>
      <div style={{ opacity, letterSpacing: spacing + 'em', color: props.brand.colors.textPrimary, fontFamily: props.brand.fonts.heading, fontSize: 120 }}>
        The money is gone
      </div>
    </div>
  )
}`,
  title: 'The money is gone',
  facts: [],
}

function replanEvent(
  op: 'direction' | 'shots' | 'repair',
  jobId?: string,
  extra: Record<string, unknown> = {},
): [{ name: string; data: Record<string, unknown> }] {
  return [
    {
      name: 'visuals/replan.requested',
      data: { projectId: FIXTURE_PROJECT_ID, op, ...(jobId ? { jobId } : {}), ...extra },
    },
  ]
}

describeDb('visuals-replanner (mock mode)', () => {
  let engine: InngestTestEngine

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: visualsReplanner })
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'By June, the auditors could not find the money.',
      estRuntimeSec: 30,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: {
          type: 'stock',
          coversText: 'old',
          description: 'old plan',
          motion: { kind: 'static' },
          transition: 'cut',
          query: 'old',
          rejectionCriteria: [],
        },
        startMs: 0,
        durationMs: 5000,
      },
    ])
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setProjectDirection(db, FIXTURE_PROJECT_ID, {
      ...mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 }),
      visualThesis: 'owner edit',
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    frozenCastMode.value = undefined
    bucket.configured = false
  })

  describe('invented cast portraits (spec section 4)', () => {
    beforeEach(async () => {
      portraitCalls.generate.mockReset()
      portraitCalls.store.mockReset()
      portraitCalls.generate.mockResolvedValue([{ sourceUrl: 'u', width: 1, height: 1 }])
      for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
        await deleteCastMember(db, member.id)
      }
      frozenCastMode.value = 'invented'
      bucket.configured = true
    })
    afterEach(async () => {
      for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
        await deleteCastMember(db, member.id)
      }
    })

    it('makes portraits for new characters after a redraft', async () => {
      const { result } = await engine.execute({ events: replanEvent('direction') })
      expect(result).toMatchObject({ outcome: 'redrafted' })
      expect(portraitCalls.generate).toHaveBeenCalledWith(
        expect.objectContaining({ name: '[mock] Maya', kind: 'invented' }),
        'front',
      )
    })

    it('makes portraits for characters the stored book gained, before a re-plan', async () => {
      const book = mockDirectorsBook({ caseTitle: 'x', chapterCount: 1, castMode: 'invented' })
      await setProjectDirection(db, FIXTURE_PROJECT_ID, { ...book, visualThesis: 'owner edit' })
      const { result } = await new InngestTestEngine({ function: visualsReplanner }).execute({
        events: replanEvent('shots'),
      })
      expect(result).toMatchObject({ outcome: 'replanned' })
      expect(portraitCalls.generate).toHaveBeenCalledWith(
        expect.objectContaining({ name: '[mock] Maya' }),
        'front',
      )
    })
  })

  it('op shots replaces the slots and keeps the owner’s book', async () => {
    const { result } = await engine.execute({ events: replanEvent('shots') })
    expect(result).toMatchObject({ outcome: 'replanned' })

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.length).toBeGreaterThan(0)
    expect(slots.every((slot) => slot.brief['description'] !== 'old plan')).toBe(true)
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).toMatchObject({
      visualThesis: 'owner edit',
    })
  })

  /**
   * Guards the re-plan side of the production chain (decision 275): op
   * 'shots' loads the project's sets in `load-plan-inputs`
   * (`sets.map(({ name, look, layout }) => ...)` around line 165 of
   * `visuals-replanner.ts`) and carries them through `planChapterSlots` into
   * `chapterShotListRequest`. Only a live-model call actually builds and
   * sends that request; mock mode (the rest of this block) never calls
   * `buildShotListRequest` at all, so it cannot catch a hop that quietly
   * drops `layout` back to `{ name, look }`.
   */
  it("threads a set's room inventory into the live re-plan shot-list request (decision 275)", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    // A leftover "Boardroom" from an earlier run (project sets are not
    // truncated in `beforeEach`) would fail the insert below with a
    // duplicate-name error.
    for (const existing of await listProjectSets(db, FIXTURE_PROJECT_ID)) {
      if (existing.name === 'Boardroom') await deleteProjectSet(db, existing.id)
    }
    const set = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Boardroom',
      look: 'dark wood panelling, one window',
    })
    await updateProjectSet(db, set.id, { layout: 'North wall: three tall windows.' })

    try {
      callLlm.mockReset()
      callLlm.mockResolvedValue({
        text: JSON.stringify({
          slots: [
            {
              paragraphIndex: 0,
              seconds: 6,
              brief: {
                type: 'stock',
                coversText: 'By June, the auditors could not find the money.',
                description: 'An empty audit office at dusk.',
                shotSize: 'wide',
                motion: { kind: 'static' },
                transition: 'cut',
                query: 'empty office dusk',
                rejectionCriteria: [],
              },
            },
          ],
        }),
      })

      const { result } = await engine.execute({ events: replanEvent('shots') })
      expect(result).toMatchObject({ outcome: 'replanned' })

      const shotListCall = callLlm.mock.calls.find(
        ([request]) => (request as { task?: string }).task === 'shotlist',
      )
      const prefix =
        (shotListCall?.[0] as { messages?: { content?: string }[] } | undefined)?.messages?.[0]
          ?.content ?? ''
      expect(prefix).toContain('- Boardroom\n  North wall: three tall windows.')
      expect(prefix).not.toContain('dark wood panelling, one window')
    } finally {
      for (const existing of await listProjectSets(db, FIXTURE_PROJECT_ID)) {
        if (existing.name === 'Boardroom') await deleteProjectSet(db, existing.id)
      }
    }
  })

  it("collects a chapter's re-plan the bridge is still writing in a later step (decision 513)", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    let asks = 0
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task?: string }) => {
      if (request.task === 'shotlist' && (asks += 1) === 1) {
        return Promise.reject(new BridgeAnswerPending('still writing'))
      }
      return Promise.resolve({
        text: JSON.stringify({
          slots: [
            {
              paragraphIndex: 0,
              seconds: 6,
              brief: {
                type: 'stock',
                coversText: 'By June, the auditors could not find the money.',
                description: 'An empty audit office at dusk.',
                shotSize: 'wide',
                motion: { kind: 'static' },
                transition: 'cut',
                query: 'empty office dusk',
                rejectionCriteria: [],
              },
            },
          ],
        }),
      })
    })

    const { result } = await engine.execute({ events: replanEvent('shots') })
    expect(result).toMatchObject({ outcome: 'replanned' })
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.map((slot) => slot.brief['description'])).toEqual([
      'An empty audit office at dusk.',
    ])
    // Every ask named the chapter's first call; the run id before the slash
    // is the run's own in production, a new one per execution in the engine.
    const scopes = callLlm.mock.calls
      .filter(([request]) => (request as { task?: string }).task === 'shotlist')
      .map(([, options]) => (options as { bridgeJob?: { scope: string } }).bridgeJob?.scope)
    expect(scopes.length).toBeGreaterThanOrEqual(2)
    for (const scope of scopes) expect(scope).toMatch(/^\w+\/replan-0:plan$/)
  })

  /**
   * Decision 529: Re-plan shot list plans as the visuals run does. A film of
   * `chapters` chapters titled `Part-<c>-title`, each of `paragraphs`
   * paragraphs; `plan` answers a chapter's shot list given its number, and
   * `design` answers every graphic request given the request as text.
   */
  async function replanFilm(input: {
    chapters: number
    paragraphs: number
    plan: (chapter: number) => Promise<{ text: string }>
    design?: (asked: string) => Promise<{ text: string }>
  }) {
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    for (let index = 0; index < input.chapters; index += 1) {
      await saveChapter(db, {
        scriptId: script.id,
        index,
        title: `Part-${index}-title`,
        contentMd: Array.from(
          { length: input.paragraphs },
          (_, n) => `Paragraph ${n} of part ${index}.`,
        ).join('\n\n'),
        estRuntimeSec: 30,
      })
    }
    await setProjectDirection(
      db,
      FIXTURE_PROJECT_ID,
      mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: input.chapters, cast: [] }),
    )
    callLlm.mockReset()
    callLlm.mockImplementation(async (request: { task: string }) => {
      const asked = JSON.stringify(request)
      if (request.task === 'graphics') {
        return input.design ? input.design(asked) : { text: JSON.stringify(TEXT_DESIGN) }
      }
      if (request.task !== 'shotlist') return { text: '{}' }
      const chapter =
        Array.from({ length: input.chapters }, (_, n) => n).find((n) =>
          asked.includes(`Part-${n}-title`),
        ) ?? 0
      return input.plan(chapter)
    })
  }
  const slotOf = (chapter: number, n: number, type: 'stock' | 'graphic') => ({
    paragraphIndex: n,
    seconds: 6,
    brief:
      type === 'stock'
        ? {
            type: 'stock',
            coversText: `Paragraph ${n} of part ${chapter}.`,
            description: `s${chapter}-${n}`,
            motion: { kind: 'static' },
            transition: 'cut',
            query: `part ${chapter}`,
            rejectionCriteria: [],
          }
        : {
            type: 'graphic',
            coversText: `Paragraph ${n} of part ${chapter}.`,
            description: `g${chapter}-${n}`,
            motion: { kind: 'static' },
            transition: 'cut',
            intent: 'The money is simply gone.',
          },
  })
  const planOf = (chapter: number, types: ('stock' | 'graphic')[]) => ({
    text: JSON.stringify({ slots: types.map((type, n) => slotOf(chapter, n, type)) }),
  })
  const descriptions = async () =>
    (await listShotSlots(db, FIXTURE_PROJECT_ID)).map(
      (slot) => (slot.brief as { description: string }).description,
    )
  const budgetStop = (operation: string) =>
    new BudgetExceededError({
      provider: 'anthropic',
      operation,
      budgetUsd: 5,
      monthSpendUsd: 5,
      estimateUsd: 0.05,
    })
  const notified = () =>
    vi.mocked(notify).mock.calls.map(([n]) => (n as { title: string; body: string }).body)
  /**
   * Mocks each named step with a handler that records the id and writes
   * nothing. With lanes the test engine re-runs step bodies many times, and a
   * sweep of real store steps runs it out of memory (the visuals-runner tests
   * do the same).
   */
  function recording(ids: string[], ran: string[]) {
    return ids.map((id) => ({
      id,
      handler: () => {
        ran.push(id)
        return 0
      },
    }))
  }

  it('re-plans the chapters in lanes and keeps chapter order (decision 529)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    let inFlight = 0
    let peak = 0
    // Chapter 0 answers last, so finishing order is the reverse of chapter order.
    await replanFilm({
      chapters: 6,
      paragraphs: 1,
      plan: async (chapter) => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, (5 - chapter) * 40))
        inFlight -= 1
        return planOf(chapter, ['stock'])
      },
    })

    await engine.executeStep('replace-plan', { events: replanEvent('shots') })

    expect(peak).toBeGreaterThan(1)
    expect(await descriptions()).toEqual(['s0-0', 's1-0', 's2-0', 's3-0', 's4-0', 's5-0'])
  })

  it('keeps a chapter on its old shots when its new plan leaves narration uncovered, and says what was dropped (2026-12-17)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await replanFilm({
      chapters: 2,
      paragraphs: 3,
      plan: (chapter) => Promise.resolve(planOf(chapter, ['stock', 'stock', 'stock'])),
    })
    await engine.executeStep('replace-plan', { events: replanEvent('shots') })
    expect(await descriptions()).toEqual(['s0-0', 's0-1', 's0-2', 's1-0', 's1-1', 's1-2'])

    // The second re-plan: chapter 2's first two shots come back as stills with
    // no prompt, as the embarrassing-moments film's did, and are dropped.
    const shotlist = callLlm.getMockImplementation()!
    callLlm.mockImplementation(async (request: { task: string }) => {
      if (request.task !== 'shotlist') return shotlist(request)
      const chapter = JSON.stringify(request).includes('Part-1-title') ? 1 : 0
      const slots = [0, 1, 2].map((n) => {
        const slot = slotOf(chapter, n, 'stock')
        const brief = { ...slot.brief, description: `n${chapter}-${n}` }
        return chapter === 1 && n < 2
          ? {
              ...slot,
              brief: {
                type: 'still',
                coversText: brief.coversText,
                description: brief.description,
              },
            }
          : { ...slot, brief }
      })
      return { text: JSON.stringify({ slots }) }
    })
    vi.mocked(notify).mockClear()

    const { result } = await new InngestTestEngine({ function: visualsReplanner }).execute({
      events: replanEvent('shots'),
    })

    expect(result).toMatchObject({ outcome: 'replanned' })
    expect(await descriptions()).toEqual(['n0-0', 'n0-1', 'n0-2', 's1-0', 's1-1', 's1-2'])
    expect(notified().at(-1)).toContain('2 dropped as malformed')
    expect(notified().at(-1)).toMatch(
      /chapter 2 kept its old shots, since the new plan left \d+\.\d s of its narration with no shot/,
    )
    // The test engine may run a step body more than once; every copy says the same.
    const dropped = await db.select().from(runEvents).where(eq(runEvents.kind, 'plan.dropped'))
    expect(dropped.length).toBeGreaterThan(0)
    for (const event of dropped) {
      expect(event.message).toMatch(/^2 planned shots dropped .*: chapter 2, 2 \(brief\./)
    }
  })

  it("a budget gate in one chapter's shot list keeps the old plan and designs nothing (decision 529)", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await replanFilm({
      chapters: 6,
      paragraphs: 1,
      plan: (chapter) =>
        chapter === 3
          ? Promise.reject(budgetStop('llm.shotlist'))
          : Promise.resolve(planOf(chapter, ['graphic'])),
    })

    const { result } = await engine.execute({ events: replanEvent('shots') })

    expect(result).toMatchObject({ outcome: 'over-budget' })
    expect(await descriptions()).toEqual(['old plan'])
    expect(callLlm.mock.calls.some(([request]) => request.task === 'graphics')).toBe(false)
  })

  describe('the re-sped flag (voice speed)', () => {
    const resped = async () => (await getProject(db, FIXTURE_PROJECT_ID))?.voiceRespedAt ?? null

    beforeEach(async () => {
      await setProjectVoiceSpeed(db, FIXTURE_PROJECT_ID, 1.1, { resped: true })
    })
    afterEach(async () => {
      await clearVoiceResped(db, FIXTURE_PROJECT_ID)
    })

    it('clears the flag in its own step after the new plan is saved', async () => {
      await engine.executeStep('replace-plan', { events: replanEvent('shots') })
      expect(await resped()).not.toBeNull()

      await new InngestTestEngine({ function: visualsReplanner }).executeStep('clear-resped', {
        events: replanEvent('shots'),
      })
      expect(await resped()).toBeNull()
    })

    it('clears the flag on a whole re-plan', async () => {
      const { result } = await engine.execute({ events: replanEvent('shots') })
      expect(result).toMatchObject({ outcome: 'replanned' })
      expect(await resped()).toBeNull()
    })

    it('keeps the flag when the re-plan stops before replace-plan', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      await replanFilm({
        chapters: 2,
        paragraphs: 1,
        plan: (chapter) =>
          chapter === 1
            ? Promise.reject(budgetStop('llm.shotlist'))
            : Promise.resolve(planOf(chapter, ['stock'])),
      })

      const { result } = await engine.execute({ events: replanEvent('shots') })

      expect(result).toMatchObject({ outcome: 'over-budget' })
      expect(await resped()).not.toBeNull()
    })

    it('leaves the flag alone for a direction redraft', async () => {
      await engine.execute({ events: replanEvent('direction') })
      expect(await resped()).not.toBeNull()
    })
  })

  it('saves the new plan before any graphic is designed (decision 529)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await replanFilm({
      chapters: 1,
      paragraphs: 2,
      plan: (chapter) => Promise.resolve(planOf(chapter, ['graphic', 'stock'])),
    })

    await engine.executeStep('replace-plan', { events: replanEvent('shots') })

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.map((slot) => slot.type)).toEqual(['graphic', 'stock'])
    expect((slots[0]?.brief as { code?: unknown }).code).toBeUndefined()
    expect(callLlm.mock.calls.some(([request]) => request.task === 'graphics')).toBe(false)
  })

  it('designs every graphic across lanes onto the new plan (decision 529)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await replanFilm({
      chapters: 2,
      paragraphs: 3,
      plan: (chapter) => Promise.resolve(planOf(chapter, ['graphic', 'graphic', 'graphic'])),
    })
    vi.mocked(notify).mockClear()
    const ran: string[] = []
    const stores = [0, 1].flatMap((c) => [0, 1, 2].map((n) => `replan-graphic-${c}-${n}-store`))
    const ids = [
      ...stores,
      'replan-graphic-stopped-store',
      'replan-graphic-0-store',
      'replan-graphic-1-store',
    ]

    await engine.executeStep('replan-notify', {
      events: replanEvent('shots'),
      steps: recording(ids, ran),
    })

    // Each graphic stored in its own step, and none stopped.
    expect([...ran].sort()).toEqual([...stores].sort())
    expect(await descriptions()).toEqual(['g0-0', 'g0-1', 'g0-2', 'g1-0', 'g1-1', 'g1-2'])
    expect(notified().at(-1)).toContain('6 slots planned from the saved direction')
    expect(notified().at(-1)).not.toContain('not designed')
  })

  it('keeps the new plan when the budget stops the designer, each stopped graphic saying why (decision 529)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    // Lane 1 holds the film's graphics 1 and 5: g0-1 and g1-2.
    await replanFilm({
      chapters: 2,
      paragraphs: 3,
      plan: (chapter) => Promise.resolve(planOf(chapter, ['graphic', 'graphic', 'graphic'])),
      design: (asked) =>
        asked.includes('Paragraph 1 of part 0')
          ? Promise.reject(budgetStop('llm.graphics'))
          : Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }),
    })
    vi.mocked(notify).mockClear()

    await engine.executeStep('replan-notify', { events: replanEvent('shots') })

    // The re-plan landed: the old plan is gone.
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    const byName = new Map(
      slots.map((slot) => [(slot.brief as { description: string }).description, slot.brief]),
    )
    expect(byName.has('old plan')).toBe(false)
    for (const name of ['g0-1', 'g1-2']) {
      expect(byName.get(name)).toMatchObject({
        designIssue: expect.stringMatching(/^the designer stopped/),
      })
    }
    for (const name of ['g0-0', 'g0-2', 'g1-0', 'g1-1']) {
      expect((byName.get(name) as { code?: unknown }).code).toBeDefined()
    }
    expect(notified().at(-1)).toContain('2 graphics not designed (the designer stopped part-way)')
  })

  it('op direction replaces the book and leaves the slots alone', async () => {
    const { result } = await engine.execute({ events: replanEvent('direction') })
    expect(result).toMatchObject({ outcome: 'redrafted' })

    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).not.toMatchObject({
      visualThesis: 'owner edit',
    })
    expect((await listShotSlots(db, FIXTURE_PROJECT_ID))[0]?.brief['description']).toBe('old plan')
  })

  describe('op direction, starting the cast and the sets over (decision 550)', () => {
    const setRows = () =>
      db
        .select({ name: projectSets.name, dismissedAt: projectSets.dismissedAt })
        .from(projectSets)
        .where(eq(projectSets.projectId, FIXTURE_PROJECT_ID))
    const castRows = () =>
      db
        .select({ name: castMembers.name, dismissedAt: castMembers.dismissedAt })
        .from(castMembers)
        .where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))

    beforeEach(async () => {
      await db.delete(projectSets).where(eq(projectSets.projectId, FIXTURE_PROJECT_ID))
      await db.delete(castMembers).where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
      const lobby = await insertProjectSet(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'The old lobby',
        look: 'marble',
      })
      await dismissProjectSet(db, lobby.id)
      const emad = await insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'Emad Mostaque',
        role: 'Founder',
      })
      await dismissCastMember(db, emad.id)
    })
    afterEach(async () => {
      await db.delete(projectSets).where(eq(projectSets.projectId, FIXTURE_PROJECT_ID))
      await db.delete(castMembers).where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
    })

    it('an ordinary redraft keeps what the producer removed', async () => {
      const { result } = await engine.execute({ events: replanEvent('direction') })
      expect(result).toMatchObject({ outcome: 'redrafted' })
      expect((await setRows()).filter((row) => row.dismissedAt !== null)).toHaveLength(1)
      expect((await castRows()).filter((row) => row.dismissedAt !== null)).toHaveLength(1)
    })

    it('a fresh redraft forgets it, and the book names none of it', async () => {
      const { result } = await engine.execute({
        events: replanEvent('direction', undefined, { fresh: true }),
      })
      expect(result).toMatchObject({ outcome: 'redrafted' })

      expect((await setRows()).filter((row) => row.dismissedAt !== null)).toEqual([])
      expect((await castRows()).filter((row) => row.dismissedAt !== null)).toEqual([])
      const book = (await getProject(db, FIXTURE_PROJECT_ID))?.direction as {
        locations: { name: string }[]
        principals: { name: string }[]
      }
      expect(book.locations.map((location) => location.name)).toEqual(['[mock] Headquarters'])
      expect(book.principals.map((principal) => principal.name)).not.toContain('Emad Mostaque')
      expect((await listProjectSets(db, FIXTURE_PROJECT_ID)).map((set) => set.name)).toEqual([
        '[mock] Headquarters',
      ])
    })
  })

  it('op direction: a book the bridge is still writing is collected in a later step (decision 524)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    const book = mockDirectorsBook({ caseTitle: 'collected', chapterCount: 1 })
    let asks = 0
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task?: string }) => {
      if (request.task === 'direction' && (asks += 1) === 1) {
        return Promise.reject(new BridgeAnswerPending('still writing'))
      }
      return Promise.resolve({ text: JSON.stringify(book) })
    })

    const { result } = await engine.execute({ events: replanEvent('direction') })
    expect(result).toMatchObject({ outcome: 'redrafted' })
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).toMatchObject({
      visualThesis: book.visualThesis,
    })
    // Every ask named the redraft's first call, so the collect found the same job.
    const scopes = callLlm.mock.calls
      .filter(([request]) => (request as { task?: string }).task === 'direction')
      .map(([, options]) => (options as { bridgeJob?: { scope: string } }).bridgeJob?.scope)
    expect(scopes.length).toBeGreaterThanOrEqual(2)
    for (const scope of scopes) expect(scope).toMatch(/^\w+\/redraft-book:answer$/)
  })

  it('op direction: two refused books stop the redraft and keep the stored book (decision 292)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    callLlm.mockResolvedValue({
      text: JSON.stringify({
        ...mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 }),
        motifs: ['the badge', 'the server rack'],
      }),
    })

    const { result } = await engine.execute({ events: replanEvent('direction') })
    expect(result).toMatchObject({ outcome: 'redraft-stopped' })
    expect(callLlm).toHaveBeenCalledTimes(2)
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).toMatchObject({
      visualThesis: 'owner edit',
    })
  })

  it('op direction: a redraft cut off twice says why on the Direction card, in the spec words (decision 293)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    recordStop.mockClear()
    callLlm.mockReset()
    callLlm.mockResolvedValue({ text: '{"visualThesis": "Half a b', truncated: true })

    const { result } = await engine.execute({ events: replanEvent('direction') })

    expect(result).toMatchObject({ outcome: 'redraft-stopped' })
    expect(callLlm).toHaveBeenCalledTimes(2)
    expect(callLlm.mock.calls[1]![1]).toMatchObject({ purpose: 'retry: cut off' })
    expect(recordStop).toHaveBeenCalledWith(
      { projectId: FIXTURE_PROJECT_ID, subject: 'direction', subjectId: null },
      'stopped',
      'The redraft stopped: the answer was cut off at its length limit. The book you had is kept.',
    )
    expect(vi.mocked(notify)).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'The redraft stopped',
        body: 'the answer was cut off at its length limit. The book you had is kept.',
      }),
    )
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).toMatchObject({
      visualThesis: 'owner edit',
    })
  })

  it('op direction: a trimmed book leaves its notice for the Direction card (decision 293)', async () => {
    const direction = {
      projectId: FIXTURE_PROJECT_ID,
      subject: 'direction' as const,
      subjectId: null,
    }
    await replaceNotices(db, direction, [])
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({
        ...mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 }),
        eraLocks: [{ span: '1995 to 2008', rules: 'CRT monitors on every desk. '.repeat(30) }],
      }),
    })

    const { result } = await engine.execute({ events: replanEvent('direction') })
    expect(result).toMatchObject({ outcome: 'redrafted' })

    const listed = noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'direction')
    expect(listed.map((notice) => [notice.kind, notice.message])).toEqual([
      ['trimmed', 'Trimmed to fit: era rule 1.'],
    ])
  })

  it('op direction: a clean redraft retires the last notice (decision 293)', async () => {
    const direction = {
      projectId: FIXTURE_PROJECT_ID,
      subject: 'direction' as const,
      subjectId: null,
    }
    await replaceNotices(db, direction, [
      { kind: 'trimmed', message: 'Trimmed to fit: era rule 1.' },
    ])

    // Mock mode: the mock book needs no repair.
    const { result } = await engine.execute({ events: replanEvent('direction') })
    expect(result).toMatchObject({ outcome: 'redrafted' })

    expect(noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'direction')).toEqual([])
  })

  it('refuses outside the plan checkpoint', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    const { result } = await engine.execute({ events: replanEvent('shots') })
    expect(result).toMatchObject({ outcome: 'not-in-plan' })
    expect((await listShotSlots(db, FIXTURE_PROJECT_ID))[0]?.brief['description']).toBe('old plan')
  })

  it('releases its own stamp when the re-plan lands (decision 286)', async () => {
    const jobId = newId()
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op: 'shots',
      jobId,
      startedAt: new Date().toISOString(),
    })
    await engine.execute({ events: replanEvent('shots', jobId) })
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toBeNull()
  })

  it('releases it on the early return outside the plan checkpoint too', async () => {
    const jobId = newId()
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op: 'shots',
      jobId,
      startedAt: new Date().toISOString(),
    })
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    const { result } = await engine.execute({ events: replanEvent('shots', jobId) })
    expect(result).toMatchObject({ outcome: 'not-in-plan' })
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toBeNull()
  })
})

describeDb('visuals-replanner op repair (decision 271)', () => {
  const SENTENCE = 'Mostaque told the investors the money was there.'
  const still = {
    type: 'still' as const,
    coversText: SENTENCE,
    description: 'A server rack.',
    shotSize: 'close' as const,
    prompt: 'A server rack in the dark.',
    motion: { kind: 'static' as const },
    transition: 'cut' as const,
  }
  const stock = {
    type: 'stock' as const,
    coversText: 'The money was gone.',
    description: 'An empty office.',
    shotSize: 'wide' as const,
    query: 'empty office',
    rejectionCriteria: [],
    motion: { kind: 'static' as const },
    transition: 'cut' as const,
  }
  let engine: InngestTestEngine
  let memberId: string
  let stillId: string
  let stockId: string

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: visualsReplanner })
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The exit',
      contentMd: SENTENCE,
      estRuntimeSec: 30,
    })
    // Another suite can leave a cast row behind for this project (its own
    // afterEach clears state that belongs to the next test's beforeEach
    // instead), and the name is unique per project, so `insertCastMember`
    // below would throw on a leftover "Emad Mostaque".
    for (const existing of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, existing.id)
    }
    const member = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    memberId = member.id
    await setCastPhotos(db, member.id, [
      {
        r2Key: `boom-busters/cast/${FIXTURE_PROJECT_ID}/a.jpg`,
        contentHash: 'a',
        mimeType: 'image/jpeg',
        width: 1000,
        height: 1200,
        view: 'front',
        origin: 'uploaded',
      },
    ])
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'still',
        brief: still,
        startMs: 0,
        durationMs: 5000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'stock',
        brief: stock,
        startMs: 5000,
        durationMs: 5000,
      },
    ])
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    stillId = slots[0]!.id
    stockId = slots[1]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setProjectDirection(
      db,
      FIXTURE_PROJECT_ID,
      mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 }),
    )
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await deleteCastMember(db, memberId)
  })

  it('rewrites only the flagged slot, with the photographed person put in', async () => {
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({
        briefs: [
          { ...still, prompt: 'Emad Mostaque at the boardroom table.', depicts: ['Emad Mostaque'] },
        ],
      }),
    })

    const { result } = await engine.execute({ events: replanEvent('repair') })

    expect(result).toMatchObject({ outcome: 'repaired', rewritten: 1 })
    expect(callLlm).toHaveBeenCalledTimes(1)
    expect(callLlm.mock.calls[0]?.[0]?.messages?.at(-1)?.content).toContain(
      'Emad Mostaque is named here and photographed',
    )
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.find((slot) => slot.id === stillId)?.brief).toMatchObject({
      depicts: ['Emad Mostaque'],
    })
    expect(slots.find((slot) => slot.id === stockId)?.brief).toMatchObject({
      description: 'An empty office.',
    })
    // Cleared, so its card carries no Fix note (decision 277).
    expect(slots.find((slot) => slot.id === stillId)?.retype).toBeNull()
  })

  // Decision 277: a rewrite that leaves the finding in place says so on the card.
  it('notes a rewritten slot that is still flagged, naming what is left', async () => {
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({ briefs: [{ ...still, prompt: 'A different server rack.' }] }),
    })

    const { result } = await engine.execute({ events: replanEvent('repair') })

    expect(result).toMatchObject({ outcome: 'repaired', rewritten: 1 })
    const stillNow = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find(
      (slot) => slot.id === stillId,
    )
    expect(stillNow?.retype).toMatchObject({ state: 'fix-note' })
    expect((stillNow?.retype as { note: string }).note).toMatch(
      /^Fix rewrote this brief, but it is still flagged: Emad Mostaque is named here/,
    )
    expect(vi.mocked(notify)).toHaveBeenCalledWith(
      expect.objectContaining({
        body: '0 fixed, 1 rewritten but still flagged. Each card says why.',
      }),
    )
  })

  it('may turn a stock slot naming the person into a still, since the producer pressed the button', async () => {
    await updateSlotBrief(db, stillId, { ...still, depicts: ['Emad Mostaque'] })
    await updateSlotBrief(db, stockId, { ...stock, coversText: SENTENCE })
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({
        briefs: [{ ...still, prompt: 'Emad Mostaque at the table.', depicts: ['Emad Mostaque'] }],
      }),
    })

    const { result } = await engine.execute({ events: replanEvent('repair') })

    expect(result).toMatchObject({ outcome: 'repaired', rewritten: 1 })
    const stockNow = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find(
      (slot) => slot.id === stockId,
    )
    expect(stockNow?.type).toBe('still')
  })

  it('keeps a stock slot stock when its only finding is not a person or a set, even if answered with a still', async () => {
    // Three wide pictures in a row: the stock slot is the third, so its one
    // finding is a size run, which never clears it to become a paid still.
    const chapterId = (await listShotSlots(db, FIXTURE_PROJECT_ID))[0]!.chapterId
    const wideStill = { ...still, shotSize: 'wide' as const, depicts: ['Emad Mostaque'] }
    const ledger = {
      ...still,
      shotSize: 'wide' as const,
      coversText: 'The money was there.',
      description: 'A ledger.',
      prompt: 'A ledger open on a desk.',
    }
    const row = (index: number, brief: ShotBrief) => ({
      chapterId,
      index,
      type: brief.type,
      brief,
      startMs: index * 5000,
      durationMs: 5000,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      row(0, wideStill),
      row(1, ledger),
      row(2, stock),
    ])
    callLlm.mockResolvedValueOnce({
      text: JSON.stringify({
        briefs: [{ ...still, shotSize: 'close', coversText: stock.coversText }],
      }),
    })

    const { result } = await engine.execute({ events: replanEvent('repair') })

    expect(callLlm).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ outcome: 'repaired', rewritten: 0 })
    const stockNow = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find((slot) => slot.index === 2)
    expect(stockNow?.type).toBe('stock')
    // Kept, and the card says why (decision 277).
    expect(stockNow?.retype).toEqual({
      state: 'fix-note',
      note: 'Fix kept this brief: the answer changed its format.',
    })
  })

  it('keeps every flagged slot with the reason when the repair answer is refused twice (decision 292)', async () => {
    callLlm.mockResolvedValue({ text: 'no json here' })

    const { result } = await engine.execute({ events: replanEvent('repair') })

    expect(result).toMatchObject({ outcome: 'repaired', rewritten: 0 })
    expect(callLlm).toHaveBeenCalledTimes(2)
    expect(callLlm.mock.calls[1]![1]).toMatchObject({ purpose: 'retry: refused' })
    const [stored] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(stored!.brief).toMatchObject({ prompt: still.prompt })
  })

  it('refuses outside the plan checkpoint', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    const { result } = await engine.execute({ events: replanEvent('repair') })
    expect(result).toMatchObject({ outcome: 'not-in-plan' })
    expect(callLlm).not.toHaveBeenCalled()
  })

  it('makes no model call in mock mode', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    const { result } = await engine.execute({ events: replanEvent('repair') })
    expect(result).toMatchObject({ outcome: 'repaired', rewritten: 0 })
    expect(callLlm).not.toHaveBeenCalled()
  })
})
