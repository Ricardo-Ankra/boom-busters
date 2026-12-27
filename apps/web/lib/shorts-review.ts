import {
  approvedTalkingPointSet,
  channelForProject,
  getRendersByIds,
  latestScriptParagraphSources,
  latestTimeline,
  listShorts,
  MOCK_KEY_PREFIX,
  pointShortsInTheWay,
} from '@boom-busters/db'
import type { Database, RenderRow } from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import {
  estimateRenderCostUsd,
  PointScriptRecordSchema,
  PointVoiceRecordSchema,
  shortRulesFor,
  teaserTextHash,
  TeaserFetchesRecordSchema,
  TeaserScriptRecordSchema,
  TeaserShotsRecordSchema,
  TeaserVoiceRecordSchema,
  TimelineSchema,
} from '@boom-busters/schemas'
import type {
  PointScriptRecord,
  Medium,
  ShortFormat,
  ShortType,
  SlotCandidate,
  TeaserFetchState,
  Timeline,
  TimelineSlot,
} from '@boom-busters/schemas'
import {
  masterChapterIds,
  pickTeaserSlot,
  segmentInMaster,
  teaserShotPool,
} from '@boom-busters/timeline'
import { pointFindings, pointStudioModel } from '@/lib/point-studio-model'
import type { PointStudioModel } from '@/lib/point-studio-model'
import { shortRuntimeMs } from '@/lib/short-length'
import { inTheWayWords } from '@/lib/talking-points-review'
import { slotFromTeaserCandidate, teaserCandidateReady } from '@/lib/teaser-fetch'
import { stillSlotEstimateUsd } from '@/lib/visual-assets'

/**
 * What the Shorts screen (build spec section 11.3) needs in one read: every
 * Short's row, its segment's place in the script (chapter title, paragraph
 * range, sliced runtime), the render of its current configuration, and what
 * a render would cost.
 */

export interface ShortRenderProp {
  id: string
  status: RenderRow['status']
  progressPct: number
  costUsd: string
  error: { message?: string } | null
}

/** One offerable shot in a beat's picker (decision 230). */
export interface TeaserShotOption {
  kind: 'image' | 'video' | 'chart' | 'map' | 'headline' | 'graphic' | 'social'
  /** Presigned (or external) preview; null for mock keys and drawn cards. */
  url: string | null
  /** The full slot snapshot the save action stores. */
  slot: TimelineSlot
  /** True when this option IS the stored choice. */
  selected: boolean
}

/** One fetched or generated option in a beat's new-material strip (decision 231). */
export interface TeaserFetchedOptionProp {
  /** The candidate's provider-scoped id, what the ingest pick names. */
  id: string
  kind: 'image' | 'video'
  /** Where it came from: a free stock search, a paid generation, or the owner's own upload (decisions 560, 562). */
  origin: 'stock' | 'still' | 'upload'
  /** Provider thumb, data: SVG, or presigned stored bytes; null when nothing shows. */
  url: string | null
  /** What `url` actually is: a video's provider thumb is an image. */
  previewKind: 'image' | 'video'
  /**
   * The pre-built slot snapshot when the bytes are settled, picked via the
   * plain `saveTeaserShot`. Null for live stock not yet ingested: picking
   * those goes through `pickFetchedTeaserShot` (the runner downloads first).
   */
  slot: TimelineSlot | null
  /** True when the beat's stored choice IS this option's footage. */
  selected: boolean
}

/** One spoken beat, as the teaser studio shows it (decisions 227, 230). */
export interface TeaserBeatProp {
  text: string
  chapterIndex: number
  /** The chapter whose visuals the beat is cut over, by name. */
  chapterTitle: string | null
  /** Presigned URL of the beat's current audio; null in mock mode or unvoiced. */
  audioUrl: string | null
  durationMs: number | null
  /** True when stored audio exists AND still speaks the current text. */
  voiced: boolean
  /** What the auto-pick takes today — the default the picker starts from. */
  auto: { kind: string; url: string | null } | null
  /** True while no explicit choice is stored — the auto-pick applies. */
  autoSelected: boolean
  /** The chapter's offerable shots, capped for the strip. */
  pool: TeaserShotOption[]
  /** The beat's in-flight or failed new-material request (decision 231). */
  fetchState: TeaserFetchState | null
  /** New material fetched or generated for this beat, oldest first. */
  fetched: TeaserFetchedOptionProp[]
}

