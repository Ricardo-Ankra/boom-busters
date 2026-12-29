import { availableFont } from '@boom-busters/compositions/fonts'
import type { GraphicProps } from '@boom-busters/compositions/graphic-code-pure'
import {
  HEADLINE_MIN_PX,
  THUMB_HEIGHT,
  THUMB_WIDTH,
  headlineHighlight,
} from '@boom-busters/schemas'
import { contrastRatio, escapeHtml, rgbOf } from './graphic-code/page-pure'

/**
 * The torn-paper side of a thumbnail: a sheet of paper over the headline's 47%
 * of the frame with a torn inner edge, the words on it as they are typed, and a
 * marker block behind the highlighted ones. `thumbnail-document.ts` lays it over
 * the picture. The values are those of the three finals the owner approved.
 */

type Brand = GraphicProps['brand']
type Side = 'left' | 'right'

/** The sheet, and the lighter layer that shows under its tear. */
const FRONT = { edge: 47, swing: 1.5, seed: 77 }
const UNDER = { edge: 48.1, swing: 2, seed: 131 }
/** How much white the layer under the tear is mixed with. */
const EDGE_WHITE = 0.7

const TEXT_MARGIN_PX = 77
const TEXT_WIDTH_PX = 765
/**
 * The furthest from the paper's outer edge that words may reach: the tear's
 * innermost point is 881 px from it.
 */
export const PAPER_TEXT_LIMIT_PX = 870
const CLEAR_PX = 60
/** What a mark in a corner takes, and what YouTube's running time takes: 16% of the height. */
const CORNER_CLEAR_PX = 173

const TYPE_MAX_PX = 270
const TYPE_LINE_HEIGHT = 1.06
/** A heavy face's average advance. It only picks the line breaks; the page fits the real type. */
const GLYPH_EM = 0.46
const LINES_MAX = 4
/** Letters that hang below the line, which need a taller marker. */
const HANGS = /[gjpqyQ]/

/** Families with an optical size axis, and the size of their display cut. */
const DISPLAY_CUT: Readonly<Record<string, number>> = { Fraunces: 144 }

export type PaperRun = { text: string; marked: boolean }

/** The column the words may fill. `markCorner` is null when no mark is drawn. */
export function paperArea(input: { textSide: Side; markCorner: 'tl' | 'tr' | 'bl' | null }): {
  width: number
  top: number
  height: number
} {
  const { textSide, markCorner } = input
  const top = markCorner === 'tl' || markCorner === 'tr' ? CORNER_CLEAR_PX : CLEAR_PX
  const bottom = textSide === 'right' || markCorner === 'bl' ? CORNER_CLEAR_PX : CLEAR_PX
  return { width: TEXT_WIDTH_PX, top, height: THUMB_HEIGHT - top - bottom }
}

/** Every way to break `count` words into exactly `parts` lines, as [from, to) pairs. */
function breaks(count: number, parts: number, from = 0): [number, number][][] {
  if (parts === 1) return [[[from, count]]]
  const out: [number, number][][] = []
  for (let end = from + 1; end <= count - (parts - 1); end += 1) {
    for (const rest of breaks(count, parts - 1, end)) out.push([[from, end], ...rest])
  }
  return out
}

