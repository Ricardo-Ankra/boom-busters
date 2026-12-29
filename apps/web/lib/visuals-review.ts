import {
  buildSocialPayload,
  needsExcerptIn,
  SOCIAL_FRAMES,
  socialDisplayText,
  socialSlotIssues,
  suggestExcerpt,
} from '@boom-busters/compositions/social'
import {
  channelForProject,
  getArticleSources,
  getAsset,
  getClaims,
  getWorkspace,
  getProject,
  getSocialPosts,
  latestScriptParagraphSources,
  listCastMembers,
  listLogos,
  listProjectOpenStillBatches,
  listProjectSets,
  listShotSlots,
  listVoiceTakes,
  logoById,
  scriptableClaims,
  slotNeedsResolution,
} from '@boom-busters/db'
import type { Database } from '@boom-busters/db'
import { bannedWordsFor, GEMINI_BATCH_PRICE_FACTOR } from '@boom-busters/providers'
import {
  ArticleMetadataSchema,
  articleSourceLabel,
  CANDIDATES_SHOWN,
  claimHasSourcePage,
  codeLogoLibrary,
  craftFindings,
  DirectorsBookSchema,
  filmIsDocumentary,
  findingContext,
  JOB_STALE_MS,
  normaliseArticleUrl,
  latestTakes,
  nameMatches,
  bookPredatesInventedCast,
  CastMemberSchema,
  castWarnings,
  claimCarriesPost,
  imageLookOf,
  excerptPlacement,
  normalisePostUrl,
  parsePostUrl,
  referencePhotos,
  occupantWarnings,
  paintedPersonBrief,
  parseOccupants,
  referenceWarnings,
  resolveBrandKit,
  repairSummary,
  ShotBriefSchema,
  SlotCandidateSchema,
  openingPaceOf,
  SlotJobSchema,
  SlotRefusalSchema,
  SlotDraftStateSchema,
  StillRouteSchema,
  uploadLacksRights,
  visualsApprovalBlockedReason,
  visualsCoverage,
  VisualsJobSchema,
  withheldPeople,
} from '@boom-busters/schemas'
import type {
  ArticleMetadata,
  BrandKitTokens,
  CastMember,
  DirectorsBook,
  Medium,
  ProjectSet,
  RepairSummary,
  ShotBrief,
  ShotSlotStatus,
  SlotCandidate,
  SlotJob,
  SlotRefusal,
  SlotDraftState,
  SocialBrief,
  SocialPayload,
  SocialPostRecord,
  StillBrief,
  StillRoute,
  VisualsCoverage,
  VisualsJobOp,
} from '@boom-busters/schemas'
import { anchoredTimes, timedParagraphs } from '@/inngest/lib/shot-list'
import { bodyPaceWarnings, narrationGaps, timingFindings } from '@/inngest/lib/timing-findings'
import { portraitBrief } from './cast-portraits'
import { boardFilmNotes } from './film-checks'
import { stillCatalogue, stillModelOptions } from './model-catalogue'
import type { StillModelOption } from './model-catalogue'
import { presignGet, storageConfigured } from './storage'
import { sceneOf } from './still-prompt'
import type { StillKind } from './still-prompt'
import {
  routeForBrief,
  stillBriefPriceUsd,
  stillPromptFor,
  stillStyleNote,
  stillsEstimateUsd,
} from './visual-assets'
import {
  reuseView,
  repeatedShotWarnings,
  sharedShotWarnings,
  timecode,
  type ReusableRow,
  type ReuseSource,
} from './visuals-reuse'
import { runningReplan } from './replan-running'
import { paintableIn } from './withheld'
import { isFetching } from './visuals-fetching'
import {
  backToPlanOffered,
  backToPlanRefusal,
  reopenOffered,
  reopenRefusal,
} from './visuals-reopen'

/**
 * What the visual board shows, and what the visuals gate refuses on — one
 * model behind both, same rule as `lib/voice-review.ts` and for the same
 * reason: a disabled button and a server-side refusal that disagree are worse
 * than either alone.
 *
 * Briefs and candidates come out of jsonb through their schemas rather than
 * by cast. A brief that no longer parses renders as an ERROR CARD, never as a
 * chart — that is the spec's chart rule generalised: broken data must look
 * broken.
 */

/**
 * One call a still or hero brief makes on a reference library, and whether it
 * lands (decisions 253 and 264).
 *
 * The board rendered none of this before: a still's `depicts` appeared only
 * inside the policy-refusal block and its `set` appeared nowhere at all, so
 * a film generated entirely without its photographs looked exactly like one
 * generated with them. Since `generateStillCandidates` never even reads the
 * cast or sets tables unless these fields are filled, a brief that omits
 * them is the difference between a likeness and a stranger, and it was
 * invisible.
 *
 * `resolved` is the same rule the generator applies, not a looser one: a
 * name the library has never seen and a name it holds without a photograph
 * both condition nothing, so both read as unresolved here.
 */
export interface SlotReference {
  kind: 'person' | 'set'
  /** The name exactly as the brief wrote it, role suffix and all. */
  name: string
  /** Whether a stored photograph or plate actually backs it. */
  resolved: boolean
}

/** A background job on one slot, as the board shows it (decision 286). */
export interface SlotJobView {
  kind: SlotJob['kind']
  startedAt: string
}

/** A plan-level job, as the board shows it (decision 286). */
export interface VisualsJobView {
  op: VisualsJobOp
  startedAt: string
  /**
   * A re-plan or Fix the run mirror still holds alive (decision 530): it
   * locks the plan however old its stamp, since a re-plan's graphics land
   * long after the board's staleness window.
   */
  running?: boolean
  /** A redraft that starts the cast and the sets over (decision 550). */
  fresh?: boolean
}

/** A stored slot stamp, or null; one that fails its schema is no job. */
export function slotJobView(raw: unknown): SlotJobView | null {
  const parsed = SlotJobSchema.safeParse(raw)
  return parsed.success ? { kind: parsed.data.kind, startedAt: parsed.data.startedAt } : null
}

export function visualsJobView(raw: unknown): VisualsJobView | null {
  const parsed = VisualsJobSchema.safeParse(raw)
  if (!parsed.success) return null
  const { op, startedAt, fresh } = parsed.data
  return { op, startedAt, ...(fresh ? { fresh: true } : {}) }
}

// In a module of its own so an Inngest function can read it without this
// file's imports (the stretch-replanner's check-phase step).
export { isFetching }

/**
 * A graphic or chart the designer has not yet answered for (decision 510): no
 * code, no `designIssue` and (a graphic) no pre-289 `scene` on a brief that
 * parses.
 */
export function awaitsDesign(slot: { type: string; brief: ShotBrief | null }): boolean {
  const { brief } = slot
  if (!brief || (slot.type !== 'graphic' && slot.type !== 'chart')) return false
  if (brief.type === 'graphic' && brief.scene !== undefined) return false
  if (brief.type !== 'graphic' && brief.type !== 'chart') return false
  return brief.code === undefined && brief.designIssue === undefined
}

/**
 * Whether the page should keep polling for this board (decision 286). A job
 * sent from a plan screen with no run parked on it has no live run until
 * Inngest starts it, and none after it ends, so the run mirror alone never
 * wakes the page and the card would go on saying the job is running. Judged
 * on the server's clock; it decides polling, never locking.
 */
