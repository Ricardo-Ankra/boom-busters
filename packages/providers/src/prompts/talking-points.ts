import {
  TalkingPointDraftSchema,
  ValidationError,
  shortRulesFor,
  talkingPointSetIssues,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  ShortFormat,
  TalkingPoint,
  TalkingPointDraft,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { STUDY_OPENING_RULES } from './point-script-formats'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { scriptRules } from './script'
import type { ShortsTension } from './script'
import { shortHookBlock, shortHookFormulas } from './short-hooks'
import { outputBudget, SCRIPT_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * The talking-point proposal (spec 3.2): three to five questions the approved
 * script already answers, each a seed for one playbook Short. The stage's
 * rules are stated here and enforced by `talkingPointSetIssues` where they
 * are mechanical. A film that explains proposes one to five studies instead,
 * one per Short.
 */

type Chapter = { index: number; title: string; contentMd: string }

export type TalkingPointsRedo =
  | { mode: 'all'; note: string | null; current: readonly TalkingPoint[] }
  | { mode: 'one'; pointId: string; note: string | null; current: readonly TalkingPoint[] }
  | { mode: 'add'; note: string | null; current: readonly TalkingPoint[] }

const FIELD_LIMITS = {
  title: 90,
  question: 300,
  payoff: 400,
  bridge: 400,
  hook: 300,
  hookFormula: 80,
  study: 200,
} as const

/**
 * A stored point as the model is shown it. The format is the app's own, and a
 * study point's type is a filler the schema needs, so neither is sent.
 */
function shownPoint({ format, ...point }: TalkingPoint): string {
  if (format !== 'study') return JSON.stringify(point)
  const { type: _type, ...study } = point
  return JSON.stringify(study)
}

const redoBlock = (
  redo: TalkingPointsRedo | undefined,
  format: ShortFormat | undefined,
): string | null => {
  if (!redo) return null
  const study = format === 'study'
  const current = redo.current.map((p) => `- ${shownPoint(p)}`).join('\n')
  const lines = [
    redo.mode === 'all'
      ? 'This is a redo. Propose the whole set again, keeping what already works.'
      : redo.mode === 'one'
        ? `This is a redo of one point. Replace only the point with id ${redo.pointId}. ` +
          `Return exactly one point, different from the others${
            study ? ', on a study none of the others uses' : ''
          }, and leave the others as they are.`
        : 'Add one new point to the current set. Return exactly one point, ' +
          (study
            ? 'on a study no current point uses.'
            : 'on a different question and, where the material allows, a different type.'),
    redo.note ? `The owner's note: ${redo.note}` : null,
    `The current points:\n${current}`,
  ]
  return lines.filter((line): line is string => line !== null).join('\n')
}

const pointsIntro = (seconds: number): string =>
  `Read the approved script below and propose talking points: questions the
script already answers, each one the seed of a single vertical Short of about
${seconds} seconds. A Short
that length answers one question with one turn, so pick questions narrow
enough to pay off in it.

Pick each point's type from these four:
- forensic-breakdown: take one document, number or event apart and show how it works.
- contrarian-thesis: open on what most people believe, then show the script's evidence against it.
- incomplete-mechanism: show how part of a scheme worked and leave the deeper mechanism to the long form.
- result-first: open on the outcome, then trace how it came about.`

/** The instructions for a story film's points, and for a film proposed with no format. */
function questionInstructions(input: {
  bible: BibleInUse
  seconds: number
  lastChapter: number
}): string {
  const { bible, seconds, lastChapter } = input
  return `${pointsIntro(seconds)}

Each point is:
{"type": one of the four above, "title": string, "question": string,
 "payoff": string, "bridge": string, "bridgeChapters": [number],
 "sourceChapters": [number], "hook": string, "hookFormula": string, "order": number}
- question: the one question the Short answers; its hook states a fact.
- payoff: the answer the Short gives, in a sentence. Every fact in it must come from the script below, so the payoff must be something the script states.
- bridge: the deeper thing the long form has that the Short does not, in a sentence. It names only what the chapters in bridgeChapters contain.
- sourceChapters: the chapters the Short's facts come from; bridgeChapters: the chapters that hold the bridge's material. Both are chapter numbers from below, 0 to ${lastChapter}.
- hook: a draft of the Short's first sentence only: the formula's first beat, 4 to 9 words; its later beats come after it in the script. For each point draft three hooks from three different formulas below, and return the strongest as hook.
- hookFormula: the name of the formula the strongest hook follows, as the list below names it (for example "Who got paid").
- order: the suggested publishing order, 1 first. The strongest standalone hook goes first.

Rules:
- Every fact comes from the script and claims below. Invent nothing: no leaks, no documents, no sources the script does not name.
- Points do not overlap: no two share a question, and no chapter is the main source of more than two points.
- Use at least two different types across the set.
- Limits (the app checks them): title ${FIELD_LIMITS.title} characters, question ${FIELD_LIMITS.question}, payoff ${FIELD_LIMITS.payoff}, bridge ${FIELD_LIMITS.bridge}, hook ${FIELD_LIMITS.hook}.
- Spoken register: concrete nouns, numbers said plainly. No greetings, no channel talk.

The hook rules and formulas, which each hook follows:
${shortHookBlock(bible)}`
}

/** The instructions for a film that explains: each point is one study. */
function studyInstructions(input: {
  bible: BibleInUse
  seconds: number
  lastChapter: number
}): string {
  const { bible, seconds, lastChapter } = input
  return `Read the approved script below and propose talking points: studies the
script already tells, each one the seed of a single vertical Short of about
${seconds} seconds. One Short tells one study.

Each point is:
{"title": string, "study": string, "question": string,
 "payoff": string, "bridge": string, "bridgeChapters": [number],
 "sourceChapters": [number], "hook": string, "hookFormula": string, "order": number}
- study: the study in one line: who ran it and what it tested.
- question: what the researchers wanted to find out, as one question the Short answers.
- payoff: what happened, in a sentence. Every fact in it must come from the script and claims below.
- bridge: the deeper thing the long form has that the Short does not, in a sentence. It names only what the chapters in bridgeChapters contain.
- sourceChapters: the chapters the Short's facts come from; bridgeChapters: the chapters that hold the bridge's material. Both are chapter numbers from below, 0 to ${lastChapter}.
- hook: a draft of the Short's opening, by the opening rules below.
- hookFormula: the name of the formula the hook takes its idea from, or "" if none.
- order: the suggested publishing order, 1 first. The study with the most surprising result goes first.

Rules:
- Propose a study only if the script or the claims say who took part, what they saw or did, and what happened.
- No two points use the same study.
- Put the studies with the most surprising result first, and leave out the weakest rather than pad the set.
- Every fact comes from the script and claims below. Invent nothing: no study, person, number or reaction they do not give.
- No chapter is the main source of more than two points.
- Limits (the app checks them): title ${FIELD_LIMITS.title} characters, study ${FIELD_LIMITS.study}, question ${FIELD_LIMITS.question}, payoff ${FIELD_LIMITS.payoff}, bridge ${FIELD_LIMITS.bridge}, hook ${FIELD_LIMITS.hook}.
- Spoken register: concrete nouns, numbers said plainly. No greetings, no channel talk.

The opening rules, which each hook follows:
${STUDY_OPENING_RULES}
Where a rule of the channel's sets the scene before the result, these rules win.

The channel's hook formulas come next, as ideas to borrow from and not as a form to fill. Where one disagrees with the opening rules, the opening rules win.${shortHookFormulas(bible)}`
}

export function buildTalkingPointsRequest(input: {
  bible: BibleInUse
  caseTitle: string
  chapters: readonly Chapter[]
  claims: readonly string[]
  tension?: ShortsTension
  redo?: TalkingPointsRedo
  /** The format the points are proposed for; absent for a set from before there were two. */
  format?: ShortFormat
}): LLMTaskRequest {
  const tensionBlock = input.tension
    ? [
        input.tension.centralQuestion ? `Central question: ${input.tension.centralQuestion}` : null,
        ...input.tension.chapters.map((chapter) =>
          chapter.question ? `Chapter ${chapter.index} asks: ${chapter.question}` : null,
        ),
      ].filter((line): line is string => line !== null)
    : []
  const single = input.redo?.mode === 'one' || input.redo?.mode === 'add'
  const rules = shortRulesFor(input.format)
  const answerShape = single
    ? 'Return exactly one point:\n{"points": [point]}'
    : `Return ${rules.pointsMin} to ${rules.pointsMax} points:\n{"points": [point, ...]}`
  const instructions = input.format === 'study' ? studyInstructions : questionInstructions

  return {
    task: 'scripting',
    system: fillSlots(
      `${instructions({
        bible: input.bible,
        seconds: Math.round(rules.runtimeTargetMs / 1000),
        lastChapter: input.chapters.length - 1,
      })}

${answerShape}${scriptRules(input.bible)}`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Case: ${input.caseTitle}`,
          tensionBlock.length > 0 ? tensionBlock.join('\n') : null,
          input.claims.length > 0
            ? `Claims the script rests on:\n${input.claims.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
            : null,
          input.chapters
            .map((c) => `## Chapter ${c.index} - ${c.title}\n\n${c.contentMd}`)
            .join('\n\n'),
          redoBlock(input.redo, input.format),
        ]
          .filter((part): part is string => part !== null)
          .join('\n\n'),
      },
    ],
    maxTokens: outputBudget(single ? 1500 : 3500, SCRIPT_THINKING_TOKENS),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * One answered point with the app's own fields settled before validation. The
 * format is the app's, never the model's, and a study's type is a filler the
 * schema needs. Only a study point keeps a study line.
 */
function settled(
  item: Record<string, unknown>,
  format: ShortFormat | undefined,
): Record<string, unknown> {
  const { format: _format, study, ...rest } = item
  if (format !== 'study') return { ...rest, ...(format ? { format } : {}) }
  return { ...rest, ...(study === undefined ? {} : { study }), type: 'result-first', format }
}

/**
 * The points as the model answered, repaired before validation (decision
 * 293): free-text fields trimmed at a sentence, more than five points capped
 * at five. Types, order and chapter indexes carry facts and are never touched,
 * apart from a study's filler type.
 */
export function parseTalkingPoints(
  text: string,
  chapterCount: number,
  expect: 'set' | 'single',
  note: Note = ignoreRepairs,
  format?: ShortFormat,
): TalkingPointDraft[] {
  const raw = parseJsonCompletion(text, z.looseObject({}), 'talking points')
  const listed = capList(
    raw['points'],
    expect === 'single' ? 1 : shortRulesFor(format).pointsMax,
    'talking points',
    note,
  )
  const repaired = Array.isArray(listed)
    ? listed.map((item, at) => {
        if (!isRecord(item)) return item
        const point = settled(item, format)
        for (const key of Object.keys(FIELD_LIMITS) as (keyof typeof FIELD_LIMITS)[]) {
          if (key in point) {
            point[key] = trimField(point[key], FIELD_LIMITS[key], `point ${at + 1} ${key}`, note)
          }
        }
        return point
      })
    : listed
  const parsed = z.array(TalkingPointDraftSchema).min(1).safeParse(repaired)
  if (!parsed.success) {
    throw new ValidationError(`The talking points are malformed: ${formatIssues(parsed.error)}`, {
      field: 'talking points',
    })
  }
  const issues =
    expect === 'set'
      ? talkingPointSetIssues(parsed.data, chapterCount, format)
      : singlePointIssues(parsed.data[0]!, chapterCount, format)
  if (issues.length > 0) {
    throw new ValidationError(`The talking points are not usable: ${issues.join('; ')}`, {
      field: 'talking points',
    })
  }
  return parsed.data
}

/** What can be said of one point alone; the runner checks it against the rest of the set. */
function singlePointIssues(
  point: TalkingPointDraft,
  chapterCount: number,
  format: ShortFormat | undefined,
): string[] {
  const issues: string[] = []
  if ([...point.sourceChapters, ...point.bridgeChapters].some((c) => c >= chapterCount)) {
    issues.push(`a chapter index points past the last chapter (${chapterCount} chapters)`)
  }
  if (format === 'study' && point.study === undefined) {
    issues.push('the point does not name its study')
  }
  return issues
}

/** Deterministic, so mock runs and the E2E suite get a stable proposal. */
export function mockTalkingPoints(
  chapters: readonly Chapter[],
  format?: ShortFormat,
): TalkingPointDraft[] {
  const at = (i: number): number => chapters[i % Math.max(chapters.length, 1)]?.index ?? 0
  const bridge = chapters[chapters.length - 1]?.index ?? 0
  const types = ['forensic-breakdown', 'contrarian-thesis', 'result-first'] as const
  return types.map((type, i) => ({
    type,
    title: `MOCK POINT ${i + 1}`,
    question: `MOCK QUESTION ${i + 1}: what does this stand-in point ask?`,
    payoff: `MOCK PAYOFF ${i + 1}: the stand-in answer the script would state.`,
    bridge: `MOCK BRIDGE ${i + 1}: the deeper material only the long form has.`,
    bridgeChapters: [bridge],
    sourceChapters: [at(i)],
    hook: `MOCK HOOK ${i + 1}: a stand-in first line.`,
    hookFormula: 'Who got paid',
    order: i + 1,
    ...(format === 'study'
      ? {
          type: 'result-first' as const,
          format,
          study: `MOCK STUDY ${i + 1}: who ran it and what it tested.`,
        }
      : {}),
  }))
}
