// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BridgeAnswerPending, BudgetExceededError } from '@boom-busters/schemas'
import { StepError } from 'inngest'
import type * as GraphicDesign from '@/lib/graphic-design'

const designGraphic = vi.fn()
const reviewGraphic = vi.fn()
vi.mock('@/lib/graphic-design', async (importOriginal) => ({
  ...(await importOriginal<typeof GraphicDesign>()),
  designGraphic: (...args: unknown[]) => designGraphic(...args),
  reviewGraphic: (...args: unknown[]) => reviewGraphic(...args),
}))

import {
  DESIGN_COLLECTS_MAX,
  designOneGraphic,
  designPlannedGraphics,
  GAVE_UP_ISSUE,
  plannedGraphics,
} from './graphic-steps'

const graphic = (coversText: string) => ({
  chapterId: 'c1',
  index: 0,
  type: 'graphic',
  startMs: 0,
  durationMs: 6000,
  brief: {
    type: 'graphic',
    coversText,
    description: 'd',
    motion: { kind: 'static' },
    transition: 'cut',
    intent: 'i',
    intentClaimIds: [],
  },
})
const still = {
  chapterId: 'c1',
  index: 1,
  type: 'still',
  startMs: 6000,
  durationMs: 3000,
  brief: { type: 'still' },
}
/** A chart as the shot list plans it, or (with `code`) one designed before. */
const chart = (code?: unknown) => ({
  chapterId: 'c1',
  index: 2,
  type: 'chart',
  startMs: 9000,
  durationMs: 6000,
  brief: {
    type: 'chart',
    coversText: 'Acme raised four billion.',
    description: 'The raise, drawn.',
    motion: { kind: 'static' },
    transition: 'cut',
    chartKind: 'bar',
    series: [
      {
        label: 'Raised',
        unit: 'USD bn',
        points: [
          { x: '2023', y: 1 },
          { x: '2024', y: 4 },
        ],
      },
    ],
    dataRefs: ['01J00000000000000000000001'],
    takeaway: 'Four billion in a year.',
    reveal: 'draw-on',
    ...(code ? { code } : {}),
  },
})
const CODE = {
  version: 1,
  source: 'function Graphic() { return null }',
  compiled: 'function Graphic() {\n  return null;\n}\n',
  title: 'Designed before',
  facts: [],
  words: [],
  durationMs: 6000,
}
const CONTEXT = {
  projectId: 'p',
  caseTitle: 'c',
  claims: [],
  logos: [],
  paragraphs: [],
}

beforeEach(() => {
  designGraphic.mockReset()
  reviewGraphic.mockReset()
  reviewGraphic.mockResolvedValue({ outcome: 'skipped', reason: 'switched off in Settings' })
})

