import type { LLMTaskRequest } from '../llm/types'
import { buildChapterRequest } from './script'
import type { ChapterRequestInput } from './script'

export interface ReviewRevisionFinding {
  sentence: string
  kind: string
  message: string
}

/**
 * The review loop's one revision of a failing chapter, with every finding
 * together. It builds on the chapter request (outline contract, claim
 * ownership, scenes, chapters so far) and adds the draft, the findings, the
 * sentences to leave alone and the rules. A revision may cut, soften or correct
 * a name, and never adds a fact; the code guards in the schemas package refuse
 * one that does.
 */
export function buildReviewRevisionRequest(
  input: ChapterRequestInput & {
    draft: string
    findings: readonly ReviewRevisionFinding[]
    protectedSentences?: readonly string[]
  },
): LLMTaskRequest {
  const { draft, findings, protectedSentences, ...chapterInput } = input
  const base = buildChapterRequest(chapterInput)
  const notes = findings
    .map((f, i) => `${i + 1}. "${f.sentence}" (${f.kind}): ${f.message}`)
    .join('\n')
  const keep =
    protectedSentences && protectedSentences.length > 0
      ? `\n\nKeep these sentences exactly as they are:\n${protectedSentences.map((s) => `- ${s}`).join('\n')}`
      : ''
  const rules = [
    "You may cut, move, reword, hedge or use the name the claim's quote prints.",
    'Never add a figure, a date, a name, a quote or an event that the draft does not already hold.',
    'A sentence you cannot fix without adding something is cut.',
    'Change only what the findings name, and keep the rest of the chapter as written.',
    "Where a finding asks for something this chapter's contract forbids (revealing a withheld fact before its reveal chapter, moving the film's caveat, turning the opening's central question into a statement), the contract wins: leave that sentence as it is.",
    'Keep the paragraph breaks.',
  ].join('\n')
  return {
    ...base,
    messages: [
      ...base.messages,
      {
        role: 'user',
        content: `Revise this draft once, fixing all of these findings together.\n\nThe draft:\n\n${draft}\n\nThe findings:\n${notes}${keep}\n\nThe rules:\n${rules}\n\nAnswer with the whole revised chapter as plain prose and nothing else: no preamble, no notes, no list of what changed.`,
      },
    ],
  }
}
