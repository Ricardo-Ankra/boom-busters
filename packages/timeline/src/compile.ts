import {
  canonicalTimelineIssues,
  CARD_MIN_MS,
  CARD_OVERLAP_MS,
  cardDurationMs,
  cardWords,
  DEFAULT_PARAGRAPH_PAUSE_MS,
  SHORT_RULES,
  TIMELINE_VERSION,
  TimelineSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  BrandKitTokens,
  Caption,
  CardCode,
  ChapterMarking,
  ChartBrief,
  ClipSound,
  GraphicCodePayload,
  GraphicScene,
  HeadlinePayload,
  MapBrief,
  MediaRef,
  MotionSpec,
  NarrationSegment,
  Overlay,
  SocialPayload,
  Timeline,
  TimelineMotion,
  TimelineSlot,
  Transition,
} from '@boom-busters/schemas'
import { anchorSlots, anchorWordRanges } from './anchor'
import type { ParagraphSpan } from './anchor'
import { buildDuckingCurve, DEFAULT_RISE_THRESHOLD_MS } from './ducking'
import { chapterCuePoints } from './music'
import { CLIP_BREATH_MS, planClipPauses, holdShortfallMs, planReadingPauses } from './reading-hold'
import type { ReadingHoldReport } from './reading-hold'

/**
 * The timeline compiler (build spec section 14.6): a pure function from an
 * approved project's parts to the canonical timeline JSON. Golden-tested —
 * the same input must produce byte-identical output forever, because a
 * timeline plus the compositions bundle is the reproducible render
 * definition. Nothing here reads a database, the clock, or randomness.
 */

// ---------------------------------------------------------------------------
// Input — plain data the assembly-runner assembles from DB rows
// ---------------------------------------------------------------------------

export interface CompileParagraph {
  chapterId: string
  chapterIndex: number
  chapterTitle: string
  paragraphIndex: number
  /** The approved take's audio. */
  r2Key: string
  durationMs: number
}

/** What the board resolved a visual slot to, ready to render. */
export interface CompileSlot {
  type:
    'stock' | 'archival' | 'still' | 'upload' | 'chart' | 'map' | 'headline' | 'graphic' | 'social'
  startMs: number
  durationMs: number
  /**
   * The sentences this slot plays under, quoted from the script. The planned
   * `startMs` is a guess made before the narration was timed; this is how the
   * compiler puts the shot on its own words (decision 255). Absent on a slot
   * whose brief predates the field, and then the planned start stands.
   */
  coversText?: string
  transition: Transition
  motion: MotionSpec
  /**
   * How long the slot must stay up after its last covered word, so the viewer
   * can read it. Set on narrated graphics and charts; absent means no hold.
   */
  holdMs?: number
  media?: {
    kind: 'image' | 'video'
    r2Key?: string
    externalUrl?: string
    /** The small preview proxy's storage key — browser player only. */
    previewR2Key?: string
    width?: number
    height?: number
    /** A clip's heard stretch: the narration stops for it after the slot's last word (decision 572). */
    sound?: ClipSound
    credit?: string
    commentary?: true
  }
  chart?: Pick<
    ChartBrief,
    'chartKind' | 'series' | 'dataRefs' | 'takeaway' | 'annotations' | 'reveal'
  >
  map?: Pick<MapBrief, 'locations' | 'route'>
  /**
   * A cited news headline, already read from the article and already checked
   * (decision 257). The compiler embeds it whole: a render six months from now
   * must not depend on the page still being online.
   */
  headline?: Omit<HeadlinePayload, 'kind'>
  /**
   * A composed graphic, embedded whole with the logo keys it draws
   * (decision 268, Plan B).
   */
  graphic?: {
    scene: GraphicScene
    logos: Record<string, { r2Key: string; width: number; height: number }>
    claimIds: string[]
  }
  /**
   * A graphic or a chart the designer wrote as code (decision 295), embedded
   * whole: the compiled component, the words it times itself to, the logo
   * library's marks by title, the claims it cites and, for a chart, its
   * series. Checked before `chart` and `graphic`: a brief that carries code
   * plays the code, whatever older design it also holds.
   */
  graphicCode?: Omit<GraphicCodePayload, 'kind'>
  /**
   * A real X post, embedded whole with its avatar and attached image already
   * resolved to storage keys (decision 284). Mirrors the headline card: the
   * card shows nothing a render six months from now could lose.
   */
  social?: Omit<SocialPayload, 'kind'>
}

