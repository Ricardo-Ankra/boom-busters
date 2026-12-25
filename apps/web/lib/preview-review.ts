import {
  channelForProject,
  latestRender,
  latestTimeline,
  listMusicBeds,
  listShotSlots,
} from '@boom-busters/db'
import type { Database, RenderRow } from '@boom-busters/db'
import {
  estimateRenderCostUsd,
  filmIsDocumentary,
  ShotBriefSchema,
  SlotCandidateSchema,
  timelineDurationMs,
  TimelineSchema,
} from '@boom-busters/schemas'
import type { Timeline } from '@boom-busters/schemas'
import { firstShotEmptyMs, openingFault, silencedClipNotes, timelineFilmNotes } from './film-checks'

/**
 * What the Preview & render screen (build spec section 11.3, Gate 5a) needs
 * to know, in one read: the latest compiled timeline, its stats, the music
 * library for the picker, and the newest master render if one exists.
 */

export interface PreviewChapter {
  title: string
  startMs: number
  durationMs: number
}

export interface PreviewStats {
  durationMs: number
  slotCount: number
  chapters: PreviewChapter[]
}

export interface PreviewModel {
  timeline: Timeline | null
  version: number
  stats: PreviewStats
  beds: { r2Key: string; title: string }[]
  currentBedKey: string | null
  render: RenderRow | undefined
  /** The newest half-resolution draft — assembly requests one automatically. */
  draft: RenderRow | undefined
  estimatedCostUsd: number
  estimatedDraftCostUsd: number
  checks: FilmChecks
}

/** What the compiled film gets wrong before a render is paid for (decision 574). */
export interface FilmChecks {
  /** Why the master may not be rendered yet; undefined when it may. */
  fault: string | undefined
  /** Judgements the producer may accept as they are. */
  notes: string[]
}

/**
 * Chapter list from the timeline alone: runtimes from the narration
 * segments, titles from the timeline's `chapters` list first (decision 457:
 * a film with no cards, or no card on its opening chapter, still has its
 * names). A timeline compiled before that has no list, so the title falls
 * back to the chapter-card overlay. The compiler numbers each card
 * (decision 215 moved cards ahead of their chapter's first words, so start
 * times no longer line up), and that number is the match key. A chapter with
 * neither still gets a positional name rather than disappearing from the
 * stats.
 */
export function timelineChapters(timeline: Timeline): PreviewChapter[] {
  const chapters: (PreviewChapter & { chapterId: string })[] = []
  for (const segment of timeline.narration) {
    const existing = chapters.find((chapter) => chapter.chapterId === segment.chapterId)
    if (existing) {
      existing.durationMs += segment.durationMs
      continue
    }
    const position = chapters.length + 1
    const listed = timeline.chapters?.find((chapter) => chapter.id === segment.chapterId)
    const card = timeline.overlays.find(
      (overlay) => overlay.kind === 'chapterCard' && overlay.props.index === position,
    )
    chapters.push({
      chapterId: segment.chapterId,
      title:
        listed?.title ?? (card?.kind === 'chapterCard' ? card.props.title : `Chapter ${position}`),
      startMs: segment.startMs,
      durationMs: segment.durationMs,
    })
  }
  return chapters.map(({ chapterId: _dropped, ...chapter }) => chapter)
}

/**
 * The shape for screens that have no business paying preview queries — a
 * project that has not reached assembly has no timeline, no renders and no
 * use for the music library. The page loads this instead of querying.
 */
export function emptyPreviewModel(): PreviewModel {
  return {
    timeline: null,
    version: 0,
    stats: { durationMs: 0, slotCount: 0, chapters: [] },
    beds: [],
    currentBedKey: null,
    render: undefined,
    draft: undefined,
    estimatedCostUsd: 0,
    estimatedDraftCostUsd: 0,
    checks: { fault: undefined, notes: [] },
  }
}

async function filmChecks(
  db: Database,
  projectId: string,
  timeline: Timeline,
): Promise<FilmChecks> {
  const [{ format, bible }, slots] = await Promise.all([
    channelForProject(db, projectId),
    listShotSlots(db, projectId),
  ])
  const briefs = slots.map((slot) => ShotBriefSchema.safeParse(slot.brief).data ?? null)
  const shots = slots.map((slot) => ({
    startMs: slot.startMs,
    candidates: SlotCandidateSchema.array().safeParse(slot.candidates).data ?? [],
  }))
  return {
    fault: openingFault(timeline, firstShotEmptyMs(timeline, briefs)),
    notes: [
      ...silencedClipNotes(timeline, shots),
      ...timelineFilmNotes(timeline, format, filmIsDocumentary(format.intent, bible)),
    ],
  }
}

/** The render gate's own reading of the fault: a disabled button is a hint, not a guarantee. */
export async function renderFault(db: Database, projectId: string): Promise<string | undefined> {
  const row = await latestTimeline(db, projectId)
  if (!row) return undefined
  return (await filmChecks(db, projectId, TimelineSchema.parse(row.json))).fault
}

export async function previewModel(db: Database, projectId: string): Promise<PreviewModel> {
  const [timelineRow, beds, render, draft] = await Promise.all([
    latestTimeline(db, projectId),
    listMusicBeds(db),
    latestRender(db, projectId, 'master'),
    latestRender(db, projectId, 'draft'),
  ])

  const timeline = timelineRow ? TimelineSchema.parse(timelineRow.json) : null
  const durationMs = timeline ? timelineDurationMs(timeline) : 0

  return {
    timeline,
    version: timelineRow?.version ?? 0,
    stats: {
      durationMs,
      slotCount: timeline?.slots.length ?? 0,
      chapters: timeline ? timelineChapters(timeline) : [],
    },
    beds: beds.map((bed) => ({
      r2Key: bed.r2Key,
      title: bed.title ?? bed.r2Key.split('/').pop() ?? bed.r2Key,
    })),
    currentBedKey: timeline?.music?.r2Key ?? null,
    render,
    draft,
    estimatedCostUsd: estimateRenderCostUsd(durationMs / 1000),
    estimatedDraftCostUsd: estimateRenderCostUsd(durationMs / 1000, 'draft'),
    checks: timeline ? await filmChecks(db, projectId, timeline) : { fault: undefined, notes: [] },
  }
}
