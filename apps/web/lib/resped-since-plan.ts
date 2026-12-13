import { formatSpeed } from '@boom-busters/schemas'

/**
 * The refusal while the narration has been re-sped since the shot list was
 * planned: Fetch visuals and the visuals gate both give it. A module of its
 * own because the action files are `'use server'` and export only functions.
 */
export const RESPED_SINCE_PLAN =
  'The narration was re-sped after this shot list was planned. Re-plan the shot list first.'

/**
 * The refusal while a re-speed is rewriting the takes: anything that reads the
 * narration's timings waits for it, or it would plan or approve against takes
 * that are half at the old speed.
 */
export const RESPEED_RUNNING = 'The narration is being re-sped. Wait for it to finish.'

/**
 * The refusal while the current takes are not all at the speed the project
 * narrates at (a re-speed that stopped part way, or a take re-made at another
 * speed). `speed` is the speed Re-speed narration will bring them to.
 */
export function mixedSpeedsRefusal(speed: number): string {
  return (
    'Some narration takes are at a different speed from the rest. ' +
    `Press Re-speed narration to bring them all to ${formatSpeed(speed)}.`
  )
}