export interface CompileInput {
  brand: BrandKitTokens
  /** Script order; the compiler lays them end to end on the clock. */
  paragraphs: CompileParagraph[]
  slots: CompileSlot[]
  music: { r2Key: string; durationMs?: number | null } | null
  captions: { words: Caption[]; style: 'karaoke' | 'none' }
  /** How a later chapter's start is marked (decision 457). */
  chapterMarking: ChapterMarking
  /**
   * The format's pause between paragraphs of one chapter. Absent means
   * `PARAGRAPH_GAP_MS`, which a replayed old setup relies on.
   */
  paragraphPauseMs?: number
  /** The film's title; `title` marking shows it once, at the second chapter. */
  filmTitle: string
  /**
   * Exemplar code for the chapter and title cards. The compiler adds the
   * words and the length, which depend on the title. Absent means the
   * composition's built-in card.
   */
  cardCode?: {
    chapter?: Omit<CardCode, 'words' | 'durationMs'>
    title?: Omit<CardCode, 'words' | 'durationMs'>
  }
  /**
   * A still for each chapter's card, by chapter id, for a brand whose
   * `chapterCardVariant` is `picture` (decision 572). A chapter without one
   * gets a card of its number and title alone. Any other variant ignores it.
   */
  chapterPictures?: Readonly<Record<string, MediaRef>>
  /**
   * The closing card (decision 482): the channel's mark, its name and the
   * prompt to YouTube's Subscribe button, for `CLOSING_CARD_MS` after the
   * film's last word and its last shot's hold. Absent means none, as for the
   * fixtures; assembly always asks for it.
   */
  closingCard?: { channelName: string }
  fps?: number
  width?: number
  height?: number
}

// ---------------------------------------------------------------------------
// Motion resolution
// ---------------------------------------------------------------------------

/** Ken Burns scale change per board speed. */
export const KENBURNS_INTENSITY = { slow: 0.06, medium: 0.1, fast: 0.16 } as const

/**
 * Creative direction → renderer parameters. `pan` briefs describe a path in
 * words no renderer can execute; they become a medium push-in, which reads
 * as intended motion rather than a frozen frame (v1 decision — a real pan
 * needs per-image framing data the board does not collect yet).
 */
export function resolveMotion(motion: MotionSpec, slot: CompileSlot): TimelineMotion {
  // Code animates itself (decision 295); a chart's draw-on is its own reveal's.
  if (slot.graphicCode) return { kind: 'static' }
  if (slot.chart) return { kind: slot.chart.reveal === 'draw-on' ? 'draw-on' : 'static' }
  if (slot.map) return { kind: 'static' } // AnimatedMap animates internally.
  if (slot.graphic) return { kind: 'static' }
  if (slot.social) return { kind: 'static' } // SocialPostCard animates its own settle, sweep and drift.
  switch (motion.kind) {
    case 'static':
      return { kind: 'static' }
    case 'kenburns':
      return {
        kind: 'kenburns',
        direction: motion.direction,
        intensity: KENBURNS_INTENSITY[motion.speed],
      }
    case 'pan':
      return { kind: 'kenburns', direction: 'in', intensity: KENBURNS_INTENSITY.medium }
    case 'punch':
      return { kind: 'punch', scale: SHORT_RULES.punchScale, durationMs: SHORT_RULES.punchMs }
  }
}

// ---------------------------------------------------------------------------
// The compiler
// ---------------------------------------------------------------------------

