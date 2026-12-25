import { ValidationError, searchBriefLine } from '@boom-busters/schemas'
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
 * The fact check on written titles and descriptions (decision 579). A title
 * can use only true numbers and still say something false: "How To Lose $4
 * Billion In Nine Months" took both figures from the research and described
 * something that never happened. So the check asks what a reader would come
 * away believing, and whether a claim says so. It is made before VidIQ scores
 * anything, and is never told a score: in the trial the false titles scored
 * higher than the true ones.
 */

export interface CopyVerdict {
  ok: boolean
  /** Why it was refused, in one plain sentence; empty when it passed. */
  reason: string
}

const REASON_MAX = 160

export function buildCopyCheckRequest(input: {
  bible: BibleInUse
  kind: 'title' | 'description'
  texts: readonly string[]
  claims: readonly ScriptClaim[]
  /** What the Short says, when the texts are for a Short. */
  shortText?: string
  /** Words the channel's format puts in every title (its keyword, the runtime): labels, not claims. */
  formatWords?: readonly string[]
}): LLMTaskRequest {
  const { kind, texts } = input
  const subject = literalBibleText(noun(input.bible.bible, 'singular'))
  const verdicts = `exactly ${texts.length} ${texts.length === 1 ? 'verdict' : 'verdicts'}`
  const short = searchBriefLine(input.shortText ?? '', SHORT_NARRATION_MAX)
  const latitude =
    kind === 'title'
      ? `Read each title the way an ordinary viewer would, not the most suspicious way:
- A title may be blunt, leave things out, or open a question the video answers. Pass it when
  what it plainly says is supported, even if it is not the whole story.
- The habits of the form assert nothing and pass on their own: "the truth about", "the inside
  story", "the secret behind", "what really happened", "then this happened", "versus reality".
  Judge the rest of the title.
- Two true facts set side by side pass, even when the contrast is pointed. So does a person's own
  words set against what came next.`
      : `- A description may summarise and leave things out. Saying what the video covers is not an
  assertion. When one sentence fails, the description fails; name that sentence's problem.`

  return {
    task: 'metadata',
    system: fillSlots(
      `You check YouTube ${kind === 'title' ? 'titles' : 'descriptions'} against research before they are published. You know nothing about
the ${subject} beyond the claims below. Your job is accuracy only, never style or appeal.

Return JSON: {"verdicts": [{"n": 1, "because": string, "ok": boolean, "reason": string}]}, ${verdicts}, one
per numbered ${kind}. Write "because" first: in a few words, what a viewer would come away believing, and the
claim that says so or contradicts it.

Fail a ${kind} when any of these is true:
- A viewer would come away believing something the claims do not support. True numbers and names
  are not enough: check what the words say happened, who did it, and how much of it. "Fired" is
  not "resigned", "every customer" is not "thousands of customers", "earned" is not "raised",
  "sued" is not "found guilty".
- Its verb or label is stronger than any claim: scandal, fraud, betrayed, stole, ruined, and the
  like, when no claim says that happened.
- It states a claim marked ALLEGED as fact.
- It is a question that hints a named person or company did something wrong, when no claim says so
  or the claims say they were cleared. A question about something the claims do discuss passes.
- It says one true fact caused, or proved, or cancelled another, when no claim says so.${
        short
          ? `
- It is about something this Short does not say. The claims cover the whole film; the ${kind} must be
  about the person, moment or fact in this Short's own words, and must not promise an answer the
  Short does not give.`
          : ''
      }

${latitude}
- "reason" is for the channel's owner: one plain sentence of at most 15 words saying what is wrong,
  or an empty string when "ok" is true.`,
      input.bible,
    ),
    messages: [
      { role: 'user', content: `Claims:\n${claimList(input.claims)}` },
      ...(short ? [{ role: 'user' as const, content: `What this Short says:\n${short}` }] : []),
      ...((input.formatWords ?? []).length > 0
        ? [
            {
              role: 'user' as const,
              content: `The channel's own labels for its format and length. They are not claims about the subject, so they pass: ${input
                .formatWords!.map((word) => JSON.stringify(searchBriefLine(word)))
                .join(', ')}.`,
            },
          ]
        : []),
      {
        role: 'user',
        content: `${kind === 'title' ? 'Titles' : 'Descriptions'} to check:\n${texts
          .map((text, index) => `${index + 1}. ${JSON.stringify(text)}`)
          .join('\n')}`,
      },
    ],
    maxTokens: outputBudget(300 + texts.length * 120),
  }
}

const VerdictsSchema = z.object({
  verdicts: z.array(
    z.object({ n: z.number().int(), ok: z.boolean(), reason: z.string().optional() }),
  ),
})

/**
 * One verdict per text, in the texts' order. A text without one makes the
 * whole answer unusable: a title nobody judged must not pass for one that was.
 */
export function parseCopyCheck(text: string, count: number): CopyVerdict[] {
  const { verdicts } = parseJsonCompletion(text, VerdictsSchema, 'fact check')
  return Array.from({ length: count }, (_, index) => {
    const own = verdicts.filter((verdict) => verdict.n === index + 1)
    if (own.length === 0) {
      throw new ValidationError(`The check gave no verdict on number ${index + 1}.`, {
        field: 'fact check',
      })
    }
    const failed = own.find((verdict) => !verdict.ok)
    if (!failed) return { ok: true, reason: '' }
    return {
      ok: false,
      reason:
        searchBriefLine(failed.reason ?? '', REASON_MAX) || 'The research does not support it.',
    }
  })
}

/** Mock mode: every text passes, so a mock run shows its titles. */
export function mockCopyCheck(count: number): CopyVerdict[] {
  return Array.from({ length: count }, () => ({ ok: true, reason: '' }))
}
