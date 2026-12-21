import { describe, expect, it } from 'vitest'
import { llmFamily } from '../catalogue/families'
import { GOOGLE_MODELS } from './google'
import { OPENAI_MODELS } from './openai'
import type { KnownModel } from './types'

/**
 * The OpenAI and Google text prices as their pricing pages gave them on
 * 2026-12-21 (decision 552): input, output and cached input per million
 * tokens, Standard tier, short context. Anthropic's sit in
 * `anthropic-prices.test.ts`.
 */
type Row = readonly [id: string, input: number, output: number, cached: number]

const OPENAI: readonly Row[] = [
  ['gpt-6.3-astra', 8, 40, 0.4],
  ['gpt-6.2-astra', 8, 40, 0.4],
  ['gpt-6-astra', 10, 50, 1],
  ['gpt-6.2-sol', 2, 10, 0.1],
  ['gpt-6.1-sol', 2, 10, 0.1],
  ['gpt-6-sol', 2, 10, 0.2],
  ['gpt-6.1-terra', 1, 5, 0.05],
  ['gpt-6-luna', 0.1, 0.5, 0.01],
  ['gpt-5.6-sol', 5, 30, 0.5],
  ['gpt-5.6-terra', 2, 12, 0.2],
  ['gpt-5.6-luna', 0.2, 1.2, 0.02],
  ['gpt-5.5', 5, 30, 0.5],
  ['gpt-5.4', 2.5, 15, 0.25],
  ['gpt-5.4-mini', 0.75, 4.5, 0.075],
  ['gpt-5.4-nano', 0.2, 1.25, 0.02],
  ['gpt-5.2', 1.75, 14, 0.175],
  ['gpt-5.1', 1.25, 10, 0.125],
  ['gpt-4.1', 2, 8, 0.5],
  ['gpt-4.1-mini', 0.4, 1.6, 0.1],
  ['gpt-4o', 2.5, 10, 1.25],
  ['gpt-4o-mini', 0.15, 0.6, 0.075],
]

const GOOGLE: readonly Row[] = [
  // Priced as 3.1 Pro, the only text Pro on Google's page.
  ['gemini-pro-latest', 2, 12, 0.2],
  ['gemini-4-carbon', 4, 20, 0.2],
  ['gemini-4-neon', 3, 15, 0.15],
  // The price from 2027-01-01; until then it is half that.
  ['gemini-3.6-flash', 1.5, 7.5, 0.15],
  ['gemini-3.8-flash', 1.5, 7.5, 0.15],
  ['gemini-4-hydrogen', 1.5, 7.5, 0.075],
  ['gemini-helium', 1.5, 7.5, 0.075],
  // No row on the page: priced as 3.6 Flash, its successor.
  ['gemini-3.5-flash', 1.5, 7.5, 0.15],
  ['gemini-3.1-flash-lite', 0.25, 1.5, 0.025],
  ['gemini-3.5-flash-lite', 0.3, 2.5, 0.03],
]

const byId = (models: readonly KnownModel[], id: string) => models.find((m) => m.id === id)

describe('published prices (decision 552)', () => {
  it.each(OPENAI)('prices %s at %s in, %s out, %s cached', (id, input, output, cached) => {
    expect(byId(OPENAI_MODELS, id)).toMatchObject({
      inputPerMTok: input,
      outputPerMTok: output,
      cachedInputPerMTok: cached,
    })
  })

  it.each(GOOGLE)('prices %s at %s in, %s out, %s cached', (id, input, output, cached) => {
    expect(byId(GOOGLE_MODELS, id)).toMatchObject({
      inputPerMTok: input,
      outputPerMTok: output,
      cachedInputPerMTok: cached,
    })
  })

  it('holds no model the pages left out, so nothing is priced from memory', () => {
    expect(OPENAI_MODELS.map((m) => m.id).sort()).toEqual(OPENAI.map(([id]) => id).sort())
    expect(GOOGLE_MODELS.map((m) => m.id).sort()).toEqual(GOOGLE.map(([id]) => id).sort())
  })

  it('drops the shut-down gpt-5 and gpt-5-mini', () => {
    expect(byId(OPENAI_MODELS, 'gpt-5')).toBeUndefined()
    expect(byId(OPENAI_MODELS, 'gpt-5-mini')).toBeUndefined()
  })

  it('keeps OpenAI’s recommended model first and its cheapest last, for Verify', () => {
    expect(OPENAI_MODELS[0]?.id).toBe('gpt-6.3-astra')
    const cheapest = Math.min(...OPENAI_MODELS.map((m) => m.inputPerMTok + m.outputPerMTok))
    const last = OPENAI_MODELS[OPENAI_MODELS.length - 1]!
    expect(last.inputPerMTok + last.outputPerMTok).toBe(cheapest)
  })

  it('prices each OpenAI line at its dearest member, so a new id is never under-reserved', () => {
    const lines = new Map<string, KnownModel[]>()
    for (const model of OPENAI_MODELS) {
      const family = llmFamily('openai', model.id)
      if (!family) continue
      lines.set(family.representative, [...(lines.get(family.representative) ?? []), model])
    }
    expect(lines.size).toBeGreaterThan(0)
    for (const [representative, members] of lines) {
      const rep = byId(OPENAI_MODELS, representative)!
      for (const member of members) {
        expect(rep.inputPerMTok).toBeGreaterThanOrEqual(member.inputPerMTok)
        expect(rep.outputPerMTok).toBeGreaterThanOrEqual(member.outputPerMTok)
      }
    }
  })
})
