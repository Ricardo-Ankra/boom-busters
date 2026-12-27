import {
  ValidationError,
  pointScriptLengthIssue,
  pointScriptWords,
  shortRulesFor,
} from '@boom-busters/schemas'
import type { PointScript, ShortFormat, TeaserScript } from '@boom-busters/schemas'
import type { LLMTaskRequest } from '../llm/types'
import { POINTS_AWAY_ISSUE, lastPartOf, parsePointScript, pointsAway } from './point-script'
import { STORY_LAST_LINE, STUDY_LAST_PART, STUDY_OPENING_RULES } from './point-script-formats'
import { ignoreRepairs } from './repair'
import type { Note } from './repair'
import { parseTeaser } from './script'
import { SHORT_HOOK_RULES, SHORT_LOOP_RULE, STORY_HOOK_RULES } from './short-hooks'

/**
 * A Short's script rewritten by the model on the owner's note (decision 478).
 * The rewrite is the writer's own request (the same rules, bible and
 * chapters) with the stored script and the note added last, so a rewrite can
 * never be held to a looser standard than the first draft was. It returns a
 * proposal; the studio saves it only when the owner accepts it.
 *
 * Three shapes:
 * - one paragraph (`target` set): only that paragraph's words change; every
 *   other paragraph is kept from the stored script, whatever the model said.
 * - the whole script, shape kept (a teaser): new words in every beat, the
 *   same beats in the same order on the same chapters, because the teaser's
 *   shot picks are stored per beat.
 * - the whole script, free (a point Short): the model may restructure within
 *   the rule book, since Re-plan shots plans over the new words afterwards.
 */

export const REWRITE_NOTE_MAX = 500

export type RewriteTarget = number | null

interface RewriteParagraph {
  text: string
  chapterIndex: number
  phase?: string
}

/**
 * Whether the paragraph at `target` is a bridge paragraph heard before the last
 * line. Only a formatted Short tells them apart: with no format the loop rules
 * are read as they always were.
 */
function isEarlierBridge(
  paragraphs: readonly RewriteParagraph[],
  target: number,
  format: ShortFormat | undefined,
): boolean {
  const paragraph = paragraphs[target]
  return (
    format !== undefined &&
    paragraph?.phase === 'bridge' &&
    paragraph !== lastPartOf(paragraphs, format)
  )
}

/** What binds a rewritten opening or last part, by the Short's format. */
function phaseRuleFor(phase: string | undefined, format: ShortFormat | undefined): string | null {
  if (phase === 'hook') {
    if (format === 'study') {
      return `The rewritten paragraph is the opening. These rules hold:\n${STUDY_OPENING_RULES}`
    }
    const rules = format === 'story' ? STORY_HOOK_RULES : SHORT_HOOK_RULES
    return `The hook rules hold for the rewritten paragraph (the channel's Short hook formulas are in the instructions above):\n${rules}`
  }
  if (phase !== 'bridge') return null
  if (format === 'study') {
    return `The rewritten paragraph is "${shortRulesFor(format).labels.bridge}": ${STUDY_LAST_PART}`
  }
  return format === 'story'
    ? `The rewritten paragraph is the last line: ${STORY_LAST_LINE}`
    : `The rewritten paragraph is the loop: ${SHORT_LOOP_RULE}`
}

