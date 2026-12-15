import {
  PointScriptSchema,
  SHORT_PHASE_WINDOWS,
  SHORT_PHASES,
  SHORT_RULES,
  ValidationError,
  hookIssues,
  pointScriptIssues,
  pointScriptLengthIssue,
} from '@boom-busters/schemas'
import type { BibleInUse, PointScript, TalkingPoint } from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { scriptRules } from './script'
import { SHORT_LOOP_RULE, shortHookBlock } from './short-hooks'
import { outputBudget, SCRIPT_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * One point Short's narration, written to the five-phase rule book (spec
 * 4.1). It pays off the point's small question and ends on a line that loops back into its hook.
 */

const TITLE_MAX = 90
const PARAGRAPH_MAX = 400
const PARAGRAPHS_MAX = 12

/** A rule-book time as the prompt says it: 45000 as "45". */
const seconds = (ms: number): string => String(Math.round(ms / 100) / 10)

export function buildPointScriptRequest(input: {
  bible: BibleInUse
  caseTitle: string
  point: TalkingPoint
  chapters: readonly { index: number; title: string; contentMd: string }[]
}): LLMTaskRequest {
  const { point } = input
  const bridgeTitles = point.bridgeChapters
    .map((index) => input.chapters.find((c) => c.index === index))
    .filter((c) => c !== undefined)
    .map((c) => `${c.index} (${c.title})`)
    .join(', ')

  return {
    task: 'scripting',
    system: fillSlots(
      `Write the narration for one vertical Short of about ${seconds(SHORT_RULES.runtimeTargetMs)} seconds, ${SHORT_RULES.wordsMin} to ${SHORT_RULES.wordsMax} words in all,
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
${shortHookBlock(input.bible)}

Rules:
- Every fact comes from the chapters below. Invent nothing: no leaks, no documents, no sources the chapters do not name.
- The words never ask for a subscribe, a like, a comment or a click, and never name the full video, the channel, a link or the description.
- Spoken register: short sentences, concrete nouns, numbers said plainly.
- Each paragraph carries the chapterIndex whose part of the story it draws from, so the edit can show that chapter's visuals behind it. The loop paragraph (phase "bridge") carries the same chapterIndex as the hook paragraph, so the picture behind the last line flows into the opening shot.

Limits (the app checks them): title 3 to ${TITLE_MAX} characters; each paragraph 10 to ${PARAGRAPH_MAX} characters; chapterIndex is the number of a chapter below, 0 to ${input.chapters.length - 1}.

Return exactly:
{"title": string, "paragraphs": [{"phase": "hook" | "stakes" | "delivery" | "resolution" | "bridge" (the loop), "text": string, "chapterIndex": number}]}${scriptRules(input.bible)}`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Case: ${input.caseTitle}`,
          [
            `Type: ${point.type}`,
            `Working title: ${point.title}`,
            `Question: ${point.question}`,
            `Hook draft: ${point.hook}`,
            `Payoff: ${point.payoff}`,
            `What the full video adds (background only; the Short never mentions it): ${point.bridge}`,
            `Source chapters: ${point.sourceChapters.join(', ')}`,
            `Chapters behind that (background only): ${bridgeTitles || point.bridgeChapters.join(', ')}`,
          ].join('\n'),
          input.chapters
            .map((c) => `## Chapter ${c.index} - ${c.title}\n\n${c.contentMd}`)
            .join('\n\n'),
        ].join('\n\n'),
      },
    ],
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
 * word for word is not refused for rules it was written before.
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
  if (hook && options.checkHook !== false && !hookKept) issues.push(...hookIssues(hook.text))
  const loop = parsed.data.paragraphs.find((p) => p.phase === 'bridge')
  const loopKept = loop !== undefined && loop.text.trim() === options.keptLoop?.trim()
  if (loop && options.checkLoop !== false && !loopKept) {
    if (fullVideoSentences(loop.text) > 0 || LOOP_POINTER.test(loop.text)) {
      issues.push('the loop points away from the Short; end on a line that runs back into the hook')
    }
  }
  const tooLong =
    options.checkLength === false ? null : pointScriptLengthIssue(parsed.data.paragraphs)
  if (tooLong) issues.push(tooLong)
  if (issues.length > 0) {
    throw new ValidationError(`The point script is not usable: ${issues.join('; ')}`, {
      field: 'point script',
    })
  }
  return parsed.data
}

/**
 * Each mock phase's words: 110 in all, a Short of about 41 s at 160 a minute
 * whose phases end inside the rule book's windows (decision 500).
 */
const MOCK_PHASE_WORDS = [7, 18, 52, 23, 10] as const

/** Deterministic, so mock runs and the E2E suite get a stable script. */
export function mockPointScript(point: TalkingPoint): PointScript {
  const filler =
    'a stand-in line that fills the time and must never be published or voiced for real'.split(' ')
  const paragraph = (lead: string, length: number): string => {
    const words = lead.split(' ')
    for (let i = 0; words.length < length; i++) words.push(filler[i % filler.length]!)
    return words.slice(0, length).join(' ')
  }
  const leads = [
    'MOCK SHORT hook:',
    'MOCK stakes:',
    'MOCK delivery:',
    'MOCK resolution:',
    'MOCK loop: and that is where it began.',
  ]
  return {
    title: `MOCK SHORT: ${point.title}`.slice(0, TITLE_MAX),
    paragraphs: SHORT_PHASES.map((phase, i) => ({
      phase,
      text: paragraph(leads[i]!, MOCK_PHASE_WORDS[i]!),
      chapterIndex: point.sourceChapters[0] ?? 0,
    })),
  }
}
