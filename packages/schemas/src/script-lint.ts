import { paragraphAsks } from './fixed-lines'
import { readability, spokenWords } from './readability'
import { readingTarget } from './reading-levels'
import type { ReadingLevel } from './reading-levels'
import {
  chapterTargetWords,
  countWords,
  endsOnQuestion,
  fixedLineClosesOpening,
  narrationTags,
  openingBudget,
  sentenceHash,
  splitSentences,
  stripNarrationMarkup,
} from './script'
import type { GutterWarning, OpeningShape } from './script'

/**
 * The deterministic style and length checks (decision 458).
 *
 * The house style is a prompt, and a prompt is a request, not a guarantee. This
 * pass reads the finished chapters for the rules a program can check for free:
 * rhetorical questions, the banned vocabulary, metronomic sentences, tag
 * discipline, digits, and length against the outline. It runs in the script's
 * self-check beside the model's warnings, in mock mode too, and every warning
 * is advisory (the kind's default severity, so none is written here): a human
 * decides whether a banned word was the right word.
 *
 * Each warning is anchored to a sentence `splitSentences` returns for its
 * chapter, so Script Studio can place it in the gutter. The one exception is a
 * tag standing alone as a paragraph, which has no sentence of its own and is
 * anchored to the paragraph as written.
 */

/** The words and phrases the house style forbids, in the order the prompt prints them. */
export const BANNED_WORDS: readonly string[] = [
  'delve',
  'leverage',
  'robust',
  'comprehensive',
  'streamline',
  'foster',
  'facilitate',
  'pivotal',
  'nuanced',
  'multifaceted',
  'tapestry',
  'testament',
  'intricate',
  'landscape',
  'showcase',
  'underscore',
  'crucial',
  'vibrant',
  'furthermore',
  'moreover',
  'notably',
  'it is important to note',
  'in conclusion',
  'at the end of the day',
  'little did they know',
]

/** One narration tag per this many words, rounded up. */
export const TAG_WORDS = 120
/** A chapter under this share of its outline target is short. */
export const CHAPTER_LENGTH_FLOOR = 0.75
/** A chapter over this share of its outline target is long. */
export const CHAPTER_LENGTH_CEILING = 1.35
/** A whole script under this share of its target is short. */
export const SCRIPT_LENGTH_FLOOR = 0.85
/** A whole script over this share of its target is long. */
export const SCRIPT_LENGTH_CEILING = 1.25

/** Sentences longer than this count towards a run of same-length sentences. */
const RUN_MIN_WORDS = 8
/** The most the longest and shortest of a run may differ by. */
const RUN_SPREAD = 2

export interface LintWarning {
  chapterIndex: number
  warning: GutterWarning
}

interface LintChapter {
  index: number
  contentMd: string
}

type Found = GutterWarning[]

const style = (sentence: string, message: string): GutterWarning => ({
  kind: 'style',
  sentence,
  message,
})

const offTarget = (sentence: string, message: string): GutterWarning => ({
  kind: 'off-target-length',
  sentence,
  message,
})

const percent = (words: number, target: number): number => Math.round((words / target) * 100)

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const BANNED_PATTERNS = BANNED_WORDS.map((word) => ({
  word,
  pattern: new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i'),
}))

/** A digit run of three or more, or a comma-grouped number: the figures a narrator must spell out. */
const DIGITS = /\d{1,3}(?:,\d{3})+|\d{3,}/g

function isYear(match: string): boolean {
  return /^\d{4}$/.test(match) && Number(match) >= 1000 && Number(match) <= 2099
}

/** The message on the first sentence an opening chapter speaks after its question. */
export const OPENING_RUNS_ON =
  "The opening chapter goes on after its question. The channel's fixed opening line is spoken straight after the question and closes the chapter, so end the chapter on the question: cut this sentence and every one after it, and let the next chapter start the story."

/**
 * Under tension, a format's fixed opening line is spoken after the opening's
 * question (the first paragraph of chapter 0 that ends on one) and closes the
 * chapter, so nothing is spoken after that paragraph. Read on the spoken text,
 * fixed lines dropped; anchored to the first spoken sentence after it, as the
 * chapter's own split returns it (a tag closing the question's paragraph joins
 * that sentence there), matched by its hash as the gutter matches.
 */
