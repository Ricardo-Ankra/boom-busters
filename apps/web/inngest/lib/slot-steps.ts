import { slotNeedsResolution } from '@boom-busters/db'
import type { ShotSlotRow } from '@boom-busters/db'
import { chunk } from './narration'
import { RESOLUTION_CONCURRENCY, RESOLUTION_STEP_SLOTS } from './shot-list'

/** Inngest's cap on steps in one function run (vendor documentation; the repo holds no copy). */
export const STEP_LIMIT = 1000
/** Room under the cap for a step this count missed. */
export const STEP_MARGIN = 20

/**
 * Whether a run may keep one step per slot: its slots, its own other steps and
 * the margin stay at or under `STEP_LIMIT`. A run that does not fit fails on
 * the limit today, so no working run can sit above this line, and batching
 * there changes no live run's ids. A run that fits keeps its exact old step
 * ids and result shapes, which matters because a run parked at a gate when a
 * deploy lands replays by id and is handed the result it memoised.
 *
 * Real boards stay per-slot: a 60-minute board is 360 to 855 slots (3,420 s of
 * narration over 9.5 s typical and 4 s shortest slots at hold 1), with about
 * 200 other steps in visuals and 9 in assembly. Only its shortest-slot end
 * batches in visuals, and that run already passes the limit without batching.
 *
 * Every input is read from the run's own memoised plan or load step, so the
 * answer is the same on replay.
 */
export function perSlotStepsFit(slots: number, otherSteps: number): boolean {
  return slots + otherSteps + STEP_MARGIN <= STEP_LIMIT
}

/**
 * The steps the visuals runner (`visuals-runner.ts`) takes besides one per
 * slot, worst case. A step added to the runner must change this count.
 *
 * Fixed, 20: load-narration, directors-book, direction-over-budget,
 * load-cast-and-sets, empty-plan, save-shot-list, open-plan-park,
 * await-plan-approval, plan-timed-out, load-plan, resolution-over-budget,
 * resolution-failed, copy-reused-shots, enter-board-phase, finish-board,
 * open-gate, await-visuals-gate, gate-timed-out, close-gate, plan-still-batches.
 * Per still batch sent or adopted, 3 + 2 * ceil(STILL_BATCH_SIZE / RESOLUTION_STEP_SLOTS):
 * still-batch-send-<n> (an adopted row has none), its wait, its collect and, in chunks
 * of RESOLUTION_STEP_SLOTS, still-batch-rescue-<n>-<m> for the slots the batch hands
 * back, plus (worst case, the whole batch) still-batch-rescue-<n>-prep-<m> for the
 * slots the send could not prepare. The caller passes the planned batches plus the adopted rows as `batches`, and
 * asks `perSlotStepsFit` about the instant slots only.
 * Terminal, 1 (it ends the run, counted anyway): shot-list-<n>-over-budget.
 * A budget stop in the graphics sweep ends no run (decision 510).
 * Two modes (decision 517), by `storeEach`. A run that fits per-slot with a
 * store step for every graphic stores each graphic in its own step:
 * Fixed, 1 more: graphic-stopped-store, once after the sweep's lanes settle,
 * only when a lane stopped. Per chapter, 1: shot-list-<n>. Per designed
 * graphic or chart slot, 3: graphic-<n>-<m> or graphic-<n>-chart-<m>, its
 * review `<id>-review` (decision 389) and its `<id>-store`, all through
 * `designOneGraphic` (`lib/graphic-steps.ts`).
 * A run that would not fit stores a chapter at a time, as it always has:
 * Per chapter, 2: shot-list-<n> and graphic-<n>-store. Per designed slot, 2:
 * the design and its review. There is no graphic-stopped-store.
 */
export const VISUALS_FIXED_STEPS = 19 + 1 + 1

/** Stills in one Gemini job. Lives here so the step count and the sender share it. */
export const STILL_BATCH_SIZE = 25

export function visualsOtherSteps(input: {
  chapters: number
  designedSlots: number
  storeEach: boolean
  /** Still batches this fetch sends or adopts; none unless the run planned some. */
  batches?: number
}): number {
  const batchSteps =
    (input.batches ?? 0) * (3 + 2 * Math.ceil(STILL_BATCH_SIZE / RESOLUTION_STEP_SLOTS))
  return input.storeEach
    ? VISUALS_FIXED_STEPS + 1 + input.chapters + 3 * input.designedSlots + batchSteps
    : VISUALS_FIXED_STEPS + 2 * input.chapters + 2 * input.designedSlots + batchSteps
}

/**
 * The steps Re-plan shot list (`visuals-replanner.ts`, op `shots`) takes
 * besides one store step per designed slot, worst case (decision 529). A step added
 * to that path must change this count. Like the visuals count, a bridge
 * job's collect steps and the cast portraits come out of `STEP_MARGIN`.
 *
 * Fixed, 7: check-phase, portraits-due, load-plan-inputs, replan-empty,
 * replace-plan, replan-notify, release-job.
 * Terminal, 1 (it ends the run, counted anyway): replan-<n>-over-budget.
 * Per designed graphic or chart slot, 2: replan-graphic-<n>-<m> (or
 * `-chart-<m>`) and its `<id>-review`. By `storeEach`, as the visuals count:
 * a run that stores each graphic adds replan-graphic-stopped-store and one
 * replan-<n> a chapter (the `<id>-store` steps are the per-slot ones the
 * caller passes to `perSlotStepsFit`); a run that would not fit takes
 * replan-<n> and replan-graphic-<n>-store a chapter.
 */
export const REPLAN_FIXED_STEPS = 7 + 1

