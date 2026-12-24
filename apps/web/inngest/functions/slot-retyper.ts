import {
  channelForProject,
  getProject,
  getShotSlot,
  listLogos,
  retypeShotSlot,
  scriptableClaims,
  setSlotResolution,
  setSlotRetype,
  updateSlotBrief,
} from '@boom-busters/db'
import {
  buildRetypeRequest,
  mockProvidersEnabled,
  mockRetypedBrief,
  parseRetypedBrief,
} from '@boom-busters/providers'
import type { Repair } from '@boom-busters/providers'
import {
  BudgetExceededError,
  convertBrief,
  filmIsDocumentary,
  GraphicBriefSchema,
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
import { optionalAnsweredSteps } from '../lib/bridge-jobs'
import { budgetGateData, markSideJobFailed, slotSubject, type GateContext } from '../lib/gates'
import {
  designableBrief,
  DESIGNER_SIDE_JOBS_CONCURRENCY,
  GAVE_UP_ISSUE,
  reviewStoredGraphic,
  untilAnswered,
  type StepRunner,
} from '../lib/graphic-steps'
import { toScriptClaim } from '@/lib/script-claim'

/**
 * slot-retyper (staged-visuals design, 2026-08-26).
 *
 * `visuals/retype.requested {slotId, targetType}` — the board's format
 * picker. The suggested type is a suggestion, not a lock: a still becomes a
 * stock search, a stock shot becomes a map.
 *
 * Text-driven targets (stock/archival/still) convert mechanically through
 * `convertBrief`; chart and map need structured data no template can supply,
 * so one small call on the shot-list model drafts it, and the schema
 * validates the draft (a chart may never cite nothing — the anti-slop rule
 * survives re-typing). Either way the slot returns to `unresolved` with its
 * old candidates cleared: they were fetched for a different kind of shot.
 *
 * In `board` phase the new brief resolves immediately (the owner is looking
 * at candidates and expects new ones); in `plan` phase it stops at the brief
 * — nothing is fetched until "Fetch visuals".
 *
 * A separate function rather than a wait in the runner, for the reason the
 * slot-refetcher is: the main run stays parked throughout.
 */

const FUNCTION_ID = 'slot-retyper'

export const slotRetyper = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Slot re-type',
    retries: 2,
    // One re-type per slot at a time; different slots still run in parallel.
    // A double-fired request cancels the one it duplicates, so it is never
    // paid for twice over (decision 233, amended).
    singleton: { key: 'event.data.slotId', mode: 'cancel' },
    // A burst waits in Inngest, not at the bridge (decision 471).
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
      // A dead run must not leave the card saying "drafting" forever.
      const slotId = event.data.event.data['slotId']
      if (typeof slotId === 'string') {
        await setSlotRetype(db, slotId, null).catch(() => undefined)
        // A slot retyped to a graphic holds an intent and no design until the
        // designer answers; a dead run must not leave it reading "being
        // designed" forever (decision 289). A chart without a design still
        // plays its own reveal (decision 295), so it is left as it landed.
        await (async () => {
          const slot = await getShotSlot(db, slotId)
          const brief = GraphicBriefSchema.safeParse(slot?.brief)
          if (!brief.success || brief.data.scene || brief.data.code || brief.data.designIssue) {
            return
          }
          await updateSlotBrief(
            db,
            slotId,
            withDesign(brief.data, {
              ok: false,
              issue: 'the design step failed; press Redesign graphic to try again',
            }),
          )
        })().catch(() => undefined)
      }
      // Words, not a stage failure: a re-type runs while the visuals gate is
      // parked open, and the review room must survive it (decision 234).
      await markSideJobFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        'The re-type failed',
        serialiseError(event.data.error),
        slotSubject(slotId),
      )
    },
    triggers: [events.visualsRetypeRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, slotId, targetType } = parseEventData('visuals/retype.requested', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }

    const converted = await step.run('convert-brief', async () => {
      const slot = await getShotSlot(db, slotId)
      if (!slot) throw new NonRetriableError(`Shot slot ${slotId} no longer exists`)

      const brief = ShotBriefSchema.parse(slot.brief)
      if (brief.type === targetType) {
        // Nothing to do — but the action stamped `drafting` before sending,
        // and a no-op must not leave that on the card.
        await setSlotRetype(db, slotId, null)
        return { changed: false as const }
      }

      // Mechanical when the target's fields derive from the description.
      let next: ShotBrief | null = convertBrief(brief, targetType)
      // What the model's draft repaired; a mechanical conversion has none.
      let repairs: Repair[] | undefined

      // Structured targets get a model draft — validated, refusable.
      if (!next) {
        if (targetType !== 'chart' && targetType !== 'map' && targetType !== 'graphic') {
          /**
           * A headline card quotes a claim the OWNER picks, and the board
           * writes that brief itself (decision 257) — no request for one
           * should ever arrive here. One that does is a stale tab, and it
           * gets words on the card rather than a crash, because a thrown
           * error would leave the slot stamped `drafting` for a draft that
           * is never coming.
           */
          const reason =
            targetType === 'headline'
              ? 'A headline card has to quote one of this project’s news claims. Choose the article on the card.'
              : `Re-typing to "${targetType}" is not available.`
          await setSlotRetype(db, slotId, { state: 'refused', target: targetType, reason })
          return { changed: false as const, refused: reason }
        }
        const claims = await scriptableClaims(db, projectId)
        const claimIds = claims.map((claim) => claim.id)
        // The logo library's index (decision 268, Plan B): a graphic drafted
        // here may name a mark the producer already holds.
        // Read here, inside the step that builds the request.
        const channel = await channelForProject(db, projectId)
        const bible = requireCompleteBible(channel)
        const { channelId } = bible
        const logos = (await listLogos(db, channelId)).map((row) => ({
          id: row.id,
          title: row.title ?? '',
          width: row.width,
          height: row.height,
        }))

        let answer: Answer<ShotBrief>
        try {
          if (mockProvidersEnabled()) {
            // The mock refuses as the live parser does (a chart citing no
            // claims), so its refusal lands on the card the same way below.
            answer = {
              ok: true,
              value: mockRetypedBrief({
                brief,
                targetType,
                claimIds,
                claimTexts: claims.map((claim) => claim.text),
                logoTitles: logos.map((logo) => logo.title),
              }),
              calls: 1,
            }
          } else {
            const project = await getProject(db, projectId)
            answer = await callForAnswer({
              request: buildRetypeRequest({
                bible,
                caseTitle: project?.title ?? 'this case',
                brief,
                targetType,
                claims: claims.map((claim) => toScriptClaim(claim)),
                logos: logos.map((logo) => logo.title),
                documentary: filmIsDocumentary(channel.format.intent, bible.bible),
              }),
              parse: (text, note) => parseRetypedBrief(text, { targetType, claims, logos }, note),
              complete: completeForProject(projectId),
            })
          }
        } catch (error) {
          if (error instanceof BudgetExceededError) {
            await setSlotRetype(db, slotId, null)
            return { changed: false as const, gate: budgetGateData(error) }
          }
          if (!(error instanceof ValidationError)) throw error
          answer = { ok: false, issue: error.message, calls: 1 }
        }

        // A refusal after its retry, a decline in the model's own words or the
        // provider's content refusal (decision 293): the slot keeps its old
        // brief and the card shows the reason until it is dismissed.
        if (!answer.ok) {
          await setSlotRetype(db, slotId, {
            state: 'refused',
            target: targetType,
            reason: answer.issue,
          })
          return { changed: false as const, refused: answer.issue }
        }
        next = answer.value
        repairs = answer.repairs
      }

      await retypeShotSlot(db, slotId, targetType, next)
      // The new brief's repairs on this slot's card. Any retype retires the
      // notes the old brief carried (decision 293).
      await recordRepairs({ projectId, subject: 'slot', subjectId: slotId }, repairs)
      // A graphic or a chart is not done until it is designed, in the next
      // step (decisions 289, 295): keep the card saying "drafting" until
      // then, so the format picker and Redesign stay locked while the design
      // call is in flight (final review I4). The design step clears it on
      // every outcome.
      if (targetType === 'graphic' || targetType === 'chart') {
        await setSlotRetype(db, slotId, { state: 'drafting', target: targetType })
      }
      const project = await getProject(db, projectId)
      return { changed: true as const, resolveNow: project?.visualsPhase === 'board' }
    })

    if ('gate' in converted && converted.gate) {
      await step.run('retype-over-budget', async () => {
        // The card carries the refusal (the same channel a model refusal
        // uses), and the failure stays off the parked stage (decision 234).
        // That line is the card's say, so no notice repeats it (decision 294).
        await setSlotRetype(db, slotId, {
          state: 'refused',
          target: targetType,
          reason: String(converted.gate['message'] ?? 'Over budget'),
        })
        await markSideJobFailed(ctx, 'The re-type stopped', converted.gate, null)
      })
      return { projectId, slotId, outcome: 'over-budget' as const }
    }
    if ('refused' in converted && converted.refused) {
      return { projectId, slotId, outcome: 'refused' as const, reason: converted.refused }
    }
    if (!converted.changed) {
      return { projectId, slotId, outcome: 'unchanged' as const }
    }

    // A slot retyped to a graphic arrives with an intent and no design
    // (decision 289), and one retyped to a chart with its drafted series and
    // no design (decision 295); the designer writes either in a step of its
    // own.
    if (targetType === 'graphic' || targetType === 'chart') {
      /**
       * One designer answer per step (decision 470, after 461): two Opus
       * answers never fit one step's 240 s, so a first answer that earns a
       * retry hands it back unlanded and the retry runs in a step of its own.
       */
      const design =
        (
          options: { firstOnly: true } | { resume: AnswerRetry } | { gaveUp: true },
          scope: string,
        ) =>
        async () => {
          const slot = await getShotSlot(db, slotId)
          if (!slot) throw new NonRetriableError(`Shot slot ${slotId} vanished mid-retype`)
          const brief = designableBrief(slot)
          if (!brief || brief.type !== targetType) {
            throw new NonRetriableError(`Shot slot ${slotId} is no longer a ${targetType}`)
          }
          /**
           * The design lands only on a slot that is still the type this retype
           * made it (final review I4). A second retype cancels this run, but a
           * step already in flight still finishes; written blind, its brief
           * would sit on a slot of another type. Then the drafting marker goes,
           * but only this run's: a newer retype's marker is that run's to clear.
           */
          const land = async (designed: Parameters<typeof withDesign>[1]) => {
            const latest = await getShotSlot(db, slotId)
            if (latest?.type !== targetType) return
            await updateSlotBrief(db, slotId, withDesign(brief, designed))
            const marker = latest.retype
            if (marker?.['state'] === 'drafting' && marker['target'] === targetType) {
              await setSlotRetype(db, slotId, null)
            }
          }
          // Every collect came back still writing (decision 472): say so on the slot.
          if ('gaveUp' in options) {
            await land({ ok: false, issue: GAVE_UP_ISSUE })
            return { ok: true as const }
          }
          try {
            const context = await loadGraphicContext(projectId, slot.chapterId)
            const result = await designGraphic(
              context,
              {
                chapterId: slot.chapterId,
                startMs: slot.startMs,
                durationMs: slot.durationMs,
                brief,
              },
              { ...options, bridgeJobScope: `${runId}/${scope}` },
            )
            // The drafting marker stays while the answer or its retry is still to come.
            if (!result.ok && result.pending) return { ok: true as const, pending: true as const }
            if (!result.ok && result.retry) return { ok: true as const, retry: result.retry }
            await land(result)
            return { ok: true as const }
          } catch (error) {
            if (error instanceof BudgetExceededError) {
              const gate = budgetGateData(error)
              // The slot has no design; say why on the brief, or a graphic's
              // card reads "being designed" for good and a chart's says nothing.
              await land({ ok: false, issue: String(gate['message'] ?? 'Over budget') })
              return { ok: false as const, gate }
            }
            throw error
          }
        }
      // Each attempt is collected over further steps while the bridge is still
      // writing it (decision 472). A run parked on these steps before a deploy
      // replays no `retry` and no `pending`.
      const run: StepRunner = (id, fn) => step.run(id, fn) as never
      const first = await untilAnswered(
        run,
        'design-graphic',
        design({ firstOnly: true }, 'design-graphic'),
      )
      const second =
        first.ok && 'retry' in first && first.retry
          ? await untilAnswered(
              run,
              'design-graphic-retry',
              design({ resume: first.retry }, 'design-graphic-retry'),
            )
          : first
      const designed =
        second.ok && 'pending' in second
          ? await step.run('design-graphic-gave-up', design({ gaveUp: true }, 'gave-up'))
          : second
      if (!designed.ok) {
        // The brief's design issue is the card's "Not designed" line, so no
        // notice repeats it (decision 294).
        await step.run('design-over-budget', () =>
          markSideJobFailed(
            ctx,
            targetType === 'chart'
              ? 'The chart could not be designed'
              : 'The graphic could not be designed',
            designed.gate,
            null,
          ),
        )
        return { projectId, slotId, outcome: 'over-budget' as const }
      }
      // The new design is reviewed in a step of its own (decision 389).
      // The critic and its fix are bridge jobs collected over further steps
      // (decision 514); a review never answered changes nothing.
      await optionalAnsweredSteps((id, fn) => step.run(id, fn) as never, runId)(
        'review-graphic',
        (bridgeJob) => reviewStoredGraphic(projectId, slotId, { bridgeJob }),
      )
    }

    // Board phase: the owner is looking at candidate strips — resolve the
    // new brief now. Plan phase stops here; "Fetch visuals" pays later.
    if (converted.resolveNow) {
      const outcome = await step.run('resolve-retyped', async () => {
        const slot = await getShotSlot(db, slotId)
        if (!slot) throw new NonRetriableError(`Shot slot ${slotId} vanished mid-retype`)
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
            'The re-typed slot could not be resolved',
            outcome.overBudget,
            slotSubject(slotId),
          ),
        )
        return { projectId, slotId, outcome: 'over-budget' as const }
      }
    }

    return { projectId, slotId, outcome: 'retyped' as const, targetType }
  },
)
