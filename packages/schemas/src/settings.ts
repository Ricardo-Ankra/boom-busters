import { z } from 'zod'
import { CHAPTER_MARKINGS } from './formats'
import { DEFAULT_MOTION_IDENTITY, MotionIdentitySchema } from './motion-identity'
import { ThumbnailSettingsSchema } from './thumbnails'

/**
 * The single-row `settings` table (build spec section 4) plus the Brand Kit
 * tokens (section 10). Everything behavioural lives here rather than in env,
 * so changing a model, a budget or the brand never needs a redeploy.
 */

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export const LLM_PROVIDERS = ['anthropic', 'openai', 'google'] as const
export const LlmProviderSchema = z.enum(LLM_PROVIDERS)
export type LlmProvider = z.infer<typeof LlmProviderSchema>

export const PROVIDERS = [
  'anthropic',
  'openai',
  'google',
  'elevenlabs',
  'pexels',
  'pixabay',
  'fal',
  'hosted-alignment',
  /** YouTube research for a channel's bible (read-only). Not an LLM provider. */
  'vidiq',
] as const
export const ProviderSchema = z.enum(PROVIDERS)
export type Provider = z.infer<typeof ProviderSchema>

export const LLM_TASKS = [
  'research',
  'scripting',
  'editing',
  'shotlist',
  'metadata',
  'digest',
  /** The per-film Director's Book (decision 252): one call, drafting tier. */
  'direction',
  /** One call per graphic slot (decision 289): what it shows, its layout and its motion. */
  'graphics',
  /** The critic that reviews a rendered graphic (spec 2026-11-04, section 10.4): a cheaper model than the designer. */
  'critic',
  /** Drafting a channel's bible, one section at a time, and digesting its research. */
  'bible',
] as const
export const LlmTaskSchema = z.enum(LLM_TASKS)
export type LlmTask = z.infer<typeof LlmTaskSchema>

/**
 * Short model names written by M1 and M2, mapped to the wire ids the adapters
 * use from M3 onward.
 *
 * The list of valid models now lives on each `LLMProvider` adapter (build spec
 * section 6), which this package cannot import — `providers` depends on
 * `schemas`, not the other way round. What remains here is the one thing the
 * adapters cannot supply: a translation for settings rows already sitting in
 * the database. Without it, a console that has been running since M1 would
 * boot with `modelRouting.research.model = 'opus'`, and the router's pre-flight
 * would refuse every research task on a model it has never heard of.
 */
export const LEGACY_MODEL_IDS: Record<LlmProvider, Record<string, string>> = {
  anthropic: {
    opus: 'claude-opus-5',
    sonnet: 'claude-sonnet-5',
    haiku: 'claude-haiku-4-5-20251001',
  },
  openai: {},
  /**
   * `gemini-3-pro` and `gemini-3-flash` were never real. They were written from
   * assumption in M3 and nothing pointed a live key at them until M4, when the
   * Verify button reported a perfectly good key as refused — a 404 for a model
   * that does not exist, presented as "the key was refused".
   *
   * Mapped rather than merely deleted, because a settings row saved while they
   * were on offer would otherwise fail at the router's pre-flight, and this is
   * exactly what that mapping exists for.
   */
  google: {
    'gemini-3-pro': 'gemini-pro-latest',
    'gemini-3-flash': 'gemini-3.6-flash',
    // Retired for new API keys: listed by `GET /models`, then 404 on use.
    'gemini-2.5-pro': 'gemini-pro-latest',
    'gemini-2.5-flash': 'gemini-3.6-flash',
  },
}

/** The stored name brought forward, or the name unchanged if it is current. */
export function canonicalModelId(provider: LlmProvider, model: string): string {
  return LEGACY_MODEL_IDS[provider][model] ?? model
}

// ---------------------------------------------------------------------------
// Model routing
// ---------------------------------------------------------------------------

export const ModelRefSchema = z.object({
  provider: LlmProviderSchema,
  model: z.string().min(1),
})
export type ModelRef = z.infer<typeof ModelRefSchema>

/**
 * Where still images are generated (decision 208). Routed like the LLM tasks
 * — the model used to be a constant inside each adapter, and the provider was
 * picked by which key happened to exist, which meant the one visual model in
 * the pipeline was the one model the human could not choose.
 */
export const STILL_PROVIDERS = ['google', 'fal'] as const
export const StillProviderSchema = z.enum(STILL_PROVIDERS)
export type StillProvider = z.infer<typeof StillProviderSchema>

export const StillRouteSchema = z.object({
  provider: StillProviderSchema,
  model: z.string().min(1),
})
export type StillRoute = z.infer<typeof StillRouteSchema>