export const MASTER_FPS = 30
export const MASTER_WIDTH = 1920
export const MASTER_HEIGHT = 1080

// ---------------------------------------------------------------------------
// Breathing room (decision 215)
// ---------------------------------------------------------------------------

/** How long a chapter card holds the screen. */
export const CHAPTER_CARD_MS = CARD_MIN_MS
/** Silence between a chapter's last word and the next card's first frame. */
export const CHAPTER_LEAD_MS = 800
/**
 * The silence held after the lead when a chapter start carries no card
 * (decision 457). Lead plus hold must clear DEFAULT_RISE_THRESHOLD_MS (2000 ms,
 * ducking.ts), the shortest silence across which the music bed rises, so the
 * bed comes back up and the music turn marks the break. 1400 leaves a 200 ms
 * margin over that threshold; tune by ear.
 */
export const CHAPTER_HOLD_MS = 1400
/**
 * Narration resumes this long BEFORE the card ends: the card is still opaque
 * (its fade-out is shorter than this window's tail), so the swap to the new
 * chapter's first visual happens out of sight and the slow fade-out lands on
 * the image the new words are about — never on leftover footage.
 */
export const CHAPTER_OVERLAP_MS = CARD_OVERLAP_MS
/**
 * The cut's own breath between paragraphs; [pause] tags are the narrator's.
 *
 * 300ms proved too tight in review (2026-09-07): a statement's last word and
 * the next scene's first arrived almost together, reading as a clipped,
 * rushed transition. 700ms is a real beat — the outgoing shot holds through
 * all of it (the seam-closing pass stretches it to the next slot's start),
 * so the pause is felt on screen as a held image, not as black or a jump.
 */
export const PARAGRAPH_GAP_MS = DEFAULT_PARAGRAPH_PAUSE_MS

/**
 * A shot's floor once its end is its successor's start. Two slots quoting the
 * same sentence would otherwise compile to a zero-length flash; 1s of overlap
 * with the next shot is the cheaper error, and the next shot paints over it.
 */
export const MIN_SHOT_MS = 1000

/**
 * The closing card's screen time (decision 482): long enough to read a name
 * and a prompt, short enough to land before YouTube's own end screen.
 */
export const CLOSING_CARD_MS = 3000

export function compileTimeline(input: CompileInput): Timeline {
  return compileTimelineWithReport(input).timeline
}

