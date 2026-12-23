// @vitest-environment node
import type * as Db from '@boom-busters/db'
import type { LLMTaskRequest, ScriptClaim } from '@boom-busters/providers'
import {
  BudgetExceededError,
  defaultFormat,
  FIRST_CHANNEL_IN_USE,
  OPENING_RUNS_ON,
  RECORD_WORD,
  type ChannelFormat,
  type GutterWarning,
  type Outline,
} from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StepBridgeJob, StepRunner } from './bridge-jobs'
import { reviewScript, type ReviewInput } from './script-review'
import { closingCodeStep, reviseStep, targetLengthRefusal } from './script-review-steps'

/**
 * The review loop (spec 2.4) with its steps run inline: `answered` and `run`
 * call each body at once and record the step id, the model is a stub that
 * answers by request, and the database calls are spies.
 */

const { channelForProject, getProject, editChapter, setChapterWarnings } = vi.hoisted(() => ({
  channelForProject: vi.fn(),
  getProject: vi.fn(),
  editChapter: vi.fn(),
  setChapterWarnings: vi.fn(),
}))
vi.mock('@boom-busters/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  channelForProject: (...args: unknown[]) => channelForProject(...args),
  getProject: (...args: unknown[]) => getProject(...args),
  editChapter: (...args: unknown[]) => editChapter(...args),
  setChapterWarnings: (...args: unknown[]) => setChapterWarnings(...args),
}))
const complete = vi.hoisted(() => vi.fn())
vi.mock('@/lib/answer-call', () => ({ completeForProject: () => complete }))
const dossier = vi.hoisted(() => ({ scenes: [] as string[], cast: [] as string[] }))
vi.mock('@/lib/dossier-scenes', () => ({
  scenesForProject: async () => dossier.scenes,
  dossierSources: async () => dossier,
}))

// ---------------------------------------------------------------------------
// The script
// ---------------------------------------------------------------------------

const UNSOURCED = 'Halvorsen paid the crew in cash.'
const CLERKS = 'Clerks started to whisper in corridors.'
const VAULT = 'The vault filled faster than the books.'

const CHAPTER_TEXTS = [
  'The factory opened on a cold morning. Workers lined up at the gate. Nobody knew the owner yet. The smoke rose over the river.',
  'The first orders came from the coast. Trucks left before dawn each day. The ledgers grew thick with promises. Then the payments slowed.',
  `${UNSOURCED} The bank asked no questions at first. ${VAULT} ${CLERKS}`,
  [
    'Winter came early that year.',
    'The gates stayed shut for weeks.',
    'Snow piled against the loading doors.',
    'Families waited in the cold for news.',
    'A letter arrived from the city.',
    'It promised help that never came.',
    'The foreman read it aloud twice.',
    'Some men left for the mines.',
    'Others stayed and mended the roof.',
    'By spring the river had flooded.',
    'Water reached the lower offices.',
    'Old files floated out into the yard.',
    'Children gathered the soaked pages.',
    'Nobody could read the ink anymore.',
    'The records of those years were gone.',
    'Only the stories of the workers remained.',
  ].join(' '),
]

const outline: Outline = {
  centralQuestion: 'Where did the wages go?',
  storylines: ['The money'],
  chapters: CHAPTER_TEXTS.map((_, index) => ({
    title: `Chapter ${index + 1}`,
    beat: 'What happened next at the factory.',
    storyline: 'The money',
    claims: [],
    question: '',
    withhold: '',
    stakes: 'The wages.',
    constraints: '',
    // No per-chapter length target; the final chapter keeps its close allowance.
    targetWords: 0,
  })),
} as Outline

const claims: ScriptClaim[] = [
  {
    id: 'claim-1',
    text: 'The factory paid its workers late.',
    sourceUrl: null,
    confidence: 'high',
    quotes: ['wages were paid weeks late'],
  },
]

function input(over: Partial<ReviewInput> = {}): ReviewInput {
  return {
    projectId: 'project-1',
    scriptId: 'script-1',
    source: 'run',
    outline,
    claims,
    chapters: CHAPTER_TEXTS.map((contentMd, index) => ({
      index,
      title: `Chapter ${index + 1}`,
      chapterId: `ch-${index}`,
      contentMd,
    })),
    craftLeft: {},
    protectedSentences: [],
    mocked: false,
    ...over,
  }
}

function withFormat(format: ChannelFormat) {
  channelForProject.mockResolvedValue({
    channelId: '01J00000000000000000000CH1',
    name: 'Test',
    handle: null,
    slug: 'first',
    settings: {},
    bibleId: 'bible-1',
    bibleVersion: 1,
    formatKey: format.key,
    format,
    ...FIRST_CHANNEL_IN_USE,
  })
}

// ---------------------------------------------------------------------------
// The model stub
// ---------------------------------------------------------------------------

type Flag = (text: string) => GutterWarning[]
type Revise = (draft: string, call: number) => string

const model = {
  flag: (() => []) as Flag,
  revise: ((draft) => draft) as Revise,
  craftFindings: [] as { sentence: string; problem: string; fix: string }[],
  /** The verify's answer: the 1-based notes whose problem remains, with their sentence. */
  verify: (() => []) as (text: string) => { note: number; sentence: string }[],
  verifies: [] as string[],
  seam: (() => []) as (script: string) => unknown[],
  requests: [] as LLMTaskRequest[],
  revisions: [] as string[],
}

const lastMessage = (request: LLMTaskRequest): string =>
  String(request.messages[request.messages.length - 1]?.content ?? '')

const isSelfCheck = (r: LLMTaskRequest) => r.system.startsWith("You are the script's reviewer")
const isCraft = (r: LLMTaskRequest) =>
  r.system.startsWith('You are the script editor, not the writer')
const isVerify = (r: LLMTaskRequest) => r.system.startsWith('You are verifying a revision')
const isSeam = (r: LLMTaskRequest) => r.system.includes('reading the finished script')
const isRevision = (r: LLMTaskRequest) => lastMessage(r).startsWith('Revise this draft once')

function answer(request: LLMTaskRequest): string {
  if (isSelfCheck(request)) {
    const text = lastMessage(request).replace(/^Chapter "[^"]*":\n\n/, '')
    return JSON.stringify({ warnings: model.flag(text) })
  }
  if (isVerify(request)) {
    const message = lastMessage(request)
    model.verifies.push(message)
    const results = model.verify(message).map(({ note, sentence }) => ({
      note,
      remains: true,
      sentence,
      message: '',
    }))
    return JSON.stringify({ results })
  }
  if (isCraft(request)) return JSON.stringify({ findings: model.craftFindings })
  if (isSeam(request)) return JSON.stringify({ findings: model.seam(lastMessage(request)) })
  if (isRevision(request)) {
    const message = lastMessage(request)
    const draft = message.slice(
      message.indexOf('The draft:\n\n') + 'The draft:\n\n'.length,
      message.indexOf('\n\nThe findings:'),
    )
    model.revisions.push(message)
    return model.revise(draft, model.revisions.length)
  }
  throw new Error(`unexpected request: ${request.system.slice(0, 60)}`)
}

const revisionsOf = (sentence: string) => model.revisions.filter((m) => m.includes(sentence))

// ---------------------------------------------------------------------------
// Inline steps
// ---------------------------------------------------------------------------

let steps: string[] = []
const run: StepRunner = async (id, fn) => {
  steps.push(id)
  return fn()
}
const answered = async <T>(
  id: string,
  _what: string,
  body: (job: StepBridgeJob) => Promise<T>,
): Promise<T> => {
  steps.push(id)
  return body({ scope: `run-1/${id}`, startedAt: 0 })
}

const stored = (chapterId: string): GutterWarning[] => {
  const call = setChapterWarnings.mock.calls.find((c) => c[1] === chapterId)
  if (!call) throw new Error(`no warnings saved for ${chapterId}`)
  return call[2] as GutterWarning[]
}

const flagging =
  (...sentences: string[]): Flag =>
  (text) =>
    sentences
      .filter((sentence) => text.includes(sentence))
      .map((sentence) => ({
        kind: 'unsourced-claim' as const,
        sentence,
        message: 'No claim names who paid the crew.',
      }))

