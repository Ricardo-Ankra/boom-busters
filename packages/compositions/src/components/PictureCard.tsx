import type { CSSProperties } from 'react'
import { AbsoluteFill, Img, useCurrentFrame, useVideoConfig } from 'remotion'
import { cardWords } from '@boom-busters/schemas'
import type { BrandKitTokens, PictureCard as PictureCardProps } from '@boom-busters/schemas'
import { cardTitleLayout, highlightedWords } from '../lib/card-title'
import { mediaCrossOrigin } from '../lib/cross-origin'
import { glyphAdvanceEm } from '../lib/graphic'
import { easeInOut } from '../lib/motion'
import { contrast, fixedTypeStyle, frameScale, inkOn, withAlpha } from './brand'
import { FADE_MS } from './ChapterCard'
import { GraphicBackdrop } from './GraphicBackdrop'

/**
 * The picture chapter card (decision 572): the card's number, the title in
 * bold with a highlighter over its last words, and a still from the chapter
 * behind a torn edge. A row of ticks says how far through the film this is.
 * On a tall frame the picture sits above the words.
 *
 * It fades out over `FADE_MS` like every other card, inside the compiler's
 * chapter overlap, so the shot underneath changes while the card is opaque.
 */

const ENTER_MS = 350
const HIGHLIGHT_MS = 450
/** Nothing on the card is lighter than bold, whatever weight the role carries. */
const BOLD = 700
const LINE_HEIGHT = 1.1

/** The torn edges, as fractions of the picture's own box. */
const TORN_LEFT = 'polygon(7% 0, 100% 0, 100% 100%, 0 100%, 3% 82%, 1% 63%, 5% 41%, 2% 22%)'
const TORN_BOTTOM = 'polygon(0 0, 100% 0, 100% 93%, 82% 100%, 63% 97%, 41% 99%, 22% 95%, 0 98%)'

/** One pass of a highlighter: rough at both ends, a little off level. */
const HIGHLIGHTER =
  'M 1 9 L 14 5 L 33 8 L 52 3 L 71 6 L 88 2 L 99 6 L 98 24 L 100 41 L 98.4 58 L 99.6 77 L 98 93 L 80 97 L 61 94 L 42 98 L 22 95 L 2 98 L 0.6 80 L 1.8 61 L 0 43 L 1.6 26 Z'

/** How far through `[from, from + length]` the card is, eased, 0 to 1. */
const arrived = (tMs: number, fromMs: number, lengthMs: number) =>
  easeInOut(Math.min(1, Math.max(0, (tMs - fromMs) / lengthMs)))

/** `over` at `alpha` on `under`, as the colour the eye meets. */
function mix(under: string, over: string, alpha: number): string {
  const at = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  return `#${[0, 1, 2]
    .map((i) => Math.round(at(under, i) * (1 - alpha) + at(over, i) * alpha))
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`
}

/** As strong as the highlighter can be while the words on it still read. */
export function highlighterAlpha(ground: string, accent: string, ink: string): number {
  for (let alpha = 0.62; alpha > 0.2; alpha -= 0.06) {
    if (contrast(ink, mix(ground, accent, alpha)) >= 4.5) return alpha
  }
  return 0.2
}

