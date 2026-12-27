// @vitest-environment node

import {
  chapters,
  createCase,
  createProjectFromCase,
  requireTestDatabase,
  scripts,
  seed,
  shortForPoint,
} from '@boom-busters/db'
import { mockTalkingPoints } from '@boom-busters/providers'
import {
  BridgeAnswerPending,
  BudgetExceededError,
  FIRST_CHANNEL_ID,
  PointScriptRecordSchema,
  SubscriptionBridgeUnavailableError,
} from '@boom-busters/schemas'
import type { PointScript, PointScriptRecord, TalkingPoint } from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { db } from '@/lib/db'
import { BRIDGE_COLLECTS_MAX } from './bridge-jobs'
import type { StepRunner } from './bridge-jobs'
import { savePointProgress } from './point-build'
import { settleColdRead } from './point-cold-read'
import type { WrittenPoint } from './point-cold-read'

/** The cold read of one Short's script, against the real database with the model mocked. */

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const CHAPTER_MD = 'By June, the auditors at Zebrafinch could not find the money.'
const POINT_ID = '01HQ0000000000000000000CR1'

const words = (word: string): PointScript['paragraphs'] =>
  (['hook', 'stakes', 'delivery', 'resolution', 'bridge'] as const).map((phase) => ({
    phase,
    text:
      phase === 'hook'
        ? `A ${word} billion vanished. Nobody could say where.`
        : `This is the ${word} ${phase} paragraph of the Short, said plainly.`,
    chapterIndex: 0,
  }))

const says = (value: unknown) => ({ text: JSON.stringify(value), truncated: false })
const read = (unclear: string[]) => says({ unclear })
const rewritten = (unresolved: number[], paragraphs = words('new')) =>
  says({ title: 'New title', paragraphs, unresolved })

