import { describe, expect, it } from 'vitest'
import {
  fitBounds,
  frameBounds,
  graticule,
  interpolateBounds,
  landPaths,
  mapIssues,
  mapLabel,
  placeLabels,
  projector,
  scaleBounds,
  zoomBounds,
} from './index'
import worldLand from './world-land.json'

describe('world geometry data', () => {
  const polygons = (worldLand as { polygons: number[][][][] }).polygons

  it('carries the full Natural Earth 110m land set', () => {
    expect(polygons.length).toBeGreaterThan(100)
  })

  it('keeps every coordinate on the globe and every ring drawable', () => {
    for (const rings of polygons) {
      for (const ring of rings) {
        expect(ring.length).toBeGreaterThanOrEqual(4)
        for (const point of ring) {
          expect(point[0]).toBeGreaterThanOrEqual(-180)
          expect(point[0]).toBeLessThanOrEqual(180)
          expect(point[1]).toBeGreaterThanOrEqual(-90)
          expect(point[1]).toBeLessThanOrEqual(90)
        }
      }
    }
  })

  it('has at least one polygon with a hole, rendered via evenodd', () => {
    // Eurasia's Caspian Sea — the reason landPaths concatenates rings.
    expect(polygons.some((rings) => rings.length > 1)).toBe(true)
  })
})

describe('fitBounds', () => {
  it('pads a single city into a window, never a featureless void', () => {
    const bounds = fitBounds([{ lat: 51.5, lon: -0.12 }])
    expect(bounds.east - bounds.west).toBeCloseTo(16)
    expect(bounds.north - bounds.south).toBeCloseTo(10)
  })

  it('clamps to the world at the edges', () => {
    const bounds = fitBounds([{ lat: 89, lon: 179 }])
    expect(bounds.east).toBe(180)
    expect(bounds.north).toBe(90)
  })
})

describe('projector', () => {
  it('maps the window corners to the frame corners', () => {
    const bounds = { west: -10, east: 10, south: -5, north: 5 }
    const { x, y } = projector(bounds, 200, 100)
    expect(x(-10)).toBe(0)
    expect(x(10)).toBe(200)
    expect(y(5)).toBe(0)
    expect(y(-5)).toBe(100)
  })
})

describe('camera maths', () => {
  it('scaleBounds expands around the centre', () => {
    const bounds = { west: -10, east: 10, south: -5, north: 5 }
    const wider = scaleBounds(bounds, 2)
    expect(wider).toEqual({ west: -20, east: 20, south: -10, north: 10 })
  })

  it('interpolateBounds is the identity at its ends', () => {
    const a = { west: -20, east: 20, south: -10, north: 10 }
    const b = { west: -10, east: 10, south: -5, north: 5 }
    expect(interpolateBounds(a, b, 0)).toEqual(a)
    expect(interpolateBounds(a, b, 1)).toEqual(b)
    expect(interpolateBounds(a, b, 0.5)).toEqual({ west: -15, east: 15, south: -7.5, north: 7.5 })
  })
})

describe('landPaths', () => {
  it('finds coastline around Britain', () => {
    const bounds = fitBounds([{ lat: 51.5, lon: -0.12 }])
    const paths = landPaths(bounds, 640, 360)
    expect(paths.length).toBeGreaterThan(0)
    expect(paths[0]).toMatch(/^M-?[\d.]+ -?[\d.]+L/)
  })

  it('returns nothing for open ocean', () => {
    // The South Pacific between Chile and the islands: all water at 110m.
    const bounds = { west: -130, east: -120, south: -50, north: -40 }
    expect(landPaths(bounds, 640, 360)).toEqual([])
  })

  it('keeps a window entirely surrounded by land — no coast vertex needed', () => {
    // Central Kansas: no coastline for a thousand kilometres, but the
    // Americas polygon must still be drawn or the map would be all sea.
    const bounds = { west: -100, east: -96, south: 37, north: 40 }
    expect(landPaths(bounds, 640, 360).length).toBeGreaterThan(0)
  })

  it('culls by polygon bounding box — a Europe window excludes the Americas', () => {
    const europe = fitBounds([
      { lat: 51.5, lon: -0.12 },
      { lat: 48.9, lon: 2.35 },
    ])
    const world = { west: -180, east: 180, south: -90, north: 90 }
    expect(landPaths(europe, 640, 360).length).toBeLessThan(landPaths(world, 640, 360).length)
  })
})

describe('graticule', () => {
  it('yields a handful of lines, not a grid', () => {
    const bounds = fitBounds([{ lat: 51.5, lon: -0.12 }])
    const { lons, lats } = graticule(bounds)
    expect(lons.length).toBeGreaterThan(0)
    expect(lons.length).toBeLessThanOrEqual(8)
    expect(lats.length).toBeGreaterThan(0)
    expect(lats.length).toBeLessThanOrEqual(6)
  })
})

const PARIS = { label: 'Paris', lat: 48.86, lon: 2.35 }
const SUWON = { label: 'Suwon (Samsung HQ)', lat: 37.26, lon: 127.03 }
const BRUYERES = { label: 'Bruyeres-le-Chatel', lat: 48.59, lon: 2.19 }
const SINGAPORE = { label: 'Singapore', lat: 1.35, lon: 103.82 }

