import { and, asc, eq, ne, notInArray } from 'drizzle-orm'
import type { Database } from './client'
import { stillBatches } from './schema'
import type { StillBatchItem, StillBatchRow, StillBatchRowState } from './schema'

export { STILL_BATCH_STATES } from './schema'
export type { StillBatchItem, StillBatchRow, StillBatchRowState } from './schema'

/**
 * Bookkeeping for the Gemini batch jobs a Fetch visuals run sends. A row is
 * written in `sending` before the job is submitted, takes its batch name once
 * Google accepts it, settles when Google reports a final state, and ends as
 * `collected` (images stored) or `abandoned` (given up on).
 */

const SETTLED: readonly StillBatchRowState[] = [
  'done',
  'expired',
  'failed',
  'cancelled',
  'finish-now',
]

/** States a run still has to deal with: everything but collected and abandoned. */
const CLOSED: StillBatchRowState[] = ['collected', 'abandoned']

export async function createStillBatch(
  db: Database,
  input: {
    projectId: string
    runId: string
    model: string
    items: StillBatchItem[]
    ledgerId: string | null
    reservedUsd: string
  },
): Promise<StillBatchRow> {
  const [row] = await db
    .insert(stillBatches)
    .values({
      projectId: input.projectId,
      runId: input.runId,
      model: input.model,
      items: input.items,
      state: 'sending',
      ledgerId: input.ledgerId,
      reservedUsd: input.reservedUsd,
    })
    .returning()
  if (!row) throw new Error('The still batch row could not be created')
  return row
}

export async function markStillBatchSent(
  db: Database,
  id: string,
  batchName: string,
): Promise<void> {
  await db
    .update(stillBatches)
    .set({ batchName, state: 'sent', sentAt: new Date() })
    .where(and(eq(stillBatches.id, id), eq(stillBatches.state, 'sending')))
}

/** A collected row is final: a late state report never overwrites it. */
export async function setStillBatchState(
  db: Database,
  id: string,
  state: StillBatchRowState,
  at: Date = new Date(),
): Promise<void> {
  await db
    .update(stillBatches)
    .set({ state, ...(SETTLED.includes(state) ? { settledAt: at } : {}) })
    .where(and(eq(stillBatches.id, id), ne(stillBatches.state, 'collected')))
}

/**
 * Moves a row only while it is still in the state the caller read: true when
 * this call moved it, false when something else got there first (a collect, a
 * Stop). Stamps settledAt for the settling states, as `setStillBatchState` does. Takes a
 * transaction too, so a caller can flip the row and settle its ledger together.
 */
export async function setStillBatchStateFrom(
  db: Pick<Database, 'update'>,
  id: string,
  from: StillBatchRowState,
  to: StillBatchRowState,
  at: Date = new Date(),
): Promise<boolean> {
  const rows = await db
    .update(stillBatches)
    .set({ state: to, ...(SETTLED.includes(to) ? { settledAt: at } : {}) })
    .where(and(eq(stillBatches.id, id), eq(stillBatches.state, from)))
    .returning({ id: stillBatches.id })
  return rows.length > 0
}

/** Atomic: true for the one caller that flips the row, false if already collected. */
export async function markStillBatchCollected(
  db: Pick<Database, 'update'>,
  id: string,
): Promise<boolean> {
  const rows = await db
    .update(stillBatches)
    .set({ state: 'collected', collectedAt: new Date() })
    .where(and(eq(stillBatches.id, id), ne(stillBatches.state, 'collected')))
    .returning({ id: stillBatches.id })
  return rows.length > 0
}

export async function getStillBatch(db: Database, id: string): Promise<StillBatchRow | undefined> {
  const [row] = await db.select().from(stillBatches).where(eq(stillBatches.id, id)).limit(1)
  return row
}

export async function listUncollectedStillBatches(db: Database): Promise<StillBatchRow[]> {
  return db
    .select()
    .from(stillBatches)
    .where(notInArray(stillBatches.state, CLOSED))
    .orderBy(asc(stillBatches.createdAt))
}

export async function listProjectOpenStillBatches(
  db: Database,
  projectId: string,
): Promise<StillBatchRow[]> {
  return db
    .select()
    .from(stillBatches)
    .where(and(eq(stillBatches.projectId, projectId), notInArray(stillBatches.state, CLOSED)))
    .orderBy(asc(stillBatches.createdAt))
}

/** A resumed run takes over a batch an earlier run sent. */
export async function adoptStillBatch(db: Database, id: string, runId: string): Promise<void> {
  await db.update(stillBatches).set({ runId }).where(eq(stillBatches.id, id))
}
