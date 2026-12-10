import {
  channelForProject,
  getProject,
  listShotSlots,
  releaseVisualsJob,
  replaceShotList,
  setSlotRetype,
} from '@boom-busters/db'
import type { NewShotSlot } from '@boom-busters/db'
import {
  BudgetExceededError,
  mayBecomeStill,
  openingPaceOf,
  parseEventData,
  repairTargets,
  serialiseError,
  SlotDraftStateSchema,
} from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { AnswerStopped } from '@/lib/answer'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { inngest } from '../client'
import { events } from '../events'
import { requireCompleteBible } from '../lib/channel'
import {
  chapterShotListRequest,
  draftDirectorsBook,
  planChapterSlots,
  planFindings,
  rewriteStoredBriefs,
} from '../lib/direction'
import { answeredSteps } from '../lib/bridge-jobs'
import { budgetGateData, markSideJobFailed, type GateContext } from '../lib/gates'
import { castPortraitSteps } from '../lib/cast-portraits'
import { designPlannedGraphics } from '../lib/graphic-steps'
import { releaseFailedVisualsJob } from '../lib/jobs'
import { loadPlanInputs } from '../lib/plan-inputs'

/**
 * visuals-replanner (decision 252). The plan screen's two model-backed
 * buttons: Redraft direction (replaces the book; the owner's edits go) and
 * Re-plan shot list (replaces every slot from the stored book; anything
 * pre-fetched during plan review is discarded). Both run only while the
 * project sits at the plan checkpoint, and the parked visuals-runner is
 * untouched: it re-reads the slots when the plan is approved, exactly as the
 * staged-visuals design already requires.
 *
 * A separate function rather than a wait in the runner, for the reason the
 * slot-retyper is: the main run stays parked throughout.
 */

const FUNCTION_ID = 'visuals-replanner'

/** A stopped redraft as the Direction card says it (spec 3.3): the book on screen stays. */
export function bookKept(reason: string): string {
  return `${reason.replace(/[.\s]+$/, '')}. The book you had is kept.`
}

/**
 * What a replanner run that died past its retries says, and where. The
 * redraft's words go on the Direction card; the fix and the re-plan are the
 * project's own. Each names its own job, so one does not read as another.
 */
export function replannerFailure(op: unknown): {
  title: string
  subject?: { subject: 'direction' }
} {
  if (op === 'direction') return { title: 'The redraft failed', subject: { subject: 'direction' } }
  return { title: op === 'repair' ? 'The fix failed' : 'The re-plan failed' }
}

