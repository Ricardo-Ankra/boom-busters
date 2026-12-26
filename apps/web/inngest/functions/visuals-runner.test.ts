// @vitest-environment node

import {
  createScriptVersion,
  deleteCastMember,
  deleteProjectSet,
  FIXTURE_PROJECT_ID,
  getProject,
  insertCastMember,
  insertProjectSet,
  listCastMembers,
  listProjectSets,
  listShotSlots,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  seed,
  setCastPhotos,
  setProjectDirection,
  setProjectStage,
  clearVoiceResped,
  setProjectVoiceSpeed,
  setSlotResolution,
  setVisualsJob,
  setVisualsPhase,
  updateSlotBrief,
  shotSlots,
  truncateRunMirror,
  updateProjectSet,
  updateChannelSettings,
} from '@boom-busters/db'
import { eq } from 'drizzle-orm'
import { mockDirectorsBook } from '@boom-busters/providers'
import {
  BridgeAnswerPending,
  BudgetExceededError,
  DirectorsBookSchema,
  FIRST_CHANNEL_ID,
  newId,
  SubscriptionBridgeUnavailableError,
} from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import type * as Db from '@boom-busters/db'
import type * as Storage from '@/lib/storage'
import type { NewShotSlot } from '@boom-busters/db'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { visualsReviewModel } from '@/lib/visuals-review'
import { tookTooLong } from '../lib/bridge-jobs'
import { visualsOtherSteps } from '../lib/slot-steps'
import { forgetRunRows } from '../middleware/run-mirror'
import { visualsRunner } from './visuals-runner'

/**
 * The visuals-runner against the real database, in mock-provider mode
 * (decision 252): the Director's Book is drafted before the first chapter is
 * planned, the plan is written against it, and the run parks on the plan.
 * The park would wait 30 days, so the test answers it with "no decision".
 */

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))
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
// A plan too big for a step per graphic is impractical to build here, so the
// fit check can be forced to say no (decision 517). Off, it is the real one.
const slotSteps = vi.hoisted(() => ({ forceNoFit: false, others: [] as number[] }))
vi.mock('../lib/slot-steps', async (importOriginal) => {
  const real = await importOriginal<
    Record<string, unknown> & { perSlotStepsFit: (slots: number, other: number) => boolean }
  >()
  return {
    ...real,
    perSlotStepsFit: (slots: number, other: number) => {
      slotSteps.others.push(other)
      return slotSteps.forceNoFit ? false : real.perSlotStepsFit(slots, other)
    },
  }
})

