import { describe, expect, it } from 'vitest'
import { resolveLlmModel } from '../catalogue/resolve'
import { ANTHROPIC_MODELS } from './anthropic'
import { topModel } from './registry'

/**
 * Every Claude model production's own `GET /v1/models` returned on
 * 2026-10-06, at Anthropic's published price that day
 * (platform.claude.com/docs/en/about-claude/pricing): input, output and cache
 * read, per million tokens. A live id the catalogue does not hold is priced
 * by its family; these are the prices the ledger must settle at either way.
 * Re-read 2026-12-21 (decision 552): Sonnet 5.5's cache reads are 0.10, and
 * Fable 5.2 and Haiku 5.5 joined.
 */
const PUBLISHED: readonly [id: string, input: number, output: number, cached: number][] = [
  ['claude-fable-5-2', 8, 40, 0.2],
  ['claude-fable-5-1', 10, 50, 0.25],
  ['claude-fable-5', 10, 50, 1],
  ['claude-opus-5-5', 4, 20, 0.2],
  ['claude-opus-5', 5, 25, 0.5],
  ['claude-opus-4-8', 5, 25, 0.5],
  ['claude-opus-4-7', 5, 25, 0.5],
  ['claude-opus-4-6', 5, 25, 0.5],
  ['claude-opus-4-5-20251101', 5, 25, 0.5],
  ['claude-sonnet-5-5', 2, 10, 0.1],
  ['claude-sonnet-5', 2, 10, 0.2],
  ['claude-sonnet-4-6', 3, 15, 0.3],
  ['claude-sonnet-4-5-20250929', 3, 15, 0.3],
  ['claude-haiku-5-5', 0.1, 0.5, 0.01],
  ['claude-haiku-4-5-20251001', 1, 5, 0.1],
]

describe('Claude prices (decision 288 follow-up)', () => {
  it.each(PUBLISHED)('prices %s at %s in, %s out, %s cache read', (id, input, output, cached) => {
    const resolved = resolveLlmModel('anthropic', id, undefined)
    expect(resolved?.model).toMatchObject({
      inputPerMTok: input,
      outputPerMTok: output,
      cachedInputPerMTok: cached,
    })
  })

  it.each(PUBLISHED)('prices a cache write on %s at 1.25 times its input', (id, input) => {
    // The five-minute cache the adapter asks for; the ledger counted these as $0 before.
    const resolved = resolveLlmModel('anthropic', id, undefined)
    expect(resolved?.model.cacheWritePerMTok).toBe(input * 1.25)
  })

  it('keeps Opus 5 the default and Haiku the cheapest model a key check spends on', () => {
    // The router's cross-provider fallback and a provider switch both take the
    // first model of the top tier; Verify sends one token to the last model.
    expect(topModel('anthropic').id).toBe('claude-opus-5')
    expect(ANTHROPIC_MODELS.at(-1)?.id).toBe('claude-haiku-4-5-20251001')
  })
})
