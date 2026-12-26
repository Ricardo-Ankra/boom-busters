import {
  headlineRepeatsTitle,
  lateFigureMs,
  missingTitleSlots,
  onVideoVariant,
  phaseOf,
  rankTitles,
  testType,
  thumbnailLocked,
  titleLocked,
  titlePlaces,
  variantLocked,
} from '@boom-busters/schemas'
import type {
  Phase,
  RecordState,
  TestResult,
  TestType,
  TitleOrigin,
  TitlePlace,
  TitleSlot,
  TitleSlotValues,
  TitleSubject,
  WaitingTitle,
} from '@boom-busters/schemas'
import type { TitleCandidateRow, ThumbnailRow, VariantRow } from '@boom-busters/db'
import type { PublishItemModel } from './publish-review'

/**
 * The line-up as props: pure mappers over rows already read. This file is
 * imported by client components, so it holds no database client and no
 * server-only code (type-only imports are erased).
 */

/** What the screen calls each title slot a title can lack. */
export const SLOT_LABEL = {
  topic: 'topic',
  formatKeyword: 'format keyword',
  pillar: 'pillar',
  runtime: 'runtime',
} as const

export interface TitleCandidateProp {
  id: string
  text: string
  origin: TitleOrigin
  /** VidIQ's score; null with `scored` true means VidIQ gave no score. */
  score: number | null
  scored: boolean
  slotMisses: TitleSlot[]
  /** The 1-based card number of the first thumbnail paired with this title. */
  pairedWith: number | null
  inLineUp: boolean
  /** The lowest of the three places it holds, waiting for a picture or not; null for none. */
  place: number | null
  locked: boolean
  /** When its figure is first heard, if that is after 90 seconds (decision 579); null otherwise. */
  lateFigureMs: number | null
}

/** A title's VidIQ score in words. */
export function titleScoreLabel(title: { scored: boolean; score: number | null }): string {
  if (!title.scored) return 'not scored'
  return title.score === null ? 'VidIQ gave no score' : `VidIQ ${title.score}`
}

export interface VariantProp {
  id: string
  position: number
  thumbnailId: string
  titleId: string
  title: string
  /** The title's VidIQ score; null with `titleScored` true means VidIQ gave none. */
  titleScore: number | null
  titleScored: boolean
  thumbnailUrl: string | null
  thumbnailNumber: number
  result: TestResult | null
  watchTimeShare: number | null
  locked: boolean
  onVideo: boolean
  warnings: string[]
}

/** One of the three title places, with the words in it. */
export type TitlePlaceProp = TitlePlace & { title: string }

export interface LineUpProp {
  phase: Phase
  variants: VariantProp[]
  /** The title places in order: pairs, and chosen titles still waiting for a picture. */
  places: TitlePlaceProp[]
  testType: TestType | null
  heldResults: boolean
}

export interface ThumbnailFact {
  pairedTitle: string | null
  inLineUp: boolean
  locked: boolean
}

