// @vitest-environment node

import { beforeEach, describe, expect, it } from 'vitest'
import {
  channelForProject,
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  createStillBatch,
  getStillBatch,
  markStillBatchSent,
  setStillBatchState,
  createScriptVersion,
  currentBible,
  deleteCastMember,
  getProject,
  insertCastMember,
  listCastMembers,
  FIXTURE_PROJECT_ID,
  moveProjectBible,
  setProjectDirection,
  withTemporaryBible,
  listShotSlots,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  seed,
  setProjectStage,
  setVisualsPhase,
  shotSlots,
  storeTakeAudio,
  truncateRunMirror,
  ensureRun,
  clearVoiceResped,
  setProjectVoiceSpeed,
  setVisualsJob,
  setSlotRoute,
  updateChannelSettings,
} from '@boom-busters/db'
import { reserve } from '@boom-busters/cost'
import { GEMINI_BATCH_PRICE_FACTOR, mockDirectorsBook } from '@boom-busters/providers'
import { db } from '@/lib/db'
import {
  needsExcerptIn,
  SOCIAL_FRAMES,
  SOCIAL_TOO_LONG,
  socialDisplayText,
} from '@boom-busters/compositions/social'
import {
  DEFAULT_SETTINGS,
  defaultFormat,
  DirectorsBookSchema,
  EMPTY_BIBLE,
  excerptPlacement,
  FIRST_CHANNEL_ID,
  JOB_STALE_MS,
  newId,
  STILL_GENERATIONS,
  resolveBrandKit,
} from '@boom-busters/schemas'
import type { CastMember, SocialBrief, SocialPostRecord } from '@boom-busters/schemas'
import {
  codeLogoMarks,
  isFetching,
  awaitsDesign,
  jobsNeedPolling,
  occupantSetViews,
  slotJobView,
  socialSlotView,
  visualsJobView,
  visualsReviewModel,
} from './visuals-review'
import { REPLAN_LOCK_MAX_MS, slotWritingJob } from './replan-running'
import { stillsEstimateUsd } from './visual-assets'

/**
 * What the board shows for a social slot (decision 284, spec 8.4 and 9),
 * computed from rows already loaded: no database, no storage, no X.
 */

const brand = resolveBrandKit(DEFAULT_SETTINGS)
const PROJECT = '01J0000000000000000000000A'
const CLAIM = '01HQ00000000000000000000S1'
const AVATAR_ASSET = '01HQ00000000000000000000V1'
const MEDIA_ASSET = '01HQ00000000000000000000M1'

const brief: SocialBrief = {
  type: 'social',
  coversText: 'He said it himself, in public.',
  description: 'The post, on screen.',
  motion: { kind: 'static' },
  transition: 'cut',
  sourceClaimId: CLAIM,
  postUrl: 'https://x.com/i/status/1734567890123456789',
}

/** Invented account: a fixture must never carry a real one. */
const post: SocialPostRecord = {
  url: 'https://x.com/i/status/1734567890123456789',
  platform: 'x',
  postId: '1734567890123456789',
  handle: 'DanaOkafor',
  authorName: 'Dana Okafor',
  text: 'The audit is finished and the $1.9 billion is not there.',
  postedAt: '2023-03-14',
  endedWithMediaLink: false,
  provenance: { authorName: 'oembed', handle: 'oembed', text: 'oembed', postedAt: 'oembed' },
  status: 'fetched',
  failureReason: null,
}

function member(overrides: Partial<CastMember>): CastMember {
  return {
    id: '01HQ00000000000000000000C1',
    projectId: PROJECT,
    name: 'Dana Okafor',
    role: 'Auditor',
    identityString: '',
    guardrail: '',
    kind: 'real',
    xHandle: 'danaokafor',
    photos: [
      {
        r2Key: 'boom-busters/cast/p/front.jpg',
        contentHash: 'a'.repeat(64),
        mimeType: 'image/jpeg',
        width: 800,
        height: 800,
        view: 'front',
        origin: 'uploaded',
      },
    ],
    ...overrides,
  }
}

const SENTENCE =
  'The auditors asked three banks to confirm the escrow balances and none of them could. '
const LONG_PARAGRAPH = SENTENCE.repeat(4).trim()
/** Five paragraphs of about 350 characters: far past what one card holds. */
const LONG_TEXT = Array.from({ length: 5 }, () => LONG_PARAGRAPH).join('\n')

const base = {
  brief,
  post,
  cast: [] as CastMember[],
  images: new Map<string, string>(),
  urls: new Map<string, string>(),
  brand,
}