/** A word's straight quote marks as curved ones: a straight one reads as a wedge at this size. */
function curved(word: string): string {
  return word
    .replace(/^'(?=\d)/, '’')
    .replace(/^'/, '‘')
    .replace(/^"/, '“')
    .replace(/'/g, '’')
    .replace(/"/g, '”')
}

/**
 * The headline broken into the one to four lines that let its type run biggest,
 * fewer lines on a tie, with the highlighted words marked. `px` is the size the
 * page starts from before it fits the real type.
 */
export function paperHeadline(input: {
  headline: string
  highlight: string
  area: { width: number; height: number }
}): { lines: PaperRun[][]; px: number } {
  const words = input.headline.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return { lines: [], px: TYPE_MAX_PX }

  let best: { lines: [number, number][]; px: number } | null = null
  for (let parts = 1; parts <= Math.min(LINES_MAX, words.length); parts += 1) {
    for (const lines of breaks(words.length, parts)) {
      const longest = Math.max(...lines.map(([from, to]) => words.slice(from, to).join(' ').length))
      const px = Math.min(
        input.area.width / (longest * GLYPH_EM),
        input.area.height / (parts * TYPE_LINE_HEIGHT),
      )
      if (best === null || px > best.px) best = { lines, px }
    }
  }

  const hit = headlineHighlight(input.headline, input.highlight)
  const first = hit === null ? -1 : hit.before.split(/\s+/).filter(Boolean).length
  const last = hit === null ? -1 : first + hit.hit.split(' ').length - 1
  const lines = best!.lines.map(([from, to]) => {
    const runs: PaperRun[] = []
    for (let index = from; index < to; index += 1) {
      const marked = index >= first && index <= last
      const open = runs.at(-1)
      const word = curved(words[index]!)
      if (open && open.marked === marked) open.text += ` ${word}`
      else runs.push({ text: word, marked })
    }
    return runs
  })
  return { lines, px: Math.max(HEADLINE_MIN_PX, Math.min(TYPE_MAX_PX, Math.floor(best!.px))) }
}

/** The sheet's outline: straight on three sides, torn down the fourth. The same seed tears the same way. */
export function tearPolygon(edgePct: number, swing: number, seed: number, side: Side): string {
  let state = seed
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647
  const across = (x: number) => (side === 'left' ? x : 100 - x).toFixed(2)
  const points = [`${across(0)}% 0%`]
  // A little past the foot, so no sliver of the picture shows under the last point.
  for (let y = 0; y <= 100.6; y += 0.65) {
    const x =
      edgePct +
      (random() - 0.5) * swing * 0.3 +
      Math.sin(y / 9) * swing * 0.45 +
      Math.sin(y / 3.7 + 1) * swing * 0.22
    points.push(`${across(x)}% ${y.toFixed(2)}%`)
  }
  points.push(`${across(0)}% 100.10%`)
  return `polygon(${points.join(',')})`
}

/** The light colour of the paper's torn fibres: the surface colour, most of the way to white. */
export function paperEdgeColour(brand: Brand): string {
  const surface = rgbOf(brand.colors.surface)
  if (!surface) return '#ffffff'
  const mix = (channel: number) => Math.round(channel * (1 - EDGE_WHITE) + 255 * EDGE_WHITE)
  return `#${[surface.r, surface.g, surface.b]
    .map((channel) => mix(channel).toString(16).padStart(2, '0'))
    .join('')}`
}

/** The type on the marker: the paper's light edge colour or the text colour, whichever reads better. */
export function paperMarkerInk(brand: Brand): { color: string; contrast: number | null } {
  const { accent, textPrimary } = brand.colors
  const edge = paperEdgeColour(brand)
  const onEdge = contrastRatio(edge, accent)
  const onText = contrastRatio(textPrimary, accent)
  if (onEdge === null || onText === null) return { color: edge, contrast: null }
  return onText > onEdge
    ? { color: textPrimary, contrast: onText }
    : { color: edge, contrast: onEdge }
}

/** The headline face alone, in its display cut when it has one; null for a face Google does not serve. */
export function paperFontHref(family: string, weight: number): string | null {
  if (!availableFont(family)) return null
  const name = encodeURIComponent(family).replace(/%20/g, '+')
  const cut = DISPLAY_CUT[family]
  const axes = cut === undefined ? `wght@${weight}` : `opsz,wght@${cut},${weight}`
  return `https://fonts.googleapis.com/css2?family=${name}:${axes}&display=block`
}

/**
 * Sets the words as large as the column holds once the face has arrived. The
 * load listener is added before the photographer's own wait on the fonts, so
 * the fitted size is on the page when it is measured and photographed.
 */
function fitScript(area: { width: number; height: number }): string {
  return `<script>addEventListener('load',()=>{const text=document.querySelector('[data-role="headline"]').firstElementChild;text.getBoundingClientRect();document.fonts.ready.then(()=>{const box=text.getBoundingClientRect();const now=parseFloat(getComputedStyle(text).fontSize);const px=Math.floor(now*Math.min(${area.width}/box.width,${area.height}/box.height));text.style.fontSize=Math.max(${HEADLINE_MIN_PX},Math.min(${TYPE_MAX_PX},px))+'px'})})</script>`
}

/** The paper, the words on it and the script that fits them. The headline is never empty here. */
export function paperSide(input: {
  headline: string
  highlight: string
  textSide: Side
  markCorner: 'tl' | 'tr' | 'bl' | null
  brand: Brand
  weight: number
}): string {
  const { brand, textSide } = input
  const area = paperArea(input)
  const { lines, px } = paperHeadline({ ...input, area })
  const sheet = (shape: typeof FRONT, ground: string) =>
    `<div style="position:absolute;inset:0;background:${ground};clip-path:${tearPolygon(shape.edge, shape.swing, shape.seed, textSide)}"></div>`

  const ink = paperMarkerInk(brand).color
  const run = ({ text, marked }: PaperRun) => {
    if (!marked) return escapeHtml(text)
    const [lineHeight, foot] = HANGS.test(text) ? [1.12, 0.12] : [0.98, 0.07]
    return `<span data-role="highlight" style="display:inline-block;background:${brand.colors.accent};color:${ink};line-height:${lineHeight};padding:0 .14em ${foot}em;margin:.13em 0 .02em -.1em">${escapeHtml(text)}</span>`
  }
  const words = lines.map((line) => `<div>${line.map(run).join(' ')}</div>`).join('')

  return [
    `<div data-role="paper" style="position:absolute;inset:0;filter:drop-shadow(${textSide === 'left' ? '' : '-'}10px 0 14px rgba(30,18,8,.55))">`,
    sheet(UNDER, paperEdgeColour(brand)),
    sheet(FRONT, `linear-gradient(120deg,${brand.colors.surface},${brand.colors.background})`),
    '</div>',
    `<div data-role="headline" style="position:absolute;${textSide}:${TEXT_MARGIN_PX}px;top:${area.top}px;width:${area.width}px;height:${area.height}px;display:flex;align-items:center;text-align:left;white-space:nowrap;font-family:'${escapeHtml(brand.fonts.heading)}',serif;font-weight:${input.weight};letter-spacing:-0.015em;line-height:${TYPE_LINE_HEIGHT};color:${brand.colors.textPrimary}">`,
    `<div style="display:inline-block;font-size:${px}px">${words}</div></div>`,
    fitScript(area),
  ].join('')
}

/** The text's contrast on the paper: the lower of the two colours the sheet runs between. */
export function paperContrast(brand: Brand): number | null {
  const { textPrimary, surface, background } = brand.colors
  const onSurface = contrastRatio(textPrimary, surface)
  const onBackground = contrastRatio(textPrimary, background)
  return onSurface === null || onBackground === null ? null : Math.min(onSurface, onBackground)
}

/** Whether a box of the headline runs past the paper it sits on. */
export function pastThePaper(box: { x: number; width: number }, side: Side): boolean {
  return side === 'left'
    ? box.x + box.width > PAPER_TEXT_LIMIT_PX
    : box.x < THUMB_WIDTH - PAPER_TEXT_LIMIT_PX
}
