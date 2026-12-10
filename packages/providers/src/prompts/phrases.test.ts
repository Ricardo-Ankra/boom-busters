import { describe, expect, it } from 'vitest'
import { splitPhrases } from './phrases'

describe('splitPhrases', () => {
  it('keeps every word once, in order', () => {
    const s = 'You lie awake, replaying it, and the cringe comes back because it never left.'
    expect(splitPhrases(s).join(' ')).toBe(s)
    expect(splitPhrases(s)).toEqual([
      'You lie awake,',
      'replaying it,',
      'and the cringe comes back',
      'because it never left.',
    ])
  })

  it('breaks after a semicolon, a colon and a spaced hyphen', () => {
    expect(splitPhrases('It hurt; then it faded: slowly - and for good.')).toEqual([
      'It hurt;',
      'then it faded:',
      'slowly -',
      'and for good.',
    ])
  })

  it('breaks before but, so and when', () => {
    expect(splitPhrases('He waited but nothing came so he left when it rained.')).toEqual([
      'He waited',
      'but nothing came',
      'so he left',
      'when it rained.',
    ])
  })

  it('returns a short sentence whole and an empty one as nothing', () => {
    expect(splitPhrases('It never left.')).toEqual(['It never left.'])
    expect(splitPhrases('   ')).toEqual([])
  })
})
