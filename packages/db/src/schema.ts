import {
  DOCUMENT_KINDS,
  LEGAL_STATUSES,
  NOTICE_KINDS,
  NOTICE_SUBJECTS,
  newId,
} from '@boom-busters/schemas'
import type {
  CastKind,
  BibleDraftInputs,
  BibleDraftJob,
  BibleResearchDigest,
  BibleSectionStatus,
  ChannelBible,
  TooCloseFlags,
  GroundedResearch,
  PointFetchesRecord,
  PointPlanRecord,
  PointScriptRecord,
  PointVoiceRecord,
  CriticReport,
  CriticVerify,
  DerivationProgress,
  DerivationProposal,
  ExemplarFrames,
  ExemplarPlan,
  GraphicCode,
  MotionMetrics,
  ThumbnailState,
  PairwiseOutcome,
  PictureBrief,
  ReferenceFrames,
  ReferenceReading,
  TechniqueKey,
  TechniqueProposal,
  TestResult,
  ThumbnailIdea,
  TitleOrigin,
  SearchBrief,
  SearchReport,
  CaseResearchJob,
  DemandCheck,
  RenderPart,
  Series,
  Settings,
  StillRoute,
  TalkingPoint,
  WordTiming,
  WorkspaceSettings,
} from '@boom-busters/schemas'
import { relations, sql } from 'drizzle-orm'
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

/**
 * The complete data model from build spec section 5.
 *
 * Every table carries a ULID `id`, `createdAt` and `updatedAt`. Money is
 * `numeric(12,4)` — never a float, because the cost ledger feeds the budget
 * guard and rounding drift there means real spend.
 *
 * Tables belonging to later milestones (renders, shorts, analytics...) exist
 * from M1 so every milestone codes against a settled contract; they simply
 * have no query helpers until their milestone arrives.
 */

// ---------------------------------------------------------------------------
// Shared column builders
// ---------------------------------------------------------------------------

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => newId())

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** USD to four decimal places: a single Haiku call can cost $0.0003. */
const usd = (name: string) => numeric(name, { precision: 12, scale: 4 })

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const caseStatusEnum = pgEnum('case_status', [
  'idea',
  'shortlisted',
  'in_production',
  'published',
  'retired',
])

export const projectStageEnum = pgEnum('project_stage', [
  'dossier',
  'script',
  'voice',
  'visuals',
  'assembly',
  'shorts',
  'publish',
  'done',
])
export const stageStatusEnum = pgEnum('stage_status', [
  'queued',
  'running',
  'awaiting_review',
  'approved',
  'failed',
  'cancelled',
])

/** What kind of page a gathered research document is (dossier research). */
export const documentKindEnum = pgEnum('document_kind', DOCUMENT_KINDS)

/** Where a claim stands legally: ruled by a court, alleged, or no proceeding. */
export const legalStatusEnum = pgEnum('legal_status', LEGAL_STATUSES)

export const sourceTypeEnum = pgEnum('source_type', [
  'court',
  'regulator',
  'major_outlet',
  'book',
  'other',
])
export const claimConfidenceEnum = pgEnum('claim_confidence', [
  'sourced',
  'single_source',
  'unverified',
])

export const scriptStatusEnum = pgEnum('script_status', ['draft', 'self_checked', 'approved'])
export const editTypeEnum = pgEnum('edit_type', [
  'human',
  'regenerate',
  // The run's own revisions (the craft pass, the review loop). Not the owner's
  // curation: anything that counts owner edits must leave these out.
  'automatic',
])

export const voiceTakeStatusEnum = pgEnum('voice_take_status', [
  'pending',
  'generated',
  'flagged',
  'approved',
])

/**
 * `hero` (AI video) is feature-flagged off at launch: the schema, brief type
 * and UI badge exist, but no video-generation adapter is built and the
 * shot-list prompt is told not to emit hero slots (spec section 5).
 */
export const shotTypeEnum = pgEnum('shot_type', [
  'stock',
  'archival',
  'still',
  'chart',
  'map',
  'headline',
  'graphic',
  'social',
  'hero',
])

/**
 * How an article's metadata was obtained (decision 257). `manual` is sticky:
 * a record the owner corrected is never overwritten by a later fetch.
 */
export const articleStatusEnum = pgEnum('article_status', ['fetched', 'manual', 'failed'])
export const shotStatusEnum = pgEnum('shot_status', ['unresolved', 'resolved', 'placeholder'])

/**
 * How a social post row was obtained (decision 284), the `social_posts`
 * twin of `article_status`: `fetched` from X's public reader, `manual` typed
 * or corrected by the owner, `failed` a post the reader could not read.
 */
export const socialPostStatusEnum = pgEnum('social_post_status', ['fetched', 'manual', 'failed'])

export const assetKindEnum = pgEnum('asset_kind', ['image', 'video', 'music', 'logo'])
export const referencePurposeEnum = pgEnum('reference_purpose', ['mechanism', 'look', 'pacing'])
export const exemplarStatusEnum = pgEnum('exemplar_status', ['draft', 'approved', 'retired'])
export const derivationStateEnum = pgEnum('derivation_state', [
  'running',
  'done',
  'stopped',
  'failed',
])
export const verdictKindEnum = pgEnum('verdict_kind', [
  'approve',
  'keep-approved',
  'prefer',
  'revise',
  'steer',
  'redesign',
])
export const referenceReadStateEnum = pgEnum('reference_read_state', [
  'unread',
  'reading',
  'read',
  'failed',
])

export const renderKindEnum = pgEnum('render_kind', ['master', 'short', 'draft'])
export const renderStatusEnum = pgEnum('render_status', [
  'queued',
  'invoking',
  'rendering',
  'qc',
  'done',
  'failed',
  'cancelled',
])

export const shortEndingEnum = pgEnum('short_ending', ['loop', 'cta'])

/** Excerpts slice the master; a teaser carries its own narration (decision 225). */
export const shortKindEnum = pgEnum('short_kind', ['excerpt', 'teaser', 'point'])

export const publishTargetEnum = pgEnum('publish_target', ['master', 'short'])
export const publishStatusEnum = pgEnum('publish_status', [
  'draft',
  'scheduled',
  'uploading',
  'uploaded',
  'live',
  'failed',
])
/** Decision 538: the documentary link comment on a public Short. Null means none wanted. */
export const linkCommentStatusEnum = pgEnum('link_comment_status', ['pending', 'posted', 'failed'])
export const privacyStatusEnum = pgEnum('privacy_status', ['private', 'unlisted', 'public'])

export const providerEnum = pgEnum('provider', [
  'anthropic',
  'openai',
  'google',
  // Retired with the one-narrator decision (2026-08-14). Postgres cannot drop
  // an enum value without rebuilding the type, so it stays as a dead value;
  // nothing writes it, and the Connections screen no longer offers a card.
  'google-cloud-tts',
  'elevenlabs',
  'pexels',
  'pixabay',
  'fal',
  'hosted-alignment',
  'youtube',
  'remotion',
  'vidiq',
])
export const verifyStatusEnum = pgEnum('verify_status', ['ok', 'invalid', 'unchecked'])

export const runStatusEnum = pgEnum('run_status', [
  'running',
  'completed',
  'failed',
  'cancelled',
  'awaiting_gate',
])

// ---------------------------------------------------------------------------
// Channels, the workspace and credentials
// ---------------------------------------------------------------------------

/**
 * One YouTube channel the console produces for. Behavioural configuration
 * lives in `settings` here rather than in env, so a model or brand change
 * never needs a redeploy (spec section 4). Cases, projects, publish
 * records and analytics belong to exactly one; the slug is the URL segment
 * and is never reused, archived channels included. Archive, never delete:
 * every foreign key to this table is `on delete restrict`.
 */
