import { availableFont } from '@boom-busters/compositions/fonts'
import type { GraphicProps } from '@boom-busters/compositions/graphic-code-pure'
import {
  HEADLINE_CONTRAST_MIN,
  HEADLINE_MIN_PX,
  HEADLINE_WORDS_MAX,
  THUMB_HEIGHT,
  THUMB_KEEP_OUT,
  THUMB_MARK_ALPHA,
  THUMB_MARK_HEIGHT_RATIO,
  THUMB_WIDTH,
  headlineHighlight,
  headlineWords,
} from '@boom-busters/schemas'
import type { ThumbLayout } from '@boom-busters/schemas'
import type { TextBox } from './graphic-code/frames'
import { contrastRatio, escapeHtml, fontsHref, rgbOf } from './graphic-code/page-pure'
import { paperFontHref, paperSide, pastThePaper } from './thumbnail-paper'

/**
 * The thumbnail's page: the picture the image model painted (no text), then
 * the headline and the channel's mark set over it. Pure, so a client
 * component and the tests can import it; `thumbnail-compose.ts` photographs it.
 *
 * The `fade` layout is drawn here; the `paper` one takes its paper and words
 * from `thumbnail-paper.ts`.
 */

/** How much of the brand background the scrim lays over the picture. */
export const SCRIM_ALPHA = 0.72

const HEADLINE_MAX_PX = 220
const HEADLINE_FULL_AT_CHARS = 8
const HEADLINE_FLOOR_AT_CHARS = 28
/** The headline lives in the outer 44% of the width on its side: a 3% margin and 41% of text. */
const HEADLINE_MARGIN_PCT = 3
const HEADLINE_WIDTH_PCT = 41
/** Its box ends where the keep-out begins: 16% of the height is left under it. */
const HEADLINE_BOTTOM_PCT = Math.round((1 - THUMB_KEEP_OUT.top) * 100)
/** The scrim is solid across the text's 44% and fades out by 60%. */
const SCRIM_SOLID_PCT = 44
const SCRIM_FADE_PCT = 60
const MARK_INSET_PX = Math.round(0.04 * THUMB_HEIGHT)
const MARK_HEIGHT_PX = Math.round(THUMB_MARK_HEIGHT_RATIO * THUMB_HEIGHT)
const MARK_MAX_WIDTH_PX = Math.round(0.22 * THUMB_WIDTH)
/** How far down a top corner's mark reaches, which a headline on its side keeps clear of. */
const MARK_CLEAR_PX = MARK_INSET_PX + MARK_HEIGHT_PX
/** A light shadow, so the mark holds on a pale picture as well as a dark one. */
const MARK_SHADOW = 'drop-shadow(0 4px 10px rgba(0,0,0,0.55))'
/** The wordmark is at most two thirds of the mark's height. */
const WORDMARK_MAX_PX = Math.round((2 * MARK_HEIGHT_PX) / 3)
/** An estimate of an upper-case letter's advance plus the 0.08em letter spacing. */
const WORDMARK_EM_PER_CHAR = 0.7

/**
 * The wordmark's type size: two thirds of the mark's height, or less when the
 * name would run wider than the 22% width cap the image mark keeps to.
 */
export function wordmarkPx(name: string): number {
  return Math.min(
    WORDMARK_MAX_PX,
    Math.floor(MARK_MAX_WIDTH_PX / (WORDMARK_EM_PER_CHAR * Math.max(1, name.trim().length))),
  )
}

/** The heaviest weight cap: beyond this the headline would crowd its box. */
const HEADLINE_WEIGHT_MAX = 800
const HEADLINE_WEIGHT_UNKNOWN = 700

/**
 * The headline's weight from the font catalogue: the heaviest the face offers,
 * up to `cap`. A single-weight display face gets its own weight, never a
 * synthesised bold; a face the catalogue does not hold gets 700.
 */
