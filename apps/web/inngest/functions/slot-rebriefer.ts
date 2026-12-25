import {
  channelForProject,
  getProject,
  getShotSlot,
  listCastMembers,
  listLogos,
  listProjectSets,
  scriptableClaims,
  setSlotResolution,
  setSlotRetype,
  updateSlotBrief,
} from '@boom-busters/db'
import {
  buildRebriefRequest,
  buildRetypeRequest,
  mockProvidersEnabled,
  mockRebriefedBrief,
  mockRetypedBrief,
  parseRebriefedBrief,
  parseRetypedBrief,
} from '@boom-busters/providers'
import {
  BudgetExceededError,
  DirectorsBookSchema,
  parseEventData,
  serialiseError,
  ShotBriefSchema,
  StillRouteSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { ShotBrief } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { designGraphic, loadGraphicContext, withDesign } from '@/lib/graphic-design'
import { callForAnswer, type Answer, type AnswerRetry } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { recordRepairs } from '@/lib/notices'
import { requireVisualKeys, resolveSlotBrief } from '@/lib/visual-assets'
import { inngest } from '../client'
import { events } from '../events'
import { requireCompleteBible } from '../lib/channel'
import { budgetGateData, markSideJobFailed, slotSubject, type GateContext } from '../lib/gates'
import {
  DESIGN_COLLECTS_MAX,
  DESIGNER_SIDE_JOBS_CONCURRENCY,
  GAVE_UP_ISSUE,
  reviewStoredGraphic,
} from '../lib/graphic-steps'
import { optionalAnsweredSteps, withDesignRetries } from '../lib/bridge-jobs'
import { toScriptClaim } from '@/lib/script-claim'

/**
 * slot-rebriefer (decision 258). "Draft a different brief": the owner has
 * rejected this slot's idea and wants another, optionally saying what they are
 * picturing.
 *
 * The gap it fills: the board could edit a brief by hand or re-plan every slot
 * in the film, with nothing in between. Re-typing is not the same question —
 * that changes what KIND of shot this is, and the format picker owns it.
 *
 * Two prompt paths, one button, because two kinds of brief exist:
 *
 * - stock, real footage and AI image briefs are ideas, so `buildRebriefRequest`
 *   asks for another one under the same Director's Book craft rules.
 * - a map brief is data, so it goes back through the re-type drafting path
 *   with the target set to the type it already has. That is not a shortcut:
 *   it is how the validation stays exactly where it is (decision 268, Plan B).
 * - a graphic or a chart is redesigned (decisions 289, 295): a graphic's
 *   intent and a chart's series stay, and the graphics designer writes the
 *   code again, so neither reaches the retype prompt. A chart's data comes
 *   from the shot list and a retype; a steer changes its design.
 *
 * A headline or social card never comes here at all. Every string on either is
 * read from the article or the post, so there is no idea to have again;
 * changing which one it quotes is the chooser's job (decisions 257 and 284).
 *
 * A separate function, like the slot-retyper and the slot-redirector: the main
 * run stays parked throughout.
 */

const FUNCTION_ID = 'slot-rebriefer'

/**
 * Who the producer has photographed and the film's sets, as the planner reads
 * them (decision 276). A still's redraft needs both: a steer that names a
 * person or a room can only become "depicts" and "set" when the model knows
 * the exact names, and a set's plates travel only when "set" names it.
 */
export async function rebriefReferences(projectId: string): Promise<{
  photographed: string[]
  sets: { name: string; look: string; layout: string }[]
  /** The channel's recurring character, if the film's cast holds one. */
  protagonist?: string
}> {
  const [cast, sets] = await Promise.all([
    listCastMembers(db, projectId),
    listProjectSets(db, projectId),
  ])
  const protagonist = cast.find((member) => member.channelCharacterId)?.name
  return {
    photographed: cast.filter((member) => member.photos.length > 0).map((member) => member.name),
    sets: sets.map(({ name, look, layout, occupants }) => ({ name, look, layout, occupants })),
    ...(protagonist ? { protagonist } : {}),
  }
}

/**
 * One designer answer for Redesign graphic or Redesign chart (decisions 289,
 * 295): the intent or the series stay, and the designer writes the code again
 * from them, the current code and the steer. A refusal leaves the design the
 * card already shows.
 *
 * One answer per step (decision 470, after 461): two Opus answers never fit
 * one step's 240 s, so the first answer is made with `firstOnly`, and one that
 * earns a retry hands it back, writing nothing, for `redesign-retry` to make
 * in a step of its own through `resume`, and `redesign-retry-again` after it
 * (decision 578).
 */
async function redesignSlot(input: {
  slotId: string
  slot: { chapterId: string; startMs: number; durationMs: number }
  brief: Extract<ShotBrief, { type: 'graphic' | 'chart' }>
  projectId: string
  resolveNow: boolean
  guidance: string | undefined
  options: { firstOnly: true } | { resume: AnswerRetry }
  /** The attempt's bridge job, named for the run and its first step (decision 472). */
  bridgeJobScope: string
}) {
  const { slotId, slot, brief, guidance } = input
  try {
    const context = await loadGraphicContext(input.projectId, slot.chapterId)
    const result = await designGraphic(
      context,
      { chapterId: slot.chapterId, startMs: slot.startMs, durationMs: slot.durationMs, brief },
      {
        redesign: true,
        ...(guidance === undefined ? {} : { guidance }),
        ...input.options,
        bridgeJobScope: input.bridgeJobScope,
      },
    )
    // Still being written on the bridge (decision 472): write nothing, collect it next.
    if (!result.ok && result.pending) {
      return {
        ok: true as const,
        resolveNow: input.resolveNow,
        designed: true as const,
        pending: true as const,
      }
    }
    if (!result.ok && result.retry) {
      return {
        ok: true as const,
        resolveNow: input.resolveNow,
        designed: true as const,
        retry: result.retry,
      }
    }
    if (!result.ok) {
      // The bare reason; the card words it.
      await setSlotRetype(db, slotId, { state: 'rebrief-refused', reason: result.issue })
      return { ok: false as const, refused: result.issue }
    }
    await updateSlotBrief(db, slotId, withDesign(brief, result))
    await setSlotRetype(db, slotId, null)
    return { ok: true as const, resolveNow: input.resolveNow, designed: true as const }
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return { ok: false as const, gate: budgetGateData(error) }
    }
    throw error
  }
}

