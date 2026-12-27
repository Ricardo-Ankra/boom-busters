// @vitest-environment node

import { truncateLedger } from '@boom-busters/cost'
import {
  approveTalkingPointSet,
  chapters,
  FIXTURE_PROJECT_ID,
  getProject,
  insertShort,
  insertTalkingPointSet,
  listProjectNotices,
  notices,
  requireTestDatabase,
  scripts,
  seed,
  setProjectStage,
  shortForPoint,
  shorts,
  talkingPointSets,
  updateWorkspace,
} from '@boom-busters/db'
import { mockPointScript } from '@boom-busters/providers'
import { noticesFor, PointScriptRecordSchema } from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { recordSkip } from '@/lib/notices'
import { savePointProgress, writeOrReusePointScript } from '@/inngest/lib/point-build'
import { settleColdRead } from '@/inngest/lib/point-cold-read'
import type { StepRunner } from '@/inngest/lib/bridge-jobs'
import { approvePointScripts, writePointScriptAgain } from './point-scripts-actions'

/**
 * The scripts screen's actions against the test database, with only the
 * session, cache revalidation and the Inngest client replaced. One press
 * starts every paid step of the set, so each refusal here guards money.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const send = vi.hoisted(() => vi.fn())
vi.mock('@/inngest/client', async (importOriginal) => {
  const actual = await importOriginal<{ inngest: object }>()
  // The real client still declares the functions; only sending is stood in for.
  return { inngest: Object.assign(Object.create(actual.inngest), { send }) }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

const ids = [1, 2, 3].map((n) => `01HQ0000000000000000000S0${n}`)

const point = (n: number): TalkingPoint => ({
  id: ids[n - 1]!,
  type: 'forensic-breakdown',
  title: `Point ${n} title`,
  question: `What did the auditors miss in year ${n}?`,
  payoff: 'They never tested the cash balances at all.',
  bridge: 'The long film walks through how that unravelled.',
  bridgeChapters: [0],
  sourceChapters: [0],
  hook: 'Nobody checked the one number that mattered.',
  hookFormula: '',
  order: n,
})

async function storeScript(n: number, extra: Record<string, unknown> = {}) {
  await savePointProgress({
    projectId: FIXTURE_PROJECT_ID,
    pointId: ids[n - 1]!,
    script: PointScriptRecordSchema.parse({
      ...mockPointScript(point(n)),
      scriptVersion: 1,
      pointId: ids[n - 1]!,
      ...extra,
    }),
  })
}

const target = (n: number) => ({
  projectId: FIXTURE_PROJECT_ID,
  subject: 'short' as const,
  subjectId: ids[n - 1]!,
})
const skipOf = async (n: number) =>
  noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'short', ids[n - 1]!).map(
    (notice) => notice.message,
  )

const park = (stageStatus: 'running' | 'awaiting_review' = 'awaiting_review') =>
  setProjectStage(db, FIXTURE_PROJECT_ID, {
    stage: 'shorts',
    stageStatus,
    shortsPhase: 'scripts',
  })
const stage = () => getProject(db, FIXTURE_PROJECT_ID)

function sent(): { name: string; data: Record<string, unknown> }[] {
  return send.mock.calls
    .flatMap((call) => (Array.isArray(call[0]) ? call[0] : [call[0]]))
    .map(({ name, data }) => ({ name, data }))
}

describeDb('point scripts actions', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '1')
    send.mockResolvedValue(undefined)
    await seed(db)
    await truncateLedger(db)
    await db.delete(notices)
    await db.delete(shorts)
    await db.delete(talkingPointSets)
    await db.delete(chapters)
    await db.delete(scripts)
    await updateWorkspace(db, { budgets: { monthlyCeilingUsd: 100, approvedOverage: null } })
    const set = await insertTalkingPointSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      scriptVersion: 1,
      points: [point(1), point(2), point(3)],
      note: null,
    })
    await approveTalkingPointSet(db, FIXTURE_PROJECT_ID, set.version)
    await park()
  })

  describe('approvePointScripts', () => {
    /** Two written, the third skipped. */
    const twoReady = async () => {
      await storeScript(1, { format: 'story', coldRead: { state: 'clear', open: [] } })
      await storeScript(2)
      await recordSkip(target(3), 'The Short "Point 3 title" was skipped: no facts.')
    }

    it('sends one build per ready script and moves to review', async () => {
      await twoReady()

      expect(await approvePointScripts(FIXTURE_PROJECT_ID)).toEqual({ ok: true })

      expect(sent()).toEqual(
        [ids[0], ids[1]].map((pointId) => ({
          name: 'shorts/point.build.requested',
          data: { projectId: FIXTURE_PROJECT_ID, pointId },
        })),
      )
      expect(await stage()).toMatchObject({ shortsPhase: 'review', stageStatus: 'running' })
      // The failed point keeps its reason for the Shorts screen.
      expect(await skipOf(3)).toEqual(['The Short "Point 3 title" was skipped: no facts.'])
    })

    it('hands the build the stored script, with no writing call and no second cold read', async () => {
      await twoReady()
      await approvePointScripts(FIXTURE_PROJECT_ID)
      const before = (await shortForPoint(db, FIXTURE_PROJECT_ID, ids[0]!))!.pointScript

      const written = await writeOrReusePointScript(FIXTURE_PROJECT_ID, {
        ...point(1),
        title: 'A title no stored script has',
      })
      if (!written.ok) throw new Error('not written')
      const run = vi.fn()
      const settled = await settleColdRead(run as unknown as StepRunner, 'run', {
        projectId: FIXTURE_PROJECT_ID,
        point: point(1),
        written,
      })

      expect(run).not.toHaveBeenCalled()
      expect(settled.script).toEqual(
        (({ title, paragraphs }) => ({ title, paragraphs }))(PointScriptRecordSchema.parse(before)),
      )
    })

    it('clears a skip left on a script that is ready, so the stage waits for its build', async () => {
      await twoReady()
      await recordSkip(target(1), 'The Short was skipped: its voice could not be made.')

      await approvePointScripts(FIXTURE_PROJECT_ID)

      expect(await skipOf(1)).toEqual([])
    })

    it('sends nothing on a second press', async () => {
      await twoReady()
      const results = await Promise.all([
        approvePointScripts(FIXTURE_PROJECT_ID),
        approvePointScripts(FIXTURE_PROJECT_ID),
      ])
      expect(await approvePointScripts(FIXTURE_PROJECT_ID)).toMatchObject({ ok: false })

      expect(results.filter((result) => result.ok)).toHaveLength(1)
      expect(sent()).toHaveLength(2)
    })

    it('refuses while a script is being written', async () => {
      await storeScript(1)
      await park('running')

      const result = await approvePointScripts(FIXTURE_PROJECT_ID)

      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/still being/) })
      expect(send).not.toHaveBeenCalled()
      expect(await stage()).toMatchObject({ shortsPhase: 'scripts', stageStatus: 'running' })
    })

    it('goes back when Inngest is unreachable, and a later press works', async () => {
      await twoReady()
      send.mockRejectedValueOnce(new Error('down'))

      expect(await approvePointScripts(FIXTURE_PROJECT_ID)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/Inngest/),
      })
      expect(await stage()).toMatchObject({
        shortsPhase: 'scripts',
        stageStatus: 'awaiting_review',
      })

      expect(await approvePointScripts(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    })

    it('moves to review with no build when no script is ready', async () => {
      for (const n of [1, 2, 3]) await recordSkip(target(n), `skipped ${n}`)

      expect(await approvePointScripts(FIXTURE_PROJECT_ID)).toEqual({ ok: true })

      expect(send).not.toHaveBeenCalled()
      expect(await stage()).toMatchObject({
        shortsPhase: 'review',
        stageStatus: 'awaiting_review',
      })
      expect(await skipOf(2)).toEqual(['skipped 2'])
    })
  })

  describe('writePointScriptAgain', () => {
    beforeEach(async () => {
      await storeScript(1)
      await storeScript(2)
      await recordSkip(target(3), 'The Short "Point 3 title" was skipped: no facts.')
    })

    it('clears the skip, sets the stage running and sends one event', async () => {
      expect(await writePointScriptAgain(FIXTURE_PROJECT_ID, ids[2]!)).toEqual({ ok: true })

      expect(sent()).toEqual([
        {
          name: 'shorts/point.script.requested',
          data: { projectId: FIXTURE_PROJECT_ID, pointId: ids[2] },
        },
      ])
      expect(await skipOf(3)).toEqual([])
      expect(await stage()).toMatchObject({ shortsPhase: 'scripts', stageStatus: 'running' })

      // The point is being written now, so a second press buys nothing.
      expect(await writePointScriptAgain(FIXTURE_PROJECT_ID, ids[2]!)).toMatchObject({ ok: false })
      expect(sent()).toHaveLength(1)
    })

    it('leaves the stage running while another card is still being written', async () => {
      await db.delete(shorts)
      await storeScript(1)
      await park('running')

      expect(await writePointScriptAgain(FIXTURE_PROJECT_ID, ids[2]!)).toEqual({ ok: true })

      expect(await stage()).toMatchObject({ shortsPhase: 'scripts', stageStatus: 'running' })
    })

    it('puts the skip and the stage back when Inngest is unreachable', async () => {
      send.mockRejectedValueOnce(new Error('down'))

      expect(await writePointScriptAgain(FIXTURE_PROJECT_ID, ids[2]!)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/Inngest/),
      })

      expect(await skipOf(3)).toEqual(['The Short "Point 3 title" was skipped: no facts.'])
      expect(await stage()).toMatchObject({
        shortsPhase: 'scripts',
        stageStatus: 'awaiting_review',
      })
    })

    it('refuses a script that is already written, and an assembled Short', async () => {
      expect(await writePointScriptAgain(FIXTURE_PROJECT_ID, ids[0]!)).toMatchObject({ ok: false })
      await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'Built',
        segmentRef: { chapterId: '01HQ0000000000000000000CH1', fromParagraph: 0, toParagraph: 4 },
        kind: 'point',
        pointId: ids[2]!,
        sourceTimeline: { version: 1 },
      })
      expect(await writePointScriptAgain(FIXTURE_PROJECT_ID, ids[2]!)).toMatchObject({ ok: false })
      expect(send).not.toHaveBeenCalled()
    })
  })
})
