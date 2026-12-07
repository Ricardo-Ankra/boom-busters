// Candidate person names in prose, as runs of capitalised words. Used by the
// wording check (a claim may only name people its sources print) and by the
// revision guard. A heuristic: it prefers a few false candidates to a missed one.

/** Lower-case particles that sit inside a surname. */
export const NAME_PARTICLES: ReadonlySet<string> = new Set([
  'van',
  'von',
  'der',
  'de',
  'da',
  'del',
  'di',
  'la',
  'le',
])

/** Words that start a sentence and are not names. */
export const SENTENCE_START_WORDS: ReadonlySet<string> = new Set(
  (
    'a an the in on at by for from of to with without as if so but and or nor yet ' +
    'it he she they we you i this that these those there here ' +
    'his her their its our my your what who whom whose why how which when where while ' +
    'after before during since until then than ' +
    'most some many few several each every both all any no not only also one two three ' +
    'about around nearly almost roughly over under between across according into through ' +
    'however today now once still even just such'
  ).split(' '),
)

/** Months and weekdays are capitalised without being names. */
export const DATE_WORDS: ReadonlySet<string> = new Set(
  (
    'january february march april may june july august september october november december ' +
    'monday tuesday wednesday thursday friday saturday sunday'
  ).split(' '),
)

/** Institution words are ignored when a name is matched against sources. */
export const INSTITUTION_WORDS: ReadonlySet<string> = new Set(
  (
    'university college institute school hospital society press journal department ' +
    'centre center laboratory foundation'
  ).split(' '),
)

/** Titles and descriptors that can sit before a name without being a given name. */
export const DESCRIPTOR_WORDS: ReadonlySet<string> = new Set(
  'dr mr mrs ms prof professor doctor sir lord lady president senator king queen'.split(' '),
)

/**
 * Titles: never part of a name, and their stop ("Dr.") ends no sentence.
 * The wording check keeps one in front of a surname as written.
 */
export const TITLE_WORDS: ReadonlySet<string> = new Set('dr mr mrs ms prof sir st'.split(' '))

/** An all-caps word of two to five letters ("US", "CEO", "NASA"): an initialism, not a name. */
export function isInitialism(token: string): boolean {
  return /^\p{Lu}{2,5}$/u.test(token)
}

/** A hyphenated word with a lower-case part ("US-based", "Harvard-trained"): no name. */
export function isCompound(token: string): boolean {
  return /-\p{Ll}/u.test(token)
}

/** Whether a token could be a given name: capitalised, and not a word of another kind. */
export function plausibleGivenName(token: string): boolean {
  const lower = token.toLowerCase()
  return (
    /^\p{Lu}/u.test(token) &&
    token.length >= 2 &&
    !isInitialism(token) &&
    !isCompound(token) &&
    !NAME_PARTICLES.has(lower) &&
    !SENTENCE_START_WORDS.has(lower) &&
    !DATE_WORDS.has(lower) &&
    !INSTITUTION_WORDS.has(lower) &&
    !DESCRIPTOR_WORDS.has(lower) &&
    !/ists?$/.test(lower)
  )
}

export interface NameSpan {
  /** The name's tokens as written, possessive removed. */
  tokens: string[]
  /** Offsets of the whole name in the text. */
  start: number
  end: number
  /** Offset of each token. */
  starts: number[]
}

interface Word {
  text: string
  start: number
  end: number
  capital: boolean
  particle: boolean
  initial: boolean
}

const WORD = /\p{L}[\p{L}'’-]*/gu

function sentenceInitial(text: string, start: number): boolean {
  // A narration tag ("[pause]") ends no sentence and starts none: look past it.
  const before = text
    .slice(0, start)
    .replace(/(?:[\s"'‘’“”([]|\[[^\]]*\])+$/u, '')
  if (before === '') return true
  if (!/[.!?:;]$/.test(before)) return false
  // "Dr. Kleck": a title's stop is no sentence end.
  const title = /(?:^|[^\p{L}])(\p{L}+)\.$/u.exec(before)?.[1]
  return !(title !== undefined && /^\p{Lu}/u.test(title) && TITLE_WORDS.has(title.toLowerCase()))
}

function readWords(text: string): Word[] {
  const words: Word[] = []
  for (const m of text.matchAll(WORD)) {
    let w = m[0].replace(/['’-]+$/, '')
    w = w.replace(/['’]s$/i, '')
    if (w.length === 0) continue
    const start = m.index
    words.push({
      text: w,
      start,
      end: start + w.length,
      capital: /^\p{Lu}/u.test(w),
      particle: NAME_PARTICLES.has(w),
      initial: sentenceInitial(text, start),
    })
  }
  return words
}

/** Candidate names with their positions in the text. */
export function personNameSpans(text: string): NameSpan[] {
  const words = readWords(text)
  const spans: NameSpan[] = []
  let run: Word[] = []
  const flush = () => {
    while (run.length > 0 && run[run.length - 1]!.particle) run.pop()
    // A lone capitalised word opening a sentence is never a candidate.
    const lone = run.length === 1 && run[0]!.initial
    if (run.length > 0 && !lone && run.some((w) => w.capital)) {
      spans.push({
        tokens: run.map((w) => w.text),
        start: run[0]!.start,
        end: run[run.length - 1]!.end,
        starts: run.map((w) => w.start),
      })
    }
    run = []
  }
  let prev: Word | null = null
  for (const w of words) {
    const lower = w.text.toLowerCase()
    const title = w.capital && TITLE_WORDS.has(lower) && !isInitialism(w.text)
    const usable =
      w.particle || (w.capital && w.text.length >= 2 && !DATE_WORDS.has(lower) && !title)
    const joined = prev !== null && /^\s+$/.test(text.slice(prev.end, w.start))
    if (!usable) {
      flush()
    } else {
      if (!joined) flush()
      // A common word opening a sentence is not part of a name.
      if (w.initial && w.capital && SENTENCE_START_WORDS.has(lower)) {
        flush()
      } else {
        run.push(w)
      }
    }
    prev = w
  }
  flush()
  return spans
}

/** Candidate names as token lists. */
export function personNames(text: string): string[][] {
  return personNameSpans(text).map((s) => s.tokens)
}
