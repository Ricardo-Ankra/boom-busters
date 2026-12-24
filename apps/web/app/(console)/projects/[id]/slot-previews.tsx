'use client'

import * as React from 'react'
import dynamic from 'next/dynamic'
import {
  barFigures,
  chartLayout,
  figureBaseline,
  fitFigureSize,
  fitLabel,
  formatFigure,
  hasSecondScale,
} from '@boom-busters/compositions/chart'
import {
  frameBounds,
  graticule,
  landPaths,
  placeLabels,
  projector,
} from '@boom-busters/compositions/geo'
import {
  barLengthPx,
  barsGapPx,
  barsGeometry,
  estimatedTextWidth,
  figureLabelBasePx,
  figureLabelGapPx,
  graphicLayout,
  roleBasePx,
  roleFontPx,
  ruleThicknessPx,
  tokenColor,
  underlineBar,
} from '@boom-busters/compositions/graphic'
import {
  colorTokenAt,
  onScreenAt,
  settledBarScale,
} from '@boom-busters/compositions/graphic-motion'
import {
  barItemTimes,
  DEFAULT_SETTINGS,
  emphasisWindow,
  graphicEnterTimes,
  graphicExitTimes,
  resolveBrandKit,
} from '@boom-busters/schemas'
import type {
  BrandKitStored,
  ChartBrief,
  GraphicBrief,
  GraphicScene,
  MapBrief,
} from '@boom-busters/schemas'

/** A graphic composed as a scene (decision 268): the kind the SVG preview draws. */
export type DesignedGraphicBrief = GraphicBrief & { scene: GraphicScene }

/**
 * A graphic or chart the designer wrote as code (decision 295): drawn by its
 * own component at one moment (`graphic-code-still.tsx`), in place of the SVG
 * preview a scene gets. Loaded in the browser only, so the server render of
 * this page never runs the designer's code. That is not isolation: the code
 * runs in the owner's browser in the console's own origin (there is no CSP),
 * on Lambda, and in the dry run inside this deployment's Inngest function,
 * which holds the app's secrets. The scan refuses the direct routes out, but it
 * is a lint against honest mistakes, not a sandbox; real isolation is the
 * owner's decision (PROGRESS decision 295). Until the module lands, a box the
 * still's size keeps the card from jumping.
 */
export const GraphicCodePreview = dynamic(
  () => import('./graphic-code-still').then((module) => module.GraphicCodeStill),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden
        className="h-[270px] w-[480px] max-w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)]"
      />
    ),
  },
)

/**
 * Live chart and map previews (build spec section 11.3): rendered with the
 * REAL Brand Kit tokens, so what the board shows is the palette the render
 * will use. Pure SVG — these are previews of composition data, driven by the
 * same brief the M6 compositions will consume, not `@remotion/player`
 * instances: the compositions package does not exist until M6, and a preview
 * that faked it with a different renderer would drift from the eventual
 * frames anyway. (Recorded as an M5 decision.)
 *
 * Charts are the anti-slop differentiator, and the rule has teeth here too:
 * `ChartErrorCard` is what renders when a chart brief is broken — an error
 * card, never a chart (spec: "a chart with no claim ref renders an error
 * card").
 */

export interface BrandChartColors {
  accent: string
  surface: string
  textPrimary: string
  textSecondary: string
  chartSeries: readonly string[]
  collapse: string
}

const WIDTH = 480
const HEIGHT = 220
/** The film's own proportions: a map judged on another shape is another map. */
const MAP_HEIGHT = 270

