'use server'

import { createHash } from 'node:crypto'
import {
  approvedTalkingPointSet,
  ensurePublishRecord,
  getProject,
  earliestScheduledPointShort,
  getPublishRecord,
  getRender,
  getShort,
  hasLiveRun,
  latestRender,
  latestScriptParagraphSources,
  listThumbnails,
  listVariants,
  mergePublishMetadata,
  requestLinkComment,
  addUploadedThumbnail,
  channelForProject,
  scheduledPublishItems,
  resyncOnVideo,
  setProjectStage,
  updatePublishRecord,
} from '@boom-busters/db'
import type { PublishRecordRow } from '@boom-busters/db'
import {
  benchLocked,
  CHAPTER_GLOSS_MAX,
  HASHTAGS_MAX,
  THUMBNAILS_MAX,
  thumbnailInFlight,
  splitHashtags,
  PublishDraftSchema,
  PublishMetadataSchema,
  setBeingPlanned,
  tagBudgetMessage,
  UlidSchema,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { movePublishAt } from '@/lib/youtube'
import { youtubeAccessFor } from '@/lib/youtube-access'
import { composeUploadText } from '@/lib/upload-text'
import { loadTextContext } from '@/lib/text-context'
import { holdingText } from '@/lib/text-job'
import { TEXT_STEP } from '@/lib/text-steps'
import { writeDescription } from '@/lib/description-writing'
import { testRunningReason } from '@/lib/test-running'
import { clashAt, clashRefusal } from '@/lib/slot-clash'
import { scoreTagList } from '@/lib/tag-scoring'
import { readThumbnailUpload } from '@/lib/thumbnail-upload-file'
import { deleteObject, putObject, R2_PREFIX, storageConfigured } from '@/lib/storage'
import { THUMB_LIMIT } from '@/lib/thumbnail-rules'
import { inngest } from '@/inngest/client'
import {
  editableReason,
  parseTarget,
  projectIdOf,
  requireOwner,
  textEditableReason,
  textRunReason,
} from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'
import { textOnYoutube, titleWaitsReason } from '@/lib/publish-record-rules'
import { events } from '@/inngest/events'

/**
 * The Publish screen's actions (build spec section 11.3). The one with teeth
 * is `schedulePublish`: it writes the `publish_records` row FIRST — slot,
 * composed description, final metadata — and only then emits
 * `publish/requested` (spec section 7.2 item 8: the runner never uploads
 * without an existing row to claim). Everything else is curation: drafts,
 * generated titles, thumbnails, and the stage handover from Shorts.
 */

export type { ActionResult }

/**
 * Draft fields merged over what the jsonb already holds — never replaced. The
 * merge happens in SQL, so a key another writer put there while this action
 * waited on a model call (a Generate claim, a set note) is kept.
 */
async function mergeDraft(record: PublishRecordRow, patch: Record<string, unknown>): Promise<void> {
  await mergePublishMetadata(db, record.id, patch)
}

// ---------------------------------------------------------------------------
// Drafting
// ---------------------------------------------------------------------------

export async function savePublishDraft(
  targetType: string,
  targetId: string,
  draft: {
    /** Every field is optional: one that is absent leaves what is stored untouched. */
    title?: string
    descriptionBody?: string
    tags?: string
    /** A comma or a "#" starts each one; the words inside one are joined (decision 303). */
    hashtags?: string
    /** By chapter id (decision 303). Absent keeps what is stored. */
    chapterGlosses?: Record<string, string>
  },
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const tags =
    draft.tags === undefined
      ? undefined
      : draft.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0)
  const hashtags =
    draft.hashtags === undefined ? undefined : splitHashtags(draft.hashtags).slice(0, HASHTAGS_MAX)

  const parsed = PublishDraftSchema.safeParse({
    // A master's title is the line-up's: `syncOnVideo` writes it, this never does.
    title: type === 'master' ? undefined : draft.title?.trim() || undefined,
    ...(draft.descriptionBody !== undefined ? { descriptionBody: draft.descriptionBody } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(hashtags !== undefined ? { hashtags } : {}),
    ...(draft.chapterGlosses !== undefined ? { chapterGlosses: draft.chapterGlosses } : {}),
  })
  if (!parsed.success) {
    return {
      ok: false,
      error:
        "That draft does not fit YouTube's limits — 100 characters of title, 60 tags of 100 " +
        `characters each, chapter notes of ${CHAPTER_GLOSS_MAX} characters.`,
    }
  }
  if (tags !== undefined && youtubeTagChars(parsed.data.tags) > YOUTUBE_TAGS_MAX_CHARS) {
    return { ok: false, error: tagBudgetMessage(parsed.data.tags) }
  }

  const record = await ensurePublishRecord(db, type, targetId)
  const blocked =
    (parsed.data.title !== undefined ? editableReason(record) : textEditableReason(record)) ??
    textRunReason(record)
  if (blocked) return { ok: false, error: blocked }

  // An opening the owner rewrote is theirs, for the script as it is now
  // (decision 303); one left as it was keeps the version it was written for.
  const stored = PublishDraftSchema.safeParse(record.metadata)
  const body = parsed.data.descriptionBody ?? ''
  const rewritten =
    draft.descriptionBody !== undefined &&
    (!stored.success || (stored.data.descriptionBody ?? '') !== body)
  const { scriptVersion } = rewritten
    ? await latestScriptParagraphSources(db, projectId)
    : { scriptVersion: undefined }

  const sendsText = [draft.descriptionBody, draft.tags, draft.hashtags, draft.chapterGlosses].some(
    (field) => field !== undefined,
  )
  await mergeDraft(record, {
    ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
    ...(draft.descriptionBody !== undefined ? { descriptionBody: body } : {}),
    ...(rewritten ? { bodyScriptVersion: scriptVersion } : {}),
    ...(tags !== undefined ? { tags: parsed.data.tags } : {}),
    ...(hashtags !== undefined ? { hashtags: parsed.data.hashtags } : {}),
    ...(draft.chapterGlosses !== undefined ? { chapterGlosses: parsed.data.chapterGlosses } : {}),
    ...(sendsText && textOnYoutube(record) ? { youtubeTextPending: true } : {}),
  })

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * The search description (decisions 303 and 579): the opening, a gloss per
 * chapter, three hashtags and tags, checked against the research and written
 * again once when a check fails. Mock mode answers locally. Everything it
 * writes stays editable before scheduling.
 */
export async function generateDescription(
  targetType: string,
  targetId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  const record = await ensurePublishRecord(db, type, targetId)
  const blocked = textEditableReason(record)
  if (blocked) return { ok: false, error: blocked }

  const written = await holdingText(record.id, TEXT_STEP.description, async () => {
    const loaded = await loadTextContext(type, targetId)
    if (!loaded.ok) return loaded
    const { ok, ...rest } = await writeDescription(loaded.context)
    return ok ? { ok } : { ok, ...rest }
  })
  if (written.ok) revalidatePath(`/projects/${projectId}`)
  return written
}

/**
 * Score tags (decision 564): VidIQ measures each saved tag that has no score
 * yet, on the owner's press only, through the monthly cap and the ledger. A
 * failure part-way keeps what was bought and says why, as title scoring does.
 */
export async function scoreTags(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const record = await ensurePublishRecord(db, type, targetId)
  const blocked = textEditableReason(record) ?? textRunReason(record)
  if (blocked) return { ok: false, error: blocked }

  const stored = PublishDraftSchema.safeParse(record.metadata)
  const draft = stored.success ? stored.data : PublishDraftSchema.parse({})
  if (draft.tags.length === 0) return { ok: false, error: 'There are no saved tags to score.' }
  // Own keys only: a tag spelt like an Object method ("constructor") is not scored by inheritance.
  const unscored = draft.tags.filter((tag) => !Object.hasOwn(draft.tagScores, tag.toLowerCase()))
  if (unscored.length === 0) return { ok: false, error: 'Every tag is already scored.' }

  const channel = await channelForProject(db, projectId)
  const scored = await scoreTagList({ channelId: channel.channelId, projectId, tags: unscored })
  await mergeDraft(record, {
    tagScores: { ...draft.tagScores, ...scored.scores },
    tagScoreNote: scored.note,
  })
  revalidatePath(`/projects/${projectId}`)
  return scored.note === '' ? { ok: true } : { ok: false, error: scored.note }
}

// ---------------------------------------------------------------------------
// Thumbnails — required on masters, optional on Shorts (decision 232). The
// Shorts feed plays the video itself, but search results and channel pages
// show the thumbnail, so the owner may set one; nothing gates on it.
// ---------------------------------------------------------------------------

// The rule itself lives in `lib/thumbnail-rules.ts`, which the dropzone
// imports too: a 'use server' module may only EXPORT async functions, but it
// may import whatever it likes, so the two sides no longer keep their own
// copies of the numbers (decision 251).

export async function uploadThumbnail(formData: FormData): Promise<ActionResult> {
  await requireOwner()

  const targetType = String(formData.get('targetType') ?? 'master')
  const targetId = String(formData.get('targetId') ?? '')
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  // PNG or JPEG, read from the bytes, under 2 MB and at least the target's size.
  const upload = await readThumbnailUpload(formData.get('file'), type)
  if (!upload.ok) return upload
  const { bytes, mime, ext } = upload

  if (!storageConfigured()) {
    return { ok: false, error: 'Uploads need R2 configured — there is nowhere to store the image.' }
  }

  const record = await ensurePublishRecord(db, type, targetId)
  const rows = type === 'master' ? await listThumbnails(db, record.id) : []
  if (type === 'master') {
    // The bench only: an upload changes nothing on YouTube until a variant uses it.
    if (benchLocked(record))
      return { ok: false, error: 'The video is uploading. Wait for it to finish.' }
    if (rows.length >= THUMBNAILS_MAX) {
      return { ok: false, error: 'Three thumbnails at most. Remove one first.' }
    }
  } else {
    const blocked = editableReason(record)
    if (blocked) return { ok: false, error: blocked }
    if (record.uploadedThumbKeys.length >= THUMB_LIMIT) {
      return {
        ok: false,
        error: `Three thumbnails are already stored — remove one to add another.`,
      }
    }
  }

  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
  // Keyed by target: the master's targetId IS the projectId, so its keys
  // keep their historical shape; a Short's live under its own id.
  const key = `${R2_PREFIX}/thumbs/${targetId}/${hash}.${ext}`
  const held =
    type === 'master'
      ? rows.some((row) => row.composedKey === key)
      : record.uploadedThumbKeys.includes(key)
  if (held) {
    return { ok: false, error: 'That exact image is already uploaded.' }
  }

  await putObject(key, bytes, mime)
  if (type === 'master') {
    // A master's picture is a thumbnail on the bench: no approval, no variant,
    // nothing written to the record. A variant puts it on the video.
    await addUploadedThumbnail(db, record.id, key)
  } else {
    await updatePublishRecord(db, record.id, {
      uploadedThumbKeys: [...record.uploadedThumbKeys, key],
    })
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

export async function removeThumbnail(
  targetType: string,
  targetId: string,
  key: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  // A master's thumbnails are removed through `removeThumbnailAction`, by id.
  if (type === 'master') {
    return { ok: false, error: "A full film's thumbnail is removed from its own card." }
  }

  const record = await getPublishRecord(db, type, targetId)
  if (!record || !record.uploadedThumbKeys.includes(key)) {
    return { ok: false, error: 'That thumbnail is not on this item.' }
  }
  const blocked = editableReason(record)
  if (blocked) return { ok: false, error: blocked }

  await updatePublishRecord(db, record.id, {
    uploadedThumbKeys: record.uploadedThumbKeys.filter((stored) => stored !== key),
  })
  try {
    await deleteObject(key)
  } catch {
    // Bytes left behind cost fractions of a cent; the record no longer
    // points at them, which is what mattered.
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Scheduling — the fifth gate
// ---------------------------------------------------------------------------

/**
 * The shared write for both ways an upload starts (decision 226): verify the
 * render, compose the final metadata, write the row — status back to draft
 * when retrying a failure — and only then emit `publish/requested`.
 *
 * The runner re-checks all of this (its preflight is the enforcement), but a
 * button that accepts and then immediately refuses in the activity feed is a
 * worse experience than one that says why here.
 */
async function requestUpload(
  type: 'master' | 'short',
  targetId: string,
  projectId: string,
  publishAt: Date,
  privacyStatus: 'private' | 'public',
  /** On a slot, and so refused by the runner once it has passed; not for "Publish now". */
  slotted: boolean,
): Promise<ActionResult> {
  let workingTitle = ''
  // Half-written text is not uploaded: the run still has a title or a description to change.
  const current = await getPublishRecord(db, type, targetId)
  const writing = current ? textRunReason(current) : null
  if (writing) return { ok: false, error: writing }
  if (type === 'master') {
    // Variant 1 is what the upload carries (syncOnVideo records it on the
    // record), so a thumbnail still being composed, or a set still being
    // planned, is waited for.
    const existing = current
    const now = new Date()
    if (existing) {
      // Only variant 1's thumbnail goes up, so only it (or a plan) is waited for.
      const first = (await listVariants(db, existing.id))[0]
      const onVideo = first
        ? (await listThumbnails(db, existing.id)).find((row) => row.id === first.thumbnailId)
        : undefined
      if (
        setBeingPlanned(
          PublishDraftSchema.safeParse(existing.metadata).data?.thumbnailSetRequestedAt,
          now,
        ) ||
        (onVideo !== undefined && thumbnailInFlight(onVideo, now))
      ) {
        return { ok: false, error: 'A set is being made. Wait for it to finish.' }
      }
    }
    const waits = existing ? await titleWaitsReason(existing.id) : null
    if (waits) return { ok: false, error: waits }
    const render = await latestRender(db, projectId, 'master')
    if (render?.status !== 'done' || !render.outputS3Key) {
      return { ok: false, error: 'There is no finished master render to upload.' }
    }
  } else {
    const short = await getShort(db, targetId)
    if (!short) return { ok: false, error: 'Unknown Short' }
    if (short.kind === 'point' && (await beingReplaced(projectId, short.pointId))) {
      return {
        ok: false,
        error:
          'These Shorts are being planned again, so this one cannot go out. Keep the current ' +
          'Shorts first, or approve the new talking points.',
      }
    }
    const render = short.renderId ? await getRender(db, short.renderId) : undefined
    if (render?.status !== 'done' || !render.outputS3Key) {
      return { ok: false, error: 'This Short has no finished render to upload.' }
    }
    workingTitle = short.title
  }

  const record = await ensurePublishRecord(db, type, targetId)
  if (record.status !== 'draft' && record.status !== 'failed') {
    return { ok: false, error: editableReason(record) ?? 'This item is already scheduled.' }
  }

  const draft = PublishDraftSchema.safeParse(record.metadata)
  // The working title is what the editor's field shows before a draft is
  // saved, so it is also what scheduling falls back to — refusing here would
  // contradict a screen that plainly displays a title.
  // A master's title is `metadata.title`, which the line-up's sync wrote; a Short falls back to its working title.
  const saved = draft.success ? draft.data.title?.trim() : undefined
  if (type === 'master') {
    if (
      !saved ||
      record.uploadedThumbKeys.length === 0 ||
      (await listVariants(db, record.id)).length === 0
    ) {
      return { ok: false, error: 'Line up a title and a thumbnail first.' }
    }
    // Variant 1's thumbnail is what goes up: a failed compose or a run that died
    // leaves the old composite on the record, so only a ready one is sent.
    const [first] = await listVariants(db, record.id)
    const onVideo = (await listThumbnails(db, record.id)).find(
      (row) => row.id === first?.thumbnailId,
    )
    if (onVideo?.state !== 'ready') {
      return {
        ok: false,
        error:
          "Variant 1's thumbnail did not finish. Compose it again or regenerate it, then schedule.",
      }
    }
  }
  const title = saved || workingTitle.slice(0, 100)
  if (!title) return { ok: false, error: 'Pick or write a title first.' }

  const text = await composeUploadText(db, { type, projectId, metadata: record.metadata })
  if (!text.ok) return text
  const metadata = PublishMetadataSchema.safeParse({
    title,
    description: text.description,
    tags: text.tags,
  })
  if (!metadata.success) {
    return { ok: false, error: "The title, description or tags do not fit YouTube's limits." }
  }

  // The row first (status back to draft when retrying a failure), THEN the
  // event. A runner that fires between the two finds a claimable record.
  // `privacyStatus` is written every time so a failed publish-now that gets
  // re-scheduled onto a slot goes back to private-with-a-moment.
  // A master's title stays as the sync wrote it: only the rest is merged. An
  // upload asleep on the daily budget is replaced by this one, so it waits no more.
  const { title: composedTitle, ...rest } = metadata.data
  await mergePublishMetadata(
    db,
    record.id,
    type === 'master' ? rest : { title: composedTitle, ...rest },
    ['uploadWaitsUntil'],
  )
  await updatePublishRecord(db, record.id, {
    status: 'draft',
    publishAt,
    privacyStatus,
    error: null,
  })

  try {
    await inngest.send(
      events.publishRequested.create({
        projectId,
        targetType: type,
        targetId,
        ...(slotted ? { slotted } : {}),
      }),
    )
  } catch (error) {
    console.error('[publish] could not request the upload', error)
    return {
      ok: false,
      error: 'The slot is saved, but Inngest could not be reached to start the upload.',
    }
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * Whether a new set of talking points stands to replace this Short: it is at
 * the talking points, or has just been approved without it. A tab left open
 * must not send out a Short that the approval then removes.
 */
async function beingReplaced(projectId: string, pointId: string | null): Promise<boolean> {
  const project = await getProject(db, projectId)
  if (project?.stage !== 'shorts') return false
  if (project.shortsPhase === 'points') return true
  if (project.shortsPhase !== 'scripts') return false
  const approved = await approvedTalkingPointSet(db, projectId)
  return !approved?.points.some((point) => point.id === pointId)
}

// ---------------------------------------------------------------------------
// Point Shorts follow their long form (design section 8)
// ---------------------------------------------------------------------------

/** The server has no viewer timezone, so the date is said in UTC, and says so. */
function sayWhen(at: Date): string {
  return `${at.toLocaleString('en-ZA', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC`
}

/**
 * A `point` Short is the long form's companion: it never goes out before the
 * film it points at. Null when the target is not one, or the order is right;
 * legacy teasers and excerpts are not guarded. `publishAt` is the moment the
 * Short would go public; `now` means "Publish now", which needs the film live.
 */
async function pointShortRefusal(
  type: 'master' | 'short',
  targetId: string,
  projectId: string,
  publishAt: Date | 'now',
): Promise<ActionResult | null> {
  if (type !== 'short') return null
  const short = await getShort(db, targetId)
  if (short?.kind !== 'point') return null

  const master = await getPublishRecord(db, 'master', projectId)
  if (publishAt === 'now') {
    return master?.status === 'live'
      ? null
      : { ok: false, error: 'The long-form video has to be live first.' }
  }
  if (!master?.publishAt) return { ok: false, error: 'Schedule the long-form video first.' }
  if (publishAt.getTime() <= master.publishAt.getTime()) {
    return {
      ok: false,
      error: `A Short goes out after its long-form video, which is scheduled for ${sayWhen(master.publishAt)}.`,
    }
  }
  return null
}

/**
 * One channel, one video per moment (decision 568): a moment any other item
 * on the channel holds, from this project or another, is refused. The grid
 * already hides those slots; this also covers a custom time and two tabs
 * racing for one slot.
 */
async function channelClashRefusal(
  type: 'master' | 'short',
  targetId: string,
  projectId: string,
  publishAt: Date,
): Promise<ActionResult | null> {
  const { channelId } = await channelForProject(db, projectId)
  const clash = clashAt(await scheduledPublishItems(db, channelId), publishAt, {
    targetType: type,
    targetId,
  })
  return clash ? { ok: false, error: clashRefusal(clash, projectId) } : null
}

/**
 * A video with a Test & Compare marked running takes no upload that would
 * write its title or thumbnail: YouTube stops the test on that change.
 */
async function runningTestRefusal(
  type: 'master' | 'short',
  targetId: string,
): Promise<ActionResult | null> {
  const record = await getPublishRecord(db, type, targetId)
  const reason = record ? testRunningReason(record) : null
  return reason ? { ok: false, error: reason } : null
}

/**
 * The other half of the order: the long form may not be moved to, or past, a
 * moment a scheduled point Short already holds, nor unlinked while one does.
 * `publishAt` null is the unlink. Null result when the master is free to move.
 */
async function masterMoveRefusal(
  type: 'master' | 'short',
  projectId: string,
  publishAt: Date | null,
): Promise<ActionResult | null> {
  if (type !== 'master') return null
  const earliest = await earliestScheduledPointShort(db, projectId)
  if (!earliest) return null
  if (publishAt === null) {
    return {
      ok: false,
      error: `Its Shorts are scheduled, so move or unlink them first: the earliest goes out ${sayWhen(earliest)}.`,
    }
  }
  if (publishAt.getTime() < earliest.getTime()) return null
  return {
    ok: false,
    error: `Move its Shorts first: the earliest goes out ${sayWhen(earliest)}.`,
  }
}

/** Every guard between a slot and its upload, shared by Schedule and Retry (decision 575). */
async function uploadOntoSlot(
  type: 'master' | 'short',
  targetId: string,
  projectId: string,
  publishAt: Date,
): Promise<ActionResult> {
  const refused =
    (await pointShortRefusal(type, targetId, projectId, publishAt)) ??
    (await masterMoveRefusal(type, projectId, publishAt)) ??
    (await channelClashRefusal(type, targetId, projectId, publishAt)) ??
    (await runningTestRefusal(type, targetId))
  if (refused) return refused

  return requestUpload(type, targetId, projectId, publishAt, 'private', true)
}

export async function schedulePublish(
  targetType: string,
  targetId: string,
  publishAtIso: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const publishAt = new Date(publishAtIso)
  if (Number.isNaN(publishAt.getTime())) return { ok: false, error: 'That is not a date.' }
  if (publishAt.getTime() <= Date.now()) {
    return { ok: false, error: 'That slot is in the past — pick one ahead of now.' }
  }

  return uploadOntoSlot(type, targetId, projectId, publishAt)
}

/**
 * Upload immediately instead of onto a slot (decision 226). Once the API
 * audit has passed the video goes up public and is live as soon as YouTube
 * finishes processing; before that the API cannot flip a video public, so it
 * goes up private with no scheduled moment and the human flips it in Studio
 * — the same manual step the audit checklist already owns.
 */
export async function publishNow(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const refused = await pointShortRefusal(type, targetId, projectId, 'now')
  if (refused) return refused

  const running = await runningTestRefusal(type, targetId)
  if (running) return running

  const { settings } = await channelForProject(db, projectId)
  const privacy = settings.publish.apiAuditPassed ? 'public' : 'private'
  // `publishAt` records the intended public moment — now. The runner sees a
  // moment that is not ahead and omits it from the upload job.
  return requestUpload(type, targetId, projectId, new Date(), privacy, false)
}

/**
 * Move an already-scheduled video to a different slot.
 *
 * Scheduling put the video on YouTube as private with a `publishAt`;
 * nothing about that is final until the moment arrives, and YouTube lets
 * `videos.update` move it. So "once it's set it's set" was a gap, not a
 * rule: this action re-points the video's publish moment and then the row,
 * in that order — the row only says what YouTube has already accepted.
 * Live videos stay refusable: a public video has no moment left to move.
 */
export async function reschedulePublish(
  targetType: string,
  targetId: string,
  publishAtIso: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const publishAt = new Date(publishAtIso)
  if (Number.isNaN(publishAt.getTime())) return { ok: false, error: 'That is not a date.' }
  if (publishAt.getTime() <= Date.now()) {
    return { ok: false, error: 'That slot is in the past — pick one ahead of now.' }
  }

  const refused =
    (await pointShortRefusal(type, targetId, projectId, publishAt)) ??
    (await masterMoveRefusal(type, projectId, publishAt)) ??
    (await channelClashRefusal(type, targetId, projectId, publishAt))
  if (refused) return refused

  const record = await getPublishRecord(db, type, targetId)
  if (!record) return { ok: false, error: 'Nothing has been scheduled for this item yet.' }
  if (record.status !== 'scheduled') {
    return {
      ok: false,
      error:
        record.status === 'live'
          ? 'This video is already public — there is no moment left to move.'
          : record.status === 'uploading' || record.status === 'uploaded'
            ? 'The upload is still finishing — move it once it reads Scheduled.'
            : 'This item is not scheduled yet — use a slot button to schedule it.',
    }
  }
  if (!record.youtubeVideoId) {
    return { ok: false, error: 'The record has no YouTube video id — retry the upload instead.' }
  }

  if (!mockProvidersEnabled()) {
    const access = await youtubeAccessFor(record.channelId)
    if (!access.ok) return access
    const moved = await movePublishAt(
      access.accessToken,
      record.youtubeVideoId,
      publishAt.toISOString(),
    )
    if (!moved.ok) return { ok: false, error: moved.error ?? 'YouTube refused the new moment.' }
  }

  // Only after YouTube accepted (or in mock mode, where nothing is real):
  // the row must never claim a moment the platform does not hold.
  await updatePublishRecord(db, record.id, { publishAt })

  revalidatePath(`/projects/${projectId}`)
  revalidatePath('/c/[slug]', 'layout')
  return { ok: true }
}

/**
 * Run the analytics pass now instead of waiting for the next 06:00 UTC cron.
 * The runner has listened on `analytics/refresh.requested` since M8 "so the
 * owner has a button" — this is that button's action, finally built (owner
 * report, 2026-09-09: the snapshot step failed on a Google-side API toggle,
 * and the only retry on offer was tomorrow). Free apart from YouTube API
 * quota, so no confirm step.
 */
export async function refreshAnalytics(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const parsed = UlidSchema.safeParse(projectId)
  if (!parsed.success) return { ok: false, error: 'Unknown project' }
  try {
    const { channelId } = await channelForProject(db, parsed.data)
    await inngest.send(
      events.analyticsRefreshRequested.create({ requestedBy: 'publish-screen', channelId }),
    )
  } catch (error) {
    console.error('[analytics] could not request the refresh', error)
    return { ok: false, error: 'Could not reach Inngest to start the analytics pass.' }
  }
  return { ok: true }
}

/**
 * Forget an item's YouTube upload so it can be scheduled or published again
 * (owner report, 2026-09-10: the OAuth consent had picked the WRONG channel
 * of the account's two, and every upload landed there — the records were
 * locked at `scheduled`/`live` with no way back). Deliberately does not
 * touch YouTube: deleting the stray video is the human's act in Studio, on
 * the channel that actually holds it. The refusal while uploading stands —
 * a job mid-flight would just re-mark the record when it finishes.
 */
export async function unlinkPublishRecord(
  targetType: string,
  targetId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const held = await masterMoveRefusal(type, projectId, null)
  if (held) return held

  const record = await getPublishRecord(db, type, targetId)
  if (!record) return { ok: false, error: 'Nothing has been uploaded for this item yet.' }
  if (record.status === 'uploading' || record.status === 'uploaded') {
    return { ok: false, error: 'The upload is still finishing — wait for it to settle first.' }
  }

  await updatePublishRecord(db, record.id, {
    status: 'draft',
    youtubeVideoId: null,
    publishAt: null,
    privacyStatus: 'private',
    error: null,
    // The test stamps belong to the video; the next video gets its own. The
    // packages' recorded results stay: they are evidence of a test that ran.
    testStartedAt: null,
    testEndedAt: null,
    testReminderSentAt: null,
  })
  // Back in `draft` with no stamps, variant 1 is on the video again.
  if (type === 'master') await resyncOnVideo(db, record.id)

  revalidatePath(`/projects/${projectId}`)
  revalidatePath('/c/[slug]', 'layout')
  return { ok: true }
}

/**
 * A failed upload again, onto the slot it holds. The slot was free and the text
 * was right when it was scheduled, which may be days ago: it passes the same
 * guards and is composed afresh (decision 575).
 */
export async function retryPublish(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const record = await getPublishRecord(db, type, targetId)
  if (!record) return { ok: false, error: 'Nothing has been scheduled for this item yet.' }
  if (record.status !== 'failed') {
    return { ok: false, error: 'Only a failed upload can be retried.' }
  }
  if (!record.publishAt || record.publishAt.getTime() <= Date.now()) {
    return {
      ok: false,
      error: 'The publish slot has passed — pick a new one instead of retrying.',
    }
  }

  return uploadOntoSlot(type, targetId, projectId, record.publishAt)
}

/**
 * Decision 538: ask for the link comment on a public Short. The db helper only
 * queues a Short record that has a YouTube video and no posted comment, so a
 * record without a video is refused in words here; the runner then posts the
 * comment once the Short and the documentary are both public.
 */
export async function requestLinkCommentAction(shortId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget('short', shortId)
  if (invalid) return invalid

  const projectId = await projectIdOf('short', shortId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const record = await getPublishRecord(db, 'short', shortId)
  if (!record?.youtubeVideoId) {
    return {
      ok: false,
      error: 'This Short is not on YouTube yet, so there is nothing to comment on.',
    }
  }
  if (record.linkCommentStatus === 'posted') {
    return { ok: false, error: 'The link comment is already posted.' }
  }

  const queued = await requestLinkComment(db, record.id)
  if (!queued) return { ok: false, error: 'The link comment could not be queued for this Short.' }

  try {
    await inngest.send(events.publishLinkCommentRequested.create({ recordId: record.id }))
  } catch (error) {
    // The row stays pending, so the 30-minute sweep still posts it.
    console.error('[publish] could not request the link comment', error)
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// The handover from Shorts
// ---------------------------------------------------------------------------

/**
 * Shorts → publish is a human decision, not a gate: no runner waits on the
 * Shorts screen (curation has no "done" the machine could detect), so the
 * button moves the stage directly rather than emitting an approval into the
 * void.
 */
export async function advanceToPublish(projectId: string): Promise<ActionResult> {
  await requireOwner()
  if (!UlidSchema.safeParse(projectId).success) return { ok: false, error: 'Unknown project' }

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  if (project.stage !== 'shorts') {
    return { ok: false, error: `This project is on the ${project.stage} stage, not shorts.` }
  }
  // The screen hides the button at these two, but a tab left open still has it.
  if (project.shortsPhase === 'points' || project.shortsPhase === 'scripts') {
    return {
      ok: false,
      error: 'Approve the talking points and scripts before moving on to Publish.',
    }
  }
  if (await hasLiveRun(db, projectId)) {
    return { ok: false, error: 'A run is still in flight — let it finish first.' }
  }

  await setProjectStage(db, projectId, { stage: 'publish', stageStatus: 'awaiting_review' })

  revalidatePath(`/projects/${projectId}`)
  revalidatePath('/c/[slug]', 'layout')
  return { ok: true }
}

/**
 * Publish → done is the same shape as shorts → publish: a human decision,
 * not a gate (decision 226). Nothing waits on "everything is scheduled" —
 * how many of the Shorts go up, and when, is curation — so a visible button
 * ends the pipeline instead of a trigger that would have to guess. Scheduled
 * uploads keep running on their own; every screen stays reachable from the
 * rail.
 */
export async function markProjectDone(projectId: string): Promise<ActionResult> {
  await requireOwner()
  if (!UlidSchema.safeParse(projectId).success) return { ok: false, error: 'Unknown project' }

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  if (project.stage !== 'publish') {
    return { ok: false, error: `This project is on the ${project.stage} stage, not publish.` }
  }
  if (await hasLiveRun(db, projectId)) {
    return { ok: false, error: 'A run is still in flight — let it finish first.' }
  }

  await setProjectStage(db, projectId, { stage: 'done', stageStatus: 'approved' })

  revalidatePath(`/projects/${projectId}`)
  revalidatePath('/c/[slug]', 'layout')
  return { ok: true }
}
