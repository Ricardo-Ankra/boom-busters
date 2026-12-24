import { buildSocialPayload, socialSlotIssues } from '@boom-busters/compositions/social'
import type { GraphicFrame } from '@boom-busters/compositions/social'
import {
  articleIsRenderable,
  articleSourceLabel,
  emphasisFits,
  footageCredit,
  latestTakes,
  ShotBriefSchema,
  splitParagraphs,
} from '@boom-busters/schemas'
import type {
  ArticleMetadata,
  BrandKitTokens,
  Caption,
  ClipSound,
  FootageRights,
  GraphicCode,
  GraphicCodePayload,
  SocialPostRecord,
  WordTiming,
} from '@boom-busters/schemas'
import type { VoiceTakeRow } from '@boom-busters/db'
import { offsetCaptions, snapToScript } from '@boom-busters/timeline'
import type { CompileParagraph, CompileSlot, SnapGap } from '@boom-busters/timeline'
import { holdMsFor } from '@/lib/reading-hold'

/**
 * The assembly-runner's pure logic (build spec section 7.5): approved DB
 * rows in, compiler inputs out. Everything here is deterministic and
 * unit-tested; the runner just sequences it between Inngest steps.
 */

// ---------------------------------------------------------------------------
// Narration plan
// ---------------------------------------------------------------------------

export interface AssemblyParagraph extends CompileParagraph {
  /** Script ground truth for this paragraph — what captions must say. */
  text: string
  /** Word timings captured at synthesis (M6.3), if this take has them. */
  timings: WordTiming[] | null
  /** The take the audio comes from — the whisper fallback's input. */
  takeId: string
}

export interface NarrationPlan {
  paragraphs: AssemblyParagraph[]
  /** Paragraphs the script expects that have no usable take. */
  missing: { chapterTitle: string; paragraphIndex: number }[]
}

/**
 * One entry per script paragraph, in script order, each carrying its
 * current take. The voice gate guarantees takes exist; this re-checks
 * anyway, because compiling silence would be worse than failing.
 */
export function narrationPlan(input: {
  chapters: { id: string; title: string; contentMd: string }[]
  takes: VoiceTakeRow[]
}): NarrationPlan {
  const current = latestTakes(
    input.takes.map((take) => ({
      chapterId: take.chapterId,
      paragraphIndex: take.paragraphIndex,
      takeNumber: take.takeNumber,
      status: take.status,
      row: take,
    })),
  )
  const byParagraph = new Map(
    current.map((take) => [`${take.chapterId}:${take.paragraphIndex}`, take.row]),
  )

  const paragraphs: AssemblyParagraph[] = []
  const missing: NarrationPlan['missing'] = []

  input.chapters.forEach((chapter, chapterIndex) => {
    splitParagraphs(chapter.contentMd).forEach((text, paragraphIndex) => {
      const take = byParagraph.get(`${chapter.id}:${paragraphIndex}`)
      if (!take || take.r2Key === null || take.durationMs === null || take.durationMs <= 0) {
        missing.push({ chapterTitle: chapter.title, paragraphIndex })
        return
      }
      paragraphs.push({
        chapterId: chapter.id,
        chapterIndex,
        chapterTitle: chapter.title,
        paragraphIndex,
        r2Key: take.r2Key,
        durationMs: take.durationMs,
        text,
        timings: (take.timings as WordTiming[] | null) ?? null,
        takeId: take.id,
      })
    })
  })

  return { paragraphs, missing }
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

export interface AssemblyCaptions {
  words: Caption[]
  gaps: (SnapGap & { chapterTitle: string; paragraphIndex: number })[]
}

/**
 * Snap every paragraph's heard words to its script text, then shift onto
 * the board clock (takes laid end to end, same as the compiler). The snap
 * runs even when the timings came from ElevenLabs input-text alignment —
 * one pipeline, one QC-gap definition, regardless of where timings came
 * from (decision 136).
 */
export function assembleCaptions(
  paragraphs: readonly (AssemblyParagraph & { words: WordTiming[] })[],
): AssemblyCaptions {
  const words: Caption[] = []
  const gaps: AssemblyCaptions['gaps'] = []
  let clock = 0

  for (const paragraph of paragraphs) {
    const snapped = snapToScript(paragraph.text, paragraph.words)
    words.push(...offsetCaptions(snapped.captions, clock))
    for (const gap of snapped.gaps) {
      gaps.push({
        ...gap,
        startMs: gap.startMs + clock,
        endMs: gap.endMs + clock,
        chapterTitle: paragraph.chapterTitle,
        paragraphIndex: paragraph.paragraphIndex,
      })
    }
    clock += paragraph.durationMs
  }

  return { words, gaps }
}

/**
 * The whisper fallback for takes without stored timings, mocked: words
 * spread evenly across the take's measured duration. Deterministic, so CI
 * and unit tests exercise the exact snap/offset path live audio would.
 */
export function evenlySpacedWords(text: string, durationMs: number): WordTiming[] {
  const words = text
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0 && !/^\[[^\]]+\]$/.test(word))
  if (words.length === 0) return []
  const step = durationMs / words.length
  return words.map((word, index) => ({
    text: word,
    startMs: Math.round(index * step),
    endMs: Math.round((index + 1) * step),
  }))
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/**
 * The slot fields assembly reads — structural, because rows cross an
 * Inngest step boundary and arrive JSON-serialised (Dates become strings).
 */
