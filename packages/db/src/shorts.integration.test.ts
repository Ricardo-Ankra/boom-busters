import { newId } from '@boom-busters/schemas'
import { sql as dsql, eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import { FIXTURE_PROJECT_ID, fixtureCase, fixtureProject } from './fixtures'
import { addNotice, listProjectNotices } from './notices'
import { claimShortsReplan, getProject, setProjectStage } from './projects'
import { ensureRun, truncateRunMirror } from './runs'
import { ensurePublishRecord, getPublishRecord, updatePublishRecord } from './publish'
import { cases, projects, publishRecords, renders, scripts, shorts } from './schema'
import {
  claimPointWork,
  getShort,
  insertShort,
  latestShortsCandidates,
  pointShortsInTheWay,
  removeReplacedPointShorts,
  isAssembledShort,
  listShorts,
  releasePointWork,
  savePointShotChoice,
  settlePointWork,
  shortForPoint,
  touchPointWork,
  updateShort,
} from './shorts'
import { requireTestDatabase } from './test-database'

/**
 * Shorts bookkeeping against a real database: rows are per-Short being made,
 * renderId points at the render of the CURRENT configuration, and the
 * candidates come from the latest script version only.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

const CHAPTER = '01HQ0000000000000000000CH1'

suite('shorts bookkeeping', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  beforeEach(async () => {
    await db.execute(dsql`truncate table ${cases} restart identity cascade`)
    await ensureFirstChannel(db)
    await db.insert(cases).values(fixtureCase)
    await db.insert(projects).values(fixtureProject)
  })

  afterAll(async () => {
    await sql.end()
  })

  it('creates, lists in creation order, and edits a Short', async () => {
    const first = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'The audit that lied',
      segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 1 },
    })
    expect(first.ending).toBe('cta')
    expect(first.relatedLinkChecked).toBe(false)

    await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Nine days',
      segmentRef: { chapterId: CHAPTER, fromParagraph: 2, toParagraph: 2 },
      ending: 'loop',
    })

    const listed = await listShorts(db, FIXTURE_PROJECT_ID)
    expect(listed.map((row) => row.title)).toEqual(['The audit that lied', 'Nine days'])
    expect(listed[1]?.ending).toBe('loop')

    await updateShort(db, first.id, {
      title: 'The audit',
      description: 'How EY missed €1.9bn.',
      relatedLinkChecked: true,
    })
    const edited = await getShort(db, first.id)
    expect(edited?.title).toBe('The audit')
    expect(edited?.description).toBe('How EY missed €1.9bn.')
    expect(edited?.relatedLinkChecked).toBe(true)
  })

  it('nulling renderId marks the configuration unrendered without losing the row', async () => {
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'x',
      segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
    })
    await updateShort(db, short.id, { renderId: '01HQ00000000000000000000RD' })
    expect((await getShort(db, short.id))?.renderId).toBe('01HQ00000000000000000000RD')

    await updateShort(db, short.id, { renderId: null, ending: 'loop' })
    const toggled = await getShort(db, short.id)
    expect(toggled?.renderId).toBeNull()
    expect(toggled?.ending).toBe('loop')
  })

  it('latestShortsCandidates reads the newest script version only', async () => {
    const candidate = (n: number) => ({
      chapterIndex: 0,
      startSentence: `Start ${n}.`,
      endSentence: `End ${n}.`,
      hookRationale: 'A number that stops the thumb dead.',
    })
    await db.insert(scripts).values({
      projectId: FIXTURE_PROJECT_ID,
      version: 1,
      shortsCandidates: [candidate(1)],
    })
    await db.insert(scripts).values({
      projectId: FIXTURE_PROJECT_ID,
      version: 2,
      shortsCandidates: [candidate(2), candidate(3)],
    })

    const candidates = await latestShortsCandidates(db, FIXTURE_PROJECT_ID)
    expect(candidates.map((c) => c.startSentence)).toEqual(['Start 2.', 'Start 3.'])
  })

  it('a project with no script has no candidates, not an error', async () => {
    expect(await latestShortsCandidates(db, FIXTURE_PROJECT_ID)).toEqual([])
  })

  it('a point Short round-trips its five point columns and is found by point id', async () => {
    const pointId = '01HQ0000000000000000000P01'
    const script = {
      title: 'The audit that lied',
      scriptVersion: 2,
      pointId,
      paragraphs: [
        { phase: 'hook' as const, text: 'Nobody checked the one number.', chapterIndex: 0 },
      ],
    }
    const voice = { scriptVersion: 2, paragraphs: [] }
    const plan = { shots: [], plannedFor: { scriptVersion: 2, voiceHash: 'abc' } }
    const fetches = { candidates: [], state: null }
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'The audit that lied',
      segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
      kind: 'point',
      pointId,
      pointScript: script,
    })
    expect(short.kind).toBe('point')
    expect(short.pointId).toBe(pointId)
    expect(short.pointVoice).toBeNull()

    await updateShort(db, short.id, {
      pointVoice: voice,
      pointPlan: plan,
      pointFetches: fetches,
    })
    const stored = await getShort(db, short.id)
    expect(stored?.pointScript).toEqual(script)
    expect(stored?.pointVoice).toEqual(voice)
    expect(stored?.pointPlan).toEqual(plan)
    expect(stored?.pointFetches).toEqual(fetches)

    expect((await shortForPoint(db, FIXTURE_PROJECT_ID, pointId))?.id).toBe(short.id)
    expect(
      await shortForPoint(db, FIXTURE_PROJECT_ID, '01HQ0000000000000000000P02'),
    ).toBeUndefined()
  })

  it('lists a point Short only once its master is compiled; shortForPoint still finds the draft', async () => {
    const pointId = '01HQ0000000000000000000P03'
    const draft = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Draft',
      segmentRef: { chapterId: '0P01NTP01NTP01NTP01NTP01NT', fromParagraph: 0, toParagraph: 4 },
      kind: 'point',
      pointId,
    })
    expect(isAssembledShort(draft)).toBe(false)
    expect((await listShorts(db, FIXTURE_PROJECT_ID)).map((row) => row.id)).not.toContain(draft.id)
    expect((await shortForPoint(db, FIXTURE_PROJECT_ID, pointId))?.id).toBe(draft.id)

    await updateShort(db, draft.id, { sourceTimeline: { version: 1 } })
    const done = await shortForPoint(db, FIXTURE_PROJECT_ID, pointId)
    expect(isAssembledShort(done!)).toBe(true)
    expect((await listShorts(db, FIXTURE_PROJECT_ID)).map((row) => row.id)).toContain(draft.id)
  })
  describe('the point studio claim', () => {
    const farPast = new Date('2000-01-01T00:00:00Z')
    const draftPoint = () =>
      insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'Claim me',
        segmentRef: { chapterId: '0P01NTP01NTP01NTP01NTP01NT', fromParagraph: 0, toParagraph: 4 },
        kind: 'point',
        pointId: '01HQ0000000000000000000P09',
      })

    it('is won by exactly one of two presses and refused while the work is fresh', async () => {
      const row = await draftPoint()
      const cutoff = new Date(Date.now() - 10 * 60 * 1000)

      const results = await Promise.all([
        claimPointWork(db, row.id, 'plan', cutoff),
        claimPointWork(db, row.id, 'plan', cutoff),
      ])

      expect(results.filter(Boolean)).toHaveLength(1)
      expect((await getShort(db, row.id))?.pointFetches).toMatchObject({
        candidates: [],
        state: { state: 'fetching', what: 'plan' },
      })
      expect(await claimPointWork(db, row.id, 'voice', cutoff)).toBe(false)
    })

    it('may be won again once the work is older than the cooldown', async () => {
      const row = await draftPoint()
      expect(await claimPointWork(db, row.id, 'still', farPast)).toBe(true)

      // The cutoff is now in the future of the claim's startedAt: it is stale.
      expect(await claimPointWork(db, row.id, 'still', new Date(Date.now() + 60_000))).toBe(true)
    })

    it('holds a re-plan to its own, later limit, by the kind of work in the slot (decision 476)', async () => {
      const row = await draftPoint()
      const past = new Date(Date.now() + 60_000)
      const limits = { default: past, plan: farPast }
      expect(await claimPointWork(db, row.id, 'plan', limits)).toBe(true)
      // A re-plan in the slot is held by its own limit, which has not passed.
      expect(await claimPointWork(db, row.id, 'voice', limits)).toBe(false)
      expect(await claimPointWork(db, row.id, 'voice', { default: past, plan: past })).toBe(true)
      // A re-voice in the slot is held by the default, which has passed.
      expect(await claimPointWork(db, row.id, 'plan', limits)).toBe(true)
    })

    it("refreshes a re-plan's hold only while that re-plan holds the slot (decision 476)", async () => {
      const row = await draftPoint()
      expect(await claimPointWork(db, row.id, 'plan', farPast)).toBe(true)
      await updateShort(db, row.id, {
        pointFetches: {
          candidates: [],
          state: { state: 'fetching', what: 'plan', startedAt: '2020-01-01T00:00:00.000Z' },
        },
      })
      await touchPointWork(db, row.id, 'plan')
      const touched = (await getShort(db, row.id))?.pointFetches as {
        state: { startedAt: string }
      }
      expect(Date.now() - Date.parse(touched.state.startedAt)).toBeLessThan(60_000)

      // Another kind of work, or a stored failure, is left exactly as it is.
      await touchPointWork(db, row.id, 'voice')
      expect((await getShort(db, row.id))?.pointFetches).toEqual(touched)
      await settlePointWork(db, row.id, { state: 'failed', what: 'plan', reason: 'it broke' })
      await touchPointWork(db, row.id, 'plan')
      expect((await getShort(db, row.id))?.pointFetches).toMatchObject({
        state: { state: 'failed', what: 'plan', reason: 'it broke' },
      })
    })

    it('settles to null or to failed words without touching the stored pool', async () => {
      const row = await draftPoint()
      await updateShort(db, row.id, {
        pointFetches: { candidates: [], state: null },
      })
      expect(await claimPointWork(db, row.id, 'voice', farPast)).toBe(true)

      await settlePointWork(db, row.id, { state: 'failed', what: 'voice', reason: 'it broke' })
      expect((await getShort(db, row.id))?.pointFetches).toEqual({
        candidates: [],
        state: { state: 'failed', what: 'voice', reason: 'it broke' },
      })
      // A failed state is not work in flight: the next press may claim it.
      expect(await claimPointWork(db, row.id, 'voice', farPast)).toBe(true)
      await settlePointWork(db, row.id, null)
      expect((await getShort(db, row.id))?.pointFetches).toEqual({ candidates: [], state: null })
    })

    it('releases only an assemble claim and leaves every other state alone', async () => {
      const row = await draftPoint()
      expect(await claimPointWork(db, row.id, 'assemble', farPast)).toBe(true)
      await releasePointWork(db, row.id, 'assemble')
      expect((await getShort(db, row.id))?.pointFetches).toEqual({ candidates: [], state: null })

      for (const what of ['voice', 'plan', 'still'] as const) {
        expect(await claimPointWork(db, row.id, what, farPast)).toBe(true)
        await releasePointWork(db, row.id, 'assemble')
        expect((await getShort(db, row.id))?.pointFetches?.state).toMatchObject({
          state: 'fetching',
          what,
        })
        await settlePointWork(db, row.id, null)
      }

      await settlePointWork(db, row.id, { state: 'failed', what: 'plan', reason: 'it broke' })
      await releasePointWork(db, row.id, 'assemble')
      expect((await getShort(db, row.id))?.pointFetches?.state).toMatchObject({ state: 'failed' })

      const bare = await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'No record',
        segmentRef: { chapterId: '0P01NTP01NTP01NTP01NTP01NT', fromParagraph: 0, toParagraph: 4 },
        kind: 'point',
        pointId: '01HQ0000000000000000000P10',
      })
      await releasePointWork(db, bare.id, 'assemble')
      expect((await getShort(db, bare.id))?.pointFetches).toBeNull()
    })

    it('clears a point Short back to a draft with null records', async () => {
      const row = await draftPoint()
      await updateShort(db, row.id, { sourceTimeline: { version: 1 } })
      await updateShort(db, row.id, { sourceTimeline: null, pointScript: null, renderId: null })
      expect(isAssembledShort((await getShort(db, row.id))!)).toBe(false)
    })

    it('stores a shot choice only on the plan that was read, touching just its candidate', async () => {
      const row = await draftPoint()
      const plan = { shots: [{ n: 1 }] } as never
      const pool = (...ids: string[]) => ({
        candidates: ids.map((id) => ({ id, url: `https://x/${id}` })),
        state: null,
      })
      await updateShort(db, row.id, { pointPlan: plan, pointFetches: pool('a', 'b') as never })
      // Another action's claim and a candidate added while the picture downloaded.
      expect(await claimPointWork(db, row.id, 'plan', new Date(0))).toBe(true)
      await db.execute(
        dsql`update shorts set point_fetches = jsonb_set(point_fetches, '{candidates}', point_fetches -> 'candidates' || '[{"id":"c"}]'::jsonb) where id = ${row.id}`,
      )

      const chosen = { shots: [{ n: 2 }] } as never
      expect(
        await savePointShotChoice(db, row.id, {
          expectedPlan: plan,
          plan: chosen,
          settled: { id: 'a', url: 'https://x/a', r2Key: 'stored/a' },
        }),
      ).toBe(true)
      const after = await getShort(db, row.id)
      expect(after?.pointPlan).toEqual(chosen)
      expect(after?.pointFetches).toEqual({
        candidates: [
          { id: 'a', url: 'https://x/a', r2Key: 'stored/a' },
          { id: 'b', url: 'https://x/b' },
          { id: 'c' },
        ],
        state: expect.objectContaining({ state: 'fetching', what: 'plan' }),
      })

      // The plan has moved on since it was read: refused, nothing written.
      expect(
        await savePointShotChoice(db, row.id, { expectedPlan: plan, plan: { shots: [] } as never }),
      ).toBe(false)
      expect((await getShort(db, row.id))?.pointPlan).toEqual(chosen)
    })

    it('appends an added candidate once, keeps the work state, and holds the pool cap', async () => {
      const row = await draftPoint()
      const plan = { shots: [{ n: 1 }] } as never
      await updateShort(db, row.id, { pointPlan: plan })
      expect((await getShort(db, row.id))?.pointFetches).toBeNull()
      // No pool yet: one is made around the upload.
      expect(
        await savePointShotChoice(db, row.id, {
          expectedPlan: plan,
          plan,
          added: { id: 'up', r2Key: 'u/1' },
        }),
      ).toBe(true)
      expect((await getShort(db, row.id))?.pointFetches).toEqual({
        candidates: [{ id: 'up', r2Key: 'u/1' }],
        state: null,
      })

      // A full pool with a claim on it: the oldest drops, the same id is replaced.
      const full = Array.from({ length: 60 }, (_, index) => ({ id: `c${index}` }))
      await updateShort(db, row.id, {
        pointFetches: { candidates: [...full.slice(1), { id: 'up' }], state: null } as never,
      })
      expect(await claimPointWork(db, row.id, 'plan', new Date(0))).toBe(true)
      expect(
        await savePointShotChoice(db, row.id, {
          expectedPlan: plan,
          plan,
          added: { id: 'up', r2Key: 'u/2' },
        }),
      ).toBe(true)
      const after = (await getShort(db, row.id))?.pointFetches
      expect(after?.candidates).toHaveLength(60)
      expect(after?.candidates[0]).toEqual({ id: 'c1' })
      expect(after?.candidates.at(-1)).toEqual({ id: 'up', r2Key: 'u/2' })
      expect(after?.candidates.filter((entry) => entry.id === 'up')).toHaveLength(1)
      expect(after?.state).toMatchObject({ state: 'fetching', what: 'plan' })

      await updateShort(db, row.id, {
        pointFetches: { candidates: [...full], state: null } as never,
      })
      expect(
        await savePointShotChoice(db, row.id, { expectedPlan: plan, plan, added: { id: 'new' } }),
      ).toBe(true)
      const capped = (await getShort(db, row.id))?.pointFetches?.candidates
      expect(capped).toHaveLength(60)
      expect(capped?.[0]).toEqual({ id: 'c1' })
      expect(capped?.at(-1)).toEqual({ id: 'new' })
    })
  })
})

/**
 * Planning a film's Shorts again deletes the owner's work, so what is in the
 * way and what goes are asked of the database, on a project of its own.
 */
suite('planning a film\u2019s Shorts again', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 4 })
  let projectId = ''

  beforeEach(async () => {
    await db.execute(dsql`truncate table ${cases} restart identity cascade`)
    await ensureFirstChannel(db)
    await db.insert(cases).values(fixtureCase)
    projectId = newId()
    await db.insert(projects).values({ ...fixtureProject, id: projectId })
    // A live publish run of any film counts, so none may be left over.
    await truncateRunMirror(db)
  })

  afterEach(async () => {
    await truncateRunMirror(db)
  })

  afterAll(async () => {
    await sql.end()
  })

  const HOUR = 60 * 60_000

  async function short(title: string, extra: { pointId?: string; kind?: 'teaser' } = {}) {
    return insertShort(db, {
      projectId,
      title,
      segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
      ...(extra.pointId ? { kind: 'point' as const, pointId: extra.pointId } : {}),
      ...(extra.kind ? { kind: extra.kind } : {}),
      sourceTimeline: {},
    })
  }

  async function record(shortId: string, patch: Parameters<typeof updatePublishRecord>[2] = {}) {
    const row = await ensurePublishRecord(db, 'short', shortId)
    await updatePublishRecord(db, row.id, patch)
    return row.id
  }

  it.each(['scheduled', 'uploading', 'uploaded', 'live'] as const)(
    'a %s point Short is in the way',
    async (status) => {
      const row = await short('Held', { pointId: 'p1' })
      await record(row.id, { status })
      expect(await pointShortsInTheWay(db, projectId)).toEqual([
        { shortId: row.id, title: 'Held', status },
      ])
    },
  )

  it('any record with a video on YouTube is in the way, a failed one included', async () => {
    const failed = await short('Failed with a video', { pointId: 'p1' })
    await record(failed.id, { status: 'failed', youtubeVideoId: 'abc' })
    const draft = await short('Draft with a video', { pointId: 'p2' })
    await record(draft.id, { youtubeVideoId: 'def' })
    expect((await pointShortsInTheWay(db, projectId)).map((row) => row.title)).toEqual([
      'Failed with a video',
      'Draft with a video',
    ])
  })

  it('a draft, a refused draft and a failed upload with no video are not', async () => {
    const draft = await short('Draft', { pointId: 'p1' })
    await record(draft.id)
    const failed = await short('Failed', { pointId: 'p2' })
    await record(failed.id, { status: 'failed', publishAt: new Date(Date.now() + HOUR) })
    const refused = await short('Refused', { pointId: 'p3' })
    await record(refused.id, {
      publishAt: new Date(Date.now() + HOUR),
      error: { message: 'No finished render.' },
    })
    const passed = await short('Slot passed', { pointId: 'p4' })
    await record(passed.id, { publishAt: new Date(Date.now() - HOUR) })
    expect(await pointShortsInTheWay(db, projectId)).toEqual([])
  })

  it('a draft whose upload is on its way is in the way: a slot ahead, or asleep on the budget', async () => {
    const slotted = await short('Slotted', { pointId: 'p1' })
    await record(slotted.id, { publishAt: new Date(Date.now() + HOUR) })
    const queued = await short('Queued', { pointId: 'p2' })
    await record(queued.id, {
      publishAt: new Date(),
      metadata: { uploadWaitsUntil: new Date(Date.now() + HOUR).toISOString() },
    })
    expect((await pointShortsInTheWay(db, projectId)).map((row) => row.title)).toEqual([
      'Slotted',
      'Queued',
    ])
  })

  const MINUTE = 60_000
  const waits = (offset: number) => ({
    metadata: { uploadWaitsUntil: new Date(Date.now() + offset).toISOString() },
  })
  const error = { message: 'YouTube takes no more uploads today.' }

  async function anotherFilmUploading() {
    const other = newId()
    await db.insert(projects).values({ ...fixtureProject, id: other })
    await ensureRun(db, { inngestRunId: newId(), functionName: 'publish-runner', projectId: other })
  }

  const held = async () => (await pointShortsInTheWay(db, projectId)).map((row) => row.title)

  it('a deferred upload is in the way while its wait is ahead, whatever error it carries', async () => {
    const row = await short('Deferred', { pointId: 'p1' })
    await record(row.id, { publishAt: new Date(Date.now() - HOUR), error, ...waits(10 * MINUTE) })
    expect(await pointShortsInTheWay(db, projectId)).toEqual([
      { shortId: row.id, title: 'Deferred', status: 'draft' },
    ])
    expect(await removeReplacedPointShorts(db, projectId, ['new1'])).toEqual({
      removed: 0,
      inTheWay: ['Deferred'],
    })
  })

  it('a deferred upload that has just woken is in the way, running or not yet mirrored', async () => {
    const row = await short('Woken', { pointId: 'p1' })
    await record(row.id, {
      publishAt: new Date(Date.now() - HOUR),
      error,
      ...waits(-5 * MINUTE),
    })
    expect(await held()).toEqual(['Woken'])

    await anotherFilmUploading()
    expect(await held()).toEqual(['Woken'])
  })

  it('a deferred upload queued long after it woke is in the way while any upload runs', async () => {
    const row = await short('Queued behind', { pointId: 'p1' })
    await record(row.id, {
      publishAt: new Date(Date.now() - HOUR),
      error,
      ...waits(-20 * MINUTE),
    })
    // Nothing is running, so the wait was left behind: it blocks nothing.
    expect(await held()).toEqual([])

    await anotherFilmUploading()
    expect(await held()).toEqual(['Queued behind'])
    expect(await removeReplacedPointShorts(db, projectId, ['new1'])).toEqual({
      removed: 0,
      inTheWay: ['Queued behind'],
    })
  })

  it('a Publish now waiting its turn is in the way for a quarter of an hour', async () => {
    const fresh = await short('Just pressed', { pointId: 'p1' })
    await record(fresh.id, { publishAt: new Date(Date.now() - 14 * MINUTE) })
    const old = await short('Long ago', { pointId: 'p2' })
    await record(old.id, { publishAt: new Date(Date.now() - 16 * MINUTE) })
    expect((await pointShortsInTheWay(db, projectId)).map((row) => row.title)).toEqual([
      'Just pressed',
    ])
  })

  it('a Publish now waiting behind another film\u2019s upload is in the way', async () => {
    const waiting = await short('Waiting its turn', { pointId: 'p1' })
    await record(waiting.id, { publishAt: new Date(Date.now() - 20 * MINUTE) })
    const refused = await short('Refused', { pointId: 'p2' })
    await record(refused.id, { publishAt: new Date(Date.now() - HOUR), error })
    const untouched = await short('Never sent', { pointId: 'p3' })
    await record(untouched.id)
    expect(await held()).toEqual([])

    await anotherFilmUploading()
    expect(await held()).toEqual(['Waiting its turn'])
    expect(await removeReplacedPointShorts(db, projectId, ['new1'])).toEqual({
      removed: 0,
      inTheWay: ['Waiting its turn'],
    })
  })

  it('an excerpt or a teaser is never in the way, and kept points are not asked about', async () => {
    const teaser = await short('Teaser', { kind: 'teaser' })
    await record(teaser.id, { status: 'live' })
    const kept = await short('Kept', { pointId: 'p1' })
    await record(kept.id, { status: 'live' })
    expect(await pointShortsInTheWay(db, projectId, ['p1'])).toEqual([])
  })

  it('removes nothing while one of the replaced Shorts is in the way', async () => {
    const free = await short('Free', { pointId: 'old1' })
    const freeRecord = await record(free.id)
    const held = await short('Held', { pointId: 'old2' })
    await record(held.id, { status: 'scheduled' })
    await addNotice(
      db,
      { projectId, subject: 'short', subjectId: free.id },
      { kind: 'stopped', message: 'Note' },
    )

    expect(await removeReplacedPointShorts(db, projectId, ['new1'])).toEqual({
      removed: 0,
      inTheWay: ['Held'],
    })
    expect(await getShort(db, free.id)).toBeDefined()
    expect((await getPublishRecord(db, 'short', free.id))?.id).toBe(freeRecord)
    expect(await listProjectNotices(db, projectId)).toHaveLength(1)
  })

  it('removes the replaced point Shorts with their records, renders and notes, and nothing else', async () => {
    const draft = await short('Draft record', { pointId: 'old1' })
    await record(draft.id)
    const failed = await short('Failed record', { pointId: 'old2' })
    await record(failed.id, { status: 'failed' })
    const unbuilt = await insertShort(db, {
      projectId,
      title: 'Half built',
      segmentRef: { chapterId: CHAPTER, fromParagraph: 0, toParagraph: 0 },
      kind: 'point',
      pointId: 'old3',
    })
    await db
      .insert(renders)
      .values({ projectId, shortId: draft.id, timelineVersion: 1, kind: 'short' })
    const kept = await short('Kept', { pointId: 'new1' })
    const teaser = await short('Teaser', { kind: 'teaser' })
    await record(teaser.id, { status: 'live' })
    const excerpt = await short('Excerpt')
    await record(excerpt.id)
    const master = await ensurePublishRecord(db, 'master', projectId)
    await updatePublishRecord(db, master.id, { status: 'scheduled', publishAt: new Date() })
    for (const subjectId of [draft.id, 'old1', 'old-skipped', excerpt.id, 'new1']) {
      await addNotice(
        db,
        { projectId, subject: 'short', subjectId },
        { kind: 'skipped', message: subjectId },
      )
    }

    expect(await removeReplacedPointShorts(db, projectId, ['new1'])).toEqual({
      removed: 3,
      inTheWay: [],
    })

    const left = await db.select().from(shorts).where(eq(shorts.projectId, projectId))
    expect(left.map((row) => row.id).sort()).toEqual([kept.id, teaser.id, excerpt.id].sort())
    expect(await getShort(db, unbuilt.id)).toBeUndefined()
    // Records are not cascaded with a project, so ask by target.
    expect(await getPublishRecord(db, 'short', draft.id)).toBeUndefined()
    expect(await getPublishRecord(db, 'short', failed.id)).toBeUndefined()
    expect((await getPublishRecord(db, 'short', teaser.id))?.status).toBe('live')
    expect((await getPublishRecord(db, 'short', excerpt.id))?.status).toBe('draft')
    expect((await getPublishRecord(db, 'master', projectId))?.status).toBe('scheduled')
    expect(await db.select().from(renders)).toEqual([])
    const open = await listProjectNotices(db, projectId)
    // The skip of a point that never got a Short goes only when its id is named.
    expect(open.map((notice) => notice.subjectId).sort()).toEqual(
      [excerpt.id, 'new1', 'old-skipped'].sort(),
    )
  })

  it('removes nothing when no point is named to keep', async () => {
    const row = await short('Old', { pointId: 'old1' })
    expect(await removeReplacedPointShorts(db, projectId, [])).toEqual({
      removed: 0,
      inTheWay: [],
    })
    expect(await getShort(db, row.id)).toBeDefined()
  })

  it('a schedule press landing while the removal waits for the row keeps every Short', async () => {
    const free = await short('Free', { pointId: 'old1' })
    const raced = await short('Raced', { pointId: 'old2' })
    const recordId = await record(raced.id)

    // The upload claim holds the record's row; the removal must wait for it
    // and then see what it wrote, never delete underneath it.
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let claimed!: () => void
    const locked = new Promise<void>((resolve) => (claimed = resolve))
    const claim = db.transaction(async (tx) => {
      await tx
        .update(publishRecords)
        .set({ status: 'uploading' })
        .where(eq(publishRecords.id, recordId))
      claimed()
      await held
    })
    await locked
    const removal = removeReplacedPointShorts(db, projectId, ['new1'])
    await new Promise((resolve) => setTimeout(resolve, 200))
    release()
    await claim

    expect(await removal).toEqual({ removed: 0, inTheWay: ['Raced'] })
    expect(await getShort(db, free.id)).toBeDefined()
  })

  describe('claimShortsReplan', () => {
    it.each([
      ['shorts', 'awaiting_review', 'review'],
      ['shorts', 'failed', 'review'],
      ['publish', 'awaiting_review', 'review'],
      ['publish', 'awaiting_review', null],
      ['done', 'approved', 'review'],
    ] as const)(
      'takes a project at %s, %s back to the talking points',
      async (stage, status, phase) => {
        await setProjectStage(db, projectId, { stage, stageStatus: status, shortsPhase: phase })
        expect(await claimShortsReplan(db, projectId)).toBe(true)
        expect(await getProject(db, projectId)).toMatchObject({
          stage: 'shorts',
          stageStatus: 'running',
          shortsPhase: 'points',
        })
        // A second press finds nothing to claim.
        expect(await claimShortsReplan(db, projectId)).toBe(false)
      },
    )

    it.each([
      ['shorts', 'running', 'review'],
      ['shorts', 'queued', 'review'],
      ['shorts', 'awaiting_review', 'points'],
      ['shorts', 'awaiting_review', 'scripts'],
      ['assembly', 'awaiting_review', 'review'],
    ] as const)('leaves a project at %s, %s, %s alone', async (stage, status, phase) => {
      await setProjectStage(db, projectId, { stage, stageStatus: status, shortsPhase: phase })
      expect(await claimShortsReplan(db, projectId)).toBe(false)
      expect(await getProject(db, projectId)).toMatchObject({ stage, stageStatus: status })
    })
  })
})
