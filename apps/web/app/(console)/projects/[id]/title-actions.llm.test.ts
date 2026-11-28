// @vitest-environment node

import {
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  insertShort,
  listTitleCandidates,
  publishRecords,
  requireTestDatabase,
  saveChapter,
  scripts,
  seed,
  shorts,
} from '@boom-busters/db'
import { DEFAULT_SETTINGS, EMPTY_BIBLE, FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FROZEN_BIBLE_INCOMPLETE_MESSAGE } from '@/lib/bible-gate'
import { db } from '@/lib/db'
import { suggestTitles } from './title-actions'

/**
 * Suggesting titles with the model called for real (mocked at the seam), so
 * the drafting the title actions share is covered: at most two calls, a
 * cut-off answer asked once more at double the budget, half a list never
 * offered, the claim list as the ground, a Short written from its clip.
 * `title-actions.test.ts` covers the same actions in mock-provider mode.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const HALF = '{"titles": ["The audit that said no to the mon'
const TITLES = ['The audit that said no to the money', 'Nine days from a record high to nothing']
const WHOLE = JSON.stringify({ titles: TITLES })

describeDb('suggesting titles with the model', () => {
  let chapterId = ''

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
    await seed(db)
    // A record another suite scheduled would refuse the edit.
    await db.delete(publishRecords)
    await db.delete(scripts)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: '[pause] EY refused to sign the accounts.\n\nThe shares collapsed in nine days.',
      estRuntimeSec: 12,
    })
    chapterId = chapter.id
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await db.delete(publishRecords)
    await db.delete(scripts)
  })

  async function masterTitles(): Promise<string[]> {
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    return (await listTitleCandidates(db, record.id)).map((row) => row.text)
  }

  it('asks once more at double the budget when the titles are cut off, and offers none of the half', async () => {
    callLlm
      .mockResolvedValueOnce({ text: HALF, truncated: true })
      .mockResolvedValueOnce({ text: WHOLE })

    expect(await suggestTitles('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

    const [first, second] = callLlm.mock.calls
    expect(first![1]).toEqual({
      projectId: FIXTURE_PROJECT_ID,
      channelId: FIRST_CHANNEL_ID,
      estimateOutputTokens: 500,
    })
    expect(second![0].maxTokens).toBe(first![0].maxTokens * 2)
    expect(second![1]).toEqual({
      projectId: FIXTURE_PROJECT_ID,
      channelId: FIRST_CHANNEL_ID,
      purpose: 'retry: cut off',
    })
    expect((await masterTitles()).sort()).toEqual([...TITLES].sort())
  })

  it('stops after a second cut-off with the reason, and offers nothing', async () => {
    callLlm.mockResolvedValue({ text: HALF, truncated: true })

    expect(await suggestTitles('master', FIXTURE_PROJECT_ID)).toEqual({
      ok: false,
      error: 'The titles could not be generated: the answer was cut off at its length limit',
    })
    expect(callLlm).toHaveBeenCalledTimes(2)
    expect(await masterTitles()).toEqual([])
  })

  it.each(['', '1'])(
    'refuses a project frozen to an incomplete bible with the gate message and no call (MOCK_PROVIDERS=%j)',
    async (mock) => {
      vi.stubEnv('MOCK_PROVIDERS', mock)
      const channel = await createChannel(db, {
        name: 'Blank channel',
        handle: null,
        slug: `blank-${Math.random().toString(36).slice(2, 8)}`,
        settings: DEFAULT_SETTINGS,
        bible: EMPTY_BIBLE,
      })
      const kase = await createCase(db, { channelId: channel.id, title: 'T', category: 'collapse' })
      const blank = await createProjectFromCase(db, { caseId: kase.id, title: 'T' })

      expect(await suggestTitles('master', blank.id)).toEqual({
        ok: false,
        error: FROZEN_BIBLE_INCOMPLETE_MESSAGE,
      })
      expect(callLlm).not.toHaveBeenCalled()
    },
  )

  it('grounds the titles in the claim list', async () => {
    callLlm.mockResolvedValueOnce({ text: WHOLE })
    expect(await suggestTitles('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    const request = callLlm.mock.calls[0]![0] as { system: string; messages: { content: string }[] }
    expect(request.system).toMatch(/early pitch/)
    expect(request.messages.map((m) => m.content).join('\n')).toContain(
      'Wirecard AG filed for insolvency',
    )
    // An unverified claim is no ground for a title (decision 303, review).
    expect(request.messages.map((m) => m.content).join('\n')).not.toContain(
      'Jan Marsalek is alleged to have maintained contacts',
    )
  })

  it("writes a Short's titles from the clip, not the film's opening", async () => {
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Nine days',
      segmentRef: { chapterId, fromParagraph: 1, toParagraph: 1 },
    })
    try {
      callLlm.mockResolvedValueOnce({ text: WHOLE })
      expect(await suggestTitles('short', short.id)).toEqual({ ok: true })
      const sent = (callLlm.mock.calls[0]![0] as { messages: { content: string }[] }).messages
        .map((m) => m.content)
        .join('\n')
      expect(sent).toContain('What this Short says:\nThe shares collapsed in nine days.')
      // The film's opening is another paragraph; it is not this Short.
      expect(sent).not.toContain('EY refused to sign the accounts')
    } finally {
      await db.delete(shorts).where(eq(shorts.id, short.id))
    }
  })
})