export interface AssemblySlotRow {
  id: string
  type:
    'stock' | 'archival' | 'still' | 'chart' | 'map' | 'headline' | 'graphic' | 'social' | 'hero'
  status: 'unresolved' | 'resolved' | 'placeholder'
  brief: Record<string, unknown>
  candidates: Record<string, unknown>[]
  chosenAssetId: string | null
  startMs: number
  durationMs: number
}

export interface SlotPlan {
  slots: CompileSlot[]
  /** Slots on the board that could not be compiled, with the reason. */
  skipped: { slotId: string; reason: string }[]
}

interface ChosenCandidate {
  kind: 'image' | 'video'
  assetId?: string
  r2Key?: string
  previewR2Key?: string
  sourceUrl: string
  width?: number
  height?: number
  rights?: FootageRights
  sound?: ClipSound
}

function chosenCandidate(row: AssemblySlotRow): ChosenCandidate | null {
  const candidates = row.candidates as unknown as (ChosenCandidate & { chosen?: boolean })[]
  return candidates.find((candidate) => candidate.chosen === true) ?? null
}

type LogoBytes = { r2Key: string; width: number; height: number }

/**
 * A stored design as the timeline carries it (decision 295), less the claims
 * and the data, which each brief type gathers its own way. The code reads its
 * marks as `props.logos[title]` and nothing in it says which titles, so it
 * carries every mark the library holds, as the dry run that checked it was
 * handed every library title.
 */
export function codePayload(
  code: GraphicCode,
  library: ReadonlyMap<string, LogoBytes> | undefined,
): Omit<GraphicCodePayload, 'kind' | 'claimIds' | 'data'> {
  return {
    version: code.version,
    compiled: code.compiled,
    title: code.title,
    words: code.words,
    durationMs: code.durationMs,
    logos: Object.fromEntries(library ?? []),
    ...(code.fullFrame ? { fullFrame: true as const } : {}),
  }
}

/**
 * Board rows → compiler slots. Chart and map slots carry their brief's
 * data, and a graphic or chart the designer wrote carries its code
 * (decision 295); media slots carry a storage key (our bytes win over any URL) or
 * the stable provider URL. Placeholders, hero slots (feature-flagged off)
 * and anything unresolvable are skipped AND counted — the gate summary
 * shows the human exactly what the preview lacks.
 */