describe('designPlannedGraphics (decisions 289, 295)', () => {
  it('stores what the review step made of a design, and the design itself when it skipped (decision 389)', async () => {
    designGraphic
      .mockResolvedValueOnce({ ok: true, code: CODE })
      .mockResolvedValueOnce({ ok: true, code: CODE })
    reviewGraphic
      .mockResolvedValueOnce({
        outcome: 'revised',
        code: { ...CODE, title: 'Revised', review: 'revised' },
      })
      .mockResolvedValueOnce({ outcome: 'skipped', reason: 'no frames to show' })
    const result = await designPlannedGraphics(async (_id, fn) => fn(), {
      prefix: 'graphic-0',
      rows: [graphic('a'), graphic('b')] as never,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: { title: 'Revised', review: 'revised' } })
    expect(result.rows[1]!.brief).toMatchObject({ code: CODE })
    // The review is handed the designed brief on the slot's own clock.
    expect(reviewGraphic.mock.calls[0]![1]).toMatchObject({
      chapterId: 'c1',
      startMs: 0,
      durationMs: 6000,
      brief: { code: CODE },
    })
  })

  it('runs one named step per graphic and leaves other rows alone', async () => {
    designGraphic
      .mockResolvedValueOnce({ ok: true, code: CODE })
      .mockResolvedValueOnce({ ok: false, issue: 'no digits' })
    const ids: string[] = []
    const result = await designPlannedGraphics(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [graphic('a'), still, graphic('b')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
      },
    )
    // A design that lands is reviewed in a step of its own (decision 389); a refused one is not.
    expect(ids).toEqual(['graphic-0-0', 'graphic-0-0-review', 'graphic-0-1'])
    expect(result).toMatchObject({ ok: true, undesigned: 1 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: CODE })
    expect(result.rows[1]).toBe(still)
    expect(result.rows[2]!.brief).toMatchObject({ designIssue: 'no digits' })
  })

  it('designs a chart without code in a step of its own, and counts a refused design (decision 295)', async () => {
    designGraphic
      .mockResolvedValueOnce({ ok: true, code: CODE })
      .mockResolvedValueOnce({ ok: false, issue: 'nothing changes between 1.0 s and 8.0 s' })
    const ids: string[] = []
    const result = await designPlannedGraphics(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [chart(), graphic('a')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
      },
    )
    // A chart takes ids of its own; graphics keep the numbering they had.
    expect(ids).toEqual(['graphic-0-chart-0', 'graphic-0-chart-0-review', 'graphic-0-0'])
    expect(designGraphic.mock.calls[0]![1]).toMatchObject({
      chapterId: 'c1',
      startMs: 9000,
      durationMs: 6000,
      brief: { type: 'chart', takeaway: 'Four billion in a year.' },
    })
    expect(result).toMatchObject({ ok: true, undesigned: 1 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ type: 'chart', code: CODE })
    expect(result.rows[1]!.brief).toMatchObject({
      type: 'graphic',
      designIssue: 'nothing changes between 1.0 s and 8.0 s',
    })
  })

  it('makes the retry a first answer earned in a step of its own (decision 470)', async () => {
    const retry = { call: 'retry: refused', issue: '"From 97%" is set at 26 px' }
    designGraphic
      .mockResolvedValueOnce({ ok: false, issue: '"From 97%" is set at 26 px', retry })
      .mockResolvedValueOnce({ ok: true, code: CODE })
    const ids: string[] = []
    const result = await designPlannedGraphics(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [chart()] as never,
        context: CONTEXT,
        chapterTitle: 'One',
      },
    )
    expect(ids).toEqual([
      'graphic-0-chart-0',
      'graphic-0-chart-0-retry',
      'graphic-0-chart-0-review',
    ])
    expect(designGraphic.mock.calls[0]![2]).toEqual({ firstOnly: true })
    expect(designGraphic.mock.calls[1]![2]).toEqual({ resume: retry })
    expect(result).toMatchObject({ ok: true, undesigned: 0 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ type: 'chart', code: CODE })
    expect(result.rows[0]!.brief).not.toHaveProperty('designIssue')
  })

  it('makes a third try in a step of its own when the retry earned one (decision 578)', async () => {
    const retry = { call: 'retry: refused', issue: 'first' }
    const again = { call: 'retry: refused again', issue: 'second', earlier: 'first' }
    designGraphic
      .mockResolvedValueOnce({ ok: false, issue: 'first', retry })
      .mockResolvedValueOnce({ ok: false, issue: 'second', retry: again })
      .mockResolvedValueOnce({ ok: true, code: CODE })
    const ids: string[] = []
    const result = await designPlannedGraphics(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [graphic('a')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
        runId: 'run-1',
      },
    )
    expect(ids).toEqual([
      'graphic-0-0',
      'graphic-0-0-retry',
      'graphic-0-0-retry-again',
      'graphic-0-0-review',
    ])
    expect(designGraphic.mock.calls[2]![2]).toEqual({
      resume: again,
      bridgeJobScope: 'run-1/graphic-0-0-retry-again',
    })
    expect(result).toMatchObject({ ok: true, undesigned: 0 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: CODE })
    expect(result.rows[0]!.brief).not.toHaveProperty('designIssue')
  })

  it("stores the third try's issue when it is refused too, and asks no fourth (decision 578)", async () => {
    const retry = { call: 'retry: refused', issue: 'x' }
    designGraphic.mockResolvedValue({ ok: false, issue: 'still refused', retry })
    const result = await designPlannedGraphics(async (_id, fn) => fn(), {
      prefix: 'graphic-0',
      rows: [graphic('a')] as never,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    expect(designGraphic).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({ ok: true, undesigned: 1 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ designIssue: 'still refused' })
  })

  it("stores the retry's issue when the retry is refused too (decision 470)", async () => {
    designGraphic
      .mockResolvedValueOnce({
        ok: false,
        issue: 'first',
        retry: { call: 'retry: refused', issue: 'first' },
      })
      .mockResolvedValueOnce({ ok: false, issue: 'second' })
    const result = await designPlannedGraphics(async (_id, fn) => fn(), {
      prefix: 'graphic-0',
      rows: [graphic('a')] as never,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    expect(designGraphic).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ ok: true, undesigned: 1 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ designIssue: 'second' })
  })

  it('collects an answer the bridge was still writing in the next steps, under one job name (decision 472)', async () => {
    const pending = { ok: false, issue: 'still writing', pending: true }
    designGraphic
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ ok: true, code: CODE })
    const ids: string[] = []
    const result = await designPlannedGraphics(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [graphic('a')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
        runId: 'run-1',
      },
    )
    expect(ids).toEqual([
      'graphic-0-0',
      'graphic-0-0-collect-1',
      'graphic-0-0-collect-2',
      'graphic-0-0-review',
    ])
    // Every step of the attempt asks under the same job name, so it collects that answer.
    for (const call of designGraphic.mock.calls) {
      expect(call[2]).toEqual({ firstOnly: true, bridgeJobScope: 'run-1/graphic-0-0' })
    }
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: CODE })
    expect(result).toMatchObject({ undesigned: 0 })
  })

  it('says so on the slot when every collect is still writing (decision 472)', async () => {
    designGraphic.mockResolvedValue({ ok: false, issue: 'still writing', pending: true })
    const ids: string[] = []
    const result = await designPlannedGraphics(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [graphic('a')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
        runId: 'run-1',
      },
    )
    expect(ids).toHaveLength(1 + DESIGN_COLLECTS_MAX)
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ designIssue: GAVE_UP_ISSUE })
    expect(result).toMatchObject({ undesigned: 1 })
  })

  it('names no job without a run, so a call runs as before (decision 472)', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    await designPlannedGraphics(async (_id, fn) => fn(), {
      prefix: 'graphic-0',
      rows: [graphic('a')] as never,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    expect(designGraphic.mock.calls[0]![2]).toEqual({ firstOnly: true })
  })

  it('leaves a chart that already carries code alone (decision 295)', async () => {
    const designed = chart(CODE)
    const result = await designPlannedGraphics(async (_id, fn) => fn(), {
      prefix: 'graphic-0',
      rows: [designed] as never,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    expect(designGraphic).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: true, undesigned: 0 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]).toBe(designed)
  })

  it('returns a gate when the budget runs out, with every row: designed so far, the rest stopped (decision 510)', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE }).mockRejectedValueOnce(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.graphics',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )
    const result = await designPlannedGraphics(async (_id, fn) => fn(), {
      prefix: 'graphic-0',
      rows: [graphic('a'), graphic('b'), still, graphic('c')] as never,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    expect(result).toMatchObject({ ok: false, gate: { gate: 'budget' }, undesigned: 2 })
    // The stop is the stop: nothing after it is asked for.
    expect(designGraphic).toHaveBeenCalledTimes(2)
    expect(result.rows.map((row) => row.type)).toEqual(['graphic', 'graphic', 'still', 'graphic'])
    expect(result.rows[0]!.brief).toMatchObject({ code: CODE })
    expect(result.rows[1]!.brief).toMatchObject({
      designIssue: expect.stringMatching(/^the designer stopped \(.+\); press Redesign/),
    })
    expect(result.rows[2]).toBe(still)
    expect(result.rows[3]!.brief).toMatchObject({ designIssue: expect.stringMatching(/stopped/) })
  })

  it('keeps a graphic whose design step failed after its retries, with the error, and designs the next (decision 510)', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    const result = await designPlannedGraphics(
      async (id, fn) => {
        if (id === 'graphic-0-0')
          throw new StepError(id, new Error('HTTP 504 before the SDK responded'))
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [graphic('a'), graphic('b')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
      },
    )
    expect(result).toMatchObject({ ok: true, undesigned: 1 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({
      coversText: 'a',
      designIssue:
        'the designer failed (HTTP 504 before the SDK responded); press Redesign to try again',
    })
    expect(result.rows[1]!.brief).toMatchObject({ code: CODE })
  })

  it('keeps a design unreviewed when its review step failed after its retries (decision 510)', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    const result = await designPlannedGraphics(
      async (id, fn) => {
        if (id.endsWith('-review')) throw new StepError(id, new Error('browser crashed'))
        return fn()
      },
      {
        prefix: 'graphic-0',
        rows: [graphic('a')] as never,
        context: CONTEXT,
        chapterTitle: 'One',
      },
    )
    expect(result).toMatchObject({ ok: true, undesigned: 0 })
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: CODE })
  })

  it('lets any other error through: only a spent step belongs to the slot', async () => {
    await expect(
      designPlannedGraphics(
        async () => {
          throw new Error('not a step failure')
        },
        {
          prefix: 'graphic-0',
          rows: [graphic('a')] as never,
          context: CONTEXT,
          chapterTitle: 'One',
        },
      ),
    ).rejects.toThrow('not a step failure')
  })
})

