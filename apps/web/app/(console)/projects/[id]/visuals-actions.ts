'use server'

import {
  chooseSlotCandidate,
  getArticleSource,
  getCastMember,
  getClaim,
  getProject,
  getProjectSet,
  channelForProject,
  getShotSlot,
  getSocialPost,
  hasLiveRun,
  latestScriptParagraphSources,
  linkSlotReuse,
  listLogos,
  listProjectOpenStillBatches,
  listShotSlots,
  listSlotDependants,
  listVoiceTakes,
  scriptableClaims,
  setArticleSourceManual,
  setCastXHandle,
  setClaimSourceUrl,
  setSocialPostManual,
  retypeShotSlot,
  saveUploadDetails,
  getWorkspace,
  setProjectDirection,
  setStillBatchStateFrom,
  setSlotJob,
  setSlotResolution,
  setSlotRetype,
  setSlotRoute,
  setProjectStage,
  setVisualsJob,
  setVisualsPhase,
  unlinkSlotReuse,
  listCastMembers,
  updateSlotBrief,
  upsertAssetByHash,
  recordVerdict,
  setSlotRefusal,
} from '@boom-busters/db'
import { imageGenModel } from '@boom-busters/providers'
import {
  articleIsRenderable,
  claimHasSourcePage,
  claimCarriesPost,
  CLIP_SOUND_MAX_MS,
  CLIP_SOUND_MIN_MS,
  ClipSoundSchema,
  convertBrief,
  DirectorsBookSchema,
  emphasisFits,
  excerptPlacement,
  FootageRightsSchema,
  HERO_SLOTS_ENABLED,
  isFrontPage,
  logoForEntity,
  missingArticleFields,
  missingPostFields,
  newId,
  normaliseArticleUrl,
  normalisePostUrl,
  NOT_A_POST_ERROR,
  PAINTED_NO_STOCK_REFUSAL,
  parsePostUrl,
  phraseIn,
  REUSABLE_SLOT_TYPES,
  rightsGaps,
  SetCameraSchema,
  ShotBriefSchema,
  ShotSlotTypeSchema,
  SlotCandidateSchema,
  SocialBriefSchema,
  StillRouteSchema,
  UlidSchema,
  paintedPersonBrief,
  StillBriefSchema,
  ValidationError,
  realPersonIssue,
} from '@boom-busters/schemas'
import {
  SOCIAL_EXCERPT_NOT_VERBATIM,
  SOCIAL_HIGHLIGHT_OUTSIDE,
  SOCIAL_MISSING_PREFIX,
} from '@boom-busters/compositions/social'
import type { ShotSlotRow } from '@boom-busters/db'
import type {
  FootageRights,
  HeadlineBrief,
  SetPlateView,
  ShotBrief,
  SlotCandidate,
  SlotJob,
  SocialBrief,
  StillRoute,
  VisualsJob,
} from '@boom-busters/schemas'
import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/auth'
import { events } from '@/inngest/events'
import { inngest } from '@/inngest/client'
import { batchService } from '@/inngest/lib/still-batches'
import { timedParagraphs } from '@/inngest/lib/shot-list'
import { cutStretch } from '@/inngest/lib/stretch'
import { anchoredChapterRows } from '@/inngest/lib/stretch-rows'
import { articleForClaim, articleFromRow, refetchArticle } from '@/lib/article-source'
import { db } from '@/lib/db'
import { stillCatalogue } from '@/lib/model-catalogue'
import { fetchRemoteImage } from '@/lib/remote-image'
import { REPLAN_RUNNING, runningReplan } from '@/lib/replan-running'
import { RESPED_SINCE_PLAN, RESPEED_RUNNING } from '@/lib/resped-since-plan'
import { respeedRunning } from '@/lib/voice-speed-state'
import { refetchPost } from '@/lib/social-source'
import {
  deleteObject,
  getObjectBytes,
  headObject,
  presignPut,
  putObject,
  R2_PREFIX,
  storageConfigured,
} from '@/lib/storage'
import { hasLiveStretch, liveSlotJob, STRETCH_RUNNING } from '@/lib/stretch-jobs'
import { isFetching } from '@/lib/visuals-fetching'
import { backToPlanRefusal, reopenRefusal } from '@/lib/visuals-reopen'
import { timecode } from '@/lib/visuals-reuse'
import { castAndPaint } from '@/lib/paint-real-person'
import { filmPeopleFor, paintableIn } from '@/lib/withheld'

/**
 * The visual board's buttons (build spec section 11.3): select a candidate,
 * edit the brief and re-fetch, regenerate, upload your own.
 *
 * Selection and brief edits apply directly — they move no money. Re-fetch and
 * regenerate go through `visuals/refetch.requested`, so the work happens in
 * the slot-refetcher with the cost guard around it, never in a request
 * handler racing a timeout.
 */

export interface ActionResult {
  ok: boolean
  error?: string
}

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
  revalidatePath('/c/[slug]', 'layout')
}

/**
 * The refusal every fetch-shaped action gives a linked slot (decision 261).
 * The board hides those buttons; this is for a screen that went stale.
 */
async function linkedSlotRefusal(slot: ShotSlotRow): Promise<ActionResult | null> {
  if (!slot.reuseOfSlotId) return null
  const source = await getShotSlot(db, slot.reuseOfSlotId)
  const at = source ? ` at ${timecode(source.startMs)}` : ''
  return { ok: false, error: `This slot reuses the shot${at}. Choose its own shot first.` }
}

/**
 * The rules of a reuse link (decision 261), in one place: the slot and the
 * shot it picked, or the refusal. A pick that is itself a dependant
 * re-points to the original, so the chip always names the shot that was
 * paid for and no chain can form.
 */
async function reuseSource(
  projectId: string,
  slotId: string,
  sourceSlotId: string,
): Promise<{ slot: ShotSlotRow; source: ShotSlotRow } | { error: string }> {
  if (slotId === sourceSlotId) return { error: 'A slot cannot reuse its own shot.' }
  const [slot, picked] = await Promise.all([getShotSlot(db, slotId), getShotSlot(db, sourceSlotId)])
  if (!slot) return { error: 'This slot no longer exists.' }
  if (!picked) return { error: 'The shot you picked no longer exists.' }
  if (slot.projectId !== projectId || picked.projectId !== projectId) {
    return { error: 'Shots can only be reused within the same film.' }
  }
  if (!REUSABLE_SLOT_TYPES.includes(slot.type) || !REUSABLE_SLOT_TYPES.includes(picked.type)) {
    return {
      error: 'Only stock, AI image and real-footage slots can reuse a shot or be reused.',
    }
  }
  // No chains from the target side either: a slot other slots show cannot
  // itself point elsewhere, or a two-step link forms that the copy pass has
  // to chase. Its dependants get their own shots first.
  if ((await listSlotDependants(db, slotId)).length > 0) {
    return { error: "Other slots show this slot's shot. Give them their own shot first." }
  }
  const source = picked.reuseOfSlotId ? await getShotSlot(db, picked.reuseOfSlotId) : picked
  if (!source) return { error: 'The shot you picked no longer exists.' }
  if (source.id === slotId) return { error: 'A slot cannot reuse its own shot.' }
  return { slot, source }
}

/**
 * "Use an existing shot" (decision 261). Before Fetch the link is recorded
 * and the fan-out's copy step fills it; on the board the named candidate,
 * or the source's chosen one, is copied at once. A board-phase source with
 * nothing to copy is not offered by the picker; a stale screen that asks
 * anyway gets words, not a link nothing will fill.
 */
export async function reuseSlotShotAction(
  projectId: string,
  slotId: string,
  sourceSlotId: string,
  candidateId?: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId, sourceSlotId)
  if (invalid) return invalid

  const checked = await reuseSource(projectId, slotId, sourceSlotId)
  if ('error' in checked) return { ok: false, error: checked.error }

  const held = checked.source.candidates as unknown as SlotCandidate[]
  const chosen = candidateId ?? held.find((candidate) => candidate.chosen)?.id
  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board' && chosen === undefined) {
    return {
      ok: false,
      error: 'That slot has no shot to reuse yet. Fetch or regenerate it first.',
    }
  }

  const linked = await linkSlotReuse(db, slotId, checked.source.id, chosen)
  if (!linked) return { ok: false, error: 'The shot you picked no longer exists.' }
  refresh(projectId)
  return { ok: true }
}

/** "Choose its own shot": the link goes and the next fetch pass owes the slot work again. */
export async function unlinkSlotReuseAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  if (!slot.reuseOfSlotId) return { ok: true }

  await unlinkSlotReuse(db, slotId)
  refresh(projectId)
  return { ok: true }
}

export async function chooseCandidateAction(
  projectId: string,
  slotId: string,
  candidateId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid
  if (candidateId.trim() === '') return { ok: false, error: 'Unknown candidate' }

  const updated = await chooseSlotCandidate(db, slotId, candidateId)
  if (!updated) return { ok: false, error: 'That candidate is no longer on this slot.' }

  refresh(projectId)
  return { ok: true }
}

/** One line for the card: the first thing wrong with the details it sent. */
function detailsError(error: z.ZodError): string {
  const field = error.issues[0]?.path.join('.') ?? ''
  if (field.startsWith('rights.sourceUrl')) return 'The link must be a full web address.'
  if (field.startsWith('sound')) {
    return `A heard clip runs ${CLIP_SOUND_MIN_MS / 1000} to ${CLIP_SOUND_MAX_MS / 1000} seconds.`
  }
  return 'Those details are not valid.'
}

const UploadDetailsSchema = z.object({
  rights: FootageRightsSchema,
  sound: ClipSoundSchema.nullable(),
})

/**
 * Whose footage an upload is, and the stretch of it that is heard (decision
 * 572). Free, and never refetches: the picture is the same picture. An
 * incomplete answer is refused here rather than stored, so approval has one
 * thing to look for.
 */
