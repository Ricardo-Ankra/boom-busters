// @vitest-environment node

import {
  chapters,
  claimPointWork,
  claimRefs,
  createCase,
  createChannel,
  createProjectFromCase,
  FIXTURE_PROJECT_ID,
  insertShort,
  getShort,
  insertRender,
  notices,
  renders,
  requireTestDatabase,
  scripts,
  scriptableClaims,
  seed,
  setProjectStage,
  settlePointWork,
  shorts,
  talkingPointSets,
  timelines,
  updateShort,
  updateWorkspace,
} from '@boom-busters/db'
import { truncateLedger } from '@boom-busters/cost'
import { mockPointScript } from '@boom-busters/providers'
import {
  DEFAULT_SETTINGS,
  defaultFormat,
  EMPTY_BIBLE,
  PAINTED_NO_STOCK_REFUSAL,
  PointFetchesRecordSchema,
  PointPlanRecordSchema,
  PointScriptRecordSchema,
  PointVoiceRecordSchema,
  TimelineSchema,
} from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { CHAPTER_IDS, seedPointShort, voiceFor } from '@/lib/point-studio.fixture'
import {
  assemblePoint,
  createPointUpload,
  fetchPointShotOptions,
  finalisePointUpload,
  generatePointStill,
  rebuildPointFromScript,
  redesignPointGraphic,
  replanPoint,
  revoicePoint,
  rewritePointScript,
  savePointScript,
  savePointShot,
  tightenPointScript,
} from './point-studio-actions'