describe('socialSlotView', () => {
  it('carries its post and, when nothing is missing, a payload for the preview', () => {
    const view = socialSlotView(base)

    expect(view.post).toEqual(post)
    expect(view.issues).toEqual([])
    expect(view.payload).toMatchObject({
      kind: 'social',
      authorName: 'Dana Okafor',
      handle: 'DanaOkafor',
      text: post.text,
      initials: 'DO',
      claimId: CLAIM,
    })
  })

  it('names what is missing and draws no payload while it is', () => {
    const view = socialSlotView({ ...base, post: { ...post, postedAt: null } })

    expect(view.issues).toEqual([
      'A post card needs the name, the handle, the text and the date. Missing: the date.',
    ])
    expect(view.payload).toBeNull()
  })

  it('takes the uploaded profile picture first', () => {
    const view = socialSlotView({
      ...base,
      brief: { ...brief, avatarAssetId: AVATAR_ASSET },
      cast: [member({})],
      images: new Map([[AVATAR_ASSET, 'boom-busters/uploads/p/avatar.png']]),
      urls: new Map([
        ['boom-busters/uploads/p/avatar.png', 'https://r2.example/avatar.png'],
        ['boom-busters/cast/p/front.jpg', 'https://r2.example/front.jpg'],
      ]),
    })

    expect(view.avatar).toEqual({
      source: 'upload',
      url: 'https://r2.example/avatar.png',
      castName: null,
      castId: null,
    })
    expect(view.payload?.avatar).toMatchObject({ url: 'https://r2.example/avatar.png' })
  })

  it('falls back to the cast member whose handle matches, whatever its case', () => {
    const view = socialSlotView({
      ...base,
      cast: [
        member({ id: '01HQ00000000000000000000C0', name: 'Someone Else', xHandle: null }),
        member({}),
      ],
      urls: new Map([['boom-busters/cast/p/front.jpg', 'https://r2.example/front.jpg']]),
    })

    expect(view.avatar).toEqual({
      source: 'cast',
      url: 'https://r2.example/front.jpg',
      castName: 'Dana Okafor',
      castId: '01HQ00000000000000000000C1',
    })
  })

  it('never matches a cast member by name, and draws initials when nothing matches', () => {
    const view = socialSlotView({ ...base, cast: [member({ xHandle: 'someoneelse' })] })

    expect(view.avatar).toEqual({ source: 'initials', url: null, castName: null, castId: null })
    expect(view.payload?.avatar).toBeUndefined()
  })

  it('carries the attached image address', () => {
    const view = socialSlotView({
      ...base,
      brief: { ...brief, mediaAssetId: MEDIA_ASSET },
      images: new Map([[MEDIA_ASSET, 'boom-busters/uploads/p/media.png']]),
      urls: new Map([['boom-busters/uploads/p/media.png', 'https://r2.example/media.png']]),
    })

    expect(view.mediaUrl).toBe('https://r2.example/media.png')
    expect(view.payload?.media).toMatchObject({ url: 'https://r2.example/media.png' })
  })

  it('suggests no excerpt for a post that fits', () => {
    expect(socialSlotView(base).suggestedExcerpt).toBeNull()
  })

  it('suggests a word-for-word excerpt when the post is too long and none is chosen', () => {
    const view = socialSlotView({ ...base, post: { ...post, text: LONG_TEXT } })

    expect(view.issues).toEqual([SOCIAL_TOO_LONG])
    expect(view.suggestedExcerpt).not.toBeNull()
    expect(excerptPlacement(LONG_TEXT, view.suggestedExcerpt!)).not.toBeNull()
    expect(view.suggestedExcerpt!.length).toBeLessThan(LONG_TEXT.length)
  })

  it('suggests nothing once an excerpt is chosen', () => {
    const view = socialSlotView({
      ...base,
      post: { ...post, text: LONG_TEXT },
      brief: { ...brief, excerpt: LONG_PARAGRAPH },
    })

    expect(view.issues).toEqual([])
    expect(view.suggestedExcerpt).toBeNull()
    expect(view.payload).toMatchObject({ text: LONG_PARAGRAPH, cutAfter: true })
  })

  it('names the linked member even when they have no photo, so the link can be undone', () => {
    const view = socialSlotView({ ...base, cast: [member({ photos: [] })] })

    expect(view.avatar).toEqual({
      source: 'initials',
      url: null,
      castName: 'Dana Okafor',
      castId: '01HQ00000000000000000000C1',
    })
  })

  // Nine lines of about 46 characters: room on the landscape card, none on
  // the Shorts card that draws the same slot at 1080x1920.
  it('calls a post too long when it fits 16:9 but not 9:16, and suggests a cut that fits both', () => {
    const line = 'Our auditors could not find the missing money.'
    const text = Array.from({ length: 9 }, () => line).join('\n')
    const view = socialSlotView({ ...base, post: { ...post, text } })

    expect(view.issues).toEqual([SOCIAL_TOO_LONG])
    expect(view.payload).toBeNull()
    const suggested = view.suggestedExcerpt
    expect(suggested).not.toBeNull()
    const cuts = excerptPlacement(text, suggested!)!
    expect(
      needsExcerptIn(
        socialDisplayText(suggested!, cuts.cutBefore, cuts.cutAfter),
        false,
        brand,
        SOCIAL_FRAMES,
      ),
    ).toBe(false)
  })

  it('has no post, and says so, when nothing has been read', () => {
    const view = socialSlotView({ ...base, post: null })

    expect(view.post).toBeNull()
    expect(view.issues).toHaveLength(1)
    expect(view.payload).toBeNull()
    expect(view.suggestedExcerpt).toBeNull()
  })
})

