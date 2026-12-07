// @vitest-environment node

import { eq, inArray } from 'drizzle-orm'
import {
  addNotice,
  clearReviewStarted,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  editChapter,
  ensureRun,
  FIXTURE_CASE_ID,
  getLatestScript,
  listProjectNotices,
  requireTestDatabase,
  runs,
  saveChapter,
  scripts,
  seed,
  setReviewStarted,
  setScriptOutline,
  setScriptStatus,
  setShortsCandidates,
} from '@boom-busters/db'
import { mockOutline } from '@boom-busters/providers'
import { InngestTestEngine } from '@inngest/test'
import { NonRetriableError } from 'inngest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { forgetRunRows } from '../middleware/run-mirror'
import type * as Review from '../lib/script-review'
import { scriptReview, scriptReviewCancelled } from './script-review'

/**
 * Script Studio's Recheck and fix (spec 3.4): the `script-review` function
 * runs the review loop on the script waiting at its gate, with the owner's
 * sentences protected, against the test database in mock-provider mode. The
 * loop itself is the real one, watched through a pass-through spy.
 */

const notify = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notify', () => ({ notify }))
const { recordNotices, recordRepairs, recordStop } = vi.hoisted(() => ({
  recordNotices: vi.fn(),
  recordRepairs: vi.fn(),
  recordStop: vi.fn(),
}))
vi.mock('@/lib/notices', () => ({ recordNotices, recordRepairs, recordStop }))
const reviewScript = vi.hoisted(() => vi.fn())
/** The real loop, put back before each test so a stubbed one never leaks into the next. */
const realReview = vi.hoisted(() => ({
  fn: undefined as ((...args: unknown[]) => unknown) | undefined,
}))
vi.mock('../lib/script-review', async (importOriginal) => {
  const actual = await importOriginal<typeof Review>()
  realReview.fn = actual.reviewScript as never
  reviewScript.mockImplementation(actual.reviewScript)
  return { ...actual, reviewScript: (...args: unknown[]) => reviewScript(...args) }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

const OWNER_SENTENCE = 'The auditors never arrived.'
const CHAPTER_0 = 'The auditors arrived in May. They found nothing. The books looked clean.'
const CHAPTER_1 = 'The money moved through Malta. Nobody asked why.'
const AUTOMATIC_SENTENCE = 'The money went through Malta.'

describeDb('script-review (spec 3.4)', () => {
  let projectId = ''
  let scriptId = ''
  const chapterIds: string[] = []
  const requested = (): [{ name: string; data: Record<string, unknown> }] => [
    { name: 'script/review.requested', data: { projectId, scriptId } },
  ]
  const stepIds = (ctx: { step: { run: unknown } }): string[] =>
    (ctx.step.run as { mock: { calls: unknown[][] } }).mock.calls.map((call) => String(call[0]))
  const scriptRow = async () => (await getLatestScript(db, projectId))!
  const target = () => ({ projectId, subject: 'script', subjectId: null })

  beforeEach(async () => {
    forgetRunRows()
    recordNotices.mockReset()
    recordRepairs.mockReset()
    recordStop.mockReset()
    notify.mockReset()
    reviewScript.mockClear()
    reviewScript.mockImplementation(realReview.fn!)
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    projectId = (
      await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Recheck test' })
    ).id
    scriptId = (await createScriptVersion(db, projectId)).id
    await setScriptOutline(db, scriptId, mockOutline(6) as unknown as Record<string, unknown>)
    chapterIds.length = 0
    for (const [index, contentMd] of [CHAPTER_0, CHAPTER_1].entries()) {
      const row = await saveChapter(db, {
        scriptId,
        index,
        title: `Chapter ${index + 1}`,
        contentMd,
        estRuntimeSec: 30,
      })
      chapterIds.push(row.id)
    }
    // The owner rewrote chapter 1's opening; the run's own review rewrote chapter 2's.
    await editChapter(db, {
      chapterId: chapterIds[0]!,
      afterText: CHAPTER_0.replace('The auditors arrived in May.', OWNER_SENTENCE),
      editType: 'human',
      estRuntimeSec: 30,
    })
    await editChapter(db, {
      chapterId: chapterIds[1]!,
      afterText: CHAPTER_1.replace('The money moved through Malta.', AUTOMATIC_SENTENCE),
      editType: 'automatic',
      note: 'review round 1: unsourced-claim',
      estRuntimeSec: 30,
    })
    await setScriptStatus(db, scriptId, 'self_checked')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    try {
      await deleteProject(db, projectId)
    } finally {
      await db
        .delete(runs)
        .where(inArray(runs.functionName, ['script-review', 'script-review-cancelled']))
    }
  })

  it('runs the loop with the protected sentences from the trail, writes warnings and leaves the script at its gate', async () => {
    const markDuringLoop: (Date | null)[] = []
    const actual = reviewScript.getMockImplementation()!
    reviewScript.mockImplementation(async (...args: unknown[]) => {
      markDuringLoop.push((await scriptRow()).script.reviewStartedAt)
      return actual(...args)
    })

    const { result, ctx } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
    })

    expect(result).toMatchObject({ projectId, scriptId, outcome: 'reviewed' })
    expect(reviewScript).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({
        projectId,
        scriptId,
        source: 'studio',
        craftLeft: {},
        protectedSentences: [OWNER_SENTENCE],
        mocked: true,
        heartbeat: expect.any(Function),
        chapters: [
          expect.objectContaining({ index: 0, chapterId: chapterIds[0] }),
          expect.objectContaining({
            index: 1,
            chapterId: chapterIds[1],
            contentMd: expect.stringContaining(AUTOMATIC_SENTENCE),
          }),
        ],
      }),
    )
    // The mark was up while the loop ran; only the replay after `finish-review` sees it cleared.
    // Parallel check steps make the engine replay the loop more than once after the finish.
    expect(markDuringLoop.length).toBeGreaterThan(1)
    const cleared = markDuringLoop.findIndex((mark) => mark === null)
    expect(cleared).toBeGreaterThan(0)
    expect(markDuringLoop.slice(0, cleared).every((mark) => mark instanceof Date)).toBe(true)
    expect(markDuringLoop.slice(cleared).every((mark) => mark === null)).toBe(true)
    // The heartbeat re-stamped it as the rounds went on.
    const stamps = markDuringLoop.slice(0, cleared).map((mark) => mark!.getTime())
    expect(stamps.at(-1)!).toBeGreaterThan(stamps[0]!)

    const ids = stepIds(ctx)
    expect(ids[0]).toBe('mark-started')
    expect(ids).toContain('review-r1-seam')
    expect(ids).toContain('review-r1-craft-0')
    // The owner's sentence is never revised; the run's own sentence is.
    expect(ids).not.toContain('review-r1-revise-0')
    expect(ids).toContain('review-r1-revise-1')
    expect(ids).toContain('finish-review')

    const after = await scriptRow()
    const [first, second] = after.chapters
    expect(first!.warnings).toContainEqual(
      expect.objectContaining({
        sentence: OWNER_SENTENCE,
        message: expect.stringContaining('(your edit; not changed automatically)'),
      }),
    )
    expect(second!.warnings).toContainEqual(
      expect.objectContaining({ sentence: AUTOMATIC_SENTENCE }),
    )
    expect(after.script.reviewStartedAt).toBeNull()
    expect(after.script.status).toBe('self_checked')
    // The review's notices are added beside the strip's, never replacing the run's
    // list, in the transaction that clears the mark (not the best-effort helpers).
    expect(recordNotices).not.toHaveBeenCalled()
    expect(recordRepairs).not.toHaveBeenCalled()
    expect(recordStop).not.toHaveBeenCalled()
  })

  it('keeps the run list and adds its notices beside it as the mark clears', async () => {
    await addNotice(db, target() as never, { kind: 'trimmed', message: 'The run trimmed this.' })
    reviewScript.mockImplementation(async () => ({
      ok: true,
      blocking: 0,
      advisory: 1,
      changedChapters: [],
      chapters: [],
      notices: [{ kind: 'trimmed', message: 'Chapter 2 revised in review.' }],
    }))

    await new InngestTestEngine({ function: scriptReview }).execute({ events: requested() })

    expect((await scriptRow()).script.reviewStartedAt).toBeNull()
    const messages = (await listProjectNotices(db, projectId)).map((notice) => notice.message)
    expect(messages).toEqual(
      expect.arrayContaining(['The run trimmed this.', 'Chapter 2 revised in review.']),
    )
    // Written once, though the harness replays the function after each step.
    expect(messages.filter((m) => m === 'Chapter 2 revised in review.')).toHaveLength(1)
  })

  it('hands the loop a heartbeat that never brings back a mark a cancel cleared', async () => {
    const marks: (Date | null)[] = []
    reviewScript.mockImplementation(async (...args: unknown[]) => {
      const input = args[2] as { heartbeat: () => Promise<void> }
      // A step in flight as `script-review-cancelled` clears the mark.
      await clearReviewStarted(db, scriptId)
      await input.heartbeat()
      marks.push((await scriptRow()).script.reviewStartedAt)
      return { ok: false, gate: { gate: 'budget' } }
    })

    await new InngestTestEngine({ function: scriptReview }).execute({ events: requested() })

    expect(marks.length).toBeGreaterThan(0)
    expect(marks.every((mark) => mark === null)).toBe(true)
  })

  it('drops the Shorts candidates whose text the recheck changed and keeps the rest', async () => {
    const onUnchanged = {
      chapterIndex: 0,
      startSentence: OWNER_SENTENCE,
      endSentence: 'The books looked clean.',
      hookRationale: 'Nobody came.',
    }
    const onRevised = {
      chapterIndex: 1,
      startSentence: AUTOMATIC_SENTENCE,
      endSentence: 'Nobody asked why.',
      hookRationale: 'The silence.',
    }
    // Anchored on parts of sentences, as a model may mark them: found inside the revised text.
    const onRevisedStillThere = {
      chapterIndex: 1,
      startSentence: 'the money went through Malta',
      endSentence: 'a single question',
      hookRationale: 'Still there.',
    }
    await setShortsCandidates(db, scriptId, [onUnchanged, onRevised, onRevisedStillThere])
    // The revision rewrites chapter 2's closing sentence, the candidate's end.
    const revised = `${AUTOMATIC_SENTENCE} Nobody asked a single question.`

    const { result, ctx } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
      steps: [
        {
          id: 'review-r1-revise-1',
          handler: () => ({ ok: true, contentMd: revised, spoken: revised }),
        },
      ],
    })

    expect(result).toMatchObject({ outcome: 'reviewed', changedChapters: [1] })
    // Dropped in a step of its own, before the notices are written.
    const ids = stepIds(ctx)
    expect(ids.indexOf('drop-stale-shorts')).toBeGreaterThan(-1)
    expect(ids.indexOf('drop-stale-shorts')).toBeLessThan(ids.indexOf('finish-review'))
    expect((await scriptRow()).script.shortsCandidates).toEqual([onUnchanged, onRevisedStillThere])
    expect(await listProjectNotices(db, projectId)).toContainEqual(
      expect.objectContaining({
        subject: 'script',
        kind: 'dropped',
        message:
          '1 Shorts candidate was dropped because the recheck changed its text. You can mark Shorts again from the Shorts stage if you need them.',
      }),
    )
  })

  it('leaves every Shorts candidate alone when the recheck changes no chapter', async () => {
    const candidate = {
      chapterIndex: 1,
      startSentence: AUTOMATIC_SENTENCE,
      endSentence: 'Nobody asked why.',
      hookRationale: 'The silence.',
    }
    await setShortsCandidates(db, scriptId, [candidate])

    const { result } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
    })

    // Mock revisions come back unchanged, so no chapter changes.
    expect(result).toMatchObject({ outcome: 'reviewed', changedChapters: [] })
    expect((await scriptRow()).script.shortsCandidates).toEqual([candidate])
    const written = await listProjectNotices(db, projectId)
    expect(written.some((notice) => notice.kind === 'dropped')).toBe(false)
  })

  it('leaves the mark for onFailure when the loop fails, and onFailure clears it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    reviewScript.mockImplementation(async () => {
      throw new NonRetriableError('the loop broke')
    })

    const { error } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
    })
    expect(JSON.stringify(error)).toContain('the loop broke')
    expect((await scriptRow()).script.reviewStartedAt).toBeInstanceOf(Date)

    // The harness does not run `onFailure`, so it is called as Inngest would.
    const opts = (
      scriptReview as unknown as { opts: { onFailure: (args: unknown) => Promise<void> } }
    ).opts
    await opts.onFailure({
      event: {
        data: { event: { data: { projectId, scriptId } }, error: { message: 'the loop broke' } },
      },
    })

    const after = await scriptRow()
    expect(after.script.reviewStartedAt).toBeNull()
    expect(after.script.status).toBe('self_checked')
    expect(recordStop).toHaveBeenCalledWith(
      target(),
      'stopped',
      expect.stringContaining('the loop broke'),
    )
  })

  it('clears the mark and says so when the loop stops at the budget limit', async () => {
    reviewScript.mockImplementation(async () => ({
      ok: false,
      gate: { gate: 'budget', message: 'Over budget on anthropic.' },
    }))

    const { result, ctx } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
    })

    expect(result).toMatchObject({ outcome: 'over-budget' })
    const ids = stepIds(ctx)
    expect(ids).toContain('review-over-budget')
    expect(ids).not.toContain('finish-review')
    const after = await scriptRow()
    expect(after.script.reviewStartedAt).toBeNull()
    expect(after.script.status).toBe('self_checked')
    expect(recordStop).toHaveBeenCalledWith(
      target(),
      'stopped',
      expect.stringContaining('stopped at the budget limit'),
    )
    expect(recordRepairs).not.toHaveBeenCalled()
    expect(recordNotices).not.toHaveBeenCalled()
  })

  it('reviews nothing for a script no longer waiting at its gate', async () => {
    await setScriptStatus(db, scriptId, 'approved')

    const { result } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
    })

    expect(result).toMatchObject({ outcome: 'not-at-gate' })
    expect(reviewScript).not.toHaveBeenCalled()
    const after = await scriptRow()
    expect(after.script.reviewStartedAt).toBeNull()
    expect(after.script.status).toBe('approved')
    expect(recordStop).toHaveBeenCalledWith(target(), 'stopped', expect.any(String))
  })

  it('reviews nothing when a newer script version has started', async () => {
    await createScriptVersion(db, projectId)

    const { result } = await new InngestTestEngine({ function: scriptReview }).execute({
      events: requested(),
    })

    expect(result).toMatchObject({ outcome: 'not-at-gate' })
    expect(reviewScript).not.toHaveBeenCalled()
    const [row] = await db.select().from(scripts).where(eq(scripts.id, scriptId))
    expect(row!.reviewStartedAt).toBeNull()
  })

  it('carries its singleton and is cancelled with its project', () => {
    const opts = (scriptReview as unknown as { opts: Record<string, unknown> }).opts
    expect(opts['singleton']).toEqual({ key: 'event.data.projectId', mode: 'cancel' })
    expect(opts['cancelOn']).toEqual([
      { event: 'project/cancelled', if: 'async.data.projectId == event.data.projectId' },
    ])
  })

  describe('a cancelled review (script-review-cancelled)', () => {
    const cancelled = (functionId: string, runId = '01CANCELLEDRUN') => [
      {
        name: 'inngest/function.cancelled',
        data: {
          run_id: runId,
          function_id: functionId,
          event: { name: 'script/review.requested', data: { projectId, scriptId } },
        },
      },
    ]

    it('clears the mark of the review that was cancelled', async () => {
      await setReviewStarted(db, scriptId)

      const { result } = await new InngestTestEngine({ function: scriptReviewCancelled }).execute({
        events: cancelled('boom-busters-script-review') as never,
      })

      expect(result).toMatchObject({ outcome: 'cleared', scriptId })
      expect((await scriptRow()).script.reviewStartedAt).toBeNull()
    })

    it("leaves another function's cancellation alone", async () => {
      await setReviewStarted(db, scriptId)

      const { result } = await new InngestTestEngine({ function: scriptReviewCancelled }).execute({
        events: cancelled('boom-busters-script-runner') as never,
      })

      expect(result).toMatchObject({ outcome: 'not-ours' })
      expect((await scriptRow()).script.reviewStartedAt).toBeInstanceOf(Date)
    })

    it('keeps the mark of the review that replaced the cancelled one', async () => {
      await setReviewStarted(db, scriptId)
      // The singleton cancelled the old run for a new one, which is live and holds the mark.
      await ensureRun(db, { inngestRunId: '01NEWERRUN', functionName: 'script-review', projectId })

      const { result } = await new InngestTestEngine({ function: scriptReviewCancelled }).execute({
        events: cancelled('boom-busters-script-review') as never,
      })

      expect(result).toMatchObject({ outcome: 'another-review-running' })
      expect((await scriptRow()).script.reviewStartedAt).toBeInstanceOf(Date)
    })
  })
})
