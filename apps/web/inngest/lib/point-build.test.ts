// @vitest-environment node

import {
  encodeWav,
  fadeWavEnd,
  mockNarrationPcm,
  mockPointPlan,
  mockPointScript,
} from '@boom-busters/providers'
import {
  BudgetExceededError,
  DEFAULT_SETTINGS,
  FIRST_CHANNEL_IN_USE,
  PAINTED_NO_STOCK_REFUSAL,
  resolveBrandKit,
  teaserTextHash,
  TimelineSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  PointPlanRecord,
  PointVoiceRecord,
  SlotCandidate,
  TalkingPoint,
  Timeline,
  TimelineSlot,
} from '@boom-busters/schemas'
import type * as Db from '@boom-busters/db'
import { layoutPointNarration } from '@boom-busters/timeline'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as PointAnswers from '@/lib/point-answers'
import {
  assemblePointShort,
  fetchPendingShot,
  fetchPendingShots,
  isFallbackStill,
  planLibrary,
  planPointShots,
  pointParagraphAudio,
  pointParagraphIdempotencyKey,
  pointParagraphR2Key,
  pointRuleCounts,
  pointVoiceHash,
  voiceOrReusePointParagraph,
  voicePointParagraph,
  writeOrReusePointScript,
  writePointScript,
} from './point-build'

/**
 * The point Short's pure build steps: the numbered library, the picture
 * fetch's fallbacks and the assemble. The paid and stored steps run in the
 * runner's own test, against the database.
 */

const dbMocks = vi.hoisted(() => ({
  channelForProject: vi.fn(async () => ({ bible: { medium: 'photograph' } })),
  getLatestScript: vi.fn(),
  listCastMembers: vi.fn(),
  listProjectSets: vi.fn(),
  getProject: vi.fn(),
  shortForPoint: vi.fn(),
  shortWriterClaims: vi.fn(),
  updateShort: vi.fn(),
}))
vi.mock('@boom-busters/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  channelForProject: dbMocks.channelForProject,
  getLatestScript: dbMocks.getLatestScript,
  listCastMembers: dbMocks.listCastMembers,
  listProjectSets: dbMocks.listProjectSets,
  getProject: dbMocks.getProject,
  shortForPoint: dbMocks.shortForPoint,
  updateShort: dbMocks.updateShort,
  shortWriterClaims: dbMocks.shortWriterClaims,
}))
const voiceMocks = vi.hoisted(() => ({
  synthesise: vi.fn(),
  puts: [] as string[],
  getObjectBytes: vi.fn(),
  putFails: false,
  storage: 'regenerated' as 'regenerated' | 'r2',
  bodies: [] as Buffer[],
}))
vi.mock('@/lib/tts', () => ({ synthesise: voiceMocks.synthesise }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  takeStorage: () => voiceMocks.storage,
  getObjectBytes: voiceMocks.getObjectBytes,
  putObject: async (key: string, body: Buffer) => {
    if (voiceMocks.putFails) throw new Error('R2 put refused')
    voiceMocks.puts.push(key)
    voiceMocks.bodies.push(body)
    return { key }
  },
}))
const claimMocks = vi.hoisted(() => ({ pointGraphicContext: vi.fn() }))
vi.mock('./point-claims', () => claimMocks)
const answers = vi.hoisted(() => ({ planPointShotsWith: vi.fn(), writePointScriptWith: vi.fn() }))
vi.mock('@/lib/point-answers', async (importOriginal) => ({
  ...(await importOriginal<typeof PointAnswers>()),
  planPointShotsWith: answers.planPointShotsWith,
  writePointScriptWith: answers.writePointScriptWith,
}))

/** The frozen bible a project reads: photograph unless told otherwise. */
function frozenBible(medium: 'photograph' | 'painting') {
  return {
    ...FIRST_CHANNEL_IN_USE,
    slug: 'boom-busters',
    bible: { ...FIRST_CHANNEL_IN_USE.bible, medium },
  }
}

const visualAssets = vi.hoisted(() => ({
  generateStillCandidates: vi.fn(),
  fetchStockCandidates: vi.fn(),
  requireVisualKeys: vi.fn(),
}))
vi.mock('@/lib/visual-assets', () => visualAssets)
const ingest = vi.hoisted(() => ({ ingestCandidateBytes: vi.fn() }))
vi.mock('@/lib/stock-ingest', () => ingest)

const CH_A = '01HQ0000000000000000000CH1'
const CH_B = '01HQ0000000000000000000CH2'

const imageSlot = (startMs: number, key: string): TimelineSlot => ({
  type: 'still',
  startMs,
  durationMs: 4000,
  transition: 'cut',
  motion: { kind: 'static' },
  payload: { kind: 'image', src: { r2Key: key } },
})

function master(): Timeline {
  return TimelineSchema.parse({
    version: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    brand: resolveBrandKit(DEFAULT_SETTINGS),
    narration: [
      { r2Key: 'mock://a.wav', startMs: 0, durationMs: 8000, chapterId: CH_A, paragraphIndex: 0 },
      {
        r2Key: 'mock://b.wav',
        startMs: 8000,
        durationMs: 8000,
        chapterId: CH_B,
        paragraphIndex: 0,
      },
    ],
    music: null,
    captions: {
      style: 'karaoke',
      words: [
        { text: 'First', startMs: 0, endMs: 300, timestampMs: 0, confidence: 1 },
        { text: 'second', startMs: 8200, endMs: 8500, timestampMs: 8200, confidence: 1 },
      ],
    },
    slots: [0, 4000, 8000, 12000].map((start, i) =>
      imageSlot(start, `boom-busters/stills/${i}.png`),
    ),
    overlays: [],
  })
}

const CHAPTERS = [
  { index: 0, contentMd: 'The auditors could not find the money.' },
  { index: 1, contentMd: 'The shares fell ninety percent in nine days.' },
]

describe('planLibrary', () => {
  it('numbers every master slot from 0 with the slot itself as its snapshot', () => {
    const m = master()
    const { entries, slots } = planLibrary(m, { chapters: CHAPTERS })

    expect(entries.map((e) => e.ref)).toEqual([0, 1, 2, 3])
    expect(slots).toEqual(m.slots)
    expect(entries[0]).toMatchObject({
      type: 'still',
      payloadKind: 'image',
      chapterIndex: 0,
      covered: 'The auditors could not find the money.',
    })
    expect(entries[2]).toMatchObject({ chapterIndex: 1 })
  })

  it('gives the same refs for the same master, call after call', () => {
    const first = planLibrary(master(), { chapters: CHAPTERS })
    const second = planLibrary(master(), { chapters: CHAPTERS })
    expect(second).toEqual(first)
  })

  it('falls back to the spoken words when the script has no such paragraph', () => {
    const { entries } = planLibrary(master(), { chapters: [] })
    expect(entries[0]!.covered).toBe('First')
  })
})

