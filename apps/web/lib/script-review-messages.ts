/**
 * What Script Studio's recheck says when it refuses (spec 3.4). Shared by the
 * actions and the screen; kept out of the `'use server'` modules, which may
 * export only async functions.
 */

/** The Approve control's reason, and the approval action's refusal, while a recheck runs. */
export const RECHECK_RUNNING = 'A recheck is running'

/** A second Recheck and fix request while one is already running. */
export const RECHECK_ALREADY_RUNNING = 'A recheck is already running'

/** A script that is not waiting at its gate (approved, or still a draft). */
export const RECHECK_NOT_AT_GATE =
  'The script can be rechecked only while it waits for your approval'

/** The script stage's own run is not parked at its gate, so there is nothing to recheck. */
export const RECHECK_RUNNER_NOT_AT_GATE =
  'The script stage is not waiting at its gate, so there is nothing to recheck'
