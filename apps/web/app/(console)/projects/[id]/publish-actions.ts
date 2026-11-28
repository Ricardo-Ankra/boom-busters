'use server'

import { createHash } from 'node:crypto'
import {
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
  listCastMembers,
  addUploadedThumbnail,
  channelForProject,
  channelYoutubeConnected,
  channelYoutubeToken,
  recordChannelYoutubeVerify,
  resyncOnVideo,
  setProjectStage,
  updatePublishRecord,
} from '@boom-busters/db'
import type { PublishRecordRow } from '@boom-busters/db'
import {
  benchLocked,
  CHAPTER_GLOSS_MAX,
  channelTagsWithin,
  composeDescription,
  HASHTAGS_MAX,
  dropFixedParagraphs,
  missingTitleSlots,
  normaliseHashtag,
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
import type { TitleSlot } from '@boom-busters/schemas'
import {
  buildDescriptionRequest,
  mockDescription,
  mockProvidersEnabled,
  parseDescriptionAnswer,
} from '@boom-busters/providers'
import type { DescriptionAnswer } from '@boom-busters/providers'
import { revalidatePath } from 'next/cache'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { movePublishAt, refreshAccessToken, YoutubeAuthError } from '@/lib/youtube'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { descriptionIngredients } from '@/lib/publish-review'
import { metadataGrounding } from '@/lib/publish-grounding'
import { draftTitles, shortNarration, TITLES_SCORED_UP_FRONT } from '@/lib/title-drafting'
import { scoreTitleList } from '@/lib/title-scoring'
import { pillarOf } from '@/lib/pillar'
import { testRunningReason } from '@/lib/test-running'
import { searchTags } from '@/lib/search-tags'
import { unscoredDistinctTitles } from '@/lib/title-scores'
import { deleteObject, putObject, R2_PREFIX, storageConfigured } from '@/lib/storage'
import { THUMB_LIMIT, THUMB_MAX_BYTES, thumbnailDimensionError } from '@/lib/thumbnail-rules'
import { inngest } from '@/inngest/client'
import {
  completeFrozenBible,
  editableReason,
  parseTarget,
  projectIdOf,
  requireOwner,
} from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'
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
  const blocked = editableReason(record)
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

  await mergeDraft(record, {
    ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
    ...(draft.descriptionBody !== undefined ? { descriptionBody: body } : {}),
    ...(rewritten ? { bodyScriptVersion: scriptVersion } : {}),
    ...(tags !== undefined ? { tags: parsed.data.tags } : {}),
    ...(hashtags !== undefined ? { hashtags: parsed.data.hashtags } : {}),
    ...(draft.chapterGlosses !== undefined ? { chapterGlosses: parsed.data.chapterGlosses } : {}),
  })

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** Each text once, case-insensitively, the first spelling kept. */
function uniqueNoCase(texts: readonly string[]): string[] {
  const seen = new Set<string>()
  return texts.filter((text) => {
    const key = text.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The owner's tags first, then the written ones, inside YouTube's 500 characters as YouTube counts them. */
function joinTags(kept: readonly string[], written: readonly string[]): string[] {
  const tags: string[] = []
  const seen = new Set<string>()
  for (const tag of [...kept, ...written]) {
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    if (youtubeTagChars([...tags, tag]) > YOUTUBE_TAGS_MAX_CHARS || tags.length >= 60) break
    seen.add(key)
    tags.push(tag)
  }
  return tags
}

/**
 * The search description (decision 303): the opening, a gloss per chapter,
 * three hashtags and tags, written from the claim list and the film itself,
 * never from the pitch title. One metadata-tier call; mock mode answers
 * locally. Everything it writes stays editable before scheduling.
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
  const blocked = editableReason(record)
  if (blocked) return { ok: false, error: blocked }

  const bibleGate = await completeFrozenBible(projectId)
  if (!('frozen' in bibleGate)) return bibleGate

  // The brief the project froze (null for a project started without one).
  const project = await getProject(db, projectId)
  const brief = project?.searchBrief ?? null
  const cast = brief ? (await listCastMembers(db, projectId)).map((member) => member.name) : []

  const [grounding, ingredients, sources] = await Promise.all([
    metadataGrounding(projectId),
    descriptionIngredients(db, projectId),
    latestScriptParagraphSources(db, projectId),
  ])
  const { bible, format } = bibleGate.frozen
  const textOf = new Map(sources.chapters.map((chapter) => [chapter.id, chapter.contentMd]))
  // The format's fixed lines are the owner's words, not the film's content: the
  // description never sees them. `textOf` stays whole for the Short's paragraph indexes.
  const chapters =
    type === 'master'
      ? ingredients.chapters.map((chapter) => ({
          title: chapter.title,
          text: dropFixedParagraphs(textOf.get(chapter.id) ?? '', format),
        }))
      : []
  const shortText = type === 'short' ? await shortNarration(targetId, textOf) : undefined

  // The format's keywords, then the pillar's, once each: what a master's body and
  // tags are asked to carry.
  const pillarKeywords = pillarOf(bible, project?.caseCategory)?.keywords ?? []
  const channelKeywords = uniqueNoCase([...format.keywords, ...pillarKeywords])

  let answer: DescriptionAnswer
  if (mockProvidersEnabled()) {
    answer = mockDescription(chapters.length)
  } else {
    try {
      const { frozen } = bibleGate
      const written = await callForAnswer({
        request: buildDescriptionRequest({
          bible: frozen,
          channelName: frozen.name,
          target: type,
          claims: grounding.claims,
          ...(grounding.centralQuestion ? { centralQuestion: grounding.centralQuestion } : {}),
          chapters,
          ...(shortText ? { shortText } : {}),
          ...(brief ? { searchBrief: brief } : {}),
          ...(type === 'master' ? { channelKeywords } : {}),
          intent: format.intent,
        }),
        parse: (text, note) => parseDescriptionAnswer(text, chapters.length, note),
        complete: completeForProject(projectId, { estimateOutputTokens: 800 }),
      })
      if (!written.ok) {
        return { ok: false, error: `The description could not be written: ${written.issue}` }
      }
      answer = written.value
    } catch (error) {
      return {
        ok: false,
        error: `The description could not be written: ${
          error instanceof Error ? error.message : String(error)
        }`,
      }
    }
  }

  const stored = PublishDraftSchema.safeParse(record.metadata)
  // The channel's tags, then the format's and pillar's keywords, then the brief's
  // own go after the owner's and before the model's (spec 6.7, 7.5). A Short keeps
  // the owner's, the brief's and the model's alone.
  const fromBrief = brief ? searchTags(brief, cast, type === 'master' ? channelKeywords : []) : []
  const channelFirst =
    type === 'master' ? channelTagsWithin(bible.channelTags) : { kept: [], dropped: [] }
  const channelCandidates = uniqueNoCase([
    ...channelFirst.kept,
    ...(type === 'master' ? channelKeywords : []),
  ])
  const tags = joinTags(stored.success ? stored.data.tags : [], [
    ...channelCandidates,
    ...fromBrief,
    ...answer.tags,
  ])
  const inTags = new Set(tags.map((tag) => tag.toLowerCase()))
  // Only the channel, format and pillar tags that made the list are marked as the channel's.
  const channelTags = channelCandidates.filter((tag) => inTags.has(tag.toLowerCase()))
  const own = normaliseHashtag(bible.channelHashtag)
  const hashtags =
    type === 'master' && own !== ''
      ? [
          own,
          ...answer.hashtags
            .filter((tag) => normaliseHashtag(tag).toLowerCase() !== own.toLowerCase())
            .slice(0, HASHTAGS_MAX - 1),
        ]
      : answer.hashtags
  const patch = {
    descriptionBody: answer.body,
    bodyScriptVersion: grounding.scriptVersion,
    ...(type === 'master'
      ? {
          chapterGlosses: Object.fromEntries(
            ingredients.chapters.map((chapter, index) => [
              chapter.id,
              answer.chapterGlosses[index] ?? '',
            ]),
          ),
        }
      : {}),
    hashtags,
    tags,
    searchTags: fromBrief,
    channelTags,
    channelTagsDropped: channelFirst.dropped,
  }
  // A patch the draft schema would refuse would make the whole draft unreadable
  // at upload, which would then fall back to the pitch title (decision 303, review).
  if (!PublishDraftSchema.safeParse({ ...record.metadata, ...patch }).success) {
    return { ok: false, error: "The written description does not fit YouTube's limits." }
  }
  await mergeDraft(record, patch)
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * The 8 generated title options (spec section 11.3): the 'metadata' LLM task,
 * routed and budget-guarded like every other call. Mock mode answers locally
 * — deterministic, obviously mock — for free.
 */
export async function generateTitles(targetType: string, targetId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }

  const record = await ensurePublishRecord(db, type, targetId)
  const blocked = editableReason(record)
  if (blocked) return { ok: false, error: blocked }

  const drafted = await draftTitles({ type, targetId, projectId, project })
  if (!drafted.ok) return drafted
  const { titles, frame } = drafted
  const bibleGate = { frozen: drafted.frozen }

  // The required slots each title lacks: a warning on the Publish screen,
  // never a reason to drop a title.
  const titleSlotMisses: Record<string, TitleSlot[]> = {}
  if (frame) {
    for (const title of titles) {
      const missing = missingTitleSlots(title, frame.slots, frame.values)
      if (missing.length > 0) titleSlotMisses[title] = missing
    }
  }

  // A master with a search brief and a VidIQ key has the model's first three
  // titles that miss nothing scored (spec 7.3), in the model's order. Scoring
  // never costs the titles: a refusal keeps them, with a note under the list
  // saying why. A Short is not scored here.
  const scored =
    type === 'master' && project.searchBrief
      ? await scoreTitleList({
          skipWithoutKey: true,
          channelId: bibleGate.frozen.channelId,
          projectId,
          titles: titles
            .filter((title) => !(title in titleSlotMisses))
            .slice(0, TITLES_SCORED_UP_FRONT),
          type: 'long',
        })
      : { scores: {}, note: '' }

  await mergeDraft(record, {
    titleOptions: titles,
    // New titles, new scores: the old ones belong to titles that are gone.
    titleScores: scored.scores,
    titleScoreNote: scored.note,
    titleSlotMisses,
  })
  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * Score every title option VidIQ has not scored yet (the Publish screen's
 * Score all titles). The estimate is checked against the cap and the balance
 * before any call; a failure part-way keeps what was scored and says why.
 */
export async function scoreAllTitlesAction(
  targetType: string,
  targetId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  // Shorts are not scored (spec 7.3): Score all is the master's candidates only.
  if (type !== 'master') return { ok: false, error: "Only the full film's titles are scored." }

  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }
  if (!(await getProject(db, projectId))?.searchBrief) {
    return { ok: false, error: 'This project has no search brief, so its titles are not scored.' }
  }

  const record = await ensurePublishRecord(db, type, targetId)
  const blocked = editableReason(record)
  if (blocked) return { ok: false, error: blocked }

  const draft = PublishDraftSchema.safeParse(record.metadata)
  if (!draft.success) return { ok: false, error: 'The saved draft could not be read.' }
  const unscored = unscoredDistinctTitles(draft.data.titleOptions, draft.data.titleScores)
  if (unscored.length === 0) return { ok: false, error: 'Every title option is already scored.' }

  const channel = await channelForProject(db, projectId)
  const scored = await scoreTitleList({
    channelId: channel.channelId,
    projectId,
    titles: unscored,
    type: 'long',
  })
  if (Object.keys(scored.scores).length > 0 || scored.note === '') {
    await mergeDraft(record, {
      titleScores: { ...draft.data.titleScores, ...scored.scores },
      titleScoreNote: scored.note,
    })
  } else {
    await mergeDraft(record, { titleScoreNote: scored.note })
  }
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

/** PNG IHDR: signature, then the first chunk is always IHDR — width and
 *  height are big-endian at fixed offsets. No image library needed. */
function pngDimensions(bytes: Buffer): { width: number; height: number } | null {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(signature)) return null
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

export async function uploadThumbnail(formData: FormData): Promise<ActionResult> {
  await requireOwner()

  const targetType = String(formData.get('targetType') ?? 'master')
  const targetId = String(formData.get('targetId') ?? '')
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return invalid
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const file = formData.get('file')
  if (!(file instanceof File)) return { ok: false, error: 'No file arrived.' }
  if (file.size > THUMB_MAX_BYTES) {
    return { ok: false, error: 'YouTube thumbnails must be 2 MB or less.' }
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const dimensions = pngDimensions(bytes)
  if (!dimensions) {
    return { ok: false, error: 'Only PNG files can be dropped here — export one from Canva.' }
  }
  // Per target type: a Short's thumbnail is vertical, and enforcing the
  // master's 16:9 floor on one refused the correct file (decision 251).
  const tooSmall = thumbnailDimensionError(type, dimensions)
  if (tooSmall) return { ok: false, error: tooSmall }

  if (!storageConfigured()) {
    return { ok: false, error: 'Uploads need R2 configured — there is nowhere to store the PNG.' }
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
  const key = `${R2_PREFIX}/thumbs/${targetId}/${hash}.png`
  const held =
    type === 'master'
      ? rows.some((row) => row.composedKey === key)
      : record.uploadedThumbKeys.includes(key)
  if (held) {
    return { ok: false, error: 'That exact PNG is already uploaded.' }
  }

  await putObject(key, bytes, 'image/png')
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
): Promise<ActionResult> {
  let workingTitle = ''
  if (type === 'master') {
    // A package still being made (or recomposed), or a set still being
    // planned, is not what the upload should carry.
    const existing = await getPublishRecord(db, 'master', targetId)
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
    const render = await latestRender(db, projectId, 'master')
    if (render?.status !== 'done' || !render.outputS3Key) {
      return { ok: false, error: 'There is no finished master render to upload.' }
    }
  } else {
    const short = await getShort(db, targetId)
    if (!short) return { ok: false, error: 'Unknown Short' }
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

  const ingredients = await descriptionIngredients(db, projectId)
  const glosses: Record<string, string> = draft.success ? draft.data.chapterGlosses : {}
  const composed = composeDescription({
    body: draft.success ? (draft.data.descriptionBody ?? ingredients.hook) : ingredients.hook,
    // Chapter stamps only mean something on the full video; each carries its
    // search gloss when one was written (decision 303).
    chapters:
      type === 'master'
        ? ingredients.chapters.map((chapter) => ({ ...chapter, gloss: glosses[chapter.id] }))
        : [],
    sources: ingredients.sources,
    // The bed plays under Shorts too — the licence rides on every upload.
    musicAttribution: ingredients.musicAttribution,
    // The channel's footer is a long-form description's; a Short's is as it was.
    ...(type === 'master' ? { footer: ingredients.footer } : {}),
    hashtags: draft.success ? draft.data.hashtags : [],
    disclaimer: ingredients.disclaimer,
  })

  const tags = draft.success ? draft.data.tags : []
  if (youtubeTagChars(tags) > YOUTUBE_TAGS_MAX_CHARS) {
    return { ok: false, error: tagBudgetMessage(tags) }
  }
  const metadata = PublishMetadataSchema.safeParse({
    title,
    description: composed.description,
    tags,
  })
  if (!metadata.success) {
    return {
      ok: false,
      error:
        "The composed description is over YouTube's 5000-character limit even with sources " +
        'trimmed — shorten the opening or the chapter notes.',
    }
  }

  // The row first (status back to draft when retrying a failure), THEN the
  // event. A runner that fires between the two finds a claimable record.
  // `privacyStatus` is written every time so a failed publish-now that gets
  // re-scheduled onto a slot goes back to private-with-a-moment.
  // A master's title stays as the sync wrote it: only the rest is merged.
  const { title: composedTitle, ...rest } = metadata.data
  await mergePublishMetadata(
    db,
    record.id,
    type === 'master' ? rest : { title: composedTitle, ...rest },
  )
  await updatePublishRecord(db, record.id, {
    status: 'draft',
    publishAt,
    privacyStatus,
    error: null,
  })

  try {
    await inngest.send(events.publishRequested.create({ projectId, targetType: type, targetId }))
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

  const refused =
    (await pointShortRefusal(type, targetId, projectId, publishAt)) ??
    (await masterMoveRefusal(type, projectId, publishAt))
  if (refused) return refused

  const running = await runningTestRefusal(type, targetId)
  if (running) return running

  return requestUpload(type, targetId, projectId, publishAt, 'private')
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
  return requestUpload(type, targetId, projectId, new Date(), privacy)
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
    (await masterMoveRefusal(type, projectId, publishAt))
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
    const refreshToken = await channelYoutubeToken(db, record.channelId, env.SECRETS_ENCRYPTION_KEY)
    if (!refreshToken) {
      return { ok: false, error: 'YouTube is not connected — Settings → Connections.' }
    }
    // A token on an unverified or invalid connection may belong to another
    // YouTube account: never move a slot with it.
    if (!(await channelYoutubeConnected(db, record.channelId))) {
      return {
        ok: false,
        error:
          'The YouTube connection for this channel needs reconnecting. Open Settings, Connections.',
      }
    }

    let accessToken: string
    try {
      accessToken = (await refreshAccessToken(refreshToken)).accessToken
    } catch (error) {
      if (error instanceof YoutubeAuthError && error.needsReconnect) {
        await recordChannelYoutubeVerify(db, record.channelId, 'invalid')
        return {
          ok: false,
          error: 'YouTube no longer honours the stored consent — reconnect in Settings.',
        }
      }
      return { ok: false, error: 'Could not reach YouTube to move the slot. Try again.' }
    }

    const moved = await movePublishAt(accessToken, record.youtubeVideoId, publishAt.toISOString())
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

/** Failed → draft → re-emit. The mapped error stays visible until it works. */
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

  await updatePublishRecord(db, record.id, { status: 'draft' })
  try {
    await inngest.send(events.publishRequested.create({ projectId, targetType: type, targetId }))
  } catch (error) {
    console.error('[publish] could not retry the upload', error)
    return { ok: false, error: 'Could not reach Inngest to retry the upload.' }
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
