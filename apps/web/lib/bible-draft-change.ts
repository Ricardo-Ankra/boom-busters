import {
  BibleDraftBusyError,
  getBibleDraft,
  openBibleDraft,
  writeBibleDraft,
} from '@boom-busters/db'
import { UlidSchema, jobIsRunning } from '@boom-busters/schemas'
import type { BibleDraft } from '@boom-busters/schemas'
import { channelWriteRefusal } from '@/lib/channel-lookup'
import { db } from '@/lib/db'

/**
 * The two steps every owner change to the working bible draft makes, shared by
 * the bible actions and the style picture actions. Not a `'use server'` file:
 * it exports a constant and plain helpers, which a server-action file may not.
 */

export const WAIT = { ok: false as const, error: 'Wait for the draft to finish' }

/** The draft, or the reason an owner's change to it must not go ahead. */
export type Opened = { ok: true; draft: BibleDraft } | { ok: false; error: string }

/**
 * The checks every owner change makes: the id, the archived guard and a job
 * running. The first change opens the draft; `needDraft` refuses to make one.
 */
export async function openForChange(channelId: string, needDraft = false): Promise<Opened> {
  if (!UlidSchema.safeParse(channelId).success) return { ok: false, error: 'Unknown channel' }
  const refusal = await channelWriteRefusal(channelId)
  if (refusal) return refusal
  const draft = needDraft ? await getBibleDraft(db, channelId) : await openBibleDraft(db, channelId)
  if (!draft) return { ok: false, error: 'There is no draft to change' }
  if (draft.job && jobIsRunning(draft.job)) return WAIT
  return { ok: true, draft }
}

/** Runs a draft change, turning a job that started meanwhile into the refusal. */
export async function writeChange(
  channelId: string,
  change: (draft: BibleDraft) => BibleDraft,
): Promise<{ ok: true; draft: BibleDraft } | { ok: false; error: string }> {
  try {
    return { ok: true, draft: await writeBibleDraft(db, channelId, change) }
  } catch (error) {
    if (error instanceof BibleDraftBusyError) return WAIT
    throw error
  }
}
