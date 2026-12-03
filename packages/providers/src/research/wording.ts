import { personNameSpans, plausibleGivenName, INSTITUTION_WORDS } from '@boom-busters/schemas'
import { foldText, type Folded } from './fold'

export type WordingResult = {
  text: string
  changes: { from: string; to: string }[]
  unverified: string | null
}

// A number, with an optional decade "s", not glued to letters ("3rd" is skipped).
const NUMBER = /(\d[\d,.]*\d|\d)s?(?![\p{L}\p{N}])/gu

// Padded so a token must sit between fold boundaries: "5" is not in "2015".
// Accents are stripped on both sides: "Sören" matches "Soren".
function plain(text: string): string {
  return foldText(text.normalize('NFD').replace(/\p{M}/gu, '')).folded
}

function haystacks(sources: readonly Folded[]): string[] {
  return sources.map((s) => ` ${s.folded.normalize('NFD').replace(/\p{M}/gu, '')} `)
}

/**
 * Every name, number and year in `text` must appear in at least one source.
 * A given name no source prints is dropped (the surname stays); anything else
 * missing is reported and the text is left as it was.
 */
export function checkWording(text: string, sources: readonly Folded[]): WordingResult {
  const stacks = haystacks(sources)
  const has = (written: string): boolean => {
    const needle = plain(written)
    return needle.length > 0 && stacks.some((h) => h.includes(` ${needle} `))
  }

  const edits: { start: number; end: number; to: string; from: string }[] = []
  for (const span of personNameSpans(text)) {
    const isInstitution = (t: string) => INSTITUTION_WORDS.has(t.toLowerCase())
    let last = span.tokens.length - 1
    while (last >= 0 && isInstitution(span.tokens[last]!)) last--
    if (last < 0) continue
    if (!has(span.tokens[last]!)) {
      return { text, changes: [], unverified: `"${span.tokens[last]}" is not in any source` }
    }
    // Only a plausible given name directly before the surname goes.
    let k = last
    while (k > 0 && !has(span.tokens[k - 1]!) && plausibleGivenName(span.tokens[k - 1]!)) k--
    if (k === last) continue
    const stray = span.tokens.slice(0, k).some((t) => !isInstitution(t) && !has(t))
    if (stray) continue
    edits.push({
      start: span.start,
      end: span.end,
      from: text.slice(span.start, span.end),
      to: text.slice(span.start, span.starts[k]) + text.slice(span.starts[last], span.end),
    })
  }

  for (const m of text.matchAll(NUMBER)) {
    const figure = m[1]!
    if (!has(figure)) {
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
