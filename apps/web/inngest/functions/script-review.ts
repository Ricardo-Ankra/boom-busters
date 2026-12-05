import {
  channelForProject,
  claimQuotes,
  clearReviewStarted,
  finishReview,
  getLatestScript,
  hasLiveRun,
  listScriptEdits,
  scriptableClaims,
  setReviewStarted,
  setShortsCandidates,
  touchReviewStarted,
} from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import type { ScriptClaim } from '@boom-busters/providers'
import {
  evidenceLabel,
  OutlineSchema,
  parseEventData,
  researchProfileOf,
  resolveCandidateSegment,
  type NewNotice,
  type NoticeTarget,
} from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { recordStop } from '@/lib/notices'
import { protectedSentences } from '@/lib/protected-sentences'
import { toScriptClaim } from '@/lib/script-claim'
import { inngest } from '../client'
import { events } from '../events'
import { answeredSteps, type StepRunner } from '../lib/bridge-jobs'
import { requireCompleteBible } from '../lib/channel'
import { budgetStopStepId } from '../lib/gates'
import { reviewScript } from '../lib/script-review'

/**
 * script-review (spec 3.4): Script Studio's Recheck and fix.
 *
 * `script/review.requested` → the busy mark on the script → the script, its
 * outline, the claims with their quotes and the edit trail, read in one step →
 * the review loop (spec 2.4, `reviewScript`, the same library the run calls)
 * with `source: 'studio'` → the review's notices on the script's strip → the
 * mark cleared.
 *
 * Studio's own: the run's review has finished by the time the script waits at
 * its gate, which is the only time this runs. It reviews the current text, so
 * round 1 checks craft on every chapter (`craftLeft` is empty), and the
 * sentences the owner wrote or accepted (`protectedSentences`, from the trail)
 * are never revised: a finding on one goes to the gutter for the owner.
 *
 * It never opens, closes or approves a gate and never changes the script's
 * status: the script is already waiting for the owner, so a blocking survivor
 * is shown and the owner decides.
 *
 * The mark (`scripts.review_started_at`) keeps the editor and the button busy
 * while the loop writes. Each round, each self-check and craft step and each
 * save re-stamp it (`heartbeat`, `touchReviewStarted`), so a review longer
 * than the 20-minute window keeps it; the touch moves only a mark that is set,
 * so a step in flight at a cancel never brings it back. Should the owner type
 * anyway, a revision is saved only over the text it revised (`expectBefore`),
 * and their chapter is left as they wrote it. It is cleared at the end, at a budget stop, by
 * `onFailure`, and for a cancel (which runs no `onFailure`) by
 * `script-review-cancelled` below; a mark older than 20 minutes reads as not
 * running anyway (`reviewRunning`), so a lost run never locks the editor.
 */

const FUNCTION_ID = 'script-review'
const CANCELLED_ID = 'script-review-cancelled'

const stripOf = (projectId: string): NoticeTarget => ({
  projectId,
  subject: 'script',
  subjectId: null,
})

/** The strip's line for Shorts candidates a recheck dropped. Nothing marks them again on its own. */
function shortsDropped(count: number): string {
  const what =
    count === 1
      ? '1 Shorts candidate was dropped because the recheck changed its text'
      : `${count} Shorts candidates were dropped because the recheck changed their text`
  return `${what}. You can mark Shorts again from the Shorts stage if you need them.`
}

/**
 * Drop each stored Shorts candidate the recheck's text no longer holds, keep
 * the rest, and return how many went. A candidate on a changed chapter stays
 * while `resolveCandidateSegment` still places it, the same anchor matching
 * (containment in the normal form, the end at or after the start) the Shorts
 * stage cuts with. Only chapters the review changed are read; no model call.
 */
