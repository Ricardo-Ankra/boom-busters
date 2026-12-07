'use server'

import {
  blockingClaims,
  channelForProject,
  claimQuotes,
  clearReviewStarted,
  editChapter,
  getChapter,
  getLatestScript,
  hasLiveRun,
  reorderChapters,
  projectIdForChapter,
  reviewRunning,
  scriptableClaims,
  setReviewStarted,
  setClaimQuarantined,
  updateClaimText,
  verifyClaim,
} from '@boom-busters/db'
import {
  buildRegenerateRequest,
  mockRegeneratedSection,
  mockProvidersEnabled,
} from '@boom-busters/providers'
import {
  ClaimConfidenceSchema,
  ClaimSourceTypeSchema,
  UlidSchema,
  addedFacts,
  estimateRuntimeSec,
  serialiseError,
} from '@boom-busters/schemas'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { auth } from '@/auth'
import { inngest } from '@/inngest/client'
import { events } from '@/inngest/events'
import { requireCompleteBible } from '@/inngest/lib/channel'
import { db } from '@/lib/db'
import { callForText } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { dossierSources } from '@/lib/dossier-scenes'
import { toScriptClaim } from '@/lib/script-claim'
import { proposalRefusal } from '@/lib/script-editing'
import {
  RECHECK_ALREADY_RUNNING,
  RECHECK_NOT_AT_GATE,
  RECHECK_RUNNER_NOT_AT_GATE,
  RECHECK_RUNNING,
} from '@/lib/script-review-messages'

/**
 * Claim actions on the dossier review screen (build spec section 11.3).
 *
 * Each re-checks the session and validates its own arguments, like every other
 * action in the app: a server action is a POST endpoint, and the screen that
 * rendered the button is not a guarantee about what arrives.
 */

export interface ActionResult {
  ok: boolean
  error?: string
}

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

function badIds(...ids: string[]): ActionResult | null {
  return ids.every((id) => UlidSchema.safeParse(id).success)
    ? null
    : { ok: false, error: 'Unknown claim' }
}

export async function quarantineClaim(
  projectId: string,
  claimId: string,
  quarantined: boolean,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, claimId)
  if (invalid) return invalid

  const updated = await setClaimQuarantined(db, claimId, quarantined)
  if (!updated) return { ok: false, error: 'That claim no longer exists' }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * Quarantine every claim still blocking approval, in one press.
 *
 * Triaging one by one is right when the claims deserve different verdicts;
 * when the verdict is "none of these made the cut", a twelve-claim dossier
 * was twelve clicks of the same button. The set is computed server-side by
 * the same `blockingClaims` predicate the approve action enforces, so this
 * can only ever quarantine exactly what was blocking.
 */
export async function quarantineAllBlocking(projectId: string): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId)
  if (invalid) return invalid

  const blocking = await blockingClaims(db, projectId)
  if (blocking.length === 0) {
    return { ok: false, error: 'Nothing is blocking approval.' }
  }

  for (const claim of blocking) {
    await setClaimQuarantined(db, claim.id, true)
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

const ClaimTextSchema = z.string().trim().min(10).max(1000)

export async function editClaim(
  projectId: string,
  claimId: string,
  text: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, claimId)
  if (invalid) return invalid

  const parsed = ClaimTextSchema.safeParse(text)
  if (!parsed.success) {
    return { ok: false, error: 'A claim needs between 10 and 1000 characters' }
  }

  const updated = await updateClaimText(db, claimId, parsed.data)
  if (!updated) return { ok: false, error: 'That claim no longer exists' }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * The human has checked a claim and is standing behind it.
 *
 * The URL is required and validated. "I checked this" without a link is a
 * claim nobody can re-check — including the person who checked it, six weeks
 * later, when a subject's lawyer asks where it came from.
 */
const VerifySchema = z.object({
  sourceUrl: z.string().url('Give the URL you checked against'),
  sourceType: ClaimSourceTypeSchema,
  confidence: ClaimConfidenceSchema.exclude(['unverified']),
})

export async function verifyClaimAction(
  projectId: string,
  claimId: string,
  input: unknown,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, claimId)
  if (invalid) return invalid

  const parsed = VerifySchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'That source is not valid' }
  }

  const updated = await verifyClaim(db, claimId, parsed.data)
  if (!updated) return { ok: false, error: 'That claim no longer exists' }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Script Studio
// ---------------------------------------------------------------------------

/**
 * Authorise a chapter edit against the project in the URL.
 *
 * A chapter id alone is not authorisation: without this check, any chapter in
 * the database could be edited through any project's page.
 */