describe('the voice and its key', () => {
  it('keys a paragraph by project, Short, version, position and text hash', () => {
    expect(pointParagraphIdempotencyKey('P', 'S', 3, 2, 'some words here')).toBe(
      `point:P:S:3:2:${teaserTextHash('some words here')}`,
    )
  })

  it('keys a paragraph file by its text hash, so an edit never overwrites old audio', () => {
    const a = pointParagraphR2Key('P', 'S', 3, 2, 'some words here')
    expect(a).toBe(`boom-busters/voice/P/point/S/v3-2-${teaserTextHash('some words here')}.wav`)
    expect(pointParagraphR2Key('P', 'S', 3, 2, 'other words')).not.toBe(a)
  })

  it('refuses a voice whose text is not the script', () => {
    const script = mockPointScript({
      title: 'T',
      sourceChapters: [0],
      bridgeChapters: [1],
    } as TalkingPoint)
    const voice: PointVoiceRecord = {
      scriptVersion: 1,
      paragraphs: script.paragraphs.map((p) => ({
        textHash: teaserTextHash(p.text),
        r2Key: 'mock://x.wav',
        durationMs: 6000,
        wordTimings: null,
      })),
    }
    expect(pointParagraphAudio(script, voice)).toHaveLength(5)
    const edited = {
      ...script,
      paragraphs: script.paragraphs.map((p, i) =>
        i === 1 ? { ...p, text: `${p.text} extra` } : p,
      ),
    }
    expect(() => pointParagraphAudio(edited, voice)).toThrow(ValidationError)
  })
})

function builtInputs() {
  const m = master()
  const script = mockPointScript({
    title: 'The missing money',
    sourceChapters: [0],
    bridgeChapters: [1],
  } as TalkingPoint)
  const voice: PointVoiceRecord = {
    scriptVersion: 1,
    paragraphs: script.paragraphs.map((p) => ({
      textHash: teaserTextHash(p.text),
      r2Key: 'mock://x.wav',
      durationMs: 10_000,
      wordTimings: null,
    })),
  }
  const words = layoutPointNarration(pointParagraphAudio(script, voice)).words.map((w, index) => ({
    index,
    text: w.text,
    startMs: w.startMs,
  }))
  const library = planLibrary(m, { chapters: CHAPTERS })
  const plan: PointPlanRecord = {
    shots: mockPointPlan(words, library.entries).map((shot) => ({
      startWord: shot.startWord,
      crop: shot.crop,
      motion: shot.motion,
      slot: shot.source.kind === 'library' ? library.slots[shot.source.ref]! : null,
      pending: shot.source.kind === 'still' ? { kind: 'still', prompt: shot.source.prompt } : null,
    })),
    plannedFor: { scriptVersion: 1, voiceHash: pointVoiceHash(voice) },
  }
  return { master: m, script, voice, plan }
}

const BRIDGE = { label: 'Full video', channelName: 'Boom & Busters', handle: '@boombusters' }

const stillCandidate = (id: string): SlotCandidate => ({
  id,
  provider: 'google',
  kind: 'image',
  sourceUrl: `generated://google/${id}`,
  r2Key: `boom-busters/stills/${id}.png`,
  licence: 'Generated',
})

describe('fetchPendingShots', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '1')
  })

  it('does not fetch a pending graphic: it is designed, not fetched', async () => {
    const result = await fetchPendingShot('P', {
      kind: 'graphic',
      idea: 'half guessed',
      claimIds: ['01JABCDEFGHJKMNPQRSTVWXYZ0'],
      fallback: 'a lecture room',
    })
    expect(result).toEqual({ ok: false, reason: 'a graphic is designed, not fetched' })
  })

  it('turns a pending still into a slot and pools its candidates', async () => {
    visualAssets.generateStillCandidates.mockResolvedValue([
      stillCandidate('a'),
      stillCandidate('b'),
    ])
    const { plan } = builtInputs()
    const pendingCount = plan.shots.filter((s) => s.pending).length
    expect(pendingCount).toBeGreaterThan(0)

    const result = await fetchPendingShots('P', plan)

    expect(result.ok).toBe(true)
    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(result.plan.shots.every((s) => s.slot !== null && s.pending === null)).toBe(true)
    expect(result.fetched).toBe(pendingCount)
    expect(result.fetches.candidates.length).toBe(pendingCount * 2)
    expect(result.repairs).toEqual([])
    // New stills are asked for as the Short's own kind, framed 9:16 in the opening words.
    const [brief, , stored, kind] = visualAssets.generateStillCandidates.mock.calls[0]!
    expect(kind).toBe('short')
    expect(stored).toBeNull()
    expect(brief.prompt).toMatch(/^Vertical/)
  })

  it('drops a shot whose fetch failed so the shot before runs on, and says so', async () => {
    visualAssets.generateStillCandidates.mockRejectedValue(
      new ValidationError('the model refused it'),
    )
    const { plan } = builtInputs()
    const pendingAt = plan.shots.findIndex((s) => s.pending)

    const result = await fetchPendingShots('P', plan)

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(result.plan.shots).toHaveLength(plan.shots.length - 1)
    expect(result.plan.shots.every((s) => s.slot !== null)).toBe(true)
    expect(result.plan.shots[0]!.startWord).toBe(0)
    expect(result.fetched).toBe(0)
    expect(result.repairs).toEqual([
      {
        action: 'dropped',
        field: `shot ${pendingAt + 1}`,
        reason: expect.stringContaining('the model refused it'),
      },
    ])
  })

  it('hands the first word to the next shot when the first shot fails', async () => {
    visualAssets.generateStillCandidates.mockRejectedValue(new ValidationError('no'))
    const { plan } = builtInputs()
    const first = plan.shots[0]!
    const lead: PointPlanRecord = {
      ...plan,
      shots: [
        { ...first, slot: null, pending: { kind: 'still', prompt: 'Vertical 9:16 a thing' } },
        ...plan.shots.slice(1),
      ],
    }

    const result = await fetchPendingShots('P', lead)

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(result.plan.shots[0]!.startWord).toBe(0)
    expect(result.plan.shots[0]!.slot).not.toBeNull()
  })

  it('stops with a gate when the budget refuses a fetch', async () => {
    const { BudgetExceededError } = await import('@boom-busters/schemas')
    visualAssets.generateStillCandidates.mockRejectedValue(
      new BudgetExceededError({
        provider: 'google',
        operation: 'image',
        budgetUsd: 1,
        monthSpendUsd: 1,
        estimateUsd: 0.14,
      }),
    )
    const { plan } = builtInputs()

    const result = await fetchPendingShots('P', plan)

    expect(result).toMatchObject({ ok: false, gate: { gate: 'budget' } })
  })

  it('runs each fetch through the caller’s step wrapper', async () => {
    visualAssets.generateStillCandidates.mockResolvedValue([stillCandidate('a')])
    const { plan } = builtInputs()
    const names: string[] = []

    await fetchPendingShots('P', plan, async (name, fn) => {
      names.push(name)
      return fn()
    })

    expect(names).toEqual([`fetch-new-${plan.shots.findIndex((s) => s.pending)}`])
  })

  it('passes depicts and set to the still generator', async () => {
    visualAssets.generateStillCandidates.mockResolvedValue([stillCandidate('a')])
    await fetchPendingShot('P', {
      kind: 'still',
      prompt: 'Ricardo at the counter',
      depicts: ['Ricardo'],
      set: 'Kitchen',
    })
    const [brief] = visualAssets.generateStillCandidates.mock.calls[0]!
    expect(brief.depicts).toEqual(['Ricardo'])
    expect(brief.set).toBe('Kitchen')
    expect(brief.prompt).toMatch(/^Vertical 9:16/)
  })

  it('leaves a pending graphic for the design step', async () => {
    visualAssets.generateStillCandidates.mockResolvedValue([stillCandidate('a')])
    const { plan } = builtInputs()
    const first = plan.shots.find((s) => s.pending)!
    const graphicShot: PointPlanRecord['shots'][number] = {
      ...first,
      slot: null,
      pending: {
        kind: 'graphic',
        idea: 'half guessed',
        claimIds: ['01JABCDEFGHJKMNPQRSTVWXYZ0'],
        fallback: 'a lecture room',
      },
    }
    const withGraphic: PointPlanRecord = { ...plan, shots: [...plan.shots, graphicShot] }
    const pendingStills = plan.shots.filter((s) => s.pending).length

    const result = await fetchPendingShots('P', withGraphic)

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    const last = result.plan.shots[result.plan.shots.length - 1]!
    expect(last.pending?.kind).toBe('graphic')
    expect(result.fetched).toBe(pendingStills)
    expect(result.repairs).toEqual([])
  })

  it('names its steps with the prefix', async () => {
    visualAssets.generateStillCandidates.mockResolvedValue([stillCandidate('a')])
    const { plan } = builtInputs()
    const names: string[] = []

    await fetchPendingShots(
      'P',
      plan,
      async (name, fn) => {
        names.push(name)
        return fn()
      },
      { prefix: 'fetch-fallback' },
    )

    expect(names).toEqual([`fetch-fallback-${plan.shots.findIndex((s) => s.pending)}`])
  })
})

