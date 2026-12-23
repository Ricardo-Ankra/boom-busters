import {
  channelForProject,
  flagTake,
  getProject,
  recordRunEvent,
  setProjectStage,
  setRunStatus,
  updateWorkspace,
} from '@boom-busters/db'
import type { ProjectStage } from '@boom-busters/db'
import { monthKey, SubscriptionBridgeUnavailableError } from '@boom-busters/schemas'
import type { BudgetExceededError, GateStage, NoticeSubject } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { channelHref } from '@/lib/channel-href'
import { recordStop } from '@/lib/notices'
import { notify } from '@/lib/notify'
import { resolveRunRowId } from '../middleware/run-mirror'

/**
 * Opening and closing gates — the two places where a durable run hands control
 * to a human and takes it back (build spec principle 1).
 *
 * A gate is not an entity. A review gate *is* `projects.stageStatus =
 * 'awaiting_review'`; a budget gate *is* a run at `awaiting_gate` with an
 * unclosed `gate.opened` event. These helpers keep the two representations
 * written together, so nothing can park a run without the UI showing why.
 */

export interface GateContext {
  inngestRunId: string
  functionId: string
  projectId: string
}

async function runRowId(ctx: GateContext): Promise<string> {
  return resolveRunRowId({
    inngestRunId: ctx.inngestRunId,
    functionId: ctx.functionId,
    projectId: ctx.projectId,
  })
}

// ---------------------------------------------------------------------------
// Review gates
// ---------------------------------------------------------------------------

export async function openReviewGate(
  ctx: GateContext,
  gate: { stage: GateStage; projectStage: ProjectStage; summary: string },
): Promise<void> {
  const runId = await runRowId(ctx)

  await setProjectStage(db, ctx.projectId, {
    stage: gate.projectStage,
    stageStatus: 'awaiting_review',
  })
  await recordRunEvent(db, {
    runId,
    kind: 'gate.opened',
    message: gate.summary,
    data: { gate: gate.stage },
  })
  await setRunStatus(db, runId, 'awaiting_gate')

  await notify({
    kind: 'gate-open',
    title: `${gate.stage} ready for review`,
    body: gate.summary,
    href: `/projects/${ctx.projectId}`,
  })
}

export async function closeReviewGate(
  ctx: GateContext,
  gate: {
    stage: GateStage
    nextStage: ProjectStage
    /**
     * What the project reads afterwards. `running` hands straight on to the
     * next stage's runner; the script gate passes `approved` and stays put,
     * because voice waits for the owner's press (decision 557).
     */
    nextStatus?: 'running' | 'approved'
    /** Overrides the audit line — the visuals PLAN park closes with its own words. */
    message?: string
  },
): Promise<void> {
  const runId = await runRowId(ctx)

  await recordRunEvent(db, {
    runId,
    kind: 'gate.closed',
    message: gate.message ?? `${gate.stage} approved`,
    data: { gate: gate.stage },
  })
  await setRunStatus(db, runId, 'running')
  await setProjectStage(db, ctx.projectId, {
    stage: gate.nextStage,
    stageStatus: gate.nextStatus ?? 'running',
  })
}

/**
 * The gate that did not need to park — exception-based gating, by decision
 * (2026-08-16).
 *
 * A review gate exists to stop something that needs a human: an unsourced
 * claim, a self-check warning, a flagged take. When the stage finishes with
 * *none* of those, parking anyway is ceremony — the human walks over, finds a
 * green screen, and presses Approve to confirm what the machine already
 * verified. So a clean stage records that the gate opened and closed in the
 * same breath, tells the human it moved on (the Activity drawer and a
 * notification both say so, with the summary they would have reviewed), and
 * the pipeline continues. Everything is still reviewable after the fact, and
 * stage navigation can always walk back and re-run.
 *
 * The caller decides what "clean" means — the blockers are stage facts, and
 * they are the same predicates the approve action enforces server-side, so
 * the auto path can never wave through what a human could not have.
 */
