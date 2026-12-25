import 'server-only'
import { claimTextJob, updateTextJob } from '@boom-busters/db'
import { db } from '@/lib/db'
import { TEXT_RUN_BUSY } from '@/lib/publish-record-rules'
import type { ActionResult } from '@/lib/publish-record-rules'

/**
 * Runs one button's writing as the record's only writer (decision 579). The
 * button takes the same place a full run does, so a second tab cannot start
 * one beside it and have its text or its paid scores written over.
 */
export async function holdingText(
  publishRecordId: string,
  step: string,
  work: () => Promise<ActionResult>,
): Promise<ActionResult> {
  const now = new Date()
  if (!(await claimTextJob(db, publishRecordId, now, step))) {
    return { ok: false, error: TEXT_RUN_BUSY }
  }
  try {
    return await work()
  } finally {
    await updateTextJob(db, publishRecordId, now.toISOString(), { state: 'done', step: '' })
  }
}
