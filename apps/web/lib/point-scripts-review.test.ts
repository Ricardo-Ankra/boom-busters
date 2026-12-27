// @vitest-environment node

import {
  approveTalkingPointSet,
  chapters,
  FIXTURE_PROJECT_ID,
  insertShort,
  insertTalkingPointSet,
  notices,
  requireTestDatabase,
  scripts,
  seed,
  setProjectStage,
  shorts,
  talkingPointSets,
} from '@boom-busters/db'
import { mockPointScript } from '@boom-busters/providers'
import {
  estimateShortRuntimeMs,
  PointScriptRecordSchema,
  pointScriptWords,
} from '@boom-busters/schemas'
import type { ShortFormat, TalkingPoint } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { savePointProgress } from '@/inngest/lib/point-build'
import { recordSkip } from '@/lib/notices'
import { pointScriptsModel } from './point-scripts-review'
import { pointBuildEstimateUsd, pointShortEstimateUsd } from './talking-points-review'

/**
 * The scripts screen's model: a card for every approved point that has no
 * assembled Short, in the set's order, and the cost of building the ones that
 * are ready.
 */

const describeDb = requireTestDatabase() ? describe : describe.skip

const ids = [1, 2, 3, 4].map((n) => `01HQ0000000000000000000S0${n}`)

const point = (n: number, format?: ShortFormat): TalkingPoint => ({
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
  ...(format ? { format, study: 'Two researchers filmed thirteen teachers.' } : {}),
  order: n,
})

async function approvedSet(points: TalkingPoint[]) {
  const set = await insertTalkingPointSet(db, {
    projectId: FIXTURE_PROJECT_ID,
    scriptVersion: 1,
    points,
    note: null,
  })
  await approveTalkingPointSet(db, FIXTURE_PROJECT_ID, set.version)
}

async function storeScript(of: TalkingPoint, extra: Record<string, unknown> = {}) {
  const script = PointScriptRecordSchema.parse({
    ...mockPointScript(of),
    scriptVersion: 1,
    pointId: of.id,
    ...(of.format ? { format: of.format } : {}),
    ...extra,
  })
  await savePointProgress({ projectId: FIXTURE_PROJECT_ID, pointId: of.id, script })
  return script
}

const park = (stageStatus: 'running' | 'awaiting_review' | 'failed') =>
  setProjectStage(db, FIXTURE_PROJECT_ID, {
    stage: 'shorts',
    stageStatus,
    shortsPhase: 'scripts',
  })

const channelId = async () =>
  (await (await import('@boom-busters/db')).channelForProject(db, FIXTURE_PROJECT_ID)).channelId

describeDb('pointScriptsModel', () => {
  beforeEach(async () => {
    await seed(db)
    await db.delete(notices)
    await db.delete(shorts)
    await db.delete(talkingPointSets)
    await db.delete(chapters)
    await db.delete(scripts)
    await park('awaiting_review')
  })

  it('lists approved points without an assembled Short, in set order', async () => {
    const points = [point(3), point(1), point(2)].map((p, i) => ({ ...p, order: [3, 1, 2][i]! }))
    await approvedSet(points)
    await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Already built',
      segmentRef: { chapterId: '01HQ0000000000000000000CH1', fromParagraph: 0, toParagraph: 4 },
      kind: 'point',
      pointId: ids[1]!,
      sourceTimeline: { version: 1 },
    })
    await storeScript(point(1))
    await storeScript(point(3))

    const { cards, busy } = await pointScriptsModel(db, FIXTURE_PROJECT_ID)

    expect(cards.map((card) => card.pointId)).toEqual([ids[0], ids[2]])
    expect(cards.map((card) => card.state)).toEqual(['ready', 'ready'])
    expect(busy).toBe(false)
  })

  it('gives a ready card its words, runtime, labels and cold read', async () => {
    const study = point(1, 'study')
    await approvedSet([study])
    const script = await storeScript(study, {
      coldRead: { state: 'open', open: ['Which teachers?'] },
    })

    const [card] = (await pointScriptsModel(db, FIXTURE_PROJECT_ID)).cards

    const words = pointScriptWords(script.paragraphs)
    expect(card).toMatchObject({
      title: script.title,
      study: 'Two researchers filmed thirteen teachers.',
      state: 'ready',
      words,
      estimatedRuntimeMs: estimateShortRuntimeMs({
        words,
        paragraphs: script.paragraphs.length,
        format: 'study',
      }),
      overLength: false,
      coldRead: { state: 'open', open: ['Which teachers?'] },
      failure: null,
    })
    expect(card!.shortId).not.toBeNull()
    expect(card!.paragraphs.map((p) => p.text)).toEqual(script.paragraphs.map((p) => p.text))
    expect(card!.paragraphs.map((p) => p.label)).toContain('Why they asked')
  })

  it('calls a script still being read cold writing, and failed once its run has stopped', async () => {
    await approvedSet([point(1, 'study'), point(2, 'study'), point(3, 'study')])
    await storeScript(point(1, 'study'), { drafting: true })
    await storeScript(point(2, 'study'), { drafting: true })
    await recordSkip(
      { projectId: FIXTURE_PROJECT_ID, subject: 'short', subjectId: ids[1]! },
      'The Short "Point 2 title" was skipped: writing its script stopped.',
    )
    await park('running')

    const model = await pointScriptsModel(db, FIXTURE_PROJECT_ID)

    expect(model.cards.map((card) => card.state)).toEqual(['writing', 'failed', 'writing'])
    expect(model.cards[1]!.failure).toMatch(/was skipped/)
    // Words that may still change are not shown for approval.
    expect(model.cards[0]!.paragraphs).toEqual([])
    expect(model.busy).toBe(true)
  })

  it('does not call a point writing once the stage has stopped writing', async () => {
    await approvedSet([point(1)])
    await park('failed')

    const model = await pointScriptsModel(db, FIXTURE_PROJECT_ID)

    expect(model.cards[0]).toMatchObject({ state: 'failed' })
    expect(model.cards[0]!.failure).toMatch(/stopped before it finished/)
    expect(model.busy).toBe(false)
  })

  it('estimates the build of the ready cards only, without a script call', async () => {
    await approvedSet([point(1), point(2), point(3)])
    await storeScript(point(1))
    await storeScript(point(2))
    const channel = await channelId()
    const each = await pointBuildEstimateUsd(db, channel)

    const model = await pointScriptsModel(db, FIXTURE_PROJECT_ID)

    expect(each).toBeGreaterThan(0)
    expect(each).toBeLessThan(await pointShortEstimateUsd(db, channel))
    expect(model.estimateUsd).toBeCloseTo(2 * each, 6)
  })
})