export function compileTimelineWithReport(input: CompileInput): {
  timeline: Timeline
  readingHold: ReadingHoldReport
} {
  if (input.paragraphs.length === 0) {
    throw new ValidationError('a timeline needs narration — no approved takes were provided', {
      field: 'paragraphs',
    })
  }

  // Narration: measured take durations in script order, with breathing room
  // (decision 215) — a paused beat between paragraphs and, from the second
  // chapter on, a break at every chapter start: a lead + card + overlap, or a
  // lead + hold when unmarked (decision 457). The opening chapter gets none:
  // the film opens on its first word. The board planned its slots and the
  // captions were built on the gapless end-to-end clock, so each paragraph
  // records how far that old clock has shifted; every other track is moved
  // by the same piecewise-constant function. One clock, stretched in one
  // place.
  const pauseMs = input.paragraphPauseMs ?? PARAGRAPH_GAP_MS
  const narration: NarrationSegment[] = []
  const breakpoints: { oldStartMs: number; shiftMs: number }[] = []
  const overlays: Overlay[] = []
  /** Each chapter-card overlay with the paragraph it leads into. */
  const overlayParagraph: { overlay: Overlay; paragraph: number }[] = []
  /** Each later chapter's first paragraph, with its card's start when it has one. */
  const chapterBreaks = new Map<number, { cardStartMs?: number }>()
  const chapters: { id: string; title: string }[] = []
  const seenChapters = new Set<string>()
  const pictureCards = input.brand.look.chapterCardVariant === 'picture'
  /** Every chapter after the opening has a card. */
  const cardTotal = new Set(input.paragraphs.map((paragraph) => paragraph.chapterId)).size - 1
  let oldClock = 0
  let shift = 0
  for (const [paragraphIndex, paragraph] of input.paragraphs.entries()) {
    if (!seenChapters.has(paragraph.chapterId)) {
      seenChapters.add(paragraph.chapterId)
      chapters.push({ id: paragraph.chapterId, title: paragraph.chapterTitle })
      if (chapters.length > 1) {
        const leadMs = oldClock + shift + CHAPTER_LEAD_MS
        const marking = input.chapterMarking
        const hasCard = marking === 'cards' || (marking === 'title' && chapters.length === 2)
        chapterBreaks.set(paragraphIndex, hasCard ? { cardStartMs: leadMs } : {})
        switch (marking) {
          case 'cards': {
            const durationMs = cardDurationMs(paragraph.chapterTitle)
            const picture = input.chapterPictures?.[paragraph.chapterId]
            overlayParagraph.push({
              overlay: {
                kind: 'chapterCard',
                startMs: leadMs,
                durationMs,
                props: { index: paragraph.chapterIndex + 1, title: paragraph.chapterTitle },
                ...(pictureCards
                  ? {
                      pictureCard: {
                        number: chapters.length - 1,
                        total: cardTotal,
                        ...(picture ? { src: picture } : {}),
                      },
                    }
                  : input.cardCode?.chapter
                    ? {
                        code: {
                          ...input.cardCode.chapter,
                          words: cardWords(paragraph.chapterTitle),
                          durationMs,
                        },
                      }
                    : {}),
              },
              paragraph: paragraphIndex,
            })
            shift += CHAPTER_LEAD_MS + durationMs - CHAPTER_OVERLAP_MS
            break
          }
          case 'title':
            if (chapters.length === 2) {
              const durationMs = cardDurationMs(input.filmTitle)
              overlayParagraph.push({
                overlay: {
                  kind: 'titleCard',
                  startMs: leadMs,
                  durationMs,
                  props: { title: input.filmTitle },
                  ...(input.cardCode?.title
                    ? {
                        code: {
                          ...input.cardCode.title,
                          words: cardWords(input.filmTitle),
                          durationMs,
                        },
                      }
                    : {}),
                },
                paragraph: paragraphIndex,
              })
              shift += CHAPTER_LEAD_MS + durationMs - CHAPTER_OVERLAP_MS
            } else {
              shift += CHAPTER_LEAD_MS + CHAPTER_HOLD_MS
            }
            break
          case 'none':
            shift += CHAPTER_LEAD_MS + CHAPTER_HOLD_MS
            break
          default: {
            const unknown: never = marking
            throw new ValidationError(`chapterMarking is not a known marking: ${String(unknown)}`, {
              field: 'chapterMarking',
            })
          }
        }
      }
    } else {
      shift += pauseMs
    }
    breakpoints.push({ oldStartMs: oldClock, shiftMs: shift })
    oldClock += paragraph.durationMs
  }
  /** The gaps alone, before any reading pause: each paragraph's shift. */
  const gapShifts = breakpoints.map((breakpoint) => breakpoint.shiftMs)

  /** Old-clock time → how far it moved. Inclusive at paragraph starts, so a
   * slot ENDING at a boundary stretches across the inserted pause (it holds
   * under the card) and a slot STARTING there begins with its words. */
  const shiftAt = (tMs: number): number => {
    let moved = 0
    for (const breakpoint of breakpoints) {
      if (breakpoint.oldStartMs > tMs) break
      moved = breakpoint.shiftMs
    }
    return moved
  }

  // Every shot on its own words (decision 255), before anything is shifted:
  // slots, captions and paragraph spans all share the gapless board clock, so
  // the anchoring reads one clock and the shift below moves the result.
  const spans: ParagraphSpan[] = []
  let spanClock = 0
  for (const paragraph of input.paragraphs) {
    spans.push({ startMs: spanClock, endMs: spanClock + paragraph.durationMs })
    spanClock += paragraph.durationMs
  }
  const anchoredSlots = anchorSlots(input.slots, input.captions.words, spans)
  const ranges = anchorWordRanges(input.slots, input.captions.words, spans)

  // The reading pause: a graphic whose next shot would cut away too soon after
  // its last word makes the narration wait. Planned on the gap-only clock above,
  // then merged into the same breakpoints, so slots, captions and music follow.
  const { pauses, report: readingHold } = planReadingPauses({
    slots: anchoredSlots,
    ranges,
    words: input.captions.words,
    spans,
    shiftAt,
    chapterBreaks,
    withinChapterCapMs: DEFAULT_RISE_THRESHOLD_MS - pauseMs - 1,
  })
  // A clip with sound stops the narration the same way (decision 572).
  const clips = planClipPauses({
    slots: anchoredSlots,
    ranges,
    words: input.captions.words,
    spans,
  })
  pauses.push(...clips)
  for (const pause of pauses) {
    const existing = breakpoints.findIndex((breakpoint) => breakpoint.oldStartMs === pause.cutMs)
    let from = existing
    if (existing === -1) {
      const before = shiftAt(pause.cutMs)
      from = breakpoints.findIndex((breakpoint) => breakpoint.oldStartMs > pause.cutMs)
      if (from === -1) from = breakpoints.length
      breakpoints.splice(from, 0, { oldStartMs: pause.cutMs, shiftMs: before })
    }
    for (let k = from; k < breakpoints.length; k += 1) breakpoints[k]!.shiftMs += pause.pauseMs
  }

  // Narration: one segment per paragraph, or one per piece where a pause cuts it.
  // A piece after a cut plays from inside its take (`trimStartMs`).
  const midCuts = [
    ...new Set(pauses.filter((pause) => !pause.paragraphEnd).map((pause) => pause.cutMs)),
  ].sort((a, b) => a - b)
  for (const [index, paragraph] of input.paragraphs.entries()) {
    const span = spans[index]!
    const cuts = midCuts.filter((cut) => cut > span.startMs && cut < span.endMs)
    const edges = [span.startMs, ...cuts, span.endMs]
    for (let k = 0; k < edges.length - 1; k += 1) {
      const pieceStart = edges[k]!
      narration.push({
        r2Key: paragraph.r2Key,
        startMs: pieceStart + shiftAt(pieceStart),
        durationMs: edges[k + 1]! - pieceStart,
        ...(pieceStart > span.startMs ? { trimStartMs: pieceStart - span.startMs } : {}),
        chapterId: paragraph.chapterId,
        paragraphIndex: paragraph.paragraphIndex,
      })
    }
  }
  // A chapter card waits out any pause that falls before its chapter starts.
  for (const { overlay, paragraph } of overlayParagraph) {
    const startMs = spans[paragraph]!.startMs
    overlays.push({
      ...overlay,
      startMs: overlay.startMs + shiftAt(startMs) - gapShifts[paragraph]!,
    })
  }

  const slots: TimelineSlot[] = anchoredSlots.map((slot, index) => {
    const motion = resolveMotion(slot.motion, slot)
    // Start and end shift independently: a slot spanning an inserted pause
    // stretches to keep covering the same words.
    const startMs = slot.startMs + shiftAt(slot.startMs)
    const endMs = slot.startMs + slot.durationMs + shiftAt(slot.startMs + slot.durationMs)
    const base = {
      type: slot.type,
      startMs,
      durationMs: endMs - startMs,
      transition: slot.transition,
      motion,
    }
    // Before the chart and the scene: a brief with code plays the code
    // (decision 295). The slot's own type passes through as it is.
    if (slot.graphicCode) {
      return { ...base, payload: { kind: 'graphic-code' as const, ...slot.graphicCode } }
    }
    if (slot.chart) {
      return { ...base, payload: { kind: 'chart' as const, ...slot.chart } }
    }
    if (slot.map) {
      return { ...base, payload: { kind: 'map' as const, ...slot.map } }
    }
    if (slot.headline) {
      return { ...base, payload: { kind: 'headline' as const, ...slot.headline } }
    }
    if (slot.graphic) {
      return { ...base, payload: { kind: 'graphic' as const, ...slot.graphic } }
    }
    if (slot.social) {
      return { ...base, payload: { kind: 'social' as const, ...slot.social } }
    }
    if (!slot.media) {
      throw new ValidationError(
        `slot ${index} (${slot.type}) has no media and no drawn-card data — placeholders must ` +
          'be excluded before compiling',
        { field: `slots.${index}` },
      )
    }
    const src = {
      ...(slot.media.r2Key !== undefined ? { r2Key: slot.media.r2Key } : {}),
      ...(slot.media.externalUrl !== undefined ? { externalUrl: slot.media.externalUrl } : {}),
      ...(slot.media.previewR2Key !== undefined ? { previewR2Key: slot.media.previewR2Key } : {}),
    }
    const note = {
      ...(slot.media.credit !== undefined ? { credit: slot.media.credit } : {}),
      ...(slot.media.commentary ? { commentary: true as const } : {}),
    }
    if (slot.media.kind === 'video') {
      return { ...base, payload: { kind: 'video' as const, src, muted: true as const, ...note } }
    }
    return {
      ...base,
      payload: {
        kind: 'image' as const,
        src,
        ...(slot.media.width !== undefined ? { width: slot.media.width } : {}),
        ...(slot.media.height !== undefined ? { height: slot.media.height } : {}),
        ...note,
      },
    }
  })
  const clipSlots = clips.map((clip) => ({ clip, slot: slots[clip.slotIndex]! }))

  /**
   * Close the seams: a shot holds the screen until the next shot's words
   * begin, and ends there.
   *
   * The stretch-across-a-pause above only works when a slot's old end sits
   * EXACTLY on the paragraph boundary the pause was inserted at. The board's
   * plan routinely leaves 40-440ms of rounding seam between consecutive
   * slots (paragraph timing vs shot timing), so the slot before a boundary
   * misses the breakpoint, takes the smaller shift, and the inserted pause
   * opens the seam into visible black — 300ms mid-chapter, over a second of
   * it before a chapter card fades in (production preview, 2026-09-07:
   * 17 of 86 boundaries).
   *
   * Since decision 255 this settles ENDS as well as gaps: anchoring can move
   * a shot back onto its sentence, which lands it inside the shot before it,
   * and the outgoing shot has to give way to the words rather than paint over
   * them. Planned durations therefore survive only on the film's last shot;
   * everywhere else a shot lasts exactly as long as its narration does.
   */
  const holds = new Map<TimelineSlot, { holdMs: number; lastWordAtMs: number }>()
  slots.forEach((slot, index) => {
    const holdMs = anchoredSlots[index]!.holdMs
    const range = ranges[index]
    if (holdMs === undefined || !range) return
    const last = input.captions.words[range.last]
    if (last) holds.set(slot, { holdMs, lastWordAtMs: last.startMs + shiftAt(last.startMs) })
  })
  slots.sort((a, b) => a.startMs - b.startMs)
  for (let i = 0; i < slots.length - 1; i += 1) {
    const slot = slots[i]!
    const nextStartMs = slots[i + 1]!.startMs
    slot.durationMs = Math.max(MIN_SHOT_MS, nextStartMs - slot.startMs)
  }
  // Nothing can hold the screen before the first shot. A narrator who breathes
  // in before the first word would otherwise open the film on the background
  // colour, so the opening shot keeps the start the plan gave it (usually
  // zero) even when its own words begin a moment later.
  const opening = slots[0]
  if (opening !== undefined) {
    const plannedMs = Math.min(...input.slots.map((slot) => slot.startMs))
    const openedMs = plannedMs + shiftAt(plannedMs)
    if (opening.startMs > openedMs) {
      opening.durationMs += opening.startMs - openedMs
      opening.startMs = openedMs
    }
  }

  // The film's last graphic has no next shot to wait for, so it simply stays up
  // until its last word has had its hold. Nothing caps this: nothing follows.
  const closing = slots[slots.length - 1]
  const closingHold = closing === undefined ? undefined : holds.get(closing)
  if (closing !== undefined && closingHold !== undefined) {
    closing.durationMs += holdShortfallMs(
      closingHold.lastWordAtMs,
      closing.startMs + closing.durationMs,
      closingHold.holdMs,
    )
  }

  // The closing card (decision 482) follows the last word and the last shot's
  // hold, whichever ends later. The last shot holds on under it: the card
  // fades in over the picture, and the clock (narration and slots) needs
  // something to run to.
  if (input.closingCard && closing !== undefined) {
    const lastWordEndMs = Math.max(
      ...narration.map((segment) => segment.startMs + segment.durationMs),
    )
    const startMs = Math.max(lastWordEndMs, closing.startMs + closing.durationMs)
    const name = input.closingCard.channelName.trim()
    if (name !== '') {
      overlays.push({
        kind: 'followCard',
        startMs,
        durationMs: CLOSING_CARD_MS,
        props: { channelName: name.length <= 80 ? name : `${name.slice(0, 79).trimEnd()}…` },
      })
      closing.durationMs = startMs + CLOSING_CARD_MS - closing.startMs
    }
  }

  // Each heard clip on its slot's own clock, once every start has settled. The
  // picture leads into the heard stretch, so the words land on moving lips.
  const heardSpans: { startMs: number; durationMs: number }[] = []
  for (const { clip, slot } of clipSlots) {
    if (slot.payload.kind !== 'video') continue
    const startMs = clip.cutMs + shiftAt(clip.cutMs - 1) + CLIP_BREATH_MS
    const atMs = startMs - slot.startMs
    slot.payload = {
      ...slot.payload,
      trimStartMs: Math.max(0, clip.sound.fromMs - atMs),
      heard: { atMs, ...clip.sound },
    }
    heardSpans.push({ startMs, durationMs: clip.sound.durationMs })
  }

  const music = input.music
    ? {
        r2Key: input.music.r2Key,
        ...(input.music.durationMs ? { durationMs: input.music.durationMs } : {}),
        gainDb: input.brand.music.bedGainDb,
        duckingCurve: buildDuckingCurve([...narration, ...heardSpans], {
          bedGainDb: input.brand.music.bedGainDb,
          duckDepthDb: input.brand.music.duckDepthDb,
        }),
        cuePoints: chapterCuePoints({ narration, overlays, chapters }),
      }
    : null

  // Caption words ride their paragraph's shift. A word never straddles a
  // paragraph, so one lookup at its start moves every field.
  const captions = {
    style: input.captions.style,
    words: input.captions.words.map((word) => {
      const moved = shiftAt(word.startMs)
      return {
        ...word,
        startMs: word.startMs + moved,
        endMs: word.endMs + moved,
        timestampMs: word.timestampMs === null ? null : word.timestampMs + moved,
      }
    }),
  }

  const timeline = TimelineSchema.parse({
    version: TIMELINE_VERSION,
    fps: input.fps ?? MASTER_FPS,
    width: input.width ?? MASTER_WIDTH,
    height: input.height ?? MASTER_HEIGHT,
    brand: input.brand,
    narration,
    music,
    captions,
    slots,
    overlays,
    chapters,
  })

  const issues = canonicalTimelineIssues(timeline)
  if (issues.length > 0) {
    throw new ValidationError(
      `compiled timeline contains materialised URLs (${issues.join(', ')}) — the canonical ` +
        'form stores keys only',
      { field: issues[0] ?? 'timeline' },
    )
  }

  return { timeline, readingHold }
}
