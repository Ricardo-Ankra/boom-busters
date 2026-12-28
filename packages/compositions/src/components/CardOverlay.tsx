import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import type {
  BrandKitTokens,
  CardCode,
  PictureCard as PictureCardProps,
  SealCard as SealCardProps,
} from '@boom-busters/schemas'
import { easeInOut } from '../lib/motion'
import { FADE_MS, TitledCard } from './ChapterCard'
import { GraphicCode } from './GraphicCode'
import { PictureCard } from './PictureCard'
import { SealCard } from './SealCard'

/**
 * A chapter or title card overlay. With `pictureCard` it is the number, title
 * and picture (decision 572), and with `sealCard` the title beside a numbered
 * seal (decision 587), whatever `code` came with it. Without `code` it is
 * today's `TitledCard`.
 * With `code` it plays the exemplar the designer wrote for the card, through
 * the same sandbox as a graphic slot, and falls back to `TitledCard` (not the
 * graphic's plain title) if that code throws or its version is unknown.
 *
 * There is no entrance fade, since the exemplar has its own. The exit is the
 * card's usual `FADE_MS` curve, which must stay shorter than the compiler's
 * chapter overlap so the slot swap underneath happens while the card is opaque.
 */
export function CardOverlay({
  title,
  code,
  pictureCard,
  sealCard,
  brand,
  durationInFrames,
}: {
  title: string
  code?: CardCode
  pictureCard?: PictureCardProps
  sealCard?: SealCardProps
  brand: BrandKitTokens
  durationInFrames: number
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  if (pictureCard !== undefined) {
    return (
      <PictureCard
        title={title}
        card={pictureCard}
        brand={brand}
        durationInFrames={durationInFrames}
      />
    )
  }
  if (sealCard !== undefined) {
    return (
      <SealCard title={title} card={sealCard} brand={brand} durationInFrames={durationInFrames} />
    )
  }
  const titled = <TitledCard title={title} brand={brand} durationInFrames={durationInFrames} />
  if (code === undefined) return titled

  const tMs = (frame / fps) * 1000
  const totalMs = (durationInFrames / fps) * 1000
  const opacity = easeInOut(Math.min(1, Math.max(0, (totalMs - tMs) / FADE_MS)))

  return (
    <AbsoluteFill style={{ opacity }}>
      <GraphicCode
        payload={{ kind: 'graphic-code', ...code, logos: {}, claimIds: [] }}
        brand={brand}
        durationInFrames={durationInFrames}
        fallback={titled}
      />
    </AbsoluteFill>
  )
}
