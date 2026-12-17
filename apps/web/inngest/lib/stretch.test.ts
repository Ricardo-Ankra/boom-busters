import { describe, expect, it } from 'vitest'
import { cutStretch, stretchAnswerIssue, type StretchRow } from './stretch'
import type { TimedParagraph } from './shot-list'

const NEIGHBOURS = 'Re-plan works on neighbouring shots in one chapter.'
const NO_TIMINGS =
  'This narration has no word timings, so a stretch cannot be cut. Use Re-plan shot list instead.'

function words(text: string, startMs: number, stepMs = 500) {
  return text.split(' ').map((word, i) => ({ text: word, startMs: startMs + i * stepMs }))
}

const P0 = 'In 2021 CNBC reported that the company had lied to investors about its blood tests'
const P1 = 'Then the board stepped in and the founder was forced to resign within a week'
const P0_WORDS = words(P0, 0) // 16 words, 0 to 7500
const P1_WORDS = words(P1, 8500) // 15 words

const paragraphs: TimedParagraph[] = [
  { chapterId: 'c1', index: 0, text: P0, startMs: 0, durationMs: 8500, words: P0_WORDS },
  { chapterId: 'c1', index: 1, text: P1, startMs: 8500, durationMs: 8000, words: P1_WORDS },
]

const row = (id: string, index: number, startMs: number, durationMs: number, coversText: string) =>
  ({
    id,
    chapterId: 'c1',
    index,
    type: 'headline',
    brief: {},
    startMs,
    durationMs,
    coversText,
  }) satisfies StretchRow

const A = row('a', 0, 0, 4000, 'In 2021 CNBC reported that the company')
const B = row('b', 1, 4000, 4500, 'had lied to investors about its blood tests')
const C = row('c', 2, 8500, 8000, 'Then the board stepped in and the founder')

describe('cutStretch', () => {
  it('cuts the Theranos pair to the whole first paragraph', () => {
    const cut = cutStretch({ chapterRows: [A, B, C], selectedIds: [A.id, B.id], paragraphs })
    expect(cut).toMatchObject({
      ok: true,
      before: null,
      after: { id: C.id },
      stretch: {
        firstWord: 0,
        lastWord: P0_WORDS.length - 1,
        startMs: 0,
        endMs: 8500,
        pieces: [{ paragraphIndex: 0, seconds: 8.5 }],
        opening: 'In 2021 CNBC reported that the',
      },
    })
  })

  it("runs a stretch ending on the chapter's last shot to the end of its paragraph", () => {
    const cut = cutStretch({ chapterRows: [A, B, C], selectedIds: [C.id], paragraphs })
    expect(cut).toMatchObject({
      ok: true,
      before: { id: B.id },
      after: null,
      stretch: {
        firstWord: P0_WORDS.length,
        lastWord: P0_WORDS.length + P1_WORDS.length - 1,
        endMs: 16500,
        pieces: [{ paragraphIndex: 1, seconds: 8 }],
      },
    })
  })

  it('refuses a selection with a gap', () => {
    expect(cutStretch({ chapterRows: [A, B, C], selectedIds: [A.id, C.id], paragraphs })).toEqual({
      ok: false,
      refused: NEIGHBOURS,
    })
  })

  it('refuses an empty selection and an id outside the chapter', () => {
    expect(cutStretch({ chapterRows: [A, B, C], selectedIds: [], paragraphs })).toEqual({
      ok: false,
      refused: NEIGHBOURS,
    })
    expect(cutStretch({ chapterRows: [A, B, C], selectedIds: [A.id, 'z'], paragraphs })).toEqual({
      ok: false,
      refused: NEIGHBOURS,
    })
  })

  it('refuses a shot that starts on the same word as the next one', () => {
    // Two shots anchored to one word: nothing lies between them to re-plan.
    const X = row('x', 0, 0, 0, 'In 2021 CNBC reported that the company')
    const Y = row('y', 1, 0, 8500, 'In 2021 CNBC reported that the company')
    expect(cutStretch({ chapterRows: [X, Y, C], selectedIds: [X.id], paragraphs })).toEqual({
      ok: false,
      refused:
        'These shots and the next one start on the same word, so there is no narration to re-plan. Include the next shot in the selection.',
    })
  })

  it("reaches back to the chapter's first word when its first shot starts late", () => {
    // Chapter 2 of the embarrassing-moments film (2026-12-17): the chapter's
    // first shot was a graphic 30 words in, and no stretch could reach the
    // narration before it.
    const late = row('late', 0, 8500, 8000, 'Then the board stepped in and the founder')
    const cut = cutStretch({ chapterRows: [late], selectedIds: [late.id], paragraphs })
    expect(cut).toMatchObject({
      ok: true,
      before: null,
      after: null,
      stretch: {
        firstWord: 0,
        lastWord: P0_WORDS.length + P1_WORDS.length - 1,
        startMs: 0,
        endMs: 16500,
        opening: 'In 2021 CNBC reported that the',
      },
    })
  })

  it('reaches back over narration the shot before leaves uncovered', () => {
    // A ends at 2 s; nothing covers "that the company had lied..." until C.
    const short = row('a', 0, 0, 2000, 'In 2021 CNBC reported that the company')
    const cut = cutStretch({ chapterRows: [short, C], selectedIds: [C.id], paragraphs })
    expect(cut).toMatchObject({
      ok: true,
      before: { id: short.id },
      stretch: { firstWord: 4, startMs: 2000, opening: 'that the company had lied to' },
    })
  })

  it('refuses narration without word timings', () => {
    const bare = paragraphs.map((p) => ({ ...p, words: [] }))
    expect(cutStretch({ chapterRows: [A, B, C], selectedIds: [A.id], paragraphs: bare })).toEqual({
      ok: false,
      refused: NO_TIMINGS,
    })
  })
})

