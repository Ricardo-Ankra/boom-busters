// @vitest-environment node

import {
  addNotice,
  channelCharacters,
  channelForProject,
  createChannelCharacter,
  createScriptVersion,
  deleteCastMember,
  deleteProjectSet,
  FIXTURE_PROJECT_ID,
  insertCastMember,
  insertProjectSet,
  setCastPhotos,
  getShotSlot,
  listCastMembers,
  listProjectNotices,
  listShotSlots,
  notices,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  seed,
  seedCastFromChannelCharacter,
  setProjectStage,
  setSlotRetype,
  setVisualsPhase,
  shotSlots,
  truncateRunMirror,
  updateSlotBrief,
} from '@boom-busters/db'
import {
  BridgeAnswerPending,
  BudgetExceededError,
  ContentPolicyError,
  noticesFor,
} from '@boom-busters/schemas'
import type { ChartBrief, GraphicBrief, ShotBrief } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { forgetRunRows } from '../middleware/run-mirror'
import { DESIGN_COLLECTS_MAX, GAVE_UP_ISSUE } from '../lib/graphic-steps'
import { rebriefReferences, slotRebriefer } from './slot-rebriefer'

/**
 * The slot-rebriefer against the real database, in mock-provider mode
 * (decision 258): a new brief lands whole and keeps the sentence it covers,
 * the steer reaches the draft, a chart is redesigned from the data it has
 * (decision 295), and a slot the button is not offered on refuses in words
 * rather than leaving the card drafting something that never arrives.
 */

const notify = vi.fn()
vi.mock('@/lib/notify', () => ({
  notify: (...args: unknown[]) => notify(...args),
}))

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

const describeDb = requireTestDatabase() ? describe : describe.skip

/** Any well-formed id: the schema checks the shape, the model checks the rest. */
const SOME_CLAIM = '01HQ00000000000000000000AA'

const stockBrief: ShotBrief = {
  type: 'stock',
  coversText: 'By June, the auditors could not find the money.',
  description: 'Deserted open-plan office at dusk.',
  motion: { kind: 'static' },
  transition: 'cut',
  query: 'empty office dusk',
  rejectionCriteria: ['no watermarks'],
}

const chartBrief: ChartBrief = {
  type: 'chart',
  coversText: stockBrief.coversText,
  description: 'The collapse, drawn on.',
  motion: { kind: 'static' },
  transition: 'cut',
  chartKind: 'line',
  series: [
    {
      label: 'Share price',
      unit: 'EUR',
      points: [
        { x: '2020-06-17', y: 104.5 },
        { x: '2020-06-26', y: 1.28 },
      ],
    },
  ],
  // A chart may never cite nothing, by schema, so even the fixture names a claim.
  dataRefs: [SOME_CLAIM],
  takeaway: 'The nine-day collapse.',
  reveal: 'draw-on',
}

/** A design stored on a chart redesigned before (decision 295). */
const STORED_CODE = {
  version: 1 as const,
  source: 'function Graphic(props) { return null }',
  compiled: 'function Graphic(props) {\n  return null;\n}\n',
  title: 'The collapse, as it stands',
  facts: [],
  words: [],
  durationMs: 8000,
}

/**
 * A text-only design (decision 295): it shows no digit, so it passes whatever
 * claims the project holds, and a slow drift keeps every stretch of it moving.
 */
const TEXT_DESIGN = {
  source: `function Graphic(props) {
  const frame = Remotion.useCurrentFrame()
  const { durationInFrames } = Remotion.useVideoConfig()
  const spacing = Remotion.interpolate(frame, [0, durationInFrames], [0, 0.08], { easing: motion.ease.linear })
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: props.brand.colors.background }}>
      <div style={{ letterSpacing: spacing + 'em', color: props.brand.colors.textPrimary, fontFamily: props.brand.fonts.heading, fontSize: 120 }}>
        The collapse
      </div>
    </div>
  )
}`,
  title: 'The collapse',
  facts: [],
}

