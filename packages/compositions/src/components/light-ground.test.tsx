import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, resolveBrandKit, type BrandKitTokens } from '@boom-busters/schemas'
import { inkOn, inkOnFootage, secondaryInkOn, secondaryInkOnFootage } from './brand'
import { TitledCard } from './ChapterCard'
import { KaraokeCaptions } from './KaraokeCaptions'
import { LowerThird } from './LowerThird'
import { Watermark } from './Watermark'

vi.mock('remotion', () => ({
  AbsoluteFill: ({ children, style }: { children?: unknown; style?: object }) => (
    <div style={style}>{children as never}</div>
  ),
  Img: () => <span />,
  useCurrentFrame: () => 30,
  useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080 }),
}))

/**
 * A channel can choose a light ground: an off-white background with dark text.
 * The house overlays were drawn for light text, so text that sits on the
 * `primary` panel or straight on footage would go dark on dark. These pin that
 * such text picks a colour that reads, and that a dark channel, whose text
 * already reads everywhere, renders exactly as before.
 */

const dark = resolveBrandKit(DEFAULT_SETTINGS)

function lightKit(look: Partial<BrandKitTokens['look']> = {}): BrandKitTokens {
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
  kit.look = { ...kit.look, ...look }
  return kit
}

describe('ink on a ground', () => {
  it('keeps the dark channel on its own text colours', () => {
    const c = dark.colors
    expect(inkOn(c.primary, c)).toBe(c.textPrimary)
    expect(inkOn(c.background, c)).toBe(c.textPrimary)
    expect(inkOnFootage(c)).toBe(c.textPrimary)
    expect(secondaryInkOn(c.primary, c)).toBe(c.textSecondary)
    expect(secondaryInkOnFootage(c)).toBe(c.textSecondary)
  })

  it('puts the light channel in its off-white on the navy panel and on footage', () => {
    const c = lightKit().colors
    expect(inkOn(c.primary, c)).toBe('#f6f5f1')
    expect(inkOn(c.background, c)).toBe('#0f172a')
    expect(inkOnFootage(c)).toBe('#f6f5f1')
    expect(secondaryInkOn(c.surface, c)).toBe('#475569')
    expect(secondaryInkOn(c.primary, c)).not.toBe('#475569')
    expect(secondaryInkOnFootage(c)).not.toBe('#475569')
  })
})

describe('overlays on a light ground', () => {
  it('draws the full chapter card title light on the navy panel', () => {
    const html = renderToStaticMarkup(
      <TitledCard title="The Fall" brand={lightKit()} durationInFrames={90} />,
    )
    expect(html).toContain('color:#f6f5f1')
  })

  it('draws the corner chapter chip light on the navy panel', () => {
    const html = renderToStaticMarkup(
      <TitledCard
        title="The Fall"
        brand={lightKit({ chapterCardVariant: 'corner' })}
        durationInFrames={90}
      />,
    )
    expect(html).toContain('color:#f6f5f1')
  })

  it('draws the bar lower third light on the navy panel', () => {
    const html = renderToStaticMarkup(
      <LowerThird
        title="Adam Neumann"
        subtitle="Founder"
        brand={lightKit()}
        durationInFrames={90}
      />,
    )
    expect(html).toContain(';color:#f6f5f1')
    // Only the panel itself is navy (`background-color`); no text is.
    expect(html).not.toMatch(/[;"]color:#0f172a/)
  })

  it('draws unspoken caption words light over footage', () => {
    const html = renderToStaticMarkup(
      <KaraokeCaptions
        words={[
          { text: 'spoken', startMs: 900, endMs: 1100, timestampMs: null, confidence: null },
          { text: 'later', startMs: 1100, endMs: 1400, timestampMs: null, confidence: null },
        ]}
        brand={lightKit()}
      />,
    )
    expect(html).toContain('color:#f59e0b')
    expect(html).toContain('color:#f6f5f1')
    expect(html).not.toMatch(/[;"]color:#0f172a/)
  })

  it('draws the wordmark watermark light over footage', () => {
    const html = renderToStaticMarkup(<Watermark brand={lightKit()} />)
    expect(html).toContain('color:#f6f5f1')
  })
})

describe('overlays on the dark ground are unchanged', () => {
  it('still draws chapter card, lower third and captions in textPrimary', () => {
    const t = dark.colors.textPrimary
    expect(
      renderToStaticMarkup(<TitledCard title="The Fall" brand={dark} durationInFrames={90} />),
    ).toContain(`color:${t}`)
    expect(
      renderToStaticMarkup(
        <LowerThird title="Adam Neumann" subtitle="Founder" brand={dark} durationInFrames={90} />,
      ),
    ).toContain(`color:${dark.colors.textSecondary}`)
    expect(
      renderToStaticMarkup(
        <KaraokeCaptions
          words={[
            { text: 'spoken', startMs: 900, endMs: 1100, timestampMs: null, confidence: null },
            { text: 'later', startMs: 1100, endMs: 1400, timestampMs: null, confidence: null },
          ]}
          brand={dark}
        />,
      ),
    ).toContain(`color:${t}`)
  })
})