async function dropStaleShorts(
  scriptId: string,
  projectId: string,
  changedChapters: readonly number[],
  chapters: readonly { index: number; contentMd: string }[],
): Promise<number> {
  if (changedChapters.length === 0) return 0
  const latest = await getLatestScript(db, projectId)
  if (!latest || latest.script.id !== scriptId) return 0
  // Indexed by chapter index, as the resolver reads it; only the changed chapters are filled.
  const changed: { id: string; contentMd: string }[] = []
  for (const chapter of chapters) {
    if (changedChapters.includes(chapter.index)) {
      changed[chapter.index] = { id: String(chapter.index), contentMd: chapter.contentMd }
    }
  }
  const candidates = latest.script.shortsCandidates
  const kept = candidates.filter(
    (candidate) =>
      !changedChapters.includes(candidate.chapterIndex) ||
      resolveCandidateSegment(candidate, changed) !== null,
  )
  if (kept.length === candidates.length) return 0
  await setShortsCandidates(db, scriptId, kept)
  return candidates.length - kept.length
}

export const scriptReview = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Script Studio recheck',
    retries: 4,
    // One review per project at a time; a second press cancels the first (decision 233).
    singleton: { key: 'event.data.projectId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      const data = event.data.event.data as Record<string, unknown>
      const projectId = data['projectId']
      const scriptId = data['scriptId']
      if (typeof scriptId === 'string') await clearReviewStarted(db, scriptId)
      if (typeof projectId === 'string') {
        const message = event.data.error?.message?.replace(/\.$/, '') || 'an unknown error'
        // The fixes saved before the failure stay, each with its trail row.
        await recordStop(stripOf(projectId), 'stopped', `The recheck stopped: ${message}.`)
      }
    },
    triggers: [events.scriptReviewRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, scriptId } = parseEventData('script/review.requested', event.data)
    const run: StepRunner = (id, fn) => step.run(id, fn) as never
    const answered = answeredSteps(run, runId)

    await step.run('mark-started', () => setReviewStarted(db, scriptId))

    // Everything the loop reads, in one step, so a replay reviews the same input.
    const loaded = await step.run('load-script', async () => {
      const latest = await getLatestScript(db, projectId)
      if (!latest || latest.script.id !== scriptId) {
        return { ok: false as const, reason: 'a newer version of the script has started' }
      }
      if (latest.script.status !== 'self_checked') {
        return { ok: false as const, reason: 'the script is not waiting at its gate' }
      }
      const outline = OutlineSchema.safeParse(latest.script.outline)
      if (!outline.success) {
        return { ok: false as const, reason: 'the script has no stored outline to check against' }
      }

      // The quarantine rule, and each claim's verified quotes, as the run reads them.
      const usable = await scriptableClaims(db, projectId)
      const quotes = await claimQuotes(
        db,
        usable.map((claim) => claim.id),
      )
      const profile = researchProfileOf(
        requireCompleteBible(await channelForProject(db, projectId)).bible,
      )
      const claims = usable.map((claim) => ({
        ...toScriptClaim(claim, quotes.get(claim.id)),
        standing: evidenceLabel(profile, claim.evidenceStatus, 'script') ?? undefined,
      })) satisfies ScriptClaim[]

      return {
        ok: true as const,
        outline: outline.data,
        claims,
        chapters: latest.chapters.map((chapter) => ({
          index: chapter.index,
          title: chapter.title,
          chapterId: chapter.id,
          contentMd: chapter.contentMd,
        })),
        protectedSentences: protectedSentences(await listScriptEdits(db, scriptId)),
      }
    })

    if (!loaded.ok) {
      await step.run('review-refused', async () => {
        await clearReviewStarted(db, scriptId)
        await recordStop(
          stripOf(projectId),
          'stopped',
          `The recheck did not run: ${loaded.reason}.`,
        )
      })
      return { projectId, scriptId, outcome: 'not-at-gate' as const }
    }

    const review = await reviewScript(answered, run, {
      projectId,
      scriptId,
      source: 'studio',
      outline: loaded.outline,
      claims: loaded.claims,
      chapters: loaded.chapters,
      // No draft-time craft loop to reuse: round 1 checks craft on every chapter.
      craftLeft: {},
      protectedSentences: loaded.protectedSentences,
      mocked: mockProvidersEnabled(),
      // Each round, check and save re-stamps the mark, so a long review never outlives it;
      // only while it is set, so a step in flight at a cancel never puts it back.
      heartbeat: () => touchReviewStarted(db, scriptId),
    })

    if (!review.ok) {
      // The fixes already saved stay, each with its trail row; the gutter keeps
      // what it held before, since the loop writes warnings only at its end.
      await step.run(budgetStopStepId('review', review.gate), async () => {
        await clearReviewStarted(db, scriptId)
        const why = typeof review.gate['message'] === 'string' ? ` ${review.gate['message']}` : ''
        await recordStop(
          stripOf(projectId),
          'stopped',
          `The recheck stopped at the budget limit.${why}`.trim(),
        )
      })
      return { projectId, scriptId, outcome: 'over-budget' as const }
    }

    // Its own step, memoised before any notice is written: a retried finish still knows the count.
    const dropped = await step.run('drop-stale-shorts', () =>
      dropStaleShorts(scriptId, projectId, review.changedChapters, review.chapters),
    )

    // Added beside the strip's notes, never replacing them: the run's list of
    // automatic changes still describes the script (decision 293's rule).
    await step.run('finish-review', async () => {
      const notices: NewNotice[] =
        dropped > 0
          ? [...review.notices, { kind: 'dropped', message: shortsDropped(dropped) }]
          : review.notices
      // One transaction: a poll reading "not running" refreshes onto the notices,
      // and a retry after a failed write finds neither done, so never adds them twice.
      await finishReview(db, scriptId, stripOf(projectId), notices)
    })

    return {
      projectId,
      scriptId,
      outcome: 'reviewed' as const,
      blocking: review.blocking,
      advisory: review.advisory,
      changedChapters: review.changedChapters,
    }
  },
)

