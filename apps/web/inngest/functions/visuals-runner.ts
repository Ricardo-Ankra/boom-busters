import {
  channelForProject,
  clearVoiceResped,
  copyReusedShots,
  getProject,
  latestScriptParagraphSources,
  listProjectSets,
  listShotSlots,
  listVoiceTakes,
  releaseVisualsJob,
  markUndesignedGraphics,
  replaceShotList,
  scriptableClaims,
  setProjectStage,
  setSlotRefusal,
  setSlotResolution,
  setVisualsPhase,
  shotSlotStatuses,
  getShotSlot,
  slotNeedsResolution,
  listCastMembers,
  listLogos,
} from '@boom-busters/db'
import type { NewShotSlot } from '@boom-busters/db'
import {
  BudgetExceededError,
  openingPaceOf,
  parseEventData,
  serialiseError,
  ShotBriefSchema,
  StillRouteSchema,
  visualsCoverage,
} from '@boom-busters/schemas'
import type { DirectorsBook } from '@boom-busters/schemas'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { NonRetriableError } from 'inngest'
import { countOf } from '@/lib/count-of'
import { db } from '@/lib/db'
import { slotRefusalOf } from '@/lib/slot-refusal'
import { requireVisualKeys, resolveSlotBrief } from '@/lib/visual-assets'
import { inngest } from '../client'
import { events } from '../events'
import { castPortraitSteps } from '../lib/cast-portraits'
import { loadOrDraftDirectorsBook, planChapterSlots, planFindings } from '../lib/direction'
import { answeredSteps } from '../lib/bridge-jobs'
import {
  budgetGateData,
  closeReviewGate,
  markStageFailed,
  openReviewGate,
  type GateContext,
} from '../lib/gates'
import { DESIGN_NOT_REACHED_ISSUE } from '../lib/graphic-steps'
import { sweepPlannedGraphics } from '../lib/graphics-sweep'
import { runLanes, SHOT_LIST_LANES } from '../lib/lanes'
import { chunk, withinFailureTolerance } from '../lib/narration'
import { RESOLUTION_CONCURRENCY, RESOLUTION_STEP_SLOTS, timedParagraphs } from '../lib/shot-list'
import type { OwedSlot } from '../lib/still-batches'
import { isFetching } from '@/lib/visuals-fetching'
import { collectStillBatch, planStillBatches, sendStillBatch } from '../lib/still-batches'
import { perSlotStepsFit, rowAnswers, stepSlots, visualsOtherSteps } from '../lib/slot-steps'
import { narrationGaps, timingFindings } from '../lib/timing-findings'
import { toScriptClaim } from '@/lib/script-claim'

/**
 * visuals-runner (build spec section 7.4; staged-visuals design 2026-08-26).
 *
 * `gate/voice.approved` → shot-list generation per chapter → **PLAN park**
 * (the owner reviews and edits the briefs, re-types slots, nothing fetched,
 * nothing spent) → `visuals/plan.approved` → fan-out asset resolution for
 * the slots the plan still owes → gate 4 on the finished board.
 *
 * Generation is sequential per chapter (one cheap Haiku call each, claim list
 * as the shared cacheable prefix); resolution fans out, because fetching one
 * slot's candidates depends on nothing but its own brief. Every slot is its
 * own step, so a failure in slot forty does not re-fetch — or re-buy, for
 * generated stills — slots one to thirty-nine. Resolution also skips any
 * slot already resolved for its CURRENT brief (`resolvedBriefHash`), so a
 * per-slot pre-fetch during plan review is never bought twice.
 *
 * Both parks are real: the plan because a machine cannot judge whether a
 * still or a chart carries a story beat better, and the board (decision 99's
 * exception-based gating deliberately does not apply) because whether the
 * chosen clip actually fits the sentence is precisely what no metadata check
 * can answer.
 */

const FUNCTION_ID = 'visuals-runner'

