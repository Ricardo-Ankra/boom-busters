import { describe, expect, it } from 'vitest'
import type { TimedParagraph } from './shot-list'
import { bodyPaceWarnings, repairStretches, timingFindings } from './timing-findings'
import type { TimingFinding, TimingSlot } from './timing-findings'

const TEXT =
  'Other tallies went higher. In 2021, CNBC reported that Holmes persuaded investors to put up 945 million.'
const SECOND = 'In 2021, CNBC reported that Holmes persuaded investors to put up 945 million.'

function paragraphOf(
  text: string,
  over: Partial<TimedParagraph> & { startMs?: number } = {},
): TimedParagraph {
  const startMs = over.startMs ?? 0
  const tokens = text.split(' ')
  return {
    chapterId: 'c1',
    index: 0,
    text,
    startMs,
    durationMs: tokens.length * 500,
    words: tokens.map((t, i) => ({ text: t, startMs: startMs + i * 500 })),
    ...over,
  }
}

const paragraph = paragraphOf(TEXT)
const A: TimingSlot = {
  chapterId: 'c1',
  type: 'headline',
  startMs: 0,
  durationMs: 2_000,
  coversText: TEXT,
}
const B: TimingSlot = {
  chapterId: 'c1',
  type: 'stock',
  startMs: 2_000,
  durationMs: 6_500,
  coversText: SECOND,
}

function slot(over: Partial<TimingSlot>): TimingSlot {
  return {
    chapterId: 'c1',
    type: 'stock',
    startMs: 0,
    durationMs: 6_000,
    coversText: null,
    ...over,
  }
}
function finding(stretch: number[], chapterId = 'c1'): TimingFinding {
  return { kind: 'too-short', chapterId, slotIndexes: [stretch[0]!], stretch, message: '' }
}

describe('timingFindings', () => {
  it('flags the Theranos headline as too short and the pair as sharing a sentence', () => {
    const found = timingFindings([A, B], [paragraph])
    expect(found.map((f) => [f.kind, f.slotIndexes, f.stretch])).toEqual([
      ['too-short', [0], [0, 1]],
      ['shared-sentence', [0, 1], [0, 1]],
    ])
    expect(found[0]!.message).toBe(
      'this news headline is on screen for 2.0 s; it needs at least 5 s',
    )
    expect(found[1]!.message).toBe(
      'this shot and the next both quote "In 2021, CNBC reported that Holmes…"; one sentence needs one shot',
    )
  })

  it('says phrase only for a shot that starts inside the opening window', () => {
    const inside = timingFindings([A, B], [paragraph], 1, { windowMs: 90_000, shotSeconds: 2.5 })
    expect(inside.find((f) => f.kind === 'shared-sentence')!.message).toContain(
      'one phrase needs one shot',
    )
    const later = paragraphOf(TEXT, { startMs: 10_000 })
    const outside = timingFindings(
      [
        { ...A, startMs: 10_000 },
        { ...B, startMs: 12_000 },
      ],
      [later],
      1,
      { windowMs: 5_000, shotSeconds: 2.5 },
    )
    expect(outside.find((f) => f.kind === 'shared-sentence')!.message).toContain(
      'one sentence needs one shot',
    )
  })

  it('judges the minimum times the format shot hold', () => {
    const long = paragraphOf(TEXT, { durationMs: 20_000 })
    const still = slot({ type: 'still', startMs: 0, durationMs: 5_000, coversText: null })
    expect(timingFindings([still], [long])).toEqual([])
    expect(timingFindings([still], [long], 1)).toEqual([])
    const found = timingFindings([still], [long], 2)
    expect(found.map((f) => f.kind)).toEqual(['too-short'])
    expect(found[0]!.message).toBe('this AI image is on screen for 5.0 s; it needs at least 6 s')
    expect(timingFindings([still], [long], 2.5)[0]!.message).toContain('at least 7.5 s')
  })

  it('does not flag a lone shot in a paragraph shorter than its minimum', () => {
    const short = paragraphOf('A very short line.', { durationMs: 2_000 })
    expect(
      timingFindings([slot({ startMs: 0, durationMs: 2_000, coversText: null })], [short]),
    ).toEqual([])
  })

  it('re-plans the previous shot with the last shot of a paragraph', () => {
    const p = paragraphOf(TEXT, { durationMs: 9_000 })
    const found = timingFindings(
      [slot({ startMs: 0, durationMs: 6_000 }), slot({ startMs: 6_000, durationMs: 1_500 })],
      [p],
    )
    expect(found.map((f) => [f.kind, f.slotIndexes, f.stretch])).toEqual([
      ['too-short', [1], [0, 1]],
    ])
    expect(found[0]!.message).toBe('this stock shot is on screen for 1.5 s; it needs at least 3 s')
  })

  it('never builds a stretch across chapters', () => {
    const p1 = paragraphOf(TEXT, { durationMs: 9_000 })
    const p2 = paragraphOf(TEXT, { chapterId: 'c2', startMs: 9_000, durationMs: 9_000 })
    const found = timingFindings(
      [
        slot({ startMs: 0, durationMs: 6_000 }),
        slot({ startMs: 6_000, durationMs: 1_500 }),
        slot({ chapterId: 'c2', startMs: 9_000, durationMs: 6_000 }),
      ],
      [p1, p2],
    )
    expect(found.map((f) => f.stretch)).toEqual([[0, 1]])
    const alone = timingFindings(
      [
        slot({ startMs: 6_000, durationMs: 1_500 }),
        slot({ chapterId: 'c2', startMs: 9_000, durationMs: 6_000 }),
      ],
      [p1, p2],
    )
    expect(alone.map((f) => f.stretch)).toEqual([[0]])
  })

  it('finds no shared sentence without word timings', () => {
    const found = timingFindings([A, B], [{ ...paragraph, words: [] }])
    expect(found.map((f) => f.kind)).toEqual(['too-short'])
  })
})