export async function saveUploadDetailsAction(
  projectId: string,
  slotId: string,
  candidateId: string,
  details: unknown,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const parsed = UploadDetailsSchema.safeParse(details)
  if (!parsed.success) return { ok: false, error: detailsError(parsed.error) }
  const gaps = rightsGaps(parsed.data.rights)
  if (gaps.length > 0) return { ok: false, error: `Still needed: ${gaps.join(', ')}.` }

  const slot = await getShotSlot(db, slotId)
  if (!slot || slot.projectId !== projectId) {
    return { ok: false, error: 'This slot no longer exists.' }
  }
  const candidate = SlotCandidateSchema.safeParse(
    slot.candidates.find((entry) => entry.id === candidateId),
  )
  if (!candidate.success || candidate.data.provider !== 'upload') {
    return { ok: false, error: 'That upload is no longer on this slot.' }
  }
  const { sound } = parsed.data
  if (sound) {
    if (candidate.data.kind !== 'video') {
      return { ok: false, error: 'Only a video has a sound of its own.' }
    }
    if (candidate.data.reusedFrom) {
      return { ok: false, error: 'A reused clip stays silent; its first use can be heard.' }
    }
    const length = candidate.data.durationMs
    if (length !== undefined && sound.fromMs + sound.durationMs > length) {
      return {
        ok: false,
        error: `This clip is ${(length / 1000).toFixed(1)} seconds long; that stretch runs past its end.`,
      }
    }
  }

  const saved = await saveUploadDetails(db, slotId, candidateId, parsed.data)
  if (!saved) return { ok: false, error: 'That upload is no longer on this slot.' }
  refresh(projectId)
  return { ok: true }
}

/** The editable half of each brief type — creative direction, not structure. */
const BriefPatchSchema = z.object({
  description: z.string().min(1).optional(),
  query: z.string().min(1).optional(),
  prompt: z.string().min(1).optional(),
  negativePrompt: z.string().optional(),
  mustShow: z.string().min(1).optional(),
  // A graphic's intent (decision 289); a brief type with no such field drops it.
  intent: z.string().trim().min(1).max(300).optional(),
  camera: SetCameraSchema.optional(),
  // The shot shows its set's occupants (decision 549). False removes the key,
  // so a brief the owner switched back off hashes as it did before.
  occupants: z.boolean().optional(),
})

export async function editBriefAction(
  projectId: string,
  slotId: string,
  patch: unknown,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const parsedPatch = BriefPatchSchema.safeParse(patch)
  if (!parsedPatch.success) return { ok: false, error: 'That edit is not valid.' }

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success) {
    return { ok: false, error: 'This brief is broken and cannot be edited — regenerate the board.' }
  }

  // A camera only ever places a still in a named set (decision 275); every
  // other brief, and a still with no set, has nowhere for it to stand.
  if (parsedPatch.data.camera !== undefined) {
    if (current.data.type !== 'still' || !current.data.set) {
      return { ok: false, error: 'Only a still in a set has a camera to place.' }
    }
    const linked = await linkedSlotRefusal(slot)
    if (linked) return linked
  }

  // Occupants, like a camera, only mean something on a still in a named set.
  if (parsedPatch.data.occupants === true) {
    if (current.data.type !== 'still' || !current.data.set) {
      return { ok: false, error: 'Only a still in a set can show its occupants.' }
    }
    const linked = await linkedSlotRefusal(slot)
    if (linked) return linked
  }

  // Merge only the fields this type actually has; then the WHOLE brief must
  // re-validate, so an edit can never store a shape the schema forbids.
  const next: Record<string, unknown> = { ...current.data, ...cleanPatch(parsedPatch.data) }
  if (parsedPatch.data.occupants === false) delete next.occupants
  const merged = ShotBriefSchema.safeParse(next)
  if (!merged.success) return { ok: false, error: 'That edit does not fit this slot type.' }

  await updateSlotBrief(db, slotId, merged.data)

  // Phase-aware (staged-visuals design): during plan review an edit just
  // saves — nothing is fetched until "Fetch visuals". On the board it
  // refetches, because the owner is looking at candidates for the old words.
  // Archival never refetches (decision 214): its brief is guidance for the
  // human's own search, and there is nothing on the other end to call.
  const project = await getProject(db, projectId)
  // A linked slot's picture is another slot's (decision 261): its words save
  // and nothing is fetched, in either phase.
  if (project?.visualsPhase !== 'board' || merged.data.type === 'archival' || slot.reuseOfSlotId) {
    refresh(projectId)
    return { ok: true }
  }

  const sent = await sendRefetch(projectId, slotId, 'Brief edited')
  refresh(projectId)
  return sent
}

/**
 * Store or clear the model one still or hero slot generates on (decision
 * 264). No event goes out: the route is part of the resolution hash, so the
 * slot simply owes work again, and re-buying it is the owner's own Regenerate
 * button to press, not something this action decides for them.
 */
export async function setSlotRouteAction(
  projectId: string,
  slotId: string,
  route: { provider: string; model: string } | null,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  let parsedRoute: StillRoute | null = null
  if (route !== null) {
    const parsed = StillRouteSchema.safeParse(route)
    if (!parsed.success) return { ok: false, error: 'That is not a model this app offers.' }
    parsedRoute = parsed.data
  }

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  if (slot.projectId !== projectId)
    return { ok: false, error: 'This slot belongs to another film.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success || (current.data.type !== 'still' && current.data.type !== 'hero')) {
    return { ok: false, error: 'Only a still or AI-video slot generates on a chosen model.' }
  }

  if (parsedRoute) {
    try {
      const { settings } = await channelForProject(db, projectId)
      const catalogue = await stillCatalogue({
        routing: settings.modelRouting,
        prices: (await getWorkspace(db)).settings.modelPrices,
      })
      imageGenModel(catalogue[parsedRoute.provider], parsedRoute.model)
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'That model is not offered.',
      }
    }
  }

  await setSlotRoute(db, slotId, parsedRoute)
  refresh(projectId)
  return { ok: true }
}

/**
 * "Fetch visuals" — the plan checkpoint's one primary button. Wakes the
 * visuals-runner parked on `visuals/plan.approved`; the runner fetches only
 * the slots the no-waste guard says are owed.
 *
 * With no run parked (decision 279) the approval would wake nothing: the run
 * that planned this failed, so the stage is not awaiting review. Then a new
 * run starts at the fetch pass instead, and the plan is not planned again.
 */
