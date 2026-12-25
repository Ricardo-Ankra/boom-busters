/**
 * The pipeline error taxonomy (build spec section 7).
 *
 * The retry policy in every runner is one line — `isRetriable(error)` — and
 * this file is what makes that line correct. Three properties matter:
 *
 * - **retriable**: Inngest retries it (4 attempts, backoff + jitter).
 * - **gated**: it is not a failure at all. `BudgetExceededError` parks the run
 *   on a budget gate and the UI asks the human to approve the overage or abort
 *   (section 6). Nothing silently dies because a cap was hit.
 * - **spentUsd**: money that left the account before the error. The cost guard
 *   records it instead of releasing the reservation, so a provider that
 *   charged for a failed call still shows up in the ledger.
 *
 * These live in `schemas` rather than `providers` because `cost`, the Inngest
 * runners and the UI all classify errors, and none of them may depend on the
 * provider adapters.
 */

export interface PipelineErrorOptions {
  cause?: unknown
  /** Money already spent when the call failed. Recorded, never released. */
  spentUsd?: number
}

export class PipelineError extends Error {
  /** Whether Inngest should retry. Overridden per subclass, never per instance. */
  readonly retriable: boolean = false
  /** Whether this parks the run on a gate rather than failing it. */
  readonly gated: boolean = false
  readonly spentUsd: number | undefined

  constructor(message: string, options: PipelineErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = new.target.name
    this.spentUsd = options.spentUsd
  }
}

/** A provider was reachable but unhappy — 5xx, overloaded, connection reset. */
export class TransientProviderError extends PipelineError {
  override readonly retriable = true
  readonly provider: string
  readonly status: number | undefined

  constructor(
    provider: string,
    message: string,
    options: PipelineErrorOptions & { status?: number } = {},
  ) {
    super(`${provider}: ${message}`, options)
    this.provider = provider
    this.status = options.status
  }
}

/**
 * Rate limited. `retryAfterMs` comes from the provider's `retry-after` header
 * and the runner honours it rather than using its own backoff (section 7).
 */
export class RateLimitError extends TransientProviderError {
  readonly retryAfterMs: number | undefined

  constructor(
    provider: string,
    message: string,
    options: PipelineErrorOptions & { status?: number; retryAfterMs?: number } = {},
  ) {
    super(provider, message, options)
    this.retryAfterMs = options.retryAfterMs
  }
}

/** Malformed input or output. Retrying sends the same bad payload again. */
export class ValidationError extends PipelineError {
  readonly field: string | undefined

  constructor(message: string, options: PipelineErrorOptions & { field?: string } = {}) {
    super(message, options)
    this.field = options.field
  }
}

/**
 * The model declined the task in its own words (an `{"error": ...}` answer,
 * decision 293). A refusal to every catch that knows only `ValidationError`,
 * but final to the answer helper: asking again buys the same honest no.
 */
export class AnswerDeclined extends ValidationError {}

/** A provider refused the content. Needs a human, not another attempt. */
export class ContentPolicyError extends PipelineError {
  readonly provider: string

  constructor(provider: string, message: string, options: PipelineErrorOptions = {}) {
    super(`${provider}: ${message}`, options)
    this.provider = provider
  }
}

/**
 * The app's own refusal, before any image call (decision 574): the prompt names
 * a real person the film never draws, or asks for a real photograph. A
 * `ValidationError`, so a Short that cannot have the picture says why.
 */
export class RealPersonError extends ValidationError {}

/**
 * A monthly cap (or the kill switch) would be crossed by this call. Not a
 * failure: the run parks on `waitForEvent('budget/approved')` and the UI shows
 * an "Over budget — approve overage / abort" card (section 6).
 */
export class BudgetExceededError extends PipelineError {
  override readonly gated = true
  /** The provider whose call tripped the ceiling — attribution, not a cap. */
  readonly provider: string
  readonly operation: string
  /** The global monthly ceiling. One number across every provider. */
  readonly budgetUsd: number
  /** Total spent this month, across every provider. */
  readonly monthSpendUsd: number
  readonly estimateUsd: number

  constructor(details: {
    provider: string
    operation: string
    budgetUsd: number
    monthSpendUsd: number
    estimateUsd: number
  }) {
    super(
      `The monthly spend ceiling would be crossed by ${details.provider} ${details.operation}: ` +
        `$${details.monthSpendUsd.toFixed(2)} spent + $${details.estimateUsd.toFixed(4)} estimated ` +
        `> $${details.budgetUsd.toFixed(2)} ceiling.`,
    )
    this.provider = details.provider
    this.operation = details.operation
    this.budgetUsd = details.budgetUsd
    this.monthSpendUsd = details.monthSpendUsd
    this.estimateUsd = details.estimateUsd
  }
}