/**
 * Retired still-model ids, folded forward on read exactly like
 * `LEGACY_MODEL_IDS` (decision 211). The Imagen ids were offered for two
 * days before the key's own `ListModels` proved Google no longer serves any
 * `imagen-*` model on this API — a routing that stored one would otherwise
 * refuse every visuals run at pre-flight. The preview id is the same model
 * renamed at GA.
 */
export const LEGACY_STILL_MODEL_IDS: Record<string, string> = {
  'gemini-3-pro-image-preview': 'gemini-3-pro-image',
  'imagen-3.0-generate-002': 'gemini-2.5-flash-image',
  'imagen-4.0-generate-001': 'gemini-2.5-flash-image',
  'imagen-4.0-fast-generate-001': 'gemini-2.5-flash-image',
}

/** The stored still model brought forward, or unchanged if it is current. */
export function canonicalStillModelId(model: string): string {
  return LEGACY_STILL_MODEL_IDS[model] ?? model
}

/**
 * Where "Build the set" draws its contact sheet (decision 275): one 4K image
 * of a room from four sides. Gemini 3 Pro Image by default, because the
 * consistency of four views in one pass is the whole point of it.
 */
export const DEFAULT_SET_SHEET_ROUTE: StillRoute = {
  provider: 'google',
  model: 'gemini-3-pro-image',
}

/** Where generated thumbnails are painted: the same generator as the set sheet. */
export const DEFAULT_THUMBNAIL_ROUTE: StillRoute = {
  provider: 'google',
  model: 'gemini-3-pro-image',
}

// ---------------------------------------------------------------------------
// Model prices (decision 288)
// ---------------------------------------------------------------------------

/**
 * The owner's own price for a model, by `provider:modelId`.
 *
 * List endpoints return no prices, so a model the code has never priced is
 * charged at its family's rate, or cannot run at all. This is where the
 * owner writes the real rate. It lives in settings, not the model cache,
 * because it is a choice and must survive every refresh.
 */
export const LlmPriceOverrideSchema = z.object({
  inputPerMTok: z.number().positive(),
  outputPerMTok: z.number().positive(),
  cachedInputPerMTok: z.number().positive().optional(),
})
export type LlmPriceOverride = z.infer<typeof LlmPriceOverrideSchema>

export const ImagePriceOverrideSchema = z.object({
  pricePerImage: z.number().positive(),
  pricesBySize: z
    .object({
      '1K': z.number().positive(),
      '2K': z.number().positive(),
      '4K': z.number().positive(),
    })
    .partial()
    .optional(),
})
export type ImagePriceOverride = z.infer<typeof ImagePriceOverrideSchema>

export const ModelPricesSchema = z.object({
  llm: z.record(z.string(), LlmPriceOverrideSchema).default({}),
  image: z.record(z.string(), ImagePriceOverrideSchema).default({}),
})
export type ModelPrices = z.infer<typeof ModelPricesSchema>

export const EMPTY_MODEL_PRICES: ModelPrices = { llm: {}, image: {} }

export function modelPriceKey(provider: string, modelId: string): string {
  return `${provider}:${modelId}`
}

/**
 * The graphics designer's default (decision 289): the most capable model,
 * because a graphic is composed whole in one call and nothing downstream
 * improves it. A row stored before the route existed reads this.
 */
export const DEFAULT_GRAPHICS_ROUTE = { provider: 'anthropic', model: 'claude-opus-5-5' } as const

/**
 * The bible drafter's default: the scripting tier (spec 4.7), the same model
 * the default settings give scripting. A row stored before the route existed
 * reads this.
 */
export const DEFAULT_BIBLE_ROUTE = { provider: 'anthropic', model: 'claude-sonnet-5' } as const

/**
 * The critic's default (spec 2026-11-04, section 12.2, the owner's ruling):
 * a cheaper, vision-capable model than the designer, since it judges and
 * names fixes while the designer makes them. A row stored before the route
 * existed reads this.
 */
export const DEFAULT_CRITIC_ROUTE = { provider: 'anthropic', model: 'claude-sonnet-5' } as const

