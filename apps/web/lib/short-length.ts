import { shortRulesFor, timelineDurationMs } from '@boom-busters/schemas'
import type { ShortFormat, Timeline } from '@boom-busters/schemas'

/**
 * The point Short length gate (decision 500): a point Short that runs past
 * the longest runtime of its format does not render on a plain press.
 * The card and the studio offer "Render anyway", which is the owner's word to
 * render it as it is; every way a render is requested checks the same number.
 * Free of server imports so the card can read it too.
 */

/** How long a compiled Short runs, the hold after its last word included. */
export function shortRuntimeMs(timeline: Timeline): number {
  return timelineDurationMs(timeline)
}

/** True when a point Short of this runtime needs the owner's "Render anyway". */
export function overShortLength(runtimeMs: number | null, format?: ShortFormat): boolean {
  return runtimeMs !== null && runtimeMs > shortRulesFor(format).runtimeMaxMs
}

/**
 * A runtime to one decimal, whole seconds without one: "61 s", "55.3 s". Never
 * rounded to whole seconds, so a Short just over 55 s is not called "55 s".
 */
export function formatRuntime(runtimeMs: number): string {
  return `${Math.ceil(runtimeMs / 100) / 10} s`
}

/** What the owner reads when a render is held for length. */
export function shortLengthMessage(runtimeMs: number, format?: ShortFormat): string {
  return (
    `This Short runs ${formatRuntime(runtimeMs)}, over the ` +
    `${shortRulesFor(format).runtimeMaxMs / 1000} s a Short may run. Tighten the script in the studio, ` +
    'or press Render anyway to render it as it is.'
  )
}