/** The live branch: keys are checked, a stock result is ingested, nothing is mocked away. */
describe('fetchPendingShots, live stock path', () => {
  const stock = (id: string): SlotCandidate => ({
    id,
    provider: 'pexels',
    kind: 'image',
    sourceUrl: `https://images.example/${id}.jpg`,
    licence: 'Pexels',
  })

  /** The built plan with its one pending still turned into a stock search. */
  function stockPlan(): PointPlanRecord {
    const { plan } = builtInputs()
    return {
      ...plan,
      shots: plan.shots.map((shot) =>
        shot.pending
          ? { ...shot, pending: { kind: 'stock' as const, query: 'audit office' } }
          : shot,
      ),
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.channelForProject.mockResolvedValue(frozenBible('photograph'))
  })

  it('refuses a stock search on a painted project, with the painted refusal', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenBible('painting'))

    const result = await fetchPendingShots('P', stockPlan())

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(visualAssets.fetchStockCandidates).not.toHaveBeenCalled()
    expect(result.fetched).toBe(0)
    expect(result.repairs[0]).toMatchObject({
      action: 'dropped',
      reason: expect.stringContaining(PAINTED_NO_STOCK_REFUSAL),
    })
  })

  it('searches, ingests the first result and keeps its bytes as the shot', async () => {
    visualAssets.fetchStockCandidates.mockResolvedValue([stock('a'), stock('b')])
    ingest.ingestCandidateBytes.mockImplementation(async (candidate: SlotCandidate) => ({
      ok: true,
      candidate: { ...candidate, r2Key: `boom-busters/stock/${candidate.id}.jpg` },
    }))

    const result = await fetchPendingShots('P', stockPlan())

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(visualAssets.requireVisualKeys).toHaveBeenCalledWith(new Set(['stock']))
    expect(visualAssets.fetchStockCandidates.mock.calls[0]![0]).toMatchObject({
      type: 'stock',
      query: 'audit office',
    })
    expect(ingest.ingestCandidateBytes).toHaveBeenCalledTimes(1)
    expect(ingest.ingestCandidateBytes.mock.calls[0]![0].id).toBe('a')
    const placed = result.plan.shots.find(
      (shot) =>
        shot.slot?.payload.kind === 'image' &&
        shot.slot.payload.src.r2Key === 'boom-busters/stock/a.jpg',
    )
    expect(placed).toBeDefined()
    expect(result.fetched).toBe(1)
    expect(result.fetches.candidates.map((c) => c.id)).toEqual(['a', 'b'])
    expect(result.fetches.candidates[0]!.r2Key).toBe('boom-busters/stock/a.jpg')
  })

  it('drops the shot, with the reason, when the bytes cannot be ingested', async () => {
    visualAssets.fetchStockCandidates.mockResolvedValue([stock('a')])
    ingest.ingestCandidateBytes.mockResolvedValue({ ok: false, reason: 'the download was refused' })
    const plan = stockPlan()

    const result = await fetchPendingShots('P', plan)

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(result.plan.shots).toHaveLength(plan.shots.length - 1)
    expect(result.fetched).toBe(0)
    expect(result.repairs).toEqual([
      expect.objectContaining({
        action: 'dropped',
        reason: expect.stringContaining('the download was refused'),
      }),
    ])
  })

  it('drops the shot when no stock key is stored', async () => {
    visualAssets.requireVisualKeys.mockRejectedValue(
      new ValidationError('no Pexels or Pixabay key'),
    )

    const result = await fetchPendingShots('P', stockPlan())

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(visualAssets.fetchStockCandidates).not.toHaveBeenCalled()
    expect(result.repairs[0]).toMatchObject({ action: 'dropped' })
  })

  it('drops the shot when the search finds nothing', async () => {
    visualAssets.fetchStockCandidates.mockResolvedValue([])

    const result = await fetchPendingShots('P', stockPlan())

    if (!result.ok || !('plan' in result)) throw new Error('expected a plan')
    expect(ingest.ingestCandidateBytes).not.toHaveBeenCalled()
    expect(result.repairs[0]).toMatchObject({ action: 'dropped' })
  })
})

describe('assemblePointShort', () => {
  it('compiles a master that parses, with five phases of narration and both bridge overlays', () => {
    const { master: m, script, voice, plan } = builtInputs()
    const resolved: PointPlanRecord = {
      ...plan,
      shots: plan.shots.map((shot) => ({
        ...shot,
        slot: shot.slot ?? imageSlot(0, 'boom-busters/stills/new.png'),
        pending: null,
      })),
    }

    const { timeline, findings } = assemblePointShort({
      master: m,
      script,
      voice,
      plan: resolved,
      bridge: BRIDGE,
      newImageCount: 1,
    })

    expect(TimelineSchema.safeParse(timeline).success).toBe(true)
    expect(timeline.narration).toHaveLength(5)
    expect(timeline.overlays.map((o) => o.kind).sort()).toEqual(['relatedArrow', 'subscribeBadge'])
    expect(Array.isArray(findings)).toBe(true)
  })

  it('judges the findings by the format it is given', () => {
    const { master: m, script, voice, plan } = builtInputs()
    const resolved: PointPlanRecord = {
      ...plan,
      shots: plan.shots.map((shot) => ({
        ...shot,
        slot: shot.slot ?? imageSlot(0, 'boom-busters/stills/new.png'),
        pending: null,
      })),
    }
    const wordsFinding = (format?: 'study') =>
      assemblePointShort({
        master: m,
        script,
        voice,
        plan: resolved,
        bridge: BRIDGE,
        newImageCount: 0,
        ...(format ? { format } : {}),
      }).findings.find((finding) => finding.rule === 'words')?.message

    // Long enough for a Short with no format, short of a study's 135.
    expect(wordsFinding()).toBeUndefined()
    expect(wordsFinding('study')).toContain('135 to 160')
  })

  it('paces a designed graphic split across shots into one, and returns the paced plan', () => {
    const { master: m, script, voice, plan } = builtInputs()
    const graphic: TimelineSlot = {
      type: 'chart',
      startMs: 0,
      durationMs: 20_000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'graphic-code',
        version: 1,
        compiled: '/* cash pile */',
        title: 'Cash pile',
        words: [{ text: 'long-form', atMs: 9_000 }],
        durationMs: 20_000,
        logos: {},
        claimIds: [],
      },
    }
    const resolved: PointPlanRecord = {
      ...plan,
      shots: plan.shots.map((shot, index) => ({
        ...shot,
        slot:
          index === 1 || index === 2
            ? graphic
            : (shot.slot ?? imageSlot(0, 'boom-busters/stills/new.png')),
        pending: null,
      })),
    }

    const { timeline, plan: paced } = assemblePointShort({
      master: m,
      script,
      voice,
      plan: resolved,
      bridge: BRIDGE,
      newImageCount: 0,
    })

    // The two shots are one, its cues written on it, and the stored plan is the render's cut.
    expect(paced.shots.length).toBeLessThan(resolved.shots.length)
    expect(paced.shots[1]!.cueEndWord).toBeGreaterThanOrEqual(resolved.shots[2]!.startWord)
    expect(timeline.slots).toHaveLength(paced.shots.length)
    const shown = timeline.slots.filter((slot) => slot.payload.kind === 'graphic-code')
    expect(shown).toHaveLength(1)
    const slot = shown[0]!
    if (slot.payload.kind !== 'graphic-code') throw new Error('not a graphic')
    // Planned to end as its last cue lands; the shot holds the ending after it.
    expect(slot.payload.durationMs).toBeLessThan(slot.durationMs)
    expect(slot.payload.words.map((word) => word.text)).not.toContain('long-form')
  })

  it('refuses a plan that still waits for a picture', () => {
    const { master: m, script, voice, plan } = builtInputs()
    expect(() =>
      assemblePointShort({ master: m, script, voice, plan, bridge: BRIDGE, newImageCount: 0 }),
    ).toThrow(/still waits/)
  })
})

