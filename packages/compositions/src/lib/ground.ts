import type { TimelineSlot } from '@boom-busters/schemas'

/**
 * What text drawn straight on the picture sits over (decision 492):
 * `footage` is a photograph or clip, `graphic` anything drawn on the brand
 * background (charts, designed graphics, maps, headline and social cards, or
 * the background itself where no slot covers the frame).
 */
export type Ground = 'footage' | 'graphic'

const FOOTAGE_KINDS = new Set(['image', 'video'])

/** The ground at `tMs`: the slot covering it, the incoming one through a dissolve. */
export function groundAt(slots: readonly TimelineSlot[], tMs: number): Ground {
  let current: TimelineSlot | undefined
  for (const slot of slots) {
    if (tMs < slot.startMs || tMs >= slot.startMs + slot.durationMs) continue
    if (!current || slot.startMs >= current.startMs) current = slot
  }
  return current && FOOTAGE_KINDS.has(current.payload.kind) ? 'footage' : 'graphic'
}
