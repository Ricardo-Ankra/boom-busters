'use server'

import {
  channelForProject,
  dismissCastMember,
  getActiveChannelCharacter,
  getCastMember,
  getProject,
  insertCastMember,
  listCastMembers,
  restoreCastFromPrincipals,
  setCastPhotos,
  updateCastMember,
} from '@boom-busters/db'
import {
  buildCastIdentityRequest,
  GUARDRAIL_LABEL,
  mockCastIdentity,
  mockProvidersEnabled,
  parseCastIdentity,
} from '@boom-busters/providers'
import type { MsgImage, Repair } from '@boom-busters/providers'
import {
  castPhotoExtension,
  CastPhotoMimeSchema,
  CastPhotoViewSchema,
  DirectorsBookSchema,
  imageLookOf,
  MAX_CAST_PHOTOS,
  referencePhotos,
  UlidSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { CastMember, CastPhoto, NoticeTarget, SlotCandidate } from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { requireCompleteBible } from '@/inngest/lib/channel'
import { makePortrait } from '@/inngest/lib/cast-portraits'
import {
  generatedFrontOf,
  generatePortraitCandidates,
  portraitBrief,
  portraitEraRules,
  storeCastPortrait,
  uploadedFrontOf,
} from '@/lib/cast-portraits'
import type { PortraitView } from '@/lib/cast-portraits'
import { isOutOfStyle, ownPicturesOf } from '@/lib/portrait-style'
import { portraitStyleKey } from '@/lib/portrait-style-key'
import { db } from '@/lib/db'
import { recordRepairs } from '@/lib/notices'
import { paintMember } from '@/lib/paint-real-person'
import { fetchRemoteImage } from '@/lib/remote-image'
import { NO_BOOK_YET } from '@/lib/restore-from-book'
import {
  castPhotoKey,
  deleteObject,
  getObjectBytes,
  headObject,
  presignPut,
  putObject,
  stillKey,
  storageConfigured,
} from '@/lib/storage'
import { generateStillsInScope } from '@/lib/visual-assets'

/**
 * The Cast card's buttons (decision 253): add a person, upload their
 * reference photos, write the identity string from them, edit, remove.
 *
 * Photos travel browser → R2 on a presigned PUT in two actions (the
 * decision 213 shape the board's "Upload own" uses): the app never holds the
 * bytes on the way in. The only time the app reads them back is to hand
 * them to a vision model as base64, here and at still generation.
 */

export interface ActionResult {
  ok: boolean
  error?: string
  /** The action worked but one part of it did not; the card says so. */
  warning?: string
}

const NO_STORAGE = 'Photo uploads need R2 configured; there is nowhere to store them.'

/**
 * The photos a member keeps when a new face arrives: a generated front is
 * replaced, never mixed with the producer's upload. `replaced` is
 * the photo to delete once the new list is saved.
 */
function afterNewFace(member: CastMember): { kept: CastPhoto[]; replaced?: CastPhoto } {
  const replaced = generatedFrontOf(member)
  return {
    kept: replaced ? member.photos.filter((photo) => photo !== replaced) : [...member.photos],
    ...(replaced ? { replaced } : {}),
  }
}

/**
 * Why this member may not have a generated portrait, or null. Characters may,
 * and so may a real person the owner casts in an invented film (decision 589);
 * a real-cast film shows its people from photographs.
 */
async function portraitRefusal(member: CastMember): Promise<ActionResult | null> {
  if (member.kind === 'invented') return null
  const { bible } = await channelForProject(db, member.projectId)
  return bible.castMode === 'invented'
    ? null
    : { ok: false, error: 'Only an invented cast member has a generated portrait.' }
}

/** Reference photos are small by nature; a 15 MB ceiling leaves room for a full-frame JPEG. */
const MAX_CAST_PHOTO_BYTES = 15 * 1024 * 1024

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
  // A refusal at the call (a rejected key, say) arrives wrapped for Inngest by
  // the answer helper (decision 292); its words are still the owner's to read.
  if (error instanceof Error && error.cause instanceof ValidationError) {
    return { ok: false, error: error.cause.message }
  }
  // Drizzle wraps the driver's error; the unique violation sits in the cause.
  const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined
  const text = [error, cause].map((e) => (e instanceof Error ? e.message : '')).join(' ')
  if (cause?.code === '23505' || /unique|duplicate/i.test(text)) {
    return { ok: false, error: 'Someone with that exact name is already in the cast.' }
  }
  return { ok: false, error: fallback }
}

