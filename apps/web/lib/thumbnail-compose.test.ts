import { graphicBrand } from '@boom-busters/compositions/graphic-code-pure'
import {
  DEFAULT_SETTINGS,
  THUMB_HEIGHT,
  THUMB_KEEP_OUT,
  THUMB_WIDTH,
  resolveBrandKit,
} from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { FramesUnavailable, screenshotFrame } from './graphic-code/frames'
import { rgbOf } from './graphic-code/page-pure'
import { composeThumbnail } from './thumbnail-compose'
import { PAPER_TEXT_LIMIT_PX } from './thumbnail-paper'
import {
  headlineBoxes,
  headlineTextNodes,
  highlightInk,
  thumbnailDocument,
} from './thumbnail-document'

const brand = graphicBrand(
  resolveBrandKit(DEFAULT_SETTINGS, { name: 'Boom & Busters', handle: '@boombusters' }),
)

const PICTURE = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMB_WIDTH}" height="${THUMB_HEIGHT}"><rect width="100%" height="100%" fill="#336699"/></svg>`,
)}`

function page(headline: string, highlight: string, textSide: 'left' | 'right') {
  return thumbnailDocument({
    pictureSrc: PICTURE,
    headline,
    textSide,
    brand,
    mark: { wordmark: 'Boom & Busters' },
    markPlacement: 'tl',
    highlight,
  })
}

async function photograph(headline: string, highlight: string, textSide: 'left' | 'right') {
  return screenshotFrame({
    html: page(headline, highlight, textSide),
    width: THUMB_WIDTH,
    height: THUMB_HEIGHT,
  })
}

/** A browser is there to drive: Playwright's own download, or the path the host sets. */
async function browserAvailable(): Promise<boolean> {
  try {
    await screenshotFrame({
      html: page('Bankrupt', '', 'left'),
      width: THUMB_WIDTH,
      height: THUMB_HEIGHT,
    })
    return true
  } catch (error) {
    if (error instanceof FramesUnavailable) return false
    throw error
  }
}

/** The headline's lines as [left, right] extents, by rounded top. */
function lines(boxes: ReturnType<typeof headlineBoxes>): [number, number][] {
  const byY = new Map<number, [number, number]>()
  for (const box of boxes) {
    const y = Math.round(box.y)
    const left = box.x
    const right = box.x + box.width
    const seen = byY.get(y)
    byY.set(y, seen ? [Math.min(seen[0], left), Math.max(seen[1], right)] : [left, right])
  }
  return [...byY.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, [left, right]]) => [Math.round(left), Math.round(right)])
}

describe.skipIf(!(await browserAvailable()))('a highlighted thumbnail in a real browser', () => {
  it('a highlight never moves a letter', async () => {
    const cases: [string, string, 'left' | 'right'][] = [
      ['Bankrupt', 'bankrupt', 'left'],
      ['The crash nobody saw', 'crash', 'left'],
      ['They lost $2 billion', '2 billion', 'left'],
      ['Nobody checked the books', 'checked', 'right'],
    ]
    for (const [headline, highlight, side] of cases) {
      const plain = await photograph(headline, '', side)
      const marked = await photograph(headline, highlight, side)
      const before = lines(headlineBoxes(plain.boxes, headlineTextNodes(headline, '')))
      const after = lines(headlineBoxes(marked.boxes, headlineTextNodes(headline, highlight)))
      expect(after, headline).toEqual(before)
    }
  }, 60_000)

  it('a tall headline keeps clear of the mark', async () => {
    const headline = 'The crash nobody saw'
    const { boxes } = await screenshotFrame({
      html: thumbnailDocument({
        pictureSrc: PICTURE,
        headline,
        textSide: 'left',
        brand,
        mark: { wordmark: 'Boom & Busters' },
        markPlacement: 'tl',
        highlight: '',
      }),
      width: THUMB_WIDTH,
      height: THUMB_HEIGHT,
    })
    const own = headlineBoxes(boxes, headlineTextNodes(headline, ''))
    expect(own.length).toBeGreaterThan(0)
    for (const box of own) expect(box.y).toBeGreaterThanOrEqual(173)
  }, 60_000)

  it('a tall headline on the right keeps clear of the mark', async () => {
    const headline = 'The crash nobody saw'
    const { boxes } = await screenshotFrame({
      html: thumbnailDocument({
        pictureSrc: PICTURE,
        headline,
        textSide: 'right',
        brand,
        mark: { wordmark: 'Boom & Busters' },
        markPlacement: 'tl',
        highlight: '',
      }),
      width: THUMB_WIDTH,
      height: THUMB_HEIGHT,
    })
    const own = headlineBoxes(boxes, headlineTextNodes(headline, ''))
    expect(own.length).toBeGreaterThan(0)
    for (const box of own) expect(box.y).toBeGreaterThanOrEqual(173)
  }, 60_000)

  it('a headline that fits stays where it was', async () => {
    const headline = 'Signed for 18 years'
    const placed = async (markPlacement: 'tl' | 'none') => {
      const { boxes } = await screenshotFrame({
        html: thumbnailDocument({
          pictureSrc: PICTURE,
          headline,
          textSide: 'left',
          brand,
          mark: { wordmark: 'Boom & Busters' },
          markPlacement,
          highlight: '',
        }),
        width: THUMB_WIDTH,
        height: THUMB_HEIGHT,
      })
      return headlineBoxes(boxes, headlineTextNodes(headline, '')).map((box) => [
        Math.round(box.x),
        Math.round(box.y),
        Math.round(box.width),
        Math.round(box.height),
      ])
    }
    expect(await placed('tl')).toEqual(await placed('none'))
  }, 60_000)

  it('the highlighted words report their block', async () => {
    const { boxes } = await photograph('The crash nobody saw', 'crash', 'left')
    const hit = boxes.find((candidate) => candidate.text === 'crash')
    expect(hit).toBeDefined()
    expect(rgbOf(hit!.ground ?? '')).toEqual(rgbOf(brand.colors.accent))
    expect(rgbOf(hit!.color)).toEqual(rgbOf(highlightInk(brand).color))
  }, 60_000)

  it('a good highlighted headline composes without warnings', async () => {
    const { jpeg, warnings } = await composeThumbnail({
      pictureSrc: PICTURE,
      headline: 'The crash nobody saw',
      textSide: 'left',
      brand,
      mark: { wordmark: 'Boom & Busters' },
      markPlacement: 'tl',
      highlight: 'crash',
    })
    expect(jpeg[0]).toBe(0xff)
    expect(jpeg[1]).toBe(0xd8)
    expect(warnings).toEqual([])
  }, 60_000)
})

describe.skipIf(!(await browserAvailable()))('torn paper in a real browser', () => {
  const CREAM = {
    ...brand,
    colors: {
      ...brand.colors,
      background: '#ecdcc0',
      surface: '#f5ebd7',
      accent: '#b8561f',
      textPrimary: '#2b2119',
    },
    fonts: { ...brand.fonts, heading: 'Fraunces' },
  }
  type Input = Parameters<typeof thumbnailDocument>[0]
  const input = (headline: string, highlight: string, over: Partial<Input> = {}): Input => ({
    pictureSrc: PICTURE,
    headline,
    highlight,
    textSide: 'left',
    brand: CREAM,
    mark: null,
    markPlacement: 'none',
    layout: 'paper',
    ...over,
  })
  /** The headline's boxes: every text on the page but the wordmark. */
  const drawn = async (from: Input) => {
    const { boxes } = await screenshotFrame({
      html: thumbnailDocument(from),
      width: THUMB_WIDTH,
      height: THUMB_HEIGHT,
    })
    return boxes.filter((box) => !('wordmark' in (from.mark ?? {})) || box.text !== 'The Channel')
  }

  it.each([
    ["I don't like him", 'like'],
    ['Still cringing', 'cringing'],
    ['We just clicked', 'clicked'],
  ])(
    '%s fills the paper on both sides, with no warnings',
    async (headline, highlight) => {
      await Promise.all(
        (['left', 'right'] as const).map(async (textSide) => {
          const from = input(headline, highlight, { textSide })
          const [boxes, composed] = await Promise.all([drawn(from), composeThumbnail(from)])
          expect(composed.warnings, textSide).toEqual([])
          expect(boxes.length).toBeGreaterThan(0)
          for (const box of boxes) expect(box.fontPx, textSide).toBeGreaterThanOrEqual(190)
        }),
      )
    },
    60_000,
  )

  it('one long word stays on the paper', async () => {
    const boxes = await drawn(input('Uncomfortable', 'Uncomfortable'))
    expect(boxes).toHaveLength(1)
    expect(Math.round(boxes[0]!.fontPx)).toBeGreaterThanOrEqual(120)
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(PAPER_TEXT_LIMIT_PX)
  }, 60_000)

  it('a word too long for the paper says so', async () => {
    const { warnings } = await composeThumbnail(input('Incomprehensibilities', ''))
    expect(warnings).toContain('The headline runs past the edge of the paper.')
  }, 60_000)

  it('keeps clear of a mark at the top and of the running time', async () => {
    const [left, right] = await Promise.all(
      (['left', 'right'] as const).map((textSide) =>
        drawn(
          input("I don't like him", 'like', {
            textSide,
            mark: { wordmark: 'The Channel' },
            markPlacement: 'tl',
          }),
        ),
      ),
    )
    for (const box of [...left!, ...right!]) expect(box.y).toBeGreaterThanOrEqual(173)
    for (const box of right!) {
      expect(box.y + box.height).toBeLessThanOrEqual(THUMB_KEEP_OUT.top * THUMB_HEIGHT)
    }
  }, 60_000)
})
