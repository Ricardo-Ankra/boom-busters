import {
  channelForProject,
  channelYoutubeConnected,
  channelYoutubeReconnectNeeded,
  channelYoutubeToken,
  getProject,
  getPublishRecord,
  getShort,
  LINK_COMMENT_GRACE_MS,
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
 * link-comment-runner (decision 538): once a Short is public, post a comment
 * on it that links the full documentary. A cron every 30 minutes sweeps the
 * Shorts whose comment is pending; `publish/link_comment.requested` does one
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

type LinkCommentWrite =
  { status: 'posted'; commentId: string } | { status: 'failed'; error: string }

/** What the posting step hands the saving step, and the sweep's report. */
type PostResult = { outcome: LinkCommentOutcome; write?: LinkCommentWrite }

/**
 * The exact comment: the documentary's title, then where to find it. No URL:
 * YouTube shows links in Shorts comments as plain text, so the comment points
 * at the Short's related video link (set by hand in Studio) and the channel.
 */
export function linkCommentText(title: string): string {
  return `Full documentary: ${title}\nTap the related video link on this Short, or find it on our channel.`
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
        ? parseEventData('publish/link_comment.requested', event.data).recordId
        : undefined

    // The cron is idle in mock mode, so a local mock run against a real
    // database never marks real Shorts posted. The button still records one.
    if (mockProvidersEnabled() && requestedRecord === undefined) {
      return { outcome: 'none-due' as const, results: [] }
    }

    const recordIds = await step.run('list-due', async () => {
      const due = await listDueLinkComments(db, new Date())
      return due
        .filter((row) => requestedRecord === undefined || row.id === requestedRecord)
        .map((row) => row.id)
    })

    const results: { recordId: string; outcome: LinkCommentOutcome }[] = []

    for (const recordId of recordIds) {
      // Posting and saving are separate steps: a failed database write retries
      // only the save, never the comment.
      const posted = await step.run(`post-${recordId}`, async (): Promise<PostResult> => {
        const now = new Date()
        // Read again, here: the row may have been posted or withdrawn since the list.
        const row = (await listDueLinkComments(db, now)).find(
          (candidate) => candidate.id === recordId,
        )
        if (!row) return { outcome: 'not-due' }

        const short = await getShort(db, row.targetId)
        if (!short) return { outcome: 'not-due' }

        // The documentary must be public: a video, a status that holds one,
        // and a publish moment that passed a grace margin ago.
        const master = await getPublishRecord(db, 'master', short.projectId)
        if (
          master === undefined ||
          master.youtubeVideoId === null ||
          !(
            master.status === 'scheduled' ||
            master.status === 'uploaded' ||
            master.status === 'live'
          ) ||
          master.publishAt === null ||
          master.publishAt.getTime() > now.getTime() - LINK_COMMENT_GRACE_MS
        ) {
          return { outcome: 'documentary-not-public' }
        }
        // By the app's knowledge it must also be public: set public, or a real
        // schedule (a publish moment after the upload began). A private
        // publish-now master is waiting on the owner. The button is the owner
        // saying both videos are live, so an event run skips this rule.
        const masterKnownPublic =
          master.privacyStatus === 'public' ||
          (master.uploadStartedAt !== null &&
            master.publishAt.getTime() > master.uploadStartedAt.getTime())
        if (requestedRecord === undefined && !masterKnownPublic) {
          return { outcome: 'documentary-not-public' }
        }

        const draftTitle = master.metadata?.['title']
        const title =
          typeof draftTitle === 'string' && draftTitle.trim() !== ''
            ? draftTitle
            : ((await getProject(db, short.projectId))?.title ?? 'the full documentary')
        const text = linkCommentText(title)

        if (mockProvidersEnabled()) {
          return {
            outcome: 'mock-posted',
            write: { status: 'posted', commentId: `mock-comment-${row.id.slice(-8)}` },
          }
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
          return { outcome: 'not-connected' }
        }

        const deadToken = async (): Promise<PostResult> => {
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
          return { outcome: 'reconnect' }
        }

        // A token endpoint failure that is not a dead refresh token (a 503,
        // say) is transient: the Short stays pending and the next sweep tries.
        const mint = async (): Promise<{ token: string } | PostResult> => {
          try {
            return { token: (await refreshAccessToken(refreshToken)).accessToken }
          } catch (error) {
            if (!(error instanceof YoutubeAuthError)) throw error
            return error.needsReconnect ? deadToken() : { outcome: 'retrying' }
          }
        }

        const gaveUp =
          row.publishAt !== null && now.getTime() - row.publishAt.getTime() > RETRYABLE_GIVE_UP_MS

        try {
          const first = await mint()
          if (!('token' in first)) return first
          let commentId: string
          try {
            commentId = await insertComment(first.token, row.youtubeVideoId!, text)
          } catch (error) {
            // A 401 that is not a dead refresh token: mint a new access token
            // and try once more.
            if (!(error instanceof YoutubeAuthError) || error.needsReconnect) throw error
            const second = await mint()
            if (!('token' in second)) return second
            commentId = await insertComment(second.token, row.youtubeVideoId!, text)
          }
          return { outcome: 'posted', write: { status: 'posted', commentId } }
        } catch (error) {
          if (error instanceof YoutubeAuthError) return deadToken()
          if (!(error instanceof YoutubeCommentError)) throw error
          if (error.kind === 'permanent') {
            return { outcome: 'failed', write: { status: 'failed', error: error.message } }
          }
          if (error.kind === 'not_yet') {
            // YouTube not knowing the Short for two days is not a delay.
            return gaveUp
              ? {
                  outcome: 'failed',
                  write: { status: 'failed', error: 'YouTube cannot find this Short.' },
                }
              : { outcome: 'not-yet' }
          }
          // Transient: leave it pending, unless it has been failing so long
          // that the cause is not transient (permissions, quota), and the
          // owner should see it.
          return gaveUp
            ? { outcome: 'failed', write: { status: 'failed', error: error.message } }
            : { outcome: 'retrying' }
        }
      })

      if (posted.write) {
        const write = posted.write
        await step.run(`save-${recordId}`, async () => {
          await setLinkComment(
            db,
            recordId,
            write.status === 'posted'
              ? { status: 'posted', commentId: write.commentId, error: null, postedAt: new Date() }
              : { status: 'failed', error: write.error },
          )
        })
      }
      results.push({ recordId, outcome: posted.outcome })
    }

    return { outcome: results.length === 0 ? ('none-due' as const) : ('ran' as const), results }
  },
)
