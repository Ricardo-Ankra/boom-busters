// @vitest-environment node

import {
  cases,
  channelBibles,
  channelForProject,
  channels,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  getPublishRecord,
  insertShort,
  listTitleCandidates,
  projects,
  publishRecords,
  requireTestDatabase,
  saveChapter,
  scripts,
  seed,
  shorts,
  vidiqCredits,
} from '@boom-busters/db'
import type * as DbModule from '@boom-busters/db'
import { DEFAULT_SETTINGS, EMPTY_BIBLE, FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import type { SearchBrief } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FROZEN_BIBLE_INCOMPLETE_MESSAGE } from '@/lib/bible-gate'
import { db } from '@/lib/db'
import type * as VidiqSpendModule from '@/lib/vidiq-spend'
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
// Each writing answer is followed by the fact check (decision 579), which passes
// everything here and is kept out of `callLlm`'s count: `lib/title-steps.test.ts` covers it.
const passEvery = vi.hoisted(() => (request: { messages: { content: string }[] }) => {
  const listed = request.messages.at(-1)!.content.match(/^\d+\. /gm) ?? []
  return {
    text: JSON.stringify({ verdicts: listed.map((_, i) => ({ n: i + 1, ok: true, reason: '' })) }),
  }
})
vi.mock('@/lib/llm', () => ({
  callLlm: async (request: { system: string; messages: { content: string }[] }, meta: unknown) =>
    request.system.startsWith('You check YouTube') ? passEvery(request) : callLlm(request, meta),
}))
// No test in this file may reach VidIQ, whatever credential the database holds:
// both ways to a request (a spend and a bare client) refuse.
vi.mock('@/lib/vidiq-spend', async (importOriginal) => {
  const original = await importOriginal<typeof VidiqSpendModule>()
  return {
    ...original,
    spendVidiq: vi.fn(async () => {
      throw new Error('VidIQ is not called from this suite')
    }),
    withVidiqClient: vi.fn(async () => {
      throw new Error('VidIQ is not called from this suite')
    }),
  }
})
const credentialSeam = vi.hoisted(() => ({ fail: false }))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const original = await importOriginal<typeof DbModule>()
  return {
    ...original,
    vidiqCredential: (...args: Parameters<typeof original.vidiqCredential>) => {
      if (credentialSeam.fail) throw new Error('the credential store is down')
      return original.vidiqCredential(...args)
    },
  }
})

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
    credentialSeam.fail = false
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

  const keyword = (word: string) => ({
    keyword: word,
    volume: 50,
    competition: 40,
    overall: 50,
    estimatedMonthlySearch: 1000,
    growthPct: 0,
  })
  const BRIEF: SearchBrief = {
    subject: 'Wirecard',
    measuredAt: '2026-11-02T12:00:00.000Z',
    targetKeyword: keyword('wirecard scandal'),
    secondaryKeywords: [keyword('wirecard documentary')],
    searchedQuestions: [],
    outliers: [],
    titlePatterns: [],
    toldAlready: [],
    angleOptions: [],
    chosenAngle: null,
    formatKey: null,
    fit: null,
    searchedTitles: [],
    otherLanguages: [],
    recommendedAngle: null,
    recommendationReason: null,
    ownAngle: false,
  }

  /** A project on a channel of its own, so the shared fixture is only read; dropped in `finally`. */
  async function withOwnProject(
    options: { brief: boolean; fixedLines?: boolean; chapter?: string },
    body: (projectId: string) => Promise<void>,
  ): Promise<void> {
    const { bible } = await channelForProject(db, FIXTURE_PROJECT_ID)
    const format = options.fixedLines
      ? { ...bible.formats[0]!, introLine: 'Settle in.', outroLine: 'Sleep well.' }
      : bible.formats[0]!
    const channel = await createChannel(db, {
      name: 'Title drafting channel',
      handle: null,
      slug: `title-drafting-${Math.random().toString(36).slice(2, 10)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...bible, formats: [format] },
    })
    const kase = await createCase(db, {
      channelId: channel.id,
      title: 'Wirecard',
      category: 'collapse',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })
    try {
      if (options.brief) {
        await db.update(projects).set({ searchBrief: BRIEF }).where(eq(projects.id, project.id))
      }
      if (options.chapter !== undefined) {
        const script = await createScriptVersion(db, project.id)
        await saveChapter(db, {
          scriptId: script.id,
          index: 0,
          title: 'The audit',
          contentMd: options.chapter,
          estRuntimeSec: 12,
        })
      }
      await body(project.id)
    } finally {
      await db.delete(vidiqCredits).where(eq(vidiqCredits.projectId, project.id))
      await db.delete(publishRecords).where(eq(publishRecords.channelId, channel.id))
      await deleteProject(db, project.id)
      await db.delete(cases).where(eq(cases.id, kase.id))
      await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, channel.id))
      await db.delete(channelBibles).where(eq(channelBibles.channelId, channel.id))
      await db.delete(channels).where(eq(channels.id, channel.id))
    }
  }

  it('the search brief reaches the titles request', async () => {
    await withOwnProject({ brief: true }, async (projectId) => {
      callLlm.mockResolvedValueOnce({ text: WHOLE })
      expect(await suggestTitles('master', projectId)).toEqual({ ok: true })
      const request = callLlm.mock.calls[0]![0] as { system: string }
      expect(request.system).toContain('At least half the titles contain "wirecard scandal"')
    })
  })

  it("the titles request reads the first paragraph after the format's fixed line", async () => {
    await withOwnProject(
      {
        brief: false,
        fixedLines: true,
        chapter: 'Settle in.\n\nA billion euros was never there.\n\nSleep well.',
      },
      async (projectId) => {
        callLlm.mockResolvedValueOnce({ text: WHOLE })
        expect(await suggestTitles('master', projectId)).toEqual({ ok: true })
        const request = JSON.stringify(callLlm.mock.calls[0]![0])
        expect(request).toContain('A billion euros was never there.')
        expect(request).not.toContain('Settle in.')
      },
    )
  })

  it('a credential that cannot be read is said in a note and costs nothing', async () => {
    await withOwnProject({ brief: true }, async (projectId) => {
      callLlm.mockResolvedValueOnce({ text: WHOLE })
      credentialSeam.fail = true
      expect(await suggestTitles('master', projectId)).toEqual({ ok: true })
      const record = await ensurePublishRecord(db, 'master', projectId)
      expect((await listTitleCandidates(db, record.id)).map((row) => row.text).sort()).toEqual(
        [...TITLES].sort(),
      )
      expect((await listTitleCandidates(db, record.id)).every((row) => row.score === null)).toBe(
        true,
      )
      expect((await getPublishRecord(db, 'master', projectId))?.metadata).toMatchObject({
        titleScoreNote: 'VidIQ did not score the titles: the credential store is down',
      })
      const bought = await db
        .select()
        .from(vidiqCredits)
        .where(eq(vidiqCredits.projectId, projectId))
      expect(bought).toHaveLength(0)
    })
  })
})
