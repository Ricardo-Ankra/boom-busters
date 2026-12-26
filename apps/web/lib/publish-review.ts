import {
  approvedTalkingPointSet,
  channelForProject,
  channelResearchThresholds,
  lineUpDepicts,
  listThumbnails,
  listTitleCandidates,
  listVariants,
  countUploadsSince,
  dismissedTermKeys,
  getArticleSources,
  getDossier,
  firstSnapshotDateForVideo,
  getProject,
  getRendersByIds,
  latestRender,
  latestScriptParagraphSources,
  latestSnapshotForVideo,
  latestTimeline,
  listCastMembers,
  listDemandChecks,
  listDismissedCastNames,
  listPublishRecords,
  scheduledPublishItems,
  listShorts,
  listShotSlots,
  musicBedByR2Key,
  rankChecksForVideo,
  searchReportsForVideo,
} from '@boom-busters/db'
import type { Database, PublishRecordRow } from '@boom-busters/db'
import {
  buildSearchReport,
  cohesionReport,
  DEFAULT_RESEARCH_THRESHOLDS,
  dropFixedParagraphs,
  freePlaces,
  matchTermDeterministic,
  nameMatches,
  normaliseArticleUrl,
  THUMBNAILS_MAX,
  thumbnailInFlight,
  PublishDraftSchema,
  quotaDayStartUtc,
  researchKeywords,
  setBeingPlanned,
  ShotBriefSchema,
  SlotCandidateSchema,
  sourceLabel,
  splitParagraphs,
  stripNarrationMarkup,
  textRunCredits,
  TimelineSchema,
  timelineDurationMs,
  topicDemand,
} from '@boom-busters/schemas'
import type {
  BriefFit,
  CohesionReport,
  DescriptionSource,
  FixedLines,
  ScheduleSlot,
  SearchBrief,
  SearchReport,
  TagScore,
  TermBucket,
  ThumbnailIdea,
  TitleSlot,
  TitleSlotValues,
  TitleSubject,
  WaitingTitle,
} from '@boom-busters/schemas'
import { VIDIQ_CREDIT_COST } from '@boom-busters/providers/vidiq'
import { SHORT_TITLE_OPTION_COUNT } from '@boom-busters/providers/prompts'
import type { DemandNowModel } from './demand-now'
import { z } from 'zod'
import { phraseLookups } from './known-phrase'
import { toLineUpProps } from './line-up-model'
import type { LineUpProp, TitleCandidateProp } from './line-up-model'
import { SEARCH_SOURCE_KEY } from './youtube-analytics'
import { pillarOf } from './pillar'
import { EMPTY_TEXT_PROP, textPropOf } from './publish-text-prop'
import type { PublishTextProp } from './publish-text-prop'
import { nextQuotaDay } from './quota-day'
import { shortSlotsAfter } from './schedule-slots'
import { takenByOtherProjects } from './slot-clash'
import type { ChannelTakenSlot } from './slot-clash'
import { narrationOfShort } from './short-narration'
import { titlesLocked } from './video-text'

/**
 * What the Publish screen (build spec section 11.3) needs in one read: an
 * item per publishable thing (the master, then each Short), its readiness in
 * words, its record's draft metadata and status, the description auto-block
 * ingredients (chapter timestamps from the master timeline, sources from the
 * dossier's usable claims, the hook paragraph), the schedule slots from
 * settings, and where today's upload budget stands.
 */

/** One thumbnail and its title, as the Publish card shows it. Masters only. */
export interface ThumbnailProp {
  id: string
  position: number
  source: 'generated' | 'uploaded'
  state: 'planned' | 'painting' | 'ready' | 'failed'
  idea: ThumbnailIdea | null
  angle: string
  headline: string
  /** The words of the headline set on the accent; empty for none. */
  highlight: string
  textSide: 'left' | 'right'
  depicts: string[]
  warnings: string[]
  error: string | null
  /** The composed picture, presigned; null when storage is not configured or there is none yet. */
  url: string | null
  /** A composed picture is stored, whether or not storage can presign it. */
  hasImage: boolean
  /** The painted picture is stored, so a failed compose can be redone without buying a new one. */
  hasPicture: boolean
  /** The picture before the last change is kept, so the owner can put it back for free. */
  hasPrevious: boolean
  /** The brief the picture is painted from: what it shows, and how it is framed. Empty for an upload. */
  subject: string
  framing: string
  /** Decided on the server: a run may still be working on it (planned or painting, touched recently). */
  inFlight: boolean
  /** The title candidate this thumbnail is paired with, if any. */
  pairedTitleId: string | null
  pairedTitle: string | null
  /** Some variant of the line-up uses this thumbnail. */
  inLineUp: boolean
  /** The record's phase no longer lets this thumbnail change or go. */
  locked: boolean
}

export interface PublishRecordProp {
  id: string
  status: PublishRecordRow['status']
  publishAtIso: string | null
  youtubeVideoId: string | null
  errorMessage: string | null
  /** Decision 538: the link comment on a Short; null until asked for. */
  linkCommentStatus?: PublishRecordRow['linkCommentStatus']
  linkCommentError?: string | null
  title: string | null
  /** Why the last scoring run kept no scores, or kept only some; empty when it did not fail. */
  titleScoreNote: string
  descriptionBody: string | null
  /** The script version the saved opening was written for; null before 303 kept it. */
  bodyScriptVersion: number | null
  /** The saved opening predates the current script (decision 303). */
  bodyStale: boolean
  /** One search gloss per chapter, in order (decision 303). */
  /** Search glosses by chapter id; a chapter the script no longer has is ignored. */
  chapterGlosses: Record<string, string>
  hashtags: string[]
  tags: string[]
  /** The tags that came from the case's search brief, so the screen can mark them. */
  searchTags: string[]
  /** The channel, format and pillar tags in the list, so the screen can mark them. */
  channelTags: string[]
  /** The channel tags left out to keep the list inside YouTube's limit. */
  channelTagsDropped: string[]
  /** VidIQ's reading of each scored tag, keyed by the tag lower-cased (decision 564). */
  tagScores: Record<string, TagScore>
  /** Why the last Score tags run stopped or scored only some; empty when it did not fail. */
  tagScoreNote: string
  thumbs: { key: string; url: string | null }[]
  /** A master's thumbnails, in position order; empty for a Short. */
  thumbnails: ThumbnailProp[]
  /** The title candidates, in the order they were made; a Short's are scored as a Short (decision 564). */
  titles: TitleCandidateProp[]
  /** A master's line-up; null for a Short. */
  lineUp: LineUpProp | null
  /** The film's cast, for who a picture brief the owner writes will show; empty for a Short. */
  thumbnailCast: { name: string; hasPortrait: boolean }[]
  /** The people removed from the cast, whom a brief may not name; empty for a Short. */
  thumbnailDismissed: string[]
  /** The last set run's sentence; empty when it went cleanly. */
  thumbnailSetNote: string
  /** A set was requested and its plan has not landed: a claim younger than `THUMBNAIL_STALE_MS`. */
  planning: boolean
  /** The search phrase, what the fact check refused, and the run that writes the text (decision 579). */
  text: PublishTextProp
  /** The saved description or tags are not on YouTube yet, and this app may update them there. */
  youtubeTextPending: boolean
  /** When a waiting upload starts; null when it waits for nothing, or the moment has passed. */
  uploadWaitsUntilIso: string | null
  testStartedAtIso: string | null
  testEndedAtIso: string | null
}