describeDb('settleColdRead', () => {
  let projectId: string
  let point: TalkingPoint
  let written: WrittenPoint
  let ids: string[]
  let warn: MockInstance<typeof console.warn>

  /** Runs each step, and hands its result back as Inngest would, through JSON. */
  const run: StepRunner = async (id, fn) => {
    ids.push(id)
    return JSON.parse(JSON.stringify(await fn())) as never
  }
  const settle = (given: WrittenPoint = written) =>
    settleColdRead(run, 'run-1', { projectId, point, written: given })
  const stored = async (): Promise<PointScriptRecord> =>
    PointScriptRecordSchema.parse((await shortForPoint(db, projectId, POINT_ID))!.pointScript)
  const store = (patch: Partial<PointScriptRecord> = {}) =>
    savePointProgress({
      projectId,
      pointId: POINT_ID,
      script: PointScriptRecordSchema.parse({
        title: 'Old title',
        paragraphs: words('old'),
        scriptVersion: 1,
        pointId: POINT_ID,
        format: 'story',
        ...patch,
      }),
    })
  /** What `savePointScript` does when the owner saves their own words. */
  const ownerEdits = () =>
    store({ paragraphs: words('mine'), coldRead: { state: 'edited', open: [] } })
  const request = (call: number) =>
    callLlm.mock.calls[call]![0] as { messages: { content: string }[] }

  beforeEach(async () => {
    vi.clearAllMocks()
    callLlm.mockReset()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('MOCK_PROVIDERS', '')
    await seed(db)
    ids = []
    const kase = await createCase(db, {
      channelId: FIRST_CHANNEL_ID,
      title: 'The Quokka affair',
      category: 'collapse',
    })
    projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'The Quokka affair' }))
      .id
    const [script] = await db
      .insert(scripts)
      .values({ projectId, version: 1 })
      .returning({ id: scripts.id })
    await db
      .insert(chapters)
      .values({ scriptId: script!.id, index: 0, title: 'The audit', contentMd: CHAPTER_MD })
    const [draft] = mockTalkingPoints([{ index: 0, title: 'The audit', contentMd: CHAPTER_MD }])
    point = {
      ...draft!,
      id: POINT_ID,
      title: 'The Wombat question',
      sourceChapters: [0],
      bridgeChapters: [0],
      order: 1,
      format: 'story',
    }
    await store()
    written = {
      ok: true,
      script: { title: 'Old title', paragraphs: words('old') },
      scriptVersion: 1,
      repairs: [],
      format: 'story',
    }
  })

  afterEach(() => warn.mockRestore())

  /** The one line logged: what failed and for which Short, then why. */
  const logged = (what: string, why: unknown) => {
    expect(warn).toHaveBeenCalledTimes(1)
    const [message, cause] = warn.mock.calls[0]!
    expect(message).toBe(`[point-cold-read] ${what} for project ${projectId}, point ${POINT_ID}`)
    expect(cause).toEqual(why)
    // Never the script's own words.
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/billion|paragraph of the Short/)
  }

  it('reads the paragraphs and nothing else, and leaves a clear script alone', async () => {
    callLlm.mockResolvedValue(read([]))

    const out = await settle()

    expect(callLlm).toHaveBeenCalledTimes(1)
    expect(request(0).messages).toEqual([
      {
        role: 'user',
        content: words('old')
          .map((p) => p.text)
          .join('\n\n'),
      },
    ])
    expect(JSON.stringify(request(0))).not.toMatch(/Quokka|Wombat|Zebrafinch|The audit/)
    expect(callLlm.mock.calls[0]![1]).toMatchObject({
      projectId,
      bridgeJob: { scope: 'run-1/cold-read:answer' },
    })
    expect(ids).toEqual(['cold-read'])
    expect(out.script.paragraphs).toEqual(words('old'))
    expect(out.coldRead).toEqual({ state: 'clear', open: [] })
    expect((await stored()).coldRead).toEqual({ state: 'clear', open: [] })
  })

  it('rewrites once and keeps open only what the writer could not answer', async () => {
    callLlm.mockResolvedValueOnce(read(['Which billion?', 'Who is nobody?']))
    callLlm.mockResolvedValueOnce(rewritten([2]))

    const out = await settle()

    expect(callLlm).toHaveBeenCalledTimes(2)
    expect(ids).toEqual(['cold-read', 'cold-rewrite'])
    // The writer works from the same material as the first draft.
    expect(JSON.stringify(request(1).messages)).toContain('Zebrafinch')
    expect(request(1).messages.at(-1)!.content).toContain('1. Which billion?\n2. Who is nobody?')
    expect(out.script).toEqual({ title: 'Old title', paragraphs: words('new') })
    expect(out.coldRead).toEqual({ state: 'open', open: ['Who is nobody?'] })
    expect(await stored()).toMatchObject({
      paragraphs: words('new'),
      coldRead: { state: 'open', open: ['Who is nobody?'] },
      format: 'story',
    })
  })

  it('calls a script clear when the rewrite answered every item', async () => {
    callLlm.mockResolvedValueOnce(read(['Which billion?']))
    callLlm.mockResolvedValueOnce(rewritten([]))

    expect((await settle()).coldRead).toEqual({ state: 'clear', open: [] })
  })

  it('keeps the first script, with every item open, after two refused rewrites', async () => {
    callLlm.mockResolvedValueOnce(read(['Which billion?', 'Who is nobody?']))
    callLlm.mockResolvedValue(rewritten([3]))

    const out = await settle()

    expect(callLlm).toHaveBeenCalledTimes(3)
    expect(out.script.paragraphs).toEqual(words('old'))
    expect(out.coldRead).toEqual({ state: 'open', open: ['Which billion?', 'Who is nobody?'] })
    expect((await stored()).paragraphs).toEqual(words('old'))
    logged('the rewrite was refused', expect.stringContaining('could not answer'))
  })

  const refusals: [string, () => Error][] = [
    ['throws', () => new Error('the provider is down')],
    [
      'is over budget',
      () =>
        new BudgetExceededError({
          provider: 'anthropic',
          operation: 'llm.scripting',
          budgetUsd: 1,
          monthSpendUsd: 1,
          estimateUsd: 1,
        }),
    ],
    [
      'finds the bridge away',
      () =>
        new SubscriptionBridgeUnavailableError({
          provider: 'anthropic',
          operation: 'llm.scripting',
          reason: 'offline' as never,
          message: 'the bridge is offline',
        }),
    ],
  ]

  it.each(refusals)('skips a read that %s, leaving the script as it was', async (_name, error) => {
    callLlm.mockRejectedValue(error())

    const out = await settle()

    expect(out.script.paragraphs).toEqual(words('old'))
    expect(out.coldRead).toEqual({ state: 'skipped', open: [] })
    expect((await stored()).coldRead).toEqual({ state: 'skipped', open: [] })
    logged('the read failed', expect.objectContaining({ message: error().message }))
  })

  it('skips a read the model answers unusably twice', async () => {
    callLlm.mockResolvedValue(says({}))

    expect((await settle()).coldRead).toEqual({ state: 'skipped', open: [] })
    expect(callLlm).toHaveBeenCalledTimes(2)
    logged('the read was refused', expect.stringContaining('unclear'))
  })

  it('logs why an answer was refused without repeating what the model wrote', async () => {
    callLlm.mockResolvedValue({ text: 'A billion vanished, all clear.', truncated: false })

    await settle()

    logged('the read was refused', expect.stringContaining('returned no JSON'))
  })

  it('skips, and records it, a read the bridge never finishes', async () => {
    callLlm.mockRejectedValue(new BridgeAnswerPending('job-1'))

    const out = await settle()

    expect(callLlm).toHaveBeenCalledTimes(1 + BRIDGE_COLLECTS_MAX)
    expect(ids.at(-1)).toBe('cold-read-skipped')
    expect(out.coldRead).toEqual({ state: 'skipped', open: [] })
    expect((await stored()).coldRead).toEqual({ state: 'skipped', open: [] })
    logged('the read was never answered', expect.stringContaining('had not answered'))
  })

  it('leaves every item open, and says so, when the bridge never finishes the rewrite', async () => {
    callLlm.mockResolvedValueOnce(read(['Which figure?']))
    callLlm.mockRejectedValue(new BridgeAnswerPending('job-2'))

    const out = await settle()

    expect(out.coldRead).toEqual({ state: 'open', open: ['Which figure?'] })
    expect(ids.at(-1)).toBe('cold-rewrite-unanswered')
    logged('the rewrite was never answered', expect.stringContaining('had not answered'))
  })

  it('collects an answer the bridge was still writing, for both steps', async () => {
    callLlm.mockRejectedValueOnce(new BridgeAnswerPending('read'))
    callLlm.mockResolvedValueOnce(read(['Which billion?']))
    callLlm.mockRejectedValueOnce(new BridgeAnswerPending('rewrite'))
    callLlm.mockResolvedValueOnce(rewritten([]))

    const out = await settle()

    expect(ids).toEqual([
      'cold-read',
      'cold-read-collect-1',
      'cold-rewrite',
      'cold-rewrite-collect-1',
    ])
    expect(out.script.paragraphs).toEqual(words('new'))
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(refusals)('leaves every item open when the rewrite %s', async (_name, error) => {
    callLlm.mockResolvedValueOnce(read(['Which billion?']))
    callLlm.mockRejectedValue(error())

    const out = await settle()

    expect(out.script.paragraphs).toEqual(words('old'))
    expect(out.coldRead).toEqual({ state: 'open', open: ['Which billion?'] })
    expect((await stored()).coldRead).toEqual({ state: 'open', open: ['Which billion?'] })
    logged('the rewrite failed', expect.objectContaining({ message: error().message }))
  })

  it('runs no step for a script with no format or one already read', async () => {
    const { format: _format, ...unformatted } = written
    expect(await settle(unformatted)).toEqual(unformatted)
    const done: WrittenPoint = { ...written, coldRead: { state: 'clear', open: [] } }
    expect(await settle(done)).toEqual(done)
    expect(ids).toEqual([])
    expect(callLlm).not.toHaveBeenCalled()
  })

  it('makes no call for a script the owner has edited, and keeps their words', async () => {
    await ownerEdits()

    const out = await settle()

    expect(callLlm).not.toHaveBeenCalled()
    expect(out.script.paragraphs).toEqual(words('mine'))
    expect(out.coldRead).toEqual({ state: 'edited', open: [] })
  })

  it('does not pay again when a step is run a second time', async () => {
    callLlm.mockResolvedValueOnce(read(['Which billion?']))
    callLlm.mockResolvedValueOnce(rewritten([]))
    await settle()

    const out = await settle()

    expect(callLlm).toHaveBeenCalledTimes(2)
    expect(out.script.paragraphs).toEqual(words('new'))
    expect(out.coldRead).toEqual({ state: 'clear', open: [] })
  })

  it('leaves words the owner saved while the read was running', async () => {
    callLlm.mockImplementationOnce(async () => {
      await ownerEdits()
      return read(['Which billion?'])
    })

    const out = await settle()

    expect(callLlm).toHaveBeenCalledTimes(1)
    expect(out.script.paragraphs).toEqual(words('mine'))
    expect(await stored()).toMatchObject({
      paragraphs: words('mine'),
      coldRead: { state: 'edited', open: [] },
    })
  })

  it('leaves words the owner saved while the rewrite was running', async () => {
    callLlm.mockResolvedValueOnce(read(['Which billion?']))
    callLlm.mockImplementationOnce(async () => {
      await ownerEdits()
      return rewritten([])
    })

    const out = await settle()

    expect(out.script.paragraphs).toEqual(words('mine'))
    expect(await stored()).toMatchObject({
      paragraphs: words('mine'),
      coldRead: { state: 'edited', open: [] },
    })
  })

  it('answers an empty list in mock mode, with no call', async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')

    expect((await settle()).coldRead).toEqual({ state: 'clear', open: [] })
    expect(callLlm).not.toHaveBeenCalled()
  })
})
