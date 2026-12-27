import { and, desc, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm'
import {
  DEFAULT_RESEARCH_THRESHOLDS,
  StoredSearchBriefSchema,
  briefVerdict,
} from '@boom-busters/schemas'
import type {
  DirectorsBook,
  ResearchThresholds,
  SearchBrief,
  VisualsJob,
  VisualsJobOp,
} from '@boom-busters/schemas'
import type { Database } from './client'
import { cases, channelBibles, channels, costLedger, dossiers, projects, scripts } from './schema'
import type { ProjectRow, ProjectStage, ShortsPhase, StageStatus } from './schema'

/**
 * Project queries for the pipeline screens (build spec section 11.3).
 *
 * A project's position in the pipeline is exactly two columns — `stage` and
 * `stageStatus` — and every screen derives from them. There is no separate
 * "gate" record: an open gate *is* `stageStatus = 'awaiting_review'`. One
 * source of truth means the rail, the Needs-you queue and the runner can never
 * disagree about where a project is.
 */

/** The eight stages of the pipeline rail, in order (spec section 11.3). */
export const PIPELINE_STAGES: readonly ProjectStage[] = [
  'dossier',
  'script',
  'voice',
  'visuals',
  'assembly',
  'shorts',
  'publish',
  'done',
]

export interface ProjectSummary {
  id: string
  title: string
  stage: ProjectStage
  stageStatus: StageStatus
  targetRuntimeMin: number
  caseId: string
  caseTitle: string
  caseCategory: string
  inngestRunId: string | null
  cancelledAt: Date | null
  createdAt: Date
  updatedAt: Date
  /**
   * Enough provenance for the rail to say which stages hold work and whether
   * that work is still trustworthy (`apps/web/lib/stage-view.ts`).
   *
   * Carried on the summary rather than fetched per project, because the
   * Projects list draws a rail per row: eight rows would otherwise be eight
   * extra round trips to answer a question one join already answers.
   */
  dossierVersion: number | null
  hasScript: boolean
  scriptVersion: number | null
  scriptBuiltFromDossierVersion: number | null
  /** How many takes exist at all, and the oldest script version among them. */
  voiceTakes: number
  voiceBuiltFromScriptVersion: number | null
  /**
   * Whether the run mirror shows anything executing or parked on this project.
   *
   * Carried here so the Projects list can tell "running" from "a column that
   * still says running", without a query per row. `stageStatus` alone cannot:
   * it keeps whatever the last runner wrote, including from runs that died.
   */
  hasActiveRun: boolean
  /** Which visuals checkpoint the project sits at (staged-visuals design). */
  visualsPhase: 'plan' | 'board' | null
  shortsPhase: ShortsPhase | null
  /** The format the project was started in; the Projects list resolves its switches from it. */
  formatKey: string
  /** The Director's Book as stored (decision 252); parse with `DirectorsBookSchema`. */
  direction: Record<string, unknown> | null
  /** The plan-level job in flight (decision 286); parse with `VisualsJobSchema`. */
  visualsJob: Record<string, unknown> | null
  /** The case's search brief as frozen when the project started; null when none was frozen. */
  searchBrief: SearchBrief | null
  /** The newest gate.opened run event's message for this project (the runner's gate line); null when none. */
  gateSummary: string | null
  /** The project's narration speed; null until the first voice run settles it. */
  voiceSpeed: number | null
  /** When the takes were last time-stretched to a new speed without a re-read; null when not pending. */
  voiceRespedAt: Date | null
}

const summaryColumns = {
  gateSummary: sql<string | null>`(
    select re.message from run_events re
    join runs r on r.id = re.run_id
    where r.project_id = projects.id and re.kind = 'gate.opened'
    order by re.occurred_at desc, re.id desc
    limit 1
  )`,
  id: projects.id,
  title: projects.title,
  stage: projects.stage,
  stageStatus: projects.stageStatus,
  targetRuntimeMin: projects.targetRuntimeMin,
  caseId: projects.caseId,
  caseTitle: cases.title,
  caseCategory: cases.category,
  inngestRunId: projects.inngestRunId,
  cancelledAt: projects.cancelledAt,
  visualsPhase: projects.visualsPhase,
  shortsPhase: projects.shortsPhase,
  formatKey: projects.formatKey,
  direction: projects.direction,
  visualsJob: projects.visualsJob,
  searchBrief: projects.searchBrief,
  voiceSpeed: projects.voiceSpeed,
  voiceRespedAt: projects.voiceRespedAt,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
  dossierVersion: dossiers.version,
  // `hasScript` is separate from the version because a null version means two
  // different things — no script at all, or a script written before provenance
  // was recorded — and the rail says something different about each.
  hasScript: sql<boolean>`exists (
    select 1 from ${scripts} where ${scripts.projectId} = ${projects.id}
  )`,
  scriptVersion: sql<number | null>`(
    select ${scripts.version} from ${scripts}
    where ${scripts.projectId} = ${projects.id}
    order by ${scripts.version} desc limit 1
  )`,
  scriptBuiltFromDossierVersion: sql<number | null>`(
    select ${scripts.builtFromDossierVersion} from ${scripts}
    where ${scripts.projectId} = ${projects.id}
    order by ${scripts.version} desc limit 1
  )`,
  /**
   * The narration, in the two numbers the rail needs.
   *
   * The count answers "is there any audio at all"; the version answers "was it
   * read from the script that exists now". `min` rather than `max` on the
   * version deliberately: a project whose script was re-run and only partly
   * re-narrated has some takes from the old script, and the honest reading of
   * that mixture is the oldest one — some of this narration is out of date.
   *
   * But only over takes that are IN PLAY (decision 218): a script re-run
   * creates new chapter rows, and takes pointing at replaced chapters are
   * exactly the ones the review screen ignores and assembly never reads. A
   * plain min() over everything let those orphans pin the "read from an
   * older script" banner forever, however completely the owner re-narrated.
   * The unfiltered min stays as the fallback so a project whose voice stage
   * has not been re-run at all still reads honestly as stale.
   */
  voiceTakes: sql<number>`(
    select count(*)::int from voice_takes vt where vt.project_id = projects.id
  )`,
  voiceBuiltFromScriptVersion: sql<number | null>`(
    select coalesce(
      min(vt.built_from_script_version) filter (where vt.chapter_id in (
        select c.id from chapters c where c.script_id = (
          select s.id from scripts s
          where s.project_id = projects.id
          order by s.version desc limit 1
        )
      )),
      min(vt.built_from_script_version)
    ) from voice_takes vt
    where vt.project_id = projects.id
  )`,
  hasActiveRun: sql<boolean>`exists (
    select 1 from runs r
    where r.project_id = projects.id and r.status in ('running', 'awaiting_gate')
  )`,
}

/** The two joins every summary needs, kept together so they cannot drift. */
function summaryFrom(db: Database) {
  return db
    .select(summaryColumns)
    .from(projects)
    .innerJoin(cases, eq(projects.caseId, cases.id))
    .leftJoin(dossiers, eq(dossiers.projectId, projects.id))
}

const storedBrief = StoredSearchBriefSchema.nullable().catch(null)

/** The stored brief jsonb as the app's type; a row that does not parse reads null. */
function toProjectSummary<T extends { searchBrief: unknown }>(
  row: T,
): Omit<T, 'searchBrief'> & { searchBrief: SearchBrief | null } {
  return { ...row, searchBrief: storedBrief.parse(row.searchBrief ?? null) }
}

export async function listProjects(db: Database, channelId: string): Promise<ProjectSummary[]> {
  const rows = await summaryFrom(db)
    .where(eq(projects.channelId, channelId))
    .orderBy(desc(projects.updatedAt))
  return rows.map(toProjectSummary)
}

export async function getProject(db: Database, id: string): Promise<ProjectSummary | undefined> {
  const [row] = await summaryFrom(db).where(eq(projects.id, id))
  return row ? toProjectSummary(row) : undefined
}

/** Projects parked at a gate — the review half of the Needs-you queue. */
export async function listProjectsAwaitingReview(
  db: Database,
  channelId: string,
): Promise<ProjectSummary[]> {
  const rows = await summaryFrom(db)
    .where(and(eq(projects.channelId, channelId), eq(projects.stageStatus, 'awaiting_review')))
    .orderBy(projects.updatedAt)
  return rows.map(toProjectSummary)
}

export async function setProjectStage(
  db: Database,
  id: string,
  next: {
    stage?: ProjectStage
    stageStatus: StageStatus
    inngestRunId?: string | null
    /**
     * Pass `null` to clear a previous stop. Restarting a cancelled project has
     * to, or the row keeps a `cancelledAt` describing a run that is no longer
     * the current one — and every screen that reads it goes on saying the
     * project was stopped while it is plainly running.
     */
    cancelledAt?: Date | null
    /** The Shorts stage's checkpoint; `null` clears it, omitted leaves it. */
    shortsPhase?: ShortsPhase | null
  },
): Promise<void> {
  await db
    .update(projects)
    .set({
      ...(next.stage ? { stage: next.stage } : {}),
      stageStatus: next.stageStatus,
      ...(next.inngestRunId === undefined ? {} : { inngestRunId: next.inngestRunId }),
      ...(next.cancelledAt === undefined ? {} : { cancelledAt: next.cancelledAt }),
      ...(next.shortsPhase === undefined ? {} : { shortsPhase: next.shortsPhase }),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, id))
}

/**
 * Compare-and-set on the Shorts checkpoint: move the project from
 * (`shorts`, `from.shortsPhase`, `from.stageStatus`) to `to` in one UPDATE and
 * report whether this caller won. Two presses racing each other cannot both
 * pass a read-then-write; exactly one of them matches the WHERE.
 */
export async function claimShortsCheckpoint(
  db: Database,
  id: string,
  change: {
    from: { shortsPhase: ShortsPhase; stageStatus: StageStatus }
    to: { shortsPhase: ShortsPhase; stageStatus: StageStatus }
  },
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({
      stageStatus: change.to.stageStatus,
      shortsPhase: change.to.shortsPhase,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(projects.id, id),
        eq(projects.stage, 'shorts'),
        eq(projects.shortsPhase, change.from.shortsPhase),
        eq(projects.stageStatus, change.from.stageStatus),
      ),
    )
    .returning({ id: projects.id })
  return rows.length > 0
}

/**
 * Take a project's Shorts back to the talking points, from the Shorts stage or
 * any later one, in one guarded UPDATE: of two presses one wins. Refused while
 * the stage is working, and at the talking points and scripts screens, which
 * are already choosing a set.
 */
export async function claimShortsReplan(db: Database, id: string): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({
      stage: 'shorts',
      stageStatus: 'running',
      shortsPhase: 'points',
      cancelledAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(projects.id, id),
        inArray(projects.stage, ['shorts', 'publish', 'done']),
        notInArray(projects.stageStatus, ['running', 'queued']),
        or(isNull(projects.shortsPhase), eq(projects.shortsPhase, 'review')),
      ),
    )
    .returning({ id: projects.id })
  return rows.length > 0
}

