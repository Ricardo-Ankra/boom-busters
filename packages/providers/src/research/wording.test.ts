import { describe, expect, it } from 'vitest'
import { checkWording, wordingSource } from './wording'

const docs = (...texts: string[]) => texts.map((t) => wordingSource(t))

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

  it('matches a decade written either way', () => {
    expect(
      checkWording('It grew in the 1990s.', docs('It grew in the 1990s.')).unverified,
    ).toBeNull()
    expect(checkWording('It grew in 1990.', docs('It grew in the 1990s.')).unverified).toBeNull()
  })

  it('checks a claim figure glued to its unit whole', () => {
    for (const [claim, page] of [
      ['It lost €1.9bn in 2018.', 'It lost €1.9bn in 2018.'],
      ['It lost €1.9bn.', 'It lost 1.9 billion euros.'],
      ['It raised $2.5m.', 'It raised $2.5m.'],
      ['It raised $2m.', 'It raised $2m.'],
      ['It grew in the 1990s.', 'It grew in the 1990s.'],
      ['The H1N1 virus spread.', 'The H1N1 virus spread.'],
    ]) {
      expect(checkWording(claim!, docs(page!)).unverified).toBeNull()
    }
    expect(
      checkWording('Revenue reached €7.4bn.', docs('Revenue reached €1.9bn.')).unverified,
    ).toBe('"7.4" is not in any source')
    expect(checkWording('It raised $3m.', docs('It raised $2m.')).unverified).toBe(
      '"3" is not in any source',
    )
  })

  it('matches a figure the page glues to a currency or a unit', () => {
    for (const page of ['It lost €1.9bn.', 'It lost 1.9bn euros.', 'It lost EUR1.9 billion.']) {
      expect(checkWording('It lost 1.9 billion euros.', docs(page)).unverified).toBeNull()
    }
    expect(
      checkWording('It raised 2 million dollars.', docs('It raised $2m.')).unverified,
    ).toBeNull()
  })

  it('compares numbers without their digit grouping', () => {
    for (const [claim, page] of [
      ['It had 2,000 staff.', 'It had 2000 staff.'],
      ['It had 2000 staff.', 'It had 2,000 staff.'],
      ['It had 2,000 staff.', 'It had 2 000 staff.'],
      ['It had 2,000 staff.', 'It had 2\u00a0000 staff.'],
      ['It had 2\u202f000 staff.', 'It had 2000 staff.'],
      ['It had 2 000 staff.', 'It had 2,000 staff.'],
      ['It owed 1,200,000,000 euros.', 'It owed EUR 1 200 000 000.'],
    ]) {
      expect(checkWording(claim!, docs(page!)).unverified).toBeNull()
    }
    expect(checkWording('It had 2,500 staff.', docs('It had 2,000 staff.')).unverified).toBe(
      '"2,500" is not in any source',
    )
  })

  it('accepts a year whose two-digit form ends a range on the page', () => {
    for (const page of ['In 2018-19 it fell.', 'In 2018–19 it fell.', 'In 2018/19 it fell.']) {
      expect(checkWording('It fell between 2018 and 2019.', docs(page)).unverified).toBeNull()
    }
    expect(checkWording('It fell in 2000.', docs('In 1999-00 it fell.')).unverified).toBeNull()
    expect(checkWording('It fell in 2020.', docs('In 2018-19 it fell.')).unverified).toBe(
      '"2020" is not in any source',
    )
  })

  it('reads no figure inside a word made of letters and digits', () => {
    for (const t of ['The H1N1 virus spread.', 'Then COVID19 spread.', 'It lacked B12.']) {
      expect(checkWording(t, docs(t)).unverified).toBeNull()
      expect(checkWording(t, docs('Nothing here.')).unverified).toBeNull()
    }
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

  it('drops an unprinted given name behind a descriptor or a title, keeping the descriptor', () => {
    const a = checkWording('Psychologist Albert Modigliani found it.', docs('Modigliani found it.'))
    expect(a).toEqual({
      text: 'Psychologist Modigliani found it.',
      changes: [{ from: 'Psychologist Albert Modigliani', to: 'Psychologist Modigliani' }],
      unverified: null,
    })
    const b = checkWording('Then Dr Albert Modigliani found it.', docs('Modigliani found it.'))
    expect(b.text).toBe('Then Dr Modigliani found it.')
    expect(b.unverified).toBeNull()
    const c = checkWording('Psychologists Kleck and Strenta found it.', docs('Kleck and Strenta.'))
    expect(c.text).toBe('Psychologists Kleck and Strenta found it.')
    expect(c.changes).toEqual([])
  })

  it('never reads a title as a name, with or without its stop', () => {
    for (const t of ['Then Dr Kleck said so.', 'Then Prof. Kleck said so.', 'Mrs Kleck said so.']) {
      const r = checkWording(t, docs('Kleck said so.'))
      expect(r).toEqual({ text: t, changes: [], unverified: null })
    }
    expect(checkWording('Then Dr. Strenta said so.', docs('Kleck said so.')).unverified).toBe(
      '"Strenta" is not in any source',
    )
  })

  it('matches an all-caps word on a page that prints it with stops, and ignores one no page prints', () => {
    expect(checkWording('Then US officials said so.', docs('U.S. officials said so.'))).toEqual({
      text: 'Then US officials said so.',
      changes: [],
      unverified: null,
    })
    for (const t of [
      'Then the CEO said so.',
      'Then NASA said so.',
      'Then IQ scores rose.',
      'Then NASA Kleck said so.',
    ]) {
      expect(
        checkWording(t, docs('The chief executive of the space agency, Kleck, said so.')),
      ).toEqual({ text: t, changes: [], unverified: null })
    }
  })

  it('judges a capitalised hyphenated compound by its capitalised parts', () => {
    const page = docs('Kleck, trained at Harvard, worked in the US and won a Nobel.')
    for (const t of [
      'Then US-based Kleck said so.',
      'Then Harvard-trained Kleck said so.',
      'Then Nobel-winning Kleck said so.',
      'Then Harvard-trained psychologists said so.',
    ]) {
      expect(checkWording(t, page)).toEqual({ text: t, changes: [], unverified: null })
    }
    expect(
      checkWording('Then Harvard-trained psychologists said so.', docs('Kleck said so.'))
        .unverified,
    ).toBe('"Harvard" is not in any source')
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
