import type { SlotPayload, TimelineSlot } from '@boom-busters/schemas'

/** Footage the film shows because it discusses it (decision 573): no Short may lift it. */
export function isCommentary(slot: Pick<TimelineSlot, 'payload'>): boolean {
  return 'commentary' in slot.payload && slot.payload.commentary === true
}

/** The shot without its own sound: a Short has its own narrator, who does not stop for it. */
export function withoutClipSound(payload: SlotPayload): SlotPayload {
  if (payload.kind !== 'video' || payload.heard === undefined) return payload
  const { heard: _heard, ...silent } = payload
  return silent
}
