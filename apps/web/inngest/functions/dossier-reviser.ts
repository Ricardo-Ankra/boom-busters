import {
  bumpDossierRevisions,
  channelForProject,
  getCase,
  getDossier,
  getProject,
  listDossierDocumentSummaries,
  saveDossier,
  setProjectStage,
} from '@boom-busters/db'
import { mockProvidersEnabled, renderDossierMarkdown } from '@boom-busters/providers'
import type { ResearchEntity } from '@boom-busters/schemas'
import { parseEventData, researchProfileOf, serialiseError } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { completeForProject } from '@/lib/answer-call'
import { db } from '@/lib/db'
import { recordRepairs } from '@/lib/notices'
import { liveResearchSources } from '@/lib/research-sources'
import { inngest } from '../client'
import { events } from '../events'
import { requireCompleteBible } from '../lib/channel'
import { markStageFailed, openReviewGate, type GateContext } from '../lib/gates'
import { awaitDossierApproval } from '../lib/dossier-approval'
import { checkNotices } from '../lib/dossier-checks'
import { nameSubjectIfMissing } from '../lib/name-subject'
import { gatherCorpus } from '../lib/dossier-gather'
import { inngestSteps } from '../lib/steps'
import {
  EMPTY_CORPUS_MESSAGE,
  gateCounts,
  gateSubject,
  gateSummary,
  loadCorpus,
  predatesCorpus,
  replayedCase,
  crossrefDocumentLinker,
  crossrefDocumentSaver,
  researchDossier,
  toDraftClaims,
  withOutlierLinks,
} from '../lib/dossier-research'

/**
 * dossier-reviser — the `Request changes` path (build spec section 7.1).
 *
 * The main `dossier-runner` run stays parked on its single
 * `waitForEvent('gate/dossier.approved')` the whole time this runs. So a
 * revision re-researches with the human's note, rewrites the dossier and
 * claims, and re-opens the gate; the parked run notices nothing until the
 * human eventually approves, which is exactly the semantics wanted.
 *
 * The alternative — racing an approval wait against a changes wait inside the
 * runner — leaves the losing wait of every round outstanding in the run plan,
 * and cannot be tested with `@inngest/test`, which cannot drive a run past a
 * `waitForEvent` at all.
 *
 * A revision reads the corpus the first run gathered: the note asks for a
 * different reading, not different documents, and a second gather would pay
 * for every fetch again. Two cases gather first: a project researched before
 * the corpus existed has none linked, and a case whose subject, people or
 * source links changed since the research was resolved would otherwise be
 * re-read from the old subject's documents.
 *
 * Changes can be asked for after approval too (design decision 7). The
 * runner finished at that approval, so the revision re-opens the dossier gate
 * and waits on it itself; the script stays, marked as written from an older
 * dossier through the version `saveDossier` bumps, and the Approve starts a
 * fresh one.
 */

const NO_ENTITY: ResearchEntity = {
  qid: null,
  titles: [],
  cik: null,
  ticker: null,
  website: null,
  people: [],
  unresolved: false,
  subject: null,
  sourceUrls: [],
}

/** What a gather searches with, normalised so a reordering or stray space is no change. */
function gatherKey(input: {
  subject: string | null
  people: readonly string[]
  sourceUrls: readonly string[]
}): string {
  return JSON.stringify([
    input.subject?.trim() ?? null,
    input.people.map((name) => name.trim()).sort(),
    input.sourceUrls.map((url) => url.trim()).sort(),
  ])
}

/**
 * The case no longer says what the stored research was resolved from. Research
 * saved before entities recorded these reads with their defaults (no subject,
 * no people, no source links), so it differs from any case that names a subject.
 */