export function headlineWeight(
  family: string,
  catalogue?: readonly { family: string; weights: readonly number[] }[],
  cap = HEADLINE_WEIGHT_MAX,
): number {
  const known = catalogue ? catalogue.find((font) => font.family === family) : availableFont(family)
  if (!known || known.weights.length === 0) return HEADLINE_WEIGHT_UNKNOWN
  return Math.min(cap, Math.max(...known.weights))
}

/** 220 px for up to 8 characters, falling linearly to the floor at 28, never below it. */
export function headlineFontPx(headline: string): number {
  const length = headline.trim().length
  if (length <= HEADLINE_FULL_AT_CHARS) return HEADLINE_MAX_PX
  if (length >= HEADLINE_FLOOR_AT_CHARS) return HEADLINE_MIN_PX
  const share =
    (length - HEADLINE_FULL_AT_CHARS) / (HEADLINE_FLOOR_AT_CHARS - HEADLINE_FULL_AT_CHARS)
  return Math.max(
    HEADLINE_MIN_PX,
    Math.round(HEADLINE_MAX_PX - share * (HEADLINE_MAX_PX - HEADLINE_MIN_PX)),
  )
}

/**
 * The lower of the type's contrast against the scrim colour laid over white
 * and over black: the picture behind the scrim can be either, so the worse
 * of the two is what the headline can count on. Null when a colour is unreadable.
 */
export function scrimContrast(
  text: string,
  background: string,
  alpha = SCRIM_ALPHA,
): number | null {
  const bg = rgbOf(background)
  if (!bg) return null
  const over = (base: number) => {
    const mix = (channel: number) => Math.round(alpha * channel + (1 - alpha) * base)
    return `rgb(${mix(bg.r)}, ${mix(bg.g)}, ${mix(bg.b)})`
  }
  const overWhite = contrastRatio(text, over(255))
  const overBlack = contrastRatio(text, over(0))
  if (overWhite === null || overBlack === null) return null
  return Math.min(overWhite, overBlack)
}

/**
 * The type on a highlight block: the brand's background or its primary text
 * colour, whichever reads better on the accent. A tie, or a colour that cannot
 * be read, gives the background colour.
 */
export function highlightInk(brand: GraphicProps['brand']): {
  color: string
  contrast: number | null
} {
  const { accent, background, textPrimary } = brand.colors
  const onBackground = contrastRatio(background, accent)
  const onText = contrastRatio(textPrimary, accent)
  if (onBackground === null || onText === null) {
    return { color: background, contrast: null }
  }
  return onText > onBackground
    ? { color: textPrimary, contrast: onText }
    : { color: background, contrast: onBackground }
}

/** A block's side room, laid on and taken off again so the line does not move. */
const HIGHLIGHT_SIDE_EM = 0.14

/** The headline's markup: plain, or with each highlighted word on an accent block. */
function headlineMarkup(headline: string, highlight: string, brand: GraphicProps['brand']): string {
  const parts = headlineHighlight(headline, highlight)
  if (parts === null) return escapeHtml(headline)
  const ink = highlightInk(brand).color
  const style = `display:inline-block;background:${brand.colors.accent};color:${ink};padding:0 ${HIGHLIGHT_SIDE_EM}em;margin:0 -${HIGHLIGHT_SIDE_EM}em`
  const blocks = parts.hit
    .split(' ')
    .map((word) => `<span data-role="highlight" style="${style}">${escapeHtml(word)}</span>`)
    .join(' ')
  return `${escapeHtml(parts.before)}${blocks}${escapeHtml(parts.after)}`
}

/**
 * Where the mark is drawn. 'tl' and 'tr' both mean the top, on the headline's
 * side; 'bl' stays bottom left; 'none' draws no mark.
 */
export function markCornerFor(
  placement: 'none' | 'tl' | 'tr' | 'bl',
  textSide: 'left' | 'right',
): 'tl' | 'tr' | 'bl' | null {
  if (placement === 'none') return null
  if (placement === 'bl') return 'bl'
  return textSide === 'left' ? 'tl' : 'tr'
}

