import {
  channelForProject,
  getProject,
  getShotSlot,
  releaseSlotJob,
  setSlotRefusal,
  setSlotResolution,
  updateSlotBrief,
} from '@boom-busters/db'
import {
  buildRedirectRequest,
  mockProvidersEnabled,
  mockRedirectedBrief,
  parseRedirectedBrief,
} from '@boom-busters/providers'
import {
  BudgetExceededError,
  DirectorsBookSchema,
  parseEventData,
  serialiseError,
  StillBriefSchema,
  StillRouteSchema,
  realPersonIssue,
  ValidationError,
} from '@boom-busters/schemas'
import type { StillBrief } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { slotRefusalOf } from '@/lib/slot-refusal'
import { filmPeopleFor } from '@/lib/withheld'
import { callForAnswer, type Answer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { recordRepairs } from '@/lib/notices'
import { requireVisualKeys, resolveSlotBrief } from '@/lib/visual-assets'
import { inngest } from '../client'
import { events } from '../events'
import { requireCompleteBible } from '../lib/channel'
import { budgetGateData, markSideJobFailed, slotSubject, type GateContext } from '../lib/gates'
import { releaseFailedSlotJob } from '../lib/jobs'

/**
 * slot-redirector (decision 252). An image model refused a still, usually a
 * likeness. "Redirect the scene" asks the shot-list model for the same beat
 * without the person (the empty chair, the podium after the speech, an
 * anonymous figure), stores the new brief (which clears the refusal), and
 * in board phase resolves it at once. A redirect the model cannot honestly
 * make, or one the image model refuses again, lands back on the row as a
 * refusal in words, never a dead spinner.
 *
 * A separate function, like the slot-retyper: the main run stays parked.
 */

const FUNCTION_ID = 'slot-redirector'

export const slotRedirector = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Slot redirect',
    retries: 2,
    singleton: { key: 'event.data.slotId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      await releaseFailedSlotJob(event.data.event.data)
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      await markSideJobFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        'The redirect failed',
        serialiseError(event.data.error),
        slotSubject(event.data.event.data['slotId']),
      )
    },
    triggers: [events.visualsRedirectRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, slotId, jobId } = parseEventData('visuals/redirect.requested', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }

    const result = await (async () => {
      const redirected = await step.run('redirect-brief', async () => {
        const slot = await getShotSlot(db, slotId)
        if (!slot) throw new NonRetriableError(`Shot slot ${slotId} no longer exists`)
        const brief = StillBriefSchema.safeParse(slot.brief)
        if (!brief.success) {
          throw new NonRetriableError('Only an AI image slot can be redirected.')
        }
        const project = await getProject(db, projectId)
        if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)
        const book = DirectorsBookSchema.safeParse(project.direction)
        const reason = String(
          (slot.refusal as { reason?: unknown } | null)?.reason ?? 'the image model declined it',
        )

        const original = brief.data
        let answer: Answer<StillBrief>
        try {
          // Read here, inside the step that builds the request, before any mock branch.
          const bible = requireCompleteBible(await channelForProject(db, projectId))
          const people = await filmPeopleFor(projectId)
          answer = mockProvidersEnabled()
            ? { ok: true, value: mockRedirectedBrief(original), calls: 1 }
            : await callForAnswer({
                request: buildRedirectRequest({
                  bible,
                  caseTitle: project.title,
                  brief: original,
                  reason,
                  direction: book.success ? book.data : null,
                }),
                parse: (text, note) => {
                  const next = parseRedirectedBrief(text, original, note)
                  // Asked again rather than stored and held back at the image call (decision 574).
                  const issue = realPersonIssue(next, {
                    ...people,
                    painted: bible.bible.medium === 'painting',
                  })
                  if (issue) throw new ValidationError(issue, { field: 'redirected brief' })
                  return next
                },
                complete: completeForProject(projectId),
              })
        } catch (error) {
          if (error instanceof BudgetExceededError) {
            return { ok: false as const, gate: budgetGateData(error) }
          }
          throw error
        }

        // A refusal after its retry, or the provider's content refusal
        // (decision 293): the card keeps its refusal box, now with the reason.
        if (!answer.ok) {
          await setSlotRefusal(db, slotId, {
            reason: `Redirect refused: ${answer.issue}`,
            at: new Date().toISOString(),
          })
          return { ok: false as const, refused: answer.issue }
        }

        // The brief write clears the refusal: the refused prompt no longer exists.
        await updateSlotBrief(db, slotId, answer.value)
        // A clean answer retires this slot's old notes (decision 293).
        await recordRepairs({ projectId, subject: 'slot', subjectId: slotId }, answer.repairs)
        return { ok: true as const, resolveNow: project.visualsPhase === 'board' }
      })

      if (!redirected.ok) {
        if ('gate' in redirected) {
          await step.run('redirect-over-budget', () =>
            markSideJobFailed(ctx, 'The redirect stopped', redirected.gate, slotSubject(slotId)),
          )
          return { projectId, slotId, outcome: 'over-budget' as const }
        }
        return { projectId, slotId, outcome: 'refused' as const, reason: redirected.refused }
      }

      // Board phase: the owner is looking at candidate strips; resolve now.
      // Plan phase stops here, and "Fetch visuals" pays later.
      if (redirected.resolveNow) {
        const outcome = await step.run('resolve-redirected', async () => {
          const slot = await getShotSlot(db, slotId)
          if (!slot) throw new NonRetriableError(`Shot slot ${slotId} vanished mid-redirect`)
          const brief = StillBriefSchema.parse(slot.brief)
          await requireVisualKeys(new Set([brief.type]))
          const route = StillRouteSchema.nullable().safeParse(slot.route)
          try {
            const resolution = await resolveSlotBrief({
              projectId,
              brief,
              route: route.success ? route.data : null,
            })
            await setSlotResolution(
              db,
              slotId,
              resolution.status === 'resolved'
                ? { ...resolution, answered: { brief: slot.brief, route: slot.route } }
                : resolution,
            )
            return { status: resolution.status }
          } catch (error) {
            if (error instanceof BudgetExceededError) {
              return { overBudget: budgetGateData(error) }
            }
            const refusal = slotRefusalOf(error)
            if (refusal) {
              await setSlotResolution(db, slotId, { candidates: [], status: 'placeholder' })
              await setSlotRefusal(db, slotId, refusal)
              return { refusedAgain: refusal.reason }
            }
            throw error
          }
        })

        if ('overBudget' in outcome && outcome.overBudget) {
          await step.run('resolve-over-budget', () =>
            markSideJobFailed(
              ctx,
              'The redirected slot could not be resolved',
              outcome.overBudget,
              slotSubject(slotId),
            ),
          )
          return { projectId, slotId, outcome: 'over-budget' as const }
        }
        if ('refusedAgain' in outcome && outcome.refusedAgain) {
          return { projectId, slotId, outcome: 'refused' as const, reason: outcome.refusedAgain }
        }
      }

      return { projectId, slotId, outcome: 'redirected' as const }
    })()

    // Once, after the body, whichever of its five returns it took (decision 286).
    if (jobId) await step.run('release-job', () => releaseSlotJob(db, slotId, jobId))
    return result
  },
)