export function buildShortRewriteRequest(input: {
  /** The writer's request for this kind of Short, built from the same inputs as the first draft. */
  base: LLMTaskRequest
  current: { title: string; paragraphs: readonly RewriteParagraph[] }
  note: string
  target: RewriteTarget
  /** Keep the paragraph count, order and chapters (a teaser). */
  keepShape: boolean
  /** The point Short's format; absent for a teaser and for a Short with none. */
  format?: ShortFormat
}): LLMTaskRequest {
  const { current, target } = input
  const count = current.paragraphs.length
  const note = input.note.trim()
  const scope =
    target !== null
      ? `Rewrite only paragraph ${target + 1}` +
        (current.paragraphs[target]?.phase
          ? ` (the ${current.paragraphs[target]!.phase} paragraph)`
          : '') +
        `. Return the whole script with the same ${count} paragraphs in the same order, every other paragraph exactly as it is, word for word.`
      : input.keepShape
        ? `Rewrite the words of every paragraph. Keep exactly ${count} paragraphs, in this order, each with its chapterIndex unchanged.`
        : 'Rewrite the whole script. You may change how the paragraphs are divided, within the rules above.'

  const targetPhase = target !== null ? current.paragraphs[target]?.phase : undefined
  // The rule for the last line is not said of a paragraph heard before it.
  const phaseRule =
    target !== null && isEarlierBridge(current.paragraphs, target, input.format)
      ? null
      : phaseRuleFor(targetPhase, input.format)
  const sources = input.format === undefined ? 'the chapters' : 'the chapters and the claims'

  return {
    ...input.base,
    messages: [
      ...input.base.messages,
      {
        role: 'user',
        content: [
          `This script is already written. Rewrite it as the owner asks below. Every rule and limit above still holds, and every fact still comes from ${sources}.`,
          `Current script:\n${JSON.stringify({ title: current.title, paragraphs: current.paragraphs })}`,
          note === ''
            ? "The owner's note: none. Write it again, sharper, in a different way."
            : `The owner's note: ${note}`,
          scope,
          phaseRule,
          'Return the same JSON shape as before, title included.',
        ]
          .filter((part): part is string => part !== null)
          .join('\n\n'),
      },
    ],
  }
}

/**
 * What a rewrite's answer must keep from the stored script, or null when it
 * keeps it. Thrown as a `ValidationError` from the parse, so the answer helper
 * tells the model and asks once more.
 */
export function rewriteShapeIssue(
  current: readonly RewriteParagraph[],
  answer: readonly RewriteParagraph[],
  target: RewriteTarget,
  keepShape: boolean,
): string | null {
  if (target === null && !keepShape) return null
  if (answer.length !== current.length) {
    return `the rewrite must keep the ${current.length} paragraphs, but it has ${answer.length}`
  }
  const at = target === null ? null : target
  for (const [index, paragraph] of current.entries()) {
    if (at !== null && index !== at) continue
    const given = answer[index]!
    if (paragraph.phase !== undefined && given.phase !== paragraph.phase) {
      return `paragraph ${index + 1} must stay the ${paragraph.phase} paragraph`
    }
    if (keepShape && given.chapterIndex !== paragraph.chapterIndex) {
      return `paragraph ${index + 1} must stay on chapter ${paragraph.chapterIndex}`
    }
  }
  return null
}

/** The proposal: the stored script with the rewrite's words placed as its shape allows. */
export function spliceRewrite<P extends RewriteParagraph>(
  current: readonly P[],
  answer: readonly P[],
  target: RewriteTarget,
  keepShape: boolean,
): P[] {
  if (target !== null) {
    return current.map((paragraph, index) =>
      index === target ? { ...paragraph, text: answer[index]!.text } : paragraph,
    )
  }
  if (keepShape) {
    return current.map((paragraph, index) => ({ ...paragraph, text: answer[index]!.text }))
  }
  return [...answer]
}

function checkTarget(target: RewriteTarget, count: number): void {
  if (target !== null && (!Number.isInteger(target) || target < 0 || target >= count)) {
    throw new ValidationError(`there is no paragraph ${target + 1} to rewrite`, { field: 'target' })
  }
}