beforeEach(() => {
  steps = []
  dossier.scenes = []
  dossier.cast = []
  model.flag = () => []
  model.revise = (draft) => draft
  model.craftFindings = []
  model.verify = () => []
  model.verifies = []
  model.seam = () => []
  model.requests = []
  model.revisions = []
  complete.mockReset()
  complete.mockImplementation(async (request: LLMTaskRequest) => {
    model.requests.push(request)
    return { text: answer(request) }
  })
  channelForProject.mockReset()
  withFormat(defaultFormat())
  getProject.mockReset()
  getProject.mockResolvedValue({ id: 'project-1', title: 'The factory', targetRuntimeMin: 0 })
  editChapter.mockReset()
  // A saved row: the stored text was what the review revised.
  editChapter.mockResolvedValue({ id: 'saved' })
  setChapterWarnings.mockReset()
  setChapterWarnings.mockResolvedValue(undefined)
})

/** Every reason a stored warning may give for surviving the loop. */
const SURVIVOR_REASON =
  /\((length|your edit; not changed automatically|style note; left for you|the automatic fix was refused: .+|the chapter changed while rechecking; left as you wrote it|tried once|tried twice|tried \d+ times|found in the last check)\)$/

// Whatever the scenario, no stored warning reaches the owner without its reason.
afterEach(() => {
  for (const call of setChapterWarnings.mock.calls) {
    for (const warning of call[2] as GutterWarning[]) {
      expect(warning.message, `${String(call[1])}: ${warning.message}`).toMatch(SURVIVOR_REASON)
    }
  }
})

