import {
  ContentPolicyError,
  RateLimitError,
  TransientProviderError,
  ValidationError,
  canonicalModelId,
  isRetriable,
} from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { anthropic } from './anthropic'
import { GEMINI_MAX_OUTPUT_TOKENS, GEMINI_THINKING_ALLOWANCE, google } from './google'
import { openai } from './openai'
import { mapHttpFailure, parseRetryAfter } from './http'
import { LLM_MODELS, knownModel, llmAdapters, topModel } from './registry'
import { nextTierBelow, outputBudget } from './types'
import type { LLMProvider, LLMTaskRequest } from './types'

/**
 * Adapters are tested against recorded response bodies (spec section 13), not
 * against the live APIs: a suite that needed network access would cost money
 * to run and would go red when a vendor had an outage.
 */

const request: LLMTaskRequest = {
  task: 'research',
  system: 'Be precise.',
  messages: [{ role: 'user', content: 'Enron' }],
  maxTokens: 100,
}

function respondWith(body: unknown, init: ResponseInit = {}): typeof fetch {
  return (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
      ...init,
    })) as unknown as typeof fetch
}

/** Recorded shapes, trimmed to the fields the adapters actually read. */
const FIXTURES = {
  anthropic: {
    content: [{ type: 'text', text: 'Enron collapsed in 2001.' }],
    stop_reason: 'end_turn',
    usage: { input_tokens: 900, output_tokens: 40, cache_read_input_tokens: 100 },
  },
  openai: {
    choices: [{ message: { content: 'Enron collapsed in 2001.' }, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: 1000,
      completion_tokens: 40,
      prompt_tokens_details: { cached_tokens: 100 },
    },
  },
  google: {
    candidates: [
      { content: { parts: [{ text: 'Enron collapsed in 2001.' }] }, finishReason: 'STOP' },
    ],
    usageMetadata: {
      promptTokenCount: 1000,
      candidatesTokenCount: 40,
      cachedContentTokenCount: 100,
    },
  },
}

const CASES: { name: string; adapter: LLMProvider; fixture: unknown; truncatedFixture: unknown }[] =
  [
    {
      name: 'anthropic',
      adapter: anthropic,
      fixture: FIXTURES.anthropic,
      truncatedFixture: { ...FIXTURES.anthropic, stop_reason: 'max_tokens' },
    },
    {
      name: 'openai',
      adapter: openai,
      fixture: FIXTURES.openai,
      truncatedFixture: {
        ...FIXTURES.openai,
        choices: [{ message: { content: 'x' }, finish_reason: 'length' }],
      },
    },
    {
      name: 'google',
      adapter: google,
      fixture: FIXTURES.google,
      truncatedFixture: {
        ...FIXTURES.google,
        candidates: [{ content: { parts: [{ text: 'x' }] }, finishReason: 'MAX_TOKENS' }],
      },
    },
  ]

describe.each(CASES)('$name adapter', ({ adapter, fixture, truncatedFixture }) => {
  const model = adapter.models[0]!.id

  it('reads the completion text out of its own response shape', async () => {
    const result = await adapter.complete(request, {
      apiKey: 'k',
      model,
      fetchImpl: respondWith(fixture),
    })

    expect(result.text).toBe('Enron collapsed in 2001.')
    expect(result.provider).toBe(adapter.id)
    expect(result.model).toBe(model)
  })

  it('normalises usage so input tokens always mean the same thing', async () => {
    const result = await adapter.complete(request, {
      apiKey: 'k',
      model,
      fetchImpl: respondWith(fixture),
    })

    // Anthropic reports cache reads outside `input_tokens`; the others include
    // them. Every adapter must end up reporting the total, or the same prompt
    // would cost different amounts depending on who answered.
    expect(result.usage.inputTokens).toBe(1000)
    expect(result.usage.outputTokens).toBe(40)
    expect(result.usage.cachedInputTokens).toBe(100)
  })

  it('flags a truncated answer', async () => {
    const result = await adapter.complete(request, {
      apiKey: 'k',
      model,
      fetchImpl: respondWith(truncatedFixture),
    })

    expect(result.truncated).toBe(true)
  })

  it('maps 5xx to a retriable error', async () => {
    await expect(
      adapter.complete(request, {
        apiKey: 'k',
        model,
        fetchImpl: respondWith('upstream exploded', { status: 503 }),
      }),
    ).rejects.toThrow(TransientProviderError)
  })

  it('maps 429 to a rate limit carrying retry-after', async () => {
    const failing = (async () =>
      new Response('slow down', {
        status: 429,
        headers: { 'retry-after': '3' },
      })) as unknown as typeof fetch

    const error = await adapter
      .complete(request, { apiKey: 'k', model, fetchImpl: failing })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(RateLimitError)
    expect((error as RateLimitError).retryAfterMs).toBe(3000)
  })

  it('maps 401 to a non-retriable error pointing at Connections', async () => {
    const error = await adapter
      .complete(request, {
        apiKey: 'bad',
        model,
        fetchImpl: respondWith('unauthorized', { status: 401 }),
      })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ValidationError)
    expect((error as Error).message).toMatch(/Settings → Connections/)
  })

  it('maps a content refusal to ContentPolicyError, not a retry', async () => {
    await expect(
      adapter.complete(request, {
        apiKey: 'k',
        model,
        fetchImpl: respondWith('{"error":"blocked by safety filters"}', { status: 400 }),
      }),
    ).rejects.toThrow(ContentPolicyError)
  })

  it('treats an unreachable network as transient', async () => {
    const broken = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch

    await expect(
      adapter.complete(request, { apiKey: 'k', model, fetchImpl: broken }),
    ).rejects.toThrow(TransientProviderError)
  })

  it('sends the API key in a header, never in the URL', async () => {
    let seenUrl = ''
    let seenHeaders: Record<string, string> = {}
    const capture = (async (url: string, init: RequestInit) => {
      seenUrl = String(url)
      seenHeaders = (init.headers ?? {}) as Record<string, string>
      return new Response(JSON.stringify(fixture), { status: 200 })
    }) as unknown as typeof fetch

    await adapter.complete(request, { apiKey: 'secret-key', model, fetchImpl: capture })

    expect(seenUrl).not.toContain('secret-key')
    expect(JSON.stringify(seenHeaders)).toContain('secret-key')
  })

  it('verifies a key with its cheapest model and a one-token request', async () => {
    let seenBody: Record<string, unknown> = {}
    let seenUrl = ''
    const capture = (async (url: string, init: RequestInit) => {
      seenUrl = String(url)
      seenBody = JSON.parse(String(init.body)) as Record<string, unknown>
      return new Response(JSON.stringify(fixture), { status: 200 })
    }) as unknown as typeof fetch

    await adapter.verifyKey('k', { fetchImpl: capture })

    const cheapest = adapter.models[adapter.models.length - 1]!
    // Gemini names the model in the path; the other two put it in the body.
    expect(`${seenUrl} ${JSON.stringify(seenBody)}`).toContain(cheapest.id)
    // A Verify button that quietly spends real money on every click is not a
    // free health check, so assert the token cap as well as the model.
    expect(
      seenBody['max_tokens'] ??
        seenBody['max_completion_tokens'] ??
        (seenBody['generationConfig'] as { maxOutputTokens?: number })?.maxOutputTokens,
    ).toBe(1)
  })

  it('surfaces a bad key from verifyKey without retrying it', async () => {
    await expect(
      adapter.verifyKey('bad', {
        fetchImpl: respondWith('unauthorized', { status: 401 }),
      }),
    ).rejects.toThrow(ValidationError)
  })
})