function openingRunsOn(contentMd: string, sentences: readonly string[]): Found {
  const paragraphs = contentMd.split(/\n{2,}/)
  const anchor = paragraphs.findIndex((paragraph) => paragraphAsks(paragraph))
  if (anchor < 0) return []
  const after = splitSentences(paragraphs.slice(anchor + 1).join('\n\n')).filter(
    (sentence) => stripNarrationMarkup(sentence).trim() !== '',
  )
  const first = after[0]
  if (first === undefined) return []
  // The tail's sentences are the chapter's last ones, give or take a tag that joined across the break.
  const from = Math.max(0, sentences.length - after.length - 1)
  const hash = sentenceHash(first)
  const own = sentences.slice(from).find((sentence) => sentenceHash(sentence) === hash)
  return [style(own ?? first, OPENING_RUNS_ON)]
}

/**
 * Every question is flagged, but under tension the opening's one question passes:
 * the first one in chapter 0 whose sentence ends within the opening's words.
 * With `turnQuestion` (a later chapter of an explaining film, decision 555) the
 * chapter's first question passes too, unless it is the chapter's last
 * sentence: a chapter still hands off on a statement.
 */
function rhetoricalQuestions(
  sentences: readonly string[],
  openingWords?: number,
  turnQuestion = false,
): Found {
  let allowed = openingWords !== undefined
  let turn = turnQuestion
  const spokenLast = sentences.findLastIndex((s) => stripNarrationMarkup(s).trim() !== '')
  const found: Found = []
  sentences.forEach((sentence, i) => {
    if (!endsOnQuestion(sentence)) return
    if (allowed && countWords(sentences.slice(0, i + 1).join(' ')) <= openingWords!) {
      allowed = false
      return
    }
    if (turn && i !== spokenLast) {
      turn = false
      return
    }
    found.push(style(sentence, 'A rhetorical question. The house style bans them: say the thing.'))
  })
  return found
}

/** The message on a sentence of an explaining film that says "the record". */
export const RECORD_WORD =
  '"The record" is the app\'s word, not the viewer\'s. Say the research or the studies, or that nobody has tested it.'

/**
 * "The record" in the app's sense only, by the three shapes it takes: the
 * record as the subject of what is known ("the record doesn't say why"), a
 * thing found in it ("no study in the record") and studies "on record".
 * Ordinary speech passes: "for the record", "off the record", "the hottest
 * summer on record", "holds the record", "put the record on".
 */
const RECORD_SAYS =
  /\b(?:the|this) (?:(?:published|scientific|research|written) )?records?\s+(?:(?:does|do)(?:n['’]t| not)?|shows?|says?|tells?|has|have|holds?|stops|ends|runs out|offers|gives?|leaves?|lacks?|contains?|can(?:['’]t|not)?|never|only|is (?:silent|thin|clear|unclear|mixed|incomplete|limited))\b/i
const RECORD_HOLDS =
  /\b(?:in|from|across) (?:the|this) (?:(?:published|scientific|research|written) )?record\b(?! books?\b)/i
const RECORD_STUDIES =
  /\b(?:stud(?:y|ies)|research|papers?|findings?|experiments?|evidence) (?:on|in) (?:the |this )?record\b/i
const RECORD = {
  test: (text: string) => [RECORD_SAYS, RECORD_HOLDS, RECORD_STUDIES].some((r) => r.test(text)),
}

/**
 * An explaining film speaks to a viewer who has never seen the claim list, so
 * "the record doesn't say why" tells them nothing (decision 555).
 */
function recordWords(sentences: readonly string[]): Found {
  return sentences
    .filter((sentence) => RECORD.test(stripNarrationMarkup(sentence)))
    .map((sentence) => style(sentence, RECORD_WORD))
}

function bannedWords(sentences: readonly string[]): Found {
  const found: Found = []
  for (const sentence of sentences) {
    const spoken = stripNarrationMarkup(sentence)
    const hit = BANNED_PATTERNS.find(({ pattern }) => pattern.test(spoken))
    if (hit) found.push(style(sentence, `Banned word: "${hit.word}".`))
  }
  return found
}

