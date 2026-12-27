import { SHORT_RULES, TimelineSchema, ValidationError } from '@boom-busters/schemas'
import type {
  CropFocus,
  PointShotMotion,
  ShortPhase,
  ShortPictures,
  Timeline,
  TimelineMotion,
  TimelineSlot,
  WordTiming,
} from '@boom-busters/schemas'
import { withoutClipSound } from './footage'
import { graphicCueWords, pointGraphicWindow, sameGraphic } from './point-graphics'
import { pacePointShots } from './point-pictures'
import { offsetCaptions, snapToScript } from './snap'
import { evenTimings } from './teaser'

/**
 * A point Short's mini master (playbook Shorts spec section 7.2).
 *
 * Like the teaser's, it is a small complete `Timeline` on its own clock:
 * purpose-written narration, captions snapped to the script, and the board's
 * shots. Unlike the teaser's, shots are not one-per-paragraph and carry their
 * own motion and crop; each starts on a spoken word, so a cut lands on the
 * beat the narration names. The render windows it with `compileShortTimeline`
 * exactly as a teaser's.
 */

/**
 * The pseudo chapter a point Short's narration lives in. A fixed, well-formed
 * ULID (Crockford base32 spelling its purpose) that no random chapter id can
 * collide with, as `TEASER_CHAPTER_ID` is for teasers.
 */
export const POINT_CHAPTER_ID = '0P01NTP01NTP01NTP01NTP01NT'

export interface PointParagraphAudio {
  text: string
  phase: ShortPhase
  r2Key: string
  durationMs: number
  /** From the synthesis alignment; null falls back to even spacing. */
  wordTimings: WordTiming[] | null
}

export interface ResolvedPointShot {
  /** Index into the Short's caption words; the shot begins when that word does. */
  startWord: number
  slot: TimelineSlot
  crop: CropFocus
  motion: PointShotMotion
  /** A designed graphic's last cue word, as `paceGraphicShots` wrote it. */
  cueEndWord?: number
}

/** The motion a shot plays: the plan's choice on pictures, the slot's own elsewhere. */
function shotMotion(slot: TimelineSlot, motion: PointShotMotion): TimelineMotion {
  if (motion === 'punch') {
    return { kind: 'punch', scale: SHORT_RULES.punchScale, durationMs: SHORT_RULES.punchMs }
  }
  if (slot.payload.kind !== 'image' && slot.payload.kind !== 'video') return slot.motion
  if (motion === 'static') return { kind: 'static' }
  return {
    kind: 'kenburns',
    direction: motion === 'kenburns-in' ? 'in' : 'out',
    intensity: SHORT_RULES.kenburnsIntensity,
  }
}

/**
 * The narration's own clock: one segment per paragraph, `paragraphGapMs`
 * between them, and the caption words snapped to the script on that clock.
 * Exported so the shot planner indexes the very words the compile will cut on.
 */
export function layoutPointNarration(paragraphs: readonly PointParagraphAudio[]): {
  narration: Timeline['narration']
  words: Timeline['captions']['words']
  narrationEndMs: number
  bridgeStartMs: number | null
} {
  let clock = 0
  let bridgeStartMs: number | null = null
  const narration: Timeline['narration'] = []
  const words: Timeline['captions']['words'] = []

  for (const [index, paragraph] of paragraphs.entries()) {
    const startMs = clock
    narration.push({
      r2Key: paragraph.r2Key,
      startMs,
      durationMs: paragraph.durationMs,
      chapterId: POINT_CHAPTER_ID,
      paragraphIndex: index,
    })
    if (paragraph.phase === 'bridge' && bridgeStartMs === null) bridgeStartMs = startMs

    const heard = paragraph.wordTimings ?? evenTimings(paragraph.text, paragraph.durationMs)
    words.push(...offsetCaptions(snapToScript(paragraph.text, heard).captions, startMs))

    const last = index === paragraphs.length - 1
    clock = startMs + paragraph.durationMs + (last ? 0 : SHORT_RULES.paragraphGapMs)
  }
  return { narration, words, narrationEndMs: clock, bridgeStartMs }
}

