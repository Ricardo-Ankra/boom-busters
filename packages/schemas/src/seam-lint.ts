import { splitSentences, stripNarrationMarkup } from './script'
import type { GutterWarning } from './script'

/**
 * The seam check: how each chapter starts and how it hands off to the next.
 *
 * A chapter is narrated in order, so the join between two chapters is where a
 * viewer notices a chapter that begins mid-sentence, one that ends on a
 * question the next does not answer, or one that announces what is coming.
 * Pure code, advisory only (the `seam` kind's default severity).
 */

/** Phrases that announce a later part of the film; the house style forbids them. */
export const SEAM_ANNOUNCE_PHRASES: readonly string[] = [
  'comes later',
  'more on that',
  "we'll get to",
  'we will get to',
  'more on this soon',
]

export interface SeamChapter {
  index: number
  contentMd: string
}

export interface SeamFinding {
  chapterIndex: number
  warning: GutterWarning
}

function seam(sentence: string, message: string): GutterWarning {
  return { kind: 'seam', sentence, message }
}

/** Marks that cannot open a sentence: a closing mark, an ellipsis or a dash. */
const MID_SENTENCE_LEAD = /^(?:[,;:)\]}]|\.\.\.|…|[-—–])/

/** Quotes, opening brackets and markdown marks a sentence may open with. */
const OPENING_MARKS = /^[\s"'“‘([{*_#>]+/

/**
 * True when the chapter, as spoken, starts mid-sentence: on a mark that cannot
 * open a sentence, or on a lower-case word. A word with a capital after its
 * first letter ("eBay", "iPhone") is a name. A lower-case name such as "ueno
 * bank" is still flagged: a known limit.
 */
function startsMidSentence(contentMd: string): boolean {
  const spoken = stripNarrationMarkup(contentMd).trimStart()
  if (MID_SENTENCE_LEAD.test(spoken)) return true
  const word = spoken.replace(OPENING_MARKS, '').match(/^[\p{L}\p{N}]+/u)?.[0]
  if (word === undefined) return false
  const first = word[0]!
  if (first === first.toUpperCase() || first !== first.toLowerCase()) return false
  return word.slice(1) === word.slice(1).toLowerCase()
}

/**
 * Lint how chapters start and hand off. Options: `openingAsksQuestion` lets the
 * opening chapter end on a question; `openingIndex` and `finalIndex` name the
 * script's first and last chapter by their `index`, so a recheck of a subset of
 * chapters judges each one by its place in the whole script, not in the subset.
 */
export function seamLint(
  chapters: readonly SeamChapter[],
  options: { openingAsksQuestion: boolean; openingIndex: number; finalIndex: number },
): SeamFinding[] {
  const findings: SeamFinding[] = []
  const { openingIndex, finalIndex } = options

  for (const chapter of chapters) {
    const sentences = splitSentences(chapter.contentMd).filter(
      (s) => stripNarrationMarkup(s) !== '',
    )
    if (sentences.length === 0) continue
    const isFinal = chapter.index === finalIndex
    const isOpening = chapter.index === openingIndex

    if (startsMidSentence(chapter.contentMd)) {
      findings.push({
        chapterIndex: chapter.index,
        warning: seam(
          sentences[0]!,
          'This chapter starts mid-sentence. Open on a full sentence that stands on its own.',
        ),
      })
    }

    if (isFinal) continue

    const last = sentences[sentences.length - 1]!
    if (stripNarrationMarkup(last).endsWith('?') && !(isOpening && options.openingAsksQuestion)) {
      findings.push({
        chapterIndex: chapter.index,
        warning: seam(
          last,
          'This chapter ends on a question the next chapter has to pick up. End on a statement.',
        ),
      })
    }

    for (const sentence of sentences) {
      const lowered = stripNarrationMarkup(sentence).replace(/[’‘]/g, "'").toLowerCase()
      const phrase = SEAM_ANNOUNCE_PHRASES.find((p) => new RegExp(`\\b${p}\\b`).test(lowered))
      if (phrase) {
        findings.push({
          chapterIndex: chapter.index,
          warning: seam(
            sentence,
            `This announces a later part ("${phrase}"). Say it where it belongs, or cut it.`,
          ),
        })
      }
    }
  }

  return findings
}
