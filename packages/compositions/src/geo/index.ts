import worldLand from './world-land.json'

/**
 * Real land geometry for map slots, bundled into the repo — no tiles, no
 * network, no API key (decision 126). Both consumers draw from this one
 * module so the board's `MapPreview` and the `AnimatedMap` composition can
 * never disagree about where the coastline is:
 *
 * - the web app imports `@boom-busters/compositions/geo` (this file has no
 *   React or Remotion imports, so nothing video-related enters the bundle);
 * - `AnimatedMap` imports it relatively.
 *
 * Source: Natural Earth 1:110m, `ne_110m_land` (public domain / CC0,
 * naturalearthdata.com), coordinates rounded to 0.01° (~1.1 km — invisible
 * at documentary zoom levels) and consecutive duplicates dropped: 127
 * polygons, ~75 KB. The projection is equirectangular — a plate carrée over
 * the viewing window — because map slots say "the money moved from HERE to
 * THERE", not "navigate by this".
 */

export interface GeoPoint {
  lat: number
  lon: number
}

/** A viewing window in degrees. West < east, south < north, always. */
export interface GeoBounds {
  west: number
  east: number
  south: number
  north: number
}

interface WorldLand {
  /** polygon → rings (first outer, rest holes) → [lon, lat] points. */
  polygons: number[][][][]
}

const LAND: WorldLand = worldLand as WorldLand

/** Per-polygon bounding boxes, computed once — cheap visibility culling. */
const POLYGON_BOUNDS: GeoBounds[] = LAND.polygons.map((rings) => {
  let west = 180
  let east = -180
  let south = 90
  let north = -90
  for (const ring of rings) {
    for (const point of ring) {
      const lon = point[0]!
      const lat = point[1]!
      if (lon < west) west = lon
      if (lon > east) east = lon
      if (lat < south) south = lat
      if (lat > north) north = lat
    }
  }
  return { west, east, south, north }
})

/**
 * The viewing window around a set of locations: their bounding box, padded,
 * and never so tight that a single city becomes a featureless void. The
 * exact maths the visual board has used since M5 — extracted, not changed.
 */
export function fitBounds(points: readonly GeoPoint[]): GeoBounds {
  const lats = points.map((point) => point.lat)
  const lons = points.map((point) => point.lon)
  const padLon = Math.max(8, (Math.max(...lons) - Math.min(...lons)) * 0.25)
  const padLat = Math.max(5, (Math.max(...lats) - Math.min(...lats)) * 0.25)
  return {
    west: Math.max(-180, Math.min(...lons) - padLon),
    east: Math.min(180, Math.max(...lons) + padLon),
    south: Math.max(-90, Math.min(...lats) - padLat),
    north: Math.min(90, Math.max(...lats) + padLat),
  }
}

/** Expand (factor > 1) or tighten a window around its centre, world-clamped. */
export function scaleBounds(bounds: GeoBounds, factor: number): GeoBounds {
  const centreLon = (bounds.west + bounds.east) / 2
  const centreLat = (bounds.south + bounds.north) / 2
  const halfLon = ((bounds.east - bounds.west) / 2) * factor
  const halfLat = ((bounds.north - bounds.south) / 2) * factor
  return {
    west: Math.max(-180, centreLon - halfLon),
    east: Math.min(180, centreLon + halfLon),
    south: Math.max(-90, centreLat - halfLat),
    north: Math.min(90, centreLat + halfLat),
  }
}

/** Expand or tighten a window around its centre, never clamped, so its proportions hold. */
export function zoomBounds(bounds: GeoBounds, factor: number): GeoBounds {
  const centreLon = (bounds.west + bounds.east) / 2
  const centreLat = (bounds.south + bounds.north) / 2
  const halfLon = ((bounds.east - bounds.west) / 2) * factor
  const halfLat = ((bounds.north - bounds.south) / 2) * factor
  return {
    west: centreLon - halfLon,
    east: centreLon + halfLon,
    south: centreLat - halfLat,
    north: centreLat + halfLat,
  }
}

/** Slide a span back inside its limits; one too wide for them is centred over them. */
function slideInside(low: number, high: number, min: number, max: number): [number, number] {
  if (high - low >= max - min) {
    const over = (high - low - (max - min)) / 2
    return [min - over, max + over]
  }
  if (low < min) return [min, high + (min - low)]
  if (high > max) return [low - (high - max), max]
  return [low, high]
}

