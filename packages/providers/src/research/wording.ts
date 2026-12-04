import {
  INSTITUTION_WORDS,
  isCompound,
  isInitialism,
  personNameSpans,
  plausibleGivenName,
} from '@boom-busters/schemas'
import { blankTranscriptMarkers, foldText, type Folded } from './fold'

export type WordingResult = {
  text: string
  changes: { from: string; to: string }[]
  unverified: string | null
}

/** A source as the check reads it: folded for names, and the numbers it prints. */
export interface WordingSource {
  folded: Folded
  numbers: ReadonlySet<string>
}

/**
 * A number with its digit grouping ("2,000", "2 000", "1,200,000,000"), or a
 * plain run of digits with an optional decimal part ("2000", "1.9"). Texts are
 * NFKC-normalised first, which turns a no-break or thin space into a plain one.
 */
const FIGURE = String.raw`\d{1,3}(?:[, ]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`

/**
 * A figure in a claim: not inside a word made of letters and digits ("H1N1",
 * "COVID19", "B12", "3rd"), with an optional decade "s" ("1990s") or unit
 * suffix ("€1.9bn", "$2m", "300k"). The suffix is matched so the figure is
 * checked whole: without it "1.9bn" would fall back to "1", and "$2m" would
 * not be checked at all. Nor may the figure stop in front of a decimal part.
 */
const CLAIM_FIGURE = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])(${FIGURE})(?:[sS]|[bBmMtT][nN]|[tT][rR]|[mMkKbB])?(?![\p{L}\p{N}]|[.,]\p{N})`,
  'gu',
)

/** A figure on a page: a currency or unit may be glued to it ("€1.9bn", "$2m", "1990s"). */
const PAGE_FIGURE = new RegExp(String.raw`(?<![\p{N}]|\p{N}[.,])(${FIGURE})`, 'gu')

/** A plain run of digits on a page, so "12 345" also prints 12 and 345. */
const PAGE_DIGITS = /(?<![\p{N}]|\p{N}[.,])\d+(?:\.\d+)?/gu

/** A year range written with a two-digit end: "2018-19", "2018–19", "2018/19". */
const YEAR_RANGE = /(?<!\p{N})(1[5-9]\d\d|20\d\d)\s*[-‐‑‒–—/]\s*(\d\d)(?!\p{N})/gu

/** A figure as compared: its digit grouping removed. */
function canonical(figure: string): string {
  return figure.replace(/[, ]/g, '')
}

function numbersIn(text: string): Set<string> {
  const numbers = new Set<string>()
  const flat = text.normalize('NFKC')
  for (const m of flat.matchAll(PAGE_FIGURE)) numbers.add(canonical(m[1]!))
  for (const m of flat.matchAll(PAGE_DIGITS)) numbers.add(m[0])
  for (const m of flat.matchAll(YEAR_RANGE)) {
    const start = Number(m[1])
    let end = Math.floor(start / 100) * 100 + Number(m[2])
    if (end < start) end += 100
    numbers.add(String(end))
  }
  return numbers
}

/** A page's text as the wording check reads it, folded once. */
export function wordingSource(text: string): WordingSource {
  const blanked = blankTranscriptMarkers(text)
  return { folded: foldText(blanked), numbers: numbersIn(blanked) }
}

// Padded so a token must sit between fold boundaries: "5" is not in "2015".
// Accents are stripped on both sides: "Sören" matches "Soren".
function plain(text: string): string {
  return foldText(text.normalize('NFD').replace(/\p{M}/gu, '')).folded
}

function haystacks(sources: readonly WordingSource[]): string[] {
  return sources.map((s) => ` ${s.folded.folded.normalize('NFD').replace(/\p{M}/gu, '')} `)
}

const isInstitution = (token: string) => INSTITUTION_WORDS.has(token.toLowerCase())

/**
 * Every name, number and year in `text` must appear in at least one source.
 * A given name no source prints is dropped (the surname stays, and so does
 * any title or descriptor in front of it); anything else missing is reported
 * and the text is left as it was.
 *
 * Not names: institution words, an all-caps word of two to five letters (it
 * matches "U.S." for "US", and one no page prints is let pass: "CEO" is often
 * spelt out), and the lower-case parts of a hyphenated word ("US-based" is
 * judged by "US", "Harvard-trained" by "Harvard").
 */
export function checkWording(text: string, sources: readonly WordingSource[]): WordingResult {
  const stacks = haystacks(sources)
  const has = (written: string): boolean => {
    const needle = plain(written)
    return needle.length > 0 && stacks.some((h) => h.includes(` ${needle} `))
  }
  /** The capitalised part of a token no source prints, or null when they all are. */
  const missing = (token: string): string | null => {
    if (isInitialism(token)) return null
    if (isCompound(token)) {
      const parts = token.split('-').filter((part) => /^\p{Lu}/u.test(part))
      return parts.map(missing).find((part) => part !== null) ?? null
    }
    return has(token) ? null : token
  }
  const printed = (token: string) => missing(token) === null

  const edits: { start: number; end: number; to: string; from: string }[] = []
  for (const span of personNameSpans(text)) {
    let last = span.tokens.length - 1
    while (last >= 0 && (isInstitution(span.tokens[last]!) || isInitialism(span.tokens[last]!))) {
      last--
    }
    if (last < 0) continue
    const absent = missing(span.tokens[last]!)
    if (absent !== null) {
      return { text, changes: [], unverified: `"${absent}" is not in any source` }
    }
    // Only a plausible given name directly before the surname goes; what stands
    // in front of it (a title, a descriptor) stays as written.
    let k = last
    while (k > 0 && !printed(span.tokens[k - 1]!) && plausibleGivenName(span.tokens[k - 1]!)) k--
    if (k === last) continue
    edits.push({
      start: span.start,
      end: span.end,
      from: text.slice(span.start, span.end),
      to: text.slice(span.start, span.starts[k]) + text.slice(span.starts[last], span.end),
    })
  }

  for (const m of text.normalize('NFKC').matchAll(CLAIM_FIGURE)) {
    const figure = m[1]!
    const found = (n: string) => sources.some((s) => s.numbers.has(n))
    // "2 000" or "2019 100": the grouped figure, or each of its parts.
    const ok = found(canonical(figure)) || (/\s/.test(figure) && figure.split(/\s/).every(found))
    if (!ok) {
      return { text, changes: [], unverified: `"${figure}" is not in any source` }
    }
  }

  let out = text
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.to + out.slice(e.end)
  }
  return {
    text: out,
    changes: edits.map((e) => ({ from: e.from, to: e.to })),
    unverified: null,
  }
}
