import { ValidationError } from '@boom-busters/schemas'
import { z } from 'zod'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'
import { formatIssues, parseJsonCompletion } from './json'
import { ignoreRepairs } from './repair'
import type { Note } from './repair'

/**
 * A note as the review loop carries it: the gutter warning's own fields. A
 * craft note, a grounding note from the self-check (ONE STUDY, unsourced) or a
 * seam note all take this shape.
 */
export interface CraftVerifyFinding {
  sentence: string
  kind: string
  message: string
}

/** The verify's answer is a short list; the room is small, the thinking smaller. */
export const CRAFT_VERIFY_OUTPUT_TOKENS = 1500
export const CRAFT_VERIFY_THINKING_TOKENS = 4000

const MESSAGE_MAX = 500

/**
 * After a revision the reviewer only verifies: for each note the writer was
 * sent (craft, grounding or seam), is the problem still in the revised
 * chapter? It never raises a new note, so the review converges instead of
 * finding something else every round.
 */
export function buildCraftVerifyRequest(input: {
  contentMd: string
  findings: readonly CraftVerifyFinding[]
}): LLMTaskRequest {
  const notes = input.findings
    .map((f, i) => `${i + 1}. "${f.sentence}" (${f.kind}): ${f.message}`)
    .join('\n')
  return {
    task: 'scripting',
    system: `You are verifying a revision, not editing. Notes from the script's reviewers (the editor, the fact checker or the seam reader) were sent to the writer, who revised the chapter. A note may be about craft, about a claim the chapter makes without a source or with a hedge such as ONE STUDY, or about how the chapter joins its neighbours. For each note, say whether the problem it names is still in the revised chapter.

Judge only the notes you are given. Never raise a new problem, however much you would change: a problem that is not one of the notes is none of your business. A note whose problem the revision fixed, by cutting, moving or rewording the sentence, is fixed. A note whose problem is still there, in that sentence or in whatever replaced it, remains.

The text may contain bracketed narration tags such as [pause]: direction for the narrator, not words. Never quote one in a sentence.

For each note that remains, quote the sentence of the REVISED chapter where the problem now sits, EXACTLY as it appears, including its punctuation: it is matched back to the text character for character. You may reword the message to fit the revised sentence.

Answer with JSON only:
{"results": [{"note": number, "remains": boolean, "sentence": string, "message": string}]}
One result per note. For a note that is fixed, "remains" is false and sentence and message are empty strings.`,
    messages: [
      {
        role: 'user',
        content: `The revised chapter:\n\n${input.contentMd}\n\nThe notes sent with the revision:\n${notes}`,
      },
    ],
    maxTokens: outputBudget(CRAFT_VERIFY_OUTPUT_TOKENS, CRAFT_VERIFY_THINKING_TOKENS),
  }
}

const LooseAnswer = z.looseObject({})

const ResultSchema = z.looseObject({
  note: z.number().int(),
  remains: z.boolean(),
  sentence: z.string().default(''),
  message: z.string().default(''),
})

/** A note whose problem is still there, with the 1-based number of the note it verifies. */
export interface CraftVerifyRemaining extends CraftVerifyFinding {
  note: number
}

export interface CraftVerify {
  /** The input findings whose problem is still there, with the sentence it now sits in. */
  remaining: CraftVerifyRemaining[]
}

/**
 * The verify's answer. A result tied to no input note is dropped, never read as
 * a new finding. A remaining note must quote a sentence of the revised chapter;
 * one that does not is refused, so the usual retry asks again with the reason.
 */
export function parseCraftVerify(
  text: string,
  input: { contentMd: string; findings: readonly CraftVerifyFinding[] },
  _note: Note = ignoreRepairs,
): CraftVerify {
  const answer = parseJsonCompletion(text, LooseAnswer, 'craft verify')
  const results = answer['results']
  if (!Array.isArray(results)) {
    throw new ValidationError(
      "The model's craft verify did not match the expected shape: results must be a list",
      { field: 'craft verify' },
    )
  }
  const remaining = new Map<number, CraftVerifyRemaining>()
  for (const raw of results) {
    const parsed = ResultSchema.safeParse(raw)
    if (!parsed.success) {
      throw new ValidationError(
        `The model's craft verify did not match the expected shape: ${formatIssues(parsed.error)}`,
        { field: 'craft verify' },
      )
    }
    const { note, remains, sentence, message } = parsed.data
    const original = input.findings[note - 1]
    // Not one of the notes sent: it raises nothing.
    if (original === undefined || !remains || remaining.has(note)) continue
    const quoted = sentence.trim()
    if (quoted === '' || !input.contentMd.includes(quoted)) {
      throw new ValidationError(
        `note ${note} remains, but its sentence is not a sentence of the revised chapter; quote it exactly`,
        { field: 'craft verify' },
      )
    }
    const said = message.trim()
    remaining.set(note, {
      note,
      sentence: quoted,
      kind: original.kind,
      message: said === '' ? original.message : said.slice(0, MESSAGE_MAX),
    })
  }
  return { remaining: [...remaining.entries()].sort((a, b) => a[0] - b[0]).map(([, f]) => f) }
}

/** Mock mode finds nothing remaining, so a mock run never keeps a craft warning. */
export function mockCraftVerify(): CraftVerify {
  return { remaining: [] }
}