describe('reviewScript', () => {
  it('fixes one unsourced sentence in round 1 and rechecks only that chapter in round 2', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) => draft.replace(`${UNSOURCED} `, '')

    const result = await reviewScript(answered, run, input())

    expect(model.revisions).toHaveLength(1)
    expect(model.revisions[0]).toContain(UNSOURCED)
    expect(steps).toContain('review-r1-revise-2')
    expect(steps.filter((id) => id.startsWith('review-r1-revise-'))).toEqual(['review-r1-revise-2'])
    expect(steps.filter((id) => id.startsWith('review-r2-self-check-'))).toEqual([
      'review-r2-self-check-2',
    ])
    expect(steps).toContain('review-r2-seam')
    // No craft note was sent with the revision, so there is nothing to verify and no craft call.
    expect(steps.filter((id) => id.includes('-craft-'))).toEqual([])
    expect(model.requests.filter(isSelfCheck)).toHaveLength(5)
    expect(model.requests.filter(isSeam)).toHaveLength(2)
    expect(steps.some((id) => id.startsWith('review-final-'))).toBe(false)
    expect(steps.at(-1)).toBe('review-save-warnings')

    for (const index of [0, 1, 2, 3]) expect(stored(`ch-${index}`)).toEqual([])
    expect(editChapter).toHaveBeenCalledTimes(1)
    expect(editChapter.mock.calls[0]![1]).toMatchObject({
      chapterId: 'ch-2',
      editType: 'automatic',
      afterText: CHAPTER_TEXTS[2]!.replace(`${UNSOURCED} `, ''),
    })
    expect(editChapter.mock.calls[0]![1].note).toMatch(/^review round 1: /)

    expect(result).toMatchObject({ ok: true, blocking: 0, advisory: 0, changedChapters: [2] })
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[2]!.contentMd).not.toContain(UNSOURCED)
    const fixes = result.notices.filter((notice) => notice.kind === 'trimmed')
    expect(fixes).toHaveLength(1)
    expect(fixes[0]!.message).toContain(
      'Chapter 3 revised in review: No claim names who paid the crew',
    )
  })

  it('revises a chapter for a seam finding, placed by its sentence, and reads the whole script again', async () => {
    const SLOWED = 'Then the payments slowed.'
    model.seam = (script) =>
      script.includes(SLOWED)
        ? [
            {
              // A 1-based answer: the sentence is in chapter index 1.
              chapterIndex: 2,
              kind: 'hand-off',
              sentence: SLOWED,
              problem: 'It ends on a summary, not the hand-off.',
              fix: 'End on the fact that opens the bank chapter.',
            },
          ]
        : []
    model.revise = (draft) => draft.replace(SLOWED, 'Then the payments slowed to a trickle.')

    const result = await reviewScript(answered, run, input())

    expect(steps).toContain('review-r1-revise-1')
    expect(steps.filter((id) => id.endsWith('-revise-2'))).toEqual([])
    expect(model.revisions[0]).toContain(`"${SLOWED}" (seam): hand-off: It ends on a summary`)
    // Round 2 rechecks chapter 1 alone, but the seam check reads all four chapters.
    const seams = model.requests.filter(isSeam)
    expect(seams).toHaveLength(2)
    for (const text of CHAPTER_TEXTS.slice(2)) expect(lastMessage(seams[1]!)).toContain(text)
    expect(result).toMatchObject({ ok: true, changedChapters: [1], blocking: 0, advisory: 0 })
    expect(stored('ch-1')).toEqual([])
  })

  it("drops a hand-off note on the opening's central question and never revises it away", async () => {
    const QUESTION = 'Where did the wages go?'
    const chapters = input().chapters.map((chapter, index) =>
      index === 0 ? { ...chapter, contentMd: `${chapter.contentMd} ${QUESTION}` } : chapter,
    )
    model.seam = (script) =>
      script.includes(QUESTION)
        ? [
            {
              chapterIndex: 0,
              kind: 'hand-off',
              sentence: QUESTION,
              problem: 'It ends on a question to the audience.',
              fix: 'End on a statement.',
            },
          ]
        : []

    const result = await reviewScript(answered, run, input({ chapters }))

    expect(steps.some((id) => id.endsWith('-revise-0'))).toBe(false)
    expect(model.revisions).toHaveLength(0)
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[0]!.contentMd).toContain(QUESTION)
    expect(stored('ch-0')).toEqual([])
    expect(
      result.notices.some(
        (n) => n.kind === 'dropped' && n.message.includes("the opening's central question"),
      ),
    ).toBe(true)
  })

  it('does not re-send in round 2 a chapter whose revision came back unchanged for the same findings', async () => {
    const SLOWED = 'Then the payments slowed.'
    model.flag = flagging(UNSOURCED)
    model.seam = (script) =>
      script.includes(SLOWED)
        ? [
            {
              chapterIndex: 1,
              kind: 'hand-off',
              sentence: SLOWED,
              problem: 'It ends on a summary, not the hand-off.',
              fix: 'End on the fact that opens the bank chapter.',
            },
          ]
        : []
    // Chapter 2's revision comes back as it was sent; chapter 1's changes, so round 2 runs.
    model.revise = (draft) => draft.replace(SLOWED, 'Then the payments slowed to a trickle.')

    await reviewScript(answered, run, input())

    expect(steps).toContain('review-r2-seam')
    expect(revisionsOf(UNSOURCED)).toHaveLength(1)
    expect(steps).not.toContain('review-r2-revise-2')
    expect(stored('ch-2')[0]!.message).toMatch(/\(tried once\)$/)
  })

  it('retries in round 2 a chapter whose round-1 revision was refused', async () => {
    const SLOWED = 'Then the payments slowed.'
    model.flag = flagging(UNSOURCED)
    model.seam = (script) =>
      script.includes(SLOWED)
        ? [
            {
              chapterIndex: 1,
              kind: 'hand-off',
              sentence: SLOWED,
              problem: 'It ends on a summary, not the hand-off.',
              fix: 'End on the fact that opens the bank chapter.',
            },
          ]
        : []
    // Chapter 2's revision adds a year and is refused; chapter 1's is accepted.
    model.revise = (draft) =>
      draft
        .replace(SLOWED, 'Then the payments slowed to a trickle.')
        .replace('The bank asked no questions at first.', 'The bank asked no questions until 1999.')

    await reviewScript(answered, run, input())

    expect(steps).toContain('review-r2-revise-2')
    // Each round asks twice: the refused revision, then the retry with the reason.
    expect(revisionsOf(UNSOURCED)).toHaveLength(4)
    expect(steps).toContain('review-r1-revise-2-retry')
    expect(steps).toContain('review-r2-revise-2-retry')
  })

  it('revises in round 2 a chapter round 1 left alone when the whole-script check now flags it', async () => {
    const WINTER = 'Winter came early that year.'
    model.flag = flagging(UNSOURCED)
    // Chapter 4's opening reads wrong only once chapter 3 has lost its first sentence.
    model.seam = (script) =>
      !script.includes(UNSOURCED) && script.includes(WINTER)
        ? [
            {
              chapterIndex: 3,
              kind: 'no-antecedent',
              sentence: WINTER,
              problem: 'That year points back to a year nobody named.',
              fix: 'Say the winter came early, without the year.',
            },
          ]
        : []
    model.revise = (draft) =>
      draft.replace(`${UNSOURCED} `, '').replace(WINTER, 'Winter came early.')

    const result = await reviewScript(answered, run, input())

    expect(steps.filter((id) => id.includes('-revise-'))).toEqual([
      'review-r1-revise-2',
      'review-r2-revise-3',
    ])
    // Chapter 4 had no fresh self-check in round 2: its round-1 one still stands.
    expect(steps).not.toContain('review-r2-self-check-3')
    expect(steps).toContain('review-final-seam')
    expect(steps).toContain('review-final-self-check-3')
    expect(steps.some((id) => id.includes('-craft-'))).toBe(false)
    expect(steps).not.toContain('review-final-self-check-2')
    expect(stored('ch-3')).toEqual([])
    expect(result).toMatchObject({ ok: true, changedChapters: [2, 3], blocking: 0, advisory: 0 })
    if (!result.ok) throw new Error('expected ok')
    expect(result.notices.filter((n) => n.kind === 'trimmed').map((n) => n.message)).toEqual([
      'Chapter 3 revised in review: No claim names who paid the crew.',
      'Chapter 4 revised in review: no-antecedent: That year points back to a year nobody named.',
    ])
  })

  it('never revises a chapter whose only finding is its length, in either round', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) => draft.replace(`${UNSOURCED} `, '')
    const chapters = input().chapters.map((chapter, index) =>
      index === 3
        ? { ...chapter, contentMd: 'Winter came early that year. The gates stayed shut.' }
        : chapter,
    )

    await reviewScript(answered, run, input({ chapters }))

    expect(steps).toContain('review-r2-seam')
    expect(steps.some((id) => id.endsWith('-revise-3'))).toBe(false)
    const [warning] = stored('ch-3')
    expect(warning!.kind).toBe('off-target-length')
    expect(warning!.message).toMatch(/\(length\)$/)
  })

  it('says a finding no revision was sent was found in the last check', async () => {
    // Chapter 1's closing revision writes a sentence chapter 2 already holds, so chapter 2 now
    // repeats it. Only the recomputed code check sees that, and no revision was sent it.
    const FLAT = 'Trucks left before dawn each day.'
    const ORDERS = 'The first orders came from the coast.'
    model.flag = (text) =>
      text.includes(ORDERS)
        ? [{ kind: 'unsourced-claim', sentence: ORDERS, message: 'No claim names the coast.' }]
        : []
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(FLAT, 'Trucks left well before dawn each day.')
        : call === 2
          ? draft.replace('well before', 'long before')
          : draft.replace(ORDERS, CLERKS)

    await reviewScript(answered, run, input())

    expect(steps).toContain('review-closing-revise-1')
    expect(steps).not.toContain('review-closing-revise-2')
    expect(steps).toContain('review-closing-code')
    const repeat = stored('ch-2').find((w) => w.kind === 'repeats-earlier')
    expect(repeat?.message).toMatch(/\(found in the last check\)$/)
  })

  it('does not run the closing round when the final check leaves nothing fixable', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) => draft.replace(`${UNSOURCED} `, '')

    await reviewScript(answered, run, input())

    expect(steps.some((id) => id.startsWith('review-closing-'))).toBe(false)
    expect(steps.some((id) => id.startsWith('review-final-'))).toBe(false)
  })

  it('closes with one more revision, verifies only what was sent and reads no fresh model check', async () => {
    const much = 'The vault filled much faster than the books.'
    model.flag = flagging(CLERKS)
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(VAULT, much)
        : call === 2
          ? draft.replace(much, 'The vault filled far faster than the books.')
          : draft.replace(CLERKS, 'Clerks whispered in the corridors.')
    const selfChecksBefore = () => model.requests.filter(isSelfCheck).length
    let atClosing = -1
    let seamAtClosing = -1
    const trackedAnswered: typeof answered = async (id, what, body) => {
      if (id === 'review-closing-revise-2') {
        atClosing = selfChecksBefore()
        seamAtClosing = model.requests.filter(isSeam).length
      }
      return answered(id, what, body)
    }
    // The verify says the unsourced note remains in the closing text.
    model.verify = () => [{ note: 1, sentence: 'Clerks whispered in the corridors.' }]

    const result = await reviewScript(trackedAnswered, run, input())

    expect(steps).toContain('review-closing-revise-2')
    expect(steps).toContain('review-closing-verify-2')
    expect(steps.indexOf('review-closing-verify-2')).toBeGreaterThan(
      steps.indexOf('review-closing-revise-2'),
    )
    expect(steps).toContain('review-closing-code')
    // No self-check or seam call after the closing revision.
    expect(model.requests.filter(isSelfCheck)).toHaveLength(atClosing)
    expect(model.requests.filter(isSeam)).toHaveLength(seamAtClosing)
    expect(steps.some((id) => id.startsWith('review-closing-self-check'))).toBe(false)
    expect(steps.some((id) => id.startsWith('review-closing-seam'))).toBe(false)
    // The verify read the grounding note that was sent, not a craft one.
    expect(model.verifies).toHaveLength(1)
    expect(model.verifies[0]).toContain('(unsourced-claim)')
    // Sent in r1, r2 and the closing revision, and still there: tried 3 times, kind and place kept.
    const warnings = stored('ch-2')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.kind).toBe('unsourced-claim')
    expect(warnings[0]!.sentence).toBe('Clerks whispered in the corridors.')
    expect(warnings[0]!.message).toMatch(/\(tried 3 times\)$/)
    if (!result.ok) throw new Error('expected ok')
    expect(result.changedChapters).toEqual([2])
  })

  it('settles a closing-revised chapter whose verify finds nothing left with no warning', async () => {
    const much = 'The vault filled much faster than the books.'
    model.flag = flagging(CLERKS)
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(VAULT, much)
        : call === 2
          ? draft.replace(much, 'The vault filled far faster than the books.')
          : draft.replace(`${CLERKS}`, '').trim()

    const result = await reviewScript(answered, run, input())

    expect(steps).toContain('review-closing-verify-2')
    expect(stored('ch-2')).toEqual([])
    expect(result).toMatchObject({ ok: true, blocking: 0 })
    if (!result.ok) throw new Error('expected ok')
    expect(result.notices.some((n) => n.message.includes('Chapter 3 revised in review'))).toBe(true)
  })

  it('refuses a revision that adds a year, keeps the chapter and says why in the gutter', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft.replace(
        'The bank asked no questions at first.',
        'The bank asked no questions until 1999.',
      )

    const result = await reviewScript(answered, run, input())

    expect(editChapter).not.toHaveBeenCalled()
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[2]!.contentMd).toBe(CHAPTER_TEXTS[2])
    expect(result.changedChapters).toEqual([])
    const [warning] = stored('ch-2')
    expect(warning!.message).toContain('the automatic fix was refused: the revision added 1999')
    expect(steps.some((id) => id.startsWith('review-r2-'))).toBe(false)
    expect(result.notices.some((notice) => notice.kind === 'stopped')).toBe(true)
  })

  it('accepts a revision that uses a year only a dossier scene holds', async () => {
    dossier.scenes = ['Around 2000, Cornell researchers staged the shirt test. It shaped the case.']
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft
        .replace(`${UNSOURCED} `, '')
        .replace('The bank asked no questions at first.', 'The bank asked no questions until 2000.')

    const result = await reviewScript(answered, run, input())

    expect(editChapter).toHaveBeenCalledTimes(1)
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[2]!.contentMd).toContain('until 2000.')
    expect(stored('ch-2')).toEqual([])
  })

  it('accepts a revision that names a person only the dossier cast holds', async () => {
    dossier.cast = ['Nicholas Epley, a psychologist at the university']
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft
        .replace(`${UNSOURCED} `, '')
        .replace(
          'The bank asked no questions at first.',
          'Nicholas Epley asked no questions at first, they say.',
        )

    await reviewScript(answered, run, input())

    expect(editChapter).toHaveBeenCalledTimes(1)
    expect(stored('ch-2')).toEqual([])
  })

  it('still refuses a year that no source holds, dossier included', async () => {
    dossier.scenes = ['Around 2000, Cornell researchers staged the shirt test.']
    dossier.cast = ['Nicholas Epley, a psychologist']
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft.replace(
        'The bank asked no questions at first.',
        'The bank asked no questions until 1999.',
      )

    await reviewScript(answered, run, input())

    expect(editChapter).not.toHaveBeenCalled()
    expect(stored('ch-2')[0]!.message).toContain('the revision added 1999')
  })

  it('accepts a revision that moves a narration tag across a full stop', async () => {
    const OPEN = 'Think about that room again.'
    const HALF = 'Half of you were sure the room had clocked the shirt.'
    const texts = [...CHAPTER_TEXTS]
    texts[2] = `[pause] ${OPEN} ${HALF} ${UNSOURCED}`
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft.replace(`[pause] ${OPEN}`, `${OPEN} [pause]`).replace(` ${UNSOURCED}`, '')

    const result = await reviewScript(
      answered,
      run,
      input({
        chapters: texts.map((contentMd, index) => ({
          index,
          title: `Chapter ${index + 1}`,
          chapterId: `ch-${index}`,
          contentMd,
        })),
      }),
    )

    expect(editChapter).toHaveBeenCalledTimes(1)
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[2]!.contentMd).toBe(`${OPEN} [pause] ${HALF}`)
    expect(steps).not.toContain('review-r1-revise-2-retry')
  })

  it('retries a refused revision with the reason and saves the accepted retry', async () => {
    model.flag = flagging(UNSOURCED)
    // The first answer adds a year; the retry, which carries the reason, does not.
    model.revise = (draft, call) =>
      call === 1
        ? draft
            .replace(`${UNSOURCED} `, '')
            .replace(
              'The bank asked no questions at first.',
              'The bank asked no questions until 1999.',
            )
        : draft.replace(`${UNSOURCED} `, '')

    const result = await reviewScript(answered, run, input())

    expect(model.revisions).toHaveLength(2)
    expect(model.revisions[1]).toContain('Your previous revision of this chapter was refused')
    expect(model.revisions[1]).toContain('Do not add 1999')
    expect(steps).toContain('review-r1-revise-2')
    expect(steps).toContain('review-r1-revise-2-retry')
    expect(editChapter).toHaveBeenCalledTimes(1)
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[2]!.contentMd).not.toContain(UNSOURCED)
    expect(result.chapters[2]!.contentMd).not.toContain('1999')
    expect(stored('ch-2')).toEqual([])
  })

  it('keeps the text and the refusal when the retry is refused too', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft.replace(
        'The bank asked no questions at first.',
        'The bank asked no questions until 1999.',
      )

    await reviewScript(answered, run, input())

    expect(editChapter).not.toHaveBeenCalled()
    expect(stored('ch-2')[0]!.message).toContain('the revision added 1999')
  })

  it('keeps a finding that survives every revision as tried three times, with its severity', async () => {
    model.flag = flagging(CLERKS)
    const much = 'The vault filled much faster than the books.'
    // Each revision rewords another sentence and leaves the flagged one.
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(VAULT, much)
        : draft.replace(much, 'The vault filled far faster than the books.')

    const result = await reviewScript(answered, run, input())

    // Round 1, round 2 and the closing revision each sent it.
    expect(revisionsOf(CLERKS)).toHaveLength(3)
    expect(steps).toContain('review-r2-revise-2')
    expect(steps).toContain('review-closing-revise-2')
    expect(steps).toContain('review-final-self-check-2')
    expect(steps).toContain('review-final-seam')
    const warnings = stored('ch-2')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.kind).toBe('unsourced-claim')
    expect(warnings[0]!.severity).toBeUndefined()
    expect(warnings[0]!.message).toContain('(tried 3 times)')
    expect(result).toMatchObject({ ok: true, blocking: 1, changedChapters: [2] })
    expect(editChapter).toHaveBeenCalledTimes(2)
  })

  it('never revises a protected sentence and says it is the owner edit', async () => {
    model.flag = flagging(UNSOURCED)

    const result = await reviewScript(
      answered,
      run,
      input({ source: 'studio', protectedSentences: [UNSOURCED] }),
    )

    expect(model.revisions).toHaveLength(0)
    expect(steps.some((id) => id.includes('-revise-'))).toBe(false)
    const [warning] = stored('ch-2')
    expect(warning!.message).toContain('your edit; not changed automatically')
    expect(result).toMatchObject({ ok: true, blocking: 1 })
  })

  it('refuses a revision that rewrites a protected sentence on the way to another fix', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) =>
      draft
        .replace(`${UNSOURCED} `, '')
        .replace(VAULT, 'The vault filled up faster than the books.')

    const result = await reviewScript(
      answered,
      run,
      input({ source: 'studio', protectedSentences: [VAULT] }),
    )

    expect(model.revisions).toHaveLength(2)
    expect(model.revisions[1]).toContain('Your previous revision of this chapter was refused')
    expect(model.revisions[0]).toContain(`Keep these sentences exactly as they are:\n- ${VAULT}`)
    expect(editChapter).not.toHaveBeenCalled()
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[2]!.contentMd).toBe(CHAPTER_TEXTS[2])
    expect(stored('ch-2')[0]!.message).toContain(
      'the automatic fix was refused: the revision changed a sentence you edited',
    )
  })

  it('neither checks nor revises a chapter that is only the format fixed lines', async () => {
    withFormat({ ...defaultFormat(), introLine: 'Settle in.' })
    model.flag = (text) =>
      text.includes('Settle in.')
        ? [{ kind: 'unsourced-claim', sentence: 'Settle in.', message: 'This was checked.' }]
        : []
    const chapters = input().chapters.map((chapter, index) =>
      index === 0 ? { ...chapter, contentMd: 'Settle in.' } : chapter,
    )

    const result = await reviewScript(answered, run, input({ chapters, source: 'studio' }))

    expect(steps).not.toContain('review-r1-self-check-0')
    expect(steps).not.toContain('review-r1-craft-0')
    expect(steps.some((id) => id.endsWith('-revise-0'))).toBe(false)
    expect(
      model.requests.filter((r) => isSelfCheck(r) && lastMessage(r).includes('Settle in.')),
    ).toHaveLength(0)
    expect(stored('ch-0')).toEqual([])
    if (!result.ok) throw new Error('expected ok')
    expect(result.chapters[0]!.contentMd).toBe('Settle in.')
  })

  it('stores a length warning and never sends it to a revision', async () => {
    const chapters = input().chapters.map((chapter, index) =>
      index === 3
        ? { ...chapter, contentMd: 'Winter came early that year. The gates stayed shut.' }
        : chapter,
    )

    const result = await reviewScript(answered, run, input({ chapters }))

    expect(model.revisions).toHaveLength(0)
    const warnings = stored('ch-3')
    expect(warnings.map((w) => w.kind)).toContain('off-target-length')
    expect(warnings.find((w) => w.kind === 'off-target-length')!.message).toContain('(length)')
    expect(result).toMatchObject({ ok: true, blocking: 0 })
  })

  it('reuses the draft-time craft findings in a run, and checks craft per chapter in a studio review', async () => {
    const left = {
      sentence: 'Trucks left before dawn each day.',
      problem: 'A flat sentence that adds nothing.',
      fix: 'Cut it or join it to the next.',
    }
    await reviewScript(answered, run, input({ craftLeft: { 1: [left] } }))

    expect(model.requests.filter(isCraft)).toHaveLength(0)
    expect(steps.some((id) => id.startsWith('review-r1-craft-'))).toBe(false)
    expect(revisionsOf('A flat sentence that adds nothing.')).toHaveLength(1)
    expect(steps).toContain('review-r1-revise-1')

    steps = []
    model.requests = []
    model.revisions = []
    await reviewScript(answered, run, input({ source: 'studio' }))

    expect(model.requests.filter(isCraft)).toHaveLength(4)
    expect(steps.filter((id) => id.startsWith('review-r1-craft-'))).toEqual([
      'review-r1-craft-0',
      'review-r1-craft-1',
      'review-r1-craft-2',
      'review-r1-craft-3',
    ])
  })

  it('verifies a revised chapter against the craft notes it was sent and never runs a fresh craft check', async () => {
    const FLAT = 'Trucks left before dawn each day.'
    const left = { sentence: FLAT, problem: 'A flat sentence that adds nothing.', fix: 'Cut it.' }
    // A fresh craft check would raise this brand-new note; the verify must not.
    model.craftFindings = [
      {
        sentence: 'The ledgers grew thick with promises.',
        problem: 'Brand new note.',
        fix: 'Cut it.',
      },
    ]
    model.revise = (draft) => draft.replace(`${FLAT} `, '')

    const result = await reviewScript(answered, run, input({ craftLeft: { 1: [left] } }))

    expect(steps).toContain('review-r2-craft-verify-1')
    expect(steps.some((id) => /-craft-\d/.test(id))).toBe(false)
    expect(model.requests.filter(isCraft)).toHaveLength(0)
    expect(model.verifies).toHaveLength(1)
    expect(model.verifies[0]).toContain('1. "Trucks left before dawn each day." (craft)')
    expect(model.verifies[0]).not.toContain(FLAT + ' The ledgers')
    expect(stored('ch-1')).toEqual([])
    expect(result).toMatchObject({ ok: true, blocking: 0, advisory: 0, changedChapters: [1] })
  })

  it('keeps a craft note the verify says remains, anchored to the revised sentence', async () => {
    const FLAT = 'Trucks left before dawn each day.'
    const left = { sentence: FLAT, problem: 'A flat sentence that adds nothing.', fix: 'Cut it.' }
    const REWORDED = 'Trucks left long before dawn each day.'
    model.revise = (draft) => draft.replace(FLAT, REWORDED)
    model.verify = () => [{ note: 1, sentence: REWORDED }]

    await reviewScript(answered, run, input({ craftLeft: { 1: [left] } }))

    expect(steps).toContain('review-r2-craft-verify-1')
    const warnings = stored('ch-1')
    expect(warnings.map((w) => w.kind)).toEqual(['craft'])
    expect(warnings[0]!.sentence).toBe(REWORDED)
    // Sent in round 1 and again in round 2 (which came back unchanged): exactly twice.
    expect(warnings[0]!.message).toMatch(/\(tried twice\)$/)
  })

  it('counts a craft note through the r2 verify, the final verify and the closing round as tried 3 times', async () => {
    const FLAT = 'Trucks left before dawn each day.'
    const left = { sentence: FLAT, problem: 'A flat sentence that adds nothing.', fix: 'Cut it.' }
    const worded = (k: number) =>
      `Trucks left ${['early', 'long before', 'well before', 'far before'][k]} dawn each day.`
    model.revise = (draft, call) =>
      draft.replace(call === 1 ? FLAT : worded(call - 2), worded(call - 1))
    model.verify = (message) => {
      const now = [3, 2, 1, 0].map(worded).find((w) => message.includes(w))
      return now === undefined ? [] : [{ note: 1, sentence: now }]
    }

    await reviewScript(answered, run, input({ craftLeft: { 1: [left] } }))

    expect(steps).toContain('review-r2-craft-verify-1')
    expect(steps).toContain('review-final-craft-verify-1')
    expect(steps).toContain('review-closing-revise-1')
    expect(steps).toContain('review-closing-verify-1')
    const warnings = stored('ch-1').filter((w) => w.kind === 'craft')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.message).toMatch(/\(tried 3 times\)$/)
  })

  it('keeps a craft note from a verify result stored before notes were numbered', async () => {
    const FLAT = 'Trucks left before dawn each day.'
    const left = { sentence: FLAT, problem: 'A flat sentence that adds nothing.', fix: 'Cut it.' }
    const REWORDED = 'Trucks left long before dawn each day.'
    model.revise = (draft) => draft.replace(FLAT, REWORDED)
    model.verify = () => [{ note: 1, sentence: REWORDED }]
    const replayed: typeof answered = async (id, what, body) => {
      const result = await answered(id, what, body)
      if (/-craft-verify-\d+$/.test(id) && result !== null && typeof result === 'object') {
        for (const item of (result as { remaining?: { note?: number }[] }).remaining ?? []) {
          delete item.note
        }
      }
      return result
    }

    await reviewScript(replayed, run, input({ craftLeft: { 1: [left] } }))

    const warnings = stored('ch-1')
    expect(warnings.map((w) => w.kind)).toEqual(['craft'])
    expect(warnings[0]!.sentence).toBe(REWORDED)
  })

  it('runs no closing revision or verify when the final check finds nothing fixable', async () => {
    const much = 'The vault filled much faster than the books.'
    // Flagged until the second revision lands, so rounds 1 and 2 revise and the final check is clean.
    model.flag = (text) =>
      text.includes(CLERKS) && !text.includes('far faster')
        ? [{ kind: 'unsourced-claim' as const, sentence: CLERKS, message: 'No claim says this.' }]
        : []
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(VAULT, much)
        : draft.replace(much, 'The vault filled far faster than the books.')

    await reviewScript(answered, run, input())

    expect(steps).toContain('review-final-seam')
    expect(steps.some((id) => id.startsWith('review-closing-'))).toBe(false)
    expect(stored('ch-2')).toEqual([])
  })

  it('treats an owner edit during the code gate as an owner change and revises it no more', async () => {
    withFormat({ ...defaultFormat(), readingLevel: 'grade-6-7' })
    model.flag = (text) =>
      text.includes(WINTER)
        ? [{ kind: 'unsourced-claim' as const, sentence: WINTER, message: 'No claim says this.' }]
        : []
    model.revise = (draft, call) => (call === 1 ? draft.replace(WINTER, variant(0)) : draft)
    // The studio save of the code-gate revision finds the owner's text instead.
    editChapter.mockReset()
    editChapter.mockResolvedValueOnce({ id: 'saved' }).mockResolvedValue(undefined)
    model.revise = (draft, call) =>
      call === 1 ? draft.replace(WINTER, variant(0)) : draft.replace(variant(0), `${variant(1)}`)

    const result = await reviewScript(answered, run, input({ source: 'studio' }))

    expect(steps).toContain('review-r1-revise-3-code-1')
    expect(steps.some((id) => id.startsWith('review-r2-self-check-3'))).toBe(false)
    expect(steps.some((id) => id.includes('craft-verify-3'))).toBe(false)
    if (!result.ok) throw new Error('expected ok')
    expect(result.notices.filter((n) => n.message.includes('not saved'))).toHaveLength(1)
    expect(result.notices.some((n) => n.message.includes('Chapter 4 revised in review'))).toBe(
      false,
    )
  })

  it('lists what the code gate fixed in the chapter notice', async () => {
    withFormat({ ...defaultFormat(), readingLevel: 'grade-6-7' })
    model.flag = (text) =>
      text.includes(WINTER)
        ? [{ kind: 'unsourced-claim' as const, sentence: WINTER, message: 'No claim says this.' }]
        : []
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(WINTER, variant(0))
        : draft.replace(variant(0), 'The crew kept working. The owner stayed away.')

    const result = await reviewScript(answered, run, input())

    if (!result.ok) throw new Error('expected ok')
    const note = result.notices.find((n) => n.message.includes('Chapter 4 revised in review'))
    expect(note?.message).toBe('Chapter 4 revised in review: 32 words; No claim says this.')
  })

  it('sends a sentence-length run lint note to the reviser and settles it once the lengths vary', async () => {
    const A = 'The foreman counted the sacks of grain in the cold barn.'
    const B = 'The clerks entered the figures into the ledger by hand.'
    const C = 'The drivers loaded the trucks before the sun came up.'
    const texts = [...CHAPTER_TEXTS]
    texts[1] = `The first orders came from the coast. ${A} ${B} ${C} Then the payments slowed.`
    model.revise = (draft) => draft.replace(B, 'The clerks wrote.')

    const result = await reviewScript(
      answered,
      run,
      input({
        chapters: texts.map((contentMd, index) => ({
          index,
          title: `Chapter ${index + 1}`,
          chapterId: `ch-${index}`,
          contentMd,
        })),
      }),
    )

    expect(model.revisions).toHaveLength(1)
    expect(model.revisions[0]).toContain('words in a row. Vary the length.')
    expect(editChapter).toHaveBeenCalledTimes(1)
    expect(stored('ch-1')).toEqual([])
    if (!result.ok) throw new Error('expected ok')
    expect(result.changedChapters).toEqual([1])
  })

  it('returns the budget gate from a revise step and keeps the chapters already saved', async () => {
    model.flag = flagging('Then the payments slowed.', UNSOURCED)
    complete.mockImplementation(async (request: LLMTaskRequest) => {
      model.requests.push(request)
      if (isRevision(request) && lastMessage(request).includes(UNSOURCED)) {
        throw new BudgetExceededError({
          provider: 'anthropic',
          operation: 'scripting',
          budgetUsd: 10,
          monthSpendUsd: 10,
          estimateUsd: 0.5,
        })
      }
      if (isRevision(request)) {
        const message = lastMessage(request)
        model.revisions.push(message)
        return {
          text: CHAPTER_TEXTS[1]!.replace(
            'Then the payments slowed.',
            'Then the payments slowed to a trickle.',
          ),
        }
      }
      return { text: answer(request) }
    })

    const result = await reviewScript(answered, run, input())

    expect(result).toMatchObject({ ok: false, gate: { gate: 'budget' } })
    expect(editChapter).toHaveBeenCalledTimes(1)
    expect(editChapter.mock.calls[0]![1]).toMatchObject({
      chapterId: 'ch-1',
      editType: 'automatic',
    })
    expect(setChapterWarnings).not.toHaveBeenCalled()
    expect(steps).not.toContain('review-save-warnings')
  })

  it('re-stamps a studio review at the start of each round and before each save', async () => {
    model.flag = flagging(CLERKS)
    const much = 'The vault filled much faster than the books.'
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(VAULT, much)
        : draft.replace(much, 'The vault filled far faster than the books.')
    editChapter.mockImplementation(async () => {
      steps.push('save')
      return { id: 'saved' }
    })
    const heartbeat = vi.fn(async () => {
      steps.push('heartbeat')
    })

    await reviewScript(answered, run, input({ source: 'studio', heartbeat }))

    // Each round's first step re-stamps, and each revision re-stamps just before it saves.
    const around = (id: string) => steps.slice(steps.indexOf(id), steps.indexOf(id) + 2)
    expect(around('review-r1-seam')).toEqual(['review-r1-seam', 'heartbeat'])
    expect(around('review-r2-seam')).toEqual(['review-r2-seam', 'heartbeat'])
    expect(around('review-final-seam')).toEqual(['review-final-seam', 'heartbeat'])
    const saves = steps.flatMap((id, at) => (id === 'save' ? [steps[at - 1]] : []))
    expect(saves).toEqual(['heartbeat', 'heartbeat'])
    // Three rounds' seam steps, two saves and the closing code step, plus one per self-check and craft step.
    const checks = steps.filter((id) => /-(self-check|craft)-\d+(-retry)?$/.test(id)).length
    expect(heartbeat).toHaveBeenCalledTimes(6 + checks)
  })

  it('re-stamps a studio review inside every self-check and craft step, and never a run review', async () => {
    const heartbeat = vi.fn(async () => {
      steps.push('heartbeat')
    })

    await reviewScript(answered, run, input({ source: 'studio', heartbeat }))

    // Round 1 checks every chapter: a slow route must not let the mark lapse between saves.
    const checks = steps.filter((id) => /^review-r1-(self-check|craft)-\d+$/.test(id))
    expect(checks).toHaveLength(8)
    for (const id of checks) {
      expect(steps[steps.indexOf(id) + 1], `after ${id}`).toBe('heartbeat')
    }

    steps = []
    heartbeat.mockClear()
    await reviewScript(answered, run, input({ source: 'run', heartbeat }))
    expect(steps.some((id) => id.includes('-self-check-'))).toBe(true)
    expect(heartbeat).not.toHaveBeenCalled()
  })

  it('saves a studio revision only over the text it revised, and leaves a chapter the owner changed meanwhile', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) => draft.replace(`${UNSOURCED} `, '')
    // The stored text is no longer what the review loaded: the save is refused.
    editChapter.mockResolvedValue(undefined)

    const result = await reviewScript(answered, run, input({ source: 'studio' }))

    expect(editChapter).toHaveBeenCalledTimes(1)
    expect(editChapter.mock.calls[0]![1]).toMatchObject({
      chapterId: 'ch-2',
      expectBefore: CHAPTER_TEXTS[2],
    })
    if (!result.ok) throw new Error('expected ok')
    expect(result.changedChapters).toEqual([])
    expect(result.chapters[2]!.contentMd).toBe(CHAPTER_TEXTS[2])
    // Never revised again in a later round.
    expect(steps.some((id) => id.startsWith('review-r2-'))).toBe(false)
    const [warning] = stored('ch-2')
    expect(warning!.message).toMatch(
      /\(the chapter changed while rechecking; left as you wrote it\)$/,
    )
    expect(result.notices).toContainEqual({
      kind: 'stopped',
      message: 'Chapter 3 changed while rechecking, so its automatic fix was not saved.',
    })
  })

  it('saves a run revision without comparing the stored text', async () => {
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) => draft.replace(`${UNSOURCED} `, '')

    await reviewScript(answered, run, input())

    expect(editChapter).toHaveBeenCalledTimes(1)
    expect(editChapter.mock.calls[0]![1]).not.toHaveProperty('expectBefore')
  })

  it('in mock mode calls no model and stores the mock self-check warnings', async () => {
    const result = await reviewScript(answered, run, input({ mocked: true }))

    expect(complete).not.toHaveBeenCalled()
    expect(editChapter).not.toHaveBeenCalled()
    for (const index of [0, 1, 2, 3]) {
      const warnings = stored(`ch-${index}`)
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toMatchObject({ kind: 'unsourced-claim' })
      expect(warnings[0]!.message).toContain('Mock warning')
    }
    expect(result).toMatchObject({ ok: true, blocking: 4, changedChapters: [] })
  })
})