function caseChangedSince(
  entity: ResearchEntity,
  current: { subject: string; people: readonly string[]; sourceLinks: readonly { url: string }[] },
): boolean {
  return (
    gatherKey({
      subject: entity.subject,
      people: (entity.people ?? []).map((person) => person.name),
      sourceUrls: entity.sourceUrls ?? [],
    }) !==
    gatherKey({
      subject: current.subject,
      people: current.people,
      sourceUrls: current.sourceLinks.map((link) => link.url),
    })
  )
}

const FUNCTION_ID = 'dossier-reviser'

/**
 * Past three rounds the research is not the problem. Another Opus pass costs
 * real money to produce the same disappointment, so the run stops and says to
 * edit it directly or change the angle.
 */
const REVISION_LIMIT = 3

export const dossierReviser = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Dossier revision',
    retries: 2,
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
      await markStageFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        serialiseError(event.data.error),
      )
    },
    triggers: [events.dossierChangesRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, note } = parseEventData('gate/dossier.changes_requested', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }
    const steps = inngestSteps(step)

    const context = await step.run('load-case', async () => {
      const project = await getProject(db, projectId)
      if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)

      // The research below reads the bible lazily, in later steps; refuse here, before any mock branch.
      const { bible } = requireCompleteBible(await channelForProject(db, projectId))

      const source = await getCase(db, project.caseId)
      if (!source) throw new NonRetriableError(`Case ${project.caseId} no longer exists`)

      const dossier = await getDossier(db, projectId)
      // Approved once already: the runner finished at that approval, so
      // nothing is parked on the gate this revision re-opens (decision 7).
      const approvedBefore = dossier?.approvedAt != null
      if (approvedBefore) {
        // The project is back on the dossier while it is researched again, so
        // a second request is refused instead of cancelling these paid passes,
        // the later stage's gate stops offering Approve, the rail tells the
        // truth, and a failure from here on lands on the dossier stage rather
        // than tearing down the later stage's review. Its parked runner is
        // untouched until the Approve starts a fresh script.
        await setProjectStage(db, projectId, { stage: 'dossier', stageStatus: 'running' })
      }

      const named = await nameSubjectIfMissing(db, source, {
        complete: completeForProject(projectId),
        mocked: mockProvidersEnabled(),
        projectId,
      })

      const round = await bumpDossierRevisions(db, projectId)
      const linked = await listDossierDocumentSummaries(db, projectId)
      const stored = dossier?.research?.entity
      // The owner corrected the case since it was researched: gather again.
      const regather =
        stored !== undefined &&
        caseChangedSince(stored, { ...named, sourceLinks: source.sourceLinks })

      return {
        round,
        caseContext: {
          title: source.title,
          category: source.category as string,
          angle: source.angle,
          demandNotes: source.demandNotes,
        },
        subject: named.subject,
        people: named.people,
        sourceLinks: source.sourceLinks,
        competitorLinks: source.competitorLinks.map((link) => ({ url: link.url })),
        searchBrief: project.searchBrief,
        entity: dossier?.research?.entity ?? NO_ENTITY,
        linkedDocuments: linked.length,
        regather,
        approvedBefore,
        // Read here, in the step: a revision parked before profiles replays a result with none.
        researchProfile: researchProfileOf(bible).key,
      }
    })

    if (context.round > REVISION_LIMIT) {
      await step.run('revision-limit', () =>
        markStageFailed(ctx, {
          message:
            `The dossier was sent back ${context.round} times. Edit it directly, or change the ` +
            'case angle and start the project again.',
        }),
      )
      return { projectId, outcome: 'revision-limit' as const }
    }

    // Parked runs replay old step results: a revision in flight across the
    // deploy would run the new passes over its old-shape results, so it stops
    // and asks for the changes to be requested again.
    if (predatesCorpus(context)) {
      await step.run('revision-predates-corpus', () =>
        markStageFailed(ctx, {
          message:
            'The revision was interrupted by an update to the research. Request the changes again.',
        }),
      )
      return { projectId, outcome: 'predates-corpus' as const }
    }

    // A load-case stored between deploys may name no subject: the case title
    // stands in, as the gather was searched with it then.
    const named = replayedCase({ ...context, title: context.caseContext.title })

    // A load-case stored before the search brief names none.
    const searchBrief = context.searchBrief ?? null
    let entity = context.entity
    // `regather` is missing from a load-case stored before it existed: no change then.
    if (context.linkedDocuments === 0 || context.regather) {
      const gathered = await gatherCorpus(
        steps,
        {
          projectId,
          subject: named.subject,
          people: named.people,
          sourceLinks: named.sourceLinks,
          competitorLinks: withOutlierLinks(context.competitorLinks, searchBrief),
          profile: named.researchProfile,
          round: context.round,
        },
        { db, sources: () => liveResearchSources(), mocked: mockProvidersEnabled() },
      )
      entity = gathered.entity
    }
    const { documents, corpus } = await step.run(`corpus-load-${context.round}`, () =>
      loadCorpus(db, projectId),
    )
    if (corpus.read === 0) {
      await step.run(`corpus-empty-${context.round}`, () =>
        markStageFailed(ctx, { message: EMPTY_CORPUS_MESSAGE }),
      )
      return { projectId, outcome: 'no-corpus' as const }
    }

    const research = await researchDossier(
      steps,
      {
        projectId,
        // Every pass opens on the subject and people the gather searched with.
        caseContext: {
          ...context.caseContext,
          subject: named.subject,
          people: named.people,
          searchBrief,
        },
        round: context.round,
        note,
        entity,
        profile: named.researchProfile,
        documents,
        corpus,
      },
      {
        bible: async () => requireCompleteBible(await channelForProject(db, projectId)),
        saveDocument: crossrefDocumentSaver(db),
        linkDocument: crossrefDocumentLinker(db, projectId),
      },
    )

    const overBudget = research.budgetGate
    if (overBudget) {
      // The main run owns the budget gate; a revision that cannot afford to
      // run says so at the gate rather than opening a second one.
      await step.run('revision-over-budget', () =>
        markStageFailed(ctx, {
          message: `The revision would cross the ${String(overBudget['provider'])} budget cap.`,
        }),
      )
      return { projectId, outcome: 'over-budget' as const }
    }

    const counts = await step.run('save-revision', async () => {
      const saved = await saveDossier(db, {
        projectId,
        contentMd: renderDossierMarkdown({
          caseTitle: context.caseContext.title,
          research: research.research,
          claims: research.claims,
          documents,
          searchBrief,
        }),
        claims: toDraftClaims(research.claims),
        research: research.research,
      })
      // What the revision's passes trimmed or dropped, on the dossier review; a
      // clean revision retires the last notice (decision 293).
      await recordRepairs(
        { projectId, subject: 'dossier', subjectId: null },
        research.repairs,
        checkNotices(research.checkRepairs),
      )
      return gateCounts(saved.claims, research.claims, documents)
    })

    await step.run('reopen-gate', async () => {
      // Read inside the step, never outside it (a parked run replays step results).
      const { bible } = requireCompleteBible(await channelForProject(db, projectId))
      const who = gateSubject(entity, { ...named, noun: bible.subjectNoun.singular })
      return openReviewGate(ctx, {
        stage: 'dossier',
        projectStage: 'dossier',
        summary: `${gateSummary(counts, corpus, who)} · revision ${context.round}`,
      })
    })

    // Before approval the runner is parked on the gate and closes it on the
    // Approve. After approval it has finished, so this run holds the gate:
    // the gate bar and the approve action look for a live run, and the
    // Approve starts a fresh script from the revised dossier. `approvedBefore`
    // is missing from a load-case stored before this rule; such a revision was
    // asked for at an open gate, where the runner waits.
    if (context.approvedBefore) {
      const outcome = await awaitDossierApproval(step, ctx)
      return { projectId, outcome, round: context.round }
    }

    return { projectId, outcome: 'revised' as const, round: context.round }
  },
)
