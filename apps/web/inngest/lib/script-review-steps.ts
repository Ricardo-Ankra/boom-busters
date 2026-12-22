import { channelForProject, editChapter, getProject } from '@boom-busters/db'
import {
  mockCraftCheck,
  mockCraftVerify,
  mockSeamCheck,
  mockSelfCheck,
  trimText,
} from '@boom-busters/providers'
import type { ScriptClaim } from '@boom-busters/providers'
import {
  BudgetExceededError,
  CHAPTER_LENGTH_FLOOR,
  chapterTargetWords,
  countWords,
  dropFixedParagraphs,
  estimateRuntimeSec,
  filmExplains,
  findRepeats,
  fixedLineClosesOpening,
  paragraphAsks,
  readingFindings,
  researchProfileOf,
  revisionRefusal,
  scriptLint,
  scriptTargetWords,
  seamLint,
  sentenceHash,
  splitSentences,
  throughOpeningQuestion,
  withFixedLines,
  withStandingSeverity,
  type ChannelFormat,
  type GutterWarning,
  type OpeningShape,
  type Outline,
  type ScriptCraftFinding,
  type SeamCheckFinding,
} from '@boom-busters/schemas'
import type { AnswerRetry } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { db } from '@/lib/db'
import { dossierSources, scenesForProject } from '@/lib/dossier-scenes'
import {
  craftCheckWith,
  craftVerifyWith,
  reviewReviseWith,
  seamCheckWith,
  selfCheckWith,
} from '@/lib/script-answers'
import { isFixable, type ReviewFinding } from '@/lib/script-review-settle'
import type { StepBridgeJob } from './bridge-jobs'
import { requireCompleteBible } from './channel'
import { budgetGateData } from './gates'

/**
 * The review loop's step bodies (spec 2.4). Each reads the channel, bible,
 * project and scenes itself, inside its step, as the script runner's steps do,
 * so a step re-run after a deploy builds its request from what is stored now.
 * Every one checks or revises the chapter without the format's fixed lines.
 */

/** What every step needs from the review's input. */
export type ReviewContext = {
  projectId: string
  outline: Outline
  claims: readonly ScriptClaim[]
  mocked: boolean
  protectedSentences: readonly string[]
  /**
   * Script Studio's review (spec 3.4): a revision is saved only over the text
   * it revised, so a chapter the owner changed meanwhile keeps their words.
   * The run (absent or `'run'`) saves unconditionally, as before.
   */
  source?: 'run' | 'studio'
  /**
   * Re-stamps a studio review's busy mark: each round's first step, each
   * self-check and craft step, and each save call it.
   */
  heartbeat?: () => Promise<void>
}

export type ReviewChapter = { index: number; title: string; chapterId: string; contentMd: string }

/** A budget stop, handed back for the caller to park on. */
export type ReviewGate = { ok: false; gate: Record<string, unknown> }

/** The second call a step may make, in a step of its own (decision 461). */
export type SecondCall = { firstOnly: true } | { resume: AnswerRetry }

const gateOr = (error: unknown): ReviewGate => {
  if (error instanceof BudgetExceededError) return { ok: false, gate: budgetGateData(error) }
  throw error
}

/**
 * One chapter's text with the format's fixed lines, as the whole script holds
 * them: the opening line on chapter 0 (first or last, as the format places
 * it), the closing line on the last. The one placement the runner's draft and
 * craft revision and the review's revision all use.
 */
export function placeFixedLines(
  contentMd: string,
  index: number,
  chapterCount: number,
  format: Parameters<typeof withFixedLines>[1],
): string {
  const slots = Array.from({ length: chapterCount }, (_, at) => (at === index ? contentMd : ''))
  return withFixedLines(slots, format)[index] ?? contentMd
}

// ---------------------------------------------------------------------------
// The whole script: the code checks and the model's seam check
// ---------------------------------------------------------------------------

