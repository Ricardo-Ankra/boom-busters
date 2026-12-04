import { describe, expect, it, vi } from 'vitest'
import {
  buildChapterRequest,
  MAX_OUTPUT_TOKENS,
  mockOutline,
  mockSelfCheck,
  mockShortsCandidates,
} from '@boom-busters/providers'
import { BudgetExceededError, FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import {
  craftCheckWith,
  draftChapterWith,
  draftOutlineWith,
  markShortsWith,
  reviewReviseWith,
  reviseChapterWith,
  seamCheckWith,
  selfCheckWith,
} from './script-answers'

const outlineInput = {
  bible: FIRST_CHANNEL_IN_USE,
  caseTitle: 'Case',
  dossierMd: 'The dossier.',
  claims: [],
  targetRuntimeMin: 10,
}
const chapter = {
  bible: FIRST_CHANNEL_IN_USE,
  chapterTitle: 'The audit',
  contentMd: 'The money was gone.',
  claims: [],
}
const chapters = [{ index: 0, title: 'The audit', contentMd: 'The money was gone. Nobody asked.' }]

describe('the script answers (decision 292)', () => {
  it('drafts the outline in one call when the answer is good, with what it repaired', async () => {
    const complete = vi.fn().mockResolvedValue({ text: JSON.stringify(mockOutline(10)) })
    const drafted = await draftOutlineWith(complete, outlineInput)
    expect(drafted.outline.chapters.length).toBeGreaterThan(1)
    expect(drafted.repairs).toEqual([])
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('reports a claim listed by two chapters as a repair, against the claim list it sent (decision 296)', async () => {
    const outline = mockOutline(10)
    const doubled = {
      ...outline,
      chapters: outline.chapters.map((chapter, index) => ({
        ...chapter,
        claims: index === 0 ? [] : index === 1 ? [1] : [1, 9],
      })),
    }
    const complete = vi.fn().mockResolvedValue({ text: JSON.stringify(doubled) })
    const drafted = await draftOutlineWith(complete, {
      ...outlineInput,
      claims: [{ id: 'c1', text: 'A claim.', sourceUrl: null, confidence: 'sourced' }],
    })
    expect(drafted.outline.chapters[1]!.claims).toEqual([1])
    expect(drafted.outline.chapters[2]!.claims).toEqual([])
    expect(drafted.repairs).toContainEqual({
      action: 'dropped',
      field: "chapter 3's claim 1",
      reason: 'already owned by chapter 2',
    })
    expect(drafted.repairs).toContainEqual({
      action: 'dropped',
      field: "chapter 3's claim 9",
      reason: 'the claim list ends at 1',
    })
  })

  it('asks for the outline once more with the reason, then stops the stage with it', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'not json at all' })
    const drafting = draftOutlineWith(complete, outlineInput)
    await expect(drafting).rejects.toBeInstanceOf(NonRetriableError)
    await expect(draftOutlineWith(complete, outlineInput)).rejects.toThrow(
      /^The outline could not be drafted: /,
    )
    expect(complete).toHaveBeenCalledTimes(4)
    expect(complete.mock.calls[1]![1]).toBe('retry: refused')
  })

  it('reads a self-check, and names the chapter when it stops', async () => {
    const good = vi
      .fn()
      .mockResolvedValue({ text: JSON.stringify(mockSelfCheck(chapter.contentMd)) })
    expect((await selfCheckWith(good, chapter)).warnings.length).toBeGreaterThan(0)

    const bad = vi.fn().mockResolvedValue({ text: 'not json at all' })
    await expect(selfCheckWith(bad, chapter)).rejects.toThrow(
      /^The self-check of "The audit" could not be read: /,
    )
    expect(bad).toHaveBeenCalledTimes(2)
  })

  it('marks the Shorts segments, and stops with the reason after two refusals', async () => {
    const good = vi
      .fn()
      .mockResolvedValue({ text: JSON.stringify({ candidates: mockShortsCandidates(chapters) }) })
    expect(await markShortsWith(good, { bible: FIRST_CHANNEL_IN_USE, chapters })).toEqual({
      candidates: mockShortsCandidates(chapters),
      repairs: [],
    })

    const bad = vi.fn().mockResolvedValue({ text: 'not json at all' })
    await expect(markShortsWith(bad, { bible: FIRST_CHANNEL_IN_USE, chapters })).rejects.toThrow(
      /^The Shorts segments could not be marked: /,
    )
    expect(bad).toHaveBeenCalledTimes(2)
  })

  it('returns what the repair changed beside the candidates (decision 293)', async () => {
    const [first] = mockShortsCandidates(chapters)
    const long = 'The auditor said no. ' + 'That is the whole scandal in one line. '.repeat(40)
    const complete = vi.fn().mockResolvedValue({
      text: JSON.stringify({ candidates: [{ ...first, hookRationale: long }] }),
    })

    const marked = await markShortsWith(complete, { bible: FIRST_CHANNEL_IN_USE, chapters })

    expect(marked.candidates).toHaveLength(1)
    expect(marked.candidates[0]!.startSentence).toBe(first!.startSentence)
    expect(marked.repairs).toEqual([{ action: 'trimmed', field: "candidate 1's hook" }])
    expect(complete).toHaveBeenCalledTimes(1)
  })
})