/** Why the subscription bridge could not take a call. */
export type BridgeParkReason = 'offline' | 'plan-limit' | 'auth'

/**
 * The owner's PC, which answers Anthropic calls on their Claude subscription
 * (decision 469), could not take this call: it is off or asleep, the plan's
 * usage limit is spent, or its token was refused.
 *
 * The owner chose parking over paying: a run waits for the PC instead of
 * quietly falling back to the API key. It is a `BudgetExceededError` so that
 * every runner's existing budget gate parks it with no change of its own; the
 * gate card reads `reason` and asks for a Resume instead of an overage, and a
 * $0 approval resumes the run without touching the month's approved overage.
 * Not retriable, so the router never walks to another provider's paid model.
 */
export class SubscriptionBridgeUnavailableError extends BudgetExceededError {
  readonly reason: BridgeParkReason

  constructor(details: {
    provider: string
    operation: string
    reason: BridgeParkReason
    message: string
  }) {
    super({
      provider: details.provider,
      operation: details.operation,
      budgetUsd: 0,
      monthSpendUsd: 0,
      estimateUsd: 0,
    })
    this.message = details.message
    this.reason = details.reason
  }
}

/**
 * The bridge took the call as a job and is still writing the answer
 * (decision 472). Not a failure: the job keeps running on the owner's PC, and
 * the caller asks again in a later step with the same job key, which hands
 * back the finished answer the moment it exists. Not retriable, so the router
 * neither retries it nor walks to another model, and no ledger row is written
 * for it: the call that collects the answer writes the row.
 */
export class BridgeAnswerPending extends PipelineError {
  readonly jobKey: string

  constructor(jobKey: string) {
    super(`The bridge is still writing this answer (job ${jobKey}).`)
    this.jobKey = jobKey
  }
}

/**
 * A channel id that names no channel. Only the first channel is ever created
 * implicitly; any other missing id is a bug or a stale link, and retrying
 * cannot conjure the row.
 */
export class ChannelNotFoundError extends PipelineError {
  readonly channelId: string

  constructor(channelId: string) {
    super(`channel ${channelId} does not exist`)
    this.channelId = channelId
  }
}

/** A project id that names no project: a stale link or a bug, never worth a retry. */
export class ProjectNotFoundError extends PipelineError {
  readonly projectId: string

  constructor(projectId: string) {
    super(`project ${projectId} does not exist`)
    this.projectId = projectId
  }
}

/** The slug belongs to another channel, archived ones included: slugs are never reused. */
export class ChannelSlugTakenError extends PipelineError {
  readonly slug: string

  constructor(slug: string, options: PipelineErrorOptions = {}) {
    super(`the slug ${slug} is taken`, options)
    this.slug = slug
  }
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

/**
 * Should Inngest retry this?
 *
 * Unknown errors default to **retriable**. A step that dies on a socket hangup
 * or an undeployed cold start deserves another attempt, and the taxonomy above
 * is the exhaustive list of things we know retrying cannot fix.
 */
export function isRetriable(error: unknown): boolean {
  if (error instanceof PipelineError) return error.retriable
  return true
}

/** Whether the error should park the run on a gate instead of failing it. */
export function isGated(error: unknown): boolean {
  return error instanceof PipelineError && error.gated
}

/** Provider-requested backoff in milliseconds, if the error carries one. */
export function retryAfterMs(error: unknown): number | undefined {
  return error instanceof RateLimitError ? error.retryAfterMs : undefined
}

/** Money that left the account before the error, if any. */
export function spentUsd(error: unknown): number | undefined {
  return error instanceof PipelineError ? error.spentUsd : undefined
}

/**
 * A structured, JSON-safe form for the `runs.error` / `run_events.data`
 * columns and the UI. Deliberately excludes the stack: run rows are read by
 * the activity drawer, and a stack trace there is noise, not information.
 */
export function serialiseError(error: unknown): Record<string, unknown> {
  if (error instanceof BudgetExceededError) {
    return {
      name: error.name,
      message: error.message,
      retriable: false,
      gated: true,
      provider: error.provider,
      operation: error.operation,
      budgetUsd: error.budgetUsd,
      monthSpendUsd: error.monthSpendUsd,
      estimateUsd: error.estimateUsd,
      ...(error instanceof SubscriptionBridgeUnavailableError
        ? { bridgeReason: error.reason }
        : {}),
    }
  }

  if (error instanceof PipelineError) {
    return {
      name: error.name,
      message: error.message,
      retriable: error.retriable,
      gated: error.gated,
      ...(error.spentUsd === undefined ? {} : { spentUsd: error.spentUsd }),
    }
  }

  if (error instanceof Error) {
    return { name: error.name, message: error.message, retriable: true, gated: false }
  }

  return { name: 'UnknownError', message: String(error), retriable: true, gated: false }
}
