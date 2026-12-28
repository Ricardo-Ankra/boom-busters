// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StepError } from 'inngest'
import {
  BridgeAnswerPending,
  BudgetExceededError,
  GraphicBriefSchema,
  teaserTextHash,
} from '@boom-busters/schemas'
import type {
  GraphicCodePayload,
  PointPlanRecord,
  PointPlanShot,
  PointScript,
  PointVoiceRecord,
  TimelineSlot,
} from '@boom-busters/schemas'
import { POINT_CHAPTER_ID, pointGraphicWindow } from '@boom-busters/timeline'
import type * as Db from '@boom-busters/db'
import type * as GraphicDesign from '@/lib/graphic-design'

const designGraphic = vi.fn()
const reviewGraphic = vi.fn()
const loadGraphicContext = vi.fn()
vi.mock('@/lib/graphic-design', async (importOriginal) => ({
  ...(await importOriginal<typeof GraphicDesign>()),
  designGraphic: (...args: unknown[]) => designGraphic(...args),
  reviewGraphic: (...args: unknown[]) => reviewGraphic(...args),
  loadGraphicContext: (...args: unknown[]) => loadGraphicContext(...args),
}))
const pointGraphicContext = vi.fn()
vi.mock('./point-claims', () => ({
  pointGraphicContext: (...args: unknown[]) => pointGraphicContext(...args),
}))
vi.mock('./logo-library', () => ({
  codeLogoLibraryFor: async () =>
    new Map([['Acme', { r2Key: 'logos/acme.png', width: 300, height: 100 }]]),
}))
const listShotSlots = vi.fn()
const latestTimeline = vi.fn()
vi.mock('@boom-busters/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  listShotSlots: (...args: unknown[]) => listShotSlots(...args),
  latestTimeline: (...args: unknown[]) => latestTimeline(...args),
}))

import {
  designShortGraphics,
  keptNotices,
  NO_FILM_BRIEF_ISSUE,
  SHORT_GAVE_UP_ISSUE,
  shortClock,
} from './point-design'
import { DESIGN_COLLECTS_MAX } from './graphic-steps'

const CLAIM = '01J00000000000000000000001'
const OTHER_CLAIM = '01J00000000000000000000002'

/** Five one-sentence paragraphs of ten words, so every tenth word opens a phrase. */
const SCRIPT: PointScript = {
  title: 'The cash pile',
  paragraphs: (['hook', 'stakes', 'delivery', 'resolution', 'bridge'] as const).map(
    (phase, at) => ({
      phase,
      chapterIndex: 0,
      text: `${phase} one two three four five six seven eight ${at}.`,
    }),
  ),
}
const VOICE: PointVoiceRecord = {
  scriptVersion: 1,
  paragraphs: SCRIPT.paragraphs.map((p, at) => ({
    textHash: teaserTextHash(p.text),
    r2Key: `voice/${at}.wav`,
    durationMs: 4000,
    wordTimings: null,
  })),
}

const FILM_CODE = {
  version: 1,
  source: 'function Graphic() { return null }',
  compiled: 'function Graphic() {\n  return null;\n}\n',
  title: 'The film cash pile',
  facts: [],
  words: [{ text: 'film', atMs: 0 }],
  durationMs: 9000,
}
const SHORT_CODE = {
  ...FILM_CODE,
  source: 'function Graphic() { return 1 }',
  compiled: 'function Graphic() {\n  return 1;\n}\n',
  title: 'The Short cash pile',
  facts: [{ text: '$4bn', claimId: CLAIM }],
  words: [{ text: 'delivery', atMs: 0 }],
  durationMs: 5000,
}

