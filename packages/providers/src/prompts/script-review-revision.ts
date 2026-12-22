import type { LLMTaskRequest } from '../llm/types'
import { buildChapterRequest } from './script'
import type { ChapterRequestInput } from './script'

export interface ReviewRevisionFinding {
  sentence: string
  kind: string
  message: string
}

/** What the retry asks for, by the reason the code gave for refusing the first revision. */
function retryInstruction(refusal: string): string {
  const added = /^the revision added (.+)$/.exec(refusal)
  if (added) {
    return `Do not add ${added[1]}. Use only names, figures and dates already in the chapter, the claims, their quotes or the scenes. If a sentence cannot be fixed without it, cut the sentence.`
  }
  if (/much shorter/.test(refusal)) {
    return "Stay within 70% to 130% of the chapter's current words: keep everything the findings do not name."
  }
  if (/much longer/.test(refusal)) {
    return "Stay within 70% to 130% of the chapter's current words: do not add material, only reword or cut."
  }
  if (/changed a sentence you edited/.test(refusal)) {
    return 'Keep the listed sentences word for word, and change only the others.'
  }
  if (/no usable revision/.test(refusal)) {
    return 'Return the whole revised chapter as plain text, with nothing before or after it.'
  }
  return 'Fix the findings again without breaking that rule.'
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
    /** Why the code refused this chapter's previous revision, when this call is the retry. */
    previousRefusal?: string
  },
): LLMTaskRequest {
  const { draft, findings, protectedSentences, previousRefusal, ...chapterInput } = input
  const base = buildChapterRequest(chapterInput)
  // A film that explains (decision 555): the viewer's own scene is invented, so finishing a return adds no fact.
  const explaining =
    chapterInput.intent !== 'calm' && chapterInput.bible.bible.researchProfile === 'science'
  const notes = findings
    .map((f, i) => `${i + 1}. "${f.sentence}" (${f.kind}): ${f.message}`)
    .join('\n')
  const keep =
    protectedSentences && protectedSentences.length > 0
      ? `\n\nKeep these sentences exactly as they are:\n${protectedSentences.map((s) => `- ${s}`).join('\n')}`
      : ''
  const retry =
    previousRefusal === undefined
      ? ''
      : `

Your previous revision of this chapter was refused: ${previousRefusal}. ${retryInstruction(previousRefusal)}`
  const rules = [
    "You may cut, move, reword, hedge or use the name the claim's quote prints.",
    'Never add a figure, a date, a name, a quote or an event that the draft does not already hold.',
    'A sentence you cannot fix without adding something is cut.',
    ...(explaining
      ? [
          "The one exception is the viewer's own everyday scene, which is invented. A return to it that a finding calls unfinished is finished, not cut: it may gain a sentence saying what the viewer concluded there and what the finding means for that moment, with no figure, date, name or quote added.",
        ]
      : []),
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
        content: `Revise this draft once, fixing all of these findings together.\n\nThe draft:\n\n${draft}\n\nThe findings:\n${notes}${keep}${retry}\n\nThe rules:\n${rules}\n\nAnswer with the whole revised chapter as plain prose and nothing else: no preamble, no notes, no list of what changed.`,
      },
    ],
  }
}
