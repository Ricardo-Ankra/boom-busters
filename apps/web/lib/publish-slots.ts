import type { PublishItemModel, PublishModel } from './publish-review'
import { keyOf, viewOf } from './publish-view'

/**
 * The times a video can go out: the channel's slots for its own kind, each
 * free or off with the reason. Pure; the page and the bar read the same rule,
 * and the server checks it all again.
 */

export interface OfferedTime {
  iso: string
  offReason: string | null
  /** The time this video already holds. */
  mine: boolean
}

export interface OfferedDay {
  /** The day's first time, to write the day from. */
  dayIso: string
  times: OfferedTime[]
}

const DAY_MS = 86_400_000

/** The slots of one kind over the coming days. Weekday and time are stored in UTC (spec 11.3). */
function slotTimes(
  slots: PublishModel['slots'],
  kind: 'longform' | 'short',
  now: Date,
  days: number,
): string[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const times: string[] = []
  for (let offset = 0; offset < days; offset += 1) {
    const day = new Date(today + offset * DAY_MS)
    for (const slot of slots) {
      if (slot.kind !== kind || slot.weekday !== day.getUTCDay()) continue
      const [hours, minutes] = slot.timeUtc.split(':').map(Number)
      const at = day.getTime() + ((hours ?? 0) * 60 + (minutes ?? 0)) * 60_000
      if (at > now.getTime()) times.push(new Date(at).toISOString())
    }
  }
  return times.sort()
}

/**
 * The times offered, under the days they fall on in `timeZone` (the reader's
 * own when absent): a slot late in the UTC day is the next day further east.
 */
export function offeredDays(
  item: PublishItemModel,
  model: PublishModel,
  now: Date,
  weeks: 1 | 2,
  timeZone?: string,
): OfferedDay[] {
  const kind = item.targetType === 'master' ? 'longform' : 'short'
  const days = new Map<string, OfferedDay>()
  for (const iso of slotTimes(model.slots, kind, now, weeks * 7)) {
    const key = new Date(iso).toLocaleDateString('en-CA', { timeZone })
    const day = days.get(key) ?? { dayIso: iso, times: [] }
    const mine = item.record?.publishAtIso === iso && item.record.status !== 'failed'
    day.times.push({ iso, mine, offReason: timeOffReason(item, model, now, iso) })
    days.set(key, day)
  }
  return [...days.values()]
}

/** A point Short in these states has its moment on YouTube, or is on its way there. */
const HOLDS_THE_FILM: ReadonlySet<string> = new Set(['scheduled', 'uploading', 'uploaded'])

/** Why this moment cannot be used, for a slot, a typed time and a pick kept from earlier; null when it can. */
export function timeOffReason(
  item: PublishItemModel,
  model: PublishModel,
  now: Date,
  iso: string,
): string | null {
  const at = Date.parse(iso)
  if (!(at > now.getTime())) return 'in the past'

  const others = model.items.filter((other) => keyOf(other) !== keyOf(item))
  const same = (held: string | null | undefined) => held != null && Date.parse(held) === at
  const holder = others.find(
    (other) => same(other.record?.publishAtIso) && other.record?.status !== 'failed',
  )
  if (holder) return `taken by ${viewOf(holder, model, now).name}`
  const elsewhere = model.channelTaken.find((taken) => same(taken.iso))
  if (elsewhere) return `taken by ${elsewhere.projectTitle}`

  if (item.shortKind === 'point') {
    const film = model.items.find((other) => other.targetType === 'master')?.record?.publishAtIso
    if (film && at <= Date.parse(film)) return 'before the full video'
  }
  if (item.targetType === 'master') {
    const held = others.some(
      ({ shortKind, record }) =>
        shortKind === 'point' &&
        record?.publishAtIso != null &&
        HOLDS_THE_FILM.has(record.status) &&
        at >= Date.parse(record.publishAtIso),
    )
    if (held) return 'after its Shorts'
  }
  // A video already on YouTube is moved, not uploaded: the day's uploads do not matter.
  const uploads = item.record?.status !== 'scheduled'
  if (uploads && model.uploadsResumeAtIso && at < Date.parse(model.uploadsResumeAtIso)) {
    return 'no uploads left before this'
  }
  return null
}
