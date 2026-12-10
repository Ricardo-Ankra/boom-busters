import { fillPlannedDesigns, slotHoldsPlannedBrief } from '@boom-busters/db'
import type { NewShotSlot } from '@boom-busters/db'
import { db } from '@/lib/db'
import type { GraphicDesignContext } from '@/lib/graphic-design'
import type { StepRunner } from './bridge-jobs'
import {
  designOneGraphic,
  markDesignsStopped,
  plannedGraphics,
  type PlannedGraphic,
} from './graphic-steps'
import { GRAPHIC_LANES, runLanes } from './lanes'

export type GraphicsSweep = {
  /** Each chapter's rows in plan order, every worked row replaced by its designed or stopped row. */
  rowsByChapter: NewShotSlot[][]
  /** Graphics and charts left without a design, for whatever reason. */
  undesigned: number
  /** The gate of the lowest-numbered lane that stopped, or null when none did. */
  stop: Record<string, unknown> | null
}

/**
 * The graphics sweep over a plan already saved (decisions 510, 517, 529):
 * every planned graphic and chart designed onto the stored plan, four lanes
 * at a time. The visuals run and Re-plan shot list share it.
 *
 * The graphics are dealt round the lanes by position, each lane designs its
 * own in order, and each graphic stores itself in `<id>-store` as soon as it
 * is designed. A budget stop or a bridge park stops only the lane that met
 * it; the other lanes go on, and the stopped lane's later graphics keep their
 * briefs and carry the reason (`<prefix>-stopped-store`, once, after every
 * lane has settled). A run whose slots would not fit a store step for every
 * graphic (`storeEach` false) stores a chapter at a time in
 * `<prefix>-<chapter>-store`, designed and stopped alike.
 *
 * Step ids: `<prefix>-<chapter>-<n>` and `<prefix>-<chapter>-chart-<n>` per
 * design, as `plannedGraphics` names them, so the visuals run's `graphic`
 * prefix keeps every id it had before this was shared.
 *
 * Every write goes through `fillPlannedDesigns`, which only touches a slot
 * still holding the brief the plan wrote, and a graphic whose slot changed
 * since the plan is not designed at all (`slotHoldsPlannedBrief`).
 */
export async function sweepPlannedGraphics(
  run: StepRunner,
  input: {
    prefix: string
    plannedByChapter: readonly (readonly NewShotSlot[])[]
    chapterTitles: readonly string[]
    context: Omit<GraphicDesignContext, 'chapterTitle'>
    runId: string
    storeEach: boolean
  },
): Promise<GraphicsSweep> {
  const { prefix, plannedByChapter, context, storeEach } = input
  const projectId = context.projectId

  type SweepWork = { chapter: number; graphic: PlannedGraphic }
  type SweepResult =
    | { kind: 'designed'; row: NewShotSlot; undesigned: number }
    | { kind: 'stopped'; gate: Record<string, unknown> }
  const work: SweepWork[] = plannedByChapter.flatMap((rows, chapter) =>
    plannedGraphics(rows, `${prefix}-${chapter}`).map((graphic) => ({ chapter, graphic })),
  )
  const swept = await runLanes<SweepWork, SweepResult>(
    work,
    GRAPHIC_LANES,
    async ({ chapter, graphic }, _index, stoppedBy) => {
      if (stoppedBy?.kind === 'stopped') return { kind: 'stopped', gate: stoppedBy.gate }
      const outcome = await designOneGraphic(run, {
        graphic,
        context,
        chapterTitle: input.chapterTitles[chapter]!,
        runId: input.runId,
        // Inside the first design step, so a replay keeps its answer: a run
        // parked before the lanes existed may have stopped part-way, and its
        // slots then no longer hold what the plan wrote.
        skipDesign: async () => !(await slotHoldsPlannedBrief(db, projectId, graphic.row)),
      })
      if (!outcome.ok) return { kind: 'stopped', gate: outcome.gate }
      // Only a slot still holding its plain planned brief is written, so a
      // run parked on the plan before this step existed changes nothing.
      if (storeEach) {
        await run(`${graphic.id}-store`, () =>
          fillPlannedDesigns(db, projectId, [graphic.row], [outcome.row]),
        )
      }
      return { kind: 'designed', row: outcome.row, undesigned: outcome.undesigned }
    },
    (result) => result.kind === 'stopped',
  )

  const rowsByChapter = plannedByChapter.map((rows) => [...rows])
  const stoppedPlanned: NewShotSlot[] = []
  const stoppedRows: NewShotSlot[] = []
  let undesigned = 0
  for (const [at, { chapter, graphic }] of work.entries()) {
    const result = swept[at]!
    if (result.kind === 'designed') {
      rowsByChapter[chapter]![graphic.position] = result.row
      undesigned += result.undesigned
      continue
    }
    const marked = markDesignsStopped([graphic.row], result.gate)
    rowsByChapter[chapter]![graphic.position] = marked.rows[0]!
    undesigned += marked.undesigned
    stoppedPlanned.push(graphic.row)
    stoppedRows.push(marked.rows[0]!)
  }

  // The reason the summary names: the gate of the lowest-numbered lane that stopped.
  let stop: Record<string, unknown> | null = null
  for (let lane = 0; lane < GRAPHIC_LANES && !stop; lane += 1) {
    for (let at = lane; at < swept.length; at += GRAPHIC_LANES) {
      const result = swept[at]!
      if (result.kind === 'stopped') {
        stop = result.gate
        break
      }
    }
  }

  if (storeEach) {
    // The stopped rows, once, after every lane has settled.
    if (stoppedRows.length > 0) {
      await run(`${prefix}-stopped-store`, () =>
        fillPlannedDesigns(db, projectId, stoppedPlanned, stoppedRows),
      )
    }
  } else {
    // Too many slots for a step each: one store a chapter, designed and stopped alike.
    for (const [chapter, planned] of plannedByChapter.entries()) {
      await run(`${prefix}-${chapter}-store`, () =>
        fillPlannedDesigns(db, projectId, planned, rowsByChapter[chapter]!),
      )
    }
  }

  return { rowsByChapter, undesigned, stop }
}
