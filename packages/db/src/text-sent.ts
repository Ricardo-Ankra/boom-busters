import { isDeepStrictEqual } from 'node:util'
import { PublishDraftSchema } from '@boom-busters/schemas'
import type { PublishDraft } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import type { Database } from './client'
import { lockRecord } from './publish-lock'
import { publishRecords } from './schema'
import { mergePublishMetadata } from './thumbnails'

/**
 * What a video on YouTube carries, against the draft in the app (decision 585).
 * Sending takes seconds to hours and the draft can be saved meanwhile, so the
 * draft is compared with the one that was sent, under the record's lock: a save
 * is either seen here, or waits and then marks the text itself.
 */

/** The parts of the draft that make the description and tags. */
export type SentText = Pick<
  PublishDraft,
  'descriptionBody' | 'tags' | 'hashtags' | 'chapterGlosses'
>

export function sentTextOf(metadata: unknown): SentText {
  const draft = PublishDraftSchema.safeParse(metadata).data ?? PublishDraftSchema.parse({})
  return {
    descriptionBody: draft.descriptionBody ?? '',
    tags: draft.tags,
    hashtags: draft.hashtags,
    chapterGlosses: draft.chapterGlosses,
  }
}

/**
 * Records that YouTube has `description`, made from the draft text `sent`; null
 * when that is not the draft's text. Says whether YouTube has the draft as it is
 * now; when not, the video keeps its "put the new text on YouTube".
 */
export async function recordTextSent(
  db: Database,
  publishRecordId: string,
  sent: SentText | null,
  description: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockRecord(tx, publishRecordId)
    const [record] = await tx
      .select({ metadata: publishRecords.metadata })
      .from(publishRecords)
      .where(eq(publishRecords.id, publishRecordId))
    const current = sent !== null && isDeepStrictEqual(sentTextOf(record?.metadata), sent)
    await mergePublishMetadata(tx, publishRecordId, {
      description,
      youtubeTextPending: !current,
    })
    return current
  })
}
