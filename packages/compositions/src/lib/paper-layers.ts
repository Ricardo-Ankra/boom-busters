import type { BrandKitTokens } from '@boom-busters/schemas'

type Colors = BrandKitTokens['colors']

/**
 * The paper a painted channel's graphics sit on. A description first, so the
 * renderer, the board's still and the checks (`paperEdgeTone`) read one set of
 * numbers: the brand background as the sheet, a faint fibre in the surface
 * colour over it, and edges that darken a little, as a sheet does under a lamp.
 */
export interface PaperLayers {
  base: string
  fibre: { tint: string; opacity: number; baseFrequency: string; numOctaves: number; seed: number }
  vignette: { color: string; opacity: number }
}

/** How far the edge colour is scaled towards black, 0 to 1. */
const EDGE_DARKEN = 0.22
const EDGE_OPACITY = 0.55

export function channels(hex: string): [number, number, number] {
  const int = parseInt(hex.slice(1, 7), 16)
  return [(int >> 16) & 0xff, (int >> 8) & 0xff, int & 0xff]
}

export function toHex([r, g, b]: [number, number, number]): string {
  const part = (value: number): string =>
    Math.round(Math.min(255, Math.max(0, value)))
      .toString(16)
      .padStart(2, '0')
  return `#${part(r)}${part(g)}${part(b)}`
}

/** `hex` with each RGB channel scaled towards black by `amount` (0 to 1). */
export function darken(hex: string, amount: number): string {
  const [r, g, b] = channels(hex)
  const keep = 1 - amount
  return toHex([r * keep, g * keep, b * keep])
}

export function paperLayers(colors: Colors): PaperLayers {
  return {
    base: colors.background,
    fibre: {
      tint: colors.surface,
      opacity: 0.85,
      baseFrequency: '0.035 0.9',
      numOctaves: 4,
      seed: 7,
    },
    vignette: { color: darken(colors.background, EDGE_DARKEN), opacity: EDGE_OPACITY },
  }
}

/** The colour at the very edge of the sheet: the vignette composited over the base, `#rrggbb`. */
export function paperEdgeTone(colors: Colors): string {
  const { base, vignette } = paperLayers(colors)
  const over = channels(vignette.color)
  const under = channels(base)
  const mixed = under.map(
    (value, i) => value * (1 - vignette.opacity) + over[i]! * vignette.opacity,
  )
  return toHex(mixed as [number, number, number])
}

/**
 * The same paper as a static HTML string: the layers of `PaperGround` with the
 * same filter, frequencies, seed and vignette, for a page with no React (the
 * browser that photographs a graphic for the critic). A box that fills its
 * positioned parent.
 */
export function paperHtml(colors: Colors): string {
  const layers = paperLayers(colors)
  const [tr, tg, tb] = channels(layers.fibre.tint).map((value) => value / 255)
  return [
    `<div style="position:absolute;inset:0;background-color:${layers.base};will-change:transform">`,
    '<svg width="100%" height="100%" style="position:absolute;inset:0;display:block" aria-hidden="true">',
    '<defs>',
    '<filter id="bb-paper-fibre" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">',
    `<feTurbulence type="fractalNoise" baseFrequency="${layers.fibre.baseFrequency}" numOctaves="${layers.fibre.numOctaves}" seed="${layers.fibre.seed}" result="noise"/>`,
    `<feColorMatrix in="noise" type="matrix" values="0 0 0 0 ${tr} 0 0 0 0 ${tg} 0 0 0 0 ${tb} 0 0 0 1.6 -0.55"/>`,
    '</filter>',
    '<radialGradient id="bb-paper-edge" cx="50%" cy="48%" r="75%">',
    `<stop offset="55%" stop-color="${layers.vignette.color}" stop-opacity="0"/>`,
    `<stop offset="100%" stop-color="${layers.vignette.color}" stop-opacity="${layers.vignette.opacity}"/>`,
    '</radialGradient>',
    '</defs>',
    `<rect width="100%" height="100%" filter="url(#bb-paper-fibre)" opacity="${layers.fibre.opacity}"/>`,
    '<rect width="100%" height="100%" fill="url(#bb-paper-edge)"/>',
    '</svg>',
    '</div>',
  ].join('')
}
