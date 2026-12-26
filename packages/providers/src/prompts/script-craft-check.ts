import {
  CRAFT_FINDINGS_MAX,
  CraftCheckSchema,
  ValidationError,
  openingBudget,
  readingTarget,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  CraftCheck,
  Outline,
  ReadingLevel,
  ScriptCraftFinding,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'
import { fillSlots } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import {
  buildChapterRequest,
  craftFor,
  houseStyle,
  ownershipBrief,
  readingRule,
  scriptRules,
  tensionContract,
} from './script'
import type { ChapterRequestInput, ScriptIntent } from './script'

/**
 * The script editor's answer: at most eight findings of a few sentences each.
 * The same sizing as the critic's report (decision 450), a little larger.
 */
export const CRAFT_OUTPUT_TOKENS = 2000

/**
 * The editor's room to think (decision 450's precedent: the critic, on the
 * standard headroom, spent it all thinking and wrote no report). It reads one
 * chapter against the whole rule set and the script so far. A ceiling, not a
 * spend: the ledger settles on the tokens produced.
 */
export const CRAFT_THINKING_TOKENS = 10_000

/**
 * Decision 557: a plain noun said again for the listener is not a repeat. The
 * old line ("a figure, name or attribution ... repeated in full") taught the
 * writer to drop "the strangers" and "the T-shirt" until a sentence was
 * correct but no longer said who did what.
 */
const REPEATED_IN_FULL =
  'a figure, full name or attribution the listener has already heard, repeated in full (a plain noun such as "the students" said again so the listener knows who is meant is never this)'

/** Decision 557: who did what to whom, for a listener who hears it once. */
const UNSPELLED_ITEM =
  'a sentence that leaves the listener to work out who acted or what they acted on: "they" where two groups are in play, or a verb with its object left off'

/** Decision 557: a result with no scene before it, or a study or event squeezed into a clause. */
const NO_SCENE_ITEM =
  'a study or event told with no scene: its result arrives before who was there, what they faced and what they expected, or it is squeezed into a clause'

/** The checklist for a documentary chapter, one line per fault. */
const TENSION_CHECKLIST = [
  'opening by restating or paraphrasing where the script so far ended',
  "ending on resolution, a moral, a summary or a formulaic tease, where a chapter should end on a turn (the final chapter's close, as its contract describes, is the one exception)",
  'a recap in the middle',
  'a rhetorical question, other than the one that ends the opening',
  "the chapter's planted question answered in the same chapter",
  'a withheld fact leaked',
  'a chapter that does not end on the hand-off its outline question needs',
  'a stand-alone caveat sentence',
  'a source named aloud, or a hedge, on a plain fact nobody disputes (a founding, a deal, a price, an appointment): cut it',
  'a run of launches, rounds, prices or scores in date order with nobody wanting or deciding anything',
  'metronomic sentences',
  'a row of bare facts, one to a sentence, with the reasons between them cut out',
  'tags that gasp at everything',
  REPEATED_IN_FULL,
  UNSPELLED_ITEM,
  NO_SCENE_ITEM,
]

/**
 * What a fix may do. One line, shared with the seam check so the two cannot
 * drift. Decision 557 lets a fix spell a sentence out: before it, every fix
 * could only cut, so each review round left the chapter more clipped.
 */
export const FIX_ADDS_NOTHING =
  'A fix never adds a fact, a figure, a name or a quote: it cuts, moves or rewords, or spells out who acted and what they acted on in words the chapter already uses.'

/**
 * The list for a science channel's film (decision 497), with the two faults
 * the embarrassing-moments script showed: studies told for their own sake, and
 * notes about the research narrated as if they were findings. Decision 555
 * rewrote the recap, question and rhythm items for an explaining film and added
 * what the first-impressions script showed: returns to the viewer that named
 * no verdict, a scene the film had never shown, bare statistics and a gap in
 * the research narrated in chapter after chapter. Decision 561 added what its
 * next draft showed: every return opening on the same words and the same
 * verdict, correlations read out with no scale, and "you'd expect" in every
 * chapter.
 */
const scienceChecklist = (opening: boolean): string[] => [
  'opening by restating or paraphrasing where the script so far ended',
  "ending on resolution, a moral, a summary or a formulaic tease, where a chapter should end on a turn (the final chapter's close, as its contract describes, is the one exception)",
  "a recap of studies or figures in the middle (a return to the viewer's scene is never a recap, and the film's middle chapter may take stock in one sentence)",
  // The opening chapter has only the question that ends the opening.
  opening
    ? 'a rhetorical question, other than the one that ends the opening'
    : "a question with no answer coming, a second question in one chapter, the chapter's own open question asked aloud, or a question as the chapter's last sentence (one real question the chapter asks and then answers is allowed)",
  "the chapter's planted question answered in the same chapter",
  'a withheld fact leaked',
  'a chapter that does not end on the hand-off its outline question needs',
  'a stand-alone caveat sentence',
  'metronomic sentences, or a row of short clipped sentences where a cause and its effect belong in one sentence',
  'tags that gasp at everything',
  REPEATED_IN_FULL,
  UNSPELLED_ITEM,
  NO_SCENE_ITEM,
  'a study narrated for its own sake: method detail the explanation does not need, or a finding left without what it means for the central why',
  'a note about the research itself (a missing page, a publication date, who funded a study) narrated where it changes nothing the viewer should believe',
  'a return to the viewer\'s scene that does not say what the viewer concluded or did there, or does not say what the finding means for that moment (after the first return, a short form of the verdict that keeps its object, such as "your dislike of him", is enough)',
  '"back to" an everyday scene the script so far has not shown',
  // Decision 561: seven returns in one film opened "Think of / Go back to / Now back to that Monday meeting".
  'a return that announces itself ("back to", "go back to", "think of", "picture", "remember" before the scene), or opens with the same first words as a return in the script so far',
  'a return that says the scene or the verdict again in the long form an earlier return already used',
  'a statistic the viewer cannot picture (a correlation, an effect size) given bare, with no plain sentence of what it means',
  // Decision 561: "point two zero" and "point four one" were said with no scale, then patched with "low correlation".
  'a correlation figure said aloud when the script so far has not given the scale in plain words (one a perfect match, zero no match at all), or one that does not say where the figure sits on it',
  'a later correlation given as a bare decimal, or as a label such as "strongly" or "low correlation", with no scale or earlier figure to measure it against',
  'a result set up with "you\'d expect", "you\'d think" or "you\'d guess" when the script so far and this chapter have already used that set-up twice',
  'a gap in the research narrated ("nobody has tested that", "the research does not say why") anywhere but the close',
]

/** What a fix may add in an explaining film: words about the viewer's invented scene, or how a correlation reads, never a fact. */
const EXPLAINING_FIX =
  " A fix to a return to the viewer's scene may add a sentence about that scene and what the finding means for it: the scene is invented, so that adds no fact." +
  // Decision 561: the scale is how a correlation is read, not a finding.
  ' A fix to a correlation may add the plain sentence of its scale (one would be a perfect match, zero no match at all) and where the figure sits on it: that is how the number is read, not a new fact.'

/** The same list for a calm telling: no planted question or withheld fact, and its own ending. */
const CALM_CHECKLIST = [
  'opening by restating or paraphrasing where the script so far ended',
  'ending on a cliffhanger, a tease or a moral, where a calm chapter settles on its last fact',
  'a recap in the middle',
  'a rhetorical question',
  'a stand-alone caveat sentence',
  'metronomic sentences',
  'tags that gasp at everything',
  REPEATED_IN_FULL,
  UNSPELLED_ITEM,
]

/** The one opening check chapter 1 also gets, when chapter 0 ended on the opening's question. */
const REWIND_ITEM = 'announces the rewind or restates the hook instead of starting the story'

/**
 * What the editor checks in a tension film's opening (design section 6), about
 * the chapter's first minute: `half` words for the tension, `minute` for the
 * central question. The fixed opening line item only for a format that has one.
 */
function openingItems(
  half: number,
  minute: number,
  hasIntroLine: boolean,
  explaining = false,
): string[] {
  // An explaining film opens on the viewer, then a result (decision 555).
  const start = explaining
    ? [
        "the opening does not start on the viewer's own moment in the second person, or the moment does not say what the viewer concludes or does",
        `no result from the claims inside the first ${half} words, or a detail of how a study was run standing in for what it found`,
        `no tension (what the viewer believes about themselves set against what the result shows) inside the first ${half} words`,
        'no sentence saying who the film is about and what the viewer will understand by its end',
      ]
    : [
        'the first sentence does not put the subject and what is at stake in front of the viewer',
        'a date, a mechanism or background before the stakes are stated',
        `no tension (two supported facts set against each other) inside the first ${half} words`,
      ]
  return [
    ...start,
    `the opening does not end on the central question inside the first ${minute} words, or the question does not end its paragraph`,
    // With a fixed line, the line closes the chapter after the question (decision 520).
    hasIntroLine
      ? "any sentence after the question: the format's fixed opening line follows it and closes this chapter, and the next chapter starts the story"
      : `the sentence after the question ${REWIND_ITEM}`,
    '"in this video", a welcome, or a summary of what the film will cover',
    ...(hasIntroLine
      ? ["a sentence that repeats or paraphrases the format's fixed opening line"]
      : []),
  ]
}

export function buildCraftCheckRequest(input: {
  bible: BibleInUse
  outline: Outline
  chapterIndex: number
  claimCount: number
  previousChapters: readonly { title: string; contentMd: string }[]
  contentMd: string
  intent?: ScriptIntent
  /** The format's reading level (decision 498); absent or "off" checks none. */
  readingLevel?: ReadingLevel
  /** The format's speaking rate; 150 when absent. It sizes the opening's minute. */
  wordsPerMinute?: number
  /** The format's intro rule, shown so the editor never flags what it asks for. */
  introRule?: string
  /** Whether the format has a fixed opening line (already dropped from the text). */
  hasIntroLine?: boolean
  /** Chapter 0 ended on the opening's question, so chapter 1 starts the story. */
  openingEndsChapter?: boolean
}): LLMTaskRequest {
  const chapter = input.outline.chapters[input.chapterIndex]!
  const reading = readingTarget(input.readingLevel)
  const tension = input.intent !== 'calm'
  const { hookWords, openingWords } = openingBudget(input.wordsPerMinute)
  const opening = tension && input.chapterIndex === 0
  // An explaining film is judged by its own opening, returns and questions (decision 555).
  const explaining = tension && input.bible.bible.researchProfile === 'science'
  const rewind = tension && input.chapterIndex === 1 && input.openingEndsChapter === true
  const rule = input.introRule?.trim() ?? ''
  const checklist = [
    ...(input.intent === 'calm'
      ? CALM_CHECKLIST
      : input.bible.bible.researchProfile === 'science'
        ? scienceChecklist(input.chapterIndex === 0)
        : TENSION_CHECKLIST),
    ...(opening
      ? openingItems(hookWords, openingWords, input.hasIntroLine === true, explaining)
      : []),
    ...(rewind ? [`the first sentence ${REWIND_ITEM}`] : []),
    ...(reading
      ? [
          explaining
            ? `a sentence over ${reading.sentenceCap} words, or one that carries two unrelated ideas (a cause and its effect are one idea), where this format reads at ${reading.grade}`
            : `a sentence over ${reading.sentenceCap} words, or one that carries two ideas, where this format reads at ${reading.grade}`,
        ]
      : []),
  ]
    .map((line) => `- ${line}`)
    .join('\n')
  const ownership = ownershipBrief(
    input.outline,
    input.chapterIndex,
    input.claimCount,
    explaining,
    input.intent === 'calm',
  )
  const contract = tensionContract(input.outline, input.chapterIndex, input.intent, {
    wordsPerMinute: input.wordsPerMinute,
    hasIntroLine: input.hasIntroLine === true,
    explains: explaining,
  })
  const ruleBrief =
    opening && rule !== ''
      ? `This format's opening rule, which decides voice and form inside the opening: ${rule}\nIt is the rule the writer drafted under, so flag nothing the rule asks for.`
      : ''
  const openingNote = opening
    ? `\n\nThe first minute is ${openingWords} words, its first half ${hookWords}. Report the opening findings first when you must choose, since the opening items count against the eight. The format's fixed lines are already taken out of the text you read.${
        input.hasIntroLine === true
          ? " This chapter ends on the opening's question and the fixed line after it, so it has no hand-off of its own: never ask for a sentence after the question."
          : ''
      }`
    : ''
  const handOffNote = tension
    ? '\n\nA withheld-answer announcement at a chapter end ("that part comes later") is a fault. In the fix the sentence is replaced with a statement that makes the next question inevitable, never deleted bare: a bare cut leaves the chapter with no hand-off.'
    : ''
  const brief = [ownership, contract, ruleBrief].filter((part) => part !== '').join('\n\n')
  // The chapters are joined as the writer's own "script so far" joins them,
  // without its instruction to the writer.
  const soFar =
    input.previousChapters.length === 0
      ? 'This is the opening chapter.'
      : `The script so far, which the listener has just heard:\n\n${input.previousChapters
          .map((c, i) => `## ${i + 1}. ${c.title}\n\n${c.contentMd}`)
          .join('\n\n')}`

  return {
    task: 'scripting',
    system: fillSlots(
      `You are the script editor, not the writer. You read ONE chapter against the rules it was drafted under and report where it breaks them. You never rewrite it, and you never judge its facts: another reviewer checks those.

The rules the writer drafted under:

${houseStyle(input.bible.bible, { openingQuestion: opening, explains: explaining, turnQuestion: input.chapterIndex > 0, calm: input.intent === 'calm' })}

${craftFor(input.intent, input.bible.bible)}${scriptRules(input.bible)}${readingRule(input.readingLevel)}

Look for:
${checklist}

Report at most eight findings, and only what you would make the writer fix. A chapter with nothing worth fixing gets an empty list. ${FIX_ADDS_NOTHING}${explaining ? EXPLAINING_FIX : ''}${handOffNote}${openingNote}

The text may contain bracketed narration tags — [pause], [long pause], [sighs] and the like: direction for the narrator, not words. Never quote one in a sentence, and flag them only under the tag line above.

Quote the sentence EXACTLY as it appears, including its punctuation: it is matched back to the text character for character.

{"findings": [{"sentence": string, "problem": string, "fix": string}]}`,
      input.bible,
    ),
    messages: [
      { role: 'user', content: soFar },
      ...(brief ? [{ role: 'user' as const, content: brief }] : []),
      { role: 'user', content: `Chapter "${chapter.title}" to review:\n\n${input.contentMd}` },
    ],
    maxTokens: outputBudget(CRAFT_OUTPUT_TOKENS, CRAFT_THINKING_TOKENS),
  }
}

const LooseAnswer = z.looseObject({})
const FIELD_MAX = 300

/**
 * The editor's answer, repaired before it is validated (decision 293): more
 * than eight findings keep the first eight, and a long problem or fix is
 * trimmed at a sentence. A sentence is never cut: it is matched back to the
 * chapter character for character.
 */
function repairCraftCheck(answer: Record<string, unknown>, note: Note): unknown {
  const findings = capList(answer['findings'], CRAFT_FINDINGS_MAX, 'craft findings', note)
  if (!Array.isArray(findings)) return answer
  return {
    ...answer,
    findings: findings.map((finding, at) =>
      typeof finding === 'object' && finding !== null && !Array.isArray(finding)
        ? {
            ...finding,
            problem: trimField(
              (finding as Record<string, unknown>)['problem'],
              FIELD_MAX,
              `finding ${at + 1}'s problem`,
              note,
            ),
            fix: trimField(
              (finding as Record<string, unknown>)['fix'],
              FIELD_MAX,
              `finding ${at + 1}'s fix`,
              note,
            ),
          }
        : finding,
    ),
  }
}

