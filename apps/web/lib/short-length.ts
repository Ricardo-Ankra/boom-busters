import { SHORT_RULES } from '@boom-busters/schemas'
import type { Timeline } from '@boom-busters/schemas'

/**
 * The point Short length gate (decision 499): a point Short whose narration
 * runs past the rule book's longest runtime does not render on a plain press.
 * The card and the studio offer "Render anyway", which is the owner's word to
 * render it as it is; every way a render is requested checks the same number.
 * Free of server imports so the card can read it too.
 */

/** Where a compiled Short's narration ends: its runtime, as the rule book measures it. */
export function narrationEndMs(timeline: Pick<Timeline, 'narration'>): number {
  return timeline.narration.reduce(
    (end, segment) => Math.max(end, segment.startMs + segment.durationMs),
    0,
  )
}

/** True when a point Short of this runtime needs the owner's "Render anyway". */
export function overShortLength(runtimeMs: number | null): boolean {
  return runtimeMs !== null && runtimeMs > SHORT_RULES.runtimeMaxMs
}

/** What the owner reads when a render is held for length. */
export function shortLengthMessage(runtimeMs: number): string {
  return (
    `This Short runs ${Math.round(runtimeMs / 1000)} s, over the ` +
    `${SHORT_RULES.runtimeMaxMs / 1000} s a Short may run. Tighten the script in the studio, ` +
    'or press Render anyway to render it as it is.'
  )
}
