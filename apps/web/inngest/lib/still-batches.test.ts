// @vitest-environment node

import { listLedger } from '@boom-busters/cost'
import type * as Cost from '@boom-busters/cost'
import {
  cases,
  channelBibles,
  channels,
  costLedger,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteCase,
  deleteProject,
  getShotSlot,
  getStillBatch,
  listShotSlots,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  setStillBatchState,
  setSlotRoute,
  shotBriefHash,
  updateSlotBrief,
} from '@boom-busters/db'
import { imageGenPrice, stillBatchPrice, GEMINI_BATCH_PRICE_FACTOR } from '@boom-busters/providers'
import type * as Providers from '@boom-busters/providers'
import {
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SETTINGS,
  EMPTY_BIBLE,
  ValidationError,
} from '@boom-busters/schemas'
import type { ShotBrief, StillRoute } from '@boom-busters/schemas'
import { StillBatchGoneError, StillBatchRejectedError } from '@boom-busters/providers'
import type * as Db from '@boom-busters/db'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { stillCatalogue } from '@/lib/model-catalogue'
import type * as VisualAssets from '@/lib/visual-assets'
import { rowAnswers } from './slot-steps'
import {
  collectStillBatch,
  planStillBatches,
  sendStillBatch,
  STILL_BATCH_SIZE,
} from './still-batches'
import type { OwedSlot } from './still-batches'

const describeDb = requireTestDatabase() ? describe : describe.skip

// The mock batch API, with every call a spy that runs the real mock unless a
// test says otherwise.
const batchApi = vi.hoisted(() => ({
  submit: vi.fn(),
  status: vi.fn(),
  cancel: vi.fn(),
  outcomes: vi.fn(),
  find: vi.fn(),
}))
vi.mock('@boom-busters/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof Providers>()
  return {
    ...actual,
    mockStillBatch: {
      submit: (...args: unknown[]) => batchApi.submit(...args),
      status: (...args: unknown[]) => batchApi.status(...args),
      cancel: (...args: unknown[]) => batchApi.cancel(...args),
      outcomes: (...args: unknown[]) => batchApi.outcomes(...args),
      findByDisplayName: (...args: unknown[]) => batchApi.find(...args),
    },
  }
})

// The month's ceiling this file sends under. The real one is the shared workspace's, and
// the month's spend is every project's on the shared test database, so another file
// running beside this one (a voice run, a still run) can use it up and turn a send here
// into a gate. A test lowers it to meet the gate on purpose; every other workspace read
// is the real one.
const HEADROOM_USD = 1_000_000
const budget = vi.hoisted(() => ({ ceiling: 1_000_000 as number }))
const recording = vi.hoisted(() => ({ failures: 0 }))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const actual = await importOriginal<typeof Db>()
  return {
    ...actual,
    markStillBatchSent: async (...args: Parameters<typeof actual.markStillBatchSent>) => {
      if (recording.failures > 0) {
        recording.failures -= 1
        throw new Error('connection dropped')
      }
      return actual.markStillBatchSent(...args)
    },
    getWorkspace: async (...args: Parameters<typeof actual.getWorkspace>) => {
      const workspace = await actual.getWorkspace(...args)
      return {
        ...workspace,
        settings: {
          ...workspace.settings,
          budgets: { monthlyCeilingUsd: budget.ceiling },
        },
      }
    },
  }
})

// A slot that cannot be prepared, by its prompt, and every call's options. Everything else
// is the real code.
const assets = vi.hoisted(() => ({
  failPrepare: new Set<string>(),
  failLine: new Set<string>(),
  prepareOptions: [] as unknown[],
}))
vi.mock('@/lib/visual-assets', async (importOriginal) => {
  const actual = await importOriginal<typeof VisualAssets>()
  return {
    ...actual,
    prepareStill: async (...args: Parameters<typeof actual.prepareStill>) => {
      assets.prepareOptions.push(args[2])
      if (assets.failPrepare.has(args[0].prompt)) {
        throw new ValidationError('a reference is over its limit')
      }
      return actual.prepareStill(...args)
    },
    stillBatchLine: (...args: Parameters<typeof actual.stillBatchLine>) => {
      if (assets.failLine.has(args[1])) throw new ValidationError('the line cannot be built')
      return actual.stillBatchLine(...args)
    },
  }
})

