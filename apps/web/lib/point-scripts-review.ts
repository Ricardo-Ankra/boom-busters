import {
  approvedTalkingPointSet,
  channelForProject,
  getProject,
  isAssembledShort,
  listProjectNotices,
  shortForPoint,
} from '@boom-busters/db'
import type { Database } from '@boom-busters/db'
import {
  estimateShortRuntimeMs,
  noticesFor,
  PointScriptRecordSchema,
  pointScriptWords,
  shortRulesFor,
} from '@boom-busters/schemas'
import type { ColdRead, ShortPhase } from '@boom-busters/schemas'
import { overShortLength } from '@/lib/short-length'
import { pointBuildEstimateUsd } from '@/lib/talking-points-review'

/**
 * The scripts screen's model (study Shorts design): a card for every approved
 * talking point that has no assembled Short, so the owner reads the whole set
 * before any voice or picture is bought. The approve and write-again actions
 * read the same cards, so what they buy is what the screen showed.
 */

export interface PointScriptCard {
  pointId: string
  shortId: string | null
  title: string
  study: string | null
  state: 'writing' | 'ready' | 'failed'
  /** Empty until the script is ready: words that may still change are not shown. */
  paragraphs: { phase: ShortPhase; label: string; text: string; chapterIndex: number }[]
  words: number
  estimatedRuntimeMs: number
  overLength: boolean
  coldRead: ColdRead | null
  failure: string | null
}

export interface PointScriptsModel {
  cards: PointScriptCard[]
  estimateUsd: number
  busy: boolean
}

/** Said of a script with no reason on file once nothing is writing it (a budget stop, say). */
export const STOPPED_WRITING = 'Writing this script stopped before it finished.'

export async function pointScriptsModel(
  db: Database,
  projectId: string,
): Promise<PointScriptsModel> {
  const [project, approved, open, channel] = await Promise.all([
    getProject(db, projectId),
    approvedTalkingPointSet(db, projectId),
    listProjectNotices(db, projectId),
    channelForProject(db, projectId),
  ])
  const running = project?.shortsPhase === 'scripts' && project.stageStatus === 'running'

  const cards: PointScriptCard[] = []
  for (const point of [...(approved?.points ?? [])].sort((a, b) => a.order - b.order)) {
    const row = await shortForPoint(db, projectId, point.id)
    if (row && isAssembledShort(row)) continue

    const parsed = PointScriptRecordSchema.safeParse(row?.pointScript)
    const script = parsed.success && parsed.data.pointId === point.id ? parsed.data : null
    const skip = noticesFor(open, 'short', point.id).find(
      (notice) => notice.kind === 'skipped' || notice.kind === 'stopped',
    )
    // `drafting`: its run has saved the words and is still reading them cold.
    const ready = script !== null && !script.drafting
    const state = ready ? 'ready' : skip || !running ? 'failed' : 'writing'
    const paragraphs = ready ? script.paragraphs : []
    const words = pointScriptWords(paragraphs)
    const estimatedRuntimeMs = ready
      ? estimateShortRuntimeMs({ words, paragraphs: paragraphs.length, format: script.format })
      : 0
    const labels = shortRulesFor(script?.format).labels

    cards.push({
      pointId: point.id,
      shortId: row?.id ?? null,
      title: script?.title ?? point.title,
      study: point.study ?? null,
      state,
      paragraphs: paragraphs.map(({ phase, text, chapterIndex }) => ({
        phase,
        label: labels[phase],
        text,
        chapterIndex,
      })),
      words,
      estimatedRuntimeMs,
      overLength: ready && overShortLength(estimatedRuntimeMs, script.format),
      coldRead: ready ? (script.coldRead ?? null) : null,
      failure: state === 'failed' ? (skip?.message ?? STOPPED_WRITING) : null,
    })
  }

  const readyCount = cards.filter((card) => card.state === 'ready').length
  const each = readyCount === 0 ? 0 : await pointBuildEstimateUsd(db, channel.channelId)
  return { cards, estimateUsd: readyCount * each, busy: running }
}
