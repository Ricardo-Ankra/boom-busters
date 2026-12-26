// @vitest-environment node

import {
  assets,
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  claims,
  createScriptVersion,
  deleteCastMember,
  deleteProjectSet,
  ensureRun,
  FIXTURE_DOSSIER_ID,
  FIXTURE_PROJECT_ID,
  getClaim,
  getProject,
  getShotSlot,
  getStillBatch,
  createStillBatch,
  markStillBatchSent,
  setStillBatchState,
  getSocialPost,
  insertCastMember,
  insertProjectSet,
  linkSlotReuse,
  listCastMembers,
  listShotSlots,
  replaceCatalogue,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  scriptableClaims,
  seed,
  setSlotJob,
  setSlotResolution,
  setProjectStage,
  clearVoiceResped,
  setProjectVoiceSpeed,
  setVisualsJob,
  setSetPlates,
  setSlotRoute,
  setSocialPostManual,
  setVisualsPhase,
  shotSlots,
  slotNeedsResolution,
  socialPosts,
  storeTakeAudio,
  truncateRunMirror,
  updateChannelSettings,
  updateSlotBrief,
  retypeShotSlot,
} from '@boom-busters/db'
import type { NewShotSlot } from '@boom-busters/db'
import {
  SOCIAL_EXCERPT_NOT_VERBATIM,
  SOCIAL_HIGHLIGHT_OUTSIDE,
  SOCIAL_MISSING_PREFIX,
} from '@boom-busters/compositions/social'
import {
  DEFAULT_SETTINGS,
  defaultFormat,
  EMPTY_BIBLE,
  fixtureId,
  JOB_STALE_MS,
  newId,
  NOT_A_POST_ERROR,
  PAINTED_NO_STOCK_REFUSAL,
  FIRST_CHANNEL_ID,
} from '@boom-busters/schemas'
import type { ShotBrief, SlotCandidate } from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { REPLAN_LOCK_MAX_MS } from '@/lib/replan-running'
import { headObject } from '@/lib/storage'
import { visualsReviewModel } from '@/lib/visuals-review'
import {
  approvePlanAction,
  attachGraphicLogosAction,
  editBriefAction,
  finaliseOwnUploadAction,
  linkCastHandleAction,
  refetchSlotAction,
  redirectSceneAction,
  refetchSocialPostAction,
  removeSocialImageAction,
  reopenVisualsAction,
  backToPlanAction,
  redraftDirectionAction,
  redraftDirectionFreshAction,
  replanShotsAction,
  replanStretchAction,
  retypeSlotAction,
  retypeToHeadlineAction,
  retypeToSocialAction,
  reuseSlotShotAction,
  saveHeadlineAction,
  saveUploadDetailsAction,
  saveSocialCardAction,
  saveSocialPostAction,
  setHeadlineArticleAction,
  setSlotRouteAction,
  setSocialPostAction,
  showSetPhotoAction,
  unlinkCastHandleAction,
  unlinkSlotReuseAction,
  rebriefSlotAction,
  finishStillBatchesNow,
} from './visuals-actions'

/**
 * Reusing a shot (decision 261) against the test database, with the seams a
 * server action cannot bring to a unit test replaced: session, cache
 * revalidation, Inngest and storage.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const inngest = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({
  inngest: { send: (...args: unknown[]) => inngest.send(...args) },
}))
const storage = vi.hoisted(() => ({
  configured: false,
  getObjectBytes: vi.fn(),
  putObject: vi.fn(),
}))
vi.mock('@/lib/storage', () => ({
  storageConfigured: () => storage.configured,
  deleteObject: vi.fn(),
  getObjectBytes: (...args: unknown[]) => storage.getObjectBytes(...args),
  headObject: vi.fn(),
  presignPut: vi.fn(),
  putObject: (...args: unknown[]) => storage.putObject(...args),
  R2_PREFIX: 'boom-busters',
}))
vi.mock('@/lib/remote-image', () => ({ fetchRemoteImage: vi.fn() }))
const batch = vi.hoisted(() => ({ cancel: vi.fn(), unavailable: false }))
vi.mock('@/inngest/lib/still-batches', () => ({
  batchService: async () => {
    if (batch.unavailable) throw new Error('no Google key')
    return { api: { cancel: (...args: unknown[]) => batch.cancel(...args) }, options: {} }
  },
}))
const socialSource = vi.hoisted(() => ({ refetchPost: vi.fn() }))
vi.mock('@/lib/social-source', () => ({
  refetchPost: (...args: unknown[]) => socialSource.refetchPost(...args),
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const stock = (coversText: string, description: string): ShotBrief => ({
  type: 'stock',
  coversText,
  description,
  motion: { kind: 'static' },
  transition: 'cut',
  query: 'q',
  rejectionCriteria: [],
})
const chart: ShotBrief = {
  type: 'chart',
  coversText: 'Four.',
  description: 'a chart',
  motion: { kind: 'static' },
  transition: 'cut',
  chartKind: 'line',
  series: [
    {
      label: 'a',
      unit: 'USD',
      points: [
        { x: '2019', y: 1 },
        { x: '2020', y: 2 },
      ],
    },
  ],
  dataRefs: ['01HQ00000000000000000000AA'],
  takeaway: 't',
  reveal: 'none',
}
const candidate = (id: string, chosen = false): SlotCandidate => ({
  id,
  provider: 'pexels',
  kind: 'image',
  sourceUrl: `https://images.pexels.com/${id}.jpg`,
  licence: 'Pexels License',
  ...(chosen ? { chosen } : {}),
})

describeDb('reusing a shot (decision 261)', () => {
  let ids: { a: string; b: string; c: string; chart: string }

  beforeEach(async () => {
    vi.clearAllMocks()
    await seed(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.\n\nTwo.\n\nThree.\n\nFour.',
      estRuntimeSec: 30,
    })
    const rows: NewShotSlot[] = [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'the lobby'),
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'stock',
        brief: stock('Two.', 'the lobby again'),
        startMs: 6000,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 2,
        type: 'stock',
        brief: stock('Three.', 'the car park'),
        startMs: 12000,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 3,
        type: 'chart',
        brief: chart,
        startMs: 18000,
        durationMs: 6000,
      },
    ]
    await replaceShotList(db, FIXTURE_PROJECT_ID, rows)
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    ids = { a: slots[0]!.id, b: slots[1]!.id, c: slots[2]!.id, chart: slots[3]!.id }
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
  })

  it('a redesign on a graphic or chart slot records a redesign verdict with its steer', async () => {
    const { listVerdicts, channelForProject } = await import('@boom-busters/db')
    const { channelId } = await channelForProject(db, FIXTURE_PROJECT_ID)
    await db.delete((await import('@boom-busters/db')).motionVerdicts)
    const chart = await rebriefSlotAction(FIXTURE_PROJECT_ID, ids.chart, 'slower, one figure')
    expect(chart.ok).toBe(true)
    const [verdict] = await listVerdicts(db, channelId)
    expect(verdict).toMatchObject({
      kind: 'redesign',
      slotId: ids.chart,
      steer: 'slower, one figure',
    })
    // A stock slot is not motion taste: no row.
    await rebriefSlotAction(FIXTURE_PROJECT_ID, ids.a, '')
    expect(await listVerdicts(db, channelId)).toHaveLength(1)
  })

  it('links in plan phase with nothing to copy, and Fetch owes the slot nothing', async () => {
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a)).toEqual({ ok: true })
    const b = (await getShotSlot(db, ids.b))!
    expect(b.reuseOfSlotId).toBe(ids.a)
    expect(slotNeedsResolution(b)).toBe(false)
  })

  it('refuses a slot reusing itself, a data slot either way, and another film', async () => {
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.a, ids.a)).toMatchObject({
      ok: false,
      error: expect.stringContaining('its own shot'),
    })
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.chart, ids.a)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Only stock, AI image and real-footage'),
    })
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.a, ids.chart)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Only stock, AI image and real-footage'),
    })
    expect(await reuseSlotShotAction('01J0000000000000000000000Z', ids.b, ids.a)).toMatchObject({
      ok: false,
      error: expect.stringContaining('same film'),
    })
  })

  it('never chains: a pick that is itself a dependant re-points to the original', async () => {
    await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a)
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.c, ids.b)).toEqual({ ok: true })
    expect((await getShotSlot(db, ids.c))?.reuseOfSlotId).toBe(ids.a)
  })

  it('refuses to link a slot that other slots already show', async () => {
    await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a)
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.a, ids.c)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Other slots show this slot'),
    })
    expect((await getShotSlot(db, ids.a))?.reuseOfSlotId).toBeNull()
  })

  it('on the board copies the named shot at once, and refuses a source with none', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a)).toMatchObject({
      ok: false,
      error: expect.stringContaining('no shot to reuse yet'),
    })
    const sourceRow = (await getShotSlot(db, ids.a))!
    await setSlotResolution(db, ids.a, {
      candidates: [candidate('p1', true), candidate('p2')],
      status: 'resolved',
      answered: { brief: sourceRow.brief, route: sourceRow.route },
    })
    expect(await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a, 'p2')).toEqual({ ok: true })
    const b = (await getShotSlot(db, ids.b))!
    expect(b.status).toBe('resolved')
    expect((b.candidates as unknown as SlotCandidate[])[0]).toMatchObject({
      id: 'p2',
      chosen: true,
      reusedFrom: { slotId: ids.a },
    })
  })

  it('refuses to fetch for a linked slot, naming where its shot plays', async () => {
    await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a)
    const refusal = {
      ok: false,
      error: 'This slot reuses the shot at 0:00. Choose its own shot first.',
    }
    expect(await refetchSlotAction(FIXTURE_PROJECT_ID, ids.b, 'Regenerate')).toEqual(refusal)
    // A re-type to a headline card and the second half of an upload refuse
    // the same way: both run past a valid id onto a slot that owns no shot.
    expect(
      await retypeToHeadlineAction(FIXTURE_PROJECT_ID, ids.b, '01HQ00000000000000000000AA'),
    ).toEqual(refusal)
    expect(
      await finaliseOwnUploadAction({
        projectId: FIXTURE_PROJECT_ID,
        slotId: ids.b,
        fileType: 'image/png',
        fileName: 'shot.png',
        contentHash: 'a'.repeat(64),
      }),
    ).toEqual(refusal)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('gives a slot its own shot back', async () => {
    await reuseSlotShotAction(FIXTURE_PROJECT_ID, ids.b, ids.a)
    expect(await unlinkSlotReuseAction(FIXTURE_PROJECT_ID, ids.b)).toEqual({ ok: true })
    const b = (await getShotSlot(db, ids.b))!
    expect(b.reuseOfSlotId).toBeNull()
    expect(slotNeedsResolution(b)).toBe(true)
  })
})

const still = (coversText: string, prompt: string): ShotBrief => ({
  type: 'still',
  coversText,
  description: 'a boardroom, empty',
  motion: { kind: 'static' },
  transition: 'cut',
  prompt,
})
const hero: ShotBrief = {
  type: 'hero',
  coversText: 'Five.',
  description: 'the walkout, in motion',
  motion: { kind: 'static' },
  transition: 'cut',
  prompt: 'p',
  cameraMovement: 'push in',
  loop: false,
}

describeDb('the model select on a shot (decision 264)', () => {
  let ids: { still: string; linked: string; hero: string; stock: string }

  /** Resolve a slot against the brief and route the row currently holds. */
  async function resolveAsRead(slotId: string): Promise<void> {
    const row = (await getShotSlot(db, slotId))!
    await setSlotResolution(db, slotId, {
      status: 'resolved',
      candidates: [],
      answered: { brief: row.brief, route: row.route },
    })
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    await seed(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.',
      estRuntimeSec: 30,
    })
    const rows: NewShotSlot[] = [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'still',
        brief: still('One.', 'a boardroom, empty'),
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'still',
        brief: still('Two.', 'a boardroom, from another angle'),
        startMs: 6000,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 2,
        type: 'hero',
        brief: hero,
        startMs: 12000,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 3,
        type: 'stock',
        brief: stock('Four.', 'the car park'),
        startMs: 18000,
        durationMs: 6000,
      },
    ]
    await replaceShotList(db, FIXTURE_PROJECT_ID, rows)
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    ids = { still: slots[0]!.id, linked: slots[1]!.id, hero: slots[2]!.id, stock: slots[3]!.id }
  })

  it('stores a route on a still slot and makes it owe work again', async () => {
    await resolveAsRead(ids.still)
    expect(slotNeedsResolution((await getShotSlot(db, ids.still))!)).toBe(false)

    expect(
      await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.still, {
        provider: 'google',
        model: 'gemini-3-pro-image',
      }),
    ).toEqual({ ok: true })

    const slot = (await getShotSlot(db, ids.still))!
    expect(slot.route).toEqual({ provider: 'google', model: 'gemini-3-pro-image' })
    expect(slotNeedsResolution(slot)).toBe(true)
  })

  it('falls back to the planned default when the stored model has been retired', async () => {
    // A provider drops a model and the id stays on the row. Reading it
    // unguarded threw, which took the whole project page down over one
    // dead slot (decision 264).
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      modelRouting: {
        stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
        stillsLikeness: null,
      },
    })
    await setSlotRoute(db, ids.still, { provider: 'google', model: 'retired-model' })

    const board = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    const view = board.chapters.flatMap((chapter) => chapter.slots).find((s) => s.id === ids.still)
    expect(view?.route).toBeNull()
    expect(view?.derivedRoute).toEqual({ provider: 'google', model: 'gemini-3.1-flash-image' })
    // And it prices on that derived route rather than throwing on a model
    // no adapter offers any more.
    expect(board.fetchEstimateUsd).toBeGreaterThan(0)
  })

  it('clears the route back to the derived one', async () => {
    await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.still, {
      provider: 'google',
      model: 'gemini-3-pro-image',
    })
    await resolveAsRead(ids.still)
    expect(slotNeedsResolution((await getShotSlot(db, ids.still))!)).toBe(false)

    expect(await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.still, null)).toEqual({ ok: true })

    const slot = (await getShotSlot(db, ids.still))!
    expect(slot.route).toBeNull()
    expect(slotNeedsResolution(slot)).toBe(true)
  })

  it('refuses a model the provider does not offer, in words', async () => {
    expect(
      await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.still, {
        provider: 'google',
        model: 'not-a-real-model',
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('does not offer') })
    expect((await getShotSlot(db, ids.still))?.route).toBeNull()
  })

  it('accepts a live fal model the cache holds (decision 288 follow-up)', async () => {
    await replaceCatalogue(
      db,
      'fal',
      [
        {
          modelId: 'fal-ai/mock-flux',
          kind: 'image',
          label: 'Mock FLUX',
          preview: false,
          contextTokens: null,
          maxOutputTokens: null,
          dialect: 'flux',
          pricePerImage: 0.02,
        },
      ],
      new Date(),
    )
    const route = { provider: 'fal' as const, model: 'fal-ai/mock-flux' }
    expect(await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.still, route)).toMatchObject({
      ok: true,
    })
    expect((await getShotSlot(db, ids.still))?.route).toEqual(route)
  })

  it('refuses a route on a slot that is not a still or hero', async () => {
    expect(
      await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.stock, {
        provider: 'google',
        model: 'gemini-3-pro-image',
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('still or AI-video') })
    expect((await getShotSlot(db, ids.stock))?.route).toBeNull()
  })

  it('refuses a linked slot, which shows another slot’s shot', async () => {
    await linkSlotReuse(db, ids.linked, ids.still)
    expect(
      await setSlotRouteAction(FIXTURE_PROJECT_ID, ids.linked, {
        provider: 'google',
        model: 'gemini-3-pro-image',
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('reuses the shot') })
    expect((await getShotSlot(db, ids.linked))?.route).toBeNull()
  })

  it('refuses a slot in another project', async () => {
    expect(
      await setSlotRouteAction('01J0000000000000000000000Z', ids.still, {
        provider: 'google',
        model: 'gemini-3-pro-image',
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('another film') })
    expect((await getShotSlot(db, ids.still))?.route).toBeNull()
  })
})

