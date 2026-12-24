import {
  CLIP_SOUND_SHARE_MAX,
  GRAPHIC_EMPTY_OPENING_MS,
  openingPaceOf,
} from '@boom-busters/schemas'
import type { ChannelFormat, ShotBrief, SlotCandidate, Timeline } from '@boom-busters/schemas'
import { MAP_LABEL_MAX, mapIssues, mapLabel } from '@boom-busters/compositions/geo'
import { timecode } from './visuals-reuse'

/**
 * What a whole film gets wrong that no single card shows (decision 573).
 *
 * Read twice: on the board, where a picture can still be changed, and on the
 * Assemble screen, from the compiled timeline, before a render is paid for.
 * Every line is a note the producer may accept, except the two faults
 * `openingFault` names.
 */

export interface FilmShot {
  type: string
  startMs: number
  durationMs: number
}

const DRAWN = new Set(['chart', 'map', 'graphic'])
const seconds = (ms: number) => (ms / 1000).toFixed(1)
const list = (items: readonly string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

// ---------------------------------------------------------------------------
// Pace
// ---------------------------------------------------------------------------

/** The pace a told story aims at where its format sets none of its own. */
export const DOCUMENTARY_PACE = { openingMs: 60_000, openingShot: 2.5, bodyShot: 5 } as const
/** How far over its target an average may run before it is worth a note. */
const PACE_SLACK = 1.3

export interface FilmPace {
  /** Seconds a shot in the opening aims at, over the film's first `openingMs`. */
  openingShot: number | null
  openingMs: number
  bodyShot: number | null
}

/** The format's own pace; a documentary that sets none is held to the house one. */
export function filmPace(
  format: Pick<ChannelFormat, 'openingWindowSeconds' | 'openingShotSeconds' | 'bodyShotSeconds'>,
  documentary: boolean,
): FilmPace {
  const opening = openingPaceOf(format)
  return {
    openingMs: opening?.windowMs ?? DOCUMENTARY_PACE.openingMs,
    openingShot: opening?.shotSeconds ?? (documentary ? DOCUMENTARY_PACE.openingShot : null),
    bodyShot: format.bodyShotSeconds ?? (documentary ? DOCUMENTARY_PACE.bodyShot : null),
  }
}

const mean = (shots: readonly FilmShot[]) =>
  shots.reduce((total, shot) => total + shot.durationMs, 0) / shots.length

/** A slow opening and a slow body, one note each, with the shots that hold longest. */
export function slowPaceNotes(shots: readonly FilmShot[], pace: FilmPace): string[] {
  const notes: string[] = []
  const say = (what: string, group: readonly FilmShot[], target: number | null) => {
    if (target === null || group.length < 4) return
    const average = mean(group)
    if (average <= target * 1000 * PACE_SLACK) return
    const longest = [...group]
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, 3)
      .sort((a, b) => a.startMs - b.startMs)
      .map((shot) => `${timecode(shot.startMs)} (${seconds(shot.durationMs)} s)`)
    notes.push(
      `${what} averages ${seconds(average)} s a shot against ${target} s; the longest are at ${list(longest)}`,
    )
  }
  const opening = pace.openingShot === null ? 0 : pace.openingMs
  say(
    'the opening',
    shots.filter((shot) => shot.startMs < opening),
    pace.openingShot,
  )
  say(
    'the film after the opening',
    shots.filter((shot) => shot.startMs >= opening),
    pace.bodyShot,
  )
  return notes
}

// ---------------------------------------------------------------------------
// Shot mix
// ---------------------------------------------------------------------------

/** The most of a film its drawn shots may take; the planner aims at a fifth. */
export const DRAWN_SHARE_NOTE = 1 / 3

export function drawnShareNotes(shots: readonly FilmShot[]): string[] {
  const total = shots.reduce((sum, shot) => sum + shot.durationMs, 0)
  if (total === 0) return []
  const drawn = shots
    .filter((shot) => DRAWN.has(shot.type))
    .reduce((sum, shot) => sum + shot.durationMs, 0)
  const share = drawn / total
  return share <= DRAWN_SHARE_NOTE
    ? []
    : [
        `charts, maps and graphics take ${Math.round(share * 100)}% of the film; about 20% leaves room for people and places`,
      ]
}

/** A set may carry this share of the film's shots, and always at least `SET_SHOTS_MIN`. */
const SET_SHOTS_SHARE = 1 / 15
const SET_SHOTS_MIN = 6