export type WholeScript = {
  ok: true
  /** Every chapter's text without the format's fixed lines. */
  spoken: { index: number; contentMd: string }[]
  /** The code's findings, recomputed from the current text: lint, seam lint, repeats. */
  coded: { chapterIndex: number; finding: ReviewFinding }[]
  /** The model's seam findings, the retry its first answer earned, or why it stopped. */
  seam: { findings: SeamCheckFinding[] } | { retry: AnswerRetry } | { stopped: string }
  /**
   * The format's opening ends on its central question (any intent but calm,
   * decision 502). Read from the format inside the step; optional so a result
   * stored before the field existed reads as false.
   */
  openingAsksQuestion?: boolean
}

/**
 * Reads the whole script once: the lint on every chapter, the seam lint and
 * the repeated phrases over the script, then the model's seam check. The seam
 * lint judges each chapter by its place in the whole script. A chapter that is
 * only fixed lines reaches the model empty, so the chapter numbers hold.
 */
export async function wholeScriptStep(
  ctx: ReviewContext,
  chapters: readonly ReviewChapter[],
  second: SecondCall,
  job?: StepBridgeJob,
): Promise<WholeScript | ReviewGate> {
  // Each round opens here, so a studio review's busy mark is re-stamped once a round.
  await ctx.heartbeat?.()
  const channel = await channelForProject(db, ctx.projectId)
  const frozen = requireCompleteBible(channel)
  const { format } = channel
  const spoken = chapters.map((chapter) => ({
    index: chapter.index,
    title: chapter.title,
    contentMd: dropFixedParagraphs(chapter.contentMd, format),
  }))
  const openingAsksQuestion = format.intent !== 'calm'

  const coded = await codedFindings(ctx, spoken)
  const text = spoken.map(({ index, contentMd }) => ({ index, contentMd }))

  if (ctx.mocked) {
    return { ok: true, spoken: text, coded, seam: mockSeamCheck(), openingAsksQuestion }
  }
  try {
    const answer = await seamCheckWith(
      completeForProject(ctx.projectId, {}, job),
      { bible: frozen, outline: ctx.outline, chapters: spoken, intent: format.intent },
      second,
    )
    const seam: WholeScript['seam'] = answer.ok
      ? { findings: answer.value.findings }
      : answer.retry
        ? { retry: answer.retry }
        : { stopped: answer.issue }
    return { ok: true, spoken: text, coded, seam, openingAsksQuestion }
  } catch (error) {
    return gateOr(error)
  }
}

/**
 * The code's findings on a whole script: the lint on every chapter, the seam
 * lint and the repeated phrases over the script. `spoken` is every chapter
 * without the format's fixed lines. Read from the channel and project inside
 * the step, as every step does.
 */
async function codedFindings(
  ctx: ReviewContext,
  spoken: readonly { index: number; title: string; contentMd: string }[],
): Promise<WholeScript['coded']> {
  const { format, bible } = await channelForProject(db, ctx.projectId)
  const live = spoken.filter((chapter) => chapter.contentMd.trim() !== '')
  const project = await getProject(db, ctx.projectId)
  const indexes = spoken.map((chapter) => chapter.index)
  return [
    ...scriptLint(
      spoken,
      ctx.outline,
      scriptTargetWords(project?.targetRuntimeMin ?? 0, format),
      format.readingLevel,
      {
        intent: format.intent,
        wordsPerMinute: format.wordsPerMinute,
        hasIntroLine: format.introLine.trim() !== '',
        explains: filmExplains(format.intent, bible),
      },
    ).map(({ chapterIndex, warning }) => ({
      chapterIndex,
      finding: { warning, source: 'lint' as const },
    })),
    ...seamLint(live, {
      openingAsksQuestion: format.intent !== 'calm',
      openingIndex: Math.min(...indexes),
      finalIndex: Math.max(...indexes),
    }).map(({ chapterIndex, warning }) => ({
      chapterIndex,
      finding: { warning, source: 'seam' as const },
    })),
    // A repeat is a whole-script finding the later chapter can reword away.
    ...findRepeats(live).map(({ chapterIndex, warning }) => ({
      chapterIndex,
      finding: { warning, source: 'seam' as const },
    })),
  ]
}