const stillInSet = (coversText: string, prompt: string, setName: string): ShotBrief => ({
  type: 'still',
  coversText,
  description: 'a boardroom, empty',
  motion: { kind: 'static' },
  transition: 'cut',
  prompt,
  set: setName,
})

describeDb('placing a camera on a set shot (decision 275)', () => {
  let ids: { inSet: string; noSet: string; linked: string }

  beforeEach(async () => {
    vi.clearAllMocks()
    await seed(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.\n\nTwo.\n\nThree.',
      estRuntimeSec: 18,
    })
    const rows: NewShotSlot[] = [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'still',
        brief: stillInSet('One.', 'a boardroom, empty', 'The boardroom'),
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'still',
        brief: still('Two.', 'a plain still, no set'),
        startMs: 6000,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 2,
        type: 'still',
        brief: stillInSet('Three.', 'the same boardroom, another angle', 'The boardroom'),
        startMs: 12000,
        durationMs: 6000,
      },
    ]
    await replaceShotList(db, FIXTURE_PROJECT_ID, rows)
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    ids = { inSet: slots[0]!.id, noSet: slots[1]!.id, linked: slots[2]!.id }
  })

  it('saves a camera on a still in a set, which then owes work (decision 275)', async () => {
    const result = await editBriefAction(FIXTURE_PROJECT_ID, ids.inSet, {
      camera: { facing: 'west', position: 'the corridor glass', lens: '50mm' },
    })
    expect(result.ok).toBe(true)
    const stored = await getShotSlot(db, ids.inSet)
    expect((stored?.brief as { camera?: unknown }).camera).toEqual({
      facing: 'west',
      position: 'the corridor glass',
      lens: '50mm',
    })
    expect(slotNeedsResolution(stored!)).toBe(true)
  })

  it('refuses a camera on a slot that names no set', async () => {
    expect(
      await editBriefAction(FIXTURE_PROJECT_ID, ids.noSet, {
        camera: { facing: 'west', position: 'x y z' },
      }),
    ).toEqual({
      ok: false,
      error: 'Only a still in a set has a camera to place.',
    })
  })

  // Review Focus 5.
  it('refuses a camera on a linked slot', async () => {
    await linkSlotReuse(db, ids.linked, ids.inSet)
    const result = await editBriefAction(FIXTURE_PROJECT_ID, ids.linked, {
      camera: { facing: 'west', position: 'x y z' },
    })
    expect(result.ok).toBe(false)
  })

  it('saves occupants on a still in a set, and switching it off removes the key (decision 549)', async () => {
    expect(await editBriefAction(FIXTURE_PROJECT_ID, ids.inSet, { occupants: true })).toEqual({
      ok: true,
    })
    const on = await getShotSlot(db, ids.inSet)
    expect((on?.brief as { occupants?: unknown }).occupants).toBe(true)

    expect(await editBriefAction(FIXTURE_PROJECT_ID, ids.inSet, { occupants: false })).toEqual({
      ok: true,
    })
    const off = await getShotSlot(db, ids.inSet)
    expect(off?.brief).not.toHaveProperty('occupants')
  })

  it('refuses occupants on a slot that names no set', async () => {
    expect(await editBriefAction(FIXTURE_PROJECT_ID, ids.noSet, { occupants: true })).toEqual({
      ok: false,
      error: 'Only a still in a set can show its occupants.',
    })
  })
})

const graphicBrief = (entity: string): ShotBrief => ({
  type: 'graphic',
  coversText: 'Four.',
  description: 'a graphic',
  motion: { kind: 'static' },
  transition: 'cut',
  scene: {
    elements: [
      {
        kind: 'logo',
        id: 'l1',
        cell: { col: 0, row: 0, colSpan: 4, rowSpan: 4 },
        enter: { kind: 'fade', atMs: 0 },
        entity,
      },
    ],
  },
})

