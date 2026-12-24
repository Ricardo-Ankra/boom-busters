import { describe, expect, it } from 'vitest'
import { spokenWordSet, tagNamedIn } from './tag-fit'

const SHORT = spokenWordSet(
  "In June 2020 Wirecard's auditors could not find €1.9 billion. The scandal took Markus Braun's company down in days.",
)

describe('tagNamedIn (decision 563)', () => {
  it('is true when every meaningful word of the tag is spoken', () => {
    expect(tagNamedIn('wirecard scandal', SHORT)).toBe(true)
    expect(tagNamedIn('Markus Braun', SHORT)).toBe(true)
    expect(tagNamedIn('wirecard 2020', SHORT)).toBe(true)
  })

  it('is false when one meaningful word is missing', () => {
    expect(tagNamedIn('wirecard documentary', SHORT)).toBe(false)
    expect(tagNamedIn('enron', SHORT)).toBe(false)
  })

  it('ignores joining words, case, accents, possessives and plurals', () => {
    expect(tagNamedIn('The Wirecard Scandal', SHORT)).toBe(true)
    expect(tagNamedIn("wirecard's auditor", SHORT)).toBe(true)
    expect(tagNamedIn('company', spokenWordSet('Two companies merged.'))).toBe(true)
    expect(tagNamedIn('café', spokenWordSet('The cafe closed.'))).toBe(true)
    expect(tagNamedIn('glass box', spokenWordSet('The glass box.'))).toBe(true)
  })

  it('never names a tag made only of joining words, or an empty one', () => {
    expect(tagNamedIn('how the', SHORT)).toBe(false)
    expect(tagNamedIn('', SHORT)).toBe(false)
  })
})
