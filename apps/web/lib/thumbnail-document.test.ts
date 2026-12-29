import { describe, expect, it } from 'vitest'
import type { TextBox } from './graphic-code/frames'
import {
  SCRIM_ALPHA,
  headlineBoxes,
  headlineFontPx,
  headlineTextNodes,
  headlineWeight,
  highlightInk,
  markCornerFor,
  scrimContrast,
  thumbnailDocument,
  thumbnailWarnings,
  wordmarkPx,
} from './thumbnail-document'

const BRAND = {
  colors: {
    background: '#101418',
    textPrimary: '#f4f1ea',
    accent: '#f5a524',
  },
  fonts: { heading: 'Anton', body: 'Inter' },
} as unknown as Parameters<typeof thumbnailDocument>[0]['brand']

function document(over: Partial<Parameters<typeof thumbnailDocument>[0]> = {}): string {
  return thumbnailDocument({
    pictureSrc: 'data:image/png;base64,AAAA',
    headline: 'The crash nobody saw',
    textSide: 'left',
    brand: BRAND,
    mark: { wordmark: 'Boom & Busters' },
    markPlacement: 'tl',
    highlight: '',
    ...over,
  })
}

function box(over: Partial<TextBox> = {}): TextBox {
  return {
    node: 1,
    text: 'THE CRASH',
    x: 60,
    y: 100,
    width: 700,
    height: 200,
    fontPx: 200,
    opacity: 1,
    moving: false,
    color: 'rgb(244, 241, 234)',
    ground: null,
    ...over,
  }
}

const OK = { headline: 'The crash', fontPx: 200, boxes: [box()], contrast: 9 }

describe('headline weight', () => {
  const fonts = (heading: string) => ({ ...BRAND.fonts, heading })

  it("uses the face's own heaviest weight", () => {
    const catalogue = [{ family: 'Two Weights', weights: [400, 600] }]
    expect(headlineWeight('Two Weights', catalogue)).toBe(600)
    expect(headlineWeight('Inter')).toBe(800)
    expect(headlineWeight('JetBrains Mono')).toBe(700)
    expect(headlineWeight('Heavy', [{ family: 'Heavy', weights: [400, 900] }])).toBe(800)
    expect(headlineWeight('Heavy', [{ family: 'Heavy', weights: [400, 900] }], 1000)).toBe(900)
    expect(document({ brand: { ...BRAND, fonts: fonts('JetBrains Mono') } })).toContain(
      'font-weight:700',
    )
    expect(document({ brand: { ...BRAND, fonts: fonts('Inter') } })).toContain('font-weight:800')
  })

  it('a single-weight face is not asked for bold', () => {
    const catalogue = [{ family: 'Display', weights: [400] }]
    expect(headlineWeight('Display', catalogue)).toBe(400)
  })

  it('asks for 700 when the face is not in the catalogue', () => {
    expect(headlineWeight('Not A Google Face')).toBe(700)
  })

  it('knows every Google family: Anton has one weight, so it is not asked for bold', () => {
    expect(headlineWeight('Anton')).toBe(400)
    expect(document()).toContain('font-weight:400')
  })
})

