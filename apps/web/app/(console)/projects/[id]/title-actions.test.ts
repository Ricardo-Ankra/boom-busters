// @vitest-environment node

import {
  addTitleCandidate,
  addVariant,
  cases,
  channelBibles,
  channelForProject,
  channels,
  createCase,
  createChannel,
  createProjectFromCase,
  deleteProject,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  getPublishRecord,
  insertShort,
  listPlaces,
  listTitleCandidates,
  mergePublishMetadata,
  projects,
  publishRecords,
  requireTestDatabase,
  setTitleScores,
  thumbnails,
  titleCandidates,
  updatePublishRecord,
  updateWorkspace,
  vidiqCredits,
} from '@boom-busters/db'
import { mockTitleOptions } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, DEFAULT_WORKSPACE_SETTINGS } from '@boom-busters/schemas'
import type { SearchBrief } from '@boom-busters/schemas'
import type * as DbModule from '@boom-busters/db'
import { eq, inArray } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import {
  addTitle,
  chooseTitleAction,
  editTitle,
  removeTitle,
  scoreAllTitles,
  scoreTitle,
  suggestTitles,
  takeTitleOutAction,
} from './title-actions'

/**
 * The title candidate actions against the test database, in mock-provider
 * mode. Every test makes its own channel, project and publish record and
 * removes them in `finally`; the shared fixture project is only read.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

// The Nth read of the month's credits fails: the budget check is the first, each purchase another.
const creditsSeam = vi.hoisted(() => ({
  calls: 0,
  failOn: 0,
  message: 'the ledger is unreachable',
}))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>()
  return {
    ...original,
    vidiqCreditsThisMonth: (...args: Parameters<typeof original.vidiqCreditsThisMonth>) => {
      creditsSeam.calls += 1
      if (creditsSeam.calls === creditsSeam.failOn) throw new Error(creditsSeam.message)
      return original.vidiqCreditsThisMonth(...args)
    },
  }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

const keyword = (word: string) => ({
  keyword: word,
  volume: 50,
  competition: 40,
  overall: 50,
  estimatedMonthlySearch: 1000,
  growthPct: 0,
})
const BRIEF: SearchBrief = {
  subject: 'Wirecard',
  measuredAt: '2026-11-02T12:00:00.000Z',
  targetKeyword: keyword('wirecard scandal'),
  secondaryKeywords: [keyword('wirecard documentary')],
  searchedQuestions: [],
  outliers: [],
  titlePatterns: [],
  toldAlready: [],
  angleOptions: [],
  chosenAngle: null,
  formatKey: null,
  fit: null,
  searchedTitles: [],
  otherLanguages: [],
  recommendedAngle: null,
  recommendationReason: null,
  ownAngle: false,
}

const UPLOADING = 'The video is uploading. Wait for it to finish.'
const LOCKED = 'This is on YouTube or in a test. It can no longer change here.'
const MISSING_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'

type World = { channelId: string; caseId: string; projectId: string; recordId: string }

/** A channel, case, project and publish record of this test's own. */
async function makeWorld(options: { brief?: boolean } = {}): Promise<World> {
  const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
  const channel = await createChannel(db, {
    name: 'Title actions channel',
    handle: null,
    slug: `title-actions-${Math.random().toString(36).slice(2, 10)}`,
    settings: DEFAULT_SETTINGS,
    bible,
  })
  const kase = await createCase(db, {
    channelId: channel.id,
    title: 'Wirecard',
    category: 'collapse',
  })
  const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })
  if (options.brief !== false) {
    await db.update(projects).set({ searchBrief: BRIEF }).where(eq(projects.id, project.id))
  }
  const record = await ensurePublishRecord(db, 'master', project.id)
  return { channelId: channel.id, caseId: kase.id, projectId: project.id, recordId: record.id }
}