describe('job stamps as the board reads them (decision 286)', () => {
  const startedAt = '2026-09-30T10:00:00.000Z'
  const jobId = newId()

  it('passes a slot stamp through without its job id, and reads anything else as no job', () => {
    expect(slotJobView({ kind: 'refetch', jobId, startedAt })).toEqual({
      kind: 'refetch',
      startedAt,
    })
    expect(slotJobView(null)).toBeNull()
    // A stamp that fails its schema must never lock a card.
    expect(slotJobView({ kind: 'refetch', startedAt })).toBeNull()
    expect(slotJobView({ kind: 'teleport', jobId, startedAt })).toBeNull()
  })

  it('passes a project stamp through the same way', () => {
    expect(visualsJobView({ op: 'shots', jobId, startedAt })).toEqual({ op: 'shots', startedAt })
    expect(visualsJobView({ op: 'replan', jobId, startedAt })).toBeNull()
    // A redraft that starts the cast and the sets over says so (decision 550).
    expect(visualsJobView({ op: 'direction', jobId, startedAt, fresh: true })).toEqual({
      op: 'direction',
      startedAt,
      fresh: true,
    })
  })

  it('reads a fetch as running only at the plan phase with a live stage', () => {
    const at = (stageStatus: string, stage = 'visuals') => ({ stage, stageStatus })
    expect(isFetching('plan', at('running'), true)).toBe(true)
    expect(isFetching('plan', at('queued'), false)).toBe(true)
    expect(isFetching('plan', at('awaiting_review'), true)).toBe(false)
    // Stop in the middle of a fetch leaves the stage cancelled, not running.
    expect(isFetching('plan', at('cancelled'), false)).toBe(false)
    expect(isFetching('plan', at('failed'), false)).toBe(false)
    expect(isFetching('board', at('running'), true)).toBe(false)
    expect(isFetching(null, at('running'), true)).toBe(false)
    expect(isFetching('plan', undefined, true)).toBe(false)
  })

  it('does not read a stranded running stage as a fetch, so Fetch visuals can resume it', () => {
    // The runner died without its onFailure: the column says running and no
    // run is behind it. Decision 279's resume is the way out, not a lock.
    expect(isFetching('plan', { stage: 'visuals', stageStatus: 'running' }, false)).toBe(false)
  })

  it('does not read another stage’s run as a fetch', () => {
    // Voice re-run while a visuals plan sits in the row: the phase is still plan.
    expect(isFetching('plan', { stage: 'voice', stageStatus: 'running' }, true)).toBe(false)
  })
})

describe('awaitsDesign (decision 510)', () => {
  const graphic = {
    type: 'graphic' as const,
    coversText: 'The money is gone.',
    description: 'd',
    motion: { kind: 'static' as const },
    transition: 'cut' as const,
  }
  const code = { version: 1, source: 's', compiled: 'c', title: 't' }

  it('counts a graphic or chart with neither a design nor a reason', () => {
    expect(awaitsDesign({ type: 'graphic', brief: graphic as never })).toBe(true)
    expect(awaitsDesign({ type: 'graphic', brief: { ...graphic, code } as never })).toBe(false)
    expect(
      awaitsDesign({ type: 'graphic', brief: { ...graphic, designIssue: 'refused' } as never }),
    ).toBe(false)
  })

  it('never counts a graphic composed as a scene before decision 289', () => {
    const scene = { elements: [] }
    expect(awaitsDesign({ type: 'graphic', brief: { ...graphic, scene } as never })).toBe(false)
  })

  it('never counts another type or a brief that failed its schema', () => {
    expect(awaitsDesign({ type: 'stock', brief: { type: 'stock' } as never })).toBe(false)
    expect(awaitsDesign({ type: 'graphic', brief: null })).toBe(false)
  })
})

