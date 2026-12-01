/**
 * The reading levels a format can set (decision 498), with no imports of its
 * own: `formats.ts` reads this, and `formats.ts` must stay a leaf, because
 * `settings.ts` reads it while the script modules are still loading. The
 * measuring lives in `readability.ts`.
 */
export const READING_LEVELS = ['off', 'grade-5', 'grade-6-7', 'grade-8-9'] as const
export type ReadingLevel = (typeof READING_LEVELS)[number]

export interface ReadingTarget {
  /** As the settings show it and the writer is told it. */
  label: string
  /** The school grade in words, for the writer and the gutter. */
  grade: string
  /** The Flesch Reading Ease band; a chapter under `easeMin` is too hard. */
  easeMin: number
  easeMax: number
  /** The average sentence length the writer aims at, in words. */
  averageWords: readonly [number, number]
  /** No sentence runs past this many words. */
  sentenceCap: number
}

export const READING_TARGETS: Record<Exclude<ReadingLevel, 'off'>, ReadingTarget> = {
  'grade-5': {
    label: 'Grade 5 (Flesch 80 to 90)',
    grade: '5th grade',
    easeMin: 80,
    easeMax: 90,
    averageWords: [10, 12],
    sentenceCap: 20,
  },
  'grade-6-7': {
    label: 'Grade 6 to 7 (Flesch 70 to 80)',
    grade: '6th to 7th grade',
    easeMin: 70,
    easeMax: 80,
    averageWords: [12, 15],
    sentenceCap: 25,
  },
  'grade-8-9': {
    label: 'Grade 8 to 9 (Flesch 60 to 70)',
    grade: '8th to 9th grade',
    easeMin: 60,
    easeMax: 70,
    averageWords: [15, 18],
    sentenceCap: 30,
  },
}

/** The level's target, or null when the format sets none. */
export function readingTarget(level: ReadingLevel | undefined): ReadingTarget | null {
  return level === undefined || level === 'off' ? null : READING_TARGETS[level]
}
