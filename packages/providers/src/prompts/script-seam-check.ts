import {
  SEAM_BLOCKING_KINDS,
  SEAM_FINDINGS_PER_CHAPTER_MAX,
  SEAM_FINDING_KINDS,
  SeamCheckSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  GutterWarning,
  Outline,
  SeamCheck,
  SeamCheckFinding,
  SeamFindingKind,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'
import { fillSlots } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { capList, dropItems, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { craftFor, houseStyle, scriptRules } from './script'
import type { ScriptIntent } from './script'
import { HAND_OFF_RULE } from './script-craft'
import { FIX_ADDS_NOTHING } from './script-craft-check'

/** Up to six findings on each of a dozen chapters, a few sentences apiece. */
export const SEAM_OUTPUT_TOKENS = 4000

/** The reader's room to think: it holds the whole script and the outline at once. A ceiling, not a spend. */
export const SEAM_THINKING_TOKENS = 12_000

const FIELD_MAX = 300
/** The gutter's message limit, which `GutterWarningSchema` enforces. */
const GUTTER_MESSAGE_MAX = 500

/** What each kind means, one line per kind, in the order the schema lists them. */
const KIND_LINES: Record<SeamFindingKind, string> = {
  'hand-off': `"hand-off": a chapter's last sentences do not hand off to the next chapter's opening: it ends on a caveat, a summary, a question to the audience (except the opening chapter, which ends its first minute on the film's central question) or an announcement that more is coming. ${HAND_OFF_RULE}`,
  'no-antecedent':
    '"no-antecedent": a sentence points back to something nothing earlier introduced: a list that was never announced ("the first part"), a "this", "that", "they" or "he" with no one before it, a name used as if already met.',
  leak: '"leak": a chapter states a fact the outline withholds from it for a later chapter, so the later reveal lands on nothing.',
  'missing-reveal':
    '"missing-reveal": a chapter the outline says reveals a fact never states it, or states it so softly a listener would not notice. For a missing reveal, quote the last sentence of the chapter that should have revealed it.',
  'repeat-caveat':
    '"repeat-caveat": the same caveat, hedge or disclaimer is said in full in more than one chapter. Report the later telling.',
  contradiction:
    '"contradiction": two chapters give different figures, dates, names or accounts of the same thing. Report the later one.',
}

/** Kinds a calm telling has no use for: it plants no question and withholds nothing. */
const TENSION_ONLY: readonly SeamFindingKind[] = ['hand-off', 'leak', 'missing-reveal']

function kindsFor(intent: ScriptIntent | undefined): SeamFindingKind[] {
  return SEAM_FINDING_KINDS.filter((kind) => intent !== 'calm' || !TENSION_ONLY.includes(kind))
}

/** One chapter's outline entry, only the fields it has. */
function outlineEntry(outline: Outline, index: number, explaining: boolean): string {
  const entry = outline.chapters[index]
  if (!entry) return '(no outline entry)'
  const lines = [
    entry.beat ? `Beat: ${entry.beat}` : '',
    entry.question ? `Question it plants: ${entry.question}` : '',
    entry.withhold ? `Withholds until later: ${entry.withhold}` : '',
    entry.reveals ? `Reveals: ${entry.reveals}` : '',
    // An explaining film's planned return (decision 555); a stored one is never shown to another film.
    explaining && entry.bringsHome ? `Brings home to the viewer: ${entry.bringsHome}` : '',
    entry.constraints ? `Constraints: ${entry.constraints}` : '',
  ]
  return lines.filter((line) => line !== '').join('\n')
}

function closeText(outline: Outline, explaining: boolean): string {
  const close = outline.close
  if (close === undefined) return ''
  if (typeof close === 'string') return `The close: ${close}`
  const echo = close.echo ? `Echo: ${close.echo}` : ''
  const thread = close.openThread ? `Open thread: ${close.openThread}` : ''
  // An explaining film ends on the echo, with the open thread before it (decision 555).
  return [`The close, answer: ${close.answer}`, ...(explaining ? [thread, echo] : [echo, thread])]
    .filter((line) => line !== '')
    .join('\n')
}

export function buildSeamCheckRequest(input: {
  bible: BibleInUse
  outline: Outline
  chapters: readonly { index: number; title: string; contentMd: string }[]
  intent?: ScriptIntent
}): LLMTaskRequest {
  const kinds = kindsFor(input.intent)
  const kindLines = kinds.map((kind) => `- ${KIND_LINES[kind]}`).join('\n')
  const kindList = kinds.map((kind) => `"${kind}"`).join(' | ')
  const lastIndex = input.chapters.length - 1
  // An explaining film (decision 555): one anchor scene, and a question allowed at a chapter's turn.
  const explaining = input.intent !== 'calm' && input.bible.bible.researchProfile === 'science'

  const plan = [
    input.outline.centralQuestion ? `The central question: ${input.outline.centralQuestion}` : '',
    explaining && input.outline.anchorScene
      ? `The viewer's anchor scene, set in the opening: ${input.outline.anchorScene}\nA "back to" for any other everyday scene the script has not shown is a "no-antecedent" seam.`
      : '',
    closeText(input.outline, explaining),
  ]
    .filter((part) => part !== '')
    .join('\n')

  const script = input.chapters
    .map(
      (chapter) =>
        `## Chapter ${chapter.index}: ${chapter.title}\n\nThe outline's entry for this chapter:\n${outlineEntry(input.outline, chapter.index, explaining)}\n\nThe chapter as written:\n\n${chapter.contentMd}`,
    )
    .join('\n\n')

  return {
    task: 'scripting',
    system: fillSlots(
      `You are the script editor reading the finished script from start to end, as a listener hears it once. You do not judge a chapter alone: another check has done that. You report only the seams, the places where one chapter does not meet the next, and you never judge facts against sources.

The rules the writer drafted under:

${houseStyle(input.bible.bible, { openingQuestion: input.intent !== 'calm', explains: explaining, turnQuestion: true, calm: input.intent === 'calm' })}

${craftFor(input.intent, input.bible.bible)}${scriptRules(input.bible)}

Look for these kinds of seam, and use exactly these kind names:
${kindLines}

Report at most ${SEAM_FINDINGS_PER_CHAPTER_MAX} findings on one chapter, and only what you would make the writer fix. A script with no seam worth fixing gets an empty list. ${FIX_ADDS_NOTHING}

The text may contain bracketed narration tags, such as [pause] or [sighs]: direction for the narrator, not words. Never quote one in a sentence.

"chapterIndex" is the number after "Chapter" in the heading, from 0 to ${lastIndex}. Quote the sentence EXACTLY as it appears in that chapter, including its punctuation: it is matched back to the text character for character.

{"findings": [{"chapterIndex": number, "kind": ${kindList}, "sentence": string, "problem": string, "fix": string}]}`,
      input.bible,
    ),
    messages: [
      ...(plan ? [{ role: 'user' as const, content: plan }] : []),
      { role: 'user', content: `The script, chapter by chapter:\n\n${script}` },
    ],
    maxTokens: outputBudget(SEAM_OUTPUT_TOKENS, SEAM_THINKING_TOKENS),
  }
}

const LooseAnswer = z.looseObject({})

/**
 * The reader's answer, repaired before it is validated (decision 293): a
 * finding on a chapter the script does not have is dropped, more than six on
 * one chapter keep the first six, and a long problem or fix is trimmed at a
 * sentence. A sentence is never cut: it is matched back to the chapter.
 */
function repairSeamCheck(
  answer: Record<string, unknown>,
  note: Note,
  chapterCount: number | undefined,
): unknown {
  const raw = answer['findings']
  if (!Array.isArray(raw)) return answer
  const indexOf = (item: unknown): unknown =>
    typeof item === 'object' && item !== null
      ? (item as Record<string, unknown>)['chapterIndex']
      : undefined
  const inRange =
    chapterCount === undefined
      ? raw
      : dropItems(
          raw,
          (item) => {
            const at = indexOf(item)
            return typeof at === 'number' && at >= chapterCount
              ? `the script has no chapter ${at}`
              : null
          },
          (item) => `a seam finding on chapter ${String(indexOf(item))}`,
          note,
        )
  const perChapter = new Map<unknown, unknown[]>()
  for (const item of inRange as unknown[]) {
    const key = indexOf(item)
    perChapter.set(key, [...(perChapter.get(key) ?? []), item])
  }
  const kept = new Set<unknown>()
  for (const [chapter, items] of perChapter) {
    const capped = capList(
      items,
      SEAM_FINDINGS_PER_CHAPTER_MAX,
      `seam findings on chapter ${String(chapter)}`,
      note,
    ) as unknown[]
    for (const item of capped) kept.add(item)
  }
  const findings = (inRange as unknown[]).filter((item) => kept.has(item))
  return {
    ...answer,
    findings: findings.map((finding, at) =>
      typeof finding === 'object' && finding !== null && !Array.isArray(finding)
        ? {
            ...finding,
            problem: trimField(
              (finding as Record<string, unknown>)['problem'],
              FIELD_MAX,
              `seam finding ${at + 1}'s problem`,
              note,
            ),
            fix: trimField(
              (finding as Record<string, unknown>)['fix'],
              FIELD_MAX,
              `seam finding ${at + 1}'s fix`,
              note,
            ),
          }
        : finding,
    ),
  }
}

/**
 * `chapterCount` is how many chapters the script has; a finding on a later
 * index is dropped with a note. Left out, no index is checked.
 */
export function parseSeamCheck(
  text: string,
  note: Note = ignoreRepairs,
  chapterCount?: number,
): SeamCheck {
  const answer = parseJsonCompletion(text, LooseAnswer, 'seam check')
  const parsed = SeamCheckSchema.safeParse(repairSeamCheck(answer, note, chapterCount))
  if (!parsed.success) {
    throw new ValidationError(
      `The model's seam check did not match the expected shape: ${formatIssues(parsed.error)}`,
      { field: 'seam check' },
    )
  }
  return parsed.data
}

/**
 * A finding as a gutter warning. A leak, a missing reveal and a contradiction
 * park the gate; the rest are advisory.
 */
export function seamWarning(finding: SeamCheckFinding): GutterWarning {
  const message = `${finding.kind}: ${finding.problem} Instead: ${finding.fix}`
  return {
    kind: 'seam',
    severity: SEAM_BLOCKING_KINDS.includes(finding.kind) ? 'blocking' : 'advisory',
    sentence: finding.sentence,
    message:
      message.length > GUTTER_MESSAGE_MAX
        ? `${message.slice(0, GUTTER_MESSAGE_MAX - 1)}…`
        : message,
  }
}

/** Mock mode finds nothing, so a mock run never warns. */
export function mockSeamCheck(): SeamCheck {
  return { findings: [] }
}
