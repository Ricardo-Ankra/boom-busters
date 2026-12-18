'use server'

/**
 * The Set card's actions (decision 264). Deliberately `cast-actions.ts` with
 * different nouns, including the two-step presigned upload, because the
 * bytes cannot travel through the app: Vercel rejects a body over about
 * 4.5 MB (decision 205).
 */

import {
  channelForProject,
  dismissProjectSet,
  getProject,
  getProjectSet,
  insertProjectSet,
  restoreSetsFromLocations,
  setOccupiedPlate,
  setSetPlates,
  updateProjectSet,
} from '@boom-busters/db'
import {
  castPhotoExtension,
  imageLookOf,
  CastPhotoMimeSchema,
  DirectorsBookSchema,
  MAX_SET_PLATES,
  parseOccupants,
  platesForCamera,
  SetPlateViewSchema,
  SetViewRequestSchema,
  UlidSchema,
  uploadedPlateView,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  ProjectSet,
  SetPlate,
  SetPlateView,
  SetViewRequest,
  SlotCandidate,
} from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { db } from '@/lib/db'
import { candidateBytes } from '@/lib/candidate-bytes'
import { fetchRemoteImage } from '@/lib/remote-image'
import { NO_BOOK_YET } from '@/lib/restore-from-book'
import { draftSetLayout } from '@/lib/set-layout'
import { occupiedViewBrief, setPlateBrief } from '@/lib/set-plates'
import { buildSetSheet } from '@/lib/set-sheet'
import {
  deleteObject,
  headObject,
  presignPut,
  putObject,
  setPlateKey,
  storageConfigured,
} from '@/lib/storage'
import { generateStillCandidates } from '@/lib/visual-assets'

export interface ActionResult {
  ok: boolean
  error?: string
}

/** A set's reference plates are photographs like the cast's; the same 15 MB ceiling applies. */
const MAX_SET_PLATE_BYTES = 15 * 1024 * 1024

async function requireOwner(): Promise<string> {
  const session = await auth()
  const email = session?.user?.email
  if (!email) throw new Error('Not signed in')
  return email
}

function badIds(...ids: string[]): ActionResult | null {
  return ids.every((id) => UlidSchema.safeParse(id).success)
    ? null
    : { ok: false, error: 'Unknown id' }
}

function refresh(projectId: string): void {
  revalidatePath(`/projects/${projectId}`)
}

function failure(error: unknown, fallback: string): ActionResult {
  if (error instanceof ValidationError) return { ok: false, error: error.message }
  // Drizzle wraps the driver's error; the unique violation sits in the cause.
  const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined
  const text = [error, cause].map((e) => (e instanceof Error ? e.message : '')).join(' ')
  if (cause?.code === '23505' || /unique|duplicate/i.test(text)) {
    return { ok: false, error: 'A set with that name already exists.' }
  }
  return { ok: false, error: fallback }
}

/**
 * Draft the inventory when a set's first plate lands, unless the owner has
 * already written one (decision 275). Failure leaves the field empty; the
 * card says so and offers Redraft.
 *
 * Best-effort by construction (spec 4.2): this runs after the plate is
 * already saved, so nothing in here may throw back into the caller. A
 * failure here — the draft call, the re-check read, or the write — is
 * caught and logged, and the plate save still reports success.
 */
async function draftLayoutIfFirst(before: ProjectSet, plate: SetPlate): Promise<void> {
  if (before.plates.length > 0 || before.layout.trim() !== '') return
  try {
    const layout = await draftSetLayout({
      projectId: before.projectId,
      name: before.name,
      look: before.look,
      plate,
    })
    if (layout === null) return
    const current = await getProjectSet(db, before.id)
    if (current && current.layout.trim() === '') await updateProjectSet(db, before.id, { layout })
  } catch (error) {
    console.error('[sets] inventory draft failed', error)
  }
}

export async function addSetAction(
  projectId: string,
  input: { name: string; look: string },
): Promise<ActionResult & { id?: string }> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid
  if (!(await getProject(db, projectId)))
    return { ok: false, error: 'This project no longer exists.' }
  try {
    const set = await insertProjectSet(db, { projectId, ...input })
    refresh(projectId)
    return { ok: true, id: set.id }
  } catch (error) {
    return failure(error, 'The set could not be added.')
  }
}

