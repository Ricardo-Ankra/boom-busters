import { MAX_OUTPUT_TOKENS } from '@boom-busters/providers'
import type { LLMTaskRequest, Note, Repair } from '@boom-busters/providers'
import { AnswerDeclined, ContentPolicyError, ValidationError } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'

/**
 * One answer, at most two calls (decision 292; three with `thirdTry`, 578). A refused or cut-off answer
 * used to be thrown out of its Inngest step, and the function's `retries`
 * re-ran the identical request: same prompt, same budget, no word of what
 * was wrong, so the same mistake was bought again (a Director's Book redraft
 * paid for three Opus calls and stored nothing).
 *
 * Here the task's parser repairs what it safely can and validates; a cut-off
 * is asked once more at double the budget, a refusal once more with its
 * reason; the second call's outcome is final. Pure: the call is injected, so
 * the app binds it to the ledgered `callLlm` (`completeForProject`) and a
 * live harness binds its own.
 *
 * A reply the provider flags as truncated whose parse then fails counts as a
 * cut-off, not a refusal: Gemini and OpenAI hand back empty or partial text
 * when reasoning eats the budget, and only a bigger budget can help.
 *
 * Decision 293: a parser reports each repair it makes through `note`, and an
 * answer carries the repairs of the attempt that succeeded, for the card it
 * lands on. A deliberate decline and a provider's content refusal are final:
 * the same request would be declined again. `callForText` is the plain-text
 * sibling, where a truncated reply is always a cut-off.
 */

export type AnswerCall = 'answer' | 'retry: cut off' | 'retry: refused' | 'retry: refused again'

export type AnswerComplete = (
  request: LLMTaskRequest,
  call: AnswerCall,
) => Promise<{ text: string; truncated?: boolean }>

/**
 * The second call a failed first answer earns, and why (decision 461): what
 * `firstOnly` hands back so a caller can make it in a step of its own, and
 * what `resume` takes to make it there.
 */
export type AnswerRetry =
  | { call: 'retry: cut off' | 'retry: refused'; issue: string }
  /** The third and last call (decision 578), with why the answer before the refused one failed. */
  | { call: 'retry: refused again'; issue: string; earlier: string }

export type Answer<T> =
  | { ok: true; value: T; calls: 1 | 2 | 3; repairs?: Repair[] }
  | {
      ok: false
      issue: string
      calls: 1 | 2 | 3
      declined?: true
      /** With `firstOnly` or `thirdTry`: the retry still due, for the caller to make. */
      retry?: AnswerRetry
    }

export const ANSWER_CUT_OFF = 'the answer was cut off at its length limit'

export const EMPTY_ANSWER = 'the answer was empty'

const isCutOff = (error: unknown): error is ValidationError =>
  error instanceof ValidationError && error.field === 'maxTokens'

/** The request a retry after a refusal sends by default: the same, with the reason last. */
export function withRefusal(request: LLMTaskRequest, reason: string): LLMTaskRequest {
  return {
    ...request,
    messages: [
      ...request.messages,
      {
        role: 'user',
        content: `Your previous answer was refused: ${reason}. Answer again in full with that fixed.`,
      },
    ],
  }
}

type Attempt<T> =
  | { ok: true; value: T; repairs: Repair[] }
  | { ok: false; cutOff: boolean; final: boolean; declined: boolean; issue: string }

type AnswerInput<T> = {
  request: LLMTaskRequest
  /**
   * Repairs (reporting each through `note`), then validates; throws (or
   * rejects with) `ValidationError` for an answer it cannot use. It may be
   * async: the graphics designer's layout check renders in a browser.
   */
  parse: (text: string, note: Note) => T | Promise<T>
  complete: AnswerComplete
  /** Rebuilds the request for the retry after a refusal; by default the reason is added last. */
  retryWithReason?: (reason: string) => LLMTaskRequest
  /** What a final cut-off reports; `ANSWER_CUT_OFF` by default. */
  cutOffIssue?: string
  /** Plain text: a reply flagged as truncated is a cut-off even when it parses. */
  truncatedIsCutOff?: boolean
  /**
   * Stop after a failed first answer and hand back the retry it earned, not
   * make it (decision 461): a caller whose two answers cannot share one step's
   * time makes the retry in a step of its own, through `resume`.
   */
  firstOnly?: boolean
  /** Make only this retry, the first answer having been made and failed in an earlier step. */
  resume?: AnswerRetry
  /**
   * A resumed retry that is refused hands back one more (decision 578), which
   * the caller makes in another step through `resume`, told both refusals so
   * that mending the second does not bring back the first. Only through
   * `resume`: calls made together keep to two.
   */
  thirdTry?: boolean
  /**
   * The most a cut-off's doubled retry may ask for; `MAX_OUTPUT_TOKENS` by
   * default. The graphics designer asks more (decision 541): its first answer
   * already sits at the shared cap, so without its own a cut-off had no retry.
   */
  maxOutputTokens?: number
}

const refused = (issue: string, cutOff = false): Attempt<never> => ({
  ok: false,
  cutOff,
  final: false,
  declined: false,
  issue,
})

