import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SETTINGS,
  resolveBrandKit,
  type BrandKitTokens,
  type TimelineSlot,
} from '@boom-busters/schemas'
import { groundAt } from '../lib/ground'
import { KaraokeCaptions } from './KaraokeCaptions'
import { LowerThird } from './LowerThird'
import { Watermark } from './Watermark'

vi.mock('remotion', () => ({
  AbsoluteFill: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
  Img: () => <span />,
  useCurrentFrame: () => 30,
  useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080 }),
}))

/**
 * Text drawn straight on the picture (captions, the wordmark, the minimal
 * lower third) sits over footage or over a graphic drawn on the brand
 * background. On a light channel the two need opposite inks (decision 492).
 */

const dark = resolveBrandKit(DEFAULT_SETTINGS)
const light: BrandKitTokens = (() => {
  const kit = structuredClone(dark)
  kit.colors = {
    ...kit.colors,
    primary: '#0f172a',
    accent: '#14b8a6',
    background: '#f6f5f1',
    surface: '#ffffff',
    textPrimary: '#0f172a',
    textSecondary: '#475569',
    captionHighlight: '#f59e0b',
  }
  return kit
})()

const WORDS = [
  { text: 'spoken', startMs: 900, endMs: 1100, timestampMs: null, confidence: null },
  { text: 'later', startMs: 1100, endMs: 1400, timestampMs: null, confidence: null },
]

function slot(kind: string, startMs: number, durationMs: number): TimelineSlot {
  return { startMs, durationMs, payload: { kind } } as unknown as TimelineSlot
}

describe('groundAt', () => {
  const slots = [
    slot('image', 0, 4000),
    slot('chart', 4000, 3000),
    slot('video', 6500, 3000), // dissolves in over the chart's last half second
    slot('graphic-code', 9500, 2000),
  ]

  it('is footage over a photo or clip and graphic over anything drawn on the brand', () => {
    expect(groundAt(slots, 1000)).toBe('footage')
    expect(groundAt(slots, 5000)).toBe('graphic')
    expect(groundAt(slots, 10_000)).toBe('graphic')
  })

  it('follows the incoming slot through a dissolve', () => {
    expect(groundAt(slots, 6800)).toBe('footage')
  })

  it('is graphic where no slot covers the frame: the brand background shows', () => {
    expect(groundAt(slots, 20_000)).toBe('graphic')
  })
})

describe('text on the picture, on a light channel', () => {
  it('draws captions dark with a light halo over a graphic', () => {
    const html = renderToStaticMarkup(
      <KaraokeCaptions words={WORDS} brand={light} ground="graphic" />,
    )
    expect(html).toContain('color:#0f172a')
    expect(html).toContain('color:#f59e0b')
    expect(html).not.toContain('rgba(0,0,0')
    expect(html).toContain('#f6f5f1')
  })

  it('draws captions light with the black shadow over footage', () => {
    const html = renderToStaticMarkup(
      <KaraokeCaptions words={WORDS} brand={light} ground="footage" />,
    )
    expect(html).toContain('color:#f6f5f1')
    expect(html).toContain('rgba(0,0,0,0.85)')
  })

  it('draws the wordmark dark over a graphic and light over footage', () => {
    expect(renderToStaticMarkup(<Watermark brand={light} ground="graphic" />)).toContain(
      'color:#0f172a',
    )
    expect(renderToStaticMarkup(<Watermark brand={light} ground="footage" />)).toContain(
      'color:#f6f5f1',
    )
  })

  it('draws the minimal lower third dark over a graphic', () => {
    const kit = { ...light, look: { ...light.look, lowerThirdVariant: 'minimal' as const } }
    const html = renderToStaticMarkup(
      <LowerThird
        title="Markus Braun"
        subtitle="CEO"
        brand={kit}
        durationInFrames={90}
        ground="graphic"
      />,
    )
    expect(html).toMatch(/[;"]color:#0f172a/)
    expect(html).not.toContain('rgba(0,0,0')
  })
})

describe('text on the picture, on a dark channel', () => {
  it('is drawn the same over a graphic as over footage', () => {
    expect(
      renderToStaticMarkup(<KaraokeCaptions words={WORDS} brand={dark} ground="graphic" />),
    ).toBe(renderToStaticMarkup(<KaraokeCaptions words={WORDS} brand={dark} ground="footage" />))
    expect(renderToStaticMarkup(<Watermark brand={dark} ground="graphic" />)).toBe(
      renderToStaticMarkup(<Watermark brand={dark} ground="footage" />),
    )
    const kit = { ...dark, look: { ...dark.look, lowerThirdVariant: 'minimal' as const } }
    expect(
      renderToStaticMarkup(
        <LowerThird title="A" subtitle="B" brand={kit} durationInFrames={90} ground="graphic" />,
      ),
    ).toBe(
      renderToStaticMarkup(
        <LowerThird title="A" subtitle="B" brand={kit} durationInFrames={90} ground="footage" />,
      ),
    )
  })
})
