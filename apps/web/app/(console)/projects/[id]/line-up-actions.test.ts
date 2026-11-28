// @vitest-environment node

import {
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
  listVariants,
  publishRecords,
  requireTestDatabase,
  thumbnails,
  titleCandidates,
  updatePublishRecord,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import { eq, inArray } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import {
  addAsVariant,
  lineUpThePairs,
  markLineUpTestStarted,
  moveVariantFirstAction,
  recordLineUpResult,
  removeVariantAction,
  saveVariantAction,
} from './line-up-actions'

/**
 * The line-up actions against the test database. Every test makes its own
 * channel, project and publish record and removes them in `finally`; the
 * shared fixture project is only read.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const MISSING_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const LOCKED = 'This is on YouTube or in a test. It can no longer change here.'
const NOT_IN_TEST = 'That variant is not part of this test.'

type World = { channelId: string; caseId: string; projectId: string; recordId: string }

async function makeWorld(): Promise<World> {
  const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
  const channel = await createChannel(db, {
    name: 'Line-up actions channel',
    handle: null,
    slug: `line-up-actions-${Math.random().toString(36).slice(2, 10)}`,
    settings: DEFAULT_SETTINGS,
    bible,
  })
  const kase = await createCase(db, {
    channelId: channel.id,
    title: 'Wirecard',
    category: 'collapse',
  })
  const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })
  const record = await ensurePublishRecord(db, 'master', project.id)
  return { channelId: channel.id, caseId: kase.id, projectId: project.id, recordId: record.id }
}

async function dropWorld(world: World): Promise<void> {
  const records = await db
    .select({ id: publishRecords.id })
    .from(publishRecords)
    .where(eq(publishRecords.channelId, world.channelId))
  await db
    .delete(publishRecords)
    .where(inArray(publishRecords.id, [world.recordId, ...records.map((row) => row.id)]))
  await deleteProject(db, world.projectId)
  await db.delete(cases).where(eq(cases.id, world.caseId))
  await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, world.channelId))
  await db.delete(channelBibles).where(eq(channelBibles.channelId, world.channelId))
  await db.delete(channels).where(eq(channels.id, world.channelId))
}

async function withWorld(body: (world: World) => Promise<void>): Promise<void> {
  const world = await makeWorld()
  try {
    await body(world)
  } finally {
    await dropWorld(world)
  }
}

async function thumb(
  world: World,
  position: number,
  values: Partial<typeof thumbnails.$inferInsert> = {},
) {
  const [row] = await db
    .insert(thumbnails)
    .values({
      publishRecordId: world.recordId,
      position,
      source: 'generated',
      state: 'ready',
      title: `Thumb ${position}`,
      pictureKey: `picture-${position}.png`,
      composedKey: `composed-${position}.jpg`,
      ...values,
    })
    .returning()
  return row!
}

async function title(world: World, text: string) {
  const [row] = await db
    .insert(titleCandidates)
    .values({ publishRecordId: world.recordId, text, origin: 'owner' })
    .returning()
  return row!
}

async function stored(world: World) {
  return (await getPublishRecord(db, 'master', world.projectId))!
}

/** Two variants: (thumb 0, title A) and (thumb 1, title B). */
async function twoVariants(world: World) {
  const t0 = await thumb(world, 0)
  const t1 = await thumb(world, 1)
  const a = await title(world, 'Title A')
  const b = await title(world, 'Title B')
  expect(await addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: a.id })).toEqual({
    ok: true,
  })
  expect(await addAsVariant(world.projectId, { thumbnailId: t1.id, titleId: b.id })).toEqual({
    ok: true,
  })
  const variants = await listVariants(db, world.recordId)
  return { t0, t1, a, b, v1: variants[0]!, v2: variants[1]! }
}