export const channels = pgTable('channels', {
  id: id(),
  slug: text('slug').notNull().unique('channels_slug_key'),
  name: text('name').notNull(),
  handle: text('handle'),
  /**
   * The channel's current bible version. Null only inside `createChannel`'s
   * transaction: the keys are circular, so SQL cannot require it.
   */
  currentBibleId: text('current_bible_id').references((): AnyPgColumn => channelBibles.id),
  /** The channel's `Settings`: voice, brand kit, model routing, render, publish. */
  settings: jsonb('settings').notNull().$type<Settings>(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/**
 * A channel's bible, append-only: every save is a new version, and a project
 * freezes the one it started with (bible design, section 4.5). `slotIds` is
 * the example slots the prompts used when this version was saved, so a later
 * change to the registry never makes an old version look complete.
 */
export const channelBibles = pgTable(
  'channel_bibles',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    bible: jsonb('bible').notNull().$type<ChannelBible>(),
    slotIds: text('slot_ids').array().notNull().$type<string[]>(),
    complete: boolean('complete').notNull(),
    note: text('note').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('channel_bibles_channel_version_key').on(t.channelId, t.version)],
)

/**
 * A channel's working bible draft (bible drafting design): what the owner has
 * drafted but not yet saved as a version. One per channel, keyed by it, and
 * based on the version it was opened from. Every write goes through
 * `writeBibleDraft`, which locks this row.
 */
export const bibleDrafts = pgTable('bible_drafts', {
  channelId: text('channel_id')
    .primaryKey()
    .references(() => channels.id, { onDelete: 'cascade' }),
  baseBibleId: text('base_bible_id')
    .notNull()
    .references(() => channelBibles.id),
  bible: jsonb('bible').notNull().$type<ChannelBible>(),
  statuses: jsonb('statuses').notNull().$type<Record<string, BibleSectionStatus>>(),
  tooClose: jsonb('too_close').notNull().$type<TooCloseFlags>(),
  errors: jsonb('errors').notNull().$type<Record<string, string>>(),
  inputs: jsonb('inputs').$type<BibleDraftInputs | null>(),
  research: jsonb('research').$type<BibleResearchDigest | null>(),
  job: jsonb('job').$type<BibleDraftJob | null>(),
  updatedAt: updatedAt(),
})

/**
 * VidIQ credits spent, one row per call, workspace-wide (the monthly cap is
 * the owner's, not a channel's). The project link goes null with the project;
 * the spend stays.
 */
export const vidiqCredits = pgTable(
  'vidiq_credits',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'restrict' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    purpose: text('purpose').notNull(),
    tool: text('tool').notNull(),
    args: jsonb('args').notNull().$type<Record<string, unknown>>(),
    credits: integer('credits').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('vidiq_credits_occurred_idx').on(t.occurredAt)],
)

/**
 * One VidIQ reading of a keyword for a channel's bible (a format's or a
 * pillar's). One row per measurement, so the history stays; the latest per
 * channel and keyword is what the Bible tab shows. Not part of a bible version:
 * measuring is data, not identity. The figures are nullable as VidIQ returns
 * them (null is unknown, not zero).
 */
export const keywordMeasurements = pgTable(
  'keyword_measurements',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    volume: integer('volume'),
    competition: integer('competition'),
    overall: integer('overall'),
    estimatedMonthlySearch: integer('estimated_monthly_search'),
    credits: integer('credits').notNull(),
    measuredAt: timestamp('measured_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('keyword_measurements_channel_keyword_idx').on(t.channelId, t.keyword, t.measuredAt),
  ],
)
export type KeywordMeasurementRow = typeof keywordMeasurements.$inferSelect
export type NewKeywordMeasurement = typeof keywordMeasurements.$inferInsert

/** One winning video kept with a search-space reading. */
export interface SearchSpaceOutlier {
  videoId: string
  title: string
  channel: string | null
  views: number | null
  breakoutScore: number | null
  /** From the YouTube Data API; null when it could not be read. */
  durationSec: number | null
}

/** How long the winners run, in seconds. */
export interface SearchSpaceDurations {
  minSec: number
  medianSec: number
  maxSec: number
}

/**
 * What winning in one format keyword looks like: the top VidIQ outliers, the
 * title patterns they share and how long they run. One row per analysis, so
 * the history stays; the latest per channel and keyword is what the Bible tab
 * shows. Display only: no prompt reads it.
 */
export const channelSearchSpace = pgTable(
  'channel_search_space',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    measuredAt: timestamp('measured_at', { withTimezone: true }).notNull(),
    outliers: jsonb('outliers').notNull().$type<SearchSpaceOutlier[]>(),
    titlePatterns: jsonb('title_patterns').notNull().$type<string[]>(),
    durations: jsonb('durations').$type<SearchSpaceDurations | null>(),
    credits: integer('credits').notNull(),
  },
  (t) => [
    index('channel_search_space_channel_keyword_idx').on(t.channelId, t.keyword, t.measuredAt),
  ],
)
export type SearchSpaceRow = typeof channelSearchSpace.$inferSelect
export type NewSearchSpaceRow = typeof channelSearchSpace.$inferInsert

/**
 * Exactly one row: what belongs to the owner rather than to a channel, the
 * model price overrides and the monthly budget, plus the channel the console
 * opens on.
 */
