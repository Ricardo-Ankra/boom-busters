import {
  channelForProject,
  channelYoutubeConnected,
  channelYoutubeReconnectNeeded,
  channelYoutubeToken,
  getProject,
  getPublishRecord,
  getShort,
  listDueLinkComments,
  recordChannelYoutubeVerify,
  setLinkComment,
} from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { parseEventData } from '@boom-busters/schemas'
import { channelHref } from '@/lib/channel-href'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { notify } from '@/lib/notify'
import {
  insertComment,
  refreshAccessToken,
  YoutubeAuthError,
  YoutubeCommentError,
} from '@/lib/youtube'
import { inngest } from '../client'
import { events } from '../events'

/**
 * link-comment-runner (decision 536): once a Short is public, post a comment
 * on it that links the full documentary. A cron every 30 minutes sweeps the
 * Shorts whose comment is pending; `publish/link-comment.requested` does one
 * Short now (the Publish screen's button).
 *
 * One step per Short, everything computed inside it (a run parked before a
 * deploy replays old step results). A Short is posted only when the master
 * documentary is public too: until then it stays pending and a later sweep
 * tries again.
 */

const FUNCTION_ID = 'link-comment-runner'

/** Every 30 minutes, UTC. */
export const LINK_COMMENT_CRON = 'TZ=UTC */30 * * * *'

/** A comment that keeps failing for a transient reason stops being retried after this long. */
const RETRYABLE_GIVE_UP_MS = 48 * 3600 * 1000

export type LinkCommentOutcome =
  | 'posted'
  | 'mock-posted'
  | 'not-due'
  | 'documentary-not-public'
  | 'not-connected'
  | 'reconnect'
  | 'not-yet'
  | 'retrying'
  | 'failed'

/** The exact comment: the documentary's title, then its watch link. */
export function linkCommentText(title: string, masterVideoId: string): string {
  return `Watch the full documentary: ${title}\nhttps://www.youtube.com/watch?v=${masterVideoId}`
}

export const linkCommentRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Link comment on Shorts',
    retries: 2,
    concurrency: [{ limit: 1 }],
    triggers: [{ cron: LINK_COMMENT_CRON }, events.publishLinkCommentRequested],
  },
  async ({ event, step }) => {
    const requestedRecord =
      event.name === events.publishLinkCommentRequested.name
        ? parseEventData('publish/link-comment.requested', event.data).recordId
        : undefined

    const recordIds = await step.run('list-due', async () => {
      const due = await listDueLinkComments(db, new Date())
      return due
        .filter((row) => requestedRecord === undefined || row.id === requestedRecord)
        .map((row) => row.id)
    })

    const results: { recordId: string; outcome: LinkCommentOutcome }[] = []

    for (const recordId of recordIds) {
      const outcome = await step.run(`post-${recordId}`, async (): Promise<LinkCommentOutcome> => {
        const now = new Date()
        // Read again, here: the row may have been posted or withdrawn since the list.
        const row = (await listDueLinkComments(db, now)).find(
          (candidate) => candidate.id === recordId,
        )
        if (!row) return 'not-due'

        const short = await getShort(db, row.targetId)
        if (!short) return 'not-due'

        // The documentary must be public: a video, a status that holds one,
        // and a publish moment that has passed.
        const master = await getPublishRecord(db, 'master', short.projectId)
        const documentaryPublic =
          master !== undefined &&
          master.youtubeVideoId !== null &&
          (master.status === 'scheduled' ||
            master.status === 'uploaded' ||
            master.status === 'live') &&
          master.publishAt !== null &&
          master.publishAt.getTime() <= now.getTime()
        if (!documentaryPublic) return 'documentary-not-public'

        const draftTitle = master.metadata?.['title']
        const title =
          typeof draftTitle === 'string' && draftTitle.trim() !== ''
            ? draftTitle
            : ((await getProject(db, short.projectId))?.title ?? 'the full documentary')
        const text = linkCommentText(title, master.youtubeVideoId!)

        if (mockProvidersEnabled()) {
          await setLinkComment(db, row.id, {
            status: 'posted',
            commentId: `mock-comment-${row.id.slice(-8)}`,
            error: null,
            postedAt: now,
          })
          return 'mock-posted'
        }

        const channel = await channelForProject(db, short.projectId)
        const refreshToken = await channelYoutubeToken(
          db,
          channel.channelId,
          env.SECRETS_ENCRYPTION_KEY,
        )
        // A token on an unverified or invalid connection may belong to another
        // YouTube account: never post with it. The Short stays pending.
        if (!refreshToken || !(await channelYoutubeConnected(db, channel.channelId))) {
          return 'not-connected'
        }

        const deadToken = async (): Promise<LinkCommentOutcome> => {
          // Transition-only, as the publish runner does: one dead token is one
          // notice, not one per sweep.
          const alreadyDead = (await channelYoutubeReconnectNeeded(db, channel.channelId)).needed
          await recordChannelYoutubeVerify(db, channel.channelId, 'invalid')
          if (!alreadyDead) {
            await notify({
              kind: 'reconnect-youtube',
              title: 'YouTube needs reconnecting',
              body: 'The stored consent is no longer honoured, so a link comment could not be posted. Reconnect in Settings → Connections.',
              href: channelHref(channel.slug, '/settings', { tab: 'connections' }),
            })
          }
          return 'reconnect'
        }

        const mint = async (): Promise<string> =>
          (await refreshAccessToken(refreshToken)).accessToken

        try {
          let commentId: string
          try {
            commentId = await insertComment(await mint(), row.youtubeVideoId!, text)
          } catch (error) {
            // A 401 that is not a dead refresh token: mint a new access token
            // and try once more.
            if (!(error instanceof YoutubeAuthError) || error.needsReconnect) throw error
            commentId = await insertComment(await mint(), row.youtubeVideoId!, text)
          }
          await setLinkComment(db, row.id, {
            status: 'posted',
            commentId,
            error: null,
            postedAt: now,
          })
          return 'posted'
        } catch (error) {
          if (error instanceof YoutubeAuthError) return deadToken()
          if (!(error instanceof YoutubeCommentError)) throw error
          if (error.kind === 'permanent') {
            await setLinkComment(db, row.id, { status: 'failed', error: error.message })
            return 'failed'
          }
          if (error.kind === 'not_yet') return 'not-yet'
          // Transient: leave it pending, unless it has been failing so long
          // that the cause is not transient (permissions, quota), and the
          // owner should see it.
          const publishedAt = row.publishAt
          if (publishedAt && now.getTime() - publishedAt.getTime() > RETRYABLE_GIVE_UP_MS) {
            await setLinkComment(db, row.id, { status: 'failed', error: error.message })
            return 'failed'
          }
          return 'retrying'
        }
      })
      results.push({ recordId, outcome })
    }

    return { outcome: results.length === 0 ? ('none-due' as const) : ('ran' as const), results }
  },
)
