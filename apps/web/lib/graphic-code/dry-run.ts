import { createRequire } from 'node:module'
import vm from 'node:vm'
import { graphicFunctionBody, safeInsets } from '@boom-busters/compositions/graphic-code-pure'
import type {
  GraphicComponent,
  GraphicProps,
  GraphicScope,
} from '@boom-busters/compositions/graphic-code-pure'
import { GRAPHIC_STILL_MAX_MS, PIECE_BREAK } from '@boom-busters/schemas'
import type * as ReactModule from 'react'
import type * as ReactDomServer from 'react-dom/server'
import type * as RemotionModule from 'remotion'
import { makeOneFrame } from './one-frame'

// Next bundles the Inngest route with the `react-server` condition, under
// which `react-dom/server` throws on import, React has no `createContext`
// and Remotion refuses to load (ruling 21). So none of the three is imported:
// a require at run time resolves the plain Node builds instead, and the
// one-frame shim is built over them rather than over the bundle's.
// Turbopack and webpack follow `createRequire` and a constant specifier and
// bundle the target again, so the specifiers are built at run time and marked
// `turbopackIgnore` and `webpackIgnore`, which leaves a real Node `require`.
// `outputFileTracingIncludes` in next.config.ts ships the files, which the
// trace cannot see.
//
// Loaded on the first dry run, not at module load, and `designGraphicWith`
// calls `ensureDryRunRuntime` before its first model call: a host that cannot
// load these modules fails the design before any model call, non-retriably,
// and the Inngest route stays up.
const nodeRequire = createRequire(import.meta.url)
const plainModule = (...parts: string[]): string => parts.join('')

interface DryRunRuntime {
  React: typeof ReactModule
  /** What the code is handed as `React`: a frozen copy, never the process's shared exports. */
  sandboxReact: typeof ReactModule
  renderToStaticMarkup: typeof ReactDomServer.renderToStaticMarkup
  FrameContext: ReturnType<typeof makeOneFrame>['FrameContext']
  oneFrameScope: ReturnType<typeof makeOneFrame>['oneFrameScope']
}

let runtime: DryRunRuntime | undefined

