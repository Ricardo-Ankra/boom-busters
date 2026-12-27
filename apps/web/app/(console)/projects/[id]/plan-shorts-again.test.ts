// @vitest-environment node

import {
  approvedTalkingPointSet,
  chapters,
  ensurePublishRecord,
  ensureRun,
  fixtureProject,
  getProject,
  getPublishRecord,
  insertShort,
  insertTalkingPointSet,
  latestTalkingPointSet,
  listProjectNotices,
  listShorts,
  projects,
  replaceNotices,
  requireTestDatabase,
  scripts,
  seed,
  setProjectStage,
  shortForPoint,
  truncateRunMirror,
  updatePublishRecord,
} from '@boom-busters/db'
import type * as Db from '@boom-busters/db'
import type { ProjectStage, StageStatus } from '@boom-busters/db'
import { newId } from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { talkingPointsRunner } from '@/inngest/functions/talking-points-runner'
import { forgetRunRows } from '@/inngest/middleware/run-mirror'
import { db } from '@/lib/db'
import { shortsModel } from '@/lib/shorts-review'
import { talkingPointsModel } from '@/lib/talking-points-review'
import {
  approveTalkingPoints,
  keepCurrentShorts,
  planShortsAgain,
  redoTalkingPoints,
} from './talking-points-actions'

/**
 * Plan these Shorts again (study Shorts design): the press that proposes a new
 * set, the way back that changes nothing, and the approval that deletes the
 * owner's old Shorts. Each test makes its own project.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

// The real helpers. The removal can be made to fail, and the channel can be
// read as one whose films explain.
const removalFails = vi.hoisted(() => ({ on: false }))
const unstampFails = vi.hoisted(() => ({ on: false }))
const science = vi.hoisted(() => ({ on: false }))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const actual = await importOriginal<typeof Db>()
  return {
    ...actual,
    removeReplacedPointShorts: (...args: Parameters<typeof actual.removeReplacedPointShorts>) => {
      if (removalFails.on) throw new Error('the database went away')
      return actual.removeReplacedPointShorts(...args)
    },
    unstampTalkingPointSet: (...args: Parameters<typeof actual.unstampTalkingPointSet>) => {
      if (unstampFails.on) throw new Error('the database went away')
      return actual.unstampTalkingPointSet(...args)
    },
    channelForProject: async (...args: Parameters<typeof actual.channelForProject>) => {
      const channel = await actual.channelForProject(...args)
      if (!science.on) return channel
      return {
        ...channel,
        format: { ...channel.format, intent: 'tension' as const },
        bible: { ...channel.bible, researchProfile: 'science' as const },
      }
    },
  }
})

const send = vi.hoisted(() => vi.fn())
vi.mock('@/inngest/client', async (importOriginal) => {
  const actual = await importOriginal<{ inngest: object }>()
  // The runner is built from the real client; only what the actions send is caught.
  return { ...actual, inngest: Object.assign(actual.inngest, { send }) }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

let projectId = ''

function point(n: number): TalkingPoint {
  return {
    id: newId(),
    type: 'forensic-breakdown',
    title: `Point ${n} title`,
    question: `What did they test in study ${n}?`,
    payoff: 'The judgement was made before a word was said.',
    bridge: 'The long film walks through the rest.',
    bridgeChapters: [1],
    sourceChapters: [0],
    hook: 'Strangers were judged on mute.',
    hookFormula: '',
    order: n,
  }
}

async function park(stage: ProjectStage, stageStatus: StageStatus, shortsPhase: 'review' | null) {
  await setProjectStage(db, projectId, { stage, stageStatus, shortsPhase })
}

async function set(points: TalkingPoint[]) {
  return insertTalkingPointSet(db, { projectId, scriptVersion: 1, points, note: null })
}

async function built(of: TalkingPoint, title = of.title) {
  return insertShort(db, {
    projectId,
    title,
    segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
    kind: 'point',
    pointId: of.id,
    sourceTimeline: {},
  })
}

/** An approved set of `count` points, each with a built Short, at the Shorts review. */
async function finished(count = 3) {
  const points = Array.from({ length: count }, (_, i) => point(i + 1))
  await set(points)
  const { approveTalkingPointSet } = await import('@boom-busters/db')
  await approveTalkingPointSet(db, projectId, 1)
  const rows = []
  for (const each of points) rows.push(await built(each))
  await park('shorts', 'awaiting_review', 'review')
  return { points, rows }
}

