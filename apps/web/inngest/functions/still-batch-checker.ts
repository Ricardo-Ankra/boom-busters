import { release } from '@boom-busters/cost'
import {
  getProject,
  getStillBatch,
  hasLiveRun,
  listUncollectedStillBatches,
  markStillBatchSent,
  setStillBatchState,
} from '@boom-busters/db'
import type { StillBatchRow } from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { db } from '@/lib/db'
import { isFetching } from '@/lib/visuals-fetching'
import { inngest } from '../client'
import { events } from '../events'
import { batchService } from '../lib/still-batches'

/**
 * still-batch-checker: every five minutes, ask Google about each still batch
 * that has not been collected, record how it ended, and tell the Fetch visuals
 * run that is waiting for it (batched stills design).
 *
 * One step per row, named by the row id, everything decided inside it. The
 * signal is sent on every tick until the row is collected, so one sent before
 * the run reached its wait is not lost. The API key never leaves `batchService`.
 */

/** Every five minutes. */
export const STILL_BATCH_CRON = '*/5 * * * *'

/** At most this many rows a tick, oldest first. */
const ROWS_PER_TICK = 50

/** A `sending` row Google has no job for is given up on after this long. */
const STALE_SENDING_MS = 3600 * 1000

/**
 * A settled row nobody collects is abandoned after this long. Google's output
 * retention is unverified, so this is a guess that errs on keeping a file we
 * may still collect rather than on a file we may already have lost.
 */
const SETTLED_GIVE_UP_MS = 48 * 3600 * 1000

type CheckResult = { signal: boolean }

const SETTLED_STATES: readonly StillBatchRow['state'][] = [
  'done',
  'expired',
  'failed',
  'cancelled',
  'finish-now',
]

async function abandon(row: StillBatchRow): Promise<void> {
  await setStillBatchState(db, row.id, 'abandoned')
  if (row.ledgerId) await release(db, row.ledgerId)
}

/** One row: bring its state up to date and say whether a waiting run should hear of it. */
async function checkRow(rowId: string): Promise<CheckResult> {
  const none: CheckResult = { signal: false }
  // Read again, here: a collect or a Stop may have moved it since the list.
  let row = await getStillBatch(db, rowId)
  if (!row || row.state === 'collected' || row.state === 'abandoned') return none

  const now = Date.now()

  if (row.state === 'sending' || (row.state === 'sent' && row.batchName !== null)) {
    let service: Awaited<ReturnType<typeof batchService>>
    try {
      service = await batchService()
    } catch (error) {
      // No usable key this tick: the next one tries again.
      console.error('[still-batch-checker] no batch service:', (error as Error).message)
      return none
    }
    const { api, options } = service

    try {
      if (row.state === 'sending') {
        // A send step that died may have got as far as Google: ask by name.
        const found = await api.findByDisplayName(row.id, options)
        if (found) {
          await markStillBatchSent(db, row.id, found.batchName)
          row = (await getStillBatch(db, rowId)) ?? row
        } else {
          if (now - row.createdAt.getTime() > STALE_SENDING_MS) await abandon(row)
          // Younger: a send may still be in flight.
          return none
        }
      }

      if (row.state === 'sent' && row.batchName !== null) {
        const status = await api.status(row.batchName, options)
        if (status.state === 'pending' || status.state === 'running') return none
        const next = status.state === 'succeeded' ? 'done' : status.state
        await setStillBatchState(db, row.id, next)
        row = (await getStillBatch(db, rowId)) ?? row
      }
    } catch (error) {
      console.error('[still-batch-checker] check failed:', (error as Error).message)
      return none
    }
  }

  if (!SETTLED_STATES.includes(row.state)) return none

  const project = await getProject(db, row.projectId)
  const live = await hasLiveRun(db, row.projectId)
  if (isFetching(project?.visualsPhase ?? null, project, live)) return { signal: true }

  if (!live && row.settledAt !== null && now - row.settledAt.getTime() > SETTLED_GIVE_UP_MS) {
    await abandon(row)
  }
  return none
}

export const stillBatchChecker = inngest.createFunction(
  {
    id: 'still-batch-checker',
    name: 'Check still batches',
    retries: 2,
    concurrency: [{ limit: 1 }],
    triggers: [{ cron: STILL_BATCH_CRON }],
  },
  async ({ step }) => {
    // Idle in mock mode, so a local mock run against a real database never
    // settles or abandons real rows.
    if (mockProvidersEnabled()) return { outcome: 'idle' as const, checked: 0, signalled: 0 }

    const rows = await step.run('list-rows', async () =>
      (await listUncollectedStillBatches(db))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, ROWS_PER_TICK)
        .map((row) => ({ id: row.id, projectId: row.projectId })),
    )

    let signalled = 0
    for (const row of rows) {
      const result = await step.run(`check-${row.id}`, () => checkRow(row.id))
      if (!result.signal) continue
      await step.sendEvent(`signal-${row.id}`, [
        events.stillBatchSettled.create({ projectId: row.projectId, batchId: row.id }),
      ])
      signalled += 1
    }

    return { outcome: 'ran' as const, checked: rows.length, signalled }
  },
)