/**
 * The window around a set of locations at the frame's own proportions.
 * `fitBounds` alone maps its box onto whatever frame it is given, so Paris to
 * Suwon (a wide, shallow box) came out as a smeared Asia on the Mistral film.
 * This grows the short side until a degree north is as long on screen as the
 * same distance east, at the window's middle latitude.
 */
export function frameBounds(points: readonly GeoPoint[], width: number, height: number): GeoBounds {
  const lats = points.map((point) => point.lat)
  const lons = points.map((point) => point.lon)
  const [south, north] = [Math.min(...lats), Math.max(...lats)]
  const [west, east] = [Math.min(...lons), Math.max(...lons)]
  const midLat = (south + north) / 2
  const midLon = (west + east) / 2
  // A degree of longitude shrinks towards the poles; past 65 it is held, or the window runs away.
  const squeeze = Math.cos((Math.min(65, Math.abs(midLat)) * Math.PI) / 180)
  const aspect = width / height

  let spanLon = east - west + 2 * Math.max(8, (east - west) * 0.25)
  let spanLat = north - south + 2 * Math.max(5, (north - south) * 0.25)
  if ((spanLon * squeeze) / spanLat < aspect) spanLon = (spanLat * aspect) / squeeze
  else spanLat = (spanLon * squeeze) / aspect

  const [w, e] = slideInside(midLon - spanLon / 2, midLon + spanLon / 2, -180, 180)
  const [s, n] = slideInside(midLat - spanLat / 2, midLat + spanLat / 2, -90, 90)
  return { west: w, east: e, south: s, north: n }
}

/** The most characters a place label carries; longer is a note, not a name. */
export const MAP_LABEL_MAX = 28

/**
 * A place's label as the map prints it: the name, without the bracketed note a
 * planner adds for itself ("Sweden (second site, location not named)").
 */
export function mapLabel(label: string): string {
  const name = label
    .replace(/\s*\([^)]*\)?/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return name === '' ? label.trim() : name
}

/** A rough width per character for a label, in em: a little over the house faces' average. */
const LABEL_EM = 0.58
/** The label's line height, in em. */
const LABEL_LINE_EM = 1.15

/** How much a route leg bows, as a share of its length. */
const ROUTE_BOW = 0.16

type Point = { x: number; y: number }

/** The control point of a route leg's arc, bowed towards the top of the frame. */
function legControl(from: Point, to: Point): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const side = dx >= 0 ? 1 : -1
  return {
    x: (from.x + to.x) / 2 + dy * ROUTE_BOW * side,
    y: (from.y + to.y) / 2 - dx * ROUTE_BOW * side,
  }
}

/** One route leg as a gentle arc. */
export function legPath(from: Point, to: Point): string {
  const bow = legControl(from, to)
  return `M${from.x.toFixed(1)} ${from.y.toFixed(1)}Q${bow.x.toFixed(1)} ${bow.y.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`
}

/** Points along every leg of the route through `pins`, for a label to keep off. */
function routePoints(pins: readonly Point[], steps = 40): Point[] {
  return pins.slice(1).flatMap((to, index) => {
    const from = pins[index]!
    const bow = legControl(from, to)
    return Array.from({ length: steps - 1 }, (_, step) => {
      const t = (step + 1) / steps
      const mix = (a: number, b: number, c: number) =>
        (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c
      return { x: mix(from.x, bow.x, to.x), y: mix(from.y, bow.y, to.y) }
    })
  })
}

export interface PlacedLabel {
  text: string
  /** SVG text position: the anchor point on the baseline. */
  x: number
  y: number
  anchor: 'start' | 'middle' | 'end'
  size: number
  /** The label's box, for checks. */
  box: { x0: number; y0: number; x1: number; y1: number }
  /** False when no position kept it off its neighbours. */
  clear: boolean
}

type LabelBox = PlacedLabel['box']

const overlapArea = (a: LabelBox, b: LabelBox): number =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) *
  Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))

/**
 * Where each place's label sits: beside its pin on whichever side is inside
 * the frame and off every other pin and label, and off the route line where it
 * can be. The old map always drew right
 * of the pin, so a pin near the edge lost its name and two near pins printed
 * one name over the other.
 */