/**
 * Which visuals checkpoint the project sits at (staged-visuals design,
 * 2026-08-26): `plan` between generation and the fetch, `board` once assets
 * exist, null outside the stage. The visuals-runner is the only writer.
 */
export async function setVisualsPhase(
  db: Database,
  id: string,
  phase: 'plan' | 'board' | null,
): Promise<void> {
  await db
    .update(projects)
    .set({ visualsPhase: phase, updatedAt: new Date() })
    .where(eq(projects.id, id))
}

/**
 * Store, replace or clear the Director's Book (decision 252). Written by the
 * visuals-runner's draft, the plan screen's Save and the replanner's
 * redraft; read back through `getProject().direction`.
 */
export async function setProjectDirection(
  db: Database,
  id: string,
  book: DirectorsBook | null,
): Promise<void> {
  await db
    .update(projects)
    .set({ direction: book as unknown as Record<string, unknown> | null, updatedAt: new Date() })
    .where(eq(projects.id, id))
}

/**
 * Record the speed the project's voice takes are at. `voiceRespedAt` is stamped
 * only when the takes were time-stretched to it without a re-read.
 */
export async function setProjectVoiceSpeed(
  db: Database,
  projectId: string,
  speed: number,
  opts: { resped: boolean },
): Promise<void> {
  await db
    .update(projects)
    .set({
      voiceSpeed: speed,
      ...(opts.resped ? { voiceRespedAt: sql`now()` } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId))
}

/** Forget that the takes were re-speeded, once the owner has seen it. */
export async function clearVoiceResped(db: Database, projectId: string): Promise<void> {
  await db
    .update(projects)
    .set({ voiceRespedAt: null, updatedAt: new Date() })
    .where(eq(projects.id, projectId))
}

/**
 * Stamp or clear the project's plan-level visuals job (decision 286). Written
 * by the action before it sends the event. `updatedAt` moves, so the page's
 * pulse sees the stamp come and go.
 */
export async function setVisualsJob(
  db: Database,
  id: string,
  job: VisualsJob | null,
): Promise<void> {
  await db
    .update(projects)
    .set({ visualsJob: job as unknown as Record<string, unknown> | null, updatedAt: new Date() })
    .where(eq(projects.id, id))
}

/**
 * Clear the plan-level stamp if it still matches: by `jobId` for the job that
 * owns it, or by `op` for the runner, which learns of a fetch through a parked
 * wait and so never sees its job id. Returns whether it cleared anything.
 */
export async function releaseVisualsJob(
  db: Database,
  id: string,
  match: { jobId: string } | { op: VisualsJobOp },
): Promise<boolean> {
  const matches =
    'jobId' in match
      ? sql`${projects.visualsJob}->>'jobId' = ${match.jobId}`
      : sql`${projects.visualsJob}->>'op' = ${match.op}`
  const cleared = await db
    .update(projects)
    .set({ visualsJob: null, updatedAt: new Date() })
    .where(and(eq(projects.id, id), matches))
    .returning({ id: projects.id })
  return cleared.length > 0
}

/**
 * Fixture-only: age a project's `updatedAt` so time-gated states are
 * deterministic in tests. The console treats `running`/`queued` younger than
 * three minutes as a grace window; a fixture meant to demonstrate the
 * *stalled* form of those states must not depend on how long the suite has
 * been running before its test opens the page.
 */
export async function backdateProject(db: Database, id: string, date: Date): Promise<void> {
  await db.update(projects).set({ updatedAt: date }).where(eq(projects.id, id))
}

/**
 * Rename a project: the one writer of `projects.title` after creation
 * (decision 459). True when a row changed, false for an id that names none.
 */
export async function renameProject(db: Database, id: string, title: string): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({ title, updatedAt: new Date() })
    .where(eq(projects.id, id))
    .returning({ id: projects.id })
  return rows.length > 0
}

