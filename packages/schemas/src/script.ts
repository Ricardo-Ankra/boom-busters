import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ShortFormat } from './short-rules'
import { TimelineSlotSchema } from './timeline'
import { SlotCandidateSchema } from './visuals'
import { WordTimingSchema } from './voice'

/**
 * Provider IO and shared text utilities for the script stage (build spec
 * sections 7.2 and 11.3).
 *
 * The sentence helpers live here rather than in the runner because three
 * separate places have to agree on what "a sentence" is: the self-check pass
 * that emits a warning against one, `claim_refs.sentenceHash` that pins a
 * claim to one, and Script Studio's gutter that draws a marker beside one. If
 * those three split text differently, the gutter marks the wrong line and the
 * claim popover pins to nothing.
 */

// ---------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------

/** Sane bounds for a chapter's word target, applied by clamping. */
export const MIN_CHAPTER_WORDS = 120
export const MAX_CHAPTER_WORDS = 4000

/**
 * A script longer than any the app allowed before runtimes rose past 60
 * minutes (60 minutes at 200 words a minute, less pacing headroom, is 11,400
 * words) is planned in chapters of about `LONG_CHAPTER_WORDS`. A chapter is
 * drafted, self-checked and shot-planned in one step each, and a shot list
 * for a chapter much over a thousand words no longer fits one answer.
 */
export const LONG_SCRIPT_WORDS = 12_000
export const LONG_CHAPTER_WORDS = 1000

/** The most chapters an outline may hold: 180 minutes at 200 words a minute, less the 0.95 pacing headroom, is 34,200 words (180 x 200 x 0.95), about 43 chapters of 800 words; the cap leaves room above that. */
export const OUTLINE_MAX_CHAPTERS = 60

/**
 * The longest beat the outline parser keeps (decision 296). A beat is one to
 * three sentences of purpose; the facts are the claims the chapter owns. The
 * 1,300 to 1,800 character beats of the Stability script were fact lists,
 * and the drafter narrated every one of them, in two chapters each.
 */
export const OUTLINE_BEAT_MAX = 600

/**
 * The tension-contract fields (decision 216) are hints, like `targetWords`:
 * clamped and folded rather than validated, because rejecting a whole good
 * outline over one over-long sentence costs a full model call. An empty or
 * missing value simply means the drafting prompt omits that line.
 */
const tensionField = z
  .string()
  .transform((value) => {
    const trimmed = value.trim().slice(0, 500)
    return trimmed ? trimmed : undefined
  })
  .optional()
  .catch(undefined)

/**
 * The claim numbers a chapter narrates in full (decision 296): 1-based into
 * the claim list the outline prompt printed. A hint, like the tension
 * fields: a value that is not a list of numbers folds to absent, and a
 * number listed twice in one chapter is kept once. Ownership across chapters
 * is settled by the outline parser, which knows the claim count.
 */
const claimNumbers = z
  .array(z.number().int().positive())
  .transform((numbers) => [...new Set(numbers)])
  .optional()
  .catch(undefined)

/** Two to four named threads the film braids; at most six, or the list is folded. */
const storylines = z
  .array(z.string().trim().min(1).max(200))
  .min(1)
  .max(6)
  .optional()
  .catch(undefined)

export const OutlineChapterSchema = z.object({
  title: z.string().trim().min(3).max(200),
  /** What this chapter has to accomplish, fed to the drafting step. */
  beat: z.string().trim().min(20).max(2000),
  /** The open question this chapter plants and must NOT answer. */
  question: tensionField,
  /** What this chapter deliberately does not say — a later chapter's reveal. */
  withhold: tensionField,
  /** What is at risk, concretely, while this chapter runs. */
  stakes: tensionField,
  /** Which of the outline's `storylines` this chapter advances. */
  storyline: tensionField,
  /** The claims this chapter narrates in full; every claim has one home. */
  claims: claimNumbers,
  /** The fact an earlier chapter withheld that this chapter reveals, if any. */
  reveals: tensionField,
  /** Wording limits that shape the words and are never narrated as sentences. */
  constraints: tensionField,
  /**
   * An explaining film only (decision 555): what this chapter's step tells the
   * viewer about their own anchor scene, said to them in the chapter's return.
   */
  bringsHome: tensionField,
  /**
   * How long this chapter should run, clamped rather than validated.
   *
   * It was `min(200).max(4000)`, and rejecting on it was expensive and wrong.
   * `targetWords` is a *hint*: it goes into the drafting prompt and sizes that
   * chapter's token budget. Nothing downstream breaks if it is 150 — a short
   * closing chapter is a legitimate thing for a model to plan, and production
   * shows Opus doing exactly that. What the floor actually did was throw away
   * a whole good outline over one number and pay for the pass again; the run
   * mirror has three such retries in a row, each a full outline call, all
   * failing on `chapters.N.targetWords: Too small`.
   *
   * So the bounds still hold — a 40,000-word chapter would blow any sensible
   * budget — but they are enforced by clamping into range, which costs nothing
   * and loses nothing, instead of by rejecting the batch.
   */
  targetWords: z
    .number()
    .int()
    .transform((words) => Math.min(MAX_CHAPTER_WORDS, Math.max(MIN_CHAPTER_WORDS, words))),
})
export type OutlineChapter = z.infer<typeof OutlineChapterSchema>

