import { channelForProject } from '@boom-busters/db'
import type { AnswerComplete } from '@/lib/answer'
import { db } from '@/lib/db'
import { callLlm } from '@/lib/llm'

/**
 * `callForAnswer`'s call for the app (decision 292): the ledgered `callLlm`,
 * with a retry labelled in the cost ledger. Kept out of `answer.ts`, which
 * the live harnesses import and which must not pull in the database.
 *
 * `firstCall.estimateOutputTokens` narrows the first call's budget estimate
 * for a task that knows how long its answer runs (a chapter, the title
 * options; decision 293). A retry keeps the full-budget estimate: it exists
 * because an answer ran long or went wrong, and an estimate that is too low
 * is the one that walks through a cap.
 */
export function completeForProject(
  projectId: string,
  firstCall: { estimateOutputTokens?: number } = {},
  /**
   * Run each call as a job on the subscription bridge (decision 494, after
   * 472): `scope` names the attempt, unique to the run and step and the same
   * in every step that collects it (the call's label is added); `startedAt`
   * is when the step began. Each call is held at most `BRIDGE_HOLD_MS` and
   * never past `BRIDGE_STEP_BUDGET_MS` into the step, then throws
   * `BridgeAnswerPending` while the job carries on. Any other route ignores it.
   */
  bridgeJob?: { scope: string; startedAt: number },
): AnswerComplete {
  return async (request, call) => {
    const { channelId } = await channelForProject(db, projectId)
    return callLlm(request, {
      projectId,
      channelId,
      ...(call === 'answer' ? firstCall : { purpose: call }),
      ...(bridgeJob
        ? {
            bridgeJob: {
              scope: `${bridgeJob.scope}:${call}`,
              holdMs: bridgeHoldMs(bridgeJob.startedAt),
            },
          }
        : {}),
    })
  }
}

/**
 * The longest one bridge call is held before the step hands back "still
 * writing" (decision 472's 165 s): with the first step and four collects that
 * is about 14 minutes, inside the bridge's 15-minute cap on a job.
 */
export const BRIDGE_HOLD_MS = 165_000

/**
 * How far into a step its bridge calls may still be held: the route's 300 s
 * `maxDuration` less a margin for the step's own reads and writes. A second
 * call in the same step (a retry) is held only for what is left of it.
 */
export const BRIDGE_STEP_BUDGET_MS = 240_000

/** How long a call made now may be held, for a step that began at `startedAt`. */
export function bridgeHoldMs(startedAt: number, now: number = Date.now()): number {
  return Math.max(0, Math.min(BRIDGE_HOLD_MS, startedAt + BRIDGE_STEP_BUDGET_MS - now))
}

/**
 * `completeForProject` for a call charged to a channel and no project: the
 * Motion tab's reading and identity draft (spec 2026-11-04), as the bible
 * drafter's calls are.
 */
export function completeForChannel(
  channelId: string,
  firstCall: { estimateOutputTokens?: number } = {},
): AnswerComplete {
  return async (request, call) =>
    callLlm(request, {
      channelId,
      ...(call === 'answer' ? firstCall : { purpose: call }),
    })
}
