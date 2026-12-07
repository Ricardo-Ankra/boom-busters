import type { LlmProvider, LlmTask } from '@boom-busters/schemas'

/**
 * The provider-independent shape of an LLM call (build spec section 6).
 *
 * Every adapter takes this and normalises its own API's message format, batch
 * mode and prompt-caching mechanics behind it. Nothing above this layer knows
 * which vendor answered — that is what makes the router's fallback possible.
 */

/** A photograph handed to a vision-capable model with the text (decision 253). */
export interface MsgImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  /** Base64, no data-URI prefix. */
  data: string
}

export interface Msg {
  role: 'user' | 'assistant'
  content: string
  /**
   * Images precede the text in every adapter's wire format, so the model
   * reads the photo and then the question about it. Optional and rare: only
   * the cast-identity prompt sets it today.
   */
  images?: MsgImage[]
}

export const LLM_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type LlmEffort = (typeof LLM_EFFORTS)[number]

/**
 * Whether a model takes an effort level. Older models (Sonnet 4.5, Haiku 4.5,
 * the 4.6 family) reject the parameter or some of its values, so the Anthropic
 * adapter and the bridge send one only to these (decision 517).
 */
export function acceptsEffort(model: string): boolean {
  return (
    /^claude-(opus|haiku)-5-5/.test(model) || /^claude-(opus|sonnet|fable|mythos)-5/.test(model)
  )
}

export interface LLMTaskRequest {
  task: LlmTask
  system: string
  messages: Msg[]
  maxTokens: number
  /**
   * Route through the provider's batch API where it has one. Batch work is
   * cheaper and slower, so the caller decides; adapters that have no batch
   * mode ignore this rather than failing.
   */
  useBatch?: boolean
  /**
   * Marks the prefix that is stable across calls in a stage (the style bible,
   * the approved outline) so adapters can apply prompt caching. Counted in
   * messages from the start; adapters without caching ignore it.
   */
  cacheablePrefixMessages?: number
  /**
   * The model's thinking depth for this call. Adapters that take it send it
   * (the Anthropic API as `output_config.effort`, the bridge to Claude Code);
   * the others ignore it. Left out, the model's own default applies.
   */
  effort?: LlmEffort
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  /** Input tokens served from the provider's prompt cache, where reported. */
  cachedInputTokens?: number
  /**
   * Input tokens written to the prompt cache, where reported. Counted in
   * `inputTokens` like cache reads, and billed above the fresh-input rate.
   */
  cacheWriteInputTokens?: number
}

export interface LLMResult {
  text: string
  usage: TokenUsage
  /** What actually answered — not what was asked for. The router may differ. */
  provider: LlmProvider
  model: string
  /** True when the provider returned a truncated answer at `maxTokens`. */
  truncated: boolean
  /**
   * `subscription` when the owner's Claude plan answered through the bridge
   * (decision 469): the call cost nothing per token, so the router prices it
   * at $0 and the ledger says why. Absent means pay-per-token, as always.
   */
  billing?: 'subscription'
}

/**
 * A model as the adapter knows it: the id sent on the wire, its price, and
 * where it sits in the provider's own capability order.
 *
 * `tier` is what makes the router's "one model tier down within the same
 * provider" concrete: 0 is the provider's most capable model, and the router
 * downgrades to the next tier up in number.
 */
export interface KnownModel {
  /** The id the settings matrix stores and the adapter sends. */
  id: string
  /** Shown in the Settings → Models dropdown. */
  label: string
  tier: number
  /** USD per million input tokens. */
  inputPerMTok: number
  /** USD per million output tokens. */
  outputPerMTok: number
  /** USD per million tokens read from the prompt cache, where offered. */
  cachedInputPerMTok?: number
  /** USD per million tokens written to the prompt cache, where it costs more than input. */
  cacheWritePerMTok?: number
  /** Whether `useBatch` does anything for this model. */
  supportsBatch: boolean
}

/**
 * One vendor. Adapters are pure async functions over an API key: no database,
 * no cost recording, no retry policy of their own (spec section 3 — "adapters
 * are pure; the caller records costs"). Their single job is to make the call
 * and to translate the vendor's failures into the shared error taxonomy.
 */
export interface LLMProvider {
  readonly id: LlmProvider
  /** Every model this adapter will accept, most capable first. */
  readonly models: readonly KnownModel[]
  /**
   * Make the call. Throws `TransientProviderError`/`RateLimitError` for
   * anything worth retrying, `ContentPolicyError` for a refusal, and
   * `ValidationError` for a request this adapter will not send.
   */
  complete(request: LLMTaskRequest, options: CallOptions): Promise<LLMResult>
  /**
   * The cheapest call that proves a key works, for Settings → Connections.
   * Resolves on success and throws the same taxonomy on failure.
   *
   * `fetchImpl` is not optional decoration: without it this method can only be
   * exercised by calling the vendor for real, which is exactly what CLAUDE.md
   * rule 6 forbids during development. Every call out of this package has to
   * be interceptable.
   */
  verifyKey(apiKey: string, options?: VerifyOptions): Promise<void>
}

