import { describe, expect, it } from 'vitest'
import {
  hardestSentences,
  readability,
  readingFindings,
  spokenWords,
  syllableCount,
} from './readability'
import { READING_LEVELS, READING_TARGETS, readingTarget } from './reading-levels'

describe('syllableCount', () => {
  it('counts the usual words the usual way', () => {
    expect(syllableCount('cat')).toBe(1)
    expect(syllableCount('the')).toBe(1)
    expect(syllableCount('table')).toBe(2)
    expect(syllableCount('people')).toBe(2)
    expect(syllableCount('studied')).toBe(2)
    expect(syllableCount('remember')).toBe(3)
    expect(syllableCount('embarrassing')).toBe(4)
    expect(syllableCount('psychology')).toBe(4)
    expect(syllableCount("Gilovich's")).toBe(3)
    expect(syllableCount('')).toBe(0)
  })
})

describe('readability', () => {
  it('scores a plain sentence by the Flesch formulas', () => {
    // 6 words, 1 sentence, 6 syllables: 206.835 - 1.015 * 6 - 84.6 * 1, and
    // grade 0.39 * 6 + 11.8 * 1 - 15.59.
    expect(readability('The cat sat on the mat.')).toEqual({
      ease: 116.1,
      grade: -1.4,
      words: 6,
      sentences: 1,
    })
  })

  it('scores a long, Latinate sentence as hard', () => {
    const hard =
      'According to a comprehensive psychological reference summary, most researchers hold that embarrassment exists to communicate acknowledgement of a transgression, functioning as feedback that discourages repetition.'
    expect(readability(hard).ease).toBeLessThan(30)
  })

  it('leaves narration tags out of the count', () => {
    expect(readability('[wry] The cat sat on the mat. [pause]')).toEqual(
      readability('The cat sat on the mat.'),
    )
  })

  it('scores an empty passage as nothing to read', () => {
    expect(readability('')).toEqual({ ease: 100, grade: 0, words: 0, sentences: 0 })
    expect(readability('[pause]')).toEqual({ ease: 100, grade: 0, words: 0, sentences: 0 })
  })
})

describe('reading levels', () => {
  it('are off by default and each has a band, an average and a cap', () => {
    expect(READING_LEVELS[0]).toBe('off')
    expect(readingTarget('off')).toBeNull()
    expect(readingTarget(undefined)).toBeNull()
    expect(readingTarget('grade-6-7')).toEqual(READING_TARGETS['grade-6-7'])
    expect(READING_TARGETS['grade-6-7']).toMatchObject({
      easeMin: 70,
      easeMax: 80,
      sentenceCap: 25,
    })
  })
})

describe('hardestSentences', () => {
  const long =
    'In 2001 three researchers handed students a list of social disasters, from setting off a library alarm on the way out to arriving at a party as the only guest without a gift, and asked them how harshly they expected to be judged by everyone who saw it.'
  const easy = 'You walk in. Nobody looks up. You sit down.'

  it('always picks a sentence over the cap, even when short ones keep the average easy', () => {
    const chapter = `${easy} ${long} Then they asked the people who watched.`
    // The blind spot decision 498 closes: the average reads fine, the long sentence does not.
    expect(readability(chapter).ease).toBeGreaterThanOrEqual(70)
    expect(hardestSentences(chapter, 'grade-6-7')).toEqual([
      { sentence: long, words: spokenWords(long) },
    ])
  })

  it('adds the longest sentences over the average when the whole chapter reads too hard', () => {
    const medium =
      'Psychologists consistently demonstrate that individuals overestimate observational attention.'
    const wordy =
      'Researchers subsequently identified considerable variability among participants regarding anticipated evaluations.'
    const chapter = `${medium} ${wordy}`
    expect(readability(chapter).ease).toBeLessThan(70)
    expect(hardestSentences(chapter, 'grade-6-7')).toEqual([])
    // Neither passes the average of 15 words, so neither is picked; a longer one is.
    const longer = `${wordy.replace('.', '')} across every one of the sessions they ran that year.`
    expect(hardestSentences(`${medium} ${longer}`, 'grade-6-7')).toEqual([
      { sentence: longer, words: spokenWords(longer) },
    ])
  })

  it('turns them into revision notes the craft loop already knows how to act on', () => {
    const chapter = `${easy} ${long}`
    expect(readingFindings(chapter, 'grade-6-7')).toEqual([
      {
        sentence: long,
        problem: 'Too long for 6th to 7th grade reading: over 25 words.',
        fix: 'Split it in two at its natural joint, in everyday words. Keep a fact with its reason and a cause with its effect. Keep every fact, name and figure.',
      },
    ])
    expect(readingFindings(chapter, 'off')).toEqual([])
  })

  it('asks nothing of a chapter that meets its target, or of a format with none', () => {
    expect(hardestSentences(easy, 'grade-6-7')).toEqual([])
    expect(hardestSentences(long, 'off')).toEqual([])
    expect(hardestSentences(long, undefined)).toEqual([])
  })
})