async function chapterBelongsTo(projectId: string, chapterId: string): Promise<boolean> {
  return (await projectIdForChapter(db, chapterId)) === projectId
}

const ChapterTextSchema = z.string().max(200_000)

/**
 * Autosave, and the record of what it replaced.
 *
 * Spec section 5 calls `script_edits` "the human-curation evidence trail", so
 * the write and the trail entry happen together in `editChapter` — there is no
 * path that updates the text without recording the change.
 */
export async function saveChapterText(
  projectId: string,
  chapterId: string,
  text: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, chapterId)
  if (invalid) return invalid

  const parsed = ChapterTextSchema.safeParse(text)
  if (!parsed.success) return { ok: false, error: 'That chapter is too long to save' }
  if (!(await chapterBelongsTo(projectId, chapterId))) {
    return { ok: false, error: 'That chapter is not part of this project' }
  }

  const { format } = await channelForProject(db, projectId)
  const updated = await editChapter(db, {
    chapterId,
    afterText: parsed.data,
    editType: 'human',
    estRuntimeSec: estimateRuntimeSec(parsed.data, format.wordsPerMinute),
  })
  if (!updated) return { ok: false, error: 'That chapter no longer exists' }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

export interface RegenerateResult extends ActionResult {
  /** The proposed replacement, for the diff view. Never written directly. */
  proposal?: string
  /** Names, numbers and quotes the proposal adds, for the diff view's warning. */
  addedFacts?: string[]
}

/**
 * Regenerate a selected passage.
 *
 * It returns the proposal rather than writing it. The human accepts or rejects
 * each hunk in the diff view, and only the result of that decision is saved —
 * so a regenerate can never quietly replace text somebody wrote.
 */
export async function regenerateSection(
  projectId: string,
  chapterId: string,
  selection: string,
  note: string,
): Promise<RegenerateResult> {
  await requireOwner()
  const invalid = badIds(projectId, chapterId)
  if (invalid) return invalid

  if (selection.trim().length < 20) {
    return { ok: false, error: 'Select at least a sentence to regenerate' }
  }
  if (!(await chapterBelongsTo(projectId, chapterId))) {
    return { ok: false, error: 'That chapter is not part of this project' }
  }

  const chapter = await getChapter(db, chapterId)
  if (!chapter) return { ok: false, error: 'That chapter no longer exists' }

  const usable = await scriptableClaims(db, projectId)
  const claims = usable.map((claim) => toScriptClaim(claim))
  const { scenes, cast } = await dossierSources(projectId)

  try {
    // Read here, in the action that builds the request, before any mock branch.
    const channel = await channelForProject(db, projectId)
    const frozen = requireCompleteBible(channel)
    if (mockProvidersEnabled()) {
      return { ok: true, proposal: mockRegeneratedSection(selection, note) }
    }
    // At most two calls (decision 293): a passage cut off at its budget is
    // asked once more at double it, so half a passage never reaches the diff.
    const answer = await callForText({
      request: buildRegenerateRequest({
        bible: frozen,
        chapterTitle: chapter.title,
        contentMd: chapter.contentMd,
        selection,
        note,
        claims,
        scenes,
        intent: channel.format.intent,
        readingLevel: channel.format.readingLevel,
      }),
      complete: completeForProject(projectId),
    })
    if (!answer.ok) return { ok: false, error: answer.issue }
    const proposal = answer.value.trim()

    // A runaway or duplicating rewrite never reaches the diff view.
    const refusal = proposalRefusal(chapter.contentMd, selection, proposal, note)
    if (refusal) return { ok: false, error: refusal }

    // A name, number or quote the rewrite adds is shown, not refused: the owner decides.
    const quotes = await claimQuotes(
      db,
      usable.map((claim) => claim.id),
    )
    const added = addedFacts(selection, proposal, [
      chapter.contentMd,
      ...scenes,
      ...cast,
      ...usable.map((claim) => claim.text),
      ...[...quotes.values()].flat(),
    ])
    return { ok: true, proposal, ...(added.length > 0 ? { addedFacts: added } : {}) }
  } catch (error) {
    console.error('[script] regenerate failed', serialiseError(error))
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'The regenerate call failed',
    }
  }
}

/**
 * Save the result of accepting hunks in the diff view.
 *
 * Recorded as a `regenerate` edit with the note, so the trail distinguishes
 * "a human rewrote this" from "a human asked a model to rewrite this and
 * approved the result".
 */
