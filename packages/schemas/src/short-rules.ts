import { z } from 'zod'

/**
 * The playbook Shorts rule book (spec section 4): one definition of every
 * number the point-Short prompts, compiler checks and studio findings read.
 * Imports nothing from timeline.ts, which imports CropFocusSchema from here.
 */

export const SHORT_TYPES = [
  'forensic-breakdown',
  'contrarian-thesis',
  'incomplete-mechanism',
  'result-first',
] as const
export const ShortTypeSchema = z.enum(SHORT_TYPES)
export type ShortType = z.infer<typeof ShortTypeSchema>

/**
 * The two shapes a point Short is written in: a story (a plot, told in the five
 * beats) or a study (one piece of research). A Short stored without a format
 * was made before there were two, and keeps the numbers in `SHORT_RULES`.
 */
export const SHORT_FORMATS = ['story', 'study'] as const
export const ShortFormatSchema = z.enum(SHORT_FORMATS)
export type ShortFormat = z.infer<typeof ShortFormatSchema>

export const SHORT_PHASES = ['hook', 'stakes', 'delivery', 'resolution', 'bridge'] as const
export const ShortPhaseSchema = z.enum(SHORT_PHASES)
export type ShortPhase = z.infer<typeof ShortPhaseSchema>

/** Slot types whose shot may run to `cardShotMaxMs`: a card is read, not watched. */
export const CARD_SLOT_TYPES = ['headline', 'social', 'chart'] as const

export const CropFocusSchema = z.enum(['left', 'centre', 'right'])
export type CropFocus = z.infer<typeof CropFocusSchema>

/**
 * The CSS `object-position` for a crop focus on a wide source filling a 9:16
 * frame with `object-fit: cover`. One definition for the renderer and the
 * Short studio's preview, so the preview frames the shot as the render will.
 * Unset is centre.
 */
export function cropObjectPosition(crop: CropFocus | undefined): string {
  if (crop === 'left') return '0% 50%'
  if (crop === 'right') return '100% 50%'
  return '50% 50%'
}

export const PointShotMotionSchema = z.enum(['static', 'kenburns-in', 'kenburns-out', 'punch'])
export type PointShotMotion = z.infer<typeof PointShotMotionSchema>

export const SHORT_RULES = {
  /**
   * About 45 s at the voice's pace (decision 500, the owner: "reduce our
   * Shorts length to be ~45 seconds"). Viewers who stayed watched 25 to 50 s
   * whatever the length, so a shorter Short is watched to its end.
   */
  wordsMin: 95,
  wordsMax: 125,
  /**
   * A written script (a first draft or a whole rewrite) over this many words
   * is refused and asked for once more: it cannot be voiced under
   * `runtimeMaxMs` (140 words at 150 a minute is 56 s).
   */
  wordsRefuseAbove: 140,
  runtimeMinMs: 35_000,
  runtimeTargetMs: 45_000,
  /** A point Short over this renders only on the owner's "Render anyway" (decision 500). */
  runtimeMaxMs: 55_000,
  wpmMin: 150,
  wpmMax: 170,
  phaseEndMs: {
    hook: 3_600,
    stakes: 10_000,
    delivery: 32_000,
    resolution: 41_000,
    bridge: 45_000,
  } satisfies Record<ShortPhase, number>,
  /** The bridge is one sentence, the ask (decision 500): feed viewers leave during a long one. */
  bridgeMinMs: 1_500,
  bridgeMaxMs: 4_000,
  /**
   * A picture's time on screen (decision 475, the owner: 2.5 s at least, 2.5
   * to 4 s, faster than the long form's 3 s but never a flash). A shorter
   * picture is folded into its neighbour when the plan is paced.
   */
  shotMinMs: 2_500,
  shotTargetMaxMs: 4_000,
  shotMaxMs: 5_000,
  cardShotMaxMs: 6_000,
  /**
   * A designed graphic animates on the words spoken over it (its cues), so it
   * is paced by them, not by the picture cadence: it stays up until its last
   * cue word has had `graphicSettleMs` to land and the result has been held
   * `graphicHoldMs` to be read. A graphic has no longest time (decision 475):
   * it takes what its words take, then the hold.
   */
  graphicSettleMs: 700,
  graphicHoldMs: 1_500,
  hookPunchByMs: 1_200,
  punchScale: 1.15,
  punchMs: 250,
  /** The Short holds this long after its last word, so it does not stop dead. */
  endHoldMs: 500,
  /** On the 1080 x 1920 frame. */
  safeArea: { x0: 60, x1: 960, y0: 380, y1: 1540 },
  newImagesMax: 4,
  /** In "new for the Short" mode (decision 548): fresh 9:16 stills and Short-made graphics per Short. */
  newStillsMax: 8,
  newGraphicsMax: 3,
  /** In "Graphics only" mode (decision 581): the most graphics in one Short, each a paid design. */
  graphicsOnlyMax: 8,
  pointsMin: 3,
  pointsMax: 5,
  /**
   * The film's own beat between paragraphs. At 150 a join was heard as 240 ms,
   * less than the pause between two sentences inside a paragraph.
   */
  paragraphGapMs: 700,
  kenburnsIntensity: 0.3,
} as const

