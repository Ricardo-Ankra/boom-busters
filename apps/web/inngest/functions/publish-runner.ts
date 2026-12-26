import {
  lineUpDepicts,
  countUploadsSince,
  getPublishRecord,
  getRender,
  getShort,
  latestRender,
  listCastMembers,
  listShotSlots,
  channelForProject,
  channelYoutubeConnected,
  channelYoutubeToken,
  recordChannelYoutubeVerify,
  channelYoutubeReconnectNeeded,
  mergePublishMetadata,
  recordTextSent,
  requestLinkComment,
  sentTextOf,
  updatePublishRecord,
} from '@boom-busters/db'
import { beginUpload } from '@boom-busters/db'
import {
  describeYoutubeAction,
  FIRST_CHANNEL_ID,
  FIRST_CHANNEL_SLUG,
  mapYoutubeError,
  type YoutubeErrorAction,
  newId,
  parseEventData,
  PublishMetadataSchema,
  quotaDayStartUtc,
  serialiseError,
  UPLOAD_ROUND_BUDGET_MS,
  UploadYoutubeResultSchema,
} from '@boom-busters/schemas'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { NonRetriableError } from 'inngest'
import { channelHref } from '@/lib/channel-href'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { brokerCallbackUrl, brokerConfigured, submitMediaJob } from '@/lib/broker'
import { notify } from '@/lib/notify'
import { titleWaitsReason } from '@/lib/publish-record-rules'
import { nextQuotaDay } from '@/lib/quota-day'
import { syntheticLikenesses } from '@/lib/publish-review'
import { presignGet, storageConfigured } from '@/lib/storage'
import { composeUploadText } from '@/lib/upload-text'
import { refreshAccessToken, setThumbnail, videoProcessed, YoutubeAuthError } from '@/lib/youtube'
import { inngest } from '../client'
import { events } from '../events'

/**
 * publish-runner (build spec section 7.2 item 8): per item, on the UI's
 * schedule action. Preconditions checked in words → the §5 atomic
 * `draft → uploading` claim → media-utils streams S3 → YouTube (the Lambda
 * gets a short-lived access token, never the refresh token, §9) →
 * thumbnail (required on masters, optional on Shorts — decision 232) →
 * processing poll → `status='scheduled'` → notification.
 *
 * Failures go through the error mapper, never raw: quota exhaustion
 * requeues for the next Pacific quota day, the channel's upload limit
 * pauses a day, dead credentials mark the connection invalid (which is
 * what puts the Reconnect card up), transients re-emit with an attempt
 * cap, and everything else fails this one item.
 *
 * A refused PRECONDITION leaves the record in `draft` with the reason in
 * its error field — the Publish screen shows why, and fixing it re-offers
 * the same button. Only a real upload failure moves a record to `failed`.
 */

const FUNCTION_ID = 'publish-runner'

const RECONNECT_MESSAGE =
  'The YouTube connection for this channel needs reconnecting. Open Settings, Connections.'

/**
 * How long one upload round may stay silent. A round is one Lambda invocation
 * with a 12 minute budget inside a 15 minute Lambda; 20 minutes leaves margin,
 * and a round killed without a callback then stalls the publish for 20
 * minutes, not hours.
 */
const UPLOAD_ROUND_TIMEOUT = '20m'

/**
 * A Lambda invocation lasts at most 15 minutes, so a big master uploads in
 * rounds of `UPLOAD_ROUND_BUDGET_MS` on one resumable session. 30 rounds is
 * about six hours of upload, the same hard stop the job has always had.
 */
const UPLOAD_ROUNDS_MAX = 30

/** Transient-failure re-emits stop here. */
const MAX_ATTEMPTS = 3

/** A slot this close counts as passed: YouTube publishes at once on a past `publishAt`. */
const SLOT_MARGIN_MS = 2 * 60_000