async function attempt<T>(
  input: AnswerInput<T>,
  request: LLMTaskRequest,
  call: AnswerCall,
): Promise<Attempt<T>> {
  let reply: { text: string; truncated?: boolean }
  try {
    reply = await input.complete(request, call)
  } catch (error) {
    // Only a cut-off from the call is the answer's fault; anything else the
    // call throws (a rejected key, a budget stop, a provider error) is not.
    if (isCutOff(error)) return refused(error.message, true)
    // The provider refused the content: the identical request is refused again.
    if (error instanceof ContentPolicyError) {
      return { ok: false, cutOff: false, final: true, declined: false, issue: error.message }
    }
    // A call-side ValidationError (a rejected key, an exhausted balance, a
    // preflight miss) is wrapped as spec 2.1 says: Inngest would retry it blind.
    if (error instanceof ValidationError) {
      throw new NonRetriableError(error.message, { cause: error })
    }
    throw error
  }
  if (input.truncatedIsCutOff && reply.truncated === true) return refused(ANSWER_CUT_OFF, true)
  const repairs: Repair[] = []
  try {
    const value = await input.parse(reply.text, (repair) => {
      repairs.push(repair)
    })
    return { ok: true, value, repairs }
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    if (error instanceof AnswerDeclined) {
      return { ok: false, cutOff: false, final: true, declined: true, issue: error.message }
    }
    return refused(error.message, isCutOff(error) || reply.truncated === true)
  }
}

function landed<T>(attempted: { value: T; repairs: Repair[] }, calls: 1 | 2 | 3): Answer<T> {
  return attempted.repairs.length > 0
    ? { ok: true, value: attempted.value, calls, repairs: attempted.repairs }
    : { ok: true, value: attempted.value, calls }
}

function stopped(issue: string, calls: 1 | 2 | 3, declined: boolean): Answer<never> {
  return declined ? { ok: false, issue, calls, declined: true } : { ok: false, issue, calls }
}

/** The refusal a retry is sent back with: a third call's names both (decision 578). */
function refusalOf(due: AnswerRetry): string {
  return due.call === 'retry: refused again'
    ? `${due.issue}; the answer before that one was refused too: ${due.earlier}`
    : due.issue
}

export async function callForAnswer<T>(input: AnswerInput<T>): Promise<Answer<T>> {
  const cutOffIssue = input.cutOffIssue ?? ANSWER_CUT_OFF
  const ceiling = input.maxOutputTokens ?? MAX_OUTPUT_TOKENS

  let due: AnswerRetry
  if (input.resume) {
    due = input.resume
  } else {
    const first = await attempt(input, input.request, 'answer')
    if (first.ok) return landed(first, 1)
    if (first.final) return stopped(first.issue, 1, first.declined)
    // The same budget is cut off at the same place; only a bigger one can help.
    if (first.cutOff && input.request.maxTokens >= ceiling) {
      return stopped(cutOffIssue, 1, false)
    }
    due = first.cutOff
      ? { call: 'retry: cut off', issue: first.issue }
      : { call: 'retry: refused', issue: first.issue }
    if (input.firstOnly) {
      return { ok: false, issue: first.cutOff ? cutOffIssue : first.issue, calls: 1, retry: due }
    }
  }

  const retry: LLMTaskRequest =
    due.call === 'retry: cut off'
      ? { ...input.request, maxTokens: Math.min(ceiling, input.request.maxTokens * 2) }
      : input.retryWithReason
        ? input.retryWithReason(refusalOf(due))
        : withRefusal(input.request, refusalOf(due))

  const last = due.call === 'retry: refused again'
  const calls = last ? 3 : 2
  const retried = await attempt(input, retry, due.call)
  if (retried.ok) return landed(retried, calls)
  if (input.thirdTry && input.resume && !last && !retried.cutOff && !retried.final) {
    return {
      ok: false,
      issue: retried.issue,
      calls,
      retry: { call: 'retry: refused again', issue: retried.issue, earlier: due.issue },
    }
  }
  return stopped(retried.cutOff ? cutOffIssue : retried.issue, calls, retried.declined)
}

/**
 * A plain-text answer (a chapter, the weekly digest, a rewritten passage):
 * the same two calls, but a truncated reply is always a cut-off, so nothing
 * half-written is kept, and an empty reply is refused once with its reason.
 */
export function callForText(input: {
  request: LLMTaskRequest
  complete: AnswerComplete
  cutOffIssue?: string
}): Promise<Answer<string>> {
  return callForAnswer({
    ...input,
    parse: (text) => {
      if (text.trim() === '') throw new ValidationError(EMPTY_ANSWER, { field: 'text' })
      return text
    },
    truncatedIsCutOff: true,
  })
}

/**
 * The stop `answerOrStop` throws: a `NonRetriableError` naming what stopped
 * and why, that also keeps the bare reason, so a caller that words the stop
 * for a card of its own (the redraft, decision 293) need not unpick the
 * message. Its `name` stays `NonRetriableError`, which Inngest also reads.
 */
export class AnswerStopped extends NonRetriableError {
  readonly issue: string

  constructor(what: string, issue: string) {
    super(`${what}: ${issue}`)
    this.issue = issue
  }
}

/**
 * The value, or a stop Inngest will not retry: the reason reaches the stage's
 * failure card through the function's `onFailure`, and no blind re-run buys
 * the same answer again.
 */
export function answerOrStop<T>(answer: Answer<T>, what: string): T {
  if (answer.ok) return answer.value
  throw new AnswerStopped(what, answer.issue)
}