describe('thumbnailDocument', () => {
  it('composes without a headline', () => {
    const html = document({ headline: '' })
    expect(html).toContain('id="frame"')
    expect(html).not.toContain('data-role="scrim"')
    expect(html).not.toContain('data-role="headline"')
    expect(thumbnailWarnings({ headline: '', fontPx: 220, boxes: [], contrast: null })).toEqual([])
  })

  it('puts the scrim and the headline on the asked side', () => {
    const left = document({ textSide: 'left' })
    expect(left).toMatch(/data-role="scrim"[^>]*linear-gradient\(to right/)
    expect(left).toMatch(/data-role="headline"[^>]*left:3%/)
    const right = document({ textSide: 'right' })
    expect(right).toMatch(/data-role="scrim"[^>]*linear-gradient\(to left/)
    expect(right).toMatch(/data-role="headline"[^>]*right:3%/)
  })

  it('keeps the headline in the outer 44% and above 84% of the height', () => {
    const html = document()
    expect(html).toMatch(/data-role="headline"[^>]*width:41%/)
    expect(html).toMatch(/data-role="headline"[^>]*bottom:16%/)
    expect(html).toContain('text-transform:uppercase')
    expect(html).toContain('font-size:160px')
    expect(html).toContain("font-family:'Anton'")
  })

  it('escapes the headline', () => {
    const html = document({ headline: '<b>big</b>' })
    expect(html).toContain('&lt;b&gt;big&lt;/b&gt;')
    expect(html).not.toContain('<b>big</b>')
  })

  it('uses the real mark when there is one and the wordmark when there is not', () => {
    const real = document({ mark: { src: 'https://cdn.example/logo.png' } })
    expect(real).toContain('src="https://cdn.example/logo.png"')
    expect(real).toContain('height:130px')
    expect(real).toContain('max-width:422px')
    expect(real).toContain('opacity:1')
    expect(real).toContain('filter:drop-shadow(0 4px 10px rgba(0,0,0,0.55))')
    expect(real).not.toContain('Boom &amp; Busters')
    const word = document({ mark: { wordmark: 'Boom & Busters' } })
    expect(word).toContain('Boom &amp; Busters')
    expect(word).toContain('letter-spacing:0.08em')
    expect(word).toContain('font-size:43px')
    expect(word).toContain('opacity:1')
    expect(word).toContain('filter:drop-shadow(0 4px 10px rgba(0,0,0,0.55))')
  })

  it("the mark's top corner follows the headline", () => {
    expect(markCornerFor('tl', 'left')).toBe('tl')
    expect(markCornerFor('tl', 'right')).toBe('tr')
    expect(markCornerFor('tr', 'left')).toBe('tl')
    expect(markCornerFor('tr', 'right')).toBe('tr')
    expect(markCornerFor('bl', 'right')).toBe('bl')
    expect(markCornerFor('none', 'left')).toBeNull()
  })

  it('a headline on the right has its mark top right', () => {
    const html = document({ textSide: 'right', markPlacement: 'tl' })
    const mark = /data-role="mark"[^>]*style="([^"]*)"/.exec(html)![1]!
    expect(mark).toContain('top:')
    expect(mark).toContain('right:')
    expect(mark).not.toContain('left:')
  })

  it("a headline on the mark's side keeps clear of it", () => {
    for (const textSide of ['left', 'right'] as const) {
      for (const markPlacement of ['tl', 'tr'] as const) {
        for (const mark of [{ wordmark: 'Boom & Busters' }, { src: 'https://cdn.example/l.png' }]) {
          const html = document({ textSide, markPlacement, mark })
          expect(html).toMatch(/data-role="headline"[^>]*flex-direction:column/)
          expect(html).toContain('<div style="flex:1 1 0;min-height:173px"></div>')
          expect(html).toContain('<div style="flex:1 1 0"></div>')
        }
      }
    }
  })

  it('a headline with no mark at the top is laid out as before', () => {
    const today =
      '<div data-role="headline" style="position:absolute;top:0;bottom:16%;left:3%;width:41%;display:flex;align-items:center;justify-content:flex-start;text-align:left;font-family:\'Anton\',sans-serif;font-size:160px;line-height:0.95;font-weight:400;text-transform:uppercase;color:#f4f1ea">'
    expect(document({ textSide: 'left', markPlacement: 'bl' })).toContain(today)
    const away = [
      { textSide: 'left', markPlacement: 'bl' },
      { textSide: 'right', markPlacement: 'bl' },
      { textSide: 'left', markPlacement: 'none' },
      { textSide: 'right', markPlacement: 'none' },
      { textSide: 'left', markPlacement: 'tl', mark: null },
      { textSide: 'right', markPlacement: 'tr', mark: null },
    ] as const
    for (const over of away) {
      const html = document(over)
      expect(html).not.toContain('flex-direction:column')
      expect(html).not.toContain('flex:1 1 0')
    }
  })

  it('sizes the wordmark to the width cap', () => {
    expect(wordmarkPx('Boom & Busters')).toBe(43)
    expect(wordmarkPx('Logos')).toBe(87)
    expect(wordmarkPx('')).toBe(87)
    expect(wordmarkPx('x'.repeat(40))).toBe(15)
  })

  it('leaves the mark out at none', () => {
    const html = document({ markPlacement: 'none', mark: { src: 'https://cdn.example/logo.png' } })
    expect(html).not.toContain('data-role="mark"')
    expect(html).not.toContain('logo.png')
    expect(document({ mark: null })).not.toContain('data-role="mark"')
  })

  it('never places the mark bottom right', () => {
    for (const markPlacement of ['tl', 'tr', 'bl'] as const) {
      for (const textSide of ['left', 'right'] as const) {
        const html = document({ markPlacement, textSide })
        const mark = /data-role="mark"[^>]*style="([^"]*)"/.exec(html)![1]!
        expect(mark.includes('right:') && mark.includes('bottom:')).toBe(false)
        expect(mark).toContain(markPlacement === 'bl' ? 'bottom:' : 'top:')
        if (markPlacement === 'bl') expect(mark).toContain('left:')
        else expect(mark).toContain(`${textSide}:`)
      }
    }
  })
})