/** The mark's corner; never bottom right, where YouTube draws the duration. */
function markCorner(placement: 'tl' | 'tr' | 'bl'): string {
  const vertical = placement === 'bl' ? 'bottom' : 'top'
  const horizontal = placement === 'tr' ? 'right' : 'left'
  return `${vertical}:${MARK_INSET_PX}px;${horizontal}:${MARK_INSET_PX}px`
}

export function thumbnailDocument(input: {
  pictureSrc: string
  headline: string
  textSide: 'left' | 'right'
  brand: GraphicProps['brand']
  mark: { src: string } | { wordmark: string } | null
  markPlacement: 'none' | 'tl' | 'tr' | 'bl'
  highlight: string
  /** Absent means the fade. */
  layout?: ThumbLayout
}): string {
  const { brand, textSide } = input
  const headline = input.headline.trim()
  const paper = input.layout === 'paper'
  // The torn paper has no weight cap: its words have the column to themselves.
  const paperWeight = headlineWeight(brand.fonts.heading, undefined, Infinity)
  const href = paper ? paperFontHref(brand.fonts.heading, paperWeight) : fontsHref(brand.fonts)
  const rgb = rgbOf(brand.colors.background) ?? { r: 0, g: 0, b: 0 }
  const scrimColour = `rgba(${rgb.r},${rgb.g},${rgb.b},${SCRIM_ALPHA})`
  const toward = textSide === 'left' ? 'right' : 'left'
  const heading = escapeHtml(brand.fonts.heading)

  const scrim =
    headline === ''
      ? ''
      : `<div data-role="scrim" style="position:absolute;inset:0;background:linear-gradient(to ${toward},${scrimColour} 0%,${scrimColour} ${SCRIM_SOLID_PCT}%,rgba(${rgb.r},${rgb.g},${rgb.b},0) ${SCRIM_FADE_PCT}%)"></div>`

  // A mark in the top corner on the headline's side: the headline is a column
  // with a spacer above and below, so it stays centred when it fits under the
  // mark and moves down only as far as it must.
  const cornerPlacement = markCornerFor(input.markPlacement, textSide)
  const clearsMark = input.mark !== null && (cornerPlacement === 'tl' || cornerPlacement === 'tr')
  const flow = clearsMark
    ? `display:flex;flex-direction:column;align-items:${textSide === 'left' ? 'flex-start' : 'flex-end'}`
    : `display:flex;align-items:center;justify-content:${textSide === 'left' ? 'flex-start' : 'flex-end'}`
  const spacers = (inner: string) =>
    clearsMark
      ? `<div style="flex:1 1 0;min-height:${MARK_CLEAR_PX}px"></div>${inner}<div style="flex:1 1 0"></div>`
      : inner

  const text =
    headline === ''
      ? ''
      : `<div data-role="headline" style="position:absolute;top:0;bottom:${HEADLINE_BOTTOM_PCT}%;${textSide}:${HEADLINE_MARGIN_PCT}%;width:${HEADLINE_WIDTH_PCT}%;${flow};text-align:${textSide};font-family:'${heading}',sans-serif;font-size:${headlineFontPx(headline)}px;line-height:0.95;font-weight:${headlineWeight(brand.fonts.heading)};text-transform:uppercase;color:${brand.colors.textPrimary}">${spacers(`<span>${headlineMarkup(headline, input.highlight, brand)}</span>`)}</div>`

  let mark = ''
  if (input.mark !== null && cornerPlacement !== null) {
    const corner = markCorner(cornerPlacement)
    mark =
      'src' in input.mark
        ? `<img data-role="mark" src="${escapeHtml(input.mark.src)}" alt="" style="position:absolute;${corner};height:${MARK_HEIGHT_PX}px;max-width:${MARK_MAX_WIDTH_PX}px;object-fit:contain;opacity:${THUMB_MARK_ALPHA};filter:${MARK_SHADOW}">`
        : `<div data-role="mark" style="position:absolute;${corner};font-family:'${heading}',sans-serif;font-size:${wordmarkPx(input.mark.wordmark)}px;letter-spacing:0.08em;text-transform:uppercase;white-space:nowrap;opacity:${THUMB_MARK_ALPHA};filter:${MARK_SHADOW};color:${brand.colors.textPrimary}">${escapeHtml(input.mark.wordmark)}</div>`
  }

  const side = paper
    ? headline === ''
      ? ''
      : paperSide({
          headline,
          highlight: input.highlight,
          textSide,
          markCorner: input.mark === null ? null : cornerPlacement,
          brand,
          weight: paperWeight,
        })
    : scrim + text

  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    href ? `<link rel="stylesheet" href="${href}">` : '',
    '<style>*{box-sizing:border-box}html,body{margin:0;padding:0;overflow:hidden}',
    `body{width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;background:${brand.colors.background}}`,
    `#frame{position:relative;width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;overflow:hidden}</style>`,
    '</head><body><div id="frame">',
    `<img src="${escapeHtml(input.pictureSrc)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover${paper ? ';filter:saturate(1.22) contrast(1.1)' : ''}">`,
    side,
    mark,
    '</div></body></html>',
  ].join('')
}

