import { describe, expect, it } from 'vitest'
import {
  DemandCheckSchema,
  SearchBriefSchema,
  marketShare,
  marketsLabel,
  newsRush,
  outsideLanguage,
  paceNow,
  recheckNudge,
  viewsNow,
  UENO_FIELD,
  UENO_TARGET,
  type SearchKeyword,
} from './index'

const row: SearchKeyword = {
  keyword: 'ueno bank paraguay',
  volume: 77,
  competition: 50,
  overall: 66,
  estimatedMonthlySearch: null,
  growthPct: null,
}
const ueno = UENO_FIELD
const noVph = { ...ueno, results: ueno.results.map((r) => ({ ...r, vph: undefined })) }

describe('marketShare', () => {
  it('divides the market searches by the worldwide ones', () => {
    expect(
      marketShare({ ...row, estimatedMonthlySearch: 152522, marketMonthlySearch: 8319 }),
    ).toBeCloseTo(0.0545, 3)
    expect(marketShare(UENO_TARGET)).toBeCloseTo(0.0545, 3)
  })
  it('is null without a usable pair', () => {
    expect(marketShare({ ...row, estimatedMonthlySearch: 0, marketMonthlySearch: 10 })).toBeNull()
    expect(
      marketShare({ ...row, estimatedMonthlySearch: null, marketMonthlySearch: 10 }),
    ).toBeNull()
    expect(marketShare(row)).toBeNull()
  })
})

describe('outsideLanguage', () => {
  it('is true when no top market is English', () => {
    expect(outsideLanguage(UENO_TARGET)).toBe(true)
  })
  it('is false when one is', () => {
    expect(
      outsideLanguage({
        ...row,
        topMarkets: [
          { country: 'US', sharePct: 29 },
          { country: 'IN', sharePct: 14 },
        ],
      }),
    ).toBe(false)
  })
  it('is null without markets', () => {
    expect(outsideLanguage({ ...row, topMarkets: [] })).toBeNull()
    expect(outsideLanguage({ ...row, topMarkets: null })).toBeNull()
    expect(outsideLanguage(row)).toBeNull()
  })
})

describe('the Ueno field', () => {
  it('sums views an hour and counts the news rush', () => {
    expect(viewsNow(ueno)).toBe(40)
    expect(newsRush(ueno)).toBe(7)
    expect(paceNow(ueno)).toBeLessThan(0.1)
  })
  it('has three open doors and no Shorts', () => {
    const open = ueno.results.filter(
      (r) => (r.subscribers ?? Infinity) < 100_000 && (r.views ?? 0) >= 10_000,
    )
    expect(open).toHaveLength(3)
    expect(ueno.results.every((r) => (r.seconds ?? 0) > 60)).toBe(true)
  })
  it('is null without enough or any vph', () => {
    expect(paceNow({ ...ueno, results: ueno.results.slice(0, 2) })).toBeNull()
    expect(paceNow(noVph)).toBeNull()
    expect(viewsNow(noVph)).toBeNull()
  })
  it('skips results it cannot score, never giving NaN', () => {
    const base = ueno.results[0]!
    const extras = [
      { ...base, videoId: 'a', publishedAt: null },
      { ...base, videoId: 'b', publishedAt: '2026-11-30T12:00:00Z' },
      { ...base, videoId: 'c', views: 0 },
    ]
    const three = ueno.results.slice(0, 3)
    expect(paceNow({ ...ueno, results: [...three, ...extras] })).toBe(
      paceNow({ ...ueno, results: three }),
    )
    expect(paceNow({ ...ueno, results: [...ueno.results.slice(0, 2), ...extras] })).toBeNull()
    expect(Number.isNaN(paceNow({ ...ueno, results: [...three, ...extras] }))).toBe(false)
  })
  it('takes the median, the mean of the middle two for an even count', () => {
    // Ten days old is 240 hours, so pace = vph * 240 / views.
    const at = (vph: number) => ({
      ...ueno.results[0]!,
      publishedAt: '2026-11-21T12:00:00Z',
      views: 2400,
      vph,
    })
    const odd = { ...ueno, results: [at(1), at(2), at(4)] }
    expect(paceNow(odd)).toBeCloseTo(0.2, 5)
    expect(paceNow({ ...odd, results: [...odd.results, at(8)] })).toBeCloseTo(0.3, 5)
  })
})

describe('marketsLabel', () => {
  it('names the countries', () => {
    expect(
      marketsLabel([
        { country: 'BR', sharePct: 15 },
        { country: 'AR', sharePct: 12 },
      ]),
    ).toBe('Brazil 15% · Argentina 12%')
  })
})

describe('recheckNudge', () => {
  const now = new Date('2026-11-30T12:00:00Z')
  it('speaks when research is old and nothing is fresh', () => {
    expect(recheckNudge({ researchedAt: '2026-11-13T00:00:00Z', latestCheckAt: null, now })).toBe(
      'Research is 17 days old. Re-check before you publish.',
    )
  })
  it('stays quiet after a fresh check or on young research', () => {
    expect(
      recheckNudge({
        researchedAt: '2026-11-13T00:00:00Z',
        latestCheckAt: '2026-11-29T00:00:00Z',
        now,
      }),
    ).toBeNull()
    expect(
      recheckNudge({ researchedAt: '2026-11-27T00:00:00Z', latestCheckAt: null, now }),
    ).toBeNull()
  })
})

describe('schemas', () => {
  it('still accepts a brief with none of the new fields', () => {
    const brief = {
      subject: 'Ueno',
      measuredAt: '2026-11-13T00:00:00Z',
      targetKeyword: row,
      secondaryKeywords: [],
      searchedQuestions: [],
      outliers: [],
      titlePatterns: [],
      toldAlready: [],
      angleOptions: [],
      chosenAngle: null,
      fieldChecks: [
        {
          keyword: 'x',
          checkedAt: '2026-11-13T00:00:00Z',
          results: [{ ...ueno.results[0]!, vph: undefined }],
        },
      ],
    }
    expect(SearchBriefSchema.safeParse(brief).success).toBe(true)
  })
  it('accepts a refused re-check', () => {
    const parsed = DemandCheckSchema.safeParse({
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: null,
      field: null,
      skipped: ['demand: credit cap', 'field check: credit cap'],
    })
    expect(parsed.success).toBe(true)
  })
})
