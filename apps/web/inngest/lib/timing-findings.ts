import { MIN_SHOT_SECONDS, minShotSecondsAt } from '@boom-busters/schemas'
import type { OpeningPace } from '@boom-busters/schemas'
import { anchorWordRanges } from '@boom-busters/timeline'
import type { TimedParagraph } from './shot-list'

/**
 * Timing checks on a planned shot list once narration is timed (the stretch
 * re-plan design, 3.1 and 3.2). A pure module: it reads anchored slots and the
 * timed paragraphs, and says which shots are on screen too briefly or quote a
 * sentence the next shot also quotes. The repair that acts on a finding lives
 * elsewhere; this only names the stretch of shots a repair would re-plan.
 */

export interface TimingSlot {
  chapterId: string
  type: string
  /** Anchored, as `anchoredTimes` returns them. */
  startMs: number
  durationMs: number
  coversText: string | null
}

export type TimingFindingKind = 'too-short' | 'shared-sentence'

export interface TimingFinding {
  kind: TimingFindingKind
  chapterId: string
  /** Input indexes the note is about: one for too-short, two for shared-sentence. */
  slotIndexes: number[]
  /** Input indexes a repair re-plans: contiguous, one chapter, ascending. */
  stretch: number[]
  message: string
}

/** What the viewer sees, as the note names it. */
const TYPE_WORDS: Record<string, string> = {
  headline: 'news headline',
  social: 'Post on X',
  chart: 'chart',
  map: 'map',
  stock: 'stock shot',
  archival: 'real footage shot',
  still: 'AI image',
  graphic: 'graphic',
  hero: 'hero shot',
}

/** The paragraph of the shot's own chapter whose span holds its start. */
function homeParagraph(
  slot: TimingSlot,
  paragraphs: readonly TimedParagraph[],
): TimedParagraph | undefined {
  return paragraphs.find(
    (paragraph) =>
      paragraph.chapterId === slot.chapterId &&
      slot.startMs >= paragraph.startMs &&
      slot.startMs < paragraph.startMs + paragraph.durationMs,
  )
}

/**
 * Slots in screen order (chapter, then index). `shotHold` is the format's
 * multiplier on the minimums; `opening` is the format's fast-opening pace, so a
 * still that starts inside the window only needs the opening minimum.
 */
export function timingFindings(
  slots: readonly TimingSlot[],
  paragraphs: readonly TimedParagraph[],
  shotHold = 1,
  opening: OpeningPace | null = null,
): TimingFinding[] {
  const homes = slots.map((slot) => homeParagraph(slot, paragraphs))
  const sameHome = (a: number, b: number): boolean => {
    const left = homes[a]
    const right = homes[b]
    return left !== undefined && left === right && slots[a]!.chapterId === slots[b]!.chapterId
  }

  const ranges = anchorWordRanges(
    slots.map((slot) => ({
      startMs: slot.startMs,
      durationMs: slot.durationMs,
      ...(slot.coversText ? { coversText: slot.coversText } : {}),
    })),
    paragraphs.flatMap((paragraph) => paragraph.words),
    paragraphs.map((paragraph) => ({
      startMs: paragraph.startMs,
      endMs: paragraph.startMs + paragraph.durationMs,
    })),
  )

  const found: TimingFinding[] = []
  for (const [index, slot] of slots.entries()) {
    const type = slot.type as keyof typeof MIN_SHOT_SECONDS
    const minimum =
      type in MIN_SHOT_SECONDS ? minShotSecondsAt(type, shotHold, slot.startMs, opening) : undefined
    if (minimum !== undefined && slot.durationMs < minimum * 1000) {
      const home = homes[index]
      const startingHere = home ? slots.filter((_, other) => homes[other] === home).length : 0
      // A paragraph shorter than the minimum cannot give its only shot more.
      const unavoidable =
        home !== undefined && startingHere === 1 && home.durationMs < minimum * 1000
      if (!unavoidable) {
        const stretch =
          index + 1 < slots.length && sameHome(index, index + 1)
            ? [index, index + 1]
            : index > 0 && sameHome(index - 1, index)
              ? [index - 1, index]
              : [index]
        found.push({
          kind: 'too-short',
          chapterId: slot.chapterId,
          slotIndexes: [index],
          stretch,
          message: `this ${TYPE_WORDS[slot.type] ?? slot.type} is on screen for ${(slot.durationMs / 1000).toFixed(1)} s; it needs at least ${minimum} s`,
        })
      }
    }

    const next = slots[index + 1]
    const here = ranges[index]
    const there = ranges[index + 1]
    if (next && next.chapterId === slot.chapterId && here && there && here.last >= there.first) {
      const quoted = (next.coversText ?? '').split(/\s+/).filter(Boolean).slice(0, 6).join(' ')
      // Photograph boards keep the sentence wording; only the opening window's cuts, which
      // land on phrases, say phrase.
      const unit = opening && slot.startMs < opening.windowMs ? 'phrase' : 'sentence'
      found.push({
        kind: 'shared-sentence',
        chapterId: slot.chapterId,
        slotIndexes: [index, index + 1],
        stretch: [index, index + 1],
        message: `this shot and the next both quote "${quoted}…"; one ${unit} needs one shot`,
      })
    }
  }
  return found
}

/**
 * Narration this long or longer with no shot of its own is a gap worth a note.
 * The same floor as a shot: anything shorter is a breath before the first
 * word, or the seam between two paragraphs.
 */
export const MIN_GAP_MS = 2_000

