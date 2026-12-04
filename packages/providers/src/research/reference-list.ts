/**
 * Recognises a page that is mostly a bibliography ("Surname, X. (1968). Title.
 * Journal, 31, 313-326."). Such a page can only support "X published Y in year
 * Z", never an interpretation of the work.
 */

/**
 * A citation start at a line start or after a gap of spaces. The lookbehind
 * keeps the gap from matching at every offset inside one long whitespace run,
 * which would make the scan quadratic. Given names are initials ("Modigliani,
 * A. (1968)") or one or two full names ("Modigliani, Andre (1968)").
 */
const CITATION_START =
  /(?:^|\n|(?<![ \t])[ \t]{2,})[A-Z][\p{L}'-]+, (?:(?:[A-Z]\.\s?){1,3}|[A-Z][\p{L}'-]+(?: [A-Z][\p{L}'-]+)?)[^\n]{0,200}?\((?:19|20)\d{2}[a-z]?\)/gu

/** Citation starts per 1,000 characters. A reference page runs near 8; an article with a few inline cites runs under 1. */
export const REFERENCE_LIST_MIN_DENSITY = 3

/** A short page with two or three entries is not a list, however dense. */
export const REFERENCE_LIST_MIN_ENTRIES = 5

export function looksLikeReferenceList(text: string): boolean {
  if (!text) return false
  const count = text.match(CITATION_START)?.length ?? 0
  if (count < REFERENCE_LIST_MIN_ENTRIES) return false
  return (count / text.length) * 1000 >= REFERENCE_LIST_MIN_DENSITY
}
