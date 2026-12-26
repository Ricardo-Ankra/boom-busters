import 'server-only'

import { createHash } from 'node:crypto'
import { round4, withCost } from '@boom-busters/cost'
import {
  channelForProject,
  getAsset,
  getChannelSettings,
  getWorkspace,
  listCastMembers,
  listProjectSets,
  listShotSlots,
  logoById,
  upsertAssetByHash,
  visualCredentials,
  getProject,
} from '@boom-busters/db'
import {
  applyScores,
  imageLookOf,
  articleIsRenderable,
  filmIsDocumentary,
  resolveBrandKit,
  PLATE_GENERATIONS,
  setForBrief,
  SlotCandidateSchema,
  STILL_GENERATIONS,
  ValidationError,
  DirectorsBookSchema,
  realPersonIssue,
  RealPersonError,
  withheldPeople,
} from '@boom-busters/schemas'
import { SOCIAL_FRAMES, socialSlotIssues } from '@boom-busters/compositions/social'
import type {
  CastMember,
  ChannelBible,
  ImageLook,
  ModelRouting,
  ProjectSet,
  SetPlate,
  SetPlateDirection,
  SetPlateView,
  Settings,
  ShotBrief,
  ShotSlotStatus,
  SlotCandidate,
  StillBrief,
  StillProvider,
  StillRoute,
  StockBrief,
  StylePicture,
} from '@boom-busters/schemas'
import {
  buildScoringRequest,
  geminiStillBody,
  imageGenModel,
  imageGenPrice,
  mockProvidersEnabled,
  mockScores,
  parseScores,
  stillBatchPrice,
  stockAdapter,
} from '@boom-busters/providers'
import type {
  GeneratedImage,
  ImageGenProvider,
  ImageGenRequest,
  ImageReference,
  ImageSize,
  ReferenceLimits,
  StillBatchLine,
  StockQuery,
} from '@boom-busters/providers'
import { articleForClaim } from '@/lib/article-source'
import { db } from '@/lib/db'
import { postForUrl } from '@/lib/social-source'
import { env } from '@/lib/env'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { requireCompleteBible } from '@/inngest/lib/channel'
import { stillCatalogue, stillGenerator, stillModelOptions } from '@/lib/model-catalogue'
import type { CatalogueInputs } from '@/lib/model-catalogue'
import {
  assembleStillPrompt,
  depictedFrom,
  planStillReferences,
  referenceBudgets,
  routeForBrief,
  setFrom,
  STYLE_PICTURE_NAME,
  stillOccupants,
} from '@/lib/still-prompt'
import { styleLeftOut, styleLeftOutNote } from '@/lib/style-left-out'
import { routeStyleWarnings } from '@/lib/style-routes'
import type { StillKind } from '@/lib/still-prompt'
import { getObjectBytes, presignGet, putObject, stillKey, storageConfigured } from '@/lib/storage'
import { trimDrawnFrame } from './picture-frame'
import { picturesInUse, stockInOrder } from './visuals-reuse'

export { referenceBudgets, routeForBrief } from '@/lib/still-prompt'

/**
 * Whether the route's own adapter still lists its model (decision 264). A
 * model the provider has retired stays on the row long after it is gone,
 * and `imageGenModel` throws on it, so an unguarded read of a stored route
 * would take the whole project page down over one dead slot. The derived
 * route is the fallback, which is what the slot would have had anyway.
 */
function adapterOffers(
  route: StillRoute,
  catalogue: Record<StillProvider, ImageGenProvider>,
): boolean {
  return catalogue[route.provider].models.some((model) => model.id === route.model)
}

/**
 * What one still brief will cost: its own route, and on fal its own reference
 * endpoint, which is dearer than the routed model and dearer again for more
 * than one photograph. A set plate is one more reference on that count, the
 * same as a person's. Priced from the LIVE adapters even in mock mode, the
 * same rule as every mock: budgets are configuration that outlives a test
 * run. A route stored on the slot overrides the derived one, so a re-routed
 * slot is priced on what it will actually spend.
 *
 * Exported for the board, which prices each still card's Regenerate from the
 * lists it already loaded (decision 324), so the button and the ledger quote
 * the same number.
 */
export function stillBriefPriceUsd(
  brief: StillBrief,
  cast: readonly CastMember[],
  sets: readonly ProjectSet[],
  routing: ModelRouting,
  stored: StillRoute | null | undefined,
  catalogue: Record<StillProvider, ImageGenProvider>,
  kind: StillKind = 'still',
  options: { batched?: boolean; imageLook?: ImageLook } = {},
): number {
  const count = generationsFor(kind)
  const members = depictedFrom(brief, cast)
  const derived = routeForBrief(brief, cast, sets, routing)
  const route = stored && adapterOffers(stored, catalogue) ? stored : derived
  // A route nothing prices is a wrong button price, not a dead page; the
  // fetch itself still refuses it.
  if (!adapterOffers(route, catalogue)) return 0
  const live = catalogue[route.provider]
  const occupants = stillOccupants(brief)
  const budgets = referenceBudgets(live.referenceLimits(route.model), { occupants })
  const set = setFrom(brief, sets)
  const plan = planStillReferences(
    members,
    set,
    budgets,
    brief.camera?.facing,
    options.imageLook,
    occupants,
  )
  const billed =
    live.referenceRoute?.(route.model, plan.photos.length + plan.plates.length, '1K') ?? null
  // A still on a billed reference endpoint is never batched.
  if (billed) return billed.pricePerImage * count
  const batch = options.batched ? stillBatchPrice(live, count, route.model) : null
  return batch ?? imageGenPrice(live, count, route.model, '1K')
}

/**
 * How many images one generation buys for each kind of still (decision 324):
 * a set plate keeps its pair, a board or teaser still buys one.
 */
export function generationsFor(kind: StillKind): number {
  return kind === 'plate' || kind === 'occupied' ? PLATE_GENERATIONS : STILL_GENERATIONS
}

/**
 * What a set of planned still briefs will cost to generate, priced one brief
 * at a time — the plan screen's "Fetch visuals · est. $X".
 *
 * Exact rather than conservative, which is the whole point of showing a
 * number: at the plan checkpoint every brief is already written, so which
 * route each slot takes and how many reference photographs travel with it
 * are known facts, not guesses. One settings read, one cast read and one
 * sets read for the whole list, whatever its length.
 *
 * `routes` is a stored route per brief, in the same order as `briefs`,
 * every brief, not only stills, so the two stay aligned. A missing or null
 * entry means derive the route by rule instead of trusting a stored one.
 *
 * `kind` is the still's kind: the set card prices another view of a set
 * through here, and a plate buys more images than a board still.
 *
 * `options.batched` quotes a still whose route can batch at the batch rate:
 * the plan screen's fetch sends those in one batch. A single redraw is
 * instant and stays at the full price.
 */
