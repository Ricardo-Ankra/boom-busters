// @vitest-environment node

import {
  channelForProject,
  FIXTURE_PROJECT_ID,
  approveTalkingPointSet,
  fixtureProject,
  insertShort,
  insertTalkingPointSet,
  projects,
  requireTestDatabase,
  runs,
  ensureRun,
  seed,
  setProjectStage,
  talkingPointSets,
  updateChannelSettings,
} from '@boom-busters/db'
import { estimateRenderCostUsd, newId, SHORT_RULES } from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { DERIVE_TOKENS } from '@/lib/motion-estimates'
import {
  emptyTalkingPointsModel,
  pointShortEstimateUsd,
  talkingPointCards,
  talkingPointsModel,
} from './talking-points-review'

/**
 * The Talking points model: cards with chapter titles and type words, the
 * history, the per-point estimate arithmetic (design 5.2, price helpers
 * mocked so the sum is checkable by hand) and the busy flag.
 */

const stillSlotEstimateUsd = vi.hoisted(() => vi.fn())
vi.mock('@/lib/visual-assets', () => ({
  stillSlotEstimateUsd: (...args: unknown[]) => stillSlotEstimateUsd(...args),
}))

const estimateTtsUsd = vi.hoisted(() => vi.fn())
const estimateLlmUsd = vi.hoisted(() => vi.fn())
vi.mock('@boom-busters/cost', async (original) => ({
  ...(await original()),
  estimateTtsUsd: (...args: unknown[]) => estimateTtsUsd(...args),
  estimateLlmUsd: (...args: unknown[]) => estimateLlmUsd(...args),
}))

const point = (n: number, over: Partial<TalkingPoint> = {}): TalkingPoint => ({
  id: `01HQ0000000000000000000P0${n}`,
  type: 'forensic-breakdown',
  title: `Point ${n} title`,
  question: `What did the auditors miss in year ${n}?`,
  payoff: 'They never tested the cash balances at all.',
  bridge: 'The long film walks through how that unravelled.',
  bridgeChapters: [1],
  sourceChapters: [0],
  hook: 'Nobody checked the one number that mattered.',
  hookFormula: '',
  order: n,
  ...over,
})

