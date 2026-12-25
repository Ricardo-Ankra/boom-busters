import { ValidationError, searchBriefLine, stripNarrationMarkup } from '@boom-busters/schemas'
import type { BibleInUse } from '@boom-busters/schemas'
import { z } from 'zod'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'
import { fillSlots, literalBibleText, noun } from './bible'
import { parseJsonCompletion } from './json'
import { SHORT_NARRATION_MAX } from './metadata'
import { claimList } from './script'
import type { ScriptClaim } from './script'

/**
 * The phrases worth measuring for a film or Short that has none (decision
 * 579): what somebody would type to find this video. The model only names
 * them; VidIQ measures them and `pickTargetCandidates` chooses. Each one costs
 * a lookup, so a film gets two at most and a Short one.
 */

const PHRASE_MAX_CHARS = 60

/** Enough claims to know who the film is about; the whole list is not needed to name two phrases. */
const CLAIMS_READ = 30

export function buildSearchPhraseRequest(input: {
  bible: BibleInUse
  channelName: string
  target: 'master' | 'short'
  caseTitle: string
  claims: readonly ScriptClaim[]
  centralQuestion?: string
  /** What the Short narrates, for a Short. */
  shortText?: string
}): LLMTaskRequest {
  const subject = literalBibleText(noun(input.bible.bible, 'singular'))
  const count =
    input.target === 'master'
      ? `Give one or two phrases: the name of the ${subject}, and the name of the person at the
  centre of the film when there is one.`
      : `Give exactly one phrase: the person or ${subject} this Short is about. Every word of it is
  a word the Short says.`
  const short = stripNarrationMarkup(input.shortText ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SHORT_NARRATION_MAX)

  return {
    task: 'metadata',
    system: fillSlots(
      `You name what people type into YouTube to find a video by ${literalBibleText(input.channelName)},
a documentary channel about [[example:metadata-channel-subject]].

Return JSON: {"phrases": ["..."]}

Rules:
- ${count}
- A phrase is one to four words, the name as people know it, with no figure, date or question.
- A name only: no "documentary", "explained", "story" or "scandal".`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Case: ${input.caseTitle}`,
          input.centralQuestion ? `The film's question: ${input.centralQuestion}` : null,
          input.target === 'short' && short ? `What this Short says:\n${short}` : null,
        ]
          .filter((part): part is string => part !== null)
          .join('\n\n'),
      },
      {
        role: 'user',
        content: `Claims:\n${claimList(input.claims.slice(0, CLAIMS_READ))}`,
      },
    ],
    maxTokens: outputBudget(200),
  }
}

const PhrasesSchema = z.object({ phrases: z.array(z.string()) })

/** One line each, once each, in the model's order, `max` at most; an answer with none is refused. */
export function parseSearchPhrases(text: string, max: number): string[] {
  const seen = new Set<string>()
  const phrases = parseJsonCompletion(text, PhrasesSchema, 'search phrases')
    .phrases.map((phrase) => searchBriefLine(phrase).replace(/^["']+|["']+$/g, ''))
    .filter((phrase) => {
      const key = phrase.toLowerCase()
      if (phrase === '' || phrase.length > PHRASE_MAX_CHARS || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, max)
  if (phrases.length === 0) {
    throw new ValidationError('The answer named no phrase to search for.', {
      field: 'search phrases',
    })
  }
  return phrases
}

/** Mock mode: the case for a film; for a Short, the first capitalised word it says. */
export function mockSearchPhrases(input: { caseTitle: string; shortText?: string }): string[] {
  const words = stripNarrationMarkup(input.shortText ?? '').match(/\b[A-Z][A-Za-z]{2,}\b/g) ?? []
  return [words[0] ?? input.caseTitle]
}