export async function updateSetAction(
  setId: string,
  patch: { name?: string; look?: string; layout?: string; occupants?: string },
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(setId)
  if (invalid) return invalid
  try {
    const set = await updateProjectSet(db, setId, patch)
    refresh(set.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The change could not be saved.')
  }
}

export async function removeSetAction(setId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(setId)
  if (invalid) return invalid
  const set = await getProjectSet(db, setId)
  if (!set) return { ok: true }
  // Plates are conditioning input nobody else references; they go with the
  // room. The row itself is kept and marked dismissed, so a redraft of the
  // Director's Book does not put the same set back (decision 264, mirroring
  // decision 253 (j)).
  for (const plate of set.plates) await deleteObject(plate.r2Key).catch(() => undefined)
  // The occupied view goes with them (decision 548); dismissal nulls the column.
  if (set.occupiedPlate) await deleteObject(set.occupiedPlate.r2Key).catch(() => undefined)
  await dismissProjectSet(db, setId)
  refresh(set.projectId)
  return { ok: true }
}

/**
 * "Restore from the book" for sets (decision 291), the Cast card's restore
 * with different nouns: every set removed that the stored Director's Book
 * still names returns with the book's look; plates start empty. The plan
 * reads the sets when it is drafted, so the card tells the producer to
 * re-plan.
 */
export async function restoreSetsFromBookAction(
  projectId: string,
): Promise<ActionResult & { restored?: number }> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid
  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  const book = DirectorsBookSchema.safeParse(project.direction)
  if (!book.success) return { ok: false, error: NO_BOOK_YET }
  const restored = await restoreSetsFromLocations(db, projectId, book.data.locations)
  refresh(projectId)
  return { ok: true, restored: restored.length }
}

/**
 * Record a new occupied view and delete the one it replaces (decision 548).
 * The old object is kept when the new key is the same bytes, or when a plate
 * of the set happens to share its key.
 */
async function storeOccupiedView(set: ProjectSet, plate: SetPlate): Promise<void> {
  await setOccupiedPlate(db, set.id, plate)
  const old = set.occupiedPlate
  if (old && old.r2Key !== plate.r2Key && !set.plates.some((entry) => entry.r2Key === old.r2Key)) {
    await deleteObject(old.r2Key).catch(() => undefined)
  }
}

/**
 * Step one of a plate upload: a presigned PUT for exactly this file. The
 * key is derived from the fingerprint, so finalise can recompute it and
 * only ever record an object this flow issued the URL for.
 */