export const ModelRoutingSchema = z.object({
  research: ModelRefSchema,
  scripting: ModelRefSchema,
  editing: ModelRefSchema,
  shotlist: ModelRefSchema,
  metadata: ModelRefSchema,
  digest: ModelRefSchema,
  direction: ModelRefSchema,
  graphics: ModelRefSchema.default(DEFAULT_GRAPHICS_ROUTE),
  critic: ModelRefSchema.default(DEFAULT_CRITIC_ROUTE),
  bible: ModelRefSchema.default(DEFAULT_BIBLE_ROUTE),
  /** The still-image generator — not an LLM task, but routed where the others are. */
  stills: StillRouteSchema,
  /**
   * Where a still that shows a cast member goes instead (decision 253,
   * amended). Holding a real face and inventing an empty boardroom are
   * different jobs at different prices: the natively multimodal models keep
   * a likeness best, while a plain room costs less from a cheaper generator.
   *
   * Null means there is no split and `stills` generates everything, which is
   * the behaviour every project had before this existed. A still counts as
   * showing a cast member only when the cast actually holds a photograph of
   * someone it depicts, because that is what makes a likeness possible at
   * all — a name the cast has never seen is a plain still.
   */
  stillsLikeness: StillRouteSchema.nullable(),
  /** The contact-sheet generator (decision 275); a row stored before it reads the default. */
  setSheet: StillRouteSchema.default(DEFAULT_SET_SHEET_ROUTE),
  /** The generated-thumbnail painter; a row stored before it reads the default. */
  thumbnails: StillRouteSchema.default(DEFAULT_THUMBNAIL_ROUTE),
})
export type ModelRouting = z.infer<typeof ModelRoutingSchema>

/**
 * Optional cross-provider fallback chain used after in-provider tier
 * downgrade fails (build spec section 6).
 */
export const FallbackChainSchema = z.array(LlmProviderSchema).max(2)

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

/**
 * One narrator, by decision (2026-08-14): ElevenLabs.
 *
 * Three vendors were built and two were removed. Google Cloud TTS (Chirp) read
 * identical text identically, which made every repair a text edit; Gemini TTS
 * was an LLM performing each request independently, so the style drifted
 * between paragraphs, between edits, and between calls — and its Tier 1 quota
 * was 200 requests a *day*. ElevenLabs is the one vendor with real per-take
 * control: audio tags for expression, pause tags, respellings for
 * pronunciation, and sampling that makes "another take" a genuine second
 * performance. The list stays a list so nothing downstream special-cases the
 * count, but it is a list of one on purpose.
 */
export const TTS_PROVIDERS = ['elevenlabs'] as const
export const TtsProviderSchema = z.enum(TTS_PROVIDERS)
export type TtsProvider = z.infer<typeof TtsProviderSchema>

/**
 * Which account a TTS provider spends against. ElevenLabs is its own account
 * and maps to itself; the record shape survives from the multi-vendor era so
 * the ledger keeps resolving spend the same way.
 */
export const TTS_CREDENTIAL_PROVIDER: Record<TtsProvider, Provider> = {
  elevenlabs: 'elevenlabs',
}

/** The reverse: which narrator a stored `provider` column refers to. */
export function ttsProviderFromCredential(provider: Provider): TtsProvider | undefined {
  return (Object.keys(TTS_CREDENTIAL_PROVIDER) as TtsProvider[]).find(
    (tts) => TTS_CREDENTIAL_PROVIDER[tts] === provider,
  )
}

/**
 * How a term the model cannot be trusted to say is to be said (spec section 6).
 *
 * This subject matter is full of them — Wirecard, Theranos, Ponzi, Sarbanes-Oxley,
 * the names of foreign regulators — and a narrator that mispronounces the
 * company halfway through a fifteen-minute video is not fixable by editing.
 *
 * Channel-wide rather than per-project: the pronunciation of "Wirecard" is a
 * property of the narrator, not of one video, and re-entering the list per
 * project is how it ends up inconsistent between them.
 */
export const PhonemeHintSchema = z.object({
  /** The written form as it appears in the script. Matched whole-word, case-insensitively. */
  term: z.string().min(1),
  /** How to say it: IPA in slashes, or a plain respelling like "VEER-card". */
  hint: z.string().min(1),
})
export type PhonemeHint = z.infer<typeof PhonemeHintSchema>

/**
 * Only the hints whose term actually appears in this paragraph.
 *
 * **Shared vocabulary, deliberately.** Two places have to agree about which
 * hints apply to a paragraph: the adapter, which sends them to the vendor, and
 * `takeIdempotencyKey`, which folds them into the take's identity so that
 * changing one re-reads the paragraphs it touches. If those two disagreed, a
 * take's key would claim a set of pronunciations the request never carried.
 *
 * A word boundary is wrong at the edges for terms that start or end in punctuation —
 * "S&P 500" and "Sarbanes-Oxley" are both real hint terms in this subject
 * matter — so the boundaries are asserted against letters and digits directly.
 */