export async function addCastMemberAction(
  projectId: string,
  input: { name: string; role: string },
): Promise<ActionResult & { id?: string }> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid
  if (!(await getProject(db, projectId)))
    return { ok: false, error: 'This project no longer exists.' }
  try {
    const member = await insertCastMember(db, { projectId, ...input })
    refresh(projectId)
    return { ok: true, id: member.id }
  } catch (error) {
    return failure(error, 'The person could not be added.')
  }
}

/**
 * Add a character the film invents (spec section 4): the look is the identity
 * string, and one front portrait is made at once. The member is saved whatever
 * the portrait does; a failed portrait leaves the card offering Generate.
 */
export async function addCharacterAction(
  projectId: string,
  input: { name: string; role: string; look: string },
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid
  if (!(await getProject(db, projectId)))
    return { ok: false, error: 'This project no longer exists.' }
  try {
    const member = await insertCastMember(db, {
      projectId,
      name: input.name,
      role: input.role,
      kind: 'invented',
      identityString: input.look,
    })
    const portrait = await makePortrait(member.id)
    refresh(projectId)
    return portrait.ok ? { ok: true } : { ok: true, warning: portrait.reason }
  } catch (error) {
    return failure(error, 'The character could not be added.')
  }
}

/**
 * "Paint as a cast member" on the Cast card (decision 589): a first portrait
 * for a real person in an invented film. Until they have one the film's
 * pictures never show them.
 */