export async function applyRegeneratedText(
  projectId: string,
  chapterId: string,
  text: string,
  note: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, chapterId)
  if (invalid) return invalid

  const parsed = ChapterTextSchema.safeParse(text)
  if (!parsed.success) return { ok: false, error: 'That chapter is too long to save' }
  if (!(await chapterBelongsTo(projectId, chapterId))) {
    return { ok: false, error: 'That chapter is not part of this project' }
  }

  const { format } = await channelForProject(db, projectId)
  const updated = await editChapter(db, {
    chapterId,
    afterText: parsed.data,
    editType: 'regenerate',
    note: note.trim() || null,
    estRuntimeSec: estimateRuntimeSec(parsed.data, format.wordsPerMinute),
  })
  if (!updated) return { ok: false, error: 'That chapter no longer exists' }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/**
 * Reorder a script's chapters (spec section 11.3, "drag-reorder").
 *
 * Reordering does not rewrite the prose. Chapters were drafted sequentially,
 * each seamed onto the tail of the one before, so the caller is told which
 * chapters now open in the wrong place rather than being left to discover it
 * while reading.
 */
export async function reorderScriptChapters(
  projectId: string,
  scriptId: string,
  orderedChapterIds: string[],
): Promise<ActionResult & { reseamNeeded?: number[] }> {
  await requireOwner()
  const invalid = badIds(projectId, scriptId, ...orderedChapterIds)
  if (invalid) return invalid

  const script = await getLatestScript(db, projectId)
  if (!script || script.script.id !== scriptId) {
    return { ok: false, error: 'That script is not the current one for this project' }
  }
  // The recheck reads and saves chapters by their place: a reorder under it would mix them up.
  if (reviewRunning(script.script)) return { ok: false, error: RECHECK_RUNNING }

  const before = script.chapters.map((chapter) => chapter.id)
  const result = await reorderChapters(db, scriptId, orderedChapterIds)
  if (!result.ok) return { ok: false, error: result.error }

  // Which positions changed hands — those are the chapters whose opening
  // sentences now follow a different chapter than they were written to follow.
  const reseamNeeded = orderedChapterIds
    .map((id, position) => (before[position] === id ? -1 : position))
    .filter((position) => position >= 0)

  revalidatePath(`/projects/${projectId}`)
  return { ok: true, reseamNeeded }
}

/**
 * Start Script Studio's recheck (spec 3.4): the review loop on the current
 * text, as the `script-review` function.
 *
 * Refuses unless the script is the project's current one, is `self_checked`,
 * has the script stage's own run parked at its gate, and no recheck is already
 * running. The screen offers the button only then, but a server action is a
 * POST endpoint, so each is checked again here.
 *
 * The busy mark is set here, before the event is sent, and not left to the
 * function's first step: the function starts a moment later, and a poll in
 * between would read "not running" and unlock the editor under a recheck that
 * is about to begin. A send that fails clears it again.
 */
export async function requestScriptReview(
  projectId: string,
  scriptId: string,
): Promise<ActionResult> {
  await requireOwner()
  const invalid = badIds(projectId, scriptId)
  if (invalid) return invalid

  const latest = await getLatestScript(db, projectId)
  if (!latest || latest.script.id !== scriptId) {
    return { ok: false, error: 'That script is not the current one for this project' }
  }
  if (latest.script.status !== 'self_checked') return { ok: false, error: RECHECK_NOT_AT_GATE }
  if (!(await hasLiveRun(db, projectId, { functionName: 'script-runner' }))) {
    return { ok: false, error: RECHECK_RUNNER_NOT_AT_GATE }
  }
  if (reviewRunning(latest.script)) return { ok: false, error: RECHECK_ALREADY_RUNNING }

  await setReviewStarted(db, scriptId)
  try {
    await inngest.send(events.scriptReviewRequested.create({ projectId, scriptId }))
  } catch (error) {
    console.error('[script-studio] could not send the recheck request', error)
    await clearReviewStarted(db, scriptId)
    return {
      ok: false,
      error:
        'Could not reach Inngest to start the recheck. ' +
        'Start the dev server with `npx inngest-cli@latest dev`, or check INNGEST_EVENT_KEY.',
    }
  }

  revalidatePath(`/projects/${projectId}`)
  return { ok: true }
}

/** Whether a recheck still holds the script; the screen polls this every 5 s. */
export async function scriptReviewStatus(
  projectId: string,
  scriptId: string,
): Promise<{ running: boolean }> {
  await requireOwner()
  if (badIds(projectId, scriptId)) return { running: false }

  const latest = await getLatestScript(db, projectId)
  if (!latest || latest.script.id !== scriptId) return { running: false }
  return { running: reviewRunning(latest.script) }
}