export function placeLabels(
  pins: readonly { x: number; y: number; label: string }[],
  frame: {
    width: number
    height: number
    size: number
    margin: number
    pin: number
    /** The map draws its route through the pins, so names keep off the line. */
    route?: boolean
  },
): PlacedLabel[] {
  const { width, height, margin, pin } = frame
  const dots: LabelBox[] = pins.map(({ x, y }) => ({
    x0: x - pin,
    y0: y - pin,
    x1: x + pin,
    y1: y + pin,
  }))
  const line = frame.route ? routePoints(pins) : []
  const placed: PlacedLabel[] = []
  pins.forEach((point, index) => {
    const text = mapLabel(point.label)
    // A very long name shrinks to fit rather than running off the frame.
    const size = Math.min(frame.size, (width - 2 * margin) / Math.max(1, text.length * LABEL_EM))
    const w = text.length * LABEL_EM * size
    const h = LABEL_LINE_EM * size
    const gap = pin + size * 0.3
    const candidates: { anchor: PlacedLabel['anchor']; x: number; mid: number }[] = [
      { anchor: 'start', x: point.x + gap, mid: point.y },
      { anchor: 'end', x: point.x - gap, mid: point.y },
      { anchor: 'middle', x: point.x, mid: point.y - gap - h / 2 },
      { anchor: 'middle', x: point.x, mid: point.y + gap + h / 2 },
      { anchor: 'start', x: point.x + gap, mid: point.y - h },
      { anchor: 'start', x: point.x + gap, mid: point.y + h },
      { anchor: 'end', x: point.x - gap, mid: point.y - h },
      { anchor: 'end', x: point.x - gap, mid: point.y + h },
    ]
    const others = [...dots.filter((_, at) => at !== index), ...placed.map((label) => label.box)]
    const scored = candidates.map((candidate) => {
      const left =
        candidate.anchor === 'start'
          ? candidate.x
          : candidate.anchor === 'end'
            ? candidate.x - w
            : candidate.x - w / 2
      // Slid back inside the frame; how far it had to move counts against it.
      const x0 = Math.min(Math.max(left, margin), Math.max(margin, width - margin - w))
      const top = candidate.mid - h / 2
      const y0 = Math.min(Math.max(top, margin), Math.max(margin, height - margin - h))
      const box = { x0, y0, x1: x0 + w, y1: y0 + h }
      const hits = others.reduce((sum, other) => sum + overlapArea(box, other), 0)
      const moved = Math.abs(x0 - left) + Math.abs(y0 - top)
      // A line under a name is untidy, never unreadable: it settles a choice
      // between clear sides and does not make a side unclear.
      const crossed = line.some(({ x, y }) => x > x0 && x < x0 + w && y > y0 && y < y0 + h)
      return {
        candidate,
        box,
        dx: x0 - left,
        hits,
        cost: hits + moved * size + (crossed ? h * h : 0),
      }
    })
    const best = scored.reduce((a, b) => (b.cost < a.cost ? b : a))
    placed.push({
      text,
      x: best.candidate.x + best.dx,
      y: best.box.y0 + h * 0.74,
      anchor: best.candidate.anchor,
      size,
      box: best.box,
      clear: best.hits === 0,
    })
  })
  return placed
}

/** Two pins nearer than this, on a 1920 frame, read as one. */
const PINS_APART_PX = 56

/**
 * What is wrong with a map before anyone sees it, in the words the board uses.
 * Judged on the film's 1920 x 1080 frame.
 */