export async function stillsEstimateUsd(
  briefs: readonly ShotBrief[],
  projectId: string,
  routes?: readonly (StillRoute | null | undefined)[],
  kind: StillKind = 'still',
  options: { batched?: boolean } = {},
): Promise<number> {
  const stills = briefs
    .map((brief, at) => ({ brief, stored: routes?.[at] ?? null }))
    .filter(
      (entry): entry is { brief: StillBrief; stored: StillRoute | null } =>
        entry.brief.type === 'still',
    )
  if (stills.length === 0) return 0
  const { settings, bible } = await channelForProject(db, projectId)
  const look = imageLookOf(bible)
  const routing = settings.modelRouting
  const catalogue = await stillCatalogue(
    { routing, prices: (await getWorkspace(db)).settings.modelPrices },
    routes ?? [],
  )
  const cast = await listCastMembers(db, projectId)
  const sets = await listProjectSets(db, projectId)
  const prices = stills.map(({ brief, stored }) =>
    stillBriefPriceUsd(brief, cast, sets, routing, stored, catalogue, kind, {
      ...options,
      imageLook: look,
    }),
  )
  return round4(prices.reduce((total, price) => total + price, 0))
}

/**
 * The prompt a still would be sent with now (decision 287), for the board's
 * "Prompt sent to the model". Built by the same pieces generation uses, from
 * lists already loaded, so the preview and the call cannot disagree.
 */
export function stillPromptFor(
  brief: StillBrief,
  cast: readonly CastMember[],
  sets: readonly ProjectSet[],
  routing: ModelRouting,
  stored: StillRoute | null,
  catalogue: Record<StillProvider, ImageGenProvider>,
  imageLook?: ImageLook,
): string {
  const derived = routeForBrief(brief, cast, sets, routing)
  const route = stored && adapterOffers(stored, catalogue) ? stored : derived
  const live = catalogue[route.provider]
  // A route no list holds any more (decision 288) previews on the provider's
  // default model's limits; the fetch itself refuses the route.
  const limits: ReferenceLimits = adapterOffers(route, catalogue)
    ? live.referenceLimits(route.model)
    : live.referenceLimits()
  const plan = planStillReferences(
    depictedFrom(brief, cast),
    setFrom(brief, sets),
    referenceBudgets(limits, { occupants: stillOccupants(brief) }),
    brief.camera?.facing,
    imageLook,
    stillOccupants(brief),
  )
  return assembleStillPrompt({
    scene: brief.prompt,
    ...(brief.shotSize ? { shotSize: brief.shotSize } : {}),
    ...(brief.camera ? { camera: brief.camera } : {}),
    layout: setForBrief(brief.set, sets)?.layout ?? '',
    people: plan.people,
    set:
      plan.setName === null
        ? null
        : { name: plan.setName, plates: plan.plates.length - (plan.occupied ? 1 : 0) },
    occupants: plan.occupants,
    occupiedTravelled: plan.occupied,
    ...(imageLook ? { imageLook } : {}),
    styleTravels: plan.style,
  })
}

/**
 * The board's note under "Prompt sent to the model" when the routed model has
 * no style slot, so a painted channel's style picture is left out: the same
 * route and limits `stillPromptFor` previews on, the model named as the board's
 * own select names it. Null when the picture travels or there is none.
 */
export function stillStyleNote(
  brief: StillBrief,
  cast: readonly CastMember[],
  sets: readonly ProjectSet[],
  routing: ModelRouting,
  stored: StillRoute | null,
  catalogue: Record<StillProvider, ImageGenProvider>,
  imageLook: ImageLook,
): string | null {
  const derived = routeForBrief(brief, cast, sets, routing)
  const route = stored && adapterOffers(stored, catalogue) ? stored : derived
  const live = catalogue[route.provider]
  const limits: ReferenceLimits = adapterOffers(route, catalogue)
    ? live.referenceLimits(route.model)
    : live.referenceLimits()
  const label =
    stillModelOptions(catalogue).find(
      (option) => option.provider === route.provider && option.id === route.model,
    )?.label ?? route.model
  return styleLeftOutNote(imageLook, limits, label)
}

/**
 * Those members' photographs and the named set's plates, in the shape the
 * routed generator wants (decision 253, amended 264): Gemini takes bytes
 * inline, fal takes URLs. Storage that cannot be read (no bucket in a dev
 * environment) falls back to text rather than failing the slot.
 *
 * The app's own policy caps each pool before the routed model's own limits
 * are even asked to refuse anything (decision 264): three character slots
 * and two object slots at most, and never more than the model allows. People
 * are spent first, because a wrong face is worse than a wrong room.
 */
/** `ImageReference.facing` excludes 'other' (an unlabelled upload); every other view names itself. */
function plateFacing(view: SetPlateView): Pick<ImageReference, 'facing'> | Record<string, never> {
  return view === 'other' ? {} : { facing: view }
}

/**
 * The object reference one plate travels as. The occupied view (first, when it
 * travelled) is named for its people and faces north, the viewpoint it is
 * generated from, whatever view the stored row says.
 */
function plateReference(
  plate: SetPlate,
  index: number,
  plan: { occupied: boolean },
  setName: string,
): Pick<ImageReference, 'name' | 'kind' | 'mimeType' | 'facing'> {
  const isOccupied = plan.occupied && index === 0
  return {
    name: isOccupied ? `${setName} occupants` : setName,
    kind: 'object',
    mimeType: plate.mimeType,
    ...(isOccupied ? { facing: 'north' as const } : plateFacing(plate.view)),
  }
}

/** The channel's style picture as a reference: followed for line, colour, shading and finish only. */
function styleReference(
  picture: StylePicture,
): Pick<ImageReference, 'name' | 'kind' | 'mimeType' | 'styleFor'> {
  return {
    name: STYLE_PICTURE_NAME,
    kind: 'style',
    mimeType: picture.mimeType,
    styleFor: 'drawing',
  }
}

