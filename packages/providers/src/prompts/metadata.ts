import {
  CHAPTER_GLOSS_MAX,
  HASHTAG_MAX,
  HASHTAGS_MAX,
  maskFigures,
  searchBriefLine,
  splitHashtags,
  stripNarrationMarkup,
  ValidationError,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import type { BibleInUse, SearchBrief } from '@boom-busters/schemas'
import { z } from 'zod'
import { exampleEntriesBlock, fillSlots, literalBibleText, noun } from './bible'
import { parseJsonCompletion } from './json'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { claimList } from './script'
import type { ScriptClaim } from './script'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * The 'metadata' task (build spec sections 7 and 11.3): candidate YouTube
 * titles for one publish item, offered on the Publish screen as a radio list
 * beside a free-edit field. Haiku-tier work by default — the routing matrix
 * decides, this file only shapes the request.
 *
 * Titles, and since decision 303 the description's editable parts: the
 * opening, the chapter notes, the hashtags and tags, drafted from the claim
 * list and never from the pitch title. The rest of the description (chapter
 * stamps, sources, disclaimer) is composed deterministically from what is on
 * file (`composeDescription` in schemas), so a model never restates it.
 */

/** How many candidates the screen asks for. Spec: "the 8-10 generated options". */
export const TITLE_OPTION_COUNT = 8

/**
 * A Short's titles: three about the Short itself, every one scored by VidIQ
 * when the case has a search brief. Eight was a list to wade through for a
 * clip with one idea in it.
 */
export const SHORT_TITLE_OPTION_COUNT = 3

/** How many titles the writer is asked for, and the parser keeps, for a target. */
export function titleOptionCount(target: 'master' | 'short'): number {
  return target === 'short' ? SHORT_TITLE_OPTION_COUNT : TITLE_OPTION_COUNT
}

/** YouTube truncates at 100; anything longer would publish less than shown. */
const TITLE_MAX_CHARS = 100

/** How much of a chapter a metadata writer reads. */
const NARRATION_EXCERPT_MAX = 600

/**
 * How much of a Short a metadata writer reads (decision 564): all of it, in
 * practice. A 45 to 60 second Short runs past 600 characters, and the cut fell
 * on its payoff; this is about three minutes of narration, YouTube's longest Short.
 */
export const SHORT_NARRATION_MAX = 2400

/** The spoken words alone, on one line, cut at `max` characters. */
function spokenExcerpt(text: string, max = NARRATION_EXCERPT_MAX): string {
  const spoken = stripNarrationMarkup(text).replace(/\s+/g, ' ').trim()
  return spoken.length > max ? `${spoken.slice(0, max)}...` : spoken
}

/**
 * Third-party search text as one quoted line, literal to `fillSlots`: it can
 * neither start a line nor open a bible marker. Keywords have any figure
 * replaced by `{figure}`, so a title never borrows one from search data.
 */
const quotedKeyword = (text: string): string =>
  literalBibleText(JSON.stringify(maskFigures(searchBriefLine(text))))

/** The brief's subject, one quoted line, figures left as typed. */
const quotedSubject = (text: string): string =>
  literalBibleText(JSON.stringify(searchBriefLine(text)))

/** Non-empty quoted lines, joined by `separator`. */
const quotedList = (texts: readonly string[], separator: string): string =>
  texts
    .filter((text) => searchBriefLine(text) !== '')
    .map(quotedKeyword)
    .join(separator)

/**
 * What the search brief adds to the titles' rules; nothing, not even a blank
 * line, without a brief. A master gets the target keyword, two secondary
 * keywords and the title patterns; a Short only the target keyword.
 */
function titleSearchRules(
  brief: SearchBrief | null | undefined,
  target: 'master' | 'short',
  ranked = false,
): string {
  if (!brief) return ''
  const keyword =
    brief.targetKeyword && searchBriefLine(brief.targetKeyword.keyword) !== ''
      ? quotedKeyword(brief.targetKeyword.keyword)
      : null
  if (target === 'short') {
    return keyword
      ? `\n- The full film is searched for as ${keyword}: use the phrase only where it fits what the Short says.`
      : ''
  }
  const subject = searchBriefLine(brief.subject) ? quotedSubject(brief.subject) : null
  const related = quotedList(brief.secondaryKeywords.map((row) => row.keyword).slice(0, 2), ', ')
  const patterns = quotedList(brief.titlePatterns, '; ')
  const lines = [
    ...(keyword ? [`- The film is searched for as ${keyword}.`] : []),
    ...(related ? [`- Related searches: ${related}.`] : []),
    ...(patterns
      ? [
          `- Title shapes that won on this subject, for their shape only, never their words or figures: ${patterns}.`,
        ]
      : []),
    ...(ranked
      ? [
          '- List the titles best first: the strongest title, the one most likely to be searched and clicked, comes first.',
        ]
      : []),
    ...(keyword || subject
      ? [
          `- At least half the titles contain ${[keyword, subject].filter(Boolean).join(' or ')} as people search it; any figure still comes only from the claims.`,
        ]
      : []),
  ]
  return lines.length > 0 ? `\n${lines.join('\n')}` : ''
}

/**
 * What the search brief adds to the description's rules; nothing without one.
 * The body's shape is a master's: a Short's body has its own.
 */
function descriptionSearchRules(
  brief: SearchBrief | null | undefined,
  target: 'master' | 'short',
  channelKeywords: readonly string[] = [],
  intent?: 'tension' | 'calm',
): string {
  const channelKeywordList = target === 'master' ? quotedList(channelKeywords, ', ') : ''
  const channelLine =
    channelKeywordList === ''
      ? []
      : [
          `- One of these also appears within the first 150 characters of "body", where it reads naturally: ${channelKeywordList}.`,
        ]
  if (!brief) return channelLine.length > 0 ? `\n${channelLine.join('\n')}` : ''
  const keyword =
    brief.targetKeyword && searchBriefLine(brief.targetKeyword.keyword) !== ''
      ? quotedKeyword(brief.targetKeyword.keyword)
      : null
  const related = quotedList(
    brief.secondaryKeywords.map((row) => row.keyword),
    ', ',
  )
  const questions = quotedList(brief.searchedQuestions, '; ')
  const lines = [
    ...(keyword ? [`- The film is searched for as ${keyword}.`] : []),
    ...(related ? [`- Related searches: ${related}.`] : []),
    ...(questions
      ? [
          `- Questions people search: ${questions}. Answer one only where the claims support an answer.`,
        ]
      : []),
    ...(keyword
      ? [
          `- The phrase ${keyword} appears within the first 150 characters of "body", the part search shows.`,
        ]
      : []),
    ...(target === 'master'
      ? [
          '- "body" follows the shape the winning videos on this subject share: an opening dated scene with one figure taken from the claims, a line saying this is the full story, and ' +
            (intent === 'calm'
              ? 'a closing line saying what the telling covers.'
              : 'a closing question that invites a comment.'),
        ]
      : []),
    ...channelLine,
  ]
  return lines.length > 0 ? `\n${lines.join('\n')}` : ''
}

/**
 * The format's title pattern, filled, and the values every title must hold.
 * A master only; nothing without a frame. Quoted literal to `fillSlots`.
 */
function titleFrameRules(
  frame: { pattern: string; required: readonly string[] } | undefined,
): string {
  if (!frame) return ''
  const quoted = (text: string): string => literalBibleText(JSON.stringify(searchBriefLine(text)))
  const required = frame.required.filter((value) => searchBriefLine(value) !== '')
  const lines = [
    `- At least half the titles follow this pattern exactly, with its parts already filled: ${quoted(frame.pattern)}.`,
    ...(required.length > 0 ? [`- Every title contains: ${required.map(quoted).join(', ')}.`] : []),
  ]
  return `\n${lines.join('\n')}`
}

interface TitleRulesInput {
  bible: BibleInUse
  target: 'master' | 'short'
  searchBrief?: SearchBrief | null
  titleFrame?: { pattern: string; required: readonly string[] }
  intent?: 'tension' | 'calm'
  /** True for a Short written from its own narration. */
  shortClip?: boolean
  /** True when the titles are a ranked set, best first; only the title writer's. Default false. */
  ranked?: boolean
}

/**
 * The title rules in two parts, split where `buildTitlesRequest` places its
 * rule about varying the set of eight, which is about that set and not about
 * one title.
 */
function titleRuleParts(input: TitleRulesInput): { before: string; after: string } {
  const before = `- Every figure, date and name in a title must appear in the claim list below.
  The case and working title are an early pitch and may carry figures the
  research did not support; never repeat a figure from them that the claims
  do not carry.${
    input.shortClip
      ? `
- The titles are about what this Short says, not the whole film: its one
  moment, fact or question. The claim list covers the whole film and is only
  for checking facts; a title must not lean on a claim the Short does not
  touch.`
      : ''
  }
- A claim marked ALLEGED is an allegation: a title may frame it as an
  allegation or a question, never state it as fact about a named person.
- Each title is at most ${TITLE_MAX_CHARS} characters and at least 20.
- Name the ${literalBibleText(noun(input.bible.bible, 'singular'))} or person; a title that could sit on any video is a bad title.`
  const after = `${
    input.target === 'short'
      ? '- These are for a vertical Short cut from the full video: punchier, front-loaded, the payoff visible in the first five words.'
      : input.intent === 'calm'
        ? '- These are for the full telling: they can breathe, but name the topic plainly; no cliffhanger, shock or urgency words.'
        : '- These are for the full documentary: they can breathe, but the stakes must be in the first half.'
  }${titleSearchRules(input.searchBrief, input.target, input.ranked)}${input.target === 'master' ? titleFrameRules(input.titleFrame) : ''}`
  return { before, after }
}

/**
 * The rules every title is written under, whether one writer makes a set of
 * eight or the thumbnail planner makes one per package: the claims, the
 * ALLEGED rule, the length, the name, the master or Short intent, the search
 * brief and the format's title pattern. Rule lines, no heading.
 */
export function titleRules(input: TitleRulesInput): string {
  const { before, after } = titleRuleParts(input)
  return `${before}\n${after}`
}

export function buildTitlesRequest(input: {
  /** The channel bible the project froze. */
  bible: BibleInUse
  /** The channel's name, from its row: the name is not part of the bible. */
  channelName: string
  caseTitle: string
  /** The hook the title has to live up to — the script's opening paragraph. */
  hook: string
  target: 'master' | 'short'
  /** The working title, offered to the model as the angle already chosen. */
  workingTitle: string
  /**
   * The facts a title may use (decision 303). The working title is the
   * project's pitch, which can carry a figure the research did not support
   * (production: "$270M in 18 Months"), so the claims are the only source of
   * figures, dates and names.
   */
  claims?: readonly ScriptClaim[]
  /** The outline's central question: the film's real angle. */
  centralQuestion?: string
  /**
   * What a Short narrates, for a Short. When present the titles are written
   * from it, and the film's hook and question are left out: they made every
   * Short's titles a summary of the whole film.
   */
  shortText?: string
  /** The case's search brief; absent or null changes nothing in the prompt. */
  searchBrief?: SearchBrief | null
  /** The format's title pattern, filled, for a master; absent changes nothing in the prompt. */
  titleFrame?: { pattern: string; required: readonly string[] }
  /** The format's intent; absent or 'tension' is the documentary playbook. */
  intent?: 'tension' | 'calm'
}): LLMTaskRequest {
  const shape = `Return JSON: {"titles": ["...", ...]} — exactly ${titleOptionCount(input.target)} strings.`
  const clip =
    input.target === 'short' && input.shortText
      ? spokenExcerpt(input.shortText, SHORT_NARRATION_MAX)
      : null
  const rules = titleRuleParts({
    bible: input.bible,
    target: input.target,
    searchBrief: input.searchBrief,
    titleFrame: input.titleFrame,
    intent: input.intent,
    shortClip: clip !== null,
    ranked: true,
  })

  return {
    task: 'metadata',
    system: fillSlots(
      `You write YouTube titles for ${literalBibleText(input.channelName)}, a documentary channel
about [[example:metadata-channel-subject]]. ${literalBibleText(input.bible.bible.titleStyle)} —
never clickbait that the video cannot pay off, never ALL CAPS, no emoji.

${shape}

Rules:
${rules.before}
- Vary the mechanism across the set: [[example:metadata-title-mechanisms]]. No two titles may share
  their first three words.
${rules.after}${exampleEntriesBlock("The channel's own titles, for the style", input.bible.bible.titles)}`,
      input.bible,
    ),
    messages: clip
      ? [
          {
            role: 'user',
            content:
              `Case: ${input.caseTitle}\n` +
              `Working title: ${input.workingTitle}\n\n` +
              `What this Short says:\n${clip}`,
          },
          {
            role: 'user',
            content: `Claims, for checking facts only:\n${claimList(input.claims ?? [])}`,
          },
        ]
      : [
          {
            role: 'user',
            content:
              `Case: ${input.caseTitle}\n` +
              `Working title: ${input.workingTitle}\n\n` +
              `Opening hook:\n${input.hook}`,
          },
          ...(input.centralQuestion
            ? [{ role: 'user' as const, content: `The film's question: ${input.centralQuestion}` }]
            : []),
          { role: 'user', content: `Claims:\n${claimList(input.claims ?? [])}` },
        ],
    maxTokens: outputBudget(1000),
  }
}

// ---------------------------------------------------------------------------
// The search description (decision 303)
// ---------------------------------------------------------------------------

/** How long the written opening may run before it is trimmed at a sentence. */
export const DESCRIPTION_BODY_MAX = 1200

const TAGS_COUNT_MAX = 15

export interface DescriptionAnswer {
  body: string
  /** One per chapter, in order; an empty string is a chapter left unglossed. */
  chapterGlosses: string[]
  hashtags: string[]
  tags: string[]
}

/**
 * The search description (decision 303): the opening paragraphs, a gloss per
 * chapter, three hashtags and the tag list, written for the words people
 * search, from the claim list and the film itself. The pitch title is never
 * sent: it is where an unsourced figure lives.
 */
export function buildDescriptionRequest(input: {
  /** The channel bible the project froze. */
  bible: BibleInUse
  /** The channel's name, from its row: the name is not part of the bible. */
  channelName: string
  target: 'master' | 'short'
  claims: readonly ScriptClaim[]
  centralQuestion?: string
  /** The master's chapters in order, with their narration. Empty for a Short. */
  chapters: readonly { title: string; text: string }[]
  /** What a Short narrates, for a Short. */
  shortText?: string
  /** The case's search brief; absent or null changes nothing in the prompt. */
  searchBrief?: SearchBrief | null
  /** The format's and pillar's keywords; a master is asked to work one in early. Absent or empty changes nothing. */
  channelKeywords?: readonly string[]
  /** The format's intent; absent or 'tension' is the documentary playbook. */
  intent?: 'tension' | 'calm'
}): LLMTaskRequest {
  const glossCount = input.target === 'master' ? input.chapters.length : 0
  const clip =
    input.target === 'short' && input.shortText
      ? spokenExcerpt(input.shortText, SHORT_NARRATION_MAX)
      : null

  return {
    task: 'metadata',
    system: fillSlots(
      `You write YouTube descriptions for ${literalBibleText(input.channelName)}, a documentary
channel about [[example:metadata-channel-subject]]. The description is read
by search and by people deciding whether to watch, so it says plainly who and
what the film is about, in the words people search for.

Return JSON: {"body": string, "chapterGlosses": [string], "hashtags": [string], "tags": [string]}

Rules:
- Assert nothing the claim list does not support. Where a claim is marked
  ALLEGED, write "alleged", "reportedly" or "according to". Never invent
  figures, dates, quotes or names.
- ${
        input.target === 'master'
          ? `"body" is two short paragraphs. The first sentence names [[example:metadata-description-opening]], with the figures that matter. The
  second paragraph says what the film covers, in the order it covers it.`
          : `"body" is two or three sentences for a vertical Short, about what this
  Short says rather than the whole case: the first sentence names the ${literalBibleText(noun(input.bible.bible, 'singular'))}
  and the moment, fact or question the Short shows. The last sentence says the
  full documentary is on the channel. The claim list covers the whole film and
  is only for checking facts.`
      }
- No "in this video", no channel talk, no emoji, no ALL CAPS, no em dashes.
- "chapterGlosses": exactly ${glossCount} strings, one per chapter in order, each
  at most ${CHAPTER_GLOSS_MAX} characters, saying plainly what the chapter is
  about (a name, an event, a date) rather than repeating its title.
- "hashtags": exactly ${HASHTAGS_MAX}, each one word with no spaces, the ${literalBibleText(noun(input.bible.bible, 'singular'))}
  first${clip ? ', then what this Short is about' : ''}.
- "tags": 8 to ${TAGS_COUNT_MAX} search phrases, each under 30 characters: [[example:metadata-tag-kinds]]${
        clip ? ', leading with the ones this Short names' : ''
      }.${descriptionSearchRules(input.searchBrief, input.target, input.channelKeywords, input.intent)}`,
      input.bible,
    ),
    messages: clip
      ? [
          // The Short first and the claims after, as a check: led by the
          // claim list, every Short was described as the whole case.
          { role: 'user', content: `What this Short says:\n${clip}` },
          {
            role: 'user',
            content: `Claims, for checking facts only:\n${claimList(input.claims)}`,
          },
        ]
      : [
          { role: 'user', content: `Claims:\n${claimList(input.claims)}` },
          {
            role: 'user',
            content: [
              input.centralQuestion ? `The film's question: ${input.centralQuestion}` : null,
              input.chapters.length > 0
                ? `Chapters:\n${input.chapters
                    .map(
                      (chapter, index) =>
                        `${index + 1}. ${chapter.title}\n${spokenExcerpt(chapter.text)}`,
                    )
                    .join('\n\n')}`
                : null,
            ]
              .filter((part): part is string => part !== null)
              .join('\n\n'),
          },
        ],
    maxTokens: outputBudget(1500),
  }
}

const LooseDescription = z.looseObject({})

/**
 * The description as the model answered it, repaired before it is used
 * (decision 293's mould): the opening trimmed at a sentence, each gloss at a
 * word, the glosses fitted to the chapters, hashtags made one word and capped
 * at three, tags kept inside YouTube's 500 characters. Only an answer with no
 * opening at all is refused.
 */
export function parseDescriptionAnswer(
  text: string,
  chapterCount: number,
  note: Note = ignoreRepairs,
): DescriptionAnswer {
  const raw = parseJsonCompletion(text, LooseDescription, 'description')
  const written = typeof raw['body'] === 'string' ? raw['body'].trim() : ''
  if (written === '') {
    throw new ValidationError('The description came back with no opening.', {
      field: 'description',
    })
  }
  // Repairs are noted in reading order: the opening, then the chapters.
  const body = String(trimField(written, DESCRIPTION_BODY_MAX, 'the opening', note))

  const glossesIn = Array.isArray(raw['chapterGlosses']) ? raw['chapterGlosses'] : []
  const capped = capList(glossesIn, chapterCount, 'chapter glosses', note) as unknown[]
  const chapterGlosses = Array.from({ length: chapterCount }, (_, index) => {
    const gloss = capped[index]
    if (typeof gloss !== 'string') return ''
    // One line: a line break inside a gloss splits the chapter block.
    const flat = gloss.replace(/\s+/g, ' ').trim()
    return String(trimField(flat, CHAPTER_GLOSS_MAX, `chapter ${index + 1}'s gloss`, note))
  })

  // One word each, the way the owner's field reads them, and short enough to
  // store: one over-long tag would fail the draft's schema and the whole
  // draft would be ignored at upload (decision 303, review).
  const hashtags = splitHashtags(
    (Array.isArray(raw['hashtags']) ? raw['hashtags'] : [])
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => `#${tag.replace(/^#+/, '')}`)
      .join(','),
  )
    .filter((tag) => tag.length <= HASHTAG_MAX)
    .slice(0, HASHTAGS_MAX)

  const tags: string[] = []
  const seen = new Set<string>()
  for (const tag of Array.isArray(raw['tags']) ? raw['tags'] : []) {
    if (typeof tag !== 'string') continue
    const clean = tag.trim()
    if (clean === '' || clean.length > 100 || seen.has(clean.toLowerCase())) continue
    if (
      youtubeTagChars([...tags, clean]) > YOUTUBE_TAGS_MAX_CHARS ||
      tags.length >= TAGS_COUNT_MAX
    ) {
      break
    }
    seen.add(clean.toLowerCase())
    tags.push(clean)
  }

  return { body, chapterGlosses, hashtags, tags }
}

