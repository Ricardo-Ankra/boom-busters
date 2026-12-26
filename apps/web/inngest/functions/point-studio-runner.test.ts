// @vitest-environment node

import {
  chapters,
  claimPointWork,
  createCase,
  createChannel,
  createProjectFromCase,
  FIXTURE_PROJECT_ID,
  getShort,
  insertTimeline,
  latestTimeline,
  listProjectNotices,
  notices,
  renders,
  replaceNotices,
  requireTestDatabase,
  scripts,
  seed,
  setCredential,
  shorts,
  talkingPointSets,
  timelines,
  truncateRunMirror,
  updateChannelSettings,
  updateShort,
  updateWorkspace,
} from '@boom-busters/db'
import { truncateLedger } from '@boom-busters/cost'
import {
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  FIRST_CHANNEL_ID,
  noticesFor,
  PointFetchesRecordSchema,
  PointPlanRecordSchema,
  PointScriptRecordSchema,
  PointVoiceRecordSchema,
  teaserTextHash,
  TimelineSchema,
} from '@boom-busters/schemas'
import type * as Tts from '@/lib/tts'
import type * as PointDesign from '../lib/point-design'
import type { GraphicCodePayload, PointPlanRecord, TimelineSlot } from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FROZEN_BIBLE_INCOMPLETE_MESSAGE } from '@/lib/bible-gate'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { seedPointShort } from '@/lib/point-studio.fixture'
import { pointVoiceHash } from '../lib/point-build'
import { forgetRunRows } from '../middleware/run-mirror'
import { pointStudioRunner } from './point-studio-runner'

/**
 * The point Short studio's runner against the real database in mock-provider
 * mode: Re-voice buys only changed paragraphs and stores the voice; Re-plan
 * writes a new plan from the note over the stored voice and keeps that voice;
 * neither cuts; both give the Short's slot of work back, as words when the
 * work stopped.
 */

// The speed the runners see is pinned, so no test depends on the fixture project's voice_speed.
const speedPin = vi.hoisted(() => ({ value: 1 }))
vi.mock('@/lib/voice-speed', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveVoiceSpeed: () => speedPin.value,
}))
vi.mock('@/lib/storage', () => ({
  storageConfigured: () => false,
  putObject: vi.fn(),
  stillKey: vi.fn(),
  stockKey: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))
const spies = vi.hoisted(() => ({ synthesise: vi.fn() }))
const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))
vi.mock('@/lib/tts', async (importOriginal) => {
  const actual = (await importOriginal()) as typeof Tts
  spies.synthesise.mockImplementation(actual.synthesise)
  return { ...actual, synthesise: spies.synthesise }
})
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
// The real designer unless a test hands it an answer (decision 546's tests do).
const designShortGraphics = vi.hoisted(() => vi.fn())
const realDesign = vi.hoisted(() => ({ fn: null as null | ((...args: never[]) => unknown) }))
vi.mock('../lib/point-design', async (importOriginal) => {
  const actual = await importOriginal<typeof PointDesign>()
  realDesign.fn = actual.designShortGraphics as never
  return { ...actual, designShortGraphics }
})