/** Says on the record when a sleeping upload starts by itself, or that it no longer waits. */
const setUploadWait = (recordId: string, until: Date | null): Promise<void> =>
  until
    ? mergePublishMetadata(db, recordId, { uploadWaitsUntil: until.toISOString() })
    : mergePublishMetadata(db, recordId, {}, ['uploadWaitsUntil'])

/** Whether waiting until `wakeAt` would outlast the slot. */
function slotMissedBy(publishAtIso: string, wakeAt: Date): boolean {
  return new Date(publishAtIso).getTime() <= wakeAt.getTime() + SLOT_MARGIN_MS
}

const utcMoment = (at: Date) => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

/** How long the processing poll waits before declaring victory anyway. */
const PROCESSING_POLLS = 5

export type UploadRound =
  | { kind: 'done'; videoId: string }
  | { kind: 'resume'; resume: { uploadUrl: string; offset: number } }
  | { kind: 'unreadable' }

/**
 * What one finished upload round says to do next. The result union tries the
 * finished shape first, so the in-progress discriminant is checked on the raw
 * value before anything looks for a `videoId`.
 */
export function nextUploadRound(result: unknown): UploadRound {
  const parsed = UploadYoutubeResultSchema.safeParse(result)
  if (!parsed.success) return { kind: 'unreadable' }
  const value = parsed.data
  if (value.status === 'in-progress' && 'uploadUrl' in value) {
    return { kind: 'resume', resume: { uploadUrl: value.uploadUrl, offset: value.offset } }
  }
  if ('videoId' in value) return { kind: 'done', videoId: value.videoId }
  return { kind: 'unreadable' }
}