describeDb('attaching an uploaded mark to a waiting graphic (decision 268, Plan B)', () => {
  let chapterId: string

  beforeEach(async () => {
    vi.clearAllMocks()
    await seed(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'Four.',
      estRuntimeSec: 6,
    })
    chapterId = chapter.id
  })

  /** A graphic slot whose one logo element names `entity` and carries no asset yet. */
  async function seedGraphicSlot(entity: string): Promise<string> {
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId,
        index: 0,
        type: 'graphic',
        brief: graphicBrief(entity),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    await setSlotResolution(db, slot!.id, { status: 'placeholder', candidates: [] })
    return slot!.id
  }

  it('resolves once a matching mark is in the library, writing back its asset id', async () => {
    const slotId = await seedGraphicSlot('Wirecard AG')
    await db
      .insert(assets)
      .values({
        id: '01HQ00000000000000000000M1',
        kind: 'logo',
        r2Key: 'boom-busters/logos/wirecard.png',
        channelId: FIRST_CHANNEL_ID,
        contentHash: 'fixture-logo-wirecard-ag',
        licence: 'Uploaded by owner',
        title: 'Wirecard AG',
        width: 200,
        height: 200,
      })
      .onConflictDoNothing()

    expect(await attachGraphicLogosAction(FIXTURE_PROJECT_ID, slotId)).toEqual({ ok: true })

    const row = (await getShotSlot(db, slotId))!
    expect(row.status).toBe('resolved')
    const brief = row.brief as unknown as { scene: { elements: { assetId?: string }[] } }
    expect(brief.scene.elements[0]?.assetId).toBe('01HQ00000000000000000000M1')
  })

  it('stays a placeholder without a match, naming the mark that is missing', async () => {
    const slotId = await seedGraphicSlot('Globex Corporation')

    expect(await attachGraphicLogosAction(FIXTURE_PROJECT_ID, slotId)).toEqual({
      ok: false,
      error: 'A mark for "Globex Corporation" is still missing.',
    })

    const row = (await getShotSlot(db, slotId))!
    expect(row.status).toBe('placeholder')
    const brief = row.brief as unknown as { scene: { elements: { assetId?: string }[] } }
    expect(brief.scene.elements[0]?.assetId).toBeUndefined()
  })

  it('resolves a graphic written as code without asking for the scene mark it replaced (decision 295)', async () => {
    const slotId = await seedGraphicSlot('Globex Corporation')
    const source = 'function Graphic() { return null }'
    const brief = {
      ...graphicBrief('Globex Corporation'),
      code: {
        version: 1 as const,
        source,
        compiled: source,
        title: 'Globex, counted up',
        facts: [],
        words: [],
        durationMs: 6000,
      },
    }
    await updateSlotBrief(db, slotId, brief)

    expect(await attachGraphicLogosAction(FIXTURE_PROJECT_ID, slotId)).toEqual({ ok: true })

    const row = (await getShotSlot(db, slotId))!
    expect(row.status).toBe('resolved')
    // The stamp matches the row, so Fetch owes the slot nothing.
    expect(slotNeedsResolution(row)).toBe(false)
    // The old scene is left as it was: only the code decides what plays.
    const stored = row.brief as unknown as { scene: { elements: { assetId?: string }[] } }
    expect(stored.scene.elements[0]?.assetId).toBeUndefined()
  })

  it('keeps the camera track when it writes the asset id back (decision 290)', async () => {
    const brief: ShotBrief = {
      type: 'graphic',
      coversText: 'Four.',
      description: 'a graphic',
      motion: { kind: 'static' },
      transition: 'cut',
      scene: {
        elements: [
          {
            kind: 'logo',
            id: 'l1',
            cell: { col: 0, row: 0, colSpan: 4, rowSpan: 4 },
            enter: { kind: 'fade', atMs: 0 },
            entity: 'Wirecard AG',
          },
        ],
        camera: [{ atMs: 1000, focus: 'l1', zoom: 1.2 }],
      },
    }
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      { chapterId, index: 0, type: 'graphic', brief, startMs: 0, durationMs: 6000 },
    ])
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    await setSlotResolution(db, slot!.id, { status: 'placeholder', candidates: [] })
    await db
      .insert(assets)
      .values({
        id: '01HQ00000000000000000000M1',
        kind: 'logo',
        r2Key: 'boom-busters/logos/wirecard.png',
        channelId: FIRST_CHANNEL_ID,
        contentHash: 'fixture-logo-wirecard-ag',
        licence: 'Uploaded by owner',
        title: 'Wirecard AG',
        width: 200,
        height: 200,
      })
      .onConflictDoNothing()

    expect(await attachGraphicLogosAction(FIXTURE_PROJECT_ID, slot!.id)).toEqual({ ok: true })

    const stored = (await getShotSlot(db, slot!.id))!.brief as unknown as {
      scene: { camera?: unknown }
    }
    expect(stored.scene.camera).toEqual([{ atMs: 1000, focus: 'l1', zoom: 1.2 }])
  })

  // Decision 289: a graphic's intent is the owner's to reword.
  it('stores an edited intent on a graphic, and keeps its scene', async () => {
    const slotId = await seedGraphicSlot('Wirecard AG')
    const result = await editBriefAction(FIXTURE_PROJECT_ID, slotId, {
      intent: '  Four billion is the story.  ',
    })
    expect(result.ok).toBe(true)
    const brief = (await getShotSlot(db, slotId))!.brief as unknown as {
      intent?: string
      scene?: unknown
    }
    expect(brief.intent).toBe('Four billion is the story.')
    expect(brief.scene).toBeDefined()
  })

  it('refuses an empty intent', async () => {
    const slotId = await seedGraphicSlot('Wirecard AG')
    expect(await editBriefAction(FIXTURE_PROJECT_ID, slotId, { intent: '   ' })).toEqual({
      ok: false,
      error: 'That edit is not valid.',
    })
  })

  it('does not store an intent on a still', async () => {
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId,
        index: 0,
        type: 'still',
        brief: still('Four.', 'a plain still, no set'),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    const [slot] = await listShotSlots(db, FIXTURE_PROJECT_ID)
    await editBriefAction(FIXTURE_PROJECT_ID, slot!.id, { intent: 'Not for a still.' })
    const stored = (await getShotSlot(db, slot!.id))!.brief as { intent?: string }
    expect(stored.intent).toBeUndefined()
  })
})

// Decision 278: a set's photo can be a slot's shot, copied so it outlives the set.
describeDb('showing a set photo in a slot (decision 278)', () => {
  let slotId = ''
  let archivalId = ''
  let setId = ''
  const plate = (contentHash: string, origin: 'uploaded' | 'generated') => ({
    r2Key: `boom-busters/sets/${FIXTURE_PROJECT_ID}/${contentHash}.jpg`,
    contentHash,
    mimeType: 'image/jpeg' as const,
    width: 1600,
    height: 900,
    view: contentHash === 'north' ? ('north' as const) : ('east' as const),
    origin,
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    storage.configured = true
    storage.getObjectBytes.mockResolvedValue({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/jpeg',
    })
    storage.putObject.mockResolvedValue(undefined)
    await seed(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The board',
      contentMd: 'One.\n\nTwo.',
      estRuntimeSec: 20,
    })
    const archival: ShotBrief = {
      type: 'archival',
      coversText: 'Two.',
      description: 'The real room.',
      motion: { kind: 'static' },
      transition: 'cut',
      query: 'q',
      mustShow: 'the room',
    }
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'a room'),
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'archival',
        brief: archival,
        startMs: 6000,
        durationMs: 6000,
      },
    ])
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    slotId = slots[0]!.id
    archivalId = slots[1]!.id
    const set = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Photo Test Boardroom',
      look: 'glass',
    })
    setId = set.id
    await setSetPlates(db, set.id, [plate('north', 'uploaded'), plate('east', 'generated')])
  })

  afterEach(async () => {
    storage.configured = false
    await deleteProjectSet(db, setId)
  })

  it('copies the photo to the slot and makes it the chosen shot', async () => {
    const result = await showSetPhotoAction({
      projectId: FIXTURE_PROJECT_ID,
      slotId,
      setId,
      contentHash: 'east',
    })
    expect(result).toEqual({ ok: true })
    const key = storage.putObject.mock.calls[0]?.[0] as string
    expect(key).toMatch(
      new RegExp(`^boom-busters/uploads/${FIXTURE_PROJECT_ID}/[0-9a-f]{64}\\.jpg$`),
    )
    const row = await getShotSlot(db, slotId)
    const chosen = (row!.candidates as SlotCandidate[]).find((candidate) => candidate.chosen)
    expect(chosen).toMatchObject({
      r2Key: key,
      summary: 'Photo Test Boardroom, east wall',
      licence: 'Generated set plate',
      rights: { basis: 'own' },
      sourceUrl: `set://${setId}/east`,
    })
    expect(row!.status).toBe('resolved')
  })

  it('refuses a generated photo on a real-footage slot, and takes an uploaded one', async () => {
    expect(
      await showSetPhotoAction({
        projectId: FIXTURE_PROJECT_ID,
        slotId: archivalId,
        setId,
        contentHash: 'east',
      }),
    ).toEqual({
      ok: false,
      error: 'A real-footage slot takes only a photo you uploaded; this one was generated.',
    })
    expect(
      await showSetPhotoAction({
        projectId: FIXTURE_PROJECT_ID,
        slotId: archivalId,
        setId,
        contentHash: 'north',
      }),
    ).toEqual({ ok: true })
  })

  it('records an upload’s source, and refuses an incomplete answer or a stretch past the end (decision 582)', async () => {
    const clip: SlotCandidate = {
      id: 'upload-clip',
      provider: 'upload',
      kind: 'video',
      sourceUrl: 'upload://clip',
      licence: 'Uploaded by owner',
      durationMs: 20_000,
      chosen: true,
    }
    const slot = (await getShotSlot(db, archivalId))!
    await setSlotResolution(db, archivalId, {
      candidates: [clip],
      status: 'resolved',
      answered: { brief: slot.brief, route: slot.route },
    })
    const save = (details: unknown, id = 'upload-clip') =>
      saveUploadDetailsAction(FIXTURE_PROJECT_ID, archivalId, id, details)
    const rights = {
      basis: 'commentary',
      sourceUrl: 'https://example.com/interview',
      owner: 'France 24',
      reason: 'The narration answers it',
    }

    expect(await save({ rights: { basis: 'commentary' }, sound: null })).toEqual({
      ok: false,
      error:
        'Still needed: a link to where it came from, who made it, what the narration says about it.',
    })
    expect(await save({ rights: { ...rights, sourceUrl: 'a page' }, sound: null })).toEqual({
      ok: false,
      error: 'The link must be a full web address.',
    })
    expect(await save({ rights, sound: { fromMs: 0, durationMs: 30_000 } })).toEqual({
      ok: false,
      error: 'A heard clip runs 3 to 12 seconds.',
    })
    expect(await save({ rights, sound: { fromMs: 15_000, durationMs: 8_000 } })).toEqual({
      ok: false,
      error: 'This clip is 20.0 seconds long; that stretch runs past its end.',
    })
    expect((await save({ rights, sound: null }, 'gone')).ok).toBe(false)

    const sound = { fromMs: 4_000, durationMs: 8_000 }
    expect(await save({ rights, sound })).toEqual({ ok: true })
    const stored = (await getShotSlot(db, archivalId))!
    expect(stored.candidates[0]).toMatchObject({ rights, sound })
    // The picture is the same picture, so nothing is owed a fetch.
    expect(slotNeedsResolution(stored)).toBe(false)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('says so when the photo has left the set', async () => {
    expect(
      await showSetPhotoAction({
        projectId: FIXTURE_PROJECT_ID,
        slotId,
        setId,
        contentHash: 'gone',
      }),
    ).toEqual({ ok: false, error: 'That photo is no longer in the set.' })
    expect(storage.putObject).not.toHaveBeenCalled()
  })
})

// Decision 279: with no run parked on the plan, the approval would wake
// nothing, so Fetch visuals starts a run at the fetch pass instead.
describeDb('Fetch visuals with or without a parked run (decision 279)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
  })

  it('wakes the run parked on the plan', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({ name: 'visuals/plan.approved' })
  })

  it('resumes at the fetch pass when the planning run failed', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'failed' })
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/fetch.resume',
      data: { projectId: FIXTURE_PROJECT_ID },
    })
  })
})

// Decision 322: an approved board reopens from any later stage, as Fetch
// visuals' resume, keeping every pick and upload.
describeDb('Back to visuals (decision 322)', () => {
  let slotId = ''

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.',
      estRuntimeSec: 6,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'a lab'),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    slotId = (await listShotSlots(db, FIXTURE_PROJECT_ID))[0]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'done', stageStatus: 'approved' })
  })

  it('moves a published project back to visuals and resumes at the fetch pass', async () => {
    expect(await reopenVisualsAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project).toMatchObject({ stage: 'visuals', stageStatus: 'queued', visualsPhase: 'plan' })
    expect(project?.visualsJob).toMatchObject({ op: 'fetch' })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/fetch.resume',
      // Decision 323: the reopen flag is what stops the run buying shots.
      data: { projectId: FIXTURE_PROJECT_ID, reopen: true },
    })
    // The board is kept: the slot is still there.
    expect(await getShotSlot(db, slotId)).toBeDefined()
  })

  it('asks for a Stop while a later stage has a live run, and changes nothing', async () => {
    await ensureRun(db, {
      inngestRunId: 'run-preview-gate',
      functionName: 'assembly-runner',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'assembly',
    })
    const result = await reopenVisualsAction(FIXTURE_PROJECT_ID)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Press Stop first/)
    expect(await getProject(db, FIXTURE_PROJECT_ID)).toMatchObject({
      stage: 'done',
      visualsPhase: 'board',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('waits for a shot that is still busy', async () => {
    await setSlotJob(db, slotId, {
      kind: 'refetch',
      jobId: '01J0000000000000000000JB01',
      startedAt: new Date().toISOString(),
    })
    expect(await reopenVisualsAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'A shot on the board is still busy. Wait for it to finish.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses while the board is still the current stage', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    expect(await reopenVisualsAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'The board is already open.',
    })
  })

  it('reopens a visuals board that was stopped, without a re-plan (decision 323)', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'cancelled' })
    expect(await reopenVisualsAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/fetch.resume',
      data: { projectId: FIXTURE_PROJECT_ID, reopen: true },
    })
    expect(await getShotSlot(db, slotId)).toBeDefined()
  })

  it('puts everything back when Inngest cannot be reached', async () => {
    inngest.send.mockRejectedValueOnce(new Error('offline'))
    const result = await reopenVisualsAction(FIXTURE_PROJECT_ID)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Could not reach Inngest to reopen the board/)
    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project).toMatchObject({ stage: 'done', stageStatus: 'approved', visualsPhase: 'board' })
    expect(project?.visualsJob).toBeNull()
  })
})