export function ChartPreview({ brief, colors }: { brief: ChartBrief; colors: BrandChartColors }) {
  const stacked = brief.chartKind === 'stacked'
  const bars = brief.chartKind === 'bar' || stacked || brief.chartKind === 'waterfall'

  // Bars carry their own figures, so they need headroom above and no left
  // gutter; a line still needs the gutter for its extremes.
  // A second measure needs a gutter of its own on the right (decision 259).
  const twoScales = hasSecondScale(brief.series, brief.chartKind)
  const pad = {
    top: bars ? 26 : 16,
    right: twoScales && !bars ? 52 : 16,
    bottom: 28,
    left: bars ? 12 : 52,
  }
  // The geometry is the render's own module, not a second copy of it: the
  // board is where the human approves the chart, so it must be the chart.
  const layout = chartLayout(brief.series, brief.chartKind, { width: WIDTH, height: HEIGHT, pad })
  const { labels, plotHeight: plotH, bandWidth: bandW, x, y, bandX, unit, yMin } = layout

  const figures = barFigures(brief.series, brief.chartKind, layout)
  const figureSize = fitFigureSize(figures, 11, 7)
  const first = labels[0]
  const last = labels[labels.length - 1]

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`${brief.chartKind} chart: ${brief.takeaway}`}
      className="w-full rounded-[8px]"
      style={{ background: colors.surface }}
    >
      {/* Faint grid: quarter lines only — a preview, not graph paper. */}
      {[0.25, 0.5, 0.75].map((t) => (
        <line
          key={t}
          x1={pad.left}
          x2={WIDTH - pad.right}
          y1={pad.top + plotH * t}
          y2={pad.top + plotH * t}
          stroke={colors.textSecondary}
          strokeOpacity={0.15}
        />
      ))}

      {brief.chartKind === 'line' || brief.chartKind === 'area'
        ? brief.series.map((series, s) => {
            const colour = colors.chartSeries[s % colors.chartSeries.length] ?? colors.accent
            const points = series.points
              .map((point) => `${x(labels.indexOf(point.x))},${y(point.y)}`)
              .join(' ')
            const firstX = x(labels.indexOf(series.points[0]!.x))
            const lastX = x(labels.indexOf(series.points[series.points.length - 1]!.x))
            return (
              <g key={series.label}>
                {brief.chartKind === 'area' ? (
                  <polygon
                    points={`${firstX},${y(yMin)} ${points} ${lastX},${y(yMin)}`}
                    fill={colour}
                    fillOpacity={0.18}
                  />
                ) : null}
                <polyline points={points} fill="none" stroke={colour} strokeWidth={2} />
              </g>
            )
          })
        : null}

      {brief.chartKind === 'bar'
        ? labels.map((label, i) =>
            brief.series.map((series, s) => {
              const value = series.points.find((point) => point.x === label)?.y
              if (value === undefined) return null
              const colour = colors.chartSeries[s % colors.chartSeries.length] ?? colors.accent
              const w = (bandW * 0.7) / brief.series.length
              return (
                <rect
                  key={`${label}:${series.label}`}
                  x={bandX(i) + bandW * 0.15 + w * s}
                  y={y(Math.max(0, value))}
                  width={w}
                  height={Math.abs(y(value) - y(0))}
                  fill={colour}
                />
              )
            }),
          )
        : null}

      {stacked
        ? labels.map((label, i) => {
            let running = 0
            return brief.series.map((series, s) => {
              const value = series.points.find((point) => point.x === label)?.y ?? 0
              const base = running
              running += value
              const colour = colors.chartSeries[s % colors.chartSeries.length] ?? colors.accent
              return (
                <rect
                  key={`${label}:${series.label}`}
                  x={bandX(i) + bandW * 0.15}
                  y={y(base + value)}
                  width={bandW * 0.7}
                  height={Math.abs(y(base + value) - y(base))}
                  fill={colour}
                />
              )
            })
          })
        : null}

      {brief.chartKind === 'waterfall'
        ? (() => {
            const series = brief.series[0]!
            let previous = series.points[0]!.y
            return series.points.map((point, i) => {
              const from = i === 0 ? 0 : previous
              const to = point.y
              if (i > 0) previous = point.y
              const falling = to < from
              return (
                <g key={point.x}>
                  <rect
                    x={bandX(i) + bandW * 0.2}
                    y={y(Math.max(from, to))}
                    width={bandW * 0.6}
                    height={Math.max(1, Math.abs(y(to) - y(from)))}
                    fill={falling ? colors.collapse : (colors.chartSeries[0] ?? colors.accent)}
                  />
                </g>
              )
            })
          })()
        : null}

      {(brief.annotations ?? []).map((annotation) => {
        const index = labels.indexOf(annotation.atX)
        if (index === -1) return null
        return (
          <g key={annotation.atX}>
            <line
              x1={x(index)}
              x2={x(index)}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke={colors.accent}
              strokeDasharray="3 3"
            />
            <text
              x={Math.min(x(index) + 4, WIDTH - pad.right - 60)}
              y={pad.top + 12}
              fontSize={10}
              fill={colors.accent}
              fontFamily="var(--font-mono, monospace)"
            >
              {annotation.text.slice(0, 24)}
            </text>
          </g>
        )
      })}

      {/* Every bar says its own number (decision 254): the same rule, and the
          same figures, that the render draws. */}
      {figures.map((figure) => (
        <text
          key={figure.key}
          x={figure.x}
          y={figureBaseline(figure, figureSize)}
          fontSize={figureSize}
          fill={colors.textPrimary}
          textAnchor="middle"
          fontFamily="var(--font-mono, monospace)"
        >
          {figure.text}
        </text>
      ))}

      {/* A line needs its extremes to be read; a bar has said its number. */}
      {bars ? null : (
        <>
          {/* Two scales means each axis must say WHICH line it measures: its
              extreme otherwise lands beside the other one (decision 259). */}
          {layout.right ? (
            <text
              x={pad.left - 6}
              y={y(layout.rawMax) - 4}
              fontSize={8}
              fill={colors.chartSeries[0] ?? colors.accent}
              textAnchor="end"
              fontFamily="var(--font-mono, monospace)"
            >
              {fitLabel(brief.series[0]?.label ?? '', pad.left - 6, 8)}
            </text>
          ) : null}
          <text
            x={pad.left - 6}
            y={y(layout.rawMax) + 10}
            fontSize={10}
            fill={layout.right ? (colors.chartSeries[0] ?? colors.accent) : colors.textSecondary}
            textAnchor="end"
            fontFamily="var(--font-mono, monospace)"
          >
            {formatFigure(layout.rawMax, unit)}
          </text>
          <text
            x={pad.left - 6}
            y={y(layout.rawMin)}
            fontSize={10}
            fill={layout.right ? (colors.chartSeries[0] ?? colors.accent) : colors.textSecondary}
            textAnchor="end"
            fontFamily="var(--font-mono, monospace)"
          >
            {formatFigure(layout.rawMin, unit)}
          </text>
          {/* The second measure reads against its own side, in the colour of
              the line it belongs to. Without it that line is drawn against a
              scale nobody can see. */}
          {layout.right ? (
            <>
              <text
                x={WIDTH - pad.right + 6}
                y={layout.right.y(layout.right.rawMax) - 4}
                fontSize={8}
                fill={colors.chartSeries[1] ?? colors.accent}
                textAnchor="start"
                fontFamily="var(--font-mono, monospace)"
              >
                {fitLabel(
                  brief.series.find((one, index) => layout.scaleOf(index) === layout.right)
                    ?.label ?? '',
                  pad.right - 6,
                  8,
                )}
              </text>
              <text
                x={WIDTH - pad.right + 6}
                y={layout.right.y(layout.right.rawMax) + 10}
                fontSize={10}
                fill={colors.chartSeries[1] ?? colors.accent}
                textAnchor="start"
                fontFamily="var(--font-mono, monospace)"
              >
                {formatFigure(layout.right.rawMax, layout.right.unit)}
              </text>
              <text
                x={WIDTH - pad.right + 6}
                y={layout.right.y(layout.right.rawMin)}
                fontSize={10}
                fill={colors.chartSeries[1] ?? colors.accent}
                textAnchor="start"
                fontFamily="var(--font-mono, monospace)"
              >
                {formatFigure(layout.right.rawMin, layout.right.unit)}
              </text>
            </>
          ) : null}
        </>
      )}
      {first ? (
        <text
          x={pad.left}
          y={HEIGHT - 8}
          fontSize={10}
          fill={colors.textSecondary}
          fontFamily="var(--font-mono, monospace)"
        >
          {first}
        </text>
      ) : null}
      {last && last !== first ? (
        <text
          x={WIDTH - pad.right}
          y={HEIGHT - 8}
          fontSize={10}
          fill={colors.textSecondary}
          textAnchor="end"
          fontFamily="var(--font-mono, monospace)"
        >
          {last}
        </text>
      ) : null}
    </svg>
  )
}

