import {
  PHRASE_LOOKUPS_MAX,
  PICK_FLOOR,
  SEARCH_BRIEF_STALE_DAYS,
  SEARCH_PHRASE_OPTIONS_MAX,
  byMonthlySearchesDesc,
  chooseTargetKeyword,
  keywordHasFigure,
  phraseKey,
  pickTargetCandidates,
  spokenWordSet,
  tagNamedIn,
} from '@boom-busters/schemas'
import type { PublishDraft, SearchBrief, SearchKeyword, SearchPhrase } from '@boom-busters/schemas'

/**
 * Which search phrase a film or Short can have for nothing (decision 579), and
 * how a phrase is picked from VidIQ's readings. Pure, so the Publish screen can
 * say what a run will cost without loading what buys a lookup.
 */

const DAY_MS = 86_400_000

export type Reading = { row: SearchKeyword; measuredAt: string }

const isFresh = (phrase: SearchPhrase, now: Date): boolean =>
  now.getTime() - Date.parse(phrase.measuredAt) <= SEARCH_BRIEF_STALE_DAYS * DAY_MS

export function phraseOf(
  row: SearchKeyword,
  measuredAt: string,
  source: SearchPhrase['source'],
): SearchPhrase {
  return {
    keyword: row.keyword,
    overall: row.overall,
    volume: row.volume,
    competition: row.competition,
    marketMonthlySearch: row.marketMonthlySearch ?? null,
    measuredAt,
    weak: (row.overall ?? 0) < PICK_FLOOR,
    source,
  }
}

const rowOf = (phrase: SearchPhrase): SearchKeyword => ({
  keyword: phrase.keyword,
  overall: phrase.overall,
  volume: phrase.volume,
  competition: phrase.competition,
  estimatedMonthlySearch: phrase.marketMonthlySearch,
  marketMonthlySearch: phrase.marketMonthlySearch,
  growthPct: null,
})

/** The best reading by the research run's rule, a person's name first; under its floor, the best there is. */
export function pickReading(
  readings: readonly Reading[],
  people: readonly string[],
  subject: string,
): { picked: Reading; others: Reading[] } | null {
  // One per phrase, and only ones VidIQ gave a figure for.
  const byPhrase = new Map<string, Reading>()
  for (const reading of readings) {
    const key = phraseKey(reading.row.keyword)
    if (reading.row.overall === null || keywordHasFigure(key) || byPhrase.has(key)) continue
    byPhrase.set(key, reading)
  }
  const usable = [...byPhrase.values()]
  const rows = usable.map((reading) => reading.row)
  const row =
    pickTargetCandidates(rows, {
      preferredWords: people.flatMap((person) => person.toLowerCase().split(/\s+/)),
    })[0] ?? chooseTargetKeyword(rows, subject)
  const picked = usable.find((reading) => reading.row === row)
  if (!picked) return null
  return {
    picked,
    others: usable
      .filter((reading) => reading !== picked)
      .sort((a, b) => byMonthlySearchesDesc(a.row, b.row))
      .slice(0, SEARCH_PHRASE_OPTIONS_MAX),
  }
}

export interface KnownInput {
  type: 'master' | 'short'
  draft: PublishDraft
  brief: SearchBrief | null
  /** The film's own draft, for a Short. */
  filmDraft: PublishDraft | null
  /** What the Short says, for a Short. */
  shortText: string | undefined
  people: readonly string[]
  caseTitle: string
}

export type Known = { phrase: SearchPhrase; options: SearchPhrase[] }

/** The phrase that can be had for nothing, or null when a lookup is needed. Pure. */
export function knownPhrase(input: KnownInput, now: Date = new Date()): Known | null {
  const { type, draft, brief } = input
  const stored = draft.searchPhrase
  const keep = stored ? { phrase: stored, options: draft.searchPhraseOptions } : null
  if (stored?.source === 'owner') return keep

  if (type === 'master') {
    if (brief?.targetKeyword) {
      return {
        phrase: phraseOf(brief.targetKeyword, brief.measuredAt, 'research'),
        options: brief.secondaryKeywords
          .filter((row) => row.fit !== 'off' && !keywordHasFigure(row.keyword))
          .slice(0, SEARCH_PHRASE_OPTIONS_MAX)
          .map((row) => phraseOf(row, brief.measuredAt, 'research')),
      }
    }
    return stored && isFresh(stored, now) ? keep : null
  }

  const spoken = spokenWordSet(input.shortText ?? '')
  // The script may have been rewritten since: a phrase the Short no longer says is not its phrase.
  if (stored && isFresh(stored, now) && tagNamedIn(stored.keyword, spoken)) return keep
  const film = input.filmDraft
  const readings: Reading[] = [
    ...(brief ? [brief.targetKeyword, ...brief.secondaryKeywords] : []).flatMap((row) =>
      row && brief ? [{ row, measuredAt: brief.measuredAt }] : [],
    ),
    ...(film ? [film.searchPhrase, ...film.searchPhraseOptions] : []).flatMap((phrase) =>
      phrase && isFresh(phrase, now) ? [{ row: rowOf(phrase), measuredAt: phrase.measuredAt }] : [],
    ),
  ].filter((reading) => tagNamedIn(reading.row.keyword, spoken))
  const best = pickReading(readings, input.people, brief?.subject ?? input.caseTitle)
  return best
    ? {
        phrase: phraseOf(best.picked.row, best.picked.measuredAt, 'film'),
        options: best.others.map(({ row, measuredAt }) => phraseOf(row, measuredAt, 'film')),
      }
    : null
}

/** The most lookups the next run may buy for this target. */
export function phraseLookups(input: KnownInput, now: Date = new Date()): number {
  return knownPhrase(input, now) ? 0 : PHRASE_LOOKUPS_MAX[input.type]
}