describeDb('the line-up actions', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('lineUpThePairs', () => {
    it('lines up each finished thumbnail with its paired title', async () => {
      await withWorld(async (world) => {
        const a = await title(world, 'Title A')
        const b = await title(world, 'Title B')
        await thumb(world, 0, { pairedTitleId: a.id })
        await thumb(world, 1, { pairedTitleId: b.id })
        expect(await lineUpThePairs(world.projectId)).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants.map((v) => v.titleId)).toEqual([a.id, b.id])
        expect((await stored(world)).metadata).toMatchObject({ title: 'Title A' })
      })
    })

    it('answers when there is nothing to line up', async () => {
      await withWorld(async (world) => {
        await thumb(world, 0)
        expect(await lineUpThePairs(world.projectId)).toEqual({
          ok: false,
          error: 'There is no finished thumbnail with a paired title left to line up.',
        })
      })
    })
  })

  describe('addAsVariant', () => {
    it('adds a thumbnail and a title as the first variant', async () => {
      await withWorld(async (world) => {
        const t = await thumb(world, 0, { composedKey: 'composed-first.jpg' })
        const a = await title(world, 'Title A')
        expect(await addAsVariant(world.projectId, { thumbnailId: t.id, titleId: a.id })).toEqual({
          ok: true,
        })
        const record = await stored(world)
        expect(record.metadata).toMatchObject({ title: 'Title A' })
        expect(record.uploadedThumbKeys).toEqual(['composed-first.jpg'])
      })
    })

    it("a title alone makes a title test on variant 1's thumbnail", async () => {
      await withWorld(async (world) => {
        const t = await thumb(world, 0)
        const a = await title(world, 'Title A')
        const b = await title(world, 'Title B')
        await addAsVariant(world.projectId, { thumbnailId: t.id, titleId: a.id })
        expect(await addAsVariant(world.projectId, { titleId: b.id })).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants).toHaveLength(2)
        expect(variants[1]).toMatchObject({ thumbnailId: t.id, titleId: b.id })
      })
    })

    it('a title alone with no variant 1 asks for a thumbnail first', async () => {
      await withWorld(async (world) => {
        const a = await title(world, 'Title A')
        expect(await addAsVariant(world.projectId, { titleId: a.id })).toEqual({
          ok: false,
          error: 'Line up a thumbnail first.',
        })
      })
    })

    it('a thumbnail alone takes its paired title', async () => {
      await withWorld(async (world) => {
        const a = await title(world, 'Title A')
        const b = await title(world, 'Title B')
        const t0 = await thumb(world, 0)
        const t1 = await thumb(world, 1, { pairedTitleId: b.id })
        await addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: a.id })
        expect(await addAsVariant(world.projectId, { thumbnailId: t1.id })).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants[1]).toMatchObject({ thumbnailId: t1.id, titleId: b.id })
      })
    })

    it("a thumbnail with no pair takes variant 1's title", async () => {
      await withWorld(async (world) => {
        const a = await title(world, 'Title A')
        const t0 = await thumb(world, 0)
        const t1 = await thumb(world, 1)
        await addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: a.id })
        expect(await addAsVariant(world.projectId, { thumbnailId: t1.id })).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants[1]).toMatchObject({ thumbnailId: t1.id, titleId: a.id })
      })
    })

    it('a thumbnail with no pair and no variant 1 asks for a title', async () => {
      await withWorld(async (world) => {
        const t0 = await thumb(world, 0)
        expect(await addAsVariant(world.projectId, { thumbnailId: t0.id })).toEqual({
          ok: false,
          error: 'Pick a title for this thumbnail first.',
        })
      })
    })

    it('refuses an empty pick and ids that are not this record', async () => {
      await withWorld(async (world) => {
        const a = await title(world, 'Title A')
        const t0 = await thumb(world, 0)
        expect(await addAsVariant(world.projectId, {})).toEqual({
          ok: false,
          error: 'Pick a thumbnail or a title.',
        })
        expect(
          await addAsVariant(world.projectId, { thumbnailId: MISSING_ID, titleId: a.id }),
        ).toEqual({ ok: false, error: 'Unknown thumbnail' })
        expect(
          await addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: MISSING_ID }),
        ).toEqual({ ok: false, error: 'Unknown title' })
        expect(await addAsVariant('not-an-id', { titleId: a.id })).toEqual({
          ok: false,
          error: 'Unknown target',
        })
      })
    })
  })

  describe('saveVariantAction, moveVariantFirstAction, removeVariantAction', () => {
    it('saves a variant against another thumbnail and title', async () => {
      await withWorld(async (world) => {
        const { v2, t0, b } = await twoVariants(world)
        const c = await title(world, 'Title C')
        expect(await saveVariantAction(v2.id, { thumbnailId: t0.id, titleId: c.id })).toEqual({
          ok: true,
        })
        const variants = await listVariants(db, world.recordId)
        expect(variants[1]).toMatchObject({ thumbnailId: t0.id, titleId: c.id })
        expect(variants[1]!.titleId).not.toBe(b.id)
      })
    })

    it('moves a variant first and the video takes its title', async () => {
      await withWorld(async (world) => {
        const { v2, b, t1 } = await twoVariants(world)
        expect(await moveVariantFirstAction(v2.id)).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants[0]!.id).toBe(v2.id)
        const record = await stored(world)
        expect(record.metadata).toMatchObject({ title: 'Title B' })
        expect(record.uploadedThumbKeys).toEqual([t1.composedKey])
        expect(b.id).toBe(variants[0]!.titleId)
      })
    })

    it('removes a variant and the rest close up', async () => {
      await withWorld(async (world) => {
        const { v1, v2 } = await twoVariants(world)
        expect(await removeVariantAction(v1.id)).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants.map((v) => [v.id, v.position])).toEqual([[v2.id, 0]])
        expect((await stored(world)).metadata).toMatchObject({ title: 'Title B' })
      })
    })

    it('refuses an id that is not a variant', async () => {
      await withWorld(async (world) => {
        const t0 = await thumb(world, 0)
        const a = await title(world, 'Title A')
        expect(await saveVariantAction('nope', { thumbnailId: t0.id, titleId: a.id })).toEqual({
          ok: false,
          error: 'Unknown variant',
        })
        expect(await moveVariantFirstAction(MISSING_ID)).toEqual({
          ok: false,
          error: 'Unknown variant',
        })
        expect(await removeVariantAction(MISSING_ID)).toEqual({
          ok: false,
          error: 'Unknown variant',
        })
      })
    })
  })

  it('refuses each refusal in its own words', async () => {
    const cases: {
      reason: string
      error: string
      run: (world: World) => Promise<{ ok: boolean; error?: string }>
    }[] = [
      {
        reason: 'locked',
        error: LOCKED,
        run: async (world) => {
          const { v1, t0, a } = await twoVariants(world)
          await updatePublishRecord(db, world.recordId, { status: 'live' })
          return saveVariantAction(v1.id, { thumbnailId: t0.id, titleId: a.id })
        },
      },
      {
        reason: 'full',
        error: 'Three variants at most.',
        run: async (world) => {
          await twoVariants(world)
          const t2 = await thumb(world, 2)
          const c = await title(world, 'Title C')
          await addAsVariant(world.projectId, { thumbnailId: t2.id, titleId: c.id })
          const t3 = await thumb(world, 3)
          const d = await title(world, 'Title D')
          return addAsVariant(world.projectId, { thumbnailId: t3.id, titleId: d.id })
        },
      },
      {
        reason: 'duplicate',
        error: 'Two variants are the same. A test between them teaches nothing.',
        run: async (world) => {
          const { t0, a } = await twoVariants(world)
          return addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: a.id })
        },
      },
      {
        reason: 'not-ready',
        error: 'Wait for this thumbnail to finish.',
        run: async (world) => {
          const painting = await thumb(world, 0, { state: 'painting', composedKey: null })
          const a = await title(world, 'Title A')
          return addAsVariant(world.projectId, { thumbnailId: painting.id, titleId: a.id })
        },
      },
      {
        reason: 'missing',
        error: 'Unknown variant',
        run: async () => removeVariantAction(MISSING_ID),
      },
    ]
    for (const row of cases) {
      await withWorld(async (world) => {
        expect(await row.run(world), row.reason).toEqual({ ok: false, error: row.error })
      })
    }
  })

  it('variant 2 can be added, changed and removed on a live video and variant 1 cannot', async () => {
    await withWorld(async (world) => {
      const t0 = await thumb(world, 0)
      const t1 = await thumb(world, 1)
      const a = await title(world, 'Title A')
      const b = await title(world, 'Title B')
      const c = await title(world, 'Title C')
      await addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: a.id })
      await updatePublishRecord(db, world.recordId, { status: 'live' })

      expect(await addAsVariant(world.projectId, { thumbnailId: t1.id, titleId: b.id })).toEqual({
        ok: true,
      })
      const [v1, v2] = await listVariants(db, world.recordId)
      expect(await saveVariantAction(v2!.id, { thumbnailId: t1.id, titleId: c.id })).toEqual({
        ok: true,
      })
      expect(await saveVariantAction(v1!.id, { thumbnailId: t1.id, titleId: c.id })).toEqual({
        ok: false,
        error: LOCKED,
      })
      expect(await moveVariantFirstAction(v2!.id)).toEqual({ ok: false, error: LOCKED })
      expect(await removeVariantAction(v1!.id)).toEqual({ ok: false, error: LOCKED })
      expect(await removeVariantAction(v2!.id)).toEqual({ ok: true })
      expect(await listVariants(db, world.recordId)).toHaveLength(1)
      expect((await stored(world)).metadata).toMatchObject({ title: 'Title A' })
    })
  })

  it('nothing changes once the test is marked started', async () => {
    await withWorld(async (world) => {
      const { v2, t0, t1, a } = await twoVariants(world)
      await updatePublishRecord(db, world.recordId, { status: 'live' })
      expect(await markLineUpTestStarted(world.projectId)).toEqual({ ok: true })
      const t2 = await thumb(world, 2)
      const c = await title(world, 'Title C')
      expect(await addAsVariant(world.projectId, { thumbnailId: t2.id, titleId: c.id })).toEqual({
        ok: false,
        error: LOCKED,
      })
      expect(await saveVariantAction(v2.id, { thumbnailId: t1.id, titleId: a.id })).toEqual({
        ok: false,
        error: LOCKED,
      })
      expect(await removeVariantAction(v2.id)).toEqual({ ok: false, error: LOCKED })
      expect(t0.id).not.toBe(t1.id)
      expect(await listVariants(db, world.recordId)).toHaveLength(2)
    })
  })

  describe('markLineUpTestStarted', () => {
    it('stamps the start and a second press keeps the first stamp', async () => {
      await withWorld(async (world) => {
        await twoVariants(world)
        await updatePublishRecord(db, world.recordId, { status: 'live' })
        expect(await markLineUpTestStarted(world.projectId)).toEqual({ ok: true })
        const first = (await stored(world)).testStartedAt
        expect(first).not.toBeNull()
        expect(await markLineUpTestStarted(world.projectId)).toEqual({ ok: true })
        expect((await stored(world)).testStartedAt).toEqual(first)
      })
    })

    it('needs the video on YouTube and a second variant', async () => {
      await withWorld(async (world) => {
        await twoVariants(world)
        expect(await markLineUpTestStarted(world.projectId)).toEqual({
          ok: false,
          error: 'A test needs the video on YouTube.',
        })
      })
      await withWorld(async (world) => {
        const t0 = await thumb(world, 0)
        const a = await title(world, 'Title A')
        await addAsVariant(world.projectId, { thumbnailId: t0.id, titleId: a.id })
        await updatePublishRecord(db, world.recordId, { status: 'live' })
        expect(await markLineUpTestStarted(world.projectId)).toEqual({
          ok: false,
          error: 'Line up a second variant to test.',
        })
      })
      await withWorld(async (world) => {
        await db.delete(publishRecords).where(eq(publishRecords.id, world.recordId))
        expect(await markLineUpTestStarted(world.projectId)).toEqual({
          ok: false,
          error: 'A test needs the video on YouTube.',
        })
        world.recordId = (await ensurePublishRecord(db, 'master', world.projectId)).id
      })
    })
  })

  describe('recordLineUpResult', () => {
    async function started(world: World) {
      const made = await twoVariants(world)
      await updatePublishRecord(db, world.recordId, { status: 'live' })
      await markLineUpTestStarted(world.projectId)
      return made
    }

    it('records a winner and the others lost, with shares', async () => {
      await withWorld(async (world) => {
        const { v1, v2 } = await started(world)
        expect(
          await recordLineUpResult(world.projectId, {
            outcome: { winner: v2.id },
            shares: { [v2.id]: 62.5 },
          }),
        ).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        const byId = new Map(variants.map((v) => [v.id, v]))
        expect(byId.get(v2.id)).toMatchObject({ result: 'won', watchTimeShare: 62.5 })
        expect(byId.get(v1.id)).toMatchObject({ result: 'lost', watchTimeShare: null })
        expect((await stored(world)).testEndedAt).not.toBeNull()
        expect((await stored(world)).metadata).toMatchObject({ title: 'Title B' })
      })
    })

    it('a result needs the start stamp', async () => {
      await withWorld(async (world) => {
        const { v1 } = await twoVariants(world)
        expect(await recordLineUpResult(world.projectId, { outcome: { winner: v1.id } })).toEqual({
          ok: false,
          error: 'Mark the test as started first.',
        })
      })
    })

    it("a winner must be one of the record's variants", async () => {
      await withWorld(async (world) => {
        const { v1 } = await started(world)
        const expected = { ok: false, error: NOT_IN_TEST }
        expect(
          await recordLineUpResult(world.projectId, { outcome: { winner: MISSING_ID } }),
        ).toEqual(expected)
        expect(
          await recordLineUpResult(world.projectId, {
            outcome: { winner: v1.id },
            shares: { [MISSING_ID]: 50 },
          }),
        ).toEqual(expected)
        expect((await listVariants(db, world.recordId)).every((v) => v.result === null)).toBe(true)
        expect((await stored(world)).testEndedAt).toBeNull()
      })
    })

    it('same is written on every variant and variant 1 stays on the video', async () => {
      await withWorld(async (world) => {
        const { v1 } = await started(world)
        expect(await recordLineUpResult(world.projectId, { outcome: 'same' })).toEqual({ ok: true })
        const variants = await listVariants(db, world.recordId)
        expect(variants.map((v) => v.result)).toEqual(['same', 'same'])
        expect(variants[0]!.id).toBe(v1.id)
        expect((await stored(world)).metadata).toMatchObject({ title: 'Title A' })
      })
    })

    it('writes inconclusive on every variant and allows changing the result', async () => {
      await withWorld(async (world) => {
        const { v2 } = await started(world)
        expect(await recordLineUpResult(world.projectId, { outcome: 'inconclusive' })).toEqual({
          ok: true,
        })
        expect((await listVariants(db, world.recordId)).map((v) => v.result)).toEqual([
          'inconclusive',
          'inconclusive',
        ])
        expect(await recordLineUpResult(world.projectId, { outcome: { winner: v2.id } })).toEqual({
          ok: true,
        })
        expect((await listVariants(db, world.recordId)).map((v) => v.result)).toEqual([
          'lost',
          'won',
        ])
      })
    })

    it('a share outside 0 to 100 is refused', async () => {
      await withWorld(async (world) => {
        const { v1 } = await started(world)
        for (const share of [-1, 100.5, Number.NaN, Number.POSITIVE_INFINITY]) {
          expect(
            await recordLineUpResult(world.projectId, {
              outcome: 'same',
              shares: { [v1.id]: share },
            }),
          ).toEqual({ ok: false, error: 'A watch time share is a percentage from 0 to 100.' })
        }
        expect((await listVariants(db, world.recordId)).every((v) => v.result === null)).toBe(true)
      })
    })

    it('refuses an outcome that is none of the three shapes', async () => {
      await withWorld(async (world) => {
        await started(world)
        const bad = { outcome: 'maybe' } as unknown as Parameters<typeof recordLineUpResult>[1]
        expect(await recordLineUpResult(world.projectId, bad)).toEqual({
          ok: false,
          error: 'Unknown result.',
        })
      })
    })
  })

  it('refuses a Short', async () => {
    await withWorld(async (world) => {
      const short = await insertShort(db, {
        projectId: world.projectId,
        title: 'Nine days',
        segmentRef: { chapterId: MISSING_ID, fromParagraph: 0, toParagraph: 0 },
      })
      const t0 = await thumb(world, 0)
      const unknown = { ok: false, error: 'Unknown target' }
      expect(await lineUpThePairs(short.id)).toEqual(unknown)
      expect(await addAsVariant(short.id, { thumbnailId: t0.id })).toEqual(unknown)
      expect(await markLineUpTestStarted(short.id)).toEqual(unknown)
      expect(await recordLineUpResult(short.id, { outcome: 'same' })).toEqual(unknown)
    })
  })
})
