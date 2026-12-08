import { describe, expect, it } from 'vitest'
import { addedFacts, revisionRefusal } from './revision-guards'

const BEFORE = 'Albert Modigliani named it in 1968. Money vanished from the accounts.'

describe('addedFacts', () => {
  it('returns a year the revision adds', () => {
    expect(addedFacts(BEFORE, `${BEFORE} It closed in 1999.`, [])).toEqual(['1999'])
  })

  it('returns nothing when the year is in a claim', () => {
    expect(
      addedFacts(BEFORE, `${BEFORE} It closed in 1999.`, ['The firm closed in 1999.']),
    ).toEqual([])
  })

  it('lets a full name shrink to its surname', () => {
    expect(addedFacts(BEFORE, 'Modigliani named it in 1968. Money vanished.', [])).toEqual([])
  })

  it('returns a name that is in neither the chapter nor a claim', () => {
    expect(addedFacts(BEFORE, `${BEFORE} Then Franco Kleck objected.`, [])).toContain(
      'Franco Kleck',
    )
  })

  it('takes a name from a claim, folding case and accents', () => {
    expect(addedFacts('It began.', 'Then José Ramírez spoke.', ['Jose Ramirez said so.'])).toEqual(
      [],
    )
  })

  it('compares numbers without grouping commas and counts decimals as one', () => {
    expect(addedFacts('It cost 1,900 euros.', 'It cost 1900 euros.', [])).toEqual([])
    expect(addedFacts('It cost 1.9 billion.', 'It cost 1.9 billion and 2.5 more.', [])).toEqual([
      '2.5',
    ])
  })

  it('returns a quoted span that is not in the text before', () => {
    expect(addedFacts('He called it "a mess".', 'He called it "a disaster".', [])).toEqual([
      '"a disaster"',
    ])
    expect(addedFacts('He called it “a mess”.', 'He called it “a mess”.', [])).toEqual([])
  })

  it('returns nothing for an unchanged chapter', () => {
    expect(addedFacts(BEFORE, BEFORE, [])).toEqual([])
  })
})

describe('revisionRefusal', () => {
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')

  it('refuses a revision under 0.7 of the words', () => {
    expect(revisionRefusal(words(100), words(65), [])).toBe(
      'the revision came back much shorter than the chapter',
    )
  })

  it('measures "much shorter" against the text the chapter may be cut back to, and "much longer" against the whole', () => {
    // An opening chapter cut back to its 40-word opening from 100 words.
    expect(revisionRefusal(words(100), words(40), [], words(40))).toBeNull()
    expect(revisionRefusal(words(100), words(27), [], words(40))).toBe(
      'the revision came back much shorter than the chapter',
    )
    expect(revisionRefusal(words(100), words(125), [], words(40))).toBeNull()
    expect(revisionRefusal(words(100), words(135), [], words(40))).toBe(
      'the revision came back much longer than the chapter',
    )
    // Never laxer than the whole chapter's floor.
    expect(revisionRefusal(words(100), words(65), [], words(200))).toBe(
      'the revision came back much shorter than the chapter',
    )
  })

  it('refuses a revision over 1.3 of the words', () => {
    expect(revisionRefusal(words(100), words(135), [])).toBe(
      'the revision came back much longer than the chapter',
    )
  })

  it('refuses a revision that adds a fact', () => {
    expect(revisionRefusal(`${words(98)} done.`, `${words(98)} in 1999.`, [])).toBe(
      'the revision added 1999',
    )
  })

  it('accepts an unchanged chapter', () => {
    expect(revisionRefusal(BEFORE, BEFORE, [])).toBeNull()
  })

  it('accepts a tag moved across a full stop (a word after a tag is no name)', () => {
    const before =
      '[pause] Think about that room again. Half of you were sure the room had clocked the shirt.'
    const after =
      'Think about that room again. [pause] Half of you were sure the room had clocked the shirt.'
    expect(revisionRefusal(before, after, [])).toBeNull()
    const production =
      '[pause] Think about that room again. Half of you were sure the room had clocked the shirt.'
    expect(
      revisionRefusal(
        `${production} Watching the room helped.`,
        `Think about that room again. [pause] Half of you were sure the room had clocked the shirt. [pause] Watching the room helped.`,
        [],
      ),
    ).toBeNull()
  })
})