describe('planPointShots on a painted project', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.getLatestScript.mockResolvedValue(null)
  })

  function planInput() {
    const { script, voice } = builtInputs()
    return { script, voice, master: master(), sourceChapters: [0], note: null }
  }

  const stockAnswer = {
    shots: [
      {
        startWord: 0,
        crop: 'centre',
        motion: 'punch',
        source: { kind: 'stock', query: 'a crowded trading floor' },
      },
    ],
    repairs: [],
  }

  it('turns a stock source into a still whose prompt is its query', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenBible('painting'))
    answers.planPointShotsWith.mockResolvedValue(stockAnswer)

    const result = await planPointShots('P', planInput())

    if (!result.ok) throw new Error('expected a plan')
    expect(result.plan.shots[0]!.pending).toEqual({
      kind: 'still',
      prompt: 'a crowded trading floor',
    })
  })

  it('keeps a stock source a stock search on a photograph project', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenBible('photograph'))
    answers.planPointShotsWith.mockResolvedValue(stockAnswer)

    const result = await planPointShots('P', planInput())

    if (!result.ok) throw new Error('expected a plan')
    expect(result.plan.shots[0]!.pending).toEqual({
      kind: 'stock',
      query: 'a crowded trading floor',
    })
  })
})

describe('planPointShots for New for the Short', () => {
  const CLAIM_A = '01JABCDEFGHJKMNPQRSTVWXYZ0'
  const CLAIM_B = '01JABCDEFGHJKMNPQRSTVWXYZ1'

  beforeEach(() => {
    vi.clearAllMocks()
    dbMocks.getLatestScript.mockResolvedValue(null)
    dbMocks.listCastMembers.mockResolvedValue([
      {
        id: 'M1',
        name: 'Helen Voss',
        role: 'the auditor',
        identityString: 'a woman in her fifties, grey bob',
        photos: [{ r2Key: 'x' }],
        channelCharacterId: 'CC1',
      },
    ])
    dbMocks.listProjectSets.mockResolvedValue([
      { id: 'S1', name: 'The Lecture Room', look: 'tiered seats', layout: 'a long hall' },
    ])
    claimMocks.pointGraphicContext.mockResolvedValue({
      claims: [
        { id: CLAIM_A, text: 'Shares fell ninety percent.' },
        { id: CLAIM_B, text: 'Nine days.' },
      ],
      logos: [],
      paragraphs: [],
    })
  })

  function newFrozen(shortPictures: 'film' | 'new' | 'graphics', castMode?: 'real' | 'invented') {
    const frozen = frozenBible('photograph')
    return {
      ...frozen,
      bible: { ...frozen.bible, ...(castMode ? { castMode } : {}) },
      settings: {
        ...DEFAULT_SETTINGS,
        features: { ...DEFAULT_SETTINGS.features, shortPictures },
      },
    }
  }

  function planInput() {
    const { script, voice } = builtInputs()
    return { script, voice, master: master(), sourceChapters: [0, 1], note: null }
  }

  /** The voiced word the last paragraph starts at, and the narration's last word. */
  function lastParagraph(input: ReturnType<typeof planInput>) {
    const layout = layoutPointNarration(pointParagraphAudio(input.script, input.voice))
    return {
      firstWord: layout.words.findIndex((word) => word.startMs >= layout.bridgeStartMs!),
      finalWord: layout.words.length - 1,
    }
  }

  it('plans New for the Short with the cast, sets and numbered claims', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    dbMocks.channelForProject.mockResolvedValue(newFrozen('new'))

    const result = await planPointShots('P', planInput())

    if (!result.ok) throw new Error('expected a plan')
    expect(claimMocks.pointGraphicContext).toHaveBeenCalledWith('P', [0, 1])
    // The master here has no graphics, so every shot is pending and none carries a film still.
    expect(result.plan.shots.every((shot) => shot.slot === null && shot.pending !== null)).toBe(
      true,
    )
    const graphics = result.plan.shots.filter((shot) => shot.pending?.kind === 'graphic')
    expect(graphics).toHaveLength(1)
    expect(graphics[0]!.pending).toMatchObject({ kind: 'graphic', claimIds: [CLAIM_A] })
    expect(result.plan.shots.some((shot) => shot.pending?.kind === 'still')).toBe(true)
  })

  it('hands the planner the cast, sets, numbered claims and protagonist, and stores exact names', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.channelForProject.mockResolvedValue(newFrozen('new'))
    answers.planPointShotsWith.mockResolvedValue({
      shots: [
        {
          startWord: 0,
          crop: 'centre',
          motion: 'punch',
          source: {
            kind: 'still',
            prompt: 'a hall',
            depicts: ['  helen voss '],
            set: 'the lecture room',
          },
        },
        {
          startWord: 20,
          crop: 'centre',
          motion: 'static',
          source: {
            kind: 'graphic',
            idea: 'the fall',
            claims: [2, 1],
            fallback: 'a trading floor',
          },
        },
        {
          startWord: 40,
          crop: 'left',
          motion: 'kenburns-in',
          source: { kind: 'still', prompt: 'an empty desk', depicts: [], set: null },
        },
      ],
      repairs: [],
    })

    const result = await planPointShots('P', planInput())

    if (!result.ok) throw new Error('expected a plan')
    const sent = answers.planPointShotsWith.mock.calls[0]![1]
    expect(sent).toMatchObject({
      pictures: 'new',
      cast: [
        {
          name: 'Helen Voss',
          role: 'the auditor',
          look: 'a woman in her fifties, grey bob',
          photographed: true,
        },
      ],
      sets: [{ name: 'The Lecture Room', look: 'tiered seats', layout: 'a long hall' }],
      claims: [
        { n: 1, text: 'Shares fell ninety percent.' },
        { n: 2, text: 'Nine days.' },
      ],
      protagonist: 'Helen Voss',
    })
    const pendings = result.plan.shots.map((shot) => shot.pending)
    expect(pendings[0]).toEqual({
      kind: 'still',
      prompt: 'a hall',
      depicts: ['Helen Voss'],
      set: 'The Lecture Room',
    })
    expect(pendings[1]).toEqual({
      kind: 'graphic',
      idea: 'the fall',
      claimIds: [CLAIM_B, CLAIM_A],
      fallback: 'a trading floor',
    })
    expect(pendings[2]).toEqual({ kind: 'still', prompt: 'an empty desk' })
  })

  it.each([
    ['invented', ['Helen Voss', 'Thomas Gilovich']],
    ['real', ['Helen Voss', 'Thomas Gilovich', 'Kenneth Savitsky']],
  ] as const)(
    'offers a real person to an %s film as decision 589 allows',
    async (castMode, offered) => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      dbMocks.channelForProject.mockResolvedValue(newFrozen('new', castMode))
      const real = (name: string, photos: unknown[]) => ({
        id: name,
        name,
        kind: 'real',
        role: 'psychologist',
        identityString: 'grey beard',
        photos,
        channelCharacterId: null,
      })
      dbMocks.listCastMembers.mockResolvedValue([
        {
          ...real('Helen Voss', [{ r2Key: 'x' }]),
          kind: 'invented',
        },
        real('Thomas Gilovich', [{ r2Key: 'y' }]),
        real('Kenneth Savitsky', []),
      ])
      answers.planPointShotsWith.mockResolvedValue({
        shots: [
          {
            startWord: 0,
            crop: 'centre',
            motion: 'punch',
            source: { kind: 'still', prompt: 'a hall', depicts: [], set: null },
          },
        ],
        repairs: [],
      })
      await planPointShots('P', planInput())
      const { cast } = answers.planPointShotsWith.mock.calls[0]![1] as {
        cast: { name: string; real?: boolean }[]
      }
      expect(cast.map((member) => member.name)).toEqual(offered)
      expect(cast[0]).not.toHaveProperty('real')
      expect(cast[1]).toMatchObject({ real: true })
    },
  )

  it('plans Graphics only from the claims, with no cast, and stamps the plan', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.channelForProject.mockResolvedValue(newFrozen('graphics'))
    const graphic = (startWord: number, claims: number[]) => ({
      startWord,
      crop: 'centre',
      motion: 'static',
      source: { kind: 'graphic', idea: 'the fall', claims, fallback: 'a trading floor' },
    })
    answers.planPointShotsWith.mockResolvedValue({
      shots: [graphic(0, [2]), graphic(20, [])],
      repairs: [],
    })
    const input = planInput()

    const result = await planPointShots('P', input)

    if (!result.ok) throw new Error('expected a plan')
    // The last graphic starts before the last paragraph, so a cap would show on it.
    const { firstWord, finalWord } = lastParagraph(input)
    expect(firstWord).toBeGreaterThan(20)
    const sent = answers.planPointShotsWith.mock.calls[0]![1]
    expect(sent).toMatchObject({
      pictures: 'graphics',
      claims: [
        { n: 1, text: 'Shares fell ninety percent.' },
        { n: 2, text: 'Nine days.' },
      ],
    })
    expect(sent).not.toHaveProperty('cast')
    expect(dbMocks.listCastMembers).not.toHaveBeenCalled()
    expect(result.plan.pictures).toBe('graphics')
    expect(result.plan.shots.map((shot) => shot.pending)).toEqual([
      { kind: 'graphic', idea: 'the fall', claimIds: [CLAIM_B], fallback: 'a trading floor' },
      { kind: 'graphic', idea: 'the fall', claimIds: [], fallback: 'a trading floor' },
    ])
    // Its motion is timed to every word it plays over, the last paragraph's included.
    expect(result.plan.shots.at(-1)!.cueEndWord).toBe(finalWord)
  })

  it('keeps a graphic in the last paragraph, and says which graphics pacing dropped', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.channelForProject.mockResolvedValue(newFrozen('graphics'))
    const input = planInput()
    const { firstWord, finalWord } = lastParagraph(input)
    const graphic = (startWord: number) => ({
      startWord,
      crop: 'centre',
      motion: 'static',
      source: { kind: 'graphic', idea: `from ${startWord}`, claims: [1], fallback: 'a hall' },
    })
    answers.planPointShotsWith.mockResolvedValue({
      // The second lasts two words; the last starts with the last paragraph.
      shots: [graphic(0), graphic(20), graphic(22), graphic(firstWord)],
      repairs: [],
    })

    const result = await planPointShots('P', input)

    if (!result.ok) throw new Error('expected a plan')
    const ideas = result.plan.shots.map((shot) =>
      shot.pending?.kind === 'graphic' ? shot.pending.idea : null,
    )
    expect(ideas).toEqual(['from 0', 'from 22', `from ${firstWord}`])
    expect(result.plan.shots.at(-1)!.cueEndWord).toBe(finalWord)
    expect(result.repairs).toEqual([
      expect.objectContaining({ action: 'dropped', field: 'shot 2' }),
    ])
  })

  it('plans Graphics only for a project with no checked claims', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    dbMocks.channelForProject.mockResolvedValue(newFrozen('graphics'))
    claimMocks.pointGraphicContext.mockResolvedValue({ claims: [], logos: [], paragraphs: [] })

    const result = await planPointShots('P', planInput())

    if (!result.ok) throw new Error('expected a plan')
    expect(result.plan.shots.length).toBeGreaterThan(0)
    expect(result.plan.shots.every((shot) => shot.pending?.kind === 'graphic')).toBe(true)
  })

  it.each(['film', 'new'] as const)('stamps the choice a %s plan was made with', async (mode) => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    dbMocks.channelForProject.mockResolvedValue(newFrozen(mode))
    const result = await planPointShots('P', planInput())
    if (!result.ok) throw new Error('expected a plan')
    expect(result.plan.pictures).toBe(mode)
  })

  it('plans from the film when the setting is film', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.channelForProject.mockResolvedValue(newFrozen('film'))
    answers.planPointShotsWith.mockResolvedValue({
      shots: [
        {
          startWord: 0,
          crop: 'centre',
          motion: 'punch',
          source: { kind: 'stock', query: 'a crowded trading floor' },
        },
      ],
      repairs: [],
    })

    const result = await planPointShots('P', planInput())

    if (!result.ok) throw new Error('expected a plan')
    expect(claimMocks.pointGraphicContext).not.toHaveBeenCalled()
    expect(dbMocks.listCastMembers).not.toHaveBeenCalled()
    expect(Object.keys(answers.planPointShotsWith.mock.calls[0]![1]).sort()).toEqual([
      'bible',
      'library',
      'note',
      'script',
      'sourceChapters',
      'words',
    ])
    expect(result.plan.shots[0]!.pending).toEqual({
      kind: 'stock',
      query: 'a crowded trading floor',
    })
  })
})