export function jobsNeedPolling(model: {
  renderedAt: string
  job: VisualsJobView | null
  fetching: boolean
  chapters: readonly { slots: readonly { job: SlotJobView | null }[] }[]
}): boolean {
  const now = Date.parse(model.renderedAt)
  const live = (startedAt: string) => now - Date.parse(startedAt) < JOB_STALE_MS
  if (model.fetching) return true
  if (model.job && (model.job.running || live(model.job.startedAt))) return true
  return model.chapters.some((chapter) =>
    chapter.slots.some((slot) => slot.job !== null && live(slot.job.startedAt)),
  )
}

export interface SlotView {
  id: string
  type: string
  status: ShotSlotStatus
  chapterIndex: number
  chapterTitle: string
  startMs: number
  durationMs: number
  /** `null` when the stored brief failed its schema — see `briefError`. */
  brief: ShotBrief | null
  briefError: string | undefined
  /** A still's scene: its prompt with the lines code adds taken out (decision 287). */
  scene: string | null
  /** The full prompt the still would be sent with now, for the card's disclosure. */
  promptSent: string | null
  /**
   * Said under the prompt when the routed model has no style slot, so the
   * channel's style picture is left out. Null when it travels or there is none.
   */
  styleNote: string | null
  /**
   * What one Regenerate of this still will spend, in USD: its own route, its
   * own references, priced by the function the Fetch estimate uses (decision
   * 324). Null on every slot that is not a still.
   */
  stillEstimateUsd: number | null
  /** Top candidates, scored order, chosen first among equals. */
  candidates: SlotCandidate[]
  /** How many more were fetched than the strip shows. */
  extraCandidates: number
  /** It shows an upload whose footage nobody has named yet (decision 582); approval waits. */
  rightsMissing: boolean
  /**
   * Whether the next fetch pass owes this slot work (staged-visuals design):
   * unresolved, or resolved for an older brief than the one it carries now.
   */
  needsFetch: boolean
  /**
   * A model-assisted re-type in flight (`drafting`) or declined (`refused`,
   * with the model's reason). Null when nothing is pending — which is always,
   * for mechanical conversions: those finish inside the button press.
   */
  retype: SlotDraftState | null
  /** An image model declined this slot's prompt (decision 252). */
  refusal: SlotRefusal | null
  /**
   * The real person a held shot could show as a cast member (decision 589):
   * whether their portrait is painted already, and what the press costs. Null
   * when nothing is held, and on a real-cast film.
   */
  paintable: { name: string; hasPortrait: boolean; estimateUsd: number } | null
  /** A background job running on this slot (decision 286), or null. */
  job: SlotJobView | null
  /**
   * The cited article, for headline slots (decision 257). Null on every other
   * type, and on a headline slot whose claim no longer has a readable source.
   * Carries its own failure reason, so the card can ask for the four fields
   * rather than showing an error.
   */
  article: ArticleMetadata | null
  /** The slot whose shot this one shows (decision 261), or null when it has its own. */
  reuse: ReuseSource | null
  /**
   * The model the owner chose for this slot (decision 264), overriding the
   * derived route below. Null means nothing is stored and generation falls
   * back to `derivedRoute`.
   */
  route: StillRoute | null
  /**
   * What the routing rule picks for this slot (decision 264): a still or
   * hero brief's own route, computed from the cast, the sets and the
   * settings' model routing; every other slot type gets
   * `settings.modelRouting.stills`, so the field is always present even
   * where the board renders no select for it.
   */
  derivedRoute: StillRoute
  /**
   * Presigned GET per graphic logo asset id, board-wide (decision 268, Plan
   * B), the same shared shape as `photoUrls`: empty when storage is not
   * configured, or when nothing on the board cites a mark yet.
   */
  logoUrls: Record<string, string>
  /**
   * The marks a design written as code may draw (decision 295; ruling 5: the
   * whole library), by asset id: the entity title its source keys a mark by
   * (`props.logos['Acme']`) and the size the render's payload carries.
   * Board-wide and shared like `logoUrls`, which holds their signed URLs;
   * empty when storage is not configured or no design on the board is code.
   */
  logoMarks: Record<string, LogoMark>
  /** What this brief calls on from the reference libraries, and what lands. */
  references: SlotReference[]
  /**
   * The post a social slot shows and everything the board needs to judge
   * and correct it (decision 284). Null on every other type.
   */
  social: SocialSlotView | null
}

/** A library mark as a design in code names it (decision 295). */
export interface LogoMark {
  title: string
  width: number
  height: number
}

/**
 * Every library mark a design written as code may draw (decision 295; ruling
 * 5): the whole library, keyed by asset id, with the entity title the code
 * keys it by and its size, because nothing in a source says which titles it
 * reads and the dry run handed it every one. The rule is `codeLogoLibrary`'s,
 * shared with the dry run and the assembly: a mark with no title or no size
 * is left out, and the first mark stored under a title wins, in `listLogos`
 * order.
 */
export function codeLogoMarks(
  logos: readonly {
    id: string
    title: string | null
    width: number | null
    height: number | null
  }[],
): Record<string, LogoMark> {
  const marks: Record<string, LogoMark> = {}
  for (const [title, logo] of codeLogoLibrary(logos)) {
    marks[logo.id] = { title, width: logo.width, height: logo.height }
  }
  return marks
}

/**
 * A social slot as the board shows it (decision 284, spec section 9).
 *
 * Judged by `socialSlotIssues` in every frame the card is drawn in
 * (`SOCIAL_FRAMES`: the master and the Short) with the settings' brand,
 * exactly as resolution judges it, so the board never calls a card ready that
 * resolution would leave a placeholder, or the other way round.
 */
export interface SocialSlotView {
  /** The stored record for the brief's address, or null when none has been read yet. */
  post: SocialPostRecord | null
  /**
   * Where the card's picture comes from, in the order of spec 8.4: the
   * owner's upload, else the photo of the cast member whose X handle is the
   * post's, else initials. `url` is the presigned preview (null without
   * storage). `castName` names the linked cast member when there is one, even
   * a member with no photo yet, whose card still draws initials.
   */
  avatar: {
    source: 'upload' | 'cast' | 'initials'
    url: string | null
    castName: string | null
    /** The linked cast member's id, for the board's Unlink button; null when none is linked. */
    castId: string | null
  }
  /** The attached image's presigned preview, or null when none is attached (or no storage). */
  mediaUrl: string | null
  /** Why the card cannot show yet, in the board's words; empty when it can. */
  issues: string[]
  /** Pre-filled when the post is too long and no excerpt is chosen. */
  suggestedExcerpt: string | null
  /** For the preview: null while `issues` is non-empty. */
  payload: SocialPayload | null
}

/** A claim a slot may be re-typed to show as a post card (decision 284). */
export interface PostClaimOption {
  id: string
  /** The account and the claim's own text, so two posts can be told apart in a list. */
  label: string
}

export interface ChapterSlots {
  chapterIndex: number
  chapterTitle: string
  slots: SlotView[]
}

/**
 * A claim the owner may quote on a headline card (decisions 257 and 298):
 * any un-quarantined claim. One whose source is a readable page (a news
 * article, a paper, a report) is quoted as it stands; one with no address
 * yet is offered too, and the owner pastes the page it comes from. The
 * planner's own rule is narrower (`claimCarriesArticle`, news only).
 *
 * The board's format picker lists these, because choosing WHICH source is the
 * only decision a re-type to headline carries — every string on the card comes
 * from the page itself, so there is nothing for a model to draft, and
 * nothing to spend a call on.
 */
