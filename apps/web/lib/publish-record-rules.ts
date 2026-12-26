import 'server-only'
import { NonRetriableError } from 'inngest'
import { channelForProject, getProject, getShort, listPlaces } from '@boom-busters/db'
import type { PublishRecordRow } from '@boom-busters/db'
import { TextJobSchema, textJobRunning } from '@boom-busters/schemas'
import { FROZEN_BIBLE_INCOMPLETE_MESSAGE } from '@/lib/bible-gate'
import { db } from '@/lib/db'
import { textLocked, titlesLocked } from '@/lib/video-text'
import { requireCompleteBible } from '@/inngest/lib/channel'

/**
 * What a publish record allows right now, for the actions and the background
 * runs alike. Kept apart from the sign-in guard, which a run has no use for.
 */

export interface ActionResult {
  ok: boolean
  error?: string
}

/** A target's project, so every action can revalidate the right screen. */
export async function projectIdOf(
  targetType: 'master' | 'short',
  targetId: string,
): Promise<string | undefined> {
  if (targetType === 'master') {
    return (await getProject(db, targetId)) ? targetId : undefined
  }
  return (await getShort(db, targetId))?.projectId
}

const EDITABLE = ['draft', 'failed'] as const
export function editableReason(record: PublishRecordRow | undefined): string | null {
  if (!record) return null
  if ((EDITABLE as readonly string[]).includes(record.status)) return null
  return record.status === 'scheduled' || record.status === 'live'
    ? 'This item is already on YouTube — edit it in Studio.'
    : 'This item is uploading right now.'
}

/**
 * The description and tags stay editable once the video is on YouTube, where
 * "Update on YouTube" sends them (decision 575). Only an upload in flight, which
 * has already read them, closes them. The title and thumbnail keep `editableReason`.
 */
export function textEditableReason(record: PublishRecordRow | undefined): string | null {
  return textLocked(record?.status) ? editableReason(record) : null
}

/**
 * A description or tag saved now is not on YouTube until the owner sends it
 * (decision 581): the video is there, with the text it went up with.
 */
export function textOnYoutube(record: PublishRecordRow | undefined): boolean {
  return (
    record?.youtubeVideoId != null && (record.status === 'scheduled' || record.status === 'live')
  )
}

export const TITLE_ON_VIDEO_WAITS = 'The title on the video has no finished picture yet.'

/**
 * Why a film cannot go up as it stands, or null: its first title still waits
 * for a picture, so the upload would carry another title (decision 581).
 */
export async function titleWaitsReason(publishRecordId: string): Promise<string | null> {
  const [first] = await listPlaces(db, publishRecordId)
  return first?.kind === 'waiting' ? TITLE_ON_VIDEO_WAITS : null
}

export const TEXT_RUN_BUSY = 'This text is being written now. Wait for it to finish.'

/** Refuses a second writer while a "Write title, description and tags" run is at work, or null. */
export function textRunReason(record: PublishRecordRow): string | null {
  const job = TextJobSchema.safeParse(record.metadata['textJob']).data
  return textJobRunning(job) ? TEXT_RUN_BUSY : null
}

/** Why a record's title list may not change right now, or null. */
export function titleListReason(type: 'master' | 'short', record: PublishRecordRow): string | null {
  if (!titlesLocked(type, record)) return null
  return type === 'master'
    ? 'The video is uploading. Wait for it to finish.'
    : editableReason(record)
}

/**
 * The project's frozen bible, refused when incomplete. A server action answers
 * with an error result, so the owner reads the bible gate's own words; the
 * gate sits before the mock branch, as every stage's does.
 */
export async function completeFrozenBible(
  projectId: string,
): Promise<{ ok: true; frozen: Awaited<ReturnType<typeof channelForProject>> } | ActionResult> {
  const frozen = await channelForProject(db, projectId)
  try {
    return { ok: true, frozen: requireCompleteBible(frozen) }
  } catch (error) {
    if (error instanceof NonRetriableError && error.message === FROZEN_BIBLE_INCOMPLETE_MESSAGE) {
      return { ok: false, error: FROZEN_BIBLE_INCOMPLETE_MESSAGE }
    }
    throw error
  }
}
