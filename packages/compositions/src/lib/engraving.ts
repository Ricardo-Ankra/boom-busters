/**
 * The line work of the seal chapter card (decision 587): the interlaced ring
 * and the ticked border of an engraved banknote, as plain SVG path data. No
 * React and no clock, so the same card draws the same lines on every render.
 */

const at = (value: number) => value.toFixed(1)

/** One wavy ring per strand, each turned a little from the last, centred on 0,0. */
export function rosettePaths({
  radius,
  swing,
  lobes,
  strands,
}: {
  radius: number
  /** How far a strand swings in and out of `radius`. */
  swing: number
  /** Swings per turn. */
  lobes: number
  strands: number
}): string[] {
  const steps = lobes * 20
  return Array.from({ length: strands }, (_, strand) => {
    const phase = (strand / strands) * Math.PI * 2
    const points = Array.from({ length: steps }, (_, step) => {
      const turn = (step / steps) * Math.PI * 2
      const r = radius + swing * Math.sin(lobes * turn + phase)
      return `${at(r * Math.cos(turn))} ${at(r * Math.sin(turn))}`
    })
    return `M${points.join('L')}Z`
  })
}

/** Space left between a tick and the lines on either side of it. */
const TICK_INSET = 0.25

/**
 * The ticks between a border's two lines, all four sides as one path. `band` is
 * the distance between the lines; the four `band` by `band` corners stay clear.
 */
export function borderTicks({
  width,
  height,
  band,
  gap,
}: {
  width: number
  height: number
  band: number
  /** About how far apart the ticks sit; adjusted so each side divides evenly. */
  gap: number
}): string {
  const inset = band * TICK_INSET
  const marks = (length: number) => {
    const run = length - band * 2 - inset * 2
    const count = Math.max(1, Math.round(run / gap))
    return Array.from({ length: count + 1 }, (_, i) => band + inset + (run * i) / count)
  }
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    `M${at(x1)} ${at(y1)}L${at(x2)} ${at(y2)}`
  return [
    ...marks(width).flatMap((x) => [
      line(x, inset, x, band - inset),
      line(x, height - band + inset, x, height - inset),
    ]),
    ...marks(height).flatMap((y) => [
      line(inset, y, band - inset, y),
      line(width - band + inset, y, width - inset, y),
    ]),
  ].join('')
}

/** A numeral's height as a share of its type size, in the faces the brands use. */
export const DIGIT_HEIGHT_EM = 0.73
/** How much of the disc's radius the number's corners may reach. */
const DISC_FILL = 0.8
/** A single digit would otherwise fill the disc to its edge. */
const MAX_DISC_EM = 1.47

/** The type size, px, at which `number` sits inside a disc of `discRadius`. */
export function sealNumberPx(number: number, discRadius: number, digitEm: number): number {
  const wide = String(number).length * digitEm
  const reach = Math.hypot(wide / 2, DIGIT_HEIGHT_EM / 2)
  return Math.floor(Math.min(discRadius * MAX_DISC_EM, (discRadius * DISC_FILL) / reach))
}

/** The full tick, or the width at which `total` of them fit the column. */
export function tickWidth(total: number, columnPx: number, gapPx: number, fullPx: number): number {
  return Math.min(fullPx, (columnPx - gapPx * (total - 1)) / total)
}