describe('the review as a bridge job (decision 514)', () => {
  const stillWriting = () => new BridgeAnswerPending('run-1/graphic-0-0-review:critic')
  const input = (extra: Record<string, unknown> = {}) => ({
    prefix: 'graphic-0',
    rows: [graphic('a')] as never,
    context: CONTEXT,
    chapterTitle: 'One',
    runId: 'run-1',
    ...extra,
  })
  const recording = () => {
    const ids: string[] = []
    return {
      ids,
      run: async <T>(id: string, fn: () => Promise<T>) => {
        ids.push(id)
        return fn()
      },
    }
  }

  it('collects a review the bridge was still writing, and uses it as before', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    reviewGraphic.mockRejectedValueOnce(stillWriting()).mockResolvedValueOnce({
      outcome: 'revised',
      code: { ...CODE, title: 'Revised', review: 'revised' },
    })
    const { ids, run } = recording()
    const result = await designPlannedGraphics(run, input())
    expect(ids).toEqual(['graphic-0-0', 'graphic-0-0-review', 'graphic-0-0-review-collect-1'])
    // Every step of the attempt asks under the one job name.
    for (const call of reviewGraphic.mock.calls) {
      expect(call[2].bridgeJob.scope).toBe('run-1/graphic-0-0-review')
    }
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: { title: 'Revised', review: 'revised' } })
  })

  it('names a chart review for its own step', async () => {
    reviewGraphic.mockRejectedValueOnce(stillWriting()).mockResolvedValueOnce({
      outcome: 'kept',
      code: { ...CODE, review: 'kept' },
    })
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    const second = recording()
    await designPlannedGraphics(second.run, input({ rows: [chart()] }))
    expect(second.ids).toEqual([
      'graphic-0-chart-0',
      'graphic-0-chart-0-review',
      'graphic-0-chart-0-review-collect-1',
    ])
    expect(reviewGraphic.mock.calls[0]![2].bridgeJob.scope).toBe('run-1/graphic-0-chart-0-review')
  })

  it('keeps the design unreviewed, and goes on, when the review is still pending after every collect', async () => {
    designGraphic.mockResolvedValue({ ok: true, code: CODE })
    reviewGraphic.mockRejectedValue(stillWriting())
    const { ids, run } = recording()
    const result = await designPlannedGraphics(run, input({ rows: [graphic('a'), graphic('b')] }))
    expect(ids.filter((id) => id.startsWith('graphic-0-0-review'))).toHaveLength(
      1 + DESIGN_COLLECTS_MAX,
    )
    // The next graphic is still designed, and both stand as designed.
    expect(ids).toContain('graphic-0-1')
    if (!result.ok) throw new Error('unreachable')
    expect(result).toMatchObject({ undesigned: 0 })
    expect(result.rows[0]!.brief).toMatchObject({ code: CODE })
    expect(result.rows[1]!.brief).toMatchObject({ code: CODE })
  })

  it('lets a budget stop or an unavailable bridge through as it always did', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    const stop = new BudgetExceededError({
      provider: 'anthropic',
      operation: 'llm.graphics',
      budgetUsd: 10,
      monthSpendUsd: 10,
      estimateUsd: 0.1,
    })
    reviewGraphic.mockRejectedValueOnce(stop)
    await expect(designPlannedGraphics(recording().run, input())).rejects.toBe(stop)
  })

  it('goes on unchanged with a review outcome stored before the deploy, asking nothing more', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    const { ids, run } = recording()
    const replay = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
      if (id !== 'graphic-0-0-review') return run(id, fn)
      ids.push(id)
      return { ...graphic('a').brief, code: { ...CODE, review: 'kept' } } as T
    }
    const result = await designPlannedGraphics(replay, input())
    expect(ids).toEqual(['graphic-0-0', 'graphic-0-0-review'])
    expect(reviewGraphic).not.toHaveBeenCalled()
    if (!result.ok) throw new Error('unreachable')
    expect(result.rows[0]!.brief).toMatchObject({ code: { review: 'kept' } })
  })

  it('gives no job to a caller without a run, so the review runs as before', async () => {
    designGraphic.mockResolvedValueOnce({ ok: true, code: CODE })
    await designPlannedGraphics(recording().run, input({ runId: undefined }))
    expect(reviewGraphic.mock.calls[0]![2]?.bridgeJob).toBeUndefined()
  })
})

