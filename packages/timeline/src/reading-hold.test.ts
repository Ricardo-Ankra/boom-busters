import type { Caption } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { PARAGRAPH_GAP_MS } from './compile'
import {
  endsClause,
  FIGURE_HOLD_MS,
  GRAPHIC_PAUSE_MS,
  planReadingPauses,
  READING_HOLD_MS,
} from './reading-hold'

function word(text: string, startMs: number, endMs = startMs + 300): Caption {
  return { text, startMs, endMs, timestampMs: startMs, confidence: 1 } as Caption
}

/** One paragraph, 0 to 6000: the graphic's last word 'four.' starts at 4000. */
const oneParagraph = [
  word('it', 0),
  word('raised', 1000),
  word('about', 2000),
  word('four.', 4000, 4300),
  word('Then', 4400),
  word('it', 5000),
]
const oneSpan = [{ startMs: 0, endMs: 6000 }]
const noShift = () => 0

describe('planReadingPauses', () => {
  const graphic = { startMs: 0, holdMs: READING_HOLD_MS }

  it('makes the silence after a graphic one second, counting the narrator’s own breath', () => {
    const { pauses, report } = planReadingPauses({
      slots: [graphic, { startMs: 4400 }],
      ranges: [{ first: 0, last: 3 }, null],
      words: oneParagraph,
      spans: oneSpan,
      shiftAt: noShift,
    })
    // 'four.' ends at 4300 and 'Then' starts at 4400: 100 ms is there already.
    expect(pauses).toEqual([{ slotIndex: 0, cutMs: 4350, pauseMs: 900, paragraphEnd: false }])
    expect(report).toEqual({ pauses: 1, addedMs: 900, midClause: 0, overlapped: 0 })
  })

  it('gives a chart the same second as any other graphic', () => {
    const { pauses } = planReadingPauses({
      slots: [{ startMs: 0, holdMs: FIGURE_HOLD_MS }, { startMs: 4400 }],
      ranges: [{ first: 0, last: 3 }, null],
      words: oneParagraph,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses[0]!.pauseMs).toBe(900)
  })

  it('adds no pause when the graphic stays up a second past its last word', () => {
    const { pauses } = planReadingPauses({
      slots: [graphic, { startMs: 5300 }],
      ranges: [{ first: 0, last: 3 }, null],
      words: oneParagraph,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses).toEqual([])
  })

  it('never adds more than the second when the last word runs into the next', () => {
    const words = oneParagraph.map((w) => (w.text === 'four.' ? { ...w, endMs: 4450 } : w))
    const { pauses } = planReadingPauses({
      slots: [graphic, { startMs: 4500 }],
      ranges: [{ first: 0, last: 3 }, null],
      words,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses[0]!.pauseMs).toBe(GRAPHIC_PAUSE_MS)
  })

  describe('at a paragraph end', () => {
    const words = [word('one', 0), word('done.', 4000, 5000), word('next', 5000), word('up', 5500)]
    const spans = [
      { startMs: 0, endMs: 5000 },
      { startMs: 5000, endMs: 9000 },
    ]
    const after = (paragraphPauseMs: number) =>
      planReadingPauses({
        slots: [graphic, { startMs: 5000 }],
        ranges: [{ first: 0, last: 1 }, null],
        words,
        spans,
        shiftAt: (t) => (t >= 5000 ? paragraphPauseMs : 0),
      }).pauses

    it('makes up the paragraph pause to one second instead of adding to it', () => {
      expect(after(PARAGRAPH_GAP_MS)).toEqual([
        { slotIndex: 0, cutMs: 5000, pauseMs: 300, paragraphEnd: true },
      ])
    })

    it('adds nothing when the paragraph pause is already a second or more', () => {
      expect(after(1000)).toEqual([])
      expect(after(1500)).toEqual([])
    })
  })

  it('skips a mid-clause last word', () => {
    const words = [...oneParagraph.slice(0, 3), word('the', 4000), ...oneParagraph.slice(4)]
    const { pauses, report } = planReadingPauses({
      slots: [graphic, { startMs: 4400 }],
      ranges: [{ first: 0, last: 3 }, null],
      words,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses).toEqual([])
    expect(report.midClause).toBe(1)
  })

  it('skips a slot overlapped by the next shot', () => {
    const { pauses, report } = planReadingPauses({
      slots: [graphic, { startMs: 3500 }],
      ranges: [{ first: 0, last: 3 }, null],
      words: oneParagraph,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses).toEqual([])
    expect(report.overlapped).toBe(1)
  })

  it('skips a slot whose next shot starts before the cut', () => {
    const { pauses, report } = planReadingPauses({
      slots: [graphic, { startMs: 4100 }],
      ranges: [{ first: 0, last: 3 }, null],
      words: oneParagraph,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses).toEqual([])
    expect(report).toEqual({ pauses: 0, addedMs: 0, midClause: 0, overlapped: 1 })
  })

  it('leaves the film last slot to the compiler', () => {
    const { pauses } = planReadingPauses({
      slots: [graphic],
      ranges: [{ first: 0, last: 3 }],
      words: oneParagraph,
      spans: oneSpan,
      shiftAt: noShift,
    })
    expect(pauses).toEqual([])
  })

  describe('at a chapter break', () => {
    const base = {
      slots: [graphic, { startMs: 5000 }],
      ranges: [{ first: 0, last: 1 }, null],
      words: [word('one', 0), word('done.', 4000, 5000), word('next', 5000), word('up', 5500)],
      spans: [
        { startMs: 0, endMs: 5000 },
        { startMs: 5000, endMs: 9000 },
      ],
      // 800 lead and a 3400 card before the next paragraph's words (900 overlap).
      shiftAt: (t: number) => (t >= 5000 ? 3300 : 0),
    }

    it('gives the graphic its second before the card covers it', () => {
      const { pauses } = planReadingPauses({
        ...base,
        chapterBreaks: new Map([[1, { cardStartMs: 5800 }]]),
      })
      expect(pauses).toEqual([{ slotIndex: 0, cutMs: 5000, pauseMs: 200, paragraphEnd: true }])
    })

    it('adds nothing at a break with no card, which is already longer', () => {
      const { pauses } = planReadingPauses({ ...base, chapterBreaks: new Map([[1, {}]]) })
      expect(pauses).toEqual([])
    })
  })
})

describe('endsClause', () => {
  it('is true where a clause closes', () => {
    for (const text of ['gone.', 'year,', '"done."', '(2020).']) expect(endsClause(text)).toBe(true)
  })
  it('is false mid-clause', () => {
    for (const text of ['the', '4.2bn']) expect(endsClause(text)).toBe(false)
  })
})
