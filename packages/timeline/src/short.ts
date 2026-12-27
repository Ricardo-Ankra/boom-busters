import { canonicalTimelineIssues, TimelineSchema, ValidationError } from '@boom-busters/schemas'
import type {
  Caption,
  NarrationSegment,
  Overlay,
  Timeline,
  TimelineSlot,
} from '@boom-busters/schemas'
import { buildDuckingCurve } from './ducking'
import { heardSpans, withoutClipSound } from './footage'
import { POINT_CHAPTER_ID } from './point'

/**
 * The Short compiler (build spec section 7.2 item 7): a pure function from a
 * compiled MASTER timeline plus a segment reference to a vertical timeline.
 *
 * It slices rather than recompiles, and that is the point: the master already
 * carries everything a Short needs in its final, paid-for form — measured
 * narration audio, captions snapped to the script, visuals whose bytes were
 * ingested into R2 at assembly. Re-deriving any of that from board rows would
 * re-run work and could drift from what the human approved in the preview.
 * Re-framing 16:9 media into the 9:16 canvas is the composition's job
 * (cover-crop), not the compiler's.
 *
 * Golden-tested like the master compiler: same input, byte-identical output,
 * forever.
 */

export const SHORT_WIDTH = 1080
export const SHORT_HEIGHT = 1920

/**
 * YouTube treats vertical videos up to 3 minutes as Shorts (the limit rose
 * from 60 s in October 2024). Anything longer would silently upload as a
 * regular video, so a too-long segment is a compile error, not a warning.
 */
export const SHORT_MAX_DURATION_MS = 180_000

/** The CTA ending card's screen time, mirroring the chapter card's 2600 ms. */
export const END_CTA_MS = 2600

export const DEFAULT_CTA_TEXT = 'The full story is on the channel'

/**
 * A point Short's ending (decision 479): the end card over the bridge. The
 * Short ends on it; the follow card is the long form's closing graphic, never
 * a Short's (decision 481).
 */
export const END_CARD_LABEL = 'Watch the full video'

