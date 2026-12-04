import { describe, expect, it } from 'vitest'
import { checkWording, wordingSource } from './wording'

const docs = (...texts: string[]) => texts.map((t) => wordingSource(t))
const unchanged = (text: string) => ({ text, changes: [] })

describe('checkWording', () => {
  it('drops a given name the source prints only as an initial', () => {
    expect(
      checkWording(
        'Albert Modigliani named it in 1968.',
        docs('Modigliani, A. (1968). Embarrassment and embarrassability.'),
      ),
    ).toEqual({
      text: 'Modigliani named it in 1968.',
      changes: [{ from: 'Albert Modigliani', to: 'Modigliani' }],
    })
  })

  it('reads every citation form of a surname with initials', () => {
    for (const page of [
      'Modigliani, A. (1968).',
      'Modigliani, A. B. (1968).',
      'Modigliani, A.B. (1968).',
      'As A. Modigliani wrote.',
      'As A. B. Modigliani wrote.',
    ]) {
      expect(checkWording('Then Albert Modigliani named it.', docs(page)).text).toBe(
        'Then Modigliani named it.',
      )
    }
  })

  it('drops the given name behind a descriptor, keeping the descriptor', () => {
    expect(
      checkWording('Psychologist Albert Modigliani found it.', docs('As A. Modigliani wrote.')),
    ).toEqual({
      text: 'Psychologist Modigliani found it.',
      changes: [{ from: 'Psychologist Albert Modigliani', to: 'Psychologist Modigliani' }],
    })
    expect(
      checkWording('Then Dr Albert Modigliani found it.', docs('Modigliani, A. (1968).')).text,
    ).toBe('Then Dr Modigliani found it.')
  })

  it('leaves a given name the source prints in full', () => {
    const t = 'Thomas Gilovich is a professor.'
    expect(checkWording(t, docs('Thomas Gilovich teaches at Cornell.'))).toEqual(unchanged(t))
    expect(checkWording(t, docs('Gilovich, T. (1991). Thomas Gilovich wrote it.'))).toEqual(
      unchanged(t),
    )
  })

  it('changes nothing when the surname is not printed with initials', () => {
    for (const [t, page] of [
      ['Then Albert Modigliani named it.', 'Modigliani named it.'],
      ['It was sent to the United States.', 'It was sent to the US.'],
      ['Former Inflection scientist Jordan Hoffmann left.', 'Hoffmann left Inflection.'],
      ['Then Strenta ran it.', 'Kleck ran the study.'],
      ['In July 2016 the company sued.', 'In July the company sued.'],
      ['It raised $3m in 1999.', 'It raised $2m.'],
    ]) {
      expect(checkWording(t!, docs(page!))).toEqual(unchanged(t!))
    }
  })

  it('never reads a title, an all-caps word or a sentence-opening word as a given name', () => {
    for (const t of [
      'Then Dr Modigliani said so.',
      'Then NASA Modigliani said so.',
      'Most Modigliani papers agree.',
    ]) {
      expect(checkWording(t, docs('Modigliani, A. (1968).'))).toEqual(unchanged(t))
    }
  })

  it('keeps the possessive and applies two repairs in one text', () => {
    expect(
      checkWording("Then Albert Modigliani's study.", docs('Modigliani, A. (1968).')).text,
    ).toBe("Then Modigliani's study.")
    const r = checkWording(
      'Then Albert Modigliani and Robert Kleck met.',
      docs('Modigliani, A. and Kleck, R. E. (1968).'),
    )
    expect(r.text).toBe('Then Modigliani and Kleck met.')
    expect(r.changes).toHaveLength(2)
  })

  it('finds the citation form in any one of several sources, accents folded', () => {
    expect(
      checkWording('Then Hans Krach said.', docs('Nothing here.', 'Krach, S. (2011).')).text,
    ).toBe('Then Krach said.')
    expect(checkWording('Then Albert Schröder said.', docs('Schroder, A. (2011).')).text).toBe(
      'Then Schröder said.',
    )
  })
})
