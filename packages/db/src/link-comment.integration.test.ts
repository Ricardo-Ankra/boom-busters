import { FIRST_CHANNEL_ID } from '@boom-busters/schemas'
import { inArray } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import {
  LINK_COMMENT_GRACE_MS,
  listDueLinkComments,
  requestLinkComment,
  setLinkComment,
} from './publish'
import { publishRecords } from './schema'
import type { PublishRecordRow } from './schema'
import { requireTestDatabase } from './test-database'

/**
 * Decision 536: the documentary link comment's storage. Every test makes its
 * own publish rows (random targets) and removes them; the shared fixture is
 * never touched.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('decision 536 link comment storage', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  const made: string[] = []

  async function make(
    values: Partial<typeof publishRecords.$inferInsert>,
  ): Promise<PublishRecordRow> {
    await ensureFirstChannel(db)
    const [row] = await db
      .insert(publishRecords)
      .values({
        channelId: FIRST_CHANNEL_ID,
        targetType: 'short',
        targetId: `test-536-${randomUUID()}`,
        ...values,
      })
      .returning()
    made.push(row!.id)
    return row!
  }

  afterEach(async () => {
    if (made.length > 0) await db.delete(publishRecords).where(inArray(publishRecords.id, made))
    made.length = 0
  })

  afterAll(async () => {
    await sql.end()
  })

  const now = new Date('2026-12-15T12:00:00Z')
  const past = new Date('2026-12-15T10:00:00Z')
  const future = new Date('2026-12-15T14:00:00Z')

  it('a new record wants no comment', async () => {
    const row = await make({})
    expect(row.linkCommentStatus).toBeNull()
  })

  it('lists only public Shorts with a pending comment', async () => {
    const due = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-due',
      status: 'scheduled',
      publishAt: past,
    })
    const live = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-live',
      status: 'live',
      publishAt: past,
    })
    const uploaded = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-up',
      status: 'uploaded',
      publishAt: past,
    })
    const notYet = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-future',
      status: 'scheduled',
      publishAt: future,
    })
    const noMoment = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-nomoment',
      status: 'scheduled',
    })
    const draft = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-draft',
      status: 'draft',
      publishAt: past,
    })
    const uploading = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-uploading',
      status: 'uploading',
      publishAt: past,
    })
    const failed = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-failed',
      status: 'failed',
      publishAt: past,
    })
    const noVideo = await make({
      linkCommentStatus: 'pending',
      status: 'scheduled',
      publishAt: past,
    })
    const posted = await make({
      linkCommentStatus: 'posted',
      youtubeVideoId: 'vid-posted',
      status: 'live',
      publishAt: past,
    })
    const unwanted = await make({ youtubeVideoId: 'vid-unwanted', status: 'live', publishAt: past })
    const failedComment = await make({
      linkCommentStatus: 'failed',
      youtubeVideoId: 'vid-failedc',
      status: 'live',
      publishAt: past,
    })
    const master = await make({
      targetType: 'master',
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-master',
      status: 'live',
      publishAt: past,
    })

    const ids = new Set((await listDueLinkComments(db, now)).map((r) => r.id))
    expect(ids.has(due.id)).toBe(true)
    expect(ids.has(live.id)).toBe(true)
    expect(ids.has(uploaded.id)).toBe(true)
    for (const other of [
      notYet,
      noMoment,
      draft,
      uploading,
      failed,
      noVideo,
      posted,
      unwanted,
      failedComment,
      master,
    ]) {
      expect(ids.has(other.id)).toBe(false)
    }
  })

  it('a Short is due only once its publish moment is a grace margin old', async () => {
    expect(LINK_COMMENT_GRACE_MS).toBe(10 * 60_000)
    const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000)
    const nineMinutes = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-9',
      status: 'scheduled',
      publishAt: at(9),
    })
    const tenMinutes = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-10',
      status: 'scheduled',
      publishAt: at(10),
    })
    const elevenMinutes = await make({
      linkCommentStatus: 'pending',
      youtubeVideoId: 'vid-11',
      status: 'scheduled',
      publishAt: at(11),
    })
    const ids = new Set((await listDueLinkComments(db, now)).map((r) => r.id))
    expect(ids.has(nineMinutes.id)).toBe(false)
    expect(ids.has(tenMinutes.id)).toBe(true)
    expect(ids.has(elevenMinutes.id)).toBe(true)
  })

  it('setLinkComment patches only what it is given', async () => {
    const row = await make({ linkCommentStatus: 'pending', linkCommentError: 'old' })
    const postedAt = new Date('2026-12-15T12:30:00Z')
    await setLinkComment(db, row.id, { status: 'posted', commentId: 'thread-1', postedAt })
    const [after] = await db
      .select()
      .from(publishRecords)
      .where(inArray(publishRecords.id, [row.id]))
    expect(after?.linkCommentStatus).toBe('posted')
    expect(after?.linkCommentId).toBe('thread-1')
    expect(after?.linkCommentPostedAt?.toISOString()).toBe(postedAt.toISOString())
    expect(after?.linkCommentError).toBe('old')

    await setLinkComment(db, row.id, { status: 'failed', error: 'Comments are turned off' })
    const [again] = await db
      .select()
      .from(publishRecords)
      .where(inArray(publishRecords.id, [row.id]))
    expect(again?.linkCommentStatus).toBe('failed')
    expect(again?.linkCommentError).toBe('Comments are turned off')
    expect(again?.linkCommentId).toBe('thread-1')
  })

  it('requestLinkComment queues a Short with a video, from null or failed, clearing the error', async () => {
    const fresh = await make({ youtubeVideoId: 'vid-a' })
    const queued = await requestLinkComment(db, fresh.id)
    expect(queued?.linkCommentStatus).toBe('pending')

    const failed = await make({
      youtubeVideoId: 'vid-b',
      linkCommentStatus: 'failed',
      linkCommentError: 'boom',
    })
    const retried = await requestLinkComment(db, failed.id)
    expect(retried?.linkCommentStatus).toBe('pending')
    expect(retried?.linkCommentError).toBeNull()
  })

  it('requestLinkComment refuses a posted comment, a missing video and a master', async () => {
    const posted = await make({ youtubeVideoId: 'vid-c', linkCommentStatus: 'posted' })
    expect(await requestLinkComment(db, posted.id)).toBeUndefined()
    const noVideo = await make({})
    expect(await requestLinkComment(db, noVideo.id)).toBeUndefined()
    const master = await make({ targetType: 'master', youtubeVideoId: 'vid-d' })
    expect(await requestLinkComment(db, master.id)).toBeUndefined()
    const [stillNull] = await db
      .select()
      .from(publishRecords)
      .where(inArray(publishRecords.id, [noVideo.id]))
    expect(stillNull?.linkCommentStatus).toBeNull()
  })
})
