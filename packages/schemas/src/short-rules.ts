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
  tailMaxMs: 100,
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
  paragraphGapMs: 150,
  kenburnsIntensity: 0.3,
} as const

/** Milliseconds as the whole or one-decimal seconds the rule book speaks in: 2500 as "2.5". */
function ruleSeconds(ms: number): string {
  return String(Math.round(ms / 100) / 10)
}

/**
 * Each phase's window as the writer's prompt and the studio say it ("3.6 to 10
 * s"), read from `phaseEndMs` so neither can drift from the checks.
 */
export const SHORT_PHASE_WINDOWS = Object.fromEntries(
  SHORT_PHASES.map((phase, index) => {
    const from = index === 0 ? 0 : SHORT_RULES.phaseEndMs[SHORT_PHASES[index - 1]!]
    return [phase, `${ruleSeconds(from)} to ${ruleSeconds(SHORT_RULES.phaseEndMs[phase])} s`]
  }),
) as Record<ShortPhase, string>
