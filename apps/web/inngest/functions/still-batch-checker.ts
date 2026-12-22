import { release, settle } from '@boom-busters/cost'
import {
  getProject,
  getStillBatch,
  hasLiveRun,
  listUncollectedStillBatches,
  markStillBatchSent,
  setStillBatchStateFrom,
} from '@boom-busters/db'
import type { StillBatchRow } from '@boom-busters/db'
import { mockProvidersEnabled, StillBatchGoneError } from '@boom-busters/providers'
import { db } from '@/lib/db'
import { isFetching } from '@/lib/visuals-fetching'
import { inngest } from '../client'
import { events } from '../events'
import { batchService, planAbandonedLedger } from '../lib/still-batches'
import type { LedgerPlan } from '../lib/still-batches'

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

/**
 * A `sent` row is given up on as expired after this long. Google expires a job at
 * 48 hours, so a job still unanswerable after 49 is not coming back.
 */
const SENT_EXPIRES_MS = 49 * 3600 * 1000

type CheckResult = { signal: boolean }

const SETTLED_STATES: readonly StillBatchRow['state'][] = [
  'done',
  'expired',
  'failed',
  'cancelled',
  'finish-now',
]

type BatchService = Awaited<ReturnType<typeof batchService>>

/**
 * Closes a row nobody will collect: flips it to `abandoned` only while it is
 * still in the state the checker read, and applies the ledger plan in the same
 * transaction. If a collect or a Stop got there first the flip misses and the
 * money is left alone; if the ledger write throws, the flip rolls back and the
 * next tick tries again.
 */
async function abandon(row: StillBatchRow, plan: LedgerPlan): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await setStillBatchStateFrom(tx, row.id, row.state, 'abandoned'))) return
    if (!row.ledgerId) return
    if (plan.kind === 'release') await release(tx, row.ledgerId)
    else await settle(tx, row.ledgerId, plan.usd, plan.meta)
  })
}

/**
 * One row: bring its state up to date and say whether a waiting run should
 * hear of it. `serviceUp` is whether this tick found a usable Google key; a
 * row that needs Google is skipped without it, and a settled row still signals.
 */
async function checkRow(rowId: string, serviceUp: boolean): Promise<CheckResult> {
  const none: CheckResult = { signal: false }
  // Read again, here: a collect or a Stop may have moved it since the list.
  let row = await getStillBatch(db, rowId)
  if (!row || row.state === 'collected' || row.state === 'abandoned') return none

  const now = Date.now()
  let service: BatchService | null | undefined
  const getService = async (): Promise<BatchService | null> => {
    if (service === undefined) service = serviceUp ? await batchService().catch(() => null) : null
    return service
  }

  try {
    if (row.state === 'sending') {
      const live = await getService()
      if (!live) return none
      // A send step that died may have got as far as Google: ask by name.
      const found = await live.api.findByDisplayName(row.id, live.options)
      if (found) {
        await markStillBatchSent(db, row.id, found.batchName)
        row = (await getStillBatch(db, rowId)) ?? row
      } else {
        // Younger than the limit: a send may still be in flight.
        if (now - row.createdAt.getTime() > STALE_SENDING_MS) {
          await abandon(row, { kind: 'release' })
        }
        return none
      }
    }

    if (row.state === 'sent' && row.batchName !== null) {
      const live = await getService()
      if (!live) return none
      let next: StillBatchRow['state'] | null = null
      try {
        const status = await live.api.status(row.batchName, live.options)
        if (status.state === 'pending' || status.state === 'running') return none
        next = status.state === 'succeeded' ? 'done' : status.state
      } catch (error) {
        // A job Google no longer knows, or one that cannot be asked about for 49 hours,
        // will never settle by itself: close it as expired so the fetch (or the abandon
        // rule) can deal with it. Any other failure is for the next tick.
        const old = now - (row.sentAt ?? row.createdAt).getTime() > SENT_EXPIRES_MS
        if (!(error instanceof StillBatchGoneError) && !old) throw error
        next = 'expired'
      }
      // Only while still `sent`: a collect or a Stop may have moved it meanwhile.
      await setStillBatchStateFrom(db, row.id, 'sent', next)
      row = (await getStillBatch(db, rowId)) ?? row
    }
  } catch (error) {
    console.error('[still-batch-checker] check failed:', (error as Error).message)
    return none
  }

  if (!SETTLED_STATES.includes(row.state)) return none

  const project = await getProject(db, row.projectId)
  // The visuals runner's own live run: a run of any other function on the project says
  // nothing about whether a fetch will adopt this row.
  const live = await hasLiveRun(db, row.projectId, { functionName: 'visuals-runner' })
  if (isFetching(project?.visualsPhase ?? null, project, live)) return { signal: true }

  if (!live && row.settledAt !== null && now - row.settledAt.getTime() > SETTLED_GIVE_UP_MS) {
    try {
      let plan: LedgerPlan = { kind: 'release' }
      if (row.ledgerId && row.state === 'done') {
        // A done job was billed: counting its output needs Google.
        const google = await getService()
        if (!google) return none
        plan = await planAbandonedLedger(row, google.api, google.options)
      }
      await abandon(row, plan)
    } catch (error) {
      console.error('[still-batch-checker] abandon failed:', (error as Error).message)
    }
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

    // Whether Google can be reached this tick, asked once so a missing key is
    // logged once, not once a row. Only a yes or no leaves the step, never a key.
    const serviceUp = await step.run('check-service', async () => {
      if (rows.length === 0) return true
      try {
        await batchService()
        return true
      } catch (error) {
        console.error('[still-batch-checker] no batch service:', (error as Error).message)
        return false
      }
    })

    let signalled = 0
    for (const row of rows) {
      const result = await step.run(`check-${row.id}`, () => checkRow(row.id, serviceUp))
      if (!result.signal) continue
      await step.sendEvent(`signal-${row.id}`, [
        events.stillBatchSettled.create({ projectId: row.projectId, batchId: row.id }),
      ])
      signalled += 1
    }

    return { outcome: 'ran' as const, checked: rows.length, signalled }
  },
)