const filmPayload: GraphicCodePayload = {
  kind: 'graphic-code',
  version: 1,
  compiled: FILM_CODE.compiled,
  title: FILM_CODE.title,
  words: FILM_CODE.words,
  durationMs: FILM_CODE.durationMs,
  logos: { Acme: { r2Key: 'logos/acme.png', width: 300, height: 100 } },
  claimIds: [OTHER_CLAIM],
}
const graphicSlot: TimelineSlot = {
  type: 'graphic',
  startMs: 0,
  durationMs: 9000,
  transition: 'cut',
  motion: { kind: 'static' },
  payload: filmPayload,
}
const photo = (name: string): TimelineSlot => ({
  type: 'still',
  startMs: 0,
  durationMs: 3000,
  transition: 'cut',
  motion: { kind: 'static' },
  payload: { kind: 'image', src: { r2Key: `stills/${name}.png` } },
})
const shot = (startWord: number, slot: TimelineSlot, over: Partial<PointPlanShot> = {}) => ({
  startWord,
  crop: 'centre' as const,
  motion: 'static' as const,
  slot,
  pending: null,
  ...over,
})
const plan = (shots: PointPlanShot[]): PointPlanRecord => ({
  shots,
  plannedFor: { scriptVersion: 1, voiceHash: 'v' },
})
/** A photo, the film's graphic over the delivery, and a photo for the bridge. */
const PLAN = plan([shot(0, photo('a')), shot(20, graphicSlot), shot(40, photo('b'))])

const FILM_ROW = {
  id: 'row-1',
  chapterId: 'chapter-1',
  type: 'graphic',
  brief: {
    type: 'graphic',
    coversText: 'The film said it its own way.',
    description: 'A pile of cash.',
    motion: { kind: 'static' },
    transition: 'cut',
    intent: 'The pile kept growing.',
    intentClaimIds: [CLAIM],
    code: FILM_CODE,
  },
}
const FILM_CONTEXT = {
  projectId: 'p',
  caseTitle: 'WeWork',
  claims: [],
  logos: [],
  paragraphs: [
    { chapterId: 'chapter-1', index: 0, text: 'film', startMs: 0, durationMs: 1, words: [] },
  ],
  chapterTitle: 'The money',
}

const steps: string[] = []
const run = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
  steps.push(id)
  return fn()
}
const designOf = (over: Partial<Parameters<typeof designShortGraphics>[1]> = {}) =>
  designShortGraphics(run, {
    projectId: 'p',
    script: SCRIPT,
    voice: VOICE,
    plan: PLAN,
    sourceChapters: [0],
    ...over,
  })

beforeEach(() => {
  steps.length = 0
  designGraphic.mockReset()
  reviewGraphic.mockReset()
  reviewGraphic.mockResolvedValue({ outcome: 'skipped', reason: 'switched off in Settings' })
  pointGraphicContext.mockReset()
  pointGraphicContext.mockResolvedValue({ ...FILM_CONTEXT, paragraphs: [] })
  loadGraphicContext.mockReset()
  loadGraphicContext.mockResolvedValue(FILM_CONTEXT)
  latestTimeline.mockReset()
  latestTimeline.mockResolvedValue(null)
  listShotSlots.mockReset()
  listShotSlots.mockResolvedValue([
    { id: 'row-0', chapterId: 'chapter-1', type: 'still', brief: {} },
    FILM_ROW,
  ])
})