export interface ArticleClaimOption {
  id: string
  /** The claim's own text, so the owner can see which fact the card backs. */
  text: string
  /** The outlet where one has been read, else the address, elided to fit. */
  label: string
  /** The dossier's source type, so a paper or a court filing reads as one. */
  sourceType: string
  /** Whether the claim's source is a page the card can read as it stands. */
  hasAddress: boolean
}

/** One paragraph of narration, for the scrubber: where it sits and what plays it. */
export interface NarrationSegment {
  takeId: string | null
  startMs: number
  durationMs: number
}

export interface TimingNoteView {
  /** The shots the note is about. */
  slotIds: string[]
  /** The shots "Re-plan this stretch" selects. */
  stretch: string[]
  message: string
  /** `${message} (ch N · m:ss)`, as the craft notes are listed. */
  listed: string
}

export interface StillBatchLine {
  stills: number
  batches: number
  back: number
  sentAt: string
  heldUsd: number
  finishNowUsd: number
  /** At least one open row is `sent`: the only rows Finish now can act on. */
  finishable: boolean
  halfPrice: boolean
}

export interface VisualsReviewModel {
  chapters: ChapterSlots[]
  coverage: VisualsCoverage
  /**
   * Why Approve is refused, or `undefined` when it can proceed. Placeholders
   * deliberately do NOT appear here — they gate through the button's own
   * wording ("Approve with N placeholders"), which the action verifies by
   * count. This field is the unresolved-slots blocker only.
   */
  blockedReason: string | undefined
  /** Drives the approve button's explicit wording. */
  placeholders: number
  segments: NarrationSegment[]
  totalMs: number
  /**
   * Which visuals checkpoint the project sits at (staged-visuals design):
   * `plan` shows editable briefs and the Fetch button, `board` shows the
   * candidate strips, null means the stage has not run.
   */
  phase: 'plan' | 'board' | null
  /** A plan-level job in flight (decision 286), or null. */
  job: VisualsJobView | null
  /** Fetch visuals is under way (decision 286): see `isFetching`. */
  fetching: boolean
  /**
   * The server's clock when this model was built (ISO). The board measures a
   * stamp's age from it, not from the browser's clock (decision 286).
   */
  renderedAt: string
  /** How many slots the next fetch pass will actually touch. */
  toFetch: number
  /**
   * Graphics and charts with neither a design nor a reason for having none
   * (decision 510): while the planning run is still designing them onto the
   * saved plan, the plan card says so instead of "Fetching visuals".
   */
  toDesign: number
  /** The paid subset of `toFetch` — generated stills. */
  stillsToFetch: number
  /** What "Fetch visuals" will spend, in USD. Stills are the whole bill. */
  fetchEstimateUsd: number
  /**
   * The Gemini still batches a Fetch visuals run is waiting on, null when no
   * row is open. `stills` and `batches` count every open row; `back` counts
   * the rows Google has settled; `sentAt` is when the first went out (ISO).
   * `heldUsd` is the batch-price reservations the open rows still hold.
   * `finishNowUsd` is the full, unbatched price of the stills in the rows not
   * yet settled; only `sent` rows count, the ones Finish now redraws. `halfPrice` is whether the
   * batch factor is a half, which decides how the banner words the price.
   */
  stillBatches: StillBatchLine | null
  /** The Director's Book (decision 252), null before the visuals stage drafts one. */
  direction: DirectorsBook | null
  /**
   * The per-slot craft notes, one per finding, in screen order (decision
   * 277): every one is something the Fix button acts on, by the same rule.
   */
  warnings: string[]
  /** The same craft notes by slot id, so each card can say its own. */
  slotNotes: Record<string, string[]>
  /**
   * Timing notes (the stretch re-plan design, 3.1): shots on screen too briefly
   * or quoting one sentence twice. Their own list, in screen order: never in
   * `warnings`, `slotNotes` or `repair`, because Fix does not act on them.
   */
  timingNotes: TimingNoteView[]
  /**
   * Whether shots may be selected for a stretch re-plan (the stretch re-plan
   * design, 3.3): the project sits at the visuals stage with a phase open. The
   * phase alone outlives the stage (it stays `board` after the visuals gate is
   * approved), so the board reads this, as the action does.
   */
  stretchOpen: boolean
  /**
   * Back to visuals (decision 322): `offered` once the approved board has
   * been moved on from, published included; `blocked` is why it cannot be
   * pressed now (a later run is live), else null.
   */
  reopen: { offered: boolean; blocked: string | null }
  /**
   * Back to plan (decision 534): `offered` on any board, open or moved on
   * from; `blocked` is why it cannot be pressed now (a run is live), else null.
   */
  backToPlan: { offered: boolean; blocked: string | null }
  /**
   * The narration was re-sped after this shot list was planned, so its
   * timings are stale: the board refuses Fetch and approval until a re-plan
   * clears the flag (`projects.voiceRespedAt`).
   */
  respedSincePlan: boolean
  /**
   * A run is live on this project, which is when the header offers Stop. The
   * re-sped notice names Stop only then.
   */
  liveRun: boolean
  /**
   * Notes no rewrite of a brief can clear (decision 277): a cast member the
   * book forgot, references nothing names, shots shared between slots. They
   * sit apart from the craft notes so the Fix button is never expected to
   * clear them.
   */
  decisions: string[]
  /**
   * What the Fix button would do (decision 271): the slots with an auto or
   * manual finding, how many of them are stock slots the fix makes into
   * generated stills, and how many chapters that spends a call on.
   */
  repair: RepairSummary
  /**
   * The articles a slot may be re-typed to quote (decision 257). Empty means
   * this project's dossier has no news claim, and the picker says so rather
   * than offering a button that can only fail.
   */
  articleClaims: ArticleClaimOption[]
  /**
   * The claims a slot may be re-typed to show as a post card (decision 284):
   * those whose source is an X post address. Empty means none, and the
   * picker says so.
   */
  postClaims: PostClaimOption[]
  /**
   * Every claim a pasted post may support (decision 284, amended 2026-09-30):
   * the post's address lives on the brief, so the claim is only the audit
   * trail and its own citation is never rewritten to point at the post.
   */
  supportClaims: PostClaimOption[]
  /** The per-slot Image model choices (decisions 264, 287). */
  stillModelOptions: StillModelOption[]
  /** The project's frozen medium: a painted film offers no stock footage. */
  medium: Medium
}

/**
 * The shape for pages with no business paying visuals queries (decision 186):
 * the project page loads this instead of querying when neither the viewed
 * stage nor the project's own stage is `visuals`.
 */
