'use server'

import {
  PIPELINE_STAGES,
  blockingClaims,
  cancelRunsForProject,
  releaseTextJobs,
  releaseThumbnailWork,
  channelForProject,
  currentBible,
  deleteProject,
  getDossier,
  getLatestScript,
  getProject,
  hasLiveRun,
  latestRender,
  markProjectCancelled,
  moveProjectBible,
  projectDeletionSummary,
  renameProject,
  renderInFlight,
  reviewRunning,
  setProjectStage,
  setVisualsPhase,
  shotSlotStatuses,
  updateRender,
} from '@boom-busters/db'
import { renderFault } from '@/lib/preview-review'
import { voiceGateBlockedReason } from '@/lib/voice-review'
import type { ProjectStage } from '@boom-busters/db'
import {
  EXAMPLE_SLOT_IDS,
  GateStageSchema,
  ProviderSchema,
  UlidSchema,
  isBibleComplete,
  visualsApprovalBlockedReason,
} from '@boom-busters/schemas'
import type { GateStage } from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { events } from '@/inngest/events'
import { inngest } from '@/inngest/client'
import { brokerConfigured, cancelRender } from '@/lib/broker'
import { channelWriteRefusal } from '@/lib/channel-lookup'
import { db } from '@/lib/db'
import { settleRenderLedger } from '@/inngest/lib/render-ledger'
import { RECHECK_RUNNING } from '@/lib/script-review-messages'
import { RESPED_SINCE_PLAN, RESPEED_RUNNING } from '@/lib/resped-since-plan'
import { narrationSpeedRefusal, respeedRunning } from '@/lib/voice-speed-state'
import { hasLiveStretch, STRETCH_RUNNING } from '@/lib/stretch-jobs'
import { dossierChangesRefusal } from '@/lib/run-state'

/**
 * The buttons that drive a run (build spec section 11.1: every action is a
 * visible, labelled button).
 *
 * Each action is a POST endpoint in its own right, so each re-checks the
 * session rather than trusting `proxy.ts`, and each validates its arguments
 * with the same Zod schema the Inngest function will validate them with.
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

function badId(projectId: string): ActionResult | null {
  return UlidSchema.safeParse(projectId).success ? null : { ok: false, error: 'Unknown project' }
}

/**
 * Send an event, turning an unreachable orchestrator into a message rather
 * than a 500.
 *
 * Locally that means the Inngest Dev Server is not running; in production it
 * means Inngest is down or the keys are wrong. Either way the honest thing is
 * to say so on the button the user just pressed.
 */
