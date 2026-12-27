// @vitest-environment node

import {
  approveTalkingPointSet,
  chapters,
  FIXTURE_PROJECT_ID,
  getProject,
  insertShort,
  insertTalkingPointSet,
  listProjectNotices,
  listShorts,
  notices,
  requireTestDatabase,
  scripts,
  seed,
  setProjectStage,
  shortForPoint,
  shorts,
  talkingPointSets,
  timelines,
  truncateRunMirror,
  updateWorkspace,
} from '@boom-busters/db'
import { truncateLedger } from '@boom-busters/cost'
import { mockPointScript, mockTalkingPoints } from '@boom-busters/providers'
import type * as Providers from '@boom-busters/providers'
import { BudgetExceededError, noticesFor, PointScriptRecordSchema } from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { POINT_CHAPTER_ID } from '@boom-busters/timeline'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Tts from '@/lib/tts'
import { db } from '@/lib/db'
import { recordSkip } from '@/lib/notices'
import { inngest } from '../client'
import { savePointProgress } from '../lib/point-build'
import { forgetRunRows } from '../middleware/run-mirror'
import { pointScriptRunner, settleScripts } from './point-script-runner'

/**
 * The point-script-runner against the real database, in mock-provider mode:
 * one approved talking point gets its script written and read cold, nothing is
 * voiced, and the run that finishes the set is the one that parks the stage
 * for the owner to read.
 */

vi.mock('@/lib/storage', () => ({
  storageConfigured: () => false,
  putObject: vi.fn(),
  stillKey: vi.fn(),
  stockKey: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))
const spies = vi.hoisted(() => ({
  mockPointScript: vi.fn(),
  mockColdRead: vi.fn(),
  synthesise: vi.fn(),
}))
vi.mock('@boom-busters/providers', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof Providers
  spies.mockPointScript.mockImplementation(actual.mockPointScript)
  spies.mockColdRead.mockImplementation(actual.mockColdRead)
  return { ...actual, mockPointScript: spies.mockPointScript, mockColdRead: spies.mockColdRead }
})
vi.mock('@/lib/tts', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof Tts
  return { ...actual, synthesise: spies.synthesise }
})
const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const CHAPTER_IDS = [
  '01HQ0000000000000000000CH1',
  '01HQ0000000000000000000CH2',
  '01HQ0000000000000000000CH3',
]
const POINT_IDS = [1, 2, 3].map((n) => `01HQ0000000000000000000P0${n}`)
const CHAPTER_MD =
  'By June, the auditors could not find the money.\n\nEY refused to sign the accounts.'

async function storeApprovedSet(format?: 'study'): Promise<TalkingPoint[]> {
  const drafts = mockTalkingPoints(
    [0, 1, 2].map((index) => ({ index, title: `Chapter ${index + 1}`, contentMd: CHAPTER_MD })),
  )
  const points: TalkingPoint[] = POINT_IDS.map((id, i) => ({
    ...drafts[i]!,
    ...(format ? { format } : {}),
    id,
    sourceChapters: [i],
    bridgeChapters: [(i + 1) % 3],
    order: i + 1,
  }))
  const set = await insertTalkingPointSet(db, {
    projectId: FIXTURE_PROJECT_ID,
    scriptVersion: 1,
    points,
    note: null,
  })
  await approveTalkingPointSet(db, FIXTURE_PROJECT_ID, set.version)
  return points
}

/** A point already written, as an earlier run left it. */
async function storeScript(point: TalkingPoint, extra: { drafting?: true } = {}) {
  await savePointProgress({
    projectId: FIXTURE_PROJECT_ID,
    pointId: point.id,
    script: PointScriptRecordSchema.parse({
      ...mockPointScript(point),
      scriptVersion: 1,
      pointId: point.id,
      ...extra,
    }),
  })
}

const storedScript = async (pointId: string) =>
  PointScriptRecordSchema.parse((await shortForPoint(db, FIXTURE_PROJECT_ID, pointId))!.pointScript)

const stage = () => getProject(db, FIXTURE_PROJECT_ID)
const PARKED = { stage: 'shorts', stageStatus: 'awaiting_review', shortsPhase: 'scripts' }
const WRITING = { stage: 'shorts', stageStatus: 'running', shortsPhase: 'scripts' }

const event = (pointId: string): [{ name: string; data: Record<string, unknown> }] => [
  { name: 'shorts/point.script.requested', data: { projectId: FIXTURE_PROJECT_ID, pointId } },
]
/** A fresh engine each time: two runs never share memoised steps. */
const runPoint = (pointId: string) =>
  new InngestTestEngine({ function: pointScriptRunner }).execute({ events: event(pointId) })

const skipNotices = async (pointId: string) =>
  noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'short', pointId)