export interface PublishItemModel {
  targetType: 'master' | 'short'
  targetId: string
  /** The working title: the project's for the master, the card's for a Short. */
  label: string
  /**
   * Which kind of Short this is (decision 225), so its card can tell the
   * teaser from the excerpts. Null for the master.
   */
  shortKind: 'excerpt' | 'teaser' | 'point' | null
  durationMs: number | null
  /** Everything the runner would refuse on, said before the button exists. */
  notReadyReason: string | null
  /**
   * The Studio related-link bookkeeping — null for the master, the chip's
   * state for a Short. Not a gate (decision 226): the link can only be set
   * in Studio AFTER the Short is on YouTube, so the Publish screen reminds
   * on scheduled cards instead of refusing draft ones.
   */
  relatedLinkChecked: boolean | null
  /**
   * What a Short says, on one line, for the tag check that marks the tags it
   * names (decision 564). Null for the master; empty when it cannot be read.
   */
  spokenText: string | null
  /** The most VidIQ credits one press of "Write title, description and tags" can cost. */
  textRunCredits: number
  record: PublishRecordProp | null
  /**
   * Real people shown by generated likeness in the chosen visuals (decision
   * 252). Non-empty means the upload sets YouTube's altered-content label,
   * and the card says so. Shorts inherit the master's list: they are cut
   * from the same visuals.
   */
  syntheticLikenesses: string[]
  /**
   * The part of `syntheticLikenesses` that is invented people (an invented
   * cast member), so the card names them apart from real people. The label
   * stays on for both; only the wording differs.
   */
  inventedPeople: string[]
  /**
   * Where the topic, format and pillar keywords show up across the master's
   * copy. Information only. Null for a Short.
   */
  cohesion: CohesionReport | null
  /**
   * What generating a set for the free places costs on the routed image
   * model. Master only; null for a Short, when no place is free, or when the
   * price could not be read.
   */
  thumbnailSetCostUsd: number | null
  /** What one picture costs, whether or not a place is free; null for a Short or an unread price. */
  pictureCostUsd: number | null
  /** How many pictures a set would make: the places no upload and no pair holds. 0 for a Short. */
  freePictures: number
  /** The video's page in Studio, once it has a video id; null before. */
  studioUrl: string | null
  /**
   * The routed model's label when it takes no style references and the channel
   * has some in use, so the card can say they were left out. Null otherwise.
   */
  styleReferencesLeftOut: string | null
  /**
   * The frozen brief's channel fit with what the panel needs to word it: the
   * case's pillar key and the bible's pillars. Master only; absent when the
   * project froze no fit.
   */
  briefFit?: {
    fit: BriefFit
    casePillarKey: string
    pillars: { key: string; label: string }[]
  } | null
  /**
   * When an unscheduled point Short would take the next Short slot after its
   * long form (design section 8). A suggestion only: the owner's Schedule
   * click still decides. Absent for everything else.
   */
  suggestedPublishAtIso?: string | null
}

/**
 * One `depicts` entry as the cast spells the person, or the entry as written
 * (trimmed) when the cast does not hold them. The label's one spelling rule,
 * shared by the film's likenesses and the line-up thumbnails' (decision 262).
 */
export function canonicalCastName(entry: string, castNames: readonly string[]): string {
  return castNames.find((name) => nameMatches(entry, name)) ?? entry.trim()
}

/**
 * The names in `likenesses` whose cast member is invented. A name the cast
 * does not hold counts as a real person, as it always has.
 */
export function inventedPeopleIn(
  likenesses: readonly string[],
  cast: readonly { name: string; kind: 'real' | 'invented' }[],
): string[] {
  const invented = new Set(cast.filter((member) => member.kind === 'invented').map((m) => m.name))
  return likenesses.filter((name) => invented.has(name))
}

/**
 * The distinct names in `depicts` across still and hero slots whose CHOSEN
 * candidate is a generated one (fal or google), plus the names a copied
 * candidate carries from the still it was reused from (decision 261). An
 * uploaded real photograph of the same person is not synthetic media, so it
 * does not count.
 *
 * An entry that names a cast member is reported as the cast spells them
 * (decision 262): "Emad Mostaque" and "Emad Mostaque, founder and former
 * CEO of Stability AI" are one person on the label, not two. A name the
 * cast does not hold is reported as written.
 */
export function syntheticLikenesses(
  slots: readonly { brief: unknown; candidates: unknown }[],
  castNames: readonly string[] = [],
): string[] {
  const canonical = (entry: string) => canonicalCastName(entry, castNames)
  const names = new Set<string>()
  for (const slot of slots) {
    const candidates = z.array(SlotCandidateSchema).safeParse(slot.candidates)
    const chosen = candidates.success ? candidates.data.find((c) => c.chosen) : undefined
    if (!chosen || (chosen.provider !== 'fal' && chosen.provider !== 'google')) continue
    const brief = ShotBriefSchema.safeParse(slot.brief)
    const own =
      brief.success && (brief.data.type === 'still' || brief.data.type === 'hero')
        ? (brief.data.depicts ?? [])
        : []
    for (const name of [...own, ...(chosen.reusedFrom?.depicts ?? [])]) {
      names.add(canonical(name))
    }
  }
  return [...names]
}

