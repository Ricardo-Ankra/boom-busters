import { z } from 'zod'
import { spokenWordSet, tagNamedIn } from './tag-fit'
import { THUMBNAILS_MAX } from './thumbnails'

/**
 * The rules behind a video's written text (decision 579): the search phrase
 * its title and description are written around, which figures the research
 * supports, how titles are ranked, and the state of a "Write title,
 * description and tags" run. Pure: the writers, the runner and the screen all
 * read the same ones.
 */

/** The part of a description search shows. */
export const DESCRIPTION_OPENING_CHARS = 150

/** A title's figure first heard later than this is noted: the viewer came for it. */
export const LATE_FIGURE_MS = 90_000

/** Titles a first round writes, and a second. */
export const TITLE_ROUND_SIZES = { master: [8, 4], short: [3, 2] } as const

/** The most suggested titles kept once a run has ranked them. */
export const SUGGESTED_TITLES_KEPT = { master: 8, short: 3 } as const

/** The titles a film shows before "Show the other titles". */
export const TITLES_SHOWN_FIRST = 3

/** VidIQ's price for one title score, and for one phrase lookup. */
const CREDITS_EACH = 5

/** The most the titles of one thumbnail set can cost to score: one a thumbnail. */
export const SET_TITLE_CREDITS_MAX = THUMBNAILS_MAX * CREDITS_EACH

/** The most phrase lookups one run may buy. */
export const PHRASE_LOOKUPS_MAX = { master: 2, short: 1 } as const

/** The most one press of "Write title, description and tags" can cost. */
export function textRunCredits(input: {
  type: 'master' | 'short'
  lookups: number
  /** False when the title can no longer change, so none are written. */
  titles?: boolean
}): number {
  const [first, second] = TITLE_ROUND_SIZES[input.type]
  const scores = input.titles === false ? 0 : first + second
  return (scores + input.lookups) * CREDITS_EACH
}

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

const UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const WORD_VALUE = new Map<string, number>([
  ...UNITS.map((word, value): [string, number] => [word, value]),
  ...TENS.map((word, index): [string, number] => [word, (index + 2) * 10]),
])

const DIGITS = /\d+(?:,\d{3})*(?:\.\d+)?/g

/** `4,000` is `4000` and `1.30` is `1.3`: one spelling per number. */
const plainNumber = (digits: string): string => String(Number(digits.replace(/,/g, '')))

/** One spoken count, read from `start`: "six hundred and sixty" is 660. */
function readCount(words: readonly string[], start: number): { value: number; end: number } {
  let total = 0
  let group = 0
  let last: 'none' | 'unit' | 'tens' | 'hundred' | 'thousand' = 'none'
  let at = start
  for (; at < words.length; at += 1) {
    const word = words[at]!
    const value = WORD_VALUE.get(word)
    if (value !== undefined) {
      // "twenty one" goes on; "three nine" and "nineteen ninety" are two counts.
      const joins =
        last === 'none' ||
        last === 'hundred' ||
        last === 'thousand' ||
        (last === 'tens' && value > 0 && value < 10)
      if (!joins) break
      group += value
      last = value >= 20 ? 'tens' : 'unit'
    } else if (word === 'hundred' && group > 0 && group < 100) {
      group *= 100
      last = 'hundred'
    } else if (word === 'thousand' && group > 0) {
      total += group * 1000
      group = 0
      last = 'thousand'
    } else if (
      word === 'and' &&
      (last === 'hundred' || last === 'thousand') &&
      WORD_VALUE.has(words[at + 1] ?? '')
    ) {
      continue
    } else {
      break
    }
  }
  return { value: total + group, end: at }
}

/**
 * Every number a text carries, digits and words alike. A scale word keeps the
 * number before it as it is said: "one point three billion" is `1.3`, which is
 * how "$1.3 Billion" is written in a title.
 */
