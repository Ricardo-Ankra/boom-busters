/**
 * A model call that runs as a job on the subscription bridge (decision 472),
 * collected over as many Inngest steps as its answer needs. The designer
 * started it; the script stage uses it too (decision 494), so a slow answer
 * waits on the PC instead of running into Vercel's 300 s ceiling, which
 * Inngest reports as "Your server returned HTTP 504 before the SDK responded".
 */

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
