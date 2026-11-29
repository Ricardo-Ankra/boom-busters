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

/** What a step returns while the bridge is still writing its answer: nothing to keep yet. */
export type StillWriting = { pending: true }

/**
 * One attempt over as many steps as its answer needs (decision 472): `id`
 * asks; while the bridge is still writing, `<id>-collect-<n>` asks again with
 * the same options, which collects the answer the moment it exists. Answers
 * an earlier step already collected come back from the bridge's cache at
 * once, so only the call still being written is waited on. The outcome after
 * the last collect may still be pending; the caller says so.
 */
export async function untilAnswered<T>(
  run: StepRunner,
  id: string,
  attempt: () => Promise<T>,
): Promise<T> {
  let outcome = await run(id, attempt)
  for (let n = 1; isPending(outcome) && n <= BRIDGE_COLLECTS_MAX; n += 1) {
    outcome = await run(`${id}-collect-${n}`, attempt)
  }
  return outcome
}

/** True for a step outcome that says the bridge is still writing. */
export function isPending(outcome: unknown): outcome is StillWriting {
  return (
    typeof outcome === 'object' &&
    outcome !== null &&
    (outcome as { pending?: unknown }).pending === true
  )
}
