// @vitest-environment node

import {
  claims,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  ensureRun,
  FIXTURE_CASE_ID,
  FIXTURE_PROJECT_ID,
  getLatestScript,
  requireTestDatabase,
  saveChapter,
  saveDossier,
  scripts,
  seed,
  setReviewStarted,
  setRunStatus,
  setScriptStatus,
  truncateRunMirror,
} from '@boom-busters/db'
import { FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANSWER_CUT_OFF } from '@/lib/answer'
import { db } from '@/lib/db'
import {
  regenerateSection,
  reorderScriptChapters,
  requestScriptReview,
  scriptReviewStatus,
} from './actions'

/**
 * The Regenerate button's rewrite (decision 293) against the test database:
 * plain text on `callForText`, so a passage cut off at its budget is asked
 * once more at double it, and half a passage never reaches the diff view.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))
const inngest = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({
  inngest: { send: (...args: unknown[]) => inngest.send(...args) },
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const SELECTION = 'By June, the auditors could not find the money anywhere at all.'

describeDb('regenerateSection (decision 293)', () => {
  let chapterId = ''

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    await seed(db)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: `${SELECTION} EY refused to sign the accounts at the end of that month.`,
      estRuntimeSec: 20,
    })
    chapterId = chapter.id
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('asks once more at double the budget when the passage is cut off, and proposes none of the half', async () => {
    callLlm
      .mockResolvedValueOnce({ text: 'By June, the auditors', truncated: true })
      .mockResolvedValueOnce({ text: '  By June, nobody could say where the money had gone.  ' })

    expect(
      await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer'),
    ).toEqual({ ok: true, proposal: 'By June, nobody could say where the money had gone.' })

    const [first, second] = callLlm.mock.calls
    expect(first![1]).toEqual({ projectId: FIXTURE_PROJECT_ID, channelId: FIRST_CHANNEL_ID })
    expect(second![0].maxTokens).toBe(first![0].maxTokens * 2)
    expect(second![1]).toEqual({
      projectId: FIXTURE_PROJECT_ID,
      channelId: FIRST_CHANNEL_ID,
      purpose: 'retry: cut off',
    })
  })

  it('sends an alleged claim with its ALLEGED marker, so the rewrite cannot state it as fact', async () => {
    await db.update(claims).set({ legalStatus: 'alleged' })
    callLlm.mockResolvedValue({ text: 'By June, nobody could say where the money had gone.' })

    await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer')

    expect(JSON.stringify(callLlm.mock.calls[0]![0])).toContain('ALLEGED, not ruled')
  })

  it('returns the reason for the toast after a second cut-off', async () => {
    callLlm.mockResolvedValue({ text: 'By June, the auditors', truncated: true })

    expect(
      await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer'),
    ).toEqual({ ok: false, error: ANSWER_CUT_OFF })
    expect(callLlm).toHaveBeenCalledTimes(2)
  })

  it("sends the dossier's scenes with the passage", async () => {
    callLlm.mockResolvedValue({ text: 'By June, nobody could say where the money had gone.' })
    const project = await createProjectFromCase(db, {
      caseId: FIXTURE_CASE_ID,
      title: 'Scenes test',
    })
    try {
      await saveDossier(db, {
        projectId: project.id,
        contentMd: '## Timeline\n- 2020-06 \u2014 EY refuses to sign the accounts.\n',
        claims: [],
      })
      const script = await createScriptVersion(db, project.id)
      const chapter = await saveChapter(db, {
        scriptId: script.id,
        index: 0,
        title: 'The audit',
        contentMd: `${SELECTION} EY refused to sign the accounts.`,
        estRuntimeSec: 20,
      })
      await regenerateSection(project.id, chapter.id, SELECTION, 'Make it plainer')
    } finally {
      await deleteProject(db, project.id)
    }
    const sent = callLlm.mock.calls[0]![0] as { messages: { content: string }[] }
    expect(sent.messages[0]!.content).toContain('Scenes:\n[S1]')
  })

  it('rewrites with no scenes when the dossier is gone', async () => {
    callLlm.mockResolvedValue({ text: 'By June, nobody could say where the money had gone.' })
    const project = await createProjectFromCase(db, {
      caseId: FIXTURE_CASE_ID,
      title: 'No dossier test',
    })
    try {
      const script = await createScriptVersion(db, project.id)
      const chapter = await saveChapter(db, {
        scriptId: script.id,
        index: 0,
        title: 'The audit',
        contentMd: `${SELECTION} EY refused to sign the accounts.`,
        estRuntimeSec: 20,
      })
      expect(await regenerateSection(project.id, chapter.id, SELECTION, 'Make it plainer')).toEqual(
        { ok: true, proposal: 'By June, nobody could say where the money had gone.' },
      )
    } finally {
      await deleteProject(db, project.id)
    }
    const sent = callLlm.mock.calls[0]![0] as { messages: { content: string }[] }
    expect(sent.messages[0]!.content).toMatch(/Scenes:\nNo scenes\.$/)
  })

  it('refuses a rewrite that repeats the rest of the chapter, and changes nothing', async () => {
    callLlm.mockResolvedValue({
      text: `By June, nobody could say where the money had gone. EY refused to sign the accounts at the end of that month.`,
    })
    expect(
      await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer'),
    ).toEqual({
      ok: false,
      error: 'The rewrite repeats text from elsewhere in the chapter; nothing changed.',
    })
  })

  it('names a year the rewrite adds', async () => {
    callLlm.mockResolvedValue({ text: 'By June 2031, nobody could say where the money had gone.' })
    expect(
      await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer'),
    ).toEqual({
      ok: true,
      proposal: 'By June 2031, nobody could say where the money had gone.',
      addedFacts: ['2031'],
    })
  })

  it('does not name a year the dossier scenes hold', async () => {
    // The seeded dossier's timeline has "1999 - Wirecard AG founded in Munich".
    callLlm.mockResolvedValue({ text: 'By June 1999, nobody could say where the money had gone.' })
    expect(
      await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer'),
    ).toEqual({ ok: true, proposal: 'By June 1999, nobody could say where the money had gone.' })
  })
})

describeDb('requestScriptReview and scriptReviewStatus (spec 3.4)', () => {
  let projectId = ''
  let scriptId = ''

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    projectId = (
      await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Recheck request (unit)' })
    ).id
    const script = await createScriptVersion(db, projectId)
    scriptId = script.id
    await saveChapter(db, {
      scriptId,
      index: 0,
      title: 'The audit',
      contentMd: 'EY refused to sign the accounts.',
      estRuntimeSec: 10,
    })
    await setScriptStatus(db, scriptId, 'self_checked')
    // The script stage's runner, parked at its gate.
    const runId = await ensureRun(db, {
      inngestRunId: `script-${projectId}`,
      functionName: 'script-runner',
      projectId,
      stage: 'script',
    })
    await setRunStatus(db, runId, 'awaiting_gate')
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
  })

  const markOf = async () => (await getLatestScript(db, projectId))!.script.reviewStartedAt

  it('sends script/review.requested once for a script waiting at its gate, and marks it busy', async () => {
    expect(await requestScriptReview(projectId, scriptId)).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledTimes(1)
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'script/review.requested',
        data: { projectId, scriptId },
      }),
    )
    // Marked before the function's own first step runs, so the first poll
    // cannot read "not running" and the editor is locked at once.
    expect(await markOf()).not.toBeNull()
    expect(await scriptReviewStatus(projectId, scriptId)).toEqual({ running: true })
  })

  it('refuses an approved script', async () => {
    await setScriptStatus(db, scriptId, 'approved')
    expect(await requestScriptReview(projectId, scriptId)).toEqual({
      ok: false,
      error: 'The script can be rechecked only while it waits for your approval',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses while the script stage has no run waiting at its gate', async () => {
    await truncateRunMirror(db)
    const result = await requestScriptReview(projectId, scriptId)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/not waiting at its gate/)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses while a recheck is already running', async () => {
    await setReviewStarted(db, scriptId)
    expect(await requestScriptReview(projectId, scriptId)).toEqual({
      ok: false,
      error: 'A recheck is already running',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses a script that is not the current version', async () => {
    const newer = await createScriptVersion(db, projectId)
    const result = await requestScriptReview(projectId, scriptId)
    expect(result).toEqual({
      ok: false,
      error: 'That script is not the current one for this project',
    })
    expect(newer.id).not.toBe(scriptId)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('clears the mark and says so when the event cannot be sent', async () => {
    inngest.send.mockRejectedValue(new Error('no inngest'))
    const result = await requestScriptReview(projectId, scriptId)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Could not reach Inngest/)
    expect(await markOf()).toBeNull()
  })

  it('reports not running for a script with no mark, and for a mark older than 20 minutes', async () => {
    expect(await scriptReviewStatus(projectId, scriptId)).toEqual({ running: false })
    await setReviewStarted(db, scriptId)
    expect(await scriptReviewStatus(projectId, scriptId)).toEqual({ running: true })
    await db
      .update(scripts)
      .set({ reviewStartedAt: new Date(Date.now() - 21 * 60_000) })
      .where(eq(scripts.id, scriptId))
    expect(await scriptReviewStatus(projectId, scriptId)).toEqual({ running: false })
  })

  it('refuses to reorder the chapters while a recheck is running', async () => {
    const second = await saveChapter(db, {
      scriptId,
      index: 1,
      title: 'The fall',
      contentMd: 'The shares collapsed in nine days.',
      estRuntimeSec: 10,
    })
    const first = (await getLatestScript(db, projectId))!.chapters[0]!.id
    await setReviewStarted(db, scriptId)

    expect(await reorderScriptChapters(projectId, scriptId, [second.id, first])).toEqual({
      ok: false,
      error: 'A recheck is running',
    })
    const order = (await getLatestScript(db, projectId))!.chapters.map((chapter) => chapter.id)
    expect(order).toEqual([first, second.id])
  })

  it('refuses a malformed id', async () => {
    expect((await requestScriptReview('nope', scriptId)).ok).toBe(false)
    expect(await scriptReviewStatus('nope', scriptId)).toEqual({ running: false })
  })
})
