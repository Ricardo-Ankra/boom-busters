import { mapNetworkError, throwForResponse } from './http'
import type {
  CallOptions,
  KnownModel,
  LLMProvider,
  LLMResult,
  LLMTaskRequest,
  VerifyOptions,
} from './types'

/**
 * Google Gemini adapter.
 *
 * Prices are Google's paid-tier Standard prices per million tokens, read from
 * ai.google.dev/gemini-api/docs/pricing on 2026-12-21 (decision 552). Until
 * then they were placeholders, and some were a third of the real figure.
 *
 * - The page names no alias. `gemini-pro-latest` is priced as 3.1 Pro, the
 *   only text Pro on the page (prompts up to 200k; above that it costs 4/18).
 * - 3.6 and 3.8 Flash are 0.75/3.75 until 2026-12-31 and 1.50/7.50 from
 *   2027-01-01. The 2027 price is the one here: it is ten days off, and an
 *   estimate that runs high for ten days beats one that runs low after.
 * - 3.5 Flash is listed by the API but has no row on the page. It is priced
 *   as 3.6 Flash, its successor, until Google publishes one.
 * - Gemini 4 Argon and Gemini 4 Helium are listed with no row either, and stay
 *   unpriced; the workspace Prices tab takes the owner's figure for them.
 *
 * **The ids are not provisional any more.** They were, and they were wrong:
 * `gemini-3-pro` and `gemini-3-flash` never existed, so the first real key ever
 * pointed at this adapter got a 404 from the Verify button — a key that was
 * perfectly good, reported as refused. The list below was read off
 * `GET /v1beta/models` with a live key on 2026-08-13.
 *
 * **Stable ids only, no `-preview`.** The catalogue is full of previews, and
 * `gemini-3.1-pro-preview` is the most capable model on offer — but a preview
 * id is withdrawn without notice, and the failure mode is exactly the one this
 * comment exists because of: a routing matrix that was valid when it was saved
 * and 404s months later, mid-run. A stable model that is one notch less capable
 * is worth more than a preview that stops existing.
 */

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export const GOOGLE_MODELS: readonly KnownModel[] = [
  /**
   * An alias, not a pinned id, and the only one in this file.
   *
   * Google offers no *stable* concrete Pro: every one in the catalogue is
   * either a `-preview` or, like `gemini-2.5-pro`, listed by `GET /models` and
   * then answering `generateContent` with "no longer available to new users".
   * A listing is not an offer, which is worth knowing — the model list cannot
   * be trusted on its own.
   *
   * So the top tier tracks whatever Google currently calls Pro. The cost is
   * that its price can move under the estimate; the alternative was pinning an
   * id that is already 404ing or one that vanishes without notice.
   */
  {
    id: 'gemini-pro-latest',
    label: 'Gemini Pro (latest)',
    tier: 0,
    inputPerMTok: 2,
    outputPerMTok: 12,
    cachedInputPerMTok: 0.2,
    supportsBatch: true,
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    tier: 0,
    inputPerMTok: 4,
    outputPerMTok: 20,
    cachedInputPerMTok: 0.2,
    supportsBatch: true,
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    tier: 0,
    inputPerMTok: 3,
    outputPerMTok: 15,
    cachedInputPerMTok: 0.15,
    supportsBatch: true,
  },
  {
    id: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash',
    tier: 1,
    inputPerMTok: 1.5,
    outputPerMTok: 7.5,
    cachedInputPerMTok: 0.15,
    supportsBatch: true,
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    tier: 1,
    inputPerMTok: 1.5,
    outputPerMTok: 7.5,
    cachedInputPerMTok: 0.15,
    supportsBatch: true,
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    tier: 1,
    inputPerMTok: 1.5,
    outputPerMTok: 7.5,
    cachedInputPerMTok: 0.075,
    supportsBatch: true,
  },
  {
    id: 'gemini-helium',
    label: 'Gemini Helium',
    tier: 1,
    inputPerMTok: 1.5,
    outputPerMTok: 7.5,
    cachedInputPerMTok: 0.075,
    supportsBatch: true,
  },
  {
    id: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    tier: 2,
    inputPerMTok: 1.5,
    outputPerMTok: 7.5,
    cachedInputPerMTok: 0.15,
    supportsBatch: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    tier: 3,
    inputPerMTok: 0.25,
    outputPerMTok: 1.5,
    cachedInputPerMTok: 0.025,
    supportsBatch: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    tier: 3,
    inputPerMTok: 0.3,
    outputPerMTok: 2.5,
    cachedInputPerMTok: 0.03,
    supportsBatch: true,
  },
]

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string }[] }
    finishReason?: string
  }[]
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    cachedContentTokenCount?: number
    /** Reasoning tokens: billed as output, and counted against maxOutputTokens. */
    thoughtsTokenCount?: number
  }
}

