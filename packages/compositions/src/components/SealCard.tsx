import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  getRemotionEnvironment,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import { cardWords } from '@boom-busters/schemas'
import type { BrandKitTokens, SealCard as SealCardProps } from '@boom-busters/schemas'
import { loadBrandFonts } from '../fonts/load'
import { cardTitleLayout } from '../lib/card-title'
import {
  borderTicks,
  DIGIT_HEIGHT_EM,
  rosettePaths,
  sealNumberPx,
  tickWidth,
} from '../lib/engraving'
import { glyphAdvanceEm } from '../lib/graphic'
import { arrived } from '../lib/motion'
import { fixedTypeStyle, frameScale, inkOn, secondaryInkOn, withAlpha } from './brand'
import { CARD_ENTER_MS, CardWord } from './CardWord'
import { FADE_MS } from './ChapterCard'
import { GraphicBackdrop } from './GraphicBackdrop'

/**
 * The seal chapter card (decision 587): a certificate border round the frame,
 * the card's number in a giant banknote seal, the title in heavy type and a
 * tick per card. There is no picture. The seal sits beside the title, and
 * above it on a tall frame.
 *
 * The lines draw on, the seal lands as its ring closes, the title arrives word
 * by word, and then nothing moves. It fades out over `FADE_MS` like every
 * other card, so the shot underneath changes while the card is opaque.
 *
 * Everything is laid out in 1080p units (the shorter side is 1080) and scaled
 * once, so a preview draws the same card as the render.
 */

const DRAW_MS = 700
const SEAL_FROM_MS = 450
/** The card's type is never lighter than this, whatever weight the role carries. */
const HEAVY = 800
const LINE_HEIGHT = 1.08
/** Type this big is set a little tighter than the role's own spacing, em. */
const TITLE_TRACKING = -0.02

const BORDER_INSET = 40
const BORDER_BAND = 30
/** Where the words start: clear of the border's inner line. */
const MARGIN = 140
const RING = { radius: 352, swing: 44, lobes: 30, strands: 6 }
const RING_REACH = RING.radius + RING.swing
const DISC_RADIUS = 272
/** Clear air between the ring and the title. */
const SEAL_GAP = 44
/** Tabular digits run wider than a face's average glyph. */
const DIGIT_EM = 0.64
const TICK = { width: 56, height: 14, gap: 14, line: 2 }

const RING_PATHS = rosettePaths(RING)

/**
 * The drawn width of the title, in em, once its face is in; null until then.
 * The layout sizes type by an average letter, and a title heavy in m and w is a
 * tenth wider than that, enough to run into the ring. `offsetWidth` ignores the
 * transforms the player and the words carry.
 */
function useDrawnWidthEm(title: string, typography: BrandKitTokens['typography']) {
  const ref = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState<{ em: number | null; loaded: boolean }>({
    em: null,
    loaded: false,
  })
  // A render holds its frame until the title is sized by its own face.
  const [hold] = useState(() =>
    getRemotionEnvironment().isRendering ? delayRender('Sizing the chapter title') : null,
  )
  useLayoutEffect(() => {
    let live = true
    const measure = (loaded: boolean) => {
      const block = ref.current
      if (!live || !block) return
      const width = block.offsetWidth
      const em = width === 0 ? null : width / parseFloat(getComputedStyle(block).fontSize)
      setDrawn({ em, loaded })
    }
    measure(false)
    const settled = () => measure(true)
    // A failed face has already failed the render; the console draws a fallback.
    loadBrandFonts(typography).then(settled, settled)
    return () => {
      live = false
    }
  }, [title, typography])
  // After the commit that drew the title at its size, or when the card leaves.
  useLayoutEffect(() => {
    if (drawn.loaded && hold !== null) continueRender(hold)
  }, [drawn.loaded, hold])
  useLayoutEffect(
    () => () => {
      if (hold !== null) continueRender(hold)
    },
    [hold],
  )
  return { ref, widthEm: drawn.em }
}