describe('the torn-paper page', () => {
  const CREAM = {
    colors: {
      background: '#ecdcc0',
      surface: '#f5ebd7',
      accent: '#b8561f',
      textPrimary: '#2b2119',
    },
    fonts: { heading: 'Fraunces', body: 'Nunito' },
  } as unknown as typeof BRAND
  const paper = (over: Partial<Parameters<typeof thumbnailDocument>[0]> = {}) =>
    document({ layout: 'paper', brand: CREAM, headline: "I don't like him", ...over })
  const tagOf = (html: string, role: string) =>
    new RegExp(`<[^>]*data-role="${role}"[^>]*>`).exec(html)?.[0] ?? ''

  it('sets the words in their own case on paper, with no fade', () => {
    const html = paper({ highlight: 'like' })
    expect(html).not.toContain('data-role="scrim"')
    expect(html).toContain('data-role="paper"')
    const headline = tagOf(html, 'headline')
    expect(headline).toContain('left:77px')
    expect(headline).toContain('width:765px')
    expect(headline).toContain('font-weight:900')
    expect(headline).toContain('color:#2b2119')
    expect(headline).not.toContain('uppercase')
    expect(html).toContain('I don’t')
    expect(tagOf(html, 'highlight')).toContain('background:#b8561f')
    expect(html).toContain('linear-gradient(120deg,#f5ebd7,#ecdcc0)')
    expect(html).toContain('filter:saturate(1.22) contrast(1.1)')
  })

  it('mirrors the paper, its shadow and the column for the right side', () => {
    const left = paper()
    const right = paper({ textSide: 'right' })
    expect(tagOf(left, 'paper')).toContain('drop-shadow(10px 0 14px rgba(30,18,8,.55))')
    expect(tagOf(right, 'paper')).toContain('drop-shadow(-10px 0 14px rgba(30,18,8,.55))')
    expect(tagOf(right, 'headline')).toContain('right:77px')
    expect(tagOf(right, 'headline')).toContain('text-align:left')
  })

  it('gives letters that hang below the line a taller marker', () => {
    expect(tagOf(paper({ highlight: 'like' }), 'highlight')).toContain('line-height:0.98')
    expect(
      tagOf(paper({ headline: 'Still cringing', highlight: 'cringing' }), 'highlight'),
    ).toContain('line-height:1.12')
  })

  it('escapes the headline', () => {
    const html = paper({ headline: '<b>big</b>', highlight: '<b>big</b>' })
    expect(html).toContain('&lt;b&gt;big&lt;/b&gt;')
    expect(html).not.toContain('<b>big</b>')
  })

  it("loads only the heading's display cut", () => {
    const html = paper()
    expect(html).toContain('family=Fraunces:opsz,wght@144,900')
    expect(html).not.toContain('Nunito')
  })

  it('an empty headline shows the picture and the mark, with no paper over half of it', () => {
    const html = paper({ headline: ' ' })
    expect(html).toContain('id="frame"')
    expect(html).not.toContain('data-role="paper"')
    expect(html).not.toContain('data-role="headline"')
    expect(html).not.toContain('<script>')
    expect(html).toContain('data-role="mark"')
  })
})

describe('the paper edge warning', () => {
  const PAST = 'The headline runs past the edge of the paper.'
  const warned = (paperSide: 'left' | 'right' | undefined, x: number, width: number) =>
    thumbnailWarnings({
      ...OK,
      boxes: [box({ x, width })],
      ...(paperSide === undefined ? {} : { paperSide }),
    }).includes(PAST)

  it('is given only for words past the limit, on either side', () => {
    expect(warned('left', 77, 870 - 77)).toBe(false)
    expect(warned('left', 77, 871 - 77)).toBe(true)
    expect(warned('right', 1050, 700)).toBe(false)
    expect(warned('right', 1049, 700)).toBe(true)
  })

  it('is never given on the fade', () => {
    expect(warned(undefined, 77, 1000)).toBe(false)
  })
})

