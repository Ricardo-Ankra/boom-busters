// Test data only. Shared by the schemas, web and pipeline tests; nothing in the app imports it.
import type { FieldCheck, FieldResult, SearchKeyword } from './search-brief'

const result = (
  n: number,
  title: string,
  subscribers: number,
  views: number,
  publishedAt: string,
  vph: number,
): FieldResult => ({
  videoId: `ueno${n}`,
  title,
  channelTitle: `Channel ${n}`,
  subscribers,
  views,
  publishedAt,
  seconds: 600 + n * 30,
  vph,
})

/**
 * A field that looks open because everyone walked in together: ten results,
 * seven published in the 21 days up to the check, `vph` summing to 40, every
 * pace under 5%, and three open doors (under 100,000 subscribers, 10,000 views
 * or more).
 */
export const UENO_FIELD: FieldCheck = {
  keyword: 'ueno bank paraguay',
  checkedAt: '2026-12-01T12:00:00Z',
  results: [
    result(
      1,
      'Bloomberg: the bank taking on Paraguay',
      4_200_000,
      505_000,
      '2026-11-10T12:00:00Z',
      16,
    ),
    result(2, 'Ueno Bank explained', 1_200_000, 250_000, '2026-11-12T12:00:00Z', 8),
    result(3, 'Is Ueno Bank safe?', 60_000, 90_000, '2026-11-15T12:00:00Z', 6),
    result(4, 'Ueno in Paraguay, the full story', 800_000, 120_000, '2026-11-18T12:00:00Z', 4),
    result(5, 'What Ueno means for Paraguay', 30_000, 40_000, '2026-11-20T12:00:00Z', 2),
    result(6, 'Ueno Bank review', 5_000, 9_000, '2026-11-24T12:00:00Z', 1),
    result(7, 'Ueno Bank news this week', 450_000, 30_000, '2026-11-27T12:00:00Z', 1),
    result(8, 'Ueno Bank, the first look', 20_000, 60_000, '2026-11-09T12:00:00Z', 1),
    result(9, 'Digital banks in Paraguay', 500_000, 15_000, '2026-11-05T12:00:00Z', 0.5),
    result(10, 'Ueno Bank app tour', 9_000, 8_000, '2026-11-03T12:00:00Z', 0.5),
  ],
}

/** The target row from the Ueno probe: 8,319 US searches out of 152,522, and mostly outside English. */
export const UENO_TARGET: SearchKeyword = {
  keyword: 'ueno bank paraguay',
  volume: 77,
  competition: 50,
  overall: 66,
  estimatedMonthlySearch: 152522,
  growthPct: -87.2,
  market: 'US',
  marketMonthlySearch: 8319,
  topMarkets: [
    { country: 'BR', sharePct: 15 },
    { country: 'AR', sharePct: 12 },
    { country: 'MX', sharePct: 10 },
  ],
}