export function SealCard({
  title,
  card,
  brand,
  durationInFrames,
}: {
  title: string
  card: SealCardProps
  brand: BrandKitTokens
  durationInFrames: number
}) {
  const frame = useCurrentFrame()
  const video = useVideoConfig()
  const scale = frameScale(video.width, video.height)
  const width = video.width / scale
  const height = video.height / scale
  const tall = height > width
  const { colors, typography, look } = brand

  const tMs = (frame / video.fps) * 1000
  const totalMs = (durationInFrames / video.fps) * 1000
  const opacity = Math.min(
    arrived(tMs, 0, CARD_ENTER_MS),
    1 - arrived(tMs, totalMs - FADE_MS, FADE_MS),
  )

  const ink = inkOn(colors.background, colors)
  const softInk = secondaryInkOn(colors.background, colors)
  const heading = {
    ...typography.heading,
    weight: Math.max(typography.heading.weight, HEAVY),
    letterSpacing: typography.heading.letterSpacing + TITLE_TRACKING,
  }
  const numbers = {
    ...typography.numbers,
    weight: Math.max(typography.numbers.weight, HEAVY),
    letterSpacing: 0,
  }

  const seal = tall ? { x: width / 2, y: 620 } : { x: width - BORDER_INSET - 480, y: height / 2 }
  const column = tall ? width - MARGIN * 2 : seal.x - RING_REACH - SEAL_GAP - MARGIN

  const words = cardWords(title)
  const layout = cardTitleLayout(
    words.map((word) => word.text),
    {
      width: column,
      height: 560,
      maxPx: 150,
      glyphEm: glyphAdvanceEm(heading),
      lineHeight: LINE_HEIGHT,
    },
  )

  const { ref, widthEm } = useDrawnWidthEm(title, typography)
  const titlePx = widthEm === null ? layout.px : Math.min(layout.px, (column * 0.99) / widthEm)

  const drawn = arrived(tMs, 0, DRAW_MS)
  const landed = arrived(tMs, SEAL_FROM_MS, CARD_ENTER_MS)
  const counted = arrived(tMs, (words.at(-1)?.atMs ?? 0) + CARD_ENTER_MS, CARD_ENTER_MS)
  // Whole once drawn: a dash as long as its path can leave a seam at the join.
  const drawOn: { pathLength?: number; strokeDasharray?: string; strokeDashoffset?: number } =
    drawn < 1 ? { pathLength: 1, strokeDasharray: '1 1', strokeDashoffset: 1 - drawn } : {}

  const border = { width: width - BORDER_INSET * 2, height: height - BORDER_INSET * 2 }
  const numberPx = sealNumberPx(
    card.number,
    DISC_RADIUS,
    Math.max(DIGIT_EM, glyphAdvanceEm(numbers)),
  )
  const tick = tickWidth(card.total, column, TICK.gap, TICK.width)

  const tickStyle = (state: 'past' | 'current' | 'next'): CSSProperties => ({
    width: tick * scale,
    height: TICK.height * scale,
    flexShrink: 0,
    boxSizing: 'border-box',
    border: `${TICK.line * scale}px solid ${state === 'current' ? colors.accent : softInk}`,
    ...(state === 'current' ? { backgroundColor: colors.accent } : {}),
    // One engraved line through the middle of a chapter already seen.
    ...(state === 'past'
      ? {
          backgroundImage: `linear-gradient(${ink}, ${ink})`,
          backgroundSize: `100% ${4 * scale}px`,
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }
      : {}),
  })

  return (
    <AbsoluteFill style={{ opacity }}>
      <GraphicBackdrop
        colors={colors}
        {...(look.graphicGround !== undefined ? { ground: look.graphicGround } : {})}
      >
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${width} ${height}`}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        >
          <g transform={`translate(${BORDER_INSET} ${BORDER_INSET})`} fill="none" stroke={ink}>
            <rect width={border.width} height={border.height} strokeWidth={5} {...drawOn} />
            <rect
              x={BORDER_BAND}
              y={BORDER_BAND}
              width={border.width - BORDER_BAND * 2}
              height={border.height - BORDER_BAND * 2}
              strokeWidth={3}
              {...drawOn}
            />
            <g opacity={landed}>
              <path
                d={borderTicks({ ...border, band: BORDER_BAND, gap: 12 })}
                stroke={softInk}
                strokeWidth={4}
              />
              {[0, border.width - BORDER_BAND].flatMap((x) =>
                [0, border.height - BORDER_BAND].map((y) => (
                  <rect
                    key={`${x} ${y}`}
                    x={x + 7}
                    y={y + 7}
                    width={BORDER_BAND - 14}
                    height={BORDER_BAND - 14}
                    fill={ink}
                    stroke="none"
                  />
                )),
              )}
            </g>
          </g>
          <g transform={`translate(${seal.x} ${seal.y})`}>
            <g fill="none" stroke={withAlpha(ink, 0.85)} strokeWidth={2.6}>
              {RING_PATHS.map((d) => (
                <path key={d} d={d} {...drawOn} />
              ))}
            </g>
            <g opacity={landed} transform={`scale(${0.94 + 0.06 * landed})`}>
              <circle r={DISC_RADIUS + 24} fill={colors.background} stroke={ink} strokeWidth={6} />
              <circle r={DISC_RADIUS} fill={colors.accent} stroke={ink} strokeWidth={4} />
              <text
                y={(numberPx * DIGIT_HEIGHT_EM) / 2}
                textAnchor="middle"
                fill={inkOn(colors.accent, colors)}
                style={fixedTypeStyle(numbers, numberPx)}
              >
                {card.number}
              </text>
            </g>
          </g>
        </svg>
        <div
          style={{
            position: 'absolute',
            left: MARGIN * scale,
            width: column * scale,
            top: tall ? (seal.y + RING_REACH + 90) * scale : 0,
            bottom: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: tall ? 'flex-start' : 'center',
            color: ink,
          }}
        >
          <div
            ref={ref}
            style={{
              ...fixedTypeStyle(heading, titlePx, scale),
              width: 'max-content',
              // Tabular figures would also set a hyphen as wide as a digit.
              fontVariantNumeric: 'lining-nums',
              lineHeight: LINE_HEIGHT,
              whiteSpace: 'nowrap',
            }}
          >
            {layout.lines.map((line, at) => (
              <div key={at}>
                {line.flatMap((index, i) => {
                  const word = <CardWord key={index} word={words[index]!} tMs={tMs} scale={scale} />
                  return i === 0 ? [word] : [' ', word]
                })}
              </div>
            ))}
          </div>
          <div
            style={{
              display: 'flex',
              gap: TICK.gap * scale,
              marginTop: 64 * scale,
              opacity: counted,
            }}
          >
            {Array.from({ length: card.total }, (_, index) => {
              const state =
                index + 1 === card.number ? 'current' : index + 1 < card.number ? 'past' : 'next'
              return <div key={index} data-tick={state} style={tickStyle(state)} />
            })}
          </div>
        </div>
      </GraphicBackdrop>
    </AbsoluteFill>
  )
}
