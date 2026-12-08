import { getShotSlot, updateSlotBrief } from '@boom-busters/db'
import type { NewShotSlot } from '@boom-busters/db'
import { BudgetExceededError, ChartBriefSchema, GraphicBriefSchema } from '@boom-busters/schemas'
import type { DesignableBrief } from '@boom-busters/schemas'
import { StepError } from 'inngest'
import type { AnswerRetry } from '@/lib/answer'
import { db } from '@/lib/db'
import {
  designGraphic,
  loadGraphicContext,
  reviewGraphic,
  withDesign,
  type GraphicDesignContext,
} from '@/lib/graphic-design'
import {
  optionalAnsweredSteps,
  BRIDGE_COLLECTS_MAX,
  untilAnswered,
  type StepBridgeJob,
  type StepRunner,
} from './bridge-jobs'
import { budgetGateData } from './gates'

/**
 * The designer's side jobs (Redesign through the rebriefer, a retype to
 * graphic or chart) share one environment-wide limit of executing steps
 * (decision 471). A step that waits for a place is held by Inngest before it
 * starts, so its 240 s never begin; without the limit a burst of Redesigns
 * queued at the subscription bridge (8 calls at a time) and spent the
 * deadline there. Five leaves the bridge room for the pipeline, a derive and
 * every other call. Every function that uses it must pass this same value.
 */
export const DESIGNER_SIDE_JOBS_CONCURRENCY = {
  scope: 'env',
  key: '"graphics-designer-side-jobs"',
  limit: 5,
} as const

// The collect loop lives in `bridge-jobs.ts` since the script stage uses it too (decision 494).
export { untilAnswered, type StepRunner } from './bridge-jobs'

/** The designer's name for the shared collect limit (decision 472). */
export const DESIGN_COLLECTS_MAX = BRIDGE_COLLECTS_MAX

/** What a slot says when the bridge had still not answered after every collect. */
export const GAVE_UP_ISSUE =
  'the designer took too long (no answer after about 14 minutes); press Redesign to try again'

/**
 * What a slot says when its design step failed after every retry (decision
 * 510): the error itself, so the card says what went wrong.
 */
export function designFailedIssue(error: StepError): string {
  // The SDK builds a StepError from the failed step's own error: its message is that error's.
  return `the designer failed (${error.message.trim() || 'no reason given'}); press Redesign to try again`
}

/**
 * What every graphic after a budget stop or a bridge park says (decision 510).
 * The card prints "Not designed: " before it, as it does every issue.
 */
export function designStoppedIssue(gate: Record<string, unknown>): string {
  const why = typeof gate['message'] === 'string' ? gate['message'].trim() : ''
  return `the designer stopped${why ? ` (${why})` : ''}; press Redesign to try again`
}

/** What a graphic says when the run that would have designed it ended first (decision 510). */
export const DESIGN_NOT_REACHED_ISSUE =
  'the planning run ended before the designer reached this graphic; press Redesign to try again'

/**
 * Rows after a budget stop or a bridge park (decision 510): every graphic and
 * chart not yet designed keeps its brief and says why it was not; every other
 * row is left as it is. No design is asked for.
 */
export function markDesignsStopped(
  rows: readonly NewShotSlot[],
  gate: Record<string, unknown>,
): { rows: NewShotSlot[]; undesigned: number } {
  const issue = designStoppedIssue(gate)
  let undesigned = 0
  const marked = rows.map((row) => {
    const brief = designableBrief(row)
    if (!brief || brief.code) return row
    undesigned += 1
    return { ...row, brief: withDesign(brief, { ok: false, issue }) }
  })
  return { rows: marked, undesigned }
}

/**
 * The brief the designer writes for (decision 295): a graphic's or a chart's,
 * as its own schema reads it. Null for any other row, or one that no longer
 * parses.
 */
export function designableBrief(row: { type: string; brief: unknown }): DesignableBrief | null {
  if (row.type === 'graphic') {
    const parsed = GraphicBriefSchema.safeParse(row.brief)
    return parsed.success ? parsed.data : null
  }
  if (row.type === 'chart') {
    const parsed = ChartBriefSchema.safeParse(row.brief)
    return parsed.success ? parsed.data : null
  }
  return null
}