function rebriefEvent(
  slotId: string,
  guidance?: string,
): [{ name: string; data: Record<string, unknown> }] {
  return [
    {
      name: 'visuals/rebrief.requested',
      data: {
        projectId: FIXTURE_PROJECT_ID,
        slotId,
        ...(guidance === undefined ? {} : { guidance }),
      },
    },
  ]
}

// Decision 276: a still's redraft is told who is photographed and which rooms
// the film holds, so a steer naming them becomes "depicts" and "set".
describeDb('rebriefReferences', () => {
  it('reads the photographed cast and every set, with its look and inventory', async () => {
    const emad = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Rebrief Photographed',
      role: 'Founder',
    })
    await setCastPhotos(db, emad.id, [
      {
        r2Key: 'boom-busters/cast/p/h.jpg',
        contentHash: 'h',
        mimeType: 'image/jpeg',
        width: 800,
        height: 1000,
        view: 'front',
        origin: 'uploaded',
      },
    ])
    const bare = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Rebrief Unphotographed',
      role: 'Investor',
    })
    const room = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Rebrief Boardroom',
      look: 'a long glass table',
    })
    try {
      const references = await rebriefReferences(FIXTURE_PROJECT_ID)
      expect(references.photographed).toContain('Rebrief Photographed')
      expect(references.photographed).not.toContain('Rebrief Unphotographed')
      expect(references.sets).toContainEqual({
        name: 'Rebrief Boardroom',
        look: 'a long glass table',
        layout: '',
        occupants: '',
      })
    } finally {
      await deleteCastMember(db, emad.id)
      await deleteCastMember(db, bare.id)
      await deleteProjectSet(db, room.id)
    }
  })
})

describeDb('rebriefReferences and the channel character', () => {
  it('names the member copied from the channel character as the protagonist', async () => {
    const { channelId } = await channelForProject(db, FIXTURE_PROJECT_ID)
    const character = await createChannelCharacter(db, {
      channelId,
      name: 'Rebrief Mara',
      role: 'the viewer',
      identityString: 'a quiet figure',
      guardrail: 'never mocked',
    })
    await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Rebrief Extra',
      role: 'a passer-by',
    })
    try {
      expect((await rebriefReferences(FIXTURE_PROJECT_ID)).protagonist).toBeUndefined()
      await seedCastFromChannelCharacter(db, FIXTURE_PROJECT_ID, character, [])
      expect((await rebriefReferences(FIXTURE_PROJECT_ID)).protagonist).toBe('Rebrief Mara')
    } finally {
      for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
        if (member.name.startsWith('Rebrief ')) await deleteCastMember(db, member.id)
      }
      await db.delete(channelCharacters).where(eq(channelCharacters.id, character.id))
    }
  })
})