/** How the test engine keys a step in its state. */
const stepKey = (id: string) => createHash('sha1').update(id).digest('hex')

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('point-studio-runner', () => {
  let engine: InngestTestEngine
  let shortId: string

  const request = (
    op: 'voice' | 'plan' | 'graphic',
    note: string | null = null,
    shotIndex?: number,
  ) => ({
    events: [
      {
        name: 'shorts/point.studio.requested',
        data: {
          projectId: FIXTURE_PROJECT_ID,
          shortId,
          op,
          note,
          ...(shotIndex !== undefined ? { shotIndex } : {}),
        },
      },
    ] as [{ name: string; data: Record<string, unknown> }],
  })
  const stored = async () => (await getShort(db, shortId))!
  const claim = (what: 'voice' | 'plan' | 'graphic') =>
    claimPointWork(db, shortId, what, new Date(Date.now() - 10 * 60 * 1000))

  beforeEach(async () => {
    speedPin.value = 1
    engine = new InngestTestEngine({ function: pointStudioRunner })
    vi.clearAllMocks()
    designShortGraphics.mockImplementation(realDesign.fn!)
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await truncateRunMirror(db)
    await truncateLedger(db)
    forgetRunRows()
    await db.delete(notices)
    await db.delete(renders)
    await db.delete(shorts)
    await db.delete(timelines)
    await db.delete(talkingPointSets)
    await db.delete(chapters)
    await db.delete(scripts)
    await updateWorkspace(db, { budgets: { monthlyCeilingUsd: 100, approvedOverage: null } })
    await setCredential(db, 'elevenlabs', 'xi-test-key-0000', env.SECRETS_ENCRYPTION_KEY)
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      tts: { provider: 'elevenlabs', voiceId: 'voice-a' },
    })
    shortId = (await seedPointShort()).shortId
  }, 120_000)

  /** Edit one paragraph's words on the stored script, as the studio's Save does. */
  async function editParagraph(index: number): Promise<string> {
    const script = PointScriptRecordSchema.parse((await stored()).pointScript)
    const text = `${script.paragraphs[index]!.text} Nobody asked about it.`
    await updateShort(db, shortId, {
      pointScript: {
        ...script,
        paragraphs: script.paragraphs.map((paragraph, at) =>
          at === index ? { ...paragraph, text } : paragraph,
        ),
      },
    })
    return text
  }

  it(
    'Re-voice buys only the changed paragraph and stores the voice, without cutting',
    { timeout: 120_000 },
    async () => {
      const before = await stored()
      const oldVoice = PointVoiceRecordSchema.parse(before.pointVoice)
      const last = oldVoice.paragraphs.length - 1
      const text = await editParagraph(last)
      expect(await claim('voice')).toBe(true)

      const { result } = await engine.execute(request('voice'))

      expect(result).toMatchObject({ outcome: 'voiced' })
      // One synthesis: the paragraph whose words changed.
      expect(spies.synthesise).toHaveBeenCalledTimes(1)
      const after = await stored()
      const voice = PointVoiceRecordSchema.parse(after.pointVoice)
      expect(voice.paragraphs).toHaveLength(oldVoice.paragraphs.length)
      expect(voice.paragraphs.slice(0, last)).toEqual(oldVoice.paragraphs.slice(0, last))
      expect(voice.paragraphs[last]!.textHash).toBe(teaserTextHash(text))
      // The slot of work is given back, and nothing was cut or queued to render.
      expect(PointFetchesRecordSchema.parse(after.pointFetches).state).toBeNull()
      expect(after.sourceTimeline).toEqual(before.sourceTimeline)
    },
  )

  it(
    'Re-voice of the first paragraph buys that one and keeps every later paragraph stored',
    { timeout: 120_000 },
    async () => {
      const oldVoice = PointVoiceRecordSchema.parse((await stored()).pointVoice)
      expect(oldVoice.paragraphs.length).toBeGreaterThan(2)
      await editParagraph(0)
      expect(await claim('voice')).toBe(true)

      await engine.execute(request('voice'))
      expect(spies.synthesise).toHaveBeenCalledTimes(1)

      // The stored voice is full length again, so a second Re-voice buys nothing.
      const voice = PointVoiceRecordSchema.parse((await stored()).pointVoice)
      expect(voice.paragraphs).toHaveLength(oldVoice.paragraphs.length)
      expect(voice.paragraphs.slice(1)).toEqual(oldVoice.paragraphs.slice(1))
      spies.synthesise.mockClear()
      expect(await claim('voice')).toBe(true)
      await engine.execute(request('voice'))
      expect(spies.synthesise).not.toHaveBeenCalled()
    },
  )

  it('Re-voice with nothing changed buys nothing', { timeout: 120_000 }, async () => {
    expect(await claim('voice')).toBe(true)

    const { result } = await engine.execute(request('voice'))

    expect(result).toMatchObject({ outcome: 'voiced' })
    expect(spies.synthesise).not.toHaveBeenCalled()
  })

  it('Re-plan refuses a project frozen to an incomplete bible before any prompt is built', async () => {
    const channel = await createChannel(db, {
      name: 'Blank channel',
      handle: null,
      slug: `blank-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    const kase = await createCase(db, { channelId: channel.id, title: 'T', category: 'collapse' })
    const blank = (await createProjectFromCase(db, { caseId: kase.id, title: 'T' })).id
    // Move the seeded Short, and a copy of its master, onto the blank project.
    const master = (await latestTimeline(db, FIXTURE_PROJECT_ID))!
    await insertTimeline(db, {
      projectId: blank,
      json: TimelineSchema.parse(master.json),
      s3Key: '',
    })
    await db.update(shorts).set({ projectId: blank })
    expect(await claim('plan')).toBe(true)

    for (const stub of ['1', '']) {
      vi.stubEnv('MOCK_PROVIDERS', stub)
      const { error } = await engine.execute({
        events: [
          {
            name: 'shorts/point.studio.requested',
            data: { projectId: blank, shortId, op: 'plan', note: 'more footage' },
          },
        ],
      })
      expect(error).toMatchObject({ message: FROZEN_BIBLE_INCOMPLETE_MESSAGE })
    }
    expect(callLlm).not.toHaveBeenCalled()
  })

  it(
    'Re-plan writes a new plan from the note over the same voice and keeps the voice',
    { timeout: 120_000 },
    async () => {
      const before = await stored()
      const voice = PointVoiceRecordSchema.parse(before.pointVoice)
      // An old plan made for another voice: the runner must replace it.
      const stale = PointPlanRecordSchema.parse(before.pointPlan)
      await updateShort(db, shortId, {
        pointPlan: {
          ...stale,
          shots: stale.shots.slice(0, 3),
          plannedFor: { scriptVersion: 1, voiceHash: 'an-older-voice' },
        },
      })
      expect(await claim('plan')).toBe(true)

      const { result } = await engine.execute(request('plan', 'more footage, fewer headlines'))

      expect(result).toMatchObject({ outcome: 'planned' })
      const after = await stored()
      const plan = PointPlanRecordSchema.parse(after.pointPlan)
      expect(plan.shots.length).toBeGreaterThan(3)
      expect(plan.plannedFor).toEqual({ scriptVersion: 1, voiceHash: pointVoiceHash(voice) })
      // Every shot is a full snapshot: the new pictures were fetched.
      expect(plan.shots.every((shot) => shot.slot !== null && shot.pending === null)).toBe(true)
      // The voice is kept as it was, not re-bought, and nothing was cut.
      expect(after.pointVoice).toEqual(before.pointVoice)
      expect(spies.synthesise).not.toHaveBeenCalled()
      expect(after.sourceTimeline).toEqual(before.sourceTimeline)
      const pool = PointFetchesRecordSchema.parse(after.pointFetches)
      expect(pool.state).toBeNull()
      expect(pool.candidates.length).toBeGreaterThanOrEqual(
        PointFetchesRecordSchema.parse(before.pointFetches).candidates.length,
      )
    },
  )

  it(
    'Re-plan fetches the still a graphic fell back on after design, before the plan is stored',
    { timeout: 120_000 },
    async () => {
      // The designer hands back a plan whose second shot is the fallback of a graphic.
      designShortGraphics.mockImplementation(
        async (_run: unknown, input: { plan: PointPlanRecord }) => ({
          ok: true,
          changed: true,
          kept: ['Shot 2 is a still: its graphic could not be made: no'],
          plan: {
            ...input.plan,
            shots: input.plan.shots.map((shot, at) =>
              at === 1
                ? {
                    ...shot,
                    slot: null,
                    pending: { kind: 'still', prompt: 'Vertical 9:16 frame: a stack of cash' },
                    shortDesign: { outcome: 'kept', issue: 'no' },
                  }
                : shot,
            ),
          },
        }),
      )
      expect(await claim('plan')).toBe(true)

      const { result, state } = await engine.execute(request('plan'))

      expect(result).toMatchObject({ outcome: 'planned' })
      // The engine keys each step by the hash of its id: the order the steps ran in.
      const ran = Object.keys(state)
      const at = (id: string) => ran.indexOf(stepKey(id))
      expect(at('fetch-fallback-1')).toBeGreaterThan(at('plan-shots'))
      expect(at('fetch-fallback-1')).toBeLessThan(at('store-plan'))
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      expect(plan.shots.every((shot) => shot.slot !== null && shot.pending === null)).toBe(true)
    },
  )

  it('Re-plan adds no step when no graphic fell back', { timeout: 120_000 }, async () => {
    expect(await claim('plan')).toBe(true)
    const { state } = await engine.execute(request('plan'))
    for (let at = 0; at < 20; at++)
      expect(Object.keys(state)).not.toContain(stepKey(`fetch-fallback-${at}`))
  })

  it(
    'says in words, on the Short, when a paragraph cannot be voiced',
    { timeout: 120_000 },
    async () => {
      await editParagraph(0)
      expect(await claim('voice')).toBe(true)
      spies.synthesise.mockRejectedValueOnce(new Error('the voice vendor refused that text'))

      const { result } = await engine.execute(request('voice'))

      expect(result).toMatchObject({ outcome: 'skipped' })
      const state = PointFetchesRecordSchema.parse((await stored()).pointFetches).state
      expect(state).toMatchObject({ state: 'failed', what: 'voice' })
      expect(state?.state === 'failed' ? state.reason : '').toMatch(
        /paragraph 1 could not be synthesised/,
      )
    },
  )

  it('Re-plan without a stored voice stops in words', { timeout: 120_000 }, async () => {
    await updateShort(db, shortId, { pointVoice: null })
    expect(await claim('plan')).toBe(true)

    const { result } = await engine.execute(request('plan'))

    expect(result).toMatchObject({ outcome: 'skipped' })
    expect(PointFetchesRecordSchema.parse((await stored()).pointFetches).state).toMatchObject({
      state: 'failed',
      what: 'plan',
    })
  })

  describe('Redesign one graphic (decision 546)', () => {
    const payload = (compiled: string, title: string): GraphicCodePayload => ({
      kind: 'graphic-code',
      version: 1,
      compiled,
      title,
      words: [{ text: 'margin', atMs: 0 }],
      durationMs: 4000,
      logos: {},
      claimIds: [],
    })
    const graphicSlot = (compiled: string, title: string): TimelineSlot => ({
      type: 'graphic',
      startMs: 578_340,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: payload(compiled, title),
    })

    /** The stored plan with shot 1 playing the Short's design of a graphic. */
    async function withGraphic(): Promise<PointPlanRecord> {
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      const shots = plan.shots.map((shot, at) =>
        at === 1
          ? {
              ...shot,
              slot: graphicSlot('cut-off code', 'Margin call'),
              pending: null,
              shortDesign: { outcome: 'designed' as const },
            }
          : shot,
      )
      const next = { ...plan, shots }
      await updateShort(db, shortId, { pointPlan: next })
      return next
    }
    /** What the designer hands back: the plan with that shot's slot redesigned, or kept. */
    const designing = (outcome: 'designed' | 'kept') =>
      designShortGraphics.mockImplementation(
        async (_run: unknown, input: { plan: PointPlanRecord }) => ({
          ok: true,
          changed: true,
          kept: [],
          plan: {
            ...input.plan,
            shots: input.plan.shots.map((shot) =>
              shot.slot?.payload.kind === 'graphic-code'
                ? outcome === 'designed'
                  ? {
                      ...shot,
                      slot: { ...shot.slot, payload: payload('whole code', 'Margin call') },
                      shortDesign: { outcome: 'designed' },
                    }
                  : { ...shot, shortDesign: { outcome: 'kept', issue: 'the figure is not cited' } }
                : shot,
            ),
          },
        }),
      )

    it(
      'designs the one shot with the note and stores only it, giving the slot back',
      { timeout: 120_000 },
      async () => {
        const before = await withGraphic()
        designing('designed')
        expect(await claim('graphic')).toBe(true)

        const { result } = await engine.execute(request('graphic', 'Show 21,000 whole.', 1))

        expect(result).toMatchObject({ outcome: 'redesigned', shot: 1 })
        const [, input] = designShortGraphics.mock.calls[0]!
        expect(input).toMatchObject({
          only: { startMs: 578_340, compiled: 'cut-off code' },
          guidance: 'Show 21,000 whole.',
          prefix: 'redesign-graphic',
        })
        const after = await stored()
        const plan = PointPlanRecordSchema.parse(after.pointPlan)
        expect(plan.shots[1]!.slot!.payload).toMatchObject({ compiled: 'whole code' })
        expect(plan.shots.filter((_, at) => at !== 1)).toEqual(
          before.shots.filter((_, at) => at !== 1),
        )
        expect(PointFetchesRecordSchema.parse(after.pointFetches).state).toBeNull()
        // Nothing was cut and nothing voiced.
        expect(spies.synthesise).not.toHaveBeenCalled()
      },
    )

    it(
      'keeps the design it has when no new one comes back, and says why',
      { timeout: 120_000 },
      async () => {
        const before = await withGraphic()
        designing('kept')
        expect(await claim('graphic')).toBe(true)

        const { result } = await engine.execute(request('graphic', null, 1))

        expect(result).toMatchObject({ outcome: 'skipped' })
        const after = await stored()
        expect(PointPlanRecordSchema.parse(after.pointPlan)).toEqual(before)
        const state = PointFetchesRecordSchema.parse(after.pointFetches).state
        expect(state).toEqual({
          state: 'failed',
          what: 'graphic',
          reason: 'Shot 2 kept its graphic: the figure is not cited',
        })
      },
    )

    it(
      'does not write over a shot the owner swapped while it was redesigned',
      { timeout: 120_000 },
      async () => {
        await withGraphic()
        designing('designed')
        const swapped = vi.fn(async () => {
          const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
          await updateShort(db, shortId, {
            pointPlan: {
              ...plan,
              shots: plan.shots.map((shot, at) =>
                at === 1 ? { ...shot, slot: graphicSlot('another code', 'Other') } : shot,
              ),
            },
          })
        })
        const designed = designShortGraphics.getMockImplementation()!
        designShortGraphics.mockImplementation(async (...args: unknown[]) => {
          await swapped()
          return designed(...args)
        })
        expect(await claim('graphic')).toBe(true)

        const { result } = await engine.execute(request('graphic', null, 1))

        expect(result).toMatchObject({ outcome: 'skipped', reason: 'shot changed' })
        const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
        expect(plan.shots[1]!.slot!.payload).toMatchObject({ compiled: 'another code' })
        expect(PointFetchesRecordSchema.parse((await stored()).pointFetches).state).toMatchObject({
          state: 'failed',
          what: 'graphic',
        })
      },
    )

    // Graphics only (decision 581): a graphic that could not be made is a still that keeps its brief.
    const IDEA = 'The balance emptying in nine days'
    const isStill = (shot: PointPlanRecord['shots'][number]) => shot.slot?.payload.kind === 'image'

    /** The stored plan with shot 1 a still standing in for a graphic. */
    async function withFallback(): Promise<PointPlanRecord> {
      const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
      const still = plan.shots.find(isStill)!.slot!
      const next = PointPlanRecordSchema.parse({
        ...plan,
        pictures: 'graphics',
        shots: plan.shots.map((shot, at) =>
          at === 1
            ? {
                ...shot,
                slot: {
                  ...still,
                  payload: { ...still.payload, src: { r2Key: 'mock/fallback.png' } },
                },
                pending: null,
                shortDesign: { outcome: 'kept', issue: 'the figure is not cited' },
                graphicBrief: {
                  type: 'graphic',
                  coversText: 'nine days',
                  description: IDEA,
                  intent: IDEA,
                  intentClaimIds: [],
                  motion: { kind: 'static' },
                  transition: 'cut',
                },
              }
            : shot,
        ),
      })
      await updateShort(db, shortId, { pointPlan: next })
      return next
    }
    /** The designer drawing the pending graphic it is handed, or failing to. */
    const drawing = (outcome: 'designed' | 'kept') =>
      designShortGraphics.mockImplementation(
        async (_run: unknown, input: { plan: PointPlanRecord }) => {
          const shot = input.plan.shots.find((s) => s.pending?.kind === 'graphic')!
          const tried = {
            ...shot,
            ...(outcome === 'designed'
              ? {
                  pending: null,
                  slot: graphicSlot('fresh code', 'Nine days'),
                  shortDesign: { outcome: 'designed' },
                  cueEndWord: shot.startWord + 2,
                }
              : { shortDesign: { outcome: 'kept', issue: 'the reviewer refused it' } }),
          }
          return {
            ok: true,
            changed: true,
            kept: [],
            tried: [tried],
            plan: {
              ...input.plan,
              shots: input.plan.shots.map((s) => (s === shot ? tried : s)),
            },
          }
        },
      )

    it(
      'draws the graphic a still stands in for, from the brief it kept',
      { timeout: 120_000 },
      async () => {
        const before = await withFallback()
        await replaceNotices(
          db,
          { projectId: FIXTURE_PROJECT_ID, subject: 'short', subjectId: shortId },
          [
            { kind: 'trimmed', message: 'Trimmed to fit: the title.' },
            {
              kind: 'stopped',
              message: 'Shot 2 is a still: its graphic could not be made: the figure is not cited',
            },
          ],
        )
        drawing('designed')
        expect(await claim('graphic')).toBe(true)

        const { result } = await engine.execute(request('graphic', 'Larger.', 1))

        expect(result).toMatchObject({ outcome: 'redesigned', shot: 1 })
        // The line that sent the owner here is no longer true; the others still are.
        const left = noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'short', shortId)
        expect(left.map((notice) => notice.message)).toEqual(['Trimmed to fit: the title.'])
        const [, input] = designShortGraphics.mock.calls[0]!
        expect(input).toMatchObject({
          only: { pending: { kind: 'graphic', idea: IDEA } },
          guidance: 'Larger.',
        })
        expect(input.only.pending).toBe(input.plan.shots[1].pending)
        expect(input.plan.shots[1]).toMatchObject({
          slot: null,
          pending: { kind: 'graphic', idea: IDEA, claimIds: [] },
        })
        expect(input.plan.shots[1]).not.toHaveProperty('shortDesign')
        const after = PointPlanRecordSchema.parse((await stored()).pointPlan)
        expect(after.shots[1]).toMatchObject({
          pending: null,
          shortDesign: { outcome: 'designed' },
          cueEndWord: before.shots[1]!.startWord + 2,
          graphicBrief: { intent: IDEA },
        })
        expect(after.shots[1]!.slot!.payload).toMatchObject({ compiled: 'fresh code' })
        expect(after.shots.filter((_, at) => at !== 1)).toEqual(
          before.shots.filter((_, at) => at !== 1),
        )
      },
    )

    it('leaves the still when the graphic fails again', { timeout: 120_000 }, async () => {
      const before = await withFallback()
      drawing('kept')
      expect(await claim('graphic')).toBe(true)

      const { result } = await engine.execute(request('graphic', null, 1))

      expect(result).toMatchObject({ outcome: 'skipped' })
      const after = await stored()
      expect(PointPlanRecordSchema.parse(after.pointPlan)).toEqual(before)
      expect(PointFetchesRecordSchema.parse(after.pointFetches).state).toEqual({
        state: 'failed',
        what: 'graphic',
        reason: 'Shot 2 keeps its still: the reviewer refused it',
      })
    })

    it(
      'does not write over a still the owner swapped while its graphic was drawn',
      { timeout: 120_000 },
      async () => {
        await withFallback()
        drawing('designed')
        const designed = designShortGraphics.getMockImplementation()!
        designShortGraphics.mockImplementation(async (...args: unknown[]) => {
          const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
          await updateShort(db, shortId, {
            pointPlan: {
              ...plan,
              // Another failed graphic's still, so only the picture tells the two apart.
              shots: plan.shots.map((shot, at) =>
                at === 1
                  ? {
                      ...shot,
                      slot: {
                        ...shot.slot!,
                        payload: { kind: 'image' as const, src: { r2Key: 'mock/other.png' } },
                      },
                    }
                  : shot,
              ),
            },
          })
          return designed(...args)
        })
        expect(await claim('graphic')).toBe(true)

        const { result } = await engine.execute(request('graphic', null, 1))

        expect(result).toMatchObject({ outcome: 'skipped', reason: 'shot changed' })
        const plan = PointPlanRecordSchema.parse((await stored()).pointPlan)
        expect(plan.shots[1]!.slot!.payload).toMatchObject({ src: { r2Key: 'mock/other.png' } })
      },
    )

    it(
      'refuses a shot that plays no designed graphic, in words',
      { timeout: 120_000 },
      async () => {
        expect(await claim('graphic')).toBe(true)

        const { result } = await engine.execute(request('graphic', null, 0))

        expect(result).toMatchObject({ outcome: 'skipped', reason: 'no graphic' })
        expect(designShortGraphics).not.toHaveBeenCalled()
        expect(PointFetchesRecordSchema.parse((await stored()).pointFetches).state).toEqual({
          state: 'failed',
          what: 'graphic',
          reason: 'That shot no longer plays a designed graphic.',
        })
      },
    )
  })
})
