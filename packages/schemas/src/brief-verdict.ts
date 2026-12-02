import { z } from 'zod'
import {
  DEFAULT_RESEARCH_THRESHOLDS,
  ResearchThresholdsSchema,
  type ResearchThresholds,
} from './research-thresholds'
import { classifySearchTerms } from './search-terms'
import {
  DEMAND_MARKET,
  FADING_PACE,
  FALLING_GROWTH,
  MIN_MARKET_SHARE,
  NEWS_RUSH_MIN,
  marketShare,
  newsRush,
  outsideLanguage,
  paceNow,
  viewsNow,
  type DemandCheck,
} from './demand-signals'
import {
  type FieldCheck,
  type FieldResult,
  type SearchBrief,
  type SearchKeyword,
} from './search-brief'

/** An open door: a channel under this many subscribers... */
export const OPEN_DOOR_MAX_SUBSCRIBERS = DEFAULT_RESEARCH_THRESHOLDS.openDoorMaxSubscribers
/** ...whose video has at least this many views. Ranking alone is not winnability. */
export const OPEN_DOOR_MIN_VIEWS = DEFAULT_RESEARCH_THRESHOLDS.openDoorMinViews
/** A field is stale when STALE_MIN of its results are STALE_YEARS or more old. */
export const STALE_YEARS = 3
export const STALE_MIN = 6
/** A Short runs 60 seconds or less. */
export const SHORT_MAX_SECONDS = 60
export const SHORTS_BAD = 6
export const DEMAND_OK = DEFAULT_RESEARCH_THRESHOLDS.demandOk
export const DEMAND_WARN = DEFAULT_RESEARCH_THRESHOLDS.demandWarn
/** Growth at or above this percentage reads as a news spike. */
export const SPIKE_GROWTH = 200

export type VerdictCheck = 'intent' | 'angle' | 'fit' | 'demand' | 'competition'
export type VerdictState = 'ok' | 'warn' | 'bad'
export interface VerdictLine {
  check: VerdictCheck
  state: VerdictState
  reason: string
  /** False when the check never ran, so the line says nothing about the video. */
  measured?: false
}

const keyOf = (term: string) => term.trim().toLowerCase()

/** The brief carries intent, fit or field data, so it came from the full checks. */
export function briefHasFullChecks(brief: SearchBrief): boolean {
  const rows = [...(brief.targetKeyword ? [brief.targetKeyword] : []), ...brief.secondaryKeywords]
  return rows.some((r) => r.fit !== undefined) || brief.fieldChecks !== undefined
}

/**
 * Monthly searches added up over the target's topic: target and secondary
 * rows whose topic matches, that are keywords (figure rows count, titles and
 * other languages do not) and whose fit is not `off`. Growth is the target's.
 * A target with no topic stands alone. Searches stay null when no row has one.
 */
export function topicDemand(brief: SearchBrief): {
  topic: string | null
  searches: number | null
  /** How many rows put a figure into the total. */
  terms: number
  growth: number | null
} {
  const target = brief.targetKeyword
  if (target === null) return { topic: null, searches: null, terms: 0, growth: null }
  const topic = target.topic ?? null
  const rows: SearchKeyword[] = [target, ...brief.secondaryKeywords]
  const kinds = classifySearchTerms(
    rows.map((r) => r.keyword),
    { language: brief.language },
  )
  const counted =
    topic === null
      ? [target]
      : rows.filter(
          (r) =>
            // The target always counts: intent already flags an off target, demand still shows it.
            r === target ||
            (r.topic === topic && r.fit !== 'off' && kinds.get(keyOf(r.keyword)) === 'keyword'),
        )
  let searches: number | null = null
  let terms = 0
  for (const r of counted) {
    if (r.estimatedMonthlySearch !== null) {
      searches = (searches ?? 0) + r.estimatedMonthlySearch
      terms += 1
    }
  }
  return { topic, searches, terms, growth: target.growthPct }
}

export function isOpenDoor(
  r: FieldResult,
  t: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): boolean {
  return (
    r.subscribers !== null &&
    r.views !== null &&
    r.subscribers < t.openDoorMaxSubscribers &&
    r.views >= t.openDoorMinViews
  )
}

export function openDoors(
  check: FieldCheck,
  thresholds: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): number {
  return check.results.filter((r) => isOpenDoor(r, thresholds)).length
}

/** Six or more of the results published three or more years before `now`; unknown dates do not count. */
export function isStaleField(check: FieldCheck, now: Date): boolean {
  const cutoff = new Date(now)
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - STALE_YEARS)
  const old = check.results.filter((r) => {
    const at = r.publishedAt === null ? Number.NaN : Date.parse(r.publishedAt)
    return at <= cutoff.getTime()
  })
  return old.length >= STALE_MIN
}