describe('anthropic adapter: effort per call', () => {
  function capture(): { fetchImpl: typeof fetch; body: () => Record<string, unknown> } {
    let seen: Record<string, unknown> = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen = JSON.parse(String(init.body)) as Record<string, unknown>
      return new Response(JSON.stringify(FIXTURES.anthropic), { status: 200 })
    }) as unknown as typeof fetch
    return { fetchImpl, body: () => seen }
  }
  const model = anthropic.models[0]!.id

  it('sends output_config.effort when the call asks for one', async () => {
    const c = capture()
    await anthropic.complete(
      { ...request, effort: 'medium' },
      { apiKey: 'k', model, fetchImpl: c.fetchImpl },
    )
    expect(c.body()['output_config']).toEqual({ effort: 'medium' })
  })

  it('sends effort to a model that accepts it and drops it for one that rejects it', async () => {
    const accepted = capture()
    await anthropic.complete(
      { ...request, effort: 'low' },
      { apiKey: 'k', model: 'claude-sonnet-5', fetchImpl: accepted.fetchImpl },
    )
    expect(accepted.body()['output_config']).toEqual({ effort: 'low' })
    const rejected = capture()
    await anthropic.complete(
      { ...request, effort: 'low' },
      { apiKey: 'k', model: 'claude-sonnet-4-5', fetchImpl: rejected.fetchImpl },
    )
    expect('output_config' in rejected.body()).toBe(false)
  })

  it('sends no output_config otherwise', async () => {
    const c = capture()
    await anthropic.complete(request, { apiKey: 'k', model, fetchImpl: c.fetchImpl })
    expect('output_config' in c.body()).toBe(false)
  })
})

