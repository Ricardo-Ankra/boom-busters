import { describe, expect, it } from 'vitest'
import {
  dropFixedParagraphs,
  isFixedParagraph,
  joinFixedParagraphs,
  splitFixedParagraphs,
  throughOpeningQuestion,
  withFixedLines,
} from './fixed-lines'

const format = { introLine: 'Settle in.', outroLine: 'Sleep well.' }
const none = { introLine: '', outroLine: '' }

describe('withFixedLines', () => {
  it('prepends the opening line to chapter 0 and appends the closing line to the last', () => {
    expect(withFixedLines(['A\n\nB', 'C'], format)).toEqual([
      'Settle in.\n\nA\n\nB',
      'C\n\nSleep well.',
    ])
  })

  it('is idempotent', () => {
    const once = withFixedLines(['A\n\nB', 'C'], format)
    expect(withFixedLines(once, format)).toEqual(once)
  })

  it('changes nothing for empty lines', () => {
    expect(withFixedLines(['A', 'B'], none)).toEqual(['A', 'B'])
  })

  it('places both lines in a single chapter', () => {
    expect(withFixedLines(['A'], format)).toEqual(['Settle in.\n\nA\n\nSleep well.'])
  })

  it('handles no chapters', () => {
    expect(withFixedLines([], format)).toEqual([])
  })
})

describe('withFixedLines after the opening', () => {
  const after = { ...format, introLinePlacement: 'after-opening' as const }

  it('ends chapter 0 with the opening line', () => {
    expect(withFixedLines(['A\n\nB', 'C'], after)).toEqual([
      'A\n\nB\n\nSettle in.',
      'C\n\nSleep well.',
    ])
  })

  it('is idempotent', () => {
    const once = withFixedLines(['A\n\nB', 'C'], after)
    expect(withFixedLines(once, after)).toEqual(once)
  })

  it('puts the opening line before the closing line in a single chapter, and stays put', () => {
    const once = withFixedLines(['A'], after)
    expect(once).toEqual(['A\n\nSettle in.\n\nSleep well.'])
    expect(withFixedLines(once, after)).toEqual(once)
  })

  it('moves an opening line stored at the start of chapter 0', () => {
    expect(withFixedLines(['Settle in.\n\nA', 'C'], after)).toEqual([
      'A\n\nSettle in.',
      'C\n\nSleep well.',
    ])
  })

  it('moves an opening line stored at the end back to the start', () => {
    expect(withFixedLines(['A\n\nSettle in.', 'C'], format)).toEqual([
      'Settle in.\n\nA',
      'C\n\nSleep well.',
    ])
  })

  it('places the line alone in an empty chapter 0', () => {
    expect(withFixedLines(['', ''], after)).toEqual(['Settle in.', 'Sleep well.'])
  })

  it('reads the line as fixed wherever it sits, so the editor keeps it read-only', () => {
    const [first] = withFixedLines(['A\n\nB', 'C'], after)
    expect(splitFixedParagraphs(first!, after)).toEqual({
      head: [],
      lead: '',
      middle: [],
      body: 'A\n\nB',
      tail: ['Settle in.'],
    })
  })
})

describe('isFixedParagraph and dropFixedParagraphs', () => {
  it('matches exactly after trimming', () => {
    expect(isFixedParagraph('  Settle in.\n', format)).toBe(true)
    expect(isFixedParagraph('Settle in. Now.', format)).toBe(false)
    expect(isFixedParagraph('', none)).toBe(false)
  })

  it('drops only the fixed paragraphs', () => {
    expect(dropFixedParagraphs('Settle in.\n\nA\n\nB\n\nSleep well.', format)).toBe('A\n\nB')
  })

  it('returns the text untouched when no line is set', () => {
    expect(dropFixedParagraphs('A\n\n\n\nB', none)).toBe('A\n\n\n\nB')
  })
})

describe('splitFixedParagraphs and joinFixedParagraphs', () => {
  it('separates the fixed run at each end and joins back', () => {
    const text = 'Settle in.\n\nA\n\nB\n\nSleep well.'
    const parts = splitFixedParagraphs(text, format)
    expect(parts).toEqual({
      head: ['Settle in.'],
      lead: '',
      middle: [],
      body: 'A\n\nB',
      tail: ['Sleep well.'],
    })
    expect(joinFixedParagraphs(parts)).toBe(text)
  })

  it('leaves a chapter with no fixed paragraph whole', () => {
    expect(splitFixedParagraphs('A\n\nB', format)).toEqual({
      head: [],
      lead: '',
      middle: [],
      body: 'A\n\nB',
      tail: [],
    })
  })

  it('keeps an edited body between the fixed lines', () => {
    const parts = splitFixedParagraphs('Settle in.\n\nA', format)
    expect(joinFixedParagraphs({ ...parts, body: 'A, edited' })).toBe('Settle in.\n\nA, edited')
  })
})

