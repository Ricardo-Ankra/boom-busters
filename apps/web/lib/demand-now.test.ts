import { UENO_FIELD, UENO_TARGET } from '@boom-busters/schemas'
import type { DemandCheck, FieldCheck, SearchKeyword } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { demandNowRows } from './demand-now'

/** The Demand now rows: the old brief's figures beside the latest re-check's. */

const OLD_KEYWORD: SearchKeyword = {
  keyword: 'ueno bank paraguay',
  volume: 77,
  competition: 50,
  overall: 66,
  estimatedMonthlySearch: 79_000,
  growthPct: 410,
}

const OLD_FIELD: FieldCheck = {
  keyword: 'ueno bank paraguay',
  checkedAt: '2026-11-13T12:00:00Z',
  results: UENO_FIELD.results.map((r, i) => {
    const { vph: _vph, ...rest } = r
    return { ...rest, publishedAt: i < 6 ? '2026-11-10T12:00:00Z' : '2026-01-01T00:00:00Z' }
  }),
}

const THEN = { researchedAt: '2026-11-13T12:00:00Z', keyword: OLD_KEYWORD, field: OLD_FIELD }

const byLabel = (rows: ReturnType<typeof demandNowRows>, label: string) =>
  rows.find((row) => row.label === label)!

describe('demandNowRows', () => {
  it('sets a Ueno-shaped check against an old-shape brief', () => {
    const now: DemandCheck = {
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: UENO_TARGET,
      field: UENO_FIELD,
      skipped: [],
    }
    const rows = demandNowRows(THEN, now)
    expect(rows.map((r) => r.label)).toEqual([
      'Searches a month, worldwide',
      'US searches a month',
      'Trend',
      'Top search countries',
      'Views now, top 10',
      'From the last 3 weeks',
    ])
    expect(byLabel(rows, 'Searches a month, worldwide')).toMatchObject({
      then: '~79,000',
      now: '~152,522',
    })
    expect(byLabel(rows, 'US searches a month')).toMatchObject({
      then: 'not measured then',
      now: '~8,319 (5%)',
    })
    expect(byLabel(rows, 'Trend')).toMatchObject({ then: '+410%', now: '-87%' })
    expect(byLabel(rows, 'Top search countries')).toMatchObject({
      then: 'not measured then',
      now: 'Brazil 15% · Argentina 12% · Mexico 10%',
    })
    const views = byLabel(rows, 'Views now, top 10')
    expect(views.then).toBe('not measured then')
    expect(views.now).toMatch(/^~40 an hour \(\d+% of pace\)$/)
    expect(byLabel(rows, 'From the last 3 weeks')).toMatchObject({
      then: '6 of 10',
      now: '7 of 10',
    })
  })

  it('reads a check that measured nothing as not measured and not checked', () => {
    const now: DemandCheck = {
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: null,
      field: null,
      skipped: [],
    }
    const rows = demandNowRows(THEN, now)
    expect(byLabel(rows, 'Searches a month, worldwide').now).toBe('not measured')
    expect(byLabel(rows, 'Trend').now).toBe('not measured')
    expect(byLabel(rows, 'Views now, top 10').now).toBe('not checked')
    expect(byLabel(rows, 'From the last 3 weeks').now).toBe('not checked')
  })

  it('calls a null growth steady', () => {
    const now: DemandCheck = {
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: { ...UENO_TARGET, growthPct: null },
      field: null,
      skipped: [],
    }
    expect(byLabel(demandNowRows(THEN, now), 'Trend').now).toBe('steady')
  })
})
