import {
  INSTITUTION_WORDS,
  isInitialism,
  personNameSpans,
  plausibleGivenName,
} from '@boom-busters/schemas'
import { blankTranscriptMarkers, foldText, type Folded } from './fold'

export type WordingResult = {
  text: string
  changes: { from: string; to: string }[]
}

/** A source as the check reads it: its text with accents stripped, and folded. */
export interface WordingSource {
  /** The text with transcript markers blanked and accents stripped, stops kept. */
  plain: string
  folded: Folded
}

const stripMarks = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '')

/** A page's text as the wording check reads it, prepared once. */
export function wordingSource(text: string): WordingSource {
  const blanked = blankTranscriptMarkers(text)
  return { plain: stripMarks(blanked), folded: foldText(blanked) }
}

// Padded so a token must sit between fold boundaries: "Al" is not in "Albert".
function plain(text: string): string {
  return foldText(stripMarks(text)).folded
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Initials: capital letters each with its full stop ("A.", "A. B.", "A.B."). */
const INITIALS = String.raw`\p{Lu}\.(?:\s?\p{Lu}\.)*`

/**
 * Whether a source prints `surname` in citation form with initials:
 * "Modigliani, A.", "Modigliani, A. B.", "A. Modigliani", "A. B. Modigliani".
 */
function citedWithInitials(surname: string, sources: readonly WordingSource[]): boolean {
  const name = escape(stripMarks(surname))
  const form = new RegExp(
    String.raw`(?<![\p{L}\p{N}])${name},\s*${INITIALS}|(?<![\p{L}\p{N}.])${INITIALS}\s*${name}(?![\p{L}\p{N}])`,
    'u',
  )
  return sources.some((s) => form.test(s.plain))
}

const skippable = (token: string) =>
  INSTITUTION_WORDS.has(token.toLowerCase()) || isInitialism(token)

/**
 * The one change the code makes to a claim's wording (owner decision
 * 2026-12-04): a given name in front of a surname is dropped only when a source
 * prints that surname in citation form with initials ("Modigliani, A.") and
 * prints the given name nowhere: "Albert Modigliani" from "Modigliani, A.
 * (1968)" is a first name the model invented. Anything in front of the given
 * name (a title, a descriptor) stays. Nothing else is changed, and nothing makes
 * a claim unverified: a production back-test found the earlier name and number
 * check wrongly blocked 68 of 531 real claims, on dates read from a page's
 * address, names a data file never prints, foreign number separators and
 * translated names. The support check judges those, with each page's title,
 * date and address in front of it.
 */
export function checkWording(text: string, sources: readonly WordingSource[]): WordingResult {
  const stacks = sources.map((s) => ` ${stripMarks(s.folded.folded)} `)
  const printed = (token: string): boolean => {
    const needle = plain(token)
    return needle.length > 0 && stacks.some((h) => h.includes(` ${needle} `))
  }

  const edits: { start: number; end: number; to: string; from: string }[] = []
  for (const span of personNameSpans(text)) {
    let last = span.tokens.length - 1
    while (last >= 0 && skippable(span.tokens[last]!)) last--
    if (last < 1 || !citedWithInitials(span.tokens[last]!, sources)) continue
    // Only a plausible given name directly before the surname goes.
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

  let out = text
  for (const e of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, e.start) + e.to + out.slice(e.end)
  }
  return { text: out, changes: edits.map((e) => ({ from: e.from, to: e.to })) }
}