describe('talkingPointCards', () => {
  const chapters = [
    { index: 0, title: 'The missing number' },
    { index: 1, title: 'The refusal' },
  ]

  it('orders by `order`, words the type and names chapters by title', () => {
    const cards = talkingPointCards(
      [
        point(2, { type: 'result-first', order: 2, sourceChapters: [1], bridgeChapters: [0, 1] }),
        point(1, { type: 'incomplete-mechanism', order: 1 }),
      ],
      chapters,
    )
    expect(cards.map((card) => card.order)).toEqual([1, 2])
    expect(cards.map((card) => card.typeLabel)).toEqual(['Incomplete mechanism', 'Result first'])
    expect(cards[0]!.sourceChapters).toEqual([{ index: 0, title: 'The missing number' }])
    expect(cards[1]!.bridgeChapters.map((chapter) => chapter.title)).toEqual([
      'The missing number',
      'The refusal',
    ])
  })

  it.each([
    ['forensic-breakdown', 'Forensic breakdown'],
    ['contrarian-thesis', 'Contrarian thesis'],
    ['incomplete-mechanism', 'Incomplete mechanism'],
    ['result-first', 'Result first'],
  ] as const)('words %s as "%s"', (type, label) => {
    expect(talkingPointCards([point(1, { type })], chapters)[0]!.typeLabel).toBe(label)
  })

  it('calls a study card a study and carries its study line', () => {
    const [study, plain] = talkingPointCards(
      [
        point(1, {
          type: 'result-first',
          format: 'study',
          study: 'Who ran it and what it tested.',
        }),
        point(2),
      ],
      chapters,
    )
    expect(study).toMatchObject({ typeLabel: 'Study', study: 'Who ran it and what it tested.' })
    expect(plain).toMatchObject({ typeLabel: 'Forensic breakdown', study: null })
  })

  it('names a chapter the script no longer has by its number', () => {
    const cards = talkingPointCards([point(1, { sourceChapters: [7] })], chapters)
    expect(cards[0]!.sourceChapters[0]!.title).toBe('Chapter 8')
  })
})

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('talkingPointsModel', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    stillSlotEstimateUsd.mockResolvedValue(0.14)
    estimateTtsUsd.mockReturnValue(0.1)
    estimateLlmUsd.mockImplementation(
      ({ inputTokens, outputTokens }: { inputTokens: number; outputTokens: number }) =>
        (inputTokens + outputTokens) / 1_000_000,
    )
    await seed(db)
    await db.delete(talkingPointSets)
    await db.delete(runs)
  })

  it('prices a point from four stills, 960 characters, two calls and a 55 second short render', async () => {
    const perShort = await pointShortEstimateUsd(db, (await channelId()) as string)

    const calls = (12_000 + 1_500) / 1_000_000 + (8_000 + 3_000) / 1_000_000
    expect(perShort).toBeCloseTo(4 * 0.14 + 0.1 + calls + estimateRenderCostUsd(55, 'short'), 10)
    expect(estimateTtsUsd).toHaveBeenCalledWith(expect.objectContaining({ characters: 960 }))
    expect(estimateLlmUsd).toHaveBeenCalledWith(
      expect.objectContaining({ inputTokens: 12_000, outputTokens: 1_500 }),
    )
    expect(estimateLlmUsd).toHaveBeenCalledWith(
      expect.objectContaining({ inputTokens: 8_000, outputTokens: 3_000 }),
    )
  })

  it('prices a Short with new pictures at the new stills cap and the graphics cap on top, and a film Short as before', async () => {
    const id = await channelId()
    const film = await pointShortEstimateUsd(db, id)
    try {
      await updateChannelSettings(db, id, { features: { shortPictures: 'new' } })
      const fresh = await pointShortEstimateUsd(db, id)

      const graphic = (DERIVE_TOKENS.build.in + DERIVE_TOKENS.build.out) / 1_000_000
      const extraStills = SHORT_RULES.newStillsMax - SHORT_RULES.newImagesMax
      expect(fresh - film).toBeCloseTo(
        extraStills * 0.14 + SHORT_RULES.newGraphicsMax * graphic,
        10,
      )
    } finally {
      await updateChannelSettings(db, id, { features: { shortPictures: 'film' } })
    }
    expect(await pointShortEstimateUsd(db, id)).toBeCloseTo(film, 10)
  })

  it('prices a Graphics only Short at eight designs and no stills (decision 581)', async () => {
    const id = await channelId()
    const film = await pointShortEstimateUsd(db, id)
    try {
      await updateChannelSettings(db, id, { features: { shortPictures: 'graphics' } })
      const graphic = (DERIVE_TOKENS.build.in + DERIVE_TOKENS.build.out) / 1_000_000
      expect((await pointShortEstimateUsd(db, id)) - film).toBeCloseTo(
        SHORT_RULES.graphicsOnlyMax * graphic - SHORT_RULES.newImagesMax * 0.14,
        10,
      )
    } finally {
      await updateChannelSettings(db, id, { features: { shortPictures: 'film' } })
    }
  })

  it('is empty before any proposal exists', async () => {
    expect(await talkingPointsModel(db, FIXTURE_PROJECT_ID)).toEqual(emptyTalkingPointsModel())
  })

  it('reads the latest version, the history newest first, and multiplies the estimate by the points', async () => {
    await insertTalkingPointSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      scriptVersion: 1,
      points: [point(1), point(2), point(3)],
      note: null,
    })
    await insertTalkingPointSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      scriptVersion: 1,
      points: [point(1), point(2), point(3), point(4)],
      note: 'one more',
    })

    const model = await talkingPointsModel(db, FIXTURE_PROJECT_ID)
    const perShort = await pointShortEstimateUsd(db, (await channelId()) as string)

    expect(model.version).toBe(2)
    expect(model.points).toHaveLength(4)
    expect(model.history.map((entry) => [entry.version, entry.note])).toEqual([
      [2, 'one more'],
      [1, null],
    ])
    expect(model.estimateUsd).toBeCloseTo(4 * perShort, 10)
    expect(model.busy).toBe(false)
  })

  it('is busy while a talking-points-runner run is live, and not for another function', async () => {
    await insertTalkingPointSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      scriptVersion: 1,
      points: [point(1), point(2), point(3)],
      note: null,
    })
    await ensureRun(db, {
      inngestRunId: '01JTPMODEL0001',
      functionName: 'visuals-runner',
      projectId: FIXTURE_PROJECT_ID,
    })
    expect((await talkingPointsModel(db, FIXTURE_PROJECT_ID)).busy).toBe(false)

    await ensureRun(db, {
      inngestRunId: '01JTPMODEL0002',
      functionName: 'talking-points-runner',
      projectId: FIXTURE_PROJECT_ID,
    })
    expect((await talkingPointsModel(db, FIXTURE_PROJECT_ID)).busy).toBe(true)
  })

  it('is busy at once when the project is running at points, before any run is mirrored', async () => {
    await insertTalkingPointSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      scriptVersion: 1,
      points: [point(1), point(2), point(3)],
      note: null,
    })
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'shorts',
      stageStatus: 'awaiting_review',
      shortsPhase: 'points',
    })
    expect((await talkingPointsModel(db, FIXTURE_PROJECT_ID)).busy).toBe(false)

    await setProjectStage(db, FIXTURE_PROJECT_ID, { stageStatus: 'running' })
    expect((await talkingPointsModel(db, FIXTURE_PROJECT_ID)).busy).toBe(true)
  })
})

