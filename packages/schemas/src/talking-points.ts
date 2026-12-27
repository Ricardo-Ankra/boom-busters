import { z } from 'zod'
import { UlidSchema } from './ids'
import {
  CropFocusSchema,
  PointShotMotionSchema,
  SHORT_PHASES,
  ShortFormatSchema,
  ShortPhaseSchema,
  ShortTypeSchema,
  shortRulesFor,
} from './short-rules'
import type { ShortFormat } from './short-rules'
import { countWords } from './script'
import { SHORT_PICTURES } from './settings'
import type { ShortPictures } from './settings'
import { TimelineSlotSchema } from './timeline'
import { GraphicBriefSchema, SlotCandidateSchema } from './visuals'
import { VOICE_SPEEDS } from './formats'
import { WordTimingSchema } from './voice'

/**
 * Talking points and the per-point records a playbook Short keeps (spec
 * sections 2, 3.2 and 4). A point is a question the approved script already
 * answers; its Short pays that answer off and bridges to chapters the long
 * form actually contains.
 */

const talkingPointFields = {
  type: ShortTypeSchema,
  title: z.string().min(3).max(90),
  question: z.string().min(10).max(300),
  payoff: z.string().min(10).max(400),
  bridge: z.string().min(10).max(400),
  bridgeChapters: z.array(z.number().int().min(0)).min(1),
  sourceChapters: z.array(z.number().int().min(0)).min(1),
  hook: z.string().min(5).max(300),
  /** The name of the Short hook formula the hook draft follows; empty when none. */
  hookFormula: z.string().max(80).default(''),
  order: z.number().int().min(1),
  /** The format the point was proposed for; absent on a set from before there were two. */
  format: ShortFormatSchema.optional(),
  /** A study point's study in one line: who ran it and what it tested. */
  study: z.string().min(5).max(200).optional(),
}

/** What a model returns: a point before it has an identity. */
export const TalkingPointDraftSchema = z.object(talkingPointFields)
export type TalkingPointDraft = z.infer<typeof TalkingPointDraftSchema>

export const TalkingPointSchema = z.object({ id: UlidSchema, ...talkingPointFields })
export type TalkingPoint = z.infer<typeof TalkingPointSchema>