/**
 * The closing round's code check (a plain step, no model): the lint, the seam
 * lint and the repeats over the final text of every chapter, so a closing
 * revision that made a repeat in a later chapter is still reported.
 */
export async function closingCodeStep(
  ctx: ReviewContext,
  chapters: readonly ReviewChapter[],
): Promise<WholeScript['coded']> {
  await ctx.heartbeat?.()
  const { format } = await channelForProject(db, ctx.projectId)
  const spoken = chapters.map((chapter) => ({
    index: chapter.index,
    title: chapter.title,
    contentMd: dropFixedParagraphs(chapter.contentMd, format),
  }))
  return codedFindings(ctx, spoken)
}

/**
 * The code findings a revision left on its chapter that a revision may fix:
 * the chapter's lint and its repeats of earlier chapters. Pure over the revised
 * text; a chapter's own lint never depends on the chapters after it, so only
 * this chapter is linted (the script-length note is unfixable and left out).
 */
function fixableCodeLeft(
  ctx: ReviewContext,
  chapter: { index: number },
  revised: string,
  previous: readonly { index?: number; title: string; contentMd: string }[],
  format: ChannelFormat,
  /** The film builds an explanation (decision 555), so the lint judges its questions and words as one. */
  explains: boolean,
): ReviewFinding[] {
  const protectedSet: ReadonlySet<string> = new Set(ctx.protectedSentences)
  const lint = scriptLint(
    [{ index: chapter.index, contentMd: revised }],
    ctx.outline,
    0,
    format.readingLevel,
    {
      intent: format.intent,
      wordsPerMinute: format.wordsPerMinute,
      hasIntroLine: format.introLine.trim() !== '',
      explains,
    },
  ).map(({ warning }) => ({ warning, source: 'lint' as const, coded: true }))
  const earlier = previous
    .map((c, at) => ({ index: c.index ?? at, contentMd: dropFixedParagraphs(c.contentMd, format) }))
    .filter((c) => c.contentMd.trim() !== '')
  const repeats = findRepeats([...earlier, { index: chapter.index, contentMd: revised }])
    .filter(({ chapterIndex }) => chapterIndex === chapter.index)
    .map(({ warning }) => ({ warning, source: 'seam' as const, coded: true }))
  return [...lint, ...repeats].filter((finding) => isFixable(finding, protectedSet).fixable)
}

// ---------------------------------------------------------------------------
// One chapter: the self-check and the craft check
// ---------------------------------------------------------------------------

/** The self-check (spec 2.1) on one chapter, with the profile's standing severity. */
export async function selfCheckStep(
  ctx: ReviewContext,
  chapter: ReviewChapter,
  job?: StepBridgeJob,
): Promise<{ ok: true; warnings: GutterWarning[] } | ReviewGate> {
  // Round 1 checks every chapter before its first save: each check keeps a studio mark alive.
  await ctx.heartbeat?.()
  const channel = await channelForProject(db, ctx.projectId)
  const frozen = requireCompleteBible(channel)
  const checked = dropFixedParagraphs(chapter.contentMd, channel.format)
  try {
    const check = ctx.mocked
      ? mockSelfCheck(checked)
      : await selfCheckWith(completeForProject(ctx.projectId, {}, job), {
          bible: frozen,
          chapterTitle: chapter.title,
          contentMd: checked,
          claims: ctx.claims,
          intent: channel.format.intent,
          scenes: await scenesForProject(ctx.projectId),
        })
    return {
      ok: true,
      warnings: withStandingSeverity(researchProfileOf(frozen.bible), check.warnings),
    }
  } catch (error) {
    return gateOr(error)
  }
}

export type CraftStep =
  { ok: true; findings: ScriptCraftFinding[]; stopped?: string; retry?: AnswerRetry } | ReviewGate

/** The editor's notes, then the measured reading notes for sentences it did not name. */
function withReading(
  findings: ScriptCraftFinding[],
  reading: ScriptCraftFinding[],
): ScriptCraftFinding[] {
  const named = new Set(findings.map((finding) => finding.sentence.trim()))
  return [...findings, ...reading.filter((finding) => !named.has(finding.sentence.trim()))]
}