/**
 * An answer framed as the channel's opinion ("On this channel's reading of the
 * record, ..."). The close states what the record shows and hedges only the
 * claim that needs it; the framing was the prompt's own words read aloud.
 */
const FRAMED_ANSWER = /\bthis channel['’]s (?:reading|view)\b|\bin our (?:view|reading)\b/i

function framedAnswers(sentences: readonly string[]): Found {
  return sentences
    .filter((sentence) => FRAMED_ANSWER.test(stripNarrationMarkup(sentence)))
    .map((sentence) =>
      style(
        sentence,
        "The answer is framed as the channel's view. Say what the record shows and hedge only the claim that needs it.",
      ),
    )
}

/** The message on a sentence whose spoken source names nobody. */
export const NAMELESS_SOURCE =
  'The source named here is nobody. State the fact plainly, or name who reported it.'

/**
 * A spoken source that names nobody: "according to news reports", "media
 * reports put it at", "sources say". The Mistral film said it 13 times over
 * facts nobody disputes. A named outlet passes, and so does "reports" used of
 * a company's own accounts ("annual reports show").
 */
const NAMELESS =
  /\baccording to (?:(?:several|multiple|various|some|recent|press|news|media) )*(?:reports?|sources|coverage)\b(?! (?:by|from|in)\b)|\b(?:news|media|press) reports? (?:puts?|says?|said|suggest(?:s|ed)?|claim(?:s|ed)?|had|have|describe[sd]?)\b|(?:^|[^\p{L}] ?)(?:sources|reports) (?:say|said|suggest(?:ed)?)\b/iu

function namelessSources(sentences: readonly string[]): Found {
  return sentences
    .filter((sentence) => NAMELESS.test(stripNarrationMarkup(sentence)))
    .map((sentence) => style(sentence, NAMELESS_SOURCE))
}

/** One spoken "according to" for every this many words of a chapter, rounded up. */
export const ATTRIBUTION_WORDS = 200

/**
 * Too many spoken sources in one chapter, pinned to the first past the budget.
 * Neither check reads a calm or an explaining film: who ran a study is part of
 * the finding, and those writers are given another rule.
 */
function attributionBudget(contentMd: string, sentences: readonly string[]): Found {
  const limit = Math.ceil(countWords(contentMd) / ATTRIBUTION_WORDS)
  const attributed = sentences.filter((sentence) =>
    /\baccording to\b/i.test(stripNarrationMarkup(sentence)),
  )
  if (attributed.length <= limit) return []
  return [
    style(
      attributed[limit]!,
      `"According to" ${attributed.length} times in this chapter. Keep it for accusations, opinions, estimates and what a company says about itself; state the rest plainly.`,
    ),
  ]
}

function sentenceRuns(sentences: readonly string[]): Found {
  const found: Found = []
  const counts = sentences.map(countWords)
  for (let i = 2; i < sentences.length; i++) {
    const run = [counts[i - 2]!, counts[i - 1]!, counts[i]!]
    if (run.every((n) => n > RUN_MIN_WORDS) && Math.max(...run) - Math.min(...run) <= RUN_SPREAD) {
      found.push(
        style(
          sentences[i]!,
          `Three sentences of ${run[0]}, ${run[1]} and ${run[2]} words in a row. Vary the length.`,
        ),
      )
    }
  }
  return found
}

/**
 * The format's reading level, measured (decision 498): every sentence over the
 * level's cap, and the chapter's score when it reads harder than the band,
 * pinned to its longest sentence. Nothing without a level.
 */
function readingLevelWarnings(
  contentMd: string,
  sentences: readonly string[],
  level: ReadingLevel | undefined,
): Found {
  const target = readingTarget(level)
  if (!target) return []
  const found: Found = []
  for (const sentence of sentences) {
    const words = spokenWords(sentence)
    if (words > target.sentenceCap) {
      found.push(
        style(
          sentence,
          `${words} words. Over the ${target.sentenceCap}-word limit for ${target.grade} reading: split it, one idea to a sentence.`,
        ),
      )
    }
  }
  const { ease, grade } = readability(contentMd)
  if (ease < target.easeMin) {
    const longest = [...sentences].sort((a, b) => spokenWords(b) - spokenWords(a))[0]!
    found.push(
      style(
        longest,
        `This chapter reads at Flesch ${ease} (about grade ${grade}), against ${target.easeMin} to ${target.easeMax} for ${target.grade}. Shorter sentences and everyday words lift it.`,
      ),
    )
  }
  found.push(...clippedChapter(sentences, target))
  return found
}

/** A chapter needs this many sentences before its average says anything. */
const CLIPPED_MIN_SENTENCES = 8
/** How far under the level's average a chapter may fall before it reads as a list. */
const CLIPPED_MARGIN = 2
/** A sentence this short or shorter starts a clipped run. */
const CLIPPED_RUN_WORDS = 8

/**
 * A chapter clipped into a list of facts (decision 557): its sentences average
 * well under the level's band, the way the first-impressions draft ran at 8.7
 * words against 12 to 15. Pinned to the first run of three short sentences,
 * where joining a fact to its reason helps most, else to the first sentence.
 */
function clippedChapter(
  sentences: readonly string[],
  target: NonNullable<ReturnType<typeof readingTarget>>,
): Found {
  const counts = sentences.map(spokenWords)
  if (counts.length < CLIPPED_MIN_SENTENCES) return []
  const [low, high] = target.averageWords
  const average = counts.reduce((sum, n) => sum + n, 0) / counts.length
  if (average >= low - CLIPPED_MARGIN) return []
  const runStart = counts.findIndex(
    (_, i) => i + 2 < counts.length && counts.slice(i, i + 3).every((n) => n <= CLIPPED_RUN_WORDS),
  )
  return [
    style(
      sentences[runStart === -1 ? 0 : runStart]!,
      `This chapter averages ${Math.round(average * 10) / 10} words a sentence, against ${low} to ${high} for ${target.grade}: it reads as a list of facts. Join each fact to its reason or its result with because, so or but, and keep short sentences for the turn.`,
    ),
  ]
}

/** Paragraphs as the narrator would see them, tag-only ones included. */
function tagOnlyParagraphs(contentMd: string): Found {
  return contentMd
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.replace(/\s*\r?\n\s*/g, ' ').trim())
    .filter((paragraph) => paragraph !== '' && stripNarrationMarkup(paragraph) === '')
    .map((paragraph) =>
      style(
        paragraph,
        'A tag as its own paragraph. A paragraph is one voice take and must contain spoken words.',
      ),
    )
}

