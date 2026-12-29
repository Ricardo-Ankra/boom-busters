import { describe, expect, it } from 'vitest'
import {
  paperArea,
  paperEdgeColour,
  paperFontHref,
  paperHeadline,
  paperMarkerInk,
  tearPolygon,
  type PaperRun,
} from './thumbnail-paper'

type Brand = Parameters<typeof paperMarkerInk>[0]

const brand = (colors: Partial<Brand['colors']> = {}): Brand =>
  ({
    colors: {
      background: '#ecdcc0',
      surface: '#f5ebd7',
      accent: '#b8561f',
      textPrimary: '#2b2119',
      ...colors,
    },
    fonts: { heading: 'Fraunces', body: 'Nunito' },
  }) as unknown as Brand

const AREA = { width: 765, height: 960 }
const set = (headline: string, highlight = '', area = AREA) =>
  paperHeadline({ headline, highlight, area })
const texts = (lines: PaperRun[][]) => lines.map((line) => line.map((run) => run.text).join(' '))

describe('paperHeadline', () => {
  it('breaks the approved finals as they were drawn', () => {
    expect(texts(set("I don't like him").lines)).toEqual(['I don’t', 'like', 'him'])
    expect(texts(set('Still cringing').lines)).toEqual(['Still', 'cringing'])
    expect(texts(set('We just clicked').lines)).toEqual(['We just', 'clicked'])
    expect(texts(set('Bankrupt').lines)).toEqual(['Bankrupt'])
  })

  it('has no lines for an empty headline', () => {
    expect(set('').lines).toEqual([])
    expect(set('   ').lines).toEqual([])
  })

  it('keeps the type between its floor and its ceiling', () => {
    expect(set('No').px).toBe(270)
    expect(set('Incomprehensibilities everywhere').px).toBe(120)
    for (const headline of ["I don't like him", 'Uncomfortable', 'Why did I say that']) {
      expect(set(headline).px).toBeGreaterThanOrEqual(120)
      expect(set(headline).px).toBeLessThanOrEqual(270)
    }
  })

  it('marks the highlighted word and leaves the rest plain', () => {
    expect(set("I don't like him", 'like').lines).toEqual([
      [{ text: 'I don’t', marked: false }],
      [{ text: 'like', marked: true }],
      [{ text: 'him', marked: false }],
    ])
  })

  it('a highlight over a line break is one block on each line, and no word is lost', () => {
    const { lines } = set("I don't like him", "don't like")
    expect(lines).toEqual([
      [
        { text: 'I', marked: false },
        { text: 'don’t', marked: true },
      ],
      [{ text: 'like', marked: true }],
      [{ text: 'him', marked: false }],
    ])
    expect(texts(lines).join(' ')).toBe('I don’t like him')
  })

  it('sets a typed apostrophe as a curved one, and still finds the highlight', () => {
    expect(set("Why I don't", "don't").lines.flat()).toContainEqual({ text: 'don’t', marked: true })
    expect(texts(set("My friends' lies").lines).join(' ')).toBe('My friends’ lies')
  })

  it('sets typed quotation marks as a curved pair', () => {
    const shown = (headline: string) => texts(set(headline).lines).join(' ')
    expect(shown("She said 'sorry'")).toBe('She said ‘sorry’')
    expect(shown('She said "sorry."')).toBe('She said “sorry.”')
    expect(shown("The '90s")).toBe('The ’90s')
    expect(set("She said 'sorry'", "'sorry'").lines.flat()).toContainEqual({
      text: '‘sorry’',
      marked: true,
    })
  })

  it('marks nothing when the highlight is not in the headline', () => {
    const { lines } = set("I don't like him", 'hate')
    expect(lines.flat().some((run) => run.marked)).toBe(false)
  })
})

describe('paperArea', () => {
  it('keeps clear of the mark and of the running time', () => {
    const area = (textSide: 'left' | 'right', markCorner: 'tl' | 'tr' | 'bl' | null) =>
      paperArea({ textSide, markCorner })
    expect(area('left', null)).toEqual({ width: 765, top: 60, height: 960 })
    expect(area('left', 'tl')).toEqual({ width: 765, top: 173, height: 847 })
    expect(area('left', 'bl')).toEqual({ width: 765, top: 60, height: 847 })
    expect(area('right', null)).toEqual({ width: 765, top: 60, height: 847 })
    expect(area('right', 'tr')).toEqual({ width: 765, top: 173, height: 734 })
    // Bottom left is on the picture when the words are on the right.
    expect(area('right', 'bl')).toEqual({ width: 765, top: 60, height: 847 })
  })
})

describe('tearPolygon', () => {
  const points = (polygon: string): [number, number][] =>
    polygon
      .replace(/^polygon\(|\)$/g, '')
      .split(',')
      .map((pair) => pair.trim().split(' ').map(parseFloat) as [number, number])

  it('is the same tear every time, within two points of its edge', () => {
    expect(tearPolygon(47, 1.5, 77, 'left')).toBe(tearPolygon(47, 1.5, 77, 'left'))
    const edge = points(tearPolygon(47, 1.5, 77, 'left')).filter(([x]) => x !== 0)
    expect(edge.length).toBeGreaterThan(100)
    for (const [x] of edge) expect(Math.abs(x - 47)).toBeLessThan(2)
    expect(edge.at(-1)![1]).toBeGreaterThanOrEqual(100)
  })

  it('is mirrored for the right side', () => {
    const left = points(tearPolygon(47, 1.5, 77, 'left'))
    const right = points(tearPolygon(47, 1.5, 77, 'right'))
    expect(right).toHaveLength(left.length)
    right.forEach(([x, y], index) => {
      expect(x).toBeCloseTo(100 - left[index]![0], 1)
      expect(y).toBe(left[index]![1])
    })
  })
})

describe('paper colours', () => {
  it("sets the marker's type in the light edge colour on a deep accent", () => {
    const ink = paperMarkerInk(brand())
    expect(ink.color).toBe(paperEdgeColour(brand()))
    expect(ink.contrast).toBeGreaterThanOrEqual(4.5)
  })

  it("sets the marker's type in the text colour on a pale accent", () => {
    const ink = paperMarkerInk(brand({ accent: '#f5d08a' }))
    expect(ink.color).toBe('#2b2119')
    expect(ink.contrast).toBeGreaterThanOrEqual(4.5)
  })
})

describe('paperFontHref', () => {
  it('asks for the display cut of a face that has one', () => {
    expect(paperFontHref('Fraunces', 900)).toBe(
      'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@144,900&display=block',
    )
    expect(paperFontHref('Inter', 800)).toBe(
      'https://fonts.googleapis.com/css2?family=Inter:wght@800&display=block',
    )
    expect(paperFontHref('Not A Google Face', 700)).toBeNull()
  })
})