// Decision 534: the board goes back to the plan checkpoint as it stands, so
// the Direction card is on screen again without a visuals run planning first.
describeDb('Back to plan (decision 534)', () => {
  let slotId = ''

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.',
      estRuntimeSec: 6,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'a lab'),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    slotId = (await listShotSlots(db, FIXTURE_PROJECT_ID))[0]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'cancelled' })
  })

  it('opens the plan on a stopped board, keeping the slots and sending nothing', async () => {
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op: 'fetch',
      jobId: newId(),
      startedAt: new Date().toISOString(),
    })
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    const project = await getProject(db, FIXTURE_PROJECT_ID)
    expect(project).toMatchObject({
      stage: 'visuals',
      stageStatus: 'cancelled',
      visualsPhase: 'plan',
      visualsJob: null,
    })
    expect(await getShotSlot(db, slotId)).toBeDefined()
    expect(inngest.send).not.toHaveBeenCalled()
    // The plan screen's buttons work from here: Fetch resumes at the fetch
    // pass (decision 279), and Redraft and Re-plan start the replanner.
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/fetch.resume',
      data: { projectId: FIXTURE_PROJECT_ID },
    })
  })

  it('lets the direction be redrafted once the plan is open', async () => {
    expect(await redraftDirectionAction(FIXTURE_PROJECT_ID)).toMatchObject({ ok: false })
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await redraftDirectionAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/replan.requested',
      data: { projectId: FIXTURE_PROJECT_ID, op: 'direction' },
    })
    // An ordinary redraft never starts the cast and the sets over.
    expect(inngest.send.mock.calls[0]?.[0].data).not.toHaveProperty('fresh')
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsJob).not.toHaveProperty('fresh')
  })

  it('redrafts with a new cast and sets, and says so on the event and the job (decision 550)', async () => {
    expect(await redraftDirectionFreshAction(FIXTURE_PROJECT_ID)).toMatchObject({ ok: false })
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await redraftDirectionFreshAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/replan.requested',
      data: { projectId: FIXTURE_PROJECT_ID, op: 'direction', fresh: true },
    })
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsJob).toMatchObject({
      op: 'direction',
      fresh: true,
    })
  })

  it('moves a published project back to the visuals plan, never awaiting review', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'done', stageStatus: 'approved' })
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await getProject(db, FIXTURE_PROJECT_ID)).toMatchObject({
      stage: 'visuals',
      stageStatus: 'cancelled',
      visualsPhase: 'plan',
    })
  })

  it('keeps a failed board failed', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'failed' })
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(await getProject(db, FIXTURE_PROJECT_ID)).toMatchObject({
      stageStatus: 'failed',
      visualsPhase: 'plan',
    })
  })

  it('asks for a Stop while the board run waits at its gate, and changes nothing', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    await ensureRun(db, {
      inngestRunId: 'run-visuals-gate',
      functionName: 'visuals-runner',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'visuals',
    })
    const result = await backToPlanAction(FIXTURE_PROJECT_ID)
    expect(result).toEqual({
      ok: false,
      error:
        'A visuals run is still going or waiting for your review. Press Stop first, then ' +
        'Back to plan.',
    })
    expect(await getProject(db, FIXTURE_PROJECT_ID)).toMatchObject({
      stageStatus: 'awaiting_review',
      visualsPhase: 'board',
    })
  })

  it('waits for a shot that is still busy', async () => {
    await setSlotJob(db, slotId, {
      kind: 'refetch',
      jobId: '01J0000000000000000000JB02',
      startedAt: new Date().toISOString(),
    })
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'A shot on the board is still busy. Wait for it to finish.',
    })
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.visualsPhase).toBe('board')
  })

  it('says the plan is already open', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    expect(await backToPlanAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'The plan is already open.',
    })
  })
})

// Decision 280: "Headline saved" on a card that stays a placeholder read as
// the card being stuck for no reason, so an incomplete card is refused.
describe('saving a headline card without its date', () => {
  it('names what is missing and saves nothing', async () => {
    const result = await saveHeadlineAction(
      '01J0000000000000000000000A',
      '01J000000000000000000000AA',
      {
        outlet: 'Semafor',
        headline: 'Stability AI is running out of cash',
        author: '',
        publishedAt: '',
        description: '',
        emphasis: '',
        showDeck: false,
      },
    )
    expect(result).toEqual({
      ok: false,
      error: 'A headline card needs the publication, the headline and the date. Missing: the date.',
    })
  })
})

// Decision 280: a card is pointed at an article, never at a front page.
describe("setting a headline card's article address", () => {
  const PROJECT = '01J0000000000000000000000A'
  const SLOT = '01J000000000000000000000AA'

  it('refuses a front page, saying what to paste instead', async () => {
    expect(await setHeadlineArticleAction(PROJECT, SLOT, 'https://www.semafor.com/')).toEqual({
      ok: false,
      error: "That is the site's front page. Paste the address of the article itself.",
    })
  })

  it('refuses something that is not a web address', async () => {
    expect(await setHeadlineArticleAction(PROJECT, SLOT, 'Semafor, October 2023')).toEqual({
      ok: false,
      error: 'That is not a web address.',
    })
  })
})

// ---------------------------------------------------------------------------
// The social post card (decision 284)
// ---------------------------------------------------------------------------

// The address rule refuses before any row is read, exactly like the
// headline card's front-page refusal above.
describe("setting a social post's address", () => {
  const PROJECT = '01J0000000000000000000000A'
  const SLOT = '01J000000000000000000000AA'

  it('refuses a profile address', async () => {
    expect(await setSocialPostAction(PROJECT, SLOT, 'https://x.com/EMostaque')).toEqual({
      ok: false,
      error: NOT_A_POST_ERROR,
    })
  })

  it('refuses plain words', async () => {
    expect(await setSocialPostAction(PROJECT, SLOT, 'Emad announced it on X')).toEqual({
      ok: false,
      error: NOT_A_POST_ERROR,
    })
  })
})

describe('saving a social post by hand', () => {
  const PROJECT = '01J0000000000000000000000A'
  const SLOT = '01J000000000000000000000AA'

  it('refuses a date that is not YYYY-MM-DD', async () => {
    expect(await saveSocialPostAction(PROJECT, SLOT, { postedAt: '23 March 2024' })).toEqual({
      ok: false,
      error: 'Use a date like 2024-03-23.',
    })
  })

  it('refuses something that is not an X handle', async () => {
    expect(await saveSocialPostAction(PROJECT, SLOT, { handle: '@not a handle' })).toEqual({
      ok: false,
      error: 'That is not an X handle.',
    })
  })

  it('refuses a date the calendar does not have, in the same words', async () => {
    for (const postedAt of ['2024-13-45', '2023-02-30', '2024-00-10']) {
      expect(await saveSocialPostAction(PROJECT, SLOT, { postedAt }), postedAt).toEqual({
        ok: false,
        error: 'Use a date like 2024-03-23.',
      })
    }
  })

  it('refuses a name longer than X allows', async () => {
    expect(await saveSocialPostAction(PROJECT, SLOT, { authorName: 'N'.repeat(51) })).toEqual({
      ok: false,
      error: 'A name on X can be at most 50 characters.',
    })
  })
})

describe('re-typing to a bare social card', () => {
  it('refuses early, since which post to show is the owner’s choice', async () => {
    expect(
      await retypeSlotAction('01J0000000000000000000000A', '01J000000000000000000000AA', 'social'),
    ).toEqual({ ok: false, error: "Choose which claim's post to show." })
  })
})

