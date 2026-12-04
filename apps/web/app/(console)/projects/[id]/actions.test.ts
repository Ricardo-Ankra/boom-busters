// @vitest-environment node

import {
  claims,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  FIXTURE_CASE_ID,
  FIXTURE_PROJECT_ID,
  requireTestDatabase,
  saveChapter,
  saveDossier,
  seed,
} from '@boom-busters/db'
import { FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANSWER_CUT_OFF } from '@/lib/answer'
import { db } from '@/lib/db'
import { regenerateSection } from './actions'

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
    callLlm.mockResolvedValue({ text: 'By June 1999, nobody could say where the money had gone.' })
    expect(
      await regenerateSection(FIXTURE_PROJECT_ID, chapterId, SELECTION, 'Make it plainer'),
    ).toEqual({
      ok: true,
      proposal: 'By June 1999, nobody could say where the money had gone.',
      addedFacts: ['1999'],
    })
  })
})