/** One run-time require, whose failure names the module that is missing. */
function loadModule(name: string): unknown {
  try {
    return nodeRequire(/* turbopackIgnore: true */ /* webpackIgnore: true */ name)
  } catch (error) {
    throw new Error(
      `the designer's dry run cannot load ${name} on this host: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function loadRuntime(): DryRunRuntime {
  if (runtime !== undefined) return runtime
  const React = loadModule(plainModule('re', 'act')) as typeof ReactModule
  const { renderToStaticMarkup } = loadModule(
    plainModule('react-dom', '/server'),
  ) as typeof ReactDomServer
  const remotion = loadModule(plainModule('remo', 'tion')) as typeof RemotionModule
  const { FrameContext, oneFrameScope } = makeOneFrame(React, remotion)
  runtime = {
    React,
    sandboxReact: sandboxCopyOf(React),
    renderToStaticMarkup,
    FrameContext,
    oneFrameScope,
  }
  return runtime
}

/**
 * React as the code is handed it: a frozen copy of its exports, so an
 * assignment to a member throws under the body's strict mode instead of
 * changing React for every later dry run in the process. React's internals
 * (the `__`-prefixed exports) are left out: no graphic needs them, and they are
 * the shared state a copy would still reach. Every function in the copy is
 * React's own and works on React's own state.
 */
function sandboxCopyOf(React: typeof ReactModule): typeof ReactModule {
  return Object.freeze(
    Object.fromEntries(Object.entries(React).filter(([name]) => !name.startsWith('__'))),
  ) as typeof ReactModule
}

/** Loads what the dry run needs now, so a host that cannot is found before a model call is paid for. Throws naming the module. */
export function ensureDryRunRuntime(): void {
  loadRuntime()
}

/**
 * The dry run (decision 295): the designer's compiled component rendered to
 * markup at every 250 ms of its slot, in the film's 16:9 frame and the
 * Short's 9:16, with Remotion's hooks shimmed. It finds what a machine can:
 * a crash, a frame too slow to render, dead air, an empty ending and an
 * element placed outside the safe area. Whether the graphic is any good is
 * the owner's call on the board.
 *
 * The code runs in a `vm` context of its own, so a bare name it reaches for
 * resolves against that context's globals, where `require`, `process` and the
 * timers are missing; one call into the context covers a whole frame size, so
 * its timeout stops a loop that never ends, and with `microtaskMode:
 * 'afterEvaluate'` the timeout covers the promise callbacks the code queues
 * too. The context is not isolation: the code is handed objects from this
 * process (React's functions, the scope, the props), and any host function's
 * `constructor` is this process's `Function`, which reaches its globals,
 * `process.env` and every secret in it included. The static scan refuses the
 * direct routes (`constructor`, `prototype`, the browser globals and the
 * rest), the code is handed a frozen copy of React and runs in strict mode,
 * but string concatenation still gets past a scan: it is a lint against
 * honest mistakes, and the honest designer is the boundary. Real isolation (an
 * isolate for the dry run) is the owner's decision (PROGRESS decision 295).
 */

export const GRAPHIC_SAMPLE_MS = 250
export const GRAPHIC_FPS = 30
/** One frame's render may take this long. */
export const GRAPHIC_FRAME_MAX_MS = 2000
/** One frame size's whole run may take this long; the context's timeout stops it there. */
export const GRAPHIC_DRY_RUN_MAX_MS = 20_000
/** React writes rounded style values; an inset missed by less than this is not a crop. */
const SAFE_AREA_SLACK_PX = 1
/** An error message, cut to fit a refusal the model and the card both read. */
const MESSAGE_MAX = 200

export interface DryRunInput {
  compiled: string
  props: Omit<GraphicProps, 'safeArea'>
  durationMs: number
  /** One frame size's limit, `GRAPHIC_DRY_RUN_MAX_MS` by default; tests shorten it. */
  timeoutMs?: number
  /** One frame's limit, `GRAPHIC_FRAME_MAX_MS` by default; tests shorten it. */
  frameMaxMs?: number
  /** The channel's still limit (spec 2026-11-04, section 8.1); the house `GRAPHIC_STILL_MAX_MS` by default. */
  stillMaxMs?: number
  /** Which frames the code plays in: both by default, the 9:16 alone for a Short's own design. */
  frames?: GraphicFrameSet
}

export interface DryRunResult {
  issue: string | null
  /**
   * Visible text per sample, for each frame size apart: the facts are checked
   * per frame, never across the two, since the Short's 9:16 frame may show
   * text the film's 16:9 frame does not. A frame size the run never reached
   * (an earlier one was refused) has none.
   */
  textSamples: { landscape: string[]; portrait: string[] }
  /**
   * The same samples with each tag kept as `PIECE_BREAK` (`figureText`), so
   * the facts check can read a figure drawn in pieces as one (decision 449).
   */
  figureSamples: { landscape: string[]; portrait: string[] }
}

export const FRAME_SIZES = [
  { orientation: 'landscape', width: 1920, height: 1080 },
  { orientation: 'portrait', width: 1080, height: 1920 },
] as const
/** `captionsOn`: laid out above the band burned-in captions take; without it, as a film with none (decision 576). */
export type FrameSize = (typeof FRAME_SIZES)[number] & { captionsOn?: boolean }

/**
 * The film's frame with captions switched on. Captions start off, so the design
 * is run, photographed and reviewed without them; the owner can switch them on
 * at the preview, so its layout is checked here too.
 */
export const CAPTIONED_LANDSCAPE: FrameSize = { ...FRAME_SIZES[0], captionsOn: true }

/** The insets a design is handed, and held to, in one of the frames it is checked in. */
export const insetsFor = (size: FrameSize): GraphicProps['safeArea'] =>
  safeInsets(size, size.captionsOn ?? false)

/**
 * The frames a design plays in (decision 476): `both` for the film's, which
 * also plays in its Shorts, and `portrait` for a design written for one Short,
 * which never plays in 16:9 and so is never run, checked or refused there.
 */
export type GraphicFrameSet = 'both' | 'portrait'

/** The frame sizes a frame set runs in, in `FRAME_SIZES` order. */
export function frameSizesFor(frames: GraphicFrameSet = 'both'): readonly FrameSize[] {
  return frames === 'portrait'
    ? FRAME_SIZES.filter((size) => size.orientation === 'portrait')
    : FRAME_SIZES
}

export type Sample = { atMs: number; markup: string }
type Run = { samples: Sample[]; failure: string | null }
type GraphicFactory = (
  react: typeof ReactModule,
  scope: GraphicScope,
  props: GraphicProps,
) => unknown
type Side = 'top' | 'right' | 'bottom' | 'left'
type Placement = { label: string; offsets: Partial<Record<Side, number>> }

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** Every 250 ms from the slot's start, and its last moment. */
function sampleTimes(durationMs: number): number[] {
  const times: number[] = []
  for (let atMs = 0; atMs < durationMs; atMs += GRAPHIC_SAMPLE_MS) times.push(atMs)
  times.push(durationMs)
  return times
}

/** An error's message, whichever realm threw it, cut to fit a refusal. */
function messageOf(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : String(error)
  return message.length > MESSAGE_MAX ? `${message.slice(0, MESSAGE_MAX - 1)}…` : message
}

const isTimeout = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&nbsp;': ' ',
}

/**
 * The words a sample shows: its markup without tags, entities decoded,
 * whitespace collapsed. Text at opacity 0 counts: a figure waiting to land
 * is checked against the claims as if it were on screen.
 */
export function visibleText(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#x27|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The visible text with each tag kept as `PIECE_BREAK` rather than a space:
 * "3", "." and "4" in three spans stay pieces of one figure (decision 449).
 */
export function figureText(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, PIECE_BREAK)
    .replace(/&(?:amp|lt|gt|quot|#x27|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
}

const TAG = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g
const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])
const OFFSET = /(?:^|;)(top|right|bottom|left):(-?\d*\.?\d+(?:e[+-]?\d+)?)(px)?(?=;|$)/g
const FILLS_FRAME = /(?:^|;)inset:0(?:px)?(?=;|$)/

function offsetsOf(style: string): Placement['offsets'] {
  const offsets: Placement['offsets'] = {}
  for (const [, side, value, unit] of style.matchAll(OFFSET)) {
    if (side === undefined || value === undefined) continue
    const px = Number(value)
    // React writes a number as pixels and zero bare; a percentage is not read.
    if (unit === 'px' || px === 0) offsets[side as Side] = px
  }
  return offsets
}

function labelOf(inner: string, tag: string): string {
  const text = visibleText(inner)
  return text ? `"${text.slice(0, 40)}"` : `a ${tag} with no text`
}

/**
 * Every absolutely positioned element whose offsets are measured from the
 * frame, with its text. An element inside a positioned box that does not
 * fill the frame is measured from that box, so it is not read: a label at
 * the foot of its bar is not at the foot of the frame.
 */
export function framePlacements(markup: string): Placement[] {
  const placements: Placement[] = []
  const open: {
    tag: string
    textFrom: number
    childrenFromFrame: boolean
    offsets: Placement['offsets'] | null
  }[] = []
  for (const match of markup.matchAll(TAG)) {
    const [whole, closing, tag = '', attributes = '', selfClosing] = match
    if (closing) {
      const element = open.pop()
      if (element?.offsets) {
        placements.push({
          label: labelOf(markup.slice(element.textFrom, match.index), element.tag),
          offsets: element.offsets,
        })
      }
      continue
    }
    const fromFrame = open.at(-1)?.childrenFromFrame ?? true
    const style = /\sstyle="([^"]*)"/.exec(attributes)?.[1] ?? ''
    const position = /(?:^|;)position:(\w+)/.exec(style)?.[1] ?? 'static'
    const placed = position === 'absolute' || position === 'fixed'
    const offsets = placed && fromFrame ? offsetsOf(style) : null
    // A positioned box measures its children from itself; only a
    // full-frame layer measures them from the frame.
    const childrenFromFrame =
      position === 'static' ? fromFrame : placed && fromFrame && FILLS_FRAME.test(style)
    if (selfClosing || VOID_TAGS.has(tag.toLowerCase())) {
      if (offsets) placements.push({ label: labelOf('', tag), offsets })
      continue
    }
    open.push({ tag, textFrom: match.index + whole.length, childrenFromFrame, offsets })
  }
  return placements
}

function outsideInsets(offsets: Placement['offsets'], insets: GraphicProps['safeArea']): boolean {
  return (['top', 'right', 'bottom', 'left'] as const).some((side) => {
    const value = offsets[side]
    return value !== undefined && value < insets[side] - SAFE_AREA_SLACK_PX
  })
}

/** The longest run of consecutive samples with identical markup, by their times. */
function longestUnchanged(samples: readonly Sample[]): { fromMs: number; toMs: number } {
  let best = { fromMs: 0, toMs: 0 }
  let start = 0
  for (let at = 1; at <= samples.length; at += 1) {
    const first = samples[start]!
    if (at < samples.length && samples[at]!.markup === first.markup) continue
    const last = samples[at - 1]!
    if (last.atMs - first.atMs > best.toMs - best.fromMs) {
      best = { fromMs: first.atMs, toMs: last.atMs }
    }
    start = at
  }
  return best
}

/** Names the captioned frame in an issue, since the same frame without them has passed. */
export const captionsNote = (size: FrameSize): string =>
  size.captionsOn ? ' with captions on' : ''

/** What the samples of one frame size show wrong: dead air, an empty ending, a crop. */
function markupIssue(
  samples: readonly Sample[],
  size: FrameSize,
  stillMaxMs: number,
): string | null {
  const where = size.orientation === 'portrait' ? ' in portrait' : ''
  const still = longestUnchanged(samples)
  if (still.toMs - still.fromMs > stillMaxMs) {
    return `nothing changes between ${seconds(still.fromMs)} and ${seconds(still.toMs)}${where}`
  }
  const last = samples.at(-1)
  if (last && visibleText(last.markup) === '') {
    return `the last second of the graphic is empty: hold the ending${where}`
  }
  const insets = insetsFor(size)
  for (const sample of samples) {
    const outside = framePlacements(sample.markup).find((placement) =>
      outsideInsets(placement.offsets, insets),
    )
    if (outside) {
      return `${outside.label} sits outside the safe area in ${size.orientation}${captionsNote(size)}`
    }
  }
  return null
}

function runFrameSize(
  input: DryRunInput,
  size: FrameSize,
  loaded: DryRunRuntime,
): { issue: string | null; samples: Sample[] } {
  const rendered = renderSamples(input, size, loaded, sampleTimes(input.durationMs))
  if (rendered.issue !== null) return rendered
  return {
    issue: markupIssue(rendered.samples, size, input.stillMaxMs ?? GRAPHIC_STILL_MAX_MS),
    samples: rendered.samples,
  }
}

/**
 * The code's markup at each of `times` in one frame size, in the dry run's
 * sandbox: the vm context, its timeout and the per-frame limit. A failure is
 * the issue that names it, with the samples drawn before it.
 */
function renderSamples(
  input: DryRunInput,
  size: FrameSize,
  { React, sandboxReact, renderToStaticMarkup, FrameContext, oneFrameScope }: DryRunRuntime,
  times: readonly number[],
  pastEnd = false,
): { issue: string | null; samples: Sample[] } {
  const durationInFrames = Math.max(1, Math.round((input.durationMs * GRAPHIC_FPS) / 1000))
  const props: GraphicProps = { ...input.props, safeArea: insetsFor(size) }
  const scope = oneFrameScope(size, durationInFrames, GRAPHIC_FPS)
  const frameMaxMs = input.frameMaxMs ?? GRAPHIC_FRAME_MAX_MS
  const timeoutMs = input.timeoutMs ?? GRAPHIC_DRY_RUN_MAX_MS

  const sandbox: Record<string, unknown> = {}
  // The promise callbacks the code queues run before `runInContext` returns,
  // inside its timeout, not after it on the process's own queue.
  const context = vm.createContext(sandbox, { microtaskMode: 'afterEvaluate' })
  let factory: GraphicFactory
  try {
    const script = new vm.Script(
      `(function (React, Remotion, props) {\n${graphicFunctionBody(input.compiled)}\n})`,
      { filename: 'graphic.js' },
    )
    factory = script.runInContext(context) as GraphicFactory
  } catch (error) {
    return { issue: `the code does not run: ${messageOf(error)}`, samples: [] }
  }

  // Called from inside the context, so the context's timeout covers the
  // code's top level and every sample of this frame size.
  sandbox['__run'] = (): Run => {
    const samples: Sample[] = []
    let Graphic: unknown
    try {
      Graphic = factory(sandboxReact, scope, props)
    } catch (error) {
      return { samples, failure: `the code does not run: ${messageOf(error)}` }
    }
    if (typeof Graphic !== 'function') {
      return { samples, failure: 'the code does not run: Graphic is not a function' }
    }
    for (const atMs of times) {
      const at = Math.round((atMs * GRAPHIC_FPS) / 1000)
      // Past the planned length only when asked: a held graphic keeps running there.
      const frame = pastEnd ? at : Math.min(durationInFrames - 1, at)
      const started = performance.now()
      let markup: string
      try {
        markup = renderToStaticMarkup(
          React.createElement(
            FrameContext.Provider,
            { value: frame },
            React.createElement(Graphic as GraphicComponent, props),
          ),
        )
      } catch (error) {
        return {
          samples,
          failure: `the code failed at ${seconds(atMs)} (frame ${frame}) in ${size.orientation}: ${messageOf(error)}`,
        }
      }
      if (performance.now() - started > frameMaxMs) {
        return {
          samples,
          failure: `frame ${frame} (${seconds(atMs)}) did not finish in ${frameMaxMs / 1000} s in ${size.orientation}`,
        }
      }
      samples.push({ atMs, markup })
    }
    return { samples, failure: null }
  }

  let run: Run
  try {
    run = vm.runInContext('__run()', context, { timeout: timeoutMs }) as Run
  } catch (error) {
    if (!isTimeout(error)) throw error
    return {
      issue: `the ${size.orientation} dry run did not finish in ${timeoutMs / 1000} s`,
      samples: [],
    }
  }
  return { issue: run.failure, samples: run.samples }
}

/** Landscape, then portrait, then landscape above the captions; the first issue found stops the run. */
export function dryRunGraphic(input: DryRunInput): DryRunResult {
  const loaded = loadRuntime()
  const textSamples: DryRunResult['textSamples'] = { landscape: [], portrait: [] }
  const figureSamples: DryRunResult['figureSamples'] = { landscape: [], portrait: [] }
  for (const size of frameSizesFor(input.frames)) {
    const { issue, samples } = runFrameSize(input, size, loaded)
    textSamples[size.orientation] = samples.map((sample) => visibleText(sample.markup))
    figureSamples[size.orientation] = samples.map((sample) => figureText(sample.markup))
    if (issue !== null) return { issue, textSamples, figureSamples }
  }
  if (input.frames !== 'portrait') {
    const { issue } = runFrameSize(input, CAPTIONED_LANDSCAPE, loaded)
    if (issue !== null) return { issue, textSamples, figureSamples }
  }
  return { issue: null, textSamples, figureSamples }
}

/**
 * The visible text after the planned length, while the render holds the graphic
 * (the reading hold): samples at the dry run's own 250 ms steps, numbered on
 * from `firstIndex` (how many samples the dry run took), up to `untilMs`, with the
 * frame count running on past `durationMs` as it does in the render. No check of
 * its own runs on these; the dry run has passed first.
 */
export function heldTextSamples(
  input: DryRunInput,
  firstIndex: number,
  untilMs: number,
): { issue: string | null; texts: { landscape: string[]; portrait: string[] } } {
  const texts: { landscape: string[]; portrait: string[] } = { landscape: [], portrait: [] }
  const times: number[] = []
  for (let index = firstIndex; index * GRAPHIC_SAMPLE_MS <= untilMs; index += 1) {
    times.push(index * GRAPHIC_SAMPLE_MS)
  }
  if (times.length === 0) return { issue: null, texts }
  const loaded = loadRuntime()
  for (const size of frameSizesFor(input.frames)) {
    const { issue, samples } = renderSamples(input, size, loaded, times, true)
    texts[size.orientation] = samples.map((sample) => visibleText(sample.markup))
    if (issue !== null) return { issue, texts }
  }
  return { issue: null, texts }
}

/**
 * The code's markup at chosen moments in one frame size (decision 389), for
 * the browser's layout check and the review's frames: the dry run's sandbox,
 * handed the project's own brand, so the type is measured in the faces the
 * film sets it in. It runs no check of its own; the dry run has passed first.
 */
export function graphicMarkupAt(
  input: DryRunInput,
  size: FrameSize,
  times: readonly number[],
): { issue: string | null; samples: Sample[] } {
  return renderSamples(input, size, loadRuntime(), times)
}
