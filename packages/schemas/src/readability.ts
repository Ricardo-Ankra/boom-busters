import { readingTarget } from './reading-levels'
import type { ReadingLevel } from './reading-levels'
import { splitSentences, stripNarrationMarkup } from './script'

// How hard a script is to follow, measured (decision 498). A format can set a
// reading level (`reading-levels.ts`); the writer is told it, and every chapter
// is scored with the Flesch formulas, so a chapter that misses it is sent back
// to be simplified and flagged in the gutter. Off is every format's default.

/**
 * Syllables in one word, by the usual vowel-group rule with a silent final
 * "e", "es" and "ed". An estimate, as every Flesch tool's is: close enough to
 * rank chapters and catch a hard one, never a phonetic count.
 */
export function syllableCount(word: string): number {
  let w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (w === '') return 0
  if (w.length <= 3) return 1
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '')
  return Math.max(1, w.match(/[aeiouy]{1,2}/g)?.length ?? 0)
}

/** The spoken words of a passage, markup removed, each a run of letters or digits. */
function wordsOf(text: string): string[] {
  return stripNarrationMarkup(text).match(/[A-Za-z0-9][A-Za-z0-9'’.-]*/g) ?? []
}

/** Syllables in a passage's words; a figure counts two, as the narrator says it in words. */
function syllablesOf(words: readonly string[]): number {
  return words.reduce((n, word) => n + (/^[0-9]/.test(word) ? 2 : syllableCount(word)), 0)
}

export interface Readability {
  /** Flesch Reading Ease: higher is easier; 70 to 80 reads at about 6th to 7th grade. */
  ease: number
  /** Flesch-Kincaid grade level. */
  grade: number
  words: number
  sentences: number
}

/** The Flesch scores of a passage, to one decimal; an empty passage scores 100 and grade 0. */
export function readability(text: string): Readability {
  const spoken = stripNarrationMarkup(text)
  const sentences = splitSentences(spoken).filter((s) => wordsOf(s).length > 0)
  const words = wordsOf(spoken)
  if (words.length === 0 || sentences.length === 0) {
    return { ease: 100, grade: 0, words: 0, sentences: 0 }
  }
  const perSentence = words.length / sentences.length
  const perWord = syllablesOf(words) / words.length
  const round = (n: number) => Math.round(n * 10) / 10
  return {
    ease: round(206.835 - 1.015 * perSentence - 84.6 * perWord),
    grade: round(0.39 * perSentence + 11.8 * perWord - 15.59),
    words: words.length,
    sentences: sentences.length,
  }
}

/** A sentence's spoken word count, markup removed. */
export function spokenWords(sentence: string): number {
  return wordsOf(sentence).length
}

/**
 * The hardest sentences as notes for the craft revision, beside the script
 * editor's own: the same shape, so the existing revise step simplifies them.
 * The problems are fixed sentences, so the strip groups them into one line.
 */
export function readingFindings(
  contentMd: string,
  level: ReadingLevel | undefined,
): { sentence: string; problem: string; fix: string }[] {
  const target = readingTarget(level)
  if (!target) return []
  return hardestSentences(contentMd, level).map(({ sentence, words }) => ({
    sentence,
    problem:
      words > target.sentenceCap
        ? `Too long for ${target.grade} reading: over ${target.sentenceCap} words.`
        : `Too hard for ${target.grade} reading: the chapter scores under Flesch ${target.easeMin}.`,
    // Decision 557: "split it into short sentences" clipped whole chapters into lists.
    fix: 'Split it in two at its natural joint, in everyday words. Keep a fact with its reason and a cause with its effect. Keep every fact, name and figure.',
  }))
}

/** The most sentences one revision is asked to simplify. */
export const READING_FINDINGS_MAX = 5

/**
 * The sentences a chapter should simplify, longest first: every sentence over
 * the level's cap, always, because short sentences around a long one keep the
 * chapter's average looking easy while the long one loses the listener; and,
 * when the chapter as a whole reads harder than its band, the longest others
 * over the target's average too. Empty when nothing needs it or the format
 * sets no level. Each is a sentence exactly as `splitSentences` returns it from
 * the chapter, so the revision and the gutter can find it.
 */
export function hardestSentences(
  contentMd: string,
  level: ReadingLevel | undefined,
): { sentence: string; words: number }[] {
  const target = readingTarget(level)
  if (!target) return []
  const sized = splitSentences(contentMd)
    .map((sentence) => ({ sentence, words: spokenWords(sentence) }))
    .sort((a, b) => b.words - a.words)
  const tooHard = readability(contentMd).ease < target.easeMin
  return sized
    .filter((s) => s.words > target.sentenceCap || (tooHard && s.words > target.averageWords[1]))
    .slice(0, READING_FINDINGS_MAX)
}