/**
 * Gemini 3 models think before they answer, at their default depth ("high"
 * on Pro and Flash), and every thought token is spent from the same
 * `maxOutputTokens` as the answer. `outputBudget` sizes a request for the
 * answer plus 4,000 of headroom, which is right for Anthropic and OpenAI and
 * was wrong here: the first live shot lists under the Director's Book came
 * back MAX_TOKENS after 100 seconds of reasoning with a few hundred answer
 * tokens written, and an Inngest retry of the identical request could only
 * do the same again.
 *
 * Two corrections. The output limit sent to Gemini is the request's budget
 * plus a thinking allowance, so reasoning can never starve the answer. And
 * the tasks the default routing gives to the cheapest Anthropic tier (a shot
 * list is JSON against a rulebook, not a research question) ask for "low"
 * thinking, which is faster and cheaper; the heavy tasks keep the model's
 * default so a research or scripting call routed here loses nothing.
 */
export const GEMINI_THINKING_ALLOWANCE = 16_000
/** Gemini 3 Pro and Flash output ceiling. */
export const GEMINI_MAX_OUTPUT_TOKENS = 65_536
const LIGHT_THINKING_TASKS: ReadonlySet<LLMTaskRequest['task']> = new Set([
  'editing',
  'shotlist',
  'metadata',
  'digest',
])

export function geminiGenerationConfig(request: LLMTaskRequest): {
  maxOutputTokens: number
  thinkingConfig?: { thinkingLevel: 'low' }
} {
  // A one-token probe (verifyKey) stays a one-token probe.
  if (request.maxTokens <= 1) return { maxOutputTokens: request.maxTokens }
  return {
    maxOutputTokens: Math.min(
      GEMINI_MAX_OUTPUT_TOKENS,
      request.maxTokens + GEMINI_THINKING_ALLOWANCE,
    ),
    ...(LIGHT_THINKING_TASKS.has(request.task) ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
  }
}

export const google: LLMProvider = {
  id: 'google',
  models: GOOGLE_MODELS,

  async complete(request: LLMTaskRequest, options: CallOptions): Promise<LLMResult> {
    const doFetch = options.fetchImpl ?? fetch

    let response: Response
    try {
      response = await doFetch(`${BASE}/${options.model}:generateContent`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          // Header rather than the ?key= query parameter: an API key in a URL
          // ends up in access logs and error reports.
          'x-goog-api-key': options.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.system }] },
          contents: request.messages.map((m) => ({
            // Gemini calls the assistant "model"; every other vendor does not.
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [
              ...(m.images ?? []).map((image) => ({
                inlineData: { mimeType: image.mimeType, data: image.data },
              })),
              { text: m.content },
            ],
          })),
          generationConfig: geminiGenerationConfig(request),
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      })
    } catch (cause) {
      throw mapNetworkError('google', cause)
    }

    if (!response.ok) await throwForResponse('google', response)

    const payload = (await response.json()) as GeminiResponse
    const candidate = payload.candidates?.[0]
    const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join('')
    const cached = payload.usageMetadata?.cachedContentTokenCount ?? 0
    // Google bills thoughts at the output rate; a ledger that counted only
    // the answer under-charged every Gemini call that reasoned first.
    const thoughts = payload.usageMetadata?.thoughtsTokenCount ?? 0

    return {
      text,
      usage: {
        inputTokens: payload.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: (payload.usageMetadata?.candidatesTokenCount ?? 0) + thoughts,
        ...(cached > 0 ? { cachedInputTokens: cached } : {}),
      },
      provider: 'google',
      model: options.model,
      truncated: candidate?.finishReason === 'MAX_TOKENS',
    }
  },

  async verifyKey(apiKey: string, options: VerifyOptions = {}): Promise<void> {
    await this.complete(
      { task: 'digest', system: '', messages: [{ role: 'user', content: 'ping' }], maxTokens: 1 },
      {
        apiKey,
        model: GOOGLE_MODELS[GOOGLE_MODELS.length - 1]!.id,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      },
    )
  },
}