/** The set Plan these Shorts again would bring back, waiting at the talking points. */
async function proposed(count = 3) {
  expect(await planShortsAgain(projectId)).toEqual({ ok: true })
  const points = Array.from({ length: count }, (_, i) => point(i + 11))
  const row = await set(points)
  await setProjectStage(db, projectId, { stageStatus: 'awaiting_review' })
  send.mockClear()
  return { points, version: row.version }
}

async function live(functionName: string) {
  await ensureRun(db, { inngestRunId: newId(), functionName, projectId })
}

const titles = async () => (await listShorts(db, projectId)).map((row) => row.title)

const state = async () => {
  const project = await getProject(db, projectId)
  return [project?.stage, project?.stageStatus, project?.shortsPhase]
}

const sent = () => send.mock.calls.flatMap((call) => (Array.isArray(call[0]) ? call[0] : [call[0]]))

async function scheduled(shortId: string) {
  const record = await ensurePublishRecord(db, 'short', shortId)
  await updatePublishRecord(db, record.id, { status: 'scheduled', youtubeVideoId: 'vid' })
}

describeDb('plan these Shorts again', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    send.mockResolvedValue(undefined)
    removalFails.on = false
    unstampFails.on = false
    science.on = false
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    projectId = newId()
    await db.insert(projects).values({ ...fixtureProject, id: projectId, title: 'Plan again' })
    const [script] = await db
      .insert(scripts)
      .values({ projectId, version: 1, outline: null })
      .returning({ id: scripts.id })
    await db.insert(chapters).values(
      [0, 1, 2].map((index) => ({
        id: newId(),
        scriptId: script!.id,
        index,
        title: `Chapter ${index + 1}`,
        contentMd: `Narration of chapter ${index + 1}.\n\nA second paragraph.`,
      })),
    )
  })

  describe('planShortsAgain', () => {
    it.each([
      ['shorts', 'awaiting_review'],
      ['publish', 'awaiting_review'],
      ['done', 'approved'],
    ] as const)('asks for a fresh set from %s and keeps the Shorts', async (stage, status) => {
      await finished()
      await park(stage, status, 'review')

      expect(await planShortsAgain(projectId)).toEqual({ ok: true })

      expect(await state()).toEqual(['shorts', 'running', 'points'])
      expect(sent()).toHaveLength(1)
      expect(sent()[0]).toMatchObject({
        name: 'shorts/points.requested',
        data: { projectId, mode: 'all', note: null, fresh: true },
      })
      expect(await titles()).toHaveLength(3)
    })

    it('sends one request when pressed twice together', async () => {
      await finished()

      const results = await Promise.all([planShortsAgain(projectId), planShortsAgain(projectId)])

      expect(results.filter((result) => result.ok)).toHaveLength(1)
      expect(sent()).toHaveLength(1)
    })

    it('has the Shorts screen name the Short in the way', async () => {
      const { rows } = await finished()
      expect((await shortsModel(db, projectId)).replanBlocked).toBeNull()

      await scheduled(rows[1]!.id)

      expect((await shortsModel(db, projectId)).replanBlocked).toBe(
        'The Short "Point 2 title" is scheduled, so these Shorts cannot be planned again.',
      )
    })

    it('refuses while a Short is scheduled, naming it', async () => {
      const { rows } = await finished()
      await scheduled(rows[1]!.id)

      expect(await planShortsAgain(projectId)).toEqual({
        ok: false,
        error: 'The Short "Point 2 title" is scheduled, so these Shorts cannot be planned again.',
      })
      expect(await state()).toEqual(['shorts', 'awaiting_review', 'review'])
      expect(send).not.toHaveBeenCalled()
    })

    it.each([
      'talking-points-runner',
      'point-script-runner',
      'point-short-runner',
      'point-studio-runner',
      'short-render-runner',
    ])('refuses while a %s run is live', async (functionName) => {
      await finished()
      await live(functionName)

      expect(await planShortsAgain(projectId)).toEqual({
        ok: false,
        error: 'A run is still working on these Shorts. Try again once it has finished.',
      })
      expect(send).not.toHaveBeenCalled()
      expect(await state()).toEqual(['shorts', 'awaiting_review', 'review'])
    })

    it('refuses a film with no point Short', async () => {
      await park('shorts', 'awaiting_review', 'review')

      expect((await planShortsAgain(projectId)).ok).toBe(false)
      expect(send).not.toHaveBeenCalled()
    })

    it('leaves stage, phase and status as they were when Inngest cannot be reached', async () => {
      await finished()
      await park('publish', 'failed', 'review')
      send.mockRejectedValueOnce(new Error('no inngest'))

      expect(await planShortsAgain(projectId)).toEqual({
        ok: false,
        error: 'Could not reach Inngest to propose new talking points.',
      })
      expect(await state()).toEqual(['publish', 'failed', 'review'])
    })
  })

  describe('a Short whose upload is waiting its turn', () => {
    const words = 'The Short "Point 2 title" is waiting to upload'

    /** As the publish runner leaves a deferred upload: a draft, an error and a wait. */
    async function deferred(shortId: string) {
      const record = await ensurePublishRecord(db, 'short', shortId)
      await updatePublishRecord(db, record.id, {
        publishAt: new Date(Date.now() - 60_000),
        error: { message: 'YouTube takes no more uploads today.' },
        metadata: { uploadWaitsUntil: new Date(Date.now() + 600_000).toISOString() },
      })
    }

    it('is named so by the button and by the refusal', async () => {
      const { rows } = await finished()
      await deferred(rows[1]!.id)

      const refusal = `${words}, so these Shorts cannot be planned again.`
      expect((await shortsModel(db, projectId)).replanBlocked).toBe(refusal)
      expect(await planShortsAgain(projectId)).toEqual({ ok: false, error: refusal })
      expect(send).not.toHaveBeenCalled()
    })

    it('is named so when the approval asks', async () => {
      const { rows } = await finished()
      const next = await proposed()
      await deferred(rows[1]!.id)

      expect(await approveTalkingPoints(projectId, next.version)).toEqual({
        ok: false,
        error: `${words}, so the current Shorts cannot be removed. Keep the current Shorts instead.`,
      })
      expect(await titles()).toHaveLength(3)
    })
  })

  describe('keepCurrentShorts', () => {
    it('goes back with the approved set, the Shorts and their records unchanged', async () => {
      const { rows } = await finished()
      const record = await ensurePublishRecord(db, 'short', rows[0]!.id)
      await proposed()

      expect(await keepCurrentShorts(projectId)).toEqual({ ok: true })

      expect(await state()).toEqual(['shorts', 'awaiting_review', 'review'])
      expect((await approvedTalkingPointSet(db, projectId))?.version).toBe(1)
      expect((await latestTalkingPointSet(db, projectId))?.version).toBe(2)
      expect(await titles()).toHaveLength(3)
      expect((await getPublishRecord(db, 'short', rows[0]!.id))?.id).toBe(record.id)
      expect(send).not.toHaveBeenCalled()
    })

    it('works after a proposal that failed, and retires its stop note', async () => {
      await finished()
      await planShortsAgain(projectId)
      await setProjectStage(db, projectId, { stageStatus: 'failed' })
      await replaceNotices(db, { projectId, subject: 'points', subjectId: null }, [
        { kind: 'stopped', message: 'The talking points were not changed.' },
      ])

      expect(await keepCurrentShorts(projectId)).toEqual({ ok: true })

      expect(await state()).toEqual(['shorts', 'awaiting_review', 'review'])
      expect(await listProjectNotices(db, projectId)).toEqual([])
    })

    it('lets a failed proposal be redone', async () => {
      await finished()
      await planShortsAgain(projectId)
      await setProjectStage(db, projectId, { stageStatus: 'failed' })

      expect(await redoTalkingPoints(projectId, '')).toEqual({ ok: true })
      expect(await state()).toEqual(['shorts', 'running', 'points'])
    })

    it('refuses while the new set is still being read', async () => {
      await finished()
      await planShortsAgain(projectId)

      expect((await keepCurrentShorts(projectId)).ok).toBe(false)
      expect(await state()).toEqual(['shorts', 'running', 'points'])
    })

    it('refuses outside the talking points', async () => {
      await finished()

      expect((await keepCurrentShorts(projectId)).ok).toBe(false)
    })
  })

  describe('approving the new set', () => {
    it('sends the scripts while the old Shorts still stand, then removes them', async () => {
      await finished()
      const next = await proposed()
      let standing = 0
      send.mockImplementationOnce(async () => {
        standing = (await listShorts(db, projectId)).length
      })

      expect(await approveTalkingPoints(projectId, next.version)).toEqual({ ok: true })

      expect(standing).toBe(3)
      expect(await titles()).toEqual([])
      expect(await state()).toEqual(['shorts', 'running', 'scripts'])
      expect(sent().map((event) => event.data.pointId)).toEqual(next.points.map((p) => p.id))
    })

    it('refuses when an old Short was scheduled since the plan opened', async () => {
      const { rows } = await finished()
      const next = await proposed()
      await scheduled(rows[0]!.id)

      expect(await approveTalkingPoints(projectId, next.version)).toEqual({
        ok: false,
        error:
          'The Short "Point 1 title" is scheduled, so the current Shorts cannot be removed. ' +
          'Keep the current Shorts instead.',
      })
      expect(await state()).toEqual(['shorts', 'awaiting_review', 'points'])
      expect((await approvedTalkingPointSet(db, projectId))?.version).toBe(1)
      expect(await titles()).toHaveLength(3)
      expect(send).not.toHaveBeenCalled()
    })

    it('refuses while a run is still working on an old Short', async () => {
      await finished()
      const next = await proposed()
      await live('point-studio-runner')

      expect((await approveTalkingPoints(projectId, next.version)).ok).toBe(false)
      expect(await titles()).toHaveLength(3)
      expect(send).not.toHaveBeenCalled()
    })

    it('will not approve the set the current Shorts were built from', async () => {
      await finished()
      await planShortsAgain(projectId)
      await setProjectStage(db, projectId, { stageStatus: 'failed' })
      send.mockClear()

      // Taking a failed send back would strip the approval the Shorts stand on.
      expect(await approveTalkingPoints(projectId, 1)).toEqual({
        ok: false,
        error:
          'These are the talking points of the current Shorts. Keep the current Shorts instead.',
      })
      expect((await approvedTalkingPointSet(db, projectId))?.version).toBe(1)
      expect(send).not.toHaveBeenCalled()
    })

    it('removes nothing when Inngest cannot be reached', async () => {
      await finished()
      const next = await proposed()
      send.mockRejectedValueOnce(new Error('no inngest'))

      expect((await approveTalkingPoints(projectId, next.version)).ok).toBe(false)

      expect(await titles()).toHaveLength(3)
      expect(await state()).toEqual(['shorts', 'awaiting_review', 'points'])
      expect((await approvedTalkingPointSet(db, projectId))?.version).toBe(1)
    })

    it.each(['a Short was scheduled while the requests went out', 'the removal fails'])(
      'takes the approval back, every Short standing and the new set kept, when %s',
      async (why) => {
        const { rows } = await finished()
        const next = await proposed()
        if (why === 'the removal fails') removalFails.on = true
        else send.mockImplementationOnce(() => scheduled(rows[2]!.id))

        const result = await approveTalkingPoints(projectId, next.version)

        expect(result.ok).toBe(false)
        expect(result.error).toContain('The current Shorts were not removed')
        expect(await state()).toEqual(['shorts', 'awaiting_review', 'points'])
        expect((await approvedTalkingPointSet(db, projectId))?.version).toBe(1)
        expect((await latestTalkingPointSet(db, projectId))?.points).toEqual(next.points)
        expect(await titles()).toHaveLength(3)
        // Both ways on still work.
        expect(await keepCurrentShorts(projectId)).toEqual({ ok: true })
      },
    )
  })

  it('a script written for a set that was taken back counts for nothing once kept', async () => {
    await finished()
    const next = await proposed()
    removalFails.on = true
    expect((await approveTalkingPoints(projectId, next.version)).ok).toBe(false)
    // A script run that had loaded its point before the take-back stores a draft.
    const draft = await insertShort(db, {
      projectId,
      title: 'Written too late',
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      kind: 'point',
      pointId: next.points[0]!.id,
    })
    expect((await talkingPointsModel(db, projectId)).replacing).toBe(3)

    expect(await keepCurrentShorts(projectId)).toEqual({ ok: true })

    expect(await titles()).not.toContain(draft.title)
    const screen = await shortsModel(db, projectId)
    expect(screen.shorts).toHaveLength(3)
    expect(screen.replanBlocked).toBeNull()
  })

  it('does not count a stray draft as a Short to plan again', async () => {
    const points = [point(1)]
    await set(points)
    await insertShort(db, {
      projectId,
      title: 'Half written',
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      kind: 'point',
      pointId: points[0]!.id,
    })
    await park('shorts', 'awaiting_review', 'review')

    expect(await planShortsAgain(projectId)).toEqual({
      ok: false,
      error: 'There are no Shorts to plan again.',
    })
  })

  it('says to reload when the approval cannot be taken back', async () => {
    await finished()
    const next = await proposed()
    removalFails.on = true
    unstampFails.on = true

    expect(await approveTalkingPoints(projectId, next.version)).toEqual({
      ok: false,
      error:
        'The current Shorts were not removed, and the approval may have gone through. ' +
        'Reload the page before you press anything else.',
    })
    expect(await titles()).toHaveLength(3)
  })

  it('removes nothing, and so cannot fail at it, on a first approval', async () => {
    const points = [point(1), point(2), point(3)]
    const row = await set(points)
    await setProjectStage(db, projectId, {
      stage: 'shorts',
      stageStatus: 'awaiting_review',
      shortsPhase: 'points',
    })
    removalFails.on = true

    expect(await approveTalkingPoints(projectId, row.version)).toEqual({ ok: true })
    expect(await state()).toEqual(['shorts', 'running', 'scripts'])
  })

  it('walks the first use: five old Shorts on a science film become a study set of three', async () => {
    // Five built Shorts from a set with no format, as made before there were formats.
    const { points } = await finished(5)
    expect(points.every((each) => each.format === undefined)).toBe(true)
    science.on = true

    expect(await planShortsAgain(projectId)).toEqual({ ok: true })
    const request = sent()[0]!
    const engine = new InngestTestEngine({ function: talkingPointsRunner })
    const { result } = await engine.execute({
      events: [{ name: request.name as string, data: request.data as Record<string, unknown> }],
    })
    expect(result).toMatchObject({ outcome: 'proposed', version: 2 })
    // The test engine never sends the event that closes a run in the mirror.
    await truncateRunMirror(db)
    forgetRunRows()
    const next = (await latestTalkingPointSet(db, projectId))!
    expect(next.points.map((each) => each.format)).toEqual(['study', 'study', 'study'])
    expect(await titles()).toHaveLength(5)
    send.mockClear()

    expect(await approveTalkingPoints(projectId, next.version)).toEqual({ ok: true })

    expect(await titles()).toEqual([])
    for (const old of points) expect(await shortForPoint(db, projectId, old.id)).toBeUndefined()
    expect(sent().map((event) => event.name)).toEqual(
      Array(3).fill('shorts/point.script.requested'),
    )
    expect(await state()).toEqual(['shorts', 'running', 'scripts'])
  })
})
