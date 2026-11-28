import { THUMBNAILS_MAX, type TestResult } from './thumbnails'

// ---------------------------------------------------------------------------
// The line-up: up to three variants of one long-form video, each naming one
// thumbnail and one title. These rules are pure; the database, the actions and
// the page all read them.
// ---------------------------------------------------------------------------

export const VARIANTS_MAX = 3
export const TITLE_CANDIDATES_MAX = 24

/** Where a title candidate came from. */
export const TITLE_ORIGINS = ['search', 'thumbnail', 'owner'] as const
export type TitleOrigin = (typeof TITLE_ORIGINS)[number]

/** What a line-up tests: the title, the thumbnail, or both at once. */
export const TEST_TYPES = ['title', 'thumbnail', 'both'] as const
export type TestType = (typeof TEST_TYPES)[number]

export const TEST_TYPE_LABELS: Record<TestType, string> = {
  title: 'Title only',
  thumbnail: 'Thumbnail only',
  both: 'Title and thumbnail',
}

export type VariantRef = {
  id: string
  position: number
  thumbnailId: string
  titleId: string
  result: TestResult | null
}

/** The part of a publish record that decides what may still change. */
export type RecordState = {
  status: string
  testStartedAt: Date | null
  testEndedAt: Date | null
}

export type Phase = 'open' | 'uploading' | 'published' | 'testing' | 'tested'

/**
 * The phase a publish record is in. A status this function does not know is
 * treated as `uploading`, the locked phase, so a new status never unlocks edits
 * by accident.
 */
export function phaseOf(record: RecordState): Phase {
  switch (record.status) {
    case 'draft':
    case 'failed':
      return 'open'
    case 'scheduled':
    case 'live':
      if (record.testEndedAt) return 'tested'
      if (record.testStartedAt) return 'testing'
      return 'published'
    default:
      return 'uploading'
  }
}

/** What the line-up tests; null while there are fewer than two variants. */
export function testType(
  variants: readonly Pick<VariantRef, 'thumbnailId' | 'titleId'>[],
): TestType | null {
  if (variants.length < 2) return null
  const sameThumbnail = variants.every((v) => v.thumbnailId === variants[0]!.thumbnailId)
  const sameTitle = variants.every((v) => v.titleId === variants[0]!.titleId)
  if (sameThumbnail) return 'title'
  if (sameTitle) return 'thumbnail'
  return 'both'
}

/**
 * The variant whose thumbnail and title belong on the video: the winner once a
 * test has ended with one, otherwise the first variant. Null when empty.
 */
export function onVideoVariant<V extends VariantRef>(
  variants: readonly V[],
  record: RecordState,
): V | null {
  if (variants.length === 0) return null
  if (phaseOf(record) === 'tested') {
    const won = variants.find((v) => v.result === 'won')
    if (won) return won
  }
  return variants.reduce((first, v) => (v.position < first.position ? v : first))
}

/** True when another variant already pairs this thumbnail with this title. */
export function duplicateVariant(
  variants: readonly VariantRef[],
  next: { thumbnailId: string; titleId: string },
  exceptId?: string,
): boolean {
  return variants.some(
    (v) => v.id !== exceptId && v.thumbnailId === next.thumbnailId && v.titleId === next.titleId,
  )
}

/** True when the variant at this position can no longer be changed or removed. */
export function variantLocked(record: RecordState, position: number): boolean {
  switch (phaseOf(record)) {
    case 'open':
      return false
    case 'published':
      return position === 0
    default:
      return true
  }
}

function usedLocked(
  record: RecordState,
  variants: readonly VariantRef[],
  uses: (v: VariantRef) => boolean,
): boolean {
  switch (phaseOf(record)) {
    case 'open':
      return false
    case 'published':
      return variants.some((v) => v.position === 0 && uses(v))
    case 'uploading':
      return true
    default:
      return variants.some(uses)
  }
}

/** True when this thumbnail can no longer be changed or removed. */
export function thumbnailLocked(
  record: RecordState,
  variants: readonly VariantRef[],
  thumbnailId: string,
): boolean {
  return usedLocked(record, variants, (v) => v.thumbnailId === thumbnailId)
}

/** True when this title can no longer be changed or removed. */
export function titleLocked(
  record: RecordState,
  variants: readonly VariantRef[],
  titleId: string,
): boolean {
  return usedLocked(record, variants, (v) => v.titleId === titleId)
}

/** True when the bench of thumbnails and titles cannot change: only while uploading. */
export function benchLocked(record: RecordState): boolean {
  return phaseOf(record) === 'uploading'
}

/** Generated thumbnails no variant uses: the ones a new generation may replace. */
export function replaceableThumbnails(
  rows: readonly { id: string; source: 'generated' | 'uploaded' }[],
  variants: readonly Pick<VariantRef, 'thumbnailId'>[],
): string[] {
  const used = new Set(variants.map((v) => v.thumbnailId))
  return rows.filter((r) => r.source === 'generated' && !used.has(r.id)).map((r) => r.id)
}

/** How many thumbnails may be generated now: the cap less the rows that cannot be replaced. */
export function freePlaces(
  rows: readonly { id: string; source: 'generated' | 'uploaded' }[],
  variants: readonly Pick<VariantRef, 'thumbnailId'>[],
): number {
  const replaceable = replaceableThumbnails(rows, variants).length
  return Math.max(0, THUMBNAILS_MAX - (rows.length - replaceable))
}

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((w) => w.length > 0)
}

/**
 * True when a thumbnail headline only repeats the title: it has a word, and
 * every word of it is a word of the title, compared without case, punctuation
 * or currency signs.
 */
export function headlineRepeatsTitle(headline: string, title: string): boolean {
  const words = wordsOf(headline)
  if (words.length === 0) return false
  const inTitle = new Set(wordsOf(title))
  return words.every((w) => inTitle.has(w))
}
