// @vitest-environment node

import {
  chapters,
  FIXTURE_PROJECT_ID,
  getShort,
  notices,
  renders,
  requireTestDatabase,
  scripts,
  seed,
  shorts,
  talkingPointSets,
  timelines,
  updateShort,
} from '@boom-busters/db'
import {
  estimateShortRuntimeMs,
  PointPlanRecordSchema,
  PointScriptRecordSchema,
  PointVoiceRecordSchema,
  TimelineSchema,
} from '@boom-busters/schemas'
import type { ColdRead, ShortFormat } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { CHAPTER_IDS, seedPointShort } from './point-studio.fixture'
import {
  pointFindings,
  pointStudioModel,
  pointWorkCooldownMs,
  pointWorkPending,
  pointWorkStaleBefore,
} from './point-studio-model'
import { shortsModel } from './shorts-review'

/**
 * The point Short studio's model against the real database in mock-provider
 * mode: the script as five labelled phases with live word count and runtime,
 * the shot list on the voiced clock, the long form's library and the fetched
 * pool, and the rule book's findings recomputed from the stored master.
 */

vi.mock('@/lib/storage', () => ({
  storageConfigured: () => false,
  putObject: vi.fn(),
  stillKey: vi.fn(),
  stockKey: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip
const presign = async (key: string) => `https://signed.example/${key}`

describeDb('pointStudioModel', () => {
  let shortId: string
  const studioOf = async () => (await pointStudioModel(db, shortId, { presign }))!

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await db.delete(notices)
    await db.delete(renders)
    await db.delete(shorts)
    await db.delete(timelines)
    await db.delete(talkingPointSets)
    await db.delete(chapters)
    await db.delete(scripts)
    shortId = (await seedPointShort()).shortId
  }, 120_000)

  it('shows the script as five labelled phases with each paragraph voiced', async () => {
    const model = await studioOf()

    expect(model.phases.map((phase) => phase.phase)).toEqual([
      'hook',
      'stakes',
      'delivery',
      'resolution',
      'bridge',
    ])
    const paragraphs = model.phases.flatMap((phase) => phase.paragraphs)
    expect(paragraphs.length).toBeGreaterThanOrEqual(5)
    expect(paragraphs.every((paragraph) => paragraph.voiced)).toBe(true)
    expect(paragraphs.every((paragraph) => CHAPTER_IDS.length > paragraph.chapterIndex)).toBe(true)
  })

  it('counts the words and estimates the runtime on the voiced clock', async () => {
    const row = (await getShort(db, shortId))!
    const script = PointScriptRecordSchema.parse(row.pointScript)
    const spoken = script.paragraphs.reduce(
      (sum, paragraph) => sum + paragraph.text.split(/\s+/).filter(Boolean).length,
      0,
    )

    const model = await studioOf()

    expect(model.words).toBe(spoken)
    // Every paragraph is 10 s, 700 ms apart, and the last picture holds 500 ms.
    const expected = script.paragraphs.length * 10 + (script.paragraphs.length - 1) * 0.7 + 0.5
    expect(model.estimatedRuntimeSec).toBe(Math.round(expected))
    // The gate's number is exact (decision 500): 53.3 s, not 53.
    expect(model.estimatedRuntimeMs).toBe(Math.round(expected * 1000))
  })

  it('estimates the runtime from the pace when a paragraph is no longer voiced', async () => {
    const row = (await getShort(db, shortId))!
    const script = PointScriptRecordSchema.parse(row.pointScript)
    await updateShort(db, shortId, {
      pointScript: {
        ...script,
        paragraphs: script.paragraphs.map((paragraph, index) =>
          index === 0 ? { ...paragraph, text: `${paragraph.text} And one more thing.` } : paragraph,
        ),
      },
    })

    const model = await studioOf()

    const paragraphs = model.phases.flatMap((phase) => phase.paragraphs)
    expect(paragraphs[0]!.voiced).toBe(false)
    expect(paragraphs.slice(1).every((paragraph) => paragraph.voiced)).toBe(true)
    // 160 words a minute: the middle of the rule book's 150 to 170.
    expect(model.estimatedRuntimeSec).toBe(Math.round((model.words / 160) * 60))
  })

  const storeScript = async (patch: { format?: ShortFormat; coldRead?: ColdRead }) => {
    const row = (await getShort(db, shortId))!
    const script = PointScriptRecordSchema.parse(row.pointScript)
    await updateShort(db, shortId, { pointScript: { ...script, ...patch } })
  }
  /** Marks paragraphs of the stored voice as faded at the end, and no others. */
  const storeClipped = async (indexes: number[]) => {
    const row = (await getShort(db, shortId))!
    const voice = PointVoiceRecordSchema.parse(row.pointVoice)
    await updateShort(db, shortId, {
      pointVoice: {
        ...voice,
        paragraphs: voice.paragraphs.map(({ clippedEnd: _was, ...paragraph }, index) =>
          indexes.includes(index) ? { ...paragraph, clippedEnd: true as const } : paragraph,
        ),
      },
    })
  }
  const notesOf = async () => {
    const { shorts: cards } = await shortsModel(db, FIXTURE_PROJECT_ID, { presign })
    return cards.find((card) => card.id === shortId)!.point!.notes
  }

  it("carries the script's stored format, and none for a Short made before there were two", async () => {
    expect((await studioOf()).format).toBeNull()
    await storeScript({ format: 'study' })
    expect((await studioOf()).format).toBe('study')
  })

  it("estimates an unvoiced formatted Short at its format's pace, gaps and hold included", async () => {
    await storeScript({ format: 'study' })
    await updateShort(db, shortId, { pointVoice: null })

    const model = await studioOf()

    const paragraphs = model.phases.flatMap((phase) => phase.paragraphs).length
    expect(model.estimatedRuntimeMs).toBe(
      estimateShortRuntimeMs({ words: model.words, paragraphs, format: 'study' }),
    )
  })

  it("judges the stored cut by the script's format: 58 s is long only without one", async () => {
    const row = (await getShort(db, shortId))!
    const timeline = TimelineSchema.parse(row.sourceTimeline)
    const end = Math.max(...timeline.narration.map((s) => s.startMs + s.durationMs))
    // Lengthen the last paragraph so the cut, its 500 ms hold included, runs 58 s.
    const longer = {
      ...timeline,
      narration: timeline.narration.map((segment, index) =>
        index === timeline.narration.length - 1
          ? { ...segment, durationMs: segment.durationMs + (57_500 - end) }
          : segment,
      ),
      slots: timeline.slots.map((slot, index) =>
        index === timeline.slots.length - 1
          ? { ...slot, durationMs: slot.durationMs + (57_500 - end) }
          : slot,
      ),
    }
    const runtimeFindings = (format?: ShortFormat) =>
      pointFindings({
        ...row,
        sourceTimeline: longer,
        pointScript: { ...PointScriptRecordSchema.parse(row.pointScript), format },
      }).filter((finding) => finding.rule === 'runtime')

    expect(runtimeFindings('study')).toEqual([])
    expect(runtimeFindings()).toHaveLength(1)
    expect(runtimeFindings()[0]!.message).toContain('58')
  })

  it('has no card notes for a clear, edited or missing cold read', async () => {
    expect(await notesOf()).toEqual([])
    for (const state of ['clear', 'edited'] as const) {
      await storeScript({ format: 'study', coldRead: { state, open: [] } })
      expect(await notesOf()).toEqual([])
    }
  })

  it('notes each open cold read item, or that the check did not run', async () => {
    await storeScript({
      format: 'study',
      coldRead: { state: 'open', open: ['who the two men are', 'what the test was'] },
    })
    expect(await notesOf()).toEqual([
      'A first-time listener may not follow: who the two men are',
      'A first-time listener may not follow: what the test was',
    ])
    await storeScript({ format: 'study', coldRead: { state: 'skipped', open: [] } })
    expect(await notesOf()).toEqual(['The first-listener check did not run.'])
  })

  it("names the faded part by its format's label, until it is voiced again", async () => {
    const note = (label: string) =>
      `"${label}" stopped mid-sound twice, so its ending was faded. Change its words and voice it again for a new take.`
    await storeClipped([2])
    expect(await notesOf()).toEqual([note('Delivery')])
    await storeScript({ format: 'study' })
    expect(await notesOf()).toEqual([note('The test')])
    await storeClipped([])
    expect(await notesOf()).toEqual([])
  })

  it('drops the faded note once the paragraph has new words the take does not speak', async () => {
    await storeClipped([0])
    const row = (await getShort(db, shortId))!
    const script = PointScriptRecordSchema.parse(row.pointScript)
    await updateShort(db, shortId, {
      pointScript: {
        ...script,
        paragraphs: script.paragraphs.map((paragraph, index) =>
          index === 0 ? { ...paragraph, text: `${paragraph.text} And one more thing.` } : paragraph,
        ),
      },
    })
    expect(await notesOf()).toEqual([])
  })

  it('lists the shots on the voiced clock, each tagged long form or new', async () => {
    const row = (await getShort(db, shortId))!
    const timeline = TimelineSchema.parse(row.sourceTimeline)

    const model = await studioOf()

    expect(model.shots).toHaveLength(timeline.slots.length)
    expect(model.shots.map((shot) => shot.index)).toEqual(model.shots.map((_, i) => i))
    expect(model.shots[0]!.startMs).toBe(0)
    // Each shot starts where the stored master's slot does.
    expect(model.shots.map((shot) => [shot.startMs, shot.durationMs])).toEqual(
      timeline.slots.map((slot) => [slot.startMs, slot.durationMs]),
    )
    expect(model.shots.every((shot) => ['left', 'centre', 'right'].includes(shot.crop))).toBe(true)
    expect(model.shots.map((shot) => shot.source)).toContain('long form')
    expect(model.shots.map((shot) => shot.source)).toContain('new')
  })

  it("gives each shot the words heard over it, the shots' words together the whole narration", async () => {
    const row = (await getShort(db, shortId))!
    const timeline = TimelineSchema.parse(row.sourceTimeline)
    const plan = PointPlanRecordSchema.parse(row.pointPlan)

    const model = await studioOf()

    expect(model.shots.every((shot) => shot.narration.length > 0)).toBe(true)
    expect(model.shots.map((shot) => shot.narration).join(' ')).toBe(
      timeline.captions.words.map((word) => word.text).join(' '),
    )
    // A later shot opens on the word its plan entry starts at.
    expect(model.shots[1]!.narration.split(' ')[0]).toBe(
      timeline.captions.words[plan.shots[1]!.startWord]!.text,
    )
  })

  it("offers the long form's slots as the library and presigns thumbnails", async () => {
    const model = await studioOf()

    expect(model.library).toHaveLength(6)
    expect(model.library[0]!.url).toBe('https://signed.example/boom-busters/stills/0.png')
    expect(model.library[0]!.slot.payload.kind).toBe('image')
    const longFormShot = model.shots.find((shot) => shot.source === 'long form')
    expect(longFormShot?.thumbUrl).toMatch(/^https:\/\/signed\.example\//)
    expect(longFormShot?.thumbKind).toBe('image')
    expect(model.fetched.length).toBeGreaterThan(0)
    expect(model.fetched.every((option) => option.id !== '')).toBe(true)
  })

  it('recomputes the rule book findings from the stored master', async () => {
    const model = await studioOf()

    // The seed's narration runs about 51 s over a short script: the findings
    // are whatever the rule book says of the stored cut, and they name a rule.
    expect(Array.isArray(model.findings)).toBe(true)
    for (const finding of model.findings) {
      expect(typeof finding.rule).toBe('string')
      expect(finding.message.length).toBeGreaterThan(0)
    }
    const words = model.findings.find((finding) => finding.rule === 'words')
    expect(Boolean(words)).toBe(model.words < 110 || model.words > 160)
  })

  it('holds six new stills against the channel setting: over the film cap, within the new one', async () => {
    const row = (await getShort(db, shortId))!
    const plan = PointPlanRecordSchema.parse(row.pointPlan)
    const keys = plan.shots
      .flatMap((shot) =>
        shot.slot && 'src' in shot.slot.payload && shot.slot.payload.src.r2Key
          ? [shot.slot.payload.src.r2Key]
          : [],
      )
      .slice(0, 6)
    expect(keys).toHaveLength(6)
    const template = row.pointFetches!.candidates[0]!
    // A plan made before plans remembered their choice (decision 581) follows the channel's.
    const { pictures: _made, ...unstamped } = plan
    const sixNew = {
      ...row,
      pointPlan: unstamped,
      pointFetches: {
        candidates: keys.map((r2Key) => ({ ...template, r2Key })),
        state: null,
      },
    }
    const tooMany = (pictures?: 'film' | 'new') =>
      pointFindings(sixNew, pictures).some((finding) => finding.rule === 'new-images')

    expect(tooMany()).toBe(true)
    expect(tooMany('film')).toBe(true)
    expect(tooMany('new')).toBe(false)
    expect(
      pointFindings({ ...sixNew, pointPlan: { ...plan, pictures: 'film' } }, 'new').some(
        (finding) => finding.rule === 'new-images',
      ),
    ).toBe(true)
  })

  it("checks a Short against the choice its plan was made with, not the channel's of today", async () => {
    const row = (await getShort(db, shortId))!
    const plan = PointPlanRecordSchema.parse(row.pointPlan)
    const stills = (planOf: typeof plan, setting?: 'film' | 'new' | 'graphics') =>
      pointFindings({ ...row, pointPlan: planOf }, setting).filter(
        (finding) => finding.rule === 'graphics-only',
      ).length

    // Made before the plan remembered: switching the channel to Graphics only warns of nothing.
    const { pictures: _made, ...unstamped } = plan
    expect(stills(unstamped, 'graphics')).toBe(0)
    expect(stills({ ...plan, pictures: 'film' }, 'graphics')).toBe(0)
    // Made in Graphics only: its stills are named, whatever the channel is set to since.
    expect(stills({ ...plan, pictures: 'graphics' }, 'film')).toBeGreaterThan(0)
  })

  it('says why a still stands in for a graphic, and says nothing of any other shot (decision 581)', async () => {
    const row = (await getShort(db, shortId))!
    const plan = PointPlanRecordSchema.parse(row.pointPlan)
    const at = plan.shots.findIndex((shot) => shot.slot?.payload.kind === 'image')
    const shots = plan.shots.map((shot, index) =>
      index === at
        ? {
            ...shot,
            shortDesign: { outcome: 'kept' as const, issue: 'the figure is not cited' },
            graphicBrief: {
              type: 'graphic' as const,
              coversText: 'nine days',
              description: 'The fall',
              intent: 'The fall',
              intentClaimIds: [],
              motion: { kind: 'static' as const },
              transition: 'cut' as const,
            },
          }
        : shot,
    )
    await updateShort(db, shortId, { pointPlan: { ...plan, pictures: 'graphics', shots } })

    const model = await studioOf()

    expect(model.shots[at]!.fellBack).toBe('the figure is not cited')
    expect(model.shots.filter((shot) => shot.fellBack !== undefined)).toHaveLength(1)
  })

  it('shows a pending graphic as a graphic with its words, and a pending still as new with its prompt', async () => {
    const row = (await getShort(db, shortId))!
    const plan = PointPlanRecordSchema.parse(row.pointPlan)
    const shots = plan.shots.map((shot, index) =>
      index === 1
        ? {
            ...shot,
            slot: null,
            pending: {
              kind: 'graphic' as const,
              idea: 'the cash balance against the audited figure',
              claimIds: ['01HQ0000000000000000000C01'],
              fallback: 'a ledger page under a lamp',
            },
          }
        : index === 2
          ? {
              ...shot,
              slot: null,
              pending: {
                kind: 'still' as const,
                prompt: 'an empty auditor desk at night',
                depicts: ['Ricardo'],
                set: 'The audit room',
              },
            }
          : shot,
    )
    await updateShort(db, shortId, { pointPlan: { ...plan, shots } })

    const model = await studioOf()

    expect(model.shots[1]!.type).toBe('graphic')
    expect(model.shots[1]!.narration.length).toBeGreaterThan(0)
    expect(model.shots[2]!.source).toBe('new')
    expect(model.shots[2]!.prompt).toBe('an empty auditor desk at night')
    expect(model.shots[2]!.depicts).toEqual(['Ricardo'])
    expect(model.shots[2]!.set).toBe('The audit room')
    expect(model.shots[1]!.pendingGraphic).toBe(true)
    expect(model.shots[0]!.pendingGraphic).toBeUndefined()
    expect(model.shots[0]!.prompt).toBeUndefined()
  })

  it('keeps the shots of a graphic designed from a long idea (decision 559)', async () => {
    const row = (await getShort(db, shortId))!
    const plan = PointPlanRecordSchema.parse(row.pointPlan)
    const idea = 'Get across that a rival model sits inside the catalogue. '.repeat(10).trim()
    expect(idea.length).toBeGreaterThan(300)
    const shots = plan.shots.map((shot, index) =>
      index === 1
        ? {
            ...shot,
            graphicBrief: {
              type: 'graphic' as const,
              coversText: idea,
              description: idea,
              intent: idea,
              intentClaimIds: ['01HQ0000000000000000000C01'],
              motion: { kind: 'static' as const },
              transition: 'cut' as const,
            },
            shortDesign: { outcome: 'designed' as const },
          }
        : shot,
    )
    await updateShort(db, shortId, { pointPlan: { ...plan, shots } })

    const model = await studioOf()

    expect(model.shots).toHaveLength(plan.shots.length)
    expect(model.planUnreadable).toBeNull()
  })

  it('names the bad field when the stored plan cannot be read, instead of an empty list alone', async () => {
    expect((await studioOf()).planUnreadable).toBeNull()
    const row = (await getShort(db, shortId))!
    const plan = PointPlanRecordSchema.parse(row.pointPlan)
    const shots = plan.shots.map((shot, index) => (index === 1 ? { ...shot, startWord: -1 } : shot))
    await updateShort(db, shortId, { pointPlan: { ...plan, shots } })

    const model = await studioOf()

    expect(model.shots).toEqual([])
    expect(model.planUnreadable).toMatch(/^shots\.1\.startWord: /)
  })

  it('says the Short was written from an earlier script only when a newer one exists', async () => {
    expect((await studioOf()).scriptBehind).toBe(false)

    await db.insert(scripts).values({ projectId: FIXTURE_PROJECT_ID, version: 2 })

    expect((await studioOf()).scriptBehind).toBe(true)
  })

  it('carries the price of one generated still and the work in flight', async () => {
    const idle = await studioOf()
    expect(idle.stillEstimateUsd).toBeGreaterThanOrEqual(0)
    expect(idle.pending).toBeNull()
    expect(idle.failure).toBeNull()

    const row = (await getShort(db, shortId))!
    await updateShort(db, shortId, {
      pointFetches: {
        candidates: row.pointFetches!.candidates,
        state: { state: 'failed', what: 'still', reason: 'the model refused that picture' },
      },
    })
    const failed = await studioOf()
    expect(failed.failure).toBe('the model refused that picture')

    await updateShort(db, shortId, {
      pointFetches: {
        candidates: row.pointFetches!.candidates,
        state: { state: 'fetching', what: 'voice', startedAt: new Date().toISOString() },
      },
    })
    expect((await studioOf()).pending).toBe('voice')
  })

  it("puts the point's type, bridge chapters, findings count and script state on the card", async () => {
    const { shorts: cards } = await shortsModel(db, FIXTURE_PROJECT_ID, { presign })
    const card = cards.find((candidate) => candidate.id === shortId)!

    const studio = await studioOf()
    expect(card.kind).toBe('point')
    expect(card.teaser).toBeNull()
    expect(card.point).toEqual({
      type: expect.any(String),
      bridgeChapterTitles: ['Chapter 2', 'Chapter 3'],
      findings: studio.findings.length,
      scriptBehind: false,
      notes: [],
    })
  })

  it('measures a point card to the end of its whole cut, past a stale segment (decision 500)', async () => {
    // A rewrite that split the script left the stored segment at 0 to 2 of 5
    // paragraphs; the card and the length gate still read the whole narration.
    const row = (await getShort(db, shortId))!
    await updateShort(db, shortId, { segmentRef: { ...row.segmentRef, toParagraph: 2 } })
    const timeline = TimelineSchema.parse(row.sourceTimeline)
    const end = Math.max(...timeline.narration.map((s) => s.startMs + s.durationMs))

    const { shorts: cards } = await shortsModel(db, FIXTURE_PROJECT_ID, { presign })

    // The hold past the last word is part of the runtime.
    expect(cards.find((candidate) => candidate.id === shortId)!.durationMs).toBe(end + 500)
  })

  it('builds the full studio only for the open Short; the card is light', async () => {
    const closed = (await shortsModel(db, FIXTURE_PROJECT_ID, { presign })).shorts
    expect(closed.every((card) => card.studio === null)).toBe(true)
    expect(closed.find((card) => card.id === shortId)!.point).not.toBeNull()

    const open = (await shortsModel(db, FIXTURE_PROJECT_ID, { presign, studioShortId: shortId }))
      .shorts
    const card = open.find((entry) => entry.id === shortId)!
    expect(card.studio?.phases.length).toBe(5)
    expect(card.point).toEqual(closed.find((entry) => entry.id === shortId)!.point)
  })

  it('a point row with an unreadable script degrades its own card, not the screen', async () => {
    await updateShort(db, shortId, { pointScript: { nonsense: true } as never })

    const { shorts: cards } = await shortsModel(db, FIXTURE_PROJECT_ID, {
      presign,
      studioShortId: shortId,
    })

    const card = cards.find((entry) => entry.id === shortId)!
    expect(card.kind).toBe('point')
    expect(card.point).toBeNull()
    expect(card.studio).toBeNull()
    expect(await pointStudioModel(db, shortId, { presign })).toBeNull()
  })
})

describe("the studio slot's hold, by the work in it (decision 476)", () => {
  const started = Date.parse('2026-11-21T10:00:00.000Z')
  const at = (minutes: number) => started + minutes * 60_000
  const fetching = (what: 'plan' | 'voice') =>
    ({ state: 'fetching', what, startedAt: new Date(started).toISOString() }) as const

  it('holds a re-plan for 45 minutes, since it designs the graphics', () => {
    expect(pointWorkCooldownMs('plan')).toBe(45 * 60_000)
    expect(pointWorkPending(fetching('plan'), at(30))).toBe('plan')
    expect(pointWorkPending(fetching('plan'), at(46))).toBeNull()
  })

  it('holds any other work for 10 minutes, as before', () => {
    expect(pointWorkCooldownMs('voice')).toBe(10 * 60_000)
    expect(pointWorkPending(fetching('voice'), at(9))).toBe('voice')
    expect(pointWorkPending(fetching('voice'), at(11))).toBeNull()
  })

  it("holds one graphic's redesign as long as a re-plan, since it waits on the same designer (decision 546)", () => {
    expect(pointWorkCooldownMs('graphic')).toBe(45 * 60_000)
  })

  it('gives the claim its limits', () => {
    expect(pointWorkStaleBefore(at(60))).toEqual({
      default: new Date(at(50)),
      plan: new Date(at(15)),
      graphic: new Date(at(15)),
    })
  })
})