export function mapIssues(
  locations: readonly { label: string; lat: number; lon: number }[],
): string[] {
  const [width, height] = [1920, 1080]
  const issues: string[] = []
  for (const { label } of locations) {
    if (/\(/.test(label)) {
      issues.push(`the label "${label}" carries a note; the map prints "${mapLabel(label)}"`)
    }
    if (mapLabel(label).length > MAP_LABEL_MAX) {
      issues.push(`the label "${mapLabel(label)}" is too long for a map; name the place alone`)
    }
  }
  const { x, y } = projector(frameBounds(locations, width, height), width, height)
  const pins = locations.map((location) => ({ x: x(location.lon), y: y(location.lat) }))
  for (let b = 1; b < pins.length; b += 1) {
    for (let a = 0; a < b; a += 1) {
      const apart = Math.hypot(pins[a]!.x - pins[b]!.x, pins[a]!.y - pins[b]!.y)
      if (apart >= PINS_APART_PX) continue
      issues.push(
        `"${mapLabel(locations[a]!.label)}" and "${mapLabel(locations[b]!.label)}" land on one spot at this scale; keep one, or show it another way`,
      )
    }
  }
  return issues
}

/** Linear blend between two windows — the map camera's flight path. */
export function interpolateBounds(from: GeoBounds, to: GeoBounds, t: number): GeoBounds {
  const lerp = (a: number, b: number) => a + (b - a) * t
  return {
    west: lerp(from.west, to.west),
    east: lerp(from.east, to.east),
    south: lerp(from.south, to.south),
    north: lerp(from.north, to.north),
  }
}

/** Degrees → pixels for a window rendered at width × height. */
export function projector(
  bounds: GeoBounds,
  width: number,
  height: number,
): { x: (lon: number) => number; y: (lat: number) => number } {
  return {
    x: (lon) => ((lon - bounds.west) / (bounds.east - bounds.west)) * width,
    y: (lat) => ((bounds.north - lat) / (bounds.north - bounds.south)) * height,
  }
}

/**
 * Graticule line positions at a spacing that yields a handful of lines, not
 * a grid — also extracted verbatim from the board's MapPreview.
 */
export function graticule(bounds: GeoBounds): { lons: number[]; lats: number[] } {
  const lonStep = Math.ceil((bounds.east - bounds.west) / 6 / 5) * 5 || 5
  const latStep = Math.ceil((bounds.north - bounds.south) / 4 / 5) * 5 || 5
  const lons: number[] = []
  for (let lon = Math.ceil(bounds.west / lonStep) * lonStep; lon <= bounds.east; lon += lonStep)
    lons.push(lon)
  const lats: number[] = []
  for (let lat = Math.ceil(bounds.south / latStep) * latStep; lat <= bounds.north; lat += latStep)
    lats.push(lat)
  return { lons, lats }
}

function boundsIntersect(a: GeoBounds, b: GeoBounds): boolean {
  return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south
}

/** Even-odd ray cast: is the point inside the polygon (holes respected)? */
function pointInPolygon(rings: number[][][], lon: number, lat: number): boolean {
  let inside = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const xi = ring[i]![0]!
      const yi = ring[i]![1]!
      const xj = ring[j]![0]!
      const yj = ring[j]![1]!
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
        inside = !inside
      }
    }
  }
  return inside
}

/**
 * Should this polygon be drawn for this window? The bounding box says maybe;
 * bounding boxes of continent-sized polygons cover oceans they do not touch
 * (the Americas' box blankets most of the Pacific), so confirm with either a
 * vertex inside the window or the window's centre inside the polygon — the
 * latter catches a window entirely surrounded by land, which has no coast
 * vertices to find.
 */
function polygonVisible(rings: number[][][], bounds: GeoBounds): boolean {
  for (const ring of rings) {
    for (const point of ring) {
      const lon = point[0]!
      const lat = point[1]!
      if (lon >= bounds.west && lon <= bounds.east && lat >= bounds.south && lat <= bounds.north) {
        return true
      }
    }
  }
  return pointInPolygon(rings, (bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2)
}

/**
 * SVG path data for every land polygon visible in the window, projected to
 * width × height. One path per polygon, rings concatenated — render with
 * `fillRule="evenodd"` so lakes (the Caspian) stay water. Coordinates round
 * to 0.1 px to keep the DOM light; overflow past the edges is expected and
 * clipped by the SVG viewBox.
 */
export function landPaths(bounds: GeoBounds, width: number, height: number): string[] {
  const { x, y } = projector(bounds, width, height)
  const paths: string[] = []
  LAND.polygons.forEach((rings, index) => {
    if (!boundsIntersect(POLYGON_BOUNDS[index]!, bounds)) return
    if (!polygonVisible(rings, bounds)) return
    let d = ''
    for (const ring of rings) {
      ring.forEach((point, pointIndex) => {
        const px = Math.round(x(point[0]!) * 10) / 10
        const py = Math.round(y(point[1]!) * 10) / 10
        d += `${pointIndex === 0 ? 'M' : 'L'}${px} ${py}`
      })
      d += 'Z'
    }
    paths.push(d)
  })
  return paths
}