describe('repairStretches', () => {
  it('merges touching stretches into one', () => {
    expect(repairStretches([finding([0, 1]), finding([1, 2]), finding([4, 5])])).toEqual([
      [0, 1, 2],
      [4, 5],
    ])
  })

  it('merges stretches that are adjacent, and keeps chapters apart', () => {
    expect(
      repairStretches([finding([2, 3]), finding([0, 1]), finding([4], 'c2'), finding([5], 'c2')]),
    ).toEqual([
      [0, 1, 2, 3],
      [4, 5],
    ])
    expect(repairStretches([finding([3], 'c1'), finding([4], 'c2')])).toEqual([[3], [4]])
  })
})

describe('window-aware minimums', () => {
  const pace90 = { windowMs: 90_000, shotSeconds: 2.5 }
  const still = (over: Partial<TimingSlot>): TimingSlot => slot({ type: 'still', ...over })
  const open = paragraphOf('one two three four five six seven eight', { startMs: 0 })
  const late = paragraphOf('one two three four five six seven eight', { startMs: 120_000 })
  const filler = (over: Partial<TimingSlot>): TimingSlot => still({ durationMs: 4_000, ...over })

  it('a 2.5 s still inside the opening window is not too short', () => {
    const slots = [still({ startMs: 0, durationMs: 2_500 }), filler({ startMs: 2_500 })]
    expect(timingFindings(slots, [open], 1, pace90)).toEqual([])
  })
  it('the same still after the window is too short', () => {
    const slots = [still({ startMs: 120_000, durationMs: 2_500 }), filler({ startMs: 122_500 })]
    expect(timingFindings(slots, [late], 1, pace90)[0]?.kind).toBe('too-short')
  })
  it('a 1.5 s still inside the window is still too short', () => {
    const slots = [still({ startMs: 0, durationMs: 1_500 }), filler({ startMs: 1_500 })]
    expect(timingFindings(slots, [open], 1, pace90)[0]?.kind).toBe('too-short')
  })
  it('other types keep their minimum inside the window', () => {
    const slots = [
      slot({ type: 'chart', startMs: 0, durationMs: 2_500 }),
      filler({ startMs: 2_500 }),
    ]
    expect(timingFindings(slots, [open], 1, pace90)[0]?.kind).toBe('too-short')
  })
  it('without an opening pace nothing changes', () => {
    const slots = [still({ startMs: 0, durationMs: 2_500 }), filler({ startMs: 2_500 })]
    expect(timingFindings(slots, [open], 1, null)).toEqual(timingFindings(slots, [open]))
    expect(timingFindings(slots, [open])[0]?.kind).toBe('too-short')
  })
})

describe('bodyPaceWarnings', () => {
  const pace90 = { windowMs: 90_000, shotSeconds: 2.5 }
  const at = (startMs: number, durationMs: number) => ({ startMs, durationMs })
  const bodySlots = [at(100_000, 1_800), at(101_800, 1_800), at(103_600, 1_800), at(105_400, 6_000)]

  it('warns once for a run of three body shots under half the body pace', () => {
    expect(bodyPaceWarnings(bodySlots, { bodyShotSeconds: 4, opening: pace90 })).toHaveLength(1)
  })
  it('says nothing without a body pace', () => {
    expect(bodyPaceWarnings(bodySlots, { bodyShotSeconds: null, opening: pace90 })).toEqual([])
  })
  it('ignores the fast opening and runs shorter than three', () => {
    const opening = [at(0, 1_800), at(1_800, 1_800), at(3_600, 1_800)]
    expect(bodyPaceWarnings(opening, { bodyShotSeconds: 4, opening: pace90 })).toEqual([])
    expect(
      bodyPaceWarnings([at(100_000, 1_800), at(101_800, 1_800)], {
        bodyShotSeconds: 4,
        opening: pace90,
      }),
    ).toEqual([])
  })
  it('counts a separated run separately', () => {
    const slots = [...bodySlots, at(111_400, 1_800), at(113_200, 1_800), at(115_000, 1_800)]
    expect(bodyPaceWarnings(slots, { bodyShotSeconds: 4, opening: pace90 })).toHaveLength(2)
  })
})