export function slotPlan(input: {
  slots: AssemblySlotRow[]
  assetsById: Map<string, { r2Key: string }>
  /**
   * Slots ingestion could not secure bytes for, with the reason. Skipped
   * rather than hotlinked: a URL that just refused a download is a URL the
   * render cannot trust either.
   */
  unusable?: Record<string, string>
  /**
   * The cited articles, by claim id (decision 257). Read before compiling
   * rather than looked up here, because this function is pure and a timeline
   * must embed the strings it was built from: a render months later cannot
   * depend on the page still being online, or on the record not having been
   * corrected since.
   */
  articles?: ReadonlyMap<string, ArticleMetadata>
  /**
   * The bytes behind every logo a graphic might cite, by ASSET id (decision
   * 268). A graphic's own scene keys its logos by ELEMENT id; this is the
   * join the graphic branch reads from before it can key its output the
   * same way the compositions and the compiler expect.
   */
  logos?: ReadonlyMap<string, { r2Key: string; width: number; height: number }>
  /**
   * Every mark the logo library holds, by TITLE (decision 295), for the
   * designs written as code. Absent, a design gets no marks: one that reads a
   * mark then shows its title card rather than failing the render.
   */
  logoLibrary?: ReadonlyMap<string, LogoBytes>
  /**
   * Everything a social slot needs to compile (decision 284), read once by
   * the runner beside the articles and logos above. Absent when a caller has
   * not wired the social card's assembly path up yet, and then every social
   * brief skips with the placeholder reason it always had.
   */
  social?: {
    posts: ReadonlyMap<string, SocialPostRecord>
    images: ReadonlyMap<string, { r2Key: string }>
    castAvatars: ReadonlyMap<string, { r2Key: string }>
    brand: BrandKitTokens
    /** Every frame the card is drawn in (`SOCIAL_FRAMES`): a post that clips in any is skipped. */
    frames: readonly GraphicFrame[]
  }
}): SlotPlan {
  const slots: CompileSlot[] = []
  const skipped: SlotPlan['skipped'] = []

  for (const row of input.slots) {
    const unusableReason = input.unusable?.[row.id]
    if (unusableReason !== undefined) {
      skipped.push({ slotId: row.id, reason: unusableReason })
      continue
    }
    if (row.type === 'hero') {
      skipped.push({ slotId: row.id, reason: 'hero slots are feature-flagged off' })
      continue
    }
    if (row.status !== 'resolved') {
      skipped.push({ slotId: row.id, reason: `status ${row.status}` })
      continue
    }

    const parsed = ShotBriefSchema.safeParse(row.brief)
    if (!parsed.success) {
      skipped.push({ slotId: row.id, reason: 'brief does not parse' })
      continue
    }
    const brief = parsed.data

    const base = {
      startMs: row.startMs,
      durationMs: row.durationMs,
      transition: brief.transition,
      motion: brief.motion,
      // The compiler puts the shot on these words rather than on the seconds
      // the planner guessed for it (decision 255).
      coversText: brief.coversText,
    }

    if (brief.type === 'chart') {
      // The designer's chart (decision 295): code built around the brief's
      // own series, which ride along as `props.data`. A chart with no design
      // yet keeps its own reveal.
      if (brief.code) {
        slots.push({
          ...base,
          type: 'chart',
          holdMs: holdMsFor('chart', brief.code),
          graphicCode: {
            ...codePayload(brief.code, input.logoLibrary),
            claimIds: [
              ...new Set([...brief.dataRefs, ...brief.code.facts.map((fact) => fact.claimId)]),
            ],
            data: {
              series: brief.series,
              takeaway: brief.takeaway,
              ...(brief.annotations !== undefined ? { annotations: brief.annotations } : {}),
            },
          },
        })
        continue
      }
      slots.push({
        ...base,
        type: 'chart',
        chart: {
          chartKind: brief.chartKind,
          series: brief.series,
          dataRefs: brief.dataRefs,
          takeaway: brief.takeaway,
          ...(brief.annotations !== undefined ? { annotations: brief.annotations } : {}),
          reveal: brief.reveal,
        },
      })
      continue
    }
    if (brief.type === 'map') {
      slots.push({
        ...base,
        type: 'map',
        map: { locations: brief.locations, route: brief.route },
      })
      continue
    }

    if (brief.type === 'headline') {
      const article = input.articles?.get(brief.sourceClaimId)
      if (!article || !articleIsRenderable(article)) {
        skipped.push({ slotId: row.id, reason: 'the cited article has no headline to show yet' })
        continue
      }
      // Emphasis is dropped rather than approximated: a marker under words the
      // publication did not print is the same kind of error as a wrong byline.
      const emphasis =
        brief.emphasis !== undefined && emphasisFits(article.headline ?? '', brief.emphasis)
          ? brief.emphasis
          : undefined
      slots.push({
        ...base,
        type: 'headline',
        headline: {
          outlet: article.outlet as string,
          headline: article.headline as string,
          publishedAt: article.publishedAt as string,
          ...(article.author !== null ? { author: article.author } : {}),
          ...(brief.showDeck === true && article.description !== null
            ? { deck: article.description }
            : {}),
          ...(emphasis !== undefined ? { emphasis } : {}),
          sourceLabel: articleSourceLabel(article.url),
          sourceUrl: article.url,
          claimId: brief.sourceClaimId,
        },
      })
      continue
    }

    if (brief.type === 'graphic') {
      // A design written as code (decision 295) plays as code, whatever older
      // scene the brief still holds: a Redesign leaves the scene beside it,
      // and the code is what the board shows.
      if (brief.code) {
        slots.push({
          ...base,
          type: 'graphic',
          holdMs: holdMsFor('graphic', brief.code),
          graphicCode: {
            ...codePayload(brief.code, input.logoLibrary),
            claimIds: [
              ...new Set([
                ...brief.code.facts.map((fact) => fact.claimId),
                ...(brief.intentClaimIds ?? []),
              ]),
            ],
          },
        })
        continue
      }
      // The scene keys its logos by ELEMENT id; `input.logos` (loaded once by
      // the runner, decision 268) keys the bytes by ASSET id. This is the
      // join. A logo element with no asset id, or one the map does not hold
      // (never uploaded, or uploaded after this row was planned), skips the
      // whole slot rather than rendering a hole where a mark should be.
      const scene = brief.scene
      if (!scene) {
        skipped.push({
          slotId: row.id,
          reason: `graphic "${brief.coversText}" has not been designed`,
        })
        continue
      }
      const logos: Record<string, { r2Key: string; width: number; height: number }> = {}
      let missing: string | null = null
      for (const element of scene.elements) {
        if (element.kind !== 'logo') continue
        const asset = element.assetId ? input.logos?.get(element.assetId) : undefined
        if (!asset) {
          missing = element.entity
          break
        }
        logos[element.id] = asset
      }
      if (missing !== null) {
        skipped.push({ slotId: row.id, reason: `a logo for "${missing}" has not been uploaded` })
        continue
      }
      const claimIds = [
        ...new Set(
          scene.elements.flatMap((element) =>
            element.kind === 'figure'
              ? [element.claimRef]
              : element.kind === 'bars'
                ? element.items.map((item) => item.claimRef)
                : [],
          ),
        ),
      ]
      slots.push({ ...base, type: 'graphic', graphic: { scene, logos, claimIds } })
      continue
    }

    if (brief.type === 'hero') {
      skipped.push({ slotId: row.id, reason: 'hero slots are feature-flagged off' })
      continue
    }

    if (brief.type === 'social') {
      const social = input.social
      if (!social) {
        // No caller has wired the social inputs up yet, the same inert skip
        // hero takes while its adapter does not exist, never a throw.
        skipped.push({ slotId: row.id, reason: 'social card assembly is not built yet' })
        continue
      }

      const post = social.posts.get(brief.postUrl) ?? null
      // The avatar order (spec section 8.4): an uploaded picture first, else
      // the cast member whose x_handle matches the post's handle, else none,
      // and then the card falls back to initials. Never matched by name.
      const avatar =
        (brief.avatarAssetId ? social.images.get(brief.avatarAssetId) : undefined) ??
        (post?.handle ? social.castAvatars.get(post.handle.toLowerCase()) : undefined)
      const media = brief.mediaAssetId ? social.images.get(brief.mediaAssetId) : undefined

      const payload = post
        ? buildSocialPayload({
            post,
            ...(brief.excerpt !== undefined ? { excerpt: brief.excerpt } : {}),
            ...(brief.emphasis !== undefined ? { emphasis: brief.emphasis } : {}),
            ...(avatar ? { avatar } : {}),
            ...(media ? { media } : {}),
            claimId: brief.sourceClaimId,
            frames: social.frames,
            brand: social.brand,
          })
        : null

      if (!payload) {
        const issues = socialSlotIssues({
          post,
          ...(brief.excerpt !== undefined ? { excerpt: brief.excerpt } : {}),
          ...(brief.emphasis !== undefined ? { emphasis: brief.emphasis } : {}),
          hasMedia: media !== undefined,
          frames: social.frames,
          brand: social.brand,
        })
        skipped.push({
          slotId: row.id,
          reason: issues[0] ?? 'social card assembly is not built yet',
        })
        continue
      }

      const { kind: _kind, ...socialPayload } = payload
      slots.push({ ...base, type: 'social', social: socialPayload })
      continue
    }

    const candidate = chosenCandidate(row)
    if (!candidate) {
      skipped.push({ slotId: row.id, reason: 'resolved but no chosen candidate' })
      continue
    }

    const asset = row.chosenAssetId ? input.assetsById.get(row.chosenAssetId) : undefined
    const r2Key = asset?.r2Key ?? candidate.r2Key
    // The URL fallback is a last resort for runs ingestion could not touch
    // (live mode without R2). Ingestion normally leaves every media slot
    // with an r2Key — provider download URLs expire (Pixabay's within a
    // day), which is why hotlinking them broke the first live preview.
    const externalUrl =
      r2Key === undefined && /^https?:\/\//.test(candidate.sourceUrl)
        ? candidate.sourceUrl
        : undefined
    if (r2Key === undefined && externalUrl === undefined) {
      skipped.push({ slotId: row.id, reason: 'no storage key and no stable URL' })
      continue
    }

    const credit = footageCredit(candidate.rights)
    slots.push({
      ...base,
      type: brief.type,
      media: {
        kind: candidate.kind,
        ...(r2Key !== undefined ? { r2Key } : {}),
        ...(externalUrl !== undefined ? { externalUrl } : {}),
        ...(candidate.previewR2Key !== undefined ? { previewR2Key: candidate.previewR2Key } : {}),
        ...(candidate.width !== undefined ? { width: candidate.width } : {}),
        ...(candidate.height !== undefined ? { height: candidate.height } : {}),
        ...(candidate.kind === 'video' && candidate.sound ? { sound: candidate.sound } : {}),
        ...(credit ? { credit } : {}),
        ...(candidate.rights?.basis === 'commentary' ? { commentary: true as const } : {}),
      },
    })
  }

  return { slots, skipped }
}

