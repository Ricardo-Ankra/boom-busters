import { z } from 'zod'
import { QcReportSchema, type LoudnormMeasurement, type QcReport } from './broker'
import { UlidSchema } from './ids'
import { clipWaitMs, timelineDurationMs, type Timeline } from './timeline'

/** A master up to this long renders as one piece; longer renders in parts. */
export const RENDER_SINGLE_MAX_SEC = 1800
/** The length each part aims for. The part count is derived from it. */
export const RENDER_PART_TARGET_SEC = 900
/**
 * How far the film's integrated loudness may sit from the target before QC
 * warns. Infra (`commands.ts`) holds the same value; the contract package
 * cannot import infra, so it is defined again here on purpose.
 */
export const QC_LOUDNESS_TOLERANCE_LU = 1.5

/** True when the master is strictly longer than the single-render limit. */
export function rendersInParts(durationSec: number): boolean {
  return durationSec > RENDER_SINGLE_MAX_SEC
}

export interface RenderPartPlan {
  index: number
  /** Inclusive frame range, as Remotion takes it. */
  frameRange: [number, number]
  startMs: number
  durationMs: number
}

/** Frames as the composition counts them: rounded, never ceiled. */
function timelineFrames(timeline: Timeline): number {
  return Math.round((timelineDurationMs(timeline) * timeline.fps) / 1000)
}

/**
 * Parts of `ceil(frames / count)` frames, the last taking the remainder (so
 * it is never longer than the others). The count is the duration over the
 * target, rounded up, so no part runs past the target.
 */
export function planRenderParts(timeline: Timeline): RenderPartPlan[] {
  const fps = timeline.fps
  const totalFrames = timelineFrames(timeline)
  const count = Math.max(1, Math.ceil(totalFrames / fps / RENDER_PART_TARGET_SEC))
  const base = Math.ceil(totalFrames / count)
  const plans: RenderPartPlan[] = []
  for (let index = 0; index < count; index += 1) {
    const first = index * base
    // Rounding up can leave nothing for the last part; never emit an inverted range.
    if (first > totalFrames - 1) break
    const last = index === count - 1 ? totalFrames - 1 : Math.min(first + base - 1, totalFrames - 1)
    plans.push({
      index,
      frameRange: [first, last],
      startMs: Math.round((first * 1000) / fps),
      durationMs: Math.round(((last - first + 1) * 1000) / fps),
    })
  }
  return plans
}

export const RenderPartStatusSchema = z.enum(['queued', 'rendering', 'completed', 'failed'])

export const RenderPartSchema = z.object({
  index: z.number().int().min(0),
  renderId: UlidSchema,
  frameRange: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
  startMs: z.number().int().min(0),
  durationMs: z.number().int().min(0),
  status: RenderPartStatusSchema,
  attempt: z.number().int().min(1).max(2),
  /** Renders of earlier attempts of this part; each was paid for. */
  priorRenderIds: z.array(UlidSchema).default([]),
  remotionRenderId: z.string().optional(),
  outputS3Key: z.string().optional(),
  costUsd: z.number().min(0).optional(),
  message: z.string().optional(),
  qc: QcReportSchema.optional(),
})
export type RenderPart = z.infer<typeof RenderPartSchema>
export const RenderPartsSchema = z.array(RenderPartSchema)

/** ffmpeg's floor for silence; what a fully silent film reports. */
const LOUDNESS_FLOOR_LUFS = -70

/** ffmpeg prints `-inf` for a silent part; `Number` would make that NaN. */
function parseMeasured(text: string): number {
  const lowered = text.trim().toLowerCase()
  if (lowered === '-inf') return -Infinity
  if (lowered === 'inf') return Infinity
  return Number(text)
}

function twoDecimals(value: number): string {
  return Math.max(LOUDNESS_FLOOR_LUFS, value).toFixed(2)
}