export function replanOtherSteps(input: {
  chapters: number
  designedSlots: number
  storeEach: boolean
}): number {
  return input.storeEach
    ? REPLAN_FIXED_STEPS + 1 + input.chapters + 2 * input.designedSlots
    : REPLAN_FIXED_STEPS + 2 * input.chapters + 2 * input.designedSlots
}

/**
 * The steps the assembly runner (`assembly-runner.ts`) takes besides one per
 * stock slot, worst case. A step added to the runner must change this count.
 *
 * Fixed, 9: load-assembly :104, missing-narration :138, compile-timeline
 * :285, compile-failed :403, store-timeline :411, open-gate :437,
 * await-preview-gate :450, gate-timed-out :457, close-gate :463.
 * Per paragraph whose take has no stored word timings, 2, while that fits
 * (`transcribePerParagraphFits`): transcribe-submit-<chapterId>-<n> and
 * transcribe-wait-<chapterId>-<n> (mock mode's one mock-align is fewer;
 * transcribe-failed-<chapterId>-<n> ends the run). When it would not fit, the
 * untimed paragraphs go `TRANSCRIBE_BATCH` to a job instead: transcribe-batch-<n>
 * and transcribe-batch-wait-<n>, 2 a batch, which is the
 * `assemblyOtherSteps` count below at its per-paragraph worst case or fewer;
 * transcribe-batch-failed-<n> ends the run. The rule is `2 * untimed +
 * ASSEMBLY_FIXED_STEPS + stockSteps + STEP_MARGIN <= STEP_LIMIT`.
 */
export const ASSEMBLY_FIXED_STEPS = 9

/** Paragraphs a whisper job takes when transcription batches. */
export const TRANSCRIBE_BATCH = 8

/**
 * Whether transcription may keep its two steps a paragraph: with the stock
 * steps the run takes, the margin and the fixed steps, it stays at or under
 * `STEP_LIMIT`. A run that fits keeps its old ids; only a longer one batches.
 */
export function transcribePerParagraphFits(untimed: number, stockSteps: number): boolean {
  return 2 * untimed + ASSEMBLY_FIXED_STEPS + stockSteps + STEP_MARGIN <= STEP_LIMIT
}

export function batchParagraphs<T>(items: T[], size: number): T[][] {
  const batches: T[][] = []
  for (let at = 0; at < items.length; at += size) batches.push(items.slice(at, at + size))
  return batches
}

export function assemblyOtherSteps(input: { untimedParagraphs: number }): number {
  return ASSEMBLY_FIXED_STEPS + 2 * input.untimedParagraphs
}

type StepRun = (id: string, fn: () => Promise<unknown>) => Promise<unknown>

/**
 * Runs one outcome per slot in steps. The caller decides `perSlot` with
 * `perSlotStepsFit` from the run's memoised data.
 *
 * - `perSlot`: a step per slot, in waves of
 *   `RESOLUTION_CONCURRENCY`, as the runners always did.
 * - Otherwise: `RESOLUTION_STEP_SLOTS` slots a step, `<prefix>-batch-<n>`, in
 *   waves inside the step. `skip` is asked first for each slot and a non-null
 *   answer stands in for running it, so a retried batch does not re-buy what
 *   its first attempt finished.
 *
 * `stopAfter` ends the loop after the step that returns a matching outcome
 * (a spend cap: every later slot would meet it too).
 */
export async function stepSlots<T extends { id: string }, O>(
  run: StepRun,
  board: readonly T[],
  prefix: string,
  options: {
    perSlot: boolean
    run: (slot: T) => Promise<O>
    skip?: (slot: T) => Promise<O | null>
    stopAfter?: (outcome: O) => boolean
  },
): Promise<{ slot: T; outcome: O }[]> {
  const settled: { slot: T; outcome: O }[] = []
  const stop = (outcomes: O[]) =>
    options.stopAfter !== undefined && outcomes.some(options.stopAfter)

  if (options.perSlot) {
    for (const wave of chunk(board, RESOLUTION_CONCURRENCY)) {
      const outcomes = (await Promise.all(
        wave.map((slot) => run(`${prefix}-${slot.id}`, () => options.run(slot))),
      )) as O[]
      wave.forEach((slot, at) => settled.push({ slot, outcome: outcomes[at]! }))
      if (stop(outcomes)) break
    }
    return settled
  }

  for (const [n, slots] of chunk(board, RESOLUTION_STEP_SLOTS).entries()) {
    const outcomes = (await run(`${prefix}-batch-${n}`, async () => {
      const inStep: O[] = []
      for (const wave of chunk(slots, RESOLUTION_CONCURRENCY)) {
        const done = await Promise.all(
          wave.map(async (slot) => (await options.skip?.(slot)) ?? (await options.run(slot))),
        )
        inStep.push(...done)
        if (stop(done)) break
      }
      return inStep
    })) as O[]
    outcomes.forEach((outcome, at) => settled.push({ slot: slots[at]!, outcome }))
    if (stop(outcomes)) break
  }
  return settled
}

/**
 * Whether the stored row already answers the brief and route a step was given:
 * resolved, and stamped for exactly that brief and route (`setSlotResolution`
 * writes the stamp). A retried batch asks this first so a slot its dead
 * attempt finished is not generated, and paid for, again.
 */
export function rowAnswers(
  row: Pick<ShotSlotRow, 'status' | 'resolvedBriefHash' | 'reuseOfSlotId'> | undefined,
  slot: { brief: unknown; route: unknown },
): boolean {
  return row !== undefined && !slotNeedsResolution({ ...row, brief: slot.brief, route: slot.route })
}