describe('withFixedLines under tension: the line is spoken at the handover', () => {
  const line = "There's a name for this."
  const chapter = 'Hook. Tension.\n\nSo how did it happen?\n\nIn 2017 it began.'
  const placed = `Hook. Tension.\n\nSo how did it happen?\n\n${line}\n\nIn 2017 it began.`

  for (const placement of ['start', 'after-opening'] as const) {
    it(`goes straight after the opening's question with placement ${placement}`, () => {
      const f = { introLine: line, outroLine: '', introLinePlacement: placement }
      expect(withFixedLines([chapter], f)).toEqual([placed])
    })
  }

  it('goes after the first question paragraph, not a later one', () => {
    const f = { introLine: line, outroLine: '' }
    expect(withFixedLines(['A?\n\nB.\n\nC?'], f)).toEqual([`A?\n\n${line}\n\nB.\n\nC?`])
  })

  it('counts a question followed by a pause marker', () => {
    const f = { introLine: line, outroLine: '' }
    expect(withFixedLines(['Hook.\n\nWhy did it fail? [pause]\n\nStory.'], f)).toEqual([
      `Hook.\n\nWhy did it fail? [pause]\n\n${line}\n\nStory.`,
    ])
  })

  it('falls back to decision 496 when chapter 0 has no question paragraph', () => {
    expect(withFixedLines(['A\n\nB'], { introLine: line, outroLine: '' })).toEqual([
      `${line}\n\nA\n\nB`,
    ])
    expect(
      withFixedLines(['A\n\nB'], {
        introLine: line,
        outroLine: '',
        introLinePlacement: 'after-opening',
      }),
    ).toEqual([`A\n\nB\n\n${line}`])
  })

  it('moves a line stored first to the handover, and a second pass is a no-op', () => {
    const f = { introLine: line, outroLine: 'Sleep well.' }
    const once = withFixedLines([`${line}\n\n${chapter}`, 'C'], f)
    expect(once).toEqual([placed, 'C\n\nSleep well.'])
    expect(withFixedLines(once, f)).toEqual(once)
  })

  it('treats an explicit tension intent as it treats an absent one', () => {
    const f = { introLine: line, outroLine: '', intent: 'tension' as const }
    expect(withFixedLines([chapter], f)).toEqual([placed])
  })

  it('never takes an intro line that is itself a question as the anchor', () => {
    const f = { introLine: 'Ready for 101 stories?', outroLine: '' }
    const once = withFixedLines(['Hook.\n\nWhy?\n\nStory.'], f)
    expect(once).toEqual(['Hook.\n\nWhy?\n\nReady for 101 stories?\n\nStory.'])
    expect(withFixedLines(once, f)).toEqual(once)
  })

  it('puts the line between the body and the closing line when the question is last', () => {
    const f = { introLine: line, outroLine: 'Sleep well.' }
    const once = withFixedLines(['Hook.\n\nSo why?'], f)
    expect(once).toEqual([`Hook.\n\nSo why?\n\n${line}\n\nSleep well.`])
    expect(withFixedLines(once, f)).toEqual(once)
  })

  it('ignores the question under calm and keeps decision 496', () => {
    const calm = { introLine: line, outroLine: '', intent: 'calm' as const }
    expect(withFixedLines([chapter], calm)).toEqual([`${line}\n\n${chapter}`])
    expect(withFixedLines([chapter], { ...calm, introLinePlacement: 'after-opening' })).toEqual([
      `${chapter}\n\n${line}`,
    ])
  })
})

describe('splitFixedParagraphs with the line in the middle', () => {
  const f = { introLine: "There's a name for this.", outroLine: 'Sleep well.' }
  const text = "Hook.\n\nWhy?\n\nThere's a name for this.\n\nStory.\n\nMore.\n\nSleep well."

  it('returns the paragraphs before the line as lead and the rest as body', () => {
    const parts = splitFixedParagraphs(text, f)
    expect(parts).toEqual({
      head: [],
      lead: 'Hook.\n\nWhy?',
      middle: ["There's a name for this."],
      body: 'Story.\n\nMore.',
      tail: ['Sleep well.'],
    })
    expect(joinFixedParagraphs(parts)).toBe(text)
  })

  it('keeps an edited body after the middle run', () => {
    const parts = splitFixedParagraphs(text, f)
    expect(joinFixedParagraphs({ ...parts, body: 'Edited.' })).toBe(
      "Hook.\n\nWhy?\n\nThere's a name for this.\n\nEdited.\n\nSleep well.",
    )
  })
})

describe('throughOpeningQuestion', () => {
  it('keeps the text up to and including the first paragraph that ends on a question', () => {
    expect(
      throughOpeningQuestion('Hook.\n\nWhy does it stay? [pause]\n\nA student walks in.'),
    ).toBe('Hook.\n\nWhy does it stay? [pause]')
    expect(throughOpeningQuestion('Why?\n\nThen.\n\nAnd why not?')).toBe('Why?')
  })

  it('keeps the whole text when no paragraph asks', () => {
    expect(throughOpeningQuestion('Hook.\n\nA student walks in.')).toBe(
      'Hook.\n\nA student walks in.',
    )
  })
})