export function toLineUpProps(input: {
  record: RecordState
  candidates: TitleCandidateRow[]
  thumbnails: ThumbnailRow[]
  variants: VariantRow[]
  /** The titles chosen before their pictures exist; a Short has none. */
  waiting?: readonly WaitingTitle[]
  frame: { slots: readonly TitleSlot[]; values: TitleSlotValues } | null
  urls: ReadonlyMap<string, string>
  /** What the titles are ranked by naming; without it they stay in the order they were made. */
  subject?: TitleSubject
  /** The film's narration as voiced, for when a title's figure is heard. */
  paragraphs?: readonly { text: string; startMs: number }[]
}): {
  titles: TitleCandidateProp[]
  lineUp: LineUpProp
  thumbnailFacts: ReadonlyMap<string, ThumbnailFact>
} {
  const { record, candidates, thumbnails, frame, urls } = input
  const variants = [...input.variants].sort((a, b) => a.position - b.position)
  const cards = [...thumbnails].sort((a, b) => a.position - b.position)
  const cardNumber = new Map(cards.map((row, index) => [row.id, index + 1]))
  const titleById = new Map(candidates.map((row) => [row.id, row]))
  const thumbById = new Map(thumbnails.map((row) => [row.id, row]))
  const slotMissesOf = (text: string): TitleSlot[] =>
    frame && text.trim() !== '' ? missingTitleSlots(text, frame.slots, frame.values) : []

  const phase = phaseOf(record)
  const places = titlePlaces(phase, variants, input.waiting ?? [], new Set(titleById.keys())).map(
    (place): TitlePlaceProp => ({ ...place, title: titleById.get(place.titleId)?.text ?? '' }),
  )

  const listed = candidates.map((row): TitleCandidateProp => {
    const paired = cards.find((card) => card.pairedTitleId === row.id)
    return {
      id: row.id,
      text: row.text,
      origin: row.origin,
      score: row.score,
      scored: row.scoredAt !== null,
      slotMisses: slotMissesOf(row.text),
      pairedWith: paired ? cardNumber.get(paired.id)! : null,
      inLineUp: variants.some((v) => v.titleId === row.id),
      place: places.find((place) => place.titleId === row.id)?.place ?? null,
      locked: titleLocked(record, variants, row.id),
      lateFigureMs: lateFigureMs(row.text, input.paragraphs ?? []),
    }
  })
  // Best first (decision 579): what may be used is at the top, whoever wrote it.
  const titles = input.subject
    ? rankTitles(
        listed.map((title) => ({ ...title, missing: title.slotMisses })),
        input.subject,
      ).map(({ missing: _missing, ...title }) => title)
    : listed

  const onVideo = onVideoVariant(variants, record)
  const variantProps = variants.map((v): VariantProp => {
    const candidate = titleById.get(v.titleId)
    const title = candidate?.text ?? ''
    const thumbnail = thumbById.get(v.thumbnailId)
    const warnings: string[] = []
    const misses = slotMissesOf(title)
    if (misses.length > 0) warnings.push(`Missing: ${misses.map((s) => SLOT_LABEL[s]).join(', ')}`)
    if (thumbnail && headlineRepeatsTitle(thumbnail.headline, title)) {
      warnings.push('The headline repeats the title.')
    }
    return {
      id: v.id,
      position: v.position,
      thumbnailId: v.thumbnailId,
      titleId: v.titleId,
      title,
      titleScore: candidate?.score ?? null,
      titleScored: (candidate?.scoredAt ?? null) !== null,
      thumbnailUrl: urls.get(v.thumbnailId) ?? null,
      thumbnailNumber: cardNumber.get(v.thumbnailId) ?? 0,
      result: v.result,
      watchTimeShare: v.watchTimeShare,
      locked: variantLocked(record, v.position),
      onVideo: onVideo?.id === v.id,
      warnings,
    }
  })

  const thumbnailFacts = new Map<string, ThumbnailFact>(
    thumbnails.map((row) => [
      row.id,
      {
        pairedTitle: row.pairedTitleId ? (titleById.get(row.pairedTitleId)?.text ?? null) : null,
        inLineUp: variants.some((v) => v.thumbnailId === row.id),
        locked: thumbnailLocked(record, variants, row.id),
      },
    ]),
  )

  return {
    titles,
    lineUp: {
      phase,
      variants: variantProps,
      places,
      testType: testType(variants),
      heldResults: phase === 'open' && variants.some((v) => v.result !== null),
    },
    thumbnailFacts,
  }
}

/**
 * What an item is called wherever it is named: the card's tag and the editor's
 * heading. The teaser and the excerpts are all Shorts to YouTube, but they are
 * different videos to schedule: the teaser has its own narration, an excerpt is
 * a slice of the full video.
 */
export function kindLabel(item: Pick<PublishItemModel, 'targetType' | 'shortKind'>): string {
  if (item.targetType === 'master') return 'Full video'
  if (item.shortKind === 'point') return 'Point short'
  return item.shortKind === 'teaser' ? 'Teaser short' : 'Excerpt short'
}