/** The sentence carrying the nth (1-based) tag of the chapter that matches, or null. */
function sentenceOfNthTag(
  sentences: readonly string[],
  nth: number,
  matches: (tag: string) => boolean,
): string | null {
  let seen = 0
  for (const sentence of sentences) {
    seen += narrationTags(sentence).filter(matches).length
    if (seen >= nth) return sentence
  }
  return null
}

function tagBudget(contentMd: string, sentences: readonly string[]): Found {
  const words = countWords(contentMd)
  // A tag-only chapter has no words to budget against; the paragraph rule speaks for it.
  if (words === 0) return []
  const tags = narrationTags(contentMd).length
  const limit = Math.ceil(words / TAG_WORDS)
  if (tags <= limit) return []
  const sentence = sentenceOfNthTag(sentences, limit + 1, () => true)
  if (sentence === null) return []
  return [
    style(
      sentence,
      `${tags} narration tags in ${words} words. At most one every ${TAG_WORDS} words.`,
    ),
  ]
}

function longPauses(sentences: readonly string[]): Found {
  const isLongPause = (tag: string) => tag.toLowerCase() === '[long pause]'
  const total = sentences.reduce((n, s) => n + narrationTags(s).filter(isLongPause).length, 0)
  if (total < 2) return []
  const sentence = sentenceOfNthTag(sentences, 2, isLongPause)
  if (sentence === null) return []
  return [style(sentence, '[long pause] more than once in a chapter. Keep one.')]
}

function digits(sentences: readonly string[]): Found {
  const found: Found = []
  for (const sentence of sentences) {
    const spoken = stripNarrationMarkup(sentence)
    const match = [...spoken.matchAll(DIGITS)].map((m) => m[0]).find((m) => !isYear(m))
    if (match !== undefined) found.push(style(sentence, `Spell it out: "${match}".`))
  }
  return found
}

