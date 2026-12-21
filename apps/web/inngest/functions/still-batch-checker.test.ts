// @vitest-environment node

import { reserve } from '@boom-busters/cost'
import {
  cases,
  channelBibles,
  channels,
  costLedger,
  createCase,
  createChannel,
  createProjectFromCase,
  createStillBatch,
  deleteCase,
  deleteProject,
  ensureRun,
  getStillBatch,
  markStillBatchCollected,
  markStillBatchSent,
  requireTestDatabase,
  runs,
  setProjectStage,
  setStillBatchState,
  setVisualsPhase,
  stillBatches,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS, EMPTY_BIBLE } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { stillBatchChecker, STILL_BATCH_CRON } from './still-batch-checker'

const describeDb = requireTestDatabase() ? describe : describe.skip

// The Google side, every call a spy. The key lookup lives in the real
// `batchService`; here it is replaced so no key is ever needed.
const batchApi = vi.hoisted(() => ({
  status: vi.fn(),
  cancel: vi.fn(),
  find: vi.fn(),
}))
vi.mock('../lib/still-batches', () => ({
  batchService: async () => ({
    api: {
      status: (...args: unknown[]) => batchApi.status(...args),
      cancel: (...args: unknown[]) => batchApi.cancel(...args),
      findByDisplayName: (...args: unknown[]) => batchApi.find(...args),
    },
    options: {},
  }),
}))

const HOUR = 3600 * 1000