export function matchedHints(text: string, hints: readonly PhonemeHint[]): readonly PhonemeHint[] {
  return hints.filter((hint) => {
    const term = hint.term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![\\p{L}\\p{N}])${term}(?![\\p{L}\\p{N}])`, 'giu').test(text)
  })
}

/**
 * The narration voice. Build spec section 4 calls this `settings.tts` and
 * section 10 calls it `brandKit.voice`; they describe the same fields. It is
 * stored once, here, and projected into the Brand Kit snapshot by
 * `resolveBrandKit()` so the two can never drift.
 *
 * **There is no `locked` flag**, which spec §4 and §11.3 both ask for. It was
 * built, used, and removed: a single-user console has no one to protect the
 * narrator from, so the lock only ever fired on its owner — and it fired on the
 * one screen whose whole purpose is trying voices against each other. What it
 * was guarding against (swapping a brand asset by accident) is a one-press
 * change on a screen you have to navigate to, next to a plain statement of
 * which voice is current. Zod strips the field from any settings row that still
 * carries it.
 */
/**
 * Eleven v3's stability control, which is a three-way choice rather than a
 * slider: the model accepts exactly 0.0, 0.5 and 1.0, and ElevenLabs names
 * them. Creative performs hardest and follows audio tags most eagerly;
 * Robust holds the delivery steadiest between paragraphs and takes; Natural
 * is the middle and the default.
 *
 * A settings field rather than an adapter constant because it changes how
 * every paragraph is *spoken* — which is the pacing lesson again: anything
 * with that property must also live in the take fingerprint, or changing it
 * is a silent no-op on a re-run.
 */
export const STABILITY_TIERS = ['creative', 'natural', 'robust'] as const
export const StabilityTierSchema = z.enum(STABILITY_TIERS)
export type StabilityTier = z.infer<typeof StabilityTierSchema>

const VoiceConfigShape = z.object({
  provider: TtsProviderSchema.default('elevenlabs'),
  voiceId: z.string(),
  stability: StabilityTierSchema.default('natural'),
  /**
   * Beyond the five fields section 10 lists, because it belongs to the same
   * decision and nothing else owns it: a hint list is only meaningful next to
   * the voice that will read from it.
   */
  phonemeHints: z.array(PhonemeHintSchema).max(200).default([]),
})

/**
 * Wrapped in a preprocess because the production settings row predates the
 * one-narrator decision: a row saved under `gemini` or `google-cloud-tts`
 * must parse rather than take the app down, and its voice id ("Charon") names
 * a voice ElevenLabs has never heard of. Coercing the provider *and blanking
 * the voice* turns the stored row into the honest state — no narrator chosen
 * yet — which the first-run checklist and the voice tab both already know how
 * to prompt about. Silently keeping the old voice id would instead surface as
 * a vendor 404 halfway through a paid run.
 */
export const VoiceConfigSchema = z.preprocess((raw) => {
  if (raw !== null && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    if (record['provider'] !== undefined && record['provider'] !== 'elevenlabs') {
      return { ...record, provider: 'elevenlabs', voiceId: '' }
    }
  }
  return raw
}, VoiceConfigShape)
export type VoiceConfig = z.infer<typeof VoiceConfigShape>

// ---------------------------------------------------------------------------
// Brand Kit (build spec section 10)
// ---------------------------------------------------------------------------

const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb hex colour')

export const TypeRoleSchema = z.object({
  family: z.string().min(1),
  weight: z.number().int().min(100).max(900),
  sizeScale: z.number().min(0.5).max(3),
  letterSpacing: z.number().min(-0.1).max(0.5),
  transform: z.enum(['none', 'uppercase', 'capitalize']).default('none'),
})
export type TypeRole = z.infer<typeof TypeRoleSchema>

export const BrandTypographySchema = z.object({
  heading: TypeRoleSchema,
  title: TypeRoleSchema,
  body: TypeRoleSchema,
  /** Tabular lining numerals for charts and money amounts. */
  numbers: TypeRoleSchema,
  captions: TypeRoleSchema,
})

export const BrandColorsSchema = z.object({
  primary: HexColor,
  accent: HexColor,
  background: HexColor,
  surface: HexColor,
  textPrimary: HexColor,
  textSecondary: HexColor,
  /** Ordered and colour-blind safe. */
  chartSeries: z.array(HexColor).min(3).max(12),
  captionHighlight: HexColor,
  semantic: z.object({ collapse: HexColor, recovery: HexColor }),
})
export type BrandColors = z.infer<typeof BrandColorsSchema>

/**
 * The compositor's colour grade on photographic slots (decision 287). Image
 * prompts carry no grade, grain or colour code; the film is graded once, here.
 * Optional in the schema on purpose: a timeline compiled before grades
 * existed has none and renders exactly as it did, while `resolveBrandKit`
 * gives every new compile the house default.
 */
export const GRADE_PRESETS = ['none', 'muted', 'strong'] as const
export type GradePreset = (typeof GRADE_PRESETS)[number]

/**
 * The ground the motion graphics sit on: the film's flat colour, or a paper
 * texture. Optional on purpose: a look stored before the field reads as flat.
 */
export const GRAPHIC_GROUNDS = ['flat', 'paper'] as const
export type GraphicGround = (typeof GRAPHIC_GROUNDS)[number]

export const BrandLookSchema = z.object({
  logoR2Key: z.string().nullable().default(null),
  graphicGround: z.enum(GRAPHIC_GROUNDS).optional(),
  watermarkPlacement: z.enum(['none', 'tl', 'tr', 'bl', 'br']).default('br'),
  grainPreset: z.enum(['none', 'subtle', 'film', 'heavy']).default('subtle'),
  gradePreset: z.enum(GRADE_PRESETS).optional(),
  lowerThirdVariant: z.enum(['bar', 'stack', 'minimal']).default('bar'),
  /**
   * `picture` (decision 572) is the number, a bold title and a picture from the
   * chapter. `seal` (decision 587) is the number in a banknote seal beside a
   * bold title. The others draw the channel's card exemplar, and choose the
   * plain card it falls back to.
   */
  chapterCardVariant: z.enum(['full', 'corner', 'minimal', 'picture', 'seal']).default('full'),
  /** How a film marks its chapters unless its format chooses otherwise. */
  chapterMarking: z.enum(CHAPTER_MARKINGS).default('cards'),
})

/** The cards the app draws itself, number and all, in place of the channel's design. */
export const drawsNumberedCard = (
  variant: z.infer<typeof BrandLookSchema>['chapterCardVariant'],
): boolean => variant === 'picture' || variant === 'seal'

export const BrandMusicSchema = z.object({
  longFormStyle: z.string().default('documentary-tension'),
  shortsStyle: z.string().default('driving'),
  bedGainDb: z.number().min(-60).max(0).default(-25),
  duckDepthDb: z.number().min(-40).max(0).default(-12),
})

/**
 * The channel's own pick from the shared music library: the bed a new film
 * starts with. Null, or a bed since deleted, falls back to the newest track.
 * Kept out of the Brand Kit on purpose: the Brand Kit is snapshotted into
 * every timeline, and the bed a timeline uses is already in `music.r2Key`.
 */
export const ChannelMusicSchema = z.object({
  defaultBedId: z.string().min(1).nullable().default(null),
})
export type ChannelMusic = z.infer<typeof ChannelMusicSchema>

/** Stored form: no `voice`, which is projected in from `settings.tts`. */
export const BrandKitStoredSchema = z.object({
  typography: BrandTypographySchema,
  colors: BrandColorsSchema,
  look: BrandLookSchema,
  music: BrandMusicSchema,
})
export type BrandKitStored = z.infer<typeof BrandKitStoredSchema>

/**
 * Resolved form: what a timeline snapshots at compile time (section 8.2).
 * `look.logoUrl` exists ONLY here, written by the materialisers from
 * `logoR2Key` (decision 268): the canonical timeline and the settings row
 * carry the key alone, because a presigned URL expires.
 */
export const BrandKitTokensSchema = BrandKitStoredSchema.extend({
  voice: VoiceConfigSchema,
  look: BrandLookSchema.extend({ logoUrl: z.string().min(1).optional() }),
  /**
   * The channel's name and handle, for the wordmark the compositions draw.
   * Optional on purpose: a timeline compiled before this field renders the
   * Boom & Busters wordmark exactly as it did.
   */
  identity: z.object({ name: z.string(), handle: z.string().nullable() }).optional(),
})
export type BrandKitTokens = z.infer<typeof BrandKitTokensSchema>

// ---------------------------------------------------------------------------
// Budgets, render, publish
// ---------------------------------------------------------------------------

export const MonthKeySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'must be a YYYY-MM month key')

/**
 * Headroom the human granted at a budget gate (build spec section 6). Stored
 * with the month it applies to, so it expires on its own at the month
 * boundary — an overage approved in March must not quietly raise April's cap.
 */
export const BudgetOverageSchema = z.object({
  month: MonthKeySchema,
  usd: z.number().min(0),
  approvedAt: z.iso.datetime().optional(),
})
export type BudgetOverage = z.infer<typeof BudgetOverageSchema>

/**
 * One number, deliberately.
 *
 * Spec §4 asks for a per-provider cap matrix and a kill switch, and both were
 * built, shipped, and removed by decision (2026-08-13): nine numbers to keep
 * plausible is administration, and the user of a single-user console does not
 * need protecting from themselves provider by provider. What the machinery was
 * actually for — a runaway paid fan-out cannot empty a card — survives intact
 * as a single ceiling on total monthly spend, enforced by the same guard, with
 * the same parking behaviour when a run would cross it.
 *
 * There is no separate kill switch because the ceiling already is one: set it
 * to zero and every priced call parks. `.catch(100)` rather than `.default`,
 * because the production settings row predates this shape and a parse failure
 * here would take the whole app down over a budget field.
 */
export const BudgetsSchema = z.object({
  monthlyCeilingUsd: z.number().min(0).catch(100),
  /** Headroom granted at a budget gate. Expires with its month. */
  approvedOverage: BudgetOverageSchema.optional(),
})
export type Budgets = z.infer<typeof BudgetsSchema>

export const BudgetsPatchSchema = z.object({
  monthlyCeilingUsd: z.number().min(0).optional(),
  approvedOverage: BudgetOverageSchema.nullable().optional(),
})
export type BudgetsPatch = z.infer<typeof BudgetsPatchSchema>

export const DEFAULT_VIDIQ_MONTHLY_CREDIT_CAP = 1000

export const VidiqSettingsSchema = z.object({
  monthlyCreditCap: z.number().int().min(0).max(100000).catch(DEFAULT_VIDIQ_MONTHLY_CREDIT_CAP),
})
export type VidiqSettings = z.infer<typeof VidiqSettingsSchema>

export const VidiqSettingsPatchSchema = z.object({
  monthlyCreditCap: z.number().int().min(0).max(100000).optional(),
})

/**
 * Settings that belong to the whole workspace rather than one channel: model
 * price overrides and the monthly budget.
 */
export const WorkspaceSettingsSchema = z.object({
  modelPrices: ModelPricesSchema.default({ llm: {}, image: {} }),
  budgets: BudgetsSchema.default({ monthlyCeilingUsd: 100 }),
  /**
   * VidIQ bills in credits, not dollars, so its cap is its own number. `.catch`
   * on both levels so a stored row that predates it, or holds a bad value,
   * still parses.
   */
  vidiq: VidiqSettingsSchema.catch({ monthlyCreditCap: DEFAULT_VIDIQ_MONTHLY_CREDIT_CAP }),
})
export type WorkspaceSettings = z.infer<typeof WorkspaceSettingsSchema>

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  modelPrices: { llm: {}, image: {} },
  // The sum of the old per-provider defaults was $60/month; $100 leaves the
  // same order of magnitude with headroom for a real production month.
  budgets: { monthlyCeilingUsd: 100 },
  vidiq: { monthlyCreditCap: DEFAULT_VIDIQ_MONTHLY_CREDIT_CAP },
}

export const WorkspaceSettingsPatchSchema = z
  .object({
    modelPrices: ModelPricesSchema.optional(),
    budgets: BudgetsPatchSchema.optional(),
    vidiq: VidiqSettingsPatchSchema.optional(),
    // Strict, so a channel key sent here is refused rather than dropped.
  })
  .strict()
export type WorkspaceSettingsPatch = z.infer<typeof WorkspaceSettingsPatchSchema>

/** `YYYY-MM` in UTC — the bucket both the ledger and the caps are keyed by. */
export function monthKey(when: Date): string {
  return `${when.getUTCFullYear()}-${String(when.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * The cap the guard actually compares against: the configured monthly budget
 * plus any overage approved *for this month*. Pure, so the cap arithmetic is
 * unit-testable without a database.
 */
export function effectiveCeilingUsd(budgets: Budgets, when: Date): number {
  const overage = budgets.approvedOverage
  return overage && overage.month === monthKey(when)
    ? budgets.monthlyCeilingUsd + overage.usd
    : budgets.monthlyCeilingUsd
}

export const RenderSettingsSchema = z.object({
  concurrency: z.number().int().min(1).max(10).default(2),
  timeoutMinutes: z.number().int().min(5).max(180).default(30),
  chapterChunking: z.boolean().default(true),
})

export const ScheduleSlotSchema = z.object({
  kind: z.enum(['longform', 'short']),
  /** 0 = Sunday, per JavaScript's Date.getUTCDay(). */
  weekday: z.number().int().min(0).max(6),
  /** UTC wall time. The UI renders it in the viewer's timezone (section 11.3). */
  timeUtc: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:MM in 24h UTC'),
})
export type ScheduleSlot = z.infer<typeof ScheduleSlotSchema>

/** The most upload starts a channel may allow per quota day (decision 566). */
export const MAX_DAILY_UPLOAD_BUDGET = 25

export const PublishSettingsSchema = z.object({
  defaultScheduleSlots: z.array(ScheduleSlotSchema).max(21),
  /**
   * Until YouTube's API compliance audit passes, the publish screen shows a
   * manual "flip to public in Studio" checklist instead of pretending the API
   * can do it (build spec section 9).
   */
  apiAuditPassed: z.boolean().default(false),
  /**
   * Upload starts per Pacific quota day. Sized when videos.insert cost 1600
   * units against the 10k/day default; it has cost about 100 since December
   * 2025, so the budget is the app's own pacing, not the quota's (decision
   * 302). Up to 25 (decision 566): 25 uploads are about 2,500 units.
   */
  dailyUploadBudget: z.number().int().min(1).max(MAX_DAILY_UPLOAD_BUDGET).default(6),
})

// ---------------------------------------------------------------------------
// Feature flags
// ---------------------------------------------------------------------------

export const SHORT_PICTURES = ['film', 'new', 'graphics'] as const
export type ShortPictures = (typeof SHORT_PICTURES)[number]

export const FeatureFlagsSchema = z.object({
  /**
   * `hero` (AI video) slots are off at launch: the schema, brief type and UI
   * badge exist but no video-generation adapter is built, and the shot-list
   * prompt is told not to emit hero slots while this is false (section 5).
   */
  heroSlots: z.boolean().default(false),
  /**
   * The graphics review (decision 389): once a design passes every check,
   * the designer is shown it rendered and keeps or fixes it. A second model
   * call with images per graphic, so it can be switched off; the free layout
   * check in the browser runs either way.
   */
  graphicReview: z.boolean().default(true),
  /**
   * Where a point Short's pictures come from (decision 548): `film` reuses the
   * long form's stills and graphics; `new` draws fresh 9:16 stills and designs
   * graphics for the Short; `graphics` makes every shot a designed graphic
   * (decision 581).
   */
  shortPictures: z.enum(SHORT_PICTURES).default('film'),
})

// ---------------------------------------------------------------------------
// The settings row
// ---------------------------------------------------------------------------

export const SettingsSchema = z.object({
  modelRouting: ModelRoutingSchema,
  fallbackChain: FallbackChainSchema.default([]),
  tts: VoiceConfigSchema,
  render: RenderSettingsSchema,
  publish: PublishSettingsSchema,
  brandKit: BrandKitStoredSchema,
  features: FeatureFlagsSchema,
  /** The channel's motion identity (spec 2026-11-04); absent on a row saved before it, so the house identity. */
  motion: MotionIdentitySchema.prefault({}),
  /** Generated thumbnails: a style note and the reference thumbnails; absent on an older row. */
  thumbnails: ThumbnailSettingsSchema.prefault({}),
  /** The channel's default music bed; absent on an older row, so the newest track. */
  music: ChannelMusicSchema.prefault({}),
})
export type Settings = z.infer<typeof SettingsSchema>

type WithoutDefault<T> = T extends z.ZodDefault<infer Inner> ? Inner : T

/**
 * A section of the settings patch: every field optional and none defaulted.
 *
 * Zod 4 still applies a field's default inside `.partial()`, so a patch built
 * on a defaulted shape came back holding the default of every field the save
 * did not send, and `mergeSettings` then wrote those defaults over what the
 * owner had stored. Saving voice stability wiped the phoneme hints, saving the
 * hints reset stability, and saving any model route reset the set-sheet route
 * (decision 275, final review). Unwrapping each default keeps an absent key
 * absent, so a merge touches only what was sent. Nested objects are replaced
 * whole on merge, so only the top level of each section needs this.
 */
function patchSection<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
): z.ZodOptional<z.ZodObject<{ [K in keyof Shape]: z.ZodOptional<WithoutDefault<Shape[K]>> }>> {
  const shape: Record<string, z.ZodType> = {}
  for (const [key, field] of Object.entries(schema.shape)) {
    shape[key] =
      field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : (field as z.ZodType)
  }
  return z.object(shape).partial().optional() as unknown as z.ZodOptional<
    z.ZodObject<{ [K in keyof Shape]: z.ZodOptional<WithoutDefault<Shape[K]>> }>
  >
}

/** Deep-partial patch accepted by the settings update action. */
export const SettingsPatchSchema = z
  .object({
    modelRouting: patchSection(ModelRoutingSchema),
    fallbackChain: FallbackChainSchema.optional(),
    // The bare shape: a partial of a preprocessed schema is not a thing, and a
    // patch never needs the old-provider coercion — it can only say 'elevenlabs'.
    tts: patchSection(VoiceConfigShape),
    render: patchSection(RenderSettingsSchema),
    publish: patchSection(PublishSettingsSchema),
    brandKit: patchSection(BrandKitStoredSchema),
    features: patchSection(FeatureFlagsSchema),
    motion: patchSection(MotionIdentitySchema),
    thumbnails: patchSection(ThumbnailSettingsSchema),
    music: patchSection(ChannelMusicSchema),
    // Strict: prices and the budget moved to the workspace, so a patch that
    // still carries them must fail loudly rather than be stripped in silence.
  })
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>

// ---------------------------------------------------------------------------
// Defaults (build spec section 4; channel defaults from section 2 of the
// product spec)
// ---------------------------------------------------------------------------

const defaultTypeRole = (family: string, weight: number, sizeScale = 1): TypeRole => ({
  family,
  weight,
  sizeScale,
  letterSpacing: 0,
  transform: 'none',
})

export const DEFAULT_SETTINGS: Settings = {
  // Spec section 7 assigns the tiers: Opus researches, Sonnet drafts, Haiku
  // does the mechanical passes (self-check, shot list, metadata, digest).
  modelRouting: {
    research: { provider: 'anthropic', model: 'claude-opus-5' },
    scripting: { provider: 'anthropic', model: 'claude-sonnet-5' },
    editing: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
    shotlist: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
    metadata: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
    digest: { provider: 'anthropic', model: 'claude-haiku-4-5-20251001' },
    // One call per film; the book is the highest-leverage prompt in the
    // picture department, so it gets the drafting tier (decision 252).
    direction: { provider: 'anthropic', model: 'claude-sonnet-5' },
    // Graphics get a designer of their own (decision 289).
    graphics: DEFAULT_GRAPHICS_ROUTE,
    // The critic judges what the designer made (spec 2026-11-04, section 10.4).
    critic: DEFAULT_CRITIC_ROUTE,
    // Drafting a bible is scripting-tier work (spec 4.7).
    bible: DEFAULT_BIBLE_ROUTE,
    // Gemini rides the Google key Settings already holds for the LLM
    // adapters, so it is the default that costs no extra account.
    //
    // The default is the model that takes both kinds of reference
    // (decision 264): people and set plates, four and ten of them. A project
    // configured before this keeps what it has.
    stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
    // No split by default: one route generates everything until the producer
    // asks for two, so nothing changes under anyone who never opens this.
    stillsLikeness: null,
    setSheet: DEFAULT_SET_SHEET_ROUTE,
    thumbnails: DEFAULT_THUMBNAIL_ROUTE,
  },
  fallbackChain: [],
  tts: {
    provider: 'elevenlabs',
    voiceId: '',
    stability: 'natural',
    phonemeHints: [],
  },
  render: { concurrency: 2, timeoutMinutes: 30, chapterChunking: true },
  publish: {
    defaultScheduleSlots: [
      { kind: 'longform', weekday: 5, timeUtc: '15:00' },
      { kind: 'short', weekday: 6, timeUtc: '16:00' },
      { kind: 'short', weekday: 1, timeUtc: '16:00' },
      { kind: 'short', weekday: 3, timeUtc: '16:00' },
    ],
    apiAuditPassed: false,
    dailyUploadBudget: 6,
  },
  brandKit: {
    typography: {
      heading: defaultTypeRole('Inter', 700, 1.4),
      title: defaultTypeRole('Inter', 600, 1.2),
      body: defaultTypeRole('Inter', 400),
      numbers: defaultTypeRole('JetBrains Mono', 500),
      captions: defaultTypeRole('Inter', 700, 1.1),
    },
    colors: {
      primary: '#0f1115',
      accent: '#f5a524',
      background: '#0a0a0b',
      surface: '#16181d',
      textPrimary: '#f4f4f5',
      textSecondary: '#a1a1aa',
      chartSeries: ['#f5a524', '#3b82f6', '#10b981', '#a855f7', '#ef4444', '#14b8a6'],
      captionHighlight: '#f5a524',
      semantic: { collapse: '#ef4444', recovery: '#10b981' },
    },
    look: {
      logoR2Key: null,
      watermarkPlacement: 'br',
      grainPreset: 'subtle',
      gradePreset: 'muted',
      lowerThirdVariant: 'bar',
      chapterCardVariant: 'full',
      chapterMarking: 'cards',
    },
    music: {
      longFormStyle: 'documentary-tension',
      shortsStyle: 'driving',
      bedGainDb: -25,
      duckDepthDb: -12,
    },
  },
  features: { heroSlots: false, graphicReview: true, shortPictures: 'film' },
  motion: DEFAULT_MOTION_IDENTITY,
  thumbnails: { styleNote: '', markPlacement: 'tl', layout: 'fade', references: [] },
  music: { defaultBedId: null },
}

/**
 * The Brand Kit as consumed by compositions: stored tokens plus the narration
 * voice projected in from `settings.tts` (see `VoiceConfigSchema`).
 */
export function resolveBrandKit(
  settings: Settings,
  channel?: { name: string; handle: string | null },
): BrandKitTokens {
  return {
    ...settings.brandKit,
    look: { ...settings.brandKit.look, gradePreset: settings.brandKit.look.gradePreset ?? 'muted' },
    voice: settings.tts,
    ...(channel ? { identity: { name: channel.name, handle: channel.handle } } : {}),
  }
}