// ---------------------------------------------------------------------------
// The code gate and the target-length guard
// ---------------------------------------------------------------------------

const WINTER = 'Winter came early that year.'
/** One sentence of 33 words: over the 25-word cap of the 6th to 7th grade level. */
const longSentence = (adjective: string) =>
  `The crew kept working through the ${adjective} cold nights while the owner stayed far away and the bank kept quiet about the missing money and the late wages that nobody could explain.`
const ADJECTIVES = ['long', 'deep', 'bitter', 'grey', 'dark', 'slow', 'thin', 'hard', 'bare', 'raw']
const variant = (k: number) => longSentence(ADJECTIVES[k % ADJECTIVES.length]!)
const OVER_LIMIT = /-word limit for/

describe('the code gate after an accepted revision', () => {
  beforeEach(() => {
    withFormat({ ...defaultFormat(), readingLevel: 'grade-6-7' })
  })

  const flagWinter: Flag = (text) =>
    text.includes(WINTER)
      ? [{ kind: 'unsourced-claim' as const, sentence: WINTER, message: 'No claim says this.' }]
      : []

  it('returns the fixable code findings the revision left, computed on the new text', async () => {
    const ctx = {
      projectId: 'project-1',
      outline,
      claims,
      mocked: false,
      protectedSentences: [],
      source: 'run' as const,
    }
    model.revise = (draft) => draft.replace(WINTER, variant(0))

    const out = await reviseStep(ctx, {
      chapter: {
        index: 3,
        title: 'Chapter 4',
        chapterId: 'ch-3',
        contentMd: CHAPTER_TEXTS[3]!,
      },
      chapterCount: 4,
      round: 1,
      previousChapters: CHAPTER_TEXTS.slice(0, 3).map((contentMd, at) => ({
        title: `Chapter ${at + 1}`,
        contentMd,
      })),
      findings: [
        {
          warning: { kind: 'unsourced-claim', sentence: WINTER, message: 'No claim says this.' },
          source: 'self-check',
        },
      ],
    })

    if (!('codeLeft' in out)) throw new Error('expected an accepted revision')
    expect(out.codeLeft).toHaveLength(1)
    expect(out.codeLeft![0]).toMatchObject({ source: 'lint', coded: true })
    expect(out.codeLeft![0]!.warning.message).toMatch(OVER_LIMIT)
    expect(out.codeLeft![0]!.warning.sentence).toBe(variant(0))
  })

  /**
   * Decision 555: the review lints a science channel's tension film as one
   * that explains, so "the record" is code a revision may fix. The same text
   * on the first channel is left alone: its craft speaks of the record.
   */
  describe('on a science channel', () => {
    const RECORD = "The record doesn't say why."
    const ctx = {
      projectId: 'project-1',
      outline,
      claims,
      mocked: false,
      protectedSentences: [],
      source: 'run' as const,
    }
    const onScience = (format: ChannelFormat = defaultFormat()) =>
      channelForProject.mockResolvedValue({
        channelId: '01J00000000000000000000CH1',
        name: 'Test',
        handle: null,
        slug: 'first',
        settings: {},
        bibleId: 'bible-1',
        bibleVersion: 1,
        formatKey: format.key,
        format,
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      })
    const leftByRevision = async () => {
      model.revise = (draft) => draft.replace(WINTER, RECORD)
      const out = await reviseStep(ctx, {
        chapter: { index: 3, title: 'Chapter 4', chapterId: 'ch-3', contentMd: CHAPTER_TEXTS[3]! },
        chapterCount: 4,
        round: 1,
        previousChapters: [],
        findings: [
          {
            warning: { kind: 'unsourced-claim', sentence: WINTER, message: 'No claim says this.' },
            source: 'self-check',
          },
        ],
      })
      if (!('codeLeft' in out)) throw new Error('expected an accepted revision')
      return out.codeLeft!.filter((f) => f.warning.message === RECORD_WORD)
    }
    const inWholeScript = async () =>
      (
        await closingCodeStep(ctx, [
          { index: 0, title: 'One', chapterId: 'ch-0', contentMd: `Nobody looked. ${RECORD}` },
          { index: 1, title: 'Two', chapterId: 'ch-1', contentMd: 'The gates stayed shut.' },
        ])
      ).filter(({ finding }) => finding.warning.message === RECORD_WORD)

    it('flags "the record" a revision left, as fixable code', async () => {
      withFormat(defaultFormat())
      expect(await leftByRevision()).toEqual([])
      onScience()
      const left = await leftByRevision()
      expect(left).toHaveLength(1)
      expect(left[0]).toMatchObject({ source: 'lint', coded: true, warning: { sentence: RECORD } })
    })

    it('flags it in the whole-script code check, and never for a calm format', async () => {
      withFormat(defaultFormat())
      expect(await inWholeScript()).toEqual([])
      onScience()
      expect(await inWholeScript()).toEqual([
        expect.objectContaining({
          chapterIndex: 0,
          finding: expect.objectContaining({ source: 'lint' }),
        }),
      ])
      onScience({ ...defaultFormat(), intent: 'calm' })
      expect(await inWholeScript()).toEqual([])
    })
  })

  it('flags an opening chapter that goes on after the fixed line, and places the line after the question', async () => {
    withFormat({ ...defaultFormat(), intent: 'tension', introLine: 'Settle in.' })
    const ctx = {
      projectId: 'project-1',
      outline,
      claims,
      mocked: false,
      protectedSentences: [],
      source: 'run' as const,
    }
    const story = 'A student walks into the room in a borrowed shirt.'
    model.revise = (draft) => draft.replace('borrowed', 'loud')

    const out = await reviseStep(ctx, {
      chapter: {
        index: 0,
        title: 'Chapter 1',
        chapterId: 'ch-0',
        contentMd: `The heat comes back years later. Why does it stay?\n\nSettle in.\n\n${story}`,
      },
      chapterCount: 4,
      round: 1,
      previousChapters: [],
      findings: [
        {
          warning: { kind: 'unsourced-claim', sentence: story, message: 'No claim says this.' },
          source: 'self-check',
        },
      ],
    })

    if (!('codeLeft' in out)) throw new Error('expected an accepted revision')
    const runsOn = out.codeLeft!.filter((f) => f.warning.message === OPENING_RUNS_ON)
    expect(runsOn).toHaveLength(1)
    expect(runsOn[0]).toMatchObject({ source: 'lint', coded: true })
    expect(runsOn[0]!.warning.sentence).toBe(story.replace('borrowed', 'loud'))
    expect(out.contentMd).toBe(
      `The heat comes back years later. Why does it stay?\n\nSettle in.\n\n${story.replace('borrowed', 'loud')}`,
    )
  })

  it('accepts an opening chapter cut back to its question past both length guards', async () => {
    withFormat({ ...defaultFormat(), intent: 'tension', introLine: 'Settle in.' })
    const ctx = {
      projectId: 'project-1',
      outline,
      claims,
      mocked: false,
      protectedSentences: [],
      source: 'run' as const,
    }
    const question = 'The heat comes back years later. Why does it stay?'
    const tail = [
      'A student walks into the room in a borrowed shirt and sits down near the door.',
      'The strangers in the room look up for a moment and then go back to their own talk.',
      'Later the student guesses that half of them noticed the shirt and remembered it.',
    ].join(' ')
    model.revise = (draft) => draft.split('\n\n')[0]!

    const out = await reviseStep(ctx, {
      chapter: {
        index: 0,
        title: 'Chapter 1',
        chapterId: 'ch-0',
        contentMd: `${question}\n\nSettle in.\n\n${tail}`,
      },
      chapterCount: 4,
      round: 1,
      previousChapters: [],
      findings: [
        {
          warning: {
            kind: 'style',
            sentence:
              'A student walks into the room in a borrowed shirt and sits down near the door.',
            message: OPENING_RUNS_ON,
          },
          source: 'lint',
        },
      ],
    })

    expect(out).not.toHaveProperty('refused')
    if (!('codeLeft' in out)) throw new Error('expected an accepted revision')
    expect(out.contentMd).toBe(`${question}\n\nSettle in.`)
    expect(out.codeLeft!.filter((f) => f.warning.message === OPENING_RUNS_ON)).toEqual([])
  })

  it('still refuses a cut of the opening itself, and the same cut in a later chapter', async () => {
    withFormat({ ...defaultFormat(), intent: 'tension', introLine: 'Settle in.' })
    const ctx = {
      projectId: 'project-1',
      outline,
      claims,
      mocked: false,
      protectedSentences: [],
      source: 'run' as const,
    }
    const long =
      'The heat comes back years later, long after the room has emptied and the night is over. Why does it stay?'
    const tail = 'A student walks into the room in a borrowed shirt and sits down near the door.'
    const finding = {
      warning: { kind: 'style' as const, sentence: tail, message: 'A matter of taste.' },
      source: 'self-check' as const,
    }
    model.revise = () => 'Why does it stay?'
    const opening = await reviseStep(ctx, {
      chapter: { index: 0, title: 'Chapter 1', chapterId: 'ch-0', contentMd: `${long}\n\n${tail}` },
      chapterCount: 4,
      round: 1,
      previousChapters: [],
      findings: [finding],
    })
    expect(opening).toMatchObject({
      refused: 'the revision came back much shorter than the chapter',
    })

    model.revise = (draft) => draft.split('\n\n')[0]!
    const later = await reviseStep(ctx, {
      chapter: { index: 1, title: 'Chapter 2', chapterId: 'ch-1', contentMd: `${long}\n\n${tail}` },
      chapterCount: 4,
      round: 1,
      previousChapters: [{ title: 'Chapter 1', contentMd: 'Why does it stay?' }],
      findings: [finding],
    })
    expect(later).toHaveProperty('refused')
  })

  it('runs -code-1 and stops once the lint is clean', async () => {
    model.flag = flagWinter
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(WINTER, variant(0))
        : draft.replace(variant(0), 'The crew kept working. The owner stayed away.')

    const result = await reviewScript(answered, run, input())

    expect(steps).toContain('review-r1-revise-3')
    expect(steps).toContain('review-r1-revise-3-code-1')
    expect(steps).not.toContain('review-r1-revise-3-code-2')
    // The gate's request carried only the lint note.
    expect(model.revisions[1]).toMatch(OVER_LIMIT)
    expect(model.revisions[1]).not.toContain('No claim says this.')
    expect(editChapter).toHaveBeenCalledTimes(2)
    // The fixture chapter is a list of short facts, so decision 557's gutter
    // note stays, left for the owner: it never sends the chapter round again.
    const left = stored('ch-3')
    expect(left.filter((note) => !note.message.includes('reads as a list of facts'))).toEqual([])
    expect(left.every((note) => note.message.endsWith('(style note; left for you)'))).toBe(true)
    if (!result.ok) throw new Error('expected ok')
    expect(result.changedChapters).toEqual([3])
  })

  it('stops after -code-2 when the lint is still there', async () => {
    model.flag = flagWinter
    // Every answer rewords the long sentence and keeps it long.
    model.revise = (draft, call) =>
      call === 1
        ? draft.replace(WINTER, variant(0))
        : draft.replace(variant(call - 2), variant(call - 1))

    await reviewScript(answered, run, input())

    expect(steps).toContain('review-r1-revise-3-code-1')
    expect(steps).toContain('review-r1-revise-3-code-2')
    expect(steps).not.toContain('review-r1-revise-3-code-3')
  })

  it('keeps the last accepted text, with no retry, when a gate revision is refused', async () => {
    model.flag = flagWinter
    // The gate's answer adds a year no source holds: refused.
    model.revise = (draft, call) =>
      call === 1 ? draft.replace(WINTER, variant(0)) : draft.replace(variant(0), 'It was 1999.')

    await reviewScript(answered, run, input())

    expect(steps).toContain('review-r1-revise-3-code-1')
    expect(steps).not.toContain('review-r1-revise-3-code-1-retry')
    expect(steps).not.toContain('review-r1-revise-3-code-2')
    // Only the first revision was saved by round 1.
    expect(editChapter.mock.calls[0]![1].afterText).toContain(variant(0))
  })

  it('reads a revise result stored before the gate existed as having no code left', async () => {
    model.flag = flagWinter
    model.revise = (draft, call) => (call === 1 ? draft.replace(WINTER, variant(0)) : draft)
    const replayed: typeof answered = async (id, what, body) => {
      const result = await answered(id, what, body)
      if (/-revise-\d+$/.test(id) && result !== null && typeof result === 'object') {
        delete (result as { codeLeft?: unknown }).codeLeft
      }
      return result
    }

    await reviewScript(replayed, run, input())

    expect(steps.some((id) => id.includes('-code-'))).toBe(false)
  })
})

