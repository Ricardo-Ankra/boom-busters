import { describe, expect, it } from 'vitest'
import { chaptersKeepingOldShots } from './replan-coverage'
import type { TimedParagraph } from './shot-list'

/** Two chapters of two untimed 4 s paragraphs each. */
const paragraph = (chapterId: string, index: number, startMs: number): TimedParagraph => ({
  chapterId,
  index,
  text: `Paragraph ${index} of ${chapterId} says something.`,
  startMs,
  durationMs: 4_000,
  words: [],
})
const paragraphs = [
  paragraph('c1', 0, 0),
  paragraph('c1', 1, 4_000),
  paragraph('c2', 0, 8_000),
  paragraph('c2', 1, 12_000),
]
const shot = (chapterId: string, startMs: number, durationMs = 4_000) => ({
  chapterId,
  startMs,
  durationMs,
})
const stored = (chapterId: string, startMs: number) => ({
  ...shot(chapterId, startMs),
  brief: { type: 'stock', coversText: null },
})
const covered = [stored('c1', 0), stored('c1', 4_000), stored('c2', 8_000), stored('c2', 12_000)]

describe('chaptersKeepingOldShots', () => {
  it('keeps nothing when the new plan covers every chapter', () => {
    const planned = [shot('c1', 0), shot('c1', 4_000), shot('c2', 8_000), shot('c2', 12_000)]
    expect(chaptersKeepingOldShots({ planned, stored: covered, paragraphs })).toEqual([])
  })

  it('keeps a chapter whose new plan leaves narration the old plan covered', () => {
    // Chapter 2 of the embarrassing-moments film (2026-12-17): its stills
    // were dropped as malformed and only a later shot survived.
    const planned = [shot('c1', 0), shot('c1', 4_000), shot('c2', 12_000)]
    expect(chaptersKeepingOldShots({ planned, stored: covered, paragraphs })).toEqual([
      { chapterId: 'c2', newGapMs: 4_000, oldGapMs: 0 },
    ])
  })

  it('keeps a chapter the new plan gave no shot at all', () => {
    const planned = [shot('c1', 0), shot('c1', 4_000)]
    expect(chaptersKeepingOldShots({ planned, stored: covered, paragraphs })).toEqual([
      { chapterId: 'c2', newGapMs: 8_000, oldGapMs: 0 },
    ])
  })

  it('takes the new plan when the old one left as much uncovered', () => {
    const planned = [shot('c1', 0), shot('c1', 4_000), shot('c2', 12_000)]
    const gappy = [stored('c1', 0), stored('c1', 4_000), stored('c2', 12_000)]
    expect(chaptersKeepingOldShots({ planned, stored: gappy, paragraphs })).toEqual([])
  })

  it('never keeps shots planned for chapters the script no longer has', () => {
    // A new script version gives every chapter a new id; the old rows still
    // point at the old ones and cover none of today's narration.
    const planned = [shot('c1', 0), shot('c1', 4_000), shot('c2', 12_000)]
    const stale = covered.map((row) => ({ ...row, chapterId: `old-${row.chapterId}` }))
    expect(chaptersKeepingOldShots({ planned, stored: stale, paragraphs })).toEqual([])
  })

  it('anchors the stored shots on the words they quote before measuring them', () => {
    const text = 'One two three four five six seven eight.'
    const timed: TimedParagraph[] = [
      {
        chapterId: 'c1',
        index: 0,
        text,
        startMs: 0,
        durationMs: 8_000,
        words: text.split(' ').map((word, at) => ({ text: word, startMs: at * 1_000 })),
      },
    ]
    // Stored with a stale guess of 6 s, but it quotes the first word: it covers the paragraph.
    const old = [
      {
        chapterId: 'c1',
        startMs: 6_000,
        durationMs: 2_000,
        brief: { coversText: 'One two three' },
      },
    ]
    const planned = [shot('c1', 5_000, 3_000)]
    expect(chaptersKeepingOldShots({ planned, stored: old, paragraphs: timed })).toEqual([
      { chapterId: 'c1', newGapMs: 5_000, oldGapMs: 0 },
    ])
  })
})
