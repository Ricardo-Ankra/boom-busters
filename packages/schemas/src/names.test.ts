import { describe, expect, it } from 'vitest'
import { personNames } from './names'

describe('personNames', () => {
  it('reads a first and last name as one candidate', () => {
    expect(personNames('Albert Modigliani named it in 1968.')).toEqual([['Albert', 'Modigliani']])
  })

  it('reads two names split by a word', () => {
    expect(personNames('Then Kleck and Strenta found it.')).toEqual([['Kleck'], ['Strenta']])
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
    expect(personNames("Then Modigliani's work, Krach said.")).toEqual([['Modigliani'], ['Krach']])
  })

  it('reads a name split across a line break', () => {
    expect(personNames('Victoria Husted\nMedvec found it.')).toEqual([
      ['Victoria', 'Husted', 'Medvec'],
    ])
  })

  it('never reads a title as part of a name, and a title with a stop ends no sentence', () => {
    expect(personNames('Then Dr Albert Modigliani said so.')).toEqual([['Albert', 'Modigliani']])
    expect(personNames('Mrs Kleck said so.')).toEqual([['Kleck']])
    expect(personNames('Then Prof. Kleck and Sir Strenta said so.')).toEqual([
      ['Kleck'],
      ['Strenta'],
    ])
    expect(personNames('Dr. Kleck said so.')).toEqual([['Kleck']])
  })

  it('never reads a lone sentence-initial word as a name', () => {
    expect(personNames('Researchers found the effect.')).toEqual([])
    expect(personNames('Modigliani named it.')).toEqual([])
    expect(personNames('In 1968 Modigliani named it.')).toEqual([['Modigliani']])
    expect(personNames('Albert Modigliani named it.')).toEqual([['Albert', 'Modigliani']])
  })

  it('looks past narration tags when it decides a word opens a sentence', () => {
    expect(personNames('Think about that room again. [pause] Half of you were sure.')).toEqual([])
    expect(personNames('Think about that room again. [long pause] Half of you were sure.')).toEqual(
      [],
    )
    expect(personNames('[pause] Watching the room, they left.')).toEqual([])
    expect(personNames('It ended. [pause] [beat] Watching it again helped.')).toEqual([])
  })

  it('still finds a real name after a tag mid-sentence', () => {
    expect(personNames('as [pause] Thomas Gilovich found')).toEqual([['Thomas', 'Gilovich']])
    expect(personNames('It ended. [pause] Then Gilovich found it.')).toEqual([['Gilovich']])
  })
})
