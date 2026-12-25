import 'server-only'
import { getPublishRecord, mergePublishMetadata } from '@boom-busters/db'
import {
  buildSearchPhraseRequest,
  mockProvidersEnabled,
  mockSearchPhrases,
  parseSearchPhrases,
} from '@boom-busters/providers'
import { VIDIQ_CREDIT_COST } from '@boom-busters/providers/vidiq'
import {
  PHRASE_LOOKUPS_MAX,
  PICK_FLOOR,
  PublishDraftSchema,
  SEARCH_BRIEF_STALE_DAYS,
  SEARCH_PHRASE_OPTIONS_MAX,
  ValidationError,
  byMonthlySearchesDesc,
  chooseTargetKeyword,
  keywordHasFigure,
  phraseKey,
  pickTargetCandidates,
  searchBriefLine,
  spokenWordSet,
  tagNamedIn,
} from '@boom-busters/schemas'
import type { PublishDraft, SearchBrief, SearchKeyword, SearchPhrase } from '@boom-busters/schemas'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { measureKeyword, relatedKeywords } from '@/lib/case-evidence'
import { db } from '@/lib/db'
import type { ActionResult } from '@/lib/publish-action-guards'
import type { TextContext } from '@/lib/text-context'
import { checkVidiqBudget } from '@/lib/vidiq-spend'

/**
 * The phrase a film or Short is written to be found for (decision 579). A
 * researched film has one already. A Short takes a phrase its film has
 * measured, when the Short says it. Only then is anything bought: two lookups
 * at most for a film, one for a Short, reused for thirty days.
 */

const DAY_MS = 86_400_000
const PHRASE_MAX_CHARS = 100

type Reading = { row: SearchKeyword; measuredAt: string }

const isFresh = (phrase: SearchPhrase, now: Date): boolean =>
  now.getTime() - Date.parse(phrase.measuredAt) <= SEARCH_BRIEF_STALE_DAYS * DAY_MS