describe('jobsNeedPolling (decision 286)', () => {
  const renderedAt = '2026-09-30T10:00:00.000Z'
  const ago = (ms: number) => new Date(Date.parse(renderedAt) - ms).toISOString()
  const slot = (job: { kind: 'refetch' | 'redirect'; startedAt: string } | null) => ({ job })
  const model = (overrides: Partial<Parameters<typeof jobsNeedPolling>[0]> = {}) => ({
    renderedAt,
    job: null,
    fetching: false,
    chapters: [{ slots: [slot(null)] }],
    ...overrides,
  })

  it('polls while a slot or plan job younger than the limit is on the board', () => {
    expect(jobsNeedPolling(model())).toBe(false)
    expect(
      jobsNeedPolling(
        model({ chapters: [{ slots: [slot({ kind: 'refetch', startedAt: ago(60_000) })] }] }),
      ),
    ).toBe(true)
    expect(jobsNeedPolling(model({ job: { op: 'repair', startedAt: ago(60_000) } }))).toBe(true)
    expect(jobsNeedPolling(model({ fetching: true }))).toBe(true)
  })

  it('stops polling for stamps past the limit, which nothing will release', () => {
    expect(
      jobsNeedPolling(
        model({
          job: { op: 'shots', startedAt: ago(JOB_STALE_MS + 1) },
          chapters: [{ slots: [slot({ kind: 'redirect', startedAt: ago(JOB_STALE_MS + 1) })] }],
        }),
      ),
    ).toBe(false)
  })

  it('keeps polling for a re-plan the run mirror holds alive, however old its stamp (decision 530)', () => {
    expect(
      jobsNeedPolling(
        model({ job: { op: 'shots', startedAt: ago(JOB_STALE_MS * 4), running: true } }),
      ),
    ).toBe(true)
  })
})

describe('slotWritingJob (decision 530)', () => {
  const at = (op: string, ageMs: number) => ({
    op,
    jobId: newId(),
    startedAt: new Date(Date.now() - ageMs).toISOString(),
  })

  it('names a re-plan or a Fix inside the lock limit, however stale for the board', () => {
    expect(slotWritingJob(at('shots', JOB_STALE_MS * 4))).toBe('shots')
    expect(slotWritingJob(at('repair', 1000))).toBe('repair')
  })

  it('ignores a redraft, a fetch, a stamp past the limit and a malformed stamp', () => {
    expect(slotWritingJob(at('direction', 1000))).toBeNull()
    expect(slotWritingJob(at('fetch', 1000))).toBeNull()
    expect(slotWritingJob(at('shots', REPLAN_LOCK_MAX_MS + 1000))).toBeNull()
    expect(slotWritingJob({ op: 'shots' })).toBeNull()
    expect(slotWritingJob(null)).toBeNull()
  })
})

describe('codeLogoMarks (decision 295)', () => {
  const library = [
    { id: 'A1', title: 'Acme', width: 400, height: 200 },
    { id: 'A2', title: 'Globex', width: 300, height: 300 },
    { id: 'A3', title: null, width: 100, height: 100 },
    { id: 'A4', title: 'Initech', width: null, height: 50 },
    { id: 'A5', title: 'Acme', width: 800, height: 800 },
    { id: 'A6', title: '   ', width: 100, height: 100 },
  ]

  it('lists every titled, sized mark in the library, whatever the code reads (ruling 5)', () => {
    expect(codeLogoMarks(library)).toEqual({
      A1: { title: 'Acme', width: 400, height: 200 },
      A2: { title: 'Globex', width: 300, height: 300 },
    })
  })

  it('keeps the first mark stored under a title, as the assembly does', () => {
    expect(codeLogoMarks(library)).not.toHaveProperty('A5')
  })

  it('lists nothing for an empty library', () => {
    expect(codeLogoMarks([])).toEqual({})
  })
})

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('a running re-plan on the board model (decision 530)', () => {
  beforeEach(async () => {
    await seed(db)
    await truncateRunMirror(db)
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'plan')
    await setVisualsJob(db, FIXTURE_PROJECT_ID, {
      op: 'shots',
      jobId: newId(),
      startedAt: new Date(Date.now() - JOB_STALE_MS * 4).toISOString(),
    })
  })

  it('marks the job running while the mirror holds a live replanner run', async () => {
    await ensureRun(db, {
      inngestRunId: 'run-replan-model',
      functionName: 'visuals-replanner',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'visuals',
    })
    const model = await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'plan' })
    expect(model.job).toMatchObject({ op: 'shots', running: true })
  })

  it('leaves a stamp with no live run behind it as it was, for the board to call stale', async () => {
    const model = await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'plan' })
    expect(model.job?.op).toBe('shots')
    expect(model.job?.running).toBeUndefined()
  })
})