/**
 * A cancelled review's mark (spec 3.4). Inngest runs no `onFailure` for a
 * cancel (the project's Stop, the singleton's second press, the dashboard),
 * so its mark would hold the editor busy until the 20-minute window ran out.
 * Inngest emits `inngest/function.cancelled` with the triggering event, as
 * the motion derivation's stop reads it. A singleton cancel starts a new
 * review that sets the mark again; while that one is live, its mark is left.
 */
export const scriptReviewCancelled = inngest.createFunction(
  {
    id: CANCELLED_ID,
    name: 'A cancelled script recheck frees the editor',
    retries: 4,
    triggers: [{ event: 'inngest/function.cancelled' }],
  },
  async ({ event, step }) => {
    const data = (event.data ?? {}) as Record<string, unknown>
    const functionId = typeof data['function_id'] === 'string' ? data['function_id'] : ''
    if (functionId !== FUNCTION_ID && !functionId.endsWith(`-${FUNCTION_ID}`)) {
      return { outcome: 'not-ours' as const }
    }
    const original = data['event'] as { data?: Record<string, unknown> } | undefined
    const projectId = original?.data?.['projectId']
    const scriptId = original?.data?.['scriptId']
    if (typeof projectId !== 'string' || typeof scriptId !== 'string') {
      return { outcome: 'no-script' as const }
    }
    const cancelledRunId = typeof data['run_id'] === 'string' ? data['run_id'] : undefined

    const outcome = await step.run('clear-started', async () => {
      const replaced = await hasLiveRun(db, projectId, {
        functionName: FUNCTION_ID,
        ...(cancelledRunId ? { exceptInngestRunId: cancelledRunId } : {}),
      })
      if (replaced) return 'another-review-running' as const
      await clearReviewStarted(db, scriptId)
      return 'cleared' as const
    })
    return { scriptId, outcome }
  },
)