/** Milliseconds as the whole or one-decimal seconds the rule book speaks in: 2500 as "2.5". */
function ruleSeconds(ms: number): string {
  return String(Math.round(ms / 100) / 10)
}

/** The numbers and labels that differ from one format to another. */
export interface ShortFormatRules {
  wordsMin: number
  wordsMax: number
  wordsRefuseAbove: number
  runtimeMinMs: number
  runtimeTargetMs: number
  runtimeMaxMs: number
  wpmMin: number
  wpmMax: number
  /** The pace a runtime is estimated at before a voice exists. */
  estimateWpm: number
  phaseEndMs: Record<ShortPhase, number>
  bridgeMinMs: number
  bridgeMaxMs: number
  pointsMin: number
  pointsMax: number
  labels: Record<ShortPhase, string>
}

/** A Short with no format: the numbers above, so each is written once. */
const UNFORMATTED_RULES: ShortFormatRules = {
  wordsMin: SHORT_RULES.wordsMin,
  wordsMax: SHORT_RULES.wordsMax,
  wordsRefuseAbove: SHORT_RULES.wordsRefuseAbove,
  runtimeMinMs: SHORT_RULES.runtimeMinMs,
  runtimeTargetMs: SHORT_RULES.runtimeTargetMs,
  runtimeMaxMs: SHORT_RULES.runtimeMaxMs,
  wpmMin: SHORT_RULES.wpmMin,
  wpmMax: SHORT_RULES.wpmMax,
  estimateWpm: 160,
  phaseEndMs: SHORT_RULES.phaseEndMs,
  bridgeMinMs: SHORT_RULES.bridgeMinMs,
  bridgeMaxMs: SHORT_RULES.bridgeMaxMs,
  pointsMin: SHORT_RULES.pointsMin,
  pointsMax: SHORT_RULES.pointsMax,
  labels: {
    hook: 'Hook',
    stakes: 'Stakes',
    delivery: 'Delivery',
    resolution: 'Resolution',
    bridge: 'Loop',
  },
}

const FORMAT_RULES: Record<ShortFormat, ShortFormatRules> = {
  story: {
    ...UNFORMATTED_RULES,
    wordsMin: 110,
    wordsMax: 140,
    wordsRefuseAbove: 155,
    runtimeMinMs: 40_000,
    runtimeTargetMs: 50_000,
    runtimeMaxMs: 60_000,
    phaseEndMs: {
      hook: 7_000,
      stakes: 14_000,
      delivery: 36_000,
      resolution: 48_000,
      bridge: 55_000,
    },
    bridgeMinMs: 2_000,
    bridgeMaxMs: 7_000,
    // The last part no longer has to run into the opening.
    labels: { ...UNFORMATTED_RULES.labels, bridge: 'Last line' },
  },
  study: {
    wordsMin: 135,
    wordsMax: 160,
    wordsRefuseAbove: 165,
    runtimeMinMs: 45_000,
    runtimeTargetMs: 55_000,
    // YouTube blocks a Short over a minute while a copyright claim on it is open.
    runtimeMaxMs: 60_000,
    wpmMin: 150,
    wpmMax: 200,
    // The pace measured on the first study film's five Shorts.
    estimateWpm: 175,
    phaseEndMs: {
      hook: 10_000,
      stakes: 24_000,
      delivery: 36_000,
      resolution: 50_000,
      bridge: 60_000,
    },
    bridgeMinMs: 5_000,
    bridgeMaxMs: 14_000,
    // A film with few well-told studies is not padded.
    pointsMin: 1,
    pointsMax: 5,
    labels: {
      hook: 'Hook',
      stakes: 'Why they asked',
      delivery: 'The test',
      resolution: 'What happened',
      bridge: 'What it means',
    },
  },
}

/** The rules a Short is judged by: those of the format stored on it. */
export function shortRulesFor(format: ShortFormat | undefined): ShortFormatRules {
  return format === undefined ? UNFORMATTED_RULES : FORMAT_RULES[format]
}

/**
 * Each phase's window as the writer's prompt and the studio say it ("3.6 to 10
 * s"), read from `phaseEndMs` so neither can drift from the checks.
 */
export function shortPhaseWindows(format: ShortFormat | undefined): Record<ShortPhase, string> {
  const { phaseEndMs } = shortRulesFor(format)
  return Object.fromEntries(
    SHORT_PHASES.map((phase, index) => {
      const from = index === 0 ? 0 : phaseEndMs[SHORT_PHASES[index - 1]!]
      return [phase, `${ruleSeconds(from)} to ${ruleSeconds(phaseEndMs[phase])} s`]
    }),
  ) as Record<ShortPhase, string>
}

/** The windows of a Short with no format. */
export const SHORT_PHASE_WINDOWS = shortPhaseWindows(undefined)

/**
 * How long a Short will run before it has a voice: the speech at the format's
 * pace, the gap at each join between paragraphs, and the hold at the end.
 */
export function estimateShortRuntimeMs(input: {
  words: number
  paragraphs: number
  format: ShortFormat | undefined
}): number {
  const speechMs = (input.words / shortRulesFor(input.format).estimateWpm) * 60_000
  const gapsMs = Math.max(0, input.paragraphs - 1) * SHORT_RULES.paragraphGapMs
  return Math.round(speechMs + gapsMs + SHORT_RULES.endHoldMs)
}