/** The master's numbers, once the analytics cron has seen it live (M8). */
export interface MasterAnalytics {
  videoId: string
  snapshotDateIso: string
  views: number | null
  avgViewDurationSec: number | null
  retentionCurve: { pct: number; ratio: number }[] | null
}

/**
 * The search report card's data: the reports frozen at each checkpoint, the
 * live view built from the latest snapshot, the manual rank checks and the
 * dismissed term keys.
 */
export interface SearchReportsModel {
  /** Frozen reports, by checkpoint ascending. */
  frozen: SearchReport[]
  /**
   * Built on read from the latest snapshot (lifetime numbers, deterministic
   * matching only). Null when the master has no snapshot. Its outcome is
   * `too-early` until a report has frozen, and the card shows no verdict for
   * it either way.
   */
  live: SearchReport | null
  /** Manual VidIQ rank checks, newest first. */
  rankChecks: { keyword: string; position: number | null; checkedAt: string }[]
  /** Dismissed terms as `normaliseTerm(term, language).join(' ')`. */
  dismissed: string[]
  /** The language the terms are normalised in (the frozen brief's, else the bible's). */
  language?: string
  /** When the master went public, for the date a checkpoint becomes due. */
  publishedAt?: string | null
}

export function emptySearchReports(): SearchReportsModel {
  return { frozen: [], live: null, rankChecks: [], dismissed: [] }
}

/**
 * The live view of a video's search numbers: the latest snapshot's lifetime
 * figures, terms placed by words alone (no model call, so whatever the
 * research does not name is `unmatched`), and baselines that fall back to the
 * video's own figures. No outcome is judged: before any report has frozen it
 * is `too-early`.
 */
export function liveSearchReport(input: {
  snapshot: {
    views: number | null
    avgViewDurationSec: number | null
    retentionCurve: { pct: number; ratio: number }[] | null
    searchTerms: { term: string; views: number; minutes: number }[] | null
    subscribersGained: number | null
    likes: number | null
    comments: number | null
    ctrBySource: Record<string, number> | null
  }
  publishedAt: Date
  durationSec: number | null
  brief: SearchBrief | null
  language: string | undefined
  anyFrozen: boolean
  now: Date
}): SearchReport {
  const keywords = input.brief ? researchKeywords(input.brief) : { target: null, researched: [] }
  const terms = (input.snapshot.searchTerms ?? []).map((row) => {
    const hit = matchTermDeterministic(row.term, keywords, input.language)
    return {
      ...row,
      bucket: (hit ? hit.bucket : 'unmatched') as TermBucket,
      ...(hit ? { keyword: hit.keyword } : {}),
    }
  })
  const day = (moment: Date) => moment.toISOString().slice(0, 10)
  const report = buildSearchReport({
    checkpoint: 7,
    range: { start: day(input.publishedAt), end: day(input.now) },
    publishedAt: input.publishedAt.toISOString(),
    durationSec: input.durationSec,
    views: input.snapshot.views ?? 0,
    searchViews: input.snapshot.ctrBySource?.[SEARCH_SOURCE_KEY] ?? 0,
    avgViewDurationSec: input.snapshot.avgViewDurationSec,
    subscribersGained: input.snapshot.subscribersGained,
    likes: input.snapshot.likes,
    comments: input.snapshot.comments,
    retentionCurve: input.snapshot.retentionCurve,
    terms,
    targetKeyword: keywords.target,
    matching: 'none',
    rank: null,
    baselineInputs: {
      holdBand: [],
      holdChannel: [],
      dropBand: [],
      dropChannel: [],
      subsBand: [],
      subsChannel: [],
    },
    thresholds: DEFAULT_RESEARCH_THRESHOLDS,
    now: input.now,
  })
  return input.anyFrozen ? report : { ...report, outcome: 'too-early' }
}

export interface PublishModel {
  items: PublishItemModel[]
  /** For the description's chapter block — from the master timeline. */
  chapters: { id: string; title: string; startMs: number }[]
  /** For the description's source block — the dossier's usable claims, labelled (decision 303). */
  sources: DescriptionSource[]
  /** The script's opening paragraph — the seed for the description body. */
  hook: string
  /** The latest script's version, which a saved opening is measured against (decision 303). */
  scriptVersion: number
  /**
   * The timeline bed's licence/attribution text (decision 207) — published
   * as the description's Music block. Null when there is no bed or the
   * library row carries no text.
   */
  musicAttribution: string | null
  /** The channel's disclaimer, from the bible the project froze; the last block of the description. */
  disclaimer: string
  /** The channel's footer, from the same bible; the screen shows it on the master only. */
  footer: string
  /** What VidIQ charges to score one title, for the Score all estimate. */
  titleScoreCredits: number
  /** What VidIQ charges to score one tag, for the Score tags estimate (decision 564). */
  tagScoreCredits: number
  /** How many titles a Short's Generate writes, each scored. */
  shortTitleCount: number
  slots: ScheduleSlot[]
  /**
   * Future moments other projects on the channel already hold (decision 568):
   * the grid shows them as taken and offers nothing there.
   */
  channelTaken: ChannelTakenSlot[]
  apiAuditPassed: boolean
  dailyUploadBudget: number
  uploadsToday: number
  /** When uploads start again; null while today's limit is not reached. */
  uploadsResumeAtIso: string | null
  /** Master duration, for the retention overlay's chapter positions. */
  masterDurationMs: number | null
  /** Null until the master has a video AND a snapshot. */
  analytics: MasterAnalytics | null
  /** The search report card's data; empty before the master has a video. */
  searchReports: SearchReportsModel
  /** The Demand now card's data; null when the project has no brief. */
  demandNow: DemandNowModel | null
}

export function emptyPublishModel(): PublishModel {
  return {
    items: [],
    chapters: [],
    sources: [],
    hook: '',
    scriptVersion: 0,
    musicAttribution: null,
    disclaimer: '',
    footer: '',
    titleScoreCredits: VIDIQ_CREDIT_COST.scoreTitle,
    tagScoreCredits: VIDIQ_CREDIT_COST.keywordResearch,
    shortTitleCount: SHORT_TITLE_OPTION_COUNT,
    slots: [],
    channelTaken: [],
    apiAuditPassed: false,
    dailyUploadBudget: 0,
    uploadsToday: 0,
    uploadsResumeAtIso: null,
    masterDurationMs: null,
    analytics: null,
    searchReports: emptySearchReports(),
    demandNow: null,
  }
}