/**
 * The error card the chart rule demands. Rendered whenever a chart brief is
 * missing or broken — the one thing it must never do is look like data.
 */
export function ChartErrorCard({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex min-h-[120px] flex-col items-start justify-center gap-1 rounded-[8px] border border-[var(--color-danger)] bg-[var(--color-surface)] p-4"
    >
      <p className="text-[13px] font-semibold text-[var(--color-danger)]">
        This chart cannot be rendered
      </p>
      <p className="text-[13px] text-[var(--color-text-secondary)]">{message}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------

/**
 * The map preview, on the same bundled world geometry the M6 `AnimatedMap`
 * composition renders — real Natural Earth coastlines, projected by the
 * shared `@boom-busters/compositions/geo` module, so the board can never
 * show a different world than the render (M6.5; supersedes the M5 schematic
 * of decision 116). Still no tiles and no network: the land is data in the
 * repo.
 */
export function MapPreview({ brief, colors }: { brief: MapBrief; colors: BrandChartColors }) {
  const bounds = frameBounds(brief.locations, WIDTH, MAP_HEIGHT)
  const { x, y } = projector(bounds, WIDTH, MAP_HEIGHT)
  const { lons: lonLines, lats: latLines } = graticule(bounds)
  const pins = brief.locations.map((location) => ({
    x: x(location.lon),
    y: y(location.lat),
    label: location.label,
  }))
  const labels = placeLabels(pins, {
    width: WIDTH,
    height: MAP_HEIGHT,
    size: 11,
    margin: 18,
    pin: 4,
    route: brief.route,
  })

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${MAP_HEIGHT}`}
      role="img"
      aria-label={`Map: ${labels.map((label) => label.text).join(', ')}`}
      className="w-full rounded-[8px]"
      style={{ background: colors.surface }}
    >
      {landPaths(bounds, WIDTH, MAP_HEIGHT).map((d, index) => (
        <path
          key={index}
          d={d}
          fill={colors.textSecondary}
          fillOpacity={0.12}
          fillRule="evenodd"
          stroke={colors.textSecondary}
          strokeOpacity={0.3}
        />
      ))}
      {lonLines.map((lon) => (
        <line
          key={`lon${lon}`}
          x1={x(lon)}
          x2={x(lon)}
          y1={0}
          y2={MAP_HEIGHT}
          stroke={colors.textSecondary}
          strokeOpacity={0.12}
        />
      ))}
      {latLines.map((lat) => (
        <line
          key={`lat${lat}`}
          x1={0}
          x2={WIDTH}
          y1={y(lat)}
          y2={y(lat)}
          stroke={colors.textSecondary}
          strokeOpacity={0.12}
        />
      ))}

      {brief.route && pins.length > 1 ? (
        <polyline
          points={pins.map((pin) => `${pin.x},${pin.y}`).join(' ')}
          fill="none"
          stroke={colors.accent}
          strokeWidth={2}
          strokeDasharray="6 4"
        />
      ) : null}

      {pins.map((pin, index) => (
        <g key={`${pin.label}-${index}`}>
          <circle cx={pin.x} cy={pin.y} r={4} fill={colors.accent} />
          <circle
            cx={pin.x}
            cy={pin.y}
            r={8}
            fill="none"
            stroke={colors.accent}
            strokeOpacity={0.4}
          />
          <text
            x={labels[index]!.x}
            y={labels[index]!.y}
            textAnchor={labels[index]!.anchor}
            fontSize={labels[index]!.size}
            fill={colors.textPrimary}
            fontFamily="var(--font-mono, monospace)"
          >
            {labels[index]!.text}
          </text>
        </g>
      ))}
    </svg>
  )
}

/**
 * The headline card as the board shows it (decision 257).
 *
 * The same clipping the render draws, in DOM rather than SVG: paper, a double
 * rule under the masthead, the marker under the emphasised phrase. What the
 * board approves has to be what the frame shows.
 *
 * A record with no headline yet renders as the empty card it is, so the
 * missing fields are obvious at a glance rather than described in a sentence.
 */
export function HeadlinePreview({
  article,
  emphasis,
  showDeck,
  colors,
}: {
  article: {
    outlet: string | null
    headline: string | null
    author: string | null
    publishedAt: string | null
    description: string | null
    url: string
  }
  emphasis: string | undefined
  showDeck: boolean
  colors: BrandChartColors
}) {
  const headline = article.headline ?? ''
  const at = emphasis === undefined || emphasis === '' ? -1 : headline.indexOf(emphasis)
  const before = at === -1 ? headline : headline.slice(0, at)
  const hit = at === -1 ? '' : headline.slice(at, at + (emphasis?.length ?? 0))
  const after = at === -1 ? '' : headline.slice(at + (emphasis?.length ?? 0))

  return (
    <div
      className="rounded-[2px] p-4"
      style={{ backgroundColor: '#f4f1ea', color: '#14161a' }}
      aria-label="Headline card preview"
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[11px] font-bold tracking-[0.2em] uppercase">
          {article.outlet ?? '—'}
        </span>
        <span className="text-[10px] tracking-[0.08em] whitespace-nowrap text-[#5f646d] uppercase">
          {article.publishedAt ?? '—'}
        </span>
      </div>
      <div className="mt-2 h-[2px]" style={{ backgroundColor: '#14161a' }} />
      <div className="mt-[2px] h-px" style={{ backgroundColor: '#14161a' }} />

      <p className="mt-3 font-serif text-[19px] leading-[1.15] font-bold">
        {headline === '' ? (
          <span className="text-[#9aa0a8] italic">No headline yet</span>
        ) : (
          <>
            {before}
            {hit === '' ? null : (
              <span
                style={{
                  backgroundImage: `linear-gradient(transparent 58%, ${colors.accent}8c 58%)`,
                }}
              >
                {hit}
              </span>
            )}
            {after}
          </>
        )}
      </p>

      {showDeck && article.description ? (
        <p className="mt-2 font-serif text-[12px] leading-snug text-[#3c414a]">
          {article.description}
        </p>
      ) : null}

      <div className="mt-3 h-px" style={{ backgroundColor: '#c9c3b5' }} />
      <div className="mt-2 flex items-baseline justify-between gap-3 text-[#5f646d]">
        <span className="font-serif text-[11px] font-semibold">
          {article.author === null ? (article.outlet ?? '') : `By ${article.author}`}
        </span>
        <span className="truncate font-mono text-[10px]">
          {article.url.replace(/^https?:\/\//, '')}
        </span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Graphic
// ---------------------------------------------------------------------------

const GRAPHIC_WIDTH = 480
const GRAPHIC_HEIGHT = 270
const GRAPHIC_FRAME = { width: GRAPHIC_WIDTH, height: GRAPHIC_HEIGHT }
/** The end of any graphic: every entrance has happened and every exit is over. */
const GRAPHIC_END_MS = Number.MAX_SAFE_INTEGER

/**
 * The graphic preview (decision 268, Plan B): one moment of the graphic, the
 * end unless `atMs` says otherwise (decision 290), drawn from the SAME
 * geometry the render uses, `graphicLayout` and its sibling helpers
 * in `@boom-busters/compositions/graphic`, never recomputed here.
 * What the owner approves on the board has to be what the film shows, and
 * bars are the element most likely to carry the numbers a card is built
 * around, so their row height, bar length and label size are read off the
 * shared module too, not refitted independently.
 *
 * A logo the library does not yet hold draws as a dashed box naming the
 * entity: the gap is the board's to notice and close, not something to hide
 * behind a broken `<image>`.
 */
export function GraphicPreview({
  brief,
  brand,
  logoUrls,
  atMs = GRAPHIC_END_MS,
  label,
}: {
  brief: DesignedGraphicBrief
  brand: BrandKitStored
  logoUrls: Readonly<Record<string, string>>
  /** The moment drawn, from the slot's start; the end of the graphic by default. */
  atMs?: number
  /** The drawing's accessible name, when it is not the card's own thumbnail. */
  label?: string
}) {
  // The layout wants the resolved shape; `voice` is unused by a still preview.
  const brandTokens = resolveBrandKit({ ...DEFAULT_SETTINGS, brandKit: brand })
  const boxes = graphicLayout(brief.scene, GRAPHIC_FRAME, brandTokens)
  const byId = new Map(boxes.map((box) => [box.id, box]))
  const visible = onScreenAt(brief.scene, atMs)
  const enters = graphicEnterTimes(brief.scene)
  // Clip ids are document-wide: a card draws one graphic more than once (decision 290),
  // and two graphics can share an element id, so each drawing gets its own prefix.
  const clipPrefix = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const { colors, typography } = brandTokens
  // The whole type role, not only its family (decision 283): the card draws in
  // the role's weight, tracking and case, and a preview in regular-weight mixed
  // case drew narrower than the render, so it could not show text that clipped.
  const typeAttrs = (role: keyof typeof typography) => ({
    fontFamily: `"${typography[role].family}", sans-serif`,
    fontWeight: typography[role].weight,
    letterSpacing: `${typography[role].letterSpacing}em`,
    style: { textTransform: typography[role].transform },
  })

  return (
    <svg
      viewBox={`0 0 ${GRAPHIC_WIDTH} ${GRAPHIC_HEIGHT}`}
      role="img"
      aria-label={label ?? `graphic: ${brief.coversText}`}
      className="w-full rounded-[8px]"
    >
      <rect x={0} y={0} width={GRAPHIC_WIDTH} height={GRAPHIC_HEIGHT} fill={colors.background} />
      {brief.scene.elements.map((element) => {
        const box = byId.get(element.id)
        if (!box || !visible.has(element.id)) return null
        const enterAt = enters.get(element.id) ?? 0
        const emphasis = emphasisWindow(element.emphasis, enterAt)
        const underlined = emphasis?.kind === 'underline' && emphasis.atMs <= atMs

        switch (element.kind) {
          case 'text': {
            const fontPx = roleFontPx(
              element.role,
              box.fontPx ?? roleBasePx(element.role),
              brandTokens,
            )
            const x =
              element.align === 'center'
                ? box.x + box.w / 2
                : element.align === 'end'
                  ? box.x + box.w
                  : box.x
            const y = box.y + box.h / 2
            // No measured width: the same estimate `fitFontPx` fits sizes BY, used
            // in reverse, so the bar under an `underline` emphasis is no more
            // invented than the size the text itself draws at.
            const textWidth = Math.min(
              box.w,
              estimatedTextWidth(element.content, fontPx, typography[element.role]),
            )
            const barX =
              element.align === 'center'
                ? x - textWidth / 2
                : element.align === 'end'
                  ? x - textWidth
                  : x
            return (
              // Clipped to its own cell, because the render is. `fitFontPx` stops
              // shrinking at a legibility floor, so a long enough string still
              // outgrows its box; the card and this preview must then cut it off at
              // the same place, or the board shows a line the video does not.
              <g key={element.id} clipPath={`url(#${clipPrefix}-clip-${element.id})`}>
                <defs>
                  <clipPath id={`${clipPrefix}-clip-${element.id}`}>
                    <rect x={box.x} y={box.y} width={box.w} height={box.h} />
                  </clipPath>
                </defs>
                {underlined
                  ? (() => {
                      const bar = underlineBar(fontPx, textWidth, 1, GRAPHIC_FRAME)
                      return (
                        <rect
                          x={barX}
                          y={y + bar.topFromCentrePx}
                          width={bar.widthPx}
                          height={bar.thicknessPx}
                          fill={colors.accent}
                        />
                      )
                    })()
                  : null}
                <text
                  x={x}
                  y={y}
                  fontSize={fontPx}
                  {...typeAttrs(element.role)}
                  fill={tokenColor(colorTokenAt(element.color, emphasis, atMs), brandTokens)}
                  textAnchor={
                    element.align === 'center'
                      ? 'middle'
                      : element.align === 'end'
                        ? 'end'
                        : 'start'
                  }
                  dominantBaseline="middle"
                >
                  {element.content}
                </text>
              </g>
            )
          }
          case 'figure': {
            const valueFontPx = roleFontPx(
              'numbers',
              box.fontPx ?? roleBasePx('numbers'),
              brandTokens,
            )
            const labelFontPx = element.label
              ? roleFontPx('captions', figureLabelBasePx(GRAPHIC_FRAME), brandTokens)
              : 0
            const gap = element.label ? figureLabelGapPx(GRAPHIC_FRAME) : 0
            // The card stacks the value and its caption as one flex column,
            // centred as a pair, so the value sits ABOVE the box's centre
            // line, not on it, once a label is there to share the space.
            const columnH = valueFontPx + gap + labelFontPx
            const columnTop = box.y + (box.h - columnH) / 2
            const valueY = columnTop + valueFontPx / 2
            const labelY = columnTop + valueFontPx + gap + labelFontPx / 2
            const valueWidth = Math.min(
              box.w,
              estimatedTextWidth(element.value, valueFontPx, typography.numbers),
            )
            // The card aligns the value and its caption by `align`, so both draw
            // from the box's left, centre or right, and the bar sits under the
            // value where the value actually is.
            const anchorX =
              element.align === 'center'
                ? box.x + box.w / 2
                : element.align === 'end'
                  ? box.x + box.w
                  : box.x
            const anchor =
              element.align === 'center' ? 'middle' : element.align === 'end' ? 'end' : 'start'
            const barX =
              element.align === 'center'
                ? anchorX - valueWidth / 2
                : element.align === 'end'
                  ? anchorX - valueWidth
                  : anchorX
            return (
              <g key={element.id}>
                {underlined
                  ? (() => {
                      const bar = underlineBar(valueFontPx, valueWidth, 1, GRAPHIC_FRAME)
                      return (
                        <rect
                          x={barX}
                          y={valueY + bar.topFromCentrePx}
                          width={bar.widthPx}
                          height={bar.thicknessPx}
                          fill={colors.accent}
                        />
                      )
                    })()
                  : null}
                <text
                  x={anchorX}
                  y={valueY}
                  fontSize={valueFontPx}
                  {...typeAttrs('numbers')}
                  fill={tokenColor(colorTokenAt(element.color, emphasis, atMs), brandTokens)}
                  textAnchor={anchor}
                  dominantBaseline="middle"
                >
                  {element.value}
                </text>
                {element.label ? (
                  <text
                    x={anchorX}
                    y={labelY}
                    fontSize={labelFontPx}
                    {...typeAttrs('captions')}
                    fill={colors.textSecondary}
                    textAnchor={anchor}
                    dominantBaseline="middle"
                  >
                    {element.label}
                  </text>
                ) : null}
              </g>
            )
          }
          case 'logo': {
            const url = element.assetId ? logoUrls[element.assetId] : undefined
            if (url) {
              return (
                <image
                  key={element.id}
                  href={url}
                  x={box.x}
                  y={box.y}
                  width={box.w}
                  height={box.h}
                  preserveAspectRatio="xMidYMid meet"
                />
              )
            }
            return (
              <g key={element.id}>
                <rect
                  x={box.x}
                  y={box.y}
                  width={box.w}
                  height={box.h}
                  rx={4}
                  fill="none"
                  stroke={colors.textSecondary}
                  strokeDasharray="4 3"
                />
                <text
                  x={box.x + box.w / 2}
                  y={box.y + box.h / 2}
                  fontSize={11}
                  {...typeAttrs('captions')}
                  fill={colors.textSecondary}
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {`logo: ${element.entity} (upload)`}
                </text>
              </g>
            )
          }
          case 'shape': {
            const colour = tokenColor(colorTokenAt(element.color, emphasis, atMs), brandTokens)
            if (element.form === 'rule') {
              const thickness = ruleThicknessPx(GRAPHIC_FRAME)
              return (
                <rect
                  key={element.id}
                  x={box.x}
                  y={box.y + box.h / 2 - thickness / 2}
                  width={box.w}
                  height={thickness}
                  fill={colour}
                  fillOpacity={element.opacity}
                />
              )
            }
            if (element.form === 'disc') {
              // The card's `borderRadius: '50%'` on the box is an ellipse on a
              // non-square cell, not a circle: the preview matches the card
              // (the artefact that ships), not a geometric disc.
              return (
                <ellipse
                  key={element.id}
                  cx={box.x + box.w / 2}
                  cy={box.y + box.h / 2}
                  rx={box.w / 2}
                  ry={box.h / 2}
                  fill={colour}
                  fillOpacity={element.opacity}
                />
              )
            }
            return (
              <rect
                key={element.id}
                x={box.x}
                y={box.y}
                width={box.w}
                height={box.h}
                fill={colour}
                fillOpacity={element.opacity}
              />
            )
          }
          case 'bars': {
            // The bars grown by this moment, on the scale they settle at (decision 290).
            const times = barItemTimes(element, enterAt)
            const max = settledBarScale(
              element.items.map((item, index) => ({
                value: item.value,
                atMs: times[index] ?? enterAt,
              })),
              atMs,
            )
            const litColour = tokenColor(colorTokenAt(element.color, emphasis, atMs), brandTokens)
            const { rowH, labelPx } = barsGeometry(box, element.items.length, GRAPHIC_FRAME)
            const gap = barsGapPx(GRAPHIC_FRAME)
            const labelWidth = box.w * 0.2
            return (
              <g key={element.id}>
                {element.items.map((item, index) => {
                  if ((times[index] ?? enterAt) > atMs) return null
                  const lit =
                    element.highlightIndex === undefined || element.highlightIndex === index
                  const barW = barLengthPx(box.w, Math.abs(item.value) / max)
                  const rowY = box.y + rowH * index
                  return (
                    <g key={item.label}>
                      <text
                        x={box.x + labelWidth}
                        y={rowY + rowH / 2}
                        fontSize={roleFontPx('captions', labelPx, brandTokens)}
                        {...typeAttrs('captions')}
                        fill={colors.textSecondary}
                        textAnchor="end"
                        dominantBaseline="middle"
                      >
                        {item.label}
                      </text>
                      <rect
                        x={box.x + labelWidth + gap}
                        y={rowY + rowH * 0.25}
                        width={barW}
                        height={rowH * 0.5}
                        fill={lit ? litColour : colors.textSecondary}
                        fillOpacity={lit ? 1 : 0.5}
                      />
                      <text
                        x={box.x + labelWidth + gap + barW + gap}
                        y={rowY + rowH / 2}
                        fontSize={roleFontPx('numbers', labelPx * 1.2, brandTokens)}
                        {...typeAttrs('numbers')}
                        fill={colors.textPrimary}
                        dominantBaseline="middle"
                      >
                        {item.display}
                      </text>
                    </g>
                  )
                })}
              </g>
            )
          }
        }
      })}
    </svg>
  )
}