describeDb('still-batch-checker', () => {
  let channelId = ''
  let caseId = ''
  let projectId = ''
  let runCounter = 0

  beforeAll(async () => {
    const channel = await createChannel(db, {
      name: 'Still checker tests',
      handle: null,
      slug: `still-checker-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    channelId = channel.id
    caseId = (await createCase(db, { channelId, title: 'T', category: 'collapse' })).id
    projectId = (await createProjectFromCase(db, { caseId, title: 'T' })).id
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await db.delete(costLedger).where(eq(costLedger.projectId, projectId))
    await deleteProject(db, projectId)
    await deleteCase(db, caseId)
    await db.delete(cases).where(eq(cases.channelId, channelId))
    await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, channelId))
    await db.delete(channelBibles).where(eq(channelBibles.channelId, channelId))
    await db.delete(channels).where(eq(channels.id, channelId))
  })

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    batchApi.status.mockReset().mockResolvedValue({ state: 'running', outputFile: null })
    batchApi.cancel.mockReset().mockResolvedValue(undefined)
    batchApi.find.mockReset().mockResolvedValue(null)
    await db.delete(costLedger).where(eq(costLedger.projectId, projectId))
    await db.delete(stillBatches).where(eq(stillBatches.projectId, projectId))
    await db.delete(runs).where(eq(runs.projectId, projectId))
    // Not fetching until a test says so.
    await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'awaiting_review' })
    await setVisualsPhase(db, projectId, 'board')
  })

  async function startFetching() {
    await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'running' })
    await setVisualsPhase(db, projectId, 'plan')
    runCounter += 1
    await ensureRun(db, {
      inngestRunId: `checker-test-run-${runCounter}-${Math.random().toString(36).slice(2, 8)}`,
      functionName: 'visuals-runner',
      projectId,
    })
  }

  async function reservation(): Promise<string> {
    return reserve(
      db,
      {
        provider: 'google',
        operation: 'image.generate.batch',
        projectId,
        estimateUsd: 0.01,
        meta: { batch: true },
      },
      { monthlyCeilingUsd: 1_000_000 },
    )
  }

  /** A row in the state given, with its name and any age. */
  async function row(
    state: 'sending' | 'sent' | 'done' | 'failed',
    options: { named?: boolean; ageMs?: number; settledAgoMs?: number; ledger?: boolean } = {},
  ) {
    const created = await createStillBatch(db, {
      projectId,
      runId: `run-${Math.random().toString(36).slice(2, 8)}`,
      model: 'gemini-3.1-flash-image',
      items: [],
      ledgerId: options.ledger ? await reservation() : null,
      reservedUsd: '0.0100',
    })
    if (state !== 'sending') {
      await markStillBatchSent(
        db,
        created.id,
        options.named === false ? '' : `batches/${created.id}`,
      )
      if (options.named === false) {
        await db
          .update(stillBatches)
          .set({ batchName: null })
          .where(eq(stillBatches.id, created.id))
      }
    }
    if (state === 'done' || state === 'failed') {
      await setStillBatchState(db, created.id, state)
    }
    const patch: { createdAt?: Date; settledAt?: Date } = {}
    if (options.ageMs !== undefined) patch.createdAt = new Date(Date.now() - options.ageMs)
    if (options.settledAgoMs !== undefined) {
      patch.settledAt = new Date(Date.now() - options.settledAgoMs)
    }
    if (Object.keys(patch).length > 0) {
      await db.update(stillBatches).set(patch).where(eq(stillBatches.id, created.id))
    }
    return created.id
  }

  async function tick() {
    // A fresh engine each time: it replays step bodies it has seen.
    return new InngestTestEngine({ function: stillBatchChecker }).execute({
      events: [{ name: 'inngest/scheduled.timer', data: {} }],
    })
  }

  function signalsFor(ctx: { step: { sendEvent: unknown } }, id: string) {
    return (ctx.step.sendEvent as { mock: { calls: [string, unknown[]][] } }).mock.calls.filter(
      ([name]) => name === `signal-${id}`,
    )
  }

  async function stateOf(id: string) {
    return (await getStillBatch(db, id))?.state
  }

  async function ledgerRows(): Promise<number> {
    return (await db.select().from(costLedger).where(eq(costLedger.projectId, projectId))).length
  }

  it('runs every five minutes', () => {
    expect(STILL_BATCH_CRON).toBe('*/5 * * * *')
  })

  it('records a succeeded job as done and tells the waiting run, tick after tick until collected', async () => {
    await startFetching()
    const id = await row('sent')
    batchApi.status.mockImplementation(async (name: string) =>
      name === `batches/${id}`
        ? { state: 'succeeded', outputFile: 'files/out' }
        : { state: 'running', outputFile: null },
    )

    const first = await tick()
    expect(await stateOf(id)).toBe('done')
    expect(signalsFor(first.ctx, id)).toHaveLength(1)
    const event = signalsFor(first.ctx, id)[0]![1] as { name: string; data: unknown }[]
    expect(event[0]).toMatchObject({
      name: 'visuals/still-batch.settled',
      data: { projectId, batchId: id },
    })

    // Still uncollected: the signal goes again, in case it came before the wait.
    const second = await tick()
    expect(signalsFor(second.ctx, id)).toHaveLength(1)

    await markStillBatchCollected(db, id)
    const third = await tick()
    expect(signalsFor(third.ctx, id)).toHaveLength(0)
  })

  it.each([
    ['failed', 'failed'],
    ['expired', 'expired'],
    ['cancelled', 'cancelled'],
  ] as const)('records a %s job as %s', async (reported, expected) => {
    await startFetching()
    const id = await row('sent')
    batchApi.status.mockImplementation(async (name: string) =>
      name === `batches/${id}`
        ? { state: reported, outputFile: null }
        : { state: 'running', outputFile: null },
    )
    const { ctx } = await tick()
    expect(await stateOf(id)).toBe(expected)
    expect(signalsFor(ctx, id)).toHaveLength(1)
    expect((await getStillBatch(db, id))?.settledAt).not.toBeNull()
  })

  it('leaves a job that is still running alone and signals nothing', async () => {
    await startFetching()
    const id = await row('sent')
    const { ctx } = await tick()
    expect(await stateOf(id)).toBe('sent')
    expect(signalsFor(ctx, id)).toHaveLength(0)
  })

  it('sends nothing for a project that is not fetching', async () => {
    const id = await row('sent')
    batchApi.status.mockImplementation(async (name: string) =>
      name === `batches/${id}`
        ? { state: 'succeeded', outputFile: 'files/out' }
        : { state: 'running', outputFile: null },
    )
    const { ctx } = await tick()
    expect(await stateOf(id)).toBe('done')
    expect(signalsFor(ctx, id)).toHaveLength(0)
  })

  it('abandons a settled row nobody is collecting after 48 hours, and releases its reservation', async () => {
    const id = await row('done', { ledger: true, settledAgoMs: 49 * HOUR })
    expect(await ledgerRows()).toBe(1)
    const { ctx } = await tick()
    expect(await stateOf(id)).toBe('abandoned')
    expect(await ledgerRows()).toBe(0)
    expect(signalsFor(ctx, id)).toHaveLength(0)
  })

  it('keeps a settled row younger than 48 hours, and one with a live run', async () => {
    const young = await row('done', { ledger: true, settledAgoMs: 47 * HOUR })
    const { ctx } = await tick()
    expect(await stateOf(young)).toBe('done')
    expect(await ledgerRows()).toBe(1)
    expect(signalsFor(ctx, young)).toHaveLength(0)

    // Old, but a run is alive on the project (it is not fetching by the board's rule).
    await db.delete(stillBatches).where(eq(stillBatches.projectId, projectId))
    await startFetching()
    await setVisualsPhase(db, projectId, 'board')
    const old = await row('done', { settledAgoMs: 49 * HOUR })
    await tick()
    expect(await stateOf(old)).toBe('done')
  })

  describe('a stale sending row', () => {
    it('is recorded as sent when Google holds the job, then treated like any sent row', async () => {
      await startFetching()
      const id = await row('sending', { ledger: true })
      batchApi.find.mockImplementation(async (name: string) =>
        name === id ? { batchName: `batches/${id}` } : null,
      )
      batchApi.status.mockImplementation(async (name: string) =>
        name === `batches/${id}`
          ? { state: 'succeeded', outputFile: 'files/out' }
          : { state: 'running', outputFile: null },
      )
      const { ctx } = await tick()
      const found = await getStillBatch(db, id)
      expect(found?.batchName).toBe(`batches/${id}`)
      expect(found?.state).toBe('done')
      expect(signalsFor(ctx, id)).toHaveLength(1)
      expect(await ledgerRows()).toBe(1)
    })

    it('is abandoned and its reservation released when Google has none and it is over an hour old', async () => {
      const id = await row('sending', { ledger: true, ageMs: 2 * HOUR })
      await tick()
      expect(batchApi.find).toHaveBeenCalledWith(id, expect.anything())
      expect(await stateOf(id)).toBe('abandoned')
      expect(await ledgerRows()).toBe(0)
      expect(batchApi.status).not.toHaveBeenCalledWith(null, expect.anything())
    })

    it('is left alone when Google has none and it is younger than an hour', async () => {
      const id = await row('sending', { ledger: true, ageMs: 10 * 60 * 1000 })
      await tick()
      expect(await stateOf(id)).toBe('sending')
      expect(await ledgerRows()).toBe(1)
    })
  })

  it('never asks for the status of a row with no batch name', async () => {
    await startFetching()
    const id = await row('sent', { named: false })
    const { ctx } = await tick()
    expect(await stateOf(id)).toBe('sent')
    expect(signalsFor(ctx, id)).toHaveLength(0)
    for (const [name] of batchApi.status.mock.calls) expect(name).toBeTruthy()
  })

  it('checks at most 50 rows a tick, oldest first', async () => {
    const ids: string[] = []
    for (let at = 0; at < 52; at += 1) {
      ids.push(await row('sent', { ageMs: (100 - at) * 1000 }))
    }
    await tick()
    const asked = batchApi.status.mock.calls.map(([name]) => String(name))
    expect(asked.length).toBeLessThanOrEqual(50)
    const mine = ids.filter((id) => asked.includes(`batches/${id}`))
    // Whatever was cut, it was the newest of mine.
    expect(mine).toEqual(ids.slice(0, mine.length))
    expect(asked.indexOf(`batches/${ids[0]}`)).toBeLessThan(asked.indexOf(`batches/${mine.at(-1)}`))
  })

  it('does nothing in mock mode', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await startFetching()
    const id = await row('sent')
    const { result } = await tick()
    expect(result).toMatchObject({ outcome: 'idle' })
    expect(batchApi.status).not.toHaveBeenCalled()
    expect(await stateOf(id)).toBe('sent')
  })
})