/** How many source links the description offers before the composer trims. */
const MAX_SOURCES = 12

/**
 * The description auto-block ingredients, from what is already on file.
 * Shared by the model (for the live preview) and the schedule action (which
 * composes the final text server-side) so the preview can never show a
 * description the action would not write.
 */
export function deriveIngredients(input: {
  master: { narration: { chapterId: string; startMs: number }[] } | null
  scriptChapters: { id: string; title: string; contentMd: string }[]
  claims: { text: string; sourceUrl: string | null; confidence: string; quarantined: boolean }[]
  /** What the article records read, by normalised URL (decision 303). */
  articles?: ReadonlyMap<string, { outlet: string | null; headline: string | null }>
  /** The project's format: its fixed lines are not the hook. */
  format: FixedLines
}): {
  chapters: { id: string; title: string; startMs: number }[]
  sources: DescriptionSource[]
  hook: string
} {
  const chapterStarts = new Map<string, number>()
  for (const segment of input.master?.narration ?? []) {
    const known = chapterStarts.get(segment.chapterId)
    if (known === undefined || segment.startMs < known) {
      chapterStarts.set(segment.chapterId, segment.startMs)
    }
  }
  const chapters = input.scriptChapters
    .filter((chapter) => chapterStarts.has(chapter.id))
    .map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      startMs: chapterStarts.get(chapter.id)!,
    }))
    .sort((a, b) => a.startMs - b.startMs)

  // Each usable source once, in claim order, labelled with the publisher's
  // own words (decision 303): the outlet and the article's headline.
  const urls = new Set<string>()
  for (const claim of input.claims) {
    if (claim.quarantined || claim.confidence === 'unverified') continue
    if (typeof claim.sourceUrl !== 'string' || claim.sourceUrl.length === 0) continue
    urls.add(claim.sourceUrl)
  }
  const sources = [...urls].slice(0, MAX_SOURCES).map((url) => {
    const article = input.articles?.get(normaliseArticleUrl(url) ?? url)
    return {
      url,
      label: sourceLabel({
        url,
        outlet: article?.outlet ?? null,
        headline: article?.headline ?? null,
      }),
    }
  })

  const firstChapter = input.scriptChapters[0]
  const hook = firstChapter
    ? stripNarrationMarkup(
        dropFixedParagraphs(firstChapter.contentMd, input.format)
          .split(/\n{2,}/)
          .map((paragraph) => paragraph.trim())
          .find((paragraph) => paragraph.length > 0 && !paragraph.startsWith('#')) ?? '',
      )
    : ''

  return { chapters, sources, hook }
}

/**
 * Whether a saved opening was written for an earlier script (decision 303).
 * The Stability AI master was scheduled with the September script's opening
 * under a film rebuilt from the October one, and nothing said so. An opening
 * saved before versions were kept counts as stale too, unless it is the
 * current hook word for word.
 */
export function openingIsStale(input: {
  body: string | undefined
  bodyScriptVersion: number | undefined
  hook: string
  scriptVersion: number
}): boolean {
  const body = input.body?.trim() ?? ''
  if (body === '' || body === input.hook.trim()) return false
  return input.bodyScriptVersion === undefined || input.bodyScriptVersion < input.scriptVersion
}

/**
 * The words the first thirty seconds of narration carry, with the markup
 * stripped: the first thirty seconds after the format's fixed lines.
 */
export function spokenIntro(chapterMd: string, wordsPerMinute: number, format: FixedLines): string {
  const count = Math.round((30 * wordsPerMinute) / 60)
  return stripNarrationMarkup(
    dropFixedParagraphs(chapterMd, format)
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph.length > 0 && !paragraph.startsWith('#'))
      .join(' '),
  )
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, count)
    .join(' ')
}

/** What the article records hold for these sources, by normalised URL. */
async function articlesFor(
  db: Database,
  claims: readonly { sourceUrl: string | null }[],
): Promise<Map<string, { outlet: string | null; headline: string | null }>> {
  const urls = [
    ...new Set(
      claims.flatMap((claim) => {
        const url = claim.sourceUrl ? normaliseArticleUrl(claim.sourceUrl) : null
        return url ? [url] : []
      }),
    ),
  ]
  const rows = await getArticleSources(db, urls)
  return new Map(rows.map((row) => [row.url, { outlet: row.outlet, headline: row.headline }]))
}

/** The attribution the timeline's bed carries, or null at every gap. */
async function timelineMusicAttribution(
  db: Database,
  master: { music: { r2Key: string } | null } | null,
): Promise<string | null> {
  if (!master?.music) return null
  const bed = await musicBedByR2Key(db, master.music.r2Key)
  return bed?.attributionText?.trim() || null
}

/** The same ingredients straight from the database — the actions' entry. */
export async function descriptionIngredients(
  db: Database,
  projectId: string,
): Promise<{
  chapters: { id: string; title: string; startMs: number }[]
  sources: DescriptionSource[]
  hook: string
  musicAttribution: string | null
  /** The channel's disclaimer, from the project's frozen bible. */
  disclaimer: string
  /** The channel's footer, from the project's frozen bible; the actions add it to a master's description only. */
  footer: string
  /** The latest script's version, which a saved opening is measured against. */
  scriptVersion: number
  /** The latest timeline's length in seconds; null when there is no timeline. */
  runtimeSec: number | null
}> {
  const [timelineRow, scriptSources, dossier, channel] = await Promise.all([
    latestTimeline(db, projectId),
    latestScriptParagraphSources(db, projectId),
    getDossier(db, projectId),
    channelForProject(db, projectId),
  ])
  const master = timelineRow ? TimelineSchema.parse(timelineRow.json) : null
  const claims = dossier?.claims ?? []
  return {
    ...deriveIngredients({
      master,
      scriptChapters: scriptSources.chapters,
      claims,
      articles: await articlesFor(db, claims),
      format: channel.format,
    }),
    musicAttribution: await timelineMusicAttribution(db, master),
    disclaimer: channel.bible.disclaimer,
    footer: channel.bible.channelFooter,
    scriptVersion: scriptSources.scriptVersion,
    runtimeSec: master ? timelineDurationMs(master) / 1000 : null,
  }
}

