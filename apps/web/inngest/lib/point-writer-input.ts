import { channelForProject, getLatestScript, getProject, shortWriterClaims } from '@boom-busters/db'
import type { buildPointScriptRequest } from '@boom-busters/providers'
import { evidenceLabel, researchProfileOf, ValidationError } from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { toScriptClaim } from '@/lib/script-claim'
import { requireCompleteBible } from './channel'

/**
 * What one point Short's writer is asked with, for the first draft and for a
 * rewrite alike, so the two can never be given different material. It reads
 * everything itself, inside whatever step or action calls it.
 *
 * `point.format` decides what goes in: a point with none gets no format, no
 * claims and no reading level, so its request is the one it always was.
 */
export async function pointWriterInput(
  projectId: string,
  point: TalkingPoint,
): Promise<Parameters<typeof buildPointScriptRequest>[0]> {
  const channel = await channelForProject(db, projectId)
  const bible = requireCompleteBible(channel)
  const latest = await getLatestScript(db, projectId)
  if (!latest) {
    throw new ValidationError('there is no script to write a Short from', { field: 'script' })
  }
  const project = await getProject(db, projectId)
  const input = {
    bible,
    caseTitle: project?.title ?? '',
    point,
    chapters: latest.chapters.map((chapter) => ({
      index: chapter.index,
      title: chapter.title,
      contentMd: chapter.contentMd,
    })),
  }
  const { format } = point
  if (!format) return input

  const claims = await shortWriterClaims(db, projectId, point.sourceChapters)
  // How each claim's evidence stands, worded as the film's script runner words it.
  const profile = researchProfileOf(bible.bible)
  return {
    ...input,
    format,
    claims: claims.map((claim) => ({
      ...toScriptClaim(claim),
      standing: evidenceLabel(profile, claim.evidenceStatus, 'script') ?? undefined,
    })),
    readingLevel: channel.format.readingLevel,
  }
}