export async function autoCloseReviewGate(
  ctx: GateContext,
  gate: {
    stage: GateStage
    nextStage: ProjectStage
    summary: string
    /** As `closeReviewGate`'s: `approved` stays on the stage, `running` moves on. */
    nextStatus?: 'running' | 'approved'
  },
): Promise<void> {
  const runId = await runRowId(ctx)

  await recordRunEvent(db, {
    runId,
    kind: 'gate.opened',
    message: gate.summary,
    data: { gate: gate.stage },
  })
  await recordRunEvent(db, {
    runId,
    kind: 'gate.closed',
    message:
      gate.nextStatus === 'approved'
        ? `${gate.stage} clean — approved automatically`
        : `${gate.stage} clean — approved automatically and moved on`,
    data: { gate: gate.stage, auto: true },
  })
  await setProjectStage(db, ctx.projectId, {
    stage: gate.nextStage,
    stageStatus: gate.nextStatus ?? 'running',
  })

  await notify({
    kind: 'gate-auto',
    title:
      gate.nextStatus === 'approved'
        ? `${gate.stage} clean — approved without you`
        : `${gate.stage} clean — moved on without you`,
    body: gate.summary,
    href: `/projects/${ctx.projectId}`,
  })
}

// ---------------------------------------------------------------------------
// Budget gate
// ---------------------------------------------------------------------------

/** The budget error as the Needs-you card and the run event need it. */
export function budgetGateData(error: BudgetExceededError): Record<string, unknown> {
  return {
    gate: 'budget',
    provider: error.provider,
    operation: error.operation,
    budgetUsd: error.budgetUsd,
    monthSpendUsd: error.monthSpendUsd,
    estimateUsd: error.estimateUsd,
    /**
     * The words every consumer of this record falls back on. Without this,
     * a runner that fails its stage on an overage notified "A run failed:
     * Unknown error", the one failure whose cause was known to the cent
     * (audit, decision 234). The error already says it best.
     */
    message: error.message,
    // The PC that answers on the Claude subscription could not take the call
    // (decision 469): the card asks for a Resume, not an overage.
    ...(error instanceof SubscriptionBridgeUnavailableError ? { bridgeReason: error.reason } : {}),
  }
}

/**
 * The id of the step a runner fails its stage in after a budget stop, named
 * for what stopped it (decision 501). A bridge park travels as a budget error,
 * so `chapter-0-over-budget` once sent the diagnosis to a $150 ceiling with
 * $2 spent while the real cause was a PC that did not answer in time. The
 * gate is memoised step output, so a replay names the step the same way.
 */
export function budgetStopStepId(prefix: string, gate: Record<string, unknown>): string {
  return `${prefix}-${gate['bridgeReason'] !== undefined ? 'bridge-parked' : 'over-budget'}`
}

export async function openBudgetGate(
  ctx: GateContext,
  gate: Record<string, unknown>,
): Promise<void> {
  // Resolved before anything is written: a lookup that fails after the run
  // is parked would leave it at the gate with no notice sent.
  const { slug } = await channelForProject(db, ctx.projectId)
  const runId = await runRowId(ctx)

  const bridgeParked = gate['bridgeReason'] !== undefined

  await recordRunEvent(db, {
    runId,
    kind: 'gate.opened',
    message: bridgeParked
      ? `Parked: your PC could not take the Claude call. ${String(gate['message'])}`
      : `Over budget on ${String(gate['provider'])} — approve the overage or abort`,
    data: gate,
  })
  await setRunStatus(db, runId, 'awaiting_gate')

  await notify({
    kind: 'budget-gate',
    title: bridgeParked ? 'Parked: waiting for your PC' : 'Over budget',
    body: bridgeParked
      ? String(gate['message'])
      : `${String(gate['provider'])} needs $${Number(gate['estimateUsd']).toFixed(4)} ` +
        `against a $${Number(gate['budgetUsd']).toFixed(2)} cap.`,
    href: bridgeParked ? `/projects/${ctx.projectId}` : channelHref(slug, '/costs'),
  })
}

export async function closeBudgetGate(ctx: GateContext, message: string): Promise<void> {
  const runId = await runRowId(ctx)
  await recordRunEvent(db, {
    runId,
    kind: 'gate.closed',
    message,
    data: { gate: 'budget' },
  })
  await setRunStatus(db, runId, 'running')
}

/**
 * Record the headroom the human granted. The budget is the workspace's, one
 * ceiling for every channel, so the headroom is written there and not to the
 * channel whose run parked. Written into settings rather than held in the
 * run, so the cap the guard reads and the cap the Costs screen shows are the
 * same number, and so it expires with the month.
 */