/** The teaser studio's model — present on teaser cards only. */
export interface TeaserStudioModel {
  /**
   * False for teasers built before the script was stored (pre-decision-227):
   * the studio then offers only the rebuild, which regenerates and stores one.
   */
  hasScript: boolean
  beats: TeaserBeatProp[]
  /**
   * What one "Generate a still" buys (decision 231): the routed generator's
   * price for the pass, the same number the plan screen quotes.
   */
  stillEstimateUsd: number
  /** The project's frozen medium: a painted film's teaser offers no stock search. */
  medium: Medium
}

/** What a point Short's card says of it (design 6): its type, promise and state. */
export interface PointCardModel {
  type: ShortType
  /** The long-form chapters the Short's bridge promises, by title. */
  bridgeChapterTitles: string[]
  /** How many rule-book findings the assembled Short has. */
  findings: number
  /** Written from an earlier script than the long form's latest. */
  scriptBehind: boolean
  /** What the owner should look at before publishing: the cold read's and the voice's notes. */
  notes: string[]
}

/**
 * A point card's notes, recomputed from the stored records on every read, so a
 * saved script (its cold read becomes `edited`) or a paragraph voiced again
 * (its take loses `clippedEnd`) clears them by itself. A faded paragraph is
 * named as the studio names it: its part's label, numbered when the part has
 * more than one.
 */
function pointNotes(script: PointScriptRecord, storedVoice: unknown): string[] {
  const notes: string[] = []
  if (script.coldRead?.state === 'open') {
    notes.push(
      ...script.coldRead.open.map((item) => `A first-time listener may not follow: ${item}`),
    )
  }
  if (script.coldRead?.state === 'skipped') notes.push('The first-listener check did not run.')

  const voice = PointVoiceRecordSchema.safeParse(storedVoice)
  if (!voice.success || voice.data.scriptVersion !== script.scriptVersion) return notes
  const { labels } = shortRulesFor(script.format)
  for (const [index, paragraph] of script.paragraphs.entries()) {
    const take = voice.data.paragraphs[index]
    // A take of earlier words is not what the paragraph will be heard as.
    if (!take?.clippedEnd || take.textHash !== teaserTextHash(paragraph.text)) continue
    const same = script.paragraphs.filter((other) => other.phase === paragraph.phase)
    const name =
      same.length < 2
        ? labels[paragraph.phase]
        : `${labels[paragraph.phase]} ${same.indexOf(paragraph) + 1}`
    notes.push(
      `"${name}" stopped mid-sound twice, so its ending was faded. Change its words and voice it again for a new take.`,
    )
  }
  return notes
}

export interface ShortCardModel {
  id: string
  title: string
  description: string
  ending: 'loop' | 'cta'
  /** Burned-in captions (decision 326): the Short's own setting, on by default. */
  captions: boolean
  relatedLinkChecked: boolean
  /** An excerpt slices the master; a teaser speaks its own narration. */
  kind: 'excerpt' | 'teaser' | 'point'
  /** A point Short's format, from its stored script; its length is judged by it. */
  format: ShortFormat | null
  chapterTitle: string | null
  fromParagraph: number
  toParagraph: number
  /** The segment's runtime, from the master's narration. Null: no master. */
  durationMs: number | null
  /**
   * An excerpt cut from an earlier script, whose narration the rebuilt
   * master no longer has (decision 300). It cannot render; the stage is run
   * again to cut fresh ones. Never true for a teaser, which carries its own.
   */
  stale: boolean
  estimatedCostUsd: number
  render: ShortRenderProp | null
  /** The studio's data — teaser cards only, null on excerpts. */
  teaser: TeaserStudioModel | null
  /** The talking point a point Short was written for; null on the others. */
  pointId: string | null
  /** What a point card shows — point cards only. */
  point: PointCardModel | null
  /** The point Short studio's data — point cards only. */
  studio: PointStudioModel | null
}

export interface ShortsModel {
  shorts: ShortCardModel[]
  /** Why the point Shorts cannot be planned again, naming the Short; null when they can. */
  replanBlocked: string | null
}

export function emptyShortsModel(): ShortsModel {
  return { shorts: [], replanBlocked: null }
}