/**
 * One film-wide loudness from per-part measurements: integrated loudness is
 * the duration-weighted power mean, peak and range are the maxima. A silent
 * part at -70 adds next to no power, so it weighs its duration and no more.
 */
export function combineLoudness(
  parts: { measurement: LoudnormMeasurement; durationMs: number }[],
): LoudnormMeasurement {
  const totalMs = parts.reduce((sum, part) => sum + part.durationMs, 0)
  if (parts.length === 0 || !(totalMs > 0)) {
    throw new Error('combineLoudness needs at least one part with a duration')
  }
  const power = parts.reduce(
    (sum, part) =>
      sum + part.durationMs * 10 ** ((parseMeasured(part.measurement.input_i) + 0.691) / 10),
    0,
  )
  const integrated = -0.691 + 10 * Math.log10(power / totalMs)
  const tp = Math.max(...parts.map((part) => parseMeasured(part.measurement.input_tp)))
  const lra = Math.max(...parts.map((part) => parseMeasured(part.measurement.input_lra)))
  return {
    input_i: twoDecimals(integrated),
    input_tp: twoDecimals(tp),
    input_lra: twoDecimals(lra),
    input_thresh: twoDecimals(integrated - 10),
    target_offset: '0.00',
  }
}

/**
 * The film's QC report from its parts' reports. Part issues are already on
 * the film clock; per-part loudness issues are dropped because loudness is
 * judged once, from the joined file.
 */
export function mergeQcReports(
  parts: { qc: QcReport }[],
  join: { integratedLufs: number | null },
  targetLufs: number,
): QcReport {
  const issues = parts
    .flatMap((part) => part.qc.issues)
    .filter((issue) => issue.kind !== 'loudness')
    .sort((a, b) => a.atMs - b.atMs)
  if (join.integratedLufs === null) {
    issues.push({ kind: 'loudness', atMs: 0, detail: 'integrated loudness could not be measured' })
  } else if (Math.abs(join.integratedLufs - targetLufs) > QC_LOUDNESS_TOLERANCE_LU) {
    issues.push({
      kind: 'loudness',
      atMs: 0,
      detail: `integrated loudness ${join.integratedLufs.toFixed(1)} LUFS, target ${targetLufs} LUFS`,
    })
  }
  return {
    passed: issues.length === 0,
    integratedLufs: join.integratedLufs ?? 0,
    issues,
  }
}

/**
 * How far before the closing card a finding may start and still be the
 * card's: the last take's own trailing quiet runs into it.
 */
export const CLOSING_CARD_QC_LEAD_MS = 1000

/** Where the film's closing card (decision 482) starts, or null when it has none. */
export function closingCardStartMs(timeline: Timeline): number | null {
  const card = timeline.overlays.find((overlay) => overlay.kind === 'followCard')
  return card ? card.startMs : null
}

/**
 * A QC report without what the closing card (decision 482) does by design:
 * it holds still once its words have risen, which the frozen-frame scan
 * reports as a glitch, and on a film without a bed it is quiet, which the
 * silence scan reports. Only findings starting inside the card (or just
 * before it, `CLOSING_CARD_QC_LEAD_MS`) go; a fault that starts earlier and
 * runs into it stays. Measured 2026-11-23: the settled card is a 2.5 s freeze.
 */
export function withoutClosingCardFindings(
  report: QcReport,
  closingFromMs: number | null,
): QcReport {
  if (closingFromMs === null) return report
  const issues = report.issues.filter(
    (issue) =>
      !(
        (issue.kind === 'glitch' || issue.kind === 'silence') &&
        issue.atMs >= closingFromMs - CLOSING_CARD_QC_LEAD_MS
      ),
  )
  return issues.length === report.issues.length
    ? report
    : { ...report, issues, passed: issues.length === 0 }
}

/** A stretch of the film that may hold still: one picture, card or drawing on screen. */
export interface HeldSpan {
  startMs: number
  endMs: number
}