describe("designShortGraphics: a Short's own graphics (decision 476)", () => {
  it("designs a lifted graphic from the Short's words, for 9:16, shown the film's design", async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    const result = await designOf({ runId: 'run-1' })
    if (!result.ok) throw new Error('unreachable')

    const clock = shortClock(SCRIPT, VOICE, PLAN)
    const at = clock.shots.findIndex((s) => s.slot?.payload.kind === 'graphic-code')
    const window = pointGraphicWindow(
      clock.shots,
      at,
      clock.narration.words,
      clock.narration.narrationEndMs,
    )
    const cues = clock.narration.words.slice(window.firstWord, window.cueEndWord + 1)

    expect(designGraphic).toHaveBeenCalledTimes(1)
    const [context, slot, options] = designGraphic.mock.calls[0]!
    // The film's context, its chapter read from the board row, with the Short's narration.
    expect(loadGraphicContext).toHaveBeenCalledWith('p', 'chapter-1')
    expect(context).toMatchObject({ caseTitle: 'WeWork', chapterTitle: 'The money' })
    expect(context.paragraphs).toEqual([
      {
        chapterId: POINT_CHAPTER_ID,
        index: 0,
        text: SCRIPT.paragraphs.map((p) => p.text).join('\n\n'),
        startMs: 0,
        durationMs: clock.narration.narrationEndMs,
        words: cues.map((word) => ({ text: word.text, startMs: word.startMs })),
      },
    ])
    // The window the compile plays the code in, on the Short's own words.
    expect(slot).toMatchObject({
      chapterId: POINT_CHAPTER_ID,
      startMs: window.startMs,
      durationMs: window.plannedMs,
      brief: { intent: 'The pile kept growing.', coversText: cues.map((w) => w.text).join(' ') },
    })
    expect(cues[0]!.text).toBe('delivery')
    expect(options).toEqual({
      firstOnly: true,
      frame: 'short',
      filmDesign: FILM_CODE,
      bridgeJobScope: 'run-1/short-graphic-0',
    })

    const designed = result.plan.shots[at]!
    expect(designed.shortDesign).toEqual({ outcome: 'designed' })
    expect(designed.slot!.type).toBe('graphic')
    expect(designed.slot!.payload).toEqual({
      ...filmPayload,
      version: SHORT_CODE.version,
      compiled: SHORT_CODE.compiled,
      title: SHORT_CODE.title,
      words: SHORT_CODE.words,
      durationMs: SHORT_CODE.durationMs,
      claimIds: [CLAIM, OTHER_CLAIM],
    })
    expect(result.changed).toBe(true)
    expect(result.kept).toEqual([])
    expect(steps).toEqual(['short-graphic-0', 'short-graphic-0-review'])
  })

  it('stores what the review made of the design, reviewing it in 9:16', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    reviewGraphic.mockResolvedValue({
      outcome: 'revised',
      code: { ...SHORT_CODE, title: 'Revised', review: 'revised' },
    })
    const result = await designOf()
    if (!result.ok) throw new Error('unreachable')
    const [, slot, options] = reviewGraphic.mock.calls[0]!
    expect(slot.brief.code).toEqual(SHORT_CODE)
    expect(options).toEqual({ frame: 'short', filmDesign: FILM_CODE })
    const designed = result.plan.shots.find((s) => s.shortDesign)!
    expect(designed.slot!.payload).toMatchObject({ title: 'Revised' })
  })

  it('collects a review the bridge was still writing, and stores it (decision 514)', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    reviewGraphic.mockRejectedValueOnce(new BridgeAnswerPending('job-1')).mockResolvedValueOnce({
      outcome: 'revised',
      code: { ...SHORT_CODE, title: 'Revised', review: 'revised' },
    })
    const result = await designOf({ runId: 'run-1' })
    if (!result.ok) throw new Error('unreachable')
    expect(steps).toEqual([
      'short-graphic-0',
      'short-graphic-0-review',
      'short-graphic-0-review-collect-1',
    ])
    for (const call of reviewGraphic.mock.calls) {
      expect(call[2].bridgeJob.scope).toBe('run-1/short-graphic-0-review')
    }
    const designed = result.plan.shots.find((s) => s.shortDesign)!
    expect(designed.slot!.payload).toMatchObject({ title: 'Revised' })
  })

  it('keeps the design as designed when the review is never answered (decision 514)', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    reviewGraphic.mockRejectedValue(new BridgeAnswerPending('job-1'))
    const result = await designOf({ runId: 'run-1' })
    if (!result.ok) throw new Error('unreachable')
    const designed = result.plan.shots.find((s) => s.shortDesign)!
    expect(designed.shortDesign).toMatchObject({ outcome: 'designed' })
    expect(designed.slot!.payload).toMatchObject({ title: SHORT_CODE.title })
  })

  it('gives no job to a caller without a run (decision 514)', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    await designOf()
    expect(reviewGraphic.mock.calls[0]![2].bridgeJob).toBeUndefined()
  })

  it('returns the plan paced as the compile paces it, pictures untouched', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    const result = await designOf()
    if (!result.ok) throw new Error('unreachable')
    const paced = shortClock(SCRIPT, VOICE, PLAN).shots
    expect(result.plan.shots.map((s) => s.startWord)).toEqual(paced.map((s) => s.startWord))
    expect(result.plan.shots.filter((s) => s.slot?.payload.kind === 'image')).toEqual(
      paced.filter((s) => s.slot?.payload.kind === 'image'),
    )
    expect(result.plan.plannedFor).toEqual(PLAN.plannedFor)
  })

  it('leaves a plan with no graphic, or one already tried, as it is, with no steps', async () => {
    const tried = plan([
      shot(0, photo('a')),
      shot(20, graphicSlot, { shortDesign: { outcome: 'kept', issue: 'earlier' } }),
      shot(40, photo('b')),
    ])
    const result = await designOf({ plan: tried, save: vi.fn() })
    expect(result).toMatchObject({ ok: true, changed: false })
    expect(designGraphic).not.toHaveBeenCalled()
    expect(steps).toEqual([])
    // A graphic an earlier run kept still says so on the card.
    if (!result.ok) throw new Error('unreachable')
    expect(result.kept).toEqual([expect.stringMatching(/could not be made: earlier$/)])
  })

  it('stores the plan after each graphic, so a later run reuses what was designed', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    const twice = plan([
      shot(0, photo('a')),
      shot(10, graphicSlot),
      shot(20, photo('b')),
      shot(30, { ...graphicSlot, payload: { ...filmPayload, title: 'Another' } }),
      shot(40, photo('c')),
    ])
    const saved: PointPlanRecord[] = []
    const result = await designOf({
      plan: twice,
      save: async (p) => {
        saved.push(structuredClone(p))
      },
    })
    if (!result.ok) throw new Error('unreachable')
    const graphics = result.plan.shots.filter((s) => s.shortDesign)
    expect(graphics.length).toBeGreaterThan(0)
    expect(steps.filter((id) => id.endsWith('-save'))).toHaveLength(graphics.length)
    expect(steps[2]).toBe('short-graphic-0-save')
    // The first save holds the first design and the rest of the plan as it was.
    const first = saved[0]!
    expect(first.shots).toHaveLength(result.plan.shots.length)
    expect(first.shots.filter((s) => s.shortDesign)).toHaveLength(1)
    expect(saved.at(-1)).toEqual(result.plan)
  })

  it("keeps the film's design with why when the Short's is refused twice", async () => {
    const retry = { call: 'retry: refused', issue: 'the figure is not cited' }
    designGraphic
      .mockResolvedValueOnce({ ok: false, issue: 'the figure is not cited', retry })
      .mockResolvedValueOnce({ ok: false, issue: 'the figure is still not cited' })
    const result = await designOf()
    if (!result.ok) throw new Error('unreachable')
    expect(designGraphic.mock.calls[1]![2]).toMatchObject({ resume: retry, frame: 'short' })
    expect(steps).toEqual(['short-graphic-0', 'short-graphic-0-retry'])
    const kept = result.plan.shots.find((s) => s.shortDesign)!
    expect(kept.slot!.payload).toEqual(filmPayload)
    expect(kept.shortDesign).toEqual({ outcome: 'kept', issue: 'the figure is still not cited' })
    expect(result.kept).toEqual([
      expect.stringMatching(
        /^Shot \d+ plays the film's graphic: the Short's own could not be made: the figure is still not cited$/,
      ),
    ])
    expect(result.changed).toBe(true)
  })

  it("makes a third try at the Short's own design when the retry earned one (decision 578)", async () => {
    const retry = { call: 'retry: refused', issue: 'first' }
    const again = { call: 'retry: refused again', issue: 'second', earlier: 'first' }
    designGraphic
      .mockResolvedValueOnce({ ok: false, issue: 'first', retry })
      .mockResolvedValueOnce({ ok: false, issue: 'second', retry: again })
      .mockResolvedValueOnce({ ok: false, issue: 'third' })
    const result = await designOf()
    if (!result.ok) throw new Error('unreachable')
    expect(designGraphic.mock.calls[2]![2]).toMatchObject({ resume: again, frame: 'short' })
    expect(steps).toEqual([
      'short-graphic-0',
      'short-graphic-0-retry',
      'short-graphic-0-retry-again',
    ])
    expect(result.plan.shots.find((s) => s.shortDesign)!.shortDesign).toEqual({
      outcome: 'kept',
      issue: 'third',
    })
  })

  it("keeps the film's design when its brief is gone from the board, asking nothing", async () => {
    listShotSlots.mockResolvedValue([])
    const result = await designOf()
    if (!result.ok) throw new Error('unreachable')
    expect(designGraphic).not.toHaveBeenCalled()
    expect(result.plan.shots.find((s) => s.shortDesign)!.shortDesign).toEqual({
      outcome: 'kept',
      issue: NO_FILM_BRIEF_ISSUE,
    })
  })

  it('says the designer gave up when the bridge never answered', async () => {
    designGraphic.mockResolvedValue({ ok: false, issue: 'still writing', pending: true })
    const result = await designOf()
    if (!result.ok) throw new Error('unreachable')
    expect(steps).toHaveLength(1 + DESIGN_COLLECTS_MAX)
    expect(result.plan.shots.find((s) => s.shortDesign)!.shortDesign).toEqual({
      outcome: 'kept',
      issue: SHORT_GAVE_UP_ISSUE,
    })
  })

  it('stops on the budget, with its gate', async () => {
    designGraphic.mockRejectedValue(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.graphics',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )
    const result = await designOf()
    expect(result).toMatchObject({ ok: false, gate: expect.any(Object) })
  })
})

