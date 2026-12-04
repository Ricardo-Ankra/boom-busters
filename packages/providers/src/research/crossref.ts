import { foldText } from './fold'

/**
 * A small client for Crossref's public works API (spec 2026-12-03, part 1.5):
 * finds a paper's real author and year so a claim's name can be corrected to
 * the record. It sends nothing about the project or its owner: a generic
 * User-Agent, no `mailto`, no email. It never blocks a run; a caller catches a
 * failure and notes that the paper was not checked.
 */

export interface CrossrefWork {
  doi: string
  authors: { given: string | null; family: string }[]
  year: number | null
  title: string
  journal: string | null
}

const CROSSREF_URL = 'https://api.crossref.org/works'
const USER_AGENT = 'boom-busters/1.0'
const ROWS = 5
const REQUEST_TIMEOUT_MS = 10_000

/** The share of the quote's significant title words the work's title must contain. */
export const CROSSREF_TITLE_MATCH = 0.6
/** A word of this length or under, or a stop word, is not significant. */
const SIGNIFICANT_MIN_LENGTH = 4
const STOP_WORDS = new Set([
  'about',
  'after',
  'also',
  'among',
  'because',
  'been',
  'between',
  'both',
  'does',
  'from',
  'have',
  'into',
  'more',
  'over',
  'some',
  'such',
  'than',
  'that',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'under',
  'upon',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'with',
  'within',
  'without',
  'would',
])

// ---------------------------------------------------------------------------
// The limiter
// ---------------------------------------------------------------------------

export interface Limiter {
  /** Resolves when one more request may start. Callers are served in order. */
  wait: () => Promise<void>
}

const WINDOW_MS = 1000

/**
 * At most `perSecond` starts in any one-second window. `now` and `sleep` are
 * injectable so a test can drive a clock instead of waiting.
 */