/**
 * The craft check on one chapter, without the format's fixed lines: the one
 * implementation behind the runner's draft-time check and the review's. Its two
 * calls never share a step (decision 461): the first hands back the retry a bad
 * answer earned (`firstOnly`), and the caller makes it in a step of its own
 * (`resume`), so a slow route cannot pass the function's ceiling.
 * `measureReading` adds the measured reading notes (decision 498), for a first
 * pass only; they are read inside the step, from the format.
 */
export async function craftStep(
  ctx: ReviewContext,
  input: {
    chapter: ReviewChapter
    previousChapters: { title: string; contentMd: string }[]
    measureReading: boolean
  },
  second: SecondCall,
  job?: StepBridgeJob,
): Promise<CraftStep> {
  await ctx.heartbeat?.()
  const channel = await channelForProject(db, ctx.projectId)
  const frozen = requireCompleteBible(channel)
  const { format } = channel
  const contentMd = dropFixedParagraphs(input.chapter.contentMd, format)
  const reading = input.measureReading ? readingFindings(contentMd, format.readingLevel) : []
  if (ctx.mocked)
    return { ok: true, findings: withReading(mockCraftCheck(contentMd).findings, reading) }
  const index = input.chapter.index
  try {
    const answer = await craftCheckWith(
      completeForProject(ctx.projectId, {}, job),
      {
        bible: frozen,
        outline: ctx.outline,
        chapterIndex: index,
        claimCount: ctx.claims.length,
        previousChapters: input.previousChapters,
        contentMd,
        intent: format.intent,
        readingLevel: format.readingLevel,
        wordsPerMinute: format.wordsPerMinute,
        introRule: format.introRule,
        hasIntroLine: format.introLine.trim() !== '',
        // Chapter 1 starts the story when chapter 0 ended on the opening's question.
        openingEndsChapter:
          index === 1 &&
          input.previousChapters[0] !== undefined &&
          paragraphAsks(dropFixedParagraphs(input.previousChapters[0].contentMd, format)),
      },
      second,
    )
    if (answer.ok) return { ok: true, findings: withReading(answer.value.findings, reading) }
    // A retry is still due: no `stopped`, so the caller makes it in its own step.
    if (answer.retry) return { ok: true, findings: [], retry: answer.retry }
    return { ok: true, findings: [], stopped: answer.issue }
  } catch (error) {
    return gateOr(error)
  }
}

export type CraftVerifyStep =
  | {
      ok: true
      /** The notes sent with the revision whose problem is still in the text, each with its 1-based note number. */
      remaining: { note: number; sentence: string; message: string }[]
      stopped?: string
      retry?: AnswerRetry
    }
  | ReviewGate

/**
 * After a revision the reviewer only verifies (decisions 511 and (number at
 * merge)): the notes that were sent with the chapter's last revision, craft,
 * grounding or seam, against its current text. It raises nothing new, so the
 * review converges. Its two calls never share a step, as the craft check's.
 */
export async function craftVerifyStep(
  ctx: ReviewContext,
  input: { chapter: ReviewChapter; sent: readonly ReviewFinding[] },
  second: SecondCall,
  job?: StepBridgeJob,
): Promise<CraftVerifyStep> {
  await ctx.heartbeat?.()
  const channel = await channelForProject(db, ctx.projectId)
  const contentMd = dropFixedParagraphs(input.chapter.contentMd, channel.format)
  if (ctx.mocked) return { ok: true, ...mockCraftVerify() }
  try {
    const answer = await craftVerifyWith(
      completeForProject(ctx.projectId, {}, job),
      {
        contentMd,
        findings: input.sent.map(({ warning }) => ({
          sentence: warning.sentence,
          kind: warning.kind,
          message: warning.message,
        })),
      },
      second,
    )
    if (answer.ok) return { ok: true, remaining: answer.value.remaining }
    if (answer.retry) return { ok: true, remaining: [], retry: answer.retry }
    return { ok: true, remaining: [], stopped: answer.issue }
  } catch (error) {
    return gateOr(error)
  }
}

