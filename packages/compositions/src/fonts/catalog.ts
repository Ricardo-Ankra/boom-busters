import googleFontsData from './google-fonts.json'

/**
 * The house picks (build spec sections 8.2 and 10.1): bundled via
 * @remotion/google-fonts at exactly these weights, so a channel on them
 * renders as it always has. Since decision 491 a Brand Kit may name any
 * Google Fonts family (`GOOGLE_FONTS` below); the others load at render from
 * Google's CSS API.
 *
 * This module is pure data with no React or Remotion imports. The house picks
 * are SIL OFL 1.1, safe for commercial video.
 */

export type FontRole = 'heading' | 'title' | 'body' | 'numbers' | 'captions'

export interface AvailableFont {
  family: string
  /** The weights bundled — a Brand Kit weight is snapped to the nearest. */
  weights: readonly number[]
  /** Which typography roles the family suits; the UI groups by this. */
  roles: readonly FontRole[]
  licence: 'SIL OFL 1.1'
}

export const AVAILABLE_FONTS: readonly AvailableFont[] = [
  {
    family: 'Inter',
    weights: [400, 500, 600, 700, 800],
    roles: ['heading', 'title', 'body', 'captions'],
    licence: 'SIL OFL 1.1',
  },
  {
    family: 'Archivo',
    weights: [500, 600, 700, 800],
    roles: ['heading', 'title', 'captions'],
    licence: 'SIL OFL 1.1',
  },
  {
    // The headline card's serif (decision 257). A news clipping set in the
    // same grotesque as the rest of the film does not read as a clipping.
    family: 'Source Serif 4',
    weights: [400, 600, 700],
    roles: ['heading', 'title', 'body'],
    licence: 'SIL OFL 1.1',
  },
  {
    family: 'JetBrains Mono',
    weights: [400, 500, 600, 700],
    roles: ['numbers'],
    licence: 'SIL OFL 1.1',
  },
] as const

// ---------------------------------------------------------------------------
// The Google Fonts library (decision 491)
// ---------------------------------------------------------------------------

/** A family Google Fonts serves, with the upright weights it has. */
export interface GoogleFont {
  family: string
  weights: readonly number[]
  mono: boolean
}

/**
 * Every Google Fonts family with a Latin subset, under Google's own names.
 * Generated from @remotion/google-fonts by `scripts/build-google-fonts.cjs`;
 * all are free for commercial use (SIL OFL, Apache 2.0 or the Ubuntu licence).
 * A family that is not one of the house picks is loaded at render from
 * Google's CSS API (`fonts/load.ts`).
 */
export const GOOGLE_FONTS: readonly GoogleFont[] = (
  googleFontsData as unknown as [string, number[], 1?][]
).map(([family, weights, mono]) => ({ family, weights, mono: mono === 1 }))

const BY_FAMILY = new Map(GOOGLE_FONTS.map((font) => [font.family, font]))
const BY_LOWER = new Map(GOOGLE_FONTS.map((font) => [font.family.toLowerCase(), font]))

/** The Google entry for an exact family name. */
export function googleFont(family: string): GoogleFont | undefined {
  return BY_FAMILY.get(family)
}

/** The Google entry for a name as typed: any case, stray spaces trimmed. */
export function findGoogleFont(typed: string): GoogleFont | undefined {
  return BY_LOWER.get(typed.trim().replace(/\s+/g, ' ').toLowerCase())
}

export function isMonospaced(family: string): boolean {
  return googleFont(family)?.mono ?? false
}

/**
 * A family's entry with the weights this package loads: a house pick keeps
 * its bundled weights, any other Google family has every weight Google serves.
 */
export function availableFont(
  family: string,
): { family: string; weights: readonly number[] } | undefined {
  return AVAILABLE_FONTS.find((font) => font.family === family) ?? googleFont(family)
}

/** The weight the face draws for a requested one: the nearest it has, the heavier on a tie. */
export function nearestWeight(family: string, weight: number): number {
  const font = availableFont(family)
  if (!font || font.weights.length === 0) return weight
  return font.weights.reduce((best, candidate) => {
    const gap = Math.abs(candidate - weight)
    const bestGap = Math.abs(best - weight)
    return gap < bestGap || (gap === bestGap && candidate > best) ? candidate : best
  })
}

/**
 * Loud failure for a family Google does not serve: a timeline naming one must
 * fail before a frame renders, not fall back silently to whatever the OS has.
 */
export function assertKnownFamily(family: string): { family: string; weights: readonly number[] } {
  const font = availableFont(family)
  if (!font) throw new Error(`font "${family}" is not a Google Fonts family`)
  return font
}

/** The Google CSS API URL for these families at these weights; null when there are none. */
export function googleFontsHref(
  requests: readonly { family: string; weights: readonly number[] }[],
): string | null {
  const params = requests
    .filter((request) => request.weights.length > 0)
    .map((request) => {
      const weights = [...new Set(request.weights)].sort((a, b) => a - b)
      return `family=${encodeURIComponent(request.family).replace(/%20/g, '+')}:wght@${weights.join(';')}`
    })
  return params.length > 0
    ? `https://fonts.googleapis.com/css2?${params.join('&')}&display=block`
    : null
}