/**
 * Drop every project except the ones named — the projects counterpart of
 * `deleteCasesExcept`, and needed for the same reason.
 *
 * The E2E suite seeds projects in the states a project passes through, and
 * seeds them against the *fixture* case, which `deleteCasesExcept` deliberately
 * keeps. So nothing removed them and each run left two more behind, until an
 * assertion that a title appears once started matching four rows. State that
 * accumulates across runs is the flake that only shows up on the second run.
 *
 * Everything hanging off a project cascades (dossiers, scripts, runs, shots),
 * so this is a single delete rather than a teardown order to keep in step with
 * the schema.
 */
export async function deleteProjectsExcept(
  db: Database,
  keepIds: readonly string[],
): Promise<number> {
  const deleted = await db
    .delete(projects)
    .where(keepIds.length > 0 ? notInArray(projects.id, [...keepIds]) : undefined)
    .returning({ id: projects.id })

  return deleted.length
}

export interface ProjectDeletionSummary {
  claims: number
  chapters: number
  scripts: number
  runs: number
  /** Every dollar this project has cost, all time — not this month's slice. */
  spendUsd: number
  /** Anything published to YouTube from this project. Blocks deletion. */
  publishedCount: number
}

/**
 * What deleting this project would destroy, counted so the confirm can say it.
 *
 * "This cannot be undone" is a warning nobody can weigh. "18 claims, 6 chapters
 * and $2.34 of research" is one they can.
 */