/**
 * The film's close (decision 299), written as the final chapter's last
 * paragraphs: the central question answered in plain words as the channel's
 * reading, one echo of the opening's image or number, and the thread still
 * unresolved as the last line. A hint like the tension fields; a shape the
 * model got wrong folds to absent and the final chapter ends on its turn.
 */
const closeFields = z
  .object({ answer: tensionField, echo: tensionField, openThread: tensionField })
  .optional()
  .catch(undefined)

const openingLine = z
  .string()
  .transform((value) => value.trim().slice(0, 500))
  .pipe(z.string().min(1))

/**
 * The film's opening, planned apart from its chapters: the hook line, the
 * contradiction the first minute turns on, and up to three claim numbers the
 * opening may use. A hint like `close`; a shape the model got wrong folds to
 * absent and the opening is written without a plan. An explaining film also
 * plans `promise`, the one sentence saying who the film is about and what the
 * viewer will understand by its end (decision 555).
 */
const openingFields = z
  .object({
    hook: openingLine,
    contradiction: openingLine,
    promise: tensionField,
    claims: z.array(z.number().int().min(1)).max(3).default([]),
  })
  .optional()
  .catch(undefined)
export type OutlineOpening = NonNullable<z.infer<typeof openingFields>>

export const OutlineSchema = z.object({
  /** The one question the whole film answers, only in its final chapter. */
  centralQuestion: tensionField,
  storylines,
  close: closeFields,
  opening: openingFields,
  /**
   * An explaining film only (decision 555): the viewer's own everyday moment
   * the opening sets and every chapter returns to: where they are, who is in
   * front of them and what they conclude there.
   */
  anchorScene: tensionField,
  /**
   * An explaining film only (decision 555): the part of the title the claims
   * cannot answer, in one sentence; absent when they answer all of it. The
   * owner is told on the script's strip, and the film says it once.
   */
  unmetPromise: tensionField,
  chapters: z.array(OutlineChapterSchema).min(2).max(OUTLINE_MAX_CHAPTERS),
})
export type Outline = z.infer<typeof OutlineSchema>

// ---------------------------------------------------------------------------
// Self-check
// ---------------------------------------------------------------------------

export const WARNING_KINDS = [
  /** A factual sentence with no claim behind it. */
  'unsourced-claim',
  /** States as fact what a claim marked ALLEGED only accuses. */
  'missing-alleged',
  /** Names a living person in a way the sources do not support. */
  'unsupported-attribution',
  /** Repeats a six-word run an earlier chapter already narrated (decision 296). */
  'repeats-earlier',
  /** Labels a claim's evidence (one study, contested) beyond what the sources show. */
  'overstated-standing',
  /** A craft note: pacing, a flat opening, a chapter that does not turn. */
  'craft',
  /** A house-style note: banned phrasing, tone, formatting. */
  'style',
  /** The script runs well over or under its target length. */
  'off-target-length',
  /** How a chapter starts or hands off: mid-sentence, a trailing question, an announcement. */
  'seam',
] as const
export const WarningKindSchema = z.enum(WARNING_KINDS)
export type WarningKind = z.infer<typeof WarningKindSchema>

export const WARNING_SEVERITIES = ['blocking', 'advisory'] as const
export const WarningSeveritySchema = z.enum(WARNING_SEVERITIES)
export type WarningSeverity = z.infer<typeof WarningSeveritySchema>

export const GutterWarningSchema = z.object({
  kind: WarningKindSchema,
  /** Absent on warnings stored before severity existed; `severityOf` fills it from the kind. */
  severity: WarningSeveritySchema.optional(),
  /** The exact sentence, as it appears in the chapter. */
  sentence: z.string().trim().min(1).max(2000),
  /** Shown in the gutter popover. */
  message: z.string().trim().min(5).max(500),
})
export type GutterWarning = z.infer<typeof GutterWarningSchema>

/**
 * What each kind means for the gate when the warning carries no severity of its
 * own. overstated-standing defaults to blocking so an unresolved label never
 * relaxes the gate.
 */
export const WARNING_SEVERITY_DEFAULTS: Record<WarningKind, WarningSeverity> = {
  'unsourced-claim': 'blocking',
  'missing-alleged': 'blocking',
  'unsupported-attribution': 'blocking',
  'repeats-earlier': 'blocking',
  'overstated-standing': 'blocking',
  craft: 'advisory',
  style: 'advisory',
  'off-target-length': 'advisory',
  seam: 'advisory',
}

