// @vitest-environment node

import {
  claims,
  createScriptVersion,
  FIXTURE_PROJECT_ID,
  getShotSlot,
  listProjectNotices,
  listShotSlots,
  notices,
  replaceShotList,
  requireTestDatabase,
  retypeShotSlot,
  saveChapter,
  seed,
  setProjectStage,
  setSlotRetype,
  setVisualsPhase,
  shotSlots,
  truncateRunMirror,
} from '@boom-busters/db'
import {
  BudgetExceededError,
  ContentPolicyError,
  noticesFor,
  type ShotBrief,
} from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import type * as Notices from '@/lib/notices'
import { DESIGN_COLLECTS_MAX, GAVE_UP_ISSUE } from '../lib/graphic-steps'
import { forgetRunRows } from '../middleware/run-mirror'
import { slotRetyper } from './slot-retyper'

/**
 * The slot-retyper against the real database, in mock-provider mode — the
 * staged-visuals integration coverage the design doc asked for: mechanical
 * conversions land whole, chart drafts cite real claims, refusals leave the
 * brief alone and say why ON THE ROW, and plan phase never fetches.
 */

const notify = vi.fn()
vi.mock('@/lib/notify', () => ({
  notify: (...args: unknown[]) => notify(...args),
}))

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

// The stop is asserted, not stored; recording an answer's repairs stays real.
const recordStop = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notices', async (importOriginal) => ({
  ...(await importOriginal<typeof Notices>()),
  recordStop,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const stillBrief: ShotBrief = {
  type: 'still',
  coversText: 'By June, the auditors could not find the money.',
  description: 'Deserted open-plan office at dusk.',
  motion: { kind: 'static' },
  transition: 'cut',
  prompt: 'Deserted office at dusk, painterly. Muted palette.',
}

function retypeEvent(
  slotId: string,
  targetType: string,
): [{ name: string; data: Record<string, unknown> }] {
  return [
    {
      name: 'visuals/retype.requested',
      data: { projectId: FIXTURE_PROJECT_ID, slotId, targetType },
    },
  ]
}