export interface NarrationGap {
  chapterId: string
  startMs: number
  endMs: number
  /** Input index of the chapter's shot before the gap, or null at the chapter's start. */
  before: number | null
  /** Input index of the chapter's shot after the gap, or null at the chapter's end. */
  after: number | null
  /** The first words heard in the gap. */
  opening: string
  message: string
}

/** Six words at most, without the stop the quote's ellipsis replaces. */
const openingOf = (words: readonly string[]): string =>
  words
    .flatMap((word) => word.split(/\s+/))
    .filter(Boolean)
    .slice(0, 6)
    .join(' ')
    .replace(/[.,;:!?]+$/, '')

/**
 * Narration that no shot covers (2026-12-17). A shot holds from its anchored
 * start for its anchored duration, which never runs past its paragraph, so a
 * chapter can carry long stretches no shot of its own covers: a re-plan that
 * dropped a chapter's malformed stills left chapter 2 of the embarrassing-
 * moments film opening on a graphic 30 words in, and the render held the last
 * shot of chapter 1 over all of them (the compiler closes every seam by
 * stretching the shot before it). Slots are the anchored times, in any order;
 * a gap with timed words but none inside it is a pause and is skipped.
 */
export function narrationGaps(
  slots: readonly { chapterId: string; startMs: number; durationMs: number }[],
  paragraphs: readonly TimedParagraph[],
): NarrationGap[] {
  const chapterIds = [...new Set(paragraphs.map((paragraph) => paragraph.chapterId))]
  const gaps: NarrationGap[] = []
  for (const chapterId of chapterIds) {
    const own = paragraphs.filter((paragraph) => paragraph.chapterId === chapterId)
    const first = own[0]!
    const last = own[own.length - 1]!
    const words = own.flatMap((paragraph) => paragraph.words)
    const shots = slots
      .map((slot, at) => ({ slot, at }))
      .filter(({ slot }) => slot.chapterId === chapterId)
      .sort((a, b) => a.slot.startMs - b.slot.startMs)

    const consider = (
      startMs: number,
      endMs: number,
      before: number | null,
      after: number | null,
    ) => {
      if (endMs - startMs < MIN_GAP_MS) return
      let opening: string
      if (words.length > 0) {
        const inside = words.filter((word) => word.startMs >= startMs && word.startMs < endMs)
        if (inside.length === 0) return
        opening = openingOf(inside.map((word) => word.text))
      } else {
        const home =
          own.find(
            (paragraph) =>
              startMs >= paragraph.startMs && startMs < paragraph.startMs + paragraph.durationMs,
          ) ?? first
        opening = openingOf([home.text])
      }
      gaps.push({
        chapterId,
        startMs,
        endMs,
        before,
        after,
        opening,
        message: `${((endMs - startMs) / 1000).toFixed(1)} s of narration from "${opening}…" has no shot of its own; the shot before it stays on screen`,
      })
    }

    let coveredTo = first.startMs
    let previous: number | null = null
    for (const { slot, at } of shots) {
      consider(coveredTo, slot.startMs, previous, at)
      coveredTo = Math.max(coveredTo, slot.startMs + slot.durationMs)
      previous = at
    }
    consider(coveredTo, last.startMs + last.durationMs, previous, null)
  }
  return gaps
}

/** Stretches merged where they share or touch an index inside one chapter. */
export function repairStretches(findings: readonly TimingFinding[]): number[][] {
  const merged: { chapterId: string; indexes: number[] }[] = []
  const ordered = findings
    .map((finding) => ({
      chapterId: finding.chapterId,
      indexes: [...new Set(finding.stretch)].sort((a, b) => a - b),
    }))
    .filter((stretch) => stretch.indexes.length > 0)
    .sort((a, b) => a.indexes[0]! - b.indexes[0]!)
  for (const stretch of ordered) {
    const last = merged.findLast((entry) => entry.chapterId === stretch.chapterId)
    if (last && Math.max(...last.indexes) + 1 >= stretch.indexes[0]!) {
      last.indexes = [...new Set([...last.indexes, ...stretch.indexes])].sort((a, b) => a - b)
    } else {
      merged.push({ chapterId: stretch.chapterId, indexes: stretch.indexes })
    }
  }
  return merged.map((entry) => entry.indexes).sort((a, b) => a[0]! - b[0]!)
}

/**
 * Warnings for a body that runs far faster than the format's body pace: one per
 * run of three or more consecutive body shots, each under half of
 * `bodyShotSeconds`. Slots inside the opening window are the fast opening and
 * are skipped. Never blocks; shown with the plan screen's other warnings.
 */
export function bodyPaceWarnings(
  slots: readonly { startMs: number; durationMs: number }[],
  pace: { bodyShotSeconds: number | null; opening: OpeningPace | null },
): string[] {
  if (pace.bodyShotSeconds === null) return []
  const limitMs = (pace.bodyShotSeconds * 1000) / 2
  const windowMs = pace.opening?.windowMs ?? 0
  const warnings: string[] = []
  const say = (startMs: number, count: number): void => {
    const total = Math.round(startMs / 1000)
    const at = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
    warnings.push(
      `${count} shots in a row from ${at} are under half the ${pace.bodyShotSeconds} s body pace; the body may feel rushed`,
    )
  }
  let runStart = 0
  let runCount = 0
  for (const slot of slots) {
    if (slot.startMs >= windowMs && slot.durationMs < limitMs) {
      if (runCount === 0) runStart = slot.startMs
      runCount += 1
    } else {
      if (runCount >= 3) say(runStart, runCount)
      runCount = 0
    }
  }
  if (runCount >= 3) say(runStart, runCount)
  return warnings
}