describe('images on a message reach every vendor ahead of the text (decision 253)', () => {
  const photo = { mimeType: 'image/jpeg' as const, data: 'QUJD' }
  const withImage: LLMTaskRequest = {
    ...request,
    messages: [{ role: 'user', content: 'Describe this person.', images: [photo] }],
  }
  function capture(fixture: unknown): { fetchImpl: typeof fetch; body: () => unknown } {
    let seen: unknown = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen = JSON.parse(String(init.body))
      return new Response(JSON.stringify(fixture), { status: 200 })
    }) as unknown as typeof fetch
    return { fetchImpl, body: () => seen }
  }

  it('anthropic: an image block, then the text block', async () => {
    const c = capture(FIXTURES.anthropic)
    await anthropic.complete(withImage, {
      apiKey: 'k',
      model: 'claude-sonnet-5',
      fetchImpl: c.fetchImpl,
    })
    const content = (c.body() as { messages: { content: { type: string }[] }[] }).messages[0]!
      .content
    expect(content.map((block) => block.type)).toEqual(['image', 'text'])
    expect(content[0]).toMatchObject({
      source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' },
    })
  })

  it('google: an inlineData part, then the text part', async () => {
    const c = capture(FIXTURES.google)
    await google.complete(withImage, {
      apiKey: 'k',
      model: 'gemini-pro-latest',
      fetchImpl: c.fetchImpl,
    })
    const parts = (c.body() as { contents: { parts: Record<string, unknown>[] }[] }).contents[0]!
      .parts
    expect(parts[0]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } })
    expect(parts[1]).toEqual({ text: 'Describe this person.' })
  })

  it('openai: an image_url data URI, then the text; plain messages stay strings', async () => {
    const c = capture(FIXTURES.openai)
    await openai.complete(withImage, { apiKey: 'k', model: 'gpt-5', fetchImpl: c.fetchImpl })
    const body = c.body() as { messages: { role: string; content: unknown }[] }
    const user = body.messages[1]!.content as { type: string; image_url?: { url: string } }[]
    expect(user[0]!.type).toBe('image_url')
    expect(user[0]!.image_url?.url).toBe('data:image/jpeg;base64,QUJD')
    expect(user[1]).toEqual({ type: 'text', text: 'Describe this person.' })

    const plain = capture(FIXTURES.openai)
    await openai.complete(request, { apiKey: 'k', model: 'gpt-5', fetchImpl: plain.fetchImpl })
    expect((plain.body() as { messages: { content: unknown }[] }).messages[1]!.content).toBe(
      'Enron',
    )
  })
})