/** The stored severity, else the kind's default, else blocking for a kind the defaults lack. */
export function severityOf(warning: Pick<GutterWarning, 'kind' | 'severity'>): WarningSeverity {
  // A stored kind this build no longer lists still counts: the gate never drops a warning.
  return warning.severity ?? WARNING_SEVERITY_DEFAULTS[warning.kind] ?? 'blocking'
}

/** Blocking and advisory warning counts across a script's chapters. */
export function countBySeverity(chapters: readonly { warnings: readonly GutterWarning[] }[]): {
  blocking: number
  advisory: number
} {
  const counts = { blocking: 0, advisory: 0 }
  for (const chapter of chapters) {
    for (const warning of chapter.warnings) counts[severityOf(warning)] += 1
  }
  return counts
}

/**
 * A warning as the reviewer's answer carries it. The model never sets severity:
 * the key is stripped on parse, and the runner stamps severity itself.
 */
export const ModelWarningSchema = GutterWarningSchema.omit({ severity: true })
export type ModelWarning = z.infer<typeof ModelWarningSchema>

export const SelfCheckSchema = z.object({
  warnings: z.array(ModelWarningSchema).max(200),
})
export type SelfCheck = z.infer<typeof SelfCheckSchema>

// ---------------------------------------------------------------------------
// The craft check (decision 464)
// ---------------------------------------------------------------------------

/** The script editor reports at most this many findings on one chapter. */
export const CRAFT_FINDINGS_MAX = 8

export const CraftFindingSchema = z.object({
  /** The exact sentence, as it appears in the chapter. */
  sentence: z.string().trim().min(1).max(2000),
  problem: z.string().trim().min(5).max(300),
  fix: z.string().trim().min(5).max(300),
})
export type ScriptCraftFinding = z.infer<typeof CraftFindingSchema>

export const CraftCheckSchema = z.object({
  findings: z.array(CraftFindingSchema).max(CRAFT_FINDINGS_MAX),
})
export type CraftCheck = z.infer<typeof CraftCheckSchema>

/** The gutter's message limit, which `GutterWarningSchema` enforces. */
const GUTTER_MESSAGE_MAX = 500

/**
 * A finding as an advisory gutter warning. It carries no severity: the kind's
 * default (`advisory`) applies, so a craft finding never parks the gate.
 */
export function craftWarning(finding: ScriptCraftFinding): GutterWarning {
  const message = `${finding.problem} Instead: ${finding.fix}`
  return {
    kind: 'craft',
    sentence: finding.sentence,
    message:
      message.length > GUTTER_MESSAGE_MAX
        ? `${message.slice(0, GUTTER_MESSAGE_MAX - 1)}…`
        : message,
  }
}

// ---------------------------------------------------------------------------
// The seam check: one read of the whole script (design section 2.3)
// ---------------------------------------------------------------------------

export const SEAM_FINDING_KINDS = [
  'hand-off',
  'no-antecedent',
  'leak',
  'missing-reveal',
  'repeat-caveat',
  'contradiction',
] as const
export type SeamFindingKind = (typeof SEAM_FINDING_KINDS)[number]

/** The kinds that park the gate: a leak, a reveal that never comes, a contradiction. */
export const SEAM_BLOCKING_KINDS: readonly SeamFindingKind[] = [
  'leak',
  'missing-reveal',
  'contradiction',
]

/** The seam check keeps at most this many findings on one chapter. */
export const SEAM_FINDINGS_PER_CHAPTER_MAX = 6

export const SeamCheckFindingSchema = z.object({
  chapterIndex: z.number().int().min(0),
  kind: z.enum(SEAM_FINDING_KINDS),
  /** The exact sentence, as it appears in the chapter. */
  sentence: z.string().trim().min(1).max(2000),
  problem: z.string().trim().min(5).max(300),
  fix: z.string().trim().min(5).max(300),
})
export type SeamCheckFinding = z.infer<typeof SeamCheckFindingSchema>

export const SeamCheckSchema = z.object({
  findings: z.array(SeamCheckFindingSchema),
})
export type SeamCheck = z.infer<typeof SeamCheckSchema>

// ---------------------------------------------------------------------------
// Shorts candidates
// ---------------------------------------------------------------------------

/**
 * The Shorts marking's limits (decision 293): one source for the schema, the
 * prompt that states them and the repair that keeps an answer within them.
 */
export const SHORTS_HOOK_MAX = 1000
export const SHORTS_SENTENCE_MAX = 2000
export const SHORTS_CANDIDATES_MAX = 10

export const ShortsCandidateSchema = z.object({
  chapterIndex: z.number().int().min(0),
  /** The opening sentence of the segment, matched back to the chapter text. */
  startSentence: z.string().trim().min(1).max(SHORTS_SENTENCE_MAX),
  endSentence: z.string().trim().min(1).max(SHORTS_SENTENCE_MAX),
  /** Why this would stop a thumb. Shown beside the segment in the UI. */
  hookRationale: z.string().trim().min(10).max(SHORTS_HOOK_MAX),
})
export type ShortsCandidate = z.infer<typeof ShortsCandidateSchema>