export const publishRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Publish',
    retries: 2,
    // One upload at a time: quota politeness, and the budget count cannot
    // race itself.
    concurrency: [{ limit: 1 }],
    // And one live run per target: a double-fired publish for the same video
    // cancels the upload it duplicates rather than queueing behind it
    // (decision 233, amended).
    singleton: { key: 'event.data.targetId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      const data = event.data.event.data
      const targetType = data['targetType']
      const targetId = data['targetId']
      if ((targetType !== 'master' && targetType !== 'short') || typeof targetId !== 'string') {
        return
      }
      const record = await getPublishRecord(db, targetType, targetId)
      if (!record || record.status === 'scheduled' || record.status === 'live') return
      await updatePublishRecord(db, record.id, {
        status: 'failed',
        error: serialiseError(event.data.error),
      })
      // The in-body failure paths notify; a crash that exhausted its retries
      // must not be the one publish failure nobody hears about (decision 236).
      const projectId = data['projectId']
      await notify({
        kind: 'run-failed',
        title: 'An upload failed',
        body: String(event.data.error?.message ?? 'Unknown error'),
        href:
          typeof projectId === 'string'
            ? `/projects/${projectId}?stage=publish`
            : channelHref(FIRST_CHANNEL_SLUG, '/calendar'),
      })
    },
    triggers: [events.publishRequested],
  },
  async ({ event, step }) => {
    const {
      projectId,
      targetType,
      targetId,
      attempt,
      slotted: askedOnSlot,
    } = parseEventData('publish/requested', event.data)
    const mocked = mockProvidersEnabled()

    // -----------------------------------------------------------------------
    // Preconditions, checked in words (spec section 7.2 item 8)
    // -----------------------------------------------------------------------

    // Read again after any wait (decision 575): the record stays editable while
    // the run sleeps, so its text, its slot and its files may all have changed.
    // `waited`: the owner was told it would upload, so any refusal is told too.
    const readUpload = async ({ onSlot, waited }: { onSlot: boolean; waited: boolean }) => {
      const record = await getPublishRecord(db, targetType, targetId)
      if (!record) {
        throw new NonRetriableError('No publish record exists — the schedule action makes one.')
      }
      if (record.status !== 'draft') {
        return { ok: false as const, refusal: null, skipped: record.status }
      }

      const channel = await channelForProject(db, projectId)
      const refuse = async (message: string, tell = waited) => {
        await updatePublishRecord(db, record.id, { error: { message } })
        await setUploadWait(record.id, null)
        if (tell) {
          await notify({
            kind: 'run-failed',
            title: 'The upload did not run',
            body: message,
            href: `/projects/${projectId}?stage=publish`,
          })
        }
        return { ok: false as const, refusal: message, skipped: null }
      }

      if (!record.publishAt) return refuse('No publish slot is chosen yet.')
      const waits = targetType === 'master' ? await titleWaitsReason(record.id) : null
      if (waits) return refuse(waits)
      const metadata = PublishMetadataSchema.safeParse(record.metadata)
      if (!metadata.success) {
        const badTags = metadata.error.issues.some((issue) => issue.path[0] === 'tags')
        return refuse(
          badTags
            ? "The tags break YouTube's limits (500 characters in all, quotes included) — remove some on the Publish screen."
            : targetType === 'master'
              ? 'Line up a title and a thumbnail first.'
              : 'The metadata is not approved yet — a title is the minimum.',
        )
      }
      if (targetType === 'master' && record.uploadedThumbKeys.length === 0) {
        return refuse('No thumbnail is uploaded yet — masters need one before upload.')
      }

      // Composed from the draft now, not at scheduling: an edit made while the
      // upload waited, or before a retry, is what goes up.
      const text = await composeUploadText(db, {
        type: targetType,
        projectId,
        metadata: record.metadata,
      })
      if (!text.ok) return refuse(text.error)

      let videoS3Key: string | undefined
      if (targetType === 'master') {
        const render = await latestRender(db, projectId, 'master')
        if (render?.status !== 'done' || !render.outputS3Key) {
          return refuse('There is no finished master render to upload.')
        }
        videoS3Key = render.outputS3Key
      } else {
        const short = await getShort(db, targetId)
        if (!short) throw new NonRetriableError(`Short ${targetId} no longer exists`)
        // The related-link chip is deliberately not checked here (decision
        // 226): the link can only be set in Studio once the Short is ON
        // YouTube, so it is a post-upload reminder, not a precondition.
        const render = short.renderId ? await getRender(db, short.renderId) : undefined
        if (render?.status !== 'done' || !render.outputS3Key) {
          return refuse('This Short has no finished render to upload.')
        }
        videoS3Key = render.outputS3Key
      }

      if (!mocked) {
        if (!brokerConfigured() || !storageConfigured()) {
          return refuse('The render broker or R2 is not configured — uploads run in media-utils.')
        }
        const refreshToken = await channelYoutubeToken(
          db,
          channel.channelId,
          env.SECRETS_ENCRYPTION_KEY,
        )
        if (!refreshToken) return refuse('YouTube is not connected — Settings → Connections.')
        // A token on an unverified or invalid connection may belong to another
        // YouTube account: never upload with it.
        if (!(await channelYoutubeConnected(db, channel.channelId))) {
          return refuse(RECONNECT_MESSAGE)
        }
      }

      // The altered-content label (decision 252): any chosen generated still
      // that depicts a real person. Shorts are cut from the same visuals. A
      // master's lined-up generated thumbnails count too; a Short's thumbnail
      // is an upload, and the master's is not on it. Read here, in the step:
      // a run parked before this shipped replays its old result.
      const containsSyntheticMedia =
        syntheticLikenesses(
          await listShotSlots(db, projectId),
          (await listCastMembers(db, projectId)).map((member) => member.name),
        ).length > 0 ||
        (targetType === 'master' && (await lineUpDepicts(db, record.id)).length > 0)
      /**
       * How this item goes public (decision 226). A slot ahead of now is the
       * classic schedule: private with a `publishAt` YouTube flips itself.
       * A moment that is NOT ahead is a publish-now: `privacyStatus` decides
       * — 'public' goes live as soon as processing ends (post-audit), and
       * 'private' goes up with no moment at all, because YouTube publishes a
       * video at once on a past `publishAt`; the human flips it in Studio
       * (pre-audit). An upload made for a slot is not a publish-now: once the
       * slot has passed it is refused and the owner picks another.
       */
      const scheduledAhead = record.publishAt.getTime() > Date.now() + SLOT_MARGIN_MS
      if (onSlot && !scheduledAhead) {
        return refuse(
          'Its publish time passed before the upload could start, so nothing was uploaded. Pick a new slot.',
          true,
        )
      }
      return {
        ok: true as const,
        refusal: null,
        skipped: null,
        recordId: record.id,
        videoS3Key,
        metadata: { ...metadata.data, description: text.description, tags: text.tags },
        publishAtIso: record.publishAt.toISOString(),
        privacyStatus: record.privacyStatus,
        scheduledAhead,
        thumbKey: record.uploadedThumbKeys[0] ?? null,
        dailyBudget: channel.settings.publish.dailyUploadBudget,
        containsSyntheticMedia,
      }
    }
    const stopped = (read: { refusal: string | null; skipped: string | null }) =>
      read.skipped !== null
        ? { targetType, targetId, outcome: 'already-handled' as const, status: read.skipped }
        : { targetType, targetId, outcome: 'refused' as const, reason: read.refusal }

    const first = await step.run('preflight', () =>
      readUpload({ onSlot: askedOnSlot === true, waited: false }),
    )
    if (!first.ok) return stopped(first)
    let preflight = first
    // An event sent before `slotted` existed: a moment ahead was a slot.
    const slotted = askedOnSlot ?? first.scheduledAhead

    // -----------------------------------------------------------------------
    // The daily budget: over it, the item sleeps into the next quota day
    // -----------------------------------------------------------------------

    const budget = await step.run('check-budget', async () => {
      const { channelId } = await channelForProject(db, projectId)
      const started = await countUploadsSince(db, channelId, quotaDayStartUtc(new Date()))
      if (started < preflight.dailyBudget) return { ok: true as const, wakeAtIso: null }
      return { ok: false as const, wakeAtIso: nextQuotaDay(new Date()).toISOString() }
    })

    if (!budget.ok && budget.wakeAtIso !== null) {
      const wakeAt = new Date(budget.wakeAtIso)
      // Told now, while there is still time to pick a slot, and not tomorrow
      // when it has gone (decision 575).
      if (slotted && slotMissedBy(preflight.publishAtIso, wakeAt)) {
        await step.run('slot-before-budget', async () => {
          const message =
            `The daily upload budget (${preflight.dailyBudget}) is spent, and uploads start ` +
            `again at ${utcMoment(wakeAt)}, after this slot. Pick a later slot.`
          await updatePublishRecord(db, preflight.recordId, { error: { message } })
          await notify({
            kind: 'run-failed',
            title: 'The upload did not run',
            body: message,
            href: `/projects/${projectId}?stage=publish`,
          })
        })
        return { targetType, targetId, outcome: 'slot-before-budget' as const }
      }
      await step.run('note-queued', async () => {
        await setUploadWait(preflight.recordId, wakeAt)
        await notify({
          kind: 'heads-up',
          title: 'Upload queued',
          body:
            `The daily upload budget (${preflight.dailyBudget}) is spent; this ` +
            `${targetType} starts by itself after ${utcMoment(wakeAt)}.`,
          href: `/projects/${projectId}?stage=publish`,
        })
      })
      await step.sleepUntil('wait-quota-day', wakeAt)
      const retry = await step.run('recheck-budget', async () => {
        const { channelId } = await channelForProject(db, projectId)
        const started = await countUploadsSince(db, channelId, quotaDayStartUtc(new Date()))
        return started < preflight.dailyBudget
      })
      if (!retry) {
        await step.run('budget-still-spent', async () => {
          await updatePublishRecord(db, preflight.recordId, {
            error: { message: 'The upload budget was spent again before this item ran.' },
          })
          await setUploadWait(preflight.recordId, null)
          // "Queued" made a promise; breaking it silently left
          // an upload that never happened and nobody told (decision 236).
          await notify({
            kind: 'run-failed',
            title: 'The queued upload did not run',
            body:
              'The daily upload budget was spent again before this item got its turn. ' +
              'Schedule it again when there is room.',
            href: `/projects/${projectId}?stage=publish`,
          })
        })
        return { targetType, targetId, outcome: 'budget-deferred' as const }
      }
      const again = await step.run('preflight-after-wait', () =>
        readUpload({ onSlot: slotted, waited: true }),
      )
      if (!again.ok) return stopped(again)
      preflight = again
    }

    // -----------------------------------------------------------------------
    // The atomic claim — the §5 double-upload guard
    // -----------------------------------------------------------------------

    const claimed = await step.run('claim', async () => {
      const row = await beginUpload(db, preflight.recordId)
      if (row) await setUploadWait(preflight.recordId, null)
      return row !== undefined
    })
    if (!claimed) {
      return { targetType, targetId, outcome: 'already-uploading' as const }
    }

    // The draft was open until the claim, so text saved after the checks is
    // read here and goes up (decision 585). When it cannot, the checked text
    // goes and the new text stays a To do.
    const upload = await step.run('text-at-claim', async () => {
      const checked = { metadata: preflight.metadata, sent: null }
      const record = await getPublishRecord(db, targetType, targetId)
      if (!record) return checked
      const text = await composeUploadText(db, {
        type: targetType,
        projectId,
        metadata: record.metadata,
      })
      if (!text.ok) return checked
      const metadata = PublishMetadataSchema.safeParse({
        ...record.metadata,
        description: text.description,
        tags: text.tags,
      })
      if (!metadata.success) return checked
      // The record says from here on what is on its way.
      const sent = sentTextOf(record.metadata)
      await recordTextSent(db, record.id, sent, text.description)
      return { metadata: metadata.data, sent }
    })
    /** Again once the video is on YouTube: a save under way at the claim may have landed since. */
    const recordSent = () =>
      recordTextSent(db, preflight.recordId, upload.sent, upload.metadata.description)

    // -----------------------------------------------------------------------
    // Mock path: the bookkeeping without YouTube
    // -----------------------------------------------------------------------

    if (mocked) {
      await step.run('mock-scheduled', async () => {
        await updatePublishRecord(db, preflight.recordId, {
          status: 'scheduled',
          youtubeVideoId: `mock-${targetId.slice(-8)}`,
          error: null,
        })
        await recordSent()
        // Decision 538: a Short that goes public by itself (public now, or
        // scheduled ahead) earns the documentary link comment. A private
        // publish-now Short stays null: the owner uses the button once it is
        // public. Masters never get one.
        if (
          targetType === 'short' &&
          (preflight.privacyStatus === 'public' || preflight.scheduledAhead)
        ) {
          await requestLinkComment(db, preflight.recordId)
        }
        await notify({
          kind: 'publish-success',
          title: `Scheduled (mock): ${upload.metadata.title}`,
          body: preflight.scheduledAhead
            ? `The ${targetType} is scheduled for ${preflight.publishAtIso} — mock mode, nothing reached YouTube.`
            : `The ${targetType} would upload immediately — mock mode, nothing reached YouTube.`,
          href: `/projects/${projectId}?stage=publish`,
        })
      })
      return { targetType, targetId, outcome: 'mock-scheduled' as const }
    }

    // -----------------------------------------------------------------------
    // Live: mint the short-lived token, hand the job to media-utils
    // -----------------------------------------------------------------------

    const mintAccessToken = async () => {
      const channel = await channelForProject(db, projectId)
      const refreshToken = await channelYoutubeToken(
        db,
        channel.channelId,
        env.SECRETS_ENCRYPTION_KEY,
      )
      if (!refreshToken) throw new NonRetriableError('The YouTube connection vanished mid-run.')
      if (!(await channelYoutubeConnected(db, channel.channelId))) {
        // It went invalid after the preflight (a reconnect to another
        // account, a dead ping): fail the claimed record rather than upload.
        await updatePublishRecord(db, preflight.recordId, {
          status: 'failed',
          error: { message: RECONNECT_MESSAGE },
        })
        return { ok: false as const }
      }
      try {
        const grant = await refreshAccessToken(refreshToken)
        return { ok: true as const, accessToken: grant.accessToken }
      } catch (error) {
        if (error instanceof YoutubeAuthError && error.needsReconnect) {
          // Transition-only, and the same kind the analytics cron uses: one
          // dead token is one problem, not one email per touchpoint
          // (decision 236). The failed record still names it either way.
          const alreadyDead = (await channelYoutubeReconnectNeeded(db, channel.channelId)).needed
          await recordChannelYoutubeVerify(db, channel.channelId, 'invalid')
          await updatePublishRecord(db, preflight.recordId, {
            status: 'failed',
            error: { message: describeYoutubeAction({ kind: 'reconnect' }) },
          })
          if (!alreadyDead) {
            await notify({
              kind: 'reconnect-youtube',
              title: 'YouTube needs reconnecting',
              body: 'The stored consent is no longer honoured. Reconnect in Settings → Connections.',
              href: channelHref(channel.slug, '/settings', { tab: 'connections' }),
            })
          }
          return { ok: false as const }
        }
        throw error
      }
    }

    const minted = await step.run('mint-token', mintAccessToken)
    if (!minted.ok) return { targetType, targetId, outcome: 'reconnect' as const }

    // -----------------------------------------------------------------------
    // Rounds: each submit uploads for a budget, then reports where it got to.
    // Round 0 keeps the original step ids so a parked run replays; later
    // rounds mint a fresh token (one lasts an hour, a round at most 15 min).
    // -----------------------------------------------------------------------

    let accessToken = minted.accessToken
    let resume: { uploadUrl: string; offset: number } | undefined
    let videoId: string | undefined
    let failed: { message: string; capped: boolean } | null = null

    for (let round = 0; ; round += 1) {
      if (round > 0) {
        const fresh = await step.run(`mint-token-${round}`, mintAccessToken)
        if (!fresh.ok) return { targetType, targetId, outcome: 'reconnect' as const }
        accessToken = fresh.accessToken
      }

      const jobId = await step.run(
        round === 0 ? 'submit-upload' : `submit-upload-${round}`,
        async () => {
          const id = newId<'run'>()
          // The project's frozen bible, read here and not carried from an earlier
          // step. The first channel sends no language (its upload stays as it was); its
          // opt-in is a one-line change to this condition when the owner asks.
          const { channelId, bible } = await channelForProject(db, projectId)
          const language = bible.language !== '' && channelId !== FIRST_CHANNEL_ID
          await submitMediaJob({
            kind: 'upload-youtube',
            jobId: id,
            projectId,
            callbackUrl: brokerCallbackUrl(),
            videoS3Key: preflight.videoS3Key,
            accessToken,
            title: upload.metadata.title,
            description: upload.metadata.description,
            tags: upload.metadata.tags,
            privacyStatus: preflight.privacyStatus,
            ...(preflight.containsSyntheticMedia ? { containsSyntheticMedia: true } : {}),
            ...(bible.youtubeCategoryId !== null ? { categoryId: bible.youtubeCategoryId } : {}),
            ...(language
              ? { defaultLanguage: bible.language, defaultAudioLanguage: bible.language }
              : {}),
            // Only a private video with a moment still ahead carries `publishAt`:
            // on a past one YouTube publishes at once, and a public upload needs none.
            budgetMs: UPLOAD_ROUND_BUDGET_MS,
            ...(resume ? { resume } : {}),
            ...(preflight.privacyStatus === 'private' && preflight.scheduledAhead
              ? { publishAt: preflight.publishAtIso }
              : {}),
          })
          return id
        },
      )

      const completion = await step.waitForEvent(
        round === 0 ? 'await-upload' : `await-upload-${round}`,
        {
          event: 'media/job.completed',
          timeout: UPLOAD_ROUND_TIMEOUT,
          if: `async.data.jobId == "${jobId}"`,
        },
      )

      if (!completion || completion.data.ok !== true) {
        failed = {
          message:
            completion?.data.error ??
            `no completion within ${UPLOAD_ROUND_TIMEOUT}, the job may be dead`,
          capped: false,
        }
        break
      }

      const next = nextUploadRound(completion.data.result)
      if (next.kind === 'done') {
        videoId = next.videoId
        break
      }
      if (next.kind === 'unreadable') {
        failed = { message: 'the upload completed without a readable result', capped: false }
        break
      }
      if (round + 1 >= UPLOAD_ROUNDS_MAX) {
        failed = {
          message: `the upload did not finish in ${UPLOAD_ROUNDS_MAX} rounds`,
          capped: true,
        }
        break
      }
      resume = next.resume
    }

    // -----------------------------------------------------------------------
    // Failure: through the mapper, never raw
    // -----------------------------------------------------------------------

    if (failed !== null) {
      const { message } = failed
      // The round cap has no YouTube reason in it for the mapper to find, and
      // an upload that crawled is worth one more go: it is a retry.
      const action: YoutubeErrorAction = failed.capped
        ? { kind: 'retry' }
        : mapYoutubeError({ message })

      if (action.kind === 'requeue-tomorrow' || action.kind === 'pause-queue') {
        const wakeAt =
          action.kind === 'requeue-tomorrow'
            ? nextQuotaDay(new Date())
            : new Date(Date.now() + action.hours * 3600 * 1000)
        // The new run would refuse the passed slot tomorrow: say it today.
        const slotMissed = slotted && slotMissedBy(preflight.publishAtIso, wakeAt)
        await step.run('requeue-note', async () => {
          const message = slotMissed
            ? `YouTube takes no more uploads until ${utcMoment(wakeAt)}, after this slot. Pick a later slot.`
            : describeYoutubeAction(action)
          await updatePublishRecord(db, preflight.recordId, {
            status: 'draft',
            error: { message },
          })
          if (!slotMissed) await setUploadWait(preflight.recordId, wakeAt)
          await notify({
            kind: 'run-failed',
            title: slotMissed ? 'The upload did not run' : 'Upload deferred',
            body: message,
            href: `/projects/${projectId}?stage=publish`,
          })
        })
        if (slotMissed) return { targetType, targetId, outcome: 'slot-before-budget' as const }
        await step.sleepUntil('requeue-wait', wakeAt)
        await step.sendEvent('requeue-emit', [
          events.publishRequested.create({ projectId, targetType, targetId, slotted }),
        ])
        return { targetType, targetId, outcome: 'requeued' as const }
      }

      if (action.kind === 'retry' && (attempt ?? 0) < MAX_ATTEMPTS - 1) {
        await step.run('retry-note', async () => {
          await updatePublishRecord(db, preflight.recordId, {
            status: 'draft',
            error: { message: describeYoutubeAction(action) },
          })
          await setUploadWait(preflight.recordId, new Date(Date.now() + 10 * 60_000))
        })
        await step.sleep('retry-wait', '10m')
        await step.sendEvent('retry-emit', [
          events.publishRequested.create({
            projectId,
            targetType,
            targetId,
            attempt: (attempt ?? 0) + 1,
            slotted,
          }),
        ])
        return { targetType, targetId, outcome: 'retrying' as const }
      }

      await step.run('upload-failed', async () => {
        const channel = await channelForProject(db, projectId)
        if (action.kind === 'reconnect') {
          await recordChannelYoutubeVerify(db, channel.channelId, 'invalid')
        }
        await updatePublishRecord(db, preflight.recordId, {
          status: 'failed',
          error: { message: `${describeYoutubeAction(action)} (${message})` },
        })
        await notify({
          kind: 'run-failed',
          title: `Upload failed: ${upload.metadata.title}`,
          body: describeYoutubeAction(action),
          href:
            action.kind === 'reconnect'
              ? channelHref(channel.slug, '/settings', { tab: 'connections' })
              : `/projects/${projectId}?stage=publish`,
        })
      })
      return { targetType, targetId, outcome: 'failed' as const }
    }

    if (videoId === undefined) throw new NonRetriableError('The upload ended without a videoId.')

    await step.run('record-video', () =>
      updatePublishRecord(db, preflight.recordId, {
        status: 'uploaded',
        youtubeVideoId: videoId,
        error: null,
      }),
    )

    // -----------------------------------------------------------------------
    // Thumbnail — a failure here warns, never unschedules. Required on
    // masters; a Short's is optional and set only when one is stored
    // (decision 232 — Shorts surfaces like search show it).
    // -----------------------------------------------------------------------

    if (preflight.thumbKey !== null) {
      await step.run('set-thumbnail', async () => {
        // The record stays editable while a run sleeps for the quota day, so
        // the key memoised by preflight may be gone: read what it lists now.
        const current = await getPublishRecord(db, targetType, targetId)
        const thumbKey = current?.uploadedThumbKeys[0] ?? preflight.thumbKey!
        const url = await presignGet(thumbKey)
        const response = await fetch(url)
        if (!response.ok) {
          console.error('[publish] stored thumbnail unreadable:', response.status)
          await notify({
            kind: 'run-failed',
            title: 'Thumbnail did not stick',
            body: 'The video is scheduled, but its stored thumbnail could not be read. Set it in Studio.',
            href: `/projects/${projectId}?stage=publish`,
          })
          return
        }
        const bytes = Buffer.from(await response.arrayBuffer())
        const contentType = thumbKey.endsWith('.jpg') ? 'image/jpeg' : 'image/png'
        const result = await setThumbnail(accessToken, videoId, bytes, contentType)
        if (!result.ok) {
          console.error('[publish] thumbnails.set failed:', result.error)
          await notify({
            kind: 'run-failed',
            title: 'Thumbnail did not stick',
            body: `The video is scheduled, but thumbnails.set failed: ${result.error}. Set it in Studio.`,
            href: `/projects/${projectId}?stage=publish`,
          })
        }
      })
    }

    // -----------------------------------------------------------------------
    // Processing poll, bounded — then scheduled
    // -----------------------------------------------------------------------

    for (let poll = 0; poll < PROCESSING_POLLS; poll += 1) {
      const processed = await step.run(`poll-processing-${poll}`, () =>
        videoProcessed(accessToken, videoId),
      )
      if (processed) break
      if (poll < PROCESSING_POLLS - 1) await step.sleep(`processing-wait-${poll}`, '60s')
    }

    await step.run('scheduled', async () => {
      await updatePublishRecord(db, preflight.recordId, { status: 'scheduled', error: null })
      await recordSent()
      // Decision 538: as on the mock path above.
      if (
        targetType === 'short' &&
        (preflight.privacyStatus === 'public' || preflight.scheduledAhead)
      ) {
        await requestLinkComment(db, preflight.recordId)
      }
      await notify({
        kind: 'publish-success',
        title: `Scheduled: ${upload.metadata.title}`,
        body:
          preflight.privacyStatus === 'public'
            ? `Public on YouTube (${videoId}) — live as soon as processing finishes.`
            : preflight.scheduledAhead
              ? `Private on YouTube (${videoId}), goes public ${preflight.publishAtIso}.`
              : `Private on YouTube (${videoId}) with no scheduled moment — flip it public in Studio.`,
        href: `/projects/${projectId}?stage=publish`,
      })
    })

    return { targetType, targetId, outcome: 'scheduled' as const, videoId }
  },
)