/**
 * Each planned graphic and chart designed in its own step (decisions 289,
 * 295), so an Inngest retry repeats one design and never the chapter. A
 * design the designer could not write keeps its brief and says why; it is
 * never dropped and never stops the plan. Running out of budget stops it.
 *
 * Graphics keep the step ids they had before charts were designed
 * (`<prefix>-<n>`, counting graphics only) and charts take their own
 * (`<prefix>-chart-<n>`), so a run planning across the deploy replays every
 * graphic step it already holds against the row it belongs to. A result
 * replayed from before the deploy carries a scene, not code, so the count of
 * undesigned rows reads `designIssue`, which both kinds of result set alike.
 *
 * Each design that lands is then reviewed in a step of its own
 * (`<id>-review`, decision 389), with that step's whole time to itself; a
 * skipped review leaves the design as it was.
 *
 * A design step that fails after every retry (a provider error, Vercel's
 * 300 s kill) costs that graphic its design and nothing else (decision 510):
 * the slot keeps its brief with the error as its `designIssue`, and the next
 * graphic is designed. A review step that fails the same way keeps the
 * design unreviewed. A budget stop or a bridge park returns the gate WITH
 * every row: the ones designed so far, and every graphic from the stopped one
 * on carrying `designStoppedIssue`, so a caller that saved the plan first can
 * keep it.
 */
export async function designPlannedGraphics(
  run: StepRunner,
  input: {
    prefix: string
    rows: readonly NewShotSlot[]
    context: Omit<GraphicDesignContext, 'chapterTitle'>
    chapterTitle: string
    /**
     * The Inngest run, which names each attempt's bridge job (decision 472).
     * Absent, each call runs as before, held to one step's 240 s.
     */
    runId?: string
  },
): Promise<
  | { ok: true; rows: NewShotSlot[]; undesigned: number }
  | { ok: false; gate: Record<string, unknown>; rows: NewShotSlot[]; undesigned: number }
> {
  const planned = new Map(plannedGraphics(input.rows, input.prefix).map((g) => [g.position, g]))
  const rows: NewShotSlot[] = []
  let undesigned = 0
  for (const [position, row] of input.rows.entries()) {
    const graphic = planned.get(position)
    if (!graphic) {
      rows.push(row)
      continue
    }
    const outcome = await designOneGraphic(run, {
      graphic,
      context: input.context,
      chapterTitle: input.chapterTitle,
      ...(input.runId ? { runId: input.runId } : {}),
    })
    if (!outcome.ok) {
      const rest = markDesignsStopped(input.rows.slice(position), outcome.gate)
      return {
        ok: false,
        gate: outcome.gate,
        rows: [...rows, ...rest.rows],
        undesigned: undesigned + rest.undesigned,
      }
    }
    undesigned += outcome.undesigned
    rows.push(outcome.row)
  }
  return { ok: true, rows, undesigned }
}

/** A row the designer writes for, with its position in the rows and its step id (decision 517). */
export type PlannedGraphic = {
  position: number
  id: string
  row: NewShotSlot
  brief: DesignableBrief
}

/**
 * Every row the designer still has to write, with the step id it has always
 * had: graphics `<prefix>-<n>` and charts `<prefix>-chart-<n>`, counted apart.
 */
export function plannedGraphics(rows: readonly NewShotSlot[], prefix: string): PlannedGraphic[] {
  const planned: PlannedGraphic[] = []
  let graphics = 0
  let charts = 0
  for (const [position, row] of rows.entries()) {
    const brief = designableBrief(row)
    if (!brief || brief.code) continue
    const id = brief.type === 'chart' ? `${prefix}-chart-${charts}` : `${prefix}-${graphics}`
    if (brief.type === 'chart') charts += 1
    else graphics += 1
    planned.push({ position, id, row, brief })
  }
  return planned
}

export type OneGraphicOutcome =
  { ok: true; row: NewShotSlot; undesigned: 0 | 1 } | { ok: false; gate: Record<string, unknown> }

/**
 * One graphic designed and reviewed (decisions 510, 514): the design in steps
 * of its own, a failure kept as the slot's `designIssue`, a budget stop or a
 * bridge park returned as a gate. It shares nothing with another graphic and
 * stores nothing; the caller keeps the row.
 */