describe('a Short paragraph at the speed of its film', () => {
  const TEXT = 'The auditors could not find the money anywhere in the building.'
  const frozenAt = (voiceSpeed?: number) => ({
    ...frozenBible('photograph'),
    settings: DEFAULT_SETTINGS,
    format: voiceSpeed === undefined ? {} : { voiceSpeed },
  })
  const asked = {
    projectId: 'P',
    pointId: 'S',
    scriptVersion: 1,
    index: 0,
    text: TEXT,
  }
  let row: { id: string; pointVoice: unknown }

  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    voiceMocks.synthesise.mockReset()
    voiceMocks.puts.length = 0
    voiceMocks.putFails = false
    voiceMocks.synthesise.mockImplementation(async () => {
      const pcm = mockNarrationPcm(TEXT, 'seed')
      return {
        wav: encodeWav(pcm, { sampleRate: 24000 }),
        pcm,
        sampleRate: 24000,
        durationMs: Math.round((pcm.length / 2 / 24000) * 1000),
        costUsd: 0.01,
        waveform: [],
        provider: 'elevenlabs',
        voiceId: 'v',
        wordTimings: [{ text: 'The', startMs: 0, endMs: 300, confidence: 1 }],
      }
    })
    row = { id: 'short-1', pointVoice: null }
    dbMocks.getProject.mockResolvedValue({ id: 'P', voiceSpeed: null })
    dbMocks.shortForPoint.mockImplementation(async () => row)
    dbMocks.updateShort.mockImplementation(
      async (_db: unknown, _id: string, patch: { pointVoice?: unknown }) => {
        if (patch.pointVoice) row.pointVoice = patch.pointVoice
      },
    )
  })

  it('stretches a Short paragraph to 1.15x and keeps its source', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt(1.15))
    const out = await voiceOrReusePointParagraph(asked)
    if (!out.ok) throw new Error('expected a voiced paragraph')
    expect(out.r2Key.endsWith('@1.15')).toBe(true)
    expect(out.speed).toBe(1.15)
    expect(out.sourceR2Key).toBe('mock://voice/point-P-S-0.wav')
    expect(out.sourceDurationMs).toBeGreaterThan(0)
    expect(Math.abs(out.durationMs - out.sourceDurationMs! / 1.15)).toBeLessThan(
      (out.sourceDurationMs! / 1.15) * 0.02,
    )
    expect(out.wordTimings?.[0]?.endMs).toBe(Math.round(300 / 1.15))
    expect(out.sourceWordTimings?.[0]?.endMs).toBe(300)
  })

  it('re-derives a stored paragraph at a new speed without the vendor', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt())
    const first = await voiceOrReusePointParagraph(asked)
    expect(first.ok && first.speed).toBe(1)
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)

    dbMocks.channelForProject.mockResolvedValue(frozenAt(1.15))
    const second = await voiceOrReusePointParagraph(asked)
    if (!second.ok) throw new Error('expected a voiced paragraph')
    expect(second.speed).toBe(1.15)
    expect(second.r2Key.endsWith('@1.15')).toBe(true)
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)

    // And serves the stretched copy again with no further work.
    const third = await voiceOrReusePointParagraph(asked)
    expect(third).toEqual(second)
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)
  })

  it('voices again a stored paragraph that has no source', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt(1.15))
    row.pointVoice = {
      scriptVersion: 1,
      paragraphs: [
        {
          textHash: teaserTextHash(TEXT),
          r2Key: 'mock://old.wav',
          durationMs: 6000,
          wordTimings: null,
        },
      ],
    }
    const out = await voiceOrReusePointParagraph(asked)
    expect(out.ok).toBe(true)
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)
  })

  const R2_SOURCE = 'boom-busters/voice/P/point/S/v1-0-abc.wav'
  const storedWithSource = () => {
    row.pointVoice = {
      scriptVersion: 1,
      paragraphs: [
        {
          textHash: teaserTextHash(TEXT),
          r2Key: R2_SOURCE,
          durationMs: 6000,
          wordTimings: null,
          speed: 1,
          sourceR2Key: R2_SOURCE,
          sourceDurationMs: 6000,
          sourceWordTimings: null,
        },
      ],
    }
  }

  it('re-derives a real stored source by reading it, stretching it and putting the copy', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt(1.15))
    storedWithSource()
    const pcm = mockNarrationPcm(TEXT, 'seed')
    voiceMocks.getObjectBytes.mockReset()
    voiceMocks.getObjectBytes.mockResolvedValue({
      bytes: Uint8Array.from(encodeWav(pcm, { sampleRate: 24000 })),
      contentType: 'audio/wav',
    })
    const out = await voiceOrReusePointParagraph(asked)
    if (!out.ok) throw new Error('expected a voiced paragraph')
    expect(voiceMocks.getObjectBytes).toHaveBeenCalledWith(R2_SOURCE)
    expect(voiceMocks.puts).toEqual(['boom-busters/voice/P/point/S/v1-0-abc@1.15.wav'])
    expect(out.r2Key).toBe('boom-busters/voice/P/point/S/v1-0-abc@1.15.wav')
    expect(out.sourceR2Key).toBe(R2_SOURCE)
    expect(out.speed).toBe(1.15)
    expect(voiceMocks.synthesise).not.toHaveBeenCalled()
  })

  it('voices again when the stored source cannot be read, and does not skip', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt(1.15))
    storedWithSource()
    voiceMocks.getObjectBytes.mockReset()
    voiceMocks.getObjectBytes.mockRejectedValue(new Error('NoSuchKey'))
    const out = await voiceOrReusePointParagraph(asked)
    expect(out.ok).toBe(true)
    expect(voiceMocks.getObjectBytes).toHaveBeenCalledTimes(1)
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)
    // The stretched copy was never put; only the re-voice's own audio was.
    expect(voiceMocks.puts).not.toContain('boom-busters/voice/P/point/S/v1-0-abc@1.15.wav')
  })

  it('skips, and does not buy again, when the stretched copy cannot be put', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt(1.15))
    storedWithSource()
    voiceMocks.getObjectBytes.mockReset()
    voiceMocks.getObjectBytes.mockResolvedValue({
      bytes: Uint8Array.from(encodeWav(mockNarrationPcm(TEXT, 'seed'), { sampleRate: 24000 })),
      contentType: 'audio/wav',
    })
    voiceMocks.putFails = true
    const out = await voiceOrReusePointParagraph(asked)
    expect(out.ok).toBe(false)
    expect(out).toHaveProperty('skipped')
    expect(voiceMocks.synthesise).not.toHaveBeenCalled()
  })

  it('serves an old paragraph untouched at 1.00x', async () => {
    dbMocks.channelForProject.mockResolvedValue(frozenAt())
    row.pointVoice = {
      scriptVersion: 1,
      paragraphs: [
        {
          textHash: teaserTextHash(TEXT),
          r2Key: 'mock://old.wav',
          durationMs: 6000,
          wordTimings: null,
        },
      ],
    }
    const out = await voiceOrReusePointParagraph(asked)
    expect(out).toMatchObject({ ok: true, r2Key: 'mock://old.wav', durationMs: 6000 })
    expect(voiceMocks.synthesise).not.toHaveBeenCalled()
  })

  it('keeps the voice hash of a 1.00x Short', () => {
    const old: PointVoiceRecord = {
      scriptVersion: 2,
      paragraphs: [
        {
          textHash: teaserTextHash('a b c'),
          r2Key: 'mock://a.wav',
          durationMs: 5000,
          wordTimings: null,
        },
        {
          textHash: teaserTextHash('d e f'),
          r2Key: 'mock://b.wav',
          durationMs: 4000,
          wordTimings: null,
        },
      ],
    }
    const stamped = {
      ...old,
      paragraphs: old.paragraphs.map((p) => ({ ...p, speed: 1 })),
    }
    expect(pointVoiceHash(stamped)).toBe(pointVoiceHash(old))
    const fast = {
      ...old,
      paragraphs: old.paragraphs.map((p) => ({ ...p, speed: 1.15 })),
    }
    expect(pointVoiceHash(fast)).not.toBe(pointVoiceHash(old))
  })
})