describe('the target-length guard', () => {
  const target = (words: number): Outline =>
    ({
      ...outline,
      chapters: outline.chapters.map((chapter, at) =>
        at === 0 ? { ...chapter, targetWords: words } : chapter,
      ),
    }) as Outline
  const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ') + '.'

  it('refuses a cut below the floor for a draft at or above it, with the numbers', () => {
    // 530 target: the lint's floor is 75%, 398 words.
    expect(targetLengthRefusal({ outline: target(530) }, 0, words(500), words(360))).toBe(
      'the revision cut the chapter to 360 words; keep it at or above 398 (target 530)',
    )
    expect(targetLengthRefusal({ outline: target(530) }, 0, words(500), words(399))).toBeNull()
  })

  it('lets the opening chapter be cut back to the opening when a fixed line closes it', () => {
    const closes = { hasIntroLine: true }
    // A 420-word opening chapter planned at 400, cut to its 140-word opening: the target is the opening's 150.
    expect(targetLengthRefusal({ outline: target(400) }, 0, words(420), words(140))).toContain(
      'keep it at or above 300',
    )
    expect(
      targetLengthRefusal({ outline: target(400) }, 0, words(420), words(140), closes),
    ).toBeNull()
    expect(
      targetLengthRefusal({ outline: target(400) }, 0, words(420), words(100), closes),
    ).toContain('keep it at or above 113 (target 150)')
    expect(
      targetLengthRefusal({ outline: target(400) }, 0, words(420), words(140), {
        ...closes,
        intent: 'calm',
      }),
    ).toContain('keep it at or above 300')
  })

  it('refuses a draft already below the floor losing more than 5%', () => {
    const refusal = targetLengthRefusal({ outline: target(530) }, 0, words(300), words(280))
    expect(refusal).toContain('the revision cut the chapter to 280 words')
    expect(refusal).toContain('already short at 300')
    expect(refusal).toContain('keep it at 285 or more')
    // A cut of up to 5% (a one-word fix) is allowed.
    expect(targetLengthRefusal({ outline: target(530) }, 0, words(300), words(285))).toBeNull()
    expect(targetLengthRefusal({ outline: target(530) }, 0, words(300), words(299))).toBeNull()
    expect(targetLengthRefusal({ outline: target(530) }, 0, words(300), words(320))).toBeNull()
  })

  it('does not guard a chapter with no target', () => {
    expect(targetLengthRefusal({ outline: target(0) }, 0, words(500), words(360))).toBeNull()
  })

  it('refuses a short draft cut shorter in the loop and says why in the gutter', async () => {
    // Chapter 2 is 26 words against a target of 40: below the 30-word floor already.
    const sized = {
      ...outline,
      chapters: outline.chapters.map((chapter, at) =>
        at === 2 ? { ...chapter, targetWords: 40 } : chapter,
      ),
    } as Outline
    model.flag = flagging(UNSOURCED)
    model.revise = (draft) => draft.replace(`${UNSOURCED} `, '')

    await reviewScript(answered, run, input({ outline: sized }))

    expect(editChapter).not.toHaveBeenCalled()
    expect(steps).toContain('review-r1-revise-2-retry')
    const refused = stored('ch-2').find((w) => w.kind === 'unsourced-claim')
    expect(refused?.message).toContain(
      'the automatic fix was refused: the revision cut the chapter to',
    )
  })
})