/** What the end card says about the long form, read by the caller at render time. */
export interface ShortEndCardInput {
  /** The long form's title: its Publish title when set, else the project's. */
  title: string
  /** The chapters the bridge promises, numbered from 1; three are shown at most. */
  chapters: { number: number; title: string }[]
  runtimeMs: number | null
}

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`

/** The longest a Short may run and still show footage somebody else owns. */
export const CLAIMABLE_SHORT_MAX_MS = 60_000

/** chapterId + paragraph range — the `shorts.segmentRef` column's shape. */
export interface ShortSegmentRef {
  chapterId: string
  fromParagraph: number
  toParagraph: number
}

export interface ShortCompileInput {
  /** The canonical (keys-only) master timeline the preview gate approved. */
  master: Timeline
  segmentRef: ShortSegmentRef
  /**
   * `loop`: the Short just ends and YouTube's player wraps to the start —
   * expressed as the absence of an ending overlay. `cta`: an endCta overlay
   * covers the final moments pointing viewers at the full video. `bridge`
   * (point Shorts): no card; the window's relatedArrow and subscribeBadge
   * overlays ride along, re-clocked.
   */
  ending: 'loop' | 'cta' | 'bridge'
  /** The shorts-style bed the caller picked from the music library. */
  music: { r2Key: string } | null
  ctaText?: string
  /**
   * The Short's own captions setting (decision 326), never the master's: a
   * long-form video without burned-in captions still cuts captioned Shorts.
   * Absent means on, the Shorts default.
   */
  captions?: boolean
  /**
   * `bridge` only (decision 479): with it, the bridge's arrow and badge give
   * way to the full-frame end card, which the Short ends on (decision 481).
   * Absent keeps the overlays as the master carries them.
   */
  endCard?: ShortEndCardInput
}

/**
 * Whether the master still carries every paragraph the Short references
 * (decision 300). False for an excerpt cut from an earlier script: the
 * master was rebuilt from a rewritten script, its chapter ids changed, and
 * the segment the row names no longer exists anywhere to slice.
 */
export function segmentInMaster(master: Timeline, segmentRef: ShortSegmentRef): boolean {
  if (segmentRef.toParagraph < segmentRef.fromParagraph) return false
  // A reading pause can split a paragraph into several pieces: count paragraphs, not pieces.
  const found = new Set(
    master.narration
      .filter(
        (segment) =>
          segment.chapterId === segmentRef.chapterId &&
          segment.paragraphIndex >= segmentRef.fromParagraph &&
          segment.paragraphIndex <= segmentRef.toParagraph,
      )
      .map((segment) => segment.paragraphIndex),
  ).size
  return found === segmentRef.toParagraph - segmentRef.fromParagraph + 1
}

/** What the owner is told about an excerpt the master can no longer serve. */
export const STALE_EXCERPT =
  'This excerpt was cut from an earlier script: its narration is no longer in the master. ' +
  'Run the Shorts stage again to cut fresh ones.'

/**
 * A point Short's ending (decision 479): the end card over the span the
 * bridge's overlays held (the bridge paragraph). The channel's name is the
 * badge's, as the master stored it.
 */
function pointEnding(
  bridge: readonly Overlay[],
  card: ShortEndCardInput,
  master: Timeline,
): Overlay[] {
  const startMs = Math.min(...bridge.map((overlay) => overlay.startMs))
  const endMs = Math.max(...bridge.map((overlay) => overlay.startMs + overlay.durationMs))
  const named = bridge.find(
    (overlay) => overlay.kind === 'subscribeBadge' || overlay.kind === 'endCard',
  )
  const channelName = clip(
    (named && 'channelName' in named.props ? named.props.channelName : '') ||
      master.brand.identity?.name ||
      'Boom & Busters',
    80,
  )
  return [
    {
      kind: 'endCard',
      startMs,
      durationMs: endMs - startMs,
      props: {
        channelName,
        title: clip(card.title.trim() || channelName, 140),
        chapters: card.chapters
          .filter((chapter) => chapter.title.trim() !== '')
          .slice(0, 3)
          .map((chapter) => ({ number: chapter.number, title: clip(chapter.title, 120) })),
        runtimeMs: card.runtimeMs,
        label: END_CARD_LABEL,
      },
    },
  ]
}

export function compileShortTimeline(input: ShortCompileInput): Timeline {
  const { master, segmentRef } = input

  const materialised = canonicalTimelineIssues(master)
  if (materialised.length > 0) {
    throw new ValidationError(
      `the master timeline passed to the Short compiler contains materialised URLs ` +
        `(${materialised.join(', ')}) — slice the canonical stored form, never a render copy`,
      { field: materialised[0] ?? 'master' },
    )
  }

  if (segmentRef.toParagraph < segmentRef.fromParagraph) {
    throw new ValidationError(
      `segment paragraph range is inverted (${segmentRef.fromParagraph}..${segmentRef.toParagraph})`,
      { field: 'segmentRef' },
    )
  }

  // The window on the master clock: the chosen paragraphs' narration bounds.
  const segments = master.narration
    .filter(
      (segment) =>
        segment.chapterId === segmentRef.chapterId &&
        segment.paragraphIndex >= segmentRef.fromParagraph &&
        segment.paragraphIndex <= segmentRef.toParagraph,
    )
    .sort((a, b) => a.startMs - b.startMs)

  const expected = segmentRef.toParagraph - segmentRef.fromParagraph + 1
  // A paragraph the reading pause split has several pieces: count paragraphs, not pieces.
  const paragraphsFound = new Set(segments.map((segment) => segment.paragraphIndex)).size
  if (paragraphsFound !== expected) {
    throw new ValidationError(
      `the master timeline has ${paragraphsFound} of the ${expected} narration segment(s) the ` +
        `Short references (chapter ${segmentRef.chapterId}, paragraphs ` +
        `${segmentRef.fromParagraph}..${segmentRef.toParagraph})`,
      { field: 'segmentRef' },
    )
  }

  const windowStart = segments[0]!.startMs
  const spokenEnd = Math.max(...segments.map((segment) => segment.startMs + segment.durationMs))
  // A point Short holds its last picture past its last word, so a window that
  // reaches that word runs on to where the picture ends. A master stored before
  // the hold ends its pictures with its words, and compiles as it did.
  const holds =
    segmentRef.chapterId === POINT_CHAPTER_ID &&
    master.narration.every((segment) => segment.startMs + segment.durationMs <= spokenEnd)
  const windowEnd = holds
    ? Math.max(spokenEnd, ...master.slots.map((slot) => slot.startMs + slot.durationMs))
    : spokenEnd
  const durationMs = windowEnd - windowStart

  if (durationMs > SHORT_MAX_DURATION_MS) {
    throw new ValidationError(
      `the segment runs ${Math.round(durationMs / 1000)} s — longer than the ` +
        `${SHORT_MAX_DURATION_MS / 1000} s YouTube Shorts limit. Narrow the paragraph range.`,
      { field: 'segmentRef' },
    )
  }

  const narration: NarrationSegment[] = segments.map((segment) => ({
    r2Key: segment.r2Key,
    startMs: segment.startMs - windowStart,
    durationMs: segment.durationMs,
    chapterId: segment.chapterId,
    paragraphIndex: segment.paragraphIndex,
    ...(segment.trimStartMs === undefined ? {} : { trimStartMs: segment.trimStartMs }),
  }))

  // Captions: the window's words, re-clocked. Snap built them inside their
  // paragraph's span, so filtering on startMs is exact, not approximate.
  const words: Caption[] = master.captions.words
    .filter((word) => word.startMs >= windowStart && word.startMs < windowEnd)
    .map((word) => ({
      ...word,
      startMs: word.startMs - windowStart,
      endMs: Math.min(word.endMs - windowStart, durationMs),
      timestampMs:
        word.timestampMs === null ? null : Math.min(word.timestampMs - windowStart, durationMs),
    }))

  // Slots: everything overlapping the window, clipped to it. A video clipped
  // at the front starts deeper into its source so the visible frames match
  // what played at that moment of the master.
  const slots: TimelineSlot[] = master.slots
    .filter((slot) => slot.startMs < windowEnd && slot.startMs + slot.durationMs > windowStart)
    .map((slot) => {
      const clipFront = Math.max(0, windowStart - slot.startMs)
      const startMs = Math.max(0, slot.startMs - windowStart)
      const endMs = Math.min(slot.startMs + slot.durationMs, windowEnd) - windowStart
      // A window that opens or closes inside the heard stretch would play part
      // of a sentence, so there the clip is silent (decision 582).
      const [heard] = heardSpans([slot])
      const cutHeard =
        heard !== undefined &&
        (heard.startMs < windowStart || heard.startMs + heard.durationMs > windowEnd)
      const kept = cutHeard ? withoutClipSound(slot.payload) : slot.payload
      const payload =
        kept.kind === 'video' && clipFront > 0
          ? {
              ...kept,
              trimStartMs: (kept.trimStartMs ?? 0) + clipFront,
              ...(kept.heard
                ? { heard: { ...kept.heard, atMs: kept.heard.atMs - clipFront } }
                : {}),
            }
          : kept
      return { ...slot, startMs, durationMs: endMs - startMs, payload }
    })

  if (slots.length === 0) {
    throw new ValidationError(
      'no visual slot overlaps the segment window — the master timeline should cover its ' +
        'whole clock, so this points at a broken master, not a bad segment choice',
      { field: 'segmentRef' },
    )
  }

  // YouTube blocks a Short of more than a minute worldwide while a claim on it is
  // active, so footage the film only discusses stays out of one (decision 582).
  if (
    durationMs > CLAIMABLE_SHORT_MAX_MS &&
    slots.some((slot) => 'commentary' in slot.payload && slot.payload.commentary)
  ) {
    throw new ValidationError(
      `this excerpt runs ${Math.round(durationMs / 1000)} s and shows footage somebody else owns. ` +
        'YouTube blocks a Short over 60 s while a claim is open. Choose a shorter excerpt, or one without that shot.',
      { field: 'segmentRef' },
    )
  }

  // Chapter cards and lower thirds are 16:9 furniture; a Short is visuals
  // and captions. The only overlay is the CTA ending, when asked for, or a
  // point Short's two bridge graphics, clipped and re-clocked to the window.
  const windowOverlays: Overlay[] =
    input.ending === 'cta'
      ? [
          {
            kind: 'endCta',
            startMs: Math.max(0, durationMs - END_CTA_MS),
            durationMs: Math.min(END_CTA_MS, durationMs),
            props: { text: input.ctaText ?? DEFAULT_CTA_TEXT },
          },
        ]
      : input.ending === 'bridge'
        ? master.overlays
            .filter(
              (overlay) =>
                (overlay.kind === 'relatedArrow' ||
                  overlay.kind === 'subscribeBadge' ||
                  overlay.kind === 'endCard') &&
                overlay.startMs < windowEnd &&
                overlay.startMs + overlay.durationMs > windowStart,
            )
            .map((overlay) => {
              const startMs = Math.max(0, overlay.startMs - windowStart)
              const endMs = Math.min(overlay.startMs + overlay.durationMs, windowEnd) - windowStart
              return { ...overlay, startMs, durationMs: endMs - startMs }
            })
        : []

  const overlays =
    input.ending === 'bridge' && input.endCard && windowOverlays.length > 0
      ? pointEnding(windowOverlays, input.endCard, master)
      : windowOverlays

  // The bed is the caller's pick (shorts style, not the documentary bed);
  // the curve is rebuilt for the re-clocked narration with the same brand
  // gains the master used — one ducking behaviour across both formats.
  const music = input.music
    ? {
        r2Key: input.music.r2Key,
        gainDb: master.brand.music.bedGainDb,
        duckingCurve: buildDuckingCurve([...narration, ...heardSpans(slots)], {
          bedGainDb: master.brand.music.bedGainDb,
          duckDepthDb: master.brand.music.duckDepthDb,
        }),
        cuePoints: [{ tMs: 0, style: 'start' }],
      }
    : null

  const timeline = TimelineSchema.parse({
    version: master.version,
    fps: master.fps,
    width: SHORT_WIDTH,
    height: SHORT_HEIGHT,
    brand: master.brand,
    narration,
    music,
    captions: { words, style: input.captions === false ? 'none' : 'karaoke' },
    slots,
    overlays,
  })

  const issues = canonicalTimelineIssues(timeline)
  if (issues.length > 0) {
    throw new ValidationError(
      `compiled Short timeline contains materialised URLs (${issues.join(', ')})`,
      { field: issues[0] ?? 'timeline' },
    )
  }

  return timeline
}