export function compileShortMaster(input: {
  master: Timeline
  paragraphs: readonly PointParagraphAudio[]
  shots: readonly ResolvedPointShot[]
  bridge: { label: string; channelName: string; handle: string }
  /** The choice the plan was made with, so the compile paces it as the plan was paced. */
  pictures?: ShortPictures
}): Timeline {
  if (input.paragraphs.length === 0) {
    throw new ValidationError(
      'a point Short needs narration: no synthesised paragraphs were given',
      { field: 'paragraphs' },
    )
  }
  if (input.shots.length === 0) {
    throw new ValidationError('a point Short needs at least one shot', { field: 'shots' })
  }

  const { narration, words, narrationEndMs, bridgeStartMs } = layoutPointNarration(input.paragraphs)

  if (bridgeStartMs === null) {
    throw new ValidationError('a point Short needs a bridge paragraph', { field: 'paragraphs' })
  }

  // A plan's words are checked as given: pacing folds a short shot away, so a
  // shot past the end or not after the one before would vanish unreported.
  input.shots.forEach((shot, index) => {
    if (words[shot.startWord] === undefined) {
      throw new ValidationError(
        `shot ${index} starts at word ${shot.startWord}, but the narration has ${words.length}`,
        { field: `shots.${index}.startWord` },
      )
    }
    if (index > 0 && shot.startWord <= input.shots[index - 1]!.startWord) {
      throw new ValidationError(
        `shot ${index - 1} would last no time: shots must start on later words`,
        { field: `shots.${index}.startWord` },
      )
    }
  })

  // Graphics are paced by their words and pictures by the phrasing before any
  // slot is laid out (decisions 474 and 475).
  const shots = pacePointShots(input.shots, words, narrationEndMs, input.pictures).shots

  const starts = shots.map((shot, index) => {
    const word = words[shot.startWord]
    if (!word) {
      throw new ValidationError(
        `shot ${index} starts at word ${shot.startWord}, but the narration has ${words.length}`,
        { field: `shots.${index}.startWord` },
      )
    }
    return index === 0 ? 0 : word.startMs
  })

  // Cue words already given to each graphic, for its later appearances.
  const shown: { slot: TimelineSlot; texts: string[] }[] = []
  const slots = shots.map((shot, index): TimelineSlot => {
    const startMs = starts[index]!
    // The last picture holds past the last word, so the Short does not stop dead.
    const endMs =
      index === shots.length - 1 ? narrationEndMs + SHORT_RULES.endHoldMs : starts[index + 1]!
    if (endMs <= startMs) {
      throw new ValidationError(
        `shot ${index} would last no time: shots must start on later words`,
        { field: `shots.${index}.startWord` },
      )
    }
    const durationMs = endMs - startMs
    let payload = withoutClipSound(shot.slot.payload)
    if (payload.kind === 'graphic-code') {
      // The graphic plays on the Short's words, over the Short's shot. Its
      // planned length ends once its last cue has landed, as a long-form
      // graphic's ends near its last word: code that times its closing beats
      // from `durationMs` lands them there, and the shot holds the ending.
      const { firstWord, cueEndWord, plannedMs } = pointGraphicWindow(
        shots,
        index,
        words,
        narrationEndMs,
      )
      const before = shown.find((entry) => sameGraphic(entry.slot, shot.slot))
      const cues = graphicCueWords({
        words,
        firstWord,
        cueEndWord,
        startMs,
        earlier: before?.texts ?? [],
      })
      payload = { ...payload, words: cues, durationMs: plannedMs }
      const texts = words.slice(firstWord, cueEndWord + 1).map((word) => word.text)
      if (before) before.texts.push(...texts)
      else shown.push({ slot: shot.slot, texts })
    }
    return {
      ...shot.slot,
      payload,
      startMs,
      durationMs,
      transition: 'cut',
      motion: shotMotion(shot.slot, shot.motion),
      crop: shot.crop,
    }
  })

  const bridgeSpan = { startMs: bridgeStartMs, durationMs: narrationEndMs - bridgeStartMs }

  return TimelineSchema.parse({
    version: input.master.version,
    fps: input.master.fps,
    width: input.master.width,
    height: input.master.height,
    brand: input.master.brand,
    narration,
    music: null,
    captions: { style: input.master.captions.style, words },
    slots,
    overlays: [
      { kind: 'relatedArrow', ...bridgeSpan, props: { label: input.bridge.label } },
      {
        kind: 'subscribeBadge',
        ...bridgeSpan,
        props: { channelName: input.bridge.channelName, handle: input.bridge.handle },
      },
    ],
  })
}
