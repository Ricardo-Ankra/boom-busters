import { hasLiveRun } from '@boom-busters/db'
import type { Database } from '@boom-busters/db'
import { VisualsJobSchema } from '@boom-busters/schemas'

/**
 * Whether Re-plan shot list or Fix is still writing the plan (decision 530).
 *
 * The board trusts a job stamp for `JOB_STALE_MS` (10 minutes), but a re-plan
 * designs its graphics onto the saved plan for as long as that takes (decision
 * 529), often longer. Fetch visuals pressed in between buys the plan while
 * graphics are still landing on it. So a `shots` or `repair` stamp counts as
 * running for as long as the run mirror holds a live `visuals-replanner` run.
 *
 * Both are needed: the stamp says which job, and the mirror says it is alive
 * (the replanner clears its stamp when it ends, `onFailure` included). Past
 * `REPLAN_LOCK_MAX_MS` neither is believed, so a mirror row left saying
 * running can never lock Fetch for good.
 */

/** The jobs that rewrite the slots Fetch would buy. */
export type SlotWritingJob = 'shots' | 'repair'

/** Longer than any re-plan takes; past this the lock lifts whatever the mirror says. */
export const REPLAN_LOCK_MAX_MS = 6 * 60 * 60_000

const REPLANNER_FUNCTION = 'visuals-replanner'

/** The stamp's op when it may still be writing the plan, before the mirror is asked. */
export function slotWritingJob(raw: unknown, now = Date.now()): SlotWritingJob | null {
  const parsed = VisualsJobSchema.safeParse(raw)
  if (!parsed.success) return null
  const { op, startedAt } = parsed.data
  if (op !== 'shots' && op !== 'repair') return null
  return now - Date.parse(startedAt) < REPLAN_LOCK_MAX_MS ? op : null
}

/** The re-plan or Fix running on this project, or null. */
export async function runningReplan(
  db: Database,
  project: { id: string; visualsJob: unknown } | undefined,
  now = Date.now(),
): Promise<SlotWritingJob | null> {
  if (!project) return null
  const op = slotWritingJob(project.visualsJob, now)
  if (!op) return null
  return (await hasLiveRun(db, project.id, { functionName: REPLANNER_FUNCTION })) ? op : null
}

/** What Fetch visuals says while one runs. */
export const REPLAN_RUNNING: Record<SlotWritingJob, string> = {
  shots:
    'The re-plan is still running. Fetch visuals when it has landed and its graphics are designed.',
  repair: 'The fix is still running. Fetch visuals when it has landed.',
}
