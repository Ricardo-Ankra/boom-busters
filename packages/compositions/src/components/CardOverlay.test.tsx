// @vitest-environment jsdom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { CardCode } from '@boom-busters/schemas'
import { GRAPHIC_CODE_VERSION } from '@boom-busters/schemas'
import { FIXTURE_BRAND } from '../fixtures/timeline'
import { CardOverlay } from './CardOverlay'
import { contrast } from './brand'
import { highlighterAlpha } from './PictureCard'

/** Stubbed clock, as in GraphicCode.test.tsx: the frame is the test's to set. */
const clock = vi.hoisted(() => ({ frame: 0 }))

vi.mock('remotion', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    // The real one reads the clock from Remotion's own context.
    Img: (props: { src: string }) => <img src={props.src} alt="" />,
    useCurrentFrame: () => clock.frame,
    useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080, durationInFrames: 120 }),
  }
})
vi.mock('../fonts/load', () => ({ loadBrandFonts: () => Promise.resolve() }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []

async function mount(element: ReactElement) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(element)
  })
  return host
}

let errors: MockInstance<typeof console.error>

beforeEach(() => {
  clock.frame = 0
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount()
    })
  }
  document.body.innerHTML = ''
  errors.mockRestore()
})

const WORDS_CODE: CardCode = {
  version: GRAPHIC_CODE_VERSION,
  compiled:
    "function Graphic(props) { return React.createElement('div', null, props.words.map(function (w) { return w.text }).join(' ')) }",
  title: 'The Card Title',
  words: [
    { text: 'one', atMs: 0 },
    { text: 'two', atMs: 400 },
  ],
  durationMs: 4000,
}

const THROWING_CODE: CardCode = {
  ...WORDS_CODE,
  compiled: 'function Graphic() { throw new Error("boom") }',
}