export function PictureCard({
  title,
  card,
  brand,
  durationInFrames,
}: {
  title: string
  card: PictureCardProps
  brand: BrandKitTokens
  durationInFrames: number
}) {
  const frame = useCurrentFrame()
  const { fps, width, height } = useVideoConfig()
  const scale = frameScale(width, height)
  const { colors, typography, look } = brand
  const tall = height > width

  const tMs = (frame / fps) * 1000
  const totalMs = (durationInFrames / fps) * 1000
  const opacity = Math.min(arrived(tMs, 0, ENTER_MS), 1 - arrived(tMs, totalMs - FADE_MS, FADE_MS))

  const ink = inkOn(colors.background, colors)
  // Set at 230 px the number is large type, which needs 3:1.
  const numberInk = contrast(colors.accent, colors.background) >= 3 ? colors.accent : ink
  const heading = { ...typography.heading, weight: Math.max(typography.heading.weight, BOLD) }
  const numbers = { ...typography.numbers, weight: Math.max(typography.numbers.weight, BOLD) }

  const src = card.src?.url
  const words = cardWords(title)
  const margin = 110 * scale
  const layout = cardTitleLayout(
    words.map((word) => word.text),
    {
      width: tall || !src ? width - margin * 2 : width * 0.54 - margin - 40 * scale,
      height: 470 * scale,
      maxPx: 128 * scale,
      glyphEm: glyphAdvanceEm(heading),
      lineHeight: LINE_HEIGHT,
    },
  )
  const marked = highlightedWords(layout.lines)
  const lastWordMs = words.at(-1)?.atMs ?? 0
  const swept = arrived(tMs, lastWordMs + 300, HIGHLIGHT_MS)

  const drawWord = (index: number) => {
    const word = words[index]!
    const shown = arrived(tMs, word.atMs, ENTER_MS)
    return (
      <span
        key={index}
        style={{
          position: 'relative',
          display: 'inline-block',
          opacity: shown,
          transform: `translateY(${24 * scale * (1 - shown)}px)`,
        }}
      >
        {word.text}
      </span>
    )
  }
  const spaced = (indexes: readonly number[]) =>
    indexes.flatMap((index, at) => (at === 0 ? [drawWord(index)] : [' ', drawWord(index)]))

  const pictureBox: CSSProperties = tall
    ? { left: 0, top: 0, width: '100%', height: '46%', clipPath: TORN_BOTTOM }
    : { right: 0, top: 0, width: '46%', height: '100%', clipPath: TORN_LEFT }
  const rise = arrived(tMs, 0, ENTER_MS)

  return (
    <AbsoluteFill style={{ opacity }}>
      <GraphicBackdrop
        colors={colors}
        {...(look.graphicGround !== undefined ? { ground: look.graphicGround } : {})}
      >
        {src ? (
          <div style={{ position: 'absolute', overflow: 'hidden', ...pictureBox }}>
            <Img
              src={src}
              crossOrigin={mediaCrossOrigin()}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: `scale(${1.02 + 0.05 * Math.min(1, tMs / totalMs)})`,
              }}
            />
          </div>
        ) : null}
        <div
          style={{
            position: 'absolute',
            left: margin,
            right: margin,
            top: tall && src ? '46%' : 0,
            bottom: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            color: ink,
          }}
        >
          <div
            style={{
              ...fixedTypeStyle(numbers, 230, scale),
              lineHeight: 0.9,
              color: numberInk,
              marginBottom: 26 * scale,
              transform: `translateY(${30 * scale * (1 - rise)}px)`,
            }}
          >
            {card.number}
          </div>
          <div
            style={{
              ...fixedTypeStyle(heading, layout.px),
              lineHeight: LINE_HEIGHT,
              whiteSpace: 'nowrap',
            }}
          >
            {layout.lines.map((line, at) => {
              const last = at === layout.lines.length - 1
              const plain = last ? line.filter((index) => !marked.includes(index)) : line
              return (
                <div key={at}>
                  {spaced(plain)}
                  {last && plain.length > 0 ? ' ' : null}
                  {last && marked.length > 0 ? (
                    // One box round the marked words, so the stroke is as wide
                    // as they really draw.
                    <span style={{ position: 'relative', display: 'inline-block' }}>
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{
                          position: 'absolute',
                          left: '-0.12em',
                          top: '0.1em',
                          width: 'calc(100% + 0.24em)',
                          height: '0.96em',
                          clipPath: `inset(0 ${(1 - swept) * 100}% 0 0)`,
                        }}
                      >
                        <path
                          d={HIGHLIGHTER}
                          fill={withAlpha(
                            colors.accent,
                            highlighterAlpha(colors.background, colors.accent, ink),
                          )}
                        />
                      </svg>
                      {spaced(marked)}
                    </span>
                  ) : null}
                </div>
              )
            })}
          </div>
          <div style={{ display: 'flex', gap: 12 * scale, marginTop: 44 * scale }}>
            {Array.from({ length: card.total }, (_, index) => (
              <div
                key={index}
                style={{
                  width: 54 * scale,
                  height: 10 * scale,
                  boxSizing: 'border-box',
                  border: `${2 * scale}px solid ${index + 1 === card.number ? numberInk : ink}`,
                  backgroundColor:
                    index + 1 === card.number
                      ? numberInk
                      : index + 1 < card.number
                        ? withAlpha(ink, 0.35)
                        : 'transparent',
                }}
              />
            ))}
          </div>
        </div>
      </GraphicBackdrop>
    </AbsoluteFill>
  )
}