function phraseOf(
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
function pickReading(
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

type Known = { phrase: SearchPhrase; options: SearchPhrase[] }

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
      phrase && isFresh(phrase, now)
        ? [{ row: rowOf(phrase), measuredAt: phrase.measuredAt }]
        : [],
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

/** What `knownPhrase` reads, for a loaded target. */
export async function knownInputOf(context: TextContext): Promise<KnownInput> {
  return {
    type: context.type,
    draft: context.draft,
    brief: context.project.searchBrief,
    filmDraft: await filmDraftOf(context),
    shortText: context.shortText,
    people: context.people,
    caseTitle: context.project.caseTitle,
  }
}

async function filmDraftOf(context: TextContext): Promise<PublishDraft | null> {
  if (context.type === 'master') return null
  const film = await getPublishRecord(db, 'master', context.projectId)
  return PublishDraftSchema.safeParse(film?.metadata).data ?? null
}

/** Kept to what a draft may store, on one line. */
const noteOf = (text: string): string => searchBriefLine(text, 480)
const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export type ResolvedPhrase = { phrase: SearchPhrase | null; note: string }

async function store(
  context: TextContext,
  known: Known | null,
  note: string,
): Promise<ResolvedPhrase> {
  await mergePublishMetadata(
    db,
    context.record.id,
    known
      ? {
          searchPhrase: known.phrase,
          searchPhraseOptions: known.options,
          searchPhraseNote: note,
        }
      : { searchPhraseNote: note },
  )
  return { phrase: known?.phrase ?? null, note }
}

/** What the model thinks people type, checked against the Short's own words. */
async function seedPhrases(context: TextContext): Promise<string[]> {
  const max = PHRASE_LOOKUPS_MAX[context.type]
  if (mockProvidersEnabled()) {
    return mockSearchPhrases({
      caseTitle: context.project.caseTitle,
      ...(context.shortText ? { shortText: context.shortText } : {}),
    })
  }
  const spoken = spokenWordSet(context.shortText ?? '')
  const answer = await callForAnswer({
    request: buildSearchPhraseRequest({
      bible: context.frozen,
      channelName: context.frozen.name,
      target: context.type,
      caseTitle: context.project.caseTitle,
      claims: context.grounding.claims,
      ...(context.grounding.centralQuestion
        ? { centralQuestion: context.grounding.centralQuestion }
        : {}),
      ...(context.shortText ? { shortText: context.shortText } : {}),
    }),
    parse: (text) => {
      const phrases = parseSearchPhrases(text, max)
      const unsaid = phrases.find((phrase) => !tagNamedIn(phrase, spoken))
      if (context.type === 'short' && unsaid !== undefined) {
        throw new ValidationError(`the Short never says "${unsaid}"`, { field: 'search phrases' })
      }
      return phrases
    },
    complete: completeForProject(context.projectId, { estimateOutputTokens: 100 }),
  })
  if (!answer.ok) throw new Error(answer.issue)
  return answer.value
}

/**
 * The phrase this film or Short is written around, stored on its draft.
 * Never throws: with no credits, no key or no answer the text is written
 * without a phrase, and the note says why.
 */
export async function resolveSearchPhrase(
  context: TextContext,
  now: Date = new Date(),
): Promise<ResolvedPhrase> {
  const known = knownPhrase(await knownInputOf(context), now)
  if (known) return store(context, known, '')

  // An old reading is better than none when no new one can be had.
  const old = context.draft.searchPhrase
  const fallback: Known | null =
    old &&
    (context.type === 'master' ||
      tagNamedIn(old.keyword, spokenWordSet(context.shortText ?? '')))
      ? { phrase: old, options: context.draft.searchPhraseOptions }
      : null

  const readings: Reading[] = []
  let failed = ''
  try {
    const budget = await checkVidiqBudget(
      VIDIQ_CREDIT_COST.keywordResearch * PHRASE_LOOKUPS_MAX[context.type],
    )
    if (!budget.ok) return store(context, fallback, noteOf(`No search phrase: ${budget.error}`))
    const spoken = spokenWordSet(context.shortText ?? '')
    for (const seed of await seedPhrases(context)) {
      const words = seed.split(/\s+/).filter((word) => tagNamedIn(word, spokenWordSet(seed)))
      const rows = await relatedKeywords(seed, context.frozen.channelId, context.projectId)
      readings.push(
        ...rows
          // VidIQ's related searches wander; one that shares no word with the phrase is another subject.
          .filter((row) => {
            const said = spokenWordSet(row.keyword)
            return words.some((word) => tagNamedIn(word, said))
          })
          .filter((row) => context.type === 'master' || tagNamedIn(row.keyword, spoken))
          .map((row) => ({ row, measuredAt: now.toISOString() })),
      )
    }
  } catch (error) {
    failed = noteOf(`The search phrase lookup stopped: ${reasonOf(error)}`)
  }

  const best = pickReading(readings, context.people, context.project.caseTitle)
  if (!best) {
    return store(
      context,
      fallback,
      failed || 'VidIQ has no search figures for this subject. Type a phrase to measure another.',
    )
  }
  return store(
    context,
    {
      phrase: phraseOf(best.picked.row, best.picked.measuredAt, 'lookup'),
      options: best.others.map(({ row, measuredAt }) => phraseOf(row, measuredAt, 'lookup')),
    },
    failed,
  )
}

/**
 * The owner's own choice: one already measured is free, anything else is
 * measured once. A run never replaces it.
 */
export async function choosePhrase(
  context: TextContext,
  typed: string,
  now: Date = new Date(),
): Promise<ActionResult> {
  const keyword = searchBriefLine(typed)
  if (keyword === '') return { ok: false, error: 'Type a phrase first.' }
  if (keyword.length > PHRASE_MAX_CHARS) {
    return { ok: false, error: `A search phrase is at most ${PHRASE_MAX_CHARS} characters.` }
  }
  if (
    context.type === 'short' &&
    !tagNamedIn(keyword, spokenWordSet(context.shortText ?? ''))
  ) {
    return { ok: false, error: `This Short never says "${keyword}". Choose words it says.` }
  }

  const { searchPhrase: current, searchPhraseOptions: options } = context.draft
  const key = phraseKey(keyword)
  const held = [...(current ? [current] : []), ...options]
  let chosen = held.find((phrase) => phraseKey(phrase.keyword) === key)
  if (!chosen) {
    try {
      const budget = await checkVidiqBudget(VIDIQ_CREDIT_COST.keywordResearch)
      if (!budget.ok) return { ok: false, error: `The phrase was not measured: ${budget.error}` }
      const row = await measureKeyword(
        keyword,
        context.frozen.channelId,
        'search-phrase',
        context.projectId,
      )
      chosen = phraseOf(
        {
          ...(row ?? {
            volume: null,
            competition: null,
            overall: null,
            estimatedMonthlySearch: null,
            growthPct: null,
          }),
          keyword: row?.keyword ?? keyword,
        },
        now.toISOString(),
        'owner',
      )
    } catch (error) {
      return { ok: false, error: `The phrase was not measured: ${noteOf(reasonOf(error))}` }
    }
  }
  await store(
    context,
    {
      phrase: { ...chosen, source: 'owner' },
      options: held
        .filter((phrase) => phraseKey(phrase.keyword) !== phraseKey(chosen.keyword))
        .slice(0, SEARCH_PHRASE_OPTIONS_MAX),
    },
    '',
  )
  return { ok: true }
}