function chapterLength(words: number, target: number | undefined, lastSentence: string): Found {
  if (target === undefined || target <= 0 || words === 0) return []
  if (words >= CHAPTER_LENGTH_FLOOR * target && words <= CHAPTER_LENGTH_CEILING * target) return []
  return [
    offTarget(
      lastSentence,
      `${words} words against a target of ${target} (${percent(words, target)}%).`,
    ),
  ]
}

function scriptLength(totalWords: number, targetWords: number, lastSentence: string): Found {
  if (
    targetWords <= 0 ||
    (totalWords >= SCRIPT_LENGTH_FLOOR * targetWords &&
      totalWords <= SCRIPT_LENGTH_CEILING * targetWords)
  )
    return []
  return [
    offTarget(
      lastSentence,
      `The script is ${totalWords} words against a target of ${targetWords} (${percent(totalWords, targetWords)}%).`,
    ),
  ]
}

/**
 * Lint a drafted script. `outline` supplies each chapter's word target by index
 * (a chapter past its end is not length-checked) and `targetWords` the whole
 * script's. A chapter with no sentence gets no warning of any kind.
 */
export function scriptLint(
  chapters: readonly LintChapter[],
  outline: { chapters: readonly { targetWords: number }[] },
  targetWords: number,
  /** The format's reading level; absent or "off" checks none (decision 498). */
  readingLevel?: ReadingLevel,
  /**
   * Under tension (the default) the opening's one closing question is allowed;
   * with a fixed opening line, nothing is spoken after it in chapter 0. With
   * `explains`, a later chapter may ask one question at its turn and no
   * sentence says "the record" (decision 555).
   */
  opening?: OpeningShape,
): LintWarning[] {
  const found: LintWarning[] = []
  const push = (chapterIndex: number, warnings: Found) => {
    for (const warning of warnings) found.push({ chapterIndex, warning })
  }

  for (const chapter of chapters) {
    const sentences = splitSentences(chapter.contentMd)
    if (sentences.length === 0) continue
    const words = countWords(chapter.contentMd)

    const questionAllowance =
      chapter.index === 0 && opening?.intent !== 'calm'
        ? openingBudget(opening?.wordsPerMinute).openingWords
        : undefined
    const explains = opening?.explains === true && opening.intent !== 'calm'
    push(
      chapter.index,
      rhetoricalQuestions(sentences, questionAllowance, explains && chapter.index > 0),
    )
    if (explains) push(chapter.index, recordWords(sentences))
    // Only a documentary's writer is told how to attribute (decision 582).
    if (!explains && opening?.intent !== 'calm') {
      push(chapter.index, namelessSources(sentences))
      push(chapter.index, attributionBudget(chapter.contentMd, sentences))
    }
    if (chapter.index === 0 && fixedLineClosesOpening(opening)) {
      push(chapter.index, openingRunsOn(chapter.contentMd, sentences))
    }
    push(chapter.index, bannedWords(sentences))
    push(chapter.index, framedAnswers(sentences))
    push(chapter.index, sentenceRuns(sentences))
    push(chapter.index, tagOnlyParagraphs(chapter.contentMd))
    push(chapter.index, tagBudget(chapter.contentMd, sentences))
    push(chapter.index, longPauses(sentences))
    push(chapter.index, digits(sentences))
    push(chapter.index, readingLevelWarnings(chapter.contentMd, sentences, readingLevel))
    push(
      chapter.index,
      chapterLength(
        words,
        chapter.index < outline.chapters.length
          ? chapterTargetWords(outline, chapter.index, opening)
          : undefined,
        sentences.at(-1)!,
      ),
    )
  }

  const last = chapters.at(-1)
  const lastSentence = last ? splitSentences(last.contentMd).at(-1) : undefined
  if (last && lastSentence !== undefined) {
    const total = chapters.reduce((n, chapter) => n + countWords(chapter.contentMd), 0)
    push(last.index, scriptLength(total, targetWords, lastSentence))
  }

  return found
}
