import { useMemo } from 'react'
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'
import type { BrandKitTokens, SlotPayload } from '@boom-busters/schemas'
import { loadBrandFonts } from '../fonts/load'
import {
  frameBounds,
  graticule,
  interpolateBounds,
  landPaths,
  legPath,
  placeLabels,
  projector,
  zoomBounds,
} from '../geo'
import { MOTION } from '../lib/graphic-code'
import { frameScale, typeStyle, withAlpha } from './brand'
import { GraphicBackdrop } from './GraphicBackdrop'

export type MapPayload = Extract<SlotPayload, { kind: 'map' }>

/** How far the opening camera sits back, and how far it keeps pushing after it lands. */
const CAMERA_FROM = 1.35
const CAMERA_DRIFT = 0.94

/**
 * The house map (spec section 8.3): real land from the bundled Natural Earth
 * geometry, in the frame every drawn graphic sits in and on the house motion
 * tokens, so a map reads as one of the film's graphics. The window keeps the
 * frame's own proportions (`frameBounds`), each name sits on whichever side of
 * its pin has room (`placeLabels`), and the camera settles and then keeps
 * pushing slowly, so a held map is never a frozen frame. It animates itself,
 * which is why the compiler gives map slots `static` motion (decision 120).
 */
export function AnimatedMap({
  payload,
  brand,
  durationInFrames,
}: {
  payload: MapPayload
  brand: BrandKitTokens
  durationInFrames: number
}) {
  const frame = useCurrentFrame()
  const { fps, width, height } = useVideoConfig()
  loadBrandFonts(brand.typography)
  const scale = frameScale(width, height)
  const { colors, typography } = brand

  const tMs = (frame / fps) * 1000
  const slotMs = (durationInFrames / fps) * 1000
  const settleMs = Math.min(2 * MOTION.ms.draw, slotMs * 0.4)

  const fitted = useMemo(
    () => frameBounds(payload.locations, width, height),
    [payload.locations, width, height],
  )
  const widest = useMemo(() => zoomBounds(fitted, CAMERA_FROM), [fitted])
  const closest = useMemo(() => zoomBounds(fitted, CAMERA_DRIFT), [fitted])
  const camera =
    tMs <= settleMs
      ? interpolateBounds(widest, fitted, MOTION.ease.move(Math.min(1, tMs / settleMs)))
      : interpolateBounds(
          fitted,
          closest,
          Math.min(1, (tMs - settleMs) / Math.max(1, slotMs - settleMs)),
        )
  const { x, y } = projector(camera, width, height)
  const grid = graticule(fitted)

  /**
   * The land is projected ONCE, for the widest camera, and the camera is an
   * affine transform on the group — the projection is linear in lon/lat, so
   * the two are pixel-identical. Rebuilding every world path string per
   * frame was fine in the offline render and dropped the @remotion/player
   * below real time in a browser (found on the first production preview,
   * 2026-08-19). Strokes keep screen width via vector-effect.
   */
  const landD = useMemo(() => landPaths(widest, width, height), [widest, width, height])
  const spanLon = camera.east - camera.west
  const spanLat = camera.north - camera.south
  const landTransform =
    `translate(${(((widest.west - camera.west) / spanLon) * width).toFixed(4)} ` +
    `${(((camera.north - widest.north) / spanLat) * height).toFixed(4)}) ` +
    `scale(${((widest.east - widest.west) / spanLon).toFixed(6)} ` +
    `${((widest.north - widest.south) / spanLat).toFixed(6)})`

  const labelType = typeStyle(typography.title, 40, scale)
  const labelPx = Number(labelType.fontSize)
  const pin = 9 * scale

  // Sides are chosen once, on the closest camera, so no name jumps mid-shot.
  const labels = useMemo(() => {
    const close = projector(closest, width, height)
    const pins = payload.locations.map((location) => ({
      x: close.x(location.lon),
      y: close.y(location.lat),
      label: location.label,
    }))
    return placeLabels(pins, {
      width,
      height,
      size: labelPx,
      margin: 72 * scale,
      pin,
      route: payload.route,
    }).map((label, index) => ({
      ...label,
      dx: label.x - pins[index]!.x,
      dy: label.y - pins[index]!.y,
    }))
  }, [closest, payload.locations, payload.route, width, height, labelPx, scale, pin])

  const pins = payload.locations.map((location) => ({ x: x(location.lon), y: y(location.lat) }))
  const legs = payload.route ? pins.slice(1).map((to, index) => legPath(pins[index]!, to)) : []
  const pinAtMs = (index: number) => settleMs * 0.5 + index * MOTION.ms.enter
  const legMs = Math.min(MOTION.ms.draw, (slotMs * 0.4) / Math.max(1, legs.length))

  return (
    <GraphicBackdrop colors={colors} ground={brand.look.graphicGround}>
      <AbsoluteFill>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          {grid.lons.map((lon) => (
            <line
              key={`lon${lon}`}
              x1={x(lon)}
              x2={x(lon)}
              y1={0}
              y2={height}
              stroke={withAlpha(colors.textSecondary, 0.08)}
            />
          ))}
          {grid.lats.map((lat) => (
            <line
              key={`lat${lat}`}
              x1={0}
              x2={width}
              y1={y(lat)}
              y2={y(lat)}
              stroke={withAlpha(colors.textSecondary, 0.08)}
            />
          ))}

          <g transform={landTransform}>
            {landD.map((d, index) => (
              <path
                key={index}
                d={d}
                fill={withAlpha(colors.textSecondary, 0.28)}
                fillRule="evenodd"
                stroke={withAlpha(colors.textSecondary, 0.5)}
                strokeWidth={1.5 * scale}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>

          {legs.map((d, index) => {
            const from = pinAtMs(index + 1) - legMs * 0.4
            const drawn = MOTION.ease.move(Math.min(1, Math.max(0, (tMs - from) / legMs)))
            if (drawn <= 0) return null
            return (
              <g key={index} fill="none" strokeLinecap="round">
                <path
                  d={d}
                  pathLength={1}
                  strokeDasharray={`${drawn} 1`}
                  stroke={withAlpha(colors.accent, 0.22)}
                  strokeWidth={12 * scale}
                />
                <path
                  d={d}
                  pathLength={1}
                  strokeDasharray={`${drawn} 1`}
                  stroke={colors.accent}
                  strokeWidth={4 * scale}
                />
              </g>
            )
          })}

          {payload.locations.map((location, index) => {
            const at = Math.round((pinAtMs(index) * fps) / 1000)
            const land = spring({ frame: frame - at, fps, config: MOTION.spring.settle })
            if (land <= 0) return null
            // One ring leaves the pin as it lands; the pin itself stays.
            const ring = interpolate(frame - at, [0, fps], [0, 1], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: MOTION.ease.enter,
            })
            const label = labels[index]!
            const named = interpolate(
              frame - at,
              [
                MOTION.stagger(1, fps),
                MOTION.stagger(1, fps) + MOTION.frames(MOTION.ms.enter, fps),
              ],
              [0, 1],
              {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: MOTION.ease.enter,
              },
            )
            const { x: px, y: py } = pins[index]!
            return (
              <g key={`${location.label}-${index}`} transform={`translate(${px} ${py})`}>
                <circle
                  r={pin * (1 + ring * 4)}
                  fill="none"
                  stroke={withAlpha(colors.accent, 0.6 * (1 - ring))}
                  strokeWidth={3 * scale}
                />
                <circle r={pin * 2 * land} fill={withAlpha(colors.accent, 0.24)} />
                <circle r={pin * land} fill={colors.accent} />
                <text
                  x={label.dx}
                  y={label.dy + (1 - named) * MOTION.px.rise * scale}
                  textAnchor={label.anchor}
                  opacity={named}
                  style={{
                    ...labelType,
                    fontSize: label.size,
                    fill: colors.textPrimary,
                    stroke: colors.background,
                    strokeWidth: 8 * scale,
                    strokeLinejoin: 'round',
                    paintOrder: 'stroke',
                  }}
                >
                  {label.text}
                </text>
              </g>
            )
          })}
        </svg>
      </AbsoluteFill>
    </GraphicBackdrop>
  )
}
