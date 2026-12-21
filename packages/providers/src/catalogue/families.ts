import type { LlmProvider } from '@boom-busters/schemas'

/**
 * Which priced model a live-only id stands in for (decision 288).
 *
 * List endpoints return no prices, and an unpriced model would walk through
 * every budget cap. A new id that plainly belongs to a known line is charged
 * at that line's representative: a catalogued model named here, never the
 * first match in a list, because the image catalogue is ordered default
 * first (2.5 Flash, unsized, $0.04) rather than best first.
 *
 * Patterns are tried top to bottom and the first match wins. An id matching
 * none has no family on purpose: `claude-fable-5-1` costs twice any Opus, so
 * any guess would underprice it and it must be priced by hand.
 *
 * This file imports no adapter, so the adapters can import it.
 */

export interface Family {
  family: string
  /** A catalogued id whose price, tier and request flags the family inherits. */
  representative: string
}

interface FamilyRule extends Family {
  matches: (id: string) => boolean
}

/**
 * Claude 4 and 4.1 ids: `claude-opus-4`, `claude-opus-4-1`, and their dated
 * snapshots (`claude-opus-4-20250514`, `claude-opus-4-1-20250805`). Opus 4
 * and 4.1 cost three times Opus 5, so they are kept out of every Claude
 * family and priced by hand; 4.5 and later keep theirs. An eight digit
 * segment straight after the 4 is a snapshot date, so the minor version is 0.
 */
const CLAUDE_FOUR = /^claude-[a-z]+-4(?:-(\d+))?(?:-|$)/

function belowClaudeFourFive(id: string): boolean {
  const match = CLAUDE_FOUR.exec(id)
  if (!match) return false
  const minor = match[1]
  if (minor === undefined || minor.length === 8) return true
  return Number(minor) < 5
}

const claudeLine = (line: string) => (id: string) =>
  id.startsWith(`claude-${line}-`) && !belowClaudeFourFive(id)

/**
 * Sonnet 4.5 and 4.6 cost $3/$15 against Sonnet 5's $2/$10 (Anthropic's price
 * list, 2026-10-06), so the Sonnet family starts at 5: a 4.x Sonnet is priced
 * from the catalogue or by hand, never guessed from Sonnet 5.
 */
/** `-pro` costs six times its line or more; codex and search are other products. */
const NO_FAMILY_OPENAI = /-(?:pro|codex|search)(?:-|$)/

/** A gpt-5 or later id carrying one line's suffix, outside the hand-priced ones. */
const openAiLine = (suffix: string) => (id: string) =>
  /^gpt-(?:[5-9]|\d{2,})/.test(id) && id.includes(suffix) && !NO_FAMILY_OPENAI.test(id)

const sonnetFiveOn = (id: string) => claudeLine('sonnet')(id) && !/^claude-sonnet-4(?:-|$)/.test(id)

const LLM_FAMILIES: Record<LlmProvider, readonly FamilyRule[]> = {
  anthropic: [
    {
      family: 'opus',
      matches: claudeLine('opus'),
      representative: 'claude-opus-5',
    },
    {
      family: 'sonnet',
      matches: sonnetFiveOn,
      representative: 'claude-sonnet-5',
    },
    {
      family: 'haiku',
      matches: claudeLine('haiku'),
      representative: 'claude-haiku-4-5-20251001',
    },
  ],
  openai: [
    // Each line is priced at its dearest catalogued member (decision 552), so
    // a new id is never estimated below its siblings. Every `-pro` costs six
    // times its line or more and has no family: priced by hand.
    { family: 'astra', matches: openAiLine('-astra'), representative: 'gpt-6-astra' },
    { family: 'sol', matches: openAiLine('-sol'), representative: 'gpt-5.6-sol' },
    { family: 'terra', matches: openAiLine('-terra'), representative: 'gpt-5.6-terra' },
    { family: 'luna', matches: openAiLine('-luna'), representative: 'gpt-5.6-luna' },
    { family: 'gpt-5-mini', matches: openAiLine('-mini'), representative: 'gpt-5.4-mini' },
    { family: 'gpt-5-nano', matches: openAiLine('-nano'), representative: 'gpt-5.4-nano' },
    {
      family: 'gpt-5',
      // Any other gpt-5 id, the lines above having taken theirs.
      matches: (id) => id.startsWith('gpt-5') && !NO_FAMILY_OPENAI.test(id),
      representative: 'gpt-5.5',
    },
  ],
  google: [
    {
      family: 'flash-lite',
      matches: (id) => id.includes('-flash-lite'),
      representative: 'gemini-3.5-flash-lite',
    },
    {
      family: 'flash',
      matches: (id) => id.includes('-flash'),
      representative: 'gemini-3.6-flash',
    },
    {
      family: 'pro',
      matches: (id) => id.includes('-pro'),
      representative: 'gemini-pro-latest',
    },
  ],
}

const GEMINI_IMAGE_FAMILIES: readonly FamilyRule[] = [
  {
    family: 'pro-image',
    matches: (id) => id.includes('-pro-image'),
    representative: 'gemini-3-pro-image',
  },
  {
    family: 'flash-image',
    matches: (id) => id.includes('-flash-image'),
    representative: 'gemini-3.1-flash-image',
  },
]

function first(rules: readonly FamilyRule[], id: string): Family | undefined {
  const rule = rules.find((candidate) => candidate.matches(id))
  return rule ? { family: rule.family, representative: rule.representative } : undefined
}

export function llmFamily(provider: LlmProvider, id: string): Family | undefined {
  return first(LLM_FAMILIES[provider], id)
}

export function geminiImageFamily(id: string): Family | undefined {
  return first(GEMINI_IMAGE_FAMILIES, id)
}

/** For the test that pins every representative to a catalogued id. */
export const FAMILY_REPRESENTATIVES = {
  llm: Object.fromEntries(
    Object.entries(LLM_FAMILIES).map(([provider, rules]) => [
      provider,
      rules.map((rule) => rule.representative),
    ]),
  ) as Record<LlmProvider, string[]>,
  geminiImage: GEMINI_IMAGE_FAMILIES.map((rule) => rule.representative),
}
