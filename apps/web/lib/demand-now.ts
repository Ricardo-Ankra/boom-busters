import { marketShare, marketsLabel, newsRush, paceNow, viewsNow } from '@boom-busters/schemas'
import type {
  DemandCheck,
  FieldCheck,
  ResearchThresholds,
  SearchKeyword,
} from '@boom-busters/schemas'

/**
 * The Demand now card's data and its row builder: the frozen brief's figures
 * (Then) beside the latest re-check's (Now). Pure, so the card and the tests
 * share one set of words.
 */

export interface DemandNowModel {
  /** The brief's target keyword; null when research picked none, which switches the re-check off. */
  target: string | null
  then: {
    /** The frozen brief's `measuredAt`. */
    researchedAt: string
    keyword: SearchKeyword | null
    field: FieldCheck | null
  }
  /**
   * Set when research judged demand on the topic's total, which differs from the
   * target's own figure: the re-check measures the target alone.
   */
  topic: { searches: number; terms: number } | null
  /** The master is scheduled, uploading or live, so the nudge has nothing to nudge toward. */
  published: boolean
  /** Re-checks, newest first. */
  checks: DemandCheck[]
  thresholds: ResearchThresholds
}

export interface DemandNowRow {
  label: string
  then: string
  now: string
}

const NOT_MEASURED = 'not measured'
const NOT_MEASURED_THEN = 'not measured then'
const NOT_CHECKED = 'not checked'

const number = (n: number): string => Math.round(n).toLocaleString('en-US')

function searchesWords(keyword: SearchKeyword | null): string {
  const n = keyword?.estimatedMonthlySearch
  return n == null ? NOT_MEASURED : `~${number(n)}`
}

function usWords(keyword: SearchKeyword | null, isThen: boolean): string {
  if (keyword === null) return NOT_MEASURED
  if (isThen && keyword.market === undefined) return NOT_MEASURED_THEN
  const n = keyword.marketMonthlySearch
  if (n == null) return NOT_MEASURED
  const share = marketShare(keyword)
  return share === null ? `~${number(n)}` : `~${number(n)} (${Math.round(share * 100)}%)`
}

function trendWords(keyword: SearchKeyword | null): string {
  if (keyword === null) return NOT_MEASURED
  // VidIQ sends null for a change under 30% either way.
  if (keyword.growthPct === null) return 'steady'
  const rounded = Math.round(keyword.growthPct)
  return `${rounded > 0 ? '+' : ''}${rounded}%`
}

function countriesWords(keyword: SearchKeyword | null, isThen: boolean): string {
  if (keyword === null) return NOT_MEASURED
  if (isThen && keyword.topMarkets === undefined) return NOT_MEASURED_THEN
  return keyword.topMarkets && keyword.topMarkets.length > 0
    ? marketsLabel(keyword.topMarkets)
    : NOT_MEASURED
}

function viewsWords(field: FieldCheck | null, isThen: boolean): string {
  if (field === null) return NOT_CHECKED
  if (isThen && field.results.every((r) => r.vph === undefined)) return NOT_MEASURED_THEN
  const views = viewsNow(field)
  if (views === null) return NOT_MEASURED
  const pace = paceNow(field)
  const base = `~${number(views)} an hour`
  return pace === null ? base : `${base} (${Math.round(pace * 100)}% of pace)`
}

function recentWords(field: FieldCheck | null): string {
  return field === null ? NOT_CHECKED : `${newsRush(field)} of ${field.results.length}`
}

export function demandNowRows(then: DemandNowModel['then'], now: DemandCheck): DemandNowRow[] {
  return [
    {
      label: 'Searches a month, worldwide',
      then: searchesWords(then.keyword),
      now: searchesWords(now.keyword),
    },
    {
      label: 'US searches a month',
      then: usWords(then.keyword, true),
      now: usWords(now.keyword, false),
    },
    { label: 'Trend', then: trendWords(then.keyword), now: trendWords(now.keyword) },
    {
      label: 'Top search countries',
      then: countriesWords(then.keyword, true),
      now: countriesWords(now.keyword, false),
    },
    {
      label: 'Views now, top 10',
      then: viewsWords(then.field, true),
      now: viewsWords(now.field, false),
    },
    { label: 'From the last 3 weeks', then: recentWords(then.field), now: recentWords(now.field) },
  ]
}
