import { describe, expect, it } from 'vitest'
import { protectedSentences } from './protected-sentences'

/**
 * The owner's sentences (spec 3.4): what a `human` edit or an accepted
 * `regenerate` added or changed is never revised by the review loop. The
 * run's own `automatic` revisions protect nothing.
 */

const BEFORE = 'The bank opened in 1998. Its founder was a clerk. The vault was small.'

describe('protectedSentences', () => {
  it('protects only the sentence a human edit rewrote', () => {
    const after =
      'The bank opened in 1998. Its founder had been a junior clerk. The vault was small.'
    expect(
      protectedSentences([{ editType: 'human', beforeText: BEFORE, afterText: after }]),
    ).toEqual(['Its founder had been a junior clerk.'])
  })

  it('protects the new sentences of an accepted regenerate', () => {
    const after =
      'The bank opened in 1998. Nobody asked where the money came from.\n\nThe vault was small.'
    expect(
      protectedSentences([{ editType: 'regenerate', beforeText: BEFORE, afterText: after }]),
    ).toEqual(['Nobody asked where the money came from.'])
  })

  it('protects nothing for an automatic edit', () => {
    const after =
      'The bank opened in 1998. Its founder had been a junior clerk. The vault was small.'
    expect(
      protectedSentences([{ editType: 'automatic', beforeText: BEFORE, afterText: after }]),
    ).toEqual([])
  })

  it('reads a reflowed or re-punctuated sentence as unchanged', () => {
    // The sentence hash ignores case, punctuation and whitespace, as the gutter's matching does.
    const after = 'The bank opened in 1998!  Its founder was a clerk. The vault was small.'
    expect(
      protectedSentences([{ editType: 'human', beforeText: BEFORE, afterText: after }]),
    ).toEqual([])
  })

  it('lists a sentence once when two edits add it', () => {
    const added = 'The auditors never visited.'
    expect(
      protectedSentences([
        { editType: 'human', beforeText: BEFORE, afterText: `${BEFORE} ${added}` },
        { editType: 'regenerate', beforeText: 'Something else.', afterText: added },
      ]),
    ).toEqual([added])
  })

  it('protects nothing for an empty trail', () => {
    expect(protectedSentences([])).toEqual([])
  })
})