export const ShortsCandidatesSchema = z.object({
  candidates: z.array(ShortsCandidateSchema).max(SHORTS_CANDIDATES_MAX),
})

// ---------------------------------------------------------------------------
// The teaser script (decision 225)
// ---------------------------------------------------------------------------

/**
 * The teaser's limits (decision 293): one source for the schema, the prompt
 * that states them and the repair that fits an answer to them.
 */
export const TEASER_TITLE_MIN = 3
export const TEASER_TITLE_MAX = 90
export const TEASER_PARAGRAPH_MIN = 10
export const TEASER_PARAGRAPH_MAX = 400
export const TEASER_PARAGRAPHS_MIN = 2
export const TEASER_PARAGRAPHS_MAX = 5

export const TeaserParagraphSchema = z.object({
  /** One spoken beat: a sentence or two, written to be read aloud. */
  text: z.string().trim().min(TEASER_PARAGRAPH_MIN).max(TEASER_PARAGRAPH_MAX),
  /**
   * The chapter whose visuals fit this beat. The assembly lifts a resolved
   * slot from that chapter's stretch of the master timeline.
   */
  chapterIndex: z.number().int().min(0),
})
export type TeaserParagraph = z.infer<typeof TeaserParagraphSchema>

/**
 * A purpose-written 25-40 second teaser: cold-open hook, escalation, a
 * cliffhanger question, never the answer. Its narration is synthesised
 * fresh; it is not a slice of the master.
 */
export const TeaserScriptSchema = z.object({
  /** Seeds the Short's title field; editable on the card like any other. */
  title: z.string().trim().min(TEASER_TITLE_MIN).max(TEASER_TITLE_MAX),
  paragraphs: z.array(TeaserParagraphSchema).min(TEASER_PARAGRAPHS_MIN).max(TEASER_PARAGRAPHS_MAX),
})
export type TeaserScript = z.infer<typeof TeaserScriptSchema>

/**
 * The teaser script as stored on the shorts row (decision 227): the script
 * plus the version it was written against, which anchors the synthesis
 * idempotency keys and the R2 audio keys. The teaser studio edits this and
 * the rebuild runner re-voices from it.
 */
export const TeaserScriptRecordSchema = TeaserScriptSchema.extend({
  scriptVersion: z.number().int().min(1),
})
export type TeaserScriptRecord = z.infer<typeof TeaserScriptRecordSchema>

/**
 * A beat text's identity (decision 230): the digest the TTS idempotency key
 * carries and the voice record stores. One definition, because "is this
 * beat's audio current?" and "would the vendor re-serve this beat free?"
 * must be the same question.
 */
export function teaserTextHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12)
}

/**
 * One voiced beat as stored on the shorts row (decision 230): the audio's
 * home plus the hash of the TEXT it spoke, so the studio can say — per beat
 * — whether an edit has outrun the voice. Voicing and cutting are separate
 * acts in the studio; this record is what sits between them.
 */
export const TeaserVoiceBeatSchema = z.object({
  /** sha256 hex prefix of the beat text, the same digest the TTS idempotency key carries. */
  textHash: z.string().regex(/^[0-9a-f]{12}$/),
  r2Key: z.string().min(1),
  durationMs: z.number().int().positive(),
  wordTimings: z.array(WordTimingSchema).nullable(),
})
export type TeaserVoiceBeat = z.infer<typeof TeaserVoiceBeatSchema>

export const TeaserVoiceRecordSchema = z.object({
  scriptVersion: z.number().int().min(1),
  beats: z.array(TeaserVoiceBeatSchema).min(1).max(5),
})
export type TeaserVoiceRecord = z.infer<typeof TeaserVoiceRecordSchema>

/**
 * The studio's explicit per-beat shot choices (decision 230). Full slot
 * SNAPSHOTS, not indexes into the master: a re-assembled master reorders its
 * slots freely, and a stored index would silently point a human's choice at
 * someone else's footage. Null at a position means "auto-pick", the same
 * lift-from-the-board default the teaser has always had.
 */
export const TeaserShotsRecordSchema = z.object({
  choices: z.array(TimelineSlotSchema.nullable()).max(5),
})
export type TeaserShotsRecord = z.infer<typeof TeaserShotsRecordSchema>

/**
 * One beat's in-flight or failed new-material request (decision 231). Written
 * by the server action the moment the human asks, cleared or replaced by the
 * teaser-shot-fetcher when it lands; the studio renders this verbatim, so a
 * runner that dies mid-fetch leaves words on screen, never a dead spinner.
 */