/** A slot clock, as the board writes it elsewhere: 4000 is "0:04". */
function clockOf(ms: number): string {
  const total = Math.round(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * A graphic built in steps (decision 290): one small frame just before each
 * moment something leaves, and one of the end, so every word and figure can
 * be checked without pressing Play. Nothing at all for a graphic that never
 * steps. The frames leave the camera out, so the whole composition shows.
 */
export function GraphicSteps({
  brief,
  brand,
  logoUrls,
}: {
  brief: DesignedGraphicBrief
  brand: BrandKitStored
  logoUrls: Readonly<Record<string, string>>
}) {
  const exits = graphicExitTimes(brief.scene)
  if (exits.length === 0) return null
  const frames = [
    ...exits.map((exitAt) => ({
      key: String(exitAt),
      atMs: exitAt - 1,
      label: `At ${clockOf(exitAt)}`,
    })),
    { key: 'end', atMs: GRAPHIC_END_MS, label: 'End' },
  ]
  return (
    <ul aria-label="Graphic steps" className="grid grid-cols-3 gap-1">
      {frames.map((frame) => (
        <li key={frame.key} className="flex flex-col gap-0.5">
          <GraphicPreview
            brief={brief}
            brand={brand}
            logoUrls={logoUrls}
            atMs={frame.atMs}
            label={`Step: ${frame.label}`}
          />
          <span className="text-[11px] text-[var(--color-text-secondary)]">{frame.label}</span>
        </li>
      ))}
    </ul>
  )
}
