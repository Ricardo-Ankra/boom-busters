import { useId } from 'react'
import type { BrandKitTokens } from '@boom-busters/schemas'
import { channels, paperLayers } from './paper-layers'

type Colors = BrandKitTokens['colors']

export { darken, paperEdgeTone, paperLayers } from './paper-layers'
export type { PaperLayers } from './paper-layers'

/**
 * Draws the layers as a filled box. A plain component: no Remotion hooks, so
 * the board's still can render it outside a composition. No blend mode either,
 * which keeps the Player's repaint cost down; the texture is static.
 *
 * `willChange` gives the paper a layer of its own. In the drawing's layer the
 * fibre filter ran again for every tile the drawing moved over, and without a
 * graphics card (Remotion Lambda has none) Chrome kept tiles of earlier frames on
 * screen: ghost copies that flickered behind the drawing (decision 588).
 */
export function PaperGround({ colors }: { colors: Colors }) {
  const layers = paperLayers(colors)
  // One filter and gradient id per instance: the board shows several on a page.
  const uid = useId().replace(/:/g, '')
  const filterId = `bb-paper-fibre-${uid}`
  const gradientId = `bb-paper-edge-${uid}`
  const [tr, tg, tb] = channels(layers.fibre.tint).map((value) => value / 255) as [
    number,
    number,
    number,
  ]
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        backgroundColor: layers.base,
        willChange: 'transform',
      }}
    >
      <svg
        width="100%"
        height="100%"
        style={{ position: 'absolute', inset: 0, display: 'block' }}
        aria-hidden="true"
      >
        <defs>
          <filter
            id={filterId}
            x="0"
            y="0"
            width="100%"
            height="100%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency={layers.fibre.baseFrequency}
              numOctaves={layers.fibre.numOctaves}
              seed={layers.fibre.seed}
              result="noise"
            />
            <feColorMatrix
              in="noise"
              type="matrix"
              values={`0 0 0 0 ${tr} 0 0 0 0 ${tg} 0 0 0 0 ${tb} 0 0 0 1.6 -0.55`}
            />
          </filter>
          <radialGradient id={gradientId} cx="50%" cy="48%" r="75%">
            <stop offset="55%" stopColor={layers.vignette.color} stopOpacity={0} />
            <stop
              offset="100%"
              stopColor={layers.vignette.color}
              stopOpacity={layers.vignette.opacity}
            />
          </radialGradient>
        </defs>
        <rect
          width="100%"
          height="100%"
          filter={`url(#${filterId})`}
          opacity={layers.fibre.opacity}
        />
        <rect width="100%" height="100%" fill={`url(#${gradientId})`} />
      </svg>
    </div>
  )
}
