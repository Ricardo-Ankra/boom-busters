// @vitest-environment node

import type { CrossrefWork, Repair } from '@boom-busters/providers'
import { NOTICE_MESSAGE_MAX } from '@boom-busters/schemas'
import type { GroundedClaim } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { applySupportVerdicts, checkNotices, citesPaper, withCrossrefName } from './dossier-checks'

/**
 * The pure helpers behind the support, wording and Crossref checks. The steps
 * that call them are covered in `dossier-research.test.ts`.
 */

const claim = (over: Partial<GroundedClaim> = {}): GroundedClaim => ({
  text: 'Wirecard filed for insolvency in June 2020.',
  sourceUrl: 'https://www.ft.com/content/wirecard',
  sourceType: 'major_outlet',
  confidence: 'single_source',
  legalStatus: 'none',
  legalStatusDate: null,
  legalStatusDocumentId: null,
  series: null,
  evidence: null,
  supports: [
    {
      documentId: 'doc-ft',
      rank: 1,
      quote: 'Wirecard filed for insolvency in Munich on 25 June 2020',
      found: true,
      offset: 0,
      locatorSeconds: null,
      url: 'https://www.ft.com/content/wirecard',
      archivedUrl: null,
    },
  ],
  ...over,
})

describe('applySupportVerdicts', () => {
  it('records nothing for a trim that changes nothing', () => {
    const result = applySupportVerdicts(
      [claim()],
      [0],
      [{ n: 1, verdict: 'trimmed', text: 'Wirecard filed for insolvency in June 2020.' }],
    )

    expect(result.repairs).toEqual([])
    expect(result.claims[0]!.text).toBe('Wirecard filed for insolvency in June 2020.')
  })

  it('puts the series line back after a trim of the text in front of it', () => {
    const series = {
      label: 'Revenue',
      unit: 'EUR billion',
      currency: null,
      points: [{ at: '2018', value: 1.9, asWritten: '€1.9bn' }],
    }
    const withSeries = claim({
      text: 'Wirecard reported revenue of €1.9bn in 2018 and grew fast. Revenue (EUR billion): 2018 €1.9bn',
      series,
    })

    const result = applySupportVerdicts(
      [withSeries],
      [0],
      [{ n: 1, verdict: 'trimmed', text: 'Wirecard reported revenue of €1.9bn in 2018.' }],
    )

    expect(result.claims[0]!.text).toBe(
      'Wirecard reported revenue of €1.9bn in 2018. Revenue (EUR billion): 2018 €1.9bn',
    )
    expect(result.repairs).toEqual([
      {
        action: 'corrected',
        field: 'claim 1',
        from: withSeries.text,
        to: 'Wirecard reported revenue of €1.9bn in 2018. Revenue (EUR billion): 2018 €1.9bn',
      },
    ])
  })

  it('notes a claim kept without a verdict, without calling it dropped', () => {
    expect(applySupportVerdicts([claim()], [0], []).repairs).toEqual([
      { action: 'noted', field: 'claim 1', reason: 'the support check gave no verdict' },
    ])
  })
})

describe('withCrossrefName', () => {
  const work: CrossrefWork = {
    doi: '10.2307/2786556',
    authors: [{ given: 'Andre', family: 'Modigliani' }],
    year: 1968,
    title: 'Embarrassment and Embarrassability',
    journal: 'Sociometry',
  }

  it('does not take the capital ending the sentence before for an initial', () => {
    expect(withCrossrefName('After WWII. Modigliani named it in 1968.', work, 'Modigliani')).toBe(
      'After WWII. Andre Modigliani named it in 1968.',
    )
  })

  it('keeps an abbreviation ending the sentence before, such as "U.S."', () => {
    expect(
      withCrossrefName('He moved to the U.S. Modigliani then wrote it.', work, 'Modigliani'),
    ).toBe('He moved to the U.S. Andre Modigliani then wrote it.')
  })

  it('replaces initials directly in front of the surname', () => {
    expect(withCrossrefName('In 1968 A. B. Modigliani named it.', work, 'Modigliani')).toBe(
      'In 1968 Andre Modigliani named it.',
    )
  })
})

describe('citesPaper', () => {
  const kinds = new Map([
    ['doc-ft', 'reporting' as const],
    ['doc-paper', 'scholarly' as const],
  ])

  it('is true for a found quote on a scholarly document', () => {
    const paper = claim({
      supports: [
        { ...claim().supports[0]!, documentId: 'doc-paper', quote: 'Embarrassment is social.' },
      ],
    })
    expect(citesPaper(paper, kinds)).toBe(true)
  })

  it('is true for a found quote that reads as a citation, a surname with a year in brackets', () => {
    for (const quote of ['Modigliani, A. (1968). Embarrassment.', 'as Kleck (1968) showed']) {
      const cited = claim({ supports: [{ ...claim().supports[0]!, quote }] })
      expect(citesPaper(cited, kinds)).toBe(true)
    }
  })

  it('is false for a news quote that only names someone and a year', () => {
    expect(citesPaper(claim(), kinds)).toBe(false)
  })

  it('is false when the citation-like quote was not found', () => {
    const unfound = claim({
      supports: [{ ...claim().supports[0]!, quote: 'Kleck (1968) showed', found: false }],
    })
    expect(citesPaper(unfound, kinds)).toBe(false)
  })
})

describe('checkNotices', () => {
  it('gives each changed claim a notice of its own, in the order the checks changed them', () => {
    const repairs: Repair[] = [
      { action: 'corrected', field: 'claim 2', from: 'Albert Kleck said.', to: 'Kleck said.' },
      { action: 'noted', field: 'claim 5', reason: 'the support check gave no verdict' },
      { action: 'corrected', field: 'claim 2', from: 'Kleck said.', to: 'Robert Kleck said.' },
    ]

    expect(checkNotices(repairs)).toEqual([
      {
        kind: 'trimmed',
        message:
          'claim 2: "Albert Kleck said." corrected to "Kleck said.". claim 2: "Kleck said." corrected to "Robert Kleck said.".',
      },
      { kind: 'trimmed', message: 'claim 5: the support check gave no verdict.' },
    ])
  })

  it('splits a claim whose changes run past the notice limit into one notice per change', () => {
    const long = 'x'.repeat(400)
    const repairs: Repair[] = [
      { action: 'corrected', field: 'claim 1', from: `${long} a`, to: `${long} b` },
      { action: 'corrected', field: 'claim 1', from: `${long} b`, to: `${long} c` },
    ]

    const notices = checkNotices(repairs)

    expect(notices).toHaveLength(2)
    expect(notices.every((n) => n.message.length <= NOTICE_MESSAGE_MAX)).toBe(true)
    expect(notices[1]!.message).toContain(`${long} c`)
  })

  it('says nothing when the checks changed nothing', () => {
    expect(checkNotices([])).toEqual([])
  })
})
