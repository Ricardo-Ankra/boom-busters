/**
 * A sentence as phrases, for the fast opening (a slot may start at a phrase
 * boundary inside a sentence there). A break falls after a word ending in a
 * comma, semicolon or colon, after a spaced hyphen, and before and, but,
 * because, so or when. Every word lands in exactly one phrase, in order, so
 * the phrases joined by a space give the sentence back.
 */
const BREAK_BEFORE = new Set(['and', 'but', 'because', 'so', 'when'])

export function splitPhrases(sentence: string): string[] {
  const words = sentence.split(/\s+/).filter(Boolean)
  const phrases: string[][] = []
  let current: string[] = []
  for (const word of words) {
    if (current.length > 0 && BREAK_BEFORE.has(word.toLowerCase())) {
      phrases.push(current)
      current = []
    }
    current.push(word)
    if (/[,;:]$/.test(word) || word === '-') {
      phrases.push(current)
      current = []
    }
  }
  if (current.length > 0) phrases.push(current)
  return phrases.map((phrase) => phrase.join(' '))
}
