import { TextJobSchema, textJobRunning } from '@boom-busters/schemas'
import type { TextJob } from '@boom-busters/schemas'
import { and, eq, inArray, or } from 'drizzle-orm'
import type { Database } from './client'
import { lockRecord } from './publish-lock'
import type { Tx } from './publish-lock'
import { publishRecords, shorts } from './schema'
import { mergePublishMetadata } from './thumbnails'

/**
 * One "Write title, description and tags" run, kept on the video's publish
 * draft (decision 579). `requestedAt` names the run: only the run that holds
 * the record may write its progress, so one that was stopped or given up on can
 * never report over a newer one. One that was silent long enough for the screen
 * to give it up is over too: the owner may have written the text since.
 */

async function jobOf(tx: Tx, publishRecordId: string): Promise<TextJob | null> {
  const [record] = await tx
    .select({ metadata: publishRecords.metadata })
    .from(publishRecords)
    .where(eq(publishRecords.id, publishRecordId))
  return TextJobSchema.safeParse(record?.metadata['textJob']).data ?? null
}

/** Takes the record for a new run; false while another is working on it. */
export async function claimTextJob(
  db: Database,
  publishRecordId: string,
  now: Date,
  step: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    if (textJobRunning((await jobOf(tx, publishRecordId)) ?? undefined, now)) return false
    const at = now.toISOString()
    const job: TextJob = { state: 'running', step, requestedAt: at, heartbeatAt: at, error: '' }
    await mergePublishMetadata(tx, publishRecordId, { textJob: job })
    return true
  })
}

/** Writes a run's progress or its end; false when the record is no longer that run's. */
export async function updateTextJob(
  db: Database,
  publishRecordId: string,
  requestedAt: string,
  patch: Partial<Pick<TextJob, 'state' | 'step' | 'error'>>,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const job = await jobOf(tx, publishRecordId)
    if (!job || !textJobRunning(job, now) || job.requestedAt !== requestedAt) return false
    await mergePublishMetadata(tx, publishRecordId, {
      textJob: { ...job, ...patch, heartbeatAt: now.toISOString() },
    })
    return true
  })
}

/** A stopped project's runs end with it: cancelled, they will never report for themselves. */
export async function releaseTextJobs(
  db: Database,
  projectId: string,
  reason: string,
): Promise<void> {
  const own = db.select({ id: shorts.id }).from(shorts).where(eq(shorts.projectId, projectId))
  const records = await db
    .select({ id: publishRecords.id, metadata: publishRecords.metadata })
    .from(publishRecords)
    .where(
      or(
        and(eq(publishRecords.targetType, 'master'), eq(publishRecords.targetId, projectId)),
        and(eq(publishRecords.targetType, 'short'), inArray(publishRecords.targetId, own)),
      ),
    )
  for (const record of records) {
    // Only a record with a run is written: a write moves `updatedAt`.
    const job = TextJobSchema.safeParse(record.metadata['textJob']).data
    if (job?.state === 'running') {
      await updateTextJob(db, record.id, job.requestedAt, { state: 'failed', error: reason })
    }
  }
}