export async function paintCastMemberAction(memberId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(memberId)
  if (invalid) return invalid
  const member = await getCastMember(db, memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const refused = await portraitRefusal(member)
  if (refused) return refused
  try {
    const painted = await paintMember(member)
    refresh(member.projectId)
    return painted.ok ? { ok: true } : painted
  } catch (error) {
    return failure(error, 'The portrait could not be painted.')
  }
}

/**
 * Candidates for a member's casting portrait. Refused before the
 * generator is called when the result could not be kept: a real-cast film has no
 * generated portraits, another angle needs the front one, a full member has
 * nowhere to put it. `chooseCastPortraitAction` keeps one.
 */
export async function generateCastPortraitAction(
  memberId: string,
  view: 'front' | 'three-quarter',
): Promise<ActionResult & { candidates?: SlotCandidate[] }> {
  await requireOwner()
  const invalid = badIds(memberId)
  if (invalid) return invalid
  if (view !== 'front' && view !== 'three-quarter') return { ok: false, error: 'Unknown view.' }
  const member = await getCastMember(db, memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const refused = await portraitRefusal(member)
  if (refused) return refused
  if (view === 'three-quarter' && !member.photos.some((photo) => photo.view === 'front')) {
    return { ok: false, error: 'Another angle needs the front portrait first.' }
  }
  if (uploadedFrontOf(member)) {
    return { ok: false, error: 'Remove the uploaded photo to generate one.' }
  }
  // A new front replaces the generated one, so it does not need a free slot.
  const generatedFront = generatedFrontOf(member)
  const kept =
    view === 'front' ? member.photos.filter((photo) => photo !== generatedFront) : member.photos
  if (kept.length >= MAX_CAST_PHOTOS) {
    return {
      ok: false,
      error: `${member.name} already has ${MAX_CAST_PHOTOS} photos. Remove one to add another.`,
    }
  }
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  try {
    return { ok: true, candidates: await generatePortraitCandidates(member, view) }
  } catch (error) {
    return failure(error, 'The portrait could not be generated.')
  }
}

/**
 * Keep the chosen candidate as the member's generated portrait. The client
 * names the candidate, never a place to read from: `storeCastPortrait` reads
 * its bytes through `candidateBytes`, which refuses any key outside this
 * project's stills prefix.
 */
export async function chooseCastPortraitAction(input: {
  memberId: string
  r2Key?: string | null
  sourceUrl: string
  width: number
  height: number
  view: 'front' | 'three-quarter'
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.memberId)
  if (invalid) return invalid
  if (
    (input.view !== 'front' && input.view !== 'three-quarter') ||
    !Number.isInteger(input.width) ||
    input.width <= 0 ||
    !Number.isInteger(input.height) ||
    input.height <= 0
  ) {
    return { ok: false, error: 'That candidate could not be recorded.' }
  }
  const member = await getCastMember(db, input.memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const refused = await portraitRefusal(member)
  if (refused) return refused
  if (uploadedFrontOf(member)) {
    return { ok: false, error: 'Remove the uploaded photo to keep a generated one.' }
  }
  try {
    const styleKey = await portraitStyleKey(member.projectId)
    await storeCastPortrait(member, input, input.view, {
      replaceGeneratedFront: input.view === 'front',
      ...(styleKey ? { styleKey } : {}),
    })
    refresh(member.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The portrait could not be saved.')
  }
}

/**
 * One redraw of a portrait drawn under an older style: the member, the view it
 * would replace, and the candidate to review. Nothing is stored until
 * `keepRedrawnPortraitAction`.
 */
interface PortraitRedraw {
  memberId: string
  view: PortraitView
  candidate: SlotCandidate
}

/**
 * Redraw every generated portrait that was drawn under an older style, one
 * candidate each, from the member's own face: the front from the existing front
 * as the reference, a three-quarter view from the current front. The channel's
 * style picture travels with each call (the generator adds it). A portrait the
 * owner supplied, or the copy of one, is never redrawn. Candidates only: the
 * owner keeps or discards each.
 */
export async function redrawPortraitsAction(
  projectId: string,
): Promise<ActionResult & { redraws?: PortraitRedraw[] }> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid
  if (!(await getProject(db, projectId)))
    return { ok: false, error: 'This project no longer exists.' }
  try {
    const frozen = await channelForProject(db, projectId)
    const look = imageLookOf(frozen.bible)
    const character = await getActiveChannelCharacter(db, frozen.channelId)
    // In a real-cast film a real person's portrait is never a generated one.
    const members = (await listCastMembers(db, projectId)).filter(
      (member) => member.kind === 'invented' || frozen.bible.castMode === 'invented',
    )
    const jobs: { member: CastMember; view: PortraitView; from: CastPhoto | undefined }[] = []
    for (const member of members) {
      const own = ownPicturesOf(member, character)
      const front = member.photos.find((photo) => photo.view === 'front')
      for (const photo of member.photos) {
        if (photo.view !== 'front' && photo.view !== 'three-quarter') continue
        if (!isOutOfStyle(photo, look, own)) continue
        // An angle is drawn from the front; without one there is nothing to draw it from.
        if (photo.view === 'three-quarter' && !front) continue
        jobs.push({ member, view: photo.view, from: front })
      }
    }
    if (jobs.length === 0) {
      return { ok: false, error: 'Every portrait is already in the current style.' }
    }
    if (!storageConfigured()) return { ok: false, error: NO_STORAGE }

    const eraRules = await portraitEraRules(projectId)
    const redraws: PortraitRedraw[] = []
    let firstFailure: string | undefined
    for (const { member, view, from } of jobs) {
      // Only the front rides as the reference, never the older portrait being replaced.
      const drawn: CastMember = { ...member, photos: from ? [from] : [] }
      try {
        const [candidate] = await generateStillsInScope(
          portraitBrief(drawn, view === 'front' ? 'front-from-reference' : view, eraRules),
          {
            settings: frozen.settings,
            imageLook: look,
            projectId,
            channelId: null,
            cast: [drawn],
            sets: [],
            storeKey: (contentHash) => stillKey({ projectId, contentHash }),
          },
          { kind: 'portrait' },
        )
        if (candidate) redraws.push({ memberId: member.id, view, candidate })
        else firstFailure ??= 'No portrait came back. Try again.'
      } catch (error) {
        firstFailure ??= failure(error, 'The portrait could not be generated.').error
      }
    }
    if (redraws.length === 0) {
      return { ok: false, error: firstFailure ?? 'No portrait came back. Try again.' }
    }
    return {
      ok: true,
      redraws,
      ...(firstFailure ? { warning: `Some portraits were not redrawn: ${firstFailure}` } : {}),
    }
  } catch (error) {
    return failure(error, 'The portraits could not be redrawn.')
  }
}

/**
 * Keep one redraw: it replaces the generated photo of its own view and records
 * the style it was drawn under. The client names the candidate, never a place
 * to read from; `storeCastPortrait` reads it through `candidateBytes`, which
 * refuses any key outside this project's stills prefix.
 */
export async function keepRedrawnPortraitAction(input: {
  memberId: string
  view: 'front' | 'three-quarter'
  r2Key?: string | null
  sourceUrl: string
  width: number
  height: number
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.memberId)
  if (invalid) return invalid
  if (
    (input.view !== 'front' && input.view !== 'three-quarter') ||
    !Number.isInteger(input.width) ||
    input.width <= 0 ||
    !Number.isInteger(input.height) ||
    input.height <= 0
  ) {
    return { ok: false, error: 'That candidate could not be recorded.' }
  }
  const member = await getCastMember(db, input.memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const refused = await portraitRefusal(member)
  if (refused) return refused
  try {
    // The owner's own picture is never replaced, even when it sits in the film as a generated copy.
    const { channelId } = await channelForProject(db, member.projectId)
    const own = ownPicturesOf(member, await getActiveChannelCharacter(db, channelId))
    const replaced = member.photos.find(
      (photo) => photo.view === input.view && photo.origin === 'generated',
    )
    if (replaced && own.has(replaced.contentHash)) {
      return { ok: false, error: 'That is your own picture; it is kept as it is.' }
    }
    const styleKey = await portraitStyleKey(member.projectId)
    await storeCastPortrait(member, input, input.view, {
      replaceGeneratedView: true,
      ...(styleKey ? { styleKey } : {}),
    })
    refresh(member.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The portrait could not be saved.')
  }
}

export async function updateCastMemberAction(
  memberId: string,
  patch: { name?: string; role?: string; identityString?: string; guardrail?: string },
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(memberId)
  if (invalid) return invalid
  try {
    const member = await updateCastMember(db, memberId, patch)
    refresh(member.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The change could not be saved.')
  }
}

export async function removeCastMemberAction(memberId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(memberId)
  if (invalid) return invalid
  const member = await getCastMember(db, memberId)
  if (!member) return { ok: true }
  // Photos are conditioning input nobody else references; they go with the
  // person. The row itself is kept and marked dismissed, so a redraft of the
  // Director's Book does not put the same person back (decision 253 (j)).
  for (const photo of member.photos) await deleteObject(photo.r2Key).catch(() => undefined)
  await dismissCastMember(db, memberId)
  refresh(member.projectId)
  return { ok: true }
}

/**
 * "Restore from the book" (decision 291): removals stick when the book is
 * drafted again, so this is the producer's own way back. Everyone removed
 * whom the stored Director's Book still names returns with the book's text;
 * photos start empty. The plan reads the cast when it is drafted, so the card
 * tells the producer to re-plan.
 */
export async function restoreCastFromBookAction(
  projectId: string,
): Promise<ActionResult & { restored?: number }> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid
  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  const book = DirectorsBookSchema.safeParse(project.direction)
  if (!book.success) return { ok: false, error: NO_BOOK_YET }
  // An invented film's recurring people are the book's characters; a real
  // one's are its principals.
  const { bible } = await channelForProject(db, projectId)
  const restored = await restoreCastFromPrincipals(
    db,
    projectId,
    bible.castMode === 'invented' ? book.data.characters : book.data.principals,
  )
  refresh(projectId)
  return { ok: true, restored: restored.length }
}

/**
 * Step one of a photo upload: a presigned PUT for exactly this file. The
 * key is derived from the fingerprint, so finalise can recompute it and
 * only ever record an object this flow issued the URL for.
 */
export async function createCastPhotoUploadAction(input: {
  memberId: string
  mimeType: string
  fileSize: number
  contentHash: string
}): Promise<ActionResult & { url?: string; key?: string }> {
  await requireOwner()
  const invalid = badIds(input.memberId)
  if (invalid) return invalid

  const member = await getCastMember(db, input.memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  if (afterNewFace(member).kept.length >= MAX_CAST_PHOTOS) {
    return {
      ok: false,
      error: `${member.name} already has ${MAX_CAST_PHOTOS} photos. Remove one to add another.`,
    }
  }
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  if (!mime.success) {
    return { ok: false, error: 'Only JPEG, PNG or WebP photos can be used as references.' }
  }
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, error: 'That file looks empty.' }
  }
  if (input.fileSize > MAX_CAST_PHOTO_BYTES) {
    return { ok: false, error: 'That photo is over the 15 MB limit.' }
  }
  if (!/^[0-9a-f]{64}$/.test(input.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Photo uploads need R2 configured; there is nowhere to store them.' }
  }

  const key = castPhotoKey({
    projectId: member.projectId,
    contentHash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  return { ok: true, url: await presignPut(key, mime.data), key }
}

/**
 * Step two: the browser uploaded the bytes and read the dimensions; the
 * server checks the object landed, records the photo, and on the first
 * photo writes the identity string from it.
 */
export async function finaliseCastPhotoAction(input: {
  memberId: string
  mimeType: string
  contentHash: string
  width: number
  height: number
  view: string
  sourceUrl?: string
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.memberId)
  if (invalid) return invalid

  const member = await getCastMember(db, input.memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const mime = CastPhotoMimeSchema.safeParse(input.mimeType)
  const view = CastPhotoViewSchema.safeParse(input.view)
  if (!mime.success || !view.success)
    return { ok: false, error: 'That photo could not be recorded.' }
  if (!/^[0-9a-f]{64}$/.test(input.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (member.photos.some((photo) => photo.contentHash === input.contentHash)) {
    return { ok: true }
  }
  const { kept, replaced } = afterNewFace(member)
  if (kept.length >= MAX_CAST_PHOTOS) {
    return { ok: false, error: `${member.name} already has ${MAX_CAST_PHOTOS} photos.` }
  }
  if (!storageConfigured()) {
    return { ok: false, error: 'Photo uploads need R2 configured; there is nowhere to store them.' }
  }

  const key = castPhotoKey({
    projectId: member.projectId,
    contentHash: input.contentHash,
    ext: castPhotoExtension(mime.data),
  })
  const head = await headObject(key)
  if (!head) return { ok: false, error: 'The upload never arrived in storage. Try again.' }
  if (head.size > MAX_CAST_PHOTO_BYTES) {
    await deleteObject(key)
    return { ok: false, error: 'That photo is over the 15 MB limit.' }
  }

  const photo: CastPhoto = {
    r2Key: key,
    contentHash: input.contentHash,
    mimeType: mime.data,
    width: Math.max(1, Math.round(input.width)),
    height: Math.max(1, Math.round(input.height)),
    view: replaced ? 'front' : view.data,
    origin: 'uploaded',
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
  }
  let updated: CastMember
  try {
    updated = await setCastPhotos(db, member.id, [...kept, photo])
  } catch (error) {
    return failure(error, 'The photo could not be recorded.')
  }
  if (replaced) await deleteObject(replaced.r2Key).catch(() => undefined)
  // The first photo writes the identity string; later ones do not overwrite
  // what the producer may have edited.
  const described: ActionResult =
    updated.identityString.trim() === '' ? await describeAfterUpload(updated) : { ok: true }
  refresh(member.projectId)
  return described
}

/**
 * Add a photo the producer found on the web, by its address (decision 253
 * (k)).
 *
 * The URL is a way in, not the reference: the server fetches the bytes once,
 * stores them in R2 exactly as an upload does, and keeps the address only as
 * provenance. A remote link could not be handed to Gemini anyway, which is
 * given the photo as inline base64, and a link that rots would break every
 * later still of that person.
 */
export async function addCastPhotoFromUrlAction(input: {
  memberId: string
  url: string
  view: string
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.memberId)
  if (invalid) return invalid

  const member = await getCastMember(db, input.memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const view = CastPhotoViewSchema.safeParse(input.view)
  if (!view.success) return { ok: false, error: 'That photo could not be recorded.' }
  const { kept, replaced } = afterNewFace(member)
  if (kept.length >= MAX_CAST_PHOTOS) {
    return {
      ok: false,
      error: `${member.name} already has ${MAX_CAST_PHOTOS} photos. Remove one to add another.`,
    }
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
  if (member.photos.some((photo) => photo.contentHash === contentHash)) {
    return { ok: false, error: `${member.name} already has that exact photo.` }
  }

  const key = castPhotoKey({
    projectId: member.projectId,
    contentHash,
    ext: castPhotoExtension(mimeType),
  })
  try {
    await putObject(key, bytes, mimeType)
  } catch {
    return { ok: false, error: 'That image could not be saved to storage. Try again.' }
  }

  const photo: CastPhoto = {
    r2Key: key,
    contentHash,
    mimeType,
    width,
    height,
    view: replaced ? 'front' : view.data,
    origin: 'uploaded',
    sourceUrl: resolvedUrl,
  }
  let updated: CastMember
  try {
    updated = await setCastPhotos(db, member.id, [...kept, photo])
  } catch (error) {
    return failure(error, 'The photo could not be recorded.')
  }
  if (replaced) await deleteObject(replaced.r2Key).catch(() => undefined)
  const described: ActionResult =
    updated.identityString.trim() === '' ? await describeAfterUpload(updated) : { ok: true }
  refresh(member.projectId)
  return described
}

export async function removeCastPhotoAction(input: {
  memberId: string
  contentHash: string
}): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(input.memberId)
  if (invalid) return invalid
  const member = await getCastMember(db, input.memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  const photo = member.photos.find((entry) => entry.contentHash === input.contentHash)
  if (!photo) return { ok: true }
  await deleteObject(photo.r2Key).catch(() => undefined)
  await setCastPhotos(
    db,
    member.id,
    member.photos.filter((entry) => entry.contentHash !== input.contentHash),
  )
  refresh(member.projectId)
  return { ok: true }
}

/** "Describe from photos": rewrite the identity string and guardrail from the current photos. */
export async function describeCastMemberAction(memberId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(memberId)
  if (invalid) return invalid
  const member = await getCastMember(db, memberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  if (member.photos.length === 0) {
    return { ok: false, error: 'Upload a photo first; the description is written from it.' }
  }
  try {
    await describeFromPhotos(member)
    refresh(member.projectId)
    return { ok: true }
  } catch (error) {
    return failure(error, 'The description could not be written.')
  }
}

// Not exported: a 'use server' module may only export async functions that
// are actions; this is shared machinery.
async function describeFromPhotos(member: CastMember): Promise<void> {
  const target: NoticeTarget = {
    projectId: member.projectId,
    subject: 'cast',
    subjectId: member.id,
  }
  let written: { identityString: string; guardrail: string }
  let repairs: Repair[] = []
  // Read here, in the action that builds the request: the guardrail it starts from is the channel's.
  const bible = requireCompleteBible(await channelForProject(db, member.projectId))
  if (mockProvidersEnabled()) {
    written = mockCastIdentity({ bible, name: member.name, role: member.role })
  } else {
    // At most two calls, the second told what was wrong (decision 293). A
    // stop is thrown as the parser's refusal always was, so the toast says why.
    const answer = await callForAnswer({
      request: buildCastIdentityRequest({
        bible,
        name: member.name,
        role: member.role,
        photos: await loadPhotos(member),
      }),
      parse: (text, note) => parseCastIdentity(text, note, bible),
      complete: completeForProject(member.projectId),
    })
    if (!answer.ok) throw new ValidationError(answer.issue, { field: 'identityString' })
    written = answer.value
    repairs = answer.repairs ?? []
  }
  // A guardrail the producer already wrote is theirs; only fill an empty one.
  const keepsGuardrail = member.guardrail.trim() !== ''
  await updateCastMember(db, member.id, {
    identityString: written.identityString,
    ...(keepsGuardrail ? {} : { guardrail: written.guardrail }),
  })
  // The notice says only what reached the card: a trimmed guardrail the
  // producer's own replaced is not news.
  await recordRepairs(
    target,
    keepsGuardrail ? repairs.filter((repair) => repair.field !== GUARDRAIL_LABEL) : repairs,
  )
}

/**
 * The describe step after an upload (decision 293). The photo is stored
 * whatever happens here, so a failure says so instead of reading as a failed
 * upload; Describe from photos is the way to try again.
 */
async function describeAfterUpload(member: CastMember): Promise<ActionResult> {
  try {
    await describeFromPhotos(member)
    return { ok: true }
  } catch (error) {
    const reason = failure(error, 'the request to the model failed').error
    return {
      ok: false,
      error: `The photo is saved, but the description could not be written: ${reason}`,
    }
  }
}

async function loadPhotos(member: CastMember): Promise<MsgImage[]> {
  const images: MsgImage[] = []
  for (const photo of referencePhotos(member, MAX_CAST_PHOTOS)) {
    const object = await getObjectBytes(photo.r2Key)
    images.push({ mimeType: photo.mimeType, data: Buffer.from(object.bytes).toString('base64') })
  }
  return images
}