describeDb('respedSincePlan on the board model (voice speed)', () => {
  beforeEach(async () => {
    await seed(db)
  })

  it('is false until the narration is re-sped, then true until a re-plan clears it', async () => {
    await clearVoiceResped(db, FIXTURE_PROJECT_ID)
    expect(
      (await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'plan' })).respedSincePlan,
    ).toBe(false)
    try {
      await setProjectVoiceSpeed(db, FIXTURE_PROJECT_ID, 1.1, { resped: true })
      expect(
        (await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'plan' })).respedSincePlan,
      ).toBe(true)
    } finally {
      await clearVoiceResped(db, FIXTURE_PROJECT_ID)
    }
  })

  it('carries whether a run is live, so the notice only names Stop when the header has one', async () => {
    expect(
      (await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board', liveRun: true })).liveRun,
    ).toBe(true)
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).liveRun).toBe(
      false,
    )
  })
})

describeDb('the fetch estimate on the board model (batched stills)', () => {
  const still = (coversText: string) => ({
    type: 'still' as const,
    coversText,
    description: 'a boardroom, empty',
    motion: { kind: 'static' as const },
    transition: 'cut' as const,
    prompt: 'a boardroom, empty',
  })

  it('quotes Google stills at the batch rate and a fal still at its own price', async () => {
    await seed(db)
    await db.delete(shotSlots)
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      modelRouting: {
        stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
        stillsLikeness: null,
      },
    })
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.\n\nTwo.\n\nThree.',
      estRuntimeSec: 20,
    })
    await replaceShotList(
      db,
      FIXTURE_PROJECT_ID,
      ['One.', 'Two.', 'Three.'].map((text, index) => ({
        chapterId: chapter.id,
        index,
        type: 'still' as const,
        brief: still(text),
        startMs: index * 6_000,
        durationMs: 6_000,
      })),
    )
    const slots = await listShotSlots(db, FIXTURE_PROJECT_ID)
    await setSlotRoute(db, slots[2]!.id, { provider: 'fal', model: 'fal-ai/flux/dev' })

    const falPrice = await stillsEstimateUsd([still('Three.')], FIXTURE_PROJECT_ID, [
      { provider: 'fal', model: 'fal-ai/flux/dev' },
    ])
    expect(falPrice).toBeGreaterThan(0)

    const { fetchEstimateUsd } = await visualsReviewModel(db, FIXTURE_PROJECT_ID, {
      phase: 'plan',
    })
    expect(fetchEstimateUsd).toBeCloseTo(
      2 * 0.07 * GEMINI_BATCH_PRICE_FACTOR * STILL_GENERATIONS + falPrice,
    )
  })
})