export function emptyVisualsModel(): VisualsReviewModel {
  return {
    chapters: [],
    coverage: { slots: 0, resolved: 0, placeholder: 0, unresolved: 0 },
    blockedReason: undefined,
    placeholders: 0,
    segments: [],
    totalMs: 0,
    phase: null,
    job: null,
    fetching: false,
    renderedAt: new Date().toISOString(),
    toFetch: 0,
    toDesign: 0,
    stillsToFetch: 0,
    fetchEstimateUsd: 0,
    stillBatches: null,
    direction: null,
    warnings: [],
    slotNotes: {},
    timingNotes: [],
    stretchOpen: false,
    reopen: { offered: false, blocked: null },
    backToPlan: { offered: false, blocked: null },
    respedSincePlan: false,
    liveRun: false,
    decisions: [],
    repair: { slots: 0, becomeStills: 0, chapters: 0 },
    articleClaims: [],
    postClaims: [],
    supportClaims: [],
    stillModelOptions: [],
    medium: 'photograph',
  }
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000

function parseCandidates(raw: unknown): SlotCandidate[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    const parsed = SlotCandidateSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

/**
 * The stored article record behind each cited claim, by claim id.
 *
 * Read-only and read-through nothing: a board render must never open a socket
 * to a publisher, so a claim with no stored record simply has none, and the
 * card asks for the fields. Normalisation happens here rather than in SQL
 * because the URL the dossier stored and the URL the store is keyed by are the
 * same address written two ways.
 */
async function articlesForClaims(
  db: Database,
  claimIds: readonly string[],
): Promise<Map<string, ArticleMetadata>> {
  const found = new Map<string, ArticleMetadata>()
  if (claimIds.length === 0) return found

  const claims = await getClaims(db, [...new Set(claimIds)])
  const urlByClaim = new Map<string, string>()
  for (const claim of claims) {
    const url = claim.sourceUrl === null ? null : normaliseArticleUrl(claim.sourceUrl)
    if (url !== null) urlByClaim.set(claim.id, url)
  }

  const rows = await getArticleSources(db, [...new Set(urlByClaim.values())])
  const byUrl = new Map(rows.map((row) => [row.url, row]))
  for (const [claimId, url] of urlByClaim) {
    const row = byUrl.get(url)
    if (!row) continue
    const parsed = ArticleMetadataSchema.safeParse({
      url: row.url,
      outlet: row.outlet,
      headline: row.headline,
      author: row.author,
      publishedAt: row.publishedAt,
      description: row.description,
      provenance: row.provenance,
      status: row.status,
      failureReason: row.failureReason,
    })
    if (parsed.success) found.set(claimId, parsed.data)
  }
  return found
}

/**
 * The claims the format picker may offer as a headline's article.
 *
 * Read-only for the same reason `articlesForClaims` is: this runs on a page
 * load. A claim with no stored record yet is still offered — the article is
 * read when the slot resolves, so the label falls back to the address, which
 * is enough to tell two sources apart in a list.
 */
async function articleClaimOptions(
  db: Database,
  claims: readonly ScriptableClaim[],
): Promise<ArticleClaimOption[]> {
  if (claims.length === 0) return []

  // A claim sourced to an X post has a card of its own (decision 284); it is
  // never a headline.
  const offered = claims.filter((claim) => !claimCarriesPost(claim))
  const urlByClaim = new Map<string, string>()
  for (const claim of offered) {
    if (!claimHasSourcePage(claim)) continue
    const url = normaliseArticleUrl(claim.sourceUrl ?? '')
    if (url !== null) urlByClaim.set(claim.id, url)
  }

  const rows = await getArticleSources(db, [...new Set(urlByClaim.values())])
  const outletByUrl = new Map(rows.flatMap((row) => (row.outlet ? [[row.url, row.outlet]] : [])))

  const options = offered.map((claim): ArticleClaimOption => {
    const url = urlByClaim.get(claim.id)
    return url === undefined
      ? {
          id: claim.id,
          text: claim.text,
          label: 'no address yet',
          sourceType: claim.sourceType,
          hasAddress: false,
        }
      : {
          id: claim.id,
          text: claim.text,
          label: outletByUrl.get(url) ?? articleSourceLabel(url),
          sourceType: claim.sourceType,
          hasAddress: true,
        }
  })
  // The ones ready to quote first; the ones that need an address after.
  return [...options.filter((o) => o.hasAddress), ...options.filter((o) => !o.hasAddress)]
}

type ScriptableClaim = Awaited<ReturnType<typeof scriptableClaims>>[number]

/**
 * The claims the format picker may offer as a post card's post (decision
 * 284): `claimCarriesPost`, the planner's own gate. Pure over claims already
 * loaded; nothing here reads X, so the label is the account from the address
 * (when it carries one) and the claim's own words.
 */
function postClaimOptions(claims: readonly ScriptableClaim[]): PostClaimOption[] {
  return claims.flatMap((claim) => {
    if (!claimCarriesPost(claim)) return []
    const handle = parsePostUrl(claim.sourceUrl as string)?.handle ?? null
    return [{ id: claim.id, label: `${handle ? `@${handle}` : 'A post on X'}: ${claim.text}` }]
  })
}

/** How much of a claim's text a select option can carry and stay readable. */
const SUPPORT_LABEL_MAX = 110

/**
 * Every claim a pasted post may be filed under, labelled with the claim's own
 * words: the owner is choosing what the post is evidence for, not a source.
 */
function supportClaimOptions(claims: readonly ScriptableClaim[]): PostClaimOption[] {
  return claims.map((claim) => ({
    id: claim.id,
    label:
      claim.text.length > SUPPORT_LABEL_MAX
        ? `${claim.text.slice(0, SUPPORT_LABEL_MAX - 1).trimEnd()}…`
        : claim.text,
  }))
}

/**
 * What the board shows for one social slot (decision 284), from rows already
 * loaded: the stored post, the project's cast, the uploaded images by asset
 * id (to their storage keys) and the presigned previews by storage key.
 *
 * The avatar follows spec 8.4 and the assembly's own order: an upload whose
 * asset still exists, else the photo of the cast member whose `xHandle` is
 * the post's handle (compared lower case, never by name), else initials.
 *
 * The excerpt suggestion's fit test is the layout rule itself, not the full
 * issue list: `needsExcerptIn` over the candidate as the card prints it, with
 * its ellipses, in the same frames readiness uses. The highlight only steers where the suggestion is anchored;
 * it does not veto a candidate, so a stale highlight cannot leave the owner
 * with no suggestion at all.
 */
export function socialSlotView(input: {
  brief: SocialBrief
  post: SocialPostRecord | null
  cast: readonly CastMember[]
  /** Uploaded image asset id to its storage key, for the assets that still exist. */
  images: ReadonlyMap<string, string>
  /** Presigned preview by storage key; empty without storage. */
  urls: ReadonlyMap<string, string>
  brand: BrandKitTokens
}): SocialSlotView {
  const { brief, post, brand } = input
  // Every frame the card is drawn in, as resolution judges it (ruling 2).
  const frames = SOCIAL_FRAMES
  const refFor = (r2Key: string | undefined) => {
    if (r2Key === undefined) return undefined
    const url = input.urls.get(r2Key)
    return url === undefined ? undefined : { r2Key, url }
  }

  const uploadKey =
    brief.avatarAssetId !== undefined ? input.images.get(brief.avatarAssetId) : undefined
  const handle = post?.handle?.toLowerCase() ?? null
  const linked =
    handle === null
      ? undefined
      : input.cast.find((member) => member.xHandle?.toLowerCase() === handle)
  const castPhoto = linked ? referencePhotos(linked, 1)[0] : undefined

  const avatarRef =
    uploadKey !== undefined ? refFor(uploadKey) : castPhoto ? refFor(castPhoto.r2Key) : undefined
  const avatar: SocialSlotView['avatar'] =
    uploadKey !== undefined
      ? { source: 'upload', url: avatarRef?.url ?? null, castName: null, castId: null }
      : linked && castPhoto
        ? { source: 'cast', url: avatarRef?.url ?? null, castName: linked.name, castId: linked.id }
        : {
            source: 'initials',
            url: null,
            castName: linked?.name ?? null,
            castId: linked?.id ?? null,
          }

  const mediaKey =
    brief.mediaAssetId !== undefined ? input.images.get(brief.mediaAssetId) : undefined
  const hasMedia = mediaKey !== undefined
  const mediaRef = refFor(mediaKey)

  const issues = socialSlotIssues({
    post,
    ...(brief.excerpt !== undefined ? { excerpt: brief.excerpt } : {}),
    ...(brief.emphasis !== undefined ? { emphasis: brief.emphasis } : {}),
    hasMedia,
    frames,
    brand,
  })

  const text = post?.text ?? null
  const suggestedExcerpt =
    text !== null && brief.excerpt === undefined && needsExcerptIn(text, hasMedia, brand, frames)
      ? suggestExcerpt(text, brief.emphasis, (candidate) => {
          const cuts = excerptPlacement(text, candidate)
          return (
            cuts !== null &&
            !needsExcerptIn(
              socialDisplayText(candidate, cuts.cutBefore, cuts.cutAfter),
              hasMedia,
              brand,
              frames,
            )
          )
        })
      : null

  const payload =
    post !== null && issues.length === 0
      ? buildSocialPayload({
          post,
          ...(brief.excerpt !== undefined ? { excerpt: brief.excerpt } : {}),
          ...(brief.emphasis !== undefined ? { emphasis: brief.emphasis } : {}),
          ...(avatarRef ? { avatar: avatarRef } : {}),
          ...(mediaRef ? { media: mediaRef } : {}),
          claimId: brief.sourceClaimId,
          frames,
          brand,
        })
      : null

  return {
    post,
    avatar,
    mediaUrl: mediaRef?.url ?? null,
    issues,
    suggestedExcerpt,
    payload,
  }
}

/**
 * What one brief calls on from the reference libraries, and what lands.
 *
 * The resolution rule is deliberately the generator's own (`depictedFrom`
 * and `setFrom` in `lib/visual-assets.ts`), not a looser one: a name the
 * library never held and a name it holds with no photograph both condition
 * nothing, so the card must not show either as a hit. The join is
 * `nameMatches`, so a planner that wrote "Markus Braun, chief executive"
 * still reads as naming Markus Braun — the same allowance decision 262 put
 * in the generator, which an exact-string check here would quietly undo.
 */
function slotReferences(
  brief: ShotBrief,
  cast: readonly CastMember[],
  sets: readonly ProjectSet[],
): SlotReference[] {
  // Graphics are deliberately absent. A graphic's logos are already on its
  // own card, as an upload button per unmatched mark, and that button judges
  // "matched" more strictly than an `assetId` can: the library row an id
  // names may have been deleted since, so the board keys off whether the
  // preview can actually draw the mark. A chip resolved on the id alone would
  // sit beside that button contradicting it.
  if (brief.type !== 'still' && brief.type !== 'hero') return []

  const people: SlotReference[] = (brief.depicts ?? [])
    .filter((entry) => entry.trim().length > 0)
    .map((entry) => ({
      kind: 'person' as const,
      name: entry,
      resolved: cast.some((member) => nameMatches(entry, member.name) && member.photos.length > 0),
    }))

  const named = brief.set?.trim()
  const set: SlotReference[] = named
    ? [
        {
          kind: 'set' as const,
          name: named,
          resolved: sets.some(
            (candidate) => nameMatches(named, candidate.name) && candidate.plates.length > 0,
          ),
        },
      ]
    : []

  return [...people, ...set]
}

/** Back to visuals as the board sees it (decision 322); the action re-checks. */
function reopenView(
  project: { stage: string; stageStatus: string } | undefined,
  options: { phase?: 'plan' | 'board' | null; liveRun?: boolean },
): VisualsReviewModel['reopen'] {
  if (!project) return { offered: false, blocked: null }
  const state = {
    stage: project.stage,
    stageStatus: project.stageStatus,
    visualsPhase: options.phase ?? null,
  }
  if (!reopenOffered(state)) return { offered: false, blocked: null }
  return { offered: true, blocked: reopenRefusal(state, options.liveRun ?? false) }
}

function backToPlanView(
  project: { stage: string; stageStatus: string } | undefined,
  options: { phase?: 'plan' | 'board' | null; liveRun?: boolean },
): VisualsReviewModel['backToPlan'] {
  if (!project) return { offered: false, blocked: null }
  const state = {
    stage: project.stage,
    stageStatus: project.stageStatus,
    visualsPhase: options.phase ?? null,
  }
  if (!backToPlanOffered(state)) return { offered: false, blocked: null }
  return { offered: true, blocked: backToPlanRefusal(state, options.liveRun ?? false) }
}

/**
 * The sets that hold occupants, with whether each has its occupied view. A set
 * with none can never owe one, so a flagged shot in it raises no warning.
 */
export function occupantSetViews(
  sets: readonly Pick<ProjectSet, 'name' | 'occupants' | 'occupiedPlate'>[],
): { name: string; occupiedView: boolean }[] {
  return sets
    .filter((set) => parseOccupants(set.occupants).length > 0)
    .map((set) => ({ name: set.name, occupiedView: set.occupiedPlate !== null }))
}

export async function visualsReviewModel(
  db: Database,
  projectId: string,
  /**
   * `liveRun` is the run mirror's answer (the page already has it). Left out,
   * nothing reads as fetching: a missing answer can unlock the board but
   * never lock it (decision 286).
   */
  options: { phase?: 'plan' | 'board' | null; liveRun?: boolean } = {},
): Promise<VisualsReviewModel> {
  const [rows, sources, takes, project, claims] = await Promise.all([
    listShotSlots(db, projectId),
    latestScriptParagraphSources(db, projectId),
    listVoiceTakes(db, projectId),
    getProject(db, projectId),
    scriptableClaims(db, projectId),
  ])
  const articleClaims = await articleClaimOptions(db, claims)
  const postClaims = postClaimOptions(claims)
  const supportClaims = supportClaimOptions(claims)
  const job = visualsJobView(project?.visualsJob)
  const replanning = job ? (await runningReplan(db, project)) !== null : false

  /**
   * The scrubber's clock is the same clock the runner stamped the slots with:
   * `timedParagraphs` over the same chapters and takes. Recomputed here rather
   * than stored, so an edited script shows its drift instead of hiding it.
   */
  const { format: paceFormat } = await channelForProject(db, projectId)
  const paragraphs = timedParagraphs({
    chapters: sources.chapters,
    takes,
    wordsPerMinute: paceFormat.wordsPerMinute,
  })

  /**
   * And the slots are put on the words they cover, the same way and with the
   * same function the compiler uses (decision 255, amended). Recomputed for
   * the same reason: a project planned before the rule, or re-voiced since,
   * carries the planner's guessed seconds in its rows, and a card that seeks
   * to a different moment than the render cuts to is a card that lies.
   */
  const briefs = rows.map((row) => ShotBriefSchema.safeParse(row.brief))

  /**
   * The cited articles, read in one query (decision 257). Read-only here: the
   * board is a screen, and a page load must never open a socket to a
   * publisher. Resolution and the Re-fetch button are what fetch.
   */
  const claimIds = briefs.flatMap((brief) =>
    brief.success && brief.data.type === 'headline' ? [brief.data.sourceClaimId] : [],
  )
  const articlesByClaim = await articlesForClaims(db, claimIds)

  const times = anchoredTimes(
    rows.map((row, at) => {
      const brief = briefs[at]
      return {
        startMs: row.startMs,
        durationMs: row.durationMs,
        coversText: brief?.success === true ? brief.data.coversText : null,
      }
    }),
    paragraphs,
  )

  // The rows as the reuse helpers read them (decision 261): anchored times,
  // parsed candidates, the link column.
  const reusable: ReusableRow[] = rows.map((row, at) => ({
    id: row.id,
    chapterIndex: row.chapterIndex,
    startMs: times[at]!.startMs,
    status: row.status,
    reuseOfSlotId: row.reuseOfSlotId,
    candidates: parseCandidates(row.candidates),
  }))

  /**
   * The three loads every slot's route needs (decision 264): the cast and
   * sets a still or hero brief may depict, and the settings that hold the
   * fallback routing. One read of each for the whole board, not one per
   * slot. `castWarnings` below reuses this same cast rather than loading it
   * again.
   */
  const [cast, sets, { settings, channelId, bible }] = await Promise.all([
    listCastMembers(db, projectId),
    listProjectSets(db, projectId),
    channelForProject(db, projectId),
  ])
  // Every slot's stored route too, so a slot on a model the lists have
  // since dropped shows and prices as itself (decision 288 follow-up).
  const catalogue = await stillCatalogue(
    { routing: settings.modelRouting, prices: (await getWorkspace(db)).settings.modelPrices },
    rows.map((row) => {
      const stored = StillRouteSchema.nullable().safeParse(row.route)
      return stored.success ? stored.data : null
    }),
  )

  /**
   * Every graphic logo's presigned URL, board-wide, the same shared-object
   * shape `page.tsx` builds `photoUrls` in (decision 268, Plan B): read here
   * rather than there, because only this function has already parsed every
   * brief to find which asset ids a scene cites. Mock storage (no R2) leaves
   * this empty, same as `photoUrls`, so a matched mark falls back to the
   * preview's "upload" box rather than a broken `<image>`.
   *
   * A design written as code (decision 295) names its marks by title in its
   * source, not by asset id, and is handed the whole library (ruling 5): when
   * the board holds one, every library mark is signed too, and
   * `graphicLogoMarks` gives the board each one's title and size, so the
   * player and the still key and size them as the render does.
   */
  const graphicLogoUrls: Record<string, string> = {}
  const graphicLogoMarks: Record<string, LogoMark> = {}
  if (storageConfigured()) {
    const assetIds = new Set(
      briefs.flatMap((parsed) =>
        parsed.success && parsed.data.type === 'graphic'
          ? (parsed.data.scene?.elements ?? []).flatMap((element) =>
              element.kind === 'logo' && element.assetId !== undefined ? [element.assetId] : [],
            )
          : [],
      ),
    )
    for (const assetId of assetIds) {
      const logo = await logoById(db, assetId)
      if (logo) graphicLogoUrls[assetId] = await presignGet(logo.r2Key)
    }

    const anyCode = briefs.some(
      (parsed) =>
        parsed.success &&
        (parsed.data.type === 'graphic' || parsed.data.type === 'chart') &&
        parsed.data.code !== undefined,
    )
    if (anyCode) {
      const library = await listLogos(db, channelId)
      Object.assign(graphicLogoMarks, codeLogoMarks(library))
      for (const logo of library) {
        if (graphicLogoMarks[logo.id] && graphicLogoUrls[logo.id] === undefined) {
          graphicLogoUrls[logo.id] = await presignGet(logo.r2Key)
        }
      }
    }
  }

  /**
   * Everything a social slot's card needs (decision 284), read once for the
   * whole board: the stored posts by address, the uploaded images by asset
   * id, and presigned previews of those and of the linked cast photos.
   * Read-only, like the articles above: a page load never opens a socket to
   * X. Reading is resolution's and Read again's job.
   */
  const socialBriefs = briefs.flatMap((parsed) =>
    parsed.success && parsed.data.type === 'social' ? [parsed.data] : [],
  )
  const postUrlOf = (brief: SocialBrief) => normalisePostUrl(brief.postUrl) ?? brief.postUrl
  const socialPosts = new Map<string, SocialPostRecord>()
  const socialImages = new Map<string, string>()
  const socialUrls = new Map<string, string>()
  if (socialBriefs.length > 0) {
    for (const post of await getSocialPosts(db, [...new Set(socialBriefs.map(postUrlOf))])) {
      socialPosts.set(post.url, post)
    }
    const assetIds = new Set(
      socialBriefs.flatMap((brief) =>
        [brief.avatarAssetId, brief.mediaAssetId].filter((id): id is string => id !== undefined),
      ),
    )
    for (const assetId of assetIds) {
      const asset = await getAsset(db, assetId)
      if (asset) socialImages.set(assetId, asset.r2Key)
    }
    if (storageConfigured()) {
      const keys = new Set(socialImages.values())
      for (const member of cast) {
        const photo = member.xHandle ? referencePhotos(member, 1)[0] : undefined
        if (photo) keys.add(photo.r2Key)
      }
      for (const key of keys) socialUrls.set(key, await presignGet(key))
    }
  }
  const socialBrand = resolveBrandKit(settings)

  /**
   * "Paint as a cast member" on a held shot (decision 589): who it is and what
   * the press costs. The portrait where there is none, and on the board the
   * still too, priced with that portrait as its reference.
   */
  const heldBook = DirectorsBookSchema.safeParse(project?.direction)
  const paintableView = (
    refusal: unknown,
    brief: ShotBrief | null,
    route: StillRoute | null,
  ): SlotView['paintable'] => {
    const held = SlotRefusalSchema.safeParse(refusal)
    if (!held.success || !held.data.withheld || brief?.type !== 'still' || !heldBook.success) {
      return null
    }
    const person = paintableIn(brief, heldBook.data, bible.castMode, cast)
    if (person === null) return null
    const price = (of: StillBrief, shown: CastMember, stored: StillRoute | null, kind: StillKind) =>
      stillBriefPriceUsd(of, [shown], sets, settings.modelRouting, stored, catalogue, kind, {
        imageLook: imageLookOf(bible),
      })
    const painted = CastMemberSchema.parse({
      id: person.name,
      projectId,
      name: person.name,
      role: 'a real person',
      identityString: '',
      guardrail: '',
      photos: [
        {
          r2Key: 'portrait',
          contentHash: 'portrait',
          mimeType: 'image/png',
          width: 1,
          height: 1,
          view: 'front',
          origin: 'generated',
        },
      ],
    })
    const portrait = person.hasPortrait
      ? 0
      : price(portraitBrief(painted, 'front'), painted, null, 'portrait')
    const still =
      project?.visualsPhase === 'board'
        ? price(
            paintedPersonBrief(brief, painted, {
              withheld: withheldPeople(heldBook.data, [person.name]),
              painted: bible.medium === 'painting',
            }),
            painted,
            route,
            'still',
          )
        : 0
    return { ...person, estimateUsd: portrait + still }
  }

  const slots: SlotView[] = rows.map((row, at) => {
    const parsed = briefs[at]!
    const candidates = parseCandidates(row.candidates)
    // Chosen first, then by score — the strip reads left to right as "what
    // will be used, then the alternatives, best first".
    const ordered = [...candidates].sort(
      (a, b) =>
        Number(b.chosen ?? false) - Number(a.chosen ?? false) || (b.score ?? -1) - (a.score ?? -1),
    )

    // Hoisted so `route` and `promptSent` (decision 287) read the same
    // stored route: a model the provider has retired is no longer an option
    // the select can show, so the slot falls back to the derived route,
    // which is what it will actually generate — and price and preview — on
    // (decision 264).
    const storedRoute = ((): StillRoute | null => {
      const stored = StillRouteSchema.nullable().safeParse(row.route)
      if (!stored.success || stored.data === null) return null
      // Offered by the live lists too (decision 288), not only the hand-written ones.
      const offered = catalogue[stored.data.provider].models.some(
        (model) => model.id === stored.data!.model,
      )
      return offered ? stored.data : null
    })()

    return {
      id: row.id,
      type: row.type,
      status: row.status,
      chapterIndex: row.chapterIndex,
      chapterTitle: row.chapterTitle,
      startMs: times[at]!.startMs,
      durationMs: times[at]!.durationMs,
      brief: parsed.success ? parsed.data : null,
      briefError: parsed.success
        ? undefined
        : 'This brief no longer matches its schema and cannot be rendered or re-fetched as is.',
      scene: parsed.success && parsed.data.type === 'still' ? sceneOf(parsed.data.prompt) : null,
      promptSent:
        parsed.success && parsed.data.type === 'still'
          ? stillPromptFor(
              parsed.data,
              cast,
              sets,
              settings.modelRouting,
              storedRoute,
              catalogue,
              imageLookOf(bible),
            )
          : null,
      styleNote:
        parsed.success && parsed.data.type === 'still'
          ? stillStyleNote(
              parsed.data,
              cast,
              sets,
              settings.modelRouting,
              storedRoute,
              catalogue,
              imageLookOf(bible),
            )
          : null,
      stillEstimateUsd:
        parsed.success && parsed.data.type === 'still'
          ? stillBriefPriceUsd(
              parsed.data,
              cast,
              sets,
              settings.modelRouting,
              storedRoute,
              catalogue,
              'still',
              { imageLook: imageLookOf(bible) },
            )
          : null,
      candidates: ordered.slice(0, CANDIDATES_SHOWN),
      extraCandidates: Math.max(0, ordered.length - CANDIDATES_SHOWN),
      rightsMissing: uploadLacksRights(candidates),
      needsFetch: slotNeedsResolution(row),
      article:
        parsed.success && parsed.data.type === 'headline'
          ? (articlesByClaim.get(parsed.data.sourceClaimId) ?? null)
          : null,
      retype: ((): SlotDraftState | null => {
        const state = SlotDraftStateSchema.safeParse(row.retype)
        return state.success ? state.data : null
      })(),
      refusal: ((): SlotRefusal | null => {
        const state = SlotRefusalSchema.safeParse(row.refusal)
        return state.success ? state.data : null
      })(),
      paintable: paintableView(row.refusal, parsed.success ? parsed.data : null, storedRoute),
      job: slotJobView(row.pendingJob),
      reuse: reuseView(reusable[at]!, reusable),
      route: storedRoute,
      // `routeForBrief` already falls back to `settings.modelRouting.stills`
      // for every type but still and hero, so a brief that failed to parse
      // gets the same fallback rather than a special case here.
      derivedRoute: parsed.success
        ? routeForBrief(parsed.data, cast, sets, settings.modelRouting)
        : settings.modelRouting.stills,
      logoUrls: graphicLogoUrls,
      logoMarks: graphicLogoMarks,
      references: parsed.success ? slotReferences(parsed.data, cast, sets) : [],
      social:
        parsed.success && parsed.data.type === 'social'
          ? socialSlotView({
              brief: parsed.data,
              post: socialPosts.get(postUrlOf(parsed.data)) ?? null,
              cast,
              images: socialImages,
              urls: socialUrls,
              brand: socialBrand,
            })
          : null,
    }
  })

  const chapters: ChapterSlots[] = []
  for (const slot of slots) {
    const group = chapters.find((chapter) => chapter.chapterIndex === slot.chapterIndex)
    if (group) group.slots.push(slot)
    else
      chapters.push({
        chapterIndex: slot.chapterIndex,
        chapterTitle: slot.chapterTitle,
        slots: [slot],
      })
  }

  const current = latestTakes(takes)
  const takeByParagraph = new Map(
    current.map((take) => [`${take.chapterId}:${take.paragraphIndex}`, take]),
  )

  const segments: NarrationSegment[] = paragraphs.map((paragraph) => {
    const take = takeByParagraph.get(`${paragraph.chapterId}:${paragraph.index}`)
    return {
      takeId: take && take.r2Key !== null ? take.id : null,
      startMs: paragraph.startMs,
      durationMs: paragraph.durationMs,
    }
  })

  const coverage = visualsCoverage(slots)

  const toFetch = slots.filter((slot) => slot.needsFetch)
  const stillsToFetch = toFetch.filter((slot) => slot.type === 'still').length
  /**
   * Priced brief by brief, not slot count times a flat rate. Every brief is
   * written by the time this checkpoint is on screen, so which route each
   * still takes — and therefore what it costs — is known (decision 253,
   * amended). Quoting the dearer route for all of them made the number
   * useless the moment the two routes differed.
   *
   * Priced from the rows, not from `slots` (decision 264): a route stored on
   * a slot lives on the database row (`route`, jsonb), not on `SlotView`, and
   * pricing a re-routed slot at its derived route would quote a number the
   * fetch will not spend. Brief and route are zipped together before either
   * array is built, so they stay aligned index for index.
   */
  const toFetchEntries = rows
    .map((row, at) => ({ row, brief: briefs[at]! }))
    .filter(({ row }) => slotNeedsResolution(row))
    .flatMap(({ row, brief }) => {
      if (!brief.success) return []
      const route = StillRouteSchema.nullable().safeParse(row.route)
      return [{ brief: brief.data, route: route.success ? route.data : null }]
    })
  const fetchEstimateUsd = await stillsEstimateUsd(
    toFetchEntries.map((entry) => entry.brief),
    projectId,
    toFetchEntries.map((entry) => entry.route),
    'still',
    { batched: true },
  )

  // Rows still open (neither collected nor abandoned). Done, expired, failed,
  // cancelled and finish-now are "back": Google has settled them.
  const openBatches = await listProjectOpenStillBatches(db, projectId)
  const SETTLED_BATCH = ['done', 'expired', 'failed', 'cancelled', 'finish-now']
  const unsettled = openBatches.filter((row) => !SETTLED_BATCH.includes(row.state))
  const slotById = new Map(rows.map((row, at) => [row.id, { row, brief: briefs[at]! }]))
  let finishNowUsd = 0
  const sentRows = openBatches.filter((row) => row.state === 'sent')
  for (const row of sentRows) {
    for (const item of row.items) {
      const held = slotById.get(item.slotId)
      if (!held?.brief.success || held.brief.data.type !== 'still') continue
      finishNowUsd += stillBriefPriceUsd(
        held.brief.data,
        cast,
        sets,
        settings.modelRouting,
        item.route,
        catalogue,
      )
    }
  }
  // Shown only while a fetch is under way: after a Stop or a crash nothing is drawing, and
  // an open row would read as work in progress (and offer a Finish now no run waits for).
  const fetching = isFetching(options.phase ?? null, project, options.liveRun ?? false)
  const stillBatches: StillBatchLine | null =
    openBatches.length === 0 || !fetching
      ? null
      : {
          stills: openBatches.reduce((total, row) => total + row.items.length, 0),
          batches: openBatches.length,
          back: openBatches.length - unsettled.length,
          sentAt: (
            openBatches.map((row) => row.sentAt ?? row.createdAt).sort((a, b) => +a - +b)[0] as Date
          ).toISOString(),
          heldUsd: round4(
            openBatches.reduce(
              (total, row) => total + (row.ledgerId === null ? 0 : Number(row.reservedUsd)),
              0,
            ),
          ),
          finishNowUsd: round4(finishNowUsd),
          finishable: sentRows.length > 0,
          halfPrice: GEMINI_BATCH_PRICE_FACTOR === 0.5,
        }

  const direction = ((): DirectorsBook | null => {
    const parsed = DirectorsBookSchema.safeParse(project?.direction)
    return parsed.success ? parsed.data : null
  })()

  // One craft check over the whole film (decision 271), the same one the Fix
  // button runs, so the count on the button is the set of slots it rewrites.
  // A reuse-linked slot is marked so it carries no finding: its picture is
  // another slot's.
  const findingSlots = slots.flatMap((slot) =>
    slot.brief
      ? [
          {
            brief: slot.brief,
            chapter: `chapter ${slot.chapterIndex + 1}`,
            linked: slot.reuse !== null,
          },
        ]
      : [],
  )
  const findings = craftFindings(
    findingSlots,
    findingContext({
      direction,
      cast: cast.map((member) => ({ name: member.name, photographed: member.photos.length > 0 })),
      sets,
      bannedWords: bannedWordsFor(bible.medium),
      painted: bible.medium === 'painting',
      castMode: bible.castMode,
    }),
  )
  // `slotIndex` counts the briefed slots from zero, which no card shows, so
  // "(slot 0)" could not be found on screen. Each note is said where the
  // card says it (chapter and timecode) and handed to that card as well.
  const briefed = slots.filter((slot) => slot.brief !== null)
  const slotNotes: Record<string, string[]> = {}
  const warnings = findings.map((finding) => {
    const slot = briefed[finding.slotIndex]
    if (!slot) return finding.message
    ;(slotNotes[slot.id] ??= []).push(finding.message)
    return `${finding.message} (ch ${slot.chapterIndex + 1} · ${timecode(slot.startMs)})`
  })

  // Timing notes (the stretch re-plan design, 3.1), from the same anchored
  // times the cards seek to. A list of their own: Fix does not act on them.
  const timingNotes = timingFindings(
    rows.map((row, at) => ({
      chapterId: row.chapterId,
      type: row.type,
      startMs: times[at]!.startMs,
      durationMs: times[at]!.durationMs,
      coversText: briefs[at]?.success === true ? briefs[at].data.coversText : null,
    })),
    paragraphs,
    paceFormat.shotHold,
    openingPaceOf(paceFormat),
  ).map((finding): TimingNoteView => {
    const first = finding.slotIndexes[0]!
    return {
      slotIds: finding.slotIndexes.map((at) => rows[at]!.id),
      stretch: finding.stretch.map((at) => rows[at]!.id),
      message: finding.message,
      listed: `${finding.message} (ch ${rows[first]!.chapterIndex + 1} · ${timecode(times[first]!.startMs)})`,
    }
  })

  // Narration no shot covers (2026-12-17), on the card after the gap and
  // selecting it: Re-plan this stretch reaches back over the gap. A chapter
  // with no shots at all has no card, so it is a decision instead.
  const gaps = narrationGaps(
    rows.map((row, at) => ({ chapterId: row.chapterId, ...times[at]! })),
    paragraphs,
  )
  const chapterNumbers = new Map(sources.chapters.map((chapter, index) => [chapter.id, index + 1]))
  const emptyChapters: string[] = []
  for (const gap of gaps) {
    const anchor = gap.after ?? gap.before
    if (anchor === null) {
      emptyChapters.push(
        `Chapter ${chapterNumbers.get(gap.chapterId) ?? '?'} has no shots; press Re-plan shot list.`,
      )
      continue
    }
    timingNotes.push({
      slotIds: [rows[anchor]!.id],
      stretch: [rows[anchor]!.id],
      message: gap.message,
      listed: `${gap.message} (ch ${rows[anchor]!.chapterIndex + 1} · ${timecode(gap.startMs)})`,
    })
  }

  return {
    chapters,
    coverage,
    // Acknowledged := the actual count, so ONLY the unresolved blocker
    // surfaces here; the placeholder consent happens at the button.
    blockedReason: visualsApprovalBlockedReason(slots, coverage.placeholder),
    placeholders: coverage.placeholder,
    segments,
    totalMs: segments.reduce((total, segment) => total + segment.durationMs, 0),
    phase: options.phase ?? null,
    job: job && replanning ? { ...job, running: true } : job,
    fetching,
    renderedAt: new Date().toISOString(),
    toFetch: toFetch.length,
    toDesign: slots.filter(awaitsDesign).length,
    stillsToFetch,
    fetchEstimateUsd,
    stillBatches,
    direction,
    // Craft notes (decisions 252, 277), in screen order; never a blocker. One
    // per finding, so the list and the Fix button's count are the same set.
    warnings,
    slotNotes,
    timingNotes,
    stretchOpen:
      project?.stage === 'visuals' && (options.phase === 'plan' || options.phase === 'board'),
    reopen: reopenView(project, options),
    backToPlan: backToPlanView(project, options),
    respedSincePlan: (project?.voiceRespedAt ?? null) !== null,
    liveRun: options.liveRun ?? false,
    // What no rewrite of a brief can clear: a cast member the book forgot
    // (decision 253), references nothing names, shots shared between slots.
    decisions: [
      // Re-plan reuses the stored book, so a real-cast book on a project that
      // moved onto an invented bible needs the producer's redraft first.
      ...(bookPredatesInventedCast(bible.castMode, direction)
        ? [
            'The book was written for real people before this film moved to invented characters; press Redraft direction, then Re-plan shot list.',
          ]
        : []),
      ...castWarnings(
        direction,
        cast.map((member) => member.name),
      ),
      // The silent half of the same story: references the producer uploaded
      // that no brief calls on, so the photographs are never sent at all.
      ...referenceWarnings(
        findingSlots,
        cast.filter((member) => member.photos.length > 0).map((member) => member.name),
        sets.filter((set) => set.plates.length > 0).map((set) => set.name),
      ),
      // Stills that show a room's occupants before its occupied view exists.
      ...occupantWarnings(findingSlots, occupantSetViews(sets)),
      // An invented character with no portrait is drawn from words alone, so
      // its face drifts from still to still (spec section 4).
      ...cast
        .filter((member) => member.kind === 'invented' && member.photos.length === 0)
        .map(
          (member) => `${member.name} has no portrait yet, so stills of this character will vary.`,
        ),
      ...sharedShotWarnings(reusable),
      ...repeatedShotWarnings(reusable),
      // A chapter the plan left with no shot at all (2026-12-17).
      ...emptyChapters,
      // Shots running well under the body pace; a note, never a blocker.
      ...bodyPaceWarnings(
        rows.map((_, at) => times[at]!),
        { bodyShotSeconds: paceFormat.bodyShotSeconds, opening: openingPaceOf(paceFormat) },
      ),
      // What the whole film gets wrong that no card shows (decision 582).
      ...boardFilmNotes({
        shots: slots.map((slot, at) => ({ ...slot, candidates: reusable[at]!.candidates })),
        format: paceFormat,
        documentary: filmIsDocumentary(paceFormat.intent, bible),
      }),
    ],
    repair: repairSummary(findingSlots, findings),
    articleClaims,
    postClaims,
    supportClaims,
    stillModelOptions: stillModelOptions(catalogue),
    medium: bible.medium,
  }
}