/**
 * The point Short studio's actions against the test database, in
 * mock-provider mode, with only the seams a server action cannot bring to a
 * unit test (session, cache revalidation, the Inngest client) replaced. Each
 * action's refusals are the point: a bad script, a render mid-flight, a
 * rebuild when the Short is not behind, a second press while work is pending.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const storage = vi.hoisted(() => ({
  configured: vi.fn(() => false),
  presignPut: vi.fn(async (key: string) => `https://r2.example/put/${key}`),
  headObject: vi.fn(async (): Promise<{ size: number } | null> => ({ size: 1024 })),
  deleteObject: vi.fn(),
}))
vi.mock('@/lib/storage', () => ({
  R2_PREFIX: 'boom-busters',
  storageConfigured: () => storage.configured(),
  presignPut: storage.presignPut,
  headObject: storage.headObject,
  deleteObject: storage.deleteObject,
  putObject: vi.fn(),
  stillKey: vi.fn(),
  stockKey: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))
const send = vi.hoisted(() => vi.fn())
vi.mock('@/inngest/client', () => ({ inngest: { send } }))
const ingest = vi.hoisted(() => vi.fn())
vi.mock('@/lib/stock-ingest', () => ({ ingestCandidateBytes: ingest }))

// Only the rewrite reaches it, and only when a test turns mock providers off.
const model = vi.hoisted(() => vi.fn())
vi.mock('@/lib/answer-call', () => ({ completeForProject: () => model }))

const describeDb = requireTestDatabase() ? describe : describe.skip

function sent(): { name: string; data: Record<string, unknown> }[] {
  return send.mock.calls
    .flatMap((call) => (Array.isArray(call[0]) ? call[0] : [call[0]]))
    .map(({ name, data }) => ({ name, data }))
}

describeDb('point studio actions', () => {
  let shortId: string
  let pointId: string

  async function stored() {
    return (await getShort(db, shortId))!
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    storage.configured.mockReturnValue(false)
    storage.headObject.mockResolvedValue({ size: 1024 })
    vi.stubEnv('MOCK_PROVIDERS', '1')
    send.mockResolvedValue(undefined)
    await seed(db)
    await truncateLedger(db)
    await db.delete(notices)
    await db.delete(renders)
    await db.delete(shorts)
    await db.delete(timelines)
    await db.delete(talkingPointSets)
    await db.delete(chapters)
    await db.delete(scripts)
    await updateWorkspace(db, { budgets: { monthlyCeilingUsd: 100, approvedOverage: null } })
    const seeded = await seedPointShort()
    shortId = seeded.shortId
    pointId = seeded.point.id
  }, 120_000)

  describe('savePointScript', () => {
    const editable = async () => {
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      return script.paragraphs.map(({ phase, text, chapterIndex }) => ({
        phase,
        text,
        chapterIndex,
      }))
    }

    it('stores an edit, keeps the script version, and drops a stale render', async () => {
      const paragraphs = await editable()
      paragraphs[1] = { ...paragraphs[1]!, text: 'The auditors never tested the cash at all.' }
      const render = await insertRender(db, {
        projectId: FIXTURE_PROJECT_ID,
        timelineVersion: 1,
        kind: 'short',
        shortId,
      })
      await updateShort(db, shortId, { renderId: render.id })

      expect(await savePointScript(shortId, paragraphs)).toEqual({ ok: true })

      const row = await stored()
      const script = PointScriptRecordSchema.parse(row.pointScript)
      expect(script.paragraphs[1]!.text).toBe('The auditors never tested the cash at all.')
      // The long form's version it was written from: an edit does not move it.
      expect(script.scriptVersion).toBe(1)
      expect(script.pointId).toBe(pointId)
      expect(row.renderId).toBeNull()
      // Saving never re-voices or re-plans.
      expect(send).not.toHaveBeenCalled()
    })

    it('refuses a draft once the scripts have been approved', async () => {
      const paragraphs = await editable()
      paragraphs[1] = { ...paragraphs[1]!, text: 'The auditors never tested the cash at all.' }
      // A Short still being built has no compiled master yet.
      await updateShort(db, shortId, { sourceTimeline: null })
      const before = await stored()

      for (const shortsPhase of ['review', 'points'] as const) {
        await setProjectStage(db, FIXTURE_PROJECT_ID, {
          stage: 'shorts',
          stageStatus: 'awaiting_review',
          shortsPhase,
        })
        expect(await savePointScript(shortId, paragraphs)).toEqual({
          ok: false,
          error: 'This script was already approved. Edit it in the studio once the Short is built.',
        })
      }
      expect((await stored()).pointScript).toEqual(before.pointScript)

      await setProjectStage(db, FIXTURE_PROJECT_ID, {
        stage: 'shorts',
        stageStatus: 'running',
        shortsPhase: 'scripts',
      })
      expect(await savePointScript(shortId, paragraphs)).toEqual({ ok: true })
    })

    it('refuses phases out of order, naming the order', async () => {
      const paragraphs = await editable()
      const swapped = [paragraphs[1]!, paragraphs[0]!, ...paragraphs.slice(2)]

      const result = await savePointScript(shortId, swapped)

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/hook, stakes, delivery, resolution, bridge/)
      expect(PointScriptRecordSchema.parse((await stored()).pointScript).paragraphs[0]!.phase).toBe(
        'hook',
      )
    })

    it('refuses a script that is missing a phase', async () => {
      const paragraphs = (await editable()).filter((paragraph) => paragraph.phase !== 'stakes')

      const result = await savePointScript(shortId, [
        ...paragraphs,
        { ...paragraphs[0]!, phase: 'bridge' },
      ])

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/stakes/)
    })

    it('refuses a paragraph that is too short, and a chapter past the last', async () => {
      const paragraphs = await editable()
      expect(
        (
          await savePointScript(shortId, [
            { ...paragraphs[0]!, text: 'Too short' },
            ...paragraphs.slice(1),
          ])
        ).ok,
      ).toBe(false)

      const past = await savePointScript(shortId, [
        { ...paragraphs[0]!, chapterIndex: 9 },
        ...paragraphs.slice(1),
      ])
      expect(past.ok).toBe(false)
      expect(past.error).toMatch(/chapter/)
    })

    it('refuses while a re-voice is running', async () => {
      await revoicePoint(shortId)

      const result = await savePointScript(shortId, await editable())

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/already running/)
    })
  })

  describe('rewritePointScript (decision 478)', () => {
    const storedParagraphs = async () =>
      PointScriptRecordSchema.parse((await stored()).pointScript).paragraphs

    it('proposes one paragraph rewritten and stores nothing', async () => {
      const before = await storedParagraphs()

      const result = await rewritePointScript(shortId, 'open on the number', 0)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.paragraphs[0]!.text).toBe(`MOCK REWRITE: ${before[0]!.text}`.slice(0, 400))
      expect(result.paragraphs.slice(1)).toEqual(
        before.slice(1).map(({ phase, text, chapterIndex }) => ({ phase, text, chapterIndex })),
      )
      expect(await storedParagraphs()).toEqual(before)
      expect(send).not.toHaveBeenCalled()
    })

    it('proposes the whole script, which the studio saves on accept', async () => {
      const result = await rewritePointScript(shortId, '', null)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(
        result.paragraphs.every((paragraph) => paragraph.text.startsWith('MOCK REWRITE')),
      ).toBe(true)
      expect(await savePointScript(shortId, result.paragraphs)).toEqual({ ok: true })
      expect((await storedParagraphs())[2]!.text).toBe(result.paragraphs[2]!.text)
    })

    it('refuses a paragraph that is not there, a long note, and a point no longer approved', async () => {
      expect(await rewritePointScript(shortId, '', 99)).toMatchObject({ ok: false })
      expect(await rewritePointScript(shortId, 'x'.repeat(501), null)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/500 characters/),
      })
      await db.delete(talkingPointSets)
      expect(await rewritePointScript(shortId, '', null)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/no longer approved/),
      })
    })
  })

  describe('tightenPointScript (decision 500)', () => {
    it('proposes the whole script rewritten and stores nothing', async () => {
      const before = PointScriptRecordSchema.parse((await stored()).pointScript).paragraphs

      const result = await tightenPointScript(shortId)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.paragraphs).toHaveLength(before.length)
      expect(
        result.paragraphs.every((paragraph) => paragraph.text.startsWith('MOCK REWRITE')),
      ).toBe(true)
      expect(PointScriptRecordSchema.parse((await stored()).pointScript).paragraphs).toEqual(before)
      expect(send).not.toHaveBeenCalled()
    })

    it('refuses a Short with no stored script', async () => {
      await updateShort(db, shortId, { pointScript: null })
      expect(await tightenPointScript(shortId)).toEqual({
        ok: false,
        error: 'This Short has no stored script to tighten.',
      })
    })
  })

  describe('a study Short', () => {
    /** The seeded Short, stored as written under the study rules. */
    async function asStudy() {
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      await updateShort(db, shortId, { pointScript: { ...script, format: 'study' } })
    }

    /** The first chapter cites one of the project's claims; the chapters take the link with them. */
    async function citeClaim() {
      const [claim] = (await scriptableClaims(db, FIXTURE_PROJECT_ID)).filter(
        (row) => row.confidence !== 'unverified',
      )
      await db
        .insert(claimRefs)
        .values({ chapterId: CHAPTER_IDS[0]!, claimId: claim!.id, sentenceHash: 'cited' })
      return claim!
    }

    /** What the model is asked, answered with a study script whose opening is `opening`. */
    function answering(opening?: string) {
      vi.stubEnv('MOCK_PROVIDERS', '')
      const script = mockPointScript({
        title: 'T',
        sourceChapters: [0],
        format: 'study',
      } as Parameters<typeof mockPointScript>[0])
      const paragraphs = script.paragraphs.map((p) =>
        p.phase === 'hook' && opening ? { ...p, text: opening } : p,
      )
      model.mockResolvedValue({ text: JSON.stringify({ ...script, paragraphs }) })
    }

    const asked = () =>
      model.mock.calls[0]![0] as { system: unknown; messages: { content: string }[] }

    it('is rewritten on the study rules, with the claims behind its chapters', async () => {
      await asStudy()
      const claim = await citeClaim()
      answering()

      expect(await rewritePointScript(shortId, '', null)).toMatchObject({ ok: true })

      expect(JSON.stringify(asked().system)).toContain('The Short you are writing')
      expect(asked().messages[0]!.content).toContain('## Claims behind these chapters')
      expect(asked().messages[0]!.content).toContain(claim.text)
      expect(asked().messages[1]!.content).toContain('the chapters and the claims')
    })

    it('is held to the study opening rules when the model rewrites it', async () => {
      await asStudy()
      answering('Their scores matched.')

      expect(await rewritePointScript(shortId, '', null)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/scores/),
      })
    })

    it("is tightened to a study's length", async () => {
      await asStudy()
      answering()

      await tightenPointScript(shortId)

      expect(asked().messages[1]!.content).toContain('135 to 160 words')
    })

    it('leaves a Short with no format asked as before', async () => {
      await citeClaim()
      answering()

      await tightenPointScript(shortId)

      expect(JSON.stringify(asked().system)).not.toContain('The Short you are writing')
      expect(asked().messages[0]!.content).not.toContain('## Claims behind these chapters')
      expect(asked().messages[1]!.content).not.toContain('135 to 160 words')
    })

    it.each([
      ['marks a formatted script as edited', true],
      ['adds no field to a script with no format', false],
    ])("takes the owner's own wording and %s", async (_name, formatted) => {
      if (formatted) await asStudy()
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      const paragraphs = script.paragraphs.map(({ phase, text, chapterIndex }) => ({
        phase,
        text: phase === 'hook' ? 'Their scores matched.' : text,
        chapterIndex,
      }))

      expect(await savePointScript(shortId, paragraphs)).toEqual({ ok: true })

      const saved = PointScriptRecordSchema.parse((await stored()).pointScript)
      expect(saved.coldRead).toEqual(formatted ? { state: 'edited', open: [] } : undefined)
      expect(saved.format).toBe(formatted ? 'study' : undefined)
    })

    it('renders at about 58 s without Render anyway', async () => {
      await asStudy()
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      await updateShort(db, shortId, {
        pointVoice: voiceFor(script.paragraphs, script.scriptVersion, 10_900),
        sourceTimeline: null,
      })

      expect(await assemblePoint(shortId)).toEqual({ ok: true })
    })
  })

  describe('revoicePoint and replanPoint', () => {
    it('re-voice sends one voice request and refuses a second while it is pending', async () => {
      expect(await revoicePoint(shortId)).toEqual({ ok: true })
      const second = await revoicePoint(shortId)

      expect(second.ok).toBe(false)
      expect(second.error).toMatch(/re-voice is already running/)
      expect(sent()).toHaveLength(1)
      expect(sent()[0]).toMatchObject({
        name: 'shorts/point.studio.requested',
        data: { projectId: FIXTURE_PROJECT_ID, shortId, op: 'voice', note: null },
      })
    })

    it('two presses together send once', async () => {
      const results = await Promise.all([revoicePoint(shortId), revoicePoint(shortId)])

      expect(results.filter((result) => result.ok)).toHaveLength(1)
      expect(sent()).toHaveLength(1)
    })

    it('re-plan sends the note, and a blank note as null', async () => {
      expect(await replanPoint(shortId, '  fewer headlines, more footage  ')).toEqual({ ok: true })
      expect(sent()[0]).toMatchObject({
        data: { op: 'plan', note: 'fewer headlines, more footage' },
      })

      await updateShort(db, shortId, {
        pointFetches: { candidates: [], state: null },
      })
      expect(await replanPoint(shortId, '   ')).toEqual({ ok: true })
      expect(sent()[1]).toMatchObject({ data: { op: 'plan', note: null } })
    })

    it('re-plan refuses a voice that is not the script, and a note that is too long', async () => {
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      await updateShort(db, shortId, {
        pointScript: {
          ...script,
          paragraphs: script.paragraphs.map((paragraph, index) =>
            index === 0 ? { ...paragraph, text: `${paragraph.text} Edited since.` } : paragraph,
          ),
        },
      })

      const result = await replanPoint(shortId, '')
      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/Re-voice first/)

      expect((await replanPoint(shortId, 'x'.repeat(501))).ok).toBe(false)
      expect(send).not.toHaveBeenCalled()
    })

    it('gives the slot back when Inngest cannot be reached', async () => {
      send.mockRejectedValueOnce(new Error('down'))

      const failed = await revoicePoint(shortId)
      expect(failed.ok).toBe(false)
      expect(failed.error).toMatch(/Inngest/)

      expect(await revoicePoint(shortId)).toEqual({ ok: true })
    })
  })

  describe('redesignPointGraphic (decision 546)', () => {
    /** Shot 1 plays a designed graphic. */
    async function withGraphic(): Promise<void> {
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      await updateShort(db, shortId, {
        pointPlan: {
          ...plan,
          shots: plan.shots.map((shot, at) =>
            at === 1
              ? {
                  ...shot,
                  pending: null,
                  slot: {
                    type: 'graphic',
                    startMs: 578_340,
                    durationMs: 4000,
                    transition: 'cut',
                    motion: { kind: 'static' },
                    payload: {
                      kind: 'graphic-code',
                      version: 1,
                      compiled: 'code',
                      title: 'Margin call',
                      words: [],
                      durationMs: 4000,
                      logos: {},
                      claimIds: [],
                    },
                  },
                }
              : shot,
          ),
        },
      })
    }

    it('sends the shot and the note, claims the slot, and refuses a second press', async () => {
      await withGraphic()
      expect(await redesignPointGraphic(shortId, 1, '  show 21,000 whole  ')).toEqual({ ok: true })
      expect(sent()).toEqual([
        {
          name: 'shorts/point.studio.requested',
          data: {
            projectId: FIXTURE_PROJECT_ID,
            shortId,
            op: 'graphic',
            note: 'show 21,000 whole',
            shotIndex: 1,
          },
        },
      ])
      const second = await redesignPointGraphic(shortId, 1, '')
      expect(second.error).toMatch(/graphic redesign is already running/)
      expect(sent()).toHaveLength(1)
    })

    it('sends a blank note as null', async () => {
      await withGraphic()
      expect(await redesignPointGraphic(shortId, 1, '   ')).toEqual({ ok: true })
      expect(sent()[0]).toMatchObject({ data: { op: 'graphic', note: null, shotIndex: 1 } })
    })

    /** Shot 1 is a still standing in for a graphic that could not be made (decision 581). */
    async function withFallback(): Promise<void> {
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      const still = plan.shots.find((shot) => shot.slot?.payload.kind === 'image')!.slot
      await updateShort(db, shortId, {
        pointPlan: PointPlanRecordSchema.parse({
          ...plan,
          pictures: 'graphics',
          shots: plan.shots.map((shot, at) =>
            at === 1
              ? {
                  ...shot,
                  pending: null,
                  slot: still,
                  shortDesign: { outcome: 'kept', issue: 'the figure is not cited' },
                  graphicBrief: {
                    type: 'graphic',
                    coversText: 'nine days',
                    description: 'The fall',
                    intent: 'The fall',
                    intentClaimIds: [],
                    motion: { kind: 'static' },
                    transition: 'cut',
                  },
                }
              : shot,
          ),
        }),
      })
    }

    it('takes a still standing in for a graphic, until the owner swaps it', async () => {
      await withFallback()
      expect(await savePointShot(shortId, 1, { ref: 0 }, 'centre', 'static')).toEqual({ ok: true })
      expect(await redesignPointGraphic(shortId, 1, '')).toEqual({
        ok: false,
        error: 'Only a designed graphic can be redesigned.',
      })
      await withFallback()
      expect(await redesignPointGraphic(shortId, 1, '')).toEqual({ ok: true })
      expect(sent()[0]).toMatchObject({ data: { op: 'graphic', shotIndex: 1 } })
    })

    it('refuses a shot that is no designed graphic, one out of the plan, and a long note', async () => {
      await withGraphic()
      expect(await redesignPointGraphic(shortId, 0, '')).toEqual({
        ok: false,
        error: 'Only a designed graphic can be redesigned.',
      })
      expect((await redesignPointGraphic(shortId, 99, '')).error).toMatch(/no longer in the plan/)
      expect((await redesignPointGraphic(shortId, 1, 'x'.repeat(501))).ok).toBe(false)
      expect(send).not.toHaveBeenCalled()
    })
  })

  describe('savePointShot', () => {
    it("swaps a shot for one of the long form's slots, with its crop and motion", async () => {
      const result = await savePointShot(shortId, 1, { ref: 3 }, 'right', 'kenburns-out')

      expect(result).toEqual({ ok: true })
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(plan.shots[1]).toMatchObject({ crop: 'right', motion: 'kenburns-out', pending: null })
      expect(plan.shots[1]!.slot?.payload).toMatchObject({
        kind: 'image',
        src: { r2Key: 'boom-busters/stills/3.png' },
      })
    })

    it("drops the Short's design record and cues with a new picture, and keeps them on a crop change (decision 476)", async () => {
      const marked = PointPlanRecordSchema.parse((await stored()).pointPlan)
      marked.shots = marked.shots.map((shot, index) =>
        index <= 1
          ? { ...shot, shortDesign: { outcome: 'designed' as const }, cueEndWord: 9 }
          : shot,
      )
      await updateShort(db, shortId, { pointPlan: marked })

      expect(await savePointShot(shortId, 1, { ref: 3 }, 'right', 'kenburns-out')).toEqual({
        ok: true,
      })
      expect(await savePointShot(shortId, 0, null, 'left', 'punch')).toEqual({ ok: true })

      const after = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(after.shots[1]!.shortDesign).toBeUndefined()
      expect(after.shots[1]!.cueEndWord).toBeUndefined()
      expect(after.shots[0]).toMatchObject({ shortDesign: { outcome: 'designed' }, cueEndWord: 9 })
    })

    it('drops the brief of a graphic made for the Short when a library picture replaces it', async () => {
      const marked = PointPlanRecordSchema.parse((await stored()).pointPlan)
      const brief = {
        type: 'graphic' as const,
        intent: 'The fall',
        coversText: 'the fall',
        description: 'The fall',
        motion: { kind: 'static' as const },
        transition: 'cut' as const,
      }
      marked.shots = marked.shots.map((shot, index) =>
        index <= 1 ? { ...shot, graphicBrief: brief } : shot,
      )
      await updateShort(db, shortId, { pointPlan: marked })

      expect(await savePointShot(shortId, 1, { ref: 3 }, 'right', 'kenburns-out')).toEqual({
        ok: true,
      })
      expect(await savePointShot(shortId, 0, null, 'left', 'punch')).toEqual({ ok: true })

      const after = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(after.shots[1]!.graphicBrief).toBeUndefined()
      // A crop change keeps the graphic and its brief.
      expect(after.shots[0]!.graphicBrief).toEqual(brief)
    })

    it('keeps the picture and changes only crop and motion when no choice is given', async () => {
      const before = PointPlanRecordSchema.parse((await stored()).pointPlan)

      expect(await savePointShot(shortId, 0, null, 'left', 'punch')).toEqual({ ok: true })

      const after = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(after.shots[0]).toMatchObject({ crop: 'left', motion: 'punch' })
      expect(after.shots[0]!.slot).toEqual(before.shots[0]!.slot)
    })

    it('picks a fetched option as the slot it becomes', async () => {
      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches)
      const candidate = pool.candidates[0]!

      const result = await savePointShot(
        shortId,
        2,
        { candidateId: candidate.id },
        'centre',
        'static',
      )

      expect(result).toEqual({ ok: true })
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(plan.shots[2]!.slot?.payload.kind).toMatch(/image|video/)
    })

    describe('when the picture has to be downloaded first', () => {
      const pick = () => savePointShot(shortId, 2, { candidateId: 'far' }, 'centre', 'static')

      beforeEach(async () => {
        // Live mode: a stock option without bytes in R2 goes through the ingest.
        vi.stubEnv('MOCK_PROVIDERS', '')
        const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches)
        const far = { ...pool.candidates[0]!, id: 'far' }
        delete (far as { r2Key?: string }).r2Key
        await updateShort(db, shortId, {
          pointFetches: { ...pool, candidates: [...pool.candidates, far] },
        })
        ingest.mockImplementation(async (candidate: Record<string, unknown>) => ({
          ok: true,
          candidate: { ...candidate, r2Key: 'stored/far.jpg' },
        }))
      })

      it('holds the ingest claim while downloading and gives back only that claim', async () => {
        let during: unknown
        ingest.mockImplementationOnce(async (candidate: Record<string, unknown>) => {
          during = PointFetchesRecordSchema.parse((await stored()).pointFetches).state
          return { ok: true, candidate: { ...candidate, r2Key: 'stored/far.jpg' } }
        })

        expect(await pick()).toEqual({ ok: true })

        expect(during).toMatchObject({ state: 'fetching', what: 'ingest' })
        const after = PointFetchesRecordSchema.parse((await stored()).pointFetches)
        expect(after.state).toBeNull()
        expect(after.candidates.find((entry) => entry.id === 'far')?.r2Key).toBe('stored/far.jpg')
      })

      it('leaves another action’s claim and a picture added meanwhile alone', async () => {
        ingest.mockImplementationOnce(async (candidate: Record<string, unknown>) => {
          // A stale ingest claim was reclaimed by a re-plan, and a still landed.
          const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches)
          await updateShort(db, shortId, {
            pointFetches: {
              ...pool,
              candidates: [...pool.candidates, { ...pool.candidates[0]!, id: 'bought' }],
            },
          })
          await settlePointWork(db, shortId, {
            state: 'fetching',
            what: 'plan',
            startedAt: new Date().toISOString(),
          })
          return { ok: true, candidate: { ...candidate, r2Key: 'stored/far.jpg' } }
        })

        expect(await pick()).toEqual({ ok: true })

        const after = PointFetchesRecordSchema.parse((await stored()).pointFetches)
        expect(after.state).toMatchObject({ state: 'fetching', what: 'plan' })
        expect(after.candidates.map((entry) => entry.id)).toContain('bought')
        expect(after.candidates.find((entry) => entry.id === 'far')?.r2Key).toBe('stored/far.jpg')
      })

      it('refuses in words when the plan changed during the download', async () => {
        const planBefore = (await stored()).pointPlan
        ingest.mockImplementationOnce(async (candidate: Record<string, unknown>) => {
          const plan = PointPlanRecordSchema.parse(planBefore)
          await updateShort(db, shortId, {
            pointPlan: { ...plan, shots: plan.shots.map((shot) => ({ ...shot, crop: 'left' })) },
          })
          return { ok: true, candidate: { ...candidate, r2Key: 'stored/far.jpg' } }
        })

        const result = await pick()

        expect(result.ok).toBe(false)
        expect(result.error).toMatch(/changed while you were choosing/)
        const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
        expect(plan.shots.every((shot) => shot.crop === 'left')).toBe(true)
        expect(plan.shots[2]!.slot).toEqual(PointPlanRecordSchema.parse(planBefore).shots[2]!.slot)
      })

      it('refuses without downloading when another action holds the slot', async () => {
        expect(await claimPointWork(db, shortId, 'plan', new Date(0))).toBe(true)

        const result = await pick()

        expect(result.ok).toBe(false)
        expect(ingest).not.toHaveBeenCalled()
        expect(PointFetchesRecordSchema.parse((await stored()).pointFetches).state).toMatchObject({
          what: 'plan',
        })
      })
    })

    it('refuses an unknown shot, library slot or fetched option', async () => {
      expect((await savePointShot(shortId, 99, { ref: 0 }, 'centre', 'static')).error).toBe(
        'Unknown shot.',
      )
      expect((await savePointShot(shortId, 0, { ref: 99 }, 'centre', 'static')).error).toMatch(
        /long form/,
      )
      expect(
        (await savePointShot(shortId, 0, { candidateId: 'nope' }, 'centre', 'static')).error,
      ).toMatch(/pool/)
    })
  })

  describe('the fetch actions', () => {
    it('a stock search fills the pool and gives the slot back', async () => {
      const result = await fetchPointShotOptions(shortId, 0, 'ledger pages')

      expect(result).toEqual({ ok: true })
      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches)
      expect(pool.state).toBeNull()
      expect(pool.candidates.length).toBeGreaterThan(0)
    })

    it('refuses a stock search on a painted project and fetches nothing', async () => {
      // A point Short in its own painted project: the shared fixture is never changed.
      const channel = await createChannel(db, {
        name: 'Painted points',
        handle: null,
        slug: `pp-${Math.random().toString(36).slice(2, 8)}`,
        settings: DEFAULT_SETTINGS,
        bible: {
          ...EMPTY_BIBLE,
          language: 'en',
          medium: 'painting',
          formats: [defaultFormat('Main')],
        },
      })
      const kase = await createCase(db, {
        title: 'Painted point',
        category: 'collapse',
        channelId: channel.id,
      })
      const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Painted point' })
      const source = await stored()
      const painted = await insertShort(db, {
        projectId: project.id,
        title: source.title,
        segmentRef: source.segmentRef,
        kind: 'point',
        pointId: source.pointId!,
        pointScript: PointScriptRecordSchema.parse(source.pointScript),
        pointVoice: PointVoiceRecordSchema.parse(source.pointVoice),
        pointPlan: PointPlanRecordSchema.parse(source.pointPlan),
        pointFetches: { candidates: [], state: null },
      })

      expect(await fetchPointShotOptions(painted.id, 0, 'ledger pages')).toEqual({
        ok: false,
        error: PAINTED_NO_STOCK_REFUSAL,
      })
      const pool = PointFetchesRecordSchema.parse((await getShort(db, painted.id))!.pointFetches)
      expect(pool.candidates).toEqual([])
      // The slot was never claimed, so nothing is left fetching.
      expect(pool.state).toBeNull()
    })

    it('a generated still adds to the pool and keeps what was bought', async () => {
      const before = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates

      expect(await generatePointStill(shortId, 0, 'A cracked ledger on a desk')).toEqual({
        ok: true,
      })

      const after = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates
      expect(after.length).toBeGreaterThan(before.length)
      expect(after.slice(0, before.length).map((entry) => entry.id)).toEqual(
        before.map((entry) => entry.id),
      )
    })

    it('refuses a bad query, a bad prompt and an unknown shot', async () => {
      expect((await fetchPointShotOptions(shortId, 0, 'a')).ok).toBe(false)
      expect((await generatePointStill(shortId, 0, 'no')).ok).toBe(false)
      expect((await fetchPointShotOptions(shortId, 99, 'ledger pages')).error).toBe('Unknown shot.')
    })

    it('refuses a second request while one is fresh, and allows one after the cooldown', async () => {
      const candidates = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates
      await updateShort(db, shortId, {
        pointFetches: {
          candidates,
          state: { state: 'fetching', what: 'still', startedAt: new Date().toISOString() },
        },
      })

      const refused = await generatePointStill(shortId, 0, 'A cracked ledger on a desk')
      expect(refused.ok).toBe(false)
      expect(refused.error).toMatch(/still is already running/)

      await updateShort(db, shortId, {
        pointFetches: {
          candidates,
          state: {
            state: 'fetching',
            what: 'still',
            startedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
          },
        },
      })
      expect(await generatePointStill(shortId, 0, 'A cracked ledger on a desk')).toEqual({
        ok: true,
      })
    })
  })

  describe('uploading a picture for a shot (decision 560)', () => {
    const HASH = 'ab'.repeat(32)
    const KEY = `boom-busters/uploads/${FIXTURE_PROJECT_ID}/${HASH}.png`
    const file = { fileType: 'image/png', fileName: 'ledger.png', contentHash: HASH }

    beforeEach(() => {
      storage.configured.mockReturnValue(true)
    })

    it('presigns the long form’s upload key for the file', async () => {
      const result = await createPointUpload(shortId, 1, {
        fileType: 'image/png',
        fileSize: 2048,
        contentHash: HASH,
      })

      expect(result).toEqual({ ok: true, url: `https://r2.example/put/${KEY}` })
      expect(storage.presignPut).toHaveBeenCalledWith(KEY, 'image/png')
    })

    it('puts the stored picture in the shot and the pool, keeping crop and motion', async () => {
      const marked = PointPlanRecordSchema.parse((await stored()).pointPlan)
      marked.shots = marked.shots.map((shot, index) =>
        index === 1
          ? { ...shot, crop: 'left' as const, motion: 'punch' as const, cueEndWord: 4 }
          : shot,
      )
      await updateShort(db, shortId, { pointPlan: marked })
      const poolBefore = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates

      const result = await finalisePointUpload(shortId, 1, { ...file, width: 1080, height: 1920 })

      expect(result).toEqual({ ok: true })
      expect(storage.headObject).toHaveBeenCalledWith(KEY)
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(plan.shots[1]).toMatchObject({ crop: 'left', motion: 'punch', pending: null })
      // A new picture is not the one the cues were worked out for (decision 476).
      expect(plan.shots[1]!.cueEndWord).toBeUndefined()
      expect(plan.shots[1]!.slot).toMatchObject({
        type: 'upload',
        payload: { kind: 'image', src: { r2Key: KEY }, width: 1080, height: 1920 },
      })
      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates
      expect(pool.slice(0, poolBefore.length)).toEqual(poolBefore)
      expect(pool.at(-1)).toMatchObject({
        id: `upload-${HASH.slice(0, 12)}`,
        provider: 'upload',
        r2Key: KEY,
        licence: 'Uploaded by owner',
        summary: 'ledger.png',
      })
    })

    it('uploading the same file twice keeps one pool entry', async () => {
      expect(await finalisePointUpload(shortId, 0, file)).toEqual({ ok: true })
      expect(await finalisePointUpload(shortId, 1, file)).toEqual({ ok: true })

      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates
      expect(pool.filter((entry) => entry.provider === 'upload')).toHaveLength(1)
    })

    it('gives a Short with no pool yet one holding the upload', async () => {
      await updateShort(db, shortId, { pointFetches: null })

      expect(await finalisePointUpload(shortId, 0, file)).toEqual({ ok: true })

      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches)
      expect(pool.state).toBeNull()
      expect(pool.candidates.map((entry) => entry.provider)).toEqual(['upload'])
    })

    it('keeps the upload when a stock search replaces the free results', async () => {
      expect(await finalisePointUpload(shortId, 0, file)).toEqual({ ok: true })

      expect(await fetchPointShotOptions(shortId, 0, 'ledger pages')).toEqual({ ok: true })

      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates
      expect(pool.some((entry) => entry.provider === 'upload')).toBe(true)
    })

    it('refuses a file that never arrived, and deletes one over the limit', async () => {
      storage.headObject.mockResolvedValueOnce(null)
      expect((await finalisePointUpload(shortId, 0, file)).error).toMatch(/never arrived/)

      storage.headObject.mockResolvedValueOnce({ size: 9 * 1024 * 1024 })
      expect((await finalisePointUpload(shortId, 0, file)).error).toMatch(/8 MB/)
      expect(storage.deleteObject).toHaveBeenCalledWith(KEY)
    })

    it('refuses without storage, a type that is no picture, a big file, a bad hash and an unknown shot', async () => {
      const ask = (over: Partial<{ fileType: string; fileSize: number; contentHash: string }>) =>
        createPointUpload(shortId, 0, {
          fileType: 'image/png',
          fileSize: 2048,
          contentHash: HASH,
          ...over,
        })
      expect((await ask({ fileType: 'video/mp4' })).error).toMatch(/PNG, JPEG or WebP/)
      expect((await ask({ fileSize: 9 * 1024 * 1024 })).error).toMatch(/8 MB/)
      expect((await ask({ fileSize: 0 })).error).toMatch(/empty/)
      expect((await ask({ contentHash: 'nope' })).error).toMatch(/fingerprinted/)
      expect(
        (
          await createPointUpload(shortId, 99, {
            fileType: 'image/png',
            fileSize: 1,
            contentHash: HASH,
          })
        ).error,
      ).toBe('Unknown shot.')
      storage.configured.mockReturnValue(false)
      expect((await ask({})).error).toMatch(/R2/)
      expect(storage.presignPut).not.toHaveBeenCalled()
    })

    it('refuses while other work holds the Short, and when the plan moved on', async () => {
      expect(await claimPointWork(db, shortId, 'plan', new Date(0))).toBe(true)
      expect((await finalisePointUpload(shortId, 0, file)).error).toMatch(/already running/)
      await settlePointWork(db, shortId, null)

      // A re-plan lands between the read and the write.
      storage.headObject.mockImplementationOnce(async () => {
        const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
        await updateShort(db, shortId, {
          pointPlan: { ...plan, shots: plan.shots.map((shot) => ({ ...shot, crop: 'right' })) },
        })
        return { size: 1024 }
      })
      expect((await finalisePointUpload(shortId, 0, file)).error).toMatch(/changed while/)
      const pool = PointFetchesRecordSchema.parse((await stored()).pointFetches).candidates
      expect(pool.some((entry) => entry.provider === 'upload')).toBe(false)
    })
  })

  describe('assemblePoint', () => {
    it('compiles the stored cut, nulls the render pointer and asks for one render', async () => {
      const render = await insertRender(db, {
        projectId: FIXTURE_PROJECT_ID,
        timelineVersion: 1,
        kind: 'short',
        shortId,
      })
      await updateShort(db, shortId, { renderId: render.id, sourceTimeline: null })
      // Settled, so it may be rebuilt.
      await db.update(renders).set({ status: 'done' })

      expect(await assemblePoint(shortId)).toEqual({ ok: true })

      const row = await stored()
      expect(TimelineSchema.safeParse(row.sourceTimeline).success).toBe(true)
      expect(row.renderId).toBeNull()
      // The claim is held until the render runner records the render.
      expect(PointFetchesRecordSchema.parse(row.pointFetches).state).toMatchObject({
        state: 'fetching',
        what: 'assemble',
      })
      expect(sent()).toEqual([
        {
          name: 'shorts/render.requested',
          data: { projectId: FIXTURE_PROJECT_ID, shortId },
        },
      ])
    })

    it('keeps a cut over 55 s but renders it only on Render anyway (decision 500)', async () => {
      // Five paragraphs of 12 s each: 63.3 s with the gaps and the hold.
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      await updateShort(db, shortId, {
        pointVoice: voiceFor(script.paragraphs, script.scriptVersion, 12_000),
        sourceTimeline: null,
      })

      const held = await assemblePoint(shortId)

      expect(held).toEqual({
        ok: false,
        error:
          'The cut is saved. This Short runs 63.3 s, over the 55 s a Short may run. Tighten the script in the studio, or press Render anyway to render it as it is.',
      })
      const row = await stored()
      expect(TimelineSchema.safeParse(row.sourceTimeline).success).toBe(true)
      // The claim is given back: no render runner will.
      expect(PointFetchesRecordSchema.parse(row.pointFetches).state).toBeNull()
      expect(send).not.toHaveBeenCalled()

      expect(await assemblePoint(shortId, { overLength: true })).toEqual({ ok: true })
      expect(sent()).toEqual([
        { name: 'shorts/render.requested', data: { projectId: FIXTURE_PROJECT_ID, shortId } },
      ])
    })

    it('refuses while the last render is still moving', async () => {
      const render = await insertRender(db, {
        projectId: FIXTURE_PROJECT_ID,
        timelineVersion: 1,
        kind: 'short',
        shortId,
      })
      await updateShort(db, shortId, { renderId: render.id })

      const result = await assemblePoint(shortId)

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/already rendering/)
      expect(send).not.toHaveBeenCalled()
    })

    it('refuses a voice that has fallen behind the script', async () => {
      const script = PointScriptRecordSchema.parse((await stored()).pointScript)
      await updateShort(db, shortId, {
        pointScript: {
          ...script,
          paragraphs: script.paragraphs.map((paragraph, index) =>
            index === 2 ? { ...paragraph, text: `${paragraph.text} Edited since.` } : paragraph,
          ),
        },
      })

      const result = await assemblePoint(shortId)

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/could not be assembled.*voice it again/)
      expect(send).not.toHaveBeenCalled()
      // The refusal gave the slot back.
      expect(PointFetchesRecordSchema.parse((await stored()).pointFetches).state).toBeNull()
    })

    it('refuses a shot that still waits for its picture', async () => {
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      await updateShort(db, shortId, {
        pointPlan: {
          ...plan,
          shots: plan.shots.map((shot, index) =>
            index === 1
              ? { ...shot, slot: null, pending: { kind: 'stock', query: 'ledger' } }
              : shot,
          ),
        },
      })

      const result = await assemblePoint(shortId)

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/waits for its new picture/)
    })

    it('a second press after the first returned is refused in words, one render request', async () => {
      expect(await assemblePoint(shortId)).toEqual({ ok: true })

      const second = await assemblePoint(shortId)

      expect(second.ok).toBe(false)
      expect(second.error).toMatch(/assemble is already running/)
      expect(sent().filter((event) => event.name === 'shorts/render.requested')).toHaveLength(1)
    })

    it('gives the claim back when the render request cannot be sent', async () => {
      send.mockRejectedValueOnce(new Error('down'))

      const failed = await assemblePoint(shortId)
      expect(failed.ok).toBe(false)
      expect(failed.error).toMatch(/Inngest/)

      expect(await assemblePoint(shortId)).toEqual({ ok: true })
    })

    it('two presses together request one render', async () => {
      const results = await Promise.all([assemblePoint(shortId), assemblePoint(shortId)])

      expect(results.filter((result) => result.ok).length).toBeGreaterThanOrEqual(1)
      expect(sent().filter((event) => event.name === 'shorts/render.requested')).toHaveLength(
        results.filter((result) => result.ok).length,
      )
      expect(results.filter((result) => result.ok).length).toBe(1)
    })
  })

  describe('rebuildPointFromScript', () => {
    it('refuses when the Short is not behind the long form', async () => {
      const result = await rebuildPointFromScript(shortId)

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/current script/)
      expect(send).not.toHaveBeenCalled()
      expect((await stored()).pointScript).not.toBeNull()
    })

    it('clears the records so it becomes a draft, then asks for the build', async () => {
      await db.insert(scripts).values({ projectId: FIXTURE_PROJECT_ID, version: 2 })

      expect(await rebuildPointFromScript(shortId)).toEqual({ ok: true })

      const row = await stored()
      expect(row.pointScript).toBeNull()
      expect(row.pointVoice).toBeNull()
      expect(row.pointPlan).toBeNull()
      expect(row.pointFetches).toBeNull()
      expect(row.sourceTimeline).toBeNull()
      expect(row.renderId).toBeNull()
      expect(sent()).toEqual([
        { name: 'shorts/point.build.requested', data: { projectId: FIXTURE_PROJECT_ID, pointId } },
      ])
    })

    it('a second press finds nothing left to rebuild', async () => {
      await db.insert(scripts).values({ projectId: FIXTURE_PROJECT_ID, version: 2 })

      const results = await Promise.all([
        rebuildPointFromScript(shortId),
        rebuildPointFromScript(shortId),
      ])
      const third = await rebuildPointFromScript(shortId)

      expect(results.filter((result) => result.ok)).toHaveLength(1)
      expect(third.ok).toBe(false)
      expect(sent()).toHaveLength(1)
    })

    it('puts the Short back as it was when Inngest cannot be reached', async () => {
      await db.insert(scripts).values({ projectId: FIXTURE_PROJECT_ID, version: 2 })
      const before = await stored()
      send.mockRejectedValueOnce(new Error('down'))

      const result = await rebuildPointFromScript(shortId)

      expect(result.ok).toBe(false)
      const after = await stored()
      expect(after.pointScript).toEqual(before.pointScript)
      expect(PointVoiceRecordSchema.safeParse(after.pointVoice).success).toBe(true)
      expect(after.sourceTimeline).toEqual(before.sourceTimeline)
    })

    it('refuses while the Short is rendering', async () => {
      await db.insert(scripts).values({ projectId: FIXTURE_PROJECT_ID, version: 2 })
      const render = await insertRender(db, {
        projectId: FIXTURE_PROJECT_ID,
        timelineVersion: 1,
        kind: 'short',
        shortId,
      })
      await updateShort(db, shortId, { renderId: render.id })

      const result = await rebuildPointFromScript(shortId)

      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/rendering/)
    })
  })

  it('refuses a Short that is not a point Short, and an id that is not one', async () => {
    expect((await revoicePoint('not-an-id')).error).toBe('Unknown Short')
    await updateShort(db, shortId, {})
    await db.update(shorts).set({ kind: 'teaser' })
    expect((await revoicePoint(shortId)).error).toMatch(/point Short/)
  })
})