export const workspace = pgTable('workspace', {
  id: text('id').primaryKey().default('singleton').$type<'singleton'>(),
  value: jsonb('value').notNull().$type<WorkspaceSettings>(),
  defaultChannelId: text('default_channel_id').references(() => channels.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/**
 * Each channel's YouTube OAuth grant. One per channel, keyed by it, because
 * every channel uploads to its own YouTube account. `youtubeChannelId` is
 * what `channels.list mine=true` answered at connect time; a later verify
 * that answers a different id marks the connection invalid.
 */
export const youtubeConnections = pgTable(
  'youtube_connections',
  {
    channelId: text('channel_id')
      .primaryKey()
      .references(() => channels.id, { onDelete: 'restrict' }),
    /** AES-256-GCM, keyed by SECRETS_ENCRYPTION_KEY. Never leaves the server. */
    encryptedRefreshToken: text('encrypted_refresh_token').notNull(),
    keyHint: text('key_hint').notNull(),
    youtubeChannelId: text('youtube_channel_id'),
    youtubeChannelTitle: text('youtube_channel_title'),
    verifyStatus: verifyStatusEnum('verify_status').notNull().default('unchecked'),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // One YouTube account can back only one console channel, or an upload could
  // land on the wrong account without anyone noticing.
  (t) => [
    uniqueIndex('youtube_connections_youtube_channel_id_key')
      .on(t.youtubeChannelId)
      .where(sql`${t.youtubeChannelId} is not null`),
  ],
)

/** The owning channel, for the tables that belong to one. */
const channelId = () => text('channel_id').references(() => channels.id, { onDelete: 'restrict' })

export const providerCredentials = pgTable(
  'provider_credentials',
  {
    id: id(),
    provider: providerEnum('provider').notNull(),
    /** AES-256-GCM, keyed by SECRETS_ENCRYPTION_KEY. Never leaves the server. */
    encryptedKey: text('encrypted_key').notNull(),
    /** Last 4 characters, for the masked display `sk-...4f2a`. */
    keyHint: text('key_hint').notNull(),
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    verifyStatus: verifyStatusEnum('verify_status').notNull().default('unchecked'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('provider_credentials_provider_key').on(t.provider)],
)

/**
 * What each provider's list endpoint last said it serves (decision 288).
 * A cache, rebuilt per provider on each successful refresh; the Models tab
 * and the image adapters read it, and nothing else depends on it being
 * fresh. Prices the owner sets live in `settings.modelPrices`, not here.
 */
export const modelCatalogue = pgTable(
  'model_catalogue',
  {
    id: id(),
    /** 'anthropic' | 'openai' | 'google' | 'fal' */
    provider: text('provider').notNull(),
    modelId: text('model_id').notNull(),
    /** 'llm' | 'image' */
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    preview: boolean('preview').notNull().default(false),
    contextTokens: integer('context_tokens'),
    maxOutputTokens: integer('max_output_tokens'),
    /** fal only: 'flux' | 'aspect' | 'aspect-negative', null when unsendable. */
    dialect: text('dialect'),
    /** fal only: its own USD price per image. */
    pricePerImage: usd('price_per_image'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('model_catalogue_provider_model_key').on(t.provider, t.modelId)],
)

/** When each provider's list was last asked for, and how it went. */
export const modelCatalogueRefresh = pgTable(
  'model_catalogue_refresh',
  {
    id: id(),
    provider: text('provider').notNull(),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }).notNull(),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('model_catalogue_refresh_provider_key').on(t.provider)],
)

// ---------------------------------------------------------------------------
// Case library and projects
// ---------------------------------------------------------------------------

export const cases = pgTable(
  'cases',
  {
    id: id(),
    channelId: channelId().notNull(),
    title: text('title').notNull(),
    // Text validated against the channel's bible (`caseCategories`), not an enum.
    category: text('category').notNull(),
    angle: text('angle'),
    demandNotes: text('demand_notes'),
    competitorLinks: jsonb('competitor_links')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<{ url: string; note?: string }[]>(),
    subject: text('subject'),
    people: jsonb('people')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<string[]>(),
    sourceLinks: jsonb('source_links')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<{ url: string; note?: string }[]>(),
    /** Phrases the owner wants the research run to measure as keywords (decision 468). */
    seedKeywords: jsonb('seed_keywords')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<string[]>(),
    /** The VidIQ research brief for `subject` (`SearchBriefSchema`); null until a run saves one. */
    searchBrief: jsonb('search_brief').$type<SearchBrief>(),
    /** The case research run in flight or last finished (`CaseResearchJobSchema`). */
    searchJob: jsonb('search_job').$type<CaseResearchJob>(),
    /** The channel format (a key in the bible's `formats`) this case is made as; null means the primary. */
    formatKey: text('format_key'),
    priorityScore: integer('priority_score').notNull().default(0),
    status: caseStatusEnum('status').notNull().default('idea'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('cases_status_idx').on(t.status),
    index('cases_priority_idx').on(t.priorityScore),
    index('cases_channel_idx').on(t.channelId),
    check('cases_category_not_empty', sql`${t.category} <> ''`),
  ],
)

/** The Shorts stage's checkpoints, in the order the stage passes them. */
export const SHORTS_PHASES = ['points', 'scripts', 'review'] as const
export type ShortsPhase = (typeof SHORTS_PHASES)[number]

export const projects = pgTable(
  'projects',
  {
    id: id(),
    /** Always the case's channel. */
    channelId: channelId().notNull(),
    /** The bible version the project started with; editing the bible never moves it. */
    bibleId: text('bible_id')
      .notNull()
      .references(() => channelBibles.id, { onDelete: 'restrict' }),
    caseId: text('case_id')
      .notNull()
      .references(() => cases.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    stage: projectStageEnum('stage').notNull().default('dossier'),
    stageStatus: stageStatusEnum('stage_status').notNull().default('queued'),
    targetRuntimeMin: integer('target_runtime_min').notNull().default(18),
    /** The format the project is made as, a key in its frozen bible's `formats`; an unknown key resolves to the primary. */
    formatKey: text('format_key').notNull().default('main'),
    inngestRunId: text('inngest_run_id'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    /**
     * The narration speed the project's stored voice takes are at; null until
     * the first voice run. Set from the format's `voiceSpeed` when the takes
     * are made or re-derived.
     */
    voiceSpeed: doublePrecision('voice_speed'),
    /** When the takes were last time-stretched to a new speed without a re-read; null otherwise. */
    voiceRespedAt: timestamp('voice_resped_at', { withTimezone: true }),
    /**
     * Which checkpoint of the visuals stage the project sits at
     * (staged-visuals design, 2026-08-26): `plan` between shot-list
     * generation and the fetch, `board` once assets exist. Explicit state,
     * not a heuristic over slot statuses, because a per-slot pre-fetch
     * during plan review must not flip the screen. Null outside the stage's
     * two parks' reach.
     */
    visualsPhase: text('visuals_phase', { enum: ['plan', 'board'] }),
    /**
     * Which checkpoint of the Shorts stage the project sits at (playbook
     * Shorts design, 2026-11-01): `points` while the owner reviews the
     * talking-point proposal, `scripts` while the approved points' scripts are
     * written and read (study Shorts design), `review` once the point Shorts
     * are being built or exist. Null outside the stage.
     */
    shortsPhase: text('shorts_phase', { enum: SHORTS_PHASES }),
    /**
     * The per-film Director's Book (decision 252), `DirectorsBookSchema` in
     * schemas. Null until the visuals stage drafts one; the owner's edits on
     * the plan screen are written here and survive a re-run of the stage.
     */
    direction: jsonb('direction').$type<Record<string, unknown>>(),
    /**
     * A plan-level visuals job in flight (decision 286), `VisualsJobSchema` in
     * schemas: a re-plan, a fix, a redraft, or a fetch not yet picked up.
     */
    visualsJob: jsonb('visuals_job').$type<Record<string, unknown>>(),
    /** The case's search brief, frozen when the project started (null when none or for another subject). */
    searchBrief: jsonb('search_brief').$type<SearchBrief>(),
    /**
     * The research verdict as it read when the project was created, with the
     * thresholds that produced it (`FrozenVerdictSchema` in schemas). Null
     * when there was no frozen brief.
     */
    researchVerdict: jsonb('research_verdict').$type<Record<string, unknown>>(),
    /** The last ten demand re-checks, newest first; null until the first. */
    demandChecks: jsonb('demand_checks').$type<DemandCheck[]>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('projects_case_idx').on(t.caseId),
    index('projects_stage_idx').on(t.stage, t.stageStatus),
    index('projects_channel_idx').on(t.channelId),
  ],
)

// ---------------------------------------------------------------------------
// Dossier and claims — the traceability chain starts here (spec principle 7)
// ---------------------------------------------------------------------------

export const dossiers = pgTable(
  'dossiers',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    contentMd: text('content_md').notNull().default(''),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /**
     * How many times the human has sent this dossier back for changes. The
     * reviser refuses past a limit: past three rounds the research is not the
     * problem, and another Opus pass will not fix it.
     */
    revisions: integer('revisions').notNull().default(0),
    /**
     * Bumped whenever the research is actually replaced, and the anchor
     * everything downstream is measured against.
     *
     * A script records the dossier version it was written from, so "this script
     * is stale" is that number differing from this one — derived, never stored.
     * A stored staleness flag would be a second version of the truth, and the
     * moment one write forgets to set it the console starts lying about which
     * of two documents the narration came from.
     *
     * Distinct from `revisions`, which counts how many times a human sent it
     * back. A revision changes the content and so bumps this too; a re-run from
     * scratch bumps this without being a revision.
     */
    version: integer('version').notNull().default(1),
    /**
     * What the grounded research pass produced beyond the markdown: the
     * entity, the cast and the scenes. The entity's label lives inside it,
     * not in a column of its own.
     */
    research: jsonb('research').$type<GroundedResearch>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('dossiers_project_key').on(t.projectId)],
)

export const claims = pgTable(
  'claims',
  {
    id: id(),
    dossierId: text('dossier_id')
      .notNull()
      .references(() => dossiers.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    sourceUrl: text('source_url'),
    sourceType: sourceTypeEnum('source_type').notNull().default('other'),
    confidence: claimConfidenceEnum('confidence').notNull().default('unverified'),
    /** Quarantined claims are excluded from the scripting prompt entirely. */
    quarantined: boolean('quarantined').notNull().default(false),
    legalStatus: legalStatusEnum('legal_status').notNull().default('none'),
    /** Month or day precision, as text, like `articleSources.publishedAt`. */
    legalStatusDate: text('legal_status_date'),
    /** The document that establishes the legal status. */
    legalStatusDocumentId: text('legal_status_document_id').references(
      (): AnyPgColumn => researchDocuments.id,
      { onDelete: 'set null' },
    ),
    /** How well the evidence stands, by the research profile's own vocabulary. */
    evidenceStatus: text('evidence_status'),
    /** The document that establishes the evidence status. */
    evidenceDocumentId: text('evidence_document_id').references(
      (): AnyPgColumn => researchDocuments.id,
      { onDelete: 'set null' },
    ),
    series: jsonb('series').$type<Series>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('claims_dossier_idx').on(t.dossierId, t.confidence)],
)

/**
 * A page fetched while researching, shared across projects and keyed by URL:
 * the same regulator page backs claims in several films, and fetching it
 * again would only risk it changing under an earlier citation. A failed fetch
 * is a row too, with `failure` set and empty text.
 */
export const researchDocuments = pgTable('research_documents', {
  id: id(),
  url: text('url').notNull().unique(),
  finalUrl: text('final_url'),
  httpStatus: integer('http_status'),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
  contentType: text('content_type'),
  kind: documentKindEnum('kind').notNull(),
  tier: integer('tier').notNull(),
  title: text('title'),
  publishedAt: text('published_at'),
  text: text('text').notNull().default(''),
  textHash: text('text_hash'),
  tokens: integer('tokens').notNull().default(0),
  archivedUrl: text('archived_url'),
  truncated: boolean('truncated').notNull().default(false),
  failure: text('failure'),
  meta: jsonb('meta').$type<Record<string, unknown>>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** A project's gathered corpus. `rank` is null for documents gathered but not read. */
export const dossierDocuments = pgTable(
  'dossier_documents',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    documentId: text('document_id')
      .notNull()
      .references(() => researchDocuments.id, { onDelete: 'cascade' }),
    rank: integer('rank'),
    tier: integer('tier').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('dossier_documents_project_document_key').on(t.projectId, t.documentId)],
)

/** The quotes that support a claim, each located in its document when found. */
export const claimSupports = pgTable(
  'claim_supports',
  {
    id: id(),
    claimId: text('claim_id')
      .notNull()
      .references(() => claims.id, { onDelete: 'cascade' }),
    documentId: text('document_id')
      .notNull()
      .references(() => researchDocuments.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    quote: text('quote').notNull(),
    found: boolean('found').notNull().default(false),
    offset: integer('offset'),
    locatorSeconds: integer('locator_seconds'),
    createdAt: createdAt(),
  },
  (t) => [index('claim_supports_claim_idx').on(t.claimId)],
)

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

export const scripts = pgTable(
  'scripts',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    version: integer('version').notNull().default(1),
    /**
     * The `dossiers.version` this script was written from.
     *
     * Null for scripts written before this column existed: their provenance is
     * genuinely unknown, and guessing "1" would assert freshness nothing
     * checked. The staleness model treats unknown as unknown and says so.
     */
    builtFromDossierVersion: integer('built_from_dossier_version'),
    status: scriptStatusEnum('status').notNull().default('draft'),
    /**
     * Shorts segments marked by the script runner (spec section 7.2).
     *
     * On the script rather than in the `shorts` table: a row there is a Short
     * being produced, with a title, a description and a render. A candidate is
     * a marking on the script made before anyone decided to build it, and
     * creating five `shorts` rows per script would fill the Shorts screen with
     * things nobody asked for.
     */
    shortsCandidates: jsonb('shorts_candidates')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<
        {
          chapterIndex: number
          startSentence: string
          endSentence: string
          hookRationale: string
        }[]
      >(),
    /**
     * The outline the chapters were drafted from, kept for what it knows and
     * the chapters do not: the tension fields (decision 216's central
     * question, per-chapter question and withhold). The Shorts marking and
     * the teaser script are written FROM those, and both can run long after
     * the script stage's memory of the outline is gone. Null for scripts
     * written before this column existed; consumers degrade to text-only.
     */
    outline: jsonb('outline').$type<Record<string, unknown>>(),
    /**
     * When Script Studio's Recheck and fix started its review (spec 3.4), the
     * editor's busy state; null while none runs. Cleared when the review ends,
     * fails or is cancelled. A mark older than 20 minutes reads as not running
     * (`reviewRunning`), so a lost run can never lock the editor for good.
     */
    reviewStartedAt: timestamp('review_started_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('scripts_project_version_key').on(t.projectId, t.version)],
)

export const chapters = pgTable(
  'chapters',
  {
    id: id(),
    scriptId: text('script_id')
      .notNull()
      .references(() => scripts.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    title: text('title').notNull(),
    contentMd: text('content_md').notNull().default(''),
    estRuntimeSec: integer('est_runtime_sec').notNull().default(0),
    /**
     * Gutter warnings from the self-check pass (spec section 7.2). Stored on
     * the chapter rather than in their own table: a warning has no identity
     * beyond the sentence it points at, and it is replaced wholesale every
     * time the chapter is re-checked.
     */
    warnings: jsonb('warnings')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<{ kind: string; sentence: string; message: string }[]>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('chapters_script_index_key').on(t.scriptId, t.index)],
)

/** The human-curation evidence trail (spec section 5 and risk table). */
export const scriptEdits = pgTable(
  'script_edits',
  {
    id: id(),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    beforeText: text('before_text').notNull(),
    afterText: text('after_text').notNull(),
    editType: editTypeEnum('edit_type').notNull(),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('script_edits_chapter_idx').on(t.chapterId)],
)

/** Script sentence -> dossier claim. Charts later reference claims by id too. */
export const claimRefs = pgTable(
  'claim_refs',
  {
    id: id(),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    claimId: text('claim_id')
      .notNull()
      .references(() => claims.id, { onDelete: 'cascade' }),
    sentenceHash: text('sentence_hash').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('claim_refs_unique').on(t.chapterId, t.claimId, t.sentenceHash),
    index('claim_refs_claim_idx').on(t.claimId),
  ],
)

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

export const voiceTakes = pgTable(
  'voice_takes',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    /** Paragraphs split deterministically on blank lines (spec section 7). */
    paragraphIndex: integer('paragraph_index').notNull(),
    provider: providerEnum('provider').notNull(),
    voiceId: text('voice_id').notNull(),
    r2Key: text('r2_key'),
    durationMs: integer('duration_ms'),
    status: voiceTakeStatusEnum('status').notNull().default('pending'),
    takeNumber: integer('take_number').notNull().default(1),
    costUsd: usd('cost_usd').notNull().default('0'),
    /** hash(projectId, chapterId, paragraphIndex, textHash, voiceId): re-runs are free. */
    idempotencyKey: text('idempotency_key').notNull(),
    note: text('note'),
    /**
     * Peak amplitude per bucket, 0-100, for the review row's waveform strip.
     *
     * Computed once at synthesis rather than in the browser: decoding a
     * megabyte of WAV per row to draw a 200-pixel strip would make the review
     * screen wait on sixty downloads before it could render, and the numbers
     * never change once the audio exists.
     */
    waveform: jsonb('waveform')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<number[]>(),
    /**
     * The script version this audio was read from — the provenance column that
     * makes voice staleness derivable, exactly as `scripts.
     * built_from_dossier_version` does one stage up (decision, M3.2).
     *
     * Nullable, because takes made before this column existed cannot honestly
     * claim a version. Those read as `unknown-provenance` rather than being
     * assumed current.
     */
    builtFromScriptVersion: integer('built_from_script_version'),
    /**
     * Word timings from the vendor's character alignment (M6.3), captured at
     * synthesis because they are free there and cost a Whisper run anywhere
     * else. Null means "no timings" — takes made before this column, or from
     * a vendor without alignment — and assembly falls back to transcription.
     */
    timings: jsonb('timings').$type<WordTiming[] | null>(),
    /** The speed `r2Key` is stored at: 1 is the vendor's own audio. */
    speed: doublePrecision('speed').notNull().default(1),
    /** The vendor's original audio, kept so a speed change never re-buys a take. */
    sourceR2Key: text('source_r2_key'),
    sourceDurationMs: integer('source_duration_ms'),
    sourceTimings: jsonb('source_timings').$type<WordTiming[]>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('voice_takes_idempotency_key').on(t.idempotencyKey, t.takeNumber),
    index('voice_takes_project_idx').on(t.projectId, t.status),
    index('voice_takes_paragraph_idx').on(t.chapterId, t.paragraphIndex),
  ],
)

// ---------------------------------------------------------------------------
// Visuals
// ---------------------------------------------------------------------------

export const assets = pgTable(
  'assets',
  {
    id: id(),
    /**
     * Set for a logo, which belongs to one channel's library; null for
     * music, stock and stills, which every channel shares.
     */
    channelId: channelId(),
    kind: assetKindEnum('kind').notNull(),
    r2Key: text('r2_key').notNull(),
    sourceUrl: text('source_url'),
    licence: text('licence').notNull(),
    /**
     * Dedupe key: the same stock clip fetched twice is stored once. Unique
     * among the shared rows, and per channel among a channel's own: the same
     * logo uploaded to two channels is two rows over one R2 object.
     */
    contentHash: text('content_hash').notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    attributionText: text('attribution_text'),
    /** Display name; music beds carry one, fetched stock does not need one. */
    title: text('title'),
    /** Music only — powers the music picker on the preview screen. */
    moodTags: text('mood_tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('assets_content_hash_shared_key')
      .on(t.contentHash)
      .where(sql`channel_id is null`),
    uniqueIndex('assets_content_hash_channel_key')
      .on(t.contentHash, t.channelId)
      .where(sql`channel_id is not null`),
    index('assets_kind_idx').on(t.kind),
    index('assets_channel_idx').on(t.channelId),
  ],
)

/**
 * A channel's motion references (spec 2026-11-04, section 7.1): one uploaded
 * still or clip, the window the owner marked, the frames the browser took,
 * the model's reading and the two sheets. Ordered by `position` among live
 * rows; archiving keeps the row and its files. The bytes are an `assets`
 * row of kind image or video with `channelId` set, as a logo's are.
 */
export const motionReferences = pgTable(
  'motion_references',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'restrict' }),
    assetId: text('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'restrict' }),
    kind: assetKindEnum('kind').notNull(),
    title: text('title').notNull(),
    /** Provenance only: never fetched. */
    sourceUrl: text('source_url'),
    rights: text('rights').notNull(),
    purpose: referencePurposeEnum('purpose').notNull(),
    /** A clip that shows what the channel must not do. */
    negative: boolean('negative').notNull().default(false),
    windowStartMs: integer('window_start_ms'),
    windowEndMs: integer('window_end_ms'),
    carryOver: text('carry_over').notNull(),
    avoid: text('avoid').notNull().default(''),
    frames: jsonb('frames').notNull().$type<ReferenceFrames>(),
    reading: jsonb('reading').$type<ReferenceReading>(),
    contactSheetKey: text('contact_sheet_key'),
    denseSheetKey: text('dense_sheet_key'),
    readState: referenceReadStateEnum('read_state').notNull().default('unread'),
    readError: text('read_error'),
    position: integer('position').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('motion_references_channel_position_key')
      .on(t.channelId, t.position)
      .where(sql`archived_at is null`),
    index('motion_references_channel_idx').on(t.channelId),
  ],
)

/**
 * A channel's exemplar versions (spec 2026-11-04, sections 5.6 and 9): one
 * row per version of one technique, with the plan the storyboard wrote,
 * the code the build passed, the critic's last report, the verify verdict,
 * the pairwise outcome, the measured metrics, the frames' keys, the parent
 * and the steer that made it. `technique` is text validated in code so a
 * channel-only key needs no migration. One approved row per technique.
 */
export const channelExemplars = pgTable(
  'channel_exemplars',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'restrict' }),
    technique: text('technique').notNull().$type<TechniqueKey>(),
    version: integer('version').notNull(),
    status: exemplarStatusEnum('status').notNull().default('draft'),
    parentId: text('parent_id'),
    steer: text('steer'),
    plan: jsonb('plan').notNull().$type<ExemplarPlan>(),
    code: jsonb('code').notNull().$type<GraphicCode>(),
    critique: jsonb('critique').$type<CriticReport>(),
    verify: jsonb('verify').$type<CriticVerify>(),
    pairwise: jsonb('pairwise').$type<PairwiseOutcome>(),
    metrics: jsonb('metrics').$type<MotionMetrics>(),
    frames: jsonb('frames').$type<ExemplarFrames>(),
    derivationId: text('derivation_id'),
    copiedFrom: text('copied_from'),
    /** A channel's own technique (spec 8.5): the proposal it was derived from; null for a catalogue technique. */
    proposal: jsonb('proposal').$type<TechniqueProposal>(),
    /**
     * A build the browser's layout check refused, kept as a draft to refine
     * (decision 445): the refusal. Such a version is never approved as it is.
     */
    refusal: text('refusal'),
    costUsd: usd('cost_usd'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('channel_exemplars_version_key').on(t.channelId, t.technique, t.version),
    uniqueIndex('channel_exemplars_approved_key')
      .on(t.channelId, t.technique)
      .where(sql`status = 'approved'`),
    index('channel_exemplars_channel_idx').on(t.channelId),
  ],
)

/** One launch of the derivation (section 9.1): what was asked, the progress per technique, the spend. */
export const motionDerivations = pgTable(
  'motion_derivations',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'restrict' }),
    techniques: jsonb('techniques').notNull().$type<TechniqueKey[]>(),
    rounds: integer('rounds').notNull(),
    /** "Propose a technique from the mechanism references" was ticked (spec 8.5). */
    propose: boolean('propose').notNull().default(false),
    /** What the propose step did; null until it ran. */
    proposal: jsonb('proposal').$type<DerivationProposal>(),
    capUsd: usd('cap_usd').notNull(),
    state: derivationStateEnum('state').notNull().default('running'),
    progress: jsonb('progress').notNull().$type<DerivationProgress>(),
    spentUsd: usd('spent_usd').notNull().default('0'),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('motion_derivations_channel_idx').on(t.channelId)],
)

/** The preference ledger (section 11): every verdict the owner gives, with what it was given on. */
export const motionVerdicts = pgTable(
  'motion_verdicts',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channels.id, { onDelete: 'restrict' }),
    kind: verdictKindEnum('kind').notNull(),
    exemplarId: text('exemplar_id'),
    slotId: text('slot_id'),
    comparison: jsonb('comparison').$type<{ a: string; b: string }>(),
    steer: text('steer'),
    createdAt: createdAt(),
  },
  (t) => [index('motion_verdicts_channel_idx').on(t.channelId)],
)

export const shotSlots = pgTable(
  'shot_slots',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    type: shotTypeEnum('type').notNull(),
    /** The full typed creative brief. Shape lands with the shot-list prompt in M5. */
    brief: jsonb('brief').notNull().$type<Record<string, unknown>>(),
    candidates: jsonb('candidates')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<Record<string, unknown>[]>(),
    chosenAssetId: text('chosen_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    status: shotStatusEnum('status').notNull().default('unresolved'),
    /**
     * sha256 of the brief this slot's candidates were resolved FOR (the
     * no-waste guard, staged-visuals design): a fetch pass skips a resolved
     * slot whose stored hash still matches its brief, so "Fetch visuals"
     * never re-buys what nothing changed.
     */
    resolvedBriefHash: text('resolved_brief_hash'),
    /**
     * A model-assisted re-type (to chart or map) in flight or refused —
     * `SlotDraftState` in schemas. Lives on the row because the work happens
     * in an Inngest function seconds after the button, and a board that
     * cannot say "drafting" or "refused, because…" reads as a dead button.
     */
    retype: jsonb('retype').$type<Record<string, unknown>>(),
    /**
     * An image model's policy refusal for the current brief (decision 252),
     * `SlotRefusalSchema` in schemas. Cleared by any brief write; the card
     * shows it with the two ways out (redirect the scene, upload a real image).
     */
    refusal: jsonb('refusal').$type<Record<string, unknown>>(),
    /**
     * A background job running on this slot (decision 286), `SlotJobSchema`
     * in schemas: stamped by the action before it sends the event, released
     * by the job that answers it (matched on `jobId`), cleared by Stop.
     */
    pendingJob: jsonb('pending_job').$type<Record<string, unknown>>(),
    /**
     * The slot whose shot this one shows instead of fetching its own
     * (decision 261). Set by the board's "Use an existing shot"; the copy
     * lands in `candidates` when the source has one, so every reader of
     * candidates stays as it is. Nulled if the source row goes.
     */
    reuseOfSlotId: text('reuse_of_slot_id').references((): AnyPgColumn => shotSlots.id, {
      onDelete: 'set null',
    }),
    /**
     * The image route the owner chose for this slot in the brief editor
     * (decision 264), as `{ provider, model }`. Nothing writes it at plan
     * time: null means derive the route by rule at generation time, which
     * is what every slot the owner has not touched does. It is part of the
     * resolution hash, so changing the model makes the slot owe work.
     */
    route: jsonb('route').$type<Record<string, unknown>>(),
    startMs: integer('start_ms').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('shot_slots_chapter_index_key').on(t.chapterId, t.index),
    index('shot_slots_project_idx').on(t.projectId, t.status),
  ],
)

// ---------------------------------------------------------------------------
// Assembly, render, shorts
// ---------------------------------------------------------------------------

/**
 * A channel's one recurring painted character (the psych channel's "you"),
 * drawn once in Settings and copied into each film's cast. Owned by the
 * channel, so a film's copy survives the owner redrawing or removing it.
 */
export const channelCharacters = pgTable('channel_characters', {
  id: id(),
  channelId: text('channel_id')
    .notNull()
    .references(() => channels.id, { onDelete: 'restrict' }),
  name: text('name').notNull(),
  role: text('role').notNull(),
  identityString: text('identity_string').notNull().default(''),
  guardrail: text('guardrail').notNull().default(''),
  /** `CastPhoto[]`; bytes live in R2 under `boom-busters/channels/<channelId>/characters/`. */
  photos: jsonb('photos')
    .notNull()
    .default(sql`'[]'::jsonb`)
    .$type<Record<string, unknown>[]>(),
  /**
   * `CastPhoto | null` (decision 533): the owner's own picture, under
   * `.../characters/<characterId>/reference/`. The look is written from it and
   * the front candidates drawn from it; it is never copied into a film.
   */
  reference: jsonb('reference').$type<Record<string, unknown>>(),
  /** Set when the owner redraws or removes the character; the row stays for films that copied it. */
  dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export type ChannelCharacterRow = typeof channelCharacters.$inferSelect

/**
 * The cast (decision 253): the real people a film shows, with the producer's
 * reference photographs, one row per person per project. `photos` is
 * `CastPhoto[]` from schemas; the bytes live in R2 under
 * `boom-busters/cast/<projectId>/`. Its own table rather than a field on the
 * Director's Book because the book's card leaves the screen at plan approval
 * and the faces are needed for every later still.
 */
export const castMembers = pgTable(
  'cast_members',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Exact full name: the join key the shot list's `depicts` and the book's principals use. */
    name: text('name').notNull(),
    role: text('role').notNull(),
    identityString: text('identity_string').notNull().default(''),
    guardrail: text('guardrail').notNull().default(''),
    /** 'real' for a person in the story, 'invented' for a per-film character. */
    kind: text('kind').notNull().default('real').$type<CastKind>(),
    /**
     * The X handle this person posts under (decision 284), stored lower case
     * without the `@` and compared case-insensitively. Feeds the social
     * card's avatar: a stored photo of the cast member whose handle matches
     * the post's is used before the initials fallback (spec section 8.4).
     */
    xHandle: text('x_handle'),
    photos: jsonb('photos')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<Record<string, unknown>[]>(),
    /** The channel character this row was copied from; null for any other member. */
    channelCharacterId: text('channel_character_id').references(() => channelCharacters.id, {
      onDelete: 'set null',
    }),
    /**
     * Set when the producer removes a person the Director's Book named. The
     * row stays so the next draft of the book does not add them back; the
     * cast the app shows and generates from is the rows where this is null.
     */
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('cast_members_project_name_idx').on(t.projectId, t.name)],
)

export type CastMemberRow = typeof castMembers.$inferSelect

export const noticeSubjectEnum = pgEnum('notice_subject', NOTICE_SUBJECTS)
export const noticeKindEnum = pgEnum('notice_kind', NOTICE_KINDS)

/**
 * Notices (decision 293): a line on the card an answer concerns, saying what a
 * repair trimmed or dropped, or why a task stopped. `subject_id` names the cast
 * member, slot or case for those subjects and is null for a project-wide one;
 * `project_id` is null for the Case Library. Retired notices keep their row
 * with `dismissed_at` set, by the owner's Dismiss or by the next answer.
 */
export const notices = pgTable(
  'notices',
  {
    id: id(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    subject: noticeSubjectEnum('subject').notNull(),
    subjectId: text('subject_id'),
    kind: noticeKindEnum('kind').notNull(),
    message: text('message').notNull(),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('notices_subject_idx').on(t.projectId, t.subject, t.subjectId)],
)

export type NoticeRow = typeof notices.$inferSelect

/**
 * A film's sets (decision 264): the rooms it returns to, with the reference
 * plates that keep them the same room in every shot.
 *
 * The cast's twin, and its own table for the same reason: the Director's
 * Book's card leaves the screen when the plan is approved, and the rooms are
 * needed for every still after that. Seeded from the book's locations.
 */
export const projectSets = pgTable(
  'project_sets',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Exact name: the join key a still brief's `set` names. */
    name: text('name').notNull(),
    /** The book's look line, editable. Used to generate a plate, and nowhere else. */
    look: text('look').notNull().default(''),
    /**
     * The room inventory (decision 275): one line per wall, then Centre and
     * Light. Drafted from the first plate, corrected by the owner, and sent
     * with every shot in this room so walls no plate shows stay consistent.
     */
    layout: text('layout').notNull().default(''),
    plates: jsonb('plates')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<Record<string, unknown>[]>(),
    /**
     * The people who belong to this room (decision 549), one `label: look`
     * line each, at most four. Seeded from the book on insert only; the
     * producer's edits are never overwritten by a redraft.
     */
    occupants: text('occupants').notNull().default(''),
    /** The one reference image of the room with those people in it. Null until generated. */
    occupiedPlate: jsonb('occupied_plate').$type<Record<string, unknown> | null>(),
    /**
     * Set when the producer removes a set the Director's Book named. The row
     * stays so the next draft of the book does not add it back; the sets the
     * app shows and generates from are the rows where this is null.
     */
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('project_sets_project_name_idx').on(t.projectId, t.name)],
)
export type ProjectSetRow = typeof projectSets.$inferSelect

export const timelines = pgTable(
  'timelines',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    version: integer('version').notNull().default(1),
    /**
     * Validated against TimelineSchema (M6). Stores stable storage KEYS, never
     * presigned URLs — the broker materialises fresh URLs at invoke time, which
     * is what keeps "any timeline is re-renderable forever" true (section 8.2).
     */
    json: jsonb('json').notNull().$type<unknown>(),
    s3Key: text('s3_key'),
    compiledAt: timestamp('compiled_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('timelines_project_version_key').on(t.projectId, t.version)],
)

export const shorts = pgTable(
  'shorts',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    /** chapterId + paragraph range, per spec section 5. */
    segmentRef: jsonb('segment_ref')
      .notNull()
      .$type<{ chapterId: string; fromParagraph: number; toParagraph: number }>(),
    ending: shortEndingEnum('ending').notNull().default('cta'),
    /**
     * Whether this Short burns its captions in (decision 326). The Short's
     * own setting, never the master's: the long-form default is off, a
     * Short's is on.
     */
    captions: boolean('captions').notNull().default(true),
    renderId: text('render_id'),
    /** "Set related video link in Studio" must be ticked before scheduling. */
    relatedLinkChecked: boolean('related_link_checked').notNull().default(false),
    /**
     * What this Short is (decision 225). An `excerpt` slices the project's
     * master timeline through `segmentRef`, exactly as every Short did before
     * the column existed, which is why that is the default. A `teaser` has
     * its own narration and carries its own mini master in `sourceTimeline`.
     */
    kind: shortKindEnum('kind').notNull().default('excerpt'),
    /**
     * A teaser's own mini master timeline: purpose-written narration, slots
     * lifted from the project master, captions from the synthesis timings.
     * `segmentRef` then points INTO this timeline rather than the project's,
     * and the render slices it with the same window logic excerpts use. Null
     * for excerpts.
     */
    sourceTimeline: jsonb('source_timeline').$type<Record<string, unknown>>(),
    /**
     * The teaser's editable script (decision 227): title, the 2-5 beats with
     * their chapter indexes, and the script version it was written against.
     * The teaser studio edits this and the rebuild runner re-voices from it.
     * Null for excerpts, and for teasers built before the column existed —
     * the rebuild runner regenerates and stores it on first use.
     */
    teaserScript: jsonb('teaser_script').$type<Record<string, unknown>>(),
    /**
     * The voiced beats between Voice and Assemble (decision 230):
     * TeaserVoiceRecordSchema — per beat the audio's r2Key, duration, word
     * timings and the hash of the text it spoke. Null for excerpts and for
     * teasers voiced before the studio split the two acts.
     */
    teaserVoice: jsonb('teaser_voice').$type<Record<string, unknown>>(),
    /**
     * The studio's explicit per-beat shot choices (decision 230):
     * TeaserShotsRecordSchema — full slot snapshots, null meaning auto-pick.
     * Null for excerpts and for untouched teasers.
     */
    teaserShots: jsonb('teaser_shots').$type<Record<string, unknown>>(),
    /**
     * The studio's per-beat fetched/generated new material (decision 231):
     * TeaserFetchesRecordSchema: request state plus SlotCandidate pools.
     * Null for excerpts and for teasers that never fetched anything.
     */
    teaserFetches: jsonb('teaser_fetches').$type<Record<string, unknown>>(),
    /**
     * The talking point a `point` Short pays off (playbook Shorts design
     * 3.5): the point's id inside its `talking_point_sets` row. Null for
     * excerpts and teasers.
     */
    pointId: text('point_id'),
    /** The point's editable script, `PointScriptRecordSchema`. Null unless `kind` is `point`. */
    pointScript: jsonb('point_script').$type<PointScriptRecord>(),
    /** The voiced paragraphs, `PointVoiceRecordSchema`. */
    pointVoice: jsonb('point_voice').$type<PointVoiceRecord>(),
    /** The shot plan, `PointPlanRecordSchema`. */
    pointPlan: jsonb('point_plan').$type<PointPlanRecord>(),
    /** Fetched material and request state, `PointFetchesRecordSchema`. */
    pointFetches: jsonb('point_fetches').$type<PointFetchesRecord>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('shorts_project_idx').on(t.projectId)],
)

/**
 * The talking-point proposals for a project (playbook Shorts design 3.2).
 * Append only: a re-proposal is a new version, and approval stamps one row.
 */
export const talkingPointSets = pgTable(
  'talking_point_sets',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    /** The `scripts.version` the points were drawn from. */
    scriptVersion: integer('script_version').notNull(),
    points: jsonb('points').notNull().$type<TalkingPoint[]>(),
    /** The owner's steer for the next proposal, when this one came from a re-run. */
    note: text('note'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('talking_point_sets_project_version_key').on(t.projectId, t.version)],
)

export const renders = pgTable(
  'renders',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    timelineVersion: integer('timeline_version').notNull(),
    kind: renderKindEnum('kind').notNull(),
    shortId: text('short_id').references(() => shorts.id, { onDelete: 'cascade' }),
    brokerRenderId: text('broker_render_id'),
    remotionRenderId: text('remotion_render_id'),
    status: renderStatusEnum('status').notNull().default('queued'),
    progressPct: integer('progress_pct').notNull().default(0),
    outputS3Key: text('output_s3_key'),
    qcReport: jsonb('qc_report').$type<Record<string, unknown>>(),
    /** The parts of a long master render (null for a render in one piece). */
    parts: jsonb('parts').$type<RenderPart[]>(),
    costUsd: usd('cost_usd').notNull().default('0'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    error: jsonb('error').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('renders_project_idx').on(t.projectId, t.status),
    index('renders_broker_idx').on(t.brokerRenderId),
  ],
)

/**
 * One Gemini batch job a Fetch visuals run sends. The row exists before the
 * job is sent (state `sending`) so a crash between the spend and the record
 * cannot lose it; later steps wait on, collect, resume and show it.
 */
export const STILL_BATCH_STATES = [
  'sending',
  'sent',
  'done',
  'collected',
  'expired',
  'failed',
  'cancelled',
  'finish-now',
  'abandoned',
] as const
export type StillBatchRowState = (typeof STILL_BATCH_STATES)[number]
export const stillBatchStateEnum = pgEnum('still_batch_state', STILL_BATCH_STATES)

export interface StillBatchItem {
  slotId: string
  key: string
  briefHash: string
  route: StillRoute
}

export const stillBatches = pgTable(
  'still_batches',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: text('run_id').notNull(),
    batchName: text('batch_name'),
    model: text('model').notNull(),
    items: jsonb('items').$type<StillBatchItem[]>().notNull(),
    state: stillBatchStateEnum('state').notNull().default('sending'),
    ledgerId: text('ledger_id'),
    reservedUsd: usd('reserved_usd').notNull().default('0'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    collectedAt: timestamp('collected_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('still_batches_project_state_idx').on(t.projectId, t.state),
    index('still_batches_state_idx').on(t.state),
  ],
)

export type StillBatchRow = typeof stillBatches.$inferSelect

// ---------------------------------------------------------------------------
// Publish
// ---------------------------------------------------------------------------

export const publishRecords = pgTable(
  'publish_records',
  {
    id: id(),
    channelId: channelId().notNull(),
    targetType: publishTargetEnum('target_type').notNull(),
    /** projectId for a master, shortId for a Short. */
    targetId: text('target_id').notNull(),
    youtubeVideoId: text('youtube_video_id'),
    privacyStatus: privacyStatusEnum('privacy_status').notNull().default('private'),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    /**
     * Canva PNGs or JPEGs. The first is set via thumbnails.set; the rest are kept for
     * manual Test & Compare, which has no API (spec section 9).
     */
    uploadedThumbKeys: text('uploaded_thumb_keys')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`)
      .$type<Record<string, unknown>>(),
    status: publishStatusEnum('status').notNull().default('draft'),
    /**
     * Stamped by the atomic draft->uploading transition. This is what the
     * daily upload budget counts (spec section 9): uploads STARTED in the
     * current YouTube quota day — Pacific-midnight bounded, see
     * `quotaDayStartUtc` — whatever became of them afterwards.
     */
    uploadStartedAt: timestamp('upload_started_at', { withTimezone: true }),
    error: jsonb('error').$type<Record<string, unknown>>(),
    /** When the owner was reminded to start the manual thumbnail test. */
    testReminderSentAt: timestamp('test_reminder_sent_at', { withTimezone: true }),
    /** When the owner said the thumbnail test began. */
    testStartedAt: timestamp('test_started_at', { withTimezone: true }),
    /** When the owner said the thumbnail test ended. */
    testEndedAt: timestamp('test_ended_at', { withTimezone: true }),
    /** Decision 538: null means no link comment is wanted on this Short. */
    linkCommentStatus: linkCommentStatusEnum('link_comment_status'),
    linkCommentId: text('link_comment_id'),
    linkCommentError: text('link_comment_error'),
    linkCommentPostedAt: timestamp('link_comment_posted_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /**
     * The idempotency guard against double upload, for masters AND each Short
     * (spec section 5). publish-runner transitions draft->uploading with an
     * UPDATE ... WHERE status='draft' against this row.
     */
    unique('publish_records_target_key').on(t.targetType, t.targetId),
    index('publish_records_channel_idx').on(t.channelId),
  ],
)

/**
 * A master's thumbnail, generated or uploaded: the picture, its composite and
 * the title candidate it was planned with. At most three per record. Which
 * ones go on YouTube is the line-up (`publish_variants`); variant 1's composite
 * key reaches `publish_records.uploaded_thumb_keys`, which stays the only thing
 * the upload runner reads, through `syncOnVideo`.
 */
export const thumbnails = pgTable(
  'thumbnails',
  {
    id: id(),
    publishRecordId: text('publish_record_id')
      .notNull()
      .references(() => publishRecords.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    /** `generated` or `uploaded`. */
    source: text('source').$type<'generated' | 'uploaded'>().notNull(),
    state: text('state').$type<ThumbnailState>().notNull().default('ready'),
    idea: text('idea').$type<ThumbnailIdea>(),
    angle: text('angle').notNull().default(''),
    headline: text('headline').notNull().default(''),
    highlight: text('highlight').notNull().default(''),
    picture: jsonb('picture').$type<PictureBrief>(),
    claimIds: text('claim_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    depicts: text('depicts')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    pictureKey: text('picture_key'),
    previousPictureKey: text('previous_picture_key'),
    /**
     * Who the previous picture shows. `depicts` is who the stored picture shows,
     * not who the brief names: the two part ways once the owner rewrites the
     * brief, and they travel with their pictures.
     */
    previousDepicts: text('previous_depicts')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    composedKey: text('composed_key'),
    textSide: text('text_side').notNull().default('left'),
    warnings: jsonb('warnings')
      .notNull()
      .default(sql`'[]'::jsonb`)
      .$type<string[]>(),
    error: text('error'),
    /** The title candidate this thumbnail was planned with, if any. */
    pairedTitleId: text('paired_title_id').references((): AnyPgColumn => titleCandidates.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('thumbnails_record_idx').on(t.publishRecordId)],
)

/** A title the owner may put on a long-form video: one row per distinct wording. */
export const titleCandidates = pgTable(
  'title_candidates',
  {
    id: id(),
    publishRecordId: text('publish_record_id')
      .notNull()
      .references(() => publishRecords.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    origin: text('origin').$type<TitleOrigin>().notNull(),
    score: integer('score'),
    scoredAt: timestamp('scored_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('title_candidates_record_text_key').on(t.publishRecordId, sql`lower(${t.text})`),
  ],
)

/** One entry of a long-form video's line-up: a thumbnail and a title. Position 0 is what uploads. */
export const publishVariants = pgTable(
  'publish_variants',
  {
    id: id(),
    publishRecordId: text('publish_record_id')
      .notNull()
      .references(() => publishRecords.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    thumbnailId: text('thumbnail_id')
      .notNull()
      .references(() => thumbnails.id, { onDelete: 'restrict' }),
    titleId: text('title_id')
      .notNull()
      .references(() => titleCandidates.id, { onDelete: 'restrict' }),
    result: text('result').$type<TestResult>(),
    watchTimeShare: real('watch_time_share'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('publish_variants_record_position_key').on(t.publishRecordId, t.position),
    index('publish_variants_thumbnail_idx').on(t.thumbnailId),
    index('publish_variants_title_idx').on(t.titleId),
  ],
)

// ---------------------------------------------------------------------------
// Cost, runs, analytics
// ---------------------------------------------------------------------------

export const costLedger = pgTable(
  'cost_ledger',
  {
    id: id(),
    provider: providerEnum('provider').notNull(),
    operation: text('operation').notNull(),
    /** Null only for a spend that belongs to the workspace, not a channel. */
    channelId: channelId(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    estimatedUsd: usd('estimated_usd').notNull().default('0'),
    actualUsd: usd('actual_usd'),
    meta: jsonb('meta')
      .notNull()
      .default(sql`'{}'::jsonb`)
      .$type<Record<string, unknown>>(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('cost_ledger_provider_month_idx').on(t.provider, t.occurredAt),
    index('cost_ledger_project_idx').on(t.projectId),
    index('cost_ledger_channel_idx').on(t.channelId),
  ],
)

/** Mirror of Inngest run state so the activity drawer never depends on the
 * Inngest dashboard (spec section 12). */
export const runs = pgTable(
  'runs',
  {
    id: id(),
    /** Null for a cron run that belongs to no channel. */
    channelId: channelId(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    inngestRunId: text('inngest_run_id'),
    functionName: text('function_name').notNull(),
    stage: projectStageEnum('stage'),
    status: runStatusEnum('status').notNull().default('running'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    error: jsonb('error').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('runs_project_idx').on(t.projectId, t.status),
    /**
     * Unique, not merely indexed: the run-mirror middleware fires on every
     * step transition and upserts by this id. Without the constraint two
     * concurrent step hooks race and the drawer shows the same run twice.
     */
    uniqueIndex('runs_inngest_run_id_key').on(t.inngestRunId),
    index('runs_channel_idx').on(t.channelId),
  ],
)

export const runEvents = pgTable(
  'run_events',
  {
    id: id(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    stepId: text('step_id'),
    kind: text('kind').notNull(),
    message: text('message'),
    data: jsonb('data')
      .notNull()
      .default(sql`'{}'::jsonb`)
      .$type<Record<string, unknown>>(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('run_events_run_idx').on(t.runId, t.occurredAt)],
)

/**
 * Audition samples, cached so a voice is bought once.
 *
 * Spec section 10.1 puts these in R2 ("the audition sample files in R2 for
 * later comparison"), and the adapter writes them there when storage is
 * configured. This is where they live until it is: without a cache of some
 * kind, leaving the Settings screen and coming back means paying to hear the
 * same voice read the same sentence again, which is the opposite of what an
 * audition panel is for.
 *
 * Base64 WAV in a text column rather than `bytea`, because that is the form the
 * browser plays it from and the form it arrives in — decoding it here only to
 * re-encode it on the way out would be work for nobody.
 */
export const voiceAuditions = pgTable(
  'voice_auditions',
  {
    id: id(),
    provider: providerEnum('provider').notNull(),
    voiceId: text('voice_id').notNull(),
    /** Hash of the sample text: a different sentence is a different audition. */
    sampleHash: text('sample_hash').notNull(),
    audioBase64: text('audio_base64').notNull(),
    durationMs: integer('duration_ms').notNull(),
    costUsd: usd('cost_usd').notNull().default('0'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('voice_auditions_key').on(t.provider, t.voiceId, t.sampleHash),
    index('voice_auditions_recent_idx').on(t.createdAt),
  ],
)

export const analyticsSnapshots = pgTable(
  'analytics_snapshots',
  {
    id: id(),
    channelId: channelId().notNull(),
    videoId: text('video_id').notNull(),
    date: timestamp('date', { withTimezone: true }).notNull(),
    retentionCurve: jsonb('retention_curve').$type<{ pct: number; ratio: number }[]>(),
    ctrBySource: jsonb('ctr_by_source').$type<Record<string, number>>(),
    avgViewDurationSec: integer('avg_view_duration_sec'),
    views: integer('views'),
    rpm: usd('rpm'),
    shortsFeedStats: jsonb('shorts_feed_stats').$type<Record<string, number>>(),
    /** YouTube search terms for the snapshot's range, [{ term, views, minutes }]. */
    searchTerms: jsonb('search_terms').$type<{ term: string; views: number; minutes: number }[]>(),
    subscribersGained: integer('subscribers_gained'),
    likes: integer('likes'),
    comments: integer('comments'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('analytics_video_date_key').on(t.videoId, t.date),
    index('analytics_snapshots_channel_idx').on(t.channelId),
  ],
)

/**
 * One frozen search report per video per checkpoint (7, 28 or 90 days). The
 * row is pending while the report waits for its data (or for a deferred model
 * or rank step) and frozen once written; a frozen report never changes.
 */
export const searchReports = pgTable(
  'search_reports',
  {
    id: id(),
    channelId: channelId().notNull(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    videoId: text('video_id').notNull(),
    checkpoint: integer('checkpoint').notNull(),
    state: text('state').$type<'pending' | 'frozen'>().notNull().default('pending'),
    modelAttempts: integer('model_attempts').notNull().default(0),
    rankAttempts: integer('rank_attempts').notNull().default(0),
    report: jsonb('report').$type<SearchReport>(),
    frozenAt: timestamp('frozen_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('search_reports_video_checkpoint_key').on(t.videoId, t.checkpoint),
    index('search_reports_channel_idx').on(t.channelId),
    index('search_reports_project_idx').on(t.projectId),
    check('search_reports_state_check', sql`${t.state} in ('pending', 'frozen')`),
  ],
)

/** A manual VidIQ rank check of one keyword against one video. */
export const searchRankChecks = pgTable(
  'search_rank_checks',
  {
    id: id(),
    channelId: channelId().notNull(),
    videoId: text('video_id').notNull(),
    keyword: text('keyword').notNull(),
    /** Null means "not in the top 20". */
    position: integer('position'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('search_rank_checks_video_idx').on(t.videoId)],
)

/** A search term the owner dismissed from the suggestions, per channel. */
export const searchTermDismissals = pgTable(
  'search_term_dismissals',
  {
    id: id(),
    channelId: channelId().notNull(),
    termKey: text('term_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('search_term_dismissals_key').on(t.channelId, t.termKey)],
)

/** One applied research threshold for a channel; absent means the default. */
export const researchTuning = pgTable(
  'research_tuning',
  {
    id: id(),
    channelId: channelId().notNull(),
    /** A key of `ResearchThresholds`. */
    key: text('key').notNull(),
    value: numeric('value', { mode: 'number' }).notNull(),
    previous: numeric('previous', { mode: 'number' }),
    evidence: text('evidence').notNull().default(''),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('research_tuning_channel_key').on(t.channelId, t.key)],
)

/** A threshold suggestion the owner dismissed, with the support it had then. */
export const researchSuggestionDismissals = pgTable(
  'research_suggestion_dismissals',
  {
    id: id(),
    channelId: channelId().notNull(),
    key: text('key').notNull(),
    direction: text('direction').$type<'raise' | 'lower'>().notNull(),
    supportAtDismissal: integer('support_at_dismissal').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('research_suggestion_dismissals_key').on(t.channelId, t.key, t.direction),
    check(
      'research_suggestion_dismissals_direction_check',
      sql`${t.direction} in ('raise', 'lower')`,
    ),
  ],
)

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
//
// There are deliberately no users/accounts/sessions tables. Auth.js runs with
// the JWT session strategy: the app has exactly one allowlisted account
// (OWNER_EMAIL), so a sessions table would store one row and buy nothing,
// while a database adapter would force proxy.ts onto the Node runtime just to
// read it. This also keeps the schema exactly to the tables spec section 5
// names.

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const casesRelations = relations(cases, ({ many }) => ({
  projects: many(projects),
}))

export const projectsRelations = relations(projects, ({ one, many }) => ({
  case: one(cases, { fields: [projects.caseId], references: [cases.id] }),
  dossier: one(dossiers),
  scripts: many(scripts),
  voiceTakes: many(voiceTakes),
  shotSlots: many(shotSlots),
  castMembers: many(castMembers),
  projectSets: many(projectSets),
  timelines: many(timelines),
  renders: many(renders),
  shorts: many(shorts),
  runs: many(runs),
}))

export const dossiersRelations = relations(dossiers, ({ one, many }) => ({
  project: one(projects, { fields: [dossiers.projectId], references: [projects.id] }),
  claims: many(claims),
}))

export const claimsRelations = relations(claims, ({ one, many }) => ({
  dossier: one(dossiers, { fields: [claims.dossierId], references: [dossiers.id] }),
  refs: many(claimRefs),
}))

export const scriptsRelations = relations(scripts, ({ one, many }) => ({
  project: one(projects, { fields: [scripts.projectId], references: [projects.id] }),
  chapters: many(chapters),
}))

export const chaptersRelations = relations(chapters, ({ one, many }) => ({
  script: one(scripts, { fields: [chapters.scriptId], references: [scripts.id] }),
  edits: many(scriptEdits),
  claimRefs: many(claimRefs),
  voiceTakes: many(voiceTakes),
  shotSlots: many(shotSlots),
}))

export const runsRelations = relations(runs, ({ one, many }) => ({
  project: one(projects, { fields: [runs.projectId], references: [projects.id] }),
  events: many(runEvents),
}))

export const runEventsRelations = relations(runEvents, ({ one }) => ({
  run: one(runs, { fields: [runEvents.runId], references: [runs.id] }),
}))

/**
 * A cited news article's own declared metadata (decision 257).
 *
 * Keyed by normalised URL rather than by project or slot, because an article's
 * byline and publication date are fixed the moment it is published: one piece
 * can back several claims, several shots and several films, and reading it
 * twice is waste. The row is the cache AND the audit trail for what a headline
 * card put on screen.
 *
 * `provenance` records, per field, whether the value came from the page's
 * JSON-LD, its Open Graph tags, its title, the domain, an archive snapshot or
 * the owner. The board shows it, so "the outlet was guessed from the hostname"
 * is visible rather than hidden behind a confident-looking card.
 */
export const articleSources = pgTable('article_sources', {
  /** The normalised URL: no scheme case, no www., no fragment, no tracking. */
  url: text('url').primaryKey(),
  outlet: text('outlet'),
  headline: text('headline'),
  author: text('author'),
  /** Day precision, as text: the card shows a date, never a time or a zone. */
  publishedAt: text('published_at'),
  /** The standfirst, stored always and rendered only when the brief asks. */
  description: text('description'),
  provenance: jsonb('provenance')
    .notNull()
    .default(sql`'{}'::jsonb`)
    .$type<Record<string, string>>(),
  status: articleStatusEnum('status').notNull().default('failed'),
  failureReason: text('failure_reason'),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/**
 * A real X post shown on screen as a card (decision 284), `articleSources`'s
 * twin for a social citation.
 *
 * Keyed by the post's normalised address rather than by project or slot,
 * because one post can back several claims, shots and films, and its words
 * do not change after posting. The row is the cache AND the audit trail for
 * what a social card put on screen.
 *
 * `provenance` records, per field, whether the value came from X's public
 * reader (`'oembed'`) or the owner (`'manual'`). Unlike `articleSources`,
 * whose fetch skips the whole row once it is manual, here the correction is
 * per field: `recordSocialPost` (packages/db/src/social-posts.ts) keeps
 * whichever fields the owner corrected and takes the reader's value for the
 * rest, so a post the owner has not touched at all still benefits from a
 * later, better read.
 */
export const socialPosts = pgTable('social_posts', {
  /** `https://x.com/i/status/<id>`: the primary key. */
  url: text('url').primaryKey(),
  platform: text('platform').notNull().default('x'),
  postId: text('post_id').notNull(),
  /** As X shows it, case kept, no `@`. */
  handle: text('handle'),
  authorName: text('author_name'),
  /** Verbatim. Never truncated: an excerpt is a separate, visible choice. */
  text: text('text'),
  /** Day precision, as text: the card shows a date, never a time or a zone. */
  postedAt: text('posted_at'),
  /** A trailing t.co/pic.twitter.com link was stripped from the text. */
  endedWithMediaLink: boolean('ended_with_media_link').notNull().default(false),
  provenance: jsonb('provenance')
    .notNull()
    .default(sql`'{}'::jsonb`)
    .$type<Record<string, string>>(),
  status: socialPostStatusEnum('status').notNull().default('failed'),
  failureReason: text('failure_reason'),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

// ---------------------------------------------------------------------------
// Inferred row types
// ---------------------------------------------------------------------------

export type ChannelRow = typeof channels.$inferSelect
export type BibleVersionRow = typeof channelBibles.$inferSelect
export type BibleDraftRow = typeof bibleDrafts.$inferSelect
export type WorkspaceRow = typeof workspace.$inferSelect
export type YoutubeConnectionRow = typeof youtubeConnections.$inferSelect
export type CaseRow = typeof cases.$inferSelect
export type NewCase = typeof cases.$inferInsert
export type ProjectRow = typeof projects.$inferSelect
export type NewProject = typeof projects.$inferInsert
export type ClaimRow = typeof claims.$inferSelect
export type ResearchDocumentRow = typeof researchDocuments.$inferSelect
export type NewResearchDocument = typeof researchDocuments.$inferInsert
export type DossierDocumentRow = typeof dossierDocuments.$inferSelect
export type ClaimSupportRow = typeof claimSupports.$inferSelect
export type ChapterRow = typeof chapters.$inferSelect
export type ScriptRow = typeof scripts.$inferSelect
export type ScriptEditRow = typeof scriptEdits.$inferSelect
export type ClaimRefRow = typeof claimRefs.$inferSelect
export type ScriptStatus = (typeof scriptStatusEnum.enumValues)[number]
export type EditType = (typeof editTypeEnum.enumValues)[number]
export type VoiceTakeRow = typeof voiceTakes.$inferSelect
export type VoiceAuditionRow = typeof voiceAuditions.$inferSelect
export type ShotSlotRow = typeof shotSlots.$inferSelect
export type AssetRow = typeof assets.$inferSelect
export type MotionReferenceRow = typeof motionReferences.$inferSelect
export type ReferenceReadState = (typeof referenceReadStateEnum.enumValues)[number]
export type ChannelExemplarRow = typeof channelExemplars.$inferSelect
export type MotionDerivationRow = typeof motionDerivations.$inferSelect
export type MotionVerdictRow = typeof motionVerdicts.$inferSelect
export type TimelineRow = typeof timelines.$inferSelect
export type RenderRow = typeof renders.$inferSelect
export type ShortRow = typeof shorts.$inferSelect
export type TalkingPointSetRow = typeof talkingPointSets.$inferSelect
export type PublishRecordRow = typeof publishRecords.$inferSelect
export type ThumbnailRow = typeof thumbnails.$inferSelect
export type ProviderCredentialRow = typeof providerCredentials.$inferSelect
export type CostLedgerRow = typeof costLedger.$inferSelect
export type RunRow = typeof runs.$inferSelect
export type RunEventRow = typeof runEvents.$inferSelect
export type AnalyticsSnapshotRow = typeof analyticsSnapshots.$inferSelect
export type SearchReportRow = typeof searchReports.$inferSelect
export type SearchRankCheckRow = typeof searchRankChecks.$inferSelect
export type ResearchTuningRow = typeof researchTuning.$inferSelect
export type ArticleSourceRow = typeof articleSources.$inferSelect
export type NewArticleSource = typeof articleSources.$inferInsert
export type SocialPostRow = typeof socialPosts.$inferSelect
export type NewSocialPost = typeof socialPosts.$inferInsert
export type ProjectStage = (typeof projectStageEnum.enumValues)[number]
export type StageStatus = (typeof stageStatusEnum.enumValues)[number]
export type RunStatus = (typeof runStatusEnum.enumValues)[number]
export type CaseStatus = (typeof caseStatusEnum.enumValues)[number]
export type ClaimConfidence = (typeof claimConfidenceEnum.enumValues)[number]
export type ClaimSourceType = (typeof sourceTypeEnum.enumValues)[number]

export const CLAIM_CONFIDENCES = claimConfidenceEnum.enumValues
export const CLAIM_SOURCE_TYPES = sourceTypeEnum.enumValues