describe('designShortGraphics: one graphic redesigned in the studio (decision 546)', () => {
  /** The Short's own design in the slot, as a first build left it. */
  const designedSlot: TimelineSlot = {
    ...graphicSlot,
    startMs: 578_340,
    payload: { ...filmPayload, compiled: SHORT_CODE.compiled, title: SHORT_CODE.title },
  }
  const twoGraphics = plan([
    shot(0, photo('a')),
    shot(10, designedSlot, { shortDesign: { outcome: 'designed' } }),
    shot(20, photo('b')),
    shot(30, { ...graphicSlot, payload: { ...filmPayload, title: 'Untried' } }),
    shot(40, photo('c')),
  ])
  const KEY = { startMs: 578_340, compiled: SHORT_CODE.compiled }
  /** The shot the key names, wherever pacing left it. */
  const named = (shots: PointPlanShot[]) => shots.find((s) => s.slot?.startMs === 578_340)!
  /** The master: the film's graphic at the designed shot's start. */
  const master = {
    json: {
      slots: [
        photo('m'),
        { ...graphicSlot, startMs: 578_340 },
        { ...graphicSlot, startMs: 999, payload: { ...filmPayload, compiled: 'other' } },
      ],
    },
  }

  it("designs only the shot named, from the film's brief found through the master, with the note", async () => {
    latestTimeline.mockResolvedValue(master)
    designGraphic.mockResolvedValue({ ok: true, code: { ...SHORT_CODE, title: 'Again' } })
    const result = await designOf({
      plan: twoGraphics,
      only: KEY,
      guidance: 'Show 21,000 whole.',
      prefix: 'redesign-graphic',
    })
    if (!result.ok) throw new Error('unreachable')

    expect(designGraphic).toHaveBeenCalledTimes(1)
    const [, slot, options] = designGraphic.mock.calls[0]!
    expect(slot.brief).toMatchObject({ intent: 'The pile kept growing.' })
    expect(options).toEqual({
      firstOnly: true,
      guidance: 'Show 21,000 whole.',
      frame: 'short',
      filmDesign: FILM_CODE,
    })
    expect(reviewGraphic.mock.calls[0]![2]).toEqual({
      frame: 'short',
      filmDesign: FILM_CODE,
      guidance: 'Show 21,000 whole.',
    })
    expect(steps).toEqual(['redesign-graphic-0', 'redesign-graphic-0-review'])
    const again = named(result.plan.shots)
    expect(again.shortDesign).toEqual({ outcome: 'designed' })
    expect(again.slot!.payload).toMatchObject({ title: 'Again' })
    // The untried graphic is left for a re-plan.
    const untried = result.plan.shots.find(
      (s) => s.slot?.payload.kind === 'graphic-code' && s !== again,
    )
    expect(untried).toBeDefined()
    expect(untried!.shortDesign).toBeUndefined()
  })

  it("says the film's brief is gone when the master has no graphic at the shot's start", async () => {
    latestTimeline.mockResolvedValue({ json: { slots: [photo('m')] } })
    const result = await designOf({ plan: twoGraphics, only: KEY })
    if (!result.ok) throw new Error('unreachable')
    expect(designGraphic).not.toHaveBeenCalled()
    expect(named(result.plan.shots).shortDesign).toEqual({
      outcome: 'kept',
      issue: NO_FILM_BRIEF_ISSUE,
    })
    // The Short's design stays in the slot.
    expect(named(result.plan.shots).slot).toEqual(designedSlot)
  })
})

