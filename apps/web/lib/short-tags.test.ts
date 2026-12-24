import { spokenWordSet } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { FILM_WIDE_TAGS_MAX, orderShortTags } from './short-tags'

const spoken = spokenWordSet(
  'In June 2020 the auditors asked Wirecard for bank statements from Manila. Markus Braun had none.',
)

const scores: Record<string, number> = {
  'wirecard scandal': 70,
  'wirecard documentary': 40,
  'wirecard fraud': 90,
}
const scoreOf = (tag: string): number | null => scores[tag.toLowerCase()] ?? null

describe('orderShortTags (decision 563)', () => {
  it('puts the tags the Short names first, its own next, and the film-wide ones last by score', () => {
    const { tags, leftOut } = orderShortTags({
      spoken,
      kept: [],
      written: ['manila bank statements', 'auditors', 'german fintech'],
      fromBrief: ['wirecard scandal', 'wirecard documentary', 'Markus Braun', 'wirecard fraud'],
      scoreOf,
    })
    expect(tags).toEqual([
      'manila bank statements',
      'auditors',
      'Markus Braun',
      'german fintech',
      'wirecard fraud',
      'wirecard scandal',
      'wirecard documentary',
    ])
    expect(leftOut).toEqual([])
  })

  it(`keeps at most ${FILM_WIDE_TAGS_MAX} film-wide tags, unscored ones last in the brief's order`, () => {
    const fromBrief = [
      'enron one',
      'wirecard scandal',
      'enron two',
      'wirecard documentary',
      'enron three',
      'wirecard fraud',
      'enron four',
    ]
    const { tags, leftOut } = orderShortTags({ spoken, kept: [], written: [], fromBrief, scoreOf })
    expect(tags).toEqual([
      'wirecard fraud',
      'wirecard scandal',
      'wirecard documentary',
      'enron one',
      'enron two',
    ])
    expect(leftOut).toEqual(['enron three', 'enron four'])
  })

  it("never drops the owner's tags, and treats a tag the brief gave before as the brief's", () => {
    const { tags } = orderShortTags({
      spoken,
      kept: ['my own tag', 'old brief tag', 'manila'],
      written: [],
      fromBrief: [],
      briefBefore: new Set(['old brief tag']),
      scoreOf,
    })
    expect(tags).toEqual(['manila', 'my own tag', 'old brief tag'])
  })

  it('keeps each tag once, the first spelling, and stops at YouTube’s 500 characters', () => {
    const long = Array.from({ length: 30 }, (_, i) => `a fairly long tag number ${i}`)
    const { tags, leftOut } = orderShortTags({
      spoken,
      kept: ['Manila'],
      written: ['manila', ...long],
      fromBrief: [],
      scoreOf,
    })
    expect(tags[0]).toBe('Manila')
    expect(tags.filter((tag) => tag.toLowerCase() === 'manila')).toHaveLength(1)
    expect(tags.length + leftOut.length).toBe(31)
    expect(leftOut.length).toBeGreaterThan(0)
  })
})
