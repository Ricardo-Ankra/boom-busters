import 'server-only'
import {
  THUMB_HEIGHT,
  THUMB_JPEG_QUALITY,
  THUMB_WIDTH,
  headlineHighlight,
} from '@boom-busters/schemas'
import { screenshotFrame, type TextBox } from './graphic-code/frames'
import {
  headlineBoxes,
  headlineFontPx,
  headlineTextNodes,
  highlightInk,
  markCornerFor,
  scrimContrast,
  thumbnailDocument,
  thumbnailWarnings,
} from './thumbnail-document'
import { paperArea, paperContrast, paperHeadline, paperMarkerInk } from './thumbnail-paper'

/**
 * Sets the headline and the channel's mark on the painted picture, in the
 * browser the designer's frames already use, and says what looks wrong.
 */
export async function composeThumbnail(
  input: Parameters<typeof thumbnailDocument>[0],
): Promise<{ jpeg: Buffer; warnings: string[] }> {
  const { jpeg, boxes } = await screenshotFrame({
    html: thumbnailDocument(input),
    width: THUMB_WIDTH,
    height: THUMB_HEIGHT,
    quality: THUMB_JPEG_QUALITY,
  })
  if (input.layout === 'paper') return { jpeg, warnings: paperWarnings(input, boxes) }
  const warnings = thumbnailWarnings({
    headline: input.headline,
    fontPx: headlineFontPx(input.headline),
    boxes: headlineBoxes(boxes, headlineTextNodes(input.headline, input.highlight)),
    contrast: scrimContrast(input.brand.colors.textPrimary, input.brand.colors.background),
    ...(headlineHighlight(input.headline.trim(), input.highlight) === null
      ? {}
      : { highlightContrast: highlightInk(input.brand).contrast }),
  })
  return { jpeg, warnings }
}

/** The warnings of a headline on torn paper, read from the page as it was drawn. */
function paperWarnings(
  input: Parameters<typeof thumbnailDocument>[0],
  boxes: readonly TextBox[],
): string[] {
  const { headline, highlight, textSide, brand } = input
  const markCorner = input.mark === null ? null : markCornerFor(input.markPlacement, textSide)
  const { lines } = paperHeadline({
    headline,
    highlight,
    area: paperArea({ textSide, markCorner }),
  })
  const runs = lines.flat()
  const own = headlineBoxes(boxes, runs.length)
  return thumbnailWarnings({
    headline,
    // The page fits the type itself, so its size is the drawn one. The browser
    // reads 120 px back as 119.97, hence the rounding.
    fontPx: Math.round(Math.min(...own.map((box) => box.fontPx))),
    boxes: own,
    contrast: paperContrast(brand),
    ...(runs.some((run) => run.marked)
      ? { highlightContrast: paperMarkerInk(brand).contrast }
      : {}),
    paperSide: textSide,
  })
}