/** A point Short's rewrite: parsed and checked as a first draft is, then spliced. */
export function parsePointRewrite(
  text: string,
  input: {
    current: PointScript['paragraphs']
    target: RewriteTarget
    chapterCount: number
    format?: ShortFormat
  },
  note: Note = ignoreRepairs,
): PointScript['paragraphs'] {
  checkTarget(input.target, input.current.length)
  // The hook and the loop rules bind only the paragraph the owner asked to
  // rewrite; a whole rewrite is held to both, except a hook or loop paragraph
  // it leaves word for word, which the owner may have written.
  const phase = input.target === null ? null : input.current[input.target]?.phase
  // An earlier bridge paragraph is not held to the last-line check, which would
  // read the owner's own last line and could refuse the rewrite for it.
  const earlier =
    input.target !== null && isEarlierBridge(input.current, input.target, input.format)
  const script = parsePointScript(text, input.chapterCount, note, {
    checkLength: false,
    checkHook: input.target === null || phase === 'hook',
    checkLoop: input.target === null || (phase === 'bridge' && !earlier),
    ...(input.target === null
      ? {
          keptHook: input.current.find((p) => p.phase === 'hook')?.text,
          keptLoop: lastPartOf(input.current, input.format)?.text,
        }
      : {}),
    ...(input.format ? { format: input.format } : {}),
  })
  const issue = rewriteShapeIssue(input.current, script.paragraphs, input.target, false)
  if (issue) throw new ValidationError(issue, { field: 'point rewrite' })
  if (earlier && pointsAway(script.paragraphs[input.target!]!.text, input.format)) {
    throw new ValidationError(`The point script is not usable: ${POINTS_AWAY_ISSUE}`, {
      field: 'point rewrite',
    })
  }
  const spliced = spliceRewrite(input.current, script.paragraphs, input.target, false)
  // Decision 499: a whole rewrite is held to the length a first draft is; a
  // one-paragraph rewrite only when it makes an already long script longer,
  // so an old Short's single paragraph can still be reworded.
  const tooLong = pointScriptLengthIssue(spliced, input.format)
  if (
    tooLong &&
    (input.target === null || pointScriptWords(spliced) > pointScriptWords(input.current))
  ) {
    throw new ValidationError(tooLong, { field: 'point rewrite' })
  }
  return spliced
}

/**
 * The note "Tighten" sends (decision 500): the owner's one-press ask to bring
 * a long point Short down to the rule book's length, with its count now. It
 * aims at the Short's own format's length.
 */
export function tightenNote(paragraphs: readonly { text: string }[], format?: ShortFormat): string {
  const words = pointScriptWords(paragraphs)
  const rules = shortRulesFor(format)
  const length =
    `Tighten this script to ${rules.wordsMin} to ${rules.wordsMax} words, so it runs ` +
    `about ${Math.round(rules.runtimeTargetMs / 1000)} seconds; it is ${words} words now. `
  if (format === undefined) {
    return (
      length +
      'Cut a whole beat from the delivery rather than trimming every sentence. Keep the hook, ' +
      'the payoff and the loop line, and keep every fact as the chapters give it.'
    )
  }
  return (
    length +
    'Cut a whole detail rather than trimming every sentence. Keep the opening, the result and ' +
    'the last line, introduce everything before it is mentioned, and keep every fact as given.'
  )
}

/** A teaser's rewrite: the same beats on the same chapters, new words. */
export function parseTeaserRewrite(
  text: string,
  input: { current: TeaserScript['paragraphs']; target: RewriteTarget; chapterCount: number },
  note: Note = ignoreRepairs,
): TeaserScript['paragraphs'] {
  checkTarget(input.target, input.current.length)
  const script = parseTeaser(text, input.chapterCount, note)
  const issue = rewriteShapeIssue(input.current, script.paragraphs, input.target, true)
  if (issue) throw new ValidationError(issue, { field: 'teaser rewrite' })
  return spliceRewrite(input.current, script.paragraphs, input.target, true)
}

/** Deterministic, so mock runs and the E2E suite see a rewrite without a provider. */
export function mockShortRewrite<P extends RewriteParagraph>(
  current: readonly P[],
  target: RewriteTarget,
): P[] {
  return current.map((paragraph, index) =>
    target === null || index === target
      ? { ...paragraph, text: `MOCK REWRITE: ${paragraph.text}`.slice(0, 400) }
      : paragraph,
  )
}
