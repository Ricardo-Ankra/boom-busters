import { anchoredTimes, type TimedParagraph } from './shot-list'
import { narrationGaps } from './timing-findings'

/**
 * Which chapters a re-plan leaves on their old shots (2026-12-17).
 *
 * The shot list drops a malformed slot and keeps the rest of its chapter, so a
 * re-plan can come back with whole paragraphs no shot covers: the embarrassing-
 * moments film lost every still of chapter 2 that way, and Re-plan shot list
 * saved the two shots that were left over a board that had covered it. A
 * chapter whose new plan leaves more narration uncovered than its old plan
 * did keeps its old shots instead; every other chapter takes the new plan.
 * A pure module: the caller reads the stored rows and writes the result.
 */

export interface KeptChapter {
  chapterId: string
  /** Narration the new plan left with no shot, in ms. */
  newGapMs: number
  /** Narration the old plan left with no shot, in ms. */
  oldGapMs: number
}

const coversTextOf = (brief: unknown): string | null => {
  const text = (brief as { coversText?: unknown } | null)?.coversText
  return typeof text === 'string' ? text : null
}

function gapMsByChapter(
  slots: readonly { chapterId: string; startMs: number; durationMs: number }[],
  paragraphs: readonly TimedParagraph[],
): Map<string, number> {
  const totals = new Map<string, number>()
  for (const gap of narrationGaps(slots, paragraphs)) {
    totals.set(gap.chapterId, (totals.get(gap.chapterId) ?? 0) + gap.endMs - gap.startMs)
  }
  return totals
}

export function chaptersKeepingOldShots(input: {
  /** The new plan's rows, anchored as `plannedToRows` returns them. */
  planned: readonly { chapterId: string; startMs: number; durationMs: number }[]
  /** The board's rows as stored; anchored here on the words they quote. */
  stored: readonly { chapterId: string; startMs: number; durationMs: number; brief: unknown }[]
  paragraphs: readonly TimedParagraph[]
}): KeptChapter[] {
  const storedTimes = anchoredTimes(
    input.stored.map((row) => ({
      startMs: row.startMs,
      durationMs: row.durationMs,
      coversText: coversTextOf(row.brief),
    })),
    input.paragraphs,
  )
  const newGaps = gapMsByChapter(input.planned, input.paragraphs)
  const oldGaps = gapMsByChapter(
    input.stored.map((row, at) => ({ chapterId: row.chapterId, ...storedTimes[at]! })),
    input.paragraphs,
  )
  const chapterIds = [...new Set(input.paragraphs.map((paragraph) => paragraph.chapterId))]
  return chapterIds.flatMap((chapterId) => {
    const newGapMs = newGaps.get(chapterId) ?? 0
    const oldGapMs = oldGaps.get(chapterId) ?? 0
    return newGapMs > oldGapMs ? [{ chapterId, newGapMs, oldGapMs }] : []
  })
}