export async function grantOverage(additionalUsd: number, now: Date = new Date()): Promise<void> {
  // A $0 approval is the Resume of a run parked on the subscription bridge
  // (decision 469). Writing it would replace, not add to, an overage the owner
  // already approved this month, so it changes nothing.
  if (additionalUsd <= 0) return
  await updateWorkspace(db, {
    budgets: {
      approvedOverage: {
        month: monthKey(now),
        usd: additionalUsd,
        approvedAt: now.toISOString(),
      },
    },
  })
}

// ---------------------------------------------------------------------------
// Failure and cancellation
// ---------------------------------------------------------------------------

export async function markStageFailed(
  ctx: GateContext,
  error: Record<string, unknown>,
): Promise<void> {
  await setProjectStage(db, ctx.projectId, { stageStatus: 'failed' })
  await notify({
    kind: 'run-failed',
    title: 'A run failed',
    body: String(error['message'] ?? 'Unknown error'),
    href: `/projects/${ctx.projectId}`,
  })
}

/** The card a side job's stop is shown on (decision 293); the project strip by default. */
export type SideJobSubject = { subject: NoticeSubject; subjectId?: string | null }

/**
 * A slot side job's subject, from the slot id its event carried; a malformed
 * event has none, and its stop then shows on the project strip.
 */
export function slotSubject(slotId: unknown): SideJobSubject | undefined {
  return typeof slotId === 'string' ? { subject: 'slot', subjectId: slotId } : undefined
}

/**
 * A side job fails while the main run may be parked at an open review gate
 * (decision 234, generalising decision 219). The retaker, the slot
 * re-fetcher and the slot re-typer all run INSIDE a parked review: failing
 * the STAGE there tears the review room down: the gate bar vanishes,
 * approval becomes unreachable, and later successes never restore it. So
 * while the review is parked, the failure is words: a `stopped` notice on
 * the card it concerns (decision 293; the project strip unless `subject`
 * names another), a notification, and whatever row-level state the caller
 * wrote. A `subject` of `null` writes no notice: the caller's row state
 * already says it on the card, which would otherwise say it twice (decision
 * 294). Only when the stage is NOT parked does it escalate to the stage, as
 * a plain run failure would, and the Needs-you card says why.
 */
export async function markSideJobFailed(
  ctx: GateContext,
  title: string,
  error: Record<string, unknown>,
  subject?: SideJobSubject | null,
): Promise<void> {
  const project = await getProject(db, ctx.projectId)
  if (project?.stageStatus !== 'awaiting_review') {
    await markStageFailed(ctx, error)
    return
  }
  const message = String(error['message'] ?? 'Unknown error')
  // The notification alone reached only a server log: production sends no email.
  if (subject !== null) {
    await recordStop(
      {
        projectId: ctx.projectId,
        subject: subject?.subject ?? 'project',
        subjectId: subject?.subjectId ?? null,
      },
      'stopped',
      `${title}: ${message}`,
    )
  }
  await notify({
    kind: 'run-failed',
    title,
    body: message,
    href: `/projects/${ctx.projectId}`,
  })
}

/**
 * A retake fails INSIDE an open review gate: the parked runner never learns a
 * retake happened (voice-retaker's header), so the room is still open and the
 * failure belongs to the ROW, not the stage (decision 219). Calling
 * markStageFailed here tore the review UI down — the gate bar vanished,
 * approval became unreachable, and a later successful retake never restored
 * it (found live: two 401s from a mis-pasted key dead-ended a project whose
 * every paragraph had audio). Instead the failed take is flagged with the
 * error, so the row names the problem and the approval blocker holds the
 * gate shut until the human acts. Only when the stage is NOT parked at
 * review (the retake raced a restart, say) does the failure escalate to the
 * stage, as before.
 */
export async function markRetakeFailed(
  ctx: GateContext,
  takeId: string | undefined,
  error: Record<string, unknown>,
): Promise<void> {
  const project = await getProject(db, ctx.projectId)
  if (project?.stageStatus !== 'awaiting_review') {
    await markStageFailed(ctx, error)
    return
  }

  const message = String(error['message'] ?? 'The retake failed.')
  if (takeId) {
    try {
      await flagTake(db, takeId, `Retake failed: ${message}`)
    } catch {
      // The take can be gone (project deleted mid-flight); the notification
      // below still carries the failure.
    }
  }
  await notify({
    kind: 'run-failed',
    title: 'A retake failed',
    body: message,
    href: `/projects/${ctx.projectId}`,
  })
}