export async function referenceMaterials(
  members: readonly CastMember[],
  set: ProjectSet | null,
  provider: 'google' | 'fal',
  budgets: { characters: number; objects: number; styles?: number },
  mocked: boolean,
  facing?: SetPlateDirection,
  occupants?: boolean,
  look?: ImageLook,
): Promise<{
  names: string[]
  setName: string | null
  /**
   * What the prompt's closing declaration counts: one entry per person with the
   * number of their photographs that actually travelled, and the set with its
   * plate count. Derived from the same `photos` and `plates` the request is
   * built from, so the sentence and the payload cannot disagree.
   */
  people: { name: string; photos: number }[]
  setPlates: number
  /** The occupied view travelled, and the occupants parsed from the set for the prompt's looks. */
  occupied: boolean
  occupants: { label: string; look: string }[]
  references: ImageReference[]
  referenceUrls: string[]
  /** The channel's style picture travelled as the last reference. */
  style: boolean
  /** The picture was planned but could not be read, so the image is drawn without it. */
  styleLeftOut: boolean
}> {
  const none = {
    names: [],
    setName: null,
    people: [] as { name: string; photos: number }[],
    setPlates: 0,
    occupied: false,
    occupants: [] as { label: string; look: string }[],
    references: [],
    referenceUrls: [],
    style: false,
    styleLeftOut: false,
  }
  const plan = planStillReferences(members, set, budgets, facing, look, occupants)
  const { photos, plates } = plan
  const picture = plan.style && look?.medium === 'painting' ? (look.stylePicture ?? null) : null
  // The looks are text, so they stamp even when no reference image travelled.
  if (photos.length === 0 && plates.length === 0 && !picture) {
    return { ...none, occupants: plan.occupants }
  }
  const names = plan.people.map((person) => person.name)
  const setName = plan.setName
  const plateName = setName ?? ''
  const people = plan.people
  // The occupied view is counted on its own, not as one of the room's plates.
  const setPlates = plates.length - (plan.occupied ? 1 : 0)
  const occupied = plan.occupied
  const occupantList = plan.occupants

  if (mocked) {
    return {
      names,
      setName,
      people,
      setPlates,
      occupied,
      occupants: occupantList,
      references: [
        ...photos.map(({ member, photo }) => ({
          name: member.name,
          kind: 'character' as const,
          mimeType: photo.mimeType,
          data: 'bW9jaw==',
        })),
        ...plates.map((plate, index) => ({
          ...plateReference(plate, index, plan, plateName),
          data: 'bW9jaw==',
        })),
        ...(picture ? [{ ...styleReference(picture), data: 'bW9jaw==' }] : []),
      ],
      referenceUrls: [
        ...photos.map(({ photo }) => `mock://${photo.r2Key}`),
        ...plates.map((plate) => `mock://${plate.r2Key}`),
        ...(picture ? [`mock://${picture.r2Key}`] : []),
      ],
      style: picture !== null,
      styleLeftOut: false,
    }
  }
  try {
    if (provider === 'google') {
      const references: ImageReference[] = []
      for (const { member, photo } of photos) {
        const object = await getObjectBytes(photo.r2Key)
        references.push({
          name: member.name,
          kind: 'character',
          mimeType: photo.mimeType,
          data: Buffer.from(object.bytes).toString('base64'),
        })
      }
      for (const [index, plate] of plates.entries()) {
        const object = await getObjectBytes(plate.r2Key)
        references.push({
          ...plateReference(plate, index, plan, plateName),
          data: Buffer.from(object.bytes).toString('base64'),
        })
      }
      // The picture is read last and alone: a picture that cannot be read costs
      // the picture, never the people and plates already read, and never the slot.
      let style = false
      if (picture) {
        try {
          const object = await getObjectBytes(picture.r2Key)
          references.push({
            ...styleReference(picture),
            data: Buffer.from(object.bytes).toString('base64'),
          })
          style = true
        } catch (error) {
          console.error('[stills] the style picture could not be read', picture.r2Key, error)
        }
      }
      return {
        names,
        setName,
        people,
        setPlates,
        occupied,
        occupants: occupantList,
        references,
        referenceUrls: [],
        style,
        styleLeftOut: picture !== null && !style,
      }
    }
    const referenceUrls: string[] = []
    for (const { photo } of photos) referenceUrls.push(await presignGet(photo.r2Key))
    for (const plate of plates) referenceUrls.push(await presignGet(plate.r2Key))
    let styleUrl: string | null = null
    if (picture) {
      try {
        styleUrl = await presignGet(picture.r2Key)
      } catch (error) {
        console.error('[stills] the style picture could not be read', picture.r2Key, error)
      }
    }
    if (styleUrl !== null) referenceUrls.push(styleUrl)
    return {
      names,
      setName,
      people,
      setPlates,
      occupied,
      occupants: occupantList,
      references: [
        ...photos.map(({ member, photo }) => ({
          name: member.name,
          kind: 'character' as const,
          mimeType: photo.mimeType,
        })),
        ...plates.map((plate, index) => plateReference(plate, index, plan, plateName)),
        ...(picture && styleUrl !== null ? [styleReference(picture)] : []),
      ],
      referenceUrls,
      style: styleUrl !== null,
      styleLeftOut: picture !== null && styleUrl === null,
    }
  } catch (error) {
    // The people and plates could not be read: the slot draws from text, and
    // the picture that was planned went with them.
    if (error instanceof ValidationError) {
      return { ...none, occupants: plan.occupants, styleLeftOut: picture !== null }
    }
    throw error
  }
}

/**
 * Slot resolution — how a brief becomes candidates (build spec section 7.4).
 *
 * One function per brief type, one entry point (`resolveSlotBrief`) shared by
 * the visuals-runner's fan-out and the slot-refetcher, so "Regenerate" can
 * never behave differently from the pass that made the board.
 *
 * Money rules, in the order they bite:
 *  - Stock and archival searches are free; they are not wrapped in the cost
 *    guard because there is nothing to guard — the guard exists to stop
 *    spend, and a $0 reservation stops nothing while still writing rows.
 *  - Still generation is paid (Gemini by default, fal as the alternative),
 *    so it runs inside `withCost` and a `BudgetExceededError` propagates up
 *    for the runner to park on.
 *  - Scoring is an LLM call through `callLlm`, which carries its own guard.
 */

/** Fetched per stock provider, before scoring narrows to the shown 4. */
export const STOCK_FETCH_COUNT = 6

