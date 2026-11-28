import { eq } from 'drizzle-orm'
import type { Database } from './client'
import { publishRecords } from './schema'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

/** Serialise writers of one record's thumbnails and titles: the lock is held to the end of the transaction. */
export async function lockRecord(tx: Tx, publishRecordId: string): Promise<void> {
  await tx
    .select({ id: publishRecords.id })
    .from(publishRecords)
    .where(eq(publishRecords.id, publishRecordId))
    .for('update')
}
