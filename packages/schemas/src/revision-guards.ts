// Pure guards on a review revision (spec 2.4): a revision may cut, soften or
// correct a name to how the source prints it, but never add a fact. These are
// guards, not the wording check. A false "added" only refuses a revision, and a
// refused revision keeps the chapter as it was, so they err toward refusing.
import { personNames } from './names'

/** Lower case and strip accents, so "José" and "JOSE" compare equal. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** A whole-token digit run: a decimal or thousands-grouped number is one token. A year is a digit run. */
const DIGIT_RUN = /\d+(?:[.,]\d+)*/g

function digitRuns(text: string): string[] {
  return (text.match(DIGIT_RUN) ?? []).map((run) => run.replace(/,/g, ''))
}

/** Text between straight or curly double quotes, quote marks included. */
const QUOTED_SPAN = /"[^"]*"|“[^”]*”/g

function quotedSpans(text: string): string[] {
  return text.match(QUOTED_SPAN) ?? []
}

function quoteInner(span: string): string {
  return fold(span.slice(1, -1))
}

/**
 * Names, digit runs and quoted spans in `after` that appear in neither
 * `before` nor any `allowed` text (the claims' own words and quotes).
 *
 * A name is added when one of its tokens is a token of no name in the sources,
 * so "Albert Modigliani" shortened to "Modigliani" adds nothing. A quoted span
 * is added unless its words appear anywhere in the sources.
 */
export function addedFacts(before: string, after: string, allowed: readonly string[]): string[] {
  const sources = [before, ...allowed]
  const added: string[] = []

  const knownNameTokens = new Set<string>()
  for (const source of sources) {
    for (const name of personNames(source)) {
      for (const token of name) knownNameTokens.add(fold(token))
    }
  }
  for (const name of personNames(after)) {
    if (name.some((token) => !knownNameTokens.has(fold(token)))) added.push(name.join(' '))
  }

  const knownDigits = new Set(sources.flatMap(digitRuns))
  for (const run of digitRuns(after)) {
    if (!knownDigits.has(run)) added.push(run)
  }

  const haystack = sources.map(fold).join('\n')
  for (const span of quotedSpans(after)) {
    if (!haystack.includes(quoteInner(span))) added.push(span)
  }

  return [...new Set(added)]
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

/** The share of the chapter's words a revision may lose or gain. */
export const REVISION_LENGTH_MIN = 0.7
export const REVISION_LENGTH_MAX = 1.3

/** Why a revision must be refused, or null when it may replace the chapter. */
export function revisionRefusal(
  before: string,
  after: string,
  allowed: readonly string[],
  /**
   * What "much shorter" is measured against, when that is less than the whole
   * chapter: an opening chapter its fixed line closes may be cut back to its
   * question (decision 520). "Much longer" is still against `before`.
   */
  shortestFrom?: string,
): string | null {
  const was = wordCount(before)
  if (was > 0) {
    const now = wordCount(after)
    const least = shortestFrom === undefined ? was : Math.min(was, wordCount(shortestFrom))
    if (now < least * REVISION_LENGTH_MIN)
      return 'the revision came back much shorter than the chapter'
    if (now / was > REVISION_LENGTH_MAX)
      return 'the revision came back much longer than the chapter'
  }
  const added = addedFacts(before, after, allowed)
  if (added.length > 0) return `the revision added ${added[0]}`
  return null
}