export const visualsReplanner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Visual re-plan',
    retries: 2,
    // One re-plan per project at a time; a double click cancels the re-plan
    // it duplicates, so it is never paid for twice (decision 233, amended).
    singleton: { key: 'event.data.projectId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      await releaseFailedVisualsJob(event.data.event.data)
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      // Words, not a stage failure: the plan park stays open (decision 234).
      // The Fix button's job names itself, so a failed fix does not read as a
      // failed re-plan.
      const { title, subject } = replannerFailure(event.data.event.data['op'])
      await markSideJobFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        title,
        serialiseError(event.data.error),
        subject,
      )
    },
    triggers: [events.visualsReplanRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, op, jobId } = parseEventData('visuals/replan.requested', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }

    const result = await (async () => {
      const inPlan = await step.run('check-phase', async () => {
        const project = await getProject(db, projectId)
        if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)
        return project.visualsPhase === 'plan'
      })
      if (!inPlan) return { projectId, op, outcome: 'not-in-plan' as const }

      // -----------------------------------------------------------------------
      // Redraft the book, and nothing else
      // -----------------------------------------------------------------------

      if (op === 'direction') {
        // A bridge job collected across steps (decision 524): the book's answer
        // and its cut-off retry ran past Vercel's 300 s and ended in a 504.
        const answered = answeredSteps((id, fn) => step.run(id, fn) as never, runId)
        const drafted = await answered(
          'redraft-book',
          "The Director's Book",
          async (
            bridgeJob,
          ): Promise<
            | { ok: true }
            | { ok: false; gate: Record<string, unknown> }
            | { ok: false; stopped: string }
          > => {
            try {
              await draftDirectorsBook(projectId, bridgeJob)
              return { ok: true as const }
            } catch (error) {
              if (error instanceof BudgetExceededError) {
                return { ok: false as const, gate: budgetGateData(error) }
              }
              // Two answers refused or cut off (decision 292): the stored book
              // stays, and the Direction card says why (decision 293), in the
              // answer's own words rather than the first draft's stage label.
              if (error instanceof NonRetriableError) {
                return {
                  ok: false as const,
                  stopped: error instanceof AnswerStopped ? error.issue : error.message,
                }
              }
              throw error
            }
          },
        )
        if (!drafted.ok && 'gate' in drafted) {
          await step.run('redraft-over-budget', () =>
            markSideJobFailed(ctx, 'The redraft stopped', drafted.gate, { subject: 'direction' }),
          )
          return { projectId, op, outcome: 'over-budget' as const }
        }
        if (!drafted.ok) {
          await step.run('redraft-stopped', () =>
            markSideJobFailed(
              ctx,
              'The redraft stopped',
              { message: bookKept(drafted.stopped) },
              { subject: 'direction' },
            ),
          )
          return { projectId, op, outcome: 'redraft-stopped' as const }
        }
        // A redraft can bring new characters; they get their portraits now.
        await castPortraitSteps(step, projectId)
        return { projectId, op, outcome: 'redrafted' as const }
      }

      // -----------------------------------------------------------------------
      // Re-plan every chapter from the stored book
      // -----------------------------------------------------------------------

      // Characters the book gained since its last plan are portrayed before
      // the cast is read; none due, this is one cheap step.
      await castPortraitSteps(step, projectId)

      const setup = await step.run('load-plan-inputs', () => loadPlanInputs(projectId))

      // -----------------------------------------------------------------------
      // Fix the flagged slots, and nothing else (decision 271)
      // -----------------------------------------------------------------------

      if (op === 'repair') {
        const loadSlots = async () =>
          (await listShotSlots(db, projectId)).map((row) => ({
            id: row.id,
            chapterId: row.chapterId,
            brief: row.brief,
            reuseOfSlotId: row.reuseOfSlotId,
            retype: row.retype,
          }))
        const stored = await step.run('load-slots', loadSlots)

        // Findings over the whole film, exactly as the board computes them, so
        // the button fixes the slots the screen counted.
        const context = {
          chapters: setup.chapters,
          direction: setup.direction,
          cast: setup.cast,
          sets: setup.sets,
          medium: setup.medium,
        }
        const { findings, slots: briefs } = planFindings({ rows: stored, ...context })
        const targets = repairTargets(findings, ['auto', 'manual'])

        const rewrittenIds: string[] = []
        const kept: { id: string; reason: string }[] = []
        for (const [index, chapter] of setup.chapters.entries()) {
          const mine = targets.filter(
            (target) => briefs[target.slotIndex]!.chapterId === chapter.id,
          )
          if (mine.length === 0) continue
          const fixed = await step.run(`repair-${index}`, async () => {
            // Read here, inside the step, once for the request and its repair.
            const frozen = await channelForProject(db, projectId)
            const bible = requireCompleteBible(frozen)
            const request = chapterShotListRequest({
              bible,
              caseTitle: setup.caseTitle,
              chapter: { id: chapter.id, title: chapter.title, number: index + 1 },
              paragraphs: setup.paragraphs,
              claims: setup.claims,
              direction: setup.direction,
              photographed: setup.photographed,
              ...(setup.protagonist ? { protagonist: setup.protagonist } : {}),
              sets: setup.sets,
              logos: setup.logos,
              shotHold: setup.shotHold,
              opening: openingPaceOf(frozen.format),
              bodyShotSeconds: frozen.format.bodyShotSeconds,
            })
            if (!request) return { ok: true as const, rewritten: [], kept: [] }
            try {
              const outcome = await rewriteStoredBriefs({
                projectId,
                bible,
                request,
                targets: mine.map((target) => ({
                  id: stored[briefs[target.slotIndex]!.row]!.id,
                  brief: briefs[target.slotIndex]!.brief,
                  problems: target.findings.map((finding) => finding.message),
                  mayBecomeStill: mayBecomeStill(briefs[target.slotIndex]!.brief, target.findings),
                })),
                claims: setup.claims,
                logos: setup.logos,
              })
              return { ok: true as const, ...outcome }
            } catch (error) {
              if (error instanceof BudgetExceededError) {
                return { ok: false as const, gate: budgetGateData(error) }
              }
              throw error
            }
          })
          if (!fixed.ok) {
            await step.run(`repair-${index}-over-budget`, () =>
              markSideJobFailed(ctx, 'The fix stopped', fixed.gate),
            )
            return { projectId, op, outcome: 'over-budget' as const }
          }
          rewrittenIds.push(...fixed.rewritten)
          kept.push(...fixed.kept)
        }
        const rewritten = rewrittenIds.length

        // Per slot, what the Fix did (decision 277): a slot it cleared carries
        // no note; one it kept says why; one it rewrote that is still flagged
        // says what is left. The same findings as the board, re-read after the
        // rewrite, so the card and the notes agree.
        const report = await step.run('repair-report', async () => {
          const after = await loadSlots()
          const now = planFindings({ rows: after, ...context })
          const left = new Map<string, string[]>()
          for (const finding of now.findings) {
            const id = after[now.slots[finding.slotIndex]!.row]!.id
            left.set(id, [...(left.get(id) ?? []), finding.message])
          }
          const reasons = new Map(kept.map((entry) => [entry.id, entry.reason]))
          let cleared = 0
          let flagged = 0
          for (const row of after) {
            const reason = reasons.get(row.id)
            if (reason === undefined && !rewrittenIds.includes(row.id)) continue
            // A model already rewriting this brief owns the card's state.
            const current = SlotDraftStateSchema.safeParse(row.retype)
            if (current.success && ['drafting', 'rebriefing'].includes(current.data.state)) continue
            const remaining = left.get(row.id) ?? []
            const note =
              reason !== undefined
                ? `Fix kept this brief: ${reason}.`
                : remaining.length > 0
                  ? `Fix rewrote this brief, but it is still flagged: ${remaining.join('; ')}.`
                  : null
            if (note === null) cleared += 1
            else if (reason === undefined) flagged += 1
            if (note !== null) await setSlotRetype(db, row.id, { state: 'fix-note', note })
            else if (current.success && current.data.state === 'fix-note') {
              await setSlotRetype(db, row.id, null)
            }
          }
          return { cleared, flagged, kept: kept.length }
        })

        await step.run('repair-notify', () =>
          notify({
            kind: 'heads-up',
            title: 'Flagged slots fixed',
            body:
              rewritten + report.kept === 0
                ? 'No flagged brief was rewritten: nothing the check flagged could be repaired.'
                : [
                    `${report.cleared} fixed`,
                    report.flagged > 0 ? `${report.flagged} rewritten but still flagged` : null,
                    report.kept > 0 ? `${report.kept} kept` : null,
                  ]
                    .filter((part): part is string => part !== null)
                    .join(', ') +
                  (report.flagged + report.kept > 0 ? '. Each card says why.' : '.'),
            href: `/projects/${projectId}`,
          }),
        )
        return { projectId, op, outcome: 'repaired' as const, rewritten }
      }

      const rows: NewShotSlot[] = []
      let rejected = 0
      // Each chapter's plan as bridge jobs collected across steps (decision
      // 513, as the visuals run's own in 512): a long chapter's answer waits
      // on the PC through `replan-<n>-collect-<k>` instead of Vercel's 300 s
      // ending the re-plan in a 504. Still unwritten after every collect, the
      // re-plan stops and `onFailure` says which chapter.
      const answered = answeredSteps((id, fn) => step.run(id, fn) as never, runId)
      for (const [index, chapter] of setup.chapters.entries()) {
        const planned = await answered(
          `replan-${index}`,
          `Chapter ${index + 1}'s shot list`,
          async (
            bridgeJob,
          ): Promise<
            | { ok: true; rows: NewShotSlot[]; rejected: number }
            | { ok: false; gate: Record<string, unknown> }
          > => {
            try {
              const result = await planChapterSlots({
                projectId,
                caseTitle: setup.caseTitle,
                chapter: { id: chapter.id, title: chapter.title, number: index + 1 },
                paragraphs: setup.paragraphs,
                claims: setup.claims,
                direction: setup.direction,
                photographed: setup.photographed,
                ...(setup.protagonist ? { protagonist: setup.protagonist } : {}),
                sets: setup.sets,
                logos: setup.logos,
                bridgeJob,
              })
              return { ok: true, ...result }
            } catch (error) {
              if (error instanceof BudgetExceededError) {
                return { ok: false, gate: budgetGateData(error) }
              }
              throw error
            }
          },
        )
        if (!planned.ok) {
          await step.run(`replan-${index}-over-budget`, () =>
            markSideJobFailed(ctx, 'The re-plan stopped', planned.gate),
          )
          return { projectId, op, outcome: 'over-budget' as const }
        }
        // Each graphic gets a designer of its own (decision 289), one step each.
        const designed = await designPlannedGraphics((id, fn) => step.run(id, fn) as never, {
          prefix: `replan-graphic-${index}`,
          rows: planned.rows,
          context: {
            projectId,
            caseTitle: setup.caseTitle,
            claims: setup.claims,
            logos: setup.logos,
            paragraphs: setup.paragraphs,
          },
          chapterTitle: chapter.title,
          runId,
        })
        if (!designed.ok) {
          await step.run(`replan-graphic-${index}-over-budget`, () =>
            markSideJobFailed(ctx, 'The re-plan stopped', designed.gate),
          )
          return { projectId, op, outcome: 'over-budget' as const }
        }
        rows.push(...designed.rows)
        rejected += planned.rejected
      }

      if (rows.length === 0) {
        await step.run('replan-empty', () =>
          markSideJobFailed(ctx, 'The re-plan produced no slots', {
            message: 'The shot-list model produced no usable slots; the old plan was kept.',
          }),
        )
        return { projectId, op, outcome: 'empty' as const }
      }

      await step.run('replace-plan', async () => {
        // No route is stored (decision 264): a re-plan replaces the slot rows
        // and with them every override, and the derived route is re-computed
        // wherever it is needed rather than frozen onto a row here.
        await replaceShotList(db, projectId, rows)

        // The same findings the plan screen lists (decision 277).
        const warnings = planFindings({
          rows,
          chapters: setup.chapters,
          direction: setup.direction,
          cast: setup.cast,
          sets: setup.sets,
          medium: setup.medium,
        }).findings
        await notify({
          kind: 'heads-up',
          title: 'Shot plan re-planned',
          body:
            `${rows.length} slots planned from the saved direction` +
            (rejected > 0 ? `, ${rejected} dropped as malformed` : '') +
            (warnings.length > 0 ? `, ${warnings.length} craft notes` : '') +
            '.',
          href: `/projects/${projectId}`,
        })
      })

      return { projectId, op, outcome: 'replanned' as const, slots: rows.length }
    })()

    // Once, after the body, whichever of its returns it took (decision 286).
    if (jobId) await step.run('release-job', () => releaseVisualsJob(db, projectId, { jobId }))
    return result
  },
)