export function crowdedSetNotes(briefs: readonly (ShotBrief | null)[]): string[] {
  const counts = new Map<string, number>()
  for (const brief of briefs) {
    if (brief?.type !== 'still' || !brief.set) continue
    counts.set(brief.set, (counts.get(brief.set) ?? 0) + 1)
  }
  const most = Math.max(SET_SHOTS_MIN, Math.floor(briefs.length * SET_SHOTS_SHARE))
  return [...counts]
    .filter(([, count]) => count > most)
    .sort((a, b) => b[1] - a[1])
    .map(([set, count]) => `${count} shots happen in ${set}; move some to another place`)
}

/** The clips that are heard, against the share of the film they may take. */
export function heardShareNotes(shots: readonly FilmShot[], heardMs: readonly number[]): string[] {
  const heard = heardMs.reduce((sum, ms) => sum + ms, 0)
  const total = shots.reduce((sum, shot) => sum + shot.durationMs, 0)
  if (total === 0 || heard / total <= CLIP_SOUND_SHARE_MAX) return []
  return [
    `clips with their own sound take ${Math.round((heard / total) * 100)}% of the film; keep them under ${CLIP_SOUND_SHARE_MAX * 100}%`,
  ]
}

// ---------------------------------------------------------------------------
// Single shots, said with their time
// ---------------------------------------------------------------------------

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[’']/g, '')
    .match(/[\p{L}\p{N}.,€$£%]*[\p{L}\p{N}%]/gu) ?? []

/** The shortest run of the narrator's own words that counts as retyping them. */
const RETYPED_RUN = 3
/** The share of its sentence a graphic may set in type. */
export const RETYPED_SHARE_NOTE = 0.6

/** How much of the narration a graphic sets in type: its facts found word for word in the sentence. */
export function retypedShare(coversText: string, shown: readonly string[]): number {
  const said = words(coversText)
  if (said.length === 0) return 0
  const typed = new Set<number>()
  for (const line of shown.map(words)) {
    if (line.length < RETYPED_RUN) continue
    for (let at = 0; at + line.length <= said.length; at += 1) {
      if (line.every((word, offset) => said[at + offset] === word)) {
        line.forEach((_, offset) => typed.add(at + offset))
      }
    }
  }
  return typed.size / said.length
}

export interface BriefedShot extends FilmShot {
  brief: ShotBrief | null
}

/** Notes on single drawn shots: a map's labels, a graphic that retypes or opens empty. */
export function drawnShotNotes(shots: readonly BriefedShot[], documentary: boolean): string[] {
  return shots.flatMap(({ brief, startMs }) => {
    const at = timecode(startMs)
    if (brief?.type === 'map') {
      return mapIssues(brief.locations).map((issue) => `the map at ${at}: ${issue}`)
    }
    if (brief?.type !== 'graphic' && brief?.type !== 'chart') return []
    const notes: string[] = []
    const shown = brief.code?.facts.map((fact) => fact.text) ?? []
    if (
      documentary &&
      brief.type === 'graphic' &&
      retypedShare(brief.coversText, shown) >= RETYPED_SHARE_NOTE
    ) {
      notes.push(
        `the graphic at ${at} mostly sets the narrator's own sentence in type; show a picture, or draw what the sentence compares`,
      )
    }
    if ((brief.code?.emptyMs ?? 0) >= GRAPHIC_EMPTY_OPENING_MS) {
      notes.push(
        `the ${brief.type} at ${at} is nearly empty for its first ${seconds(brief.code!.emptyMs!)} s; redesign it`,
      )
    }
    return notes
  })
}

/** One map drawn twice: the same places, in any order. */
export function repeatedMapNotes(shots: readonly BriefedShot[]): string[] {
  const maps = new Map<string, { places: string; times: number[] }>()
  for (const { brief, startMs } of shots) {
    if (brief?.type !== 'map') continue
    const key = brief.locations
      .map(({ lat, lon }) => `${lat.toFixed(1)},${lon.toFixed(1)}`)
      .sort()
      .join(';')
    const places = list(brief.locations.map(({ label }) => mapLabel(label).slice(0, MAP_LABEL_MAX)))
    const entry = maps.get(key) ?? { places, times: [] }
    entry.times.push(startMs)
    maps.set(key, entry)
  }
  return [...maps.values()]
    .filter(({ times }) => times.length > 1)
    .map(
      ({ places, times }) =>
        `the map of ${places} plays ${times.length} times, at ${list(times.map(timecode))}; keep one`,
    )
}

// ---------------------------------------------------------------------------
// The two readings
// ---------------------------------------------------------------------------

/** What the board says about the whole film. */
export function boardFilmNotes(input: {
  shots: readonly (BriefedShot & { candidates: readonly SlotCandidate[] })[]
  format: Parameters<typeof filmPace>[0]
  documentary: boolean
}): string[] {
  const { shots, documentary } = input
  const heard = shots.flatMap((shot) => {
    const sound = shot.candidates.find((candidate) => candidate.chosen)?.sound
    return sound ? [sound.durationMs] : []
  })
  return [
    ...slowPaceNotes(shots, filmPace(input.format, documentary)),
    ...(documentary ? drawnShareNotes(shots) : []),
    ...(documentary ? crowdedSetNotes(shots.map((shot) => shot.brief)) : []),
    ...heardShareNotes(shots, heard),
    ...repeatedMapNotes(shots),
    ...drawnShotNotes(shots, documentary),
  ]
}

/**
 * Clips the board set to be heard that the compiled film plays silent. The
 * compiler needs the shot's own words to stop after and a sentence to come
 * back to, so a shot cut short by the next one, or on the film's last words,
 * keeps the narrator talking over it.
 */
export function silencedClipNotes(
  timeline: Timeline,
  shots: readonly { startMs: number; candidates: readonly SlotCandidate[] }[],
): string[] {
  return shots.flatMap(({ startMs, candidates }) => {
    const chosen = candidates.find((candidate) => candidate.chosen)
    if (chosen?.sound === undefined || chosen.r2Key === undefined) return []
    const plays = timeline.slots.filter(
      ({ payload }) => payload.kind === 'video' && payload.src.r2Key === chosen.r2Key,
    )
    if (plays.some(({ payload }) => payload.kind === 'video' && payload.heard !== undefined)) {
      return []
    }
    return [
      `the clip at ${timecode(plays[0]?.startMs ?? startMs)} is set to be heard but plays silent: the next shot starts before its words end, or no sentence follows it; move it to an earlier sentence`,
    ]
  })
}

/** How long the film's first shot stays nearly empty, from the brief its design came from. */
export function firstShotEmptyMs(
  timeline: Timeline,
  briefs: readonly (ShotBrief | null)[],
): number {
  const first = [...timeline.slots].sort((a, b) => a.startMs - b.startMs)[0]
  if (first?.payload.kind !== 'graphic-code') return 0
  const { compiled } = first.payload
  // Matched on the design itself: a slot skipped at compile, or one redesigned
  // since, says nothing about what this film opens on.
  for (const brief of briefs) {
    if (brief?.type !== 'graphic' && brief?.type !== 'chart') continue
    if (brief.code?.compiled === compiled) return brief.code.emptyMs ?? 0
  }
  return 0
}

/** A picture may arrive this late and still be the film's first frame. */
const OPENING_GAP_MS = 100

/**
 * Why the film may not be rendered yet: it opens on black. Nothing else on
 * this screen blocks, because everything else is a judgement.
 */
export function openingFault(
  timeline: Timeline,
  /** How long the first shot's design stays empty, from its brief. */
  firstEmptyMs: number,
): string | undefined {
  const first = [...timeline.slots].sort((a, b) => a.startMs - b.startMs)[0]!
  const covered = timeline.overlays.some(
    (overlay) =>
      (overlay.kind === 'chapterCard' || overlay.kind === 'titleCard') &&
      overlay.startMs <= OPENING_GAP_MS,
  )
  if (first.startMs > OPENING_GAP_MS && !covered) {
    return `The film opens on black for ${seconds(first.startMs)} s. Give the first words a shot on the Visuals stage.`
  }
  if (firstEmptyMs >= GRAPHIC_EMPTY_OPENING_MS) {
    return `The film opens on a graphic that is nearly empty for ${seconds(firstEmptyMs)} s. Redesign it, or open on a picture, on the Visuals stage.`
  }
  return undefined
}

/** What the Assemble screen says about the compiled film, clip pauses and reading holds included. */
export function timelineFilmNotes(
  timeline: Timeline,
  format: Parameters<typeof filmPace>[0],
  documentary: boolean,
): string[] {
  const shots = [...timeline.slots].sort((a, b) => a.startMs - b.startMs)
  const heard = shots.flatMap((slot) =>
    slot.payload.kind === 'video' && slot.payload.heard ? [slot.payload.heard.durationMs] : [],
  )
  return [
    ...(documentary && DRAWN.has(shots[0]!.type)
      ? [
          'the film opens on a drawn graphic, which builds from an empty frame; open on a person or a place',
        ]
      : []),
    ...slowPaceNotes(shots, filmPace(format, documentary)),
    ...(documentary ? drawnShareNotes(shots) : []),
    ...heardShareNotes(shots, heard),
  ]
}