// ---------------------------------------------------------------------------
// The chapter checks run up to three at a time
// ---------------------------------------------------------------------------

describe('the chapter checks run three at a time', () => {
  type Deferred = { promise: Promise<void>; release: () => void }
  const deferred = (): Deferred => {
    let release!: () => void
    const promise = new Promise<void>((resolve) => {
      release = resolve
    })
    return { promise, release }
  }

  /** An `answered` whose gated steps block before their body until released. */
  function gatedAnswered(gated: RegExp) {
    const started: string[] = []
    const holds = new Map<string, Deferred>()
    const gate = (id: string): Deferred => {
      let hold = holds.get(id)
      if (!hold) {
        hold = deferred()
        holds.set(id, hold)
      }
      return hold
    }
    const answeredHere = async <T>(
      id: string,
      _what: string,
      body: (job: StepBridgeJob) => Promise<T>,
    ): Promise<T> => {
      steps.push(id)
      started.push(id)
      if (gated.test(id)) await gate(id).promise
      return body({ scope: `run-1/${id}`, startedAt: 0 })
    }
    const check = (n: number) => `review-r1-self-check-${n}`
    return { started, answeredHere, release: (n: number) => gate(check(n)).release(), check }
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('has chapters 0, 1 and 2 in flight together, and chapter 3 start only after the chunk settles', async () => {
    const { started, answeredHere, release, check } = gatedAnswered(/-self-check-\d+$/)
    const done = reviewScript(answeredHere, run, input())

    await vi.waitFor(() => expect(started).toContain(check(2)))
    expect(started).toEqual(expect.arrayContaining([check(0), check(1), check(2)]))
    release(0)
    await settle()
    // One chapter done is not a settled chunk.
    expect(started).not.toContain(check(3))
    release(2)
    await settle()
    expect(started).not.toContain(check(3))
    release(1)
    await vi.waitFor(() => expect(started).toContain(check(3)))
    release(3)
    expect(await done).toMatchObject({ ok: true })
  })

  it('gives the same result, warnings and notices whatever order the chapters finish in', async () => {
    model.flag = flagging(UNSOURCED, 'Then the payments slowed.', 'Workers lined up at the gate.')
    model.craftFindings = [{ sentence: CLERKS, problem: 'Vague.', fix: 'Say who.' }]
    const source = { source: 'studio' as const }

    const inOrder = await reviewScript(answered, run, input(source))
    const baseline = chapterIdsWithWarnings()

    setChapterWarnings.mockClear()
    editChapter.mockClear()
    const { started, answeredHere, release, check } = gatedAnswered(/-r1-self-check-\d+$/)
    const done = reviewScript(answeredHere, run, input(source))
    await vi.waitFor(() => expect(started).toContain(check(2)))
    release(2)
    await settle()
    release(1)
    await settle()
    release(0)
    await vi.waitFor(() => expect(started).toContain(check(3)))
    release(3)
    const reversed = await done

    expect(reversed).toEqual(inOrder)
    expect(chapterIdsWithWarnings()).toEqual(baseline)
  })

  /** Each saved chapter's warnings, by chapter id. */
  function chapterIdsWithWarnings() {
    return Object.fromEntries(
      setChapterWarnings.mock.calls.map((call) => [String(call[1]), call[2] as GutterWarning[]]),
    )
  }

  it('returns a later chapter gate only once its chunk has settled, and the earliest chapter gate wins', async () => {
    const budget = (monthSpendUsd: number) =>
      new BudgetExceededError({
        provider: 'anthropic',
        operation: 'scripting',
        budgetUsd: 10,
        monthSpendUsd,
        estimateUsd: 0.5,
      })
    complete.mockImplementation(async (request: LLMTaskRequest) => {
      model.requests.push(request)
      if (isSelfCheck(request)) {
        const text = lastMessage(request)
        // Chapter 2 gates at once and chapter 1 after chapter 2; chapter 0 is slow and fine.
        if (text.includes(CHAPTER_TEXTS[2]!)) throw budget(22)
        if (text.includes(CHAPTER_TEXTS[1]!)) {
          await settle()
          throw budget(11)
        }
      }
      return { text: answer(request) }
    })
    const { started, answeredHere, release, check } = gatedAnswered(/-self-check-0$/)
    let result: unknown
    const done = reviewScript(answeredHere, run, input()).then((r) => (result = r))

    await vi.waitFor(() => expect(started).toContain(check(2)))
    await settle()
    await settle()
    // Chapters 1 and 2 have gated, chapter 0 is still in flight: nothing is returned yet.
    expect(result).toBeUndefined()
    release(0)
    await done

    expect(result).toMatchObject({ ok: false, gate: { gate: 'budget' } })
    expect(JSON.stringify(result)).toContain('11')
    expect(JSON.stringify(result)).not.toContain('22')
    expect(started).not.toContain(check(3))
  })
})
