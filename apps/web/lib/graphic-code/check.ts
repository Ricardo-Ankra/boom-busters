import { graphicBrand } from '@boom-busters/compositions/graphic-code-pure'
import type { GraphicProps } from '@boom-busters/compositions/graphic-code-pure'
import {
  MOTION_VERSION,
  motionNumbers,
  motionPreamble,
} from '@boom-busters/compositions/motion-tokens'
import {
  codeLogoLibrary,
  DEFAULT_MOTION_IDENTITY,
  DEFAULT_SETTINGS,
  GRAPHIC_CODE_VERSION,
  graphicFactsIssue,
  resolveBrandKit,
  shownFigures,
} from '@boom-busters/schemas'
import type {
  ChartBrief,
  DesignableBrief,
  GraphicCode,
  MotionIdentity,
  PlannedGraphicCode,
} from '@boom-busters/schemas'
import type { GraphicDesignContext } from '@/lib/graphic-design-core'
import { holdMsFor } from '@/lib/reading-hold'
import { compileGraphicSource } from './compile'
import {
  dryRunGraphic,
  frameSizesFor,
  GRAPHIC_SAMPLE_MS,
  heldTextSamples,
  type GraphicFrameSet,
} from './dry-run'
import { restIssue } from './rest'
import { scanGraphicSource } from './scan'

/**
 * Whether a design can be kept (decision 295): the compile, the scan, the
 * dry run and the facts, in that order. The house motion preamble is
 * prepended between the scan and the dry run (decision 301), so the code the dry
 * run checks is the code that is stored. The scan reads the compiled code,
 * where JSX text is already a string, so it cannot be fooled by an apostrophe
 * in a caption; that is why the compile comes first. The facts come last
 * because they are read off the dry run's text, in each frame size apart: a
 * digit group counts as shown when it stays on screen for a second, so a
 * counter's passing values ("2.3bn" on the way to "4bn") are never checked
 * and the figure it lands on always is. Synchronous, so it runs inside
 * `callForAnswer`'s parse and a refusal is retried once with its reason.
 */

/** A digit group on screen for this many consecutive samples (one second) is shown. */
const SHOWN_MIN_SAMPLES = 1000 / GRAPHIC_SAMPLE_MS

/**
 * The compiled code a design is stored and run with (decision 301): the
 * channel's motion preamble (spec 2026-11-04; the house one by default), then
 * the model's code. The scan has already read the model's code on its own;
 * the dry run, the board, the Player and Lambda all run this text, so the
 * tokens a design was checked against travel with it.
 */
function withMotionPreamble(compiled: string, motion: MotionIdentity): string {
  return `${motionPreamble(motionNumbers(motion))}\n${compiled}`
}

/**
 * The house brand (ruling 3). The dry run finds crashes, dead air, crops and
 * digits, none of which a colour changes; the real brand reaches the render
 * through the timeline, as it always has.
 */
export const DRY_RUN_BRAND = graphicBrand(resolveBrandKit(DEFAULT_SETTINGS))

/**
 * Every mark the library holds, keyed by title (ruling 5), as the assembly and
 * the board hand them over: the code proved here can never meet a missing
 * mark later. The dry run never loads an image, so each `src` is a
 * placeholder, but the size is the mark's own, so code that sizes a logo by
 * its aspect ratio lays it out here as it will on the film. The same rule as
 * the assembly's `logoLibrary` and the board's `codeLogoMarks` (ruling 25): a
 * mark with no title cannot be named and one with no recorded size cannot be
 * placed, so both are left out, and the first mark stored under a title wins.
 * A runner's `setup` memoised before the deploy carries no sizes; a missing
 * size reads as none.
 */
function placeholderLogos(
  context: GraphicDesignContext,
): Record<string, { src: string; width: number; height: number }> {
  const logos: Record<string, { src: string; width: number; height: number }> = {}
  for (const [title, logo] of codeLogoLibrary(context.logos)) {
    logos[title] = { src: `mock://logo/${logo.id}`, width: logo.width, height: logo.height }
  }
  return logos
}

/**
 * A chart's series as one text the shown digits may come from (ruling 4):
 * each series' label and unit, and each point's `x` and `y` (as `String(y)`
 * writes it). The series were copied verbatim from claims when the chart was
 * planned, so a value the code reads off `props.data` needs no claim number.
 * It goes to `graphicFactsIssue` as an extra text, after the real claims and
 * never citable by number.
 */
function seriesText(brief: ChartBrief): string {
  return brief.series
    .map((series) =>
      [
        series.label,
        series.unit,
        ...series.points.flatMap((point) => [point.x, String(point.y)]),
      ].join(' '),
    )
    .join('\n')
}

/**
 * The props the dry run hands the code (decision 295), less the safe area,
 * which each frame size sets for itself. The browser's layout check and the
 * review's frames (decision 389) render with these too, given the project's
 * own brand in place of the house one.
 */
export function dryRunProps(
  context: GraphicDesignContext,
  slot: {
    brief: DesignableBrief
    durationMs: number
    words: readonly { text: string; atMs: number }[]
  },
  brand: GraphicProps['brand'] = DRY_RUN_BRAND,
): Omit<GraphicProps, 'safeArea'> {
  const { brief } = slot
  return {
    brand,
    words: slot.words,
    durationMs: slot.durationMs,
    logos: placeholderLogos(context),
    ...(brief.type === 'chart'
      ? {
          data: {
            series: brief.series,
            takeaway: brief.takeaway,
            ...(brief.annotations ? { annotations: brief.annotations } : {}),
          },
        }
      : {}),
  }
}