/** How long past its moment a waiting upload is still said to be waiting. */
const UPLOAD_WAIT_GRACE_MS = 15 * 60 * 1000

/** A wait that ended long ago was left by a run that died: it is not one. */
function waitStillOn(until: string | undefined, now: Date): string | null {
  return until && Date.parse(until) + UPLOAD_WAIT_GRACE_MS > now.getTime() ? until : null
}

function toRecordProp(
  row: PublishRecordRow,
  thumbs: { key: string; url: string | null }[],
  current: { hook: string; scriptVersion: number },
  thumbnails: ThumbnailProp[] = [],
  people: Pick<PublishRecordProp, 'thumbnailCast' | 'thumbnailDismissed'> = {
    thumbnailCast: [],
    thumbnailDismissed: [],
  },
  lineUpProps: { titles: TitleCandidateProp[]; lineUp: LineUpProp | null } = {
    titles: [],
    lineUp: null,
  },
): PublishRecordProp {
  const draft = PublishDraftSchema.safeParse(row.metadata)
  const error = row.error as { message?: string } | null
  return {
    id: row.id,
    status: row.status,
    publishAtIso: row.publishAt?.toISOString() ?? null,
    youtubeVideoId: row.youtubeVideoId,
    errorMessage: typeof error?.message === 'string' ? error.message : null,
    linkCommentStatus: row.linkCommentStatus,
    linkCommentError: row.linkCommentError,
    title: draft.success ? (draft.data.title ?? null) : null,
    titleScoreNote: draft.success ? draft.data.titleScoreNote : '',
    descriptionBody: draft.success ? (draft.data.descriptionBody ?? null) : null,
    bodyScriptVersion: draft.success ? (draft.data.bodyScriptVersion ?? null) : null,
    bodyStale:
      draft.success &&
      openingIsStale({
        body: draft.data.descriptionBody,
        bodyScriptVersion: draft.data.bodyScriptVersion,
        hook: current.hook,
        scriptVersion: current.scriptVersion,
      }),
    chapterGlosses: draft.success ? draft.data.chapterGlosses : {},
    hashtags: draft.success ? draft.data.hashtags : [],
    tags: draft.success ? draft.data.tags : [],
    searchTags: draft.success ? draft.data.searchTags : [],
    channelTags: draft.success ? draft.data.channelTags : [],
    channelTagsDropped: draft.success ? draft.data.channelTagsDropped : [],
    tagScores: draft.success ? draft.data.tagScores : {},
    tagScoreNote: draft.success ? draft.data.tagScoreNote : '',
    thumbs,
    thumbnails,
    titles: lineUpProps.titles,
    lineUp: lineUpProps.lineUp,
    ...people,
    thumbnailSetNote: draft.success ? draft.data.thumbnailSetNote : '',
    planning: draft.success && setBeingPlanned(draft.data.thumbnailSetRequestedAt, new Date()),
    text: draft.success ? textPropOf(draft.data) : EMPTY_TEXT_PROP,
    youtubeTextPending: draft.success && draft.data.youtubeTextPending,
    uploadWaitsUntilIso: draft.success
      ? waitStillOn(draft.data.uploadWaitsUntil, new Date())
      : null,
    testStartedAtIso: row.testStartedAt?.toISOString() ?? null,
    testEndedAtIso: row.testEndedAt?.toISOString() ?? null,
  }
}

/** The master's thumbnails, title candidates and line-up as props: images presigned, slot misses and in-flight decided here. */
async function thumbnailPropsFor(
  db: Database,
  record: PublishRecordRow,
  options: {
    presign: ((key: string) => Promise<string>) | null
    frame: { slots: readonly TitleSlot[]; values: TitleSlotValues } | null
    subject: TitleSubject
    paragraphs: readonly { text: string; startMs: number }[]
    waiting: readonly WaitingTitle[]
  },
): Promise<{
  thumbnails: ThumbnailProp[]
  titles: TitleCandidateProp[]
  lineUp: LineUpProp
}> {
  const [rows, candidates, variants] = await Promise.all([
    listThumbnails(db, record.id),
    listTitleCandidates(db, record.id),
    listVariants(db, record.id),
  ])
  const urls = new Map<string, string>()
  await Promise.all(
    rows.map(async (row) => {
      if (row.composedKey && options.presign)
        urls.set(row.id, await options.presign(row.composedKey))
    }),
  )
  const { titles, lineUp, thumbnailFacts } = toLineUpProps({
    record,
    candidates,
    thumbnails: rows,
    variants,
    frame: options.frame,
    urls,
    subject: options.subject,
    paragraphs: options.paragraphs,
    waiting: options.waiting,
  })
  const now = new Date()
  const thumbnails = rows.map((row): ThumbnailProp => {
    const facts = thumbnailFacts.get(row.id)
    return {
      id: row.id,
      position: row.position,
      source: row.source,
      state: row.state,
      idea: row.idea,
      angle: row.angle,
      headline: row.headline,
      highlight: row.highlight,
      textSide: row.textSide === 'right' ? 'right' : 'left',
      depicts: row.depicts,
      warnings: row.warnings,
      error: row.error,
      url: urls.get(row.id) ?? null,
      hasImage: row.composedKey !== null,
      hasPicture: row.pictureKey !== null,
      hasPrevious: row.previousPictureKey !== null,
      subject: row.picture?.subject ?? '',
      framing: row.picture?.framing ?? '',
      inFlight: thumbnailInFlight(row, now),
      pairedTitleId: row.pairedTitleId,
      pairedTitle: facts?.pairedTitle ?? null,
      inLineUp: facts?.inLineUp ?? false,
      locked: facts?.locked ?? false,
    }
  })
  return { thumbnails, titles, lineUp }
}

/**
 * What the card needs from the routed image model: the price of the free
 * places and whether the channel's style references go unused on it. Loaded
 * lazily (the thumbnail runner's module is heavy and server-only); a failed
 * read leaves the card without a figure instead of without a screen.
 */
async function thumbnailRouteFacts(
  channelId: string,
  places: number,
): Promise<{ costUsd: number | null; pictureCostUsd: number | null; styleLeftOut: string | null }> {
  try {
    const { thumbnailRouteFacts: read } = await import('./thumbnail-set')
    return await read(channelId, places)
  } catch (error) {
    console.error('[thumbnails] could not read the route', error)
    return { costUsd: null, pictureCostUsd: null, styleLeftOut: null }
  }
}