/** The vendor stops some takes in the middle of a sound, so a clipped one is bought once more. */
describe('a take that ends mid-sound', () => {
  const TEXT = 'The auditors could not find the money anywhere in the building.'
  const asked = { projectId: 'P', shortKey: 'S', scriptVersion: 1, index: 0, text: TEXT }
  const KEY = pointParagraphIdempotencyKey('P', 'S', 1, 0, TEXT)

  /** A take whose every part names it, so a mix of two takes shows. `endLevel` 0 ends in silence. */
  function take(word: string, durationMs: number, endLevel: number) {
    const samples = 24 * durationMs
    const pcm = Buffer.alloc(samples * 2)
    for (let i = 0; i < samples; i += 1) {
      const level = i < samples - 480 ? 8000 : endLevel
      pcm.writeInt16LE(i % 2 ? level : -level, i * 2)
    }
    return {
      wav: encodeWav(pcm, { sampleRate: 24000 }),
      pcm,
      sampleRate: 24000,
      durationMs,
      costUsd: 0.01,
      waveform: [],
      provider: 'elevenlabs',
      voiceId: 'v',
      wordTimings: [{ text: word, startMs: 0, endMs: 300, confidence: 1 }],
    }
  }
  const quiet = take('quiet', 1000, 0)
  const loud = take('loud', 1100, 4000)
  const louder = take('louder', 1200, 12_000)

  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    voiceMocks.synthesise.mockReset()
    voiceMocks.puts.length = 0
    voiceMocks.bodies.length = 0
    voiceMocks.putFails = false
    voiceMocks.storage = 'r2'
    dbMocks.channelForProject.mockResolvedValue({
      ...frozenBible('photograph'),
      settings: DEFAULT_SETTINGS,
      format: {},
    } as never)
    dbMocks.getProject.mockResolvedValue({ id: 'P', voiceSpeed: null })
  })
  afterEach(() => {
    voiceMocks.storage = 'regenerated'
  })

  async function voiced() {
    const out = await voicePointParagraph(asked)
    if (!out.ok) throw new Error('expected a voiced paragraph')
    return out
  }
  const keys = () => voiceMocks.synthesise.mock.calls.map((call) => call[0].idempotencyKey)

  /** The stored audio, duration and words all came from `kept`. */
  function expectTake(
    out: Awaited<ReturnType<typeof voiced>>,
    kept: ReturnType<typeof take>,
    wav: Buffer,
  ) {
    expect(voiceMocks.bodies).toHaveLength(1)
    expect(voiceMocks.bodies[0]!.equals(wav)).toBe(true)
    expect(out.durationMs).toBe(kept.durationMs)
    expect(out.sourceDurationMs).toBe(kept.durationMs)
    expect(out.wordTimings).toEqual(kept.wordTimings)
    expect(out.sourceWordTimings).toEqual(kept.wordTimings)
  }

  it('keeps a take that ends quietly', async () => {
    voiceMocks.synthesise.mockResolvedValueOnce(quiet)
    const out = await voiced()
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)
    expect(out.clippedEnd).toBeUndefined()
    expectTake(out, quiet, quiet.wav)
  })

  it('buys a clipped take once more and keeps the clean one whole', async () => {
    voiceMocks.synthesise.mockResolvedValueOnce(loud).mockResolvedValueOnce(quiet)
    const out = await voiced()
    expect(keys()).toEqual([KEY, `${KEY}:retake`])
    expect(out.clippedEnd).toBeUndefined()
    expectTake(out, quiet, quiet.wav)
  })

  it.each([
    ['the first', loud, louder],
    ['the second', louder, loud],
  ])('keeps and fades the quieter of two clipped takes, %s', async (_which, first, second) => {
    voiceMocks.synthesise.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const out = await voiced()
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(2)
    expect(out.clippedEnd).toBe(true)
    expectTake(out, loud, fadeWavEnd(loud.wav))
  })

  it.each([
    [
      'the budget refuses',
      new BudgetExceededError({
        provider: 'elevenlabs',
        operation: 'tts.elevenlabs',
        budgetUsd: 1,
        monthSpendUsd: 1,
        estimateUsd: 0.01,
      }),
    ],
    ['the vendor fails', new Error('502 from the vendor')],
  ])('keeps the first take, faded and marked, when %s the retake', async (_why, error) => {
    voiceMocks.synthesise.mockResolvedValueOnce(loud).mockRejectedValueOnce(error)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const out = await voiced()
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(2)
    // The card only says the ending was faded, so the reason is written here or nowhere.
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]![1]).toMatchObject({ message: error.message })
    warn.mockRestore()
    expect(out.clippedEnd).toBe(true)
    expectTake(out, loud, fadeWavEnd(loud.wav))
  })

  it('skips the paragraph when the first take fails, as before', async () => {
    voiceMocks.synthesise.mockRejectedValue(new Error('502 from the vendor'))
    const out = await voicePointParagraph(asked)
    expect(out).toHaveProperty('skipped')
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)
  })

  it('does not check the mock voice, which ends mid-tone', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    voiceMocks.synthesise.mockResolvedValue(loud)
    const out = await voiced()
    expect(voiceMocks.synthesise).toHaveBeenCalledTimes(1)
    expect(out.clippedEnd).toBeUndefined()
    expectTake(out, loud, loud.wav)
  })

  const storedClipped = {
    scriptVersion: 1,
    paragraphs: [
      {
        textHash: teaserTextHash(TEXT),
        r2Key: 'mock://a.wav',
        durationMs: 6000,
        wordTimings: null,
        speed: 1,
        sourceR2Key: 'mock://a.wav',
        sourceDurationMs: 6000,
        sourceWordTimings: null,
        clippedEnd: true,
      },
    ],
  }

  it.each([
    ['served again as it is', undefined],
    ['restretched', 1.15],
  ])('keeps the mark, and buys nothing, when a stored paragraph is %s', async (_how, speed) => {
    let row: { id: string; pointVoice: unknown } = { id: 'short-1', pointVoice: storedClipped }
    dbMocks.shortForPoint.mockImplementation(async () => row)
    dbMocks.updateShort.mockImplementation(
      async (_db: unknown, _id: string, patch: { pointVoice?: unknown }) => {
        row = { ...row, pointVoice: patch.pointVoice }
      },
    )
    dbMocks.channelForProject.mockResolvedValue({
      ...frozenBible('photograph'),
      settings: DEFAULT_SETTINGS,
      format: speed === undefined ? {} : { voiceSpeed: speed },
    } as never)

    const out = await voiceOrReusePointParagraph({
      projectId: 'P',
      pointId: 'S',
      scriptVersion: 1,
      index: 0,
      text: TEXT,
    })

    expect(out).toMatchObject({ ok: true, speed: speed ?? 1, clippedEnd: true })
    expect((row.pointVoice as PointVoiceRecord).paragraphs[0]!.clippedEnd).toBe(true)
    expect(voiceMocks.synthesise).not.toHaveBeenCalled()
  })
})

