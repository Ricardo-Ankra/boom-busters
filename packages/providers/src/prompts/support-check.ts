import { SupportCheckSchema, ValidationError } from '@boom-busters/schemas'
import type { BibleInUse, DocumentKind, SupportCheck } from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots } from './bible'
import { NAME_AS_PRINTED_RULE, QUOTE_ONLY_RULE, REFERENCE_LIST_RULE } from './dossier-rules'
import { formatIssues, parseJsonCompletion } from './json'
import { ignoreRepairs, overLimit } from './repair'
import type { Note } from './repair'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * The support check (spec 2026-12-03, part 1.2). Quotes are already proved to
 * appear in their pages; nothing compared the claim sentence written from a
 * quote with the quote itself. One batched call lists every claim with the
 * quotes found for it and answers per claim: `ok`, `trimmed` (the claim cut to
 * what the quotes say) or `unsupported`.
 */

export interface SupportCheckQuote {
  text: string
  kind: DocumentKind
  /** The page looks like a reference list (`looksLikeReferenceList`); only printed here. */
  referenceList: boolean
  /** The page's title, publication date and address: a date or a name often lives only there. */
  title: string | null
  publishedAt: string | null
  url: string
}

export interface SupportCheckClaim {
  /** 1-based position in the list the request prints. */
  n: number
  text: string
  quotes: readonly SupportCheckQuote[]
}

export interface SupportCheckInput {
  bible: BibleInUse
  claims: readonly SupportCheckClaim[]
}

/** The most a trimmed claim may run to, as the schema states it. */
const TRIMMED_TEXT_MAX = 600

const SYSTEM = `You check research claims against the words that are meant to prove them. Each claim below is a sentence written from one or more quotes copied out of source documents. Your job is to compare the sentence with its quotes, and nothing else: you know nothing about the subject beyond what the quotes say.

What counts as support:
- What a quote says.
- A date, year, place, organisation or person named by a quote's page title, publication date or address counts as supported, as if the quote said it.
- A quote in another language supports its faithful English translation, including numbers written with that language's separators (250.000 is 250,000).

For each claim, answer with one verdict:
- "ok": every name, number, date and assertion in the claim is supported.
- "trimmed": part of the claim goes beyond its quotes. Return "text", the claim cut down to what the quotes say.
- "unsupported": the quotes do not support the claim at all, or nothing is left of it once the unsupported part is cut.

Rules for a trimmed claim:
- It keeps the quotes' own wording for every name, number and date. It adds nothing except joining words.
- ${NAME_AS_PRINTED_RULE}
- ${QUOTE_ONLY_RULE}
- ${REFERENCE_LIST_RULE} A claim that rests only on quotes marked REFERENCE LIST is trimmed to that publication fact (who published what, where and when), or is unsupported when it says more than that.
- It is one plain sentence, at most ${TRIMMED_TEXT_MAX} characters.

Answer with JSON only, no prose around it: {"verdicts": [{"n": number, "verdict": "ok"|"trimmed"|"unsupported", "text": string}]}. Give one verdict for every claim, by its number. Leave "text" out unless the verdict is "trimmed".`

/** The line under a quote naming its page: title, publication date and address, as known. */
function pageLine(quote: SupportCheckQuote): string {
  const parts = [
    quote.title ? `title ${JSON.stringify(quote.title)}` : null,
    quote.publishedAt ? `published ${quote.publishedAt}` : null,
    `address ${quote.url}`,
  ]
  return `    Page: ${parts.filter(Boolean).join('; ')}`
}

function claimBlock(claim: SupportCheckClaim): string {
  const quotes = claim.quotes.map((quote) => {
    const mark = quote.referenceList ? ', REFERENCE LIST' : ''
    return `  Quote (${quote.kind}${mark}): ${JSON.stringify(quote.text)}\n${pageLine(quote)}`
  })
  return [`Claim ${claim.n}: ${claim.text}`, ...quotes].join('\n')
}

export function buildSupportCheckRequest(input: SupportCheckInput): LLMTaskRequest {
  const list = input.claims.map(claimBlock).join('\n\n')
  return {
    // The same task as the claims pass: it is the same research step, on the same model route.
    task: 'research',
    system: fillSlots(SYSTEM, input.bible),
    messages: [
      {
        role: 'user',
        content: `Check these ${input.claims.length} claims against their quotes.\n\n${list}`,
      },
    ],
    maxTokens: outputBudget(Math.max(500, input.claims.length * 150)),
  }
}

const Envelope = z.looseObject({})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * `claimCount` is the length of the list the request printed; a verdict for a
 * number beyond it (or below 1) is dropped with a note. Without it only the
 * schema's own floor applies. A `trimmed` verdict with no text cannot be
 * applied, so the claim stays as it was (`ok`), noted.
 */
export function parseSupportCheck(
  text: string,
  note: Note = ignoreRepairs,
  claimCount?: number,
): SupportCheck {
  const raw = parseJsonCompletion(text, Envelope, 'support check')
  const seen = new Set<number>()
  const verdicts = Array.isArray(raw['verdicts'])
    ? raw['verdicts'].flatMap((item: unknown): unknown[] => {
        if (!isRecord(item)) return [item]
        const n = item['n']
        if (typeof n === 'number' && Number.isInteger(n)) {
          if (n < 1 || (claimCount !== undefined && n > claimCount)) {
            note({
              action: 'dropped',
              field: `the verdict for claim ${n}`,
              reason: `the list has no claim ${n}`,
            })
            return []
          }
          if (seen.has(n)) {
            note({
              action: 'dropped',
              field: `a second verdict for claim ${n}`,
              reason: 'the first one stands',
            })
            return []
          }
          seen.add(n)
        }
        if (item['verdict'] === 'trimmed') {
          const cut = item['text']
          if (typeof cut !== 'string' || cut.trim() === '') {
            note({
              action: 'dropped',
              field: `the trim of claim ${String(n)}`,
              reason: 'it came with no trimmed text, so the claim is kept as it was',
            })
            const { text: _text, ...rest } = item
            return [{ ...rest, verdict: 'ok' }]
          }
          if (cut.trim().length > TRIMMED_TEXT_MAX) {
            note({
              action: 'dropped',
              field: `the trim of claim ${String(n)}`,
              reason: `${overLimit('its text', TRIMMED_TEXT_MAX)}, so the claim is kept as it was`,
            })
            return [{ n, verdict: 'ok' }]
          }
        }
        // A text on any other verdict is not an instruction; leave it out.
        if (item['verdict'] !== 'trimmed' && 'text' in item) {
          const { text: _text, ...rest } = item
          return [rest]
        }
        return [item]
      })
    : raw['verdicts']
  const result = SupportCheckSchema.safeParse({ ...raw, verdicts })
  if (!result.success) {
    throw new ValidationError(
      `The model's support check did not match the expected shape: ${formatIssues(result.error)}`,
      { field: 'support check' },
    )
  }
  return result.data
}

/** Every claim passes; mock mode checks nothing. */
export function mockSupportCheck(claims: readonly { n: number }[]): SupportCheck {
  return { verdicts: claims.map((claim) => ({ n: claim.n, verdict: 'ok' as const })) }
}