/**
 * Where a held frame is the film's own doing (decision 573): under a still
 * picture, a chart, a map, a graphic or a card. Moving footage is left out,
 * so a clip that runs dry and freezes is still found, all but the first frame
 * a heard clip waits on (`clipWaitMs`).
 */
export function heldSpans(timeline: Timeline): HeldSpan[] {
  const cards = timeline.overlays.filter(
    (overlay) => overlay.kind === 'chapterCard' || overlay.kind === 'titleCard',
  )
  const stills = timeline.slots.flatMap(({ startMs, durationMs, payload }) => {
    if (payload.kind !== 'video') return [{ startMs, durationMs }]
    const waitMs = clipWaitMs(payload)
    return waitMs > 0 ? [{ startMs, durationMs: waitMs }] : []
  })
  return [...stills, ...cards].map(({ startMs, durationMs }) => ({
    startMs,
    endMs: startMs + durationMs,
  }))
}

/** The scan reads a hold's edges to within a transition of the cut. */
const HELD_EDGE_MS = 600

/**
 * A QC report without the holds the film asked for (decision 573), so a pass
 * means something: 41 frozen stills buried the one clip that really stuck. A
 * freeze goes only when one held shot contains it; one that runs across a cut
 * is the render's fault and stays, as do silence, black and loudness.
 */
export function withoutHeldFrames(report: QcReport, spans: readonly HeldSpan[] | null): QcReport {
  if (spans === null || spans.length === 0) return report
  const issues = report.issues.filter((issue) => {
    if (issue.kind !== 'glitch') return true
    const endMs = issue.atMs + (issue.durationMs ?? 0)
    return !spans.some(
      (span) => issue.atMs >= span.startMs - HELD_EDGE_MS && endMs <= span.endMs + HELD_EDGE_MS,
    )
  })
  return issues.length === report.issues.length
    ? report
    : { ...report, issues, passed: issues.length === 0 }
}

function partFrames(part: RenderPart): number {
  return part.frameRange[1] - part.frameRange[0] + 1
}

/** Film progress, weighting each part by its frames; a completed part counts whole. */
export function partsProgressPct(parts: RenderPart[], live: Record<string, number>): number {
  const total = parts.reduce((sum, part) => sum + partFrames(part), 0)
  if (total === 0) return 0
  const done = parts.reduce(
    (sum, part) =>
      sum + partFrames(part) * (part.status === 'completed' ? 1 : (live[part.renderId] ?? 0)),
    0,
  )
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)))
}

/** A part's share of the film's estimate, by frames. */
export function partEstimateUsd(
  estimateUsd: number,
  part: RenderPart,
  totalFrames: number,
): number {
  return Math.round(((estimateUsd * partFrames(part)) / totalFrames) * 10000) / 10000
}

/**
 * What the film cost: completed parts at their recorded cost (or their share
 * of the estimate), plus a share for every earlier attempt and every failed part.
 */
export function settleRenderParts(
  parts: RenderPart[],
  estimateUsd: number,
  totalFrames: number,
  options: { countRendering?: boolean } = {},
): number {
  let total = 0
  for (const part of parts) {
    const share = partEstimateUsd(estimateUsd, part, totalFrames)
    if (part.status === 'completed') total += part.costUsd ?? share
    else if (part.status === 'failed') total += share
    // A stopped or crashed film leaves parts mid-render; they ran on the
    // broker and are paid for, so they weigh like a failed attempt.
    else if (part.status === 'rendering' && options.countRendering) total += share
    total += part.priorRenderIds.length * share
  }
  return Math.round(total * 10000) / 10000
}

/** Splits items into consecutive waves of at most `size`. */
export function partWaves<T>(items: T[], size: number): T[][] {
  const waves: T[][] = []
  for (let i = 0; i < items.length; i += size) waves.push(items.slice(i, i + size))
  return waves
}