describe('google adapter: Gemini 3 thinking shares the output limit', () => {
  /**
   * The first live shot lists under the Director's Book (decision 252) came
   * back MAX_TOKENS with a few hundred answer tokens billed: gemini-pro-latest
   * thinks at its default depth before it writes, and every thought token
   * counts against maxOutputTokens. A budget sized for the answer alone was
   * spent on reasoning about it.
   */
  function captureBody(fixture: unknown): { fetchImpl: typeof fetch; body: () => GenBody } {
    let seen: GenBody = {}
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen = JSON.parse(String(init.body)) as GenBody
      return new Response(JSON.stringify(fixture), { status: 200 })
    }) as unknown as typeof fetch
    return { fetchImpl, body: () => seen }
  }
  type GenBody = {
    generationConfig?: { maxOutputTokens?: number; thinkingConfig?: { thinkingLevel?: string } }
  }

  it('gives thinking its own allowance on top of the answer budget', async () => {
    const capture = captureBody(FIXTURES.google)
    await google.complete(
      { ...request, task: 'shotlist', maxTokens: 12_000 },
      { apiKey: 'k', model: 'gemini-pro-latest', fetchImpl: capture.fetchImpl },
    )
    expect(capture.body().generationConfig?.maxOutputTokens).toBe(
      12_000 + GEMINI_THINKING_ALLOWANCE,
    )
  })

  it('asks for low thinking on the cheap-tier tasks and leaves the heavy ones at the default', async () => {
    const light = captureBody(FIXTURES.google)
    await google.complete(
      { ...request, task: 'shotlist' },
      { apiKey: 'k', model: 'gemini-pro-latest', fetchImpl: light.fetchImpl },
    )
    expect(light.body().generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'low' })

    const heavy = captureBody(FIXTURES.google)
    await google.complete(
      { ...request, task: 'research' },
      { apiKey: 'k', model: 'gemini-pro-latest', fetchImpl: heavy.fetchImpl },
    )
    expect(heavy.body().generationConfig?.thinkingConfig).toBeUndefined()
  })

  it('never lets the allowance push past the model output ceiling', async () => {
    const capture = captureBody(FIXTURES.google)
    await google.complete(
      { ...request, maxTokens: 60_000 },
      { apiKey: 'k', model: 'gemini-pro-latest', fetchImpl: capture.fetchImpl },
    )
    expect(capture.body().generationConfig?.maxOutputTokens).toBe(GEMINI_MAX_OUTPUT_TOKENS)
  })

  it('counts thought tokens as output, because Google bills them as output', async () => {
    const result = await google.complete(request, {
      apiKey: 'k',
      model: 'gemini-pro-latest',
      fetchImpl: respondWith({
        ...FIXTURES.google,
        usageMetadata: {
          promptTokenCount: 1000,
          candidatesTokenCount: 40,
          thoughtsTokenCount: 9000,
        },
      }),
    })
    expect(result.usage.outputTokens).toBe(9040)
  })
})

describe('the package as a whole', () => {
  /**
   * Written after a test in this file called Anthropic, OpenAI and Google for
   * real, because `verifyKey` had no way to inject `fetch`. The keys were
   * rubbish so nothing was charged, but the suite reached three paid APIs
   * across the network, which CLAUDE.md rule 6 forbids outright.
   *
   * Injectability is therefore not a testing convenience here — it is the
   * mechanism that keeps that from happening again, so it is asserted.
   */
  it('routes every outbound call through an injectable fetch', async () => {
    const forbidden = (() => {
      throw new Error('a test reached the network')
    }) as unknown as typeof fetch

    for (const { adapter } of CASES) {
      const intercepted = (async () =>
        new Response(JSON.stringify(FIXTURES.anthropic), {
          status: 200,
        })) as unknown as typeof fetch

      const original = globalThis.fetch
      globalThis.fetch = forbidden
      try {
        await adapter.complete(request, {
          apiKey: 'k',
          model: adapter.models[0]!.id,
          fetchImpl: intercepted,
        })
        await adapter.verifyKey('k', { fetchImpl: intercepted })
      } finally {
        globalThis.fetch = original
      }
    }
  })
})

describe('parseRetryAfter', () => {
  it('reads seconds', () => {
    expect(parseRetryAfter('12', 0)).toBe(12_000)
  })

  it('reads an HTTP date relative to now', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:30 GMT', now)).toBe(30_000)
  })

  it('never returns a negative wait for a date already past', () => {
    const now = Date.parse('2026-01-01T00:01:00Z')
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:00 GMT', now)).toBe(0)
  })

  it('is undefined when the header is missing or nonsense', () => {
    expect(parseRetryAfter(null, 0)).toBeUndefined()
    expect(parseRetryAfter('soon', 0)).toBeUndefined()
  })
})