/** How the planner marks the shot a chapter builds to, in the brief's own prose. */
const KEY_IMAGE = /\bkey image\b/i

/**
 * The still each chapter's card shows (decision 572), by chapter id: the
 * chapter's key image when its brief says it is that, else its longest-held
 * still. The chapter's first still comes last, because it plays straight after
 * the card and the same picture twice in a row reads as a stutter. A chapter
 * with no still of ours in storage gets no entry, and its card is the number
 * and the title.
 */
export function chapterCardPictures(input: {
  /** In film order. */
  slots: (AssemblySlotRow & { chapterId: string })[]
  assetsById: ReadonlyMap<string, { r2Key: string }>
  unusable?: Record<string, string>
}): Record<string, { r2Key: string }> {
  const stills = new Map<string, { r2Key: string; key: boolean; durationMs: number }[]>()
  for (const row of input.slots) {
    if (row.type !== 'still' || row.status !== 'resolved') continue
    if (input.unusable?.[row.id] !== undefined) continue
    const candidate = chosenCandidate(row)
    if (candidate?.kind !== 'image') continue
    // Another outlet's picture is shown to be discussed, never as decoration (decision 573).
    if (candidate.rights?.basis === 'commentary') continue
    const asset = row.chosenAssetId ? input.assetsById.get(row.chosenAssetId) : undefined
    const r2Key = asset?.r2Key ?? candidate.r2Key
    if (r2Key === undefined) continue
    const description = row.brief['description']
    const list = stills.get(row.chapterId) ?? []
    list.push({
      r2Key,
      key: typeof description === 'string' && KEY_IMAGE.test(description),
      durationMs: row.durationMs,
    })
    stills.set(row.chapterId, list)
  }

  const pictures: Record<string, { r2Key: string }> = {}
  for (const [chapterId, list] of stills) {
    const [first, ...later] = list
    const chosen =
      list.find((still) => still.key) ??
      later.toSorted((a, b) => b.durationMs - a.durationMs)[0] ??
      first
    if (chosen) pictures[chapterId] = { r2Key: chosen.r2Key }
  }
  return pictures
}

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------