describeDb('slot-rebriefer (mock mode)', () => {
  let engine: InngestTestEngine
  let slotId = ''

  async function seedSlot(brief: ShotBrief): Promise<string> {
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
      { chapterId: chapter.id, index: 0, type: brief.type, brief, startMs: 0, durationMs: 8000 },
    ])
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    return slot!.id
  }

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: slotRebriefer })
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    slotId = await seedSlot(stockBrief)
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('replaces the idea, keeps the sentence and the format, and clears the marker', async () => {
    await setSlotRetype(db, slotId, { state: 'rebriefing' })
    const { result } = await engine.execute({ events: rebriefEvent(slotId) })
    expect(result).toMatchObject({ outcome: 'rebriefed' })

    const slot = await getShotSlot(db, slotId)
    const brief = slot?.brief as { type: string; description: string; coversText: string }
    expect(brief.type).toBe('stock')
    // A different idea, not the same one again: that is the whole button.
    expect(brief.description).not.toBe(stockBrief.description)
    // The slot keeps its place in the film.
    expect(brief.coversText).toBe(stockBrief.coversText)
    // The brief is new, so whatever was fetched was fetched for the old one.
    expect(slot?.status).toBe('unresolved')
    // Plan phase pays for nothing; "Fetch visuals" does that later.
    expect(slot?.candidates).toEqual([])
    expect(slot?.retype).toBeNull()
  })

  it('carries the owner’s steer into the draft', async () => {
    await engine.execute({ events: rebriefEvent(slotId, 'People, not another empty room.') })
    const slot = await getShotSlot(db, slotId)
    expect((slot?.brief as { description: string }).description).toContain('another empty room')
  })

  it('redesigns a chart from its series with the steer, never re-drafting its data (decision 295)', async () => {
    const chartSlot = await seedSlot(chartBrief)
    await setSlotRetype(db, chartSlot, { state: 'rebriefing' })

    const { result } = await engine.execute({
      events: rebriefEvent(chartSlot, 'The whole decade, not just the crash.'),
    })
    expect(result).toMatchObject({ outcome: 'rebriefed' })

    const slot = await getShotSlot(db, chartSlot)
    const brief = slot?.brief as ChartBrief & { code?: { title: string } }
    // Still the same chart: its data comes from the shot list and a retype,
    // and a steer changes only its design.
    expect(brief.type).toBe('chart')
    expect(brief.series).toEqual(chartBrief.series)
    expect(brief.dataRefs).toEqual([SOME_CLAIM])
    expect(brief.takeaway).toBe(chartBrief.takeaway)
    expect(brief.code?.title).toMatch(/^\[mock\]/)
    expect(slot?.retype).toBeNull()
  })

  it('reviews the redesign in a step of its own, with the steer, and stores what it made of it (decision 389)', async () => {
    const design = await import('@/lib/graphic-design')
    const review = vi
      .spyOn(design, 'reviewGraphic')
      .mockImplementationOnce(async (_context, slot) => ({
        outcome: 'revised',
        code: { ...slot.brief.code!, title: 'Reviewed on its frames', review: 'revised' },
      }))
    try {
      const chartSlot = await seedSlot(chartBrief)
      const { result } = await engine.execute({
        events: rebriefEvent(chartSlot, 'The whole decade, not just the crash.'),
      })
      expect(result).toMatchObject({ outcome: 'rebriefed' })
      expect(review).toHaveBeenCalledTimes(1)
      expect(review.mock.calls[0]![2]).toEqual({
        bridgeJob: {
          scope: expect.stringMatching(/\/review-graphic$/),
          startedAt: expect.any(Number),
        },
        guidance: 'The whole decade, not just the crash.',
      })
      const brief = (await getShotSlot(db, chartSlot))?.brief as {
        code?: { title: string; review?: string }
      }
      expect(brief.code).toMatchObject({ title: 'Reviewed on its frames', review: 'revised' })
    } finally {
      review.mockRestore()
    }
  })

  it('collects a review the bridge was still writing in a further step (decision 514)', async () => {
    const design = await import('@/lib/graphic-design')
    const review = vi
      .spyOn(design, 'reviewGraphic')
      .mockRejectedValueOnce(new BridgeAnswerPending('job-1'))
      .mockImplementationOnce(async (_context, slot) => ({
        outcome: 'revised',
        code: { ...slot.brief.code!, title: 'Collected', review: 'revised' },
      }))
    try {
      const chartSlot = await seedSlot(chartBrief)
      const { result } = await engine.execute({ events: rebriefEvent(chartSlot) })
      expect(result).toMatchObject({ outcome: 'rebriefed' })
      expect(review).toHaveBeenCalledTimes(2)
      const scopes = review.mock.calls.map((call) => call[2]?.bridgeJob?.scope)
      // The step part is the attempt's, never the collect's (the harness gives each step its own run id).
      expect(scopes.map((scope) => scope?.split('/')[1])).toEqual([
        'review-graphic',
        'review-graphic',
      ])
      const brief = (await getShotSlot(db, chartSlot))?.brief as { code?: { title: string } }
      expect(brief.code?.title).toBe('Collected')
    } finally {
      review.mockRestore()
    }
  })

  it('never lays a review over a newer design that landed while it ran (decision 389)', async () => {
    const design = await import('@/lib/graphic-design')
    const chartSlot = await seedSlot(chartBrief)
    const review = vi
      .spyOn(design, 'reviewGraphic')
      .mockImplementationOnce(async (_context, slot) => {
        // A second redesign lands while this review is out.
        await updateSlotBrief(db, chartSlot, {
          ...chartBrief,
          code: { ...STORED_CODE, title: 'Newer' },
        })
        return { outcome: 'revised', code: { ...slot.brief.code!, review: 'revised' } }
      })
    try {
      await engine.execute({ events: rebriefEvent(chartSlot) })
      const brief = (await getShotSlot(db, chartSlot))?.brief as {
        code?: { title: string; review?: string }
      }
      expect(brief.code?.title).toBe('Newer')
      expect(brief.code?.review).toBeUndefined()
    } finally {
      review.mockRestore()
    }
  })

  it('makes the redesign retry its first answer earned in a step of its own (decision 470)', async () => {
    const design = await import('@/lib/graphic-design')
    const retry = { call: 'retry: refused' as const, issue: '"Annual" is set at 26 px' }
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: retry.issue, retry })
    try {
      const chartSlot = await seedSlot({ ...chartBrief, code: STORED_CODE })
      const { result } = await engine.execute({
        events: rebriefEvent(chartSlot, 'The whole decade.'),
      })
      expect(result).toMatchObject({ outcome: 'rebriefed' })
      expect(spy).toHaveBeenCalledTimes(2)
      expect(spy.mock.calls[0]![2]).toEqual({
        redesign: true,
        guidance: 'The whole decade.',
        firstOnly: true,
        bridgeJobScope: expect.stringMatching(/\/draft-brief$/),
      })
      expect(spy.mock.calls[1]![2]).toEqual({
        redesign: true,
        guidance: 'The whole decade.',
        resume: retry,
        bridgeJobScope: expect.stringMatching(/\/redesign-retry$/),
      })
      // The second call is the mock designer's, and its design lands.
      const slot = await getShotSlot(db, chartSlot)
      expect((slot?.brief as { code?: { title: string } }).code?.title).toMatch(/^\[mock\]/)
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('makes a third redesign try in a step of its own when the retry earned one (decision 578)', async () => {
    const design = await import('@/lib/graphic-design')
    const retry = { call: 'retry: refused' as const, issue: 'first' }
    const again = { call: 'retry: refused again' as const, issue: 'second', earlier: 'first' }
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'first', retry })
      .mockResolvedValueOnce({ ok: false, issue: 'second', retry: again })
    try {
      const chartSlot = await seedSlot({ ...chartBrief, code: STORED_CODE })
      const { result } = await engine.execute({ events: rebriefEvent(chartSlot, 'Bigger.') })
      expect(result).toMatchObject({ outcome: 'rebriefed' })
      expect(spy).toHaveBeenCalledTimes(3)
      expect(spy.mock.calls[2]![2]).toEqual({
        redesign: true,
        guidance: 'Bigger.',
        resume: again,
        bridgeJobScope: expect.stringMatching(/\/redesign-retry-again$/),
      })
      const slot = await getShotSlot(db, chartSlot)
      expect((slot?.brief as { code?: { title: string } }).code?.title).toMatch(/^\[mock\]/)
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('collects a redesign the bridge was still writing, under one job name (decision 472)', async () => {
    const design = await import('@/lib/graphic-design')
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'still writing', pending: true })
    try {
      const chartSlot = await seedSlot({ ...chartBrief, code: STORED_CODE })
      const { result } = await engine.execute({ events: rebriefEvent(chartSlot, 'Bigger.') })
      expect(result).toMatchObject({ outcome: 'rebriefed' })
      expect(spy).toHaveBeenCalledTimes(2)
      // The test engine gives each step execution its own runId; Inngest
      // keeps one for the run, so only the run part is set aside here.
      const named = (call: unknown[]) => ({
        ...(call[2] as object),
        bridgeJobScope: (call[2] as { bridgeJobScope: string }).bridgeJobScope.split('/')[1],
      })
      expect(named(spy.mock.calls[1]!)).toEqual(named(spy.mock.calls[0]!))
      expect(named(spy.mock.calls[0]!)).toMatchObject({
        firstOnly: true,
        bridgeJobScope: 'draft-brief',
      })
      const slot = await getShotSlot(db, chartSlot)
      expect((slot?.brief as { code?: { title: string } }).code?.title).toMatch(/^\[mock\]/)
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps the old design and says so when every collect is still writing (decision 472)', async () => {
    const design = await import('@/lib/graphic-design')
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValue({ ok: false, issue: 'still writing', pending: true })
    try {
      const chartSlot = await seedSlot({ ...chartBrief, code: STORED_CODE })
      const { result } = await engine.execute({ events: rebriefEvent(chartSlot) })
      expect(result).toMatchObject({ outcome: 'refused', reason: GAVE_UP_ISSUE })
      expect(spy).toHaveBeenCalledTimes(1 + DESIGN_COLLECTS_MAX)
      const slot = await getShotSlot(db, chartSlot)
      expect((slot?.brief as { code?: unknown }).code).toEqual(STORED_CODE)
      expect(slot?.retype).toEqual({ state: 'rebrief-refused', reason: GAVE_UP_ISSUE })
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps the chart and the design it has when the redesign is refused (decision 295)', async () => {
    const design = await import('@/lib/graphic-design')
    const refuse = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'nothing changes between 4.2 s and 11.0 s' })
    try {
      const chartSlot = await seedSlot({
        ...chartBrief,
        takeaway: 'The one the owner is keeping.',
        code: STORED_CODE,
      })
      const { result } = await engine.execute({ events: rebriefEvent(chartSlot) })
      expect(result).toMatchObject({ outcome: 'refused' })

      const slot = await getShotSlot(db, chartSlot)
      // The brief it has survives, design and all, and the reason is where the board reads it.
      const brief = slot?.brief as { takeaway: string; code?: unknown }
      expect(brief.takeaway).toBe('The one the owner is keeping.')
      expect(brief.code).toEqual(STORED_CODE)
      expect(slot?.retype).toEqual({
        state: 'rebrief-refused',
        reason: 'nothing changes between 4.2 s and 11.0 s',
      })
    } finally {
      refuse.mockRestore()
    }
  })

  it('refuses a headline in words rather than leaving the card drafting', async () => {
    const headline: ShotBrief = {
      type: 'headline',
      coversText: stockBrief.coversText,
      description: 'The morning the story broke.',
      motion: { kind: 'static' },
      transition: 'cut',
      sourceClaimId: '01HQ00000000000000000000AA',
    }
    const headlineSlot = await seedSlot(headline)
    await setSlotRetype(db, headlineSlot, { state: 'rebriefing' })

    const { result } = await engine.execute({ events: rebriefEvent(headlineSlot) })
    expect(result).toMatchObject({ outcome: 'refused' })

    const slot = await getShotSlot(db, headlineSlot)
    expect(slot?.retype).toMatchObject({ state: 'rebrief-refused' })
    expect((slot?.retype as { reason: string }).reason).toMatch(/read from the article/i)
  })

  const designedGraphic: GraphicBrief = {
    type: 'graphic',
    coversText: stockBrief.coversText,
    description: 'The missing sum, large.',
    motion: { kind: 'static' },
    transition: 'cut',
    intent: 'The money is simply gone.',
    scene: {
      elements: [
        {
          kind: 'text',
          id: 'old',
          cell: { col: 1, row: 3, colSpan: 10, rowSpan: 2 },
          content: 'Old design',
          role: 'heading',
          align: 'start',
          color: 'textPrimary',
          enter: { kind: 'fade', atMs: 0 },
        },
      ],
    },
  }

  it('redesigns a graphic from its intent with the steer (decisions 289, 295)', async () => {
    const graphicId = await seedSlot(designedGraphic)
    await setSlotRetype(db, graphicId, { state: 'rebriefing' })
    const { result } = await engine.execute({ events: rebriefEvent(graphicId, 'bigger') })
    expect(result).toMatchObject({ outcome: 'rebriefed' })

    const slot = await getShotSlot(db, graphicId)
    const brief = slot?.brief as { intent: string; code?: { title: string } }
    // A redesign keeps the intent; the mock designer titles a steered design with the steer.
    expect(brief.intent).toBe('The money is simply gone.')
    expect(brief.code?.title).toMatch(/^\[mock\]/)
    expect(brief.code?.title).toContain('bigger')
    expect(slot?.retype).toBeNull()
  })

  it('keeps the old design when the redesign is refused (decision 289)', async () => {
    const design = await import('@/lib/graphic-design')
    const refuse = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'element "f" enters at 900 ms' })
    try {
      const graphicId = await seedSlot(designedGraphic)
      const { result } = await engine.execute({ events: rebriefEvent(graphicId) })
      expect(result).toMatchObject({ outcome: 'refused' })

      const slot = await getShotSlot(db, graphicId)
      expect((slot?.brief as { scene: unknown }).scene).toEqual(designedGraphic.scene)
      expect(slot?.retype).toEqual({
        state: 'rebrief-refused',
        reason: 'element "f" enters at 900 ms',
      })
    } finally {
      refuse.mockRestore()
    }
  })
})

