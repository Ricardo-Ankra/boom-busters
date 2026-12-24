import type { ShotSlotStatus, SlotCandidate } from '@boom-busters/schemas'

/**
 * The pure half of shot reuse on the board (decision 261): what a card says
 * about its link, and the note when one picture plays twice within a minute.
 * The writes live in the db package; this is what the review model and the
 * board read.
 */

/** Two plays of one picture closer than this get a note, in the picker and on the plan. */
export const CLOSE_REUSE_MS = 60_000

export interface ReuseSource {
  sourceSlotId: string
  chapterIndex: number
  startMs: number
  sourceStatus: ShotSlotStatus
}

export interface ReusableRow {
  id: string
  chapterIndex: number
  startMs: number
  status: ShotSlotStatus
  reuseOfSlotId: string | null
  candidates: readonly SlotCandidate[]
}

export function timecode(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`
}

/** "3 min 20 s earlier": where another slot plays, relative to this one. */
export function describeGap(fromMs: number, toMs: number): string {
  const seconds = Math.round(Math.abs(toMs - fromMs) / 1000)
  const words = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`
  return `${words} ${toMs < fromMs ? 'earlier' : 'later'}`
}

/** The source a linked slot shows, or null for a slot with its own shot or a source row that is gone. */
export function reuseView(row: ReusableRow, rows: readonly ReusableRow[]): ReuseSource | null {
  if (!row.reuseOfSlotId) return null
  const source = rows.find((other) => other.id === row.reuseOfSlotId)
  if (!source) return null
  return {
    sourceSlotId: source.id,
    chapterIndex: source.chapterIndex,
    startMs: source.startMs,
    sourceStatus: source.status,
  }
}

/** What identifies a chosen picture: the bytes we hold, else the provider's own id. */
function chosenKey(row: ReusableRow): string | null {
  const chosen = row.candidates.find((candidate) => candidate.chosen)
  if (!chosen) return null
  return chosen.assetId ?? `${chosen.provider}:${chosen.id}`
}

/** The provider's own id for a picture, the same whether or not we hold its bytes yet. */
const providerKey = (candidate: Pick<SlotCandidate, 'provider' | 'id'>): string =>
  `${candidate.provider}:${candidate.id}`

/** The pictures the film's slots already show, for a new stock search to keep off (decision 573). */
export function picturesInUse(
  rows: readonly { candidates: readonly SlotCandidate[] }[],
): Set<string> {
  return new Set(
    rows.flatMap((row) => row.candidates.filter((c) => c.chosen === true).map(providerKey)),
  )
}

/** How far below a photograph a moving clip may score and still be shown first. */
export const CLIP_SCORE_EDGE = 10

/**
 * Scored stock in the order the board offers it (decision 573): a picture the
 * film already shows goes last, and a moving clip goes ahead of a photograph
 * that scores no more than `CLIP_SCORE_EDGE` better. Nothing is dropped, so
 * the producer can still pick a repeat on purpose.
 */
export function stockInOrder(
  candidates: readonly SlotCandidate[],
  inUse: ReadonlySet<string>,
): SlotCandidate[] {
  const rank = (candidate: SlotCandidate): number =>
    (candidate.score ?? -1) + (candidate.kind === 'video' ? CLIP_SCORE_EDGE : 0)
  return candidates
    .map((candidate) => ({ candidate, used: inUse.has(providerKey(candidate)) }))
    .sort((a, b) => Number(a.used) - Number(b.used) || rank(b.candidate) - rank(a.candidate))
    .map(({ candidate }) => candidate)
}

/**
 * One picture on two slots nobody linked, more than a minute apart (nearer is
 * `sharedShotWarnings`'s note). A linked slot is the producer's own choice.
 */
export function repeatedShotWarnings(rows: readonly ReusableRow[]): string[] {
  const plays = new Map<string, number[]>()
  for (const row of rows) {
    if (row.reuseOfSlotId) continue
    const key = chosenKey(row)
    if (key !== null) plays.set(key, [...(plays.get(key) ?? []), row.startMs])
  }
  return [...plays.values()].flatMap((times) => {
    const sorted = [...times].sort((a, b) => a - b)
    if (sorted.length < 2 || sorted.at(-1)! - sorted[0]! < CLOSE_REUSE_MS) return []
    const said = sorted.map(timecode)
    return [
      `one picture plays ${sorted.length} times, at ${said.slice(0, -1).join(', ')} and ${said.at(-1)}; swap ${sorted.length === 2 ? 'one of them' : 'all but one'}`,
    ]
  })
}

/** "the same shot plays at 3:10 and 3:40": two slots holding one picture within a minute. */
export function sharedShotWarnings(rows: readonly ReusableRow[]): string[] {
  const warnings: string[] = []
  const sorted = [...rows].sort((a, b) => a.startMs - b.startMs)
  for (let first = 0; first < sorted.length; first += 1) {
    const a = sorted[first]!
    const keyA = chosenKey(a)
    if (keyA === null) continue
    for (let second = first + 1; second < sorted.length; second += 1) {
      const b = sorted[second]!
      if (b.startMs - a.startMs >= CLOSE_REUSE_MS) break
      if (chosenKey(b) === keyA) {
        warnings.push(
          `the same shot plays at ${timecode(a.startMs)} and ${timecode(b.startMs)}, under a minute apart`,
        )
      }
    }
  }
  return warnings
}