export interface VerifyOptions {
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

/**
 * Run this call as a job on the subscription bridge (decision 472): `scope`
 * names the attempt (the run, the step and which call), and the bridge client
 * adds the model, so the same attempt asked again in a later step collects
 * the same answer. `holdMs` is how long to wait for it before the call throws
 * `BridgeAnswerPending`. Every other adapter ignores it.
 */
export interface BridgeJobOption {
  scope: string
  holdMs: number
  /**
   * The epoch ms past which no attempt may hold (decision 494). The router
   * hands the same option to every attempt, so a retry after a job failed
   * mid-hold would otherwise hold the whole `holdMs` again and push its step
   * past Vercel's 300 s. Each attempt holds the smaller of the two; once it
   * has passed, the call throws `BridgeAnswerPending` without asking, and a
   * later step asks afresh.
   */
  deadline?: number
}

export interface CallOptions {
  apiKey: string
  model: string
  signal?: AbortSignal
  bridgeJob?: BridgeJobOption
  /** Overridden by tests and by the mock adapter; adapters never call fetch directly. */
  fetchImpl?: typeof fetch
}

/** Look up a model on an adapter, or explain why it is not there. */
export function findModel(provider: LLMProvider, modelId: string): KnownModel | undefined {
  return provider.models.find((m) => m.id === modelId)
}

/**
 * The next catalogued model below a tier, or `undefined` at the bottom. Takes
 * a tier rather than an id so a live model (decision 288), which no adapter
 * lists, can step down from the tier its family gave it.
 */
export function nextTierBelow(provider: LLMProvider, tier: number): KnownModel | undefined {
  return provider.models.filter((m) => m.tier > tier).sort((a, b) => a.tier - b.tier)[0]
}

/**
 * The next model down within a provider, or `undefined` at the bottom.
 *
 * Ordering is by `tier` rather than by array position so that adding a model
 * in the middle of a provider's line-up cannot silently reorder the fallback
 * path.
 */
export function nextTierDown(provider: LLMProvider, modelId: string): KnownModel | undefined {
  const current = findModel(provider, modelId)
  return current ? nextTierBelow(provider, current.tier) : undefined
}

/** USD for a completed call, from the model's own price row. */
export function priceOf(model: KnownModel, usage: TokenUsage): number {
  const cached = usage.cachedInputTokens ?? 0
  const written = usage.cacheWriteInputTokens ?? 0
  const freshInput = Math.max(0, usage.inputTokens - cached - written)
  const cachedRate = model.cachedInputPerMTok ?? model.inputPerMTok
  const writeRate = model.cacheWritePerMTok ?? model.inputPerMTok

  const usd =
    (freshInput / 1_000_000) * model.inputPerMTok +
    (cached / 1_000_000) * cachedRate +
    (written / 1_000_000) * writeRate +
    (usage.outputTokens / 1_000_000) * model.outputPerMTok

  // The ledger column is numeric(12,4); rounding here keeps the estimate and
  // the settled figure comparable rather than differing in the sixth decimal.
  return Math.round(usd * 10_000) / 10_000
}

/**
 * Room for the model to think *and* answer.
 *
 * `max_tokens` is one budget covering reasoning and the reply, so a figure
 * sized from the expected answer alone can be spent entirely on thinking —
 * the call returns at full price with no text block at all. That is exactly
 * how the first live `Suggest cases` failed: 1,300 tokens, all consumed,
 * nothing written, and an error blaming the JSON parser.
 *
 * So every prompt asks for what it needs for the answer and this adds the
 * headroom. Over-asking is close to free: `max_tokens` is a ceiling, and the
 * ledger settles on tokens actually produced. Under-asking costs the whole
 * call.
 */
export const THINKING_HEADROOM_TOKENS = 4000
export const MAX_OUTPUT_TOKENS = 32_000

/**
 * The thinking room of a request on the `scripting` route that writes prose
 * or a plan: the outline, a chapter and its revision, the teaser, a point
 * Short's script and the talking points (decision 495). The psych channel
 * routes scripting to Sonnet 5, which the bridge runs at high effort: its
 * first outline, at 4,000 to think and 4,000 to answer, never came back
 * inside 300 s, while every Sonnet call with 16,000 or more finished. A
 * ceiling costs nothing unused.
 */
export const SCRIPT_THINKING_TOKENS = 16_000

/**
 * The outline's thinking room (decision 509): enough that every outline asks
 * `MAX_OUTPUT_TOKENS`. Since script grounding prints each claim's source
 * quotes, a psych outline's prompt ran to 73,000 tokens, and on 2026-12-07
 * Sonnet 5 wrote 20,577 and 20,130 output tokens against a 20,000 cap, so
 * both attempts came back cut off. A cut-off retry doubles the budget up to
 * the same ceiling, so asking it first saves a wasted four-minute call.
 */
export const OUTLINE_THINKING_TOKENS = 28_000

/**
 * The thinking room of a request that plans a chapter's shots: the chapter's
 * shot list, its brief repair and a stretch's replan (decision 507). Sized
 * for Gemini at 4,000; on 2026-12-07 Boom & Busters routed shot lists to
 * `claude-opus-5-5` through the bridge, and a chapter whose calls produced
 * 15,000 to 18,000 output tokens ran past its cap on every attempt.
 */
export const SHOT_LIST_THINKING_TOKENS = 16_000

/**
 * `thinkingTokens` is for a task that thinks longer than most: the critic,
 * judging a design over its pictures, spent 5,500 tokens thinking on Sonnet 5
 * and wrote nothing (decision 450).
 */
export function outputBudget(
  answerTokens: number,
  thinkingTokens: number = THINKING_HEADROOM_TOKENS,
): number {
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(1, Math.round(answerTokens)) + thinkingTokens)
}