/**
 * Fail before the shot list is even generated when a slot type the plan will
 * need has no key behind it (spec section 6: pre-flight, never mid-pipeline).
 * Stock needs ONE of Pexels/Pixabay — two free sources exist so that one
 * missing key degrades coverage, not the stage — but zero is a hard stop.
 */
export async function requireVisualKeys(types: ReadonlySet<ShotBrief['type']>): Promise<void> {
  if (mockProvidersEnabled()) return

  const keys = await visualCredentials(db, env.SECRETS_ENCRYPTION_KEY)

  if (types.has('stock') && !keys.pexels && !keys.pixabay) {
    throw new ValidationError(
      'The shot list needs stock footage but neither Pexels nor Pixabay has a working key. ' +
        'Add at least one in Settings → Connections, then re-run the visuals stage.',
      { field: 'connections.pexels' },
    )
  }

  if (types.has('still')) {
    // Gemini (the Google key) is the default generator; fal is the
    // alternative. Either one satisfies the plan.
    if (!keys.google && !keys.fal) {
      throw new ValidationError(
        'The shot list includes generated stills but there is no key to generate them with. ' +
          'Add a Google key (Gemini generates the stills) or a fal.ai key in ' +
          'Settings → Connections, then re-run the visuals stage.',
        { field: 'connections.google' },
      )
    }
    if (!storageConfigured()) {
      throw new ValidationError(
        'Generated stills have nowhere to be stored, so every image would be bought and then ' +
          'lost. Configure R2, or set MOCK_PROVIDERS=1.',
        { field: 'env.R2_BUCKET' },
      )
    }
  }
}

/**
 * What ONE still will cost when there is no brief to price yet — the teaser
 * studio, whose beats are generated a button at a time before any brief
 * exists (decision 231).
 *
 * With no brief there is no knowing whom the frame will show, so this quotes
 * the dearer of the two routes and can only over-state. Wherever the briefs
 * are already planned, `stillsEstimateUsd` prices them exactly and is used
 * instead. Stock, archival, chart and map fetches are free, so stills are the
 * whole estimate either way.
 */
/**
 * What one generated set plate will cost: a plate conditions on nothing (no
 * cast, no set), so it always takes the plain stills route, whatever
 * Settings says that is (decision 265). The Set card quotes this on its
 * Generate a plate button, the way the Fetch button quotes its own price.
 */
/** A channel's routing with the workspace's prices: what a catalogue is built from. */
async function catalogueInputs(settings: Settings): Promise<CatalogueInputs> {
  return { routing: settings.modelRouting, prices: (await getWorkspace(db)).settings.modelPrices }
}

/**
 * The warnings for a painted film whose still routes cannot carry the style
 * picture. Read from the bible the film froze, not the channel's current one:
 * the film is drawn from the former.
 */
export async function styleRouteWarningsFor(
  channelId: string,
  frozenBible: ChannelBible,
): Promise<string[]> {
  const look = imageLookOf(frozenBible)
  if (look.medium !== 'painting' || !look.stylePicture) return []
  const settings = await getChannelSettings(db, channelId)
  const catalogue = await stillCatalogue(await catalogueInputs(settings))
  return routeStyleWarnings(settings.modelRouting, catalogue, look)
}

export async function plateEstimateUsd(channelId: string): Promise<number> {
  const settings = await getChannelSettings(db, channelId)
  const catalogue = await stillCatalogue(await catalogueInputs(settings))
  return round4(routePriceUsd(catalogue, settings.modelRouting.stills, PLATE_GENERATIONS))
}

/** What "Build the set" will spend: one 4K image on the set-sheet route (decision 275). */
export async function setSheetEstimateUsd(channelId: string): Promise<number> {
  const settings = await getChannelSettings(db, channelId)
  const catalogue = await stillCatalogue(await catalogueInputs(settings))
  const route = settings.modelRouting.setSheet
  if (!adapterOffers(route, catalogue)) return 0
  // The plate always rides as a reference (decision 297): on fal that is a
  // different, dearer endpoint than the routed model, and it is what is billed.
  const billed = catalogue[route.provider].referenceRoute?.(route.model, 1, '4K') ?? null
  return round4(billed ? billed.pricePerImage : routePriceUsd(catalogue, route, 1, '4K'))
}

export async function stillSlotEstimateUsd(channelId: string): Promise<number> {
  const settings = await getChannelSettings(db, channelId)
  const catalogue = await stillCatalogue(await catalogueInputs(settings))
  const routing = settings.modelRouting
  const routes = [routing.stills, ...(routing.stillsLikeness ? [routing.stillsLikeness] : [])]
  return Math.max(...routes.map((route) => routePriceUsd(catalogue, route, STILL_GENERATIONS)))
}

/**
 * A button's price on one route, or 0 when the route's adapter does not
 * offer its model (decision 288). These prices are read on every project
 * page and the board, and `imageGenPrice` throws on an unknown model, so a
 * route nothing can price must cost a wrong number on a button rather than
 * the whole page. Spending on it is still refused: `generateStillCandidates`
 * reads the model unguarded.
 */
