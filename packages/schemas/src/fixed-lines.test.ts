import { describe, expect, it } from 'vitest'
import {
  dropFixedParagraphs,
  isFixedParagraph,
  joinFixedParagraphs,
  splitFixedParagraphs,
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
    expect(parts).toEqual({ head: ['Settle in.'], body: 'A\n\nB', tail: ['Sleep well.'] })
    expect(joinFixedParagraphs(parts)).toBe(text)
  })

  it('leaves a chapter with no fixed paragraph whole', () => {
    expect(splitFixedParagraphs('A\n\nB', format)).toEqual({ head: [], body: 'A\n\nB', tail: [] })
  })

  it('keeps an edited body between the fixed lines', () => {
    const parts = splitFixedParagraphs('Settle in.\n\nA', format)
    expect(joinFixedParagraphs({ ...parts, body: 'A, edited' })).toBe('Settle in.\n\nA, edited')
  })
})
