import { describe, expect, it } from 'vitest'
import { foldDocument } from './fold'
import { checkWording } from './wording'

const docs = (...texts: string[]) => texts.map((t) => foldDocument(t))

describe('checkWording', () => {
  it('drops a given name the source never prints', () => {
    const r = checkWording(
      'Albert Modigliani named it in 1968.',
      docs('Modigliani, A. (1968). Embarrassment and embarrassability.'),
    )
    expect(r).toEqual({
      text: 'Modigliani named it in 1968.',
      changes: [{ from: 'Albert Modigliani', to: 'Modigliani' }],
      unverified: null,
    })
  })

  it('flags a surname in no source and leaves the text alone', () => {
    const r = checkWording('Then Strenta ran it.', docs('Kleck ran the study.'))
    expect(r.text).toBe('Then Strenta ran it.')
    expect(r.changes).toEqual([])
    expect(r.unverified).toBe('"Strenta" is not in any source')
  })

  it('flags a year the sources never print', () => {
    const r = checkWording('It ran in 1999 to 2000.', docs('The study ended in 2000.'))
    expect(r.unverified).toBe('"1999" is not in any source')
  })

  it('matches a decade on its year', () => {
    expect(
      checkWording('It grew in the 1990s.', docs('Growth in 1990 was steep.')).unverified,
    ).toBeNull()
  })

  it('does not match a number inside a longer one', () => {
    expect(checkWording('It cost 5 dollars.', docs('It cost 2015 dollars.')).unverified).toBe(
      '"5" is not in any source',
    )
  })

  it('passes accents, particles, apostrophes and hyphens as printed', () => {
    const page = docs("Soren Krach, van der Kolk, O'Brien and Jean-Paul Sartre.")
    for (const t of [
      'Sören Krach said so.',
      'Then van der Kolk said so.',
      "Then O'Brien said so.",
      'Then Jean-Paul Sartre said so.',
    ]) {
      const r = checkWording(t, page)
      expect(r.unverified).toBeNull()
      expect(r.text).toBe(t)
      expect(r.changes).toEqual([])
    }
  })

  it('checks every name in a sentence', () => {
    expect(
      checkWording('Kleck and Strenta found it.', docs('Kleck and Strenta ran it.')).unverified,
    ).toBeNull()
  })

  it('does not treat a sentence-initial common word or a month as a name', () => {
    expect(
      checkWording('Most researchers agree.', docs('Some people agree.')).unverified,
    ).toBeNull()
    expect(checkWording('In March it rained.', docs('It rained.')).unverified).toBeNull()
  })

  it('finds a name split across a line break in the document', () => {
    const r = checkWording(
      'Victoria Husted Medvec found it.',
      docs('Victoria Husted\nMedvec found it.'),
    )
    expect(r.unverified).toBeNull()
    expect(r.changes).toEqual([])
  })

  it('raises nothing for numbers written as words', () => {
    expect(checkWording('About twenty per cent left.', docs('Some left.')).unverified).toBeNull()
  })

  it('finds a name or number in any one of several sources', () => {
    expect(
      checkWording('Kleck saw 40 people.', docs('Nothing here.', 'Kleck met 40 people.'))
        .unverified,
    ).toBeNull()
  })

  it('raises nothing for a lone sentence-initial word', () => {
    expect(checkWording('Researchers found the effect.', docs('Some left.')).unverified).toBeNull()
    expect(checkWording('Observers rated it.', docs('Some left.')).unverified).toBeNull()
    expect(checkWording('Modigliani named it.', docs('Some left.')).unverified).toBeNull()
    expect(checkWording('In 1968 Modigliani named it.', docs('It was 1968.')).unverified).toBe(
      '"Modigliani" is not in any source',
    )
  })

  it('ignores institution words when matching a name', () => {
    const r = checkWording('Then Dartmouth College ran it.', docs('Dartmouth ran it.'))
    expect(r).toEqual({ text: 'Then Dartmouth College ran it.', changes: [], unverified: null })
    expect(checkWording('Then the Journal of Society ran it.', docs('Some left.')).unverified).toBe(
      null,
    )
    expect(checkWording('Then College ran it.', docs('Some left.')).unverified).toBeNull()
  })

  it('leaves a descriptor in front of a name alone', () => {
    const a = checkWording('Psychologist Robert Kleck found it.', docs('Kleck found it.'))
    expect(a.text).toBe('Psychologist Robert Kleck found it.')
    expect(a.changes).toEqual([])
    expect(a.unverified).toBeNull()
    const b = checkWording('Psychologists Kleck and Strenta found it.', docs('Kleck and Strenta.'))
    expect(b.text).toBe('Psychologists Kleck and Strenta found it.')
    expect(b.changes).toEqual([])
  })

  it('drops only the given name next to the surname', () => {
    expect(
      checkWording('Then Albert Modigliani named it.', docs('Modigliani named it.')).text,
    ).toBe('Then Modigliani named it.')
    expect(checkWording("Then Albert Modigliani's study.", docs('Modigliani study.')).text).toBe(
      "Then Modigliani's study.",
    )
  })

  it('applies two repairs in one text', () => {
    const r = checkWording(
      'Then Albert Modigliani and Robert Kleck met.',
      docs('Modigliani and Kleck met.'),
    )
    expect(r.text).toBe('Then Modigliani and Kleck met.')
    expect(r.changes).toHaveLength(2)
  })

  it('matches accents whether the source is decomposed or precomposed', () => {
    for (const page of ['Kleck and Sören Krach.', 'Kleck and Sören Krach.']) {
      for (const t of ['Then Sören Krach said.', 'Then Soren Krach said.']) {
        const r = checkWording(t, docs(page))
        expect(r.unverified).toBeNull()
        expect(r.changes).toEqual([])
      }
    }
  })
})
