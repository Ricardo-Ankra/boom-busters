import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TextBox } from './graphic-code/frames'
import { contrastRatio } from './graphic-code/page-pure'

// The browser is replaced, so these tests prove only what composeThumbnail
// does with the boxes it is given. The real-browser tests are in
// thumbnail-compose.test.ts, which this mock cannot reach.
const screenshotFrame = vi.fn()
vi.mock('./graphic-code/frames', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  screenshotFrame: (...args: unknown[]) => screenshotFrame(...args),
}))

import { composeThumbnail } from './thumbnail-compose'
import { paperMarkerInk } from './thumbnail-paper'

const DURATION = 'The headline sits where YouTube draws the duration.'
const SMALL = "The headline's type is under the size floor."
const UNREADABLE = 'The headline does not stand out enough from what is behind it.'
const PAST = 'The headline runs past the edge of the paper.'
const ACCENT = 'The highlighted words do not stand out enough from the accent colour.'

function box(over: Partial<TextBox>): TextBox {
  return {
    node: 1,
    text: 'THE',
    x: 60,
    y: 100,
    width: 300,
    height: 200,
    fontPx: 200,
    opacity: 1,
    moving: false,
    color: 'rgb(244, 241, 234)',
    ground: null,
    ...over,
  }
}

/** The page of `The crash nobody saw` with `crash` highlighted: three headline nodes, then a wordmark. */
function page(over: { last?: Partial<TextBox>; wordmark?: Partial<TextBox> }): TextBox[] {
  return [
    box({ node: 1, text: 'THE' }),
    box({ node: 2, text: 'CRASH', y: 320 }),
    box({ node: 3, text: 'NOBODY SAW', y: 540, ...over.last }),
    box({ node: 5, text: 'BOOM & BUSTERS', x: 60, y: 40, height: 80, ...over.wordmark }),
  ]
}

const BRAND = {
  colors: { background: '#101418', textPrimary: '#f4f1ea', accent: '#f5a524' },
  fonts: { heading: 'Anton', body: 'Inter' },
} as unknown as Parameters<typeof composeThumbnail>[0]['brand']

// An accent that neither the background nor the text colour reads on.
const MUDDY = {
  colors: { background: '#777777', textPrimary: '#8a8a8a', accent: '#808080' },
  fonts: { heading: 'Anton', body: 'Inter' },
} as unknown as Parameters<typeof composeThumbnail>[0]['brand']

function compose(over: Partial<Parameters<typeof composeThumbnail>[0]> = {}) {
  return composeThumbnail({
    pictureSrc: 'data:image/png;base64,AAAA',
    headline: 'The crash nobody saw',
    highlight: 'crash',
    textSide: 'left',
    brand: BRAND,
    mark: { wordmark: 'Boom & Busters' },
    markPlacement: 'tl',
    ...over,
  })
}

function shows(boxes: TextBox[]) {
  screenshotFrame.mockResolvedValue({ jpeg: Buffer.from('jpeg'), boxes })
}

beforeEach(() => {
  screenshotFrame.mockReset()
})

describe('composeThumbnail wiring', () => {
  it('the warnings read every text node of a highlighted headline', async () => {
    shows(page({ last: { x: 1400, y: 950, width: 400, height: 100 } }))
    const { warnings } = await compose()
    expect(warnings).toContain(DURATION)
  })

  it('a wordmark is not read as the headline', async () => {
    shows(page({ last: { x: 60, y: 540 }, wordmark: { x: 1600, y: 950 } }))
    const { warnings } = await compose()
    expect(warnings).not.toContain(DURATION)
  })

  it('warns when the accent leaves the highlighted words unreadable', async () => {
    const { colors } = MUDDY
    expect(contrastRatio(colors.background, colors.accent)).toBeLessThan(4.5)
    expect(contrastRatio(colors.textPrimary, colors.accent)).toBeLessThan(4.5)
    shows(page({ last: { x: 60, y: 540 } }))
    const { warnings } = await compose({ brand: MUDDY })
    expect(warnings).toContain(ACCENT)
  })

  it('no highlight, no accent warning', async () => {
    shows([box({ node: 1, text: 'THE CRASH NOBODY SAW' })])
    const { warnings } = await compose({ brand: MUDDY, highlight: '' })
    expect(warnings).not.toContain(ACCENT)
  })
})

describe('composeThumbnail wiring on torn paper', () => {
  const CREAM = {
    colors: {
      background: '#ecdcc0',
      surface: '#f5ebd7',
      textPrimary: '#2b2119',
      accent: '#b8561f',
    },
    fonts: { heading: 'Fraunces', body: 'Nunito' },
  } as unknown as Parameters<typeof composeThumbnail>[0]['brand']
  const onPaper = (over: Partial<Parameters<typeof composeThumbnail>[0]> = {}) =>
    compose({
      layout: 'paper',
      brand: CREAM,
      headline: "I don't like him",
      highlight: 'like',
      ...over,
    })
  /** The three runs of the headline, then the wordmark. */
  const runs = (last: Partial<TextBox> = {}, wordmark: Partial<TextBox> = {}): TextBox[] => [
    box({ node: 1, text: "I don't", x: 77 }),
    box({ node: 2, text: 'like', x: 77, y: 320 }),
    box({ node: 3, text: 'him', x: 77, y: 540, ...last }),
    box({ node: 5, text: 'HUMAN PSYCHOLOGY', x: 60, y: 40, height: 80, ...wordmark }),
  ]

  it("the approved colours pass, though the fade's own marker colour would not", async () => {
    expect(contrastRatio(CREAM.colors.background, CREAM.colors.accent)).toBeLessThan(4.5)
    expect(paperMarkerInk(CREAM).contrast).toBeGreaterThanOrEqual(4.5)
    shows(runs())
    expect((await onPaper()).warnings).toEqual([])
  })

  it('reads the last run of the headline, and not the wordmark', async () => {
    shows(runs({ width: 900 }))
    expect((await onPaper()).warnings).toContain(PAST)
    shows(runs({}, { width: 900 }))
    expect((await onPaper()).warnings).toEqual([])
  })

  it('reads a size a hair under the floor as the floor', async () => {
    // The browser measures type set at 120 px as 119.97.
    shows(runs({ fontPx: 119.97 }))
    expect((await onPaper()).warnings).toEqual([])
  })

  it('judges the size that was drawn, not an estimate', async () => {
    shows(runs({ fontPx: 90 }))
    expect((await onPaper()).warnings).toContain(SMALL)
  })

  it('measures the words against both ends of the paper', async () => {
    shows(runs())
    // The sheet runs from the surface colour to the background colour: either end can fail.
    for (const end of ['surface', 'background'] as const) {
      const uneven = { ...CREAM, colors: { ...CREAM.colors, [end]: '#5a4a3a' } }
      expect((await onPaper({ brand: uneven })).warnings, end).toContain(UNREADABLE)
    }
  })
})