// ---------------------------------------------------------------------------
// One revision
// ---------------------------------------------------------------------------

const NOTE_MAX = 300

/** The trail's note for a review revision: the round and what its findings asked. */
export function reviewRevisionNote(round: number, findings: readonly ReviewFinding[]): string {
  const problems: string[] = []
  for (const { warning } of findings) {
    const first = warning.message.split(/(?<=[.!?])\s/)[0] ?? warning.message
    const problem = first.trim().replace(/\.+$/, '')
    if (problem !== '' && !problems.includes(problem)) problems.push(problem)
  }
  return trimText(`review round ${round}: ${problems.join('; ')}`, NOTE_MAX)
}

/** Why a revision that touched the owner's own sentences is refused. */
export const CHANGED_PROTECTED = 'the revision changed a sentence you edited'

export type ReviseStep =
  | {
      ok: true
      contentMd: string
      spoken: string
      /**
       * The code findings the revision left on the chapter that a revision may
       * fix, computed at once on the new text. Absent on a result stored before
       * the field existed, and on an unchanged answer: read as none.
       */
      codeLeft?: ReviewFinding[]
    }
  | { ok: true; refused: string }
  /** A studio review's chapter changed in the database while it was revised: nothing saved. */
  | { ok: true; chapterChanged: true }
  | ReviewGate

/** A draft already below the floor may lose this share of its words, so a one-word fix is not refused. */
const SHORT_DRAFT_SLACK = 0.05

/**
 * Why a revision that cuts the chapter below its outline target is refused, or
 * null. The floor is the one `scriptLint` flags a chapter under
 * (`CHAPTER_LENGTH_FLOOR` of the target). A draft at or above it may not fall
 * below it; a draft already below it may not lose more than 5% of its words.
 * The reason is concrete so the one retry can act on it.
 */
export function targetLengthRefusal(
  ctx: Pick<ReviewContext, 'outline'>,
  index: number,
  draft: string,
  revised: string,
  /** The format's opening: an opening chapter its fixed line closes is the opening alone (decision 520). */
  opening?: OpeningShape,
): string | null {
  if (index >= ctx.outline.chapters.length) return null
  const target = chapterTargetWords(ctx.outline, index, opening)
  if (target <= 0) return null
  const was = countWords(draft)
  const now = countWords(revised)
  if (was === 0) return null
  const floor = CHAPTER_LENGTH_FLOOR * target
  if (was >= floor) {
    return now < floor
      ? `the revision cut the chapter to ${now} words; keep it at or above ${Math.ceil(floor)} (target ${target})`
      : null
  }
  const least = Math.ceil(was * (1 - SHORT_DRAFT_SLACK))
  return now < least
    ? `the revision cut the chapter to ${now} words, and it was already short at ${was}; keep it at ${least} or more (target ${target})`
    : null
}

/**
 * One revision of a chapter against every fixable finding at once. The fixed
 * lines are stripped before and placed after. A revision the guards refuse
 * (spec 2.4 step 4), or one that drops or changes a protected sentence, keeps
 * the chapter as it was. An accepted one is saved through the edit trail as an
 * `automatic` edit; one that comes back unchanged saves nothing.
 */