describe('CardOverlay', () => {
  it('renders an overlay without code as TitledCard', async () => {
    clock.frame = 60
    const host = await mount(
      <CardOverlay title="Plain Title" brand={FIXTURE_BRAND} durationInFrames={120} />,
    )
    expect(host.textContent).toBe('Plain Title')
  })

  it('renders card code through the sandbox', async () => {
    const host = await mount(
      <CardOverlay
        title="The Card Title"
        code={WORDS_CODE}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />,
    )
    expect(host.textContent).toContain('one two')
  })

  it('falls back to TitledCard when card code throws', async () => {
    clock.frame = 60
    const host = await mount(
      <CardOverlay
        title="The Card Title"
        code={THROWING_CODE}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />,
    )
    expect(host.textContent).toBe('The Card Title')
    // TitledCard's `full` variant draws an accent rule above the title; GraphicTitleCard does not.
    expect(host.innerHTML).toContain(`height: ${4 * (1080 / 1080)}px`)
  })

  it('draws the picture card instead of card code, with its number and ticks (decision 572)', async () => {
    clock.frame = 80
    const host = await mount(
      <CardOverlay
        title="The Card Title"
        code={WORDS_CODE}
        pictureCard={{
          number: 2,
          total: 5,
          src: { r2Key: 'boom-busters/stills/a.png', url: 'https://signed.example/a.png' },
        }}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />,
    )
    expect(host.textContent).toBe('2The Card Title')
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://signed.example/a.png')
    expect(host.querySelectorAll('[style*="width: 54px"]')).toHaveLength(5)
  })

  it('draws the number and the title when the picture has no address', async () => {
    clock.frame = 80
    const host = await mount(
      <CardOverlay
        title="The Card Title"
        pictureCard={{ number: 1, total: 3, src: { r2Key: 'boom-busters/stills/a.png' } }}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />,
    )
    expect(host.textContent).toBe('1The Card Title')
    expect(host.querySelector('img')).toBeNull()
  })

  it('draws the seal card instead of card code, with its number and ticks (decision 587)', async () => {
    clock.frame = 80
    const host = await mount(
      <CardOverlay
        title="The Card Title"
        code={WORDS_CODE}
        sealCard={{ number: 2, total: 5 }}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />,
    )
    // The title is set on two lines, "The Card" over "Title".
    expect(host.textContent).toBe('2The CardTitle')
    expect(host.querySelector('img')).toBeNull()
    const ticks = [...host.querySelectorAll('[data-tick]')]
    expect(ticks.map((tick) => tick.getAttribute('data-tick'))).toEqual([
      'past',
      'current',
      'next',
      'next',
      'next',
    ])
  })

  it('draws the seal before the last word, holds still, then fades like every card', async () => {
    const at = async (frame: number) => {
      clock.frame = frame
      return mount(
        <CardOverlay
          title="The Card Title"
          sealCard={{ number: 2, total: 5 }}
          brand={FIXTURE_BRAND}
          durationInFrames={120}
        />,
      )
    }
    const early = await at(10)
    expect(early.querySelectorAll('[stroke-dasharray]').length).toBeGreaterThan(0)
    // Settled: every line whole, and nothing moves until the fade begins.
    const rest = await at(60)
    expect(rest.querySelector('[stroke-dasharray]')).toBeNull()
    // The border's two lines, its ticks and corners, and the ring's six strands.
    expect(rest.querySelectorAll('svg rect[stroke-width]')).toHaveLength(2)
    expect(rest.querySelectorAll('svg rect[stroke="none"]')).toHaveLength(4)
    expect(rest.querySelectorAll('svg path')).toHaveLength(7)
    expect(rest.querySelectorAll('svg circle')).toHaveLength(2)
    expect((await at(95)).innerHTML).toBe(rest.innerHTML)
    const end = await at(119)
    expect(Number((end.firstElementChild as HTMLElement).style.opacity)).toBeLessThan(0.1)
  })

  it('sets a hyphenated title without digit-wide gaps round the hyphen', async () => {
    clock.frame = 80
    const host = await mount(
      <CardOverlay
        title="The switch-off"
        sealCard={{ number: 4, total: 6 }}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />,
    )
    const word = [...host.querySelectorAll('span')].find((s) => s.textContent === 'switch-off')!
    const set = word.closest<HTMLElement>('[style*="font-family"]')!
    expect(set.style.fontVariantNumeric).toBe('lining-nums')
    expect(host.querySelector('text')!.style.fontVariantNumeric).toContain('tabular-nums')
  })

  it('keeps the number readable on the seal of a dark and a light channel', async () => {
    clock.frame = 80
    const light = {
      ...FIXTURE_BRAND,
      colors: {
        ...FIXTURE_BRAND.colors,
        accent: '#14b8a6',
        background: '#f6f5f1',
        surface: '#ffffff',
        textPrimary: '#0f172a',
      },
    }
    for (const brand of [FIXTURE_BRAND, light]) {
      const host = await mount(
        <CardOverlay
          title="The Card Title"
          sealCard={{ number: 12, total: 15 }}
          brand={brand}
          durationInFrames={120}
        />,
      )
      const fill = host.querySelector('text')!.getAttribute('fill')!
      expect(contrast(fill, brand.colors.accent)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the words on the highlighter readable on a dark and a light channel', () => {
    for (const [ground, accent, ink] of [
      ['#ecdcc0', '#b8561f', '#2b2119'],
      ['#0d1017', '#e8b26a', '#f4f1ea'],
    ] as const) {
      const alpha = highlighterAlpha(ground, accent, ink)
      const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
      const mixed = [0, 1, 2]
        .map((i) => Math.round(part(ground, i) * (1 - alpha) + part(accent, i) * alpha))
        .map((channel) => channel.toString(16).padStart(2, '0'))
        .join('')
      expect(contrast(ink, `#${mixed}`)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('fades a code card out over its last 700 ms', async () => {
    const element = (
      <CardOverlay
        title="The Card Title"
        code={WORDS_CODE}
        brand={FIXTURE_BRAND}
        durationInFrames={120}
      />
    )
    clock.frame = 60
    const mid = await mount(element)
    expect((mid.firstElementChild as HTMLElement).style.opacity).toBe('1')

    clock.frame = 119
    const end = await mount(element)
    expect(Number((end.firstElementChild as HTMLElement).style.opacity)).toBeLessThan(0.1)
  })
})