describe('the adapter registry', () => {
  it('serves mocks only when MOCK_PROVIDERS is exactly 1', () => {
    expect(llmAdapters({ MOCK_PROVIDERS: '1' }).anthropic.models[0]?.id).toMatch(/^mock-/)
    expect(llmAdapters({ MOCK_PROVIDERS: 'true' }).anthropic.models[0]?.id).not.toMatch(/^mock-/)
    expect(llmAdapters({}).anthropic.models[0]?.id).not.toMatch(/^mock-/)
  })

  it('offers the live model line-up to Settings even in mock mode', () => {
    // Settings outlives a test run; writing "mock-large" into the routing
    // matrix would leave nonsense behind after the mocks were switched off.
    expect(
      Object.values(LLM_MODELS)
        .flat()
        .map((m) => m.id),
    ).not.toContain('mock-large')
  })

  it('gives every provider at least two tiers, so a tier-down exists', () => {
    for (const models of Object.values(LLM_MODELS)) {
      expect(models.length).toBeGreaterThanOrEqual(2)
    }
  })

  /**
   * A tier is a class, not a rank (decision 288 follow-up): Opus 5, Opus 5.5
   * and both Fables share tier 0 and never fall back to one another. What the
   * fallback path must never do is step to a dearer model on an overload, so
   * that is the property pinned here, for every model in every catalogue.
   */
  it('never steps a failing model down to a dearer one', () => {
    for (const models of Object.values(LLM_MODELS)) {
      for (const model of models) {
        const down = nextTierBelow({ models } as LLMProvider, model.tier)
        if (!down) continue
        expect(down.inputPerMTok, `${model.id} -> ${down.id}`).toBeLessThanOrEqual(
          model.inputPerMTok,
        )
        expect(down.outputPerMTok, `${model.id} -> ${down.id}`).toBeLessThanOrEqual(
          model.outputPerMTok,
        )
      }
    }
  })

  it('prices every listed model — an unpriced model walks through every cap', () => {
    for (const models of Object.values(LLM_MODELS)) {
      for (const model of models) {
        expect(model.inputPerMTok).toBeGreaterThan(0)
        expect(model.outputPerMTok).toBeGreaterThan(0)
      }
    }
  })

  it('never prices cached input above fresh input', () => {
    for (const models of Object.values(LLM_MODELS)) {
      for (const model of models) {
        if (model.cachedInputPerMTok === undefined) continue
        expect(model.cachedInputPerMTok).toBeLessThanOrEqual(model.inputPerMTok)
      }
    }
  })

  it('looks a model up and finds the top of each line-up', () => {
    expect(knownModel('anthropic', 'claude-opus-5')?.tier).toBe(0)
    expect(knownModel('anthropic', 'nope')).toBeUndefined()
    expect(topModel('google').tier).toBe(0)
  })
})

describe('anthropic: cache writes', () => {
  it('reports cache writes and counts them in the input total', async () => {
    const result = await anthropic.complete(request, {
      apiKey: 'k',
      model: 'claude-opus-5',
      fetchImpl: respondWith({
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 200,
          output_tokens: 40,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 700,
        },
      }),
    })

    expect(result.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 40,
      cachedInputTokens: 100,
      cacheWriteInputTokens: 700,
    })
  })
})