async function send(
  event: Parameters<typeof inngest.send>[0],
  what: string,
): Promise<ActionResult> {
  try {
    await inngest.send(event)
    return { ok: true }
  } catch (error) {
    console.error(`[projects] could not send ${what}`, error)
    return {
      ok: false,
      error:
        `Could not reach Inngest to ${what}. ` +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }
}

function refresh(projectId: string): void {
  revalidatePath('/c/[slug]', 'layout')
  revalidatePath(`/projects/${projectId}`)
}

// ---------------------------------------------------------------------------
// The channel's latest bible
// ---------------------------------------------------------------------------

/**
 * Move a project onto its channel's current bible version.
 *
 * A project is frozen to the version current when it started. This is the
 * owner's deliberate step forward: stages already done keep their text, and
 * stages run after it read the new version (each reads its bible inside its
 * own step). It refuses a latest version that is incomplete, judged by its own
 * record against today's slot registry, so a half-written bible cannot reach a
 * run through here.
 */
export async function moveToLatestBibleAction(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  // Runners read the bible in every step, so a stage under way would mix two
  // versions. Parked at a review gate, failed or idle, there is nothing to mix.
  if (project.stageStatus === 'running') {
    return {
      ok: false,
      error: 'A stage is running. Wait for it to finish or stop it, then use the latest bible.',
    }
  }

  const frozen = await channelForProject(db, projectId)
  const current = await currentBible(db, frozen.channelId)
  if (!isBibleComplete(current.bible, EXAMPLE_SLOT_IDS)) {
    return {
      ok: false,
      error: 'The latest bible is incomplete. Complete it in the Bible tab first.',
    }
  }
  if (current.id === frozen.bibleId) {
    return { ok: false, error: 'This project already uses the latest bible' }
  }

  await moveProjectBible(db, projectId, current.id)
  refresh(projectId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Renaming
// ---------------------------------------------------------------------------

/**
 * Give a project a new title. Decision 457's title mode burns the title into
 * the film's title card at assembly, so the owner needs to be able to fix it.
 * An archived channel is read-only, so its projects are not renamed either.
 */
export async function renameProjectAction(projectId: string, title: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const trimmed = title.trim()
  if (trimmed.length < 3) {
    return { ok: false, error: 'Give the project a title of at least 3 characters.' }
  }
  if (trimmed.length > 200) return { ok: false, error: 'Keep the title under 200 characters.' }

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }
  const { channelId } = await channelForProject(db, projectId)
  const refused = await channelWriteRefusal(channelId)
  if (refused) return refused

  if (!(await renameProject(db, projectId, trimmed))) {
    return { ok: false, error: 'Unknown project' }
  }
  refresh(projectId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Restarting
// ---------------------------------------------------------------------------

/**
 * Run the current stage again.
 *
 * There is deliberately no "start" action. Research begins when the project is
 * created and every later stage begins when the one before it is approved, so
 * the only thing a human ever needs is a way back from a stage that stopped —
 * a failure, a Stop, or a project stranded at a review with no run behind it.
 *
 * This replaces `startDemoPipeline`, which was M2 scaffolding and outlived its
 * purpose badly. It was the only button on the project screen, so it read as
 * *the* way to start a project; pressing it reset the stage and started the
 * no-op demo pipeline **alongside** the real dossier run. The demo then opened
 * and closed genuine review gates on a genuine project, and approving one of
 * its fake gates sent `gate/dossier.approved` to the script runner with no
 * dossier written — which is exactly the "The dossier is gone, so there is
 * nothing to script from" failure in the production run mirror.
 */
export async function restartStage(projectId: string, stage?: string): Promise<ActionResult> {
  const approvedBy = await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }

  /**
   * Which stage to re-run, defaulting to the one the project is on.
   *
   * Taking it as an argument is what makes going *back* possible. Without it a
   * project that had reached `script` could only ever re-run the script: its
   * dossier — the research the narration was written from — was unreachable,
   * which is half of why the rail needed to be navigable at all.
   */
  const target = stage ?? project.stage
  if (!PIPELINE_STAGES.includes(target as ProjectStage)) {
    return { ok: false, error: `Unknown stage "${target}"` }
  }
  // The one step forward allowed: an approved script waits here for Generate
  // voice (decision 558), so its next stage is entered from this button.
  const generatingVoice =
    target === 'voice' && project.stage === 'script' && project.stageStatus === 'approved'
  if (
    !generatingVoice &&
    PIPELINE_STAGES.indexOf(target as ProjectStage) > PIPELINE_STAGES.indexOf(project.stage)
  ) {
    // Re-running a stage the project has not reached would run it on inputs
    // that do not exist yet.
    return { ok: false, error: `This project has not reached the ${target} stage yet.` }
  }

  // A second run would race the first over the same stage columns. The mirror
  // is what knows, not `stageStatus`: a project left at `awaiting_review` with
  // no run behind it must still be restartable.
  // Before the generic refusal below: a re-speed is a live run too, and the
  // owner needs to hear it is the narration being rewritten.
  if (target === 'voice' && (await respeedRunning(db, projectId))) {
    return { ok: false, error: RESPEED_RUNNING }
  }
  if (await hasLiveRun(db, projectId)) {
    return {
      ok: false,
      error: 'This project already has a run in flight. Stop it first if you want to start over.',
    }
  }

  /**
   * A stage cannot be re-run without the thing it is run *from*.
   *
   * The script runner's first step loads the dossier and gives up if there
   * isn't one. Re-running `script` on a project with no dossier therefore fails
   * every time, and the production run mirror shows exactly that: a
   * `script`/`failed` project with no dossier row, restarted from this action,
   * dying on `load-dossier` with "The dossier is gone, so there is nothing to
   * script from." A button that can only fail should not be a button.
   */
  if (target === 'script' && !(await getDossier(db, projectId))) {
    return {
      ok: false,
      error:
        'There is no dossier to write this script from. Run the dossier stage first — the ' +
        'script is written from its claims.',
    }
  }

  // The same rule one stage down: narration is read from the script.
  if (target === 'voice' && !(await getLatestScript(db, projectId))) {
    return {
      ok: false,
      error:
        'There is no script to narrate. Run the script stage first — the narration is read from ' +
        'its chapters.',
    }
  }

  // And once more: the shot list is planned against the script's paragraphs.
  if (target === 'visuals' && !(await getLatestScript(db, projectId))) {
    return {
      ok: false,
      error:
        'There is no script to plan visuals for. Run the script stage first — the board is ' +
        'planned against its paragraphs.',
    }
  }

  // Assembly compiles narration takes cut to the script's paragraphs.
  if (target === 'assembly' && !(await getLatestScript(db, projectId))) {
    return {
      ok: false,
      error:
        'There is no script to assemble. Run the script stage first — the timeline is compiled ' +
        'from its paragraphs and their takes.',
    }
  }

  // Shorts are cut from the rendered master, and `master.ready` names it.
  let shortsMasterRenderId: string | null = null
  if (target === 'shorts') {
    const master = await latestRender(db, projectId)
    if (!master || master.status !== 'done') {
      return {
        ok: false,
        error:
          'There is no finished master render to cut Shorts from. Run the assembly stage ' +
          'first — Shorts are cut from the rendered master.',
      }
    }
    shortsMasterRenderId = master.id
  }

  /**
   * Re-entering a stage means re-sending the event its runner triggers on.
   * Only stages with runners appear here; anything else would send an event
   * nothing is subscribed to, report success, and do nothing.
   */
  const entry =
    target === 'dossier'
      ? events.projectCreated.create({ projectId, caseId: project.caseId })
      : target === 'script'
        ? events.dossierApproved.create({ projectId, approvedBy })
        : target === 'voice'
          ? events.voiceGenerateRequested.create({ projectId, requestedBy: approvedBy })
          : target === 'visuals'
            ? events.voiceApproved.create({ projectId, approvedBy })
            : target === 'assembly'
              ? events.visualsApproved.create({ projectId, approvedBy })
              : target === 'shorts' && shortsMasterRenderId
                ? events.projectMasterReady.create({ projectId, renderId: shortsMasterRenderId })
                : null

  if (!entry) {
    return {
      ok: false,
      error: `The ${target} stage has no runner yet, so there is nothing to restart.`,
    }
  }

  /**
   * The project moves back to the stage being re-run.
   *
   * Downstream work is deliberately left where it is (decision, PROGRESS.md
   * M3.2): the old script stays in the database and stays readable, and the
   * version stamp it carries is what makes the rail show it as built from
   * research that has since been replaced. Deleting it here would make a
   * mis-click destroy work that was paid for.
   */
  await setProjectStage(db, projectId, {
    stage: target as ProjectStage,
    stageStatus: 'queued',
    inngestRunId: null,
    // The stop this is recovering from is over. Left in place it would keep
    // every screen calling a running project cancelled.
    cancelledAt: null,
  })

  // A visuals re-run starts BEFORE the plan exists. Without this, a stale
  // 'board' (or 'plan') phase shows yesterday's checkpoint while the shot
  // list regenerates; the runner re-stamps 'plan' the moment it saves.
  if (target === 'visuals') {
    await setVisualsPhase(db, projectId, null)
  }

  const sent = await send(entry, 'restart the stage')

  refresh(projectId)
  return sent
}

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

const GATE_EVENT = {
  dossier: events.dossierApproved,
  script: events.scriptApproved,
  voice: events.voiceApproved,
  visuals: events.visualsApproved,
  preview: events.previewApproved,
} as const satisfies Record<GateStage, unknown>

const CHANGES_EVENT = {
  dossier: events.dossierChangesRequested,
  script: events.scriptChangesRequested,
  voice: events.voiceChangesRequested,
  visuals: events.visualsChangesRequested,
  preview: events.previewChangesRequested,
} as const satisfies Record<GateStage, unknown>

export async function approveGate(
  projectId: string,
  stage: string,
  options?: { acknowledgePlaceholders?: number },
): Promise<ActionResult> {
  const approvedBy = await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const parsedStage = GateStageSchema.safeParse(stage)
  if (!parsedStage.success) return { ok: false, error: `Unknown gate "${stage}"` }

  const project = await getProject(db, projectId)
  if (project?.stageStatus !== 'awaiting_review' || !(await hasLiveRun(db, projectId))) {
    // Refused rather than sent into the void: an approval with no run waiting
    // on it would report success and change nothing.
    return { ok: false, error: 'No run is waiting at this gate.' }
  }

  // Both gates read the narration's timings: not while a re-speed rewrites the
  // takes, and not over takes at different speeds. The voice gate gets both from
  // its review model (`voiceGateBlockedReason`, below); the visuals gate asks
  // the same question here.
  if (parsedStage.data === 'visuals') {
    const refusal = await narrationSpeedRefusal(db, projectId)
    if (refusal) return { ok: false, error: refusal }
  }

  // A stretch re-plan writes into the list this would approve (the stretch
  // re-plan design, 3.3): the write must not land on an approved list.
  if (parsedStage.data === 'visuals' && (await hasLiveStretch(projectId))) {
    return { ok: false, error: STRETCH_RUNNING }
  }

  // A re-speed moved the narration's timings under this plan; the board cannot
  // be approved until a re-plan times it against the new audio.
  if (parsedStage.data === 'visuals' && project.voiceRespedAt) {
    return { ok: false, error: RESPED_SINCE_PLAN }
  }

  // Script Studio's recheck rewrites chapters under the owner's feet (spec
  // 3.4): an approval must not land on text it is about to change. The Approve
  // button says so too, but a stale tab can still send this.
  if (parsedStage.data === 'script') {
    const latest = await getLatestScript(db, projectId)
    if (latest && reviewRunning(latest.script)) return { ok: false, error: RECHECK_RUNNING }
  }

  /**
   * The dossier gate's blocker, enforced here and not only by a disabled
   * button (spec section 11.3).
   *
   * A disabled button is a hint. This is the thing that actually stops an
   * unsourced assertion reaching a script: the action refuses even if the
   * request arrives from a stale tab, a replayed form post, or anything else
   * that never rendered the button at all.
   */
  if (parsedStage.data === 'dossier') {
    const blocking = await blockingClaims(db, projectId)
    if (blocking.length > 0) {
      return {
        ok: false,
        error:
          `${blocking.length} claim(s) are still unsourced. Verify each against a source, or ` +
          'quarantine it to keep it out of the script.',
      }
    }
  }

  /**
   * The voice gate's blocker, and it is the spec's wording rather than a
   * convenience: "the main run's gate wait is only satisfied when the UI
   * approve action verifies zero flagged takes server-side" (section 7.3).
   *
   * Server-side is the load-bearing part. A flagged paragraph whose retake
   * never arrived would otherwise be approved into an assembly that narrates
   * the take you rejected.
   */
  if (parsedStage.data === 'voice') {
    const blocked = await voiceGateBlockedReason(db, projectId)
    if (blocked) return { ok: false, error: blocked }
  }

  /**
   * The visuals gate's blockers, verified server-side like the voice gate's:
   * unresolved slots refuse outright, and placeholders refuse unless the
   * approval names their EXACT count — which is what the "approve with N
   * placeholders" button passes. A board that gained a placeholder after the
   * screen rendered therefore refuses a stale click (spec section 11.3).
   */
  if (parsedStage.data === 'visuals') {
    const blocked = visualsApprovalBlockedReason(
      await shotSlotStatuses(db, projectId),
      options?.acknowledgePlaceholders,
    )
    if (blocked) return { ok: false, error: blocked }
  }

  // A film that opens on black is not rendered (decision 582); every other
  // finding on that screen is the producer's to accept.
  if (parsedStage.data === 'preview') {
    const fault = await renderFault(db, projectId)
    if (fault) return { ok: false, error: fault }
  }

  const sent = await send(
    GATE_EVENT[parsedStage.data].create({ projectId, approvedBy }),
    'approve the gate',
  )

  refresh(projectId)
  return sent
}

export async function requestChanges(
  projectId: string,
  stage: string,
  note: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const parsedStage = GateStageSchema.safeParse(stage)
  if (!parsedStage.success) return { ok: false, error: `Unknown gate "${stage}"` }

  const trimmed = note.trim()
  if (trimmed === '') return { ok: false, error: 'Say what needs to change.' }

  /**
   * The dossier takes changes at any time it exists and no run is working
   * from it, after approval included (design decision 7). The reviser
   * re-researches with the note and re-opens the dossier gate; the script
   * stays, marked as written from an older dossier. Refused while a run is
   * under way: a revision landing beside it would race it over the stage.
   */
  if (parsedStage.data === 'dossier') {
    const project = await getProject(db, projectId)
    if (!project) return { ok: false, error: 'Unknown project' }
    const refusal = dossierChangesRefusal(project, project.dossierVersion !== null)
    if (refusal) return { ok: false, error: refusal }
  }

  const sent = await send(
    CHANGES_EVENT[parsedStage.data].create({ projectId, note: trimmed }),
    'send the change request',
  )

  refresh(projectId)
  return sent
}

// ---------------------------------------------------------------------------
// Stopping
// ---------------------------------------------------------------------------

export async function stopProject(projectId: string, reason?: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  /**
   * The event goes first, and nothing is stamped until it is accepted.
   *
   * It used to be the other way round, so that the screen would reflect the
   * stop the instant the button returned. That reads well and is a lie when the
   * send fails: the project shows `cancelled` while its run carries on spending
   * money, and — because the run mirror still holds a live run — the screen
   * goes on offering Stop and refuses a restart. A project could be stopped,
   * still running, and unrecoverable at the same time.
   */
  const sent = await send(
    events.projectCancelled.create({
      projectId,
      reason: reason?.trim() || 'Stopped from the project screen',
    }),
    'stop the run',
  )
  if (!sent.ok) return sent

  await markProjectCancelled(db, projectId)
  // `cancel-reconciler` does this too when Inngest delivers the event. Doing it
  // here as well is what makes the screen honest immediately: until the mirror
  // shows no live run, the project has no way back.
  await cancelRunsForProject(db, projectId)
  // `cancelOn` ends a thumbnail run without calling its `onFailure`, so the claim and
  // the packages in flight are released here.
  // Never in the way of the stop itself: unreleased, the work goes stale in fifteen minutes.
  try {
    await releaseThumbnailWork(db, projectId, 'The project was stopped.')
  } catch (error) {
    console.error('[thumbnails] could not release the stopped project', error)
  }
  try {
    await releaseTextJobs(db, projectId, 'The project was stopped.')
  } catch (error) {
    console.error('[publish text] could not release the stopped project', error)
  }

  /**
   * The section 8.1 half of stopping: the cancelled Inngest run can no longer
   * talk to the broker, so the tombstone is set here. The broker acknowledges
   * the render's eventual webhook, discards the artefacts, and emits nothing;
   * the spend — ≈ $0.25 for a master — is sunk, exactly as the Stop confirm
   * said it would be. Local mock renders just finish and are ignored.
   */
  const inFlight = await renderInFlight(db, projectId)
  if (inFlight) {
    await updateRender(db, inFlight.id, { status: 'cancelled', completedAt: new Date() })
    if (inFlight.parts) {
      // A master in parts: the broker knows the parts' own ids, never the
      // row's. Each rendering part is tombstoned on its own.
      if (brokerConfigured()) {
        for (const part of inFlight.parts) {
          if (part.status !== 'rendering') continue
          try {
            await cancelRender(part.renderId)
          } catch {
            // As below: the row already says cancelled, the honest state.
          }
        }
      }
      // The reservation would otherwise sit at the full estimate for good.
      await settleRenderLedger(db, inFlight)
    } else if (brokerConfigured() && inFlight.brokerRenderId) {
      try {
        await cancelRender(inFlight.id)
      } catch {
        // The tombstone failing to land means the completion webhook will
        // still arrive and be emitted; the runner is gone, so the event
        // falls on no one. The row already says cancelled — the honest state.
      }
    }
  }

  refresh(projectId)
  return sent
}

// ---------------------------------------------------------------------------
// Deleting
// ---------------------------------------------------------------------------

/**
 * Delete a project and everything produced under it.
 *
 * Deliberately a hard delete rather than an archive. A project you have decided
 * against is clutter on the one screen you use to see what needs you, and an
 * archive that nothing can filter is a second list nobody reads. This is the
 * same call `deleteCase` makes: destroy when nothing depends on it, refuse when
 * something does.
 *
 * Two refusals, both because deleting would leave something incoherent rather
 * than merely lost:
 *
 * - **A live run.** Its next step would write a dossier, a chapter or a gate
 *   against a project row that no longer exists, and the failure would surface
 *   minutes later as an unexplained run error.
 * - **Anything published.** `publish_records` is polymorphic, so no foreign key
 *   stops a delete from stranding a row that points at a live YouTube video.
 *   The record of what is public has to outlast the console's tidying.
 *
 * The spend survives either way: `cost_ledger.project_id` is `set null`, so the
 * Costs screen never gets cheaper because a project was deleted.
 */
export async function deleteProjectAction(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const project = await getProject(db, projectId)
  if (!project) return { ok: false, error: 'Unknown project' }

  if (await hasLiveRun(db, projectId)) {
    return {
      ok: false,
      error: 'A run is still in flight on this project. Stop it first, then delete it.',
    }
  }

  const summary = await projectDeletionSummary(db, projectId)
  if (summary.publishedCount > 0) {
    return {
      ok: false,
      error:
        'This project has been published to YouTube. Deleting it would leave the publish record ' +
        'pointing at nothing — take the video down first if you really mean to remove it.',
    }
  }

  const deleted = await deleteProject(db, projectId)
  if (!deleted) return { ok: false, error: 'That project no longer exists' }

  revalidatePath('/c/[slug]', 'layout')

  return { ok: true }
}

// ---------------------------------------------------------------------------
// Budget gate
// ---------------------------------------------------------------------------

export async function approveOverage(
  projectId: string,
  provider: string,
  additionalUsd: number,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const parsedProvider = ProviderSchema.safeParse(provider)
  if (!parsedProvider.success) return { ok: false, error: `Unknown provider "${provider}"` }

  if (!Number.isFinite(additionalUsd) || additionalUsd <= 0) {
    return { ok: false, error: 'Enter how much extra to allow, in dollars.' }
  }

  const sent = await send(
    events.budgetApproved.create({
      projectId,
      provider: parsedProvider.data,
      additionalUsd,
    }),
    'approve the overage',
  )

  refresh(projectId)
  return sent
}

/**
 * Resume a run parked because the owner's PC could not take a Claude call
 * (decision 469). Answers the same `budget/approved` wait as an overage, with
 * $0: nothing is granted, the runner simply tries the PC again and parks
 * once more if it is still not there.
 */
export async function resumeBridgeGate(projectId: string, provider: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const parsedProvider = ProviderSchema.safeParse(provider)
  if (!parsedProvider.success) return { ok: false, error: `Unknown provider "${provider}"` }

  const sent = await send(
    events.budgetApproved.create({ projectId, provider: parsedProvider.data, additionalUsd: 0 }),
    'resume the run',
  )

  refresh(projectId)
  return sent
}

/**
 * Aborting at a budget gate *is* stopping the project — `project/cancelled`
 * is the event every runner's `cancelOn` and the reconciler actually honour.
 * A `budget/aborted` event used to be sent here first; nothing ever waited on
 * it (audited 2026-08-16), so it was an event into the void that read as if a
 * runner were listening. Deleted rather than kept for show.
 */
export async function abortOverage(projectId: string, provider: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badId(projectId)
  if (invalid) return invalid

  const parsedProvider = ProviderSchema.safeParse(provider)
  if (!parsedProvider.success) return { ok: false, error: `Unknown provider "${provider}"` }

  return stopProject(projectId, `Aborted at the ${parsedProvider.data} budget gate`)
}