function normaliseQuestion(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The format of a set: its first point's, as one proposal is written in one format. */
export function talkingPointSetFormat(
  points: readonly { format?: ShortFormat }[],
): ShortFormat | undefined {
  return points[0]?.format
}

/** Empty when the set is a usable proposal; otherwise one plain sentence per problem. */
export function talkingPointSetIssues(
  points: readonly TalkingPointDraft[],
  chapterCount: number,
  format?: ShortFormat,
): string[] {
  const issues: string[] = []
  const n = points.length
  const { pointsMin, pointsMax } = shortRulesFor(format)
  if (n < pointsMin || n > pointsMax) {
    issues.push(`${n} talking points; the set needs ${pointsMin} to ${pointsMax}`)
  }
  if (
    points.some((p) => [...p.sourceChapters, ...p.bridgeChapters].some((c) => c >= chapterCount))
  ) {
    issues.push(`a chapter index points past the last chapter (${chapterCount} chapters)`)
  }
  // A study set is told apart by its studies, so one type, or one point, is fine.
  if (format !== 'study' && new Set(points.map((p) => p.type)).size < 2) {
    issues.push('the points need at least two different types')
  }
  if (format === 'study') {
    for (const p of points) {
      if (p.study === undefined) issues.push(`point ${p.order} does not name its study`)
    }
    const studies = points.flatMap((p) =>
      p.study === undefined ? [] : [normaliseQuestion(p.study)],
    )
    if (new Set(studies).size < studies.length) {
      issues.push('two points use the same study')
    }
  }
  const questions = points.map((p) => normaliseQuestion(p.question))
  if (new Set(questions).size < questions.length) {
    issues.push('two points ask the same question')
  }
  const leads = new Map<number, number>()
  for (const p of points) {
    const lead = p.sourceChapters[0]
    if (lead !== undefined) leads.set(lead, (leads.get(lead) ?? 0) + 1)
  }
  if ([...leads.values()].some((count) => count > 2)) {
    issues.push('one chapter leads more than two points')
  }
  const orders = points.map((p) => p.order).sort((a, b) => a - b)
  if (orders.some((order, i) => order !== i + 1)) {
    issues.push(`order values must be exactly 1 to ${n}`)
  }
  return issues
}

/** A text's sentences, split after the stop and any quote or bracket closing on it. */
const sentencesOf = (text: string): string[] => text.trim().split(/(?<=[.!?]["'\u201d\u2019)]*)\s+/)

/** The hook paragraph's first sentence, as the hook rules read it. */
const firstSentence = (text: string): string => sentencesOf(text)[0] ?? ''

const HOOK_DATE =
  /^(?:(?:in|on|by|since|back in)\s+)?(?:(?:january|february|march|april|may|june|july|august|september|october|november|december)\b|(?:1[89]|20)\d{2}\b)/i
const HOOK_HEDGE = /\b(?:reportedly|allegedly|roughly|approximately|according to)\b/i

/**
 * What is wrong with a Short's hook, by its first sentence (decision 537): too
 * long to stop a scroll, opening on a date, hedged, or a question. Model
 * answers only; the owner's own edits are never refused for it.
 */
export function hookIssues(hookText: string): string[] {
  const issues: string[] = []
  const first = firstSentence(hookText)
  const words = countWords(first)
  if (words > 9) {
    issues.push(`the hook's first sentence runs ${words} words; keep it to 9 or fewer`)
  }
  if (HOOK_DATE.test(first)) issues.push('the hook opens on a date; open on the strangest fact')
  const hedge = HOOK_HEDGE.exec(first)
  if (hedge) {
    issues.push(
      `the hook's first sentence hedges ("${hedge[0]}"); move the source to the subject or the next sentence`,
    )
  }
  if (first.replace(/["'\u201d\u2019)\]]+$/, '').endsWith('?'))
    issues.push("the hook's first sentence is a question; make it a statement")
  return issues
}

const OPENING_SENTENCES_MAX = 2
const OPENING_WORDS_MAX = 30
/** A title's full stop, which does not end a sentence. */
const TITLE_STOP = /\b(Dr|Mr|Mrs|Ms|Prof|St)\./g
/** An initialism such as "U.S.", whose stops end no sentence either. */
const INITIALISM = /\b(?:[A-Z]\.){2,}/g

/**
 * How many sentences a study's opening is, as a listener hears them. A piece
 * that starts in lower case carries the one before it on, as after a quoted
 * question: '"Is this person kind?" they were asked.'
 */
function openingSentences(opening: string): number {
  const stopless = opening
    .replace(TITLE_STOP, '$1')
    .replace(INITIALISM, (initialism) => initialism.replaceAll('.', ''))
  return sentencesOf(stopless).filter((piece, at) => at === 0 || !/^[a-z]/.test(piece)).length
}
/**
 * The words and figures that say something was measured without saying what was
 * judged: a listener who has not seen the film asks "scores of what?". A
 * decimal below one is a correlation figure; "2.5 seconds" is a quantity.
 */
const OPENING_MEASURE =
  /\b(?:scores|scored|ratings|accuracy|correlation)\b|\bpoint (?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b|(?<!\d)0?\.\d/i

/**
 * What is wrong with the opening of a Short of this format. A study's opening is
 * read whole, because it may take two sentences and be a question; a story, and
 * a Short with no format, keep the hook rules. Model answers only.
 */
export function shortOpeningIssues(text: string, format: ShortFormat | undefined): string[] {
  if (format !== 'study') return hookIssues(text)
  const issues: string[] = []
  const opening = text.trim()
  const sentences = openingSentences(opening)
  if (sentences > OPENING_SENTENCES_MAX) {
    issues.push(`the opening runs ${sentences} sentences; keep it to two or fewer`)
  }
  const words = countWords(opening)
  if (words > OPENING_WORDS_MAX) {
    issues.push(`the opening runs ${words} words; keep it to ${OPENING_WORDS_MAX} or fewer`)
  }
  if (HOOK_DATE.test(opening)) {
    issues.push('the opening starts on a date; open on what was tested or found')
  }
  const hedge = HOOK_HEDGE.exec(opening)
  if (hedge) {
    issues.push(
      `the opening hedges ("${hedge[0]}"); move the source to the subject or a later sentence`,
    )
  }
  const measure = OPENING_MEASURE.exec(opening)
  if (measure) issues.push(`the opening says "${measure[0]}"; say what was judged, in words`)
  return issues
}

/**
 * Why a Short's last line does not end on a finished sentence, or null. A line
 * that trails off to run into the opening reads as a cut-off.
 */
export function lastLineIssue(text: string): string | null {
  const end = text.trim().replace(/["'\u201d\u2019)\]]+$/, '')
  if (/[.!?]$/.test(end) && !end.endsWith('...')) return null
  return 'the last line stops part-way; end it on a complete sentence'
}

export const PointScriptParagraphSchema = z.object({
  phase: ShortPhaseSchema,
  text: z.string().min(10).max(400),
  chapterIndex: z.number().int().min(0),
})
export type PointScriptParagraph = z.infer<typeof PointScriptParagraphSchema>

export const PointScriptSchema = z.object({
  title: z.string().min(3).max(90),
  paragraphs: z.array(PointScriptParagraphSchema).min(5).max(12),
})
export type PointScript = z.infer<typeof PointScriptSchema>

export function pointScriptIssues(script: PointScript, chapterCount: number): string[] {
  const issues: string[] = []
  const present = new Set(script.paragraphs.map((p) => p.phase))
  for (const phase of SHORT_PHASES) {
    if (!present.has(phase)) issues.push(`the script has no ${phase} paragraph`)
  }
  let last = -1
  let ordered = true
  for (const p of script.paragraphs) {
    const at = SHORT_PHASES.indexOf(p.phase)
    if (at < last) ordered = false
    last = Math.max(last, at)
  }
  if (!ordered) issues.push(`paragraphs must run in order: ${SHORT_PHASES.join(', ')}`)
  if (script.paragraphs.some((p) => p.chapterIndex >= chapterCount)) {
    issues.push(`a paragraph cites a chapter past the last chapter (${chapterCount} chapters)`)
  }
  return issues
}

/** A point script's words, counted as `checkShortRules` counts them. */
export function pointScriptWords(paragraphs: readonly { text: string }[]): number {
  return paragraphs.reduce((sum, paragraph) => sum + countWords(paragraph.text), 0)
}

/**
 * Why a written script is too long to voice inside the rule book's longest
 * runtime, or null (decision 500). Thrown from a parse, so the writer is told
 * and asked once more; the owner's own edits are never refused for it.
 */
export function pointScriptLengthIssue(
  paragraphs: readonly { text: string }[],
  format?: ShortFormat,
): string | null {
  const rules = shortRulesFor(format)
  const words = pointScriptWords(paragraphs)
  if (words <= rules.wordsRefuseAbove) return null
  return (
    `the script is ${words} words, too long for a Short of about ` +
    `${Math.round(rules.runtimeTargetMs / 1000)} s: write ${rules.wordsMin} to ` +
    `${rules.wordsMax} words by cutting a beat from the delivery, not by squeezing every sentence`
  )
}

/**
 * What the cold read made of a script: a model reads it with no film in front of
 * it and lists what a first-time listener could not follow. `edited` marks a
 * script changed since, so the list is no longer about these words.
 */
export const ColdReadSchema = z.object({
  state: z.enum(['clear', 'open', 'skipped', 'edited']),
  open: z.array(z.string().max(300)).max(8),
})
export type ColdRead = z.infer<typeof ColdReadSchema>

export const PointScriptRecordSchema = PointScriptSchema.extend({
  scriptVersion: z.number().int().min(1),
  pointId: UlidSchema,
  /** The format the script was written under, so it is always judged by those rules. */
  format: ShortFormatSchema.optional(),
  coldRead: ColdReadSchema.optional(),
  /**
   * Set while the run that wrote the script is still reading it cold. The
   * stored words may yet change, so the Shorts stage does not show them as
   * ready. Absent on every other script.
   */
  drafting: z.literal(true).optional(),
})
export type PointScriptRecord = z.infer<typeof PointScriptRecordSchema>

export const PointVoiceParagraphSchema = z.object({
  /** teaserTextHash of the paragraph text: the digest the TTS key carries. */
  textHash: z.string().regex(/^[0-9a-f]{12}$/),
  r2Key: z.string().min(1),
  durationMs: z.number().int().positive(),
  wordTimings: z.array(WordTimingSchema).nullable(),
  /**
   * The narration speed this paragraph was stretched to (decision 548): one of
   * VOICE_SPEEDS. Absent on a paragraph stored before, which reads as 1.
   */
  speed: z
    .number()
    .refine((n) => VOICE_SPEEDS.some((v) => Math.abs(v - n) < 1e-9), {
      message: `Voice speed is one of ${VOICE_SPEEDS.join(', ')}`,
    })
    .optional(),
  /**
   * The audio as the voice spoke it, before the speed stretch, with its length
   * and word times, so a changed speed restretches this rather than buying the
   * paragraph again. Absent until a speed other than 1 has been applied.
   */
  sourceR2Key: z.string().min(1).optional(),
  sourceDurationMs: z.number().int().positive().optional(),
  sourceWordTimings: z.array(WordTimingSchema).nullable().optional(),
  /** The vendor's take ended mid-sound twice, so its end was faded out. */
  clippedEnd: z.literal(true).optional(),
})
export type PointVoiceParagraph = z.infer<typeof PointVoiceParagraphSchema>

export const PointVoiceRecordSchema = z.object({
  scriptVersion: z.number().int().min(1),
  paragraphs: z.array(PointVoiceParagraphSchema).min(1).max(12),
})
export type PointVoiceRecord = z.infer<typeof PointVoiceRecordSchema>

/**
 * The longest idea a Short's planner may write for a new graphic. The idea
 * becomes the designed graphic's brief intent, so the stored brief takes the
 * same length (decision 559), not the film's GRAPHIC_INTENT_MAX.
 */
export const POINT_GRAPHIC_IDEA_MAX = 600

export const PointPendingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stock'), query: z.string().min(2).max(200) }),
  z.object({
    kind: z.literal('still'),
    prompt: z.string().min(4).max(2000),
    /** Named people or things the still must show, so their reference images are attached. */
    depicts: z.array(z.string().min(1).max(120)).max(4).optional(),
    /** The set (a recurring place) the still is drawn in. */
    set: z.string().min(1).max(120).optional(),
  }),
  /**
   * A graphic made for the Short: designed from `idea` and the claims it rests
   * on, with `fallback` a still prompt used if no design passes its checks.
   * A Graphics only Short may cite no claim, for words with no figure
   * (decision 581); the planner's own checks hold the other modes to one.
   */
  z.object({
    kind: z.literal('graphic'),
    idea: z.string().min(4).max(POINT_GRAPHIC_IDEA_MAX),
    claimIds: z.array(UlidSchema).max(8),
    fallback: z.string().min(4).max(2000),
  }),
])
export type PointPending = z.infer<typeof PointPendingSchema>

export const PointPlanShotSchema = z
  .object({
    startWord: z.number().int().min(0),
    crop: CropFocusSchema,
    motion: PointShotMotionSchema,
    slot: TimelineSlotSchema.nullable(),
    pending: PointPendingSchema.nullable(),
    /**
     * A designed graphic's last cue word: its beats follow the words from
     * `startWord` to this one, and it holds after it. Written when the shots
     * are paced (`paceGraphicShots`), so a later cut never moves the cues.
     */
    cueEndWord: z.number().int().min(0).optional(),
    /**
     * A designed graphic drawn again for this Short (decision 476): `designed`
     * when the slot plays the Short's own design, written from its words for
     * its 9:16 frame; `kept` when that design could not be made and the film's
     * plays, with why. Absent until the Short's design has been tried, which
     * is what lets a resumed build skip a graphic it already has.
     */
    shortDesign: z
      .discriminatedUnion('outcome', [
        z.object({ outcome: z.literal('designed') }),
        z.object({ outcome: z.literal('kept'), issue: z.string().max(500) }),
      ])
      .optional(),
    /**
     * The brief a new graphic was designed from, kept so the studio can
     * redesign it. Its intent is the planner's whole idea, so it takes the
     * idea's length; at the film's 300 a stored plan stopped parsing and the
     * studio showed no shots (decision 559).
     */
    graphicBrief: GraphicBriefSchema.extend({
      intent: z.string().trim().min(1).max(POINT_GRAPHIC_IDEA_MAX).optional(),
    }).optional(),
  })
  .refine((shot) => (shot.slot === null) !== (shot.pending === null), {
    message: 'a shot carries exactly one of slot and pending',
    path: ['slot'],
  })
export type PointPlanShot = z.infer<typeof PointPlanShotSchema>

export const PointPlanRecordSchema = z.object({
  shots: z.array(PointPlanShotSchema).min(1).max(40),
  plannedFor: z.object({
    scriptVersion: z.number().int(),
    voiceHash: z.string(),
  }),
  /**
   * The Short pictures choice this plan was made with (decision 581), so a
   * Short is paced and measured by its own choice after the channel's setting
   * moves on. Absent on a plan stored before it was recorded.
   */
  pictures: z.enum(SHORT_PICTURES).optional(),
})
export type PointPlanRecord = z.infer<typeof PointPlanRecordSchema>

/**
 * The choice a plan is held to: its own, else the channel's setting. A plan
 * with none was made before Graphics only existed, so it is never read as one.
 */
export function planPictures(
  plan: Pick<PointPlanRecord, 'pictures'>,
  setting?: ShortPictures,
): ShortPictures {
  return plan.pictures ?? (setting === 'new' ? 'new' : 'film')
}

/**
 * What the Short studio is doing on this Short right now: a fetch, a re-voice,
 * a re-plan, an assemble, a rebuild or one graphic's redesign. Written by an atomic claim before the
 * work starts, so a second press is refused while one is in flight; a
 * `startedAt` older than the cooldown may be claimed again (decision 234), so
 * a run that died without a trace cannot lock a Short for good.
 */
export const POINT_WORK = [
  'stock',
  'still',
  'ingest',
  'voice',
  'plan',
  'assemble',
  'rebuild',
  'graphic',
] as const
export const PointWorkSchema = z.enum(POINT_WORK)
export type PointWork = z.infer<typeof PointWorkSchema>

export const PointWorkStateSchema = z.union([
  z.object({
    state: z.literal('fetching'),
    what: PointWorkSchema,
    startedAt: z.string().optional(),
  }),
  z.object({ state: z.literal('failed'), what: PointWorkSchema, reason: z.string().min(1) }),
])
export type PointWorkState = z.infer<typeof PointWorkStateSchema>

/** The most pictures a point Short's pool keeps. */
export const POINT_POOL_MAX = 60

export const PointFetchesRecordSchema = z.object({
  candidates: z.array(SlotCandidateSchema).max(POINT_POOL_MAX),
  state: PointWorkStateSchema.nullable(),
})
export type PointFetchesRecord = z.infer<typeof PointFetchesRecordSchema>