export function createLimiter(
  perSecond: number,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Limiter {
  const starts: number[] = []
  let queue: Promise<void> = Promise.resolve()
  const next = async (): Promise<void> => {
    for (;;) {
      const at = now()
      while (starts.length > 0 && at - starts[0]! >= WINDOW_MS) starts.shift()
      if (starts.length < perSecond) {
        starts.push(at)
        return
      }
      await sleep(starts[0]! + WINDOW_MS - at)
    }
  }
  return {
    wait: () => {
      const turn = queue.then(next)
      queue = turn.catch(() => {})
      return turn
    },
  }
}

/** Shared by every caller in the process: Crossref's politeness is per client, not per run. */
const defaultLimiter = createLimiter(3)

// ---------------------------------------------------------------------------
// The query
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const firstString = (value: unknown): string | null => {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' && first.trim() !== '' ? first.trim() : null
}

function toWork(item: unknown): CrossrefWork | null {
  if (!isRecord(item)) return null
  const title = firstString(item['title'])
  const doi = firstString(item['DOI'])
  if (!title || !doi) return null
  const authors = (Array.isArray(item['author']) ? item['author'] : []).flatMap(
    (author: unknown) => {
      if (!isRecord(author)) return []
      const family = firstString(author['family'])
      if (!family) return []
      return [{ given: firstString(author['given']), family }]
    },
  )
  // A work with no author carrying a family name cannot be matched on surname.
  if (authors.length === 0) return null
  const issued = isRecord(item['issued']) ? item['issued']['date-parts'] : null
  const part = Array.isArray(issued) && Array.isArray(issued[0]) ? issued[0][0] : null
  return {
    doi,
    authors,
    year: typeof part === 'number' && Number.isInteger(part) ? part : null,
    title,
    journal: firstString(item['container-title']),
  }
}

/**
 * The top works for a bibliographic query built from a surname, a year and
 * title words. Throws on a network failure or a non-200 answer.
 */
export async function crossrefQuery(
  input: { surname: string; year: string; titleWords: string },
  fetchImpl: typeof fetch = fetch,
  limiter: Limiter = defaultLimiter,
): Promise<CrossrefWork[]> {
  const params = new URLSearchParams({
    'query.bibliographic': `${input.surname} ${input.year} ${input.titleWords}`.trim(),
    rows: String(ROWS),
  })
  await limiter.wait()
  const response = await fetchImpl(`${CROSSREF_URL}?${params.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    // A slow answer must not hold the research step: a timeout rejects, and the caller notes the paper was not checked.
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Crossref answered ${response.status}`)
  const body: unknown = await response.json()
  const items = isRecord(body) && isRecord(body['message']) ? body['message']['items'] : null
  if (!Array.isArray(items)) return []
  return items.flatMap((item: unknown) => {
    const work = toWork(item)
    return work ? [work] : []
  })
}

// ---------------------------------------------------------------------------
// The match
// ---------------------------------------------------------------------------

// Decomposed first, so a precomposed accent folds to its letter (foldText drops the mark).
const fold = (text: string): string => foldText(text.normalize('NFD')).folded
const words = (text: string): string[] => fold(text).split(' ').filter(Boolean)

/** What follows a citation's "(1968)." year, or the whole quote when it has none. */
export function titlePart(quote: string): string {
  return quote.match(/\(\s*\d{4}[a-z]?\s*\)\.?\s*(.*)$/s)?.[1] ?? quote
}

/**
 * The quote's title words: what follows the "(1968)." year of a citation when
 * it has one (the authors before it are not title), without the surname or any
 * number, and keeping only words that tell one paper from another.
 */
function significantTitleWords(quote: string, surname: string): string[] {
  const title = titlePart(quote)
  const skip = new Set(words(surname))
  return [
    ...new Set(
      words(title).filter(
        (word) =>
          word.length >= SIGNIFICANT_MIN_LENGTH &&
          !STOP_WORDS.has(word) &&
          !skip.has(word) &&
          !/^\d+$/.test(word),
      ),
    ),
  ]
}

/**
 * The work whose author surname and year agree with the candidate and whose
 * title and journal carry at least `CROSSREF_TITLE_MATCH` of the quote's
 * significant words (a real citation prints the journal after the title); the
 * best one when several do. Null when none does, so a decoy that shares only a
 * surname and a year is never taken for the paper, and null when two works
 * with different DOIs tie for the best score, since either could plant a wrong
 * name and DOI.
 */
export function matchCrossref(
  candidate: { surname: string; year: string; quote: string },
  works: readonly CrossrefWork[],
): CrossrefWork | null {
  const surname = fold(candidate.surname)
  const year = Number(candidate.year)
  const wanted = significantTitleWords(candidate.quote, candidate.surname)
  if (surname === '' || !Number.isInteger(year) || wanted.length === 0) return null
  let best: CrossrefWork | null = null
  let bestShare = 0
  let tied = false
  for (const work of works) {
    if (work.year !== year) continue
    if (!work.authors.some((author) => fold(author.family) === surname)) continue
    const have = new Set([...words(work.title), ...words(work.journal ?? '')])
    const share = wanted.filter((word) => have.has(word)).length / wanted.length
    if (share < CROSSREF_TITLE_MATCH) continue
    if (share > bestShare) {
      best = work
      bestShare = share
      tied = false
    } else if (share === bestShare && best !== null && work.doi !== best.doi) {
      tied = true
    }
  }
  return tied ? null : best
}

// ---------------------------------------------------------------------------
// The citation line
// ---------------------------------------------------------------------------

/** "Modigliani, Andre (1968). Embarrassment and Embarrassability. Sociometry." */
export function citationLine(work: CrossrefWork): string {
  const authors = work.authors
    .map((author) => (author.given ? `${author.family}, ${author.given}` : author.family))
    .join('; ')
  const head = work.year === null ? `${authors}.` : `${authors} (${work.year}).`
  const title = /[.?!]$/.test(work.title) ? work.title : `${work.title}.`
  return [head, title, work.journal ? `${work.journal}.` : null].filter(Boolean).join(' ')
}
