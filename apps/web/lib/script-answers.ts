import {
  buildChapterRequest,
  buildChapterRevisionRequest,
  buildCraftCheckRequest,
  buildCraftVerifyRequest,
  buildOutlineRequest,
  buildReviewRevisionRequest,
  buildSeamCheckRequest,
  buildSelfCheckRequest,
  buildShortsRequest,
  parseCraftCheck,
  parseCraftVerify,
  parseOutline,
  parseSeamCheck,
  parseSelfCheck,
  parseShortsCandidates,
} from '@boom-busters/providers'
import type { CraftVerify, Repair } from '@boom-busters/providers'
import type { CraftCheck, Outline, SeamCheck, ShortsCandidate } from '@boom-busters/schemas'
import {
  answerOrStop,
  callForAnswer,
  callForText,
  type Answer,
  type AnswerComplete,
  type AnswerRetry,
} from '@/lib/answer'

/**
 * The script stage's structured answers (decision 292): the outline, each
 * chapter's self-check and the Shorts marking. Each used to be thrown out of
 * its step on a bad answer and re-run blind by the function's retries, five
 * identical calls; now each costs at most two and then stops the stage with
 * its reason. Kept out of the runners so they can be tested without Inngest.
 */

/**
 * The outline, with what the parser repaired in it (decision 296): the
 * runner carries the repairs to the Shorts marking's notice so Script
 * Studio's strip shows both. The claim count is the list the prompt printed,
 * so a number past it is dropped rather than left to the drafter.
 */
export async function draftOutlineWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildOutlineRequest>[0],
): Promise<{ outline: Outline; repairs: Repair[] }> {
  const answer = await callForAnswer({
    request: buildOutlineRequest(input),
    parse: (text, note) => parseOutline(text, note, input.claims.length),
    complete,
  })
  const outline = answerOrStop(answer, 'The outline could not be drafted')
  return { outline, repairs: answer.ok ? (answer.repairs ?? []) : [] }
}

export async function selfCheckWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildSelfCheckRequest>[0],
) {
  return answerOrStop(
    await callForAnswer({ request: buildSelfCheckRequest(input), parse: parseSelfCheck, complete }),
    `The self-check of "${input.chapterTitle}" could not be read`,
  )
}

/** What a stopped Shorts marking says before its reason. */
export const SHORTS_UNMARKED = 'The Shorts segments could not be marked'

/**
 * The Shorts marking, with what the parser repaired in it (decision 293): the
 * caller stores the candidates and puts the repairs on Script Studio's Shorts
 * strip. A stop is thrown, as before, as a `NonRetriableError` with the reason.
 */
export async function markShortsWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildShortsRequest>[0],
): Promise<{ candidates: ShortsCandidate[]; repairs: Repair[] }> {
  const answer = await callForAnswer({
    request: buildShortsRequest(input),
    parse: parseShortsCandidates,
    complete,
  })
  const candidates = answerOrStop(answer, SHORTS_UNMARKED)
  return { candidates, repairs: answer.ok ? (answer.repairs ?? []) : [] }
}

/**
 * One chapter's narration (decision 293): plain text on `callForText`, so a
 * reply cut off at its budget is asked once more at double it, and a second
 * cut-off stops the stage with the reason. Half a chapter is never returned:
 * saved, it would be read aloud mid-sentence and become the next chapter's seam.
 */
export async function draftChapterWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildChapterRequest>[0],
): Promise<string> {
  return answerOrStop(
    await callForText({ request: buildChapterRequest(input), complete }),
    `Chapter ${input.chapterIndex + 1} could not be drafted`,
  )
}

/**
 * The craft check (decision 464): the `Answer` is returned, never thrown, so
 * a check that cannot be read stops only its own chapter's loop. A budget
 * stop from `complete` is not caught by `callForAnswer` and propagates.
 */
export function craftCheckWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildCraftCheckRequest>[0],
  /**
   * `firstOnly` hands back the retry a failed first answer earned, and
   * `resume` makes only that retry, so a runner can give each call a step of
   * its own and a fresh deadline (decision 461).
   */
  second: { firstOnly?: boolean; resume?: AnswerRetry } = {},
): Promise<Answer<CraftCheck>> {
  return callForAnswer({
    request: buildCraftCheckRequest(input),
    parse: parseCraftCheck,
    complete,
    ...(second.firstOnly ? { firstOnly: true } : {}),
    ...(second.resume ? { resume: second.resume } : {}),
  })
}

/**
 * The craft verify after a revision: only the notes sent are judged, never a
 * new one. Its two calls are split as the craft check's are.
 */
export function craftVerifyWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildCraftVerifyRequest>[0],
  second: { firstOnly?: boolean; resume?: AnswerRetry } = {},
): Promise<Answer<CraftVerify>> {
  return callForAnswer({
    request: buildCraftVerifyRequest(input),
    parse: (text) => parseCraftVerify(text, input),
    complete,
    ...(second.firstOnly ? { firstOnly: true } : {}),
    ...(second.resume ? { resume: second.resume } : {}),
  })
}

/**
 * The whole-script seam check (spec 2.3), returned like the craft check: an
 * answer that cannot be read stops only the model half of that round's seam
 * check. A finding on a chapter the script does not have is dropped, so the
 * request carries every chapter, an empty one included.
 */
export function seamCheckWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildSeamCheckRequest>[0],
  second: { firstOnly?: boolean; resume?: AnswerRetry } = {},
): Promise<Answer<SeamCheck>> {
  return callForAnswer({
    request: buildSeamCheckRequest(input),
    parse: (text, note) => parseSeamCheck(text, note, input.chapters.length),
    complete,
    ...(second.firstOnly ? { firstOnly: true } : {}),
    ...(second.resume ? { resume: second.resume } : {}),
  })
}

/** The review loop's one revision of a chapter against all its findings: plain text, returned. */
export function reviewReviseWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildReviewRevisionRequest>[0],
): Promise<Answer<string>> {
  return callForText({ request: buildReviewRevisionRequest(input), complete })
}

/** The chapter's revision against its craft notes: plain text, returned like the check. */
export function reviseChapterWith(
  complete: AnswerComplete,
  input: Parameters<typeof buildChapterRevisionRequest>[0],
): Promise<Answer<string>> {
  return callForText({ request: buildChapterRevisionRequest(input), complete })
}