// Taken before the torn-paper layout existed. Boom & Busters draws this page, so a
// change here is a change to its published thumbnails: never regenerate it in passing.
describe('the fade page is unchanged', () => {
  const LOGO = { src: 'https://cdn.example/logo.png' }
  it.each([
    ['left, plain', {}],
    ['right, plain', { textSide: 'right' as const }],
    ['left, highlighted', { highlight: 'crash' }],
    ['right, highlighted over two words', { textSide: 'right' as const, highlight: 'nobody saw' }],
    ['left, logo', { mark: LOGO }],
    ['right, logo bottom left', { textSide: 'right' as const, mark: LOGO, markPlacement: 'bl' }],
    ['left, wordmark bottom left', { markPlacement: 'bl' as const }],
    ['left, no mark placed', { markPlacement: 'none' as const }],
    ['no headline', { headline: '' }],
  ] as [string, Partial<Parameters<typeof thumbnailDocument>[0]>][])('%s', (_name, over) => {
    expect(document(over)).toMatchSnapshot()
  })
})

describe('headlineFontPx', () => {
  it('sizes type between the ceiling and the floor', () => {
    expect(headlineFontPx('12345678')).toBe(220)
    expect(headlineFontPx('1234')).toBe(220)
    expect(headlineFontPx('1'.repeat(28))).toBe(120)
    expect(headlineFontPx('1'.repeat(60))).toBe(120)
    expect(headlineFontPx('1'.repeat(18))).toBe(170)
  })
})

describe('scrimContrast', () => {
  it('measures contrast against the worse of light and dark', () => {
    // Mid-grey type on a mid-grey scrim: the scrim over black is dark, over
    // white it is light; the grey sits near both, so the worse side is low.
    const mid = scrimContrast('#808080', '#808080', SCRIM_ALPHA)
    expect(mid).not.toBeNull()
    expect(mid!).toBeLessThan(4.5)
    expect(thumbnailWarnings({ ...OK, contrast: mid })).toContain(
      'The headline does not stand out enough from what is behind it.',
    )
    // Off-white type on a near-black scrim reads over both.
    expect(scrimContrast('#f4f1ea', '#101418')!).toBeGreaterThan(4.5)
  })

  it('is null for a colour it cannot read', () => {
    expect(scrimContrast('red', '#101418')).toBeNull()
  })
})

describe('thumbnailWarnings', () => {
  it('is quiet for a good headline', () => {
    expect(thumbnailWarnings(OK)).toEqual([])
  })

  it('warns on five words', () => {
    expect(thumbnailWarnings({ ...OK, headline: 'one two three four five' })).toEqual([
      'The headline is 5 words; four is the ceiling.',
    ])
  })

  it('warns under the size floor', () => {
    expect(thumbnailWarnings({ ...OK, fontPx: 119 })).toEqual([
      "The headline's type is under the size floor.",
    ])
  })

  it('warns when a word cannot fit at the floor', () => {
    const wide = box({ x: 40, width: 2100 })
    expect(thumbnailWarnings({ ...OK, boxes: [wide] })).toEqual([
      'The headline runs outside the frame.',
    ])
    expect(thumbnailWarnings({ ...OK, boxes: [box({ y: 900, height: 200 })] })).toContain(
      'The headline runs outside the frame.',
    )
  })

  it('warns when a box enters the keep-out', () => {
    const inside = box({ x: 1500, y: 910, width: 100, height: 60 })
    expect(thumbnailWarnings({ ...OK, boxes: [inside] })).toEqual([
      'The headline sits where YouTube draws the duration.',
    ])
    // Right of the line but above it is clear; so is below the line but left of it.
    expect(
      thumbnailWarnings({ ...OK, boxes: [box({ x: 1500, y: 100, width: 100, height: 200 })] }),
    ).toEqual([])
    expect(thumbnailWarnings({ ...OK, boxes: [box({ x: 60, y: 900, height: 100 })] })).toEqual([])
  })
})

describe('headlineBoxes', () => {
  it("picks the headline's boxes when a wordmark follows", () => {
    const lineOne = box({ node: 4, text: 'THE CRASH' })
    const lineTwo = box({ node: 4, text: 'NOBODY SAW', y: 300 })
    const wordmark = box({ node: 7, text: 'BOOM & BUSTERS', x: 77, y: 43, fontPx: 43 })
    expect(headlineBoxes([lineOne, lineTwo, wordmark])).toEqual([lineOne, lineTwo])
  })

  it('returns none when there is no text', () => {
    expect(headlineBoxes([])).toEqual([])
  })
})

