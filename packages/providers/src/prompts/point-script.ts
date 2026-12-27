import {
  PointScriptSchema,
  SHORT_PHASE_WINDOWS,
  SHORT_PHASES,
  SHORT_RULES,
  ValidationError,
  lastLineIssue,
  pointScriptIssues,
  pointScriptLengthIssue,
  shortOpeningIssues,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  PointScript,
  ReadingLevel,
  ShortFormat,
  TalkingPoint,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { formattedShortSystem } from './point-script-formats'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { claimList, scriptRules } from './script'
import type { ScriptClaim } from './script'
import { SHORT_LOOP_RULE, shortHookBlock } from './short-hooks'
import { outputBudget, SCRIPT_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * One point Short's narration, written to the five-phase rule book (spec
 * 4.1). It pays off the point's small question. A Short with no format ends on
 * a line that loops back into its hook; a story and a study end on a complete
 * sentence, and their instructions are in `point-script-formats.ts`.
 */

const TITLE_MAX = 90
const PARAGRAPH_MAX = 400
const PARAGRAPHS_MAX = 12

/** A rule-book time as the prompt says it: 45000 as "45". */
const seconds = (ms: number): string => String(Math.round(ms / 100) / 10)

type WriterChapter = { index: number; title: string; contentMd: string }

/** The limits and the answer's shape, the same for every format. */
function answerShape(chapterCount: number, bridge: string): string {
  return `Limits (the app checks them): title 3 to ${TITLE_MAX} characters; each paragraph 10 to ${PARAGRAPH_MAX} characters; chapterIndex is the number of a chapter below, 0 to ${chapterCount - 1}.

Return exactly:
{"title": string, "paragraphs": [{"phase": "hook" | "stakes" | "delivery" | "resolution" | "bridge" (${bridge}), "text": string, "chapterIndex": number}]}`
}

/** The instructions of a Short with no format, kept word for word. */
function unformattedSystem(bible: BibleInUse, chapterCount: number): string {
  return `Write the narration for one vertical Short of about ${seconds(SHORT_RULES.runtimeTargetMs)} seconds, ${SHORT_RULES.wordsMin} to ${SHORT_RULES.wordsMax} words in all,
about the talking point below. It pays off its own question and ends on a line
that loops back into the hook. A Short this length holds one
point and one turn: when the material runs long, leave a beat out of the
delivery rather than squeezing every sentence.

One paragraph per phase, in this order:
1. HOOK (${SHORT_PHASE_WINDOWS.hook}): one sentence, the hook formula's first beat only; open on the point's hook draft below unless it breaks a hook rule. No greeting, no channel name, no "in this video".
2. STAKES (${SHORT_PHASE_WINDOWS.stakes}): opens with the hook formula's later beats, then why it matters: the cost, the paradox, who stood to lose.
3. DELIVERY (${SHORT_PHASE_WINDOWS.delivery}): the substance, at speed, with "but" and "then" turns rather than "and".
4. RESOLUTION (${SHORT_PHASE_WINDOWS.resolution}): the answer to the hook's promise, in plain words. Pay it off; do not withhold it.
5. LOOP (${SHORT_PHASE_WINDOWS.bridge}): ${SHORT_LOOP_RULE}

The hook rules and formulas, which the HOOK paragraph follows:
${shortHookBlock(bible)}

Rules:
- Every fact comes from the chapters below. Invent nothing: no leaks, no documents, no sources the chapters do not name.
- The words never ask for a subscribe, a like, a comment or a click, and never name the full video, the channel, a link or the description.
- Spoken register: short sentences, concrete nouns, numbers said plainly.
- Each paragraph carries the chapterIndex whose part of the story it draws from, so the edit can show that chapter's visuals behind it. The loop paragraph (phase "bridge") carries the same chapterIndex as the hook paragraph, so the picture behind the last line flows into the opening shot.

${answerShape(chapterCount, 'the loop')}${scriptRules(bible)}`
}

/** The point and the film's chapters, as the writer reads them. */
function writerMessage(input: {
  caseTitle: string
  point: TalkingPoint
  chapters: readonly WriterChapter[]
  format?: ShortFormat
  claims?: readonly ScriptClaim[]
}): string {
  const { point, format } = input
  const study = format === 'study'
  const bridgeTitles = point.bridgeChapters
    .map((index) => input.chapters.find((c) => c.index === index))
    .filter((c) => c !== undefined)
    .map((c) => `${c.index} (${c.title})`)
    .join(', ')
  // A formatted Short is told never to speak of the full video, so the label
  // on the point's background does not name it either.
  const background =
    format === undefined
      ? 'What the full video adds (background only; the Short never mentions it)'
      : 'Further on in the film (background only; the Short never mentions it)'
  const fields = [
    // A study point's type is a filler the schema needs.
    study ? null : `Type: ${point.type}`,
    `Working title: ${point.title}`,
    study && point.study ? `Study: ${point.study}` : null,
    `Question: ${point.question}`,
    `${study ? 'Opening' : 'Hook'} draft: ${point.hook}`,
    `Payoff: ${point.payoff}`,
    `${background}: ${point.bridge}`,
    `Source chapters: ${point.sourceChapters.join(', ')}`,
    `Chapters behind that (background only): ${bridgeTitles || point.bridgeChapters.join(', ')}`,
  ]
  const claims =
    format !== undefined && input.claims && input.claims.length > 0
      ? `## Claims behind these chapters\n\nUse them with the chapters. A claim marked ALLEGED keeps its hedge aloud.\n\n${claimList(input.claims)}`
      : null
  return [
    `Case: ${input.caseTitle}`,
    fields.filter((line) => line !== null).join('\n'),
    input.chapters.map((c) => `## Chapter ${c.index} - ${c.title}\n\n${c.contentMd}`).join('\n\n'),
    claims,
  ]
    .filter((part) => part !== null)
    .join('\n\n')
}

export function buildPointScriptRequest(input: {
  bible: BibleInUse
  caseTitle: string
  point: TalkingPoint
  chapters: readonly WriterChapter[]
  /** Story or study; absent for a Short made before there were two. */
  format?: ShortFormat
  /** The claims behind the point's chapters; read only with a format. */
  claims?: readonly ScriptClaim[]
  readingLevel?: ReadingLevel
}): LLMTaskRequest {
  const { bible, chapters, format, readingLevel } = input
  const system =
    format === undefined
      ? unformattedSystem(bible, chapters.length)
      : formattedShortSystem({
          bible,
          format,
          ...(readingLevel ? { readingLevel } : {}),
          answer: answerShape(
            chapters.length,
            format === 'study' ? 'what it means' : 'the last line',
          ),
        })

  return {
    task: 'scripting',
    system: fillSlots(system, bible),
    messages: [{ role: 'user', content: writerMessage(input) }],
    maxTokens: outputBudget(2000, SCRIPT_THINKING_TOKENS),
  }
}

/** A phrase pointing the viewer at the long form: the full video, story or version, or the channel. */
const FULL_VIDEO =
  /\b(?:full|whole|long|longer|complete)\s+(?:video|version|story|film|documentary|episode)\b|\bon (?:the|our|this) channel\b/i

/**
 * How many sentences of a bridge point at the full video (decision 475): the
 * owner heard "The full video shows..." and then "The full story is on the
 * channel" in every WeWork Short. One sentence is the ask; two say it twice.
 */
export function fullVideoSentences(text: string): number {
  return text.split(/(?<=[.!?])\s+/).filter((sentence) => FULL_VIDEO.test(sentence)).length
}

/** Words that send a viewer away from the Short: the loop never says them. */
const LOOP_POINTER =
  /\b(?:link(?:ed)?\s+(?:below|in|video)|in the (?:comments?|description)|comments? below|description|subscribe|pinned comments?|check the comments)\b/i

/**
 * What a formatted Short is refused for. It refuses the channel's film being
 * pointed at, not the words: such a Short tells a study or a story, where "the
 * whole story", "the whole film" and "your description" are ordinary speech,
 * and each refusal costs a paid call.
 */
const FORMATTED_POINTERS = [
  /\b(?:full|whole|long|longer|complete)\s+video\b/i,
  /\b(?:full|long|longer|complete)\s+version\b/i,
  /\bfull\s+(?:story|film|version)\s+is\s+on\b/i,
  /\bthe\s+full\s+(?:film|documentary|episode)\b/i,
  /\bon (?:the|our|this) channel\b/i,
  /\b(?:link(?:ed)?\s+(?:below|in|video)|in the (?:comments?|description)|comments? below|description below|subscribe|pinned comments?|check the comments)\b/i,
]

/**
 * Whether a paragraph sends the viewer somewhere else: the full video, a link or
 * the channel. With no format the patterns are the ones it has always had.
 */
export const pointsAway = (text: string, format?: ShortFormat): boolean =>
  format === undefined
    ? fullVideoSentences(text) > 0 || LOOP_POINTER.test(text)
    : FORMATTED_POINTERS.some((pattern) => pattern.test(text))

/** What a formatted Short's writer is told when it does. */
export const POINTS_AWAY_ISSUE =
  'the last line points away from the Short; end on the story itself, naming no full video, link or channel'

/**
 * The paragraph the last-line rules read. A formatted Short's is the last one
 * heard; a Short with no format keeps reading its first loop paragraph.
 */
export function lastPartOf<P extends { phase?: string }>(
  paragraphs: readonly P[],
  format: ShortFormat | undefined,
): P | undefined {
  const bridges = paragraphs.filter((p) => p.phase === 'bridge')
  return format === undefined ? bridges[0] : bridges.at(-1)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The script as the model answered, repaired then validated (decision 293):
 * the title trimmed at a word, each paragraph at a sentence, no more than
 * twelve paragraphs kept. A missing phase, a wrong order or a chapter the
 * film does not have is refused: each changes what the Short says or shows.
 * So is a script too long to voice inside the rule book's longest runtime
 * (decision 500), unless `checkLength` is false: a one-paragraph rewrite
 * measures the script it splices, not the model's whole answer.
 * The hook rules (decision 537) check the hook's first sentence and the loop
 * rule checks the last paragraph; `checkHook` and `checkLoop` are false when a
 * rewrite changed some other paragraph. `keptHook` and `keptLoop` are the
 * stored paragraphs a whole rewrite started from: an answer that leaves one
 * word for word is not refused for rules it was written before. With a
 * `format`, the opening, the last line and the length are judged by its rules.
 */
export function parsePointScript(
  text: string,
  chapterCount: number,
  note: Note = ignoreRepairs,
  options: {
    checkLength?: boolean
    checkHook?: boolean
    checkLoop?: boolean
    keptHook?: string
    keptLoop?: string
    format?: ShortFormat
  } = {},
): PointScript {
  const raw = parseJsonCompletion(text, z.looseObject({}), 'point script')
  const paragraphs = capList(raw['paragraphs'], PARAGRAPHS_MAX, 'paragraphs', note)
  const parsed = PointScriptSchema.safeParse({
    ...raw,
    title: trimField(raw['title'], TITLE_MAX, 'the title', note),
    paragraphs: Array.isArray(paragraphs)
      ? paragraphs.map((p, at) =>
          isRecord(p)
            ? {
                ...p,
                text: trimField(
                  p['text'],
                  PARAGRAPH_MAX,
                  typeof p['phase'] === 'string'
                    ? `the ${p['phase']} paragraph`
                    : `paragraph ${at + 1}`,
                  note,
                ),
              }
            : p,
        )
      : paragraphs,
  })
  if (!parsed.success) {
    throw new ValidationError(`The point script is malformed: ${formatIssues(parsed.error)}`, {
      field: 'point script',
    })
  }
  const issues = pointScriptIssues(parsed.data, chapterCount)
  // The model's answer only: an owner's own edit is theirs to word.
  const hook = parsed.data.paragraphs.find((p) => p.phase === 'hook')
  const hookKept = hook !== undefined && hook.text.trim() === options.keptHook?.trim()
  const { format } = options
  if (hook && options.checkHook !== false && !hookKept) {
    issues.push(...shortOpeningIssues(hook.text, format))
  }
  const loop = lastPartOf(parsed.data.paragraphs, format)
  const loopKept = loop !== undefined && loop.text.trim() === options.keptLoop?.trim()
  if (loop && options.checkLoop !== false && !loopKept) {
    if (pointsAway(loop.text, format)) {
      issues.push(
        format === undefined
          ? 'the loop points away from the Short; end on a line that runs back into the hook'
          : POINTS_AWAY_ISSUE,
      )
    }
    const unfinished = format === undefined ? null : lastLineIssue(loop.text)
    if (unfinished) issues.push(unfinished)
  }
  const tooLong =
    options.checkLength === false ? null : pointScriptLengthIssue(parsed.data.paragraphs, format)
  if (tooLong) issues.push(tooLong)
  if (issues.length > 0) {
    throw new ValidationError(`The point script is not usable: ${issues.join('; ')}`, {
      field: 'point script',
    })
  }
  return parsed.data
}

/**
 * Each mock phase's words. With no format, 110 in all: a Short of about 41 s at
 * 160 a minute whose phases end inside the rule book's windows (decision 500).
 * A story's 125 and a study's 137 sit inside their own lengths the same way.
 */
const MOCK_PHASE_WORDS = {
  unformatted: [7, 18, 52, 23, 10],
  story: [12, 20, 55, 25, 13],
  study: [22, 34, 32, 31, 18],
} as const

/** Deterministic, so mock runs and the E2E suite get a stable script. */
export function mockPointScript(point: TalkingPoint): PointScript {
  const filler =
    'a stand-in line that fills the time and must never be published or voiced for real'.split(' ')
  const format = point.format
  const counts = MOCK_PHASE_WORDS[format ?? 'unformatted']
  const paragraph = (lead: string, length: number): string => {
    const words = lead.split(' ')
    for (let i = 0; words.length < length; i++) words.push(filler[i % filler.length]!)
    return words.slice(0, length).join(' ')
  }
  // A formatted mock passes its own parser: a short first sentence, and a last
  // line that ends on a stop.
  const leads = [
    format === undefined ? 'MOCK SHORT hook:' : 'MOCK SHORT hook: a stand-in opens here.',
    'MOCK stakes:',
    'MOCK delivery:',
    'MOCK resolution:',
    format === undefined ? 'MOCK loop: and that is where it began.' : 'MOCK last line:',
  ]
  return {
    title: `MOCK SHORT: ${point.title}`.slice(0, TITLE_MAX),
    paragraphs: SHORT_PHASES.map((phase, i) => ({
      phase,
      text:
        paragraph(leads[i]!, counts[i]!) + (format !== undefined && phase === 'bridge' ? '.' : ''),
      chapterIndex: point.sourceChapters[0] ?? 0,
    })),
  }
}