describe('plannedGraphics and designOneGraphic (decision 517)', () => {
  it('plannedGraphics gives the same ids as today', () => {
    const planned = plannedGraphics(
      [graphic('a'), still, chart(), graphic('b'), chart(CODE)] as never,
      'graphic-2',
    )
    expect(planned.map((g) => g.id)).toEqual(['graphic-2-0', 'graphic-2-chart-0', 'graphic-2-1'])
    expect(planned.map((g) => g.position)).toEqual([0, 2, 3])
  })

  it('designOneGraphic keeps a failed step as "the designer failed" and does not stop', async () => {
    const [planned] = plannedGraphics([graphic('a')] as never, 'graphic-0')
    const failing = new StepError('graphic-0-0', new Error('provider down'))
    const outcome = await designOneGraphic(
      async () => {
        throw failing
      },
      { graphic: planned!, context: CONTEXT, chapterTitle: 'One' },
    )
    if (!outcome.ok) throw new Error('unreachable')
    expect(outcome.undesigned).toBe(1)
    expect(outcome.row.brief).toMatchObject({
      designIssue: expect.stringMatching(/^the designer failed/),
    })
  })

  it('designOneGraphic returns a budget gate', async () => {
    const [planned] = plannedGraphics([graphic('a')] as never, 'graphic-0')
    designGraphic.mockRejectedValue(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'llm.graphics',
        budgetUsd: 5,
        monthSpendUsd: 5,
        estimateUsd: 0.05,
      }),
    )
    const outcome = await designOneGraphic(async (_id, fn) => fn(), {
      graphic: planned!,
      context: CONTEXT,
      chapterTitle: 'One',
    })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) throw new Error('unreachable')
    expect(outcome.gate).toBeTruthy()
  })

  it('designOneGraphic skips a graphic whose guard says so, asking the designer for nothing (F1)', async () => {
    const [planned] = plannedGraphics([graphic('a')] as never, 'graphic-0')
    const ids: string[] = []
    const outcome = await designOneGraphic(
      async (id, fn) => {
        ids.push(id)
        return fn()
      },
      {
        graphic: planned!,
        context: CONTEXT,
        chapterTitle: 'One',
        runId: 'run-1',
        skipDesign: async () => true,
      },
    )
    expect(designGraphic).not.toHaveBeenCalled()
    expect(reviewGraphic).not.toHaveBeenCalled()
    expect(ids).toEqual(['graphic-0-0'])
    expect(outcome).toEqual({ ok: true, row: planned!.row, undesigned: 0 })
  })

  it('designOneGraphic designs as usual when the guard says no', async () => {
    const [planned] = plannedGraphics([graphic('a')] as never, 'graphic-0')
    designGraphic.mockResolvedValue({ ok: true, code: CODE })
    const guard = vi.fn(async () => false)
    const outcome = await designOneGraphic(async (_id, fn) => fn(), {
      graphic: planned!,
      context: CONTEXT,
      chapterTitle: 'One',
      skipDesign: guard,
    })
    expect(guard).toHaveBeenCalledTimes(1)
    expect(designGraphic).toHaveBeenCalledTimes(1)
    expect(outcome.ok).toBe(true)
  })
})
