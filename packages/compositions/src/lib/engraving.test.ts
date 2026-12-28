import { describe, expect, it } from 'vitest'
import { borderTicks, DIGIT_HEIGHT_EM, rosettePaths, sealNumberPx, tickWidth } from './engraving'

const points = (path: string) =>
  [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const)

describe('rosettePaths', () => {
  it('draws one closed path a strand, all inside the ring', () => {
    const paths = rosettePaths({ radius: 352, swing: 44, lobes: 30, strands: 6 })
    expect(paths).toHaveLength(6)
    expect(new Set(paths).size).toBe(6)
    for (const path of paths) {
      expect(path.endsWith('Z')).toBe(true)
      for (const [x, y] of points(path)) {
        const r = Math.hypot(x, y)
        expect(r).toBeLessThanOrEqual(396.2)
        expect(r).toBeGreaterThanOrEqual(307.8)
      }
    }
  })
})

describe('borderTicks', () => {
  it('keeps every tick between the two lines and out of the corners', () => {
    const [width, height, band] = [1840, 1000, 30]
    const ends = points(borderTicks({ width, height, band, gap: 12 }))
    expect(ends.length).toBeGreaterThan(400)
    for (const [x, y] of ends) {
      const inX = x > band && x < width - band
      const inY = y > band && y < height - band
      // On a side: along one axis clear of the corners, across the other in the band.
      expect(inX !== inY).toBe(true)
      expect(x > 0 && x < width && y > 0 && y < height).toBe(true)
    }
  })
})

describe('sealNumberPx', () => {
  it('keeps the corners of one and two digits inside the disc', () => {
    for (const number of [1, 5, 9, 10, 88]) {
      const px = sealNumberPx(number, 272, 0.64)
      const halfWidth = (String(number).length * 0.64 * px) / 2
      expect(Math.hypot(halfWidth, (DIGIT_HEIGHT_EM * px) / 2)).toBeLessThan(272 * 0.85)
    }
    expect(sealNumberPx(10, 272, 0.64)).toBeLessThan(sealNumberPx(5, 272, 0.64))
  })
})

describe('tickWidth', () => {
  it('is full for a normal film and narrows so a long one still fits', () => {
    expect(tickWidth(6, 824, 14, 56)).toBe(56)
    const width = tickWidth(15, 824, 14, 56)
    expect(width).toBeLessThan(56)
    expect(width).toBeGreaterThan(20)
    expect(width * 15 + 14 * 14).toBeLessThanOrEqual(824.01)
  })
})