describe('pointRuleCounts', () => {
  const graphicSlot = (compiled: string): TimelineSlot => ({
    type: 'graphic',
    startMs: 0,
    durationMs: 4000,
    transition: 'cut',
    motion: { kind: 'static' },
    payload: {
      kind: 'graphic-code',
      version: 1,
      compiled,
      title: 'A graphic',
      words: [],
      durationMs: 4000,
      logos: {},
      claimIds: [],
    },
  })
  const brief = {
    type: 'graphic' as const,
    intent: 'The fall',
    intentClaimIds: [],
    coversText: 'the fall',
  }
  const shotOf = (slot: TimelineSlot, over: Record<string, unknown> = {}) => ({
    startWord: 0,
    crop: 'centre' as const,
    motion: 'static' as const,
    slot,
    pending: null,
    ...over,
  })
  const poolOf = (...keys: string[]) =>
    ({ candidates: keys.map((r2Key) => ({ r2Key })), state: null }) as unknown as Parameters<
      typeof pointRuleCounts
    >[1]
  const planOf = (shots: ReturnType<typeof shotOf>[]) =>
    ({ shots, plannedFor: { scriptVersion: 1, voiceHash: 'v' } }) as unknown as PointPlanRecord

  it('does not count a fallback still toward the stills cap in New', () => {
    const plan = planOf([
      shotOf(imageSlot(0, 'k/a')),
      shotOf(imageSlot(0, 'k/fallback'), { shortDesign: { outcome: 'kept', issue: 'no design' } }),
    ])
    const fetches = poolOf('k/a', 'k/fallback')
    expect(pointRuleCounts(plan, fetches, 'new').newImageCount).toBe(1)
    expect(pointRuleCounts(plan, fetches, 'film').newImageCount).toBe(2)
  })

  it('counts library graphics with graphics made for the Short toward the graphics cap in New', () => {
    const plan = planOf([
      shotOf(graphicSlot('/* library */')),
      shotOf(graphicSlot('/* made */'), { graphicBrief: brief }),
      shotOf(imageSlot(0, 'k/a')),
    ])
    expect(pointRuleCounts(plan, poolOf('k/a'), 'new').newGraphicCount).toBe(2)
  })

  it('counts only the graphics on screen in Graphics only: a fallback still is not one', () => {
    const plan = planOf([
      shotOf(graphicSlot('/* library */')),
      shotOf(graphicSlot('/* made */'), { graphicBrief: brief }),
      shotOf(imageSlot(0, 'k/fallback'), {
        graphicBrief: brief,
        shortDesign: { outcome: 'kept', issue: 'no design' },
      }),
    ])
    expect(pointRuleCounts(plan, poolOf('k/fallback'), 'graphics')).toEqual({
      newImageCount: 0,
      newGraphicCount: 2,
    })
  })
})