describeDb('slot-retyper (mock mode)', () => {
  let engine: InngestTestEngine
  let slotId = ''

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: slotRetyper })
    vi.clearAllMocks()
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
        type: 'still',
        brief: stillBrief,
        startMs: 0,
        durationMs: 8000,
      },
    ])
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    slotId = slot!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('converts still → stock mechanically, clearing the old resolution', async () => {
    const { result } = await engine.execute({ events: retypeEvent(slotId, 'stock') })
    expect(result).toMatchObject({ outcome: 'retyped', targetType: 'stock' })

    const slot = await getShotSlot(db, slotId)
    expect(slot?.type).toBe('stock')
    expect(slot?.brief).toMatchObject({
      type: 'stock',
      // The query seeds from the DESCRIPTION, not the tuned still prompt.
      query: stillBrief.description,
      coversText: stillBrief.coversText,
    })
    expect(slot?.status).toBe('unresolved')
    expect(slot?.candidates).toEqual([])
    expect(slot?.resolvedBriefHash).toBeNull()
    expect(slot?.retype).toBeNull()
  })

  it('drafts a chart citing the project’s real claims, designs it, and plan phase stays unfetched (decision 295)', async () => {
    const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })
    expect(result).toMatchObject({ outcome: 'retyped', targetType: 'chart' })

    const slot = await getShotSlot(db, slotId)
    const brief = slot?.brief as {
      type: string
      dataRefs?: string[]
      code?: { title: string; compiled: string }
    }
    expect(brief.type).toBe('chart')
    // The mock cites the first claim — a ULID that exists on this project,
    // because `resolvePlannedBrief` would refuse anything else.
    expect(brief.dataRefs).toHaveLength(1)
    // The designer wrote the chart around the drafted series, through every check.
    expect(brief.code?.title).toMatch(/^\[mock\]/)
    expect(typeof brief.code?.compiled).toBe('string')
    // Plan phase: the draft LANDS, nothing is fetched for it.
    expect(slot?.status).toBe('unresolved')
    expect(slot?.candidates).toEqual([])
    expect(slot?.retype).toBeNull()
  })

  it('refuses a chart when the project has no claims, on the row, keeping the brief', async () => {
    await db.delete(claims)

    const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })
    expect(result).toMatchObject({ outcome: 'refused' })

    const slot = await getShotSlot(db, slotId)
    // The old brief survives, and the reason is visible where the board reads.
    expect((slot?.brief as { type: string }).type).toBe('still')
    expect(slot?.retype).toMatchObject({ state: 'refused', target: 'chart' })
    expect((slot?.retype as { reason: string }).reason).toMatch(/claims/i)
  })

  it('treats a same-type request as a no-op that still clears the drafting marker', async () => {
    // The action stamps `drafting` before it sends; a stale event for the
    // type the slot already has must not leave that marker behind.
    await setSlotRetype(db, slotId, { state: 'drafting', target: 'still' })
    const { result } = await engine.execute({ events: retypeEvent(slotId, 'still') })
    expect(result).toMatchObject({ outcome: 'unchanged' })
    expect((await getShotSlot(db, slotId))?.retype).toBeNull()
  })

  it('designs a slot retyped to a graphic (decisions 289, 295)', async () => {
    const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
    expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })

    const slot = await getShotSlot(db, slotId)
    expect(slot?.type).toBe('graphic')
    expect(slot?.brief).toMatchObject({
      type: 'graphic',
      intent: '[mock] The figure, large, with the mark beside it.',
      code: expect.objectContaining({ title: expect.stringMatching(/^\[mock\]/) }),
    })
    expect(slot?.retype).toBeNull()
  })

  it('holds the drafting marker while the graphic is designed, and clears it after (final review I4)', async () => {
    const design = await import('@/lib/graphic-design')
    const real = design.designGraphic
    let during: unknown = 'not read'
    const spy = vi.spyOn(design, 'designGraphic').mockImplementationOnce(async (...args) => {
      during = (await getShotSlot(db, slotId))?.retype
      return real(...args)
    })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })
      // The format picker and Redesign stay locked while the call is in flight.
      expect(during).toEqual({ state: 'drafting', target: 'graphic' })
      const slot = await getShotSlot(db, slotId)
      expect(slot?.retype).toBeNull()
      expect(slot?.brief).toHaveProperty('code')
    } finally {
      spy.mockRestore()
    }
  })

  it('does not write the design over a slot retyped away while it was designed (final review I4)', async () => {
    const design = await import('@/lib/graphic-design')
    const real = design.designGraphic
    const spy = vi.spyOn(design, 'designGraphic').mockImplementationOnce(async (...args) => {
      // A second retype lands while the first one's design call is in flight.
      await retypeShotSlot(db, slotId, 'still', stillBrief)
      return real(...args)
    })
    try {
      await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      const slot = await getShotSlot(db, slotId)
      expect(slot?.type).toBe('still')
      expect(slot?.brief).toEqual(stillBrief)
    } finally {
      spy.mockRestore()
    }
  })

  it('makes the retry the first answer earned in a step of its own, holding the marker between (decision 470)', async () => {
    const design = await import('@/lib/graphic-design')
    const real = design.designGraphic
    const retry = { call: 'retry: refused' as const, issue: '"WeWork" is set at 24 px' }
    let between: unknown = 'not read'
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: retry.issue, retry })
      .mockImplementationOnce(async (...args) => {
        between = (await getShotSlot(db, slotId))?.retype
        return real(...args)
      })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })
      expect(spy).toHaveBeenCalledTimes(2)
      expect(spy.mock.calls[0]![2]).toEqual({
        firstOnly: true,
        bridgeJobScope: expect.stringMatching(/\/design-graphic$/),
      })
      expect(spy.mock.calls[1]![2]).toEqual({
        resume: retry,
        bridgeJobScope: expect.stringMatching(/\/design-graphic-retry$/),
      })
      // Nothing landed between the two steps: the card still says drafting.
      expect(between).toEqual({ state: 'drafting', target: 'graphic' })
      const slot = await getShotSlot(db, slotId)
      expect(slot?.brief).toHaveProperty('code')
      expect(slot?.brief).not.toHaveProperty('designIssue')
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('makes a third try in a step of its own when the retry earned one (decision 578)', async () => {
    const design = await import('@/lib/graphic-design')
    const retry = { call: 'retry: refused' as const, issue: 'first' }
    const again = { call: 'retry: refused again' as const, issue: 'second', earlier: 'first' }
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'first', retry })
      .mockResolvedValueOnce({ ok: false, issue: 'second', retry: again })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })
      expect(spy).toHaveBeenCalledTimes(3)
      expect(spy.mock.calls[2]![2]).toEqual({
        resume: again,
        bridgeJobScope: expect.stringMatching(/\/design-graphic-retry-again$/),
      })
      const slot = await getShotSlot(db, slotId)
      expect(slot?.brief).toHaveProperty('code')
      expect(slot?.brief).not.toHaveProperty('designIssue')
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('collects an answer the bridge was still writing, under one job name, holding the marker (decision 472)', async () => {
    const design = await import('@/lib/graphic-design')
    const real = design.designGraphic
    const pending = { ok: false as const, issue: 'still writing', pending: true as const }
    let between: unknown = 'not read'
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce(pending)
      .mockImplementationOnce(async (...args) => {
        between = (await getShotSlot(db, slotId))?.retype
        return real(...args)
      })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })
      expect(spy).toHaveBeenCalledTimes(2)
      // The collect asks under the first step's name, so it gets that answer.
      // (The test engine gives each step execution its own runId; Inngest
      // keeps one for the run, so only the run part is set aside here.)
      const named = (call: unknown[]) => ({
        ...(call[2] as object),
        bridgeJobScope: (call[2] as { bridgeJobScope: string }).bridgeJobScope.split('/')[1],
      })
      expect(named(spy.mock.calls[1]!)).toEqual(named(spy.mock.calls[0]!))
      expect(named(spy.mock.calls[0]!)).toEqual({
        firstOnly: true,
        bridgeJobScope: 'design-graphic',
      })
      expect(between).toEqual({ state: 'drafting', target: 'graphic' })
      const slot = await getShotSlot(db, slotId)
      expect(slot?.brief).toHaveProperty('code')
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('says so on the brief when every collect is still writing (decision 472)', async () => {
    const design = await import('@/lib/graphic-design')
    const spy = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValue({ ok: false, issue: 'still writing', pending: true })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })
      expect(spy).toHaveBeenCalledTimes(1 + DESIGN_COLLECTS_MAX)
      const slot = await getShotSlot(db, slotId)
      expect(slot?.brief).toMatchObject({ type: 'graphic', designIssue: GAVE_UP_ISSUE })
      expect(slot?.retype).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps the reason on the brief when the designer refuses a retyped graphic', async () => {
    const design = await import('@/lib/graphic-design')
    const refuse = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'no claim holds $5bn' })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'graphic' })

      const slot = await getShotSlot(db, slotId)
      expect(slot?.type).toBe('graphic')
      expect(slot?.brief).toMatchObject({ type: 'graphic', designIssue: 'no claim holds $5bn' })
      expect(slot?.brief).not.toHaveProperty('code')
      expect(slot?.retype).toBeNull()
    } finally {
      refuse.mockRestore()
    }
  })

  it('says why on the brief when a retyped graphic runs out of budget', async () => {
    const design = await import('@/lib/graphic-design')
    const broke = vi.spyOn(design, 'designGraphic').mockRejectedValueOnce(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.graphics',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'over-budget' })

      const slot = await getShotSlot(db, slotId)
      expect(slot?.type).toBe('graphic')
      const brief = slot?.brief as { designIssue?: string }
      expect(brief.designIssue).toMatch(/\S/)
      expect(slot?.brief).not.toHaveProperty('code')
      // The drafting marker goes with the budget stop too (final review I4).
      expect(slot?.retype).toBeNull()
    } finally {
      broke.mockRestore()
    }
  })

  it('says why once on the slot card when a parked plan runs out of budget designing a retyped graphic (decisions 293, 294)', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    const design = await import('@/lib/graphic-design')
    const broke = vi.spyOn(design, 'designGraphic').mockRejectedValueOnce(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.graphics',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'graphic') })
      expect(result).toMatchObject({ outcome: 'over-budget' })
      // The card's "Not designed" line carries the budget stop; a notice
      // beside it would say it twice.
      const brief = (await getShotSlot(db, slotId))?.brief as { designIssue?: string }
      expect(brief.designIssue).toMatch(
        /^The monthly spend ceiling would be crossed by anthropic llm\.graphics/,
      )
      expect(recordStop).not.toHaveBeenCalled()
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'The graphic could not be designed' }),
      )
    } finally {
      broke.mockRestore()
    }
  })

  it('holds the drafting marker while a retyped chart is designed, and clears it after (decision 295)', async () => {
    const design = await import('@/lib/graphic-design')
    const real = design.designGraphic
    let during: unknown = 'not read'
    const spy = vi.spyOn(design, 'designGraphic').mockImplementationOnce(async (...args) => {
      during = (await getShotSlot(db, slotId))?.retype
      return real(...args)
    })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'chart' })
      // The format picker and Redesign stay locked while the call is in flight.
      expect(during).toEqual({ state: 'drafting', target: 'chart' })
      // The designer is handed the chart, series and all.
      expect(spy.mock.calls[0]![1]).toMatchObject({ brief: { type: 'chart' } })
      const slot = await getShotSlot(db, slotId)
      expect(slot?.retype).toBeNull()
      expect(slot?.brief).toHaveProperty('code')
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps the reason on the chart when the designer refuses a retyped chart (decision 295)', async () => {
    const design = await import('@/lib/graphic-design')
    const refuse = vi
      .spyOn(design, 'designGraphic')
      .mockResolvedValueOnce({ ok: false, issue: 'nothing changes between 4.2 s and 11.0 s' })
    try {
      const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })
      expect(result).toMatchObject({ outcome: 'retyped', targetType: 'chart' })

      const slot = await getShotSlot(db, slotId)
      expect(slot?.type).toBe('chart')
      // The chart keeps its drafted series and says why it has no design.
      expect(slot?.brief).toMatchObject({
        type: 'chart',
        designIssue: 'nothing changes between 4.2 s and 11.0 s',
      })
      expect((slot?.brief as { dataRefs: string[] }).dataRefs).toHaveLength(1)
      expect(slot?.brief).not.toHaveProperty('code')
      expect(slot?.retype).toBeNull()
    } finally {
      refuse.mockRestore()
    }
  })
})

