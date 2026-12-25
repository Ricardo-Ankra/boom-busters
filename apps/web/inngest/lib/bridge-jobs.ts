/**
 * A model call that runs as a job on the subscription bridge (decision 472),
 * collected over as many Inngest steps as its answer needs. The designer
 * started it; the script stage uses it too (decision 494), so a slow answer
 * waits on the PC instead of running into Vercel's 300 s ceiling, which
 * Inngest reports as "Your server returned HTTP 504 before the SDK responded".
 */

import { BridgeAnswerPending } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import type { AnswerRetry } from '@/lib/answer'

/** A step's bridge job (decision 494): the attempt's name and when the step began. */
export type StepBridgeJob = { scope: string; startedAt: number }

/**
 * One step's model work as a bridge job (decision 494, as the designer's in
 * 472): the job is named for the attempt and timed from now, and an answer
 * the bridge is still writing comes back as `StillWriting`, with nothing
 * stored, for a later step to collect. Every other error is the step's own.
 */
export async function asBridgeStep<T>(
  scope: string,
  body: (job: StepBridgeJob) => Promise<T>,
): Promise<T | StillWriting> {
  try {
    return await body({ scope, startedAt: Date.now() })
  } catch (error) {
    // Named, so a retry still pending after its answer landed gets collects of its own.
    if (error instanceof BridgeAnswerPending) return { pending: true, job: error.jobKey }
    throw error
  }
}

/** Why a call the bridge had still not answered after every collect ended (decision 494). */
export const NO_ANSWER = 'the model had not answered after about 14 minutes'

/** What a stage stopped by such a call says: which step, and why. */
export function tookTooLong(what: string): string {
  return `${what} took too long: ${NO_ANSWER}`
}

/** `step.run`, as the helper needs it; the runners pass `(id, fn) => step.run(id, fn)`. */
export type StepRunner = <T>(id: string, fn: () => Promise<T>) => Promise<T>

/**
 * How many more steps may come back for one attempt's answer while the
 * bridge is still writing it (decision 472). Each holds the call up to
 * `BRIDGE_HOLD_MS`, so with the first that is about 14 minutes, inside the
 * bridge's 15-minute limit on a job.
 */
export const BRIDGE_COLLECTS_MAX = 4

/**
 * What a step returns while the bridge is still writing its answer: nothing
 * to keep yet. `job` names the call being waited on, when the step knows it.
 */
export type StillWriting = { pending: true; job?: string }

/**
 * One attempt over as many steps as its answer needs (decision 472): `id`
 * asks; while the bridge is still writing, `<id>-collect-<n>` asks again with
 * the same options, which collects the answer the moment it exists. Answers
 * an earlier step already collected come back from the bridge's cache at
 * once, so only the call still being written is waited on.
 *
 * Each job gets `BRIDGE_COLLECTS_MAX` collects of its own (decision 494): a
 * step with two calls (an answer and the retry it earned) can find its retry
 * pending only in a late collect, and that retry would otherwise inherit what
 * the first answer left. Every call has two labels at most, so this ends. The
 * outcome after the last collect may still be pending; the caller says so.
 */
export async function untilAnswered<T>(
  run: StepRunner,
  id: string,
  attempt: () => Promise<T>,
): Promise<T> {
  let outcome = await run(id, attempt)
  let waitingOn = pendingJob(outcome)
  let left = BRIDGE_COLLECTS_MAX
  for (let n = 1; isPending(outcome) && left > 0; n += 1) {
    left -= 1
    outcome = await run(`${id}-collect-${n}`, attempt)
    const job = pendingJob(outcome)
    if (isPending(outcome) && job !== waitingOn) {
      waitingOn = job
      left = BRIDGE_COLLECTS_MAX
    }
  }
  return outcome
}

/** The retry a design step handed back, when its answer was refused and earned one. */
function dueRetry(outcome: unknown): AnswerRetry | undefined {
  if (typeof outcome !== 'object' || outcome === null) return undefined
  const { ok, retry } = outcome as { ok?: unknown; retry?: AnswerRetry }
  return ok === true ? retry : undefined
}

/**
 * A graphic's retries, each in a step of its own with a fresh 240 s (decision
 * 470): `<id>` makes the one the first answer earned, and `<id>-again` a
 * third and last when that is refused too (decision 578). About a third of the
 * drawn designs failed both of two tries, mostly for a different reason each
 * time. `attempt` is given the retry and the step's name, which names its
 * bridge job. A run parked on these steps before a deploy replays outcomes
 * with no `retry`, so it goes on as it did.
 */
export async function withDesignRetries<T>(
  run: StepRunner,
  first: T,
  id: string,
  attempt: (retry: AnswerRetry, scope: string) => () => Promise<T>,
): Promise<T> {
  let outcome = first
  for (const step of [id, `${id}-again`]) {
    const retry = dueRetry(outcome)
    if (!retry) break
    outcome = await untilAnswered(run, step, attempt(retry, step))
  }
  return outcome
}

/** A step whose model calls run as bridge jobs, as `answeredSteps` builds it. */
export type Answered = <T>(
  id: string,
  what: string,
  body: (job: StepBridgeJob) => Promise<T>,
) => Promise<T>

/**
 * The script stage's step helper (decision 494): while the bridge is still
 * writing, `<id>-collect-<n>` asks again and collects the answer, so a slow
 * answer waits on the PC instead of running into Vercel's 300 s ceiling
 * (Inngest's "HTTP 504 before the SDK responded"). One still unwritten after
 * every collect stops the function and says which step. A run parked before
 * this helper existed replays an outcome that is never pending, so it goes on
 * as it did. The script run and Script Studio's review share it.
 */
export function answeredSteps(run: StepRunner, runId: string): Answered {
  return async <T>(
    id: string,
    what: string,
    body: (job: StepBridgeJob) => Promise<T>,
  ): Promise<T> => {
    const outcome = await untilAnswered(run, id, () => asBridgeStep(`${runId}/${id}`, body))
    if (isPending(outcome)) throw new NonRetriableError(tookTooLong(what))
    return outcome as T
  }
}

/**
 * A step whose answer is a second opinion (decision 514, the graphic review):
 * collected exactly as `answeredSteps` does, under the same job names, but one
 * the bridge has still not written after every collect gives `null` and never
 * stops the run, so the caller goes on without it.
 */
export function optionalAnsweredSteps(
  run: StepRunner,
  runId: string,
): <T>(id: string, body: (job: StepBridgeJob) => Promise<T>) => Promise<T | null> {
  return async <T>(id: string, body: (job: StepBridgeJob) => Promise<T>): Promise<T | null> => {
    const outcome = await untilAnswered(run, id, () => asBridgeStep(`${runId}/${id}`, body))
    return isPending(outcome) ? null : (outcome as T)
  }
}

function pendingJob(outcome: unknown): string | undefined {
  return isPending(outcome) ? outcome.job : undefined
}

/** True for a step outcome that says the bridge is still writing. */
export function isPending(outcome: unknown): outcome is StillWriting {
  return (
    typeof outcome === 'object' &&
    outcome !== null &&
    (outcome as { pending?: unknown }).pending === true
  )
}