export const slotRebriefer = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Slot re-brief',
    retries: 2,
    // One re-brief per slot at a time; a double-fired request cancels the one
    // it duplicates, so it is never paid for twice over.
    singleton: { key: 'event.data.slotId', mode: 'cancel' },
    // A burst of Redesigns waits in Inngest, not at the bridge (decision 471).
    concurrency: [DESIGNER_SIDE_JOBS_CONCURRENCY],
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      // A dead run must not leave the card saying it is drafting forever.
      const slotId = event.data.event.data['slotId']
      if (typeof slotId === 'string') {
        await setSlotRetype(db, slotId, null).catch(() => undefined)
      }
      // Words, not a stage failure: this runs while the visuals gate is parked
      // open, and the review room must survive it (decision 234).
      await markSideJobFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        'The re-brief failed',
        serialiseError(event.data.error),
        slotSubject(slotId),
      )
    },
    triggers: [events.visualsRebriefRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, slotId, guidance } = parseEventData('visuals/rebrief.requested', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }

    const first = await step.run('draft-brief', async () => {
      const slot = await getShotSlot(db, slotId)
      if (!slot) throw new NonRetriableError(`Shot slot ${slotId} no longer exists`)

      const current = ShotBriefSchema.safeParse(slot.brief)
      if (!current.success) {
        throw new NonRetriableError('This brief no longer matches its schema.')
      }
      const brief = current.data

      const project = await getProject(db, projectId)
      if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)

      /**
       * Refused in words rather than thrown. The board does not offer the
       * button on these, so a request for one is a stale tab, and a throw
       * would leave the card drafting something that is never coming.
       */
      if (brief.type === 'headline' || brief.type === 'social' || brief.type === 'hero') {
        const reason =
          brief.type === 'headline'
            ? 'Every word on a headline card is read from the article, so there is no brief to draft. Change which article it quotes instead.'
            : brief.type === 'social'
              ? 'Every word on a social card is read from the post, so there is no brief to draft. Change which post it quotes instead.'
              : 'An AI-video slot cannot be re-briefed.'
        await setSlotRetype(db, slotId, { state: 'rebrief-refused', reason })
        return { ok: false as const, refused: reason }
      }

      // A graphic or a chart is redesigned, not re-briefed (decisions 289,
      // 295): its intent or its series stay, and the designer writes it again
      // from them, the current code and the steer. A refusal leaves the
      // design the card already shows.
      if (brief.type === 'graphic' || brief.type === 'chart') {
        return redesignSlot({
          slotId,
          slot,
          brief,
          projectId,
          resolveNow: project.visualsPhase === 'board',
          guidance,
          options: { firstOnly: true },
          bridgeJobScope: `${runId}/draft-brief`,
        })
      }

      let answer: Answer<ShotBrief>
      try {
        // Read here, inside the step that builds the request, before any mock branch.
        const bible = requireCompleteBible(await channelForProject(db, projectId))
        if (brief.type === 'map') {
          const claims = await scriptableClaims(db, projectId)
          // The logo library's index (decision 268, Plan B), which the
          // re-type prompt lists for every target.
          const { channelId } = bible
          const logos = (await listLogos(db, channelId)).map((row) => ({
            id: row.id,
            title: row.title ?? '',
            width: row.width,
            height: row.height,
          }))
          answer = mockProvidersEnabled()
            ? {
                ok: true,
                value: mockRetypedBrief({
                  brief,
                  targetType: brief.type,
                  claimIds: claims.map((claim) => claim.id),
                  claimTexts: claims.map((claim) => claim.text),
                  logoTitles: logos.map((logo) => logo.title),
                  ...(guidance === undefined ? {} : { guidance }),
                }),
                calls: 1,
              }
            : await callForAnswer({
                request: buildRetypeRequest({
                  bible,
                  caseTitle: project.title,
                  brief,
                  targetType: brief.type,
                  claims: claims.map((claim) => toScriptClaim(claim)),
                  logos: logos.map((logo) => logo.title),
                  ...(guidance === undefined ? {} : { guidance }),
                }),
                parse: (text, note) =>
                  parseRetypedBrief(text, { targetType: brief.type, claims, logos }, note),
                complete: completeForProject(projectId),
              })
        } else {
          const book = DirectorsBookSchema.safeParse(project.direction)
          const references =
            brief.type === 'still' && !mockProvidersEnabled()
              ? await rebriefReferences(projectId)
              : { photographed: [], sets: [] }
          answer = mockProvidersEnabled()
            ? { ok: true, value: mockRebriefedBrief(brief, guidance), calls: 1 }
            : await callForAnswer({
                request: buildRebriefRequest({
                  bible,
                  caseTitle: project.title,
                  brief,
                  ...(guidance === undefined ? {} : { guidance }),
                  direction: book.success ? book.data : null,
                  ...references,
                }),
                parse: (text, note) => parseRebriefedBrief(text, brief, note),
                complete: completeForProject(projectId),
              })
        }
      } catch (error) {
        if (error instanceof BudgetExceededError) {
          return { ok: false as const, gate: budgetGateData(error) }
        }
        // The mock refuses as the live parser does, and its refusal lands on
        // the card the same way below.
        if (!(error instanceof ValidationError)) throw error
        answer = { ok: false, issue: error.message, calls: 1 }
      }

      // A refusal after its retry, a decline in the model's own words or the
      // provider's content refusal (decision 293): the slot keeps the brief it
      // has and the card shows why, until it is dismissed.
      if (!answer.ok) {
        await setSlotRetype(db, slotId, { state: 'rebrief-refused', reason: answer.issue })
        return { ok: false as const, refused: answer.issue }
      }

      await updateSlotBrief(db, slotId, answer.value)
      // `updateSlotBrief` clears a refusal but not this, and the pending state
      // has to end on the write that answers it.
      await setSlotRetype(db, slotId, null)
      // What the repair capped, on this slot's card; a clean answer retires the
      // notes of the last one (decision 293).
      await recordRepairs({ projectId, subject: 'slot', subjectId: slotId }, answer.repairs)
      return { ok: true as const, resolveNow: project.visualsPhase === 'board' }
    })

    /**
     * A redesign step after `draft-brief` (decisions 470, 472): the slot read
     * again, and the attempt made or collected. The same scope as the step
     * that started the attempt, so a collect gets that attempt's answer.
     */
    const redesignStep =
      (
        options: { firstOnly: true } | { resume: AnswerRetry },
        scope: string,
        resolveNow: boolean,
      ) =>
      async () => {
        const slot = await getShotSlot(db, slotId)
        if (!slot) throw new NonRetriableError(`Shot slot ${slotId} no longer exists`)
        const current = ShotBriefSchema.safeParse(slot.brief)
        if (
          !current.success ||
          (current.data.type !== 'graphic' && current.data.type !== 'chart')
        ) {
          throw new NonRetriableError(`Shot slot ${slotId} is no longer a graphic or a chart`)
        }
        return redesignSlot({
          slotId,
          slot,
          brief: current.data,
          projectId,
          resolveNow,
          guidance,
          options,
          bridgeJobScope: `${runId}/${scope}`,
        })
      }

    // The first answer, collected over further steps while the bridge is
    // still writing it (decision 472); then the retry it earned (decision
    // 470) and a third when that is refused too (decision 578), the same way. A run parked on these steps before a deploy replays
    // no `retry` and no `pending`.
    let answered: typeof first = first
    for (let n = 1; answered.ok && 'pending' in answered && n <= DESIGN_COLLECTS_MAX; n += 1) {
      answered = await step.run(
        `draft-brief-collect-${n}`,
        redesignStep({ firstOnly: true }, 'draft-brief', answered.resolveNow),
      )
    }
    const resolveNow = answered.ok && answered.resolveNow
    const retried = await withDesignRetries<typeof first>(
      (id, fn) => step.run(id, fn) as never,
      answered,
      'redesign-retry',
      (resume, scope) => redesignStep({ resume }, scope, resolveNow),
    )
    // Every collect came back still writing: the card says so, the old design stays.
    const drafted =
      retried.ok && 'pending' in retried
        ? await step.run('redesign-gave-up', async () => {
            await setSlotRetype(db, slotId, { state: 'rebrief-refused', reason: GAVE_UP_ISSUE })
            return { ok: false as const, refused: GAVE_UP_ISSUE }
          })
        : retried

    if (!drafted.ok) {
      if ('gate' in drafted && drafted.gate) {
        await step.run('rebrief-over-budget', async () => {
          // The card carries it the same way a model refusal does, and the
          // failure stays off the parked stage (decision 234). That line is
          // the card's say, so no notice repeats it (decision 294).
          await setSlotRetype(db, slotId, {
            state: 'rebrief-refused',
            reason: String(drafted.gate['message'] ?? 'Over budget'),
          })
          await markSideJobFailed(ctx, 'The re-brief stopped', drafted.gate, null)
        })
        return { projectId, slotId, outcome: 'over-budget' as const }
      }
      return {
        projectId,
        slotId,
        outcome: 'refused' as const,
        reason: 'refused' in drafted ? drafted.refused : undefined,
      }
    }

    // A graphic or chart just redesigned is reviewed in a step of its own
    // (decision 389), with the producer's steer, so the review has a step's
    // whole time; a run parked before the deploy replays no `designed` and skips it.
    if ('designed' in drafted && drafted.designed) {
      // The critic and its fix are bridge jobs collected over further steps
      // (decision 514); a review never answered changes nothing.
      await optionalAnsweredSteps((id, fn) => step.run(id, fn) as never, runId)(
        'review-graphic',
        (bridgeJob) =>
          reviewStoredGraphic(projectId, slotId, {
            ...(guidance === undefined ? {} : { guidance }),
            bridgeJob,
          }),
      )
    }

    // Board phase: the owner is looking at candidate strips, so fetch for the
    // new brief now. Plan phase stops at the brief; "Fetch visuals" pays later.
    if (drafted.resolveNow) {
      const outcome = await step.run('resolve-rebriefed', async () => {
        const slot = await getShotSlot(db, slotId)
        if (!slot) throw new NonRetriableError(`Shot slot ${slotId} vanished mid-re-brief`)
        const brief = ShotBriefSchema.parse(slot.brief)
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
          throw error
        }
      })

      if ('overBudget' in outcome && outcome.overBudget) {
        await step.run('resolve-over-budget', () =>
          markSideJobFailed(
            ctx,
            'The re-briefed slot could not be resolved',
            outcome.overBudget,
            slotSubject(slotId),
          ),
        )
        return { projectId, slotId, outcome: 'over-budget' as const }
      }
    }

    return { projectId, slotId, outcome: 'rebriefed' as const }
  },
)