describeDb('re-typing a slot to stock on a painted project', () => {
  const still: ShotBrief = {
    type: 'still',
    coversText: 'One.',
    description: 'a painted office',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'a painted office',
  }
  const makeProject = async (medium: 'photograph' | 'painting') => {
    const channel = await createChannel(db, {
      name: `Medium ${medium}`,
      handle: null,
      slug: `m-${medium}-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, language: 'en', medium, formats: [defaultFormat('Main')] },
    })
    const kase = await createCase(db, {
      title: 'Medium',
      category: 'collapse',
      channelId: channel.id,
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Medium' })
    const script = await createScriptVersion(db, project.id)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'One',
      contentMd: 'One.',
      estRuntimeSec: 6,
    })
    await replaceShotList(db, project.id, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'still',
        brief: still,
        startMs: 0,
        durationMs: 6000,
      },
    ])
    const [slot] = await listShotSlots(db, project.id)
    return { projectId: project.id, slotId: slot!.id }
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
  })

  it('refuses a stock target on a painted project and leaves the slot a still', async () => {
    const { projectId, slotId } = await makeProject('painting')
    expect(await retypeSlotAction(projectId, slotId, 'stock')).toEqual({
      ok: false,
      error: PAINTED_NO_STOCK_REFUSAL,
    })
    expect(PAINTED_NO_STOCK_REFUSAL).toContain('painted')
    expect((await getShotSlot(db, slotId))?.type).toBe('still')
  })

  it('still allows archival on a painted project', async () => {
    const { projectId, slotId } = await makeProject('painting')
    expect(await retypeSlotAction(projectId, slotId, 'archival')).toEqual({ ok: true })
    expect((await getShotSlot(db, slotId))?.type).toBe('archival')
  })

  it('holds back an archival shot of a real person turned into a still (decision 574)', async () => {
    const { projectId, slotId } = await makeProject('painting')
    const real = 'A genuine photograph of Nalini Ambady in her office.'
    await retypeShotSlot(db, slotId, 'archival', {
      type: 'archival',
      coversText: 'One.',
      description: real,
      motion: { kind: 'static' },
      transition: 'cut',
      query: real,
      mustShow: real,
    })
    await setVisualsPhase(db, projectId, 'board')
    expect(await retypeSlotAction(projectId, slotId, 'still')).toEqual({ ok: true })
    const slot = await getShotSlot(db, slotId)
    expect(slot).toMatchObject({ type: 'still', status: 'placeholder' })
    expect(slot?.refusal).toMatchObject({ withheld: true })
    // Nothing is asked of the image model.
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('still allows stock on a photographed project', async () => {
    const { projectId, slotId } = await makeProject('photograph')
    expect(await retypeSlotAction(projectId, slotId, 'stock')).toEqual({ ok: true })
    expect((await getShotSlot(db, slotId))?.type).toBe('stock')
  })
})

describe('bad ids on the social board actions', () => {
  it('refuses removeSocialImageAction', async () => {
    expect(await removeSocialImageAction('not-an-id', 'not-an-id', 'avatar')).toEqual({
      ok: false,
      error: 'Unknown id',
    })
  })

  it('refuses linkCastHandleAction', async () => {
    expect(await linkCastHandleAction('not-an-id', 'not-an-id', 'emostaque')).toEqual({
      ok: false,
      error: 'Unknown id',
    })
  })

  it('refuses unlinkCastHandleAction', async () => {
    expect(await unlinkCastHandleAction('not-an-id', 'not-an-id', 'not-an-id')).toEqual({
      ok: false,
      error: 'Unknown id',
    })
  })
})

const social = (coversText: string, postUrl: string): ShotBrief => ({
  type: 'social',
  coversText,
  description: 'a post card',
  motion: { kind: 'static' },
  transition: 'cut',
  sourceClaimId: fixtureId('CLAIM', 30),
  postUrl,
})

describeDb('editing a social post card (decision 284)', () => {
  const POST_URL = 'https://x.com/i/status/1740000000000000001'
  let slotId: string
  let stockId: string

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    storage.configured = false
    await seed(db)
    await db.delete(shotSlots)
    await db.delete(socialPosts)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The post',
      contentMd: 'One.\n\nTwo.',
      estRuntimeSec: 12,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'social',
        brief: social('One.', POST_URL),
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'stock',
        brief: stock('Two.', 'a newsroom'),
        startMs: 6000,
        durationMs: 6000,
      },
    ])
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    slotId = slots[0]!.id
    stockId = slots[1]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
  })

  it('writes the new address and clears the old excerpt and highlight, then re-fetches', async () => {
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text: 'As my notifications are RIP some notes: I decided to step down to fix this.',
      postedAt: '2024-01-01',
    })
    expect(
      await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, {
        excerpt: 'I decided to step down to fix this.',
      }),
    ).toEqual({ ok: true })
    inngest.send.mockClear()

    const other = 'https://x.com/AnotherHandle/status/9990000000000000009'
    expect(await setSocialPostAction(FIXTURE_PROJECT_ID, slotId, other)).toEqual({ ok: true })

    const row = (await getShotSlot(db, slotId))!
    const brief = row.brief as unknown as { postUrl: string; excerpt?: string; emphasis?: string }
    expect(brief.postUrl).toBe('https://x.com/i/status/9990000000000000009')
    expect(brief.excerpt).toBeUndefined()
    expect(brief.emphasis).toBeUndefined()
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/refetch.requested',
      data: { projectId: FIXTURE_PROJECT_ID, slotId, note: 'Post address changed' },
    })
  })

  it('saves the owner’s own correction to the post record and re-fetches', async () => {
    expect(
      await saveSocialPostAction(FIXTURE_PROJECT_ID, slotId, {
        authorName: 'Emad Mostaque',
        handle: '@EMostaque',
        text: 'The corrected words.',
        postedAt: '2024-03-23',
      }),
    ).toEqual({ ok: true })

    const record = await getSocialPost(db, POST_URL)
    expect(record).toMatchObject({
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text: 'The corrected words.',
      postedAt: '2024-03-23',
      status: 'manual',
    })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/refetch.requested',
      data: { note: 'Post details edited' },
    })
  })

  it('refuses excerpt and highlight edits with no post text yet, in the missing-fields wording', async () => {
    expect(await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, { excerpt: 'anything' })).toEqual(
      {
        ok: false,
        error: `${SOCIAL_MISSING_PREFIX}the name, the handle, the text, the date.`,
      },
    )
  })

  it('refuses an excerpt that is not word for word, and a highlight outside it', async () => {
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text: 'As my notifications are RIP some notes: I decided to step down to fix this.',
      postedAt: '2024-01-01',
    })

    expect(
      await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, {
        excerpt: 'I resigned from the company today',
      }),
    ).toEqual({ ok: false, error: SOCIAL_EXCERPT_NOT_VERBATIM })

    expect(
      await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, {
        excerpt: 'I decided to step down to fix this.',
        emphasis: 'RIP some notes',
      }),
    ).toEqual({ ok: false, error: SOCIAL_HIGHLIGHT_OUTSIDE })
  })

  it('saves a verbatim excerpt and a highlight found inside it', async () => {
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text: 'As my notifications are RIP some notes: I decided to step down to fix this.',
      postedAt: '2024-01-01',
    })

    expect(
      await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, {
        excerpt: 'I decided to step down to fix this.',
        emphasis: 'step down',
      }),
    ).toEqual({ ok: true })

    const row = (await getShotSlot(db, slotId))!
    const brief = row.brief as unknown as { excerpt?: string; emphasis?: string }
    expect(brief.excerpt).toBe('I decided to step down to fix this.')
    expect(brief.emphasis).toBe('step down')
  })

  it('refuses a highlight longer than a brief may hold, in plain words, and writes nothing', async () => {
    const phrase = 'word '.repeat(24) + 'end.'
    expect(phrase.length).toBe(124)
    const highlight = phrase.slice(0, 121)
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text: `Before it: ${phrase} After it.`,
      postedAt: '2024-01-01',
    })

    expect(await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, { emphasis: highlight })).toEqual(
      { ok: false, error: 'A highlight can be at most 120 characters.' },
    )
    // The slot is still readable, so nothing short of a re-plan is needed.
    const row = (await getShotSlot(db, slotId))!
    expect((row.brief as { emphasis?: string }).emphasis).toBeUndefined()
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses an excerpt longer than a brief may hold, in plain words', async () => {
    const text = 'All of these words are the post. '.repeat(70).trim()
    expect(text.length).toBeGreaterThan(2000)
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text,
      postedAt: '2024-01-01',
    })

    expect(await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, { excerpt: text })).toEqual({
      ok: false,
      error: 'An excerpt can be at most 2,000 characters.',
    })
    const row = (await getShotSlot(db, slotId))!
    expect((row.brief as { excerpt?: string }).excerpt).toBeUndefined()
  })

  it('drops both pictures when the address moves to another account’s post', async () => {
    await setSocialPostManual(db, POST_URL, { handle: 'EMostaque' })
    await finaliseUpload(slotId, 'social-avatar')
    await finaliseUpload(slotId, 'social-image')
    inngest.send.mockClear()

    const other = 'https://x.com/AnotherHandle/status/9990000000000000009'
    expect(await setSocialPostAction(FIXTURE_PROJECT_ID, slotId, other)).toEqual({ ok: true })

    const brief = (await getShotSlot(db, slotId))!.brief as {
      avatarAssetId?: string
      mediaAssetId?: string
    }
    expect(brief.mediaAssetId).toBeUndefined()
    expect(brief.avatarAssetId).toBeUndefined()
  })

  it('keeps the profile picture, but not the image, for another post by the same account', async () => {
    await setSocialPostManual(db, POST_URL, { handle: 'EMostaque' })
    await finaliseUpload(slotId, 'social-avatar')
    await finaliseUpload(slotId, 'social-image')
    const avatarAssetId = ((await getShotSlot(db, slotId))!.brief as { avatarAssetId?: string })
      .avatarAssetId
    expect(avatarAssetId).toBeDefined()

    // The same account, typed in a different case.
    const sameAccount = 'https://x.com/emostaque/status/9990000000000000010'
    expect(await setSocialPostAction(FIXTURE_PROJECT_ID, slotId, sameAccount)).toEqual({
      ok: true,
    })

    const brief = (await getShotSlot(db, slotId))!.brief as {
      avatarAssetId?: string
      mediaAssetId?: string
    }
    expect(brief.mediaAssetId).toBeUndefined()
    expect(brief.avatarAssetId).toBe(avatarAssetId)
  })

  it('unlinks a cast member’s handle and judges the slot again', async () => {
    for (const existing of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, existing.id)
    }
    const member = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    expect(await linkCastHandleAction(FIXTURE_PROJECT_ID, member.id, 'EMostaque')).toEqual({
      ok: true,
    })
    inngest.send.mockClear()

    expect(await unlinkCastHandleAction(FIXTURE_PROJECT_ID, member.id, slotId)).toEqual({
      ok: true,
    })
    const row = (await listCastMembers(db, FIXTURE_PROJECT_ID)).find(({ id }) => id === member.id)
    expect(row?.xHandle).toBeNull()
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/refetch.requested',
      data: { projectId: FIXTURE_PROJECT_ID, slotId, note: 'Cast link removed' },
    })
    await deleteCastMember(db, member.id)
  })

  it('refuses a patch that would leave the stored highlight outside the new excerpt, and writes nothing', async () => {
    const text =
      'As my notifications are RIP some notes: I decided to step down. My shares were worth $101m at the peak.'
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text,
      postedAt: '2024-01-01',
    })
    expect(await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, { emphasis: '$101m' })).toEqual({
      ok: true,
    })

    // Touches only the excerpt; the stored highlight is left in place by the
    // patch, but it does not survive inside this excerpt.
    const excerptWithoutFigure = 'As my notifications are RIP some notes: I decided to step down.'
    expect(
      await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, { excerpt: excerptWithoutFigure }),
    ).toEqual({ ok: false, error: SOCIAL_HIGHLIGHT_OUTSIDE })

    const row = (await getShotSlot(db, slotId))!
    const brief = row.brief as unknown as { excerpt?: string; emphasis?: string }
    expect(brief.excerpt).toBeUndefined()
    expect(brief.emphasis).toBe('$101m')
  })

  it('clears the excerpt while a stored highlight still fits the full text', async () => {
    const text =
      'As my notifications are RIP some notes: I decided to step down. My shares were worth $101m at the peak.'
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text,
      postedAt: '2024-01-01',
    })
    expect(
      await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, {
        excerpt: 'As my notifications are RIP some notes: I decided to step down.',
        emphasis: 'RIP some notes',
      }),
    ).toEqual({ ok: true })

    expect(await saveSocialCardAction(FIXTURE_PROJECT_ID, slotId, { excerpt: null })).toEqual({
      ok: true,
    })

    const row = (await getShotSlot(db, slotId))!
    const brief = row.brief as unknown as { excerpt?: string; emphasis?: string }
    expect(brief.excerpt).toBeUndefined()
    expect(brief.emphasis).toBe('RIP some notes')
  })

  it('surfaces the reason a re-read refuses, leaving the stored post untouched', async () => {
    await setSocialPostManual(db, POST_URL, {
      authorName: 'Emad Mostaque',
      handle: 'EMostaque',
      text: 'Original words nobody has corrected away.',
      postedAt: '2024-01-01',
    })
    socialSource.refetchPost.mockRejectedValueOnce(
      new Error('X says this post does not exist or is not public.'),
    )

    expect(await refetchSocialPostAction(FIXTURE_PROJECT_ID, slotId)).toEqual({
      ok: false,
      error: 'X says this post does not exist or is not public.',
    })
    expect((await getSocialPost(db, POST_URL))?.text).toBe(
      'Original words nobody has corrected away.',
    )
  })

  it('re-fetches through the board’s own resolve path on a successful re-read', async () => {
    socialSource.refetchPost.mockResolvedValueOnce({
      url: POST_URL,
      platform: 'x',
      postId: '1740000000000000001',
      handle: 'EMostaque',
      authorName: 'Emad Mostaque',
      text: 'Freshly read words.',
      postedAt: '2024-01-01',
      endedWithMediaLink: false,
      provenance: { authorName: 'oembed', handle: 'oembed', text: 'oembed', postedAt: 'oembed' },
      status: 'fetched',
      failureReason: null,
    })

    expect(await refetchSocialPostAction(FIXTURE_PROJECT_ID, slotId)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/refetch.requested',
      data: { projectId: FIXTURE_PROJECT_ID, slotId, note: 'Post re-read' },
    })
  })

  // The old bug: `postIsRenderable` only checks for missing fields, so a
  // "Read again" on a post too long for the card, with no excerpt, used to
  // stamp the slot resolved on the strength of those fields alone. The fix
  // hands readiness entirely to the board's own resolve path instead, so no
  // status is written here at all.
  it('does not mark a too-long, excerpt-less post resolved on the strength of its fields alone', async () => {
    const tooLong = 'A long word. '.repeat(200).trim()
    socialSource.refetchPost.mockResolvedValueOnce({
      url: POST_URL,
      platform: 'x',
      postId: '1740000000000000001',
      handle: 'EMostaque',
      authorName: 'Emad Mostaque',
      text: tooLong,
      postedAt: '2024-01-01',
      endedWithMediaLink: false,
      provenance: { authorName: 'oembed', handle: 'oembed', text: 'oembed', postedAt: 'oembed' },
      status: 'fetched',
      failureReason: null,
    })

    expect(await refetchSocialPostAction(FIXTURE_PROJECT_ID, slotId)).toEqual({ ok: true })
    expect((await getShotSlot(db, slotId))?.status).not.toBe('resolved')
  })

  it('removes the avatar image without touching anything else on the brief, re-resolving both the upload and the removal', async () => {
    await finaliseUpload(slotId, 'social-avatar')
    expect(
      ((await getShotSlot(db, slotId))!.brief as { avatarAssetId?: string }).avatarAssetId,
    ).toBeDefined()
    // The uploaded image changes the room left for the post's text, so the
    // slot is judged again rather than left at whatever it said before.
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/refetch.requested',
      data: { projectId: FIXTURE_PROJECT_ID, slotId, note: 'Post image uploaded' },
    })
    inngest.send.mockClear()

    expect(await removeSocialImageAction(FIXTURE_PROJECT_ID, slotId, 'avatar')).toEqual({
      ok: true,
    })
    const row = (await getShotSlot(db, slotId))!
    expect((row.brief as { avatarAssetId?: string }).avatarAssetId).toBeUndefined()
    expect((row.brief as { postUrl: string }).postUrl).toBe(POST_URL)
    // Removing it is the same kind of change, the other way.
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
      name: 'visuals/refetch.requested',
      data: { projectId: FIXTURE_PROJECT_ID, slotId, note: 'Post image removed' },
    })
  })

  async function finaliseUpload(
    id: string,
    purpose: 'social-avatar' | 'social-image',
  ): Promise<void> {
    storage.configured = true
    vi.mocked(headObject).mockResolvedValue({ size: 12_345, contentType: 'image/png' })
    const result = await finaliseOwnUploadAction({
      projectId: FIXTURE_PROJECT_ID,
      slotId: id,
      fileType: 'image/png',
      fileName: 'avatar.png',
      contentHash: 'c'.repeat(64),
      purpose,
    })
    expect(result).toEqual({ ok: true })
  }

  it('writes the uploaded avatar and attached image onto the brief, never the candidate strip', async () => {
    await finaliseUpload(slotId, 'social-avatar')
    const withAvatar = (await getShotSlot(db, slotId))!
    expect((withAvatar.brief as { avatarAssetId?: string }).avatarAssetId).toBeDefined()
    expect(withAvatar.candidates).toEqual([])

    await finaliseUpload(slotId, 'social-image')
    const withMedia = (await getShotSlot(db, slotId))!
    expect((withMedia.brief as { mediaAssetId?: string }).mediaAssetId).toBeDefined()
    expect(withMedia.candidates).toEqual([])
  })

  it('refuses a social-purpose upload on a slot that is not a post card', async () => {
    storage.configured = true
    vi.mocked(headObject).mockResolvedValue({ size: 12_345, contentType: 'image/png' })
    expect(
      await finaliseOwnUploadAction({
        projectId: FIXTURE_PROJECT_ID,
        slotId: stockId,
        fileType: 'image/png',
        fileName: 'avatar.png',
        contentHash: 'd'.repeat(64),
        purpose: 'social-avatar',
      }),
    ).toEqual({ ok: false, error: 'This is not a post slot.' })
  })
})

/**
 * Decision 298: the owner may quote any claim whose source is a readable page
 * (a paper, a report, a company announcement), and may paste the address a
 * claim lacks; the planner's news-only rule is unchanged.
 */
describeDb('re-typing to a headline card from any source (decision 298)', () => {
  let stockId: string
  const PAPER_CLAIM_ID = fixtureId('CLAIM', 41)
  const BARE_CLAIM_ID = fixtureId('CLAIM', 42)
  const POST_CLAIM_ID = fixtureId('CLAIM', 43)

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await db.delete(shotSlots)
    // These three are not fixture claims, so `seed` never resets them: the
    // address test below writes one's source, and a later run would read it
    // back as already addressed. Reset each row to what is written here.
    const rows = [
      {
        id: PAPER_CLAIM_ID,
        text: 'The latent diffusion paper was posted to arXiv in December 2021.',
        sourceUrl: 'https://arxiv.org/abs/2112.10752',
        confidence: 'sourced' as const,
      },
      {
        id: BARE_CLAIM_ID,
        text: 'Stability AI provided the compute for training.',
        sourceUrl: null,
        confidence: 'single_source' as const,
      },
      {
        id: POST_CLAIM_ID,
        text: 'Emad Mostaque announced his resignation on X.',
        sourceUrl: 'https://x.com/EMostaque/status/1740000000000000002',
        confidence: 'sourced' as const,
      },
    ]
    for (const row of rows) {
      await db
        .insert(claims)
        .values({ ...row, dossierId: FIXTURE_DOSSIER_ID, sourceType: 'other' })
        .onConflictDoUpdate({
          target: claims.id,
          set: { sourceUrl: row.sourceUrl, sourceType: 'other', quarantined: false },
        })
    }
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The paper',
      contentMd: 'One.',
      estRuntimeSec: 6,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'a lab'),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    stockId = slots[0]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
  })

  it('offers the paper claim with its address, and the bare claim as needing one', async () => {
    const model = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    const paper = model.articleClaims.find((claim) => claim.id === PAPER_CLAIM_ID)
    const bare = model.articleClaims.find((claim) => claim.id === BARE_CLAIM_ID)
    expect(paper).toMatchObject({
      sourceType: 'other',
      hasAddress: true,
      label: 'arxiv.org/abs/2112.10752',
    })
    expect(bare).toMatchObject({ sourceType: 'other', hasAddress: false })
    // Claims with an address come first, so the ones ready to quote are at the top.
    const firstBare = model.articleClaims.findIndex((claim) => !claim.hasAddress)
    const lastWithAddress = model.articleClaims.map((claim) => claim.hasAddress).lastIndexOf(true)
    expect(lastWithAddress).toBeLessThan(firstBare)
  })

  it('never offers a claim sourced to an X post, which has a card of its own', async () => {
    const model = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    expect(model.articleClaims.some((claim) => claim.id === POST_CLAIM_ID)).toBe(false)
    expect(await retypeToHeadlineAction(FIXTURE_PROJECT_ID, stockId, POST_CLAIM_ID)).toEqual({
      ok: false,
      error: 'That claim is sourced to an X post. Show it as a post card instead.',
    })
  })

  it('quotes a claim sourced to a paper', async () => {
    expect(await retypeToHeadlineAction(FIXTURE_PROJECT_ID, stockId, PAPER_CLAIM_ID)).toEqual({
      ok: true,
    })
    const slot = (await getShotSlot(db, stockId))!
    expect(slot.type).toBe('headline')
    expect(slot.brief).toMatchObject({ type: 'headline', sourceClaimId: PAPER_CLAIM_ID })
  })

  it('refuses a claim with no address until one is pasted, then sets it on the claim', async () => {
    expect(await retypeToHeadlineAction(FIXTURE_PROJECT_ID, stockId, BARE_CLAIM_ID)).toEqual({
      ok: false,
      error: 'That claim has no address to read. Paste the address of the page it comes from.',
    })
    expect(
      await retypeToHeadlineAction(FIXTURE_PROJECT_ID, stockId, BARE_CLAIM_ID, 'https://arxiv.org'),
    ).toEqual({
      ok: false,
      error: "That is the site's front page. Paste the address of the page itself.",
    })
    expect(
      await retypeToHeadlineAction(
        FIXTURE_PROJECT_ID,
        stockId,
        BARE_CLAIM_ID,
        ' https://www.stability.ai/news/stable-diffusion-public-release?utm_source=x ',
      ),
    ).toEqual({ ok: true })
    expect((await getClaim(db, BARE_CLAIM_ID))?.sourceUrl).toBe(
      'https://stability.ai/news/stable-diffusion-public-release',
    )
    const slot = (await getShotSlot(db, stockId))!
    expect(slot.brief).toMatchObject({ type: 'headline', sourceClaimId: BARE_CLAIM_ID })
  })
})

describeDb('re-typing to a social post card (decision 284)', () => {
  let stockId: string
  const POST_CLAIM_ID = fixtureId('CLAIM', 40)

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await db.delete(shotSlots)
    await db
      .insert(claims)
      .values({
        id: POST_CLAIM_ID,
        dossierId: FIXTURE_DOSSIER_ID,
        text: 'Emad Mostaque announced his resignation on X.',
        sourceUrl: 'https://x.com/EMostaque/status/1740000000000000002',
        sourceType: 'other',
        confidence: 'sourced',
      })
      .onConflictDoNothing()
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The resignation',
      contentMd: 'One.',
      estRuntimeSec: 6,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'a phone screen'),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    stockId = slots[0]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
  })

  it('refuses a claim with no X post behind it', async () => {
    // fixtureId('CLAIM', 2) is the Wirecard FT article claim seed() writes.
    expect(await retypeToSocialAction(FIXTURE_PROJECT_ID, stockId, fixtureId('CLAIM', 2))).toEqual({
      ok: false,
      error: 'That claim has no X post behind it, so a card cannot show it.',
    })
  })

  it('converts the slot and re-fetches the post', async () => {
    expect(await retypeToSocialAction(FIXTURE_PROJECT_ID, stockId, POST_CLAIM_ID)).toEqual({
      ok: true,
    })
    const row = (await getShotSlot(db, stockId))!
    expect(row.type).toBe('social')
    const brief = row.brief as unknown as { sourceClaimId: string; postUrl: string }
    expect(brief.sourceClaimId).toBe(POST_CLAIM_ID)
    expect(brief.postUrl).toBe('https://x.com/i/status/1740000000000000002')
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({ name: 'visuals/refetch.requested' })
  })

  // Amended 2026-09-30: a pasted post may be filed under any claim, and the
  // claim keeps the source it was verified against.
  it('shows a pasted post under a claim sourced to an article, leaving that source alone', async () => {
    const articleClaim = fixtureId('CLAIM', 2)
    const before = (await scriptableClaims(db, FIXTURE_PROJECT_ID)).find(
      (row) => row.id === articleClaim,
    )!
    expect(
      await retypeToSocialAction(
        FIXTURE_PROJECT_ID,
        stockId,
        articleClaim,
        'https://twitter.com/EMostaque/status/1771400218170519741?s=20',
      ),
    ).toEqual({ ok: true })

    const row = (await getShotSlot(db, stockId))!
    expect(row.type).toBe('social')
    const brief = row.brief as unknown as { sourceClaimId: string; postUrl: string }
    expect(brief.sourceClaimId).toBe(articleClaim)
    expect(brief.postUrl).toBe('https://x.com/i/status/1771400218170519741')

    const after = (await scriptableClaims(db, FIXTURE_PROJECT_ID)).find(
      (row) => row.id === articleClaim,
    )!
    expect(after.sourceUrl).toBe(before.sourceUrl)
  })

  it('refuses a pasted address that is not a post, before touching the slot', async () => {
    expect(
      await retypeToSocialAction(
        FIXTURE_PROJECT_ID,
        stockId,
        fixtureId('CLAIM', 2),
        'https://x.com/EMostaque',
      ),
    ).toEqual({ ok: false, error: NOT_A_POST_ERROR })
    expect((await getShotSlot(db, stockId))!.type).toBe('stock')
  })

  it('refuses a claim that is not in this project', async () => {
    expect(
      await retypeToSocialAction(
        FIXTURE_PROJECT_ID,
        stockId,
        fixtureId('CLAIM', 99),
        'https://x.com/EMostaque/status/1771400218170519741',
      ),
    ).toEqual({ ok: false, error: 'That claim is no longer in this project’s dossier.' })
  })

  it('moves a card to a different pasted post under the same claim', async () => {
    await retypeToSocialAction(FIXTURE_PROJECT_ID, stockId, POST_CLAIM_ID)
    expect(
      await retypeToSocialAction(
        FIXTURE_PROJECT_ID,
        stockId,
        POST_CLAIM_ID,
        'https://x.com/jack/status/20',
      ),
    ).toEqual({ ok: true })
    const brief = (await getShotSlot(db, stockId))!.brief as unknown as { postUrl: string }
    expect(brief.postUrl).toBe('https://x.com/i/status/20')
  })
})

describeDb("linking a cast member's X handle (decision 284)", () => {
  let memberId: string

  beforeEach(async () => {
    vi.clearAllMocks()
    await seed(db)
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, member.id)
    }
    const member = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    memberId = member.id
  })

  it('saves the handle on a member of this project', async () => {
    expect(await linkCastHandleAction(FIXTURE_PROJECT_ID, memberId, '@EMostaque')).toEqual({
      ok: true,
    })
    const [row] = await listCastMembers(db, FIXTURE_PROJECT_ID)
    expect(row?.xHandle).toBe('emostaque')
  })

  it('refuses a member from another project', async () => {
    expect(await linkCastHandleAction('01J0000000000000000000000Z', memberId, 'EMostaque')).toEqual(
      { ok: false, error: 'This cast member belongs to another film.' },
    )
  })

  it('refuses something that is not an X handle', async () => {
    expect(await linkCastHandleAction(FIXTURE_PROJECT_ID, memberId, 'not a handle')).toEqual({
      ok: false,
      error: 'That is not a valid X handle.',
    })
  })

  describe('unlinking', () => {
    const SLOT = '01J000000000000000000000AA'

    beforeEach(async () => {
      await linkCastHandleAction(FIXTURE_PROJECT_ID, memberId, 'EMostaque')
    })

    it('clears the handle on a member of this project', async () => {
      expect(await unlinkCastHandleAction(FIXTURE_PROJECT_ID, memberId, SLOT)).toEqual({
        ok: true,
      })
      const [row] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(row?.xHandle).toBeNull()
    })

    it('refuses a member from another project, leaving the link alone', async () => {
      expect(await unlinkCastHandleAction('01J0000000000000000000000Z', memberId, SLOT)).toEqual({
        ok: false,
        error: 'This cast member belongs to another film.',
      })
      const [row] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(row?.xHandle).toBe('emostaque')
    })

    it('refuses a member that no longer exists', async () => {
      expect(
        await unlinkCastHandleAction(FIXTURE_PROJECT_ID, '01J0000000000000000000000Y', SLOT),
      ).toEqual({ ok: false, error: 'This cast member no longer exists.' })
    })
  })
})

describeDb('job stamps (decision 286)', () => {
  let slotId = ''

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.',
      estRuntimeSec: 30,
    })
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock('One.', 'the lobby'),
        startMs: 0,
        durationMs: 6000,
      },
    ])
    slotId = (await listShotSlots(db, FIXTURE_PROJECT_ID))[0]!.id
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
  })

  /** The one event the action sent, and its data. */
  const sent = () => (inngest.send.mock.calls.at(-1)![0] as { data: Record<string, unknown> }).data

  it('stamps a refetch before it sends, with the id the event carries', async () => {
    expect(await refetchSlotAction(FIXTURE_PROJECT_ID, slotId, 'Regenerate')).toEqual({
      ok: true,
    })
    const stamp = (await getShotSlot(db, slotId))!.pendingJob as { kind: string; jobId: string }
    expect(stamp.kind).toBe('refetch')
    expect(sent()['jobId']).toBe(stamp.jobId)
  })

  it('takes the stamp back when the event cannot be sent', async () => {
    inngest.send.mockRejectedValueOnce(new Error('Inngest is down'))
    const result = await refetchSlotAction(FIXTURE_PROJECT_ID, slotId, 'Regenerate')
    expect(result.ok).toBe(false)
    expect((await getShotSlot(db, slotId))!.pendingJob).toBeNull()
  })

  it('stamps a redirect on the slot', async () => {
    // The action checks the brief's type, which is all a redirect needs.
    await updateSlotBrief(db, slotId, {
      type: 'still',
      coversText: 'One.',
      description: 'the lobby',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: 'An empty lobby at dusk.',
    })
    expect(await redirectSceneAction(FIXTURE_PROJECT_ID, slotId)).toEqual({ ok: true })
    const stamp = (await getShotSlot(db, slotId))!.pendingJob as { kind: string; jobId: string }
    expect(stamp.kind).toBe('redirect')
    expect(sent()['jobId']).toBe(stamp.jobId)
  })

  it('stamps a re-plan on the project under the op the event names', async () => {
    expect(await replanShotsAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    const stamp = (await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob as {
      op: string
      jobId: string
    }
    expect(stamp.op).toBe('shots')
    expect(sent()).toMatchObject({ op: 'shots', jobId: stamp.jobId })
  })

  it('stamps Fetch visuals, and takes it back when the send fails', async () => {
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toMatchObject({
      op: 'fetch',
    })

    inngest.send.mockRejectedValueOnce(new Error('Inngest is down'))
    expect((await approvePlanAction(FIXTURE_PROJECT_ID)).ok).toBe(false)
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toBeNull()
  })

  it('refuses a second Fetch while the first is running, rather than cancelling it', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'running' })
    await ensureRun(db, {
      inngestRunId: 'run-fetching',
      functionName: 'visuals-runner',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'visuals',
    })
    const result = await approvePlanAction(FIXTURE_PROJECT_ID)
    expect(result).toEqual({
      ok: false,
      error: 'The fetch is already running. The board updates as the shots land.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('resumes a stranded fetch: the stage says running and no run is behind it', async () => {
    // The runner died without its onFailure. Refusing here would leave only
    // a paid re-plan as the way out (decision 279's resume is free).
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'running' })
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({ name: 'visuals/fetch.resume' })
  })

  /** A plan-level stamp `ageMs` old, and optionally a live replanner run behind it. */
  async function replanning(op: 'shots' | 'repair' | 'direction', ageMs: number, live: boolean) {
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op,
      jobId: newId(),
      startedAt: new Date(Date.now() - ageMs).toISOString(),
    })
    if (live) {
      await ensureRun(db, {
        inngestRunId: `run-replan-${op}`,
        functionName: 'visuals-replanner',
        projectId: FIXTURE_PROJECT_ID,
        stage: 'visuals',
      })
    }
  }

  it('refuses Fetch while a re-plan designs its graphics, long after the stamp went stale (decision 530)', async () => {
    await replanning('shots', JOB_STALE_MS * 4, true)
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error:
        'The re-plan is still running. Fetch visuals when it has landed and its graphics are designed.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
    // The re-plan's own stamp stays: Fetch wrote nothing.
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toMatchObject({ op: 'shots' })
  })

  it('refuses Fetch while the Fix runs (decision 530)', async () => {
    await replanning('repair', 1000, true)
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'The fix is still running. Fetch visuals when it has landed.',
    })
  })

  it('fetches over a re-plan stamp with no live run behind it, a re-plan that died (decision 530)', async () => {
    await replanning('shots', 1000, false)
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
  })

  it('does not wait for a direction redraft, which leaves the slots alone (decision 530)', async () => {
    await replanning('direction', 1000, true)
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
  })

  it('stops believing a re-plan stamp older than the lock limit (decision 530)', async () => {
    await replanning('shots', REPLAN_LOCK_MAX_MS + 1000, true)
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({ ok: true })
  })

  it('refuses Fetch and Re-plan while a re-speed is rewriting the takes', async () => {
    await ensureRun(db, {
      inngestRunId: `respeed-${FIXTURE_PROJECT_ID}`,
      functionName: 'voice-respeeder',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'voice',
    })
    const refused = { ok: false, error: 'The narration is being re-sped. Wait for it to finish.' }
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual(refused)
    expect(await replanShotsAction(FIXTURE_PROJECT_ID)).toEqual(refused)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses Fetch after a re-speed until the shot list is re-planned', async () => {
    await setProjectVoiceSpeed(db, FIXTURE_PROJECT_ID, 1.1, { resped: true })
    try {
      expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error:
          'The narration was re-sped after this shot list was planned. Re-plan the shot list first.',
      })
      expect(inngest.send).not.toHaveBeenCalled()
    } finally {
      await clearVoiceResped(db, FIXTURE_PROJECT_ID)
    }
  })
})

describeDb('re-planning a stretch of shots (the stretch re-plan design, 3.3)', () => {
  const P0 = 'The auditors arrived in June. They could not find the money.'
  const P1 = 'The founder said the cash was safe. The bank said otherwise.'
  const P2 = 'By August the company had collapsed. Investors lost everything they had put in.'
  const takeMs = (text: string) => text.split(' ').length * 700 + 300
  const timings = (text: string) =>
    text.split(' ').map((word, at) => ({ text: word, startMs: at * 700, endMs: at * 700 + 600 }))

  let chapterId = ''
  let ids: string[] = []

  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: [P0, P1, P2].join('\n\n'),
      estRuntimeSec: 30,
    })
    chapterId = chapter.id
    for (const [paragraphIndex, text] of [P0, P1, P2].entries()) {
      const claimed = await claimTake(db, {
        projectId: FIXTURE_PROJECT_ID,
        chapterId,
        paragraphIndex,
        idempotencyKey: newId(),
        provider: 'elevenlabs',
        voiceId: 'v-narrator',
        builtFromScriptVersion: script.version,
      })
      await storeTakeAudio(db, claimed.take.id, {
        r2Key: `voice/${claimed.take.id}.mp3`,
        durationMs: takeMs(text),
        costUsd: 0,
        waveform: [],
        timings: timings(text),
        speed: 1,
        source: {
          r2Key: `voice/${claimed.take.id}.mp3`,
          durationMs: takeMs(text),
          timings: timings(text),
        },
      })
    }
    const p1Start = takeMs(P0)
    const p2Start = p1Start + takeMs(P1)
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId,
        index: 0,
        type: 'stock',
        brief: stock('The auditors arrived in June.', 'old 0'),
        startMs: 0,
        durationMs: 3500,
      },
      {
        chapterId,
        index: 1,
        type: 'stock',
        brief: stock('They could not find the money.', 'old 1'),
        startMs: 3500,
        durationMs: p1Start - 3500,
      },
      {
        chapterId,
        index: 2,
        type: 'stock',
        brief: stock(P1, 'old 2'),
        startMs: p1Start,
        durationMs: takeMs(P1),
      },
      {
        chapterId,
        index: 3,
        type: 'stock',
        brief: stock(P2, 'old 3'),
        startMs: p2Start,
        durationMs: takeMs(P2),
      },
    ])
    ids = (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((row) => row.id)
    await setVisualsJob(db, FIXTURE_PROJECT_ID, null)
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
  })

  const stamps = async () => (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((r) => r.pendingJob)
  const stamp = (kind: 'refetch' | 'stretch', ageMs = 0) => ({
    kind,
    jobId: newId(),
    startedAt: new Date(Date.now() - ageMs).toISOString(),
  })

  it('refuses a stage that is not open', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, null)
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '')).toEqual({
      ok: false,
      error: 'The visuals stage is not open on this project.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses once the project has moved past the visuals stage', async () => {
    // The phase stays `board` after the visuals gate is approved.
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'assembly', stageStatus: 'running' })
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '')).toEqual({
      ok: false,
      error: 'The visuals stage is not open on this project.',
    })
    expect(await stamps()).toEqual([null, null, null, null])
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses while the fetch pass runs, after the runner cleared the plan job', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'running' })
    await ensureRun(db, {
      inngestRunId: 'run-fetching',
      functionName: 'visuals-runner',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'visuals',
    })
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '')).toEqual({
      ok: false,
      error: 'Wait for the running plan job to finish.',
    })
    expect(await stamps()).toEqual([null, null, null, null])
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('sends the selection in screen order, whatever order it came in', async () => {
    expect((await replanStretchAction(FIXTURE_PROJECT_ID, [ids[2]!, ids[1]!], '')).ok).toBe(true)
    expect(inngest.send.mock.calls[0]![0]).toMatchObject({
      data: { slotIds: [ids[1], ids[2]] },
    })
  })

  it('refuses while a plan-level job runs', async () => {
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op: 'shots',
      jobId: newId(),
      startedAt: new Date().toISOString(),
    })
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!], '')).toEqual({
      ok: false,
      error: 'Wait for the running plan job to finish.',
    })
  })

  it('refuses a selected shot that is still busy, but not one whose stamp has gone stale', async () => {
    await setSlotJob(db, ids[2]!, stamp('refetch'))
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '')).toEqual({
      ok: false,
      error: 'One of these shots is still busy. Wait for it to finish.',
    })
    expect(inngest.send).not.toHaveBeenCalled()

    await setSlotJob(db, ids[2]!, stamp('refetch', JOB_STALE_MS + 1000))
    expect((await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '')).ok).toBe(true)
  })

  it('refuses shots that are not neighbours, in cutStretch’s own words', async () => {
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[0]!, ids[2]!], '')).toEqual({
      ok: false,
      error: 'Re-plan works on neighbouring shots in one chapter.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses a note over 500 characters', async () => {
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!], 'x'.repeat(501))).toEqual({
      ok: false,
      error: 'Keep the note under 500 characters.',
    })
    expect(await stamps()).toEqual([null, null, null, null])
  })

  it('stamps every selected shot and sends one event with the note', async () => {
    const result = await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '  Closer. ')
    expect(result).toEqual({ ok: true })

    const [first, second, other, last] = (await stamps()) as { kind: string; jobId: string }[]
    expect(first).toBeNull()
    expect(second).toMatchObject({ kind: 'stretch' })
    expect(other).toEqual(second)
    expect(last).toBeNull()
    expect(inngest.send).toHaveBeenCalledTimes(1)
    expect(inngest.send.mock.calls[0]![0]).toMatchObject({
      name: 'visuals/stretch.requested',
      data: {
        projectId: FIXTURE_PROJECT_ID,
        chapterId,
        slotIds: [ids[1], ids[2]],
        note: 'Closer.',
        jobId: second!.jobId,
      },
    })
  })

  it('leaves the note out when it is blank', async () => {
    await replanStretchAction(FIXTURE_PROJECT_ID, [ids[3]!], '   ')
    const data = (inngest.send.mock.calls[0]![0] as { data: Record<string, unknown> }).data
    expect('note' in data).toBe(false)
  })

  it('clears the stamps when Inngest cannot be reached', async () => {
    inngest.send.mockRejectedValueOnce(new Error('Inngest is down'))
    expect(await replanStretchAction(FIXTURE_PROJECT_ID, [ids[1]!, ids[2]!], '')).toEqual({
      ok: false,
      error:
        'Could not reach Inngest to re-plan these shots. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    })
    expect(await stamps()).toEqual([null, null, null, null])
  })

  it('refuses Re-plan shot list while a stretch runs', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setSlotJob(db, ids[1]!, stamp('stretch'))
    expect(await replanShotsAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'Wait for the stretch re-plan to finish.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
    expect((await getProject(db, FIXTURE_PROJECT_ID))!.visualsJob).toBeNull()
  })

  it('refuses Fetch visuals while a stretch runs', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setSlotJob(db, ids[1]!, stamp('stretch'))
    expect(await approvePlanAction(FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'Wait for the stretch re-plan to finish.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('does not hold Re-plan shot list for a stretch stamp that has gone stale', async () => {
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setSlotJob(db, ids[1]!, stamp('stretch', JOB_STALE_MS + 1000))
    expect((await replanShotsAction(FIXTURE_PROJECT_ID)).ok).toBe(true)
  })
})

describeDb('Finish now at full price (batched stills)', () => {
  const route = { provider: 'google' as const, model: 'gemini-3.1-flash-image' }

  async function makeProject() {
    const channel = await createChannel(db, {
      name: 'Finish now',
      handle: null,
      slug: `fn-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, language: 'en', formats: [defaultFormat('Main')] },
    })
    const kase = await createCase(db, {
      title: 'Finish',
      category: 'collapse',
      channelId: channel.id,
    })
    return (await createProjectFromCase(db, { caseId: kase.id, title: 'Finish' })).id
  }

  async function row(projectId: string, state: 'sending' | 'sent' | 'done' | 'collected') {
    const made = await createStillBatch(db, {
      projectId,
      runId: 'run-1',
      model: route.model,
      items: [{ slotId: newId(), key: 'a', briefHash: 'h', route }],
      ledgerId: null,
      reservedUsd: '0.0500',
    })
    if (state !== 'sending') await markStillBatchSent(db, made.id, `batches/${made.id}`)
    if (state === 'done' || state === 'collected') await setStillBatchState(db, made.id, state)
    return made.id
  }

  beforeEach(() => {
    vi.clearAllMocks()
    batch.unavailable = false
    batch.cancel.mockResolvedValue(undefined)
    inngest.send.mockResolvedValue(undefined)
  })

  it('moves each sent row to finish-now, cancels it with Google and sends one event per row', async () => {
    const projectId = await makeProject()
    const sentA = await row(projectId, 'sent')
    const sentB = await row(projectId, 'sent')
    const sending = await row(projectId, 'sending')
    const done = await row(projectId, 'done')

    expect(await finishStillBatchesNow(projectId)).toEqual({ ok: true })

    expect((await getStillBatch(db, sentA))!.state).toBe('finish-now')
    expect((await getStillBatch(db, sentB))!.state).toBe('finish-now')
    expect((await getStillBatch(db, sending))!.state).toBe('sending')
    expect((await getStillBatch(db, done))!.state).toBe('done')
    expect(batch.cancel).toHaveBeenCalledTimes(2)
    expect(batch.cancel).toHaveBeenCalledWith(`batches/${sentA}`, {})
    const sent = inngest.send.mock.calls.map(([event]) => event)
    expect(sent).toHaveLength(2)
    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'visuals/still-batch.settled',
          data: { projectId, batchId: sentA },
        }),
        expect.objectContaining({
          name: 'visuals/still-batch.settled',
          data: { projectId, batchId: sentB },
        }),
      ]),
    )
  })

  it('still sends the event when Google refuses the cancel, so the run redraws the leftovers', async () => {
    const projectId = await makeProject()
    const sentRow = await row(projectId, 'sent')
    batch.cancel.mockRejectedValue(new Error('Google said no'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await finishStillBatchesNow(projectId)).toEqual({ ok: true })

    expect((await getStillBatch(db, sentRow))!.state).toBe('finish-now')
    expect(inngest.send).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('still moves the row and sends the event when the batch service is unavailable', async () => {
    const projectId = await makeProject()
    const sentRow = await row(projectId, 'sent')
    batch.unavailable = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await finishStillBatchesNow(projectId)).toEqual({ ok: true })

    expect((await getStillBatch(db, sentRow))!.state).toBe('finish-now')
    expect(batch.cancel).not.toHaveBeenCalled()
    expect(inngest.send).toHaveBeenCalledTimes(1)
    log.mockRestore()
  })

  it('returns the Inngest message when an event cannot be sent, and leaves the rows finish-now', async () => {
    const projectId = await makeProject()
    const sentRow = await row(projectId, 'sent')
    inngest.send.mockRejectedValue(new Error('no inngest'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(await finishStillBatchesNow(projectId)).toEqual({
      ok: false,
      error:
        'The batches were stopped, but Inngest could not be reached to carry on. ' +
        'The five-minute check will pick them up, or press Stop and run again.',
    })

    expect((await getStillBatch(db, sentRow))!.state).toBe('finish-now')
    expect(batch.cancel).toHaveBeenCalledTimes(1)
    log.mockRestore()
  })

  it('does nothing when no row is sent', async () => {
    const projectId = await makeProject()
    const done = await row(projectId, 'done')
    await row(projectId, 'collected')

    expect(await finishStillBatchesNow(projectId)).toEqual({ ok: true })

    expect((await getStillBatch(db, done))!.state).toBe('done')
    expect(batch.cancel).not.toHaveBeenCalled()
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses an id that is not a project id', async () => {
    expect(await finishStillBatchesNow('nope')).toEqual({ ok: false, error: 'Unknown id' })
  })
})