const BLOCK =
  'style="display:inline-block;background:#f5a524;color:#101418;padding:0 0.14em;margin:0 -0.14em"'

function brandWith(accent: string) {
  return {
    ...BRAND,
    colors: { ...BRAND.colors, accent },
  } as Parameters<typeof thumbnailDocument>[0]['brand']
}

describe('the highlight on the page', () => {
  it('no highlight leaves the page as it was', () => {
    const html = document({ highlight: '' })
    expect(html).toContain('<span>The crash nobody saw</span>')
    expect(html).not.toContain('data-role="highlight"')
  })

  it('sets each highlighted word on an accent block', () => {
    const html = document({ headline: 'They lost $2 billion', highlight: '2 billion' })
    expect(html).toContain(
      `<span>They lost <span data-role="highlight" ${BLOCK}>$2</span> <span data-role="highlight" ${BLOCK}>billion</span></span>`,
    )
  })

  it('keeps the words after the block', () => {
    const html = document({ highlight: 'crash' })
    expect(html).toContain(
      `<span>The <span data-role="highlight" ${BLOCK}>crash</span> nobody saw</span>`,
    )
  })

  it('the type size does not change with a highlight', () => {
    expect(document({ highlight: '' })).toContain('font-size:160px')
    expect(document({ highlight: 'crash' })).toContain('font-size:160px')
  })

  it('escapes the highlighted words', () => {
    const html = document({ headline: 'Say <b> "&" now', highlight: '<b> "&"' })
    expect(html).toMatch(/data-role="highlight"[^>]*>&lt;b&gt;<\/span>/)
    expect(html).toMatch(/data-role="highlight"[^>]*>&quot;&amp;&quot;<\/span>/)
    expect(html).not.toContain('<b>')
  })

  it('a highlight that is not in the headline draws the plain headline', () => {
    expect(document({ highlight: 'bankrupt' })).toEqual(document({ highlight: '' }))
  })
})

describe('highlightInk', () => {
  it('the type on the block follows the higher contrast', () => {
    const light = highlightInk(brandWith('#f5a524'))
    expect(light.color).toBe('#101418')
    expect(light.contrast!).toBeGreaterThan(4.5)
    const dark = highlightInk(brandWith('#3a0d0d'))
    expect(dark.color).toBe('#f4f1ea')
    expect(dark.contrast!).toBeGreaterThan(4.5)
  })

  it('an unreadable colour is not a warning', () => {
    expect(highlightInk(brandWith('not-a-colour'))).toEqual({ color: '#101418', contrast: null })
  })
})

describe('headlineTextNodes', () => {
  it("counts the headline's text nodes", () => {
    expect(headlineTextNodes('', 'x')).toBe(0)
    expect(headlineTextNodes('The crash nobody saw', '')).toBe(1)
    expect(headlineTextNodes('The crash nobody saw', 'crash')).toBe(3)
    expect(headlineTextNodes('They lost $2 billion', '2 billion')).toBe(3)
    expect(headlineTextNodes('Bankrupt', 'bankrupt')).toBe(1)
  })

  it("the headline's boxes are all of its text nodes", () => {
    const boxes = [
      box({ node: 1, text: 'THE' }),
      box({ node: 2, text: 'CRASH' }),
      box({ node: 3, text: 'NOBODY SAW', y: 300 }),
      box({ node: 3, text: 'NOBODY SAW', x: 1400, y: 950, width: 100, height: 60 }),
      box({ node: 5, text: 'BOOM & BUSTERS', x: 77, y: 43 }),
    ]
    const own = headlineBoxes(boxes, 3)
    expect(own).toEqual(boxes.slice(0, 4))
    expect(thumbnailWarnings({ ...OK, headline: 'The crash nobody saw', boxes: own })).toContain(
      'The headline sits where YouTube draws the duration.',
    )
    expect(headlineBoxes(boxes)).toEqual([boxes[0]])
    expect(headlineBoxes(boxes, 0)).toEqual([])
  })
})

describe('the highlight warning', () => {
  it('warns when the highlighted words do not stand out', () => {
    const warning = 'The highlighted words do not stand out enough from the accent colour.'
    expect(thumbnailWarnings({ ...OK, highlightContrast: 4.4 })).toContain(warning)
    expect(thumbnailWarnings({ ...OK, highlightContrast: 4.5 })).not.toContain(warning)
    expect(thumbnailWarnings({ ...OK, highlightContrast: null })).not.toContain(warning)
    expect(thumbnailWarnings(OK)).not.toContain(warning)
  })
})