describe('isFallbackStill', () => {
  const brief = {
    type: 'graphic' as const,
    intent: 'The fall',
    intentClaimIds: [],
    coversText: 'the fall',
  }
  const fallback = {
    startWord: 0,
    crop: 'centre',
    motion: 'static',
    slot: imageSlot(0, 'k/fallback'),
    pending: null,
    graphicBrief: brief,
    shortDesign: { outcome: 'kept', issue: 'no design' },
  } as unknown as PointPlanRecord['shots'][number]

  it('knows a still that stands in for a graphic, which keeps the brief to draw it from', () => {
    expect(isFallbackStill(fallback)).toBe(true)
  })

  it('is not a plain still, a swapped one, or one still waiting for its picture', () => {
    const { graphicBrief: _brief, shortDesign: _tried, ...plain } = fallback
    expect(isFallbackStill(plain)).toBe(false)
    const { graphicBrief: _gone, ...unbriefed } = fallback
    expect(isFallbackStill(unbriefed)).toBe(false)
    expect(isFallbackStill({ ...fallback, slot: null })).toBe(false)
  })
})

describe("the writer's inputs", () => {
  const point = {
    id: '01HQ0000000000000000000P01',
    title: 'The missing money',
    sourceChapters: [0],
    bridgeChapters: [1],
  } as TalkingPoint
  const script = mockPointScript({ ...point, format: 'study' })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '')
    dbMocks.channelForProject.mockResolvedValue({
      ...frozenBible('photograph'),
      bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      format: { readingLevel: 'grade-6-7' },
    } as never)
    dbMocks.getLatestScript.mockResolvedValue({ script: { version: 3 }, chapters: CHAPTERS })
    dbMocks.getProject.mockResolvedValue({ title: 'The case' })
    dbMocks.shortForPoint.mockResolvedValue(undefined)
    dbMocks.shortWriterClaims.mockResolvedValue([
      {
        id: '01J00000000000000000000001',
        text: 'Thirteen teachers were filmed.',
        sourceUrl: 'https://example.com/study',
        sourceType: 'other',
        confidence: 'sourced',
        legalStatus: 'none',
        evidenceStatus: 'single_study',
      },
    ])
    answers.writePointScriptWith.mockResolvedValue({ script, repairs: [] })
  })

  const given = () => answers.writePointScriptWith.mock.calls[0]![1] as Record<string, unknown>

  it('gives a study point its format, the claims behind its chapters and the reading level', async () => {
    const written = await writePointScript('P', { ...point, format: 'study' })

    expect(written).toMatchObject({ ok: true, format: 'study', scriptVersion: 3 })
    expect(dbMocks.shortWriterClaims).toHaveBeenCalledWith(expect.anything(), 'P', [0])
    expect(given()).toMatchObject({
      format: 'study',
      readingLevel: 'grade-6-7',
      claims: [{ text: 'Thirteen teachers were filmed.', standing: 'ONE STUDY' }],
    })
  })

  it('asks for a point with no format as it did before there were two', async () => {
    const written = await writePointScript('P', point)

    expect(written).not.toHaveProperty('format')
    expect(Object.keys(given()).sort()).toEqual(['bible', 'caseTitle', 'chapters', 'point'])
    expect(dbMocks.shortWriterClaims).not.toHaveBeenCalled()
  })

  it('stores the format on the script it writes', async () => {
    dbMocks.shortForPoint.mockResolvedValue({ id: 'S' })

    await writeOrReusePointScript('P', { ...point, format: 'study' })

    expect(dbMocks.updateShort).toHaveBeenCalledWith(
      expect.anything(),
      'S',
      expect.objectContaining({ pointScript: expect.objectContaining({ format: 'study' }) }),
    )
  })

  it('hands on the stored format and cold read, whatever the point says now', async () => {
    dbMocks.shortForPoint.mockResolvedValue({
      id: 'S',
      pointScript: {
        ...script,
        scriptVersion: 2,
        pointId: point.id,
        format: 'study',
        coldRead: { state: 'open', open: ['Who is Ada?'] },
      },
    })

    const written = await writeOrReusePointScript('P', point)

    expect(written).toMatchObject({
      format: 'study',
      coldRead: { state: 'open', open: ['Who is Ada?'] },
    })
    expect(answers.writePointScriptWith).not.toHaveBeenCalled()
  })
})
