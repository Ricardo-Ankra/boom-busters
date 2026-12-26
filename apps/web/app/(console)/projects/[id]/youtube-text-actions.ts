'use server'

import {
  getPublishRecord,
  latestTimeline,
  recordTextSent,
  sentTextOf,
  type PublishRecordRow,
} from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { PublishDraftSchema } from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { db } from '@/lib/db'
import { parseTarget, projectIdOf, requireOwner, textRunReason } from '@/lib/publish-action-guards'
import type { ActionResult } from '@/lib/publish-action-guards'
import { testRunningReason } from '@/lib/test-running'
import { composeUploadText } from '@/lib/upload-text'
import { sameVideoText } from '@/lib/video-text'
import type { VideoText, YoutubeTextComparison } from '@/lib/video-text'
import { youtubeAccessFor } from '@/lib/youtube-access'
import { readVideoText, writeVideoText } from '@/lib/youtube'

/**
 * "Update on YouTube" (decision 575): the description and tags of a video that
 * is already there, replaced only after the owner has seen both texts and
 * pressed again. The title and thumbnail are never sent (design 2026-11-28).
 */

interface Target {
  type: 'master' | 'short'
  projectId: string
  record: PublishRecordRow
  videoId: string
}

async function openTarget(
  targetType: string,
  targetId: string,
): Promise<{ ok: true; target: Target } | { ok: false; error: string }> {
  const invalid = parseTarget(targetType, targetId)
  if (invalid) return { ok: false, error: invalid.error ?? 'Unknown target' }
  const type = targetType as 'master' | 'short'
  const projectId = await projectIdOf(type, targetId)
  if (!projectId) return { ok: false, error: 'Unknown target' }

  const record = await getPublishRecord(db, type, targetId)
  if (!record?.youtubeVideoId || (record.status !== 'scheduled' && record.status !== 'live')) {
    return {
      ok: false,
      error: 'Only a video that is scheduled or live on YouTube can be updated.',
    }
  }
  // The API replaces the title along with the text, even when it is unchanged.
  const running = testRunningReason(record) ?? textRunReason(record)
  if (running) return { ok: false, error: running }
  return { ok: true, target: { type, projectId, record, videoId: record.youtubeVideoId } }
}

/** Chapter times come from the latest timeline, which may be newer than the video. */
async function chapterWarning(target: Target): Promise<string | null> {
  if (target.type !== 'master' || !target.record.uploadStartedAt) return null
  const timeline = await latestTimeline(db, target.projectId)
  return timeline && timeline.createdAt > target.record.uploadStartedAt
    ? 'The film was assembled again after this upload, so the chapter times may not match the video. Check them before you send this.'
    : null
}

export async function compareWithYoutube(
  targetType: string,
  targetId: string,
): Promise<{ ok: true; comparison: YoutubeTextComparison } | { ok: false; error: string }> {
  await requireOwner()
  const opened = await openTarget(targetType, targetId)
  if (!opened.ok) return opened
  const { target } = opened

  const composed = await composeUploadText(db, { ...target, metadata: target.record.metadata })
  if (!composed.ok) return composed
  const next: VideoText = { description: composed.description, tags: composed.tags }

  let live: YoutubeTextComparison['live']
  if (mockProvidersEnabled()) {
    // Nothing is on YouTube in mock mode: compare with what was last sent.
    const sent = z.object({ description: z.string() }).safeParse(target.record.metadata)
    const draft = PublishDraftSchema.safeParse(target.record.metadata)
    live = {
      title: draft.data?.title ?? '',
      description: sent.data?.description ?? '',
      tags: draft.data?.tags ?? [],
    }
  } else {
    const access = await youtubeAccessFor(target.record.channelId)
    if (!access.ok) return access
    const read = await readVideoText(access.accessToken, target.videoId)
    if (!read.ok) return read
    live = read.text
  }

  const same = sameVideoText(live, next)
  if (same && target.record.metadata['youtubeTextPending'] === true) {
    await recordTextSent(db, target.record.id, sentTextOf(target.record.metadata), next.description)
    revalidatePath(`/projects/${target.projectId}`)
  }
  return {
    ok: true,
    comparison: {
      live,
      next,
      same,
      warning: await chapterWarning(target),
    },
  }
}

const TextSchema = z.object({ description: z.string(), tags: z.array(z.string()) })
const ShownSchema = z.object({ live: TextSchema, next: TextSchema })

export async function updateOnYoutube(
  targetType: string,
  targetId: string,
  /** The two texts the owner was looking at when they pressed. */
  shown: { live: VideoText; next: VideoText },
): Promise<ActionResult> {
  await requireOwner()
  const parsed = ShownSchema.safeParse(shown)
  if (!parsed.success) return { ok: false, error: 'Compare with YouTube first.' }
  const opened = await openTarget(targetType, targetId)
  if (!opened.ok) return opened
  const { target } = opened

  const composed = await composeUploadText(db, { ...target, metadata: target.record.metadata })
  if (!composed.ok) return composed
  const next: VideoText = { description: composed.description, tags: composed.tags }
  if (!sameVideoText(next, parsed.data.next)) {
    return {
      ok: false,
      error: 'The draft changed since you compared. Compare again before you send it.',
    }
  }

  if (!mockProvidersEnabled()) {
    const access = await youtubeAccessFor(target.record.channelId)
    if (!access.ok) return access
    const written = await writeVideoText(access.accessToken, target.videoId, next, parsed.data.live)
    if (!written.ok) return { ok: false, error: written.error ?? 'YouTube refused the text.' }
  }

  // Only after YouTube accepted: the record says what the video carries. Text
  // saved meanwhile, in another tab, is not there yet and stays a To do.
  await recordTextSent(db, target.record.id, sentTextOf(target.record.metadata), next.description)
  revalidatePath(`/projects/${target.projectId}`)
  return { ok: true }
}