describe('stretchAnswerIssue', () => {
  const cut = cutStretch({ chapterRows: [A, B, C], selectedIds: [A.id, B.id], paragraphs })
  if (!cut.ok) throw new Error('fixture')
  const stretch = cut.stretch
  const good = [
    { type: 'still', startMs: 0, durationMs: 4000, coversText: A.coversText },
    { type: 'still', startMs: 4000, durationMs: 4500, coversText: B.coversText },
  ]
  const base = {
    stretch,
    rows: good,
    planned: 2,
    rejected: [],
    paragraphs,
    headlineAllowed: true,
    strictTiming: true,
  }

  it('accepts two quotes that start at the stretch and do not overlap', () => {
    expect(stretchAnswerIssue(base)).toBeNull()
  })

  it('refuses a quote outside the stretch', () => {
    const rows = [
      good[0]!,
      { type: 'still', startMs: 8500, durationMs: 4000, coversText: C.coversText },
    ]
    expect(stretchAnswerIssue({ ...base, rows })).toContain('Then the board stepped in')
  })

  it('refuses an answer that lost a slot in conversion', () => {
    const reason = 'chapter already has 1 headline shot, which is the cap'
    const issue = stretchAnswerIssue({
      ...base,
      rows: [good[0]!],
      planned: 3,
      rejected: [{ reason }],
    })
    expect(issue).toContain(reason)
  })

  it('refuses a first quote that does not start at the stretch', () => {
    const rows = [
      { type: 'still', startMs: 4000, durationMs: 4500, coversText: B.coversText },
      { type: 'still', startMs: 4000, durationMs: 4500, coversText: B.coversText },
    ]
    expect(stretchAnswerIssue({ ...base, rows })).not.toBeNull()
  })

  it('refuses quotes that overlap', () => {
    const rows = [
      { type: 'still', startMs: 0, durationMs: 4000, coversText: A.coversText },
      { type: 'still', startMs: 0, durationMs: 4500, coversText: A.coversText },
    ]
    expect(stretchAnswerIssue({ ...base, rows })).not.toBeNull()
  })

  it('refuses a headline where the chapter already has one', () => {
    const rows = [{ ...good[0]!, type: 'headline' }, good[1]!]
    expect(stretchAnswerIssue({ ...base, rows, headlineAllowed: false })).toMatch(/headline/)
  })

  it('refuses a too-short new shot only on the first attempt', () => {
    const rows = [
      { type: 'still', startMs: 0, durationMs: 500, coversText: A.coversText },
      { type: 'still', startMs: 500, durationMs: 8000, coversText: B.coversText },
    ]
    expect(stretchAnswerIssue({ ...base, rows, strictTiming: true })).not.toBeNull()
    expect(stretchAnswerIssue({ ...base, rows, strictTiming: false })).toBeNull()
  })

  it('accepts a 2.5 s still inside the opening window, and refuses it after the window', () => {
    const rows = [
      { type: 'still', startMs: 0, durationMs: 2500, coversText: A.coversText },
      { type: 'still', startMs: 2500, durationMs: 6000, coversText: B.coversText },
    ]
    const opening = { windowMs: 90_000, shotSeconds: 2.5 }
    expect(stretchAnswerIssue({ ...base, rows, opening })).toBeNull()
    expect(stretchAnswerIssue({ ...base, rows })).not.toBeNull()
  })
})

