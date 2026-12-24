/**
 * Whether a tag is about what a Short says (decision 563). A Short's tag list
 * mixes its own words with the whole film's search phrases; the Publish screen
 * marks the first kind, and "Write a search description" puts them first.
 *
 * A tag is named in the Short when every word of it that carries meaning is
 * spoken there: small joining words are ignored, case and accents are not
 * counted, and a plural matches its singular. "wirecard scandal" is named in
 * "The Wirecard scandal broke in June"; "wirecard documentary" is not.
 */

const JOINING_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'by',
  'for',
  'from',
  'how',
  'in',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'the',
  'to',
  'vs',
  'was',
  'what',
  'who',
  'why',
  'with',
])

/** Lower-case words and numbers, accents dropped; a lone letter ("s" of "Wirecard's") is not a word. */
function words(text: string): string[] {
  const found =
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .match(/[a-z0-9]+/g) ?? []
  return found.filter((word) => word.length > 1 || /\d/.test(word))
}

/** "collapses" and "collapse" are one word, as are "companies" and "company"; "glass" keeps its s. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
}

/** The spoken words of a text, ready for `tagNamedIn`; build it once for many tags. */
export function spokenWordSet(text: string): ReadonlySet<string> {
  return new Set(words(text).map(stem))
}

/** True when every meaningful word of `tag` is in `spoken`. A tag of joining words alone is never named. */
export function tagNamedIn(tag: string, spoken: ReadonlySet<string>): boolean {
  const needed = words(tag)
    .filter((word) => !JOINING_WORDS.has(word))
    .map(stem)
  return needed.length > 0 && needed.every((word) => spoken.has(word))
}