/** The window's length on the master clock: first piece start to last piece end, pauses included. */
export function segmentDurationMs(
  master: Timeline | null,
  segmentRef: { chapterId: string; fromParagraph: number; toParagraph: number },
): number | null {
  if (!master) return null
  const segments = master.narration.filter(
    (segment) =>
      segment.chapterId === segmentRef.chapterId &&
      segment.paragraphIndex >= segmentRef.fromParagraph &&
      segment.paragraphIndex <= segmentRef.toParagraph,
  )
  if (segments.length === 0) return null
  const start = Math.min(...segments.map((segment) => segment.startMs))
  const end = Math.max(...segments.map((segment) => segment.startMs + segment.durationMs))
  return end - start
}

export async function shortsModel(
  db: Database,
  projectId: string,
  options: {
    /** Presigner for the studio's per-beat audio; null when R2 is absent. */
    presign?: ((key: string) => Promise<string>) | null
    /**
     * The point Short whose studio is open. Only that card carries the full
     * studio model; every other point card gets just what the card shows, from
     * rows and sources already read (the studio polls while work is pending).
     */
    studioShortId?: string | null
  } = {},
): Promise<ShortsModel> {
  const rows = await listShorts(db, projectId)
  if (rows.length === 0) return emptyShortsModel()

  const [timelineRow, sources] = await Promise.all([
    latestTimeline(db, projectId),
    latestScriptParagraphSources(db, projectId),
  ])
  const master = timelineRow ? TimelineSchema.parse(timelineRow.json) : null
  const chapterTitles = new Map(sources.chapters.map((chapter) => [chapter.id, chapter.title]))

  /** Presign a URL for an audio r2Key; mock bookmarks stay unplayable. */
  const audioUrlOf = async (r2Key: string | undefined): Promise<string | null> =>
    r2Key && !r2Key.startsWith(MOCK_KEY_PREFIX) && options.presign ? options.presign(r2Key) : null

  /** A slot's preview URL: external as-is, R2 presigned, charts/maps none. */
  const shotUrlOf = async (slot: TimelineSlot): Promise<string | null> => {
    if (slot.payload.kind !== 'image' && slot.payload.kind !== 'video') return null
    const src = slot.payload.src
    if (src.externalUrl) return src.externalUrl
    if (src.r2Key && !src.r2Key.startsWith(MOCK_KEY_PREFIX) && options.presign) {
      return options.presign(src.r2Key)
    }
    return null
  }

  /** Two slots show the same footage when their payloads agree exactly. */
  const sameShot = (a: TimelineSlot, b: TimelineSlot): boolean =>
    JSON.stringify(a.payload) === JSON.stringify(b.payload)

  /** How many of a chapter's shots the picker strip offers per beat. */
  const POOL_CAP = 12

  /**
   * The studio's model (decisions 227, 230): beats from the stored script,
   * each carrying its voice state (stored audio vs the current text's hash),
   * its shot choice, and the chapter's offerable pool from the master board.
   */
  const mocked = mockProvidersEnabled()

  /** True when the beat's stored choice is this fetched candidate's footage. */
  const candidatePicked = (chosen: TimelineSlot | null, candidate: SlotCandidate): boolean => {
    if (!chosen || (chosen.payload.kind !== 'image' && chosen.payload.kind !== 'video')) {
      return false
    }
    const src = chosen.payload.src
    if (candidate.r2Key !== undefined && src.r2Key === candidate.r2Key) return true
    const asSlot = slotFromTeaserCandidate(candidate, { mocked })
    if (
      asSlot &&
      (asSlot.payload.kind === 'image' || asSlot.payload.kind === 'video') &&
      src.r2Key !== undefined &&
      src.r2Key === asSlot.payload.src.r2Key
    ) {
      return true
    }
    return src.externalUrl !== undefined && src.externalUrl === candidate.sourceUrl
  }

  /** A fetched option's thumbnail: provider thumb, stored bytes, stable URL. */
  const fetchedUrlOf = async (
    candidate: SlotCandidate,
  ): Promise<{ url: string | null; previewKind: 'image' | 'video' }> => {
    // Provider thumbs are pictures even for clips.
    if (candidate.thumbUrl) return { url: candidate.thumbUrl, previewKind: 'image' }
    if (candidate.r2Key && !candidate.r2Key.startsWith(MOCK_KEY_PREFIX) && options.presign) {
      return { url: await options.presign(candidate.r2Key), previewKind: candidate.kind }
    }
    return {
      url: /^https?:\/\//.test(candidate.sourceUrl) ? candidate.sourceUrl : null,
      previewKind: candidate.kind,
    }
  }

  const teaserModel = async (
    row: {
      teaserScript: unknown
      teaserVoice: unknown
      teaserShots: unknown
      teaserFetches: unknown
    },
    source: Timeline | null,
    stillEstimateUsd: number,
    medium: Medium,
  ): Promise<TeaserStudioModel> => {
    const stored = TeaserScriptRecordSchema.safeParse(row.teaserScript)
    if (!stored.success) return { hasScript: false, beats: [], stillEstimateUsd, medium }

    const voice = TeaserVoiceRecordSchema.safeParse(row.teaserVoice)
    const shots = TeaserShotsRecordSchema.safeParse(row.teaserShots)
    const fetches = TeaserFetchesRecordSchema.safeParse(row.teaserFetches)
    const narration = source ? [...source.narration].sort((a, b) => a.startMs - b.startMs) : []
    const chapterIds = master ? masterChapterIds(master) : []

    const beats: TeaserBeatProp[] = []
    for (const [index, paragraph] of stored.data.paragraphs.entries()) {
      const voiceBeat = voice.success ? voice.data.beats[index] : undefined
      const voiced =
        voiceBeat !== undefined && voiceBeat.textHash === teaserTextHash(paragraph.text)
      // Voiced-and-current audio first; the assembled cut's segment second.
      const segment = narration[index]
      const audioUrl = voiced ? await audioUrlOf(voiceBeat.r2Key) : await audioUrlOf(segment?.r2Key)

      const chapterId = master
        ? chapterIds[Math.min(Math.max(paragraph.chapterIndex, 0), chapterIds.length - 1)]
        : undefined
      const poolSlots =
        master && chapterId ? teaserShotPool(master, chapterId).slice(0, POOL_CAP) : []
      const chosen = shots.success ? (shots.data.choices[index] ?? null) : null
      const autoSlot = master && chapterId ? pickTeaserSlot(master, chapterId) : undefined

      const pool: TeaserShotOption[] = []
      for (const slot of poolSlots) {
        pool.push({
          // A graphic written as code (decision 295) is a graphic card in the picker.
          kind: slot.payload.kind === 'graphic-code' ? 'graphic' : slot.payload.kind,
          url: await shotUrlOf(slot),
          slot,
          selected: chosen !== null && sameShot(chosen, slot),
        })
      }

      // The beat's fetched new material (decision 231): ready candidates
      // carry their pre-built slot so picking them IS `saveTeaserShot`.
      const fetchBeat = fetches.success ? (fetches.data.beats[index] ?? null) : null
      const fetched: TeaserFetchedOptionProp[] = []
      for (const candidate of fetchBeat?.candidates ?? []) {
        const preview = await fetchedUrlOf(candidate)
        fetched.push({
          id: candidate.id,
          kind: candidate.kind,
          origin:
            candidate.provider === 'fal' || candidate.provider === 'google'
              ? 'still'
              : candidate.provider === 'upload'
                ? 'upload'
                : 'stock',
          url: preview.url,
          previewKind: preview.previewKind,
          slot: teaserCandidateReady(candidate, mocked)
            ? slotFromTeaserCandidate(candidate, { mocked })
            : null,
          selected: candidatePicked(chosen, candidate),
        })
      }

      beats.push({
        text: paragraph.text,
        chapterIndex: paragraph.chapterIndex,
        chapterTitle: sources.chapters[paragraph.chapterIndex]?.title ?? null,
        audioUrl,
        durationMs: voiced ? voiceBeat.durationMs : (segment?.durationMs ?? null),
        voiced,
        auto: autoSlot ? { kind: autoSlot.payload.kind, url: await shotUrlOf(autoSlot) } : null,
        autoSelected: chosen === null,
        pool,
        fetchState: fetchBeat?.state ?? null,
        fetched,
      })
    }
    return { hasScript: true, beats, stillEstimateUsd, medium }
  }

  // Priced once per read, only when a teaser will show the studio at all.
  const hasTeaser = rows.some((row) => row.kind === 'teaser')
  const teaserChannel =
    hasTeaser || rows.some((row) => row.kind === 'point')
      ? await channelForProject(db, projectId)
      : null
  const stillEstimateUsd =
    teaserChannel && hasTeaser ? await stillSlotEstimateUsd(teaserChannel.channelId) : 0
  const medium: Medium = teaserChannel?.bible.medium ?? 'photograph'
  // A point card's findings count follows the choice its plan was made with, or this for an old one.
  const pictures = teaserChannel?.settings?.features?.shortPictures ?? 'film'

  // One query for every card's render (decision 237), not one per card.
  const rendersById = await getRendersByIds(
    db,
    rows.flatMap((row) => (row.renderId ? [row.renderId] : [])),
  )

  // A point card names its talking point's type and bridge chapters.
  const points = rows.some((row) => row.kind === 'point')
    ? ((await approvedTalkingPointSet(db, projectId))?.points ?? [])
    : []

  const shorts: ShortCardModel[] = []
  for (const row of rows) {
    const render = row.renderId ? rendersById.get(row.renderId) : undefined
    // A teaser's runtime lives in its own mini master, not the project's.
    const sourceParsed =
      (row.kind === 'teaser' || row.kind === 'point') && row.sourceTimeline
        ? TimelineSchema.safeParse(row.sourceTimeline)
        : null
    // A point Short is its whole compiled narration: a rewrite can change
    // the paragraph count without moving the stored segment, and the length
    // gate reads the compiled runtime (decision 500).
    const durationMs =
      row.kind === 'point' && sourceParsed?.success
        ? shortRuntimeMs(sourceParsed.data)
        : segmentDurationMs(sourceParsed?.success ? sourceParsed.data : master, row.segmentRef)
    const stale =
      row.kind === 'excerpt' && master !== null && !segmentInMaster(master, row.segmentRef)
    const studio =
      row.kind === 'point' && row.id === options.studioShortId
        ? await pointStudioModel(db, row.id, { presign: options.presign })
        : null
    const talkingPoint = row.pointId ? points.find((point) => point.id === row.pointId) : undefined
    // What the card shows, without the studio: a bad stored script drops the
    // badges of this card only.
    const pointScript =
      row.kind === 'point' ? PointScriptRecordSchema.safeParse(row.pointScript) : null
    shorts.push({
      id: row.id,
      title: row.title,
      description: row.description,
      ending: row.ending,
      captions: row.captions,
      relatedLinkChecked: row.relatedLinkChecked,
      kind: row.kind,
      pointId: row.pointId ?? null,
      format: pointScript?.success ? (pointScript.data.format ?? null) : null,
      chapterTitle: chapterTitles.get(row.segmentRef.chapterId) ?? null,
      fromParagraph: row.segmentRef.fromParagraph,
      toParagraph: row.segmentRef.toParagraph,
      durationMs,
      stale,
      estimatedCostUsd: durationMs === null ? 0 : estimateRenderCostUsd(durationMs / 1000, 'short'),
      render: render
        ? {
            id: render.id,
            status: render.status,
            progressPct: render.progressPct,
            costUsd: render.costUsd,
            error: (render.error ?? null) as ShortRenderProp['error'],
          }
        : null,
      teaser:
        row.kind === 'teaser'
          ? await teaserModel(
              row,
              sourceParsed?.success ? sourceParsed.data : null,
              stillEstimateUsd,
              medium,
            )
          : null,
      point:
        pointScript?.success && talkingPoint
          ? {
              type: talkingPoint.type,
              bridgeChapterTitles: talkingPoint.bridgeChapters.flatMap((index) => {
                const title = sources.chapters[index]?.title
                return title ? [title] : []
              }),
              findings: pointFindings(row, pictures).length,
              scriptBehind: sources.scriptVersion > pointScript.data.scriptVersion,
              notes: pointNotes(pointScript.data, row.pointVoice),
            }
          : null,
      studio,
    })
  }

  const [held] = points.length > 0 ? await pointShortsInTheWay(db, projectId) : []
  return {
    shorts,
    replanBlocked: held ? `${inTheWayWords(held)}, so these Shorts cannot be planned again.` : null,
  }
}
