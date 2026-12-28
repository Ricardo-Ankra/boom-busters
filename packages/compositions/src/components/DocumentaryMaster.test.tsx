import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Timeline, TimelineSlot } from '@boom-busters/schemas'
import { FIXTURE_BRAND, FIXTURE_TIMELINE } from '../fixtures/timeline'
import { msToFrames } from '../lib/motion'
import { DocumentaryMaster, GRADE_FILTER, SlotView } from './DocumentaryMaster'

describe('GRADE_FILTER (decision 287)', () => {
  it('leaves an ungraded film alone', () => {
    expect(GRADE_FILTER.none).toBeUndefined()
  })

  it('mutes photographs, and strong goes further', () => {
    expect(GRADE_FILTER.muted).toMatch(/saturate\(0\.\d+\)/)
    const sat = (f: string | undefined) => Number(/saturate\(([\d.]+)\)/.exec(f ?? '')?.[1])
    expect(sat(GRADE_FILTER.strong)).toBeLessThan(sat(GRADE_FILTER.muted))
  })
})

/**
 * `SlotView` reads `useCurrentFrame`/`useVideoConfig`, which only resolve
 * inside a mounted composition; the two are stubbed here rather than
 * bundling the whole master through headless Chrome for a check that is
 * really about one inline style. The three payload renderers are mocked
 * out too — this suite is about the wrapper around them, not their own
 * markup, which the snapshot suite already renders for real.
 */
const frameState = vi.hoisted(() => ({ frame: 0 }))

vi.mock('remotion', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    // A Sequence needs a registered composition; here it only passes its children through.
    Sequence: ({ children }: { children?: ReactNode }) => <>{children}</>,
    useCurrentFrame: () => frameState.frame,
    useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080, durationInFrames: 120 }),
  }
})
vi.mock('./KenBurnsImage', () => ({ KenBurnsImage: () => <div data-testid="image" /> }))
vi.mock('./StockClip', () => ({ StockClip: () => <div data-testid="video" /> }))
vi.mock('./ChartReveal', () => ({ ChartReveal: () => <div data-testid="chart" /> }))
vi.mock('./GraphicCode', () => ({ GraphicCode: () => <div data-testid="graphic-code" /> }))
vi.mock('./CardOverlay', () => ({
  CardOverlay: (props: { title: string; pictureCard?: object; sealCard?: object }) => (
    <div data-testid="card">
      {JSON.stringify({ picture: props.pictureCard ?? null, seal: props.sealCard ?? null })}
    </div>
  ),
}))

const IMAGE_SLOT: TimelineSlot = {
  type: 'stock',
  startMs: 0,
  durationMs: 4000,
  transition: 'cut',
  motion: { kind: 'kenburns', direction: 'in', intensity: 0.1 },
  payload: { kind: 'image', src: { r2Key: 'x', url: 'https://example.com/image.png' } },
}

const VIDEO_SLOT: TimelineSlot = {
  type: 'stock',
  startMs: 0,
  durationMs: 4000,
  transition: 'cut',
  motion: { kind: 'static' },
  payload: {
    kind: 'video',
    src: { r2Key: 'y', url: 'https://example.com/clip.mp4' },
    muted: true,
  },
}

const CHART_SLOT: TimelineSlot = {
  type: 'chart',
  startMs: 0,
  durationMs: 4000,
  transition: 'cut',
  motion: { kind: 'draw-on' },
  payload: {
    kind: 'chart',
    chartKind: 'line',
    series: [
      {
        label: 'Share price',
        unit: '€',
        points: [
          { x: 'a', y: 1 },
          { x: 'b', y: 2 },
        ],
      },
    ],
    dataRefs: ['01HQ00000000000000000000AA'],
    takeaway: 'Nine days.',
    reveal: 'draw-on',
  },
}

const GRAPHIC_CODE_SLOT: TimelineSlot = {
  type: 'graphic',
  startMs: 0,
  durationMs: 4000,
  transition: 'cut',
  motion: { kind: 'static' },
  payload: {
    kind: 'graphic-code',
    version: 1,
    compiled: 'function Graphic() { return null }',
    title: 'Four billion, on paper',
    words: [],
    durationMs: 4000,
    logos: {},
    claimIds: [],
  },
}

describe('SlotView grade wrapper (spec §10, decision 287 final review)', () => {
  // `resolveBrandKit` already defaults an unset preset to 'muted', so the
  // fixture brand is graded as it stands.
  const gradedBrand = FIXTURE_BRAND
  const ungradedBrand = {
    ...FIXTURE_BRAND,
    look: { ...FIXTURE_BRAND.look, gradePreset: undefined },
  }

  it('wraps an image slot in the grade filter', () => {
    const markup = renderToStaticMarkup(<SlotView slot={IMAGE_SLOT} brand={gradedBrand} />)
    expect(markup).toContain(`filter:${GRADE_FILTER.muted}`)
  })

  it('wraps a video slot in the grade filter', () => {
    const markup = renderToStaticMarkup(<SlotView slot={VIDEO_SLOT} brand={gradedBrand} />)
    expect(markup).toContain(`filter:${GRADE_FILTER.muted}`)
  })

  it('never grades a chart', () => {
    const markup = renderToStaticMarkup(<SlotView slot={CHART_SLOT} brand={gradedBrand} />)
    expect(markup).not.toContain('filter:')
  })

  it('carries no filter on any slot once the brand sets no grade', () => {
    for (const slot of [IMAGE_SLOT, VIDEO_SLOT, CHART_SLOT]) {
      const markup = renderToStaticMarkup(<SlotView slot={slot} brand={ungradedBrand} />)
      expect(markup).not.toContain('filter:')
    }
  })
})