async function dropWorld(world: World, extraRecordIds: string[] = []): Promise<void> {
  await db.delete(vidiqCredits).where(eq(vidiqCredits.projectId, world.projectId))
  await db
    .delete(publishRecords)
    .where(inArray(publishRecords.id, [world.recordId, ...extraRecordIds]))
  await deleteProject(db, world.projectId)
  await db.delete(cases).where(eq(cases.id, world.caseId))
  await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, world.channelId))
  await db.delete(channelBibles).where(eq(channelBibles.channelId, world.channelId))
  await db.delete(channels).where(eq(channels.id, world.channelId))
}

async function makeShort(world: World) {
  const short = await insertShort(db, {
    projectId: world.projectId,
    title: 'Nine days',
    segmentRef: { chapterId: MISSING_ID, fromParagraph: 0, toParagraph: 0 },
  })
  const record = await ensurePublishRecord(db, 'short', short.id)
  return { short, record }
}

async function scored(recordId: string) {
  return (await listTitleCandidates(db, recordId)).filter((row) => row.score !== null)
}

async function credits(world: World) {
  return db.select().from(vidiqCredits).where(eq(vidiqCredits.projectId, world.projectId))
}

async function withWorld(
  options: { brief?: boolean },
  body: (world: World) => Promise<void>,
): Promise<void> {
  const world = await makeWorld(options)
  try {
    await body(world)
  } finally {
    const records = await db
      .select({ id: publishRecords.id })
      .from(publishRecords)
      .where(eq(publishRecords.channelId, world.channelId))
    await dropWorld(
      world,
      records.map((row) => row.id),
    )
  }
}