// Still batches are sent, collected and planned by `lib/still-batches.ts`, which has its
// own suite; here its three entry points are fakes the tests steer. The default plan
// sends nothing, so every other test in this file runs the instant path as before.
const stillBatches = vi.hoisted(() => ({
  plan: vi.fn(),
  send: vi.fn(),
  collect: vi.fn(),
}))
vi.mock('../lib/still-batches', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return {
    ...real,
    planStillBatches: stillBatches.plan,
    sendStillBatch: stillBatches.send,
    collectStillBatch: stillBatches.collect,
  }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

/**
 * A text-only design (decision 295): it shows no digit, so it passes whatever
 * the fixture's claims say, and a slow drift keeps every stretch of it moving.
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

describeDb('visuals-runner (mock mode)', () => {
  let engine: InngestTestEngine

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: visualsRunner })
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    stillBatches.plan.mockReset()
    stillBatches.send.mockReset()
    stillBatches.collect.mockReset()
    stillBatches.plan.mockImplementation(async (_projectId: string, owed: { id: string }[]) => ({
      batches: [],
      instant: owed.map((slot) => slot.id),
      adopt: [],
    }))
    await db.delete(shotSlots)
    await setProjectDirection(db, FIXTURE_PROJECT_ID, null)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'By June, the auditors could not find the money.\n\nThe trail led to Manila.',
      estRuntimeSec: 30,
    })
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    frozenCastMode.value = undefined
    slotSteps.forceNoFit = false
    slotSteps.others = []
    // Settings are a global singleton, not scoped to this test's project:
    // the route-stamping tests below repoint `modelRouting` and must put it
    // back, or a later file inherits a routing no still model answers to.
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      modelRouting: {
        stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
        stillsLikeness: null,
      },
    })
  })

  it('drafts the book, plans against it, and parks on the plan', async () => {
    // `step.waitForEvent` is non-runnable in the harness (see the demo-pipeline
    // test), so the run is driven up to the step that opens the plan park and
    // the database is read from there.
    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project?.direction).toMatchObject({ motifs: expect.any(Array) })
    expect(project?.visualsPhase).toBe('plan')

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.length).toBeGreaterThan(0)
    expect(slots.some((slot) => (slot.brief as { shotSize?: string }).shotSize)).toBe(true)
  })

  it('clears the re-sped flag once the first plan is saved', async () => {
    await setProjectVoiceSpeed(db, FIXTURE_PROJECT_ID, 1.1, { resped: true })
    try {
      await engine.executeStep('save-shot-list', {
        events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      })
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.voiceRespedAt).not.toBeNull()

      await new InngestTestEngine({ function: visualsRunner }).executeStep('clear-resped', {
        events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      })
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.voiceRespedAt).toBeNull()
    } finally {
      await clearVoiceResped(db, FIXTURE_PROJECT_ID)
    }
  })

  describe('invented cast portraits (spec section 4)', () => {
    async function clearCast(): Promise<void> {
      for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
        await deleteCastMember(db, member.id)
      }
    }
    beforeEach(async () => {
      portraitCalls.generate.mockReset()
      portraitCalls.store.mockReset()
      await clearCast()
      frozenCastMode.value = 'invented'
      bucket.configured = true
    })
    afterEach(async () => {
      bucket.configured = false
      await clearCast()
    })

    const park = () =>
      new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
        events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      })

    it('makes each due portrait after the book seeds the cast and before the shot list', async () => {
      const seen: { cast: string[]; slots: number }[] = []
      portraitCalls.generate.mockImplementation(async () => {
        seen.push({
          cast: (await listCastMembers(db, FIXTURE_PROJECT_ID)).map((m) => m.name),
          slots: (await listShotSlots(db, FIXTURE_PROJECT_ID)).length,
        })
        return [{ sourceUrl: 'u', width: 1, height: 1 }]
      })

      await park()

      expect(portraitCalls.generate).toHaveBeenCalledWith(
        expect.objectContaining({ name: '[mock] Maya', kind: 'invented' }),
        'front',
      )
      expect(portraitCalls.store).toHaveBeenCalled()
      // The cast existed (the book had run) and no slot did (the plan had not).
      expect(seen[0]).toEqual({ cast: ['[mock] Maya'], slots: 0 })
    })

    it('finishes the plan when a portrait fails', async () => {
      portraitCalls.generate.mockRejectedValue(new Error('refused'))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)

      await park()

      expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsPhase).toBe('plan')
      expect((await listShotSlots(db, FIXTURE_PROJECT_ID)).length).toBeGreaterThan(0)
    })

    it('makes no portrait for a real-cast channel', async () => {
      frozenCastMode.value = 'real'
      await park()
      expect(portraitCalls.generate).not.toHaveBeenCalled()
    })
  })

  it('counts timing notes in the plan summary', async () => {
    const covers = 'By June, the auditors could not find the money.'
    const slot = (seconds: number) => ({
      paragraphIndex: 0,
      seconds,
      brief: {
        type: 'stock',
        coversText: covers,
        description: 'An empty audit office at dusk.',
        shotSize: 'wide',
        motion: { kind: 'static' },
        transition: 'cut',
        query: 'empty office dusk',
        rejectionCriteria: [],
      },
    })
    vi.stubEnv('MOCK_PROVIDERS', '')
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    stubDirectionAndShotList(book, { slots: [slot(1), slot(5)] })
    vi.mocked(notify).mockClear()

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const bodies = vi.mocked(notify).mock.calls.map(([n]) => (n as { body: string }).body)
    expect(bodies.some((body) => / · \d+ timing notes? · nothing fetched yet/.test(body))).toBe(
      true,
    )
  })

  it('reuses an owner-edited book instead of redrafting it', async () => {
    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })
    const drafted = DirectorsBookSchema.parse((await getProject(db, FIXTURE_PROJECT_ID))?.direction)
    await setProjectDirection(db, FIXTURE_PROJECT_ID, {
      ...drafted,
      visualThesis: 'edited by the owner',
    })

    const again = new InngestTestEngine({ function: visualsRunner })
    await again.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).toMatchObject({
      visualThesis: 'edited by the owner',
    })
  })

  /**
   * Routing (decision 264): the runner stores NO route. `shot_slots.route`
   * holds the owner's explicit choice and nothing else, so the Settings
   * default keeps moving every planned slot; the rule is re-derived where it
   * is read, and the board shows it as the planned default. Live-model mode
   * here, not mock, because `mockShotList` never plans a "still" brief.
   *
   * `callLlm` answers by request task rather than by call order: the harness
   * cannot drive `step.waitForEvent`, so `executeStep` may replay the
   * function from the top more than once before it settles on the named
   * step, and a call-order queue would starve on the replay.
   */
  function stubDirectionAndShotList(book: unknown, plan: { slots: unknown[] }): void {
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task: string }) => {
      if (request.task === 'direction') return Promise.resolve({ text: JSON.stringify(book) })
      return Promise.resolve({ text: JSON.stringify(plan) })
    })
  }

  /**
   * Guards the whole production chain (decision 275): a set's room inventory
   * is loaded in `load-cast-and-sets` (`sets.map(({ name, look, layout }) =>
   * ...)`), carried through `planChapterSlots` into
   * `chapterShotListRequest`, and only shows up in the live model's prompt
   * if every hop in that chain keeps `layout` rather than quietly dropping
   * it back to `{ name, look }`. Live-model mode, like the routing tests
   * above, because mock mode never calls `buildShotListRequest` at all.
   */
  it("threads a set's room inventory into the live shot-list request (decision 275)", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    // A leftover "Boardroom" from an earlier run of this suite (project sets
    // are not truncated in `beforeEach`, unlike the script and cast) would
    // otherwise fail the insert below with a duplicate-name error.
    for (const existing of await listProjectSets(db, FIXTURE_PROJECT_ID)) {
      if (existing.name === 'Boardroom') await deleteProjectSet(db, existing.id)
    }
    const set = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Boardroom',
      look: 'dark wood panelling, one window',
    })
    await updateProjectSet(db, set.id, { layout: 'North wall: three tall windows.' })

    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    stubDirectionAndShotList(book, {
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
    })

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const shotListCall = callLlm.mock.calls.find(
      ([request]) => (request as { task?: string }).task === 'shotlist',
    )
    const prefix =
      (shotListCall?.[0] as { messages?: { content?: string }[] } | undefined)?.messages?.[0]
        ?.content ?? ''
    expect(prefix).toContain('- Boardroom\n  North wall: three tall windows.')
    expect(prefix).not.toContain('dark wood panelling, one window')
  })

  /**
   * A new film, or one whose sets were all removed, has none until the book's
   * step seeds them from its locations. The first plan must be written with
   * those sets, not with the empty list read before the book existed.
   */
  it("plans the first chapter with the sets the book's step has just seeded", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    // No sets at all when the stage starts, as on a new film or one whose
    // sets the producer removed (project sets survive between tests).
    for (const existing of await listProjectSets(db, FIXTURE_PROJECT_ID)) {
      await deleteProjectSet(db, existing.id)
    }
    const room = `Back office ${newId().slice(-6)}`
    const drafted = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    const book = {
      ...drafted,
      locations: [{ name: room, look: 'fluorescent strip lights, grey filing cabinets' }],
    }
    stubDirectionAndShotList(book, {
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
    })

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    expect((await listProjectSets(db, FIXTURE_PROJECT_ID)).map((set) => set.name)).toContain(room)
    const shotListCall = callLlm.mock.calls.find(
      ([request]) => (request as { task?: string }).task === 'shotlist',
    )
    const prefix =
      (shotListCall?.[0] as { messages?: { content?: string }[] } | undefined)?.messages?.[0]
        ?.content ?? ''
    // The book also lists its locations, so the bare name proves nothing: the
    // planner's own Sets section is sent only when the film has sets.
    const setsSection = prefix.slice(prefix.indexOf('Sets (the rooms this film returns to'))
    expect(prefix).toContain('Sets (the rooms this film returns to')
    expect(setsSection).toContain(`- ${room}`)
  })

  it('derives the likeness route for a still of a photographed person, storing none', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      modelRouting: {
        stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
        stillsLikeness: { provider: 'fal', model: 'fal-ai/flux/dev' },
      },
    })
    // A previous test's cast is not this test's business.
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, member.id)
    }
    const emad = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    await setCastPhotos(db, emad.id, [
      {
        r2Key: `boom-busters/cast/${FIXTURE_PROJECT_ID}/aaa.jpg`,
        contentHash: 'aaa',
        mimeType: 'image/jpeg',
        width: 1000,
        height: 1200,
        view: 'front',
        origin: 'uploaded',
      },
    ])

    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    stubDirectionAndShotList(book, {
      slots: [
        {
          paragraphIndex: 0,
          seconds: 6,
          brief: {
            type: 'still',
            coversText: 'By June, the auditors could not find the money.',
            description: 'Emad Mostaque at a desk, tense, dim light.',
            shotSize: 'medium',
            motion: { kind: 'static' },
            transition: 'cut',
            prompt: 'Emad Mostaque, the person in the reference photo, at a desk.',
            depicts: ['Emad Mostaque'],
          },
        },
      ],
    })

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.some((slot) => slot.type === 'still')).toBe(true)
    // Nothing is stamped; the board derives it and offers it as the default.
    expect(slots.every((slot) => slot.route === null)).toBe(true)

    const board = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    const still = board.chapters.flatMap((chapter) => chapter.slots).find((s) => s.type === 'still')
    expect(still?.route).toBeNull()
    expect(still?.derivedRoute).toEqual({ provider: 'fal', model: 'fal-ai/flux/dev' })
  })

  it('leaves every planned slot without a route of its own', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      modelRouting: {
        stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
        stillsLikeness: { provider: 'fal', model: 'fal-ai/flux/dev' },
      },
    })
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, member.id)
    }

    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    stubDirectionAndShotList(book, {
      slots: [
        {
          paragraphIndex: 0,
          seconds: 6,
          brief: {
            type: 'still',
            coversText: 'By June, the auditors could not find the money.',
            description: 'An empty ledger on a desk, cool light.',
            shotSize: 'medium',
            motion: { kind: 'static' },
            transition: 'cut',
            prompt: 'An empty ledger on a desk, cool light.',
          },
        },
      ],
    })

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.length).toBeGreaterThan(0)
    expect(slots.every((slot) => slot.route === null)).toBe(true)
  })

  it('designs each planned graphic onto the saved plan (decisions 289, 295, 510)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    const planned = {
      paragraphIndex: 0,
      seconds: 6,
      brief: {
        type: 'graphic',
        coversText: 'By June, the auditors could not find the money.',
        description: 'The missing sum, large.',
        shotSize: 'graphic',
        motion: { kind: 'static' },
        transition: 'cut',
        intent: 'The money is simply gone.',
        intentRefs: [],
      },
    }
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task: string }) => {
      if (request.task === 'direction') return Promise.resolve({ text: JSON.stringify(book) })
      if (request.task === 'graphics') return Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) })
      return Promise.resolve({ text: JSON.stringify({ slots: [planned] }) })
    })

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const stored = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find((s) => s.type === 'graphic')
    expect(stored?.brief).toMatchObject({
      intent: 'The money is simply gone.',
      code: { version: 1, source: TEXT_DESIGN.source, title: 'The money is gone' },
    })
    const code = (stored?.brief as { code?: { compiled: string } }).code
    expect(code?.compiled).not.toContain('<div')
  })

  it('stores an undesigned graphic with its reason (decision 289)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task: string }) => {
      if (request.task === 'direction') return Promise.resolve({ text: JSON.stringify(book) })
      // Never a usable design: both attempts are refused.
      if (request.task === 'graphics')
        return Promise.resolve({ text: '{"scene": {"elements": []}}' })
      return Promise.resolve({
        text: JSON.stringify({
          slots: [
            {
              paragraphIndex: 0,
              seconds: 6,
              brief: {
                type: 'graphic',
                coversText: 'By June, the auditors could not find the money.',
                description: 'd',
                motion: { kind: 'static' },
                transition: 'cut',
                intent: 'The money is gone.',
              },
            },
          ],
        }),
      })
    })

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const stored = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find((s) => s.type === 'graphic')
    expect(stored?.brief).toMatchObject({ designIssue: expect.stringMatching(/\S/) })
    expect((stored?.brief as { code?: unknown }).code).toBeUndefined()
  })

  /** A plan of one graphic and one stock shot, with the graphic designer answering `graphics`. */
  function planWithAGraphic(graphics: () => Promise<{ text: string }>) {
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task: string }) => {
      if (request.task === 'direction') return Promise.resolve({ text: JSON.stringify(book) })
      if (request.task === 'graphics') return graphics()
      return Promise.resolve({
        text: JSON.stringify({
          slots: [
            {
              paragraphIndex: 0,
              seconds: 6,
              brief: {
                type: 'graphic',
                coversText: 'By June, the auditors could not find the money.',
                description: 'The missing sum, large.',
                motion: { kind: 'static' },
                transition: 'cut',
                intent: 'The money is simply gone.',
              },
            },
            {
              paragraphIndex: 1,
              seconds: 6,
              brief: {
                type: 'stock',
                coversText: 'The trail led to Manila.',
                description: 'Manila skyline at dusk.',
                motion: { kind: 'static' },
                transition: 'cut',
                query: 'manila skyline dusk',
                rejectionCriteria: [],
              },
            },
          ],
        }),
      })
    })
  }

  /**
   * Decision 517. Two chapters of three paragraphs, each planned as three
   * graphics whose descriptions name them `g<chapter>-<n>`; the designer
   * answers `graphics` through `design`. Every `<id>-store` step is mocked, so
   * the steps that ran are the ones whose handler was called.
   */
  const SECOND_CHAPTER = 'The unravelling'
  const paragraphsOf = (chapter: number) =>
    [0, 1, 2].map((n) => `Paragraph ${n} of chapter ${chapter}.`)
  async function planOfTwoChapters(design: (describing: string) => Promise<{ text: string }>) {
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    for (const [index, title] of ['The audit', SECOND_CHAPTER].entries()) {
      await saveChapter(db, {
        scriptId: script.id,
        index,
        title,
        contentMd: paragraphsOf(index).join('\n\n'),
        estRuntimeSec: 30,
      })
    }
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2, cast: [] })
    callLlm.mockReset()
    callLlm.mockImplementation((request: { task: string }) => {
      const asked = JSON.stringify(request)
      if (request.task === 'direction') return Promise.resolve({ text: JSON.stringify(book) })
      if (request.task === 'graphics') return design(asked)
      const chapter = asked.includes(SECOND_CHAPTER) ? 1 : 0
      return Promise.resolve({
        text: JSON.stringify({
          slots: paragraphsOf(chapter).map((text, n) => ({
            paragraphIndex: n,
            seconds: 6,
            brief: {
              type: 'graphic',
              coversText: text,
              description: `g${chapter}-${n}`,
              motion: { kind: 'static' },
              transition: 'cut',
              intent: 'The money is simply gone.',
            },
          })),
        }),
      })
    })
  }
  /** Mocks each named step with a handler that records the id and writes nothing. */
  function recording(ids: string[], ran: string[]) {
    return ids.map((id) => ({
      id,
      handler: () => {
        ran.push(id)
        return 0
      },
    }))
  }
  it('designs every graphic of a plan with more graphics than lanes and stores each in its own step', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await planOfTwoChapters(() => Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }))
    vi.mocked(notify).mockClear()
    const ran: string[] = []
    const ids = [
      ...[0, 1].flatMap((c) => [0, 1, 2].map((n) => `graphic-${c}-${n}-store`)),
      'graphic-0-store',
      'graphic-1-store',
      'graphic-stopped-store',
    ]

    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      steps: recording(ids, ran),
    })

    expect([...ran].sort()).toEqual(ids.filter((id) => /^graphic-\d-\d-store$/.test(id)).sort())
    // Six graphics, none left undesigned.
    const bodies = vi.mocked(notify).mock.calls.map(([n]) => (n as { body: string }).body)
    expect(bodies.at(-1)).toContain('Shot plan ready · 6 slots')
    expect(bodies.at(-1)).not.toContain('not designed')
  })

  it('does not design a graphic whose stored brief changed since the plan (F1)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    // The graphic each design request is for: the first paragraph it names. The
    // test engine replays steps, so a graphic may be asked for more than once.
    const designed = new Set<string>()
    // Lane 1 holds g0-1, then g1-2. A run parked before this deploy meets g1-2
    // already moved on: it changes while g0-1 is designed, before g1-2's guard runs.
    await planOfTwoChapters(async (asked) => {
      designed.add(/Paragraph \d of chapter \d/.exec(asked)![0])
      if (asked.includes('Paragraph 1 of chapter 0')) {
        const slot = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find(
          (s) => (s.brief as { description?: string }).description === 'g1-2',
        )!
        await db
          .update(shotSlots)
          .set({ brief: { ...(slot.brief as object), designIssue: 'the designer stopped' } })
          .where(eq(shotSlots.id, slot.id))
      }
      return { text: JSON.stringify(TEXT_DESIGN) }
    })
    const ran: string[] = []
    const ids = [...[0, 1].flatMap((c) => [0, 1, 2].map((n) => `graphic-${c}-${n}-store`))]

    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      steps: recording(ids, ran),
    })

    // Five graphics designed; g1-2 was asked for nothing.
    expect([...designed].sort()).toEqual(
      [
        'Paragraph 0 of chapter 0',
        'Paragraph 1 of chapter 0',
        'Paragraph 2 of chapter 0',
        'Paragraph 0 of chapter 1',
        'Paragraph 1 of chapter 1',
      ].sort(),
    )
    // Its store step still runs, and writes nothing: the row it holds is not the planned one.
    expect([...ran].sort()).toEqual([...ids].sort())
    const slot = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find(
      (s) => (s.brief as { description?: string }).description === 'g1-2',
    )
    expect(slot?.brief).toMatchObject({ designIssue: 'the designer stopped' })
  })

  it('stores a chapter at a time when a step for every graphic would not fit (decision 517)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    slotSteps.forceNoFit = true
    await planOfTwoChapters(() => Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }))
    const ran: string[] = []
    const ids = [
      ...[0, 1].flatMap((c) => [0, 1, 2].map((n) => `graphic-${c}-${n}-store`)),
      'graphic-0-store',
      'graphic-1-store',
      'graphic-stopped-store',
    ]

    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      steps: recording(ids, ran),
    })

    expect([...ran].sort()).toEqual(['graphic-0-store', 'graphic-1-store'])
  })

  it('a plan with one graphic designs it; a plan with none opens the plan', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    planWithAGraphic(() => Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }))
    const ran: string[] = []
    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      steps: recording(['graphic-0-0-store', 'graphic-stopped-store', 'graphic-0-store'], ran),
    })
    expect(ran).toEqual(['graphic-0-0-store'])

    // No graphic: the mock plan has stock slots only.
    vi.stubEnv('MOCK_PROVIDERS', '1')
    const none: string[] = []
    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      steps: recording(['graphic-0-0-store', 'graphic-stopped-store', 'graphic-0-store'], none),
    })
    expect(none).toEqual([])
  })

  it("a bridge park in one lane stores the other lanes' designs and marks its own rows stopped", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    // Lane 1 holds the film's graphics 1 and 5: g0-1 and g1-2.
    await planOfTwoChapters((asked) =>
      asked.includes('Paragraph 1 of chapter 0')
        ? Promise.reject(
            new SubscriptionBridgeUnavailableError({
              provider: 'anthropic',
              operation: 'llm.graphics',
              reason: 'offline',
              message: 'The bridge is not reachable.',
            }),
          )
        : Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }),
    )

    vi.mocked(notify).mockClear()
    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    const byName = new Map(
      slots.map((slot) => [(slot.brief as { description: string }).description, slot.brief]),
    )
    for (const name of ['g0-1', 'g1-2']) {
      expect(byName.get(name)).toMatchObject({
        designIssue: expect.stringMatching(/^the designer stopped/),
      })
    }
    for (const name of ['g0-0', 'g0-2', 'g1-0', 'g1-1']) {
      expect((byName.get(name) as { code?: unknown }).code).toBeDefined()
    }
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.stageStatus).toBe('awaiting_review')
    // The plan card says why two graphics are not designed (ruling R2).
    const bodies = vi.mocked(notify).mock.calls.map(([n]) => (n as { body: string }).body)
    expect(bodies.at(-1)).toContain('2 graphics not designed (the designer stopped part-way)')
  })

  it('with a store a chapter, a bridge park still reaches the database through graphic-<c>-store', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    slotSteps.forceNoFit = true
    // Lane 1 holds the film's graphics 1 and 5: g0-1 and g1-2.
    await planOfTwoChapters((asked) =>
      asked.includes('Paragraph 1 of chapter 0')
        ? Promise.reject(
            new SubscriptionBridgeUnavailableError({
              provider: 'anthropic',
              operation: 'llm.graphics',
              reason: 'offline',
              message: 'The bridge is not reachable.',
            }),
          )
        : Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }),
    )

    vi.mocked(notify).mockClear()
    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    const byName = new Map(
      slots.map((slot) => [(slot.brief as { description: string }).description, slot.brief]),
    )
    for (const name of ['g0-1', 'g1-2']) {
      expect(byName.get(name)).toMatchObject({
        designIssue: expect.stringMatching(/^the designer stopped/),
      })
    }
    for (const name of ['g0-0', 'g0-2', 'g1-0', 'g1-1']) {
      expect((byName.get(name) as { code?: unknown }).code).toBeDefined()
    }
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.stageStatus).toBe('awaiting_review')
    // The plan card says why two graphics are not designed (ruling R2).
    const bodies = vi.mocked(notify).mock.calls.map(([n]) => (n as { body: string }).body)
    expect(bodies.at(-1)).toContain('2 graphics not designed (the designer stopped part-way)')
  })

  /**
   * Decision 517. Six chapters of one paragraph each, planned as one stock shot
   * named `s<chapter>`. `plan` answers a chapter's shot list, given its number.
   */
  async function planOfSixChapters(plan: (chapter: number) => Promise<unknown>) {
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    for (let index = 0; index < 6; index += 1) {
      await saveChapter(db, {
        scriptId: script.id,
        index,
        title: `Part-${index}-title`,
        contentMd: `Paragraph of part ${index}.`,
        estRuntimeSec: 30,
      })
    }
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 6, cast: [] })
    callLlm.mockReset()
    callLlm.mockImplementation(async (request: { task: string }) => {
      if (request.task === 'direction') return { text: JSON.stringify(book) }
      const asked = JSON.stringify(request)
      const chapter = [0, 1, 2, 3, 4, 5].find((n) => asked.includes(`Part-${n}-title`)) ?? 0
      return plan(chapter)
    })
  }
  const stockPlanOf = (chapter: number) => ({
    text: JSON.stringify({
      slots: [
        {
          paragraphIndex: 0,
          seconds: 6,
          brief: {
            type: 'stock',
            coversText: `Paragraph of part ${chapter}.`,
            description: `s${chapter}`,
            motion: { kind: 'static' },
            transition: 'cut',
            query: `part ${chapter}`,
            rejectionCriteria: [],
          },
        },
      ],
    }),
  })

  it('plans six chapters in lanes and keeps chapter order', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    let inFlight = 0
    let peak = 0
    // Chapter 0 answers last, so finishing order is the reverse of chapter order.
    await planOfSixChapters(async (chapter) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, (5 - chapter) * 40))
      inFlight -= 1
      return stockPlanOf(chapter)
    })

    await new InngestTestEngine({ function: visualsRunner }).executeStep('save-shot-list', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    expect(peak).toBeGreaterThan(1)
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.map((slot) => (slot.brief as { description: string }).description)).toEqual([
      's0',
      's1',
      's2',
      's3',
      's4',
      's5',
    ])
  })

  it("a budget gate in chapter 3 fails the stage with chapter 3's gate", async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    await planOfSixChapters((chapter) =>
      chapter === 3
        ? Promise.reject(
            new BudgetExceededError({
              provider: 'anthropic',
              operation: 'llm.shotlist',
              budgetUsd: 5,
              monthSpendUsd: 5,
              estimateUsd: 0.05,
            }),
          )
        : Promise.resolve(stockPlanOf(chapter)),
    )
    const ran: string[] = []
    const ids = ['shot-list-3-over-budget', ...[0, 1, 2].map((n) => `graphic-${n}-0-store`)]

    const { result } = await new InngestTestEngine({ function: visualsRunner }).execute({
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
      steps: recording(ids, ran),
    })

    expect(result).toMatchObject({ outcome: 'over-budget' })
    expect(ran).toEqual(['shot-list-3-over-budget'])
    expect(callLlm.mock.calls.some(([request]) => request.task === 'graphics')).toBe(false)
  })

  it('saves the plan before any graphic is designed (decision 510)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    planWithAGraphic(() => Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }))

    await engine.executeStep('save-shot-list', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    // Both shots are stored, and no designer has been asked yet.
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.map((slot) => slot.type)).toEqual(['graphic', 'stock'])
    expect((slots[0]?.brief as { code?: unknown }).code).toBeUndefined()
    expect(callLlm.mock.calls.some(([request]) => request.task === 'graphics')).toBe(false)
  })

  // A design step whose retries are spent is tested in `graphic-steps.test.ts`:
  // the test engine hands a throwing mocked step back as `undefined` data, not
  // as the StepError the SDK raises, so it cannot model one here.
  it('opens the plan with the graphics marked when the budget stops the designer (decision 510)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    planWithAGraphic(() =>
      Promise.reject(
        new BudgetExceededError({
          provider: 'anthropic',
          operation: 'llm.graphics',
          budgetUsd: 5,
          monthSpendUsd: 5,
          estimateUsd: 0.05,
        }),
      ),
    )

    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project?.stageStatus).toBe('awaiting_review')
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(slots.map((slot) => slot.type)).toEqual(['graphic', 'stock'])
    expect(slots[0]?.brief).toMatchObject({
      designIssue: expect.stringMatching(/^the designer stopped/),
    })
  })

  it('gives a graphic no run designed its reason as the fetch starts (decision 510)', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    planWithAGraphic(() => Promise.resolve({ text: JSON.stringify(TEXT_DESIGN) }))
    // The planning run saved the plan and was stopped before its sweep.
    await engine.executeStep('save-shot-list', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const resume = new InngestTestEngine({ function: visualsRunner })
    await resume.executeStep('load-plan', {
      events: [{ name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    const graphic = (await listShotSlots(db, FIXTURE_PROJECT_ID)).find((s) => s.type === 'graphic')
    expect(graphic?.brief).toMatchObject({
      designIssue: expect.stringMatching(/^the planning run ended before the designer reached/),
    })
  })

  // Decision 279: "Fetch visuals" after the planning run failed starts a run
  // at the fetch pass, so the plan, its choices and uploads are kept.
  it('starts at the fetch pass on a resume, keeping every planned slot', async () => {
    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })
    const planned = await listShotSlots(db, FIXTURE_PROJECT_ID)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'failed' })

    const resume = new InngestTestEngine({ function: visualsRunner })
    const { error } = await resume.executeStep('open-gate', {
      events: [{ name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    expect(error).toBeUndefined()
    const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(after.map((slot) => slot.id)).toEqual(planned.map((slot) => slot.id))
    expect(after.some((slot) => slot.status === 'resolved')).toBe(true)
    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project?.visualsPhase).toBe('board')
    expect(project?.stageStatus).toBe('awaiting_review')
  })

  it('counts no store step for a resume run, which runs no sweep (decision 517)', async () => {
    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'failed' })
    slotSteps.others = []

    await new InngestTestEngine({ function: visualsRunner }).executeStep('open-gate', {
      events: [{ name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    expect(slotSteps.others.length).toBeGreaterThan(0)
    for (const other of slotSteps.others) {
      expect(other).toBe(visualsOtherSteps({ chapters: 0, designedSlots: 0, storeEach: false }))
    }
  })

  // Decision 323: Back to visuals reopens the board and fetches nothing, even
  // for slots a fetch pass would owe work. Fetch visuals is the owner's call.
  it('fetches nothing on a reopen and opens the board as it stands', async () => {
    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })
    const planned = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(planned.some((slot) => slot.status === 'unresolved')).toBe(true)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'queued' })

    const reopen = new InngestTestEngine({ function: visualsRunner })
    const { error } = await reopen.executeStep('open-gate', {
      events: [
        { name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID, reopen: true } },
      ],
    })

    expect(error).toBeUndefined()
    const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
    expect(after.map((slot) => [slot.id, slot.status, slot.updatedAt])).toEqual(
      planned.map((slot) => [slot.id, slot.status, slot.updatedAt]),
    )
    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project?.visualsPhase).toBe('board')
    expect(project?.stageStatus).toBe('awaiting_review')
  })

  it('hands the fetch stamp over when it closes the gate (decision 286)', async () => {
    await engine.executeStep('open-plan-park', {
      events: [{ name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } }],
    })
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'failed' })
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op: 'fetch',
      jobId: newId(),
      startedAt: new Date().toISOString(),
    })

    const resume = new InngestTestEngine({ function: visualsRunner })
    await resume.executeStep('load-plan', {
      events: [{ name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID } }],
    })

    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toBeNull()
  })

  /**
   * The shot list as a bridge job: a chapter's plan the bridge is still
   * writing hands back `pending` with nothing stored, `shot-list-<n>-collect-<k>`
   * asks again for the same jobs, and one never answered stops the stage
   * saying which chapter, where it used to run into Vercel's 300 s (a 504).
   * A fresh engine for every execution: a second run on one replays the first's steps.
   */
  describe('shot lists as bridge jobs', () => {
    const fresh = () => new InngestTestEngine({ function: visualsRunner })
    const approved = (): [{ name: string; data: Record<string, unknown> }] => [
      { name: 'gate/voice.approved', data: { projectId: FIXTURE_PROJECT_ID } },
    ]
    const pending = (id: string) => ({ id, handler: () => ({ pending: true }) })
    const planned = {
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
    }
    const shotListJobs = () =>
      callLlm.mock.calls
        .filter(([request]) => (request as { task: string }).task === 'shotlist')
        .map(([, options]) => (options as { bridgeJob?: { scope: string } }).bridgeJob?.scope)

    /** Direction answers; the shot list answers with `onShotList`. */
    function stub(onShotList: () => Promise<unknown>): void {
      const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
      callLlm.mockReset()
      callLlm.mockImplementation((request: { task: string }) =>
        request.task === 'direction'
          ? Promise.resolve({ text: JSON.stringify(book) })
          : onShotList(),
      )
    }

    beforeEach(() => {
      vi.stubEnv('MOCK_PROVIDERS', '')
    })

    it('hands back a pending shot list, and the collect step asks the same job and plans from it', async () => {
      stub(() => Promise.reject(new BridgeAnswerPending('job-key')))
      const first = await fresh().executeStep('shot-list-0', { events: approved() })
      expect(first.result).toEqual({ pending: true, job: 'job-key' })
      expect(await listShotSlots(db, FIXTURE_PROJECT_ID)).toHaveLength(0)

      stub(() => Promise.resolve({ text: JSON.stringify({ slots: [planned] }) }))
      const collected = await fresh().executeStep('shot-list-0-collect-1', {
        events: approved(),
        steps: [pending('shot-list-0')],
      })
      expect(collected.result).toMatchObject({ ok: true, rejected: 0 })
      // The step part of the scope is the attempt's, never the collect's, so the bridge finds the job.
      expect(shotListJobs()).toEqual([expect.stringMatching(/\/shot-list-0:plan$/)])

      // And the run goes on to save what the collect planned, as before.
      await fresh().executeStep('open-plan-park', {
        events: approved(),
        steps: [pending('shot-list-0')],
      })
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      expect(slots).toHaveLength(1)
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsPhase).toBe('plan')
    })

    it("hands back a pending Director's Book, and the collect step drafts it from the same job (decision 524)", async () => {
      const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1, cast: [] })
      callLlm.mockReset()
      callLlm.mockImplementation(() => Promise.reject(new BridgeAnswerPending('book-job')))
      const first = await fresh().executeStep('directors-book', { events: approved() })
      expect(first.result).toEqual({ pending: true, job: 'book-job' })

      callLlm.mockReset()
      callLlm.mockImplementation(() => Promise.resolve({ text: JSON.stringify(book) }))
      const collected = await fresh().executeStep('directors-book-collect-1', {
        events: approved(),
        steps: [pending('directors-book')],
      })
      expect(collected.result).toMatchObject({
        ok: true,
        book: { visualThesis: book.visualThesis },
      })
      const scopes = callLlm.mock.calls
        .filter(([request]) => (request as { task: string }).task === 'direction')
        .map(([, options]) => (options as { bridgeJob?: { scope: string } }).bridgeJob?.scope)
      expect(scopes).toEqual([expect.stringMatching(/\/directors-book:answer$/)])
    })

    it('stops the stage naming the chapter when the bridge never answers', async () => {
      stub(() => Promise.reject(new Error('no call expected')))
      const { error } = await fresh().execute({
        events: approved(),
        steps: [
          pending('shot-list-0'),
          ...[1, 2, 3, 4].map((n) => pending(`shot-list-0-collect-${n}`)),
        ],
      })
      expect(JSON.stringify(error)).toContain(tookTooLong("Chapter 1's shot list"))
      expect(await listShotSlots(db, FIXTURE_PROJECT_ID)).toHaveLength(0)
    })

    it.each([
      [
        'a budget stop',
        () =>
          new BudgetExceededError({
            provider: 'anthropic',
            operation: 'llm.shotlist',
            budgetUsd: 5,
            monthSpendUsd: 5,
            estimateUsd: 0.01,
          }),
      ],
      [
        'a bridge that is not available',
        () =>
          new SubscriptionBridgeUnavailableError({
            provider: 'anthropic',
            operation: 'llm.shotlist',
            reason: 'offline',
            message: 'The bridge is not reachable.',
          }),
      ],
    ])('still parks the stage on the over-budget path for %s', async (_name, error) => {
      stub(() => Promise.reject(error()))
      const stopped = await fresh().executeStep('shot-list-0', { events: approved() })
      expect(stopped.result).toMatchObject({ ok: false })

      const parked = await fresh().executeStep('shot-list-0-over-budget', {
        events: approved(),
        steps: [{ id: 'shot-list-0', handler: () => stopped.result }],
      })
      expect(parked.result).toBeDefined()
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.stageStatus).toBe('failed')
    })

    it('goes on with an outcome stored before the deploy, asking nothing', async () => {
      // What a run parked before this change replays: an outcome, never pending.
      vi.stubEnv('MOCK_PROVIDERS', '1')
      const stored = await fresh().executeStep('shot-list-0', { events: approved() })
      expect(stored.result).toMatchObject({ ok: true })
      vi.stubEnv('MOCK_PROVIDERS', '')
      stub(() => Promise.reject(new Error('no call expected')))

      await fresh().executeStep('open-plan-park', {
        events: approved(),
        steps: [{ id: 'shot-list-0', handler: () => stored.result }],
      })
      expect(shotListJobs()).toEqual([])
      expect((await listShotSlots(db, FIXTURE_PROJECT_ID)).length).toBeGreaterThan(0)
    })
  })

  /**
   * Gemini still batches (batched stills design). `lib/still-batches.ts` is faked: the
   * runner's own part is the step shape, the waits, the order of the sends and what a
   * gate or a leftover does to the run. A fresh engine for every execution.
   */
  describe('still batches', () => {
    const MODEL = 'gemini-3.1-flash-image'
    const fresh = () => new InngestTestEngine({ function: visualsRunner })
    // A live Fetch visuals run is in the plan phase with its stage running (the runner
    // sets the phase, `closeReviewGate` the status); a replay after the gate is in `board`.
    beforeEach(async () => {
      await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'running' })
      await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    })
    const resume: [{ name: string; data: Record<string, unknown> }] = [
      { name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID } },
    ]
    const batchId = (n: number) => `0BATCH0000000000000000000${n}`
    const stillBrief = (n: number) => ({
      type: 'still' as const,
      coversText: `Still ${n}.`,
      description: `A still, number ${n}.`,
      motion: { kind: 'static' as const },
      transition: 'cut' as const,
      prompt: `A wide shot of an audit office, number ${n}.`,
      depicts: [],
      shotSize: 'wide' as const,
    })
    const stockBrief = (n: number) => ({
      type: 'stock' as const,
      coversText: `Stock ${n}.`,
      description: `An empty lobby, number ${n}.`,
      shotSize: 'wide' as const,
      motion: { kind: 'static' as const },
      transition: 'cut' as const,
      query: `empty lobby ${n}`,
      rejectionCriteria: [],
    })

    /** Stills first, then stock; returns the ids in that order. */
    async function seedBoard(
      stills: number,
      stocks: number,
    ): Promise<{
      stills: string[]
      stocks: string[]
    }> {
      const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
      const chapter = await saveChapter(db, {
        scriptId: script.id,
        index: 0,
        title: 'The audit',
        contentMd: 'By June, the auditors could not find the money.',
        estRuntimeSec: 30,
      })
      const rows: NewShotSlot[] = [
        ...Array.from({ length: stills }, (_, n) => ({
          type: 'still' as const,
          brief: stillBrief(n),
        })),
        ...Array.from({ length: stocks }, (_, n) => ({
          type: 'stock' as const,
          brief: stockBrief(n),
        })),
      ].map((row, index) => ({
        chapterId: chapter.id,
        index,
        type: row.type,
        brief: row.brief,
        startMs: index * 6000,
        durationMs: 6000,
      }))
      await replaceShotList(db, FIXTURE_PROJECT_ID, rows)
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      return {
        stills: slots.filter((slot) => slot.type === 'still').map((slot) => slot.id),
        stocks: slots.filter((slot) => slot.type === 'stock').map((slot) => slot.id),
      }
    }

    /** One batch of the given slots a group, everything else instant. */
    function planGroups(groups: string[][]): void {
      stillBatches.plan.mockImplementation(async (_projectId: string, owed: { id: string }[]) => {
        const taken = new Set(groups.flat())
        return {
          batches: groups.map((slotIds) => ({ model: MODEL, slotIds })),
          instant: owed.map((slot) => slot.id).filter((id) => !taken.has(id)),
          adopt: [],
        }
      })
    }

    /** Mocks each named step with a handler that records the id and resolves it. */
    const recording = (ids: string[], ran: string[]) =>
      ids.map((id) => ({
        id,
        handler: () => {
          ran.push(id)
          return { ok: true, status: 'resolved' }
        },
      }))

    /** Outside mock mode the keys check and the stock fetch are not for a unit test. */
    async function liveSteps(ids: string[], ran: string[]) {
      const board = (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((slot) => ({
        id: slot.id,
        brief: slot.brief,
        route: slot.route,
      }))
      return [
        { id: 'load-plan', handler: () => board },
        ...ids.map((id) => ({
          id,
          handler: () => {
            ran.push(id)
            return { ok: true, status: 'resolved' }
          },
        })),
      ]
    }

    // A mocked step result for a wait reaches the SDK as a promise and fails event
    // validation, so a wait cannot be answered through `steps`. Replacing
    // `ctx.step.waitForEvent` on the context can (publish-runner.test.ts does the same),
    // which is how the runs below get past a wait outside mock mode. The stub answers
    // with the settled event for the batch id its own `if` names, and records each call.
    const settledEvent = (id: string) => ({
      name: 'visuals/still-batch.settled',
      data: { projectId: FIXTURE_PROJECT_ID, batchId: id },
    })
    function answeringWaits(order: string[] = []) {
      const waits = vi.fn(async (name: string, options: { if: string }) => {
        order.push(name)
        return settledEvent(/"(.+)"/.exec(options.if)![1]!)
      })
      const engine = new InngestTestEngine({
        function: visualsRunner,
        transformCtx: (ctx) => ({ ...ctx, step: { ...ctx.step, waitForEvent: waits as never } }),
      })
      return { engine, waits }
    }

    it('in mock mode sends one batch and collects it with no wait, and the stock slots take a step each', async () => {
      const { stills, stocks } = await seedBoard(3, 2)
      planGroups([stills])
      stillBatches.send.mockResolvedValue({ ok: true, batchId: batchId(0) })
      stillBatches.collect.mockResolvedValue({ resolved: 3, refused: 0, leftovers: [] })
      const ran: string[] = []
      const resolveIds = stocks.map((id) => `resolve-${id}`)

      const { error } = await fresh().executeStep('open-gate', {
        events: resume,
        steps: [...recording([...resolveIds, 'still-batch-wait-0'], ran)],
      })

      expect(error).toBeUndefined()
      // Both stock slots resolved in their own steps; the wait never ran.
      expect([...ran].sort()).toEqual([...resolveIds].sort())
      expect(stillBatches.send).toHaveBeenCalledTimes(1)
      expect(stillBatches.collect).toHaveBeenCalledTimes(1)
      expect(stillBatches.collect).toHaveBeenCalledWith(batchId(0))
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsPhase).toBe('board')
    })

    it('registers its wait straight after its own send, on the batch id, for 25 hours', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      const { stills } = await seedBoard(3, 0)
      planGroups([stills])
      stillBatches.send.mockResolvedValue({ ok: true, batchId: batchId(0) })

      const { ctx } = await fresh().executeStep('still-batch-wait-0', {
        events: resume,
        steps: await liveSteps([], []),
      })

      expect(stillBatches.send).toHaveBeenCalledTimes(1)
      expect(ctx.step.waitForEvent).toHaveBeenCalledWith(
        'still-batch-wait-0',
        expect.objectContaining({
          timeout: '25h',
          if: `async.data.batchId == "${batchId(0)}"`,
        }),
      )
      // Nothing is collected before Google has settled the job.
      expect(stillBatches.collect).not.toHaveBeenCalled()
    })

    it('stops sending at a gate, collects the batches already sent and ends over-budget', async () => {
      const { stills } = await seedBoard(3, 0)
      planGroups([[stills[0]!], [stills[1]!], [stills[2]!]])
      stillBatches.send.mockImplementation(async (input: { n: number }) =>
        input.n === 1
          ? { ok: false, gate: { message: 'Over budget', provider: 'google' } }
          : { ok: true, batchId: batchId(input.n) },
      )
      stillBatches.collect.mockResolvedValue({ resolved: 1, refused: 0, leftovers: [] })

      const { result } = await fresh().execute({ events: resume })

      expect(result).toMatchObject({ outcome: 'over-budget' })
      expect(new Set(stillBatches.send.mock.calls.map(([input]) => input.n))).toEqual(
        new Set([0, 1]),
      )
      expect(stillBatches.collect).toHaveBeenCalledWith(batchId(0))
      expect(stillBatches.collect).not.toHaveBeenCalledWith(batchId(2))
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.stageStatus).toBe('failed')
    })

    it('outside mock mode: one send, one wait, one collect, the stock slots in their own steps, then the board opens', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      const { stills, stocks } = await seedBoard(3, 2)
      planGroups([stills])
      stillBatches.send.mockResolvedValue({ ok: true, batchId: batchId(0) })
      stillBatches.collect.mockResolvedValue({ resolved: 3, refused: 0, leftovers: [] })
      const ran: string[] = []
      const resolveIds = stocks.map((id) => `resolve-${id}`)
      const { engine, waits } = answeringWaits()

      const { error } = await engine.executeStep('open-gate', {
        events: resume,
        steps: await liveSteps(resolveIds, ran),
      })

      expect(error).toBeUndefined()
      expect([...ran].sort()).toEqual([...resolveIds].sort())
      expect(stillBatches.send).toHaveBeenCalledTimes(1)
      // The function replays as steps land, and a replay calls the stub again, so the
      // waits are counted by name; the collect is a step and is memoised.
      expect(new Set(waits.mock.calls.map(([name]) => name))).toEqual(
        new Set(['still-batch-wait-0']),
      )
      expect(stillBatches.collect).toHaveBeenCalledTimes(1)
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsPhase).toBe('board')
    })

    it('outside mock mode the settled event resolves the wait before the one collect', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      const { stills } = await seedBoard(2, 0)
      planGroups([stills])
      const order: string[] = []
      stillBatches.send.mockImplementation(async () => {
        order.push('send')
        return { ok: true, batchId: batchId(0) }
      })
      stillBatches.collect.mockImplementation(async () => {
        order.push('collect')
        return { resolved: 2, refused: 0, leftovers: [] }
      })
      const { engine, waits } = answeringWaits(order)

      await engine.executeStep('open-gate', { events: resume, steps: await liveSteps([], []) })

      expect([...new Set(order)]).toEqual(['send', 'still-batch-wait-0', 'collect'])
      expect(waits).toHaveBeenCalledWith(
        'still-batch-wait-0',
        expect.objectContaining({ timeout: '25h', if: `async.data.batchId == "${batchId(0)}"` }),
      )
      expect(stillBatches.collect).toHaveBeenCalledTimes(1)
      expect(stillBatches.collect).toHaveBeenCalledWith(batchId(0))
    })

    it('outside mock mode a gate on the second send still waits for and collects the first, and never sends the third', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      const { stills } = await seedBoard(3, 0)
      planGroups([[stills[0]!], [stills[1]!], [stills[2]!]])
      stillBatches.send.mockImplementation(async (input: { n: number }) =>
        input.n === 1
          ? { ok: false, gate: { message: 'Over budget', provider: 'google' } }
          : { ok: true, batchId: batchId(input.n) },
      )
      stillBatches.collect.mockResolvedValue({ resolved: 1, refused: 0, leftovers: [] })
      const order: string[] = []
      const { engine } = answeringWaits(order)

      const { result } = await engine.execute({ events: resume, steps: await liveSteps([], []) })

      expect(result).toMatchObject({ outcome: 'over-budget' })
      expect(new Set(stillBatches.send.mock.calls.map(([input]) => input.n))).toEqual(
        new Set([0, 1]),
      )
      expect([...new Set(order)]).toEqual(['still-batch-wait-0'])
      // The previous test's run may still be draining in the background and the harness
      // may run a handler again, so the batches collected are what count, not the calls.
      expect(new Set(stillBatches.collect.mock.calls.map(([id]) => id))).toEqual(
        new Set([batchId(0)]),
      )
    })

    it('draws a placeholder and a redrafted still instantly, and sends nothing, when a run parked at the gate replays in the board phase', async () => {
      const { stills } = await seedBoard(2, 0)
      // The memoised `load-plan` board: both slots as they stood when the run parked.
      const memoised = (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((slot) => ({
        id: slot.id,
        brief: slot.brief,
        route: slot.route,
      }))
      // One is a placeholder the owner left; the other was redrafted at the board.
      await setSlotResolution(db, stills[0]!, { candidates: [], status: 'placeholder' })
      await setSlotResolution(db, stills[1]!, {
        status: 'resolved',
        candidates: [],
        answered: { brief: memoised[1]!.brief, route: memoised[1]!.route },
      })
      await updateSlotBrief(db, stills[1]!, {
        ...(memoised[1]!.brief as ReturnType<typeof stillBrief>),
        prompt: 'A redrafted shot of the audit office.',
      })
      await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
      planGroups([stills])

      const { error, ctx } = await fresh().executeStep('open-gate', {
        events: resume,
        steps: [{ id: 'load-plan', handler: () => memoised }],
      })

      expect(error).toBeUndefined()
      expect(stillBatches.plan).not.toHaveBeenCalled()
      expect(stillBatches.send).not.toHaveBeenCalled()
      expect(stillBatches.collect).not.toHaveBeenCalled()
      // The pre-branch path: every owed slot goes through its own instant resolve step.
      for (const id of stills) {
        expect(ctx.step.run).toHaveBeenCalledWith(`resolve-${id}`, expect.any(Function))
      }
    })

    it('sends nothing for stills a run parked before this deploy already drew', async () => {
      const { stills } = await seedBoard(3, 0)
      // The memoised `load-plan` board still lists them as owed.
      const stale = (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((slot) => ({
        id: slot.id,
        brief: slot.brief,
        route: slot.route,
      }))
      for (const slot of stale) {
        await setSlotResolution(db, slot.id, {
          status: 'resolved',
          candidates: [],
          answered: { brief: slot.brief, route: slot.route },
        })
      }
      planGroups([stills])

      const { error } = await fresh().executeStep('open-gate', {
        events: resume,
        steps: [{ id: 'load-plan', handler: () => stale }],
      })

      expect(error).toBeUndefined()
      expect(stillBatches.plan).not.toHaveBeenCalled()
      expect(stillBatches.send).not.toHaveBeenCalled()
    })

    it('draws a collect leftover instantly through a still-batch-rescue step', async () => {
      const { stills } = await seedBoard(3, 0)
      planGroups([stills])
      stillBatches.send.mockResolvedValue({ ok: true, batchId: batchId(0) })
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      const leftover = slots.find((slot) => slot.id === stills[2])!
      stillBatches.collect.mockResolvedValue({
        resolved: 2,
        refused: 0,
        leftovers: [{ id: leftover.id, brief: leftover.brief, route: leftover.route }],
      })

      const { error, ctx } = await fresh().executeStep('open-gate', { events: resume })

      expect(error).toBeUndefined()
      expect(ctx.step.run).toHaveBeenCalledWith('still-batch-rescue-0-0', expect.any(Function))
      const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
      expect(after.find((slot) => slot.id === leftover.id)?.status).toBe('resolved')
    })

    it('still opens the board when a whole batch expired and every slot comes back as a leftover', async () => {
      const { stills } = await seedBoard(3, 0)
      planGroups([stills])
      stillBatches.send.mockResolvedValue({ ok: true, batchId: batchId(0) })
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      stillBatches.collect.mockResolvedValue({
        resolved: 0,
        refused: 0,
        leftovers: slots.map((slot) => ({ id: slot.id, brief: slot.brief, route: slot.route })),
      })

      const { error } = await fresh().executeStep('open-gate', { events: resume })

      expect(error).toBeUndefined()
      const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
      expect(after.every((slot) => slot.status === 'resolved')).toBe(true)
      expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsPhase).toBe('board')
    })

    it('draws the slots of a refused input file instantly and carries on sending', async () => {
      const { stills } = await seedBoard(2, 0)
      planGroups([[stills[0]!], [stills[1]!]])
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      stillBatches.send.mockImplementation(async (input: { n: number }) =>
        input.n === 0
          ? {
              ok: false,
              rejected: 'invalid file',
              slots: [{ id: slots[0]!.id, brief: slots[0]!.brief, route: slots[0]!.route }],
            }
          : { ok: true, batchId: batchId(1) },
      )
      stillBatches.collect.mockResolvedValue({ resolved: 1, refused: 0, leftovers: [] })

      const { error } = await fresh().executeStep('open-gate', { events: resume })

      expect(error).toBeUndefined()
      // The harness may run a step handler again while it replays parallel branches; the
      // real send is idempotent on (run, slots), so the batches sent are what count.
      expect(new Set(stillBatches.send.mock.calls.map(([input]) => input.n))).toEqual(
        new Set([0, 1]),
      )
      expect(new Set(stillBatches.collect.mock.calls.map(([id]) => id))).toEqual(
        new Set([batchId(1)]),
      )
      const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
      expect(after.find((slot) => slot.id === slots[0]!.id)?.status).toBe('resolved')
    })

    it('draws the slots a send could not prepare through a still-batch-rescue-<n>-prep step, beside the job', async () => {
      const { stills } = await seedBoard(3, 0)
      planGroups([stills])
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      const handed = slots[1]!
      stillBatches.send.mockResolvedValue({
        ok: true,
        batchId: batchId(0),
        instant: [{ id: handed.id, brief: handed.brief, route: handed.route }],
      })
      stillBatches.collect.mockResolvedValue({ resolved: 2, refused: 0, leftovers: [] })

      const { error, ctx } = await fresh().executeStep('open-gate', { events: resume })

      expect(error).toBeUndefined()
      expect(ctx.step.run).toHaveBeenCalledWith('still-batch-rescue-0-prep-0', expect.any(Function))
      const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
      expect(after.find((slot) => slot.id === handed.id)?.status).toBe('resolved')
    })

    it('waits for and collects a row an earlier run already sent', async () => {
      const { stills } = await seedBoard(2, 0)
      stillBatches.plan.mockResolvedValue({
        batches: [],
        instant: [],
        adopt: [{ batchId: batchId(7), slotIds: stills }],
      })
      stillBatches.collect.mockResolvedValue({ resolved: 2, refused: 0, leftovers: [] })

      const { error } = await fresh().executeStep('open-gate', { events: resume })

      expect(error).toBeUndefined()
      expect(stillBatches.send).not.toHaveBeenCalled()
      expect(stillBatches.collect).toHaveBeenCalledWith(batchId(7))
    })

    it("draws an adopted row's leftovers through a still-batch-rescue-adopt step", async () => {
      const { stills } = await seedBoard(2, 0)
      stillBatches.plan.mockResolvedValue({
        batches: [],
        instant: [],
        adopt: [{ batchId: batchId(7), slotIds: stills }],
      })
      const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
      const leftover = slots[1]!
      stillBatches.collect.mockResolvedValue({
        resolved: 1,
        refused: 0,
        leftovers: [{ id: leftover.id, brief: leftover.brief, route: leftover.route }],
      })

      const { error, ctx } = await fresh().executeStep('open-gate', { events: resume })

      expect(error).toBeUndefined()
      expect(ctx.step.run).toHaveBeenCalledWith(
        'still-batch-rescue-adopt-0-0',
        expect.any(Function),
      )
      const after = await listShotSlots(db, FIXTURE_PROJECT_ID)
      expect(after.find((slot) => slot.id === leftover.id)?.status).toBe('resolved')
    })

    it('plans nothing on a reopen', async () => {
      await seedBoard(2, 0)
      const { error } = await fresh().executeStep('open-gate', {
        events: [
          { name: 'visuals/fetch.resume', data: { projectId: FIXTURE_PROJECT_ID, reopen: true } },
        ],
      })
      expect(error).toBeUndefined()
      expect(stillBatches.plan).not.toHaveBeenCalled()
    })
  })

  // The copy-reused-shots step (decision 261) has no engine test: the run
  // cannot be driven past step.waitForEvent in this harness, even with the
  // wait stubbed (the limit demo-pipeline.test.ts describes). The step is one
  // line over copyReusedShots, which the db integration suite proves; the
  // refetcher guard, which has no wait in front of it, is proved in
  // slot-refetcher.test.ts.
})