export function shortCount(check: FieldCheck): number {
  return check.results.filter((r) => r.seconds !== null && r.seconds <= SHORT_MAX_SECONDS).length
}

/**
 * The Competition rule for one field check. Staleness is judged against the
 * research date (`checkedAt`), so the verdict does not drift with the viewing
 * date. A check with no results is not a judgement: warn.
 */
export function fieldCompetition(
  check: FieldCheck,
  thresholds: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): VerdictState {
  if (check.results.length === 0) return 'warn'
  if (shortCount(check) >= SHORTS_BAD) return 'bad'
  const doors = openDoors(check, thresholds)
  if (doors >= 3) return 'ok'
  if (doors >= 1) return 'warn'
  return isStaleField(check, new Date(check.checkedAt)) ? 'warn' : 'bad'
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const NOT_CHECKED = 'Not checked for this keyword'
const CREDIT_CAP = 'Not checked: credit cap'

const skippedGroup = (brief: SearchBrief, group: string) =>
  (brief.skipped ?? []).some((s) => keyOf(s).startsWith(group) && keyOf(s).includes('credit cap'))

function intentLine(brief: SearchBrief): VerdictLine {
  const target = brief.targetKeyword
  if (target === null)
    return { check: 'intent', state: 'bad', reason: 'No target keyword was picked' }
  const name = `"${target.keyword}"`
  switch (target.fit) {
    case 'fits':
      return {
        check: 'intent',
        state: 'ok',
        reason: `Searchers for ${name} want what this channel makes`,
      }
    case 'partly':
      return {
        check: 'intent',
        state: 'warn',
        reason: `Searchers for ${name} only partly want what this channel makes`,
      }
    case 'off':
      return {
        check: 'intent',
        state: 'bad',
        reason: `Searchers for ${name} want something this channel does not make`,
      }
    default:
      return { check: 'intent', state: 'warn', reason: 'Intent was not measured', measured: false }
  }
}

function angleLine(brief: SearchBrief, checkedAngle: number | null): VerdictLine {
  // The owner's own text is not an option: never judge the recommended one in its place.
  if (brief.ownAngle) {
    return {
      check: 'angle',
      state: 'warn',
      reason: 'Your own angle has no evidence check yet',
      measured: false,
    }
  }
  if (brief.angleOptions.length === 0) {
    return { check: 'angle', state: 'bad', reason: 'There are no angles to check' }
  }
  const option = checkedAngle === null ? undefined : brief.angleOptions[checkedAngle]
  const themes = brief.commentThemes ?? []
  const backed = option?.themeBacked ?? 0
  const tests = (brief.nicheTests ?? []).filter(
    (t) => option !== undefined && t.angle === option.angle,
  )
  if (backed > 0) {
    return {
      check: 'angle',
      state: 'ok',
      reason: `Viewer comments back this angle (${plural(backed, 'supporting line')})`,
    }
  }
  if (tests.some((t) => t.direct)) {
    return {
      check: 'angle',
      state: 'ok',
      reason: 'A niche test found direct evidence for this angle',
    }
  }
  const anyEvidence = themes.length > 0 || (brief.nicheTests ?? []).length > 0
  if (!anyEvidence && (skippedGroup(brief, 'comments') || skippedGroup(brief, 'niche test'))) {
    return { check: 'angle', state: 'warn', reason: CREDIT_CAP, measured: false }
  }
  const found =
    themes.length > 0
      ? `${plural(themes.length, 'comment theme')} found, none tied to this angle`
      : tests.length > 0
        ? 'The niche test found only indirect evidence'
        : 'No comment themes or niche test evidence for this angle'
  return { check: 'angle', state: 'warn', reason: found }
}

function fitLine(
  brief: SearchBrief,
  caseCategory: string | null,
  pillarLabels: Readonly<Record<string, string>> = {},
): VerdictLine {
  const fit = brief.fit
  if (fit === null)
    return { check: 'fit', state: 'warn', reason: 'Channel fit was not measured', measured: false }
  if (!fit.inScope)
    return { check: 'fit', state: 'bad', reason: 'The subject is outside the channel scope' }
  if (fit.pillarKey === null || fit.pillarKey === caseCategory) {
    return { check: 'fit', state: 'ok', reason: 'The subject is in scope for this channel' }
  }
  return {
    check: 'fit',
    state: 'warn',
    reason: `In scope, but it belongs to the ${pillarLabels[fit.pillarKey] ?? fit.pillarKey} pillar`,
  }
}

const fmt = (n: number) => n.toLocaleString('en-US')

/**
 * The target as the market clause should read it. A brief whose rows carry a
 * market was written by research that measures one; a related-term target
 * never gets a figure of its own, so it reads as that market, not measured,
 * rather than as a brief saved before markets. Applied on read, never stored.
 */
export function targetWithMarket(brief: SearchBrief): SearchKeyword | null {
  const target = brief.targetKeyword
  if (target === null || target.market !== undefined) return target
  const measured = [target, ...brief.secondaryKeywords].some((r) => r.market !== undefined)
  return measured ? { ...target, market: DEMAND_MARKET, marketMonthlySearch: null } : target
}

/**
 * The market's own figure after the demand figure; nothing for a brief saved
 * before markets. `named` is the target's phrase, given when the figure
 * before the clause is a topic total and the clause is the target's alone.
 */
function marketClause(target: SearchKeyword, named: string | null): string {
  if (target.market === undefined) return ''
  if (target.marketMonthlySearch == null) return ` (${target.market} not measured)`
  const share = marketShare(target)
  const who = named === null ? '' : `"${named}": `
  const own = `${fmt(target.marketMonthlySearch)} in the ${target.market}`
  return share === null ? ` (${who}${own})` : ` (${who}${own}, ${Math.round(share * 100)}%)`
}

function demandLine(
  brief: SearchBrief,
  t: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): VerdictLine {
  const { topic, searches, growth } = topicDemand(brief)
  const target = brief.targetKeyword
  if (target === null)
    return {
      check: 'demand',
      state: 'bad',
      reason: 'Demand was not measured: no target keyword',
      measured: false,
    }
  const name = topic ?? `"${target.keyword}"`
  const marketTarget = targetWithMarket(brief) ?? target
  const topicTotal = topic !== null && searches !== target.estimatedMonthlySearch
  const clause = marketClause(marketTarget, topicTotal ? target.keyword : null)
  if (searches === null || searches < t.demandWarn) {
    return {
      check: 'demand',
      state: 'bad',
      reason:
        searches === null
          ? `Demand for ${name} was not measured`
          : `Only ${fmt(searches)} searches a month for ${name}${clause}`,
      ...(searches === null ? { measured: false as const } : {}),
    }
  }
  const figure = `${fmt(searches)} searches a month for ${name}${clause}`
  const share = marketShare(marketTarget)
  const outside = outsideLanguage(marketTarget)
  const warnings: string[] = []
  const markets = (marketTarget.topMarkets ?? []).map((m) => m.country).join(', ')
  if (share !== null && share < MIN_MARKET_SHARE && outside === true) {
    warnings.push(`only ${Math.round(share * 100)}% are in the US and most come from ${markets}`)
  } else if (share !== null && share < MIN_MARKET_SHARE) {
    warnings.push(`only ${Math.round(share * 100)}% are in the US`)
  } else if (outside === true) {
    warnings.push(`most come from ${markets}`)
  }
  if (growth !== null && growth <= FALLING_GROWTH) {
    warnings.push(`searches down ${Math.abs(Math.round(growth))}%: the peak may have passed`)
  }
  const spike =
    growth !== null && growth >= SPIKE_GROWTH
      ? `, up ${Math.round(growth)}%: may be a news spike`
      : ''
  const reason = `${figure}${spike}${warnings.map((w) => `; ${w}`).join('')}`
  if (spike !== '' || warnings.length > 0) return { check: 'demand', state: 'warn', reason }
  return { check: 'demand', state: searches >= t.demandOk ? 'ok' : 'warn', reason }
}

function competitionLine(
  brief: SearchBrief,
  t: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): VerdictLine {
  const target = brief.targetKeyword
  const found =
    target === null
      ? undefined
      : (brief.fieldChecks ?? []).find((c) => keyOf(c.keyword) === keyOf(target.keyword))
  if (found === undefined) {
    return {
      check: 'competition',
      state: 'warn',
      reason: skippedGroup(brief, 'field check') ? CREDIT_CAP : NOT_CHECKED,
      measured: false,
    }
  }
  if (found.results.length === 0) {
    return {
      check: 'competition',
      state: 'warn',
      reason: `No results came back for "${found.keyword}"`,
    }
  }
  const state = fieldCompetition(found, t)
  const doors = openDoors(found, t)
  const shorts = shortCount(found)
  const name = `"${found.keyword}"`
  const reason =
    shorts >= SHORTS_BAD
      ? `${plural(shorts, 'Short')} in the top ${found.results.length} for ${name}`
      : doors > 0
        ? `${plural(doors, 'open door')} in the top ${found.results.length} for ${name}`
        : isStaleField(found, new Date(found.checkedAt))
          ? `No open doors for ${name}, but most of the field is old`
          : `No open doors for ${name} and the field is recent`
  const extras: string[] = []
  const rush = newsRush(found)
  if (rush >= NEWS_RUSH_MIN) {
    extras.push(
      `${rush} of the top ${found.results.length} are from the last three weeks: a news rush`,
    )
  }
  const pace = paceNow(found)
  const views = viewsNow(found)
  if (pace !== null && pace < FADING_PACE && views !== null) {
    extras.push(
      `the top videos draw ${fmt(Math.round(views))} views an hour now, ${Math.round(pace * 100)}% of their average pace`,
    )
  }
  return {
    check: 'competition',
    state: extras.length > 0 && state === 'ok' ? 'warn' : state,
    reason: `${reason}${extras.map((e) => `; ${e}`).join('')}`,
  }
}

/**
 * The demand and competition lines for one re-check. A part the check could
 * not measure reads as not checked, with the reason the check recorded.
 */
export function recheckVerdict(
  check: DemandCheck,
  thresholds: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): [VerdictLine, VerdictLine] {
  const why = (group: string) => {
    const entry = check.skipped.map((s) => s.trim()).find((s) => keyOf(s).startsWith(`${group}: `))
    return entry === undefined ? 'VidIQ failed' : entry.slice(group.length + 2).trim()
  }
  const brief: SearchBrief = {
    subject: check.keyword?.keyword ?? check.field?.keyword ?? '',
    measuredAt: check.checkedAt,
    // Without a measured keyword the field is still judged, through a bare target of its own keyword.
    targetKeyword:
      check.keyword ??
      (check.field
        ? {
            keyword: check.field.keyword,
            volume: null,
            competition: null,
            overall: null,
            estimatedMonthlySearch: null,
            growthPct: null,
          }
        : null),
    secondaryKeywords: [],
    searchedQuestions: [],
    outliers: [],
    titlePatterns: [],
    toldAlready: [],
    angleOptions: [],
    chosenAngle: null,
    formatKey: null,
    fit: null,
    searchedTitles: [],
    otherLanguages: [],
    recommendedAngle: null,
    recommendationReason: null,
    ownAngle: false,
    // A re-check has one field, and a single row in another spelling can stand in for the target.
    fieldChecks: check.field
      ? [{ ...check.field, keyword: check.keyword?.keyword ?? check.field.keyword }]
      : [],
    skipped: check.skipped,
  }
  const demand: VerdictLine =
    check.keyword === null
      ? {
          check: 'demand',
          state: 'warn',
          reason: `Not re-checked: ${why('demand')}`,
          measured: false,
        }
      : demandLine(brief, thresholds)
  const competition: VerdictLine =
    check.field === null
      ? {
          check: 'competition',
          state: 'warn',
          reason: `Not checked: ${why('field check')}`,
          measured: false,
        }
      : competitionLine(brief, thresholds)
  return [demand, competition]
}

/**
 * The five-check verdict, computed on read and never stored. `checkedAngle`
 * is the chosen option index, else the recommended one.
 */
export function briefVerdict(
  brief: SearchBrief,
  context: {
    caseCategory: string | null
    checkedAngle: number | null
    /** The channel's pillar labels by key, so a reason names the pillar as the owner does. */
    pillarLabels?: Readonly<Record<string, string>>
  },
  thresholds: ResearchThresholds = DEFAULT_RESEARCH_THRESHOLDS,
): VerdictLine[] {
  return [
    intentLine(brief),
    angleLine(brief, context.checkedAngle),
    fitLine(brief, context.caseCategory, context.pillarLabels),
    demandLine(brief, thresholds),
    competitionLine(brief, thresholds),
  ]
}

export const FrozenVerdictSchema = z.object({
  lines: z.array(
    z.object({
      check: z.enum(['intent', 'angle', 'fit', 'demand', 'competition']),
      state: z.enum(['ok', 'warn', 'bad']),
      reason: z.string(),
      measured: z.literal(false).optional(),
    }),
  ),
  thresholds: ResearchThresholdsSchema,
  frozenAt: z.string(),
  recomputed: z.literal(true).optional(),
})
export type FrozenVerdict = z.infer<typeof FrozenVerdictSchema>

/**
 * The verdict a project was created with: the stored value when it parses,
 * else (with a brief that came from the full checks) a recomputation under the default thresholds, marked
 * `recomputed`. Null without a stored value, or without a brief that has full checks (its lines would mostly be unmeasured). Pure; callers join the
 * case for its category.
 */
export function frozenVerdictFor(input: {
  stored: unknown
  brief: SearchBrief | null
  caseCategory: string | null
}): FrozenVerdict | null {
  const parsed = FrozenVerdictSchema.safeParse(input.stored)
  if (parsed.success) return parsed.data
  if (input.brief === null || !briefHasFullChecks(input.brief)) return null
  return {
    lines: briefVerdict(input.brief, {
      caseCategory: input.caseCategory,
      checkedAngle: input.brief.chosenAngle ?? input.brief.recommendedAngle,
    }),
    thresholds: { ...DEFAULT_RESEARCH_THRESHOLDS },
    frozenAt: new Date().toISOString(),
    recomputed: true,
  }
}
