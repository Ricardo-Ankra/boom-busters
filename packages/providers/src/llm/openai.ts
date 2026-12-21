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
 * OpenAI adapter.
 *
 * Prices are OpenAI's Standard list prices per million tokens, short context,
 * read from developers.openai.com/api/docs/pricing on 2026-12-21 (decision
 * 552). Every text model on that page is here except the `-pro` models (no
 * cached-input price, and priced far above their lines) and the Codex and
 * search models. Above 272,000 input tokens the gpt-5.4 and later rows cost
 * about twice as much; a price here has one tier, so it carries the short one.
 *
 * gpt-5 and gpt-5-mini, which this list held until then, are shut down
 * (their model pages say so); OpenAI points new work at GPT-6.3 Astra and
 * GPT-6.1 Terra. The provisional 10/30 and 1/4 that sat on them were never
 * their prices either.
 *
 * Order matters as it does for Anthropic: the first top-tier model is the
 * router's cross-provider fallback and the default on a provider switch, and
 * Verify spends one token on the LAST model, the cheapest.
 */

const API = 'https://api.openai.com/v1/chat/completions'

export const OPENAI_MODELS: readonly KnownModel[] = [
  {
    id: 'gpt-6.3-astra',
    label: 'GPT-6.3 Astra',
    tier: 0,
    inputPerMTok: 8,
    outputPerMTok: 40,
    cachedInputPerMTok: 0.4,
    supportsBatch: true,
  },
  {
    id: 'gpt-6.2-astra',
    label: 'GPT-6.2 Astra',
    tier: 0,
    inputPerMTok: 8,
    outputPerMTok: 40,
    cachedInputPerMTok: 0.4,
    supportsBatch: true,
  },
  {
    id: 'gpt-6-astra',
    label: 'GPT-6 Astra',
    tier: 0,
    inputPerMTok: 10,
    outputPerMTok: 50,
    cachedInputPerMTok: 1,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.6-sol',
    label: 'GPT-5.6 Sol',
    tier: 0,
    inputPerMTok: 5,
    outputPerMTok: 30,
    cachedInputPerMTok: 0.5,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.5',
    label: 'GPT-5.5',
    tier: 0,
    inputPerMTok: 5,
    outputPerMTok: 30,
    cachedInputPerMTok: 0.5,
    supportsBatch: true,
  },
  {
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 10,
    cachedInputPerMTok: 0.1,
    supportsBatch: true,
  },
  {
    id: 'gpt-6.1-sol',
    label: 'GPT-6.1 Sol',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 10,
    cachedInputPerMTok: 0.1,
    supportsBatch: true,
  },
  {
    id: 'gpt-6-sol',
    label: 'GPT-6 Sol',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 10,
    cachedInputPerMTok: 0.2,
    supportsBatch: true,
  },
  {
    id: 'gpt-6.1-terra',
    label: 'GPT-6.1 Terra',
    tier: 1,
    inputPerMTok: 1,
    outputPerMTok: 5,
    cachedInputPerMTok: 0.05,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.6-terra',
    label: 'GPT-5.6 Terra',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 12,
    cachedInputPerMTok: 0.2,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.4',
    label: 'GPT-5.4',
    tier: 1,
    inputPerMTok: 2.5,
    outputPerMTok: 15,
    cachedInputPerMTok: 0.25,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.2',
    label: 'GPT-5.2',
    tier: 1,
    inputPerMTok: 1.75,
    outputPerMTok: 14,
    cachedInputPerMTok: 0.175,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.1',
    label: 'GPT-5.1',
    tier: 1,
    inputPerMTok: 1.25,
    outputPerMTok: 10,
    cachedInputPerMTok: 0.125,
    supportsBatch: true,
  },
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1',
    tier: 1,
    inputPerMTok: 2,
    outputPerMTok: 8,
    cachedInputPerMTok: 0.5,
    supportsBatch: true,
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    tier: 1,
    inputPerMTok: 2.5,
    outputPerMTok: 10,
    cachedInputPerMTok: 1.25,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.4-mini',
    label: 'GPT-5.4 mini',
    tier: 2,
    inputPerMTok: 0.75,
    outputPerMTok: 4.5,
    cachedInputPerMTok: 0.075,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.6-luna',
    label: 'GPT-5.6 Luna',
    tier: 2,
    inputPerMTok: 0.2,
    outputPerMTok: 1.2,
    cachedInputPerMTok: 0.02,
    supportsBatch: true,
  },
  {
    id: 'gpt-5.4-nano',
    label: 'GPT-5.4 nano',
    tier: 2,
    inputPerMTok: 0.2,
    outputPerMTok: 1.25,
    cachedInputPerMTok: 0.02,
    supportsBatch: true,
  },
  {
    id: 'gpt-4.1-mini',
    label: 'GPT-4.1 mini',
    tier: 2,
    inputPerMTok: 0.4,
    outputPerMTok: 1.6,
    cachedInputPerMTok: 0.1,
    supportsBatch: true,
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    tier: 2,
    inputPerMTok: 0.15,
    outputPerMTok: 0.6,
    cachedInputPerMTok: 0.075,
    supportsBatch: true,
  },
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    tier: 2,
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cachedInputPerMTok: 0.01,
    supportsBatch: true,
  },
]

interface OpenAIResponse {
  choices?: { message?: { content?: string }; finish_reason?: string }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    prompt_tokens_details?: { cached_tokens?: number }
  }
}

export const openai: LLMProvider = {
  id: 'openai',
  models: OPENAI_MODELS,

  async complete(request: LLMTaskRequest, options: CallOptions): Promise<LLMResult> {
    const doFetch = options.fetchImpl ?? fetch

    let response: Response
    try {
      response = await doFetch(API, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          model: options.model,
          max_completion_tokens: request.maxTokens,
          // OpenAI has no separate system parameter on this endpoint; the
          // system prompt is the first message, which is also what makes its
          // automatic prefix caching cover it.
          messages: [
            { role: 'system', content: request.system },
            ...request.messages.map((m) =>
              m.images && m.images.length > 0
                ? {
                    role: m.role,
                    content: [
                      ...m.images.map((image) => ({
                        type: 'image_url' as const,
                        image_url: { url: `data:${image.mimeType};base64,${image.data}` },
                      })),
                      { type: 'text' as const, text: m.content },
                    ],
                  }
                : { role: m.role, content: m.content },
            ),
          ],
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      })
    } catch (cause) {
      throw mapNetworkError('openai', cause)
    }

    if (!response.ok) await throwForResponse('openai', response)

    const payload = (await response.json()) as OpenAIResponse
    const choice = payload.choices?.[0]
    const cached = payload.usage?.prompt_tokens_details?.cached_tokens ?? 0

    return {
      text: choice?.message?.content ?? '',
      usage: {
        // `prompt_tokens` already includes the cached ones here — the opposite
        // of Anthropic's split, which is exactly why this normalisation lives
        // in the adapters rather than in the router.
        inputTokens: payload.usage?.prompt_tokens ?? 0,
        outputTokens: payload.usage?.completion_tokens ?? 0,
        ...(cached > 0 ? { cachedInputTokens: cached } : {}),
      },
      provider: 'openai',
      model: options.model,
      truncated: choice?.finish_reason === 'length',
    }
  },

  async verifyKey(apiKey: string, options: VerifyOptions = {}): Promise<void> {
    await this.complete(
      { task: 'digest', system: '', messages: [{ role: 'user', content: 'ping' }], maxTokens: 1 },
      {
        apiKey,
        model: OPENAI_MODELS[OPENAI_MODELS.length - 1]!.id,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      },
    )
  },
}
