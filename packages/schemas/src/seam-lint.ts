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

/** The first letter or digit a viewer would hear, past tags, quotes and markdown marks. */
function firstSpokenChar(contentMd: string): string | undefined {
  return stripNarrationMarkup(contentMd).match(/[\p{L}\p{N}]/u)?.[0]
}

function startsLowerCase(char: string): boolean {
  return char !== char.toUpperCase() && char === char.toLowerCase()
}

export function seamLint(
  chapters: readonly SeamChapter[],
  options: { openingAsksQuestion: boolean },
): SeamFinding[] {
  const findings: SeamFinding[] = []
  const openingIndex = chapters.reduce((low, c) => Math.min(low, c.index), Infinity)
  const finalIndex = chapters.reduce((high, c) => Math.max(high, c.index), -Infinity)

  for (const chapter of chapters) {
    const sentences = splitSentences(chapter.contentMd).filter(
      (s) => stripNarrationMarkup(s) !== '',
    )
    if (sentences.length === 0) continue
    const isFinal = chapter.index === finalIndex
    const isOpening = chapter.index === openingIndex

    const first = firstSpokenChar(chapter.contentMd)
    if (first !== undefined && startsLowerCase(first)) {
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
      const phrase = SEAM_ANNOUNCE_PHRASES.find((p) => lowered.includes(p))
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