describeDb('slot-retyper on the answer helper (decision 293)', () => {
  let engine: InngestTestEngine
  let slotId = ''

  beforeEach(async () => {
    engine = new InngestTestEngine({ function: slotRetyper })
    callLlm.mockReset()
    vi.stubEnv('MOCK_PROVIDERS', '')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await db.delete(notices)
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
        type: 'still',
        brief: stillBrief,
        startMs: 0,
        durationMs: 8000,
      },
    ])
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    slotId = slot!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("takes a decline as final after one call, and shows the model's reason on the card", async () => {
    callLlm.mockResolvedValue({
      text: JSON.stringify({ error: 'No sourced numbers cover this beat.' }),
    })

    const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })

    expect(result).toMatchObject({ outcome: 'refused' })
    expect(callLlm).toHaveBeenCalledTimes(1)
    const slot = await getShotSlot(db, slotId)
    expect(slot?.type).toBe('still')
    expect(slot?.retype).toEqual({
      state: 'refused',
      target: 'chart',
      reason: 'No sourced numbers cover this beat.',
    })
  })

  it("takes the provider's content refusal as final, after one call", async () => {
    callLlm.mockRejectedValue(new ContentPolicyError('anthropic', 'the request was declined'))

    const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })

    expect(result).toMatchObject({ outcome: 'refused' })
    expect(callLlm).toHaveBeenCalledTimes(1)
    expect((await getShotSlot(db, slotId))?.retype).toEqual({
      state: 'refused',
      target: 'chart',
      reason: 'anthropic: the request was declined',
    })
  })

  it('says a budget stop once on the card: the refused line, and no notice beside it (decision 294)', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    recordStop.mockClear()
    notify.mockClear()
    callLlm.mockRejectedValue(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.retype',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )

    const { result } = await engine.execute({ events: retypeEvent(slotId, 'chart') })

    expect(result).toMatchObject({ outcome: 'over-budget' })
    expect((await getShotSlot(db, slotId))?.retype).toEqual({
      state: 'refused',
      target: 'chart',
      reason: expect.stringMatching(/^The monthly spend ceiling would be crossed/),
    })
    expect(recordStop).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'The re-type stopped' }))
  })

  it("records the places a drafted map was capped to on the slot's card", async () => {
    const places = Array.from({ length: 9 }, (_, at) => ({
      label: `City ${at + 1}`,
      lat: 10 + at,
      lon: 20 + at,
    }))
    callLlm.mockResolvedValue({
      text: JSON.stringify({
        brief: {
          type: 'map',
          coversText: stillBrief.coversText,
          description: stillBrief.description,
          motion: { kind: 'static' },
          transition: 'cut',
          locations: places,
          route: true,
        },
      }),
    })

    const { result } = await engine.execute({ events: retypeEvent(slotId, 'map') })

    expect(result).toMatchObject({ outcome: 'retyped', targetType: 'map' })
    const slot = await getShotSlot(db, slotId)
    expect(slot?.type).toBe('map')
    expect((slot?.brief as { locations: unknown[] }).locations).toEqual(places.slice(0, 8))
    expect(
      noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'slot', slotId).map(
        ({ kind, message }) => ({ kind, message }),
      ),
    ).toEqual([{ kind: 'trimmed', message: "Kept the first 8 of the map's places." }])
  })
})