export function graphicCodeIssue(
  answer: PlannedGraphicCode,
  context: GraphicDesignContext,
  slot: {
    brief: DesignableBrief
    durationMs: number
    words: readonly { text: string; atMs: number }[]
  },
  options: {
    /** The channel's motion identity (spec 2026-11-04): its tokens and its still limit; the house one by default. */
    motion?: MotionIdentity
    /** The frames the design plays in: both by default, the 9:16 alone for a Short's own (decision 476). */
    frames?: GraphicFrameSet
    /** A documentary's 16:9 frame has no caption band (decision 574): other films keep theirs. */
    fullFrame?: boolean
  } = {},
): { code: GraphicCode } | { issue: string } {
  const motion = options.motion ?? DEFAULT_MOTION_IDENTITY
  const compiled = compileGraphicSource(answer.source)
  if (!compiled.ok) return { issue: compiled.issue }
  const scanned = scanGraphicSource(answer.source, compiled.compiled)
  if (scanned !== null) return { issue: scanned }
  const stored = withMotionPreamble(compiled.compiled, motion)

  const { brief } = slot
  const dryRunInput = {
    compiled: stored,
    durationMs: slot.durationMs,
    props: dryRunProps(context, slot),
    stillMaxMs: motion.stillMaxMs,
    ...(options.fullFrame ? { fullFrame: true } : {}),
    ...(options.frames ? { frames: options.frames } : {}),
  }
  const orientations = frameSizesFor(options.frames).map((size) => size.orientation)
  const run = dryRunGraphic(dryRunInput)
  if (run.issue !== null) return { issue: run.issue }

  // The render holds a finished graphic so it can be read, so nothing may still
  // be arriving once the last word has settled (the reading hold). The render
  // plays the code on up to the hold, which can run past the planned length, so
  // the rest check samples that tail too; every other check stays on the plan.
  const lastWord = slot.words.at(-1)
  const heldUntilMs =
    lastWord === undefined
      ? 0
      : lastWord.atMs + holdMsFor(brief.type === 'chart' ? 'chart' : 'graphic', answer)
  const held =
    heldUntilMs > slot.durationMs
      ? heldTextSamples(dryRunInput, run.textSamples[orientations[0]!].length, heldUntilMs)
      : null
  if (held !== null && held.issue !== null) return { issue: held.issue }
  for (const orientation of orientations) {
    const resting = restIssue(
      [...run.textSamples[orientation], ...(held?.texts[orientation] ?? [])],
      slot.words,
      GRAPHIC_SAMPLE_MS,
    )
    if (resting !== null) {
      return { issue: orientation === 'portrait' ? `${resting}, in portrait` : resting }
    }
  }

  // Per frame size, never across the two: a digit group counts as shown when
  // it stays a second in one frame, and the Short's 9:16 frame may show a
  // figure the film's 16:9 frame never does.
  // The texts a shown figure may come from: the claims the facts cite, and a
  // chart's series. A figure in pieces, or a count on its way, is read
  // against them (decision 449); a fact citing no claim is refused below.
  const cited = [
    ...answer.facts.flatMap((fact) => context.claims[fact.claim - 1]?.text ?? []),
    ...(brief.type === 'chart' ? [seriesText(brief)] : []),
  ]
  for (const orientation of orientations) {
    const factsIssue = graphicFactsIssue({
      shown: shownFigures(run.figureSamples[orientation], SHOWN_MIN_SAMPLES, cited),
      facts: answer.facts,
      claims: context.claims,
      // A quoted phrase may be the slot's own narration (decision 539).
      narration: slot.words.map((word) => word.text).join(' '),
      // After the real claims, so the claim numbers still index them alone.
      ...(brief.type === 'chart' ? { extraTexts: [seriesText(brief)] } : {}),
    })
    if (factsIssue !== null) {
      return { issue: orientation === 'portrait' ? `${factsIssue}, in portrait` : factsIssue }
    }
  }

  const facts: GraphicCode['facts'] = []
  for (const fact of answer.facts) {
    const claim = context.claims[fact.claim - 1]
    if (!claim) return { issue: `the facts cite claim ${fact.claim}, which is not in the list` }
    facts.push({ text: fact.text, claimId: claim.id })
  }
  return {
    code: {
      version: GRAPHIC_CODE_VERSION,
      source: answer.source,
      compiled: stored,
      title: answer.title,
      facts,
      words: slot.words.map((word) => ({ text: word.text, atMs: word.atMs })),
      durationMs: slot.durationMs,
      motion: MOTION_VERSION,
      ...(options.fullFrame ? { fullFrame: true as const } : {}),
      ...(answer.concept ? { concept: answer.concept } : {}),
      ...(answer.storyboard && answer.storyboard.length > 0
        ? { storyboard: answer.storyboard }
        : {}),
      ...(answer.mechanisms && answer.mechanisms.length > 0
        ? { mechanisms: answer.mechanisms }
        : {}),
    },
  }
}