function routePriceUsd(
  catalogue: Record<StillProvider, ImageGenProvider>,
  route: StillRoute,
  count: number,
  size?: ImageSize,
): number {
  if (!adapterOffers(route, catalogue)) return 0
  return imageGenPrice(catalogue[route.provider], count, route.model, size)
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/** Exported for the teaser studio's per-beat fetch (decision 231). */
export async function fetchStockCandidates(brief: StockBrief): Promise<SlotCandidate[]> {
  const keys = mockProvidersEnabled() ? {} : await visualCredentials(db, env.SECRETS_ENCRYPTION_KEY)

  const query: StockQuery = {
    query: brief.query,
    brief: brief.description,
    rejectionCriteria: brief.rejectionCriteria,
    count: STOCK_FETCH_COUNT,
  }

  // Both sources when both have keys; whichever exists otherwise. In mock
  // mode the registry serves mocks and no key is needed.
  const sources = (['pexels', 'pixabay'] as const).filter(
    (provider) => mockProvidersEnabled() || keys[provider],
  )

  const results = await Promise.allSettled(
    sources.map((provider) =>
      stockAdapter(provider).search(query, {
        ...(keys[provider] ? { apiKey: keys[provider] } : {}),
      }),
    ),
  )

  const candidates = results.flatMap((result) =>
    result.status === 'fulfilled' ? result.value : [],
  )

  // Both sources failing is a slot failure; one failing is degraded coverage,
  // which the fetch tolerates and the candidate count makes visible.
  const firstError = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  )
  if (candidates.length === 0 && firstError) {
    throw firstError.reason instanceof Error
      ? firstError.reason
      : new Error(String(firstError.reason))
  }

  return candidates
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

/**
 * Exported for the teaser studio's per-beat generation (decision 231).
 *
 * `stored` is the route already sitting on the slot, if any (decision 264):
 * when given it wins outright, over whatever the rule below would derive.
 */
export async function generateStillCandidates(
  brief: StillBrief,
  projectId: string,
  stored?: StillRoute | null,
  kind: StillKind = 'still',
): Promise<SlotCandidate[]> {
  // Each list is read only when the brief can use it (the rule `setFrom`
  // states): a 48-still film must not fire 48 cast queries and 48 set
  // queries for briefs that name neither.
  const projectCast =
    brief.depicts && brief.depicts.length > 0 ? await listCastMembers(db, projectId) : []
  const projectSets = brief.set ? await listProjectSets(db, projectId) : []
  const [{ settings, bible }, withheld] = await Promise.all([
    channelForProject(db, projectId),
    withheldFor(projectId),
  ])
  return generateStillsInScope(
    brief,
    {
      settings,
      imageLook: imageLookOf(bible),
      withheld,
      projectId,
      channelId: null,
      cast: projectCast,
      sets: projectSets,
      storeKey: (contentHash) => stillKey({ projectId, contentHash }),
    },
    { stored, kind },
  )
}

/** The real people a project's book never draws (decision 574); none without a readable book. */
export async function withheldFor(projectId: string): Promise<string[]> {
  const book = DirectorsBookSchema.safeParse((await getProject(db, projectId))?.direction)
  return withheldPeople(book.success ? book.data : null)
}

/**
 * Where a still is generated for, and what it is stored as: the settings and
 * look it is routed and drawn under, the cast and sets its brief may name, and
 * the key its bytes land on. A film's scope is its project's frozen channel
 * and bible; the Settings character card builds one from the channel's own
 * settings and CURRENT bible look, with no project (`projectId` null), so its
 * spend is recorded against the channel.
 */
export interface StillScope {
  settings: Settings
  imageLook: ImageLook
  /** Real people the film's book never draws (decision 574); absent outside a film. */
  withheld?: readonly string[]
  projectId: string | null
  /** Recorded on the cost row when there is no project to derive it from. */
  channelId: string | null
  cast: readonly CastMember[]
  sets: readonly ProjectSet[]
  storeKey: (contentHash: string) => string
}

/**
 * The provider-routing and generation core of `generateStillCandidates`,
 * taking its scope instead of a project.
 *
 * `stored` is the route already sitting on the slot, if any (decision 264):
 * when given it wins outright, over whatever the rule below would derive.
 * `count` overrides how many images one generation buys.
 */
export async function generateStillsInScope(
  brief: StillBrief,
  scope: StillScope,
  options: { stored?: StillRoute | null | undefined; kind?: StillKind; count?: number } = {},
): Promise<SlotCandidate[]> {
  const prepared = await prepareStill(brief, scope, options)
  const { projectId, channelId } = scope
  const apiKey = prepared.apiKey()
  const { adapter, billed, live, route, provider, count, prompt, request } = prepared

  const result = await withCost(
    db,
    {
      provider,
      operation: 'image.generate',
      projectId,
      ...(channelId ? { channelId } : {}),
      // Priced from the LIVE adapter even in mock mode — same rule as the
      // estimate button, so plan and ledger never quote different numbers.
      estimateUsd: billed
        ? billed.pricePerImage * count
        : imageGenPrice(live, count, route.model, '1K'),
      meta: {
        model: prepared.billedModelId,
        prompt: prompt.slice(0, 200),
        ...(channelId ? { channelId } : {}),
        ...(prepared.castNames.length > 0 ? { references: prepared.castNames } : {}),
        // Recorded whenever the set resolved, even if the model's object
        // cap left no plate actually attached (decision 264): the brief
        // named a room, and that is worth keeping on the record.
        ...(prepared.setName !== null ? { set: prepared.setName } : {}),
        ...(prepared.stylePicture !== null ? { stylePicture: prepared.stylePicture } : {}),
        ...(prepared.styleLeftOut ? { styleLeftOut: true } : {}),
      },
    },
    async () => {
      const generated = await adapter.generate(request, { ...(apiKey ? { apiKey } : {}) })
      return { result: generated, actualUsd: generated.estimatedCostUsd }
    },
  )

  return storeGeneratedStills(prepared, result.images, scope)
}

/**
 * Everything a still needs before it is drawn: its route, its references, its
 * prompt and the exact request the adapter is handed. The instant path draws
 * from it directly; the batch path turns it into one batch line, so a still is
 * the same request whichever way it is bought.
 *
 * Never return one from an Inngest `step.run`: it carries reference photo
 * bytes, and step output is persisted in the run history.
 */
export interface PreparedStill {
  route: StillRoute
  provider: StillProvider
  request: ImageGenRequest
  prompt: string
  castNames: string[]
  /** The set's name whenever the brief's set resolved, attached plate or not. */
  setName: string | null
  /** The endpoint that will actually be billed: the reference endpoint on fal, else the route's model. */
  billedModelId: string
  kind: StillKind
  /** The adapter that draws it (the mock in mock mode). */
  adapter: ImageGenProvider
  /** The live adapter over the catalogue: prices, limits and the model list a batch line resolves against. */
  live: ImageGenProvider
  billed: { id: string; label: string; pricePerImage: number } | null
  /** A method over a closure, so JSON.stringify drops the decrypted key. */
  apiKey(): string | undefined
  count: number
  mocked: boolean
  /** The brief's own prompt, for the stored candidate's summary. */
  briefPrompt: string
  /** The channel's style picture's content hash when it travelled, for the ledger. */
  stylePicture: string | null
  /** Said in the ledger: the model has no style slot, or the planned picture could not be read. */
  styleLeftOut: boolean
}

/**
 * The route half of `prepareStill`: the stored route when the catalogue still
 * offers it, else the derived one. Loads no reference photographs and checks
 * no key, so a caller can sort slots by route cheaply (decision 264).
 */
export async function routeStill(
  brief: StillBrief,
  scope: StillScope,
  stored?: StillRoute | null,
): Promise<StillRoute> {
  const resolve = await stillRouteResolver(scope, [stored])
  return resolve(brief, stored)
}

/**
 * Routes many slots over one catalogue: built once (with every stored route
 * passed in, so a routed-only model is offered), then a synchronous resolver
 * with the same rule as `routeStill`. For a whole film's slots in one step.
 */
export async function stillRouteResolver(
  scope: StillScope,
  storedRoutes: readonly (StillRoute | null | undefined)[],
): Promise<(brief: StillBrief, stored?: StillRoute | null) => StillRoute> {
  const catalogue = await stillCatalogue(await catalogueInputs(scope.settings), storedRoutes)
  return (brief, stored) => routeWith(brief, scope, stored, catalogue)
}

function routeWith(
  brief: StillBrief,
  scope: StillScope,
  stored: StillRoute | null | undefined,
  catalogue: Record<StillProvider, ImageGenProvider>,
): StillRoute {
  const derived = routeForBrief(brief, scope.cast, scope.sets, scope.settings.modelRouting)
  return stored && adapterOffers(stored, catalogue) ? stored : derived
}

export async function prepareStill(
  brief: StillBrief,
  scope: StillScope,
  options: {
    stored?: StillRoute | null | undefined
    kind?: StillKind
    count?: number
    /**
     * Names and ids only: the reference photographs are not loaded from storage (their
     * entries carry placeholder bytes), for a caller that stores an image already drawn
     * and only needs the candidate's metadata. Never send the request this builds.
     */
    namesOnly?: boolean
  } = {},
): Promise<PreparedStill> {
  const { stored, kind = 'still' } = options
  const { settings } = scope
  // Before the key, the references and the money (decision 574). A picture of
  // the film only: a portrait or a room is drawn from the owner's own words.
  // An image already bought is stored whatever its prompt says.
  if (!options.namesOnly && (kind === 'still' || kind === 'short' || kind === 'teaser')) {
    const issue = realPersonIssue(brief, {
      withheld: scope.withheld ?? [],
      painted: scope.imageLook.medium === 'painting',
    })
    if (issue) throw new RealPersonError(issue, { field: 'prompt' })
  }
  const mocked = mockProvidersEnabled()
  const keys = mocked ? {} : await visualCredentials(db, env.SECRETS_ENCRYPTION_KEY)

  /**
   * Who this still shows, and where it is shot, is settled first, because it
   * decides where the still goes (decision 253, amended 264). Holding a real
   * face or a photographed room and inventing an empty one are different
   * jobs at different prices, so a still that carries either may be routed
   * to one generator and every other still to another. With no split
   * configured both are the same route and this changes nothing.
   */
  const projectCast = scope.cast
  const projectSets = scope.sets
  const members = depictedFrom(brief, projectCast)
  const set = setFrom(brief, projectSets)
  // The camera reaches the prompt whether or not the set has a plate yet: the
  // inventory alone still says what the camera sees (decision 275).
  const namedSet = brief.set ? setForBrief(brief.set, projectSets) : null
  const routing = settings.modelRouting
  const catalogue = await stillCatalogue(await catalogueInputs(settings), [stored])
  const route = routeWith(brief, scope, stored, catalogue)
  // By value, not by reference: a stored route equal to the plain one is the
  // plain one, and comparing object identity named the wrong setting in the
  // missing-key message every time.
  const likeness =
    route.provider !== routing.stills.provider || route.model !== routing.stills.model

  // Which generator and which model is `modelRouting.stills` (decision 208)
  // — a routed choice like every LLM task, not an inference from which key
  // happens to exist. In mock mode the registry serves the mock whichever id
  // is asked for, and the mock ignores the model id.
  const provider = route.provider
  const adapter = stillGenerator(provider, catalogue)
  const apiKey = provider === 'google' ? keys.google : keys.fal
  if (!mocked && !apiKey) {
    const setting = likeness ? 'stills of the cast' : 'stills'
    throw new ValidationError(
      `${likeness ? 'Stills of the cast are' : 'Stills are'} routed to ${provider} ` +
        `(Settings → Models), but no ` +
        `${provider === 'google' ? 'Google' : 'fal.ai'} key is stored in Settings → Connections. ` +
        `Add the key, or route ${setting} at the other generator.`,
      { field: likeness ? 'modelRouting.stillsLikeness.provider' : 'modelRouting.stills.provider' },
    )
  }

  // The cast's photos and the named set's plates ride along (decision 253,
  // amended 264); the prompt names them as the people and the room in the
  // photographs. Limits come from the LIVE adapter even in mock mode, the
  // same rule as the price estimate: budgets are configuration that outlives
  // a test run.
  const live = catalogue[provider]
  const limits = live.referenceLimits(route.model)
  const cast = await referenceMaterials(
    members,
    set,
    provider,
    referenceBudgets(limits, { occupants: stillOccupants(brief) }),
    mocked || options.namesOnly === true,
    brief.camera?.facing,
    stillOccupants(brief),
    scope.imageLook,
  )
  // Said in the ledger either way: the model has no style slot, or the picture
  // was planned and could not be read.
  const styleLeftOutOnRecord = cast.styleLeftOut || styleLeftOut(scope.imageLook, limits)
  // The house line names no lens (decision 275 final review): a set shot's
  // lens reaches the model once, in the camera sentence. Built after the
  // references are read, so the prompt never names a picture that did not travel.
  const prompt = assembleStillPrompt({
    scene: brief.prompt,
    ...(brief.shotSize ? { shotSize: brief.shotSize } : {}),
    ...(brief.camera ? { camera: brief.camera } : {}),
    layout: namedSet?.layout ?? '',
    people: cast.people,
    set: cast.setName === null ? null : { name: cast.setName, plates: cast.setPlates },
    occupants: cast.occupants,
    occupiedTravelled: cast.occupied,
    kind,
    imageLook: scope.imageLook,
    styleTravels: cast.style,
  })

  /**
   * The endpoint that will actually be billed. A still depicting cast members
   * leaves the routed text-to-image model for a reference endpoint, which on
   * fal costs two to four times as much, so estimating against the routed
   * model under-reserves and the ledger records a model that never ran
   * (decision 253, amended). Null everywhere else, including Gemini, which
   * takes its references inline on the same model.
   */
  const billed = live.referenceRoute?.(route.model, cast.referenceUrls.length, '1K') ?? null
  const count = options.count ?? generationsFor(kind)

  const request: ImageGenRequest = {
    prompt,
    ...(brief.negativePrompt ? { negativePrompt: brief.negativePrompt } : {}),
    count,
    size: '1K',
    // A portrait is a character sheet, a square face; every other still is 16:9.
    ...(kind === 'portrait' ? { aspect: '1:1' as const } : {}),
    ...(mocked ? {} : { model: route.model }),
    ...(cast.references.length > 0 ? { references: cast.references } : {}),
    ...(cast.referenceUrls.length > 0 ? { referenceUrls: cast.referenceUrls } : {}),
  }

  return {
    route,
    provider,
    request,
    prompt,
    castNames: cast.names,
    setName: set ? set.name : null,
    billedModelId: billed ? billed.id : route.model,
    kind,
    adapter,
    live,
    billed,
    apiKey: () => apiKey,
    count,
    mocked,
    briefPrompt: brief.prompt,
    stylePicture:
      cast.style && scope.imageLook.medium === 'painting' && scope.imageLook.stylePicture
        ? scope.imageLook.stylePicture.contentHash
        : null,
    styleLeftOut: styleLeftOutOnRecord,
  }
}

/** One still as one line of a Gemini batch: the same body the instant adapter would post. */
export function stillBatchLine(prepared: PreparedStill, key: string): StillBatchLine {
  if (prepared.provider !== 'google') {
    throw new Error(
      `A still routed to ${prepared.provider} cannot be a Gemini batch line; only google stills batch.`,
    )
  }
  return {
    key,
    body: geminiStillBody(prepared.request, prepared.route.model, prepared.live.models),
  }
}

/**
 * The scope of a whole project's stills, read once: its settings, bible look,
 * cast and sets, so a batch of stills shares one read instead of one per still.
 */
export async function stillScopeForProject(projectId: string): Promise<StillScope> {
  const [cast, sets, { settings, bible }, withheld] = await Promise.all([
    listCastMembers(db, projectId),
    listProjectSets(db, projectId),
    channelForProject(db, projectId),
    withheldFor(projectId),
  ])
  return {
    settings,
    imageLook: imageLookOf(bible),
    withheld,
    projectId,
    channelId: null,
    cast,
    sets,
    storeKey: (contentHash) => stillKey({ projectId, contentHash }),
  }
}

/**
 * Turns what a generator returned into candidates: bytes into R2 and an asset
 * row each, or in mock mode the data: thumbnails as they are.
 */
export async function storeGeneratedStills(
  prepared: PreparedStill,
  images: readonly GeneratedImage[],
  scope: StillScope,
): Promise<SlotCandidate[]> {
  const { adapter, billed, live, route, mocked, prompt } = prepared
  const referenced = prepared.castNames.length > 0 ? { references: prepared.castNames } : {}

  return Promise.all(
    images.map(async (image, index) => {
      // Mock generations are data: SVG thumbnails — displayable as-is,
      // nothing to download, no asset row. Gated on mock mode, NOT on the
      // URL scheme: real Gemini output is also a data: URL, and it must be
      // stored, not waved through as a mock.
      if (mocked) {
        return {
          id: `${adapter.id}-mock-${index + 1}`,
          provider: adapter.id,
          kind: 'image',
          sourceUrl: image.url,
          thumbUrl: image.url,
          width: image.width,
          height: image.height,
          licence: '[mock] Generated',
          summary: `[mock] Generation ${index + 1} for: ${prompt.slice(0, 120)}`,
          ...referenced,
        } satisfies SlotCandidate
      }

      // The bytes land in R2 NOW either way; the asset row is the durable
      // record. Gemini hands them over inline as a data: URL (decode, never
      // fetch); fal hands over an expiring URL that must be fetched at once.
      let bytes: Buffer
      // The type the generator named travels with its bytes (Gemini's batch output is
      // JPEG); a fetched image, or a data: URL naming none, is stored as PNG as before.
      let contentType = 'image/png'
      if (image.url.startsWith('data:')) {
        const named = /^data:([^;,]+)[;,]/.exec(image.url)?.[1]
        if (named) contentType = named
        bytes = Buffer.from(image.url.slice(image.url.indexOf(',') + 1), 'base64')
      } else {
        const response = await fetch(image.url)
        if (!response.ok) {
          throw new Error(
            `${adapter.id} image ${index + 1} could not be fetched (${response.status})`,
          )
        }
        bytes = Buffer.from(await response.arrayBuffer())
      }
      // A white mount and rule the model drew round the picture are cut off
      // here, the one door every still and plate is stored through (decision 569).
      bytes = (await trimDrawnFrame(bytes)) ?? bytes
      const contentHash = createHash('sha256').update(bytes).digest('hex')
      const { key } = await putObject(scope.storeKey(contentHash), bytes, contentType)

      // A megabyte data: URL must never be written into a jsonb candidate or
      // an asset row — the stored copy in R2 is the source now.
      const sourceUrl = image.url.startsWith('data:')
        ? `generated://${adapter.id}/${contentHash.slice(0, 12)}`
        : image.url

      // The licence line names the MODEL, not just the provider: which
      // generator made a frame is provenance the licence field exists for.
      const asset = await upsertAssetByHash(db, {
        kind: 'image',
        r2Key: key,
        sourceUrl,
        licence: `Generated (${billed ? billed.label : imageGenModel(live, route.model).label})`,
        contentHash,
        width: image.width,
        height: image.height,
      })

      return {
        id: `${adapter.id}-${contentHash.slice(0, 12)}`,
        provider: adapter.id,
        kind: 'image',
        sourceUrl,
        r2Key: key,
        assetId: asset.id,
        width: image.width,
        height: image.height,
        licence: asset.licence,
        ...referenced,
        summary: `Generated from: ${prepared.briefPrompt.slice(0, 120)}`,
      } satisfies SlotCandidate
    }),
  )
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export async function scoreSlotCandidates(
  brief: StockBrief,
  candidates: readonly SlotCandidate[],
  projectId: string,
): Promise<SlotCandidate[]> {
  if (candidates.length === 0) return []

  // Read here, in the call that builds the request (one scoring call per slot), before any mock branch.
  const frozen = requireCompleteBible(await channelForProject(db, projectId))
  if (mockProvidersEnabled()) return applyScores(candidates, mockScores(candidates))
  const answer = await callForAnswer({
    request: buildScoringRequest({
      bible: frozen,
      brief,
      candidates,
    }),
    parse: parseScores,
    complete: completeForProject(projectId),
  })
  if (answer.ok) return applyScores(candidates, answer.value)
  // Two answers it could not use (decision 292): the candidates are kept,
  // unranked in the provider's order, rather than the slot failing; the
  // producer can still choose among them.
  console.warn(`[visuals] candidates left unranked: ${answer.issue}`)
  return applyScores(candidates, { scores: [] })
}

// ---------------------------------------------------------------------------
// The one entry point
// ---------------------------------------------------------------------------

/**
 * A union rather than one shape with an optional asset id, so that the
 * caller writing the resolution to the row is narrowed to the resolved case
 * before it can be asked for the brief and route the candidates answered
 * (decision 264).
 */
export type SlotResolution =
  | { status: 'resolved'; candidates: SlotCandidate[]; chosenAssetId?: string | null }
  | { status: Exclude<ShotSlotStatus, 'resolved'>; candidates: SlotCandidate[] }

/**
 * Resolve one slot's brief into what the board shows.
 *
 * Fetched types end ranked with the top candidate pre-chosen — the board is
 * for SWAPPING a default, not assembling one from nothing, or gate 4 would
 * be forty mandatory decisions instead of a review. Chart and map slots
 * resolve on their own data. Hero slots are placeholders while the flag is
 * off. Zero candidates is a `placeholder`, loudly, never a silent empty strip.
 *
 * `BudgetExceededError` (still generation, scoring) propagates to the caller;
 * everything else is the caller's per-item failure to count against the
 * fan-out tolerance.
 *
 * `route` is the model the owner chose for this slot, parsed from the row by
 * the caller, or null when they chose none (decision 264). Every production
 * fetch path comes through here, so a stored route that stopped at this
 * boundary would make the board's model select decorative.
 */
export async function resolveSlotBrief(input: {
  projectId: string
  brief: ShotBrief
  route: StillRoute | null
}): Promise<SlotResolution> {
  const { brief, projectId, route } = input

  switch (brief.type) {
    case 'chart':
    case 'map':
      // The payload IS the brief; there is nothing to fetch. Validity was
      // enforced when the brief was stored (charts cannot exist without
      // claim refs), so reaching here means the preview can render.
      return { candidates: [], status: 'resolved' }

    case 'headline': {
      // Nothing is downloaded: what a headline card needs is five strings, and
      // they come from the cited article's own metadata (decision 257). A page
      // that will not give them up is a placeholder with the reason on the
      // record, which the board turns into a form rather than an error.
      const article = await articleForClaim(brief.sourceClaimId)
      return article !== null && articleIsRenderable(article)
        ? { candidates: [], status: 'resolved' }
        : { candidates: [], status: 'placeholder' }
    }

    case 'graphic': {
      // Nothing is fetched and nothing is spent: the scene is the payload. A
      // logo the library does not hold, whether never matched or matched
      // then deleted since, is the one thing that can be missing, and the
      // card asks for the upload rather than a redraft. A stored `assetId`
      // is not proof by itself: the mark it names can have been removed
      // from the library after this brief was written, so a hit still
      // needs the row to actually be there.
      // A graphic written as code (decision 295) waits for no mark: the code
      // reads what the library holds when the film is compiled, and it plays
      // whatever older scene the brief still carries.
      if (brief.code) return { candidates: [], status: 'resolved' }
      // A graphic stored before it is designed (decision 289) has no scene
      // yet: it waits as a placeholder, and the designer fills it in.
      if (!brief.scene) return { candidates: [], status: 'placeholder' }
      let owed = false
      for (const element of brief.scene.elements) {
        if (element.kind !== 'logo') continue
        if (element.assetId === undefined || (await logoById(db, element.assetId)) === null) {
          owed = true
          break
        }
      }
      return { candidates: [], status: owed ? 'placeholder' : 'resolved' }
    }

    case 'hero':
      return { candidates: [], status: 'placeholder' }

    case 'social': {
      // Nothing is downloaded and no key is required: what a social card
      // needs is the post's own words, read once through `postForUrl` and
      // checked against the same layout rule the render and the board share
      // (decision 284). A post the reader will not give up, one too long for
      // the card with no excerpt chosen, or an excerpt that does not fit is
      // a placeholder, never an unresolvable throw.
      const post = await postForUrl(brief.postUrl)
      const brand = resolveBrandKit((await channelForProject(db, projectId)).settings)
      // An attached image takes room from the text only when its asset row
      // still exists, the rule the board and the assembly already apply.
      const hasMedia =
        brief.mediaAssetId !== undefined && (await getAsset(db, brief.mediaAssetId)) !== undefined
      const issues = socialSlotIssues({
        post,
        ...(brief.excerpt !== undefined ? { excerpt: brief.excerpt } : {}),
        ...(brief.emphasis !== undefined ? { emphasis: brief.emphasis } : {}),
        hasMedia,
        frames: SOCIAL_FRAMES,
        brand,
      })
      return { candidates: [], status: issues.length === 0 ? 'resolved' : 'placeholder' }
    }

    case 'still': {
      const candidates = await generateStillCandidates(brief, projectId, route)
      return withChoice(candidates)
    }

    case 'stock': {
      const candidates = await scoreSlotCandidates(
        brief,
        await fetchStockCandidates(brief),
        projectId,
      )
      const { format, bible } = await channelForProject(db, projectId)
      if (!filmIsDocumentary(format.intent, bible)) return withChoice(candidates)
      // Read after the scoring, so the slots fetched meanwhile count too.
      const slots = await listShotSlots(db, projectId)
      const inUse = picturesInUse(
        slots.map((slot) => {
          const held = SlotCandidateSchema.array().safeParse(slot.candidates)
          return { candidates: held.success ? held.data : [] }
        }),
      )
      return withChoice(stockInOrder(candidates, inUse))
    }

    case 'archival': {
      // Real footage is the owner's to source (decision 214): nothing is
      // fetched — the Wikimedia search this used to run produced lookalikes
      // where authenticity was the whole point of the slot. The placeholder
      // status is honest ("a human must act here"), and the board renders it
      // as an upload prompt rather than a fetch failure.
      return { candidates: [], status: 'placeholder' }
    }
  }
}

/** Ranks a drawn still's candidates: the first is chosen, none is a placeholder. Shared with the batch collect. */
export function withChoice(candidates: SlotCandidate[]): SlotResolution {
  const [top, ...rest] = candidates
  if (!top) return { candidates: [], status: 'placeholder' }

  const chosen = { ...top, chosen: true }
  return {
    candidates: [chosen, ...rest],
    status: 'resolved',
    chosenAssetId: chosen.assetId ?? null,
  }
}