export async function createSetPlateUploadAction(input: {
  setId: string
  mimeType: string
  fileSize: number
  contentHash: string
  /** The upload is the set's occupied view, which never counts against the plate cap. */
  occupied?: boolean
}): Promise<ActionResult & { url?: string; key?: string }> {
  await requireOwner()
  const invalid = badIds(input.setId)
  if (invalid) return invalid

  const set = await getProjectSet(db, input.setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  if (!input.occupied && set.plates.length >= MAX_SET_PLATES) {
    return { ok: false, error: `A set keeps at most ${MAX_SET_PLATES} plates; remove one first.` }
  }
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  if (!mime.success) {
    return { ok: false, error: 'Only JPEG, PNG or WebP photos can be used as references.' }
  }
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, error: 'That file looks empty.' }
  }
  if (input.fileSize > MAX_SET_PLATE_BYTES) {
    return { ok: false, error: 'That photo is over the 15 MB limit.' }
  }
  if (!/^[0-9a-f]{64}$/.test(input.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Photo uploads need R2 configured; there is nowhere to store them.' }
  }

  const key = setPlateKey({
    projectId: set.projectId,
    contentHash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  return { ok: true, url: await presignPut(key, mime.data), key }
}

/**
 * Step two: the browser uploaded the bytes and read the dimensions; the
 * server checks the object landed and records the plate. The card no longer
 * asks for a view (decision 274); without one it is `uploadedPlateView`.
 */
export async function finaliseSetPlateAction(input: {
  setId: string
  mimeType: string
  contentHash: string
  width: number
  height: number
  view?: SetPlateView
  sourceUrl?: string
  /** Record this as the set's occupied view (decision 548): always north, replacing, outside the plate cap. */
  occupied?: boolean
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.setId)
  if (invalid) return invalid

  const set = await getProjectSet(db, input.setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  const view = SetPlateViewSchema.safeParse(
    input.occupied ? 'north' : (input.view ?? uploadedPlateView(set)),
  )
  if (!mime.success || !view.success)
    return { ok: false, error: 'That photo could not be recorded.' }
  if (!/^[0-9a-f]{64}$/.test(input.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (input.occupied) {
    if (set.occupiedPlate?.contentHash === input.contentHash) return { ok: true }
  } else if (set.plates.some((plate) => plate.contentHash === input.contentHash)) {
    return { ok: true }
  }
  if (!input.occupied && set.plates.length >= MAX_SET_PLATES) {
    return { ok: false, error: `A set keeps at most ${MAX_SET_PLATES} plates; remove one first.` }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Photo uploads need R2 configured; there is nowhere to store them.' }
  }

  const key = setPlateKey({
    projectId: set.projectId,
    contentHash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  const head = await headObject(key)
  if (!head) return { ok: false, error: 'The upload never arrived in storage. Try again.' }
  if (head.size > MAX_SET_PLATE_BYTES) {
    await deleteObject(key)
    return { ok: false, error: 'That photo is over the 15 MB limit.' }
  }

  const plate: SetPlate = {
    r2Key: key,
    contentHash: input.contentHash,
    mimeType: mime.data,
    width: Math.max(1, Math.round(input.width)),
    height: Math.max(1, Math.round(input.height)),
    view: view.data,
    origin: 'uploaded',
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
  }
  try {
    if (input.occupied) {
      await storeOccupiedView(set, plate)
      refresh(set.projectId)
      return { ok: true }
    }
    await setSetPlates(db, set.id, [...set.plates, plate])
    await draftLayoutIfFirst(set, plate)
    refresh(set.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The photo could not be recorded.')
  }
}

/**
 * Add a plate the producer found on the web, by its address (decision 264,
 * mirroring decision 253 (k)).
 *
 * The URL is a way in, not the reference: the server fetches the bytes once,
 * stores them in R2 exactly as an upload does, and keeps the address only as
 * provenance.
 */
export async function addSetPlateFromUrlAction(input: {
  setId: string
  url: string
  view?: SetPlateView
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.setId)
  if (invalid) return invalid

  const set = await getProjectSet(db, input.setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  const view = SetPlateViewSchema.safeParse(input.view ?? uploadedPlateView(set))
  if (!view.success) return { ok: false, error: 'That photo could not be recorded.' }
  if (set.plates.length >= MAX_SET_PLATES) {
    return { ok: false, error: `A set keeps at most ${MAX_SET_PLATES} plates; remove one first.` }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Photo uploads need R2 configured; there is nowhere to store them.' }
  }

  const fetched = await fetchRemoteImage(input.url)
  if (!fetched.ok) return { ok: false, error: fetched.error }
  const { bytes, mimeType, width, height, resolvedUrl } = fetched.image

  // The same fingerprint the browser computes, so the same picture arriving
  // by either route lands on one key and is recognised as already held.
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  if (set.plates.some((plate) => plate.contentHash === contentHash)) {
    return { ok: false, error: `${set.name} already has that exact plate.` }
  }

  const key = setPlateKey({
    projectId: set.projectId,
    contentHash,
    ext: castPhotoExtension(mimeType),
  })
  try {
    await putObject(key, bytes, mimeType)
  } catch {
    return { ok: false, error: 'That image could not be saved to storage. Try again.' }
  }

  const plate: SetPlate = {
    r2Key: key,
    contentHash,
    mimeType,
    width,
    height,
    view: view.data,
    origin: 'uploaded',
    sourceUrl: resolvedUrl,
  }
  try {
    await setSetPlates(db, set.id, [...set.plates, plate])
    await draftLayoutIfFirst(set, plate)
    refresh(set.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The photo could not be recorded.')
  }
}

export async function removeSetPlateAction(input: {
  setId: string
  contentHash: string
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.setId)
  if (invalid) return invalid
  const set = await getProjectSet(db, input.setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  const plate = set.plates.find((entry) => entry.contentHash === input.contentHash)
  if (!plate) return { ok: true }
  // Keys are content-addressed, so the same file uploaded as the occupied view
  // shares the plate's object (decision 548).
  if (set.occupiedPlate?.r2Key !== plate.r2Key) {
    await deleteObject(plate.r2Key).catch(() => undefined)
  }
  await setSetPlates(
    db,
    set.id,
    set.plates.filter((entry) => entry.contentHash !== input.contentHash),
  )
  refresh(set.projectId)
  return { ok: true }
}

/**
 * Generate candidate plates (decision 264, amended 273, 275). The first plate
 * of a set comes from its `look` alone, because a room's own plates cannot
 * condition their own first generation. Once it holds one, `view` asks for
 * another direction of the same room, and the plates it holds travel with the
 * request (`setPlateBrief`). Returns the candidates; nothing is stored until
 * `chooseSetPlateAction` picks one.
 */
export async function generateSetPlateAction(
  setId: string,
  view: SetViewRequest = 'north',
): Promise<ActionResult & { candidates?: SlotCandidate[] }> {
  await requireOwner()
  const invalid = badIds(setId)
  if (invalid) return invalid
  const parsedView = SetViewRequestSchema.safeParse(view)
  if (!parsedView.success) return { ok: false, error: 'Unknown view.' }
  const set = await getProjectSet(db, setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  if (set.plates.length === 0 && parsedView.data !== 'north') {
    return {
      ok: false,
      error: 'Another view needs a plate to work from. Add or generate the first one.',
    }
  }
  // Refused before the generator is called, not after: a full set has
  // nowhere to put the image the money would have bought.
  if (set.plates.length >= MAX_SET_PLATES) {
    return { ok: false, error: `A set keeps at most ${MAX_SET_PLATES} plates; remove one first.` }
  }

  const { bible } = await channelForProject(db, set.projectId)
  const brief = setPlateBrief(set, parsedView.data, imageLookOf(bible))
  try {
    const candidates = await generateStillCandidates(brief, set.projectId, undefined, 'plate')
    return { ok: true, candidates }
  } catch (error) {
    return failure(error, 'The plate could not be generated.')
  }
}

/**
 * Generate candidates for the set's occupied view (decision 548): the room
 * from the north with its occupants in it. Only the owner, from the card, ever
 * triggers it. The north plate travels as the facing wall; the old occupied
 * view is not sent, so a regeneration is not anchored to the faces it replaces.
 */
export async function generateOccupiedViewAction(
  setId: string,
): Promise<ActionResult & { candidates?: SlotCandidate[] }> {
  await requireOwner()
  const invalid = badIds(setId)
  if (invalid) return invalid
  const set = await getProjectSet(db, setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  if (parseOccupants(set.occupants).length === 0) {
    return { ok: false, error: 'Add the people who belong in this room first.' }
  }
  if (!set.plates.some((plate) => plate.view === 'north')) {
    return { ok: false, error: 'Generate or upload the north view first.' }
  }
  const { bible } = await channelForProject(db, set.projectId)
  const brief = occupiedViewBrief(set, imageLookOf(bible))
  try {
    const candidates = await generateStillCandidates(brief, set.projectId, undefined, 'occupied')
    return { ok: true, candidates }
  } catch (error) {
    return failure(error, 'The occupied view could not be generated.')
  }
}

/**
 * Store the chosen candidate as a plate. The server never fetches an
 * arbitrary client-supplied URL: a live candidate already sits in R2 under
 * `r2Key` (the same still `generateStillCandidates` stored, read back with
 * `getObjectBytes` exactly as a Gemini reference is), and a mock candidate's
 * `sourceUrl` is a self-contained `data:` thumbnail decoded in place. Either
 * way the bytes are copied under `setPlateKey`, and the plate is recorded as
 * `origin: 'generated'`, since a generated plate is the film's own invention,
 * with the view it was generated from as its view (decisions 274, 275), or
 * `uploadedPlateView` when none is given.
 */
export async function chooseSetPlateAction(input: {
  setId: string
  r2Key?: string | null
  sourceUrl: string
  width: number
  height: number
  view?: SetPlateView
  /** Store as the set's occupied view (decision 548): view north, replacing, outside the plate cap. */
  occupied?: boolean
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.setId)
  if (invalid) return invalid
  const set = await getProjectSet(db, input.setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  const view = SetPlateViewSchema.safeParse(
    input.occupied ? 'north' : (input.view ?? uploadedPlateView(set)),
  )
  if (!view.success) return { ok: false, error: 'That candidate could not be recorded.' }
  if (!input.occupied && set.plates.length >= MAX_SET_PLATES) {
    return { ok: false, error: `A set keeps at most ${MAX_SET_PLATES} plates; remove one first.` }
  }
  if (
    !Number.isInteger(input.width) ||
    input.width <= 0 ||
    !Number.isInteger(input.height) ||
    input.height <= 0
  ) {
    return { ok: false, error: 'That candidate could not be recorded.' }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Photo uploads need R2 configured; there is nowhere to store them.' }
  }

  const bytes = await candidateBytes(set.projectId, input)
  if (!bytes) {
    return { ok: false, error: 'That candidate is no longer available; generate the plate again.' }
  }

  const contentHash = createHash('sha256').update(bytes).digest('hex')
  if (input.occupied) {
    if (set.occupiedPlate?.contentHash === contentHash) return { ok: true }
  } else if (set.plates.some((plate) => plate.contentHash === contentHash)) {
    return { ok: true }
  }

  const key = setPlateKey({ projectId: set.projectId, contentHash, ext: 'png' })
  try {
    await putObject(key, bytes, 'image/png')
  } catch {
    return { ok: false, error: 'That image could not be saved to storage. Try again.' }
  }

  const plate: SetPlate = {
    r2Key: key,
    contentHash,
    mimeType: 'image/png',
    width: input.width,
    height: input.height,
    view: view.data,
    origin: 'generated',
  }
  try {
    if (input.occupied) {
      await storeOccupiedView(set, plate)
      refresh(set.projectId)
      return { ok: true }
    }
    await setSetPlates(db, set.id, [...set.plates, plate])
    await draftLayoutIfFirst(set, plate)
    refresh(set.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The plate could not be recorded.')
  }
}

/**
 * Build the set (decision 275): four views of the room from one sheet. The
 * owner keeps the views they like; each becomes a plate facing its direction.
 */
export async function buildSetSheetAction(
  setId: string,
): Promise<ActionResult & { candidates?: SlotCandidate[]; views?: SetPlateView[] }> {
  await requireOwner()
  const invalid = badIds(setId)
  if (invalid) return invalid
  const set = await getProjectSet(db, setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  if (set.plates.length === 0) {
    return { ok: false, error: 'Add a plate first, then build the set from it.' }
  }
  const free = MAX_SET_PLATES - set.plates.length
  if (free < 3) {
    const remove = 3 - free
    return {
      ok: false,
      error: `Building the set adds three views. Remove ${remove} plate${remove === 1 ? '' : 's'} first.`,
    }
  }
  try {
    const built = await buildSetSheet(set)
    return { ok: true, candidates: built.candidates, views: built.views }
  } catch (error) {
    return failure(error, 'The set could not be built.')
  }
}

/**
 * Redraft the inventory from the first (north) plate on request, replacing
 * whatever the owner has written (decision 275).
 */
export async function redraftSetLayoutAction(
  setId: string,
): Promise<ActionResult & { layout?: string }> {
  await requireOwner()
  const invalid = badIds(setId)
  if (invalid) return invalid
  const set = await getProjectSet(db, setId)
  if (!set) return { ok: false, error: 'This set no longer exists.' }
  const [plate] = platesForCamera(set, 'north', 1)
  if (!plate) return { ok: false, error: 'Add a plate first; the inventory is drafted from it.' }
  const layout = await draftSetLayout({
    projectId: set.projectId,
    name: set.name,
    look: set.look,
    plate,
  })
  if (layout === null) {
    return {
      ok: false,
      error: 'The inventory could not be drafted. Try again, or write it by hand.',
    }
  }
  await updateProjectSet(db, set.id, { layout })
  refresh(set.projectId)
  return { ok: true, layout }
}