describe('SlotView dispatch (decision 295)', () => {
  it("draws the designer's code with GraphicCode, and never grades it", () => {
    const markup = renderToStaticMarkup(<SlotView slot={GRAPHIC_CODE_SLOT} brand={FIXTURE_BRAND} />)
    expect(markup).toContain('data-testid="graphic-code"')
    expect(markup).not.toContain('filter:')
  })
})

describe('SlotView punch wrapper (playbook Shorts, spec 4.5)', () => {
  const PUNCH_SLOT: TimelineSlot = {
    ...IMAGE_SLOT,
    motion: { kind: 'punch', scale: 1.15, durationMs: 250 },
  }
  const scaleOf = (markup: string) => /transform:scale\(([\d.]+)\)/.exec(markup)?.[1]

  it('starts at scale 1 at the cut and holds the punch scale from 250 ms on', () => {
    frameState.frame = 0
    expect(
      scaleOf(renderToStaticMarkup(<SlotView slot={PUNCH_SLOT} brand={FIXTURE_BRAND} />)),
    ).toBe('1')
    frameState.frame = 9
    expect(
      scaleOf(renderToStaticMarkup(<SlotView slot={PUNCH_SLOT} brand={FIXTURE_BRAND} />)),
    ).toBe('1.15')
    frameState.frame = 0
  })

  it('zooms a clip as well as a still', () => {
    frameState.frame = 9
    const slot: TimelineSlot = { ...VIDEO_SLOT, motion: PUNCH_SLOT.motion }
    expect(scaleOf(renderToStaticMarkup(<SlotView slot={slot} brand={FIXTURE_BRAND} />))).toBe(
      '1.15',
    )
    frameState.frame = 0
  })

  // Decision 588: a drawing is laid out to its margins and moves by itself.
  it.each([
    ['a designed graphic', GRAPHIC_CODE_SLOT],
    ['a chart', CHART_SLOT],
  ])('never zooms %s, even when its stored motion is a punch', (_name, drawn) => {
    frameState.frame = 9
    const slot: TimelineSlot = { ...drawn, motion: PUNCH_SLOT.motion }
    const markup = renderToStaticMarkup(<SlotView slot={slot} brand={FIXTURE_BRAND} />)
    expect(scaleOf(markup)).toBeUndefined()
    frameState.frame = 0
  })

  it('adds no scaling container to a slot without a punch', () => {
    frameState.frame = 9
    const markup = renderToStaticMarkup(<SlotView slot={IMAGE_SLOT} brand={FIXTURE_BRAND} />)
    expect(scaleOf(markup)).toBeUndefined()
    frameState.frame = 0
  })
})

/**
 * A trimmed narration piece (the reading hold) plays from its offset into the
 * take. The master is rendered with only narration in it; the audio tags are
 * stubbed to record the props they get.
 */
const audioProps = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>> }))
vi.mock('@remotion/media', () => ({
  Audio: (props: Record<string, unknown>) => {
    audioProps.calls.push(props)
    return null
  },
}))
vi.mock('./KaraokeCaptions', () => ({ KaraokeCaptions: () => null }))
vi.mock('./MusicBed', () => ({ MusicBed: () => null }))
vi.mock('../fonts/load', () => ({ loadBrandFonts: () => Promise.resolve() }))

describe('DocumentaryMaster narration trim', () => {
  const narrationTimeline = (trimStartMs?: number): Timeline => {
    const first = FIXTURE_TIMELINE.narration[0]
    if (!first) throw new Error('fixture has no narration')
    return {
      ...FIXTURE_TIMELINE,
      slots: [],
      overlays: [],
      music: null,
      narration: [{ ...first, ...(trimStartMs !== undefined ? { trimStartMs } : {}) }],
    }
  }

  it('plays a trimmed narration piece from its offset', () => {
    audioProps.calls.length = 0
    renderToStaticMarkup(<DocumentaryMaster timeline={narrationTimeline(2310)} />)
    expect(audioProps.calls[0]?.trimBefore).toBe(msToFrames(2310, 30))
  })

  it('mounts no trim for a piece without one', () => {
    audioProps.calls.length = 0
    renderToStaticMarkup(<DocumentaryMaster timeline={narrationTimeline()} />)
    expect(audioProps.calls.length).toBeGreaterThan(0)
    expect(audioProps.calls[0]).not.toHaveProperty('trimBefore')
  })
})

describe('numbered chapter cards', () => {
  const cardIn = (card: object) => {
    const timeline: Timeline = {
      ...FIXTURE_TIMELINE,
      overlays: [
        {
          kind: 'chapterCard',
          startMs: 0,
          durationMs: 3400,
          props: { index: 2, title: 'The free download' },
          ...card,
        },
      ],
    }
    const html = renderToStaticMarkup(<DocumentaryMaster timeline={timeline} />)
    const drawn = /data-testid="card">([^<]*)</.exec(html)![1]!
    return JSON.parse(drawn.replaceAll('&quot;', '"')) as unknown
  }

  it('hands the film its seal or picture card (decisions 572 and 587)', () => {
    const count = { number: 1, total: 6 }
    expect(cardIn({ sealCard: count })).toEqual({ picture: null, seal: count })
    expect(cardIn({ pictureCard: count })).toEqual({ picture: count, seal: null })
    expect(cardIn({})).toEqual({ picture: null, seal: null })
  })
})