export function parseCraftCheck(text: string, note: Note = ignoreRepairs): CraftCheck {
  const answer = parseJsonCompletion(text, LooseAnswer, 'craft check')
  const parsed = CraftCheckSchema.safeParse(repairCraftCheck(answer, note))
  if (!parsed.success) {
    throw new ValidationError(
      `The model's craft check did not match the expected shape: ${formatIssues(parsed.error)}`,
      { field: 'craft check' },
    )
  }
  return parsed.data
}

/** Mock mode finds nothing, so a mock run never revises. */
export function mockCraftCheck(_contentMd: string): CraftCheck {
  return { findings: [] }
}

/**
 * The chapter request with one more message: the draft and the editor's notes.
 * The system, the cacheable prefix and the budget are the writer's own.
 */
export function buildChapterRevisionRequest(
  input: ChapterRequestInput & { draft: string; findings: readonly ScriptCraftFinding[] },
): LLMTaskRequest {
  const { draft, findings, ...chapterInput } = input
  const base = buildChapterRequest(chapterInput)
  const notes = findings
    .map((f, i) => `${i + 1}. "${f.sentence}": ${f.problem} Instead: ${f.fix}`)
    .join('\n')
  return {
    ...base,
    messages: [
      ...base.messages,
      {
        role: 'user',
        content: `Revise this draft. Fix these and change nothing else.\n\nThe draft:\n\n${draft}\n\nThe script editor's notes:\n${notes}\n\nAnswer with the whole revised chapter as plain prose and nothing else: no preamble, no notes, no list of what changed.`,
      },
    ],
  }
}