export const TeaserFetchStateSchema = z.union([
  z.object({
    state: z.literal('fetching'),
    what: z.enum(['stock', 'still', 'ingest']),
    /**
     * When the request was made (ISO). The action refuses a second request
     * for a beat still freshly fetching (decision 234), and this is what
     * "freshly" reads: a fetch older than its cooldown may be asked again,
     * so a runner that died without a trace cannot lock a beat forever.
     * Optional because records written before decision 234 lack it.
     */
    startedAt: z.string().optional(),
  }),
  z.object({
    state: z.literal('failed'),
    what: z.enum(['stock', 'still', 'ingest']),
    reason: z.string().min(1),
  }),
])
export type TeaserFetchState = z.infer<typeof TeaserFetchStateSchema>

/**
 * One beat's fetched-and-generated pool (decision 231): the same
 * `SlotCandidate` shape the visual board stores, because the same adapters
 * produced them. A stock re-search REPLACES the beat's stock candidates
 * (search results are free to re-earn); generated stills ACCUMULATE (each one
 * cost money and is never silently discarded).
 */
export const TeaserFetchBeatSchema = z.object({
  state: TeaserFetchStateSchema.nullable(),
  candidates: z.array(SlotCandidateSchema).max(40),
})
export type TeaserFetchBeat = z.infer<typeof TeaserFetchBeatSchema>

/**
 * The per-beat new-material record on the shorts row (decision 231),
 * positionally aligned with the stored script's beats; null at a position
 * means the beat never fetched anything. Kept apart from
 * `TeaserShotsRecordSchema` on purpose: choices are written by the human's
 * picks, this record by a runner, and separate columns cannot clobber each
 * other's writes.
 */
export const TeaserFetchesRecordSchema = z.object({
  beats: z.array(TeaserFetchBeatSchema.nullable()).max(5),
})
export type TeaserFetchesRecord = z.infer<typeof TeaserFetchesRecordSchema>

// ---------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------

/**
 * Split a chapter into sentences.
 *
 * Deliberately simple and deliberately shared. It breaks on `.`, `?` and `!`
 * followed by whitespace, and protects the abbreviations that otherwise split
 * a sentence in half mid-citation — "Corp." and "Inc." appear constantly in
 * this subject matter, and a warning pinned to half a sentence points the
 * gutter at the wrong line.
 */
const PROTECTED = /\b(?:Mr|Mrs|Ms|Dr|Prof|Inc|Corp|Ltd|Co|plc|St|No|vs|v|e\.g|i\.e|U\.S|U\.K)\.$/i