export function numbersIn(text: string): Set<string> {
  const found = new Set<string>()
  for (const [digits] of text.matchAll(DIGITS)) found.add(plainNumber(digits))

  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  let at = 0
  while (at < words.length) {
    if (!WORD_VALUE.has(words[at]!)) {
      at += 1
      continue
    }
    const { value, end } = readCount(words, at)
    if (words[end] === 'point' && (WORD_VALUE.get(words[end + 1] ?? '') ?? 10) < 10) {
      let decimals = ''
      let next = end + 1
      while ((WORD_VALUE.get(words[next] ?? '') ?? 10) < 10) {
        decimals += String(WORD_VALUE.get(words[next]!))
        next += 1
      }
      found.add(plainNumber(`${value}.${decimals}`))
      at = next
      continue
    }
    found.add(String(value))
    // A spoken year: "nineteen ninety-nine", "twenty twenty".
    if (value >= 10 && value < 100 && WORD_VALUE.has(words[end] ?? '')) {
      const second = readCount(words, end)
      if (second.value >= 10 && second.value < 100) found.add(`${value}${second.value}`)
    }
    at = end
  }
  return found
}

/**
 * The figures in `text`, as it writes them, that none of the support texts
 * holds. Digits only: a number written as a word in a title ("Two Brothers")
 * is often not a fact from the research, so the model check reads those.
 */
export function unsupportedFigures(text: string, support: readonly string[]): string[] {
  const supported = numbersIn(support.join('\n'))
  const missing: string[] = []
  for (const [digits] of text.matchAll(DIGITS)) {
    if (!supported.has(plainNumber(digits)) && !missing.includes(digits)) missing.push(digits)
  }
  return missing
}

/** When a title's figure is first heard, if every other is earlier and it is after 90 seconds. */
export function lateFigureMs(
  title: string,
  paragraphs: readonly { text: string; startMs: number }[],
): number | null {
  const spoken = paragraphs.map((paragraph) => ({
    numbers: numbersIn(paragraph.text),
    startMs: paragraph.startMs,
  }))
  let latest: number | null = null
  for (const [digits] of title.matchAll(DIGITS)) {
    const heard = spoken
      .filter((paragraph) => paragraph.numbers.has(plainNumber(digits)))
      .map((paragraph) => paragraph.startMs)
    if (heard.length === 0) continue
    latest = Math.max(latest ?? 0, Math.min(...heard))
  }
  return latest !== null && latest > LATE_FIGURE_MS ? latest : null
}

// ---------------------------------------------------------------------------
// The phrase and the subject
// ---------------------------------------------------------------------------

/** The description's opening as search shows it: 150 characters, cut back to a whole word. */
function openingOf(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (flat.length <= DESCRIPTION_OPENING_CHARS) return flat
  const cut = flat.slice(0, DESCRIPTION_OPENING_CHARS)
  return flat[DESCRIPTION_OPENING_CHARS] === ' ' ? cut : cut.replace(/\S*$/, '')
}

/** Whether every meaningful word of the phrase is in the description's opening, in any order. */
export function phraseInOpening(body: string, phrase: string): boolean {
  return tagNamedIn(phrase, spokenWordSet(openingOf(body)))
}

export interface TitleSubject {
  /** The search phrase, when there is one. */
  phrase: string | null
  /** The company or case the film is about. */
  subject: string
  /** The people in it, by full name. */
  people: readonly string[]
}

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[a-z0-9]+/g) ?? []

/**
 * Whether a description starts by saying a title over again. The viewer has
 * just read it, so the 150 characters search shows would say nothing new. A
 * one-word title is not counted: it is usually the subject's own name.
 */
export function opensWithTitle(body: string, titles: readonly string[]): boolean {
  const opening = wordsOf(body)
  return titles.some((title) => {
    const words = wordsOf(title)
    return words.length > 1 && words.every((word, index) => opening[index] === word)
  })
}

/** The written words a description check reads: the opening, then a film's chapter notes. */
export function describedText(body: string, notes: readonly string[]): string {
  return [body, ...notes]
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join('\n')
}

