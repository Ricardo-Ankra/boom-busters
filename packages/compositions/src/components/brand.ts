import type { CSSProperties } from 'react'
import type { BrandKitTokens, TypeRole } from '@boom-busters/schemas'
import type { Ground } from '../lib/ground'

/**
 * A typography role as CSS. `basePx` is the role's size at 1080p BEFORE the
 * role's own sizeScale; callers multiply by the frame scale so the same
 * tokens hold on a 9:16 short. Numbers are always tabular lining — money
 * amounts must line up (spec section 10).
 */
export function typeStyle(role: TypeRole, basePx: number, frameScale = 1): CSSProperties {
  return {
    fontFamily: `"${role.family}", sans-serif`,
    fontWeight: role.weight,
    fontSize: Math.round(basePx * role.sizeScale * frameScale),
    letterSpacing: `${role.letterSpacing}em`,
    textTransform: role.transform,
    fontVariantNumeric: 'tabular-nums lining-nums',
  }
}

/** #rrggbb + alpha in [0,1] → #rrggbbaa. Brand colours are always 6-digit hex. */
export function withAlpha(hex: string, alpha: number): string {
  const channel = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
  return `${hex}${channel.toString(16).padStart(2, '0')}`
}

// ---------------------------------------------------------------------------
// Ink: which text colour reads on a given ground
// ---------------------------------------------------------------------------

type InkColors = Pick<
  BrandKitTokens['colors'],
  'textPrimary' | 'textSecondary' | 'background' | 'surface'
>

/** Body text needs 4.5:1; secondary text, set large on the overlays, 3:1. */
const TEXT_CONTRAST = 4.5
const SECONDARY_CONTRAST = 3
/** Text over footage carries a black shadow, so it must be light: 7:1 against black. */
const FOOTAGE_CONTRAST = 7
const SECONDARY_ALPHA = 0.78

function luminance(hex: string): number {
  const int = parseInt(hex.slice(1, 7), 16)
  const channel = (value: number): number => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return (
    0.2126 * channel((int >> 16) & 0xff) +
    0.7152 * channel((int >> 8) & 0xff) +
    0.0722 * channel(int & 0xff)
  )
}

/** WCAG 2.1 contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * The text colour for a ground. The house overlays were drawn for a dark
 * channel with light text; a channel on a light ground has dark text, which
 * would vanish on its own dark `primary` panel. So `textPrimary` is kept
 * wherever it reads (every dark channel, unchanged), then the background (the
 * off-white of a light channel), then the surface; if none reaches the bar,
 * whichever reads best.
 */
export function inkOn(ground: string, colors: InkColors, minimum = TEXT_CONTRAST): string {
  const candidates = [colors.textPrimary, colors.background, colors.surface]
  const first = candidates.find((candidate) => contrast(candidate, ground) >= minimum)
  if (first !== undefined) return first
  return candidates.reduce((best, candidate) =>
    contrast(candidate, ground) > contrast(best, ground) ? candidate : best,
  )
}

/** Secondary text on a ground: `textSecondary` where it reads, else the ink, softened. */
export function secondaryInkOn(ground: string, colors: InkColors): string {
  if (contrast(colors.textSecondary, ground) >= SECONDARY_CONTRAST) return colors.textSecondary
  return withAlpha(inkOn(ground, colors), SECONDARY_ALPHA)
}

/**
 * Text straight on footage (captions, the wordmark, the minimal lower third)
 * sits on a black shadow, whatever the picture, so it must be light.
 */
export function inkOnFootage(colors: InkColors): string {
  return inkOn('#000000', colors, FOOTAGE_CONTRAST)
}

export function secondaryInkOnFootage(colors: InkColors): string {
  if (contrast(colors.textSecondary, '#000000') >= FOOTAGE_CONTRAST) return colors.textSecondary
  return withAlpha(inkOnFootage(colors), SECONDARY_ALPHA)
}

/**
 * Text straight on the picture over whatever is under it (decision 492):
 * the footage ink over a photograph or clip; over a graphic, the ink that
 * reads on the brand background. On a dark channel the two are the same.
 */
export function inkOnGround(ground: Ground, colors: InkColors): string {
  return ground === 'graphic' ? inkOn(colors.background, colors) : inkOnFootage(colors)
}

export function secondaryInkOnGround(ground: Ground, colors: InkColors): string {
  return ground === 'graphic'
    ? secondaryInkOn(colors.background, colors)
    : secondaryInkOnFootage(colors)
}

/**
 * The shadow under text on the picture. Wherever the ink is the footage ink
 * it keeps its black shadow, exactly as before; dark ink over a light
 * graphic gets a halo in the background colour instead, which lifts it off a
 * chart line where a black shadow would only smudge it.
 */
export function shadowOnGround(
  ground: Ground,
  colors: InkColors,
  footageShadow: string,
  blurPx: number,
): string {
  if (inkOnGround(ground, colors) === inkOnFootage(colors)) return footageShadow
  return `0 0 ${blurPx}px ${withAlpha(colors.background, 0.9)}, 0 0 3px ${withAlpha(colors.background, 0.9)}`
}

/** The frame scale: 1 at 1080p in either orientation. */
export function frameScale(width: number, height: number): number {
  return Math.min(width, height) / 1080
}

/**
 * A role's face at an exact size, whatever its sizeScale: for layouts with
 * fixed boxes (the point Short's end and follow cards, decision 479), where a
 * brand's bigger headings would overrun the box below.
 */
export function fixedTypeStyle(role: TypeRole, px: number, frameScale = 1): CSSProperties {
  return typeStyle(role, px / role.sizeScale, frameScale)
}