/**
 * How many text nodes the headline's markup holds: one when it is plain, and
 * one per highlighted word plus one for each side of them that has words.
 */
export function headlineTextNodes(headline: string, highlight: string): number {
  const trimmed = headline.trim()
  if (trimmed === '') return 0
  const parts = headlineHighlight(trimmed, highlight)
  if (parts === null) return 1
  return (
    parts.hit.split(' ').length +
    (parts.before.trim() === '' ? 0 : 1) +
    (parts.after.trim() === '' ? 0 : 1)
  )
}

/**
 * The headline's boxes out of a page's text boxes: those of its first `nodes`
 * distinct text nodes. The headline is the first text in the page; the
 * wordmark, when there is one, comes after it and is not the headline's to
 * answer for.
 */
export function headlineBoxes(boxes: readonly TextBox[], nodes = 1): TextBox[] {
  const own = new Set<number>()
  for (const box of boxes) {
    if (own.size >= nodes) break
    own.add(box.node)
  }
  return boxes.filter((box) => own.has(box.node))
}

/** What to tell the owner about a composed headline, in the console's own words. */
export function thumbnailWarnings(input: {
  headline: string
  fontPx: number
  boxes: readonly TextBox[]
  contrast: number | null
  highlightContrast?: number | null
  /** The side the paper is on, when the headline sits on torn paper. */
  paperSide?: 'left' | 'right'
}): string[] {
  if (input.headline.trim() === '') return []
  const warnings: string[] = []
  const words = headlineWords(input.headline)
  if (words > HEADLINE_WORDS_MAX) {
    warnings.push(`The headline is ${words} words; four is the ceiling.`)
  }
  if (input.fontPx < HEADLINE_MIN_PX) warnings.push("The headline's type is under the size floor.")
  if (input.contrast !== null && input.contrast < HEADLINE_CONTRAST_MIN) {
    warnings.push('The headline does not stand out enough from what is behind it.')
  }
  if (
    input.highlightContrast !== undefined &&
    input.highlightContrast !== null &&
    input.highlightContrast < HEADLINE_CONTRAST_MIN
  ) {
    warnings.push('The highlighted words do not stand out enough from the accent colour.')
  }
  const outside = input.boxes.some(
    (box) =>
      box.x < 0 ||
      box.y < 0 ||
      box.x + box.width > THUMB_WIDTH ||
      box.y + box.height > THUMB_HEIGHT,
  )
  if (outside) warnings.push('The headline runs outside the frame.')
  const side = input.paperSide
  if (side !== undefined && input.boxes.some((box) => pastThePaper(box, side))) {
    warnings.push('The headline runs past the edge of the paper.')
  }
  const keepOutLeft = THUMB_KEEP_OUT.left * THUMB_WIDTH
  const keepOutTop = THUMB_KEEP_OUT.top * THUMB_HEIGHT
  const entersKeepOut = input.boxes.some(
    (box) => box.x + box.width > keepOutLeft && box.y + box.height > keepOutTop,
  )
  if (entersKeepOut) warnings.push('The headline sits where YouTube draws the duration.')
  return warnings
}
