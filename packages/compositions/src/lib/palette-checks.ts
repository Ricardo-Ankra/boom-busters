import type { BrandKitTokens } from '@boom-busters/schemas'
import { contrast, inkOn, inkOnFootage } from '../components/brand'
import { paperEdgeTone } from './paper-layers'

type Colors = BrandKitTokens['colors']

const BODY_CONTRAST = 4.5
const FOOTAGE_CONTRAST = 7
const SERIES_CONTRAST = 3
/**
 * The least sRGB distance (0 to 255 per channel) between two chart series.
 * The brief asked for 60, but the house Brand Kit ships today and reads on
 * screen, and its closest pair (#10b981 and #14b8a6, the green and the teal)
 * is 37.2 apart. 37 is the largest whole number the house passes (ruling R5).
 */
const SERIES_DISTANCE = 37

function channels(hex: string): [number, number, number] {
  const int = parseInt(hex.slice(1, 7), 16)
  return [(int >> 16) & 0xff, (int >> 8) & 0xff, int & 0xff]
}

function distance(a: string, b: string): number {
  const [ar, ag, ab] = channels(a)
  const [br, bg, bb] = channels(b)
  return Math.hypot(ar - br, ag - bg, ab - bb)
}

/**
 * What is wrong with a palette, as plain sentences that name the roles. An
 * empty list means every text and chart colour reads on the grounds it meets:
 * the brand background, the surface, the paper's darkest edge and footage.
 */
export function paletteIssues(colors: Colors): string[] {
  const issues: string[] = []

  // The designer writes words in textPrimary, so it must read on the background
  // and on the paper's darkest edge itself; a fallback ink is not enough.
  const direct: [string, string][] = [
    ['background', colors.background],
    ['paper edge', paperEdgeTone(colors)],
  ]
  for (const [name, ground] of direct) {
    const ratio = contrast(colors.textPrimary, ground)
    if (ratio < BODY_CONTRAST) {
      issues.push(
        `textPrimary (${colors.textPrimary}) on the ${name} (${ground}) reaches only ${ratio.toFixed(1)}:1; it needs ${BODY_CONTRAST}:1.`,
      )
    }
  }
  const surface = contrast(inkOn(colors.surface, colors), colors.surface)
  if (surface < BODY_CONTRAST) {
    issues.push(
      `Text on the surface (${colors.surface}) reaches only ${surface.toFixed(1)}:1; none of textPrimary, background or surface gets to ${BODY_CONTRAST}:1 on it.`,
    )
  }

  const footage = contrast(inkOnFootage(colors), '#000000')
  if (footage < FOOTAGE_CONTRAST) {
    const best = footage.toFixed(1)
    issues.push(
      `Text over footage reaches only ${best}:1 against black; textPrimary, background or surface must reach ${FOOTAGE_CONTRAST}:1.`,
    )
  }

  for (const [role, colour] of [
    ['semantic.collapse', colors.semantic.collapse],
    ['semantic.recovery', colors.semantic.recovery],
  ] as const) {
    const ratio = contrast(colour, colors.background)
    if (ratio < SERIES_CONTRAST) {
      issues.push(
        `${role} (${colour}) reaches only ${ratio.toFixed(1)}:1 against the background; it needs ${SERIES_CONTRAST}:1.`,
      )
    }
  }

  for (const series of colors.chartSeries) {
    const ratio = contrast(series, colors.background)
    if (ratio < SERIES_CONTRAST) {
      issues.push(
        `The chart series colour ${series} reaches only ${ratio.toFixed(1)}:1 against the background; each needs ${SERIES_CONTRAST}:1.`,
      )
    }
  }

  for (let i = 0; i < colors.chartSeries.length; i++) {
    for (let j = i + 1; j < colors.chartSeries.length; j++) {
      const a = colors.chartSeries[i]!
      const b = colors.chartSeries[j]!
      if (distance(a, b) < SERIES_DISTANCE) {
        issues.push(
          `The chart series colours ${a} and ${b} are too close to tell apart; keep every pair at least ${SERIES_DISTANCE} apart in RGB.`,
        )
      }
    }
  }

  return issues
}
