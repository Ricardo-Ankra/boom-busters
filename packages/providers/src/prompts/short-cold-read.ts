import { ValidationError, shortRulesFor } from '@boom-busters/schemas'
import type { PointScript, ShortFormat } from '@boom-busters/schemas'
import { z } from 'zod'
import { outputBudget, SCRIPT_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'
import { formatIssues, parseJsonCompletion } from './json'
import { ignoreRepairs } from './repair'
import type { Note } from './repair'
import { parsePointRewrite } from './short-rewrite'

/**
 * The cold read of a Short's script: a model that has seen nothing but the
 * spoken words lists what a first-time listener could not follow, and the
 * writer gets one chance to explain it. The writer cannot judge this itself,
 * because it has the whole film in front of it.
 */

const ITEMS_MAX = 8
const ITEM_MAX = 300

/** The same for every Short: anything said about this one would help the reader. */
const COLD_READ_SYSTEM = `You are hearing a short video for the first time. You know nothing about it: not its title, not the film or channel it comes from, not anything said before it. All you have are the words below, in the order they are spoken. A viewer hears them once and cannot go back.

List what a first-time listener could not follow:
- a person, group, company, clip or number that is mentioned without being explained
- a missing step, where one sentence does not lead to the next
- a sentence that stops short or never finishes its thought

An opening raises a question on purpose. A question or surprise that the opening raises and a later sentence answers is not listed. A person, group, company, clip or number named before it is explained is still listed.

List only what would leave the listener lost. A name that needs no explaining, a detail you would merely like to hear more about and matters of style are not listed. An empty list is a good answer.

Write each item as one plain sentence that quotes the words concerned and says what is missing, at most ${ITEM_MAX} characters. At most ${ITEMS_MAX} items, the worst first.

Return exactly:
{"unclear": [string]}`

/** Only the paragraphs' words go in: no title, phase, format or chapter. */
export function buildColdReadRequest(paragraphs: readonly { text: string }[]): LLMTaskRequest {
  return {
    task: 'scripting',
    system: COLD_READ_SYSTEM,
    messages: [{ role: 'user', content: paragraphs.map((p) => p.text).join('\n\n') }],
    maxTokens: outputBudget(1000, SCRIPT_THINKING_TOKENS),
  }
}

/**
 * The reader's list. A missing list is refused, so a script is never called
 * clear by silence. Items are kept to one line each, since they are numbered
 * back to the writer.
 */
export function parseColdRead(text: string): string[] {
  const { unclear } = parseJsonCompletion(
    text,
    z.looseObject({ unclear: z.array(z.string()) }),
    'cold read',
  )
  return unclear
    .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, ITEM_MAX).trimEnd())
    .filter((item) => item !== '')
    .slice(0, ITEMS_MAX)
}

/** Mock runs and the E2E suite hear every script as clear. */
export function mockColdRead(): string[] {
  return []
}

export function buildColdReadRewriteRequest(input: {
  /** The writer's own request, so the rewrite has the same rules and material. */
  base: LLMTaskRequest
  current: { title: string; paragraphs: PointScript['paragraphs'] }
  unclear: readonly string[]
  format: ShortFormat
}): LLMTaskRequest {
  const { base, current, unclear } = input
  const rules = shortRulesFor(input.format)
  return {
    ...base,
    messages: [
      ...base.messages,
      {
        role: 'user',
        content: [
          'This script is already written. Someone who heard only its words, with no film and no title, could not follow the numbered points below.',
          `Current script:\n${JSON.stringify({ title: current.title, paragraphs: current.paragraphs })}`,
          `What the listener could not follow:\n${unclear.map((item, i) => `${i + 1}. ${item}`).join('\n')}`,
          'Rewrite the script so that each point is explained. Take every explanation from the chapters and claims above and add no fact they do not give. An explanation may go in the paragraph a point names, or in the paragraph before or after it where it fits better.',
          `Every rule and limit above still holds. The whole script stays between ${rules.wordsMin} and ${rules.wordsMax} words. To make room, trim any paragraph, whether a point touches it or not. Keep a paragraph word for word when it needs neither an explanation nor a trim.`,
          'A point stays unexplained when the chapters and claims do not answer it, or its explanation still does not fit inside the limit. Do not guess and do not run over: give the number of each such point in "unresolved".',
          'Return the same JSON shape as before, title included, with one more field, "unresolved": the numbers of the points you left unexplained, for either reason, or [] when you explained them all.',
        ].join('\n\n'),
      },
    ],
  }
}

/**
 * A rewrite is a model answer, so it passes the same checks as a whole rewrite
 * the owner asks for. `unresolved` numbers the listener's items from 1.
 */
export function parseColdReadRewrite(
  text: string,
  input: {
    current: PointScript['paragraphs']
    chapterCount: number
    format: ShortFormat
    count: number
  },
  note: Note = ignoreRepairs,
): { paragraphs: PointScript['paragraphs']; unresolved: number[] } {
  const paragraphs = parsePointRewrite(
    text,
    {
      current: input.current,
      target: null,
      chapterCount: input.chapterCount,
      format: input.format,
    },
    note,
  )
  const answered = z
    .looseObject({
      unresolved: z
        .array(z.number().int().min(1).max(input.count))
        .refine((numbers) => new Set(numbers).size === numbers.length, 'a number is given twice'),
    })
    .safeParse(parseJsonCompletion(text, z.looseObject({}), 'cold read rewrite'))
  if (!answered.success) {
    throw new ValidationError(
      `The rewrite must list what it could not answer: ${formatIssues(answered.error)}`,
      { field: 'cold read rewrite' },
    )
  }
  return { paragraphs, unresolved: answered.data.unresolved }
}