describeDb('the still batch line on the board model (batched stills)', () => {
  const still = (coversText: string) => ({
    type: 'still' as const,
    coversText,
    description: 'a boardroom, empty',
    motion: { kind: 'static' as const },
    transition: 'cut' as const,
    prompt: 'a boardroom, empty',
  })
  const route = { provider: 'google' as const, model: 'gemini-3.1-flash-image' }

  /** A fetch under way: the plan phase with a live run (the stage is set by `makeProject`). */
  const FETCHING = { phase: 'plan' as const, liveRun: true }

  /** Its own project with two still slots, never the shared fixture. */
  async function makeProject() {
    const channel = await createChannel(db, {
      name: 'Batch line',
      handle: null,
      slug: `bl-${Math.random().toString(36).slice(2, 8)}`,
      settings: {
        ...DEFAULT_SETTINGS,
        modelRouting: { ...DEFAULT_SETTINGS.modelRouting, stills: route, stillsLikeness: null },
      },
      bible: { ...EMPTY_BIBLE, language: 'en', formats: [defaultFormat('Main')] },
    })
    const kase = await createCase(db, {
      title: 'Batch',
      category: 'collapse',
      channelId: channel.id,
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Batch' })
    await setProjectStage(db, project.id, { stage: 'visuals', stageStatus: 'running' })
    const script = await createScriptVersion(db, project.id)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'One',
      contentMd: 'One.\n\nTwo.',
      estRuntimeSec: 12,
    })
    await replaceShotList(
      db,
      project.id,
      ['One.', 'Two.'].map((text, index) => ({
        chapterId: chapter.id,
        index,
        type: 'still' as const,
        brief: still(text),
        startMs: index * 6_000,
        durationMs: 6_000,
      })),
    )
    return { projectId: project.id, slots: await listShotSlots(db, project.id) }
  }

  async function reservation(projectId: string): Promise<string> {
    return reserve(
      db,
      {
        provider: 'google',
        operation: 'image.generate.batch',
        projectId,
        estimateUsd: 0.05,
        meta: { batch: true },
      },
      { monthlyCeilingUsd: 1_000_000 },
    )
  }

  it('is null when no still batch row is open', async () => {
    const { projectId } = await makeProject()
    const model = await visualsReviewModel(db, projectId, FETCHING)
    expect(model.stillBatches).toBeNull()
  })

  it('counts a done row as back and prices only the unsettled row at the full price', async () => {
    const { projectId, slots } = await makeProject()
    const first = await createStillBatch(db, {
      projectId,
      runId: 'run-1',
      model: route.model,
      items: [{ slotId: slots[0]!.id, key: 'a', briefHash: 'h', route }],
      ledgerId: await reservation(projectId),
      reservedUsd: '0.0500',
    })
    const second = await createStillBatch(db, {
      projectId,
      runId: 'run-1',
      model: route.model,
      items: [{ slotId: slots[1]!.id, key: 'b', briefHash: 'h', route }],
      ledgerId: await reservation(projectId),
      reservedUsd: '0.0500',
    })
    await markStillBatchSent(db, first.id, 'batches/a')
    await markStillBatchSent(db, second.id, 'batches/b')
    await setStillBatchState(db, first.id, 'done')

    const full = await stillsEstimateUsd([still('Two.')], projectId, [route])
    const model = await visualsReviewModel(db, projectId, FETCHING)
    expect(model.stillBatches).toMatchObject({ stills: 2, batches: 2, back: 1, heldUsd: 0.1 })
    expect(full).toBeGreaterThan(0)
    expect(model.stillBatches!.finishNowUsd).toBeCloseTo(full)
    expect(model.stillBatches!.finishable).toBe(true)
    const sentAt = (await getStillBatch(db, first.id))!.sentAt!.toISOString()
    expect(model.stillBatches!.sentAt).toBe(sentAt)
    expect(model.stillBatches!.halfPrice).toBe(GEMINI_BATCH_PRICE_FACTOR === 0.5)
  })

  it('prices only sent rows and does not offer Finish now for a row still sending', async () => {
    const { projectId, slots } = await makeProject()
    await createStillBatch(db, {
      projectId,
      runId: 'run-1',
      model: route.model,
      items: [{ slotId: slots[0]!.id, key: 'a', briefHash: 'h', route }],
      ledgerId: null,
      reservedUsd: '0.0500',
    })
    const model = await visualsReviewModel(db, projectId, FETCHING)
    expect(model.stillBatches).toMatchObject({ stills: 1, batches: 1, finishNowUsd: 0 })
    expect(model.stillBatches!.finishable).toBe(false)
  })

  it('is null while nothing is fetching, however many rows are open', async () => {
    const { projectId, slots } = await makeProject()
    const row = await createStillBatch(db, {
      projectId,
      runId: 'run-1',
      model: route.model,
      items: [{ slotId: slots[0]!.id, key: 'a', briefHash: 'h', route }],
      ledgerId: null,
      reservedUsd: '0.0500',
    })
    await markStillBatchSent(db, row.id, 'batches/a')
    // Stopped: the plan screen, the stage cancelled, no run behind it.
    await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'cancelled' })
    const stopped = await visualsReviewModel(db, projectId, { phase: 'plan', liveRun: false })
    expect(stopped.fetching).toBe(false)
    expect(stopped.stillBatches).toBeNull()
    // The board phase, even with a run alive.
    const board = await visualsReviewModel(db, projectId, { phase: 'board', liveRun: true })
    expect(board.stillBatches).toBeNull()
    // A stage that reads running with no live run behind it (a crash) is not fetching.
    await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'running' })
    const crashed = await visualsReviewModel(db, projectId, { phase: 'plan', liveRun: false })
    expect(crashed.stillBatches).toBeNull()
    // The same row shows once a fetch is under way.
    expect((await visualsReviewModel(db, projectId, FETCHING)).stillBatches).toMatchObject({
      stills: 1,
    })
  })

  it('leaves collected rows out', async () => {
    const { projectId, slots } = await makeProject()
    const row = await createStillBatch(db, {
      projectId,
      runId: 'run-1',
      model: route.model,
      items: [{ slotId: slots[0]!.id, key: 'a', briefHash: 'h', route }],
      ledgerId: null,
      reservedUsd: '0.0500',
    })
    await setStillBatchState(db, row.id, 'collected')
    expect((await visualsReviewModel(db, projectId, FETCHING)).stillBatches).toBeNull()
  })
})