export async function projectDeletionSummary(
  db: Database,
  id: string,
): Promise<ProjectDeletionSummary> {
  /**
   * Written with literal table names and explicit aliases rather than
   * interpolated column objects.
   *
   * Drizzle emits a bare `"id"` for an interpolated column inside a correlated
   * subquery, so `where ${dossiers.projectId} = ${projects.id}` becomes
   * `where "project_id" = "id"` — which Postgres rejects as ambiguous, and
   * which would silently correlate to the wrong table if it ever resolved.
   */
  const [row] = await db
    .select({
      claims: sql<number>`(
        select count(*)::int from claims c
        join dossiers d on d.id = c.dossier_id
        where d.project_id = projects.id
      )`,
      chapters: sql<number>`(
        select count(*)::int from chapters ch
        join scripts s on s.id = ch.script_id
        where s.project_id = projects.id
      )`,
      scripts: sql<number>`(
        select count(*)::int from scripts s where s.project_id = projects.id
      )`,
      runs: sql<number>`(
        select count(*)::int from runs r where r.project_id = projects.id
      )`,
      spendUsd: sql<number>`(
        select coalesce(sum(coalesce(cl.actual_usd, cl.estimated_usd)), 0)::float8
        from cost_ledger cl where cl.project_id = projects.id
      )`,
      /**
       * Anything of this project's already on YouTube — the master, or any
       * Short cut from it.
       *
       * `publish_records` is polymorphic: `targetType`/`targetId` rather than a
       * foreign key, so nothing in the database stops a delete from stranding a
       * row that points at a live video. Shorts have to be counted through
       * `shorts`, because deleting the project cascades them away and takes
       * their publish records' referents with them.
       */
      publishedCount: sql<number>`(
        select count(*)::int from publish_records pr
        where (pr.target_type = 'master' and pr.target_id = projects.id)
           or (pr.target_type = 'short' and pr.target_id in (
                 select sh.id from shorts sh where sh.project_id = projects.id
              ))
      )`,
    })
    .from(projects)
    .where(eq(projects.id, id))

  return row ?? { claims: 0, chapters: 0, scripts: 0, runs: 0, spendUsd: 0, publishedCount: 0 }
}

