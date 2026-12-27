import { estimateLlmUsd, estimateTtsUsd } from '@boom-busters/cost'
import {
  approvedTalkingPointSet,
  getChannelSettings,
  getLatestScript,
  getProject,
  getWorkspace,
  hasLiveRun,
  latestTalkingPointSet,
  listShorts,
  listTalkingPointSets,
  channelForProject,
} from '@boom-busters/db'
import type { Database } from '@boom-busters/db'
import { canonicalModelId, estimateRenderCostUsd, SHORT_RULES } from '@boom-busters/schemas'
import type { ShortType, TalkingPoint } from '@boom-busters/schemas'
import { graphicDesignEstimateUsd } from '@/lib/motion-estimates'
import { stillSlotEstimateUsd } from '@/lib/visual-assets'

/**
 * The Talking points screen's model (playbook Shorts design 3.3 and 5.2): the
 * latest proposal as cards, the note history, what building every point would
 * cost, and whether a proposal is being redone right now.
 */

/** The function id the mirror records for the proposal runner. */
export const TALKING_POINTS_RUNNER = 'talking-points-runner'

/** New images per Short by default (design 5.2). */
const NEW_IMAGES_PER_SHORT = 4
/** About 160 words of narration at six characters a word. */
const NARRATION_CHARACTERS = 160 * 6
/** The script call and the shot-plan call, in tokens (design 5.2). */
const SCRIPT_CALL = { inputTokens: 12_000, outputTokens: 1_500 }
const PLAN_CALL = { inputTokens: 8_000, outputTokens: 3_000 }
/** A Short runs about 55 seconds. */
const SHORT_RENDER_SECONDS = 55

export const SHORT_TYPE_LABELS: Record<ShortType, string> = {
  'forensic-breakdown': 'Forensic breakdown',
  'contrarian-thesis': 'Contrarian thesis',
  'incomplete-mechanism': 'Incomplete mechanism',
  'result-first': 'Result first',
}

export interface ChapterRef {
  index: number
  title: string
}

export interface TalkingPointCard {
  id: string
  type: ShortType
  typeLabel: string
  title: string
  question: string
  payoff: string
  bridge: string
  hook: string
  /** The Short hook formula the hook follows; empty when none was named. */
  hookFormula: string
  /** A study point's study in one line; null for a point that names none. */
  study: string | null
  order: number
  sourceChapters: ChapterRef[]
  bridgeChapters: ChapterRef[]
}

export interface TalkingPointsModel {
  /** 0 when no proposal exists yet. */
  version: number
  points: TalkingPointCard[]
  history: { version: number; note: string | null; createdAt: string }[]
  estimateUsd: number
  busy: boolean
  /** Built point Shorts this set would replace; 0 when none. */
  replacing: number
  /** There are Shorts to go back to: an approved set with at least one built point Short. */
  keepable: boolean
  /** The set on screen is the approved one those Shorts were built from. */
  current: boolean
}

export function emptyTalkingPointsModel(): TalkingPointsModel {
  return {
    version: 0,
    points: [],
    history: [],
    estimateUsd: 0,
    busy: false,
    replacing: 0,
    keepable: false,
    current: false,
  }
}

const IN_THE_WAY: Record<string, string> = {
  scheduled: 'is scheduled',
  uploading: 'is uploading',
  uploaded: 'is uploaded',
  live: 'is live',
  draft: 'is waiting to upload',
}

/** Why one Short cannot be removed, as the start of a sentence. */
export function inTheWayWords(short: { title: string; status: string }): string {
  // Anything else left a video behind: a failed upload, say.
  return `The Short "${short.title}" ${IN_THE_WAY[short.status] ?? 'is on YouTube'}`
}

/** Cards in `order`, with chapter indexes turned into the chapter's title. */
export function talkingPointCards(
  points: readonly TalkingPoint[],
  chapters: readonly ChapterRef[],
): TalkingPointCard[] {
  const named = (indexes: readonly number[]): ChapterRef[] =>
    indexes.map((index) => ({
      index,
      title: chapters.find((chapter) => chapter.index === index)?.title ?? `Chapter ${index + 1}`,
    }))
  return [...points]
    .sort((a, b) => a.order - b.order)
    .map((point) => ({
      id: point.id,
      type: point.type,
      // A study point's stored type is a filler, so it is never worded.
      typeLabel: point.format === 'study' ? 'Study' : SHORT_TYPE_LABELS[point.type],
      title: point.title,
      question: point.question,
      payoff: point.payoff,
      bridge: point.bridge,
      hook: point.hook,
      hookFormula: point.hookFormula,
      study: point.study ?? null,
      order: point.order,
      sourceChapters: named(point.sourceChapters),
      bridgeChapters: named(point.bridgeChapters),
    }))
}