describe('designShortGraphics: a graphic made for the Short (New for the Short)', () => {
  const FALLBACK = 'Vertical 9:16 frame: a stack of cash on a desk'
  const pendingShot = (startWord: number) =>
    ({
      startWord,
      crop: 'centre' as const,
      motion: 'static' as const,
      slot: null,
      pending: {
        kind: 'graphic' as const,
        idea: 'The pile of cash growing to four billion',
        claimIds: [CLAIM],
        fallback: FALLBACK,
      },
    }) satisfies PointPlanShot
  const PENDING = plan([shot(0, photo('a')), pendingShot(20), shot(40, photo('b'))])
  const designedShot = (shots: PointPlanShot[]) => shots.find((s) => s.shortDesign)!

  it('designs a pending graphic from its own brief with no film design', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    const result = await designOf({ plan: PENDING, runId: 'run-1' })
    if (!result.ok) throw new Error('unreachable')

    expect(designGraphic).toHaveBeenCalledTimes(1)
    const [context, slot, options] = designGraphic.mock.calls[0]!
    expect(pointGraphicContext).toHaveBeenCalledWith('p', [0])
    expect(loadGraphicContext).not.toHaveBeenCalled()
    expect(context.paragraphs).toHaveLength(1)
    expect(context.paragraphs[0].text).toBe(SCRIPT.paragraphs.map((p) => p.text).join('\n\n'))
    expect(slot.brief).toMatchObject({
      type: 'graphic',
      intent: 'The pile of cash growing to four billion',
      intentClaimIds: [CLAIM],
    })
    expect(options).toEqual({
      firstOnly: true,
      frame: 'short',
      bridgeJobScope: 'run-1/short-graphic-0',
    })
    expect(options).not.toHaveProperty('filmDesign')

    const shotNow = designedShot(result.plan.shots)
    expect(shotNow.pending).toBeNull()
    expect(shotNow.shortDesign).toEqual({ outcome: 'designed' })
    expect(shotNow.slot).toMatchObject({ type: 'graphic', transition: 'cut' })
    expect(shotNow.slot!.payload).toMatchObject({
      kind: 'graphic-code',
      compiled: SHORT_CODE.compiled,
      claimIds: [CLAIM],
      logos: { Acme: { r2Key: 'logos/acme.png', width: 300, height: 100 } },
    })
    // The stored brief parses as a graphic brief: a missing required field fails here.
    expect(GraphicBriefSchema.safeParse(shotNow.graphicBrief).success).toBe(true)
    expect(shotNow.graphicBrief!.intentClaimIds).toEqual([CLAIM])
    expect(shotNow.graphicBrief!.coversText.length).toBeGreaterThan(0)
    expect(result.kept).toEqual([])
    // The logo read is a step of its own, after the review, so a replay reuses it.
    expect(steps).toEqual(['short-graphic-0', 'short-graphic-0-review', 'short-graphic-0-logos'])
  })

  it('turns a graphic that cannot be made into its fallback still', async () => {
    designGraphic.mockResolvedValue({ ok: false, issue: 'the figure is not cited' })
    const result = await designOf({ plan: PENDING })
    if (!result.ok) throw new Error('unreachable')
    const fell = designedShot(result.plan.shots)
    expect(fell.pending).toEqual({ kind: 'still', prompt: FALLBACK })
    expect(fell.slot).toBeNull()
    expect(fell.shortDesign).toMatchObject({ outcome: 'kept' })
    expect(result.kept).toHaveLength(1)
    expect(result.kept[0]).toMatch(/^Shot \d+ is a still: its graphic could not be made: /)
  })

  // Decision 588: a graphic is planned "static"; the still that opens in its place is a picture, and zooms.
  it('zooms a fallback still that opens the Short, and leaves a later one as planned', async () => {
    designGraphic.mockResolvedValue({ ok: false, issue: 'the figure is not cited' })
    const result = await designOf({ plan: plan([pendingShot(0), pendingShot(30)]) })
    if (!result.ok) throw new Error('unreachable')
    expect(result.plan.shots.map((s) => s.pending?.kind)).toEqual(['still', 'still'])
    expect(result.plan.shots.map((s) => s.motion)).toEqual(['punch', 'static'])
  })

  it('turns a graphic whose review fails into its fallback still', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    reviewGraphic.mockRejectedValue(new StepError('short-graphic-0-review', new Error('boom')))
    const result = await designOf({ plan: PENDING })
    if (!result.ok) throw new Error('unreachable')
    expect(designedShot(result.plan.shots).pending).toEqual({ kind: 'still', prompt: FALLBACK })
  })

  it('keeps the brief on a fallback in Graphics only alone, so it can be drawn again', async () => {
    designGraphic.mockResolvedValue({ ok: false, issue: 'the figure is not cited' })
    const inNew = await designOf({ plan: { ...PENDING, pictures: 'new' } })
    if (!inNew.ok) throw new Error('unreachable')
    expect(designedShot(inNew.plan.shots)).not.toHaveProperty('graphicBrief')
    const alone = await designOf({ plan: { ...PENDING, pictures: 'graphics' } })
    if (!alone.ok) throw new Error('unreachable')
    const fell = designedShot(alone.plan.shots)
    expect(fell.pending).toEqual({ kind: 'still', prompt: FALLBACK })
    expect(fell.graphicBrief).toMatchObject({
      intent: 'The pile of cash growing to four billion',
      intentClaimIds: [CLAIM],
    })
    expect(alone.plan.pictures).toBe('graphics')
  })

  it('designs only the pending graphic it is given, wherever pacing puts it', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    const two = plan([pendingShot(0), pendingShot(30)])
    const result = await designOf({ plan: two, only: { pending: two.shots[1]!.pending } })
    if (!result.ok) throw new Error('unreachable')
    expect(designGraphic).toHaveBeenCalledTimes(1)
    expect(result.plan.shots[0]!.pending?.kind).toBe('graphic')
    expect(result.tried).toHaveLength(1)
    // The graphic before it is held past word 30, so this one starts later.
    expect(result.tried[0]!.startWord).toBeGreaterThan(30)
    expect(result.tried[0]).toMatchObject({
      pending: null,
      shortDesign: { outcome: 'designed' },
    })
  })

  it('does not try a pending graphic again once it has fallen back', async () => {
    designGraphic.mockResolvedValue({ ok: false, issue: 'no' })
    const first = await designOf({ plan: PENDING })
    if (!first.ok) throw new Error('unreachable')
    designGraphic.mockClear()
    const again = await designOf({ plan: first.plan })
    expect(designGraphic).not.toHaveBeenCalled()
    expect(again).toMatchObject({ ok: true, changed: false })
  })

  it('redesigns a new graphic from its stored brief', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: SHORT_CODE })
    const first = await designOf({ plan: PENDING })
    if (!first.ok) throw new Error('unreachable')
    const built = designedShot(first.plan.shots)
    const payload = built.slot!.payload
    if (payload.kind !== 'graphic-code') throw new Error('unreachable')
    designGraphic.mockClear()
    listShotSlots.mockResolvedValue([])
    designGraphic.mockResolvedValue({ ok: true, code: { ...SHORT_CODE, title: 'Again' } })

    const result = await designOf({
      plan: first.plan,
      only: { startMs: built.slot!.startMs, compiled: payload.compiled },
      prefix: 'redesign-graphic',
    })
    if (!result.ok) throw new Error('unreachable')
    expect(designGraphic).toHaveBeenCalledTimes(1)
    expect(designGraphic.mock.calls[0]![1].brief).toMatchObject({ intentClaimIds: [CLAIM] })
    expect(designGraphic.mock.calls[0]![2]).not.toHaveProperty('filmDesign')
    const again = designedShot(result.plan.shots)
    expect(again.shortDesign).toEqual({ outcome: 'designed' })
    expect(again.slot!.payload).toMatchObject({ title: 'Again' })
    expect(again.graphicBrief).toBeDefined()
  })
})

describe('keptNotices', () => {
  const kept = { outcome: 'kept' as const, issue: 'no design passed' }
  const fallbackStill = (startWord: number, name: string) =>
    shot(startWord, photo(name), { shortDesign: kept })

  it('numbers a fallback still by its place in the final cut', () => {
    const designed = [shot(0, photo('a')), fallbackStill(10, 'fb')]
    expect(keptNotices(designed)).toEqual([
      'Shot 2 is a still: its graphic could not be made: no design passed',
    ])
    // Pacing folded the first shot away: the still is now the first shot.
    expect(keptNotices(designed, [designed[1]!])).toEqual([
      'Shot 1 is a still: its graphic could not be made: no design passed',
    ])
  })

  it('says a fallback that pacing dropped was dropped, not that it is a still', () => {
    const designed = [shot(0, photo('a')), fallbackStill(10, 'fb')]
    const notices = keptNotices(designed, [designed[0]!])
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/dropped when the Short was paced: no design passed$/)
    expect(notices[0]).not.toMatch(/is a still/)
  })
})