/**
 * Delete a project and everything produced under it.
 *
 * Every table that hangs off a project cascades, with one deliberate exception:
 * `cost_ledger.project_id` is `set null`, so the spend survives. The money was
 * really spent, and a Costs screen that quietly got cheaper because a project
 * was tidied away would be a Costs screen nobody could trust. Those rows stay,
 * attributed to no project.
 *
 * The case itself is untouched. It is a library entry describing a story worth
 * telling, and deleting an attempt at it does not retract that.
 */
export async function deleteProject(db: Database, id: string): Promise<boolean> {
  const deleted = await db
    .delete(projects)
    .where(eq(projects.id, id))
    .returning({ id: projects.id })
  return deleted.length > 0
}

export async function markProjectCancelled(db: Database, id: string): Promise<void> {
  await db
    .update(projects)
    .set({ stageStatus: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
    .where(eq(projects.id, id))
}

/** The stage after `stage`, or null at the end of the rail. */
export function nextStage(stage: ProjectStage): ProjectStage | null {
  const index = PIPELINE_STAGES.indexOf(stage)
  if (index < 0 || index === PIPELINE_STAGES.length - 1) return null
  return PIPELINE_STAGES[index + 1] ?? null
}

/**
 * Start a project from a case.
 *
 * The project begins at `dossier`/`queued`, which is the state the pipeline
 * rail renders as "waiting to start" and the state `isMoving()` polls on — so
 * the screen updates itself the moment the runner picks the work up, without
 * the human refreshing.
 *
 * `targetRuntimeMin` is a project-level decision rather than a case-level one:
 * the same case can be a 12-minute telling or a 25-minute one, and the script
 * runner's outline is built against it.
 *
 * The project freezes the channel's current bible version, so editing the
 * bible later never changes a film midway. `bibleId` names a specific version
 * instead, and must belong to the case's channel.
 */
export async function createProjectFromCase(
  db: Database,
  input: {
    caseId: string
    title: string
    targetRuntimeMin?: number
    bibleId?: string
    formatKey?: string
    /**
     * What the frozen verdict is computed with: the channel's pillar labels
     * and research thresholds. Omitted, the labels are the keys and the
     * thresholds are the defaults.
     */
    verdictContext?: { pillarLabels?: Record<string, string>; thresholds?: ResearchThresholds }
  },
): Promise<ProjectRow> {
  if (input.bibleId !== undefined) {
    const [kase] = await db
      .select({ channelId: cases.channelId })
      .from(cases)
      .where(eq(cases.id, input.caseId))
      .limit(1)
    const [version] = await db
      .select({ channelId: channelBibles.channelId })
      .from(channelBibles)
      .where(eq(channelBibles.id, input.bibleId))
      .limit(1)
    if (!kase || !version || kase.channelId !== version.channelId) {
      throw new Error('bible version belongs to another channel')
    }
  }

  // The brief is frozen only while it still describes the case's subject, read
  // under a lock so an edit cannot land between the check and the insert.
  return db.transaction(async (tx) => {
    const [kase] = await tx
      .select({
        subject: cases.subject,
        searchBrief: cases.searchBrief,
        category: cases.category,
      })
      .from(cases)
      .where(eq(cases.id, input.caseId))
      .for('update')
    const brief = storedBrief.parse(kase?.searchBrief ?? null)
    const frozen =
      brief !== null &&
      kase?.subject != null &&
      brief.subject.trim().toLowerCase() === kase.subject.trim().toLowerCase()
        ? brief
        : null
    const thresholds = input.verdictContext?.thresholds ?? DEFAULT_RESEARCH_THRESHOLDS
    const researchVerdict =
      frozen === null
        ? null
        : {
            lines: briefVerdict(
              frozen,
              {
                caseCategory: kase?.category ?? null,
                checkedAngle: frozen.chosenAngle ?? frozen.recommendedAngle,
                pillarLabels: input.verdictContext?.pillarLabels,
              },
              thresholds,
            ),
            thresholds: { ...thresholds },
            frozenAt: new Date().toISOString(),
          }

    const [row] = await tx
      .insert(projects)
      .values({
        // A project always belongs to its case's channel.
        channelId: sql<string>`(select ${cases.channelId} from ${cases} where ${cases.id} = ${input.caseId})`,
        bibleId:
          input.bibleId ??
          sql<string>`(select ${channels.currentBibleId} from ${channels} join ${cases} on ${cases.channelId} = ${channels.id} where ${cases.id} = ${input.caseId})`,
        caseId: input.caseId,
        title: input.title,
        stage: 'dossier',
        stageStatus: 'queued',
        searchBrief: frozen,
        researchVerdict,
        ...(input.formatKey === undefined ? {} : { formatKey: input.formatKey }),
        ...(input.targetRuntimeMin === undefined
          ? {}
          : { targetRuntimeMin: input.targetRuntimeMin }),
      })
      .returning()

    return row!
  })
}

/**
 * Point a project at another version of its own channel's bible, so the owner
 * can bring a film onto a newer bible deliberately. Refuses a version of any
 * other channel.
 */
export async function moveProjectBible(
  db: Database,
  projectId: string,
  bibleId: string,
): Promise<void> {
  const [project] = await db
    .select({ channelId: projects.channelId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
  if (!project) throw new Error(`project ${projectId} not found`)
  const [version] = await db
    .select({ channelId: channelBibles.channelId })
    .from(channelBibles)
    .where(eq(channelBibles.id, bibleId))
    .limit(1)
  if (!version || version.channelId !== project.channelId) {
    throw new Error('bible version belongs to another channel')
  }
  await db
    .update(projects)
    .set({ bibleId, updatedAt: new Date() })
    .where(eq(projects.id, projectId))
}

/**
 * What a project's ledger rows say it cost and which model answered. The
 * back-test reads this before deleting its throwaway project, because the
 * rows outlive the project but lose their link to it.
 */
export async function projectLedgerSummary(
  db: Database,
  projectId: string,
): Promise<{ costUsd: number; models: string[] }> {
  const rows = await db
    .select({
      estimatedUsd: costLedger.estimatedUsd,
      actualUsd: costLedger.actualUsd,
      meta: costLedger.meta,
    })
    .from(costLedger)
    .where(eq(costLedger.projectId, projectId))
  const models = new Set<string>()
  let costUsd = 0
  for (const row of rows) {
    costUsd += Number(row.actualUsd ?? row.estimatedUsd)
    const model = row.meta.model
    if (typeof model === 'string') models.add(model)
  }
  return { costUsd, models: [...models] }
}