type LibraryBed = { id: string; r2Key: string; durationMs?: number | null }

/** The channel's default bed while it is still in the library, else the newest track. */
function defaultOrNewest<Bed extends LibraryBed>(
  beds: readonly Bed[],
  defaultBedId: string | null,
): Bed | undefined {
  return (
    (defaultBedId === null ? undefined : beds.find((bed) => bed.id === defaultBedId)) ?? beds[0]
  )
}

/**
 * The bed for the first preview: the channel's default bed (its Brand Kit
 * tab), else the newest track in the library, or nothing when the library is
 * empty. Beds come newest first. The M6.8 preview screen's music picker swaps
 * beds and recompiles for free — this is a starting point, not a verdict.
 */
export function pickMusicBed(
  beds: readonly LibraryBed[],
  defaultBedId: string | null = null,
): { r2Key: string; durationMs?: number | null } | null {
  const bed = defaultOrNewest(beds, defaultBedId)
  return bed ? { r2Key: bed.r2Key, durationMs: bed.durationMs ?? null } : null
}

/**
 * The bed for a Short: the newest track whose mood tags mention the Brand
 * Kit's `music.shortsStyle`, else the channel's default bed, else the newest
 * track at all — a Short with the long-form bed still beats a silent one —
 * else nothing.
 */