export async function approvePlanAction(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  if (project.visualsPhase !== 'plan') {
    return { ok: false, error: 'The plan checkpoint is not open on this project.' }
  }
  // The plan phase lasts the whole fetch pass (the runner moves to `board`
  // only when every slot has landed), and a second Fetch here would send
  // `fetch.resume`, whose singleton cancels the fetch in flight (decision 286).
  // The board's own rule, so the two never disagree: a stage that says
  // running with no run behind it is stranded, and resuming is its way out.
  if (isFetching(project.visualsPhase, project, await hasLiveRun(db, projectId))) {
    return {
      ok: false,
      error: 'The fetch is already running. The board updates as the shots land.',
    }
  }
  // A stretch re-plan writes into the list this would approve (the stretch
  // re-plan design, 3.3), so Fetch waits for it.
  if (await hasLiveStretch(projectId)) return { ok: false, error: STRETCH_RUNNING }
  // So does Re-plan shot list, whose graphics land on the saved plan long
  // after the board's 10-minute stamp lapses, and Fix (decision 530).
  const replan = await runningReplan(db, project)
  if (replan) return { ok: false, error: REPLAN_RUNNING[replan] }
  // A re-speed moved the narration's timings under this plan; only a re-plan
  // times it against the new audio.
  if (project.voiceRespedAt) return { ok: false, error: RESPED_SINCE_PLAN }
  // And not while a re-speed is still rewriting the takes: the plan would read
  // timings that are half at the old speed.
  if (await respeedRunning(db, projectId)) return { ok: false, error: RESPEED_RUNNING }

  const job: VisualsJob = { op: 'fetch', jobId: newId(), startedAt: new Date().toISOString() }
  await setVisualsJob(db, projectId, job)
  try {
    await inngest.send(
      project.stageStatus === 'awaiting_review'
        ? events.visualsPlanApproved.create({ projectId })
        : events.visualsFetchResumed.create({ projectId }),
    )
  } catch (error) {
    console.error('[visuals] could not send plan approval', error)
    await setVisualsJob(db, projectId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to start the fetch. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Back to visuals" (decision 322): reopen an approved board from any later
 * stage, published included, keeping every pick, upload and brief.
 *
 * It is Fetch visuals' resume (decision 279) from a later stage: the project
 * goes back to `visuals` in the plan phase with the fetch stamp, and a new
 * run starts at the fetch pass. Every resolved slot is skipped, so nothing is
 * bought again, and the run parks at the board gate. Approving it runs
 * assembly again. The plan phase, not the board, so a run that dies leaves
 * Fetch visuals as the free way back rather than a full re-plan.
 *
 * The state is written before the event (the runner's first step reads it);
 * a failed send puts it all back, or a queued plan phase with no run behind
 * it would read as fetching and lock the board.
 */
export async function reopenVisualsAction(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  const refusal = reopenRefusal(project, await hasLiveRun(db, projectId))
  if (refusal) return { ok: false, error: refusal }
  // A shot still regenerating would be fetched by the resumed run as well.
  if ((await listShotSlots(db, projectId)).some((row) => liveSlotJob(row.pendingJob))) {
    return { ok: false, error: 'A shot on the board is still busy. Wait for it to finish.' }
  }

  await setProjectStage(db, projectId, {
    stage: 'visuals',
    stageStatus: 'queued',
    inngestRunId: null,
    cancelledAt: null,
  })
  await setVisualsPhase(db, projectId, 'plan')
  const job: VisualsJob = { op: 'fetch', jobId: newId(), startedAt: new Date().toISOString() }
  await setVisualsJob(db, projectId, job)
  try {
    // `reopen` makes the run skip the fetch pass (decision 323): without it
    // the run re-bought every slot the pass judged owed.
    await inngest.send(events.visualsFetchResumed.create({ projectId, reopen: true }))
  } catch (error) {
    console.error('[visuals] could not send the reopen', error)
    await setVisualsJob(db, projectId, null)
    await setVisualsPhase(db, projectId, 'board')
    await setProjectStage(db, projectId, {
      stage: project.stage,
      stageStatus: project.stageStatus,
      inngestRunId: project.inngestRunId,
      cancelledAt: project.cancelledAt,
    })
    return {
      ok: false,
      error:
        'Could not reach Inngest to reopen the board. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Back to plan" (decision 534): the board goes back to the plan checkpoint
 * as it stands, so the Direction card, Re-plan shot list and Fix are on
 * screen again without a whole visuals run planning first.
 *
 * Nothing is sent: the plan phase with no run behind it is the state a run
 * that died after planning leaves (decision 279). Redraft and Re-plan start
 * their own replanner run, and Fetch visuals resumes at the fetch pass,
 * buying only what the plan still owes. Every slot, pick and upload stays.
 *
 * The stage is visuals, stopped: `cancelled`, or `failed` kept as it was. Not
 * `awaiting_review`, where Fetch visuals would approve a plan no run waits
 * on. Like Back to visuals it never stops a run itself (`backToPlanRefusal`).
 */
export async function backToPlanAction(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  const refusal = backToPlanRefusal(project, await hasLiveRun(db, projectId))
  if (refusal) return { ok: false, error: refusal }
  if ((await listShotSlots(db, projectId)).some((row) => liveSlotJob(row.pendingJob))) {
    return { ok: false, error: 'A shot on the board is still busy. Wait for it to finish.' }
  }
  if (await hasLiveStretch(projectId)) return { ok: false, error: STRETCH_RUNNING }

  const failed = project.stage === 'visuals' && project.stageStatus === 'failed'
  await setProjectStage(db, projectId, {
    stage: 'visuals',
    stageStatus: failed ? 'failed' : 'cancelled',
    inngestRunId: null,
  })
  await setVisualsPhase(db, projectId, 'plan')
  // A board job's stamp would read as a job on the plan screen.
  await setVisualsJob(db, projectId, null)
  refresh(projectId)
  return { ok: true }
}

/**
 * The format picker: still → stock, stock → map, … The suggested type is a
 * suggestion, not a lock.
 *
 * Two speeds, honestly split (fixed 2026-08-26 — the event-for-everything
 * version made every switch look broken, because the button returned before
 * the retyper had written anything):
 *
 * - **Text-driven targets convert right here.** `convertBrief` is pure and
 *   moves no money — the same class of write as a brief edit, which this file
 *   already applies directly. The badge changes on the click that asked.
 * - **Chart and map need a model draft**, which belongs in the slot-retyper
 *   behind the cost guard, never in a request handler racing a timeout. The
 *   slot is stamped `drafting` before the event goes, so the card can say
 *   what is happening — and say why, if the model refuses.
 */
export async function retypeSlotAction(
  projectId: string,
  slotId: string,
  targetType: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const parsedType = ShotSlotTypeSchema.safeParse(targetType)
  if (!parsedType.success) return { ok: false, error: 'That is not a slot type.' }
  if (parsedType.data === 'hero' && !HERO_SLOTS_ENABLED) {
    return { ok: false, error: 'AI-video slots are disabled.' }
  }
  if (parsedType.data === 'headline') {
    /**
     * Which article a card quotes is not derivable from the old brief, and no
     * model may choose one (decision 257). The board opens its chooser and
     * calls `retypeToHeadlineAction` with the answer; a call that arrives here
     * anyway is a stale client, and gets words rather than a `drafting` stamp
     * no model call will ever clear.
     */
    return { ok: false, error: 'Pick which article this card quotes.' }
  }
  if (parsedType.data === 'social') {
    // The same rule for a post card (decision 284): which post is the owner's
    // choice, made through `retypeToSocialAction`, never a model's.
    return { ok: false, error: "Choose which claim's post to show." }
  }

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked
  if (slot.type === parsedType.data) return { ok: true }
  // A painted channel has no stock footage. The project's frozen bible decides,
  // never the channel's current one.
  if (parsedType.data === 'stock') {
    const { bible } = await channelForProject(db, projectId)
    if (bible.medium === 'painting') return { ok: false, error: PAINTED_NO_STOCK_REFUSAL }
  }

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success) {
    return {
      ok: false,
      error: 'This brief is broken and cannot be re-typed — regenerate the board.',
    }
  }

  const mechanical = convertBrief(current.data, parsedType.data)

  if (mechanical) {
    await retypeShotSlot(db, slotId, parsedType.data, mechanical)
    const project = await getProject(db, projectId)

    // An archival shot asks for a real picture in its own words, which a still
    // would hand to the image model (decision 574). The card says so at once
    // and offers the redirect or an upload; nothing is fetched.
    if (mechanical.type === 'still') {
      const { bible } = await channelForProject(db, projectId)
      const issue = realPersonIssue(mechanical, {
        ...(await filmPeopleFor(projectId)),
        painted: bible.medium === 'painting',
      })
      if (issue) {
        await setSlotResolution(db, slotId, { candidates: [], status: 'placeholder' })
        await setSlotRefusal(db, slotId, {
          reason: issue,
          at: new Date().toISOString(),
          withheld: true,
        })
        refresh(projectId)
        return { ok: true }
      }
    }

    // Phase-aware, like a brief edit: on the board the owner is looking at
    // candidates for the old kind of shot, so fetch new ones now; during
    // plan review nothing is fetched until "Fetch visuals".
    if (project?.visualsPhase === 'board') {
      const sent = await sendRefetch(projectId, slotId, `Format changed to ${parsedType.data}`)
      refresh(projectId)
      return sent
    }
    refresh(projectId)
    return { ok: true }
  }

  // Chart or map: stamp the visible state FIRST, so the board the button's
  // own refresh renders already says "drafting".
  await setSlotRetype(db, slotId, { state: 'drafting', target: parsedType.data })
  try {
    await inngest.send(
      events.visualsRetypeRequested.create({ projectId, slotId, targetType: parsedType.data }),
    )
  } catch (error) {
    console.error('[visuals] could not send retype', error)
    await setSlotRetype(db, slotId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to re-type this slot. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * Re-type a slot into a headline card quoting the article the owner picked
 * (decision 257).
 *
 * Its own action rather than an argument to `retypeSlotAction`, because this
 * is the one conversion that carries a decision: which claim. Past that it is
 * as mechanical as still → stock, so it applies inside the button press and
 * never stamps `drafting` — there is no model call to wait for, and none to
 * pay for. The claim is looked up among THIS project's un-quarantined claims,
 * which checks in one read that it exists, belongs here, and carries an
 * article the card is allowed to quote.
 */
export async function retypeToHeadlineAction(
  projectId: string,
  slotId: string,
  claimId: string,
  /**
   * The address of the page the claim comes from, when the dossier holds
   * none (decision 298). It becomes the claim's source, as the card's own
   * address form does, so the dossier cites it too.
   */
  rawAddress = '',
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId, claimId)
  if (invalid) return invalid

  const pasted = rawAddress.trim()
  const address = pasted === '' ? null : normaliseArticleUrl(pasted)
  if (pasted !== '' && address === null) return { ok: false, error: 'That is not a web address.' }
  if (address !== null && isFrontPage(address)) {
    return {
      ok: false,
      error: "That is the site's front page. Paste the address of the page itself.",
    }
  }

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success) {
    return {
      ok: false,
      error: 'This brief is broken and cannot be re-typed — regenerate the board.',
    }
  }

  // Already quoting it: the board marks that row rather than offering it, and
  // rewriting the brief would clear the resolution and read the article again
  // for nothing.
  if (current.data.type === 'headline' && current.data.sourceClaimId === claimId) {
    return { ok: true }
  }

  const claim = (await scriptableClaims(db, projectId)).find((row) => row.id === claimId)
  if (!claim) return { ok: false, error: 'That claim is not in this project.' }
  if (claimCarriesPost(claim)) {
    return {
      ok: false,
      error: 'That claim is sourced to an X post. Show it as a post card instead.',
    }
  }
  // Any readable page may be quoted by the owner (decision 298); the planner's
  // news-only rule is the model's, not this button's.
  if (!claimHasSourcePage(address === null ? claim : { ...claim, sourceUrl: address })) {
    return {
      ok: false,
      error: 'That claim has no address to read. Paste the address of the page it comes from.',
    }
  }
  if (address !== null && !(await setClaimSourceUrl(db, claimId, address))) {
    return { ok: false, error: 'That claim no longer exists.' }
  }

  const brief = convertBrief(current.data, 'headline', { headlineClaimId: claimId })
  if (!brief) return { ok: false, error: 'This slot cannot become a headline card.' }

  await retypeShotSlot(db, slotId, 'headline', brief)

  // Phase-aware, exactly as the mechanical conversions are: on the board the
  // article is read now, during plan review nothing is fetched until the
  // owner presses "Fetch visuals".
  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Re-typed to a headline card')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * Re-type a slot into a post card quoting the X post the owner picked
 * (decision 284, mirroring decision 257's headline conversion exactly).
 *
 * The mechanical/model-assisted split is the same as `retypeSlotAction`: which
 * post is a decision, so it is never left to the retyper, and everything past
 * that is as mechanical as still to stock.
 *
 * With `rawPostUrl` (amended 2026-09-30), the owner has pasted the post and
 * named the claim it supports, which may be any claim in the dossier. The
 * address goes on the brief and the claim's own citation is left alone: a
 * claim sourced to the article that reported a post stays sourced to it.
 * Without it, the claim must itself be sourced to a post, as the planner's are.
 */
export async function retypeToSocialAction(
  projectId: string,
  slotId: string,
  claimId: string,
  rawPostUrl?: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId, claimId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success) {
    return {
      ok: false,
      error: 'This brief is broken and cannot be re-typed; regenerate the board.',
    }
  }

  const pasted = rawPostUrl === undefined ? undefined : normalisePostUrl(rawPostUrl)
  if (pasted === null) return { ok: false, error: NOT_A_POST_ERROR }

  const claim = (await scriptableClaims(db, projectId)).find((row) => row.id === claimId)
  if (!claim) {
    return { ok: false, error: 'That claim is no longer in this project’s dossier.' }
  }
  if (pasted === undefined && !claimCarriesPost(claim)) {
    return {
      ok: false,
      error: 'That claim has no X post behind it, so a card cannot show it.',
    }
  }
  const postUrl = pasted ?? (normalisePostUrl(claim.sourceUrl as string) as string)

  // Already showing it: the board marks that row rather than offering it, and
  // rewriting the brief would drop the highlight and excerpt for nothing.
  if (
    current.data.type === 'social' &&
    current.data.sourceClaimId === claimId &&
    current.data.postUrl === postUrl
  ) {
    return { ok: true }
  }

  const brief = convertBrief(current.data, 'social', {
    socialClaim: { id: claimId, sourceUrl: postUrl },
  })
  if (!brief) return { ok: false, error: 'This slot cannot become a post card.' }

  await retypeShotSlot(db, slotId, 'social', brief)

  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Re-typed to a post card')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/** What the owner may type into the steer, repeated server-side. */
const GuidanceSchema = z.string().trim().max(600).optional()

/**
 * "Draft a different brief" (decision 258): the owner has rejected this
 * slot's idea and wants another, optionally saying what they are picturing.
 *
 * Always an event, never a write here: this is a model call, so it belongs in
 * the slot-rebriefer behind the cost guard, not in a request handler racing a
 * timeout. The slot is stamped before the event goes, so the board the
 * button's own refresh renders already says what is happening.
 */
export async function rebriefSlotAction(
  projectId: string,
  slotId: string,
  guidance: unknown,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const parsedGuidance = GuidanceSchema.safeParse(guidance)
  if (!parsedGuidance.success) {
    return { ok: false, error: 'Keep the steer under 600 characters.' }
  }
  const steer = parsedGuidance.data === '' ? undefined : parsedGuidance.data

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success) {
    return {
      ok: false,
      error: 'This brief is broken and cannot be re-drafted — regenerate the board.',
    }
  }
  if (current.data.type === 'headline') {
    return {
      ok: false,
      error:
        'Every word on a headline card is read from the article. Change which article it quotes instead.',
    }
  }
  if (current.data.type === 'hero') {
    return { ok: false, error: 'An AI-video slot cannot be re-drafted.' }
  }

  await setSlotRetype(db, slotId, { state: 'rebriefing' })
  try {
    await inngest.send(
      events.visualsRebriefRequested.create({
        projectId,
        slotId,
        ...(steer === undefined ? {} : { guidance: steer }),
      }),
    )
  } catch (error) {
    console.error('[visuals] could not send rebrief', error)
    await setSlotRetype(db, slotId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to draft a new brief. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  // A redesign of a graphic or a chart is a verdict on motion (spec 2026-11-04,
  // section 11): the preference ledger records it with the steer. The
  // redesign has been sent, so a failed row is logged, never surfaced.
  if (current.data.type === 'graphic' || current.data.type === 'chart') {
    try {
      const { channelId } = await channelForProject(db, projectId)
      await recordVerdict(db, { channelId, kind: 'redesign', slotId, steer: steer ?? null })
    } catch (error) {
      console.error('[visuals] could not record the redesign verdict', error)
    }
  }
  refresh(projectId)
  return { ok: true }
}

/** Dismiss a refused re-type — the slot keeps its old brief, the note goes. */
export async function dismissRetypeAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }

  await setSlotRetype(db, slotId, null)
  refresh(projectId)
  return { ok: true }
}

/**
 * A graphic waiting on a mark, re-joined to the library after an upload
 * (decision 268, Plan B). No model runs: the scene names its entities and
 * the library either holds them now or still does not.
 */
export async function attachGraphicLogosAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot || slot.projectId !== projectId)
    return { ok: false, error: 'This slot no longer exists.' }
  const parsed = ShotBriefSchema.safeParse(slot.brief)
  if (!parsed.success || parsed.data.type !== 'graphic') {
    return { ok: false, error: 'This slot is not a graphic.' }
  }
  // A graphic written as code (decision 295) waits for no mark: it names its
  // marks by title and reads what the library holds when the film is compiled,
  // so a scene mark the library lacks, left over from before the redesign,
  // must not stamp the slot a placeholder. It resolves as `visual-assets` does.
  if (parsed.data.code) {
    await setSlotResolution(db, slotId, {
      status: 'resolved',
      candidates: [],
      // The row's own values: the stamp hashes them, and the parsed brief's
      // key order is not the stored one.
      answered: { brief: slot.brief, route: slot.route },
    })
    refresh(projectId)
    return { ok: true }
  }
  const scene = parsed.data.scene
  if (!scene) return { ok: false, error: 'This graphic has not been designed yet.' }

  const { channelId } = await channelForProject(db, projectId)
  const logos = (await listLogos(db, channelId)).map((row) => ({
    id: row.id,
    title: row.title ?? '',
    width: row.width,
    height: row.height,
  }))
  let missing: string | null = null
  const elements = scene.elements.map((element) => {
    if (element.kind !== 'logo') return element
    const logo = logoForEntity(element.entity, logos)
    if (!logo) {
      missing ??= element.entity
      return element
    }
    return { ...element, assetId: logo.id }
  })
  // Only the marks change; the camera track and anything else on the scene stay (decision 290).
  const brief = { ...parsed.data, scene: { ...scene, elements } }

  await updateSlotBrief(db, slotId, brief)
  await setSlotResolution(
    db,
    slotId,
    missing === null
      ? { status: 'resolved', candidates: [], answered: { brief, route: null } }
      : { status: 'placeholder', candidates: [] },
  )
  refresh(projectId)
  return missing === null
    ? { ok: true }
    : { ok: false, error: `A mark for "${missing}" is still missing.` }
}

function cleanPatch(patch: z.infer<typeof BriefPatchSchema>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined && value !== ''),
  )
}

/**
 * The headline card's own fields (decision 257).
 *
 * Two stores in one save, because it is one card to the owner: the article's
 * facts go to the article record (shared by every shot citing that piece), and
 * the marker phrase and standfirst toggle go to the brief (this shot's own
 * editorial choices). An empty string clears a field.
 */
const HeadlineEditSchema = z.object({
  outlet: z.string().trim().max(120),
  headline: z.string().trim().max(400),
  author: z.string().trim().max(200),
  /** YYYY-MM-DD, or empty. The PUBLICATION date, never the date you read it. */
  publishedAt: z.string().trim().max(10),
  description: z.string().trim().max(400),
  emphasis: z.string().trim().max(120),
  showDeck: z.boolean(),
})

/** The claim a headline slot cites, and the article URL behind it. */
async function headlineSource(
  slotId: string,
): Promise<
  | { brief: HeadlineBrief; url: string; slot: { brief: unknown; route: unknown } }
  | { error: string }
> {
  const slot = await getShotSlot(db, slotId)
  if (!slot) return { error: 'This slot no longer exists.' }

  const parsed = ShotBriefSchema.safeParse(slot.brief)
  if (!parsed.success || parsed.data.type !== 'headline') {
    return { error: 'This is not a headline slot.' }
  }

  const claim = await getClaim(db, parsed.data.sourceClaimId)
  const url =
    claim?.sourceUrl === null || claim === undefined ? null : normaliseArticleUrl(claim.sourceUrl)
  if (url === null) {
    return { error: 'The claim this card cites no longer has a source to read.' }
  }
  // The row itself travels too: the resolution stamp is taken over the
  // stored brief and route, never over the parsed copy (decision 264).
  return { brief: parsed.data, url, slot: { brief: slot.brief, route: slot.route } }
}

export async function saveHeadlineAction(
  projectId: string,
  slotId: string,
  input: unknown,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const parsed = HeadlineEditSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'That edit is not valid.' }
  const fields = parsed.data

  if (fields.publishedAt !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(fields.publishedAt)) {
    return { ok: false, error: 'The publication date must be written as YYYY-MM-DD.' }
  }
  // A card missing any of these stays a placeholder (decision 280): saving it
  // with "Headline saved" left the producer looking at a card that never came.
  const missing = missingArticleFields({
    outlet: fields.outlet.trim() === '' ? null : fields.outlet,
    headline: fields.headline.trim() === '' ? null : fields.headline,
    publishedAt: fields.publishedAt === '' ? null : fields.publishedAt,
  })
  if (missing.length > 0) {
    return {
      ok: false,
      error: `A headline card needs the publication, the headline and the date. Missing: ${missing.join(', ')}.`,
    }
  }
  // The marker draws under words the card is showing, so a phrase that is not
  // in the headline is refused rather than silently dropped: the owner typed
  // it and deserves to know it did not take.
  if (fields.emphasis !== '' && !emphasisFits(fields.headline, fields.emphasis)) {
    return {
      ok: false,
      error: 'The highlighted phrase has to appear in the headline, word for word.',
    }
  }

  const source = await headlineSource(slotId)
  if ('error' in source) return { ok: false, error: source.error }

  const blank = (value: string): string | null => (value === '' ? null : value)
  const record = await setArticleSourceManual(db, source.url, {
    outlet: blank(fields.outlet),
    headline: blank(fields.headline),
    author: blank(fields.author),
    publishedAt: blank(fields.publishedAt),
    description: blank(fields.description),
  })

  const brief: ShotBrief = {
    ...source.brief,
    ...(fields.emphasis === '' ? {} : { emphasis: fields.emphasis }),
    ...(fields.showDeck ? { showDeck: true } : {}),
  }
  if (fields.emphasis === '') delete (brief as { emphasis?: string }).emphasis
  if (!fields.showDeck) delete (brief as { showDeck?: boolean }).showDeck
  await updateSlotBrief(db, slotId, brief)

  // A card with its facts filled in is resolved, whatever the fetch said.
  // The stamp answers the row as the database now holds it, which is the
  // brief just written (decision 264).
  const written = await getShotSlot(db, slotId)
  await setSlotResolution(
    db,
    slotId,
    articleIsRenderable(articleFromRow(record))
      ? {
          candidates: [],
          status: 'resolved',
          answered: { brief: written?.brief ?? brief, route: written?.route ?? null },
        }
      : { candidates: [], status: 'placeholder' },
  )

  refresh(projectId)
  return { ok: true }
}

/**
 * The article's own address, for a card whose claim named only the outlet's
 * front page (decision 280). It becomes the claim's source, so the dossier
 * cites the article too, this card gets a record of its own instead of the
 * one every claim from that outlet shared, and "Open the article" opens it.
 * The article is read at once; what it will not say is typed in as usual.
 */
export async function setHeadlineArticleAction(
  projectId: string,
  slotId: string,
  rawUrl: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const address = rawUrl.trim()
  const url = normaliseArticleUrl(address)
  if (url === null) return { ok: false, error: 'That is not a web address.' }
  if (isFrontPage(url)) {
    return {
      ok: false,
      error: "That is the site's front page. Paste the address of the article itself.",
    }
  }

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const parsed = ShotBriefSchema.safeParse(slot.brief)
  if (!parsed.success || parsed.data.type !== 'headline') {
    return { ok: false, error: 'This is not a headline slot.' }
  }
  const claimId = parsed.data.sourceClaimId
  if (!(await setClaimSourceUrl(db, claimId, address))) {
    return { ok: false, error: 'The claim this card cites no longer exists.' }
  }

  const article = await articleForClaim(claimId)
  await setSlotResolution(
    db,
    slotId,
    article && articleIsRenderable(article)
      ? { candidates: [], status: 'resolved', answered: { brief: slot.brief, route: slot.route } }
      : { candidates: [], status: 'placeholder' },
  )

  refresh(projectId)
  return { ok: true }
}

/**
 * Read the article again. Refuses a record the owner has corrected, because a
 * fetch would throw away the one version of these facts somebody checked.
 */
export async function refetchArticleAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const source = await headlineSource(slotId)
  if ('error' in source) return { ok: false, error: source.error }

  const before = await getArticleSource(db, source.url)
  if (before?.status === 'manual') {
    return {
      ok: false,
      error: 'You have already corrected this article by hand, so a re-fetch would undo your work.',
    }
  }

  const article = await refetchArticle(source.url)
  await setSlotResolution(
    db,
    slotId,
    articleIsRenderable(article)
      ? {
          candidates: [],
          status: 'resolved',
          answered: { brief: source.slot.brief, route: source.slot.route },
        }
      : { candidates: [], status: 'placeholder' },
  )

  refresh(projectId)
  return article.status === 'failed'
    ? { ok: false, error: article.failureReason ?? 'The article could not be read.' }
    : { ok: true }
}

// ---------------------------------------------------------------------------
// The social post card (decision 284)
// ---------------------------------------------------------------------------

const NOT_A_SOCIAL_SLOT_ERROR = 'This is not a post slot.'

/** The post a social slot quotes, and its address, as `headlineSource` does for an article. */
async function socialSource(
  slotId: string,
): Promise<
  { brief: SocialBrief; url: string; slot: { brief: unknown; route: unknown } } | { error: string }
> {
  const slot = await getShotSlot(db, slotId)
  if (!slot) return { error: 'This slot no longer exists.' }

  const parsed = ShotBriefSchema.safeParse(slot.brief)
  if (!parsed.success || parsed.data.type !== 'social') {
    return { error: NOT_A_SOCIAL_SLOT_ERROR }
  }
  return {
    brief: parsed.data,
    url: parsed.data.postUrl,
    slot: { brief: slot.brief, route: slot.route },
  }
}

/**
 * The merged social brief, checked against its own schema before any write,
 * or the refusal in the owner's words. A field the schema cannot read makes
 * `ShotBriefSchema` fail on the whole row, and then nothing short of a
 * re-plan brings the slot back, so no action may store one.
 */
function checkedSocialBrief(brief: SocialBrief): { brief: SocialBrief } | { error: string } {
  const parsed = SocialBriefSchema.safeParse(brief)
  if (parsed.success) return { brief: parsed.data }
  const issue = parsed.error.issues[0]
  const field = issue?.path[0]
  if (issue?.code === 'too_big' && field === 'emphasis') {
    return { error: 'A highlight can be at most 120 characters.' }
  }
  if (issue?.code === 'too_big' && field === 'excerpt') {
    return { error: 'An excerpt can be at most 2,000 characters.' }
  }
  return { error: 'That change would leave this post card unreadable, so it was not saved.' }
}

/**
 * "Set the post's address" (spec section 9). Refuses anything that is not a
 * post address before any row is read, exactly as `setHeadlineArticleAction`
 * refuses a front page. A new address is a real change even when the words
 * on screen have not loaded yet, so the old excerpt and highlight (chosen
 * against the OLD post's text) are cleared rather than carried over, and so
 * is the old post's attached image (and its profile picture, unless the new
 * post is by the same account).
 */
export async function setSocialPostAction(
  projectId: string,
  slotId: string,
  rawUrl: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const url = normalisePostUrl(rawUrl)
  if (url === null) return { ok: false, error: NOT_A_POST_ERROR }

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const current = ShotBriefSchema.safeParse(slot.brief)
  if (!current.success || current.data.type !== 'social') {
    return { ok: false, error: NOT_A_SOCIAL_SLOT_ERROR }
  }

  const brief: SocialBrief = { ...current.data, postUrl: url }
  delete brief.excerpt
  delete brief.emphasis

  // Another post's pictures do not travel with the address. The attached
  // image belongs to the old post alone; the profile picture belongs to the
  // account, so it stays only when the new post is by the same account
  // (compared case-insensitively, since X does), and a handle nobody knows
  // yet on either side counts as a different account.
  const oldUrl = normalisePostUrl(current.data.postUrl) ?? current.data.postUrl
  if (url !== oldUrl) {
    delete brief.mediaAssetId
    const oldHandle = (await getSocialPost(db, oldUrl))?.handle ?? null
    const newHandle = parsePostUrl(rawUrl)?.handle ?? (await getSocialPost(db, url))?.handle ?? null
    const sameAccount =
      oldHandle !== null &&
      newHandle !== null &&
      oldHandle.toLowerCase() === newHandle.toLowerCase()
    if (!sameAccount) delete brief.avatarAssetId
  }

  const checked = checkedSocialBrief(brief)
  if ('error' in checked) return { ok: false, error: checked.error }
  await updateSlotBrief(db, slotId, checked.brief)

  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Post address changed')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/** X's own limit on a display name. Not exported: a 'use server' module may only export async functions. */
const MAX_X_NAME_LENGTH = 50

/** `YYYY-MM-DD` naming a day the calendar has: no month 13, no 30 February. */
function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** What the owner may type when editing a post's fields by hand. */
const SocialEditSchema = z.object({
  authorName: z.string().trim().max(120).optional(),
  handle: z.string().trim().max(20).optional(),
  /** Kept verbatim: never trimmed, never collapsed. */
  text: z.string().max(25000).optional(),
  /** Loosely bounded so a wrongly formatted date still reaches the format check below. */
  postedAt: z.string().trim().max(60).optional(),
})

/**
 * "Edit details" (spec section 9). Edits the post RECORD, not the slot: the
 * same record every other slot quoting this post shares (decision 284, the
 * article store's per-field sticky rule). An empty string clears a field.
 */
export async function saveSocialPostAction(
  projectId: string,
  slotId: string,
  fields: { authorName?: string; handle?: string; text?: string; postedAt?: string },
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const parsed = SocialEditSchema.safeParse(fields)
  if (!parsed.success) return { ok: false, error: 'That edit is not valid.' }
  const data = parsed.data

  if (data.postedAt !== undefined && data.postedAt !== '' && !isCalendarDate(data.postedAt)) {
    return { ok: false, error: 'Use a date like 2024-03-23.' }
  }
  if (data.authorName !== undefined && data.authorName.length > MAX_X_NAME_LENGTH) {
    return { ok: false, error: `A name on X can be at most ${MAX_X_NAME_LENGTH} characters.` }
  }

  let handle: string | null | undefined
  if (data.handle !== undefined) {
    if (data.handle === '') {
      handle = null
    } else {
      const stripped = data.handle.replace(/^@/, '')
      if (!/^[A-Za-z0-9_]{1,15}$/.test(stripped)) {
        return { ok: false, error: 'That is not an X handle.' }
      }
      handle = stripped
    }
  }

  const source = await socialSource(slotId)
  if ('error' in source) return { ok: false, error: source.error }

  const blank = (value: string): string | null => (value === '' ? null : value)

  await setSocialPostManual(db, source.url, {
    ...(data.authorName !== undefined ? { authorName: blank(data.authorName) } : {}),
    ...(handle !== undefined ? { handle } : {}),
    ...(data.text !== undefined ? { text: blank(data.text) } : {}),
    ...(data.postedAt !== undefined ? { postedAt: blank(data.postedAt) } : {}),
  })

  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Post details edited')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Read again". `refetchPost` throws the reader's own reason when a re-read
 * of an EXISTING post refuses, leaving the stored row untouched; this is
 * that reason, handed back in the owner's words rather than a 500.
 */
export async function refetchSocialPostAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const source = await socialSource(slotId)
  if ('error' in source) return { ok: false, error: source.error }

  try {
    await refetchPost(source.url)
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'The post could not be read.',
    }
  }

  // Whether the post's fields exist is not the whole readiness question: an
  // excerpt or highlight this newly read text no longer supports has to
  // refuse too. That is the one rule `resolveSlotBrief` already applies, on
  // the board's own re-resolve path, reading the row `refetchPost` just
  // wrote rather than reaching X again.
  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Post re-read')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * The excerpt and highlight (spec section 9): each is validated against the
 * post's own stored text, never accepted as an unvalidated string. Null clears
 * a field. With no text to check against yet, this refuses in the same words
 * a missing field does on the board, rather than saving something nothing has
 * verified.
 */
export async function saveSocialCardAction(
  projectId: string,
  slotId: string,
  card: { emphasis?: string | null; excerpt?: string | null },
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const source = await socialSource(slotId)
  if ('error' in source) return { ok: false, error: source.error }

  const post = await getSocialPost(db, source.url)
  if (!post || post.text === null) {
    const missing = missingPostFields(
      post ?? { authorName: null, handle: null, text: null, postedAt: null },
    )
    return { ok: false, error: `${SOCIAL_MISSING_PREFIX}${missing.join(', ')}.` }
  }
  const text = post.text

  // Validate the MERGED result, not just the patch: a patch touching only
  // one field still leaves the other at its stored value, and that stored
  // value has to hold up against whichever text ends up on screen. Setting
  // the excerpt alone, with the old highlight left untouched, is exactly the
  // case that slips through if each field is checked against the patch it
  // arrived in rather than the result the save actually produces.
  const finalExcerpt =
    card.excerpt === null
      ? undefined
      : card.excerpt !== undefined
        ? card.excerpt
        : source.brief.excerpt
  if (card.excerpt !== undefined && card.excerpt !== null) {
    if (excerptPlacement(text, card.excerpt) === null) {
      return { ok: false, error: SOCIAL_EXCERPT_NOT_VERBATIM }
    }
  }

  const finalEmphasis =
    card.emphasis === null
      ? undefined
      : card.emphasis !== undefined
        ? card.emphasis
        : source.brief.emphasis
  if (finalEmphasis !== undefined && !phraseIn(finalExcerpt ?? text, finalEmphasis)) {
    return { ok: false, error: SOCIAL_HIGHLIGHT_OUTSIDE }
  }

  const brief: SocialBrief = { ...source.brief }
  if (card.excerpt === null) delete brief.excerpt
  else if (card.excerpt !== undefined) brief.excerpt = card.excerpt
  if (card.emphasis === null) delete brief.emphasis
  else if (card.emphasis !== undefined) brief.emphasis = card.emphasis

  const checked = checkedSocialBrief(brief)
  if ('error' in checked) return { ok: false, error: checked.error }
  await updateSlotBrief(db, slotId, checked.brief)

  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Post card edited')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/** "Remove": drops the avatar or the attached image, keeping everything else. */
export async function removeSocialImageAction(
  projectId: string,
  slotId: string,
  which: 'avatar' | 'media',
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const source = await socialSource(slotId)
  if ('error' in source) return { ok: false, error: source.error }

  const brief: SocialBrief = { ...source.brief }
  if (which === 'avatar') delete brief.avatarAssetId
  else delete brief.mediaAssetId

  const checked = checkedSocialBrief(brief)
  if ('error' in checked) return { ok: false, error: checked.error }
  await updateSlotBrief(db, slotId, checked.brief)

  // Removing the attached image changes the room left for text, which can
  // move a card between ready and "too long" either way, so the slot is
  // judged again rather than left at whatever its old status said.
  const project = await getProject(db, projectId)
  if (project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Post image removed')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Is @EMostaque one of the cast?" (spec section 9). Saves the handle on a
 * cast member this project already has, after confirming the member is
 * actually this project's rather than trusting an id from the client.
 */
export async function linkCastHandleAction(
  projectId: string,
  castMemberId: string,
  handle: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, castMemberId)
  if (invalid) return invalid

  const member = await getCastMember(db, castMemberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  if (member.projectId !== projectId) {
    return { ok: false, error: 'This cast member belongs to another film.' }
  }

  try {
    await setCastXHandle(db, castMemberId, handle)
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'That is not a valid X handle.',
    }
  }

  refresh(projectId)
  return { ok: true }
}

/**
 * "Unlink" (decision 284): undoes a wrong "one of the cast?" answer. Clears
 * the handle on a member this project actually has, then judges the post
 * card the owner pressed it on again, as every other change to the card
 * does. `slotId` is that card: the member id alone does not say which slot
 * the owner is looking at.
 */
export async function unlinkCastHandleAction(
  projectId: string,
  castMemberId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, castMemberId, slotId)
  if (invalid) return invalid

  const member = await getCastMember(db, castMemberId)
  if (!member) return { ok: false, error: 'This cast member no longer exists.' }
  if (member.projectId !== projectId) {
    return { ok: false, error: 'This cast member belongs to another film.' }
  }

  await setCastXHandle(db, castMemberId, null)

  const slot = await getShotSlot(db, slotId)
  const project = await getProject(db, projectId)
  if (slot && slot.projectId === projectId && project?.visualsPhase === 'board') {
    const sent = await sendRefetch(projectId, slotId, 'Cast link removed')
    refresh(projectId)
    return sent
  }
  refresh(projectId)
  return { ok: true }
}

export async function refetchSlotAction(
  projectId: string,
  slotId: string,
  note: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  // Real footage has nothing to fetch (decision 214). The board hides the
  // button, but an action is a POST endpoint of its own.
  if ((slot.brief as { type?: string } | null)?.type === 'archival') {
    return {
      ok: false,
      error:
        'Real-footage slots are not fetched — the brief guides your own search. Upload the ' +
        'image or clip instead.',
    }
  }

  const sent = await sendRefetch(projectId, slotId, note.trim() || 'Another pass')
  refresh(projectId)
  return sent
}

async function sendRefetch(projectId: string, slotId: string, note: string): Promise<ActionResult> {
  // Stamped first (decision 286), so the refresh this action triggers already
  // says the fetch is running, and the card does not offer it again.
  const job: SlotJob = { kind: 'refetch', jobId: newId(), startedAt: new Date().toISOString() }
  await setSlotJob(db, slotId, job)
  try {
    await inngest.send(
      events.visualsRefetchRequested.create({ projectId, slotId, note, jobId: job.jobId }),
    )
    return { ok: true }
  } catch (error) {
    console.error('[visuals] could not send refetch', error)
    await setSlotJob(db, slotId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to re-fetch this slot. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
}

/** Client-side limits repeated server-side. */
const MAX_UPLOAD_IMAGE_BYTES = 8 * 1024 * 1024
// Not exported: a 'use server' module may only export async functions.
const MAX_UPLOAD_VIDEO_BYTES = 200 * 1024 * 1024

const UPLOAD_IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

/** Video is legal ONLY on archival slots — real footage is their point. */
const UPLOAD_VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

/**
 * What one slot may receive, given its brief. Archival slots take real
 * footage — image or video (decision 214); every other visual slot takes a
 * poster image only. Video through the app layer would have violated the
 * architecture ("the web layer never touches a video byte"), but the
 * presigned browser → R2 path (decision 213) means the app never touches
 * these bytes at all — the rule survives, the capability arrives.
 */
function uploadRules(
  slotBrief: unknown,
  fileType: string,
): { extension: string; kind: 'image' | 'video'; maxBytes: number } | { error: string } {
  const briefType = (slotBrief as { type?: string } | null)?.type
  const archival = briefType === 'archival'

  const imageExt = UPLOAD_IMAGE_TYPES[fileType]
  if (imageExt) return { extension: imageExt, kind: 'image', maxBytes: MAX_UPLOAD_IMAGE_BYTES }

  const videoExt = UPLOAD_VIDEO_TYPES[fileType]
  if (videoExt && archival) {
    return { extension: videoExt, kind: 'video', maxBytes: MAX_UPLOAD_VIDEO_BYTES }
  }
  if (videoExt) {
    return {
      error:
        'Video uploads belong to real-footage (archival) slots. This slot takes PNG, JPEG or ' +
        'WebP images.',
    }
  }
  return {
    error: archival
      ? 'Only PNG, JPEG or WebP images, or MP4, MOV or WebM video, can be uploaded here.'
      : 'Only PNG, JPEG or WebP images can be uploaded here.',
  }
}

/**
 * `Upload own` — the bytes go browser → R2 directly, in two actions
 * (decision 213, the exact decision-205 shape): a single action carrying the
 * file dies at Vercel's ~4.5 MB edge cap (Next refuses over 1 MB) before any
 * validation runs. The browser asks for a presigned PUT URL, uploads to R2
 * itself, then asks for the row; the server recomputes the key from the
 * fingerprint and verifies the object landed at a legal size before
 * anything is recorded.
 */
export async function createOwnUploadAction(input: {
  projectId: string
  slotId: string
  fileType: string
  fileSize: number
  contentHash: string
  /** What the finalised upload becomes: the slot's own shot, or a social card's avatar or attached image. */
  purpose?: 'shot' | 'social-avatar' | 'social-image'
}): Promise<ActionResult & { url?: string; key?: string }> {
  await requireOwner()

  const invalid = badIds(input.projectId, input.slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, input.slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const rules = uploadRules(slot.brief, input.fileType)
  if ('error' in rules) return { ok: false, error: rules.error }

  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, error: 'That file looks empty.' }
  }
  if (input.fileSize > rules.maxBytes) {
    return {
      ok: false,
      error: `That file is over the ${Math.round(rules.maxBytes / 1024 / 1024)} MB limit.`,
    }
  }
  if (!/^[0-9a-f]{64}$/.test(input.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (!storageConfigured()) {
    return {
      ok: false,
      error: 'Uploads need R2 configured — there is nowhere to store the file.',
    }
  }

  const key = `${R2_PREFIX}/uploads/${input.projectId}/${input.contentHash}.${rules.extension}`
  return { ok: true, url: await presignPut(key, input.fileType), key }
}

export async function finaliseOwnUploadAction(input: {
  projectId: string
  slotId: string
  fileType: string
  fileName: string
  contentHash: string
  /**
   * Video metadata, read by the browser from the file it uploaded. Trusted
   * for what it is used for (timeline maths in a single-owner console);
   * existence and size are verified against the bucket regardless.
   */
  durationMs?: number
  width?: number
  height?: number
  /** What this upload becomes: the slot's own shot, or a social card's avatar or attached image. */
  purpose?: 'shot' | 'social-avatar' | 'social-image'
}): Promise<ActionResult> {
  await requireOwner()

  const invalid = badIds(input.projectId, input.slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, input.slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const rules = uploadRules(slot.brief, input.fileType)
  if ('error' in rules) return { ok: false, error: rules.error }

  if (!/^[0-9a-f]{64}$/.test(input.contentHash)) {
    return { ok: false, error: 'The file could not be fingerprinted. Try choosing it again.' }
  }
  if (!storageConfigured()) {
    return {
      ok: false,
      error: 'Uploads need R2 configured — there is nowhere to store the file.',
    }
  }

  // The key is recomputed, never taken from the caller — this flow can only
  // ever record an object it issued the URL for. Verified against the
  // bucket: the row is a promise the board can display this file.
  const contentHash = input.contentHash
  const key = `${R2_PREFIX}/uploads/${input.projectId}/${contentHash}.${rules.extension}`
  const head = await headObject(key)
  if (!head) {
    return { ok: false, error: 'The upload never arrived in storage. Try again.' }
  }
  if (head.size > rules.maxBytes) {
    await deleteObject(key)
    return {
      ok: false,
      error: `That file is over the ${Math.round(rules.maxBytes / 1024 / 1024)} MB limit.`,
    }
  }
  const dims = {
    ...(input.width && input.width > 0 ? { width: Math.round(input.width) } : {}),
    ...(input.height && input.height > 0 ? { height: Math.round(input.height) } : {}),
    ...(rules.kind === 'video' && input.durationMs && input.durationMs > 0
      ? { durationMs: Math.round(input.durationMs) }
      : {}),
  }

  // A social card's avatar or attached image is not the slot's shot: it
  // never joins the candidate strip, it just fills a field on the brief
  // (decision 284). Everything up to here (byte verification) is shared;
  // past this point the two purposes diverge completely.
  if (input.purpose === 'social-avatar' || input.purpose === 'social-image') {
    const parsed = ShotBriefSchema.safeParse(slot.brief)
    if (!parsed.success || parsed.data.type !== 'social') {
      return { ok: false, error: NOT_A_SOCIAL_SLOT_ERROR }
    }
    const asset = await upsertAssetByHash(db, {
      kind: 'image',
      r2Key: key,
      licence: 'Uploaded by owner',
      contentHash,
      ...dims,
    })
    const brief: SocialBrief = { ...parsed.data }
    if (input.purpose === 'social-avatar') brief.avatarAssetId = asset.id
    else brief.mediaAssetId = asset.id
    const checked = checkedSocialBrief(brief)
    if ('error' in checked) return { ok: false, error: checked.error }
    await updateSlotBrief(db, input.slotId, checked.brief)

    // An attached image changes the room left for the post's text, so the
    // slot is judged again rather than left resolved on the strength of the
    // upload alone.
    const project = await getProject(db, input.projectId)
    if (project?.visualsPhase === 'board') {
      const sent = await sendRefetch(input.projectId, input.slotId, 'Post image uploaded')
      refresh(input.projectId)
      return sent
    }
    refresh(input.projectId)
    return { ok: true }
  }

  return attachOwnFile({
    projectId: input.projectId,
    slot,
    key,
    contentHash,
    kind: rules.kind,
    summary: input.fileName,
    dims,
  })
}

/**
 * Record an object in the bucket as this slot's chosen candidate.
 *
 * Shared by the two ways a file arrives — the browser's presigned upload and
 * a pasted web address (decision 214, amended) — because everything from the
 * asset row onwards is identical and two copies of it would drift.
 */
async function attachOwnFile(input: {
  projectId: string
  slot: Awaited<ReturnType<typeof getShotSlot>> & object
  key: string
  contentHash: string
  kind: 'image' | 'video'
  summary: string
  dims: { width?: number; height?: number; durationMs?: number }
  /** Where a pasted image came from; absent for a file off the producer's disk. */
  sourceUrl?: string
  /** Defaults to the producer's own upload; a generated set plate says so. */
  licence?: string
  /** Known already for a picture the app made; asked on the card otherwise. */
  rights?: FootageRights
}): Promise<ActionResult> {
  const asset = await upsertAssetByHash(db, {
    kind: input.kind,
    r2Key: input.key,
    licence: input.licence ?? 'Uploaded by owner',
    contentHash: input.contentHash,
    ...input.dims,
  })

  // The same file already answered for elsewhere in the film is not asked about again.
  const id = `upload-${input.contentHash.slice(0, 12)}`
  const rights =
    input.rights ??
    (await listShotSlots(db, input.projectId))
      .flatMap((slot) => slot.candidates)
      .map((entry) => SlotCandidateSchema.safeParse(entry))
      .find((parsed) => parsed.success && parsed.data.id === id && parsed.data.rights)?.data?.rights

  const candidate: SlotCandidate = SlotCandidateSchema.parse({
    id,
    provider: 'upload',
    ...(rights ? { rights } : {}),
    kind: input.kind,
    // The address is kept as provenance where there is one; the bytes in R2
    // are what the render reads either way.
    sourceUrl: input.sourceUrl ?? `upload://${input.contentHash}`,
    assetId: asset.id,
    r2Key: input.key,
    licence: asset.licence,
    summary: input.summary,
    chosen: true,
    ...input.dims,
  })

  // The upload joins the strip and wins the choice; fetched candidates stay
  // for comparison, un-chosen.
  const existing = Array.isArray(input.slot.candidates) ? input.slot.candidates : []
  const others = existing
    .map((entry) => SlotCandidateSchema.safeParse(entry))
    .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
    .filter((entry) => entry.id !== candidate.id)
    .map(({ chosen: _chosen, ...rest }) => rest)

  await setSlotResolution(db, input.slot.id, {
    candidates: [candidate, ...others],
    status: 'resolved',
    chosenAssetId: asset.id,
    // An upload answers the brief the slot already carries; nothing here
    // rewrites it.
    answered: { brief: input.slot.brief, route: input.slot.route },
  })

  refresh(input.projectId)
  return { ok: true }
}

/**
 * The same thing by web address rather than by file (decision 214, amended):
 * real footage is usually found online, and saving it first only to upload it
 * is a step for nothing.
 *
 * Images only. Video is legal on archival slots by file, but pulling 200 MB
 * through the server is exactly the byte handling decision 213 removed, and
 * the presigned path exists for it.
 */
export async function addSlotImageFromUrlAction(input: {
  projectId: string
  slotId: string
  url: string
}): Promise<ActionResult> {
  await requireOwner()

  const invalid = badIds(input.projectId, input.slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, input.slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked
  if (!storageConfigured()) {
    return { ok: false, error: 'Uploads need R2 configured — there is nowhere to store the file.' }
  }

  const fetched = await fetchRemoteImage(input.url, { maxBytes: MAX_UPLOAD_IMAGE_BYTES })
  if (!fetched.ok) return { ok: false, error: fetched.error }
  const { bytes, mimeType, width, height, resolvedUrl } = fetched.image

  // Run it past the slot's own rules, so an address cannot put an image
  // somewhere a file of the same type could not go.
  const rules = uploadRules(slot.brief, mimeType)
  if ('error' in rules) return { ok: false, error: rules.error }

  const contentHash = createHash('sha256').update(bytes).digest('hex')
  const key = `${R2_PREFIX}/uploads/${input.projectId}/${contentHash}.${rules.extension}`
  try {
    await putObject(key, bytes, mimeType)
  } catch {
    return { ok: false, error: 'That image could not be saved to storage. Try again.' }
  }

  return attachOwnFile({
    projectId: input.projectId,
    slot,
    key,
    contentHash,
    kind: 'image',
    summary: new URL(resolvedUrl).pathname.split('/').pop() || resolvedUrl,
    dims: { width, height },
    sourceUrl: resolvedUrl,
  })
}

/** How a plate's view reads in the summary under a chosen shot. */
const PLATE_VIEW_WORDS: Record<SetPlateView, string> = {
  north: 'north wall',
  east: 'east wall',
  south: 'south wall',
  west: 'west wall',
  detail: 'detail',
  other: 'photo',
}

/**
 * A set's photo as this slot's shot (decision 278): the plates the producer
 * holds of a room are offered beside the film's other shots in "Use an
 * existing shot". The bytes are copied to the slot's own upload key, because
 * removing a set deletes its plates and the slot must keep its picture.
 *
 * A real-footage slot takes only a plate the producer uploaded: a generated
 * plate is the film's own invention, not footage of the real place.
 */
export async function showSetPhotoAction(input: {
  projectId: string
  slotId: string
  setId: string
  contentHash: string
}): Promise<ActionResult> {
  await requireOwner()

  const invalid = badIds(input.projectId, input.slotId, input.setId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, input.slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked

  const set = await getProjectSet(db, input.setId)
  if (!set || set.projectId !== input.projectId) {
    return { ok: false, error: 'This set no longer exists.' }
  }
  const plate = set.plates.find((entry) => entry.contentHash === input.contentHash)
  if (!plate) return { ok: false, error: 'That photo is no longer in the set.' }
  if (
    (slot.brief as { type?: string } | null)?.type === 'archival' &&
    plate.origin !== 'uploaded'
  ) {
    return {
      ok: false,
      error: 'A real-footage slot takes only a photo you uploaded; this one was generated.',
    }
  }

  const rules = uploadRules(slot.brief, plate.mimeType)
  if ('error' in rules) return { ok: false, error: rules.error }
  if (!storageConfigured()) {
    return {
      ok: false,
      error: 'Set photos need R2 configured — there is nowhere to read them from.',
    }
  }

  let bytes: Buffer
  try {
    bytes = Buffer.from((await getObjectBytes(plate.r2Key)).bytes)
  } catch {
    return { ok: false, error: 'That photo could not be read from storage. Try again.' }
  }
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  const key = `${R2_PREFIX}/uploads/${input.projectId}/${contentHash}.${rules.extension}`
  try {
    await putObject(key, bytes, plate.mimeType)
  } catch {
    return { ok: false, error: 'That photo could not be saved to storage. Try again.' }
  }

  return attachOwnFile({
    projectId: input.projectId,
    slot,
    key,
    contentHash,
    kind: 'image',
    summary: `${set.name}, ${PLATE_VIEW_WORDS[plate.view]}`,
    dims: { width: plate.width, height: plate.height },
    sourceUrl: `set://${set.id}/${plate.contentHash}`,
    licence: plate.origin === 'uploaded' ? 'Uploaded by owner' : 'Generated set plate',
    ...(plate.origin === 'uploaded' ? {} : { rights: { basis: 'own' as const } }),
  })
}

// ---------------------------------------------------------------------------
// Direction (decision 252): the Director's Book on the plan screen
// ---------------------------------------------------------------------------

/** Save the owner's edited Director's Book. Free; the next re-plan reads it. */
export async function saveDirectionAction(projectId: string, book: unknown): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  if (project.visualsPhase !== 'plan') {
    return { ok: false, error: 'Direction is edited at the plan checkpoint only.' }
  }

  const parsed = DirectorsBookSchema.safeParse(book)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return {
      ok: false,
      error: `That direction does not validate: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'unknown'}`,
    }
  }

  await setProjectDirection(db, projectId, parsed.data)
  refresh(projectId)
  return { ok: true }
}

/** Redraft the book with one model call. The owner's edits are replaced. */
export async function redraftDirectionAction(projectId: string): Promise<ActionResult> {
  return sendReplan(projectId, 'direction')
}

/**
 * Redraft the book and start the cast and the sets over (decision 550). The
 * people and sets the producer removed are forgotten, so the book is not
 * handed their names and what it writes is cast and built as new. Whatever is
 * still on the Cast and Sets cards is kept. The same one model call.
 */
export async function redraftDirectionFreshAction(projectId: string): Promise<ActionResult> {
  return sendReplan(projectId, 'direction', { fresh: true })
}

/** Plan every chapter again from the saved book. Pre-fetched slots are discarded. */
export async function replanShotsAction(projectId: string): Promise<ActionResult> {
  return sendReplan(projectId, 'shots')
}

/**
 * Rewrite only the briefs the craft check flags (decision 271). Pre-fetched
 * slots among them are fetched again; every other slot is left alone.
 */
export async function repairPlanAction(projectId: string): Promise<ActionResult> {
  return sendReplan(projectId, 'repair')
}

async function sendReplan(
  projectId: string,
  op: 'direction' | 'shots' | 'repair',
  /** `fresh`: a redraft that starts the cast and the sets over (decision 550). */
  options: { fresh?: boolean } = {},
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  if (project.visualsPhase !== 'plan') {
    return { ok: false, error: 'The plan checkpoint is not open on this project.' }
  }
  if (await hasLiveStretch(projectId)) return { ok: false, error: STRETCH_RUNNING }
  // Re-planning reads the narration's timings, and then clears the re-sped mark:
  // it must not run over takes a re-speed is still rewriting.
  if (await respeedRunning(db, projectId)) return { ok: false, error: RESPEED_RUNNING }

  // Carried only when set, so an ordinary job and its event read as they always have.
  const fresh = options.fresh ? { fresh: true as const } : {}
  const job: VisualsJob = { op, jobId: newId(), startedAt: new Date().toISOString(), ...fresh }
  await setVisualsJob(db, projectId, job)
  try {
    await inngest.send(
      events.visualsReplanRequested.create({ projectId, op, jobId: job.jobId, ...fresh }),
    )
  } catch (error) {
    console.error('[visuals] could not send replan', error)
    await setVisualsJob(db, projectId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to re-plan. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Redirect the scene" (decision 252): an image model refused this still,
 * so the slot-redirector asks for the same beat without the likeness. The
 * work happens behind the cost guard, never in the request handler.
 */
export async function redirectSceneAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot) return { ok: false, error: 'This slot no longer exists.' }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked
  if ((slot.brief as { type?: string } | null)?.type !== 'still') {
    return { ok: false, error: 'Only an AI image slot can be redirected.' }
  }

  const job: SlotJob = { kind: 'redirect', jobId: newId(), startedAt: new Date().toISOString() }
  await setSlotJob(db, slotId, job)
  try {
    await inngest.send(
      events.visualsRedirectRequested.create({ projectId, slotId, jobId: job.jobId }),
    )
  } catch (error) {
    console.error('[visuals] could not send redirect', error)
    await setSlotJob(db, slotId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to redirect this scene. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Paint <name> as a cast member" (decision 589): the way on for a shot the
 * app held back because it names a real person. They join the cast and get a
 * painted portrait, the shot becomes a painting of them, and on the board it
 * is fetched. A person who already has their portrait costs the still alone.
 *
 * The portrait is bought inside the request, as the Cast card's own portraits
 * are. If it fails the shot stays held and a second press starts from there.
 */
export async function paintRealPersonAction(
  projectId: string,
  slotId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, slotId)
  if (invalid) return invalid

  const slot = await getShotSlot(db, slotId)
  if (!slot || slot.projectId !== projectId) {
    return { ok: false, error: 'This slot no longer exists.' }
  }
  const linked = await linkedSlotRefusal(slot)
  if (linked) return linked
  if (liveSlotJob(slot.pendingJob) !== null) {
    return { ok: false, error: 'Wait for the job running on this shot to finish.' }
  }
  const brief = StillBriefSchema.safeParse(slot.brief)
  if (!brief.success) return { ok: false, error: 'Only an AI image slot can be painted.' }

  const book = DirectorsBookSchema.safeParse((await getProject(db, projectId))?.direction)
  const { bible } = await channelForProject(db, projectId)
  const person = book.success
    ? paintableIn(brief.data, book.data, bible.castMode, await listCastMembers(db, projectId))
    : null
  if (!book.success || person === null) {
    return { ok: false, error: 'This shot names nobody the film is holding back.' }
  }

  let painted
  try {
    painted = await castAndPaint(projectId, book.data, person.name)
  } catch (error) {
    console.error('[visuals] could not cast a real person', slotId, error)
    return {
      ok: false,
      error:
        error instanceof ValidationError
          ? error.message
          : `${person.name} could not be added to the cast.`,
    }
  }
  // The person may be in the cast now even when the portrait failed.
  refresh(projectId)
  if (!painted.ok) return painted

  // Read again: a portrait takes long enough for the shot to be edited or given a job.
  const now = await getShotSlot(db, slotId)
  const current = StillBriefSchema.safeParse(now?.brief)
  if (
    !now ||
    !current.success ||
    liveSlotJob(now.pendingJob) !== null ||
    JSON.stringify(current.data) !== JSON.stringify(brief.data)
  ) {
    return {
      ok: false,
      error: `${person.name} is painted, but this shot changed meanwhile and was left as it is.`,
    }
  }
  await updateSlotBrief(
    db,
    slotId,
    paintedPersonBrief(
      current.data,
      // The cast's own name: it is what joins the shot to the portrait.
      { name: painted.member.name, role: painted.member.role },
      { ...(await filmPeopleFor(projectId)), painted: bible.medium === 'painting' },
    ),
  )
  const project = await getProject(db, projectId)
  const sent: ActionResult =
    project?.visualsPhase === 'board'
      ? await sendRefetch(projectId, slotId, `${person.name} cast and painted`)
      : { ok: true }
  refresh(projectId)
  return sent
}

/** The longest note the owner may give a stretch re-plan; the event repeats it. */
const MAX_STRETCH_NOTE = 500

/**
 * "Re-plan these shots" (the stretch re-plan design, 3.3): the owner selected
 * a run of neighbouring shots in one chapter and the planner plans only that
 * stretch again. Every refusal is decided here, before any stamp, so a press
 * that cannot work never spends anything; the stretch-replanner cuts the same
 * stretch again from the rows it finds.
 */
export async function replanStretchAction(
  projectId: string,
  slotIds: string[],
  note: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, ...slotIds)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'This project no longer exists.' }
  // The phase outlives the stage: it stays `board` after the visuals gate is
  // approved and `plan` through a voice re-run, so the stage is checked too.
  if (
    project.stage !== 'visuals' ||
    (project.visualsPhase !== 'plan' && project.visualsPhase !== 'board')
  ) {
    return { ok: false, error: 'The visuals stage is not open on this project.' }
  }
  // The runner clears the plan job as the fetch pass starts, so the fetch is
  // read the board's way (decision 286), not from the job alone.
  if (
    project.visualsJob ||
    isFetching(project.visualsPhase, project, await hasLiveRun(db, projectId))
  ) {
    return { ok: false, error: 'Wait for the running plan job to finish.' }
  }

  const all = await listShotSlots(db, projectId)
  const wanted = new Set(slotIds)
  const selected = all.filter((row) => wanted.has(row.id))
  if (selected.some((row) => liveSlotJob(row.pendingJob) !== null)) {
    return { ok: false, error: 'One of these shots is still busy. Wait for it to finish.' }
  }

  // The same rows and paragraphs the function's `cut` step reads. A selection
  // with a row missing, or spread over chapters, gets the neighbours copy from
  // `cutStretch` itself (the first row's chapter is the one it cuts).
  const sources = await latestScriptParagraphSources(db, projectId)
  const { format } = await channelForProject(db, projectId)
  const paragraphs = timedParagraphs({
    chapters: sources.chapters,
    takes: await listVoiceTakes(db, projectId),
    wordsPerMinute: format.wordsPerMinute,
  })
  const chapterId = selected[0]?.chapterId ?? ''
  const cut = cutStretch({
    chapterRows: anchoredChapterRows(all, chapterId, paragraphs),
    selectedIds: slotIds,
    paragraphs,
  })
  if (!cut.ok) return { ok: false, error: cut.refused }

  const steer = note.trim()
  if (steer.length > MAX_STRETCH_NOTE) {
    return { ok: false, error: 'Keep the note under 500 characters.' }
  }

  // Stamped first (decision 286), so the refresh this action triggers already
  // says these shots are busy. Screen order, as the event carries them: the
  // board's order, whatever order the press sent them in.
  const ordered = selected.map((row) => row.id)
  const job: SlotJob = { kind: 'stretch', jobId: newId(), startedAt: new Date().toISOString() }
  for (const slotId of ordered) await setSlotJob(db, slotId, job)
  try {
    await inngest.send(
      events.visualsStretchRequested.create({
        projectId,
        chapterId,
        slotIds: ordered,
        ...(steer === '' ? {} : { note: steer }),
        jobId: job.jobId,
      }),
    )
  } catch (error) {
    console.error('[visuals] could not send stretch re-plan', error)
    for (const slotId of ordered) await setSlotJob(db, slotId, null)
    return {
      ok: false,
      error:
        'Could not reach Inngest to re-plan these shots. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
  refresh(projectId)
  return { ok: true }
}

/**
 * "Finish now at full price" (batched stills): the owner will not wait for
 * Google's batch jobs. Every row still `sent` moves to `finish-now` (a row
 * `sending` has no job to cancel; a settled row already holds its results),
 * its job is cancelled with Google so it stops billing, and one
 * `visuals/still-batch.settled` event per row wakes the run, which collects
 * what came back and draws the leftovers at full price. A refused cancel is
 * logged, not fatal: the event is sent regardless.
 */
export async function finishStillBatchesNow(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const moved: { id: string; batchName: string | null }[] = []
  for (const row of await listProjectOpenStillBatches(db, projectId)) {
    if (row.state !== 'sent') continue
    // Guarded: a collect or a Stop that got there first wins.
    if (await setStillBatchStateFrom(db, row.id, 'sent', 'finish-now')) {
      moved.push({ id: row.id, batchName: row.batchName })
    }
  }
  if (moved.length === 0) return { ok: true }

  try {
    const { api, options } = await batchService()
    for (const row of moved) {
      if (row.batchName === null) continue
      try {
        await api.cancel(row.batchName, options)
      } catch (error) {
        console.error('[visuals] could not cancel still batch', row.id, (error as Error).message)
      }
    }
  } catch (error) {
    console.error('[visuals] no batch service to cancel with', (error as Error).message)
  }

  let unsent = 0
  for (const row of moved) {
    try {
      await inngest.send(events.stillBatchSettled.create({ projectId, batchId: row.id }))
    } catch (error) {
      unsent += 1
      console.error('[visuals] could not send still batch settled', row.id, error)
    }
  }
  refresh(projectId)
  return unsent === 0
    ? { ok: true }
    : {
        ok: false,
        error:
          'The batches were stopped, but Inngest could not be reached to carry on. ' +
          'The five-minute check will pick them up, or press Stop and run again.',
      }
}