export function splitSentences(text: string): string[] {
  const sentences: string[] = []
  let current = ''

  for (const token of text.split(/(\s+)/)) {
    current += token
    const trimmed = current.trimEnd()

    if (/[.?!]["')\]]?$/.test(trimmed) && !PROTECTED.test(trimmed) && /\s$/.test(token)) {
      sentences.push(trimmed)
      current = ''
    }
  }

  const tail = current.trim()
  if (tail) sentences.push(tail)

  return sentences.filter((sentence) => sentence.length > 0)
}

// ---------------------------------------------------------------------------
// Paragraphs
// ---------------------------------------------------------------------------

/**
 * Split a chapter into paragraphs — the unit of narration (spec section 7).
 *
 * "Chapters split into paragraphs on blank lines of the approved `contentMd`,
 * before any TTS call; paragraph indexes are stable thereafter and are the unit
 * for takes, retakes, alignment merge and Shorts segment refs."
 *
 * That stability is the whole contract, and it is why this is one shared
 * function rather than a `split('\n\n')` at each call site. A take is addressed
 * by `(chapterId, paragraphIndex)`; if the runner and the review screen
 * disagreed by one about where paragraph 4 begins, the row you flagged and the
 * audio that got re-synthesised would be different paragraphs.
 *
 * Blank lines are the only separator, exactly as the spec says. A single
 * newline inside a paragraph is a soft wrap, and joining those back into one
 * line matters: narration read aloud must not pause where the markdown happened
 * to wrap.
 *
 * A block with no words in it — blank, or nothing but narration tags like a
 * lone `[long pause]` — is not a paragraph here. A paragraph is one TTS
 * request, and a request with no words to speak is a synthesis failure, not a
 * take; the silence *between* paragraphs is assembly's job, not the vendor's.
 * `replaceParagraph` skips the same blocks so the two never disagree about
 * which block paragraph 4 is.
 */
export function splitParagraphs(contentMd: string): string[] {
  return contentMd
    .split(PARAGRAPH_BREAK)
    .map((paragraph) => paragraph.replace(/\s*\r?\n\s*/g, ' ').trim())
    .filter((paragraph) => stripNarrationMarkup(paragraph) !== '')
}

// ---------------------------------------------------------------------------
// Narration markup
// ---------------------------------------------------------------------------

/**
 * Narration tags, written into the script itself.
 *
 * Eleven v3's direction channel is *inline*: anything in square brackets is
 * read as a stage direction rather than spoken — `[pause]`, `[whispers]`,
 * `[sighs]`, or free-form direction like `[grave, measured]`. The two lists
 * here are the curated buttons the script studio and the voice review offer;
 * they are not a whitelist, and anything bracketed is treated as markup.
 *
 * Tags are *intent* rather than guarantee — the model fits the delivery to
 * the sentence around it, and occasionally ignores one — which is why pauses
 * are three named strengths instead of a millisecond box that would promise
 * precision the vendor does not give.
 *
 * They live in `chapters.contentMd` because the delivery is a property of how
 * the line is written, and because a re-read has to be able to reproduce it.
 * That makes them the one thing in the script that is *not* words, so
 * everything downstream of narration — captions, alignment, Shorts segments,
 * metadata — must read the script through `stripNarrationMarkup`. A caption
 * that says "[long pause]" would be this decision's failure mode.
 */
export const PAUSE_TAGS = ['[short pause]', '[pause]', '[long pause]'] as const
export type PauseTag = (typeof PAUSE_TAGS)[number]

/**
 * The expression tags worth a button, chosen for a finance documentary's
 * register — this narrator sighs at an audit and pauses on a number; it does
 * not giggle. The full space is anything Eleven v3 will interpret, which is
 * any bracketed phrase; these are the ones reached for while listening to a
 * take rather than composing an essay about one.
 */
export const EXPRESSION_TAGS = [
  '[whispers]',
  '[sighs]',
  '[exhales]',
  '[curious]',
  '[excited]',
  '[laughs]',
] as const
export type ExpressionTag = (typeof EXPRESSION_TAGS)[number]

/**
 * Any bracketed run on one line, bounded so a genuine parenthetical use of
 * square brackets across lines cannot be swallowed. Matching everything
 * bracketed rather than a whitelist mirrors the vendor exactly: v3 treats any
 * such run as direction and never speaks it, so the words-only view must drop
 * exactly the same set.
 */
const NARRATION_TAG_MARKUP = /\[[^\][\r\n]{1,60}\]/g

/** Every narration tag in the text, as written, in order. */
export function narrationTags(text: string): string[] {
  return text.match(NARRATION_TAG_MARKUP) ?? []
}

/**
 * The words alone, for everything that is not the synthesiser.
 *
 * Collapses the whitespace a removed tag leaves behind, and tidies the space
 * before punctuation, so `there [pause] , and` does not become `there  , and`
 * in a caption.
 */
export function stripNarrationMarkup(text: string): string {
  return text
    .replace(NARRATION_TAG_MARKUP, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/[^\S\r\n]{2,}/g, ' ')
    .replace(/[^\S\r\n]+$/gm, '')
    .trim()
}

/** Blank lines, and nothing else — the separator `splitParagraphs` splits on. */
const PARAGRAPH_BREAK = /\r?\n\s*\r?\n/
/** The same rule, capturing, so a chapter can be put back together unchanged. */
const PARAGRAPH_BREAK_KEEPING_SEPARATORS = /(\r?\n\s*\r?\n)/

/**
 * Rewrite one paragraph of a chapter, leaving every other byte alone.
 *
 * The obvious implementation — `splitParagraphs`, replace, `join('\n\n')` — is
 * wrong, and quietly. `splitParagraphs` normalises: it folds soft wraps into
 * spaces and trims. Rejoining its output would rewrite the entire chapter to
 * that normal form, so a one-word fix to paragraph 4 would arrive in the edit
 * trail as a diff touching every line, and the human reviewing it could not see
 * what actually changed. So the raw blocks are kept and only one is swapped.
 *
 * **Returns `undefined` rather than the original when the index is out of
 * range**, because the caller is about to spend money narrating whatever comes
 * back, and "nothing changed" and "I could not find it" must not look alike.
 *
 * A replacement containing a blank line is refused for the same reason spec §7
 * calls paragraph indexes stable: it would split one paragraph into two, shift
 * every index after it in the chapter, and orphan the takes addressed by them.
 * Splitting a paragraph is a script edit, not a re-read. A replacement with no
 * words — nothing, or nothing but tags — is refused for the mirror reason: it
 * would make the paragraph vanish from `splitParagraphs` and shift every later
 * index the other way.
 */
export function replaceParagraph(
  contentMd: string,
  index: number,
  replacement: string,
): string | undefined {
  if (index < 0 || !Number.isInteger(index)) return undefined
  if (stripNarrationMarkup(replacement) === '') return undefined
  if (PARAGRAPH_BREAK.test(replacement)) return undefined

  const parts = contentMd.split(PARAGRAPH_BREAK_KEEPING_SEPARATORS)
  let seen = -1

  // Even positions hold blocks, odd positions the separators between them.
  // Word-less blocks are skipped exactly as `splitParagraphs` skips them, so
  // `index` names the same paragraph in both.
  for (let i = 0; i < parts.length; i += 2) {
    const block = parts[i] ?? ''
    if (stripNarrationMarkup(block) === '') continue

    seen += 1
    if (seen !== index) continue

    // Keep the block's own surrounding whitespace: in markdown it may be
    // meaningful indentation, and it is never what the edit was about.
    const [, lead = '', , trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(block) ?? []
    parts[i] = `${lead}${replacement.trim()}${trail}`
    return parts.join('')
  }

  return undefined
}

/**
 * The stable identity of a sentence, for `claim_refs.sentenceHash`.
 *
 * Normalised before hashing — collapsed whitespace, lowercased, punctuation
 * stripped — so that a human fixing a typo or reflowing a paragraph does not
 * orphan every claim reference in the chapter. Only a real rewording should
 * break the link, because a real rewording is exactly when the claim behind
 * the sentence should be re-checked.
 */
export function sentenceHash(sentence: string): string {
  return createHash('sha256').update(normaliseForMatch(sentence)).digest('hex').slice(0, 32)
}

/**
 * The matching normal form `sentenceHash` hashes and Shorts-segment
 * resolution searches with: markup stripped, lowercased, quotes folded,
 * punctuation dropped, whitespace collapsed. One normal form, because both
 * features answer the same question — "is this the same sentence?" — and
 * must keep answering it identically.
 */
function normaliseForMatch(text: string): string {
  return stripNarrationMarkup(text)
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------------------------------
// Shorts segments
// ---------------------------------------------------------------------------

/** chapterId + paragraph range — the `shorts.segmentRef` shape (spec §5). */
export interface SegmentRef {
  chapterId: string
  fromParagraph: number
  toParagraph: number
}

/**
 * Resolve a Shorts candidate's sentence anchors to the paragraph range the
 * pipeline actually addresses (spec §7: paragraphs are "the unit for takes,
 * retakes, alignment merge and Shorts segment refs").
 *
 * The candidate was written by a model reading the chapter, so anchors are
 * matched in the normal form above — a straight quote, a fixed typo or a
 * narration tag between candidate-marking and assembly must not orphan the
 * segment. `null` means "could not place it": the caller skips the candidate
 * and says so, because guessing a paragraph range would put someone else's
 * words in a Short.
 *
 * `isFixed` recognises the format's fixed lines. A Short is never cut from
 * those, and under tension the intro line sits mid chapter 0, so a segment
 * ends before the first fixed paragraph after its start, and one that would
 * start on a fixed paragraph is not placed.
 */
export function resolveCandidateSegment(
  candidate: Pick<ShortsCandidate, 'chapterIndex' | 'startSentence' | 'endSentence'>,
  chapters: readonly { id: string; contentMd: string }[],
  isFixed: (paragraph: string) => boolean = () => false,
): SegmentRef | null {
  const chapter = chapters[candidate.chapterIndex]
  if (!chapter) return null

  const raw = splitParagraphs(chapter.contentMd)
  const paragraphs = raw.map(normaliseForMatch)
  const start = normaliseForMatch(candidate.startSentence)
  const end = normaliseForMatch(candidate.endSentence)
  if (start === '' || end === '') return null

  const fromParagraph = paragraphs.findIndex((paragraph) => paragraph.includes(start))
  if (fromParagraph === -1) return null
  if (isFixed(raw[fromParagraph] ?? '')) return null

  // The end anchor only counts from the start's paragraph onward — a segment
  // cannot run backwards, so an earlier match is a different sentence.
  const relative = paragraphs.slice(fromParagraph).findIndex((paragraph) => paragraph.includes(end))
  if (relative === -1) return null

  let toParagraph = fromParagraph + relative
  for (let at = fromParagraph + 1; at <= toParagraph; at += 1) {
    if (isFixed(raw[at] ?? '')) {
      toParagraph = at - 1
      break
    }
  }
  return { chapterId: chapter.id, fromParagraph, toParagraph }
}

/**
 * The default words per minute of narration. Not the rate: the rate is the
 * project's format (`ChannelFormat.wordsPerMinute`), which every reader passes.
 */
export const NARRATION_WPM = 150

export function countWords(text: string): number {
  // Markup is not words. A paragraph with three pause tags in it is not eleven
  // words longer, and every runtime estimate and chapter-length warning in the
  // app is built on this number.
  const words = stripNarrationMarkup(text)
  return words === '' ? 0 : words.split(/\s+/).length
}

/**
 * The opening's word budget at a speaking rate: the hook is half a minute
 * (N words), the whole opening one minute (2N).
 */
export function openingBudget(wordsPerMinute?: number): {
  hookWords: number
  openingWords: number
} {
  const hookWords = Math.round((wordsPerMinute ?? NARRATION_WPM) / 2)
  return { hookWords, openingWords: hookWords * 2 }
}

/** A question ends a sentence when its spoken text ends in a question mark. */
export function endsOnQuestion(sentence: string): boolean {
  return stripNarrationMarkup(sentence).trim().endsWith('?')
}

/**
 * The words the model is asked to write for a script: the voice's pace over the
 * target runtime, less a little for pacing beats, less the fixed opening and
 * closing lines the owner wrote (they are part of the runtime, not the model's
 * to write). One calculation for the outline prompt and the length checks.
 */
export function scriptTargetWords(
  targetRuntimeMin: number,
  format: { wordsPerMinute?: number; introLine?: string; outroLine?: string },
): number {
  const fixedWords = countWords(format.introLine ?? '') + countWords(format.outroLine ?? '')
  return Math.max(
    0,
    Math.round(targetRuntimeMin * (format.wordsPerMinute ?? 150) * 0.95) - fixedWords,
  )
}

/** The words the final chapter gets on top of its own beat for the close: answer, echo and open thread. */
export const CLOSE_WORDS = 110

/**
 * A chapter's word target: the outline's own, and on the last chapter the close
 * allowance besides, so the ending is not squeezed into one chapter's share.
 */
export function chapterTargetWords(
  outline: { chapters: readonly { targetWords: number }[] },
  index: number,
  /**
   * The format's opening. When its fixed line closes the opening chapter
   * (decision 520), chapter 0 is the opening alone: its target is capped at
   * the opening's words, whatever an older outline planned for it.
   */
  opening?: OpeningShape,
): number {
  const target = outline.chapters[index]?.targetWords ?? 0
  if (index === 0 && fixedLineClosesOpening(opening) && outline.chapters.length > 1) {
    return Math.min(target, openingBudget(opening?.wordsPerMinute).openingWords)
  }
  return index === outline.chapters.length - 1 ? target + CLOSE_WORDS : target
}

/** What decides the opening chapter's shape: the format's intent, rate and whether it has a fixed opening line. */
export interface OpeningShape {
  intent?: 'tension' | 'calm'
  wordsPerMinute?: number
  hasIntroLine?: boolean
  /**
   * The film builds an explanation (a science channel's tension format,
   * decision 555): a chapter may ask one question aloud at its turn, and the
   * narration never says "the record".
   */
  explains?: boolean
}

/**
 * Whether a film builds an explanation rather than a plot: a tension format
 * (an absent intent is tension) on a channel whose research profile is science.
 * One definition for the prompts, the lint and the runners.
 */
export function filmExplains(
  intent: 'tension' | 'calm' | undefined,
  bible: { researchProfile?: string } | undefined,
): boolean {
  return intent !== 'calm' && bible?.researchProfile === 'science'
}

/**
 * The format a film's point Shorts are written in: a film that explains gets
 * study Shorts, every other film story Shorts.
 */
export function filmShortFormat(
  intent: 'tension' | 'calm' | undefined,
  bible: { researchProfile?: string } | undefined,
): ShortFormat {
  return filmExplains(intent, bible) ? 'study' : 'story'
}

/**
 * Whether a film is a documentary in the channel's sense (decision 582): it
 * tells a plot, so it neither calms nor explains. Its writing, shot plan and
 * graphics carry rules the other two do not.
 */
export function filmIsDocumentary(
  intent: 'tension' | 'calm' | undefined,
  bible: { researchProfile?: string } | undefined,
): boolean {
  return intent !== 'calm' && !filmExplains(intent, bible)
}

/**
 * The opening shape the code checks read, from the format and the bible the
 * film runs under. One builder, so every lint call judges a film that explains
 * as one (decision 555).
 */
export function openingShapeOf(
  format: { intent?: 'tension' | 'calm'; wordsPerMinute?: number; introLine: string },
  bible: { researchProfile?: string } | undefined,
): OpeningShape {
  return {
    intent: format.intent,
    wordsPerMinute: format.wordsPerMinute,
    hasIntroLine: format.introLine.trim() !== '',
    explains: filmExplains(format.intent, bible),
  }
}

/**
 * An outline without the viewer plan (decision 555): the anchor scene, the
 * unanswered part of the title, the opening's promise and each chapter's
 * return. For a film that does not explain, whose prompts never ask for them:
 * a model that fills them anyway must not reach the strip or a later prompt.
 */
export function withoutViewerPlan<
  T extends {
    anchorScene?: string
    unmetPromise?: string
    opening?: { promise?: string }
    chapters: readonly { bringsHome?: string }[]
  },
>(outline: T): T {
  const { anchorScene: _scene, unmetPromise: _unmet, ...rest } = outline
  const opening = outline.opening
  const { promise: _promise, ...openingRest } = opening ?? {}
  return {
    ...rest,
    ...(opening ? { opening: openingRest } : {}),
    chapters: outline.chapters.map(({ bringsHome: _home, ...chapter }) => chapter),
  } as unknown as T
}

/**
 * Under tension (an absent intent is tension), a format's fixed opening line is
 * spoken straight after the opening's question and closes the opening chapter
 * (decisions 502 and 520): nothing is spoken after it in that chapter.
 */
export function fixedLineClosesOpening(opening: OpeningShape | undefined): boolean {
  return opening !== undefined && opening.intent !== 'calm' && opening.hasIntroLine === true
}

export function estimateRuntimeSec(text: string, wordsPerMinute = NARRATION_WPM): number {
  return Math.round((countWords(text) / wordsPerMinute) * 60)
}
