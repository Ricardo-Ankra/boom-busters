import {
  cancelRunsForProject,
  clearProjectJobs,
  listProjectOpenStillBatches,
  markProjectCancelled,
  setStillBatchStateFrom,
} from '@boom-busters/db'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { inngest } from '../client'
import { events } from '../events'
import { batchService } from '../lib/still-batches'
import { resolveRunRowId } from '../middleware/run-mirror'

/**
 * Reconcile the database when a project is cancelled (build spec section 7).
 *
 * The spec describes this as a `finally` handler inside each runner. It is a
 * separate function instead, for a reason worth recording: a cancelled Inngest
 * run cannot durably execute new steps — cancellation stops it where it
 * stands. A `finally` block therefore cannot reliably write the cancelled
 * state, which is exactly the state the UI depends on.
 *
 * Triggering on the same `project/cancelled` event gives the same guarantee
 * with none of that fragility, and it works no matter who emitted the event —
 * the Stop button, an alarm, or a replay from the Inngest dashboard.
 */
export const cancelReconciler = inngest.createFunction(
  {
    id: 'cancel-reconciler',
    name: 'Release a cancelled project',
    retries: 4,
    onFailure: async ({ event }) => {
      // Four failed attempts to release a cancelled project leave it wedged:
      // runs marked live that are not, restarts refused. Say so instead of
      // failing into silence (decision 236).
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      await notify({
        kind: 'run-failed',
        title: 'A stopped project could not be released',
        body: `The stop was sent but the bookkeeping failed: ${String(
          event.data.error?.message ?? 'unknown error',
        )}. Press Stop again to retry the sweep.`,
        href: `/projects/${projectId}`,
      })
    },
    triggers: [events.projectCancelled],
  },
  async ({ event, step, runId }) => {
    const { projectId, reason } = event.data

    const closed = await step.run('release', async () => {
      await markProjectCancelled(db, projectId)
      // `project/cancelled` cancels the side jobs without their `onFailure`,
      // so nothing else would clear what they stamped (decision 286).
      await clearProjectJobs(db, projectId)

      // This function is itself a run against the same project, so it has to
      // exclude its own mirror row or it cancels itself.
      const ownRunRow = await resolveRunRowId({
        inngestRunId: runId,
        functionId: 'cancel-reconciler',
        projectId,
      })
      return cancelRunsForProject(db, projectId, { exceptRunId: ownRunRow })
    })

    // Stop the Google jobs the stopped fetch left running, so they stop costing
    // money. The rows stay uncollected: a later Fetch visuals closes each one and sends
    // its stills in a new batch, or adopts it when the job finished first. A
    // `sending` row has no job name yet and is left to the checker's stale rule.
    await step.run('cancel-still-batches', async () => {
      const open = (await listProjectOpenStillBatches(db, projectId)).filter(
        (row) => row.state === 'sent' && row.batchName !== null,
      )
      if (open.length === 0) return
      let service: Awaited<ReturnType<typeof batchService>>
      try {
        service = await batchService()
      } catch (error) {
        console.error('[cancel-reconciler] no batch service:', (error as Error).message)
        return
      }
      for (const row of open) {
        try {
          await service.api.cancel(row.batchName!, service.options)
        } catch (error) {
          // One refusal must not fail Stop or hide the others.
          console.error('[cancel-reconciler] still batch cancel failed:', (error as Error).message)
          continue
        }
        // Only while still `sent`: a collect may have finished it meanwhile.
        await setStillBatchStateFrom(db, row.id, 'sent', 'cancelled')
      }
    })

    return { projectId, reason, runsClosed: closed }
  },
)