/** Obviously mock, so it is never pasted anywhere real. */
export function mockDescription(chapterCount: number): DescriptionAnswer {
  return {
    body: '[mock] A search description written without a provider. Nothing here was checked against the claims.',
    chapterGlosses: Array.from({ length: chapterCount }, (_, i) => `[mock] chapter ${i + 1}`),
    hashtags: ['#MockOne', '#MockTwo', '#MockThree'],
    tags: ['mock tag one', 'mock tag two'],
  }
}

const TitlesEnvelopeSchema = z.object({
  titles: z.array(z.string()).min(1, 'at least one title'),
})

/**
 * Candidates out of a completion: trimmed, deduplicated, length-enforced,
 * capped. Lenient item-by-item like the shot list — one overlong title is
 * dropped, not retried at full price — but an answer with nothing usable in
 * it throws, so the retry buys a genuinely fresh set.
 */
export function parseTitleOptions(text: string, max = 10): string[] {
  const envelope = parseJsonCompletion(text, TitlesEnvelopeSchema, 'title options')

  const seen = new Set<string>()
  const titles: string[] = []
  for (const raw of envelope.titles) {
    // "1. Title" or "\"Title\"" — list habits some models keep even in JSON.
    const title = raw
      .trim()
      .replace(/^\d+[.)]\s*/, '')
      .replace(/^"(.*)"$/, '$1')
      .trim()
    if (title.length === 0 || title.length > TITLE_MAX_CHARS) continue
    const key = title.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    titles.push(title)
    if (titles.length === max) break
  }

  if (titles.length === 0) {
    throw new ValidationError(
      "Every title in the model's answer was unusable — empty or over " +
        `${TITLE_MAX_CHARS} characters.`,
      { field: 'title options' },
    )
  }

  return titles
}

// ---------------------------------------------------------------------------
// Mock mode
// ---------------------------------------------------------------------------

/**
 * Mock titles, obviously mock (same rule as every other mock: output that
 * looks real gets pasted somewhere real). Deterministic — a pure function of
 * the working title — and varied enough to exercise the radio list.
 */
export function mockTitleOptions(
  workingTitle: string,
  count: number = TITLE_OPTION_COUNT,
): string[] {
  // Cut so the longest template stays inside the 100-character title limit.
  const stem = workingTitle.trim().slice(0, 48) || 'Untitled'
  const all = [
    `[mock] ${stem} — the whole story`,
    `[mock] How ${stem} actually happened`,
    `[mock] ${stem}: nine days from record high to nothing`,
    `[mock] The number that gave ${stem} away`,
    `[mock] What ${stem} cost everyone else`,
    `[mock] ${stem}, minute by minute`,
    `[mock] Why nobody stopped ${stem}`,
    `[mock] ${stem}: the warning signs were public`,
  ]
  return all.slice(0, count)
}
