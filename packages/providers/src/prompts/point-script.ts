import {
  PointScriptSchema,
  SHORT_PHASE_WINDOWS,
  SHORT_PHASES,
  SHORT_RULES,
  ValidationError,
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
import { outputBudget, SCRIPT_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * One point Short's narration, written to the five-phase rule book (spec
 * 4.1). It pays off the point's small question and bridges to the long form.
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
  ctaLine: string | null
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
about the talking point below. It pays off its own question and then points
at the deeper material only the full video has. A Short this length holds one
point and one turn: when the material runs long, leave a beat out of the
delivery rather than squeezing every sentence.

One paragraph per phase, in this order:
1. HOOK (${SHORT_PHASE_WINDOWS.hook}): the question or the most arresting fact, mid-action, with the name and the number that make it concrete. No greeting, no channel name, no "in this video".
2. STAKES (${SHORT_PHASE_WINDOWS.stakes}): why it matters: the cost, the paradox, who stood to lose.
3. DELIVERY (${SHORT_PHASE_WINDOWS.delivery}): the substance, at speed, with "but" and "then" turns rather than "and".
4. RESOLUTION (${SHORT_PHASE_WINDOWS.resolution}): the answer to the hook's question, in plain words. Pay it off; do not withhold it.
5. BRIDGE (${SHORT_PHASE_WINDOWS.bridge}): one sentence, the only ask: what is still untold, said as the story itself, and where to find it ("Why the losses never stopped is in the linked video below."). Never "the full video shows" or "the long version shows"; it is the only sentence that names the full video, the full story or the channel.

Rules:
- Every fact comes from the chapters below. Invent nothing: no leaks, no documents, no sources the chapters do not name.
- The bridge promises only what the chapters listed as bridge chapters contain, and asks once.
- The words never ask for a subscribe, a like or a comment, and never ask for a click more than once.
- Spoken register: short sentences, concrete nouns, numbers said plainly.
- Each paragraph carries the chapterIndex whose part of the story it draws from, so the edit can show that chapter's visuals behind it. The bridge paragraph cites a bridge chapter.
${input.ctaLine ? `- The channel call to action, which the bridge's ask follows in wording: ${input.ctaLine}. It is that one sentence; no other sentence in the bridge points at the full video or the channel.\n` : ''}
Limits (the app checks them): title 3 to ${TITLE_MAX} characters; each paragraph 10 to ${PARAGRAPH_MAX} characters; chapterIndex is the number of a chapter below, 0 to ${input.chapters.length - 1}.

Return exactly:
{"title": string, "paragraphs": [{"phase": "hook" | "stakes" | "delivery" | "resolution" | "bridge", "text": string, "chapterIndex": number}]}${scriptRules(input.bible)}`,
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
            `Bridge: ${point.bridge}`,
            `Source chapters: ${point.sourceChapters.join(', ')}`,
            `Bridge chapters: ${bridgeTitles || point.bridgeChapters.join(', ')}`,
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The script as the model answered, repaired then validated (decision 293):
 * the title trimmed at a word, each paragraph at a sentence, no more than
 * twelve paragraphs kept. A missing phase, a wrong order or a chapter the
 * film does not have is refused: each changes what the Short says or shows.
 * So is a script too long to voice inside the rule book's longest runtime
 * (decision 499), unless `checkLength` is false: a one-paragraph rewrite
 * measures the script it splices, not the model's whole answer.
 */
export function parsePointScript(
  text: string,
  chapterCount: number,
  note: Note = ignoreRepairs,
  options: { checkLength?: boolean } = {},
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
  const bridge = parsed.data.paragraphs.find((p) => p.phase === 'bridge')
  const pointers = bridge ? fullVideoSentences(bridge.text) : 0
  if (pointers > 1) {
    issues.push(
      `the bridge points at the full video in ${pointers} sentences; say what is untold as the story, and name the full video or the channel only in the one ask`,
    )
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
 * whose phases end inside the rule book's windows (decision 499).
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
    'MOCK bridge: tap the linked video below.',
  ]
  return {
    title: `MOCK SHORT: ${point.title}`.slice(0, TITLE_MAX),
    paragraphs: SHORT_PHASES.map((phase, i) => ({
      phase,
      text: paragraph(leads[i]!, MOCK_PHASE_WORDS[i]!),
      chapterIndex:
        phase === 'bridge' ? (point.bridgeChapters[0] ?? 0) : (point.sourceChapters[0] ?? 0),
    })),
  }
}