/** `needle`'s words in `hay`, side by side and whole. */
function holdsRun(hay: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0) return false
  return hay.some((_, at) => needle.every((word, index) => hay[at + index] === word))
}

/**
 * Whether a title says who or what it is about: the search phrase's words, the
 * subject, a person's whole name, or a surname of four letters or more.
 */
export function namesSubject(title: string, input: TitleSubject): boolean {
  if (input.phrase && tagNamedIn(input.phrase, spokenWordSet(title))) return true
  const words = wordsOf(title)
  if (holdsRun(words, wordsOf(input.subject))) return true
  return input.people.some((person) => {
    const name = wordsOf(person)
    const surname = name.length > 1 ? name[name.length - 1]! : ''
    return holdsRun(words, name) || (surname.length >= 4 && words.includes(surname))
  })
}

/**
 * Titles best first: scored before unscored; then those that name the subject
 * and hold every part the format requires; then the higher VidIQ score. The
 * score comes last because VidIQ reads only the words: in the trial its
 * highest scores went to titles that were not true. A tie keeps its order.
 */
export function rankTitles<
  T extends { text: string; score: number | null; missing: readonly string[] },
>(titles: readonly T[], subject: TitleSubject): T[] {
  return titles
    .map((title, at) => ({
      title,
      at,
      scored: title.score !== null ? 1 : 0,
      whole: title.missing.length === 0 && namesSubject(title.text, subject) ? 1 : 0,
    }))
    .sort(
      (a, b) =>
        b.scored - a.scored ||
        b.whole - a.whole ||
        (b.title.score ?? 0) - (a.title.score ?? 0) ||
        a.at - b.at,
    )
    .map((row) => row.title)
}

// ---------------------------------------------------------------------------
// What the draft keeps
// ---------------------------------------------------------------------------

/** The phrase a film or Short is written to be found for, as VidIQ measured it. */
export const SearchPhraseSchema = z.object({
  keyword: z.string().min(1).max(200),
  overall: z.number().nullable(),
  volume: z.number().nullable(),
  competition: z.number().nullable(),
  /** Searches a month in the channel's market; null when VidIQ gave none. */
  marketMonthlySearch: z.number().nullable(),
  measuredAt: z.string().datetime(),
  /** Below the research run's floor: few people search it, or many videos compete. */
  weak: z.boolean(),
  /** The film's research, a phrase its film already measured, a lookup, or the owner's choice. */
  source: z.enum(['research', 'film', 'lookup', 'owner']),
})
export type SearchPhrase = z.infer<typeof SearchPhraseSchema>

export const SEARCH_PHRASE_OPTIONS_MAX = 5

/** A written title that was not kept, and why. */
export const TitleLeftOutSchema = z.object({ text: z.string(), reason: z.string() })
export type TitleLeftOut = z.infer<typeof TitleLeftOutSchema>

/** What the checks found in a description, and the words they read: an edit retires them. */
export const DescriptionCheckSchema = z.object({
  /** `describedText` as it was checked. */
  text: z.string(),
  problems: z.array(z.string()),
})
export type DescriptionCheck = z.infer<typeof DescriptionCheckSchema>

/** One "Write title, description and tags" run. */
export const TextJobSchema = z.object({
  state: z.enum(['running', 'failed', 'done']),
  /** What it is doing now, in the owner's words. */
  step: z.string(),
  requestedAt: z.string().datetime(),
  /** Why a stage could not finish; empty when every one did. */
  error: z.string(),
})
export type TextJob = z.infer<typeof TextJobSchema>

/** A run this old has died without reporting; the button opens again. */
export const TEXT_JOB_STALE_MS = 15 * 60_000

export function textJobRunning(job: TextJob | undefined, now: Date = new Date()): boolean {
  return (
    job?.state === 'running' && now.getTime() - Date.parse(job.requestedAt) <= TEXT_JOB_STALE_MS
  )
}
