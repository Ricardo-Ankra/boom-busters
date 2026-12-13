import {
  channelForProject,
  currentVoiceTakes,
  getProject,
  hasLiveRun,
  latestScriptParagraphSources,
} from '@boom-busters/db'
import type { Database, VoiceTakeRow } from '@boom-busters/db'
import { narrationUnits } from '@boom-busters/providers'
import { mixedSpeedsRefusal, RESPEED_RUNNING } from '@/lib/resped-since-plan'

/**
 * Where the narration stands on speed, for everything that reads its timings.
 *
 * Plain reads, no `server-only`, so the review model, the gates and the
 * re-speed function all ask the same question and cannot disagree.
 */

/** Whether a re-speed is rewriting this project's takes right now. */
export function respeedRunning(db: Database, projectId: string): Promise<boolean> {
  return hasLiveRun(db, projectId, { functionName: 'voice-respeeder' })
}

/**
 * The current take of each paragraph the live script still has. Takes left by
 * a replaced script are dropped: only a paragraph the script still has is
 * narrated, so only its take is part of the film.
 */
export async function liveCurrentVoiceTakes(
  db: Database,
  projectId: string,
): Promise<VoiceTakeRow[]> {
  const sources = await latestScriptParagraphSources(db, projectId)
  const live = new Set<string>()
  for (const chapter of sources.chapters) {
    const units = narrationUnits({
      chapters: [{ id: chapter.id, title: chapter.title, contentMd: chapter.contentMd }],
    })
    for (const unit of units) live.add(`${chapter.id}:${unit.unitIndex}`)
  }
  return (await currentVoiceTakes(db, projectId)).filter((take) =>
    live.has(`${take.chapterId}:${take.paragraphIndex}`),
  )
}

/** How many of `takes` are stored at a speed other than `recorded`. */
export function takesOffSpeed(takes: readonly { speed: number }[], recorded: number): number {
  return takes.filter((take) => take.speed !== recorded).length
}

/**
 * The refusal every reader of narration timings gives while the narration is
 * being re-sped or its takes are at different speeds; `undefined` when it is
 * safe to read them. The speed named is the one Re-speed narration goes to.
 */
export async function narrationSpeedRefusal(
  db: Database,
  projectId: string,
): Promise<string | undefined> {
  if (await respeedRunning(db, projectId)) return RESPEED_RUNNING

  const [project, { format }] = await Promise.all([
    getProject(db, projectId),
    channelForProject(db, projectId),
  ])
  const target = format.voiceSpeed ?? 1
  const recorded = project?.voiceSpeed ?? target
  if (takesOffSpeed(await liveCurrentVoiceTakes(db, projectId), recorded) > 0) {
    return mixedSpeedsRefusal(target)
  }
  return undefined
}
