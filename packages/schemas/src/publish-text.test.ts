import { describe, expect, it } from 'vitest'
import { PublishDraftSchema } from './publish'
import {
  describedText,
  TEXT_JOB_STALE_MS,
  lateFigureMs,
  namesSubject,
  numbersIn,
  opensWithTitle,
  phraseInOpening,
  rankTitles,
  textJobRunning,
  textRunCredits,
  unsupportedFigures,
} from './publish-text'

const NOW = new Date('2026-12-25T12:00:00.000Z')

describe('numbersIn (decision 579)', () => {
  it('reads digits, without their separators', () => {
    expect([...numbersIn('$4,000 in 2019, then 1.30 and 650M')]).toEqual([
      '4000',
      '2019',
      '1.3',
      '650',
      '650000000',
    ])
  })

  it.each([
    ['nine months', '9'],
    ['one point three billion dollars', '1.3'],
    ['six hundred and sixty people', '660'],
    ['twenty-one days', '21'],
    ['two thousand and eight', '2008'],
    ['four thousand five hundred', '4500'],
    ['nineteen ninety-nine', '1999'],
    ['twenty twenty', '2020'],
    ['one point three billion', '1300000000'],
    ['seven hundred million', '700000000'],
    ['a hundred thousand', '100000'],
    ['a dozen people', '12'],
    ['half a billion', '500000000'],
  ])('reads "%s" as %s', (text, number) => {
    expect(numbersIn(text).has(number)).toBe(true)
  })

  it('keeps two separate counts apart', () => {
    const found = numbersIn('three founders and nine months')
    expect(found.has('3')).toBe(true)
    expect(found.has('9')).toBe(true)
    expect(found.has('12')).toBe(false)
  })
})

describe('unsupportedFigures', () => {
  it('accepts a figure the claims write as a word', () => {
    expect(unsupportedFigures('He Lasted 9 Months', ['He left after nine months.'])).toEqual([])
  })

  it('accepts a figure written with a scale word', () => {
    expect(unsupportedFigures('The $4 Billion Lab', ['Valued at $4 billion in 2023'])).toEqual([])
  })

  it.each([
    ['It lost 700,000 users', 'It lost 700 thousand users'],
    ['The $700K Fine', 'A fine of $700,000'],
    ['The $45 Million Yacht', 'It cost $45,000,000'],
    ['100,000 People', 'a hundred thousand people'],
    ['12 Men', 'a dozen men'],
    ['50% Gone', 'It lost half its value'],
    ['The 1st Lab', 'It was the first lab'],
    ['The 21st Century Con', 'A con'],
    ["Back in the '90s", 'It began in 1994'],
    ['They Worked 24/7', 'They never stopped'],
  ])('accepts "%s" for "%s"', (text, claim) => {
    expect(unsupportedFigures(text, [claim])).toEqual([])
  })

  it('still refuses another amount at the same scale', () => {
    expect(unsupportedFigures('The $800K Fine', ['A fine of $700,000'])).toEqual(['800'])
    expect(unsupportedFigures('$2 Million', ['It cost $45,000,000'])).toEqual(['2'])
  })

  it("accepts the digits in the film's own name", () => {
    expect(unsupportedFigures('What Broke 23andMe', ['23andMe'])).toEqual([])
  })

  it('returns each figure nothing supports, once', () => {
    expect(unsupportedFigures('$270M in 18 Months: 18!', ['It raised $101M'])).toEqual([
      '270',
      '18',
    ])
  })

  it('leaves number words in the title to the model check', () => {
    expect(unsupportedFigures('Two Brothers, One Lie', [])).toEqual([])
  })
})

describe('phraseInOpening', () => {
  it("finds the phrase's words in any order", () => {
    expect(
      phraseInOpening('The CEO of Inflection AI left for Microsoft.', 'inflection ai ceo'),
    ).toBe(true)
  })

  it('does not read past the first 150 characters', () => {
    expect(phraseInOpening(`${'word '.repeat(31)}Inflection AI`, 'inflection ai')).toBe(false)
  })

  it('does not count a word the cut falls inside', () => {
    expect(phraseInOpening(`${'a'.repeat(144)} Suleyman`, 'suley')).toBe(false)
  })
})

describe('opensWithTitle', () => {
  const titles = ['Why Suleyman Walked Away', 'Gone']

  it.each([
    ['Why Suleyman walked away: in 2024 he left.', true],
    ['WHY SULEYMAN WALKED AWAY', true],
    ['Suleyman walked away in 2024. Why Suleyman walked away is the question.', false],
    // One word is a name or a plain word, not a repeated title.
    ['Gone in nine months, the lab emptied.', false],
    ['Why Suleyman walked', false],
  ])('%s: %s', (body, expected) => {
    expect(opensWithTitle(body, titles)).toBe(expected)
  })
})

describe('describedText', () => {
  it('is the opening and the chapter notes, so an edit to either retires a check', () => {
    expect(describedText(' The opening. ', ['one', '', ' two '])).toBe('The opening.\none\ntwo')
    expect(describedText('The opening.', [])).toBe('The opening.')
  })
})