describe('stretchAnswerIssue in chapter context', () => {
  // Mid-paragraph: the selected shot X is followed by Y in the same paragraph.
  const X = { ...row('x', 0, 0, 3500, 'In 2021 CNBC reported that the company'), type: 'still' }
  const Y = {
    ...row('y', 1, 3500, 5000, 'had lied to investors about its blood tests'),
    type: 'still',
  }
  const cut = cutStretch({ chapterRows: [X, Y, C], selectedIds: [X.id], paragraphs })
  if (!cut.ok) throw new Error('fixture')
  const base = {
    stretch: cut.stretch,
    planned: 2,
    rejected: [],
    paragraphs,
    headlineAllowed: true,
    strictTiming: true,
  }
  // On its own clock the last new shot runs to the paragraph's end; in the
  // chapter it ends where Y starts, half a second later.
  const answer = [
    { type: 'still', startMs: 0, durationMs: 3000, coversText: 'In 2021 CNBC reported that the' },
    { type: 'still', startMs: 3000, durationMs: 5500, coversText: 'company' },
  ]

  it('accepts the answer judged alone (the blind spot)', () => {
    expect(stretchAnswerIssue({ ...base, rows: answer })).toBeNull()
  })

  it('refuses it on the first attempt once the shot after the stretch is counted', () => {
    expect(stretchAnswerIssue({ ...base, rows: answer, context: [Y, C] })).toBe(
      'this AI image is on screen for 1.0 s; it needs at least 3 s',
    )
    expect(
      stretchAnswerIssue({ ...base, rows: answer, context: [Y, C], strictTiming: false }),
    ).toBeNull()
  })

  it('in chapter context, a 2.5 s still inside the opening window is accepted', () => {
    const X2 = { ...row('x2', 0, 0, 2500, 'In 2021 CNBC reported that'), type: 'still' }
    const Y2 = {
      ...row('y2', 1, 2500, 6000, 'the company had lied to investors about its blood tests'),
      type: 'still',
    }
    const cut2 = cutStretch({ chapterRows: [X2, Y2, C], selectedIds: [X2.id], paragraphs })
    if (!cut2.ok) throw new Error('fixture')
    const rows = [{ type: 'still', startMs: 0, durationMs: 2500, coversText: X2.coversText }]
    const input = { ...base, stretch: cut2.stretch, planned: 1, rows, context: [Y2, C] }
    const opening = { windowMs: 90_000, shotSeconds: 2.5 }
    expect(stretchAnswerIssue({ ...input, opening })).toBeNull()
    expect(stretchAnswerIssue(input)).toBe(
      'this AI image is on screen for 2.5 s; it needs at least 3 s',
    )
  })

  it('does not refuse for findings on shots outside the stretch', () => {
    const W = { ...row('w', 2, 6000, 2500, 'about its blood tests'), type: 'headline' }
    const shortY = { ...Y, durationMs: 2500, coversText: 'had lied to investors' }
    const whole = [{ type: 'still', startMs: 0, durationMs: 3500, coversText: X.coversText }]
    expect(
      stretchAnswerIssue({ ...base, planned: 1, rows: whole, context: [shortY, W, C] }),
    ).toBeNull()
  })
})