const studioUrlOf = (record: PublishRecordRow | undefined): string | null =>
  record?.youtubeVideoId ? `https://studio.youtube.com/video/${record.youtubeVideoId}/edit` : null

export async function publishModel(
  db: Database,
  projectId: string,
  options: {
    /** Presigner for thumbnail previews; null when R2 is not configured. */
    presign: ((key: string) => Promise<string>) | null
  },
): Promise<PublishModel> {
  const project = await getProject(db, projectId)
  if (!project) return emptyPublishModel()

  const channel = await channelForProject(db, projectId)
  const settings = channel.settings
  const [shorts, masterRender, timelineRow, scriptSources, dossier, slotRows, cast] =
    await Promise.all([
      listShorts(db, projectId),
      latestRender(db, projectId, 'master'),
      latestTimeline(db, projectId),
      latestScriptParagraphSources(db, projectId),
      getDossier(db, projectId),
      listShotSlots(db, projectId),
      listCastMembers(db, projectId),
    ])

  const [records, channelItems, uploadsToday, demandChecks, demandThresholds] = await Promise.all([
    listPublishRecords(db, { projectId, shortIds: shorts.map((short) => short.id) }),
    scheduledPublishItems(db, channel.channelId),
    countUploadsSince(db, channel.channelId, quotaDayStartUtc(new Date())),
    project.searchBrief ? listDemandChecks(db, projectId) : Promise.resolve([]),
    project.searchBrief
      ? channelResearchThresholds(db, channel.channelId)
      : Promise.resolve(DEFAULT_RESEARCH_THRESHOLDS),
  ])
  const recordFor = (targetType: 'master' | 'short', targetId: string) =>
    records.find((row) => row.targetType === targetType && row.targetId === targetId)

  const master = timelineRow ? TimelineSchema.parse(timelineRow.json) : null
  const { chapters, sources, hook } = deriveIngredients({
    master,
    scriptChapters: scriptSources.chapters,
    claims: dossier?.claims ?? [],
    articles: await articlesFor(db, dossier?.claims ?? []),
    format: channel.format,
  })
  const current = { hook, scriptVersion: scriptSources.scriptVersion }
  // Each chapter's text, for what a Short says (the tag check, decision 564).
  const textOf = new Map(scriptSources.chapters.map((chapter) => [chapter.id, chapter.contentMd]))

  // What a video's titles are ranked by naming, and when each paragraph is heard.
  const people = cast.filter((member) => member.kind === 'real').map((member) => member.name)
  const draftOf = (row: PublishRecordRow | undefined) =>
    PublishDraftSchema.safeParse(row?.metadata ?? {}).data ?? PublishDraftSchema.parse({})
  const subjectOf = (row: PublishRecordRow | undefined): TitleSubject => ({
    phrase: draftOf(row).searchPhrase?.keyword ?? null,
    subject: project.searchBrief?.subject ?? project.caseTitle,
    people,
  })
  const spokenParagraphs = new Map(
    [...textOf].map(([id, contentMd]) => [
      id,
      splitParagraphs(contentMd).map((paragraph) => stripNarrationMarkup(paragraph)),
    ]),
  )
  const voiced = (master?.narration ?? []).flatMap((segment) => {
    const text = spokenParagraphs.get(segment.chapterId)?.[segment.paragraphIndex]
    return text === undefined ? [] : [{ text, startMs: segment.startMs }]
  })
  /** The most a full run can cost: what its phrase needs, and its titles while they may change. */
  const runCredits = (
    type: 'master' | 'short',
    row: PublishRecordRow | undefined,
    shortText?: string,
  ) =>
    textRunCredits({
      type,
      titles: !titlesLocked(type, row),
      lookups: phraseLookups({
        type,
        draft: draftOf(row),
        brief: project.searchBrief,
        filmDraft: type === 'short' ? draftOf(recordFor('master', projectId)) : null,
        shortText,
        people,
        caseTitle: project.caseTitle,
      }),
    })

  // --- Items ---------------------------------------------------------------

  const thumbsFor = async (row: PublishRecordRow | undefined) => {
    if (!row) return []
    return Promise.all(
      row.uploadedThumbKeys.map(async (key) => ({
        key,
        url: options.presign ? await options.presign(key) : null,
      })),
    )
  }

  const masterRecord = recordFor('master', projectId)
  const castNames = cast.map((member) => member.name)
  const likenesses = syntheticLikenesses(slotRows, castNames)
  // The master's card also counts the people its lined-up generated
  // thumbnails show; a Short's upload keeps the film's list alone.
  const masterLikenesses = masterRecord
    ? [
        ...new Set([
          ...likenesses,
          ...(await lineUpDepicts(db, masterRecord.id)).map((name) =>
            canonicalCastName(name, castNames),
          ),
        ]),
      ]
    : likenesses
  const masterDurationMs = master
    ? master.narration.reduce((end, seg) => Math.max(end, seg.startMs + seg.durationMs), 0)
    : null

  // Everything below the fold runs while the items assemble (decision 237):
  // the card renders in one batch instead of one lookup per Short, and the
  // attribution and retention reads stop serialising behind the loop.
  const masterThumbnails = async () => {
    // No record yet: Generate creates it, so the card still prices three places.
    if (!masterRecord) {
      return {
        thumbnails: [],
        titles: [],
        lineUp: null,
        dismissed: [],
        free: THUMBNAILS_MAX,
        ...(await thumbnailRouteFacts(channel.channelId, THUMBNAILS_MAX)),
      }
    }
    // The format's title frame, for the slots each title candidate lacks.
    const { titleFrameFor } = await import('./publish-grounding')
    const [frame, dismissed] = await Promise.all([
      titleFrameFor(projectId, project, channel),
      // Whom a picture brief the owner writes may not name.
      listDismissedCastNames(db, projectId),
    ])
    const { thumbnails, titles, lineUp } = await thumbnailPropsFor(db, masterRecord, {
      presign: options.presign,
      frame: frame ? { slots: frame.slots, values: frame.values } : null,
      subject: subjectOf(masterRecord),
      paragraphs: voiced,
      waiting: draftOf(masterRecord).waitingTitles,
    })
    // The places free: uploads and the thumbnails a variant uses are held.
    const free = freePlaces(thumbnails, lineUp?.variants ?? [])
    const facts = await thumbnailRouteFacts(channel.channelId, free)
    return { thumbnails, titles, lineUp, dismissed, free, ...facts }
  }

  const [rendersById, musicAttribution, snapshot, firstSnapshotDate, masterThumbs, masterSet] =
    await Promise.all([
      getRendersByIds(
        db,
        shorts.flatMap((short) => (short.renderId ? [short.renderId] : [])),
      ),
      timelineMusicAttribution(db, master),
      // The retention overlay (M8): only once the master has a YouTube video
      // and the analytics cron has snapshotted it — absent, not empty, before.
      masterRecord?.youtubeVideoId
        ? latestSnapshotForVideo(db, masterRecord.youtubeVideoId)
        : Promise.resolve(undefined),
      masterRecord?.youtubeVideoId
        ? firstSnapshotDateForVideo(db, masterRecord.youtubeVideoId)
        : Promise.resolve(null),
      masterRecord ? thumbsFor(masterRecord) : Promise.resolve([]),
      masterThumbnails(),
    ])

  // The master's copy against the topic, the format and the pillar, from the
  // frozen bible. The opening is the saved body alone (the description starts
  // with it): an unwritten one is not credited with the generated hook.
  const masterCohesion = (): CohesionReport => {
    const draft = masterRecord ? toRecordProp(masterRecord, [], current) : null
    const brief = project.searchBrief
    const target = brief?.targetKeyword?.keyword
    const pillar = pillarOf(channel.bible, project.caseCategory)
    return cohesionReport({
      title: draft?.title ?? '',
      description: draft?.descriptionBody?.trim() ? draft.descriptionBody : '',
      tags: draft?.tags ?? [],
      hashtags: draft?.hashtags ?? [],
      spokenIntro: spokenIntro(
        scriptSources.chapters[0]?.contentMd ?? '',
        channel.format.wordsPerMinute,
        channel.format,
      ),
      topic: [target, brief?.subject ?? project.caseTitle].filter(
        (text): text is string => typeof text === 'string' && text.trim() !== '',
      ),
      formatKeywords: channel.format.keywords,
      pillar: pillar ? { label: pillar.label, keywords: pillar.keywords } : null,
      channelHashtag: channel.bible.channelHashtag,
    })
  }

  // A Short has no line-up; its title candidates carry their scores (decision 564).
  const shortRecordProp = async (row: PublishRecordRow) => {
    const [thumbs, candidates] = await Promise.all([
      thumbsFor(row),
      listTitleCandidates(db, row.id),
    ])
    const { titles } = toLineUpProps({
      record: row,
      candidates,
      thumbnails: [],
      variants: [],
      frame: null,
      urls: new Map(),
      subject: subjectOf(row),
    })
    return toRecordProp(row, thumbs, current, [], undefined, { titles, lineUp: null })
  }

  const items: PublishItemModel[] = [
    {
      targetType: 'master',
      targetId: projectId,
      label: project.title,
      shortKind: null,
      durationMs: masterDurationMs,
      notReadyReason:
        masterRender?.status === 'done' && masterRender.outputS3Key
          ? null
          : 'There is no finished master render yet.',
      relatedLinkChecked: null,
      spokenText: null,
      textRunCredits: runCredits('master', masterRecord),
      record: masterRecord
        ? toRecordProp(
            masterRecord,
            masterThumbs,
            current,
            masterSet.thumbnails,
            {
              thumbnailCast: cast.map((member) => ({
                name: member.name,
                hasPortrait: member.photos.length > 0,
              })),
              thumbnailDismissed: masterSet.dismissed,
            },
            { titles: masterSet.titles, lineUp: masterSet.lineUp },
          )
        : null,
      syntheticLikenesses: masterLikenesses,
      inventedPeople: inventedPeopleIn(masterLikenesses, cast),
      cohesion: masterCohesion(),
      thumbnailSetCostUsd: masterSet.costUsd,
      pictureCostUsd: masterSet.pictureCostUsd,
      freePictures: masterSet.free,
      studioUrl: studioUrlOf(masterRecord),
      styleReferencesLeftOut: masterSet.styleLeftOut,
      briefFit: project.searchBrief?.fit
        ? {
            fit: project.searchBrief.fit,
            casePillarKey: project.caseCategory,
            pillars: channel.bible.caseCategories.map(({ key, label }) => ({ key, label })),
          }
        : null,
    },
  ]

  for (const short of shorts) {
    const render = short.renderId ? rendersById.get(short.renderId) : undefined
    const record = recordFor('short', short.id)
    // The related-link chip is deliberately NOT a readiness condition
    // (decision 226): the link is a property set on the Short inside Studio,
    // which only exists once the Short is uploaded — gating the upload on it
    // was a deadlock. Scheduled cards carry the reminder instead.
    const notReadyReason =
      render?.status === 'done' && render.outputS3Key
        ? null
        : 'This Short has no finished render yet.'
    const spokenText = stripNarrationMarkup(narrationOfShort(short, textOf) ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    items.push({
      targetType: 'short',
      targetId: short.id,
      label: short.title,
      shortKind: short.kind,
      durationMs: null,
      notReadyReason,
      relatedLinkChecked: short.relatedLinkChecked,
      spokenText,
      textRunCredits: runCredits('short', record, spokenText),
      record: record ? await shortRecordProp(record) : null,
      syntheticLikenesses: likenesses,
      inventedPeople: inventedPeopleIn(likenesses, cast),
      cohesion: null,
      thumbnailSetCostUsd: null,
      pictureCostUsd: null,
      freePictures: 0,
      studioUrl: studioUrlOf(record),
      styleReferencesLeftOut: null,
    })
  }

  const channelTaken = takenByOtherProjects(channelItems, projectId, new Date())

  // Unscheduled point Shorts take the Short slots after the long form, in
  // their talking-point order, skipping moments another item already holds,
  // in this project or any other on the channel (decision 568). A long form
  // that is already live starts the search from now.
  if (masterRecord?.publishAt) {
    const order = new Map(
      ((await approvedTalkingPointSet(db, projectId))?.points ?? []).map((point) => [
        point.id,
        point.order,
      ]),
    )
    const waiting = items
      .filter((item) => item.shortKind === 'point' && !item.record?.publishAtIso)
      .map((item, position) => ({
        item,
        position,
        order:
          order.get(shorts.find((short) => short.id === item.targetId)?.pointId ?? '') ?? Infinity,
      }))
      .sort((a, b) => a.order - b.order || a.position - b.position)
    const from = new Date(Math.max(masterRecord.publishAt.getTime(), Date.now()))
    // Only moments after `from` can push a suggestion along, so only they
    // widen the search.
    const held = new Set(
      [
        ...records
          .filter((row) => row.publishAt && row.status !== 'failed')
          .map((row) => row.publishAt!.getTime()),
        ...channelTaken.map((taken) => new Date(taken.iso).getTime()),
      ].filter((at) => at > from.getTime()),
    )
    const free = shortSlotsAfter(
      from,
      settings.publish.defaultScheduleSlots,
      waiting.length + held.size,
    ).filter((at) => !held.has(at.getTime()))
    waiting.forEach(({ item }, index) => {
      const at = free[index]
      if (at) item.suggestedPublishAtIso = at.toISOString()
    })
  }

  const analytics: MasterAnalytics | null =
    masterRecord?.youtubeVideoId && snapshot
      ? {
          videoId: masterRecord.youtubeVideoId,
          snapshotDateIso: snapshot.date.toISOString(),
          views: snapshot.views,
          avgViewDurationSec: snapshot.avgViewDurationSec,
          retentionCurve: snapshot.retentionCurve,
        }
      : null

  const searchReports = await searchReportsModel(db, {
    channelId: channel.channelId,
    brief: project.searchBrief,
    bibleLanguage: channel.bible.language,
    videoId: masterRecord?.youtubeVideoId ?? null,
    publishedAt: livePublishedAt(masterRecord ?? null, firstSnapshotDate),
    snapshot,
    durationSec: masterDurationMs !== null ? masterDurationMs / 1000 : null,
  })

  return {
    items,
    chapters,
    sources,
    hook,
    scriptVersion: scriptSources.scriptVersion,
    musicAttribution,
    disclaimer: channel.bible.disclaimer,
    footer: channel.bible.channelFooter,
    titleScoreCredits: VIDIQ_CREDIT_COST.scoreTitle,
    tagScoreCredits: VIDIQ_CREDIT_COST.keywordResearch,
    shortTitleCount: SHORT_TITLE_OPTION_COUNT,
    slots: settings.publish.defaultScheduleSlots,
    channelTaken,
    apiAuditPassed: settings.publish.apiAuditPassed,
    dailyUploadBudget: settings.publish.dailyUploadBudget,
    uploadsToday,
    uploadsResumeAtIso:
      uploadsToday >= settings.publish.dailyUploadBudget
        ? nextQuotaDay(new Date()).toISOString()
        : null,
    masterDurationMs,
    analytics,
    searchReports,
    demandNow: demandNowModel(
      project.searchBrief,
      demandChecks,
      demandThresholds,
      masterRecord !== undefined &&
        masterRecord.status !== 'draft' &&
        masterRecord.status !== 'failed',
    ),
  }
}

/** The Demand now card's data from the frozen brief; null when there is no brief. */
function demandNowModel(
  brief: SearchBrief | null,
  checks: DemandNowModel['checks'],
  thresholds: DemandNowModel['thresholds'],
  published: boolean,
): DemandNowModel | null {
  if (!brief) return null
  const key = brief.targetKeyword?.keyword.trim().toLowerCase()
  const total = topicDemand(brief)
  const own = brief.targetKeyword?.estimatedMonthlySearch ?? null
  return {
    target: brief.targetKeyword?.keyword ?? null,
    then: {
      researchedAt: brief.measuredAt,
      keyword: brief.targetKeyword,
      field:
        key === undefined
          ? null
          : ((brief.fieldChecks ?? []).find((f) => f.keyword.trim().toLowerCase() === key) ?? null),
    },
    topic:
      total.searches !== null && total.searches !== own
        ? { searches: total.searches, terms: total.terms }
        : null,
    published,
    checks,
    thresholds,
  }
}

/**
 * When the master went public for the live view: the scheduled time, else the day of its first
 * analytics snapshot (it starts the day the daily run first sees the video live and never moves),
 * else the record's last update, which drifts with every edit and is the last resort.
 */
export function livePublishedAt(
  record: { publishAt: Date | null; updatedAt: Date } | null,
  firstSnapshot: Date | null,
): Date | null {
  if (!record) return null
  return record.publishAt ?? firstSnapshot ?? record.updatedAt
}

async function searchReportsModel(
  db: Database,
  input: {
    channelId: string
    brief: SearchBrief | null
    bibleLanguage: string
    videoId: string | null
    publishedAt: Date | null
    snapshot: Awaited<ReturnType<typeof latestSnapshotForVideo>>
    durationSec: number | null
  },
): Promise<SearchReportsModel> {
  if (!input.videoId) return emptySearchReports()
  const language = input.brief?.language || input.bibleLanguage || undefined
  const [rows, checks, dismissed] = await Promise.all([
    searchReportsForVideo(db, input.videoId),
    rankChecksForVideo(db, input.videoId),
    dismissedTermKeys(db, input.channelId),
  ])
  const frozen: SearchReport[] = []
  for (const row of rows) {
    if (row.state === 'frozen' && row.report) frozen.push(row.report)
  }
  // YouTube's own publish time, as the first frozen report read it, wins over the record's.
  const frozenPublished = frozen[0] ? new Date(frozen[0].publishedAt) : null
  const publishedAt =
    frozenPublished && !Number.isNaN(frozenPublished.getTime())
      ? frozenPublished
      : input.publishedAt
  const live =
    input.snapshot && publishedAt
      ? liveSearchReport({
          snapshot: input.snapshot,
          publishedAt,
          durationSec: input.durationSec,
          brief: input.brief,
          language,
          anyFrozen: frozen.length > 0,
          now: new Date(),
        })
      : null
  return {
    frozen,
    live,
    rankChecks: checks.map((check) => ({
      keyword: check.keyword,
      position: check.position,
      checkedAt: check.checkedAt.toISOString(),
    })),
    dismissed: [...dismissed],
    ...(language ? { language } : {}),
    publishedAt: publishedAt?.toISOString() ?? null,
  }
}
