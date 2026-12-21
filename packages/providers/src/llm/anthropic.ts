import { ValidationError } from '@boom-busters/schemas'
import { mapNetworkError, throwForResponse } from './http'
import { acceptsEffort } from './types'
import type {
  CallOptions,
  KnownModel,
  LLMProvider,
  LLMResult,
  LLMTaskRequest,
  VerifyOptions,
} from './types'

/**
 * Anthropic adapter.
 *
 * Prices are the first-party list prices per million tokens, checked against
 * Anthropic's published table on 2026-09-15: Opus 5 at 5 in and 25 out,
 * Sonnet 5 at 2 and 10, Haiku 4.5 at 1 and 5, cache reads at a tenth of
 * input. The M2 placeholders that sat here until then (15/75 and 3/15) made
 * the budget guard reserve two to three times the real cost of every Opus
 * and Sonnet call, which is the wrong direction to be wrong in: a cap that
 * parks a run early is a cap that costs a day, not a dollar.
 *
 * Re-checked 2026-10-06 against the same table, for every id production's
 * own `GET /v1/models` returned that day (decision 288 follow-up): Opus 5.5
 * at 4 and 20 with cache reads at 0.20, Fable 5.1 and Fable 5 at 10 and 50
 * (cache reads 0.25 and 1), Sonnet 5.5 at 2 and 10, Sonnet 4.6 and 4.5 at 3
 * and 15. Opus 4.5 to 4.8 cost what Opus 5 costs, so their family prices them.
 *
 * Re-checked 2026-12-21 (decision 552): Sonnet 5.5's cache reads are 0.10
 * (0.05x input), not 0.20. Added Fable 5.2 at 8 and 40 (cache reads 0.20,
 * writes 10) and Haiku 5.5 at 0.10 and 0.50 (cache reads 0.01, writes
 * 0.125). Haiku 5.5 costs five times that on a prompt over 100,000 tokens;
 * a price here has one tier, so it carries the short-prompt one, the common
 * case for this app's prompts. Opus 5.6 and Sonnet 5.6 are priced by
 * their families at Opus 5 and Sonnet 5, at or above their list prices.
 *
 * Order matters twice: the first model of the top tier is the router's
 * cross-provider fallback and the default when a route switches provider, so
 * Opus 5 stays first; Verify spends one token on the LAST model, so Haiku
 * stays last.
 */

const API = 'https://api.anthropic.com/v1/messages'
const VERSION = '2023-06-01'

export const ANTHROPIC_MODELS: readonly KnownModel[] = [
  {
    id: 'claude-opus-5',
    label: 'Opus 5',
    tier: 0,
    inputPerMTok: 5,
    outputPerMTok: 25,
    cachedInputPerMTok: 0.5,
    cacheWritePerMTok: 6.25,
    supportsBatch: true,
  },
  {
    id: 'claude-opus-5-5',
    label: 'Opus 5.5',
    tier: 0,
    inputPerMTok: 4,
    outputPerMTok: 20,
    cachedInputPerMTok: 0.2,
    cacheWritePerMTok: 5,
    supportsBatch: true,
  },
  {
    id: 'claude-fable-5-1',
    label: 'Fable 5.1',
    tier: 0,
    inputPerMTok: 10,
    outputPerMTok: 50,
    cachedInputPerMTok: 0.25,
    cacheWritePerMTok: 12.5,
    supportsBatch: true,
  },
  {
    id: 'claude-fable-5',
    label: 'Fable 5',
    tier: 0,
    inputPerMTok: 10,
    outputPerMTok: 50,
    cachedInputPerMTok: 1,
    cacheWritePerMTok: 12.5,
    supportsBatch: true,
  },
  {
    id: 'claude-fable-5-2',
    label: 'Fable 5.2',
    tier: 0,
    inputPerMTok: 8,
    outputPerMTok: 40,
    cachedInputPerMTok: 0.2,
    cacheWritePerMTok: 10,
    supportsBatch: true,
  },
  {
    id: 'claude-sonnet-5',
    label: 'Sonnet 5',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 10,
    cachedInputPerMTok: 0.2,
    cacheWritePerMTok: 2.5,
    supportsBatch: true,
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Sonnet 5.5',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 10,
    cachedInputPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    supportsBatch: true,
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Sonnet 4.6',
    tier: 1,
    inputPerMTok: 3,
    outputPerMTok: 15,
    cachedInputPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    supportsBatch: true,
  },
  {
    id: 'claude-sonnet-4-5-20250929',
    label: 'Sonnet 4.5',
    tier: 1,
    inputPerMTok: 3,
    outputPerMTok: 15,
    cachedInputPerMTok: 0.3,
    cacheWritePerMTok: 3.75,
    supportsBatch: true,
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Haiku 5.5',
    tier: 2,
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cachedInputPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
    supportsBatch: true,
  },
  {
    id: 'claude-haiku-4-5-20251001',
    label: 'Haiku 4.5',
    tier: 2,
    inputPerMTok: 1,
    outputPerMTok: 5,
    cachedInputPerMTok: 0.1,
    cacheWritePerMTok: 1.25,
    supportsBatch: true,
  },
]