describeDb('what a new set would replace', () => {
  let projectId = ''

  beforeEach(async () => {
    vi.clearAllMocks()
    stillSlotEstimateUsd.mockResolvedValue(0.14)
    estimateTtsUsd.mockReturnValue(0.1)
    estimateLlmUsd.mockReturnValue(0.01)
    await seed(db)
    projectId = newId()
    await db.insert(projects).values({ ...fixtureProject, id: projectId, title: 'Replacing' })
  })

  const own = (n: number) => point(n, { id: newId() })

  const set = (points: TalkingPoint[]) =>
    insertTalkingPointSet(db, { projectId, scriptVersion: 1, points, note: null })

  const short = (pointId: string, built = true) =>
    insertShort(db, {
      projectId,
      title: 'A Short',
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      kind: 'point',
      pointId,
      ...(built ? { sourceTimeline: {} } : {}),
    })

  it('counts nothing on a first proposal', async () => {
    await set([own(1), own(2), own(3)])

    expect(await talkingPointsModel(db, projectId)).toMatchObject({
      replacing: 0,
      keepable: false,
      current: false,
    })
  })

  it('marks the approved set of the current Shorts, then counts what a newer one replaces', async () => {
    const old = [own(1), own(2), own(3)]
    await set(old)
    await approveTalkingPointSet(db, projectId, 1)
    await short(old[0]!.id)
    await short(old[1]!.id)
    await short(old[2]!.id, false)

    expect(await talkingPointsModel(db, projectId)).toMatchObject({
      replacing: 0,
      keepable: true,
      current: true,
    })

    // One point kept, two new: only the built Short outside the set is counted.
    await set([old[0]!, own(4), own(5)])
    expect(await talkingPointsModel(db, projectId)).toMatchObject({
      replacing: 1,
      keepable: true,
      current: false,
    })
  })
})

async function channelId(): Promise<string> {
  return (await channelForProject(db, FIXTURE_PROJECT_ID)).channelId
}