describe('anthropic: a completion that spends everything and writes nothing', () => {
  const thinkingOnly = {
    content: [{ type: 'thinking', thinking: 'considering...' }],
    stop_reason: 'max_tokens',
    usage: { input_tokens: 900, output_tokens: 1300 },
  }

  it('names the real cause rather than blaming the JSON', async () => {
    // This is the failure that reached production: 1,300 tokens spent, no
    // text block, and an error that said "the model returned no JSON" and
    // sent the reader looking at the prompt.
    const error = await anthropic
      .complete(
        { ...request, maxTokens: 1300 },
        { apiKey: 'k', model: 'claude-opus-5', fetchImpl: respondWith(thinkingOnly) },
      )
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ValidationError)
    expect((error as Error).message).toMatch(/used all 1300 output tokens/)
    expect((error as Error).message).toMatch(/maxTokens was 1300/)
    // The block types are reported, because "only thinking came back" is the
    // whole diagnosis.
    expect((error as Error).message).toMatch(/thinking/)
  })

  it('is not retriable — the identical request truncates identically', async () => {
    const error = await anthropic
      .complete(
        { ...request, maxTokens: 1300 },
        { apiKey: 'k', model: 'claude-opus-5', fetchImpl: respondWith(thinkingOnly) },
      )
      .catch((e: unknown) => e)

    expect(isRetriable(error)).toBe(false)
  })

  it('still returns a short answer that merely ran out of room', async () => {
    // Truncated but non-empty is a real answer. Only silence is a failure.
    const result = await anthropic.complete(request, {
      apiKey: 'k',
      model: 'claude-opus-5',
      fetchImpl: respondWith({
        content: [{ type: 'text', text: 'Half a sentence' }],
        stop_reason: 'max_tokens',
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
    })

    expect(result.text).toBe('Half a sentence')
    expect(result.truncated).toBe(true)
  })

  it('verifyKey survives its own one-token request', async () => {
    // verifyKey asks for a single token, so it always stops at max_tokens with
    // nothing written. Routing it through complete() would fail every good key.
    await expect(
      anthropic.verifyKey('k', { fetchImpl: respondWith(thinkingOnly) }),
    ).resolves.toBeUndefined()
  })
})

describe('outputBudget', () => {
  it('adds room to think on top of the room to answer', () => {
    expect(outputBudget(1000)).toBe(5000)
  })

  it('caps at the ceiling', () => {
    expect(outputBudget(1_000_000)).toBe(32_000)
    // A task that thinks over pictures asks for more room (decision 450).
    expect(outputBudget(1500, 14_500)).toBe(16_000)
  })

  it('never returns zero for an empty answer', () => {
    expect(outputBudget(0)).toBeGreaterThan(0)
  })
})

/**
 * What the first live Gemini key found (2026-08-13).
 *
 * Three separate faults, all invisible until a real key was pointed at the
 * adapter, and each one presented as a different problem than it was.
 */
describe('lessons from the first live key', () => {
  it('offers no model id that Google has retired', () => {
    // `gemini-3-pro` and `gemini-3-flash` never existed; `gemini-2.5-pro` is
    // listed by `GET /models` and then 404s on use. All three were reported to
    // the human as "the key was refused".
    const ids = LLM_MODELS.google.map((model) => model.id)

    for (const dead of ['gemini-3-pro', 'gemini-3-flash', 'gemini-2.5-pro', 'gemini-2.5-flash']) {
      expect(ids).not.toContain(dead)
    }
  })

  it('carries every retired id forward rather than stranding a saved settings row', () => {
    // A routing matrix saved when these were on offer must not fail pre-flight.
    for (const dead of ['gemini-3-pro', 'gemini-3-flash', 'gemini-2.5-pro', 'gemini-2.5-flash']) {
      const current = canonicalModelId('google', dead)
      expect(current).not.toBe(dead)
      expect(LLM_MODELS.google.map((model) => model.id)).toContain(current)
    }
  })

  it('verifies against a model that exists, and the cheapest one', () => {
    // `verifyKey` calls the last entry, so the ladder's order is load-bearing.
    const last = LLM_MODELS.google[LLM_MODELS.google.length - 1]
    const dearest = [...LLM_MODELS.google].sort((a, b) => a.tier - b.tier)[0]

    expect(last?.tier).toBeGreaterThan(dearest?.tier ?? 0)
  })

  describe('a 429 that means "out of credit"', () => {
    const outOfCredit =
      'Your prepayment credits are depleted. Please go to AI Studio to manage billing.'

    it('is not retriable, because retrying cannot help', () => {
      const error = mapHttpFailure('google', { status: 429, message: outOfCredit })

      expect(error).toBeInstanceOf(ValidationError)
      expect(isRetriable(error)).toBe(false)
    })

    it('says the key is fine, and points at the account', () => {
      const error = mapHttpFailure('google', { status: 429, message: outOfCredit })

      expect(error.message).toContain('no credit left')
      expect(error.message).toContain('The key itself is fine')
    })

    it('leaves an ordinary rate limit retriable', () => {
      // Capacity exhaustion really does clear in a minute. Widening the billing
      // match until it swallowed this would turn every 429 into a hard stop.
      const error = mapHttpFailure('google', {
        status: 429,
        message: 'Resource has been exhausted (e.g. check quota).',
      })

      expect(error).toBeInstanceOf(RateLimitError)
      expect(isRetriable(error)).toBe(true)
    })
  })
})