// A settle that can be made to fail once, to prove the row and its money move together.
const settleFault = vi.hoisted(() => ({ failures: 0 }))
vi.mock('@boom-busters/cost', async (importOriginal) => {
  const actual = await importOriginal<typeof Cost>()
  return {
    ...actual,
    settle: async (...args: Parameters<typeof actual.settle>) => {
      if (settleFault.failures > 0) {
        settleFault.failures -= 1
        throw new Error('connection dropped')
      }
      return actual.settle(...args)
    },
  }
})

const FLASH = 'gemini-3.1-flash-image'
const PRO = 'gemini-3-pro-image'

function stillBrief(label: string): ShotBrief {
  return {
    type: 'still',
    coversText: 'A sentence.',
    description: 'A scene.',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: `Scene ${label}`,
  }
}

const stockBrief: ShotBrief = {
  type: 'stock',
  coversText: 'A sentence.',
  description: 'A scene.',
  motion: { kind: 'static' },
  transition: 'cut',
  query: 'harbour at dusk',
  rejectionCriteria: [],
}

describeDb('still batches', () => {
  let channelId = ''
  let caseId = ''
  let projectId = ''
  let chapterId = ''
  let runCounter = 0

  beforeAll(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    const channel = await createChannel(db, {
      name: 'Still batch tests',
      handle: null,
      slug: `still-batch-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    channelId = channel.id
    const kase = await createCase(db, { channelId, title: 'T', category: 'collapse' })
    caseId = kase.id
    const project = await createProjectFromCase(db, { caseId, title: 'T' })
    projectId = project.id
    const script = await createScriptVersion(db, projectId)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'One',
      contentMd: 'A paragraph.',
      estRuntimeSec: 30,
    })
    chapterId = chapter.id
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
    vi.stubEnv('MOCK_PROVIDERS', '1')
    budget.ceiling = HEADROOM_USD
    recording.failures = 0
    settleFault.failures = 0
    assets.failPrepare.clear()
    assets.failLine.clear()
    assets.prepareOptions = []
    batchApi.find.mockReset().mockResolvedValue(null)
    const real = await vi.importActual<typeof Providers>('@boom-busters/providers')
    batchApi.submit
      .mockReset()
      .mockImplementation((...a) =>
        (real.mockStillBatch.submit as never as (...x: unknown[]) => unknown)(...a),
      )
    batchApi.status
      .mockReset()
      .mockImplementation((...a) =>
        (real.mockStillBatch.status as never as (...x: unknown[]) => unknown)(...a),
      )
    batchApi.cancel
      .mockReset()
      .mockImplementation((...a) =>
        (real.mockStillBatch.cancel as never as (...x: unknown[]) => unknown)(...a),
      )
    batchApi.outcomes
      .mockReset()
      .mockImplementation((...a) =>
        (real.mockStillBatch.outcomes as never as (...x: unknown[]) => unknown)(...a),
      )
  })

  afterEach(async () => {
    await db.delete(costLedger).where(eq(costLedger.projectId, projectId))
    // Rows cascade from the project; this suite reuses one, so clear them by hand.
    const { stillBatches } = await import('@boom-busters/db')
    await db.delete(stillBatches).where(eq(stillBatches.projectId, projectId))
  })

  /** Replaces the board with these briefs and returns each slot as the runner holds it. */
  async function seedBoard(
    entries: { brief: ShotBrief; route?: StillRoute }[],
  ): Promise<OwedSlot[]> {
    await replaceShotList(
      db,
      projectId,
      entries.map((entry, index) => ({
        chapterId,
        index,
        type: entry.brief.type === 'still' ? ('still' as const) : ('stock' as const),
        brief: entry.brief,
        startMs: index * 4000,
        durationMs: 4000,
      })),
    )
    const slots = await listShotSlots(db, projectId)
    for (const [at, slot] of slots.entries()) {
      const route = entries[at]?.route
      if (route) await setSlotRoute(db, slot.id, route)
    }
    return owedBoard()
  }

  async function owedBoard(): Promise<OwedSlot[]> {
    return (await listShotSlots(db, projectId)).map((slot) => ({
      id: slot.id,
      brief: slot.brief,
      route: slot.route,
    }))
  }

  function nextRun(): string {
    runCounter += 1
    return `run-${runCounter}-${Math.random().toString(36).slice(2, 8)}`
  }

  async function googleProvider() {
    const catalogue = await stillCatalogue({
      routing: DEFAULT_SETTINGS.modelRouting,
      prices: DEFAULT_WORKSPACE_SETTINGS.modelPrices,
    })
    return catalogue.google
  }

  async function send(slots: readonly OwedSlot[], model = FLASH) {
    const outcome = await sendStillBatch({
      projectId,
      runId: nextRun(),
      n: 0,
      model,
      slots,
    })
    if (!outcome.ok || !('batchId' in outcome)) throw new Error('the send did not go through')
    return outcome.batchId
  }

  describe('planStillBatches', () => {
    it('puts 30 Google stills in batches of 25 and 5; a fal still and a stock slot are instant', async () => {
      const entries = Array.from({ length: 30 }, (_, at) => ({ brief: stillBrief(`g${at}`) }))
      const owed = await seedBoard([
        ...entries,
        { brief: stillBrief('fal'), route: { provider: 'fal', model: 'fal-ai/flux/dev' } },
        { brief: stockBrief },
      ])

      const plan = await planStillBatches(projectId, owed)

      expect(STILL_BATCH_SIZE).toBe(25)
      expect(plan.batches.map((batch) => batch.slotIds.length)).toEqual([25, 5])
      expect(plan.batches.every((batch) => batch.model === FLASH)).toBe(true)
      expect(plan.batches[0]?.slotIds).toEqual(owed.slice(0, 25).map((slot) => slot.id))
      expect(plan.batches[1]?.slotIds).toEqual(owed.slice(25, 30).map((slot) => slot.id))
      expect(plan.instant).toEqual([owed[30]!.id, owed[31]!.id])
      expect(plan.adopt).toEqual([])
    })

    it('groups two models apart, each in board order', async () => {
      const pro: StillRoute = { provider: 'google', model: PRO }
      const owed = await seedBoard([
        { brief: stillBrief('a') },
        { brief: stillBrief('b'), route: pro },
        { brief: stillBrief('c') },
        { brief: stillBrief('d'), route: pro },
      ])

      const plan = await planStillBatches(projectId, owed)

      expect(plan.batches).toEqual([
        { model: FLASH, slotIds: [owed[0]!.id, owed[2]!.id] },
        { model: PRO, slotIds: [owed[1]!.id, owed[3]!.id] },
      ])
      expect(plan.instant).toEqual([])
    })

    /** A batch Stop cancelled, with what Google says about it now. */
    async function stoppedBatch(
      slots: readonly OwedSlot[],
      status: { state: string; outputFile: string | null },
    ): Promise<string> {
      const batchId = await send(slots)
      await setStillBatchState(db, batchId, 'cancelled')
      batchApi.status.mockResolvedValue(status)
      return batchId
    }

    it('puts the stills of a stopped batch in new batches with the rest, and frees its reservation', async () => {
      const owed = await seedBoard(
        Array.from({ length: 30 }, (_, at) => ({ brief: stillBrief(`s${at}`) })),
      )
      const batchId = await stoppedBatch(owed.slice(0, 25), {
        state: 'cancelled',
        outputFile: null,
      })

      const plan = await planStillBatches(projectId, owed)

      expect(plan).toEqual({
        batches: [
          { model: FLASH, slotIds: owed.slice(0, 25).map((slot) => slot.id) },
          { model: FLASH, slotIds: owed.slice(25).map((slot) => slot.id) },
        ],
        instant: [],
        adopt: [],
      })
      expect((await getStillBatch(db, batchId))?.state).toBe('collected')
      expect(await listLedger(db, { projectId })).toHaveLength(0)

      // A retried plan step finds the row closed and plans the same.
      expect(await planStillBatches(projectId, owed)).toEqual(plan)
    })

    it('cancels a stopped job Google still runs before its stills join a new batch', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      await stoppedBatch(owed, { state: 'running', outputFile: null })

      const plan = await planStillBatches(projectId, owed)

      expect(batchApi.cancel).toHaveBeenCalledTimes(1)
      expect(plan.batches).toEqual([{ model: FLASH, slotIds: [owed[0]!.id] }])
      expect(plan.adopt).toEqual([])
    })

    it('plans nothing over a stopped job it cannot cancel, and leaves the row for the retry', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const batchId = await stoppedBatch(owed, { state: 'running', outputFile: null })
      batchApi.cancel.mockRejectedValue(new Error('google is down'))

      await expect(planStillBatches(projectId, owed)).rejects.toThrow('google is down')

      expect((await getStillBatch(db, batchId))?.state).toBe('cancelled')
      expect(await listLedger(db, { projectId })).toHaveLength(1)
    })

    it('puts the stills of a stopped job Google no longer knows in a new batch', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      await stoppedBatch(owed, { state: 'cancelled', outputFile: null })
      batchApi.status.mockRejectedValue(new StillBatchGoneError(404, 'not found'))

      const plan = await planStillBatches(projectId, owed)

      expect(plan.batches).toEqual([{ model: FLASH, slotIds: [owed[0]!.id] }])
      expect(plan.adopt).toEqual([])
    })

    it('adopts a stopped batch that finished before the cancel, so its paid images are kept', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const batchId = await stoppedBatch(owed, { state: 'succeeded', outputFile: 'files/done' })

      const plan = await planStillBatches(projectId, owed)

      expect(plan.batches).toEqual([])
      expect(plan.adopt).toEqual([{ batchId, slotIds: [owed[0]!.id] }])
      expect((await getStillBatch(db, batchId))?.state).toBe('cancelled')
    })

    it.each(['sent', 'expired', 'finish-now'] as const)(
      'still adopts a %s batch, without asking Google',
      async (state) => {
        const owed = await seedBoard([{ brief: stillBrief('a') }])
        const batchId = await send(owed)
        await setStillBatchState(db, batchId, state)
        batchApi.status.mockClear()

        const plan = await planStillBatches(projectId, owed)

        expect(plan.adopt).toEqual([{ batchId, slotIds: [owed[0]!.id] }])
        expect(plan.batches).toEqual([])
        expect(batchApi.status).not.toHaveBeenCalled()
      },
    )
  })

  describe('sendStillBatch', () => {
    it('writes a sent row and reserves the batch price; a second call with the same run sends nothing more', async () => {
      const owed = await seedBoard([
        { brief: stillBrief('a') },
        { brief: stillBrief('b') },
        { brief: stillBrief('c') },
      ])
      const input = { projectId, runId: nextRun(), n: 0, model: FLASH, slots: owed }

      const first = await sendStillBatch(input)
      if (!first.ok || !('batchId' in first)) throw new Error('expected a sent batch')
      const again = await sendStillBatch(input)

      expect(again).toEqual(first)
      expect(batchApi.submit).toHaveBeenCalledTimes(1)
      const row = await getStillBatch(db, first.batchId)
      expect(row?.state).toBe('sent')
      expect(row?.batchName).toMatch(/^mock-batches\//)
      expect(row?.items.map((item) => item.slotId)).toEqual(owed.map((slot) => slot.id))
      expect(row?.items[0]).toMatchObject({
        key: owed[0]!.id,
        briefHash: shotBriefHash(owed[0]!.brief, owed[0]!.route),
        route: { provider: 'google', model: FLASH },
      })
      const ledger = await listLedger(db, { projectId })
      expect(ledger).toHaveLength(1)
      const expected =
        imageGenPrice(await googleProvider(), 3, FLASH, '1K') * GEMINI_BATCH_PRICE_FACTOR
      expect(ledger[0]).toMatchObject({
        provider: 'google',
        operation: 'image.generate.batch',
        actualUsd: null,
        meta: { model: FLASH, batch: true, stills: 3 },
      })
      expect(ledger[0]!.estimatedUsd).toBeCloseTo(expected, 4)
      expect(row?.ledgerId).toBe(ledger[0]!.id)
    })

    it('returns the gate and leaves no row and no ledger entry when the cap is hit', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      budget.ceiling = 0

      const outcome = await sendStillBatch({
        projectId,
        runId: nextRun(),
        n: 0,
        model: FLASH,
        slots: owed,
      })

      expect(outcome.ok).toBe(false)
      expect('gate' in outcome && outcome.gate['gate']).toBe('budget')
      expect(batchApi.submit).not.toHaveBeenCalled()
      expect(await listLedger(db, { projectId })).toHaveLength(0)
      const { listProjectOpenStillBatches } = await import('@boom-busters/db')
      expect(await listProjectOpenStillBatches(db, projectId)).toHaveLength(0)
    })

    it('a rejected input file is "not sent": reservation released, row abandoned, slots handed back', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      batchApi.submit.mockRejectedValueOnce(new StillBatchRejectedError('Error on line 2: bad'))

      const outcome = await sendStillBatch({
        projectId,
        runId: nextRun(),
        n: 0,
        model: FLASH,
        slots: owed,
      })

      expect(outcome).toEqual({
        ok: false,
        rejected: expect.stringContaining('Error on line 2: bad'),
        slots: owed,
      })
      expect(await listLedger(db, { projectId })).toHaveLength(0)
      const { stillBatches } = await import('@boom-busters/db')
      const rows = await db.select().from(stillBatches).where(eq(stillBatches.projectId, projectId))
      expect(rows.map((row) => row.state)).toEqual(['abandoned'])
    })

    it('hands back a slot that cannot be prepared, sends the rest, and reserves only for those', async () => {
      const owed = await seedBoard([
        { brief: stillBrief('a') },
        { brief: stillBrief('b') },
        { brief: stillBrief('c') },
      ])
      assets.failPrepare.add('Scene b')
      assets.failLine.add(owed[2]!.id)
      const input = { projectId, runId: nextRun(), n: 0, model: FLASH, slots: owed }

      const first = await sendStillBatch(input)

      if (!first.ok || !('batchId' in first)) throw new Error('expected a sent batch')
      expect(first.instant).toEqual([owed[1], owed[2]])
      const row = await getStillBatch(db, first.batchId)
      expect(row?.items.map((item) => item.slotId)).toEqual([owed[0]!.id])
      expect(batchApi.submit).toHaveBeenCalledTimes(1)
      expect(batchApi.submit.mock.calls[0]![0].lines).toHaveLength(1)
      const ledger = await listLedger(db, { projectId })
      expect(ledger).toHaveLength(1)
      expect(ledger[0]!.estimatedUsd).toBeCloseTo(
        imageGenPrice(await googleProvider(), 1, FLASH, '1K') * GEMINI_BATCH_PRICE_FACTOR,
        4,
      )

      // The same send again finds its row, buys nothing and hands the same slots back.
      assets.failPrepare.clear()
      assets.failLine.clear()
      const again = await sendStillBatch(input)
      expect(again).toEqual(first)
      expect(batchApi.submit).toHaveBeenCalledTimes(1)
    })

    it('hands every slot back, with no row and no reservation, when none can be prepared', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      assets.failPrepare.add('Scene a').add('Scene b')

      const outcome = await sendStillBatch({
        projectId,
        runId: nextRun(),
        n: 0,
        model: FLASH,
        slots: owed,
      })

      expect(outcome).toEqual({
        ok: false,
        rejected: expect.stringContaining('over its limit'),
        slots: owed,
      })
      expect(batchApi.submit).not.toHaveBeenCalled()
      expect(await listLedger(db, { projectId })).toHaveLength(0)
      const { stillBatches } = await import('@boom-busters/db')
      expect(
        await db.select().from(stillBatches).where(eq(stillBatches.projectId, projectId)),
      ).toHaveLength(0)
    })

    it('a submit error leaves the row sending with the reservation held; the retry reuses it and submits again when Google has no job', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const input = { projectId, runId: nextRun(), n: 0, model: FLASH, slots: owed }
      batchApi.submit.mockRejectedValueOnce(new Error('HTTP 500'))

      await expect(sendStillBatch(input)).rejects.toThrow('HTTP 500')
      const { stillBatches } = await import('@boom-busters/db')
      const [held] = await db
        .select()
        .from(stillBatches)
        .where(eq(stillBatches.projectId, projectId))
      expect(held?.state).toBe('sending')
      expect(await listLedger(db, { projectId })).toHaveLength(1)

      const retry = await sendStillBatch(input)
      expect(retry).toEqual({ ok: true, batchId: held!.id })
      expect(batchApi.find).toHaveBeenCalledWith(held!.id, expect.anything())
      expect(batchApi.submit).toHaveBeenCalledTimes(2)
      expect(batchApi.submit.mock.calls[1]![0]).toMatchObject({ displayName: held!.id })
      expect((await getStillBatch(db, held!.id))?.state).toBe('sent')
      expect(await listLedger(db, { projectId })).toHaveLength(1)
    })

    it('a failure recording a job Google accepted never releases or fails the row; the retry does not buy again', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const input = { projectId, runId: nextRun(), n: 0, model: FLASH, slots: owed }
      recording.failures = 1

      const sent = await sendStillBatch(input)

      if (!sent.ok || !('batchId' in sent)) throw new Error('expected the send to recover')
      expect(batchApi.submit).toHaveBeenCalledTimes(1)
      expect((await getStillBatch(db, sent.batchId))?.state).toBe('sent')
      expect(await listLedger(db, { projectId })).toHaveLength(1)
    })

    it('when recording keeps failing the row stays sending, held, and a retry finds the job by name', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const input = { projectId, runId: nextRun(), n: 0, model: FLASH, slots: owed }
      recording.failures = 3

      await expect(sendStillBatch(input)).rejects.toThrow('connection dropped')
      const { stillBatches } = await import('@boom-busters/db')
      const [held] = await db
        .select()
        .from(stillBatches)
        .where(eq(stillBatches.projectId, projectId))
      expect(held?.state).toBe('sending')
      expect(await listLedger(db, { projectId })).toHaveLength(1)

      batchApi.find.mockResolvedValue({ batchName: 'batches/found' })
      const retry = await sendStillBatch(input)

      expect(retry).toEqual({ ok: true, batchId: held!.id })
      expect(batchApi.submit).toHaveBeenCalledTimes(1)
      const row = await getStillBatch(db, held!.id)
      expect(row).toMatchObject({ state: 'sent', batchName: 'batches/found' })
    })
  })

  describe('collectStillBatch', () => {
    it('stores an image, a refusal and leaves an error and a dropped line as leftovers; settles one image', async () => {
      const owed = await seedBoard([
        { brief: stillBrief('ok') },
        { brief: stillBrief('refused [mock-batch:refuse]') },
        { brief: stillBrief('errored [mock-batch:error]') },
        { brief: stillBrief('dropped [mock-batch:drop]') },
      ])
      const batchId = await send(owed)

      const outcome = await collectStillBatch(batchId)

      expect(outcome.resolved).toBe(1)
      expect(outcome.refused).toBe(1)
      expect(outcome.leftovers).toEqual([
        { id: owed[2]!.id, brief: owed[2]!.brief, route: null },
        { id: owed[3]!.id, brief: owed[3]!.brief, route: null },
      ])
      const resolved = await getShotSlot(db, owed[0]!.id)
      expect(resolved?.status).toBe('resolved')
      expect(rowAnswers(resolved, owed[0]!)).toBe(true)
      expect(resolved?.candidates).toHaveLength(1)
      const refused = await getShotSlot(db, owed[1]!.id)
      expect(refused?.status).toBe('placeholder')
      expect(refused?.refusal).toMatchObject({ reason: expect.stringContaining('refused') })
      expect((await getShotSlot(db, owed[2]!.id))?.status).toBe('unresolved')
      expect((await getShotSlot(db, owed[3]!.id))?.status).toBe('unresolved')

      const ledger = await listLedger(db, { projectId })
      expect(ledger).toHaveLength(1)
      expect(ledger[0]!.actualUsd).toBeCloseTo(
        stillBatchPrice(await googleProvider(), 1, FLASH)!,
        4,
      )
      expect((await getStillBatch(db, batchId))?.state).toBe('collected')

      // A second call touches nothing.
      batchApi.outcomes.mockClear()
      expect(await collectStillBatch(batchId)).toEqual({ resolved: 0, refused: 0, leftovers: [] })
      expect(batchApi.outcomes).not.toHaveBeenCalled()
      expect((await listLedger(db, { projectId }))[0]!.actualUsd).toBeCloseTo(
        ledger[0]!.actualUsd!,
        4,
      )
    })

    it('an expired job: every slot is a leftover and the reservation is released', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      const batchId = await send(owed)
      await setStillBatchState(db, batchId, 'expired')
      batchApi.status.mockResolvedValue({ state: 'expired', outputFile: null })

      const outcome = await collectStillBatch(batchId)

      expect(outcome.resolved).toBe(0)
      expect(outcome.leftovers.map((slot) => slot.id)).toEqual(owed.map((slot) => slot.id))
      expect(await listLedger(db, { projectId })).toHaveLength(0)
      expect((await getStillBatch(db, batchId))?.state).toBe('collected')
    })

    it('a row still sent whose job is running is cancelled and treated as expired', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const batchId = await send(owed)
      batchApi.status.mockResolvedValue({ state: 'running', outputFile: null })

      const outcome = await collectStillBatch(batchId)

      expect(batchApi.cancel).toHaveBeenCalledTimes(1)
      expect(outcome.leftovers.map((slot) => slot.id)).toEqual([owed[0]!.id])
      expect(await listLedger(db, { projectId })).toHaveLength(0)
    })

    it('an output file that cannot be downloaded (404) is an expired job', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      const batchId = await send(owed)
      batchApi.outcomes.mockImplementation(() =>
        // eslint-disable-next-line require-yield
        (async function* () {
          throw new ValidationError('google refused the request (404): gone')
        })(),
      )

      const outcome = await collectStillBatch(batchId)

      expect(outcome.resolved).toBe(0)
      expect(outcome.leftovers.map((slot) => slot.id)).toEqual(owed.map((slot) => slot.id))
      expect(await listLedger(db, { projectId })).toHaveLength(0)
    })

    it('a job Google no longer knows (404 or 403) draws every slot again and settles the whole reservation, unreconciled', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      const batchId = await send(owed)
      const reserved = Number((await getStillBatch(db, batchId))?.reservedUsd)
      batchApi.status.mockRejectedValue(new StillBatchGoneError(404, 'not found'))

      const outcome = await collectStillBatch(batchId)

      expect(outcome.resolved).toBe(0)
      expect(outcome.leftovers.map((slot) => slot.id)).toEqual(owed.map((slot) => slot.id))
      expect(batchApi.outcomes).not.toHaveBeenCalled()
      const [entry] = await listLedger(db, { projectId })
      expect(entry!.actualUsd).toBeCloseTo(reserved, 4)
      expect(entry!.meta).toMatchObject({ unreconciled: true })
      expect((await getStillBatch(db, batchId))?.state).toBe('collected')
    })

    it('any other status failure throws, so the step retries, and changes nothing', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const batchId = await send(owed)
      batchApi.status.mockRejectedValue(new Error('google: 500'))

      await expect(collectStillBatch(batchId)).rejects.toThrow('google: 500')

      expect((await getStillBatch(db, batchId))?.state).toBe('sent')
      expect((await listLedger(db, { projectId }))[0]!.actualUsd).toBeNull()
    })

    it('a Finish now row whose job still runs is cancelled again; if that cancel throws nothing is drawn or released', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }, { brief: stillBrief('b') }])
      const batchId = await send(owed)
      await setStillBatchState(db, batchId, 'finish-now')
      batchApi.status.mockResolvedValue({ state: 'running', outputFile: null })
      batchApi.cancel.mockRejectedValue(new Error('google: 503'))

      await expect(collectStillBatch(batchId)).rejects.toThrow('google: 503')

      expect(batchApi.cancel).toHaveBeenCalledTimes(1)
      expect(batchApi.outcomes).not.toHaveBeenCalled()
      expect((await getStillBatch(db, batchId))?.state).toBe('finish-now')
      const ledger = await listLedger(db, { projectId })
      expect(ledger).toHaveLength(1)
      expect(ledger[0]!.actualUsd).toBeNull()

      // Once the cancel lands the slots come back for an instant draw and the hold goes.
      batchApi.cancel.mockResolvedValue(undefined)
      const outcome = await collectStillBatch(batchId)
      expect(outcome.leftovers.map((slot) => slot.id)).toEqual(owed.map((slot) => slot.id))
      expect(await listLedger(db, { projectId })).toHaveLength(0)
      expect((await getStillBatch(db, batchId))?.state).toBe('collected')
    })

    it('settles and marks the row collected together: a settle that fails leaves it open, and the retry settles once', async () => {
      const owed = await seedBoard([{ brief: stillBrief('a') }])
      const batchId = await send(owed)
      settleFault.failures = 1

      await expect(collectStillBatch(batchId)).rejects.toThrow('connection dropped')

      expect((await getStillBatch(db, batchId))?.state).not.toBe('collected')
      expect((await listLedger(db, { projectId }))[0]!.actualUsd).toBeNull()

      const outcome = await collectStillBatch(batchId)
      expect(outcome.resolved).toBe(1)
      const ledger = await listLedger(db, { projectId })
      expect(ledger).toHaveLength(1)
      expect(ledger[0]!.actualUsd).toBeCloseTo(
        stillBatchPrice(await googleProvider(), 1, FLASH)!,
        4,
      )
      expect((await getStillBatch(db, batchId))?.state).toBe('collected')
    })

    it('names a returned image without loading its reference photographs, and one that cannot be named is a leftover', async () => {
      const owed = await seedBoard([
        { brief: stillBrief('a') },
        { brief: stillBrief('b') },
        { brief: stillBrief('c') },
      ])
      const batchId = await send(owed)
      assets.prepareOptions = []
      assets.failPrepare.add('Scene b')

      const outcome = await collectStillBatch(batchId)

      expect(outcome.resolved).toBe(2)
      expect(outcome.leftovers.map((slot) => slot.id)).toEqual([owed[1]!.id])
      expect(assets.prepareOptions).toHaveLength(3)
      for (const options of assets.prepareOptions) {
        expect(options).toMatchObject({ namesOnly: true })
      }
      // Google returned all three, so all three are paid for.
      const [entry] = await listLedger(db, { projectId })
      expect(entry!.meta).toMatchObject({ images: 3 })
    })

    it('a slot whose brief changed after the send gets nothing from the batch, and is not a leftover', async () => {
      const owed = await seedBoard([
        { brief: stillBrief('a') },
        { brief: stillBrief('b') },
        { brief: stillBrief('c') },
      ])
      const batchId = await send(owed)
      const edited = stillBrief('a, edited') as Extract<ShotBrief, { type: 'still' }>
      await updateSlotBrief(db, owed[0]!.id, edited)

      // Resuming: the edited slot is owed again, the other two are covered by the open row.
      const plan = await planStillBatches(projectId, await owedBoard())
      expect(plan.adopt).toEqual([{ batchId, slotIds: [owed[1]!.id, owed[2]!.id] }])
      expect(plan.batches).toEqual([{ model: FLASH, slotIds: [owed[0]!.id] }])

      const outcome = await collectStillBatch(batchId)

      expect(outcome.resolved).toBe(2)
      expect(outcome.leftovers).toEqual([])
      const stale = await getShotSlot(db, owed[0]!.id)
      expect(stale?.brief).toMatchObject({ prompt: 'Scene a, edited' })
      expect(stale?.status).toBe('unresolved')
      expect(stale?.candidates).toEqual([])
      expect((await getShotSlot(db, owed[1]!.id))?.status).toBe('resolved')
    })
  })
})