describeDb('timing notes on the board model (the stretch re-plan design, 3.1)', () => {
  const FIRST = 'The auditors arrived in June.'
  const SECOND = 'They could not find the money.'
  const text = `${FIRST} ${SECOND}`
  const stock = (coversText: string) => ({
    type: 'stock' as const,
    coversText,
    description: 'an office',
    motion: { kind: 'static' as const },
    transition: 'cut' as const,
    query: 'q',
    rejectionCriteria: [],
  })

  beforeEach(async () => {
    await seed(db)
    await truncateRunMirror(db)
    await db.delete(shotSlots)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: text,
      estRuntimeSec: 10,
    })
    const claimed = await claimTake(db, {
      projectId: FIXTURE_PROJECT_ID,
      chapterId: chapter.id,
      paragraphIndex: 0,
      idempotencyKey: newId(),
      provider: 'elevenlabs',
      voiceId: 'v-narrator',
      builtFromScriptVersion: script.version,
    })
    const words = text.split(' ')
    await storeTakeAudio(db, claimed.take.id, {
      r2Key: `voice/${claimed.take.id}.mp3`,
      durationMs: words.length * 700 + 300,
      costUsd: 0,
      waveform: [],
      timings: words.map((word, at) => ({ text: word, startMs: at * 700, endMs: at * 700 + 600 })),
      speed: 1,
      source: {
        r2Key: `voice/${claimed.take.id}.mp3`,
        durationMs: words.length * 700 + 300,
        timings: words.map((word, at) => ({
          text: word,
          startMs: at * 700,
          endMs: at * 700 + 600,
        })),
      },
    })
    // Two shots quote the second sentence, and the first is on screen for 2 s.
    await replaceShotList(db, FIXTURE_PROJECT_ID, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: stock(SECOND),
        startMs: 0,
        durationMs: 2_000,
      },
      {
        chapterId: chapter.id,
        index: 1,
        type: 'stock',
        brief: stock(SECOND),
        startMs: 2_000,
        durationMs: 6_000,
      },
    ])
    await setVisualsPhase(db, FIXTURE_PROJECT_ID, 'board')
  })

  it('lists the Theranos pair as two timing notes with one stretch', async () => {
    const ids = (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((row) => row.id)
    const { timingNotes } = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    const pair = timingNotes.slice(0, 2)
    expect(pair[0]).toMatchObject({ slotIds: [ids[0]], stretch: ids })
    expect(pair[1]).toMatchObject({ slotIds: ids, stretch: ids })
    for (const note of pair) {
      // The anchored start (on the words quoted), as the cards show it.
      expect(note.listed).toBe(`${note.message} (ch 1 · 0:03)`)
    }
    expect(pair[1]!.message).toContain('one sentence needs one shot')
  })

  it('notes the first sentence, which neither shot covers, on the card after it (2026-12-17)', async () => {
    const ids = (await listShotSlots(db, FIXTURE_PROJECT_ID)).map((row) => row.id)
    const { timingNotes } = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    expect(timingNotes).toHaveLength(3)
    const message =
      '3.5 s of narration from "The auditors arrived in June…" has no shot of its own; the shot before it stays on screen'
    expect(timingNotes[2]).toEqual({
      slotIds: [ids[0]],
      stretch: [ids[0]],
      message,
      listed: `${message} (ch 1 · 0:00)`,
    })
  })

  it('asks for a re-plan when a chapter has no shots at all', async () => {
    await db.delete(shotSlots)
    const { decisions, timingNotes } = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    expect(decisions).toContain('Chapter 1 has no shots; press Re-plan shot list.')
    expect(timingNotes).toEqual([])
  })

  it('opens the stretch re-plan only while the project sits at the visuals stage', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).stretchOpen).toBe(
      true,
    )
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: null })).stretchOpen).toBe(
      false,
    )
    // The phase stays `board` after the visuals gate is approved.
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'assembly', stageStatus: 'running' })
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).stretchOpen).toBe(
      false,
    )
  })

  it('offers Back to visuals on an approved board, and says why while a run is live', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).reopen).toEqual({
      offered: false,
      blocked: null,
    })
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'done', stageStatus: 'approved' })
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).reopen).toEqual({
      offered: true,
      blocked: null,
    })
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'assembly',
      stageStatus: 'awaiting_review',
    })
    const parked = await visualsReviewModel(db, FIXTURE_PROJECT_ID, {
      phase: 'board',
      liveRun: true,
    })
    expect(parked.reopen.offered).toBe(true)
    expect(parked.reopen.blocked).toMatch(/Press Stop first/)
    // Decision 323: a stopped visuals board reopens too.
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'cancelled' })
    expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).reopen).toEqual({
      offered: true,
      blocked: null,
    })
  })

  it('offers Back to plan on the open board, and asks for a Stop while its run waits', async () => {
    await setProjectStage(db, FIXTURE_PROJECT_ID, {
      stage: 'visuals',
      stageStatus: 'awaiting_review',
    })
    const parked = await visualsReviewModel(db, FIXTURE_PROJECT_ID, {
      phase: 'board',
      liveRun: true,
    })
    expect(parked.backToPlan.offered).toBe(true)
    expect(parked.backToPlan.blocked).toMatch(/Press Stop first, then Back to plan/)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'visuals', stageStatus: 'cancelled' })
    expect(
      (await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'board' })).backToPlan,
    ).toEqual({ offered: true, blocked: null })
    // The plan itself already shows the Direction card.
    expect(
      (await visualsReviewModel(db, FIXTURE_PROJECT_ID, { phase: 'plan' })).backToPlan,
    ).toEqual({ offered: false, blocked: null })
  })

  it('names an invented character with no portrait, and leaves real members alone', async () => {
    const invented = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Zed Portraitless',
      role: 'the saver',
      kind: 'invented',
      identityString: 'a man in a grey coat',
    })
    const real = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Real Nophoto',
      role: 'a founder',
    })
    try {
      const { decisions } = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
      expect(decisions).toContain(
        'Zed Portraitless has no portrait yet, so stills of this character will vary.',
      )
      expect(decisions.some((d) => d.startsWith('Real Nophoto has no portrait'))).toBe(false)
    } finally {
      await deleteCastMember(db, invented.id)
      await deleteCastMember(db, real.id)
    }
    expect((await listCastMembers(db, FIXTURE_PROJECT_ID)).map((m) => m.name)).not.toContain(
      'Zed Portraitless',
    )
  })

  it('asks for a redraft when a real-cast book meets an invented bible', async () => {
    const note =
      'The book was written for real people before this film moved to invented characters; press Redraft direction, then Re-plan shot list.'
    const stored = DirectorsBookSchema.safeParse(
      (await getProject(db, FIXTURE_PROJECT_ID))?.direction,
    )
    const before = stored.success ? stored.data : null
    const { bible, channelId } = await channelForProject(db, FIXTURE_PROJECT_ID)
    const realBook = mockDirectorsBook({
      caseTitle: 'T',
      chapterCount: 1,
      cast: [{ name: 'Thomas Gilovich', role: 'Psychologist', identityString: '', kind: 'real' }],
    })
    await setProjectDirection(db, FIXTURE_PROJECT_ID, realBook)
    try {
      expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID)).decisions).not.toContain(note)
      await withTemporaryBible(db, channelId, { ...bible, castMode: 'invented' }, async () => {
        await moveProjectBible(db, FIXTURE_PROJECT_ID, (await currentBible(db, channelId)).id)
        expect((await visualsReviewModel(db, FIXTURE_PROJECT_ID)).decisions).toContain(note)
      })
    } finally {
      await setProjectDirection(db, FIXTURE_PROJECT_ID, before)
    }
  })

  it('keeps timing notes out of the craft notes and the Fix count', async () => {
    const model = await visualsReviewModel(db, FIXTURE_PROJECT_ID)
    expect(model.timingNotes.length).toBeGreaterThan(0)
    const said = model.timingNotes.map((note) => note.message)
    expect(model.warnings.some((warning) => said.some((m) => warning.includes(m)))).toBe(false)
    expect(
      Object.values(model.slotNotes)
        .flat()
        .some((n) => said.includes(n)),
    ).toBe(false)
    expect(model.decisions.some((d) => said.some((m) => d.includes(m)))).toBe(false)
    expect(model.repair).toEqual({ slots: 0, becomeStills: 0, chapters: 0 })
  })
})

describe('occupantSetViews', () => {
  it('passes only the sets that hold occupants, with whether each has its view', () => {
    const plate = { contentHash: 'a' } as never
    expect(
      occupantSetViews([
        { name: 'Kitchen', occupants: 'the father: 50s', occupiedPlate: null },
        { name: 'Hall', occupants: '', occupiedPlate: null },
        { name: 'Garden', occupants: ' \n ', occupiedPlate: plate },
        { name: 'Study', occupants: 'the son', occupiedPlate: plate },
      ]),
    ).toEqual([
      { name: 'Kitchen', occupiedView: false },
      { name: 'Study', occupiedView: true },
    ])
  })
})