interface AnthropicContentBlock {
  type: string
  text?: string
}

interface AnthropicResponse {
  content?: AnthropicContentBlock[]
  stop_reason?: string
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_read_input_tokens?: number
    cache_creation_input_tokens?: number
  }
}

/**
 * Anthropic marks a cached prefix with `cache_control` on the *last* block
 * that should be cached, so a prefix of N messages becomes a marker on message
 * N-1 rather than N separate flags.
 */
function buildMessages(request: LLMTaskRequest) {
  const cacheUpTo = (request.cacheablePrefixMessages ?? 0) - 1

  return request.messages.map((message, index) => ({
    role: message.role,
    content: [
      ...(message.images ?? []).map((image) => ({
        type: 'image' as const,
        source: { type: 'base64' as const, media_type: image.mimeType, data: image.data },
      })),
      {
        type: 'text' as const,
        text: message.content,
        ...(index === cacheUpTo ? { cache_control: { type: 'ephemeral' as const } } : {}),
      },
    ],
  }))
}

export const anthropic: LLMProvider = {
  id: 'anthropic',
  models: ANTHROPIC_MODELS,

  async complete(request: LLMTaskRequest, options: CallOptions): Promise<LLMResult> {
    const doFetch = options.fetchImpl ?? fetch

    let response: Response
    try {
      response = await doFetch(API, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': options.apiKey,
          'anthropic-version': VERSION,
        },
        body: JSON.stringify({
          model: options.model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages: buildMessages(request),
          ...(request.effort && acceptsEffort(options.model)
            ? { output_config: { effort: request.effort } }
            : {}),
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      })
    } catch (cause) {
      throw mapNetworkError('anthropic', cause)
    }

    if (!response.ok) await throwForResponse('anthropic', response)

    const payload = (await response.json()) as AnthropicResponse
    const blocks = payload.content ?? []
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('')

    const cached = payload.usage?.cache_read_input_tokens ?? 0
    const written = payload.usage?.cache_creation_input_tokens ?? 0
    const outputTokens = payload.usage?.output_tokens ?? 0

    /**
     * The model spent its whole output budget and wrote nothing we can read.
     *
     * This is not "the model returned no JSON" — it answered, at full price,
     * and the answer never reached a text block. In practice that means
     * `max_tokens` was too small for the model to think and then write:
     * reasoning blocks consume the same budget, so a generous-looking 1,300
     * tokens can be exhausted before the first character of the reply.
     *
     * Reported here rather than left to the JSON parser, because the parser
     * can only say "no JSON" and send you looking at the prompt — which is not
     * where the problem is. `ValidationError` because it is not worth
     * retrying: the identical request truncates identically.
     */
    if (text.trim() === '' && payload.stop_reason === 'max_tokens') {
      const kinds = [...new Set(blocks.map((block) => block.type))]
      throw new ValidationError(
        `anthropic/${options.model} used all ${outputTokens} output tokens without producing ` +
          `any text${kinds.length > 0 ? ` (it returned only: ${kinds.join(', ')})` : ''}. ` +
          `maxTokens was ${request.maxTokens} — raise it for this task.`,
        { field: 'maxTokens' },
      )
    }

    return {
      text,
      usage: {
        // Anthropic reports cache reads and cache writes separately from
        // `input_tokens`; priceOf() expects the total, so add them back
        // together here rather than making every caller remember which
        // vendor splits them.
        inputTokens: (payload.usage?.input_tokens ?? 0) + cached + written,
        outputTokens,
        ...(cached > 0 ? { cachedInputTokens: cached } : {}),
        ...(written > 0 ? { cacheWriteInputTokens: written } : {}),
      },
      provider: 'anthropic',
      model: options.model,
      truncated: payload.stop_reason === 'max_tokens',
    }
  },

  /**
   * Prove the key, and deliberately ignore the answer.
   *
   * It does not go through `complete()`, because a one-token request always
   * stops at `max_tokens` with nothing written — which `complete()` now treats
   * as a broken call, correctly, and which would make Verify fail on a
   * perfectly good key. What is being tested here is authentication, so the
   * only thing that matters is whether the request was accepted.
   */
  async verifyKey(apiKey: string, options: VerifyOptions = {}): Promise<void> {
    const doFetch = options.fetchImpl ?? fetch

    let response: Response
    try {
      response = await doFetch(API, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': VERSION,
        },
        body: JSON.stringify({
          // The cheapest model and a single token: a health check nobody can
          // afford to press is not a health check.
          model: ANTHROPIC_MODELS[ANTHROPIC_MODELS.length - 1]!.id,
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      })
    } catch (cause) {
      throw mapNetworkError('anthropic', cause)
    }

    if (!response.ok) await throwForResponse('anthropic', response)
  },
}
