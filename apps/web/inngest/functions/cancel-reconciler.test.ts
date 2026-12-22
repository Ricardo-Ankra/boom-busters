// @vitest-environment node

import {
  cases,
  channelBibles,
  channels,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  createStillBatch,
  deleteCase,
  deleteProject,
  FIXTURE_PROJECT_ID,
  getStillBatch,
  listUncollectedStillBatches,
  markStillBatchCollected,
  markStillBatchSent,
  setStillBatchState,
  stillBatches,
  getProject,
  getShotSlot,
  listShotSlots,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  seed,
  setSlotJob,
  setSlotRetype,
  setVisualsJob,
  shotSlots,
  truncateRunMirror,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS, EMPTY_BIBLE, newId } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { forgetRunRows } from '../middleware/run-mirror'
import { cancelReconciler } from './cancel-reconciler'

/**
 * Stop and the job stamps (decision 286): `project/cancelled` cancels the side
 * jobs without running their `onFailure`, so the reconciler is the only thing
 * left to clear what they stamped.
 */

vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))

// The Google side of Stop, every call a spy. The key lookup is replaced so none is needed.
const batchApi = vi.hoisted(() => ({ cancel: vi.fn(), unavailable: false }))
vi.mock('../lib/still-batches', () => ({
  batchService: async () => {
    if (batchApi.unavailable) throw new Error('no Google key')
    return {
      api: { cancel: (...args: unknown[]) => batchApi.cancel(...args) },
      options: {},
    }
  },
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('cancel-reconciler: job stamps (decision 286)', () => {
  let slotId = ''

  beforeEach(async () => {
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.',
      estRuntimeSec: 30,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: {
          type: 'stock',
          coversText: 'One.',
          description: 'the lobby',
          motion: { kind: 'static' },
          transition: 'cut',
          query: 'lobby',
          rejectionCriteria: [],
        },
        startMs: 0,
        durationMs: 6000,
      },
    ])
    slotId = (await listShotSlots(db, FIXTURE_PROJECT_ID))[0]!.id
  })

  it('leaves no card saying a job is running after Stop', async () => {
    const startedAt = new Date().toISOString()
    await setSlotJob(db, slotId, { kind: 'refetch', jobId: newId(), startedAt })
    await setSlotRetype(db, slotId, { state: 'drafting', target: 'chart' })
    await setVisualsJob(db, FIXTURE_PROJECT_ID, { op: 'fetch', jobId: newId(), startedAt })

    await new InngestTestEngine({ function: cancelReconciler }).execute({
      events: [
        { name: 'project/cancelled', data: { projectId: FIXTURE_PROJECT_ID, reason: 'owner' } },
      ],
    })

    const slot = (await getShotSlot(db, slotId))!
    expect(slot.pendingJob).toBeNull()
    expect(slot.retype).toBeNull()
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toBeNull()
  })
})

describeDb('cancel-reconciler: still batches', () => {
  let channelId = ''
  let caseId = ''
  let projectId = ''

  beforeAll(async () => {
    const channel = await createChannel(db, {
      name: 'Stop still batch tests',
      handle: null,
      slug: `stop-batch-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    channelId = channel.id
    caseId = (await createCase(db, { channelId, title: 'T', category: 'collapse' })).id
    projectId = (await createProjectFromCase(db, { caseId, title: 'T' })).id
  })

  afterAll(async () => {
    await deleteProject(db, projectId)
    await deleteCase(db, caseId)
    await db.delete(cases).where(eq(cases.channelId, channelId))
    await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, channelId))
    await db.delete(channelBibles).where(eq(channelBibles.channelId, channelId))
    await db.delete(channels).where(eq(channels.id, channelId))
  })

  beforeEach(async () => {
    batchApi.cancel.mockReset().mockResolvedValue(undefined)
    batchApi.unavailable = false
    await db.delete(stillBatches).where(eq(stillBatches.projectId, projectId))
  })

  async function row(state: 'sending' | 'sent' | 'done' | 'collected') {
    const created = await createStillBatch(db, {
      projectId,
      runId: `run-${Math.random().toString(36).slice(2, 8)}`,
      model: 'gemini-3.1-flash-image',
      items: [],
      ledgerId: null,
      reservedUsd: '0.0100',
    })
    if (state !== 'sending') await markStillBatchSent(db, created.id, `batches/${created.id}`)
    if (state === 'done') await setStillBatchState(db, created.id, 'done')
    if (state === 'collected') await markStillBatchCollected(db, created.id)
    return created.id
  }

  const stop = () =>
    new InngestTestEngine({ function: cancelReconciler }).execute({
      events: [{ name: 'project/cancelled', data: { projectId, reason: 'owner' } }],
    })

  const stateOf = async (id: string) => (await getStillBatch(db, id))?.state

  it('cancels the sent jobs with Google and marks them cancelled, still uncollected', async () => {
    const sent = await row('sent')
    await stop()
    expect(batchApi.cancel).toHaveBeenCalledTimes(1)
    expect(batchApi.cancel).toHaveBeenCalledWith(`batches/${sent}`, expect.anything())
    expect(await stateOf(sent)).toBe('cancelled')
    expect((await listUncollectedStillBatches(db)).map((open) => open.id)).toContain(sent)
  })

  it('leaves settled, sending and collected rows alone', async () => {
    const done = await row('done')
    const sending = await row('sending')
    const collected = await row('collected')
    await stop()
    expect(batchApi.cancel).not.toHaveBeenCalled()
    expect(await stateOf(done)).toBe('done')
    expect(await stateOf(sending)).toBe('sending')
    expect(await stateOf(collected)).toBe('collected')
  })

  it('does not fail Stop when one cancel is refused, and still marks the others', async () => {
    const first = await row('sent')
    const second = await row('sent')
    batchApi.cancel.mockImplementation(async (name: string) => {
      if (name === `batches/${first}`) throw new Error('Google is down')
    })
    const { error } = await stop()
    expect(error).toBeUndefined()
    expect(batchApi.cancel).toHaveBeenCalledTimes(2)
    expect(await stateOf(first)).toBe('sent')
    expect(await stateOf(second)).toBe('cancelled')
  })

  it('does not fail Stop when Google cannot be reached at all, and leaves the rows as they were', async () => {
    const sent = await row('sent')
    batchApi.unavailable = true
    const { error } = await stop()
    expect(error).toBeUndefined()
    expect(batchApi.cancel).not.toHaveBeenCalled()
    expect(await stateOf(sent)).toBe('sent')
  })
})
