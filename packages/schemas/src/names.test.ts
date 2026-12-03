import { describe, expect, it } from 'vitest'
import { personNames } from './names'

describe('personNames', () => {
  it('reads a first and last name as one candidate', () => {
    expect(personNames('Albert Modigliani named it in 1968.')).toEqual([['Albert', 'Modigliani']])
  })

  it('reads two names split by a word', () => {
    expect(personNames('Kleck and Strenta found it.')).toEqual([['Kleck'], ['Strenta']])
  })

  it('keeps particles, apostrophes and hyphens inside a name', () => {
    expect(personNames('Then van der Kolk wrote it.')).toEqual([['van', 'der', 'Kolk']])
    expect(personNames("We heard O'Brien and Jean-Paul Sartre.")).toEqual([
      ["O'Brien"],
      ['Jean-Paul', 'Sartre'],
    ])
  })

  it('ignores a sentence-initial common word, a month and a weekday', () => {
    expect(personNames('Most researchers agree.')).toEqual([])
    expect(personNames('In March it rained.')).toEqual([])
    expect(personNames('It rained on Friday.')).toEqual([])
  })

  it('drops a possessive and does not join across a comma', () => {
    expect(personNames("Modigliani's work, Krach said.")).toEqual([['Modigliani'], ['Krach']])
  })

  it('reads a name split across a line break', () => {
    expect(personNames('Victoria Husted\nMedvec found it.')).toEqual([
      ['Victoria', 'Husted', 'Medvec'],
    ])
  })
})