export function pickShortsBed(
  beds: readonly (LibraryBed & { moodTags: string[] })[],
  shortsStyle: string,
  defaultBedId: string | null = null,
): { r2Key: string; durationMs?: number | null } | null {
  const wanted = shortsStyle.trim().toLowerCase()
  const styled = beds.find((bed) => bed.moodTags.some((tag) => tag.trim().toLowerCase() === wanted))
  const bed = styled ?? defaultOrNewest(beds, defaultBedId)
  return bed ? { r2Key: bed.r2Key, durationMs: bed.durationMs ?? null } : null
}

/** The R2 key a compiled timeline is stored under. */
export function timelineKey(projectId: string, version: number): string {
  return `boom-busters/timelines/${projectId}/v${version}.json`
}

/**
 * What the gate summary says about reading pauses and the cards, each part
 * led by the separator the summary uses. Both inputs may be missing: a run
 * parked before they existed replays a compile result without them.
 */
export function readingHoldSummary(
  report: { pauses: number; addedMs: number; midClause: number } | undefined,
  cardNotes: readonly string[] | undefined,
): string {
  let text = ''
  if (report) {
    text += ` · Reading pauses: ${report.pauses}, adding ${(report.addedMs / 1000).toFixed(1)} s`
    if (report.midClause > 0) {
      const n = report.midClause
      text += ` · ${n} ${n === 1 ? 'graphic ends' : 'graphics end'} mid-sentence and get no pause`
    }
  }
  for (const note of cardNotes ?? []) text += ` · ${note}`
  return text
}