describeDb('the title actions', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
  })

  afterEach(async () => {
    creditsSeam.calls = 0
    creditsSeam.failOn = 0
    creditsSeam.message = 'the ledger is unreachable'
    vi.unstubAllEnvs()
    await updateWorkspace(db, DEFAULT_WORKSPACE_SETTINGS)
  })

  it('suggests eight candidates for a master and three for a Short', async () => {
    await withWorld({}, async (world) => {
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      const master = await listTitleCandidates(db, world.recordId)
      expect(master).toHaveLength(8)
      expect(master.every((row) => row.origin === 'search')).toBe(true)

      const { short, record } = await makeShort(world)
      expect(await suggestTitles('short', short.id)).toEqual({ ok: true })
      const candidates = await listTitleCandidates(db, record.id)
      expect(candidates).toHaveLength(3)
      expect(candidates.map((row) => row.text).sort()).toEqual(
        mockTitleOptions('Nine days', 3).sort(),
      )
    })
  })

  it('suggesting a title that exists keeps the existing row', async () => {
    await withWorld({}, async (world) => {
      const [first] = mockTitleOptions('Wirecard')
      const typed = await addTitleCandidate(db, world.recordId, {
        text: first!.toUpperCase(),
        origin: 'owner',
      })
      if (!typed.ok) throw new Error('setup failed')
      await setTitleScores(db, [{ id: typed.row.id, text: typed.row.text, score: 71 }], new Date())

      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      const rows = await listTitleCandidates(db, world.recordId)
      const kept = rows.find((row) => row.id === typed.row.id)
      expect(kept).toMatchObject({ origin: 'owner', score: 71, text: first!.toUpperCase() })
      expect(rows.filter((row) => row.text.toLowerCase() === first!.toLowerCase())).toHaveLength(1)
      expect(rows).toHaveLength(8)
    })
  })

  it('a second batch keeps the titles in the line-up and the typed ones', async () => {
    await withWorld({}, async (world) => {
      const seed = async (text: string, origin: 'search' | 'owner') => {
        const [row] = await db
          .insert(titleCandidates)
          .values({ publishRecordId: world.recordId, text, origin })
          .returning()
        return row!
      }
      // None of these words is among the mock's eight.
      const inLineUp = await seed('An earlier suggestion in the line-up', 'search')
      const typed = await seed('My own wording', 'owner')
      const stale = await seed('An earlier suggestion nobody used', 'search')
      const [thumb] = await db
        .insert(thumbnails)
        .values({
          publishRecordId: world.recordId,
          position: 0,
          source: 'generated',
          state: 'ready',
          pictureKey: 'picture.png',
          composedKey: 'composed.jpg',
        })
        .returning()
      expect(
        await addVariant(db, world.recordId, { thumbnailId: thumb!.id, titleId: inLineUp.id }),
      ).toEqual({ ok: true })

      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      const rows = await listTitleCandidates(db, world.recordId)
      const ids = rows.map((row) => row.id)
      expect(ids).toContain(inLineUp.id)
      expect(ids).toContain(typed.id)
      expect(ids).not.toContain(stale.id)
      const texts = rows.map((row) => row.text)
      for (const title of mockTitleOptions('Wirecard')) expect(texts).toContain(title)
      expect(rows).toHaveLength(10)
    })
  })

  it('scores every title that passed', async () => {
    await withWorld({}, async (world) => {
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      const rows = await scored(world.recordId)
      expect(rows.map((row) => row.text).sort()).toEqual(mockTitleOptions('Wirecard').sort())
      expect(rows.every((row) => row.scoredAt !== null)).toBe(true)
      expect(await credits(world)).toHaveLength(8)
      const stored = (await getPublishRecord(db, 'master', world.projectId))?.metadata as Record<
        string,
        unknown
      >
      expect(stored['titleScoreNote']).toBe('')
    })
  })

  it('a refused score keeps the titles and says why', async () => {
    await withWorld({}, async (world) => {
      await updateWorkspace(db, { ...DEFAULT_WORKSPACE_SETTINGS, vidiq: { monthlyCreditCap: 10 } })
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(8)
      expect(await scored(world.recordId)).toHaveLength(0)
      const stored = (await getPublishRecord(db, 'master', world.projectId))?.metadata as Record<
        string,
        unknown
      >
      // The month's ledger is shared, so only the start of the sentence is fixed.
      expect(stored['titleScoreNote']).toMatch(
        /^VidIQ did not score the titles: This run needs about 40 credits; \d+ are left of this month's cap of 10\.$/,
      )
      expect(await credits(world)).toHaveLength(0)
    })
  })

  it("adds the owner's title", async () => {
    await withWorld({}, async (world) => {
      expect(await addTitle('master', world.projectId, '  The   fall of Wirecard ')).toEqual({
        ok: true,
      })
      const [row] = await listTitleCandidates(db, world.recordId)
      expect(row).toMatchObject({ text: 'The fall of Wirecard', origin: 'owner', score: null })
    })
  })

  it('refuses words already in the list', async () => {
    await withWorld({}, async (world) => {
      await addTitle('master', world.projectId, 'The fall of Wirecard')
      expect(await addTitle('master', world.projectId, 'the FALL of wirecard')).toEqual({
        ok: false,
        error: 'That title is already in the list.',
      })
      expect(await addTitle('master', world.projectId, '   ')).toEqual({
        ok: false,
        error: 'Write a title first.',
      })
      expect(await addTitle('master', world.projectId, 'x'.repeat(101))).toEqual({
        ok: false,
        error: 'A title is at most 100 characters.',
      })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(1)
    })
  })

  it('refuses the 25th', async () => {
    await withWorld({}, async (world) => {
      for (let i = 0; i < 24; i += 1) {
        await addTitleCandidate(db, world.recordId, { text: `Title number ${i}`, origin: 'owner' })
      }
      expect(await addTitle('master', world.projectId, 'One too many')).toEqual({
        ok: false,
        error: '24 titles at most. Remove some first.',
      })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(24)
    })
  })

  it('says when the batch left some titles out', async () => {
    await withWorld({}, async (world) => {
      for (let i = 0; i < 20; i += 1) {
        await addTitleCandidate(db, world.recordId, { text: `Title number ${i}`, origin: 'owner' })
      }
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(24)
      const stored = (await getPublishRecord(db, 'master', world.projectId))?.metadata as Record<
        string,
        unknown
      >
      expect(stored['titleScoreNote']).toBe('4 suggested titles were left out: 24 titles at most.')
    })
  })

  it('editing clears the score', async () => {
    await withWorld({}, async (world) => {
      const added = await addTitleCandidate(db, world.recordId, {
        text: 'Old wording',
        origin: 'owner',
      })
      if (!added.ok) throw new Error('setup failed')
      await setTitleScores(db, [{ id: added.row.id, text: added.row.text, score: 66 }], new Date())

      expect(await editTitle(added.row.id, 'New wording')).toEqual({ ok: true })
      const [row] = await listTitleCandidates(db, world.recordId)
      expect(row).toMatchObject({ id: added.row.id, text: 'New wording', score: null })
      expect(row!.scoredAt).toBeNull()

      expect(await editTitle(MISSING_ID, 'Anything')).toEqual({ ok: false, error: 'Unknown title' })
      expect(await editTitle('not-an-id', 'Anything')).toEqual({
        ok: false,
        error: 'Unknown title',
      })
    })
  })

  it('refuses to edit or remove a title locked on a published video', async () => {
    await withWorld({}, async (world) => {
      const added = await addTitleCandidate(db, world.recordId, {
        text: 'On YouTube',
        origin: 'owner',
      })
      const spare = await addTitleCandidate(db, world.recordId, { text: 'Spare', origin: 'owner' })
      if (!added.ok || !spare.ok) throw new Error('setup failed')
      const [thumb] = await db
        .insert(thumbnails)
        .values({
          publishRecordId: world.recordId,
          position: 0,
          source: 'generated',
          state: 'ready',
          pictureKey: 'picture.png',
          composedKey: 'composed.jpg',
        })
        .returning()
      await addVariant(db, world.recordId, { thumbnailId: thumb!.id, titleId: added.row.id })
      await updatePublishRecord(db, world.recordId, { status: 'live' })

      expect(await editTitle(added.row.id, 'Changed')).toEqual({ ok: false, error: LOCKED })
      expect(await removeTitle(added.row.id)).toEqual({ ok: false, error: LOCKED })
      const rows = await listTitleCandidates(db, world.recordId)
      expect(rows.find((row) => row.id === added.row.id)?.text).toBe('On YouTube')

      // A title no variant uses still comes out of a live video's list.
      expect(await removeTitle(spare.row.id)).toEqual({ ok: true })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(1)
    })
  })

  it('refuses to remove a title in the line-up while the video is a draft', async () => {
    await withWorld({}, async (world) => {
      const added = await addTitleCandidate(db, world.recordId, { text: 'Used', origin: 'owner' })
      if (!added.ok) throw new Error('setup failed')
      const [thumb] = await db
        .insert(thumbnails)
        .values({
          publishRecordId: world.recordId,
          position: 0,
          source: 'generated',
          state: 'ready',
          pictureKey: 'picture.png',
          composedKey: 'composed.jpg',
        })
        .returning()
      await addVariant(db, world.recordId, { thumbnailId: thumb!.id, titleId: added.row.id })
      expect(await removeTitle(added.row.id)).toEqual({
        ok: false,
        error: 'That title is in the line-up. Take it out first.',
      })
    })
  })

  it('suggests titles for a video that is already live', async () => {
    await withWorld({ brief: false }, async (world) => {
      await updatePublishRecord(db, world.recordId, { status: 'live' })
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(8)
      expect(await addTitle('master', world.projectId, 'One more')).toEqual({ ok: true })
    })
  })

  it('refuses while uploading', async () => {
    await withWorld({}, async (world) => {
      await updatePublishRecord(db, world.recordId, { status: 'uploading' })
      const added = await addTitleCandidate(db, world.recordId, { text: 'Held', origin: 'owner' })
      if (!added.ok) throw new Error('setup failed')
      expect(await suggestTitles('master', world.projectId)).toEqual({
        ok: false,
        error: UPLOADING,
      })
      expect(await addTitle('master', world.projectId, 'Another')).toEqual({
        ok: false,
        error: UPLOADING,
      })
      expect(await editTitle(added.row.id, 'Changed')).toEqual({ ok: false, error: UPLOADING })
      expect(await removeTitle(added.row.id)).toEqual({ ok: false, error: UPLOADING })
      expect(await scoreTitle(added.row.id)).toEqual({ ok: false, error: UPLOADING })
      expect(await scoreAllTitles('master', world.projectId)).toEqual({
        ok: false,
        error: UPLOADING,
      })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(1)
    })
  })

  it('scores one planned title', async () => {
    await withWorld({}, async (world) => {
      const planned = await addTitleCandidate(db, world.recordId, {
        text: 'Planned with a thumbnail',
        origin: 'thumbnail',
      })
      if (!planned.ok) throw new Error('setup failed')
      expect(await scoreTitle(planned.row.id)).toEqual({ ok: true })
      const [row] = await listTitleCandidates(db, world.recordId)
      expect(row!.score).not.toBeNull()
      expect(row!.scoredAt).not.toBeNull()
      expect(await credits(world)).toHaveLength(1)

      expect(await scoreTitle(planned.row.id)).toEqual({
        ok: false,
        error: 'That title is already scored.',
      })
      expect(await credits(world)).toHaveLength(1)
    })
  })

  it("scores a film's titles without a search brief (decision 579)", async () => {
    await withWorld({ brief: false }, async (world) => {
      const added = await addTitleCandidate(db, world.recordId, { text: 'Plain', origin: 'owner' })
      if (!added.ok) throw new Error('setup failed')
      expect(await scoreTitle(added.row.id)).toEqual({ ok: true })
      await addTitleCandidate(db, world.recordId, { text: 'Another', origin: 'owner' })
      expect(await scoreAllTitles('master', world.projectId)).toEqual({ ok: true })
      const rows = await credits(world)
      expect(rows).toHaveLength(2)
      expect(rows.every((row) => (row.args as { type?: string }).type === 'long')).toBe(true)
    })
  })

  it("scores a Short's typed title, and Score all, without a search brief (decision 565)", async () => {
    await withWorld({ brief: false }, async (world) => {
      const { short, record } = await makeShort(world)
      expect(await addTitle('short', short.id, 'Typed for the Short')).toEqual({ ok: true })
      expect(await addTitle('short', short.id, 'Another one typed')).toEqual({ ok: true })
      const [first] = await listTitleCandidates(db, record.id)
      expect(await scoreTitle(first!.id)).toEqual({ ok: true })
      expect(await scoreAllTitles('short', short.id)).toEqual({ ok: true })
      expect(await scored(record.id)).toHaveLength(2)
      expect(await credits(world)).toHaveLength(2)
    })
  })

  it('score all buys only the unscored', async () => {
    await withWorld({}, async (world) => {
      const ids: string[] = []
      for (const text of ['First', 'Second', 'Third']) {
        const added = await addTitleCandidate(db, world.recordId, { text, origin: 'owner' })
        if (!added.ok) throw new Error('setup failed')
        ids.push(added.row.id)
      }
      await setTitleScores(db, [{ id: ids[0]!, text: 'First', score: 40 }], new Date())

      expect(await scoreAllTitles('master', world.projectId)).toEqual({ ok: true })
      expect(await credits(world)).toHaveLength(2)
      const rows = await listTitleCandidates(db, world.recordId)
      expect(rows.every((row) => row.score !== null)).toBe(true)
      expect(rows.find((row) => row.id === ids[0])?.score).toBe(40)

      expect(await scoreAllTitles('master', world.projectId)).toEqual({
        ok: false,
        error: 'Every title is already scored.',
      })
    })
  })

  it('a title VidIQ gave no number is not bought again', async () => {
    // The mock VidIQ client always returns a number, so the null score is written directly.
    await withWorld({}, async (world) => {
      const added = await addTitleCandidate(db, world.recordId, {
        text: 'No number',
        origin: 'owner',
      })
      if (!added.ok) throw new Error('setup failed')
      await setTitleScores(
        db,
        [{ id: added.row.id, text: added.row.text, score: null }],
        new Date(),
      )

      expect(await scoreAllTitles('master', world.projectId)).toEqual({
        ok: false,
        error: 'Every title is already scored.',
      })
      expect(await scoreTitle(added.row.id)).toEqual({
        ok: false,
        error: 'That title is already scored.',
      })
      expect(await credits(world)).toHaveLength(0)
    })
  })

  it("a Short's three titles are scored as a Short when they are written", async () => {
    await withWorld({}, async (world) => {
      const { short, record } = await makeShort(world)
      expect(await suggestTitles('short', short.id)).toEqual({ ok: true })
      expect(await scored(record.id)).toHaveLength(3)
      expect(await credits(world)).toHaveLength(3)
      expect(await scoreAllTitles('short', short.id)).toEqual({
        ok: false,
        error: 'Every title is already scored.',
      })

      // The owner's own title is scored on a press, as before.
      expect(await addTitle('short', short.id, 'Typed for the Short')).toEqual({ ok: true })
      const typed = (await listTitleCandidates(db, record.id)).find(
        (row) => row.text === 'Typed for the Short',
      )
      expect(await scoreTitle(typed!.id)).toEqual({ ok: true })
      expect(await scored(record.id)).toHaveLength(4)
      const rows = await credits(world)
      expect(rows).toHaveLength(4)
      // VidIQ is asked for a Shorts score, not a long-form one.
      expect(rows.every((row) => (row.args as { type?: string }).type === 'short')).toBe(true)
      expect(rows.every((row) => row.purpose === 'title-score')).toBe(true)
    })
  })

  it("a Short's list follows the Short's own rule, and a Short no longer a draft is not scored", async () => {
    await withWorld({}, async (world) => {
      const { short, record } = await makeShort(world)
      expect(await suggestTitles('short', short.id)).toEqual({ ok: true })

      // A Short's list follows the Short's own rule: it is open while a draft.
      expect(await addTitle('short', short.id, 'Typed for the Short')).toEqual({ ok: true })
      await updatePublishRecord(db, record.id, { status: 'live' })
      const onYoutube = {
        ok: false,
        error: 'This item is already on YouTube — edit it in Studio.',
      }
      expect(await addTitle('short', short.id, 'Too late')).toEqual(onYoutube)
      expect(await scoreAllTitles('short', short.id)).toEqual(onYoutube)
      const [first] = await listTitleCandidates(db, record.id)
      expect(await scoreTitle(first!.id)).toEqual(onYoutube)
      // Only the three bought when the titles were written.
      expect(await credits(world)).toHaveLength(3)
    })
  })

  it('after a failure part-way, the scores already bought are kept and not bought again', async () => {
    await withWorld({}, async (world) => {
      for (const text of ['First title here', 'Second title here', 'Third title here']) {
        await addTitleCandidate(db, world.recordId, { text, origin: 'owner' })
      }
      // Reads: the budget check, the first purchase, then the second purchase fails.
      creditsSeam.calls = 0
      creditsSeam.failOn = 3
      const note = 'VidIQ scored 1 of 3 titles, then stopped: the ledger is unreachable'
      expect(await scoreAllTitles('master', world.projectId)).toEqual({ ok: false, error: note })
      expect(await scored(world.recordId)).toHaveLength(1)
      expect(await credits(world)).toHaveLength(1)
      const stored = (await getPublishRecord(db, 'master', world.projectId))?.metadata as Record<
        string,
        unknown
      >
      expect(stored['titleScoreNote']).toBe(note)
      const [bought] = await scored(world.recordId)

      creditsSeam.failOn = 0
      expect(await scoreAllTitles('master', world.projectId)).toEqual({ ok: true })
      // Only the two never bought: three rows in all, the first title not paid for twice.
      expect(await credits(world)).toHaveLength(3)
      const rows = await listTitleCandidates(db, world.recordId)
      expect(rows.every((row) => row.score !== null)).toBe(true)
      expect(rows.find((row) => row.id === bought!.id)?.score).toBe(bought!.score)
    })
  })

  it('suggesting titles for a master with no brief scores them too (decision 579)', async () => {
    await withWorld({ brief: false }, async (world) => {
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      expect(await scored(world.recordId)).toHaveLength(8)
    })
  })

  it("scores a Short's three new titles as a Short without a search brief (decision 565)", async () => {
    await withWorld({ brief: false }, async (world) => {
      const { short, record } = await makeShort(world)
      expect(await suggestTitles('short', short.id)).toEqual({ ok: true })
      expect(await listTitleCandidates(db, record.id)).toHaveLength(3)
      expect(await scored(record.id)).toHaveLength(3)
      const rows = await credits(world)
      expect(rows).toHaveLength(3)
      expect(rows.every((row) => (row.args as { type?: string }).type === 'short')).toBe(true)
      const stored = (await getPublishRecord(db, 'short', short.id))?.metadata as Record<
        string,
        unknown
      >
      expect(stored['titleScoreNote']).toBe('')
    })
  })

  it('a huge VidIQ failure becomes a one-line note', async () => {
    await withWorld({}, async (world) => {
      // The first credits read is the budget check, inside the scoring run.
      creditsSeam.calls = 0
      creditsSeam.failOn = 1
      creditsSeam.message = 'HTTP 502 ' + 'upstream\ntrace '.repeat(200)
      expect(await suggestTitles('master', world.projectId)).toEqual({ ok: true })
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(8)
      expect(await scored(world.recordId)).toHaveLength(0)
      const stored = (await getPublishRecord(db, 'master', world.projectId))?.metadata as Record<
        string,
        unknown
      >
      const note = stored['titleScoreNote'] as string
      expect(note).toMatch(/^VidIQ did not score the titles: HTTP 502/)
      expect(note).not.toContain('\n')
      expect(note.length).toBeLessThanOrEqual(480)
    })
  })

  it('score all refuses before any call when the rest would pass the cap', async () => {
    await withWorld({}, async (world) => {
      for (let i = 0; i < 5; i += 1) {
        await addTitleCandidate(db, world.recordId, { text: `Typed ${i}`, origin: 'owner' })
      }
      await updateWorkspace(db, { ...DEFAULT_WORKSPACE_SETTINGS, vidiq: { monthlyCreditCap: 20 } })

      const result = await scoreAllTitles('master', world.projectId)
      expect(result).toMatchObject({ ok: false })
      // The month's ledger is shared: only the estimate and the cap are fixed.
      expect(result.error).toMatch(/about 25 credits; \d+ are left of this month's cap of 20\./)
      expect(await scored(world.recordId)).toHaveLength(0)
      expect(await credits(world)).toHaveLength(0)
    })
  })

  const typed = async (recordId: string, text: string) => {
    const added = await addTitleCandidate(db, recordId, { text, origin: 'owner' })
    if (!added.ok) throw new Error('setup failed')
    return added.row.id
  }
  const savedTitle = async (type: 'master' | 'short', id: string) =>
    (await getPublishRecord(db, type, id))?.metadata['title']

  it('chooses and takes out a film title, and says when three are chosen', async () => {
    await withWorld({}, async (world) => {
      const ids: string[] = []
      for (const text of ['One', 'Two', 'Three', 'Four'])
        ids.push(await typed(world.recordId, text))
      for (const id of ids.slice(0, 3)) expect(await chooseTitleAction(id)).toEqual({ ok: true })
      expect(await chooseTitleAction(ids[3]!)).toEqual({
        ok: false,
        error: 'Three titles are chosen. Take one out first.',
      })
      expect(await takeTitleOutAction(ids[0]!)).toEqual({ ok: true })
      expect((await listPlaces(db, world.recordId)).map((p) => p.titleId)).toEqual([ids[1], ids[2]])
      expect(await chooseTitleAction(MISSING_ID)).toEqual({ ok: false, error: 'Unknown title' })
      expect(await takeTitleOutAction('not-an-id')).toEqual({ ok: false, error: 'Unknown title' })
    })
  })

  it('refuses to choose or take out a title while the film uploads', async () => {
    await withWorld({}, async (world) => {
      const id = await typed(world.recordId, 'One')
      const [thumb] = await db
        .insert(thumbnails)
        .values({
          publishRecordId: world.recordId,
          position: 0,
          source: 'uploaded',
          state: 'ready',
          composedKey: 'own.jpg',
        })
        .returning()
      await addVariant(db, world.recordId, { thumbnailId: thumb!.id, titleId: id })
      const other = await typed(world.recordId, 'Two')
      await updatePublishRecord(db, world.recordId, { status: 'uploading' })
      expect(await chooseTitleAction(other)).toEqual({ ok: false, error: LOCKED })
      expect(await takeTitleOutAction(id)).toEqual({ ok: false, error: LOCKED })
    })
  })

  it("chooses a Short's one title by its words, and cannot take it out", async () => {
    await withWorld({}, async (world) => {
      const { short, record } = await makeShort(world)
      const id = await typed(record.id, 'Nine days, no buyer')
      expect(await chooseTitleAction(id)).toEqual({ ok: true })
      expect(await savedTitle('short', short.id)).toBe('Nine days, no buyer')
      expect(await takeTitleOutAction(id)).toEqual({
        ok: false,
        error: 'Choose another title instead.',
      })

      await mergePublishMetadata(db, record.id, {
        textJob: { state: 'running', requestedAt: new Date().toISOString(), step: 'x', error: '' },
      })
      expect(await chooseTitleAction(id)).toEqual({
        ok: false,
        error: 'This text is being written now. Wait for it to finish.',
      })
      await mergePublishMetadata(db, record.id, {}, ['textJob'])
      await updatePublishRecord(db, record.id, { status: 'scheduled' })
      expect((await chooseTitleAction(id)).error).toContain('already on YouTube')
    })
  })

  it('a typed title is chosen when a place is free', async () => {
    await withWorld({}, async (world) => {
      for (const text of ['One', 'Two', 'Three', 'Four']) {
        expect(await addTitle('master', world.projectId, text)).toEqual({ ok: true })
      }
      const byId = new Map(
        (await listTitleCandidates(db, world.recordId)).map((row) => [row.id, row.text]),
      )
      expect((await listPlaces(db, world.recordId)).map((p) => byId.get(p.titleId))).toEqual([
        'One',
        'Two',
        'Three',
      ])
      expect(byId.size).toBe(4)

      const { short } = await makeShort(world)
      await addTitle('short', short.id, 'The first words')
      await addTitle('short', short.id, 'Other words')
      expect(await savedTitle('short', short.id)).toBe('The first words')
    })
  })

  it("editing the title a Short uses changes the Short's title", async () => {
    await withWorld({}, async (world) => {
      const { short, record } = await makeShort(world)
      const used = await typed(record.id, 'The used one')
      const other = await typed(record.id, 'The other one')
      await chooseTitleAction(used)
      await editTitle(other, 'The other one, reworded')
      expect(await savedTitle('short', short.id)).toBe('The used one')
      await editTitle(used, '  The used one,  reworded ')
      expect(await savedTitle('short', short.id)).toBe('The used one, reworded')
    })
  })
})