describe('namesSubject', () => {
  const subject = {
    phrase: 'mustafa suleyman',
    subject: 'Inflection AI',
    people: ['Mustafa Suleyman', 'Bo Li'],
  }

  it.each([
    ['Why Mustafa Suleyman Walked Away', true],
    ['Suleyman Took the Whole Team', true],
    ['Inflection AI Had Everything', true],
    ['The Lab That Emptied Overnight', false],
    ['Li Was Left Behind', false],
  ])('%s: %s', (title, expected) => {
    expect(namesSubject(title, subject)).toBe(expected)
  })

  it('does not take a word inside another word for the name', () => {
    expect(
      namesSubject('A Metaphor for Greed', { phrase: null, subject: 'Meta', people: [] }),
    ).toBe(false)
  })
})

describe('rankTitles', () => {
  const subject = { phrase: 'wirecard', subject: 'Wirecard', people: [] }
  const title = (text: string, score: number | null, missing: string[] = []) => ({
    text,
    score,
    missing,
  })

  it('puts named and complete titles first, then the score, and unscored last', () => {
    const ranked = rankTitles(
      [
        title('A new one about Wirecard', null),
        title('The Missing Billions', 98),
        title('Wirecard Fell', 71),
        title('Wirecard Without Its Pillar', 95, ['pillar']),
        title('How Wirecard Lied', 88),
      ],
      subject,
    )
    expect(ranked.map((row) => row.text)).toEqual([
      'How Wirecard Lied',
      'Wirecard Fell',
      'The Missing Billions',
      'Wirecard Without Its Pillar',
      'A new one about Wirecard',
    ])
  })

  it('keeps the given order on a tie and does not change its input', () => {
    const given = [title('Wirecard B', 80), title('Wirecard A', 80)]
    expect(rankTitles(given, subject)).toEqual(given)
    expect(rankTitles(given, subject)).not.toBe(given)
  })
})

describe('lateFigureMs', () => {
  const paragraphs = [
    { text: 'It was worth four billion dollars.', startMs: 5_000 },
    { text: 'Six hundred and fifty million changed hands.', startMs: 240_000 },
    { text: 'Again: 650 million.', startMs: 400_000 },
  ]

  it('says when a figure is first heard after 90 seconds', () => {
    expect(lateFigureMs('The $650M Exit', paragraphs)).toBe(240_000)
  })

  it('is silent for an early figure, no figure, or one never heard', () => {
    expect(lateFigureMs('The $4 Billion Lab', paragraphs)).toBeNull()
    expect(lateFigureMs('The Exit', paragraphs)).toBeNull()
    expect(lateFigureMs('The $77M Exit', paragraphs)).toBeNull()
  })
})

describe('textJobRunning', () => {
  const job = (over: object) => ({
    state: 'running' as const,
    step: 'Writing titles',
    requestedAt: NOW.toISOString(),
    error: '',
    ...over,
  })

  it('is true for a fresh running job only', () => {
    expect(textJobRunning(job({}), NOW)).toBe(true)
    expect(textJobRunning(job({ state: 'done' }), NOW)).toBe(false)
    expect(textJobRunning(undefined, NOW)).toBe(false)
  })

  it('counts from the last sign of life, not from the press', () => {
    const later = new Date(NOW.getTime() + TEXT_JOB_STALE_MS + 1)
    expect(textJobRunning(job({ heartbeatAt: later.toISOString() }), later)).toBe(true)
  })

  it('opens again fifteen minutes after a run died', () => {
    const later = new Date(NOW.getTime() + TEXT_JOB_STALE_MS + 1)
    expect(textJobRunning(job({}), later)).toBe(false)
  })
})

describe('textRunCredits', () => {
  it('is the most a press can cost', () => {
    expect(textRunCredits({ type: 'master', lookups: 0 })).toBe(60)
    expect(textRunCredits({ type: 'master', lookups: 2 })).toBe(70)
    expect(textRunCredits({ type: 'short', lookups: 0 })).toBe(25)
    expect(textRunCredits({ type: 'short', lookups: 1 })).toBe(30)
  })
})

describe('the draft', () => {
  it('stays readable when a scoring note is too long', () => {
    expect(
      PublishDraftSchema.parse({ title: 'Kept', titleScoreNote: 'x'.repeat(501) }),
    ).toMatchObject({ title: 'Kept', titleScoreNote: '' })
  })

  it('stays readable when a new field is not', () => {
    const draft = PublishDraftSchema.parse({
      title: 'Kept',
      searchPhrase: { keyword: 5 },
      searchPhraseOptions: 'no',
      titlesLeftOut: [{ text: 1 }],
      descriptionCheck: 'no',
      textJob: { state: 'odd' },
    })
    expect(draft.title).toBe('Kept')
    expect(draft.searchPhrase).toBeUndefined()
    expect(draft.searchPhraseOptions).toEqual([])
    expect(draft.titlesLeftOut).toEqual([])
    expect(draft.descriptionCheck).toBeUndefined()
    expect(draft.textJob).toBeUndefined()
  })
})
