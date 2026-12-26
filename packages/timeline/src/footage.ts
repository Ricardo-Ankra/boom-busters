import type { SlotPayload, TimelineSlot } from '@boom-busters/schemas'

/** Footage the film shows because it discusses it (decision 582): no Short may lift it. */
export function isCommentary(slot: Pick<TimelineSlot, 'payload'>): boolean {
  return 'commentary' in slot.payload && slot.payload.commentary === true
}

/**
 * Where the film's clips are heard, on the timeline's own clock. Every ducking
 * curve reads these beside the narration, so the music stays down under the
 * person speaking whoever builds it: the compiler, a bed swap or a Short.
 */
export function heardSpans(
  slots: readonly Pick<TimelineSlot, 'startMs' | 'payload'>[],
): { startMs: number; durationMs: number }[] {
  return slots.flatMap(({ startMs, payload }) =>
    payload.kind === 'video' && payload.heard
      ? [{ startMs: startMs + payload.heard.atMs, durationMs: payload.heard.durationMs }]
      : [],
  )
}

/** The shot without its own sound: a Short has its own narrator, who does not stop for it. */
export function withoutClipSound(payload: SlotPayload): SlotPayload {
  if (payload.kind !== 'video' || payload.heard === undefined) return payload
  const { heard: _heard, ...silent } = payload
  return silent
}