describe('frameBounds', () => {
  /** Pixels per kilometre east and north at the window's middle. */
  const scales = (points: { lat: number; lon: number }[], width: number, height: number) => {
    const bounds = frameBounds(points, width, height)
    const mid = (Math.min(...points.map((p) => p.lat)) + Math.max(...points.map((p) => p.lat))) / 2
    return {
      east: width / ((bounds.east - bounds.west) * Math.cos((mid * Math.PI) / 180)),
      north: height / (bounds.north - bounds.south),
    }
  }

  it.each([
    ['a wide, shallow pair', [PARIS, SUWON]],
    [
      'a tall, narrow pair',
      [
        { lat: 60, lon: 18 },
        { lat: -34, lon: 19 },
      ],
    ],
    ['one city', [PARIS]],
  ])('keeps the land in proportion for %s', (_name, points) => {
    for (const [width, height] of [
      [1920, 1080],
      [1080, 1920],
      [480, 270],
    ] as const) {
      const { east, north } = scales(points, width, height)
      expect(east / north).toBeCloseTo(1, 5)
    }
  })

  it('holds every place inside the frame', () => {
    const points = [PARIS, SUWON, SINGAPORE]
    const { x, y } = projector(frameBounds(points, 1920, 1080), 1920, 1080)
    for (const point of points) {
      expect(x(point.lon)).toBeGreaterThan(96)
      expect(x(point.lon)).toBeLessThan(1824)
      expect(y(point.lat)).toBeGreaterThan(54)
      expect(y(point.lat)).toBeLessThan(1026)
    }
  })

  it('slides off the edge of the world without changing its shape', () => {
    const { east, north } = scales([{ lat: 64, lon: 178 }], 1920, 1080)
    expect(frameBounds([{ lat: 64, lon: 178 }], 1920, 1080).east).toBe(180)
    expect(east / north).toBeCloseTo(1, 5)
  })

  it('zooms without clamping, so a camera move never bends the land', () => {
    const bounds = { west: -170, east: 170, south: -85, north: 85 }
    expect(zoomBounds(bounds, 2)).toEqual({ west: -340, east: 340, south: -170, north: 170 })
  })
})

describe('mapLabel', () => {
  it('prints the name and drops the note', () => {
    expect(mapLabel('Sweden (second site, location not named)')).toBe('Sweden')
    expect(mapLabel('Suwon (Samsung')).toBe('Suwon')
    expect(mapLabel('Paris')).toBe('Paris')
    expect(mapLabel('(unnamed)')).toBe('(unnamed)')
  })
})

describe('placeLabels', () => {
  const frame = { width: 1920, height: 1080, size: 40, margin: 72, pin: 9 }

  it('sits to the right of a pin with room, and to the left of one at the right edge', () => {
    const [left, right] = placeLabels(
      [
        { x: 300, y: 500, label: 'Paris' },
        { x: 1800, y: 500, label: 'Suwon' },
      ],
      frame,
    )
    expect(left!.anchor).toBe('start')
    expect(right!.anchor).toBe('end')
  })

  it('keeps every label inside the margins and off its neighbours', () => {
    const labels = placeLabels(
      [
        { x: 900, y: 500, label: 'Amsterdam' },
        { x: 960, y: 520, label: 'Luxembourg' },
        { x: 1870, y: 40, label: 'Vladivostok' },
        { x: 20, y: 1060, label: 'San Francisco' },
      ],
      frame,
    )
    for (const { box, clear } of labels) {
      expect(clear).toBe(true)
      expect(box.x0).toBeGreaterThanOrEqual(72)
      expect(box.x1).toBeLessThanOrEqual(1848)
      expect(box.y0).toBeGreaterThanOrEqual(72)
      expect(box.y1).toBeLessThanOrEqual(1008)
    }
  })
})

describe('placeLabels and the route', () => {
  it('puts a name on the side the route does not leave by', () => {
    const pins = [
      { x: 200, y: 300, label: 'Munich' },
      { x: 1500, y: 320, label: 'Singapore' },
    ]
    const frame = { width: 1920, height: 1080, size: 40, margin: 72, pin: 9 }
    expect(placeLabels(pins, frame)[0]!.anchor).toBe('start')
    const routed = placeLabels(pins, { ...frame, route: true })[0]!
    expect(routed.clear).toBe(true)
    expect([routed.anchor, routed.box.y0 > 300]).not.toEqual(['start', false])
  })
})

describe('mapIssues', () => {
  it('passes a clean map', () => {
    expect(mapIssues([PARIS, SINGAPORE])).toEqual([])
  })

  it('names a note in a label, a label too long, and two places on one spot', () => {
    expect(mapIssues([PARIS, SUWON])[0]).toContain('carries a note')
    expect(mapIssues([{ ...PARIS, label: 'The headquarters of the company' }])[0]).toContain(
      'too long',
    )
    expect(mapIssues([PARIS, BRUYERES])[0]).toContain('land on one spot')
  })
})