describe('the chapter draft (decision 293)', () => {
  const chapterInput = {
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Case',
    outline: mockOutline(10),
    chapterIndex: 1,
    previousChapters: [{ title: 'The audit', contentMd: 'The money was gone.' }],
    claims: [],
  }
  const request = buildChapterRequest(chapterInput)

  it('drafts a chapter in one call when the reply is whole', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'A whole chapter.' })
    expect(await draftChapterWith(complete, chapterInput)).toBe('A whole chapter.')
    expect(complete).toHaveBeenCalledTimes(1)
    expect(complete).toHaveBeenCalledWith(request, 'answer')
  })

  it('asks once more at double the budget when the chapter is cut off, and keeps none of the half', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({ text: 'By June the auditors could', truncated: true })
      .mockResolvedValueOnce({ text: 'By June the auditors could not find the money.' })
    expect(await draftChapterWith(complete, chapterInput)).toBe(
      'By June the auditors could not find the money.',
    )
    expect(complete.mock.calls[1]![0]).toEqual({
      ...request,
      maxTokens: Math.min(MAX_OUTPUT_TOKENS, request.maxTokens * 2),
    })
    expect(complete.mock.calls[1]![1]).toBe('retry: cut off')
  })

  it('stops the stage after a second cut-off, naming the chapter by its number', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'By June the auditors', truncated: true })
    const drafting = draftChapterWith(complete, chapterInput)
    await expect(drafting).rejects.toBeInstanceOf(NonRetriableError)
    await expect(drafting).rejects.toThrow(
      'Chapter 2 could not be drafted: the answer was cut off at its length limit',
    )
    expect(complete).toHaveBeenCalledTimes(2)
  })

  it('lets a budget stop through, for the runner to park on its gate', async () => {
    const over = new BudgetExceededError({
      provider: 'anthropic',
      operation: 'llm.scripting',
      budgetUsd: 30,
      monthSpendUsd: 29.9,
      estimateUsd: 0.4,
    })
    await expect(draftChapterWith(vi.fn().mockRejectedValue(over), chapterInput)).rejects.toBe(over)
  })
})