export async function reviseStep(
  ctx: ReviewContext,
  input: {
    chapter: ReviewChapter
    chapterCount: number
    round: number
    previousChapters: { index?: number; title: string; contentMd: string }[]
    findings: readonly ReviewFinding[]
    /** Why this chapter's first revision this round was refused; set on the one retry. */
    previousRefusal?: string
  },
  job?: StepBridgeJob,
): Promise<ReviseStep> {
  const channel = await channelForProject(db, ctx.projectId)
  const frozen = requireCompleteBible(channel)
  const { format } = channel
  const { chapter } = input
  const draft = dropFixedParagraphs(chapter.contentMd, format)
  const draftHashes = new Set(splitSentences(draft).map(sentenceHash))
  const kept = ctx.protectedSentences.filter((sentence) => draftHashes.has(sentenceHash(sentence)))

  // The dossier's scene lines and cast, read once here: the request shows the
  // scenes, so a fact they hold is a source the guard may let a revision use.
  let dossierTexts: string[] = []
  let answered: string
  if (ctx.mocked) {
    answered = draft
  } else {
    try {
      const project = await getProject(db, ctx.projectId)
      const dossier = await dossierSources(ctx.projectId)
      dossierTexts = [...dossier.scenes, ...dossier.cast]
      const answer = await reviewReviseWith(
        completeForProject(
          ctx.projectId,
          {
            estimateOutputTokens: Math.round(chapterTargetWords(ctx.outline, chapter.index) * 1.6),
          },
          job,
        ),
        {
          bible: frozen,
          caseTitle: project?.title ?? '',
          outline: ctx.outline,
          chapterIndex: chapter.index,
          previousChapters: input.previousChapters,
          claims: [...ctx.claims],
          intent: format.intent,
          scenes: dossier.scenes,
          introLine: format.introLine,
          introLinePlacement: format.introLinePlacement,
          wordsPerMinute: format.wordsPerMinute,
          readingLevel: format.readingLevel,
          draft,
          findings: input.findings.map(({ warning }) => ({
            sentence: warning.sentence,
            kind: warning.kind,
            message: warning.message,
          })),
          protectedSentences: kept,
          ...(input.previousRefusal !== undefined
            ? { previousRefusal: input.previousRefusal }
            : {}),
        },
      )
      if (!answer.ok) return { ok: true, refused: `no usable revision came back (${answer.issue})` }
      answered = answer.value
    } catch (error) {
      return gateOr(error)
    }
  }

  // Each fixed line appears once: a revision that echoes one is stripped of it first.
  const revised = dropFixedParagraphs(answered.trim(), format)
  if (revised.trim() === draft.trim()) {
    return { ok: true, contentMd: chapter.contentMd, spoken: draft }
  }
  const revisedHashes = new Set(splitSentences(revised).map(sentenceHash))
  if (kept.some((sentence) => !revisedHashes.has(sentenceHash(sentence)))) {
    return { ok: true, refused: CHANGED_PROTECTED }
  }
  const allowed = [
    ...ctx.claims.flatMap((claim) => [claim.text, ...(claim.quotes ?? [])]),
    ...dossierTexts,
  ]
  const opening: OpeningShape = {
    intent: format.intent,
    wordsPerMinute: format.wordsPerMinute,
    hasIntroLine: format.introLine.trim() !== '',
    explains: filmExplains(format.intent, frozen.bible),
  }
  // An opening chapter its fixed line closes may be cut back to its question (decision 520).
  // Its tail past the question is not the chapter's to keep, so both length guards
  // measure from the opening the cut leaves.
  const opensTo =
    chapter.index === 0 && fixedLineClosesOpening(opening) ? throughOpeningQuestion(draft) : draft
  const refusal =
    revisionRefusal(draft, revised, allowed, opensTo === draft ? undefined : opensTo) ??
    targetLengthRefusal(ctx, chapter.index, opensTo, revised, opening)
  if (refusal !== null) return { ok: true, refused: refusal }

  const stored = placeFixedLines(revised, chapter.index, input.chapterCount, format)
  // A studio review's mark is re-stamped just before it writes, after the model's wait.
  await ctx.heartbeat?.()
  const save = {
    chapterId: chapter.chapterId,
    afterText: stored,
    editType: 'automatic' as const,
    note: reviewRevisionNote(input.round, input.findings),
    estRuntimeSec: estimateRuntimeSec(stored, format.wordsPerMinute),
  }
  if (ctx.source === 'studio') {
    // Only over the text the review revised: what the owner typed since stays, untouched and unrecorded.
    const saved = await editChapter(db, { ...save, expectBefore: chapter.contentMd })
    if (saved === undefined) return { ok: true, chapterChanged: true }
  } else {
    await editChapter(db, save)
  }
  return {
    ok: true,
    contentMd: stored,
    spoken: revised,
    codeLeft: fixableCodeLeft(
      ctx,
      chapter,
      revised,
      input.previousChapters,
      format,
      opening.explains === true,
    ),
  }
}
