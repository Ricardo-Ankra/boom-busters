import { z } from 'zod'
import {
  FieldCheckSchema,
  SearchKeywordSchema,
  type FieldCheck,
  type MarketShare,
  type SearchKeyword,
} from './search-brief'

/** A market with at least this share of the worldwide searches counts as a real home market. */
export const MIN_MARKET_SHARE = 0.15
/** Growth (percent) at or below this is a falling term. */
export const FALLING_GROWTH = -50
/** This many results published in the news window is a news rush. */
export const NEWS_RUSH_MIN = 5
export const NEWS_RUSH_DAYS = 21
/** A pace below this (views an hour now against the video's lifetime average) is fading. */
export const FADING_PACE = 0.1
export const PACE_MIN_AGE_DAYS = 2
export const PACE_MIN_RESULTS = 3
/** Research older than this many days gets a re-check nudge, unless a check is fresher than the fresh limit. */
export const RECHECK_NUDGE_DAYS = 7
export const RECHECK_FRESH_DAYS = 3
/** Re-checks a case keeps. */
export const DEMAND_CHECKS_MAX = 10

/** The market the demand check measures. */
export const DEMAND_MARKET = 'US'
/** Markets where an English video reaches its searchers. */
export const ENGLISH_MARKETS: readonly string[] = ['US', 'GB', 'CA', 'AU', 'NZ', 'IE']

/** One re-check of a case's demand and field; a refused measure leaves its part null. */
export const DemandCheckSchema = z.object({
  checkedAt: z.string().datetime(),
  keyword: SearchKeywordSchema.nullable(),
  field: FieldCheckSchema.nullable(),
  skipped: z.array(z.string()).max(2),
})
export type DemandCheck = z.infer<typeof DemandCheckSchema>

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** The market's share of worldwide searches, 0 to 1; null when either count is missing or the worldwide count is not above zero. */
export function marketShare(k: SearchKeyword): number | null {
  const world = k.estimatedMonthlySearch
  const market = k.marketMonthlySearch
  if (world == null || market == null || world <= 0) return null
  return market / world
}

/** True when none of the top markets is English; null when there are no markets to judge. */
export function outsideLanguage(k: SearchKeyword): boolean | null {
  const markets = k.topMarkets
  if (!markets || markets.length === 0) return null
  return !markets.some((m) => ENGLISH_MARKETS.includes(m.country))
}

/** Views an hour across the results that have a figure; null when none does. */
export function viewsNow(check: FieldCheck): number | null {
  let sum = 0
  let any = false
  for (const r of check.results) {
    if (typeof r.vph === 'number') {
      sum += r.vph
      any = true
    }
  }
  return any ? sum : null
}

/** Results published in the news window up to the check. */
export function newsRush(check: FieldCheck): number {
  const end = Date.parse(check.checkedAt)
  const start = end - NEWS_RUSH_DAYS * DAY_MS
  return check.results.filter((r) => {
    if (r.publishedAt == null) return false
    const t = Date.parse(r.publishedAt)
    return Number.isFinite(t) && t >= start && t <= end
  }).length
}

/**
 * How the field's views an hour now compare with its lifetime average: for each
 * result with a figure, `vph / (views / ageHours)`, then the median. Results
 * under two days old, without views or without a date are left out; fewer than
 * three left gives null.
 */
export function paceNow(check: FieldCheck): number | null {
  const end = Date.parse(check.checkedAt)
  const paces: number[] = []
  for (const r of check.results) {
    if (typeof r.vph !== 'number' || !Number.isFinite(r.vph)) continue
    if (r.views == null || r.views <= 0 || r.publishedAt == null) continue
    const published = Date.parse(r.publishedAt)
    if (!Number.isFinite(published)) continue
    const age = end - published
    if (age < PACE_MIN_AGE_DAYS * DAY_MS) continue
    paces.push(r.vph / (r.views / (age / HOUR_MS)))
  }
  if (paces.length < PACE_MIN_RESULTS) return null
  paces.sort((a, b) => a - b)
  const mid = Math.floor(paces.length / 2)
  return paces.length % 2 === 1 ? paces[mid]! : (paces[mid - 1]! + paces[mid]!) / 2
}

/** `Brazil 15% · Argentina 12%`; a code the runtime cannot name stays as the code. */
export function marketsLabel(markets: readonly MarketShare[]): string {
  let names: Intl.DisplayNames | null = null
  try {
    names = new Intl.DisplayNames(['en'], { type: 'region' })
  } catch {
    names = null
  }
  const nameOf = (code: string) => {
    try {
      return names?.of(code) ?? code
    } catch {
      return code
    }
  }
  return markets.map((m) => `${nameOf(m.country)} ${m.sharePct}%`).join(' · ')
}

/** Says to re-check when the research is over a week old and no re-check is under three days old. */
export function recheckNudge(input: {
  researchedAt: string
  latestCheckAt: string | null
  now: Date
}): string | null {
  const now = input.now.getTime()
  const researched = Date.parse(input.researchedAt)
  if (!Number.isFinite(researched)) return null
  const days = Math.floor((now - researched) / DAY_MS)
  if (days <= RECHECK_NUDGE_DAYS) return null
  if (input.latestCheckAt !== null) {
    const latest = Date.parse(input.latestCheckAt)
    if (Number.isFinite(latest) && now - latest < RECHECK_FRESH_DAYS * DAY_MS) return null
  }
  return `Research is ${days} days old. Re-check before you publish.`
}