describe('the craft loop answers (decision 464)', () => {
  const craftInput = {
    bible: FIRST_CHANNEL_IN_USE,
    outline: mockOutline(10),
    chapterIndex: 1,
    claimCount: 0,
    previousChapters: [{ title: 'The audit', contentMd: 'The money was gone.' }],
    contentMd: 'The accounts were empty. And that was the lesson.',
  }
  const reviseInput = {
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Case',
    outline: mockOutline(10),
    chapterIndex: 1,
    previousChapters: [{ title: 'The audit', contentMd: 'The money was gone.' }],
    claims: [],
    draft: 'The accounts were empty. And that was the lesson.',
    findings: [
      {
        sentence: 'And that was the lesson.',
        problem: 'It ends on a moral.',
        fix: 'Stop earlier.',
      },
    ],
  }
  const over = new BudgetExceededError({
    provider: 'anthropic',
    operation: 'llm.scripting',
    budgetUsd: 30,
    monthSpendUsd: 29.9,
    estimateUsd: 0.4,
  })

  it('reads a craft check in one call', async () => {
    const complete = vi.fn().mockResolvedValue({ text: JSON.stringify({ findings: [] }) })
    expect(await craftCheckWith(complete, craftInput)).toEqual({
      ok: true,
      value: { findings: [] },
      calls: 1,
    })
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('returns a stop after two unreadable answers instead of throwing', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'not json at all' })
    const answer = await craftCheckWith(complete, craftInput)
    expect(answer.ok).toBe(false)
    expect(complete).toHaveBeenCalledTimes(2)
  })

  it('hands back the retry after an unreadable first answer with firstOnly, and makes only it with resume', async () => {
    const unreadable = vi.fn().mockResolvedValue({ text: 'not json at all' })
    const first = await craftCheckWith(unreadable, craftInput, { firstOnly: true })
    expect(unreadable).toHaveBeenCalledTimes(1)
    expect(first).toMatchObject({
      ok: false,
      calls: 1,
      retry: { call: 'retry: refused', issue: expect.any(String) },
    })
    const retry = first.ok ? undefined : first.retry
    expect(retry).toBeDefined()

    const good = vi.fn().mockResolvedValue({ text: JSON.stringify({ findings: [] }) })
    expect(await craftCheckWith(good, craftInput, { resume: retry! })).toEqual({
      ok: true,
      value: { findings: [] },
      calls: 2,
    })
    expect(good).toHaveBeenCalledTimes(1)
    expect(good.mock.calls[0]![1]).toBe('retry: refused')
  })

  it('revises on callForText and returns a stop after two cut-offs', async () => {
    const good = vi.fn().mockResolvedValue({ text: 'The accounts were empty.' })
    expect(await reviseChapterWith(good, reviseInput)).toEqual({
      ok: true,
      value: 'The accounts were empty.',
      calls: 1,
    })
    const cut = vi.fn().mockResolvedValue({ text: 'The accounts', truncated: true })
    const answer = await reviseChapterWith(cut, reviseInput)
    expect(answer.ok).toBe(false)
    expect(cut).toHaveBeenCalledTimes(2)
    expect(cut.mock.calls[1]![1]).toBe('retry: cut off')
  })

  it('lets a budget stop through', async () => {
    const complete = vi.fn().mockRejectedValue(over)
    await expect(craftCheckWith(complete, craftInput)).rejects.toBe(over)
    await expect(reviseChapterWith(complete, reviseInput)).rejects.toBe(over)
  })
})

describe('the review loop answers (spec 2.4)', () => {
  const seamInput = {
    bible: FIRST_CHANNEL_IN_USE,
    outline: mockOutline(6),
    chapters: [
      { index: 0, title: 'The audit', contentMd: 'The money was gone.' },
      { index: 1, title: 'The fall', contentMd: 'The shares collapsed.' },
    ],
  }
  const finding = (chapterIndex: number) => ({
    chapterIndex,
    kind: 'hand-off',
    sentence: 'The money was gone.',
    problem: 'It ends on a summary.',
    fix: 'End on the fact that opens the fall.',
  })

  it('reads a seam check and drops a finding on a chapter the script does not have', async () => {
    const complete = vi
      .fn()
      .mockResolvedValue({ text: JSON.stringify({ findings: [finding(0), finding(5)] }) })
    const answer = await seamCheckWith(complete, seamInput)
    expect(answer).toMatchObject({ ok: true, value: { findings: [finding(0)] } })
  })

  it('hands back the seam retry with firstOnly', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'not json at all' })
    const first = await seamCheckWith(complete, seamInput, { firstOnly: true })
    expect(complete).toHaveBeenCalledTimes(1)
    expect(first).toMatchObject({ ok: false, retry: { call: 'retry: refused' } })
  })

  it('revises a chapter against its review findings as plain text', async () => {
    const complete = vi.fn().mockResolvedValue({ text: 'The accounts were empty.' })
    const answer = await reviewReviseWith(complete, {
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Case',
      outline: mockOutline(10),
      chapterIndex: 1,
      previousChapters: [],
      claims: [],
      draft: 'The accounts were empty. And that was the lesson.',
      findings: [{ sentence: 'And that was the lesson.', kind: 'craft', message: 'A moral.' }],
    })
    expect(answer).toEqual({ ok: true, value: 'The accounts were empty.', calls: 1 })
    const request = complete.mock.calls[0]![0] as { messages: { content: string }[] }
    expect(request.messages.at(-1)!.content).toContain(
      '"And that was the lesson." (craft): A moral.',
    )
  })
})