export const visualsRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Visual planning',
    retries: 4,
    // One live run per project: a duplicate trigger cancels the run it
    // duplicates rather than stacking beside it (decision 233, amended).
    singleton: { key: 'event.data.projectId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      // A fetch that died before `load-plan` must not leave "Sending the
      // fetch" on the plan card (decision 286).
      await releaseVisualsJob(db, projectId, { op: 'fetch' }).catch(() => undefined)
      // A graphics sweep that died part-way (decision 510) leaves no card
      // saying "Being designed" with nothing designing it.
      await markUndesignedGraphics(db, projectId, DESIGN_NOT_REACHED_ISSUE).catch(() => undefined)
      await markStageFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        serialiseError(event.data.error),
      )
    },
    triggers: [events.voiceApproved, events.visualsFetchResumed],
  },
  async ({ event, step, runId }) => {
    // "Fetch visuals" with no run parked on the plan (decision 279): the run
    // that planned it is gone, so this one starts at the fetch pass and the
    // producer's plan, choices and uploads are left exactly as they are.
    const resuming = event.name === 'visuals/fetch.resume'
    const resumed = resuming ? parseEventData('visuals/fetch.resume', event.data) : null
    const { projectId } = resumed ?? parseEventData('gate/voice.approved', event.data)
    // Back to visuals (decision 323): the board reopens as it stands and no
    // shot is bought. A trigger field, fixed when the run starts, so a parked
    // run replaying its steps reads the same value.
    const reopening = resumed?.reopen === true
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }
    let rejectedSlots = 0
    let undesignedGraphics = 0
    // What the planning half of this run spent steps on, for `perSlotStepsFit`.
    // Both are rebuilt from memoised step results on every replay, so stable.
    let planChapters = 0
    let planDesigned = 0
    // Whether each graphic stores itself in a step of its own (decision 517), or each
    // chapter does as before; decided from the memoised plan once it exists.
    let storeEach = false

    if (!resuming) {
      const setup = await step.run('load-narration', async () => {
        const project = await getProject(db, projectId)
        if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)

        const sources = await latestScriptParagraphSources(db, projectId)
        if (sources.chapters.length === 0) {
          throw new NonRetriableError(
            'There is no script to plan visuals for. Approve a script and voice first.',
          )
        }

        const takes = await listVoiceTakes(db, projectId)
        const claims = await scriptableClaims(db, projectId)
        // The cast and the sets are read after the Director's Book, in
        // `load-cast-and-sets`: drafting the book is what seeds them.
        // The logo library (decision 268, Plan B): titles name the marks in the
        // prompt, ids resolve a graphic's "logo" the moment the plan is stored.
        const { channelId, format } = await channelForProject(db, projectId)
        const logos = await listLogos(db, channelId)

        await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'running' })

        return {
          caseTitle: project.title,
          chapters: sources.chapters.map((chapter) => ({ id: chapter.id, title: chapter.title })),
          paragraphs: timedParagraphs({
            chapters: sources.chapters,
            takes,
            wordsPerMinute: format.wordsPerMinute,
          }),
          claims: claims.map((claim) => toScriptClaim(claim)),
          logos: logos.map((row) => ({
            id: row.id,
            title: row.title ?? '',
            width: row.width,
            height: row.height,
          })),
        }
      })

      // The order of `setup.claims` IS the claim numbering every chapter's
      // prompt uses, and the numbering `plannedToRows` maps back to ids. One
      // list, carried whole, so they cannot disagree.

      // -----------------------------------------------------------------------
      // The Director's Book (decision 252): once per film, reused when stored
      // -----------------------------------------------------------------------

      // A bridge job collected across steps (decision 524), as the shot list
      // below: the book's answer and its cut-off retry ran past Vercel's 300 s.
      // A run parked before this replays a stored outcome that is never pending.
      const answered = answeredSteps((id, fn) => step.run(id, fn) as never, runId)
      const direction = await answered(
        'directors-book',
        "The Director's Book",
        async (
          bridgeJob,
        ): Promise<
          { ok: true; book: DirectorsBook } | { ok: false; gate: Record<string, unknown> }
        > => {
          try {
            return { ok: true, book: await loadOrDraftDirectorsBook(projectId, bridgeJob) }
          } catch (error) {
            if (error instanceof BudgetExceededError) {
              return { ok: false, gate: budgetGateData(error) }
            }
            throw error
          }
        },
      )
      if (!direction.ok) {
        await step.run('direction-over-budget', () => markStageFailed(ctx, direction.gate))
        return { projectId, outcome: 'over-budget' as const }
      }

      // Casting portraits for invented characters (spec section 4), after the
      // book that seeds them and before the cast is read, so the shot list's
      // stills carry each face. A failed portrait never stops the plan.
      await castPortraitSteps(step, projectId)

      // The film's people and rooms, read AFTER the book's step, because
      // drafting the book is what seeds them (decisions 253, 264). Read before
      // it, a new film, or one whose cast and sets the producer had removed,
      // had none, and its whole first plan was written without its sets.
      const film = await step.run('load-cast-and-sets', async () => {
        const cast = await listCastMembers(db, projectId)
        const sets = await listProjectSets(db, projectId)
        return {
          // Who the producer has photographed (decision 253, amended). Their
          // prompts name them and carry no physical description, because the
          // photograph is the likeness.
          photographed: cast
            .filter((member) => member.photos.length > 0)
            .map((member) => member.name),
          // The channel's recurring character, if the cast holds one (shown only where
          // the narration means "you").
          protagonist: cast.find((member) => member.channelCharacterId)?.name,
          // Every member, photographed or not: the craft findings read them
          // (decisions 271, 277).
          cast: cast.map((member) => ({
            name: member.name,
            photographed: member.photos.length > 0,
          })),
          // The film's rooms: named, described and inventoried for the
          // shot-list prompt (decision 275), and counted by the craft notes
          // below (decision 264).
          sets: sets.map(({ name, look, layout, occupants }) => ({
            name,
            look,
            layout,
            occupants,
          })),
        }
      })

      // -----------------------------------------------------------------------
      // Shot-list generation, chapter by chapter, against the book
      // -----------------------------------------------------------------------

      planChapters = setup.chapters.length
      // Each chapter's planned rows, kept apart so the design sweep below
      // names its steps by chapter as it always has (`graphic-<n>-<m>`).
      const plannedByChapter: NewShotSlot[][] = []

      type ShotListResult =
        | { ok: true; rows: NewShotSlot[]; rejected: number }
        | { ok: false; gate: Record<string, unknown> }
        | { skipped: true }
      // Four lanes over the chapters (decision 517): each lane plans its own in
      // order, and a budget gate stops only the lane that met it. Each lane's
      // path depends on its own step results alone, so a replay agrees.
      const listed = await runLanes<
        { chapter: (typeof setup.chapters)[number]; index: number },
        ShotListResult
      >(
        setup.chapters.map((chapter, index) => ({ chapter, index })),
        SHOT_LIST_LANES,
        ({ chapter, index }, _position, stoppedBy) => {
          if (stoppedBy) return Promise.resolve({ skipped: true as const })
          // The chapter's plan as bridge jobs (decisions 472, 494): the shot list
          // asks Opus to think, and its answers take 200 s and more, so the step
          // hands back "still writing" and `shot-list-<n>-collect-<k>` collects
          // it, instead of Vercel's 300 s ending the run in a 504. A run parked
          // before this replays a stored outcome that is never pending.
          return answered(
            `shot-list-${index}`,
            `Chapter ${index + 1}'s shot list`,
            async (bridgeJob): Promise<ShotListResult> => {
              try {
                const result = await planChapterSlots({
                  projectId,
                  caseTitle: setup.caseTitle,
                  chapter: { id: chapter.id, title: chapter.title, number: index + 1 },
                  paragraphs: setup.paragraphs,
                  claims: setup.claims,
                  direction: direction.book,
                  photographed: film.photographed,
                  ...(film.protagonist ? { protagonist: film.protagonist } : {}),
                  sets: film.sets,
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
          ) as Promise<ShotListResult>
        },
        (result) => 'ok' in result && !result.ok,
      )

      // The lowest chapter's gate names the stop, as the one-at-a-time loop did.
      const gated = listed.findIndex((result) => 'ok' in result && !result.ok)
      if (gated >= 0) {
        const gate = (listed[gated] as { ok: false; gate: Record<string, unknown> }).gate
        await step.run(`shot-list-${gated}-over-budget`, () => markStageFailed(ctx, gate))
        return { projectId, outcome: 'over-budget' as const }
      }

      for (const planned of listed) {
        if (!('ok' in planned) || !planned.ok) continue
        planDesigned += planned.rows.filter(
          (row) => row.type === 'chart' || row.type === 'graphic',
        ).length

        plannedByChapter.push(planned.rows)
        rejectedSlots += planned.rejected
      }

      if (plannedByChapter.every((rows) => rows.length === 0)) {
        await step.run('empty-plan', () =>
          markStageFailed(ctx, {
            message:
              'The shot-list model produced no usable slots. Re-run the visuals stage; if it ' +
              'happens again, the script may be too short to plan against.',
          }),
        )
        return { projectId, outcome: 'failed' as const }
      }

      // -----------------------------------------------------------------------
      // Save the board and park on the PLAN — nothing fetched, nothing spent
      // -----------------------------------------------------------------------

      // No route is stored here (decision 264): `shot_slots.route` holds the
      // owner's explicit choice and nothing else, so a derived route stamped
      // on every planned slot would freeze the Settings default the moment a
      // plan existed. The rule is re-derived wherever it is needed, by the
      // board, the estimate and generation, and shown as the planned default.
      // Saved BEFORE any graphic is designed (decision 510): the shots are
      // the plan, and a designer that fails, runs out of budget or finds the
      // bridge down must never take them with it. A run that dies past here
      // leaves the plan on the plan screen, where Fetch visuals resumes it
      // (decision 279) and Redesign finishes any graphic left undesigned.
      await step.run('save-shot-list', async () => {
        await replaceShotList(db, projectId, plannedByChapter.flat())
        await setVisualsPhase(db, projectId, 'plan')
      })

      // The plan was just timed against the narration as it stands, so a
      // re-speed before it no longer leaves its timings stale.
      await step.run('clear-resped', () => clearVoiceResped(db, projectId))

      // -----------------------------------------------------------------------
      // The graphics sweep: each planned graphic and chart designed onto the
      // saved plan (decisions 289, 295, 510)
      // -----------------------------------------------------------------------

      // Four lanes over the whole film (decision 517), shared with Re-plan shot
      // list since decision 529 (`sweepPlannedGraphics`): each graphic stores
      // itself as soon as it is designed, and a budget stop or a bridge park
      // stops only the lane that met it.
      // A run whose slots would not fit per-slot with a store step for every
      // graphic keeps the chapter's single store. Read from the memoised plan
      // only, so a replay decides the same.
      storeEach = perSlotStepsFit(
        plannedByChapter.reduce((total, rows) => total + rows.length, 0),
        visualsOtherSteps({ chapters: planChapters, designedSlots: planDesigned, storeEach: true }),
      )
      // Step results are plain JSON, so the adapter drops Inngest's Jsonify typing.
      const sweep = await sweepPlannedGraphics((id, fn) => step.run(id, fn) as never, {
        prefix: 'graphic',
        plannedByChapter,
        chapterTitles: setup.chapters.map((chapter) => chapter.title),
        context: {
          projectId,
          caseTitle: setup.caseTitle,
          claims: setup.claims,
          logos: setup.logos,
          paragraphs: setup.paragraphs,
        },
        runId,
        storeEach,
      })
      undesignedGraphics += sweep.undesigned
      const designStop = sweep.stop
      const allRows: NewShotSlot[] = sweep.rowsByChapter.flat()

      const stillCount = allRows.filter((row) => row.type === 'still').length
      await step.run('open-plan-park', async () => {
        // Craft misses the model let through (decisions 252, 277): notes for
        // the plan screen, never rejections. Counted INSIDE the step (decision
        // 279): a run parked for days replays with the step results it saved
        // back then, and outside a step this read the cast, which an older
        // run's saved setup does not have, and crashed the fetch.
        // The format's shot hold is read here for the same reason: a setup
        // saved before it existed has no such field.
        const { format: planFormat, bible: planBible } = await channelForProject(db, projectId)
        const warnings = planFindings({
          rows: allRows,
          chapters: setup.chapters,
          direction: direction.book,
          cast: film.cast,
          sets: film.sets,
          medium: planBible.medium,
          castMode: planBible.castMode,
        }).findings
        // Timing notes (the stretch re-plan design, 3.1): the rows are already
        // anchored by `plannedToRows`, so their times go in as they stand.
        const timingNotes = timingFindings(
          allRows.map((row) => ({
            chapterId: row.chapterId,
            type: row.type,
            startMs: row.startMs,
            durationMs: row.durationMs,
            coversText: row.brief.coversText,
          })),
          setup.paragraphs,
          planFormat.shotHold,
          openingPaceOf(planFormat),
        ).length
        // Narration no shot covers (2026-12-17): the board notes each one.
        const gaps = narrationGaps(allRows, setup.paragraphs).length
        return openReviewGate(ctx, {
          stage: 'visuals',
          projectStage: 'visuals',
          summary:
            `Shot plan ready · ${countOf(allRows.length, 'slot', 'slots')}` +
            (stillCount > 0 ? ` · ${countOf(stillCount, 'still', 'stills')} to generate` : '') +
            (rejectedSlots > 0
              ? ` · ${countOf(rejectedSlots, 'planned slot', 'planned slots')} dropped — malformed or citing unknown claims`
              : '') +
            (undesignedGraphics > 0
              ? ` · ${undesignedGraphics} graphic${undesignedGraphics === 1 ? '' : 's'} not designed` +
                (designStop ? ' (the designer stopped part-way)' : '')
              : '') +
            (warnings.length > 0
              ? ` · ${warnings.length} craft note${warnings.length === 1 ? '' : 's'}`
              : '') +
            (gaps > 0 ? ` · ${gaps} narration gap${gaps === 1 ? '' : 's'} with no shot` : '') +
            (timingNotes > 0
              ? ` · ${timingNotes} timing note${timingNotes === 1 ? '' : 's'}`
              : '') +
            ' · nothing fetched yet — review the plan, then fetch',
        })
      })

      const planApproval = await step.waitForEvent('await-plan-approval', {
        event: 'visuals/plan.approved',
        timeout: '30d',
        if: 'async.data.projectId == event.data.projectId',
      })

      if (!planApproval) {
        await step.run('plan-timed-out', () =>
          markStageFailed(ctx, { message: 'The shot plan went 30 days without a decision.' }),
        )
        return { projectId, outcome: 'plan-timeout' as const }
      }
    }

    // -----------------------------------------------------------------------
    // Fetch: only what the plan still owes (the no-waste guard)
    // -----------------------------------------------------------------------

    const board = await step.run('load-plan', async () => {
      await closeReviewGate(ctx, {
        stage: 'visuals',
        nextStage: 'visuals',
        message: reopening
          ? 'Board reopened — nothing is fetched'
          : 'Shot plan approved — fetching the visuals',
      })
      // The fetch has been picked up (decision 286): from here "phase plan,
      // stage running" is what tells the board a fetch is under way, so the
      // stamp Fetch visuals wrote goes. By op, not job id: the approval came
      // through a parked wait, and reading a new field from it outside a step
      // is how decision 279's parked runs crashed. Inside this step, so a run
      // parked before this shipped picks it up when it resumes.
      await releaseVisualsJob(db, projectId, { op: 'fetch' })
      // A run stopped mid-sweep runs no `onFailure` (decision 510): any
      // graphic it left plain gets its reason before the fetch, so the plan
      // card counts the fetch, not a design no run is doing.
      await markUndesignedGraphics(db, projectId, DESIGN_NOT_REACHED_ISSUE)
      if (reopening) return []

      // Re-read, never reuse the generation-time rows: the whole point of
      // the park is that the briefs changed while the run slept.
      const slots = await listShotSlots(db, projectId)
      const owed = slots.filter((slot) => slotNeedsResolution(slot))

      // Before a single fetch: a plan needing stills with no key to make
      // them must fail here, naming Settings → Connections, not on slot
      // seventeen. Checked against the types the fetch will actually touch.
      await requireVisualKeys(new Set(owed.map((slot) => slot.type)))

      // The route travels with the brief (decision 264): it decides which
      // generator is billed, and it is half of the resolution stamp.
      return owed.map((slot) => ({ id: slot.id, brief: slot.brief, route: slot.route }))
    })

    // -----------------------------------------------------------------------
    // Resolution, in bounded parallel
    // -----------------------------------------------------------------------

    type SlotOutcome =
      | { ok: true; status: string }
      | { ok: false; gate: Record<string, unknown> }
      | { ok: false; error: string }

    const outcomes: SlotOutcome[] = []

    // One slot at a time, as a closure so the per-slot and the batch steps run
    // the same code.
    const resolveOne = async (slot: OwedSlot): Promise<SlotOutcome> => {
      try {
        const brief = ShotBriefSchema.parse(slot.brief)
        const route = StillRouteSchema.nullable().safeParse(slot.route)
        const resolution = await resolveSlotBrief({
          projectId,
          brief,
          route: route.success ? route.data : null,
        })
        await setSlotResolution(
          db,
          slot.id,
          resolution.status === 'resolved'
            ? { ...resolution, answered: { brief: slot.brief, route: slot.route } }
            : resolution,
        )
        return { ok: true, status: resolution.status }
      } catch (error) {
        if (error instanceof BudgetExceededError) {
          return { ok: false, gate: budgetGateData(error) }
        }
        const refusal = slotRefusalOf(error)
        if (refusal) {
          // The prompt was declined (decision 252; by the app itself, 574): a
          // placeholder with the refusal ON THE ROW, so the card can
          // offer the two ways out instead of a generic "nothing found".
          await setSlotResolution(db, slot.id, { candidates: [], status: 'placeholder' })
          await setSlotRefusal(db, slot.id, refusal)
          return { ok: false, error: refusal.reason }
        }
        /**
         * Swallowed for the same reason the voice fan-out swallows: the
         * tolerance needs per-item outcomes, and one thrown step would
         * take down siblings that succeeded. The slot is marked
         * `placeholder` so the board shows exactly what needs a human.
         */
        await setSlotResolution(db, slot.id, { candidates: [], status: 'placeholder' })
        return { ok: false, error: String(serialiseError(error).message ?? 'unknown') }
      }
    }

    const owedBoard: OwedSlot[] = board

    // Google-routed stills go out as Gemini batch jobs at half price; everything else
    // stays instant. Planned once, after the memoised board, and only when something
    // is owed (a reopen owes nothing). The plan is plain ids, so a replay reads it back.
    // A run parked before batches existed replays its old `load-plan` board, which still
    // lists stills it has since drawn: a slot whose row already answers its brief and
    // route is never planned for a batch (it goes instant, where it is skipped), so the
    // replay buys nothing twice.
    const plan =
      owedBoard.length === 0
        ? { batches: [], instant: [], adopt: [] }
        : await step.run('plan-still-batches', async () => {
            // Only a live fetch batches. A run parked at the visuals gate before batches
            // existed replays from the top when the owner approves: the project is in the
            // board phase, the checker never signals it, and a batch bought here would
            // stall the approved board for 25 hours. It draws instantly, as it did before.
            // Read inside the step (a run's own id counts as live), by the checker's own
            // predicate, so the two cannot disagree about what a fetch is.
            const project = await getProject(db, projectId)
            if (!isFetching(project?.visualsPhase ?? null, project, true)) {
              return { batches: [], adopt: [], instant: owedBoard.map((slot) => slot.id) }
            }
            const answered = new Set<string>()
            for (const slot of owedBoard) {
              if (rowAnswers(await getShotSlot(db, slot.id), slot)) answered.add(slot.id)
            }
            const open = owedBoard.filter((slot) => !answered.has(slot.id))
            const planned =
              open.length === 0
                ? { batches: [], instant: [], adopt: [] }
                : await planStillBatches(projectId, open)
            const instant = new Set([...planned.instant, ...answered])
            return {
              ...planned,
              instant: owedBoard.filter((slot) => instant.has(slot.id)).map((slot) => slot.id),
            }
          })
    const byId = new Map(owedBoard.map((slot) => [slot.id, slot]))
    const slotsOf = (ids: readonly string[]): OwedSlot[] =>
      ids.flatMap((id) => {
        const slot = byId.get(id)
        return slot ? [slot] : []
      })
    const instantSlots = owedBoard.length === 0 ? [] : slotsOf(plan.instant)

    // A cap hit by a send or by a rescue's draw: the run parks, but only once every
    // batch already sent has been waited on and collected.
    let batchGate: Record<string, unknown> | null = null

    /** Leftovers drawn at full price, a chunk to a step: `still-batch-rescue-<tag>-<m>`. */
    const rescue = async (tag: string, leftovers: readonly OwedSlot[]): Promise<void> => {
      for (const [m, slots] of chunk([...leftovers], RESOLUTION_STEP_SLOTS).entries()) {
        const done = (await step.run(`still-batch-rescue-${tag}-${m}`, async () => {
          const inStep: SlotOutcome[] = []
          for (const wave of chunk(slots, RESOLUTION_CONCURRENCY)) {
            const answered = await Promise.all(
              wave.map(async (slot): Promise<SlotOutcome> =>
                // A retried step must not buy again what its first attempt finished.
                rowAnswers(await getShotSlot(db, slot.id), slot)
                  ? { ok: true, status: 'resolved' }
                  : await resolveOne(slot),
              ),
            )
            inStep.push(...answered)
            if (answered.some((outcome) => !outcome.ok && 'gate' in outcome)) break
          }
          return inStep
        })) as SlotOutcome[]
        outcomes.push(...done)
        if (done.some((outcome) => !outcome.ok && 'gate' in outcome)) return
      }
    }

    /**
     * One sent batch: wait for Google to settle it (the wait follows its own send in the
     * same branch, decision 452), collect, then draw what it hands back. In mock mode the
     * mock job settled the moment it was sent, and the checker is idle, so no wait.
     */
    const settleBatch = async (
      tag: string,
      id: string,
      names: { wait: string; collect: string },
    ): Promise<void> => {
      if (!mockProvidersEnabled()) {
        // A timeout collects anyway: the collect reads Google's state itself.
        await step.waitForEvent(names.wait, {
          event: events.stillBatchSettled,
          timeout: '25h',
          if: `async.data.batchId == "${id}"`,
        })
      }
      const collected = (await step.run(names.collect, () => collectStillBatch(id))) as Awaited<
        ReturnType<typeof collectStillBatch>
      >
      // An image stored is a resolved slot; a refusal is a failed one, as it is instantly.
      // A slot discarded because its brief changed is neither.
      for (let at = 0; at < collected.resolved; at += 1) {
        outcomes.push({ ok: true, status: 'resolved' })
      }
      for (let at = 0; at < collected.refused; at += 1) {
        outcomes.push({ ok: false, error: 'refused' })
      }
      await rescue(tag, collected.leftovers)
    }

    const branches: Promise<void>[] = []
    const start = (branch: Promise<void>) => {
      // Joined at the end; a rejection before then is not unhandled.
      branch.catch(() => undefined)
      branches.push(branch)
    }

    // The sends go one after another, so a gate stops every later one; each batch's
    // wait, collect and rescue run beside the next send and the instant slots.
    const sends = (async () => {
      for (const [n, batch] of plan.batches.entries()) {
        const sent = (await step.run(`still-batch-send-${n}`, () =>
          sendStillBatch({
            projectId,
            runId,
            n,
            model: batch.model,
            slots: slotsOf(batch.slotIds),
          }),
        )) as Awaited<ReturnType<typeof sendStillBatch>>
        if (sent.ok) {
          start(
            settleBatch(String(n), sent.batchId, {
              wait: `still-batch-wait-${n}`,
              collect: `still-batch-collect-${n}`,
            }),
          )
          // Slots that could not be prepared for the job: drawn now, so the instant path
          // makes its usual placeholder for them. Their own steps, beside the job's.
          if (sent.instant && sent.instant.length > 0) start(rescue(`${n}-prep`, sent.instant))
        } else if ('gate' in sent) {
          batchGate = sent.gate
          return
        } else {
          // Google refused the input file (nothing was created or billed): draw them now.
          start(rescue(String(n), sent.slots))
        }
      }
    })()
    start(sends)

    // Rows an earlier run sent that still cover owed slots: wait on them, not on a new job.
    for (const [a, row] of plan.adopt.entries()) {
      start(
        settleBatch(`adopt-${a}`, row.batchId, {
          wait: `still-batch-adopt-wait-${a}`,
          collect: `still-batch-adopt-collect-${a}`,
        }),
      )
    }

    // A step a slot while that fits under the step limit with this run's other
    // steps, eight a step otherwise (`stepSlots`, `perSlotStepsFit`). Every
    // input is the memoised plan's: the board's length and the plan's counts. Only
    // the instant slots take a step each; a batch is a handful of steps.
    start(
      (async () => {
        const settled = await stepSlots<OwedSlot, SlotOutcome>(
          (id, fn) => step.run(id, fn) as never,
          instantSlots,
          'resolve',
          {
            perSlot: perSlotStepsFit(
              instantSlots.length,
              visualsOtherSteps({
                chapters: planChapters,
                designedSlots: planDesigned,
                storeEach,
                batches: plan.batches.length + plan.adopt.length,
              }),
            ),
            run: resolveOne,
            // A retried batch must not buy again what its first attempt finished: a
            // slot whose stored resolution already answers this brief and route is done.
            skip: async (slot): Promise<SlotOutcome | null> => {
              return rowAnswers(await getShotSlot(db, slot.id), slot)
                ? { ok: true, status: 'resolved' }
                : null
            },
            // A cap hit means every slot after it would hit it too.
            stopAfter: (outcome) => !outcome.ok && 'gate' in outcome,
          },
        )
        outcomes.push(...settled.map(({ outcome }) => outcome))
      })(),
    )

    // The sends add the batch branches as they go, so they finish adding before the
    // join takes the list.
    await sends
    await Promise.all(branches)

    // A budget cap hit part-way is not a per-item failure — park now.
    const slotGate = outcomes.find((result) => !result.ok && 'gate' in result)
    const overBudget: SlotOutcome | undefined =
      slotGate ?? (batchGate ? { ok: false, gate: batchGate } : undefined)
    if (overBudget && !overBudget.ok && 'gate' in overBudget) {
      await step.run('resolution-over-budget', () => markStageFailed(ctx, overBudget.gate))
      return { projectId, outcome: 'over-budget' as const, resolved: outcomes.length }
    }

    const failed = outcomes.filter((outcome) => !outcome.ok).length

    // A reopen resolves nothing, and "0 of 0" is not a failed fetch.
    if (!reopening && !withinFailureTolerance(failed, outcomes.length)) {
      await step.run('resolution-failed', () =>
        markStageFailed(ctx, {
          message:
            `${failed} of ${outcomes.length} slots could not be resolved, which is over the ` +
            '15% tolerance. Nothing that succeeded was discarded — fix the cause and re-run ' +
            'the visuals stage.',
          failed,
          total: outcomes.length,
        }),
      )
      return { projectId, outcome: 'failed' as const, failed, total: outcomes.length }
    }

    // Linked slots (decision 261) skipped the fan-out; they take their
    // source's chosen shot now, or a placeholder when the source has none.
    await step.run('copy-reused-shots', () => copyReusedShots(db, projectId))

    // -----------------------------------------------------------------------
    // Gate 4 — always parked; a board is an aesthetic judgment
    // -----------------------------------------------------------------------

    await step.run('enter-board-phase', () => setVisualsPhase(db, projectId, 'board'))

    const summary = await step.run('finish-board', async () => {
      const coverage = visualsCoverage(await shotSlotStatuses(db, projectId))
      return { ...coverage, rejectedSlots }
    })

    await step.run('open-gate', () =>
      openReviewGate(ctx, {
        stage: 'visuals',
        projectStage: 'visuals',
        summary:
          `Visual board ready · ${countOf(summary.slots, 'slot', 'slots')} · ${summary.resolved} resolved` +
          (summary.placeholder > 0
            ? ` · ${countOf(summary.placeholder, 'placeholder', 'placeholders')}`
            : '') +
          (summary.rejectedSlots > 0
            ? ` · ${countOf(summary.rejectedSlots, 'planned slot', 'planned slots')} dropped — malformed or citing unknown claims`
            : ''),
      }),
    )

    const approval = await step.waitForEvent('await-visuals-gate', {
      event: 'gate/visuals.approved',
      timeout: '30d',
      if: 'async.data.projectId == event.data.projectId',
    })

    if (!approval) {
      await step.run('gate-timed-out', () =>
        markStageFailed(ctx, { message: 'The visuals gate went 30 days without a decision.' }),
      )
      return { projectId, outcome: 'gate-timeout' as const }
    }

    await step.run('close-gate', () =>
      closeReviewGate(ctx, { stage: 'visuals', nextStage: 'assembly' }),
    )

    return { projectId, outcome: 'approved' as const, ...summary }
  },
)