describeDb('point-script-runner', () => {
  let send: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '1')
    send = vi
      .spyOn(inngest as unknown as { _send: () => unknown }, '_send')
      .mockResolvedValue({ ids: [] }) as unknown as typeof send
    await seed(db)
    await truncateRunMirror(db)
    await truncateLedger(db)
    forgetRunRows()
    await db.delete(notices)
    await db.delete(shorts)
    await db.delete(timelines)
    await db.delete(talkingPointSets)
    await db.delete(scripts)
    await updateWorkspace(db, { budgets: { monthlyCeilingUsd: 100, approvedOverage: null } })
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'shorts',
      stageStatus: 'running',
      shortsPhase: 'scripts',
    })
    const [script] = await db
      .insert(scripts)
      .values({ projectId: FIXTURE_PROJECT_ID, version: 1 })
      .returning({ id: scripts.id })
    await db.insert(chapters).values(
      CHAPTER_IDS.map((id, index) => ({
        id,
        scriptId: script!.id,
        index,
        title: `Chapter ${index + 1}`,
        contentMd: CHAPTER_MD,
      })),
    )
  })

  it(
    'writes a script, reads it cold, saves a draft and buys no voice',
    { timeout: 180_000 },
    async () => {
      await storeApprovedSet('study')

      const { result, ctx } = await runPoint(POINT_IDS[0]!)

      expect(result).toMatchObject({ outcome: 'written', stageReady: false })
      const ids = vi
        .mocked((ctx as unknown as { step: { run: (id: string) => unknown } }).step.run)
        .mock.calls.map(([id]) => id)
      expect(ids).toEqual(['load-point', 'write-script', 'cold-read', 'script-ready'])
      const row = await shortForPoint(db, FIXTURE_PROJECT_ID, POINT_IDS[0]!)
      expect(row!.sourceTimeline).toBeNull()
      expect(row!.pointVoice).toBeNull()
      const script = await storedScript(POINT_IDS[0]!)
      expect(script.coldRead).toEqual({ state: 'clear', open: [] })
      expect(script.drafting).toBeUndefined()
      expect(spies.synthesise).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
      // The other two points are still being written.
      expect(await stage()).toMatchObject(WRITING)
    },
  )

  it(
    'parks the stage once every point has a script or an assembled Short',
    { timeout: 180_000 },
    async () => {
      const points = await storeApprovedSet()
      await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'Already built',
        segmentRef: { chapterId: POINT_CHAPTER_ID, fromParagraph: 0, toParagraph: 4 },
        kind: 'point',
        pointId: points[0]!.id,
        // A stored master is what makes it assembled; nothing here reads it.
        sourceTimeline: { version: 1 },
      })
      await storeScript(points[1]!)

      const { result } = await runPoint(POINT_IDS[2]!)

      expect(result).toMatchObject({ outcome: 'written', stageReady: true })
      expect(await stage()).toMatchObject(PARKED)
    },
  )

  it(
    'settles the stage once when the last two runs finish together',
    { timeout: 180_000 },
    async () => {
      const points = await storeApprovedSet('study')
      await storeScript(points[0]!)

      const results = await Promise.all([runPoint(POINT_IDS[1]!), runPoint(POINT_IDS[2]!)])

      const ready = results.map((r) => (r.result as { stageReady: boolean }).stageReady)
      expect(ready.filter(Boolean)).toHaveLength(1)
      expect(await stage()).toMatchObject(PARKED)
    },
  )

  it('lets only one of two settles win', async () => {
    for (const point of await storeApprovedSet()) await storeScript(point)

    const won = await Promise.all([
      settleScripts(FIXTURE_PROJECT_ID),
      settleScripts(FIXTURE_PROJECT_ID),
    ])

    expect(won.filter(Boolean)).toHaveLength(1)
    expect(await stage()).toMatchObject(PARKED)
  })

  it('waits for a script whose cold read is still out', async () => {
    const [first, second, third] = await storeApprovedSet('study')
    await storeScript(first!)
    await storeScript(second!)
    await storeScript(third!, { drafting: true })

    expect(await settleScripts(FIXTURE_PROJECT_ID)).toBe(false)
    expect(await stage()).toMatchObject(WRITING)
  })

  it.each([
    ['review', 'running'],
    ['points', 'running'],
    ['scripts', 'failed'],
    ['scripts', 'awaiting_review'],
  ] as const)('leaves a stage at %s, %s alone', async (shortsPhase, stageStatus) => {
    for (const point of await storeApprovedSet()) await storeScript(point)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { shortsPhase, stageStatus })

    expect(await settleScripts(FIXTURE_PROJECT_ID)).toBe(false)
    expect(await stage()).toMatchObject({ shortsPhase, stageStatus })
  })

  it(
    'records why a script could not be written, and does not hold up the others',
    { timeout: 180_000 },
    async () => {
      const points = await storeApprovedSet()
      await storeScript(points[0]!)
      await storeScript(points[1]!)
      await db.delete(scripts)

      const { result } = await runPoint(POINT_IDS[2]!)

      expect(result).toMatchObject({ outcome: 'skipped' })
      expect(await skipNotices(POINT_IDS[2]!)).toEqual([
        expect.objectContaining({ kind: 'skipped', message: expect.stringContaining('no script') }),
      ])
      expect(await stage()).toMatchObject(PARKED)
    },
  )

  it.each([
    ['finishes a script', false],
    ['cannot write one', true],
  ])(
    'leaves the notices alone when it %s after the set was approved',
    { timeout: 180_000 },
    async (_, unwritable) => {
      await storeApprovedSet()
      if (unwritable) await db.delete(scripts)
      // A budget stop left this run in flight, and the owner approved without it.
      await setProjectStage(db, FIXTURE_PROJECT_ID, {
        stageStatus: 'running',
        shortsPhase: 'review',
      })
      await recordSkip(
        { projectId: FIXTURE_PROJECT_ID, subject: 'short', subjectId: POINT_IDS[2]! },
        'Left out at approval.',
      )

      await runPoint(POINT_IDS[2]!)
      const { onFailure } = (
        pointScriptRunner as unknown as {
          opts: { onFailure: (input: unknown) => Promise<void> }
        }
      ).opts
      await onFailure({
        event: {
          data: { event: { data: { projectId: FIXTURE_PROJECT_ID, pointId: POINT_IDS[2] } } },
        },
        error: new Error('the database went away'),
      })

      expect(await skipNotices(POINT_IDS[2]!)).toEqual([
        expect.objectContaining({ kind: 'skipped', message: 'Left out at approval.' }),
      ])
    },
  )

  it('records a skip and settles when a run fails outright', async () => {
    const points = await storeApprovedSet()
    await storeScript(points[0]!)
    await storeScript(points[1]!)
    const { onFailure } = (
      pointScriptRunner as unknown as {
        opts: { onFailure: (input: unknown) => Promise<void> }
      }
    ).opts

    await onFailure({
      event: {
        data: { event: { data: { projectId: FIXTURE_PROJECT_ID, pointId: POINT_IDS[2] } } },
      },
      // As Inngest hands it over: the run's error, already an Error again.
      error: new Error('the database went away'),
    })

    expect(await skipNotices(POINT_IDS[2]!)).toEqual([
      expect.objectContaining({
        kind: 'skipped',
        message: expect.stringContaining('the database went away'),
      }),
    ])
    expect(await stage()).toMatchObject(PARKED)
  })

  const failOutright = async (pointId: string) => {
    const { onFailure } = (
      pointScriptRunner as unknown as {
        opts: { onFailure: (input: unknown) => Promise<void> }
      }
    ).opts
    await onFailure({
      event: { data: { event: { data: { projectId: FIXTURE_PROJECT_ID, pointId } } } },
      error: new Error('the database went away'),
    })
  }

  // The run failed after `write-script`, so a whole script is there to read.
  it.each([
    ['study', undefined, { state: 'skipped', open: [] }],
    ['study', { state: 'clear', open: [] }, { state: 'clear', open: [] }],
    [undefined, undefined, undefined],
  ] as const)(
    'keeps a stored %s script when a run fails after writing it, cold read %o',
    async (format, coldRead, left) => {
      const points = await storeApprovedSet(format)
      await storeScript(points[0]!)
      await storeScript(points[1]!)
      await savePointProgress({
        projectId: FIXTURE_PROJECT_ID,
        pointId: points[2]!.id,
        script: PointScriptRecordSchema.parse({
          ...mockPointScript(points[2]!),
          scriptVersion: 1,
          pointId: points[2]!.id,
          ...(format ? { format } : {}),
          ...(coldRead ? { coldRead } : {}),
          drafting: true,
        }),
      })

      await failOutright(POINT_IDS[2]!)

      expect(await skipNotices(POINT_IDS[2]!)).toEqual([])
      const script = await storedScript(POINT_IDS[2]!)
      expect(script.drafting).toBeUndefined()
      expect(script.coldRead).toEqual(left)
      expect(await stage()).toMatchObject(PARKED)
    },
  )

  it('fails the stage when the budget refuses the script', async () => {
    await storeApprovedSet()
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockRejectedValue(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'point-script',
        budgetUsd: 1,
        monthSpendUsd: 1,
        estimateUsd: 0.1,
      }),
    )

    const { result } = await runPoint(POINT_IDS[0]!)

    expect(result).toMatchObject({ outcome: 'over-budget' })
    expect((await stage())?.stageStatus).toBe('failed')
    expect(await listShorts(db, FIXTURE_PROJECT_ID)).toHaveLength(0)
  })

  it('does not fail a stage the owner has moved past when a late run is over budget', async () => {
    await storeApprovedSet()
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stageStatus: 'awaiting_review',
      shortsPhase: 'review',
    })
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockRejectedValue(
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'point-script',
        budgetUsd: 1,
        monthSpendUsd: 1,
        estimateUsd: 0.1,
      }),
    )

    const { result } = await runPoint(POINT_IDS[0]!)

    expect(result).toMatchObject({ outcome: 'over-budget' })
    expect(await stage()).toMatchObject({ stageStatus: 'awaiting_review', shortsPhase: 'review' })
  })

  it('makes no call for a script already written', async () => {
    const points = await storeApprovedSet()
    await storeScript(points[0]!)
    vi.clearAllMocks()

    const { result } = await runPoint(POINT_IDS[0]!)

    expect(result).toMatchObject({ outcome: 'written' })
    expect(spies.mockPointScript).not.toHaveBeenCalled()
    expect(spies.mockColdRead).not.toHaveBeenCalled()
  })
})