describeDb('slot-rebriefer on the answer helper (decision 293)', () => {
  let engine: InngestTestEngine

  async function seedOne(brief: ShotBrief): Promise<string> {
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
      { chapterId: chapter.id, index: 0, type: brief.type, brief, startMs: 0, durationMs: 8000 },
    ])
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    return slot!.id
  }

  const slotNotices = async (slotId: string) =>
    noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'slot', slotId).map(
      ({ kind, message }) => ({ kind, message }),
    )

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: slotRebriefer })
    vi.clearAllMocks()
    callLlm.mockReset()
    vi.stubEnv('MOCK_PROVIDERS', '')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await db.delete(notices)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('asks once more with the reason after a refused draft, then puts the reason on the card', async () => {
    const slotId = await seedOne(stockBrief)
    callLlm.mockResolvedValue({ text: 'not json at all' })

    const { result } = await engine.execute({ events: rebriefEvent(slotId) })

    expect(result).toMatchObject({ outcome: 'refused' })
    expect(callLlm).toHaveBeenCalledTimes(2)
    expect(callLlm.mock.calls[1]![1]).toMatchObject({ purpose: 'retry: refused' })
    expect(callLlm.mock.calls[1]![0].messages.at(-1).content).toContain(
      'Your previous answer was refused: The model returned no JSON for new brief.',
    )
    const slot = await getShotSlot(db, slotId)
    expect(slot?.retype).toEqual({
      state: 'rebrief-refused',
      reason: 'The model returned no JSON for new brief. It answered: not json at all',
    })
    expect((slot?.brief as { description: string }).description).toBe(stockBrief.description)
  })

  it("takes a decline in the model's own words as final, after one call", async () => {
    const slotId = await seedOne(stockBrief)
    callLlm.mockResolvedValue({
      text: JSON.stringify({ error: 'This beat has only one honest image.' }),
    })

    const { result } = await engine.execute({ events: rebriefEvent(slotId) })

    expect(result).toMatchObject({
      outcome: 'refused',
      reason: 'This beat has only one honest image.',
    })
    expect(callLlm).toHaveBeenCalledTimes(1)
    expect((await getShotSlot(db, slotId))?.retype).toEqual({
      state: 'rebrief-refused',
      reason: 'This beat has only one honest image.',
    })
  })

  it("takes the provider's content refusal as final, after one call", async () => {
    const slotId = await seedOne(stockBrief)
    callLlm.mockRejectedValue(new ContentPolicyError('google', 'SAFETY'))

    const { result } = await engine.execute({ events: rebriefEvent(slotId) })

    expect(result).toMatchObject({ outcome: 'refused', reason: 'google: SAFETY' })
    expect(callLlm).toHaveBeenCalledTimes(1)
    expect((await getShotSlot(db, slotId))?.retype).toEqual({
      state: 'rebrief-refused',
      reason: 'google: SAFETY',
    })
  })

  it('says a budget stop once on the card: the refused line, and no notice beside it (decision 294)', async () => {
    const slotId = await seedOne(stockBrief)
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    callLlm.mockRejectedValue(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.rebrief',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )

    const { result } = await engine.execute({ events: rebriefEvent(slotId) })

    expect(result).toMatchObject({ outcome: 'over-budget' })
    expect((await getShotSlot(db, slotId))?.retype).toEqual({
      state: 'rebrief-refused',
      reason: expect.stringMatching(/^The monthly spend ceiling would be crossed/),
    })
    expect(await listProjectNotices(db, FIXTURE_PROJECT_ID)).toEqual([])
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'The re-brief stopped' }))
  })

  it("records what the repair capped on the slot's card", async () => {
    const map: ShotBrief = {
      type: 'map',
      coversText: stockBrief.coversText,
      description: 'Where the money went.',
      motion: { kind: 'static' },
      transition: 'cut',
      locations: [{ label: 'Munich', lat: 48.14, lon: 11.58 }],
      route: false,
    }
    const slotId = await seedOne(map)
    const places = Array.from({ length: 9 }, (_, at) => ({
      label: `City ${at + 1}`,
      lat: 10 + at,
      lon: 20 + at,
    }))
    callLlm.mockResolvedValue({
      text: JSON.stringify({
        brief: { ...map, description: 'Nine cities, one trail.', locations: places, route: true },
      }),
    })

    const { result } = await engine.execute({ events: rebriefEvent(slotId) })

    expect(result).toMatchObject({ outcome: 'rebriefed' })
    expect(callLlm).toHaveBeenCalledTimes(1)
    const brief = (await getShotSlot(db, slotId))?.brief as { locations: unknown[] }
    expect(brief.locations).toEqual(places.slice(0, 8))
    expect(await slotNotices(slotId)).toEqual([
      { kind: 'trimmed', message: "Kept the first 8 of the map's places." },
    ])
  })

  it("retires the slot's old notice when a clean brief lands", async () => {
    const slotId = await seedOne(stockBrief)
    await addNotice(
      db,
      { projectId: FIXTURE_PROJECT_ID, subject: 'slot', subjectId: slotId },
      { kind: 'stopped', message: 'The re-brief stopped: over budget.' },
    )
    callLlm.mockResolvedValue({
      text: JSON.stringify({
        brief: {
          ...stockBrief,
          description: 'A crowded trading floor at the open.',
          query: 'trading floor crowd',
        },
      }),
    })

    const { result } = await engine.execute({ events: rebriefEvent(slotId) })

    expect(result).toMatchObject({ outcome: 'rebriefed' })
    expect(await slotNotices(slotId)).toEqual([])
  })

  it('redesigns a chart on the designer and asks for no new brief (decision 295)', async () => {
    const slotId = await seedOne(chartBrief)
    callLlm.mockResolvedValue({ text: JSON.stringify(TEXT_DESIGN) })

    const { result } = await engine.execute({ events: rebriefEvent(slotId, 'Calmer.') })

    expect(result).toMatchObject({ outcome: 'rebriefed' })
    // One call, and it is the designer's: the retype prompt is never asked.
    expect(callLlm).toHaveBeenCalledTimes(1)
    expect(callLlm.mock.calls[0]![0]).toMatchObject({ task: 'graphics' })
    const brief = (await getShotSlot(db, slotId))?.brief as ChartBrief & {
      code?: { title: string }
    }
    expect(brief.code?.title).toBe('The collapse')
    expect(brief.series).toEqual(chartBrief.series)
  })
})