export async function designOneGraphic(
  run: StepRunner,
  input: {
    graphic: PlannedGraphic
    context: Omit<GraphicDesignContext, 'chapterTitle'>
    chapterTitle: string
    runId?: string
    /**
     * Asked inside the graphic's first design step, so its answer is
     * memoised with that step and a replay agrees. True leaves the row as
     * planned: nothing is designed, reviewed or stored for it.
     */
    skipDesign?: () => Promise<boolean>
  },
): Promise<OneGraphicOutcome> {
  const { id, row, brief } = input.graphic
  const design =
    (options: { firstOnly: true } | { resume: AnswerRetry }, scope: string) => async () => {
      try {
        if ('firstOnly' in options && input.skipDesign && (await input.skipDesign())) {
          return { ok: true as const, skipped: true as const }
        }
        const result = await designGraphic(
          { ...input.context, chapterTitle: input.chapterTitle },
          {
            chapterId: row.chapterId,
            startMs: row.startMs,
            durationMs: row.durationMs,
            brief,
          },
          input.runId ? { ...options, bridgeJobScope: `${input.runId}/${scope}` } : options,
        )
        // Still being written on the bridge: nothing to keep yet (decision 472).
        if (!result.ok && result.pending) return { ok: true as const, pending: true as const }
        return {
          ok: true as const,
          skipped: false as const,
          brief: withDesign(brief, result),
          ...(!result.ok && result.retry ? { retry: result.retry } : {}),
        }
      } catch (error) {
        if (error instanceof BudgetExceededError) {
          return { ok: false as const, gate: budgetGateData(error) }
        }
        throw error
      }
    }
  // The first answer, and the retry it earned in a step of its own with a
  // fresh 240 s (decision 470, after 461): two Opus answers never fit one.
  // Each is collected over further steps while the bridge is still writing
  // it (decision 472). A run parked on these steps before a deploy replays
  // outcomes with neither `retry` nor `pending`, so it goes on as it did.
  let second
  try {
    const first = await untilAnswered(run, id, design({ firstOnly: true }, id))
    second =
      first.ok && 'retry' in first && first.retry
        ? await untilAnswered(run, `${id}-retry`, design({ resume: first.retry }, `${id}-retry`))
        : first
  } catch (error) {
    if (!(error instanceof StepError)) throw error
    return {
      ok: true,
      undesigned: 1,
      row: { ...row, brief: withDesign(brief, { ok: false, issue: designFailedIssue(error) }) },
    }
  }
  if (!second.ok) return { ok: false, gate: second.gate }
  // The guard said the slot changed since the plan: nothing was designed.
  if ('skipped' in second && second.skipped) return { ok: true, row, undesigned: 0 }
  const outcome =
    'pending' in second ? { brief: withDesign(brief, { ok: false, issue: GAVE_UP_ISSUE }) } : second
  const undesigned = outcome.brief.designIssue !== undefined ? 1 : 0
  let designed = outcome.brief
  if (designed.code && !designed.code.review) {
    const timing = { chapterId: row.chapterId, startMs: row.startMs, durationMs: row.durationMs }
    try {
      const reviewing = async (bridgeJob?: StepBridgeJob) => {
        const result = await reviewGraphic(
          { ...input.context, chapterTitle: input.chapterTitle },
          { ...timing, brief: designed },
          bridgeJob ? { bridgeJob } : {},
        )
        return result.outcome === 'skipped'
          ? null
          : withDesign(designed, { ok: true, code: result.code })
      }
      // With a run the critic and its fix are bridge jobs, collected over
      // further steps (decision 514); a review still unwritten after every
      // collect leaves the design unreviewed, as a failed one does.
      // Without a run, as before.
      const reviewed = input.runId
        ? await optionalAnsweredSteps(run, input.runId)(`${id}-review`, reviewing)
        : await run(`${id}-review`, () => reviewing())
      if (reviewed) designed = reviewed
    } catch (error) {
      // The review is a second opinion: a design it could not review stands.
      if (!(error instanceof StepError)) throw error
    }
  }
  return { ok: true, undesigned, row: { ...row, brief: designed } }
}

/**
 * The review of a design already stored on its slot (decision 389), for the
 * side jobs (Redesign, retype) to run in a step after the design's own. It
 * lands only on the design it reviewed: a newer redesign or retype in the
 * meantime wins, and a design already reviewed is left alone, so a retried
 * step never reviews twice.
 */
export async function reviewStoredGraphic(
  projectId: string,
  slotId: string,
  options: { guidance?: string; bridgeJob?: StepBridgeJob } = {},
): Promise<{ outcome: 'kept' | 'revised' | 'skipped' | 'superseded' }> {
  const slot = await getShotSlot(db, slotId)
  const brief = slot ? designableBrief(slot) : null
  if (!slot || !brief?.code || brief.code.review) return { outcome: 'skipped' }
  const context = await loadGraphicContext(projectId, slot.chapterId)
  const result = await reviewGraphic(
    context,
    { chapterId: slot.chapterId, startMs: slot.startMs, durationMs: slot.durationMs, brief },
    options,
  )
  if (result.outcome === 'skipped') return { outcome: 'skipped' }
  const latest = await getShotSlot(db, slotId)
  const now = latest ? designableBrief(latest) : null
  if (!latest || latest.type !== slot.type || now?.code?.source !== brief.code.source) {
    return { outcome: 'superseded' }
  }
  await updateSlotBrief(db, slotId, withDesign(now, { ok: true, code: result.code }))
  return { outcome: result.outcome }
}