/**
 * What one point's Short costs to build, from constants rather than a trial
 * (design 5.2): four new stills, about 160 words of narration, the script and
 * shot-plan calls at the scripting model's price, and one render.
 */
export async function pointShortEstimateUsd(db: Database, channelId: string): Promise<number> {
  return shortCostUsd(db, channelId, [SCRIPT_CALL, PLAN_CALL])
}

/** The same without the script call, for a Short whose script is already written and read. */
export async function pointBuildEstimateUsd(db: Database, channelId: string): Promise<number> {
  return shortCostUsd(db, channelId, [PLAN_CALL])
}

async function shortCostUsd(
  db: Database,
  channelId: string,
  llmCalls: readonly { inputTokens: number; outputTokens: number }[],
): Promise<number> {
  const settings = await getChannelSettings(db, channelId)
  const { settings: workspace } = await getWorkspace(db)
  // With new pictures a Short draws up to the larger still cap and has each
  // figure it says designed as a graphic (design 2026-12-18): the caps, and the build call
  // alone per graphic (no review, retry or fallback still). Graphics only (decision 581) has
  // every shot designed and draws no still.
  const { stills: stillCount, graphics: graphicCount } = {
    film: { stills: NEW_IMAGES_PER_SHORT, graphics: 0 },
    new: { stills: SHORT_RULES.newStillsMax, graphics: SHORT_RULES.newGraphicsMax },
    graphics: { stills: 0, graphics: SHORT_RULES.graphicsOnlyMax },
  }[settings.features.shortPictures]
  const stills = stillCount === 0 ? 0 : stillCount * (await stillSlotEstimateUsd(channelId))
  const graphics =
    graphicCount === 0 ? 0 : graphicCount * graphicDesignEstimateUsd(settings, workspace)
  const narration = estimateTtsUsd({
    provider: settings.tts.provider,
    characters: NARRATION_CHARACTERS,
  })
  const route = settings.modelRouting.scripting
  const calls = llmCalls.reduce(
    (sum, call) =>
      sum +
      estimateLlmUsd({
        provider: route.provider,
        model: canonicalModelId(route.provider, route.model),
        ...call,
        prices: workspace.modelPrices,
      }),
    0,
  )
  return (
    stills + graphics + narration + calls + estimateRenderCostUsd(SHORT_RENDER_SECONDS, 'short')
  )
}

export async function talkingPointsModel(
  db: Database,
  projectId: string,
): Promise<TalkingPointsModel> {
  const latest = await latestTalkingPointSet(db, projectId)
  if (!latest) return emptyTalkingPointsModel()

  const [script, sets, liveRun, channel, project, approved, shorts] = await Promise.all([
    getLatestScript(db, projectId),
    listTalkingPointSets(db, projectId),
    hasLiveRun(db, projectId, { functionName: TALKING_POINTS_RUNNER }),
    channelForProject(db, projectId),
    getProject(db, projectId),
    approvedTalkingPointSet(db, projectId),
    listShorts(db, projectId),
  ])
  // Worked out, not stored: Shorts built from an approved set, set against the one on screen.
  const built = approved ? shorts.filter((short) => short.kind === 'point') : []
  const onScreen = new Set(latest.points.map((point) => point.id))
  // The mirror lags a request by seconds; the claimed stage status does not.
  const busy = liveRun || (project?.shortsPhase === 'points' && project.stageStatus === 'running')
  const chapters = (script?.chapters ?? []).map((chapter) => ({
    index: chapter.index,
    title: chapter.title,
  }))
  const perShort = await pointShortEstimateUsd(db, channel.channelId)

  return {
    version: latest.version,
    points: talkingPointCards(latest.points, chapters),
    history: sets.map((set) => ({
      version: set.version,
      note: set.note,
      createdAt: set.createdAt.toISOString(),
    })),
    estimateUsd: latest.points.length * perShort,
    busy,
    replacing: built.filter((short) => !short.pointId || !onScreen.has(short.pointId)).length,
    keepable: built.length > 0,
    current: built.length > 0 && latest.version === approved?.version,
  }
}
