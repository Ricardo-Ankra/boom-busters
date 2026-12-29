import {
  approvedTalkingPointSet,
  currentBible,
  shortsEnabledForProject,
  getActiveChannelCharacter,
  getChannel,
  getDossier,
  listDossierDocumentSummaries,
  getLatestScript,
  chapterMarkingForProject,
  getProject,
  hasLiveRun,
  latestRender,
  listActivity,
  listOpenBudgetGates,
  listProjectNotices,
  projectDeletionSummary,
  projectPulse,
  reviewRunning as scriptReviewRunning,
  listCastMembers,
  listProjectSets,
  restorableCastNames,
  restorableSetNames,
} from '@boom-busters/db'
import type { ProjectStage } from '@boom-busters/db'
import { emptyVoiceModel, voiceReviewModel } from '@/lib/voice-review'
import { emptyVisualsModel, jobsNeedPolling, visualsReviewModel } from '@/lib/visuals-review'
import { emptyPreviewModel, previewModel } from '@/lib/preview-review'
import { emptyShortsModel, shortsModel } from '@/lib/shorts-review'
import { emptyTalkingPointsModel, talkingPointsModel } from '@/lib/talking-points-review'
import { pointScriptsModel } from '@/lib/point-scripts-review'
import { emptyPublishModel, publishModel } from '@/lib/publish-review'
import { materialiseForPreview } from '@/lib/materialise'
import { mockProvidersEnabled } from '@boom-busters/providers'
import {
  countBySeverity,
  DirectorsBookSchema,
  imageLookOf,
  noticesFor,
  parseOccupants,
} from '@boom-busters/schemas'
import { portraitBrief } from '@/lib/cast-portraits'
import { isOutOfStyle, ownPicturesOf } from '@/lib/portrait-style'
import { presignGet, storageConfigured } from '@/lib/storage'
import { notFound } from 'next/navigation'
import { ActivityList } from '@/components/activity-list'
import { BudgetGateCard } from '@/components/budget-gate-card'
import { LiveRefresh } from '@/components/live-refresh'
import { channelForProjectOrNotFound } from '@/lib/channel-context'
import { Notices } from '@/components/notices'
import { CARD_NOTICE_ID } from '@/lib/notices'
import { PipelineRail, SEGMENT_LABELS } from '@/components/pipeline-rail'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { db } from '@/lib/db'
import { caseCategoryLabel } from '@/lib/case-category'
import { approvalBlockedReason, blockingCount } from '@/lib/claim-review'
import {
  RESTARTABLE_STAGES,
  dossierChangesAllowed,
  isGateOpen,
  isMoving,
  projectControl,
} from '@/lib/run-state'
import { downstreamOf, resolveViewedStage, stageViewsForProject } from '@/lib/stage-view'
import { DossierReview } from './dossier-review'
import { PreviewScreen } from './preview-screen'
import type { PreviewRenderProp } from './preview-screen'
import { PublishVideos } from './publish/publish-videos'
import { RECHECK_RUNNING } from '@/lib/script-review-messages'
import { ScriptStudio } from './script-studio'
import { ShortsScreen } from './shorts-screen'
import { TalkingPointsScreen } from './talking-points-screen'
import { PointScriptsScreen } from './point-scripts-screen'
import { VisualBoard } from './visual-board'
import type { SetPhotoGroup } from './visual-board'
import { VoiceReview } from './voice-review'
import { CastCard } from './cast-card'
import { SetCard } from './set-card'
import {
  plateEstimateUsd,
  setSheetEstimateUsd,
  stillsEstimateUsd,
  styleRouteWarningsFor,
} from '@/lib/visual-assets'
import { occupiedViewBrief, presignSetPlateUrls, setPlateBrief } from '@/lib/set-plates'
import { StageBanner } from './stage-banner'
import {
  DeleteProjectButton,
  GateActionBar,
  RestartRunButton,
  StopButton,
  RenameProjectButton,
  UseLatestBibleButton,
} from './project-controls'

export const dynamic = 'force-dynamic'

/**
 * The project view (build spec section 11.3): the pipeline rail, the current
 * stage's screen, and a sticky gate action bar.
 *
 * In M2 the "current stage's screen" is a summary, because the demo pipeline
 * produces nothing to review. M3-M7 replace that middle section with the
 * dossier, Script Studio, voice review, visual board and preview screens; the
 * rail, gate bar and Stop control they hang from are what this milestone
 * proves.
 */
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ stage?: string; studio?: string }>
}) {
  const { id } = await params
  const { stage: requestedStage, studio: openStudio } = await searchParams

  const [project, liveRun] = await Promise.all([getProject(db, id), hasLiveRun(db, id)])
  if (!project) notFound()

  /**
   * Where the project is, and what you are looking at, are two different
   * things now.
   *
   * The rail is navigable (spec section 11.3), so a project on the script stage
   * can have its dossier on screen — which is the point: the research the
   * narration was written from, and the sources any later dispute turns on,
   * have to be reachable from the screen that needs them.
   *
   * Resolved BEFORE the review models are fetched, because it decides which
   * of them are fetched at all (decision 186): each stage's model loads only
   * when that stage is on screen, or is the project's own stage (the gate
   * action bar needs its context and blockers). Fetching all of them on
   * every render — the full dossier with claims, the script, the takes, the
   * board, the timeline JSON — multiplied every refresh by roughly four, on
   * a database whose data transfer is metered (decision 185).
   */
  // Shorts on or off is the channel's CURRENT bible, not the frozen one (ruling 18).
  const shortsOn = await shortsEnabledForProject(db, project.id)
  // The rename control mentions the title card only when the live marking shows it.
  const titleMarking = (await chapterMarkingForProject(db, project.id)) === 'title'
  const views = stageViewsForProject(project, liveRun, !shortsOn)
  const viewing = resolveViewedStage(requestedStage, views, project.stage)
  const viewingCurrent = viewing === project.stage
  const viewed = views.find((view) => view.stage === viewing)
  const wants = (stage: ProjectStage): boolean => viewing === stage || project.stage === stage
  // The Shorts stage's first checkpoint: proposed talking points, nothing built.
  const showsTalkingPoints =
    viewing === 'shorts' && project.stage === 'shorts' && project.shortsPhase === 'points'
  // Its second: the scripts are written, or being written, and no voice is bought.
  const showsScripts =
    viewing === 'shorts' && project.stage === 'shorts' && project.shortsPhase === 'scripts'

  // The project's channel: its settings and the estimates priced against them.
  const channel = await channelForProjectOrNotFound(project.id)

  // A project is frozen to the bible version it started on (the channel above
  // carries that one). The button to move on shows only when a newer version
  // exists; the action itself refuses one that is incomplete.
  const [latestBible, ownChannel] = await Promise.all([
    currentBible(db, channel.channelId),
    getChannel(db, channel.channelId),
  ])
  const newerBible = latestBible.version > channel.bibleVersion

  // The cast (decision 253) and the sets are on screen only while the Visuals
  // stage is (decision 563): the pictures are the only work that uses them,
  // and on every other stage the two cards pushed that stage's own screen
  // down. Nothing else reads them, so they load only then.
  const showCast = viewing === 'visuals'
  const cast = showCast ? await listCastMembers(db, project.id) : []
  const castPhotoUrls: Record<string, string> = {}
  if (showCast && storageConfigured()) {
    for (const member of cast) {
      for (const photo of member.photos) {
        castPhotoUrls[photo.contentHash] = await presignGet(photo.r2Key)
      }
    }
  }

  // Sets (decision 264) are the cast's twin for rooms, shown beside it.
  const sets = showCast ? await listProjectSets(db, project.id) : []
  // Who and which rooms the producer removed that the book still names: what
  // each card's "Restore from the book" brings back (decision 291).
  const book = DirectorsBookSchema.safeParse(project.direction)
  const castMode = channel.bible.castMode
  const [restorableCast, restorableSets] =
    showCast && book.success
      ? await Promise.all([
          restorableCastNames(
            db,
            project.id,
            castMode === 'invented' ? book.data.characters : book.data.principals,
          ),
          restorableSetNames(db, project.id, book.data.locations),
        ])
      : [[], []]
  const plateEstimate = showCast ? await plateEstimateUsd(channel.channelId) : 0
  // Generated portraits drawn under an older style than the film's frozen look, judged
  // against the film's own bible. A copy of the channel character's own picture is never one.
  const outOfStyleHashes: string[] = []
  let redrawPortraitPriceUsd = 0
  let paintPortraitPriceUsd = 0
  if (showCast && castMode === 'invented') {
    const look = imageLookOf(channel.bible)
    const character = await getActiveChannelCharacter(db, channel.channelId)
    for (const member of cast) {
      const own = ownPicturesOf(member, character)
      for (const photo of member.photos) {
        if (isOutOfStyle(photo, look, own)) outOfStyleHashes.push(photo.contentHash)
      }
    }
    // A real person with no portrait has a button that paints one (decision 589).
    const unpainted = cast.find((entry) => entry.kind === 'real' && entry.photos.length === 0)
    if (unpainted) {
      paintPortraitPriceUsd = await stillsEstimateUsd(
        [portraitBrief(unpainted, 'front')],
        project.id,
        undefined,
        'portrait',
      )
    }
    const sample = cast.find((entry) => entry.photos.length > 0)
    if (outOfStyleHashes.length > 0 && sample) {
      // One portrait on the portrait route, the price every portrait button is bought at.
      redrawPortraitPriceUsd = await stillsEstimateUsd(
        [portraitBrief(sample, 'front-from-reference')],
        project.id,
        undefined,
        'portrait',
      )
    }
  }
  // From the film's frozen bible (`channel.bible`), the look its pictures are drawn in.
  const styleWarnings = await styleRouteWarningsFor(channel.channelId, channel.bible)
  const sheetEstimate = showCast ? await setSheetEstimateUsd(channel.channelId) : 0
  // Another view carries the set's plates, so it is priced as the still it
  // is, on whichever route a still of that set would take (decision 273),
  // and at a plate's count of images (decision 324).
  const viewEstimates: Record<string, number> = {}
  // The occupied view is a still conditioned on the north plate that buys a
  // plate's count of images (decision 549), so it is priced on the route that
  // brief takes, not on the plain plate route.
  const occupiedEstimates: Record<string, number> = {}
  for (const set of sets) {
    if (set.plates.length > 0) {
      viewEstimates[set.id] = await stillsEstimateUsd(
        [setPlateBrief(set, 'south', imageLookOf(channel.bible))],
        project.id,
        undefined,
        'plate',
      )
    }
    if (set.plates.length > 0 && parseOccupants(set.occupants).length > 0) {
      occupiedEstimates[set.id] = await stillsEstimateUsd(
        [occupiedViewBrief(set, imageLookOf(channel.bible))],
        project.id,
        undefined,
        'occupied',
      )
    }
  }
  const occupantSets = sets.filter((set) => parseOccupants(set.occupants).length > 0)
  const setPlateUrls: Record<string, string> = {}
  if (showCast && storageConfigured()) {
    Object.assign(setPlateUrls, await presignSetPlateUrls(sets, presignGet))
  }
  // The same photos, offered to a slot in "Use an existing shot" (decision 278).
  const setPhotos: SetPhotoGroup[] = sets
    .filter((set) => set.plates.length > 0)
    .map((set) => ({
      id: set.id,
      name: set.name,
      plates: set.plates.map((plate) => ({
        contentHash: plate.contentHash,
        view: plate.view,
        origin: plate.origin,
        ...(setPlateUrls[plate.contentHash] ? { url: setPlateUrls[plate.contentHash]! } : {}),
      })),
    }))

  const [
    activity,
    budgetGates,
    dossier,
    dossierDocuments,
    script,
    deletionSummary,
    voice,
    visuals,
    settings,
    preview,
    shortCards,
    pulse,
    publish,
    masterRender,
    notices,
    talkingPoints,
    pointScripts,
    scriptRunnerAtGate,
  ] = await Promise.all([
    listActivity(db, { projectId: id, limit: 50 }),
    listOpenBudgetGates(db, channel.channelId),
    wants('dossier') ? getDossier(db, id) : Promise.resolve(undefined),
    wants('dossier') ? listDossierDocumentSummaries(db, id) : Promise.resolve([]),
    wants('script') ? getLatestScript(db, id) : Promise.resolve(undefined),
    projectDeletionSummary(db, id),
    wants('voice') ? voiceReviewModel(db, id) : Promise.resolve(emptyVoiceModel()),
    wants('visuals')
      ? visualsReviewModel(db, id, { phase: project.visualsPhase, liveRun })
      : Promise.resolve(emptyVisualsModel()),
    Promise.resolve(channel.settings),
    // The preview model also loads while the project SITS at assembly but
    // another stage is on screen: the header's Stop needs to know whether a
    // master render is in flight, whatever you happen to be looking at.
    wants('assembly') ? previewModel(db, id) : Promise.resolve(emptyPreviewModel()),
    // Like the preview: loads while the project SITS at shorts even when
    // another stage is on screen — the header control must know whether the
    // stage has cards to curate or is stranded over nothing (decision 223).
    wants('shorts')
      ? shortsModel(db, id, {
          presign: storageConfigured() ? (key) => presignGet(key) : null,
          // Only the open point studio is built in full (the cards stay light).
          studioShortId: openStudio ?? null,
        })
      : Promise.resolve(emptyShortsModel()),
    projectPulse(db, id),
    viewing === 'publish'
      ? publishModel(db, id, {
          presign: storageConfigured() ? (key) => presignGet(key) : null,
        })
      : Promise.resolve(emptyPublishModel()),
    // Consulted only when the project sits at (or shows) shorts; fetched here
    // rather than after the batch so it costs no extra round trip of latency
    // (decision 237). One keyed row either way.
    project.stage === 'shorts' || viewing === 'shorts'
      ? latestRender(db, id)
      : Promise.resolve(undefined),
    listProjectNotices(db, project.id),
    // The talking points screen takes the Shorts stage while it is parked at
    // phase `points` (design 3.5); no other view needs the set.
    showsTalkingPoints ? talkingPointsModel(db, id) : Promise.resolve(emptyTalkingPointsModel()),
    showsScripts
      ? pointScriptsModel(db, id)
      : Promise.resolve({ cards: [], estimateUsd: 0, busy: false }),
    // Recheck and fix (spec 3.4) is offered only while the script stage's own
    // run is parked at its gate; the run mirror is the truth, not the status.
    wants('script')
      ? hasLiveRun(db, id, { functionName: 'script-runner' })
      : Promise.resolve(false),
  ])
  // A recheck holds the script: the studio locks and Approve says why.
  const recheckRunning = script !== undefined && scriptReviewRunning(script.script)
  const budgetGate = budgetGates.find((gate) => gate.projectId === id)
  // The Shorts screen names a point that never got a card beside its notice.
  const pointNotices = notices.filter((notice) => notice.subject === 'short')
  const pointTitles: Record<string, string> =
    viewing === 'shorts' && pointNotices.length > 0
      ? Object.fromEntries(
          ((await approvedTalkingPointSet(db, id))?.points ?? []).map((point) => [
            point.id,
            point.title,
          ]),
        )
      : {}

  // Whether a run exists is the run mirror's answer, not `stageStatus`'s. A
  // project can read `awaiting_review` with nothing waiting on it — the seeded
  // fixture does — and offering Approve there would send an event no run is
  // listening for, then claim the run had moved on.
  const atGate = isGateOpen(project, liveRun)
  const moving = isMoving(project, liveRun)
  // One answer to "what does the header offer, and why", so the two can never
  // disagree — a button whose caption contradicts the card beside it is how a
  // no-op demo run came to look like the way to start a project.
  // Presence flags come from the summary row, not from whether the full
  // models were fetched — after decision 186 those load per-view, and "not
  // loaded" must never read as "does not exist". The two shorts flags are
  // consulted only when the project SITS at shorts, and `wants('shorts')`
  // loaded the model exactly then; the master render is one keyed row.
  const control = projectControl(project, liveRun, {
    hasDossier: project.dossierVersion !== null,
    hasScript: project.hasScript,
    hasMaster: masterRender?.status === 'done',
    hasShorts: shortCards.shorts.length > 0,
    hasLiveShorts: shortCards.shorts.some((short) => !short.stale),
    shortsPhase: project.shortsPhase,
  })

  // Driven by the stage on screen rather than the stage the project is on, so
  // the dossier stays readable from anywhere. It is not only a gate screen:
  // after approval it is the reference the script was written from.
  const showDossier = dossier !== undefined && viewing === 'dossier'
  // Off the dossier stage only: at the open gate the gate bar already carries
  // the note box beside Approve.
  const offerDossierChanges =
    showDossier &&
    !viewingCurrent &&
    !budgetGate &&
    dossierChangesAllowed(project, project.dossierVersion !== null)
  const showScript = script !== undefined && viewing === 'script'
  const showVoice = viewing === 'voice' && voice.expectedParagraphs > 0
  const showVisuals = viewing === 'visuals' && visuals.coverage.slots > 0
  const showPreview = viewing === 'assembly' && preview.timeline !== null
  // A project whose every point was skipped has no cards but still says why.
  const showShorts =
    viewing === 'shorts' &&
    (shortCards.shorts.length > 0 ||
      notices.some((notice) => notice.subject === 'short' || notice.subject === 'points'))
  const showPublish = viewing === 'publish' && publish.items.length > 0

  /**
   * The preview copy is materialised server-side with short-lived URLs
   * (spec section 8.2) — mock narration resolves to the app's own audio
   * route, real keys presign when R2 exists, and anything unresolvable is
   * dropped and counted rather than crashing the player.
   */
  const previewMaterialised = showPreview
    ? await materialiseForPreview(preview.timeline!, {
        origin: (process.env['AUTH_URL'] ?? 'http://localhost:3000').replace(/\/$/, ''),
        presign: storageConfigured() ? (key) => presignGet(key) : null,
      })
    : null

  const toRenderProp = (row: NonNullable<typeof preview.render>): PreviewRenderProp => ({
    id: row.id,
    status: row.status,
    progressPct: row.progressPct,
    costUsd: row.costUsd,
    qcReport: (row.qcReport ?? null) as PreviewRenderProp['qcReport'],
    error: (row.error ?? null) as PreviewRenderProp['error'],
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    parts: row.parts?.map((part) => ({ index: part.index, startMs: part.startMs })) ?? null,
  })
  const previewRender: PreviewRenderProp | null = preview.render
    ? toRenderProp(preview.render)
    : null
  const previewDraft = preview.draft
    ? { ...toRenderProp(preview.draft), timelineVersion: preview.draft.timelineVersion }
    : null

  // The badge in the Studio header. A downgrade is recorded on the run, so a
  // chapter written by the fallback model can be labelled as such rather than
  // passing as the model you configured.
  const usedFallbackModel = activity.some((entry) => entry.kind === 'model.fallback')
  const blockedReason = dossier ? approvalBlockedReason(dossier.claims) : undefined

  /**
   * Re-running a stage you have navigated *back* to.
   *
   * Only for stages that are not the current one — for the current stage
   * `projectControl` already decides, and offering two restart buttons that
   * disagree about whether a re-run is possible would be worse than offering
   * none. A live run rules it out either way: two runs would race over the same
   * stage columns.
   */
  const canRerun =
    !viewingCurrent &&
    !liveRun &&
    RESTARTABLE_STAGES.includes(viewing) &&
    viewed?.availability !== 'upcoming' &&
    // The script is written from the dossier's claims; without one the run
    // would die on its first step. Summary flags, not model presence — the
    // models are per-view now (decision 186).
    (viewing !== 'script' || project.dossierVersion !== null) &&
    // And the narration is read from the script, for the same reason —
    // as is the visual board.
    ((viewing !== 'voice' && viewing !== 'visuals') || project.hasScript) &&
    // Shorts are cut from the rendered master (decision 223).
    (viewing !== 'shorts' || masterRender?.status === 'done')

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold">{project.title}</h1>
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            {caseCategoryLabel(channel.bible, project.caseCategory)} · {project.caseTitle} ·{' '}
            {project.targetRuntimeMin} min target · Bible version {channel.bibleVersion}
          </p>
          <div className="mt-2">
            <RenameProjectButton
              projectId={project.id}
              title={project.title}
              disabled={ownChannel.archivedAt !== null}
              showTitleCardHint={titleMarking}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Also while a board job is in flight (decision 286): one sent from a
              plan screen with no run parked has no live run to poll on, before
              Inngest starts it or after it lands. */}
          <LiveRefresh
            active={moving || jobsNeedPolling(visuals) || talkingPoints.busy}
            pulseUrl={`/api/pulse?project=${project.id}`}
            initialPulse={pulse}
          />
          {newerBible ? (
            <UseLatestBibleButton
              projectId={project.id}
              disabled={ownChannel.archivedAt !== null}
            />
          ) : null}
          {control.kind === 'stop' ? (
            <StopButton
              projectId={project.id}
              renderInFlight={
                preview.render !== undefined &&
                ['queued', 'invoking', 'rendering', 'qc'].includes(preview.render.status)
              }
              {...(preview.render?.parts && preview.render.parts.length > 0
                ? { partEstimateUsd: Number(preview.render.costUsd) / preview.render.parts.length }
                : {})}
            />
          ) : null}
          {/* Beside Generate voice: the approved script can still be
              re-drafted before any voice is bought (decision 567). */}
          {control.kind === 'restart' && control.rerunLabel && viewingCurrent ? (
            <RestartRunButton
              projectId={project.id}
              stage={project.stage}
              label={control.rerunLabel}
              downstream={downstreamOf(project.stage, views)}
            />
          ) : null}
          {control.kind === 'restart' && control.stage === 'voice' && viewingCurrent ? (
            /* An approved script waits for this press (decision 558). */
            <RestartRunButton
              projectId={project.id}
              stage="voice"
              label={control.label}
              confirmLabel="Generate voice"
              consequence={
                'Narrates the approved script paragraph by paragraph with the channel voice. ' +
                'Paragraphs already narrated with the same words and voice are reused, not ' +
                'bought again.'
              }
            />
          ) : control.kind === 'restart' && viewingCurrent ? (
            <RestartRunButton
              projectId={project.id}
              stage={project.stage}
              label={control.label}
              downstream={downstreamOf(project.stage, views)}
            />
          ) : null}
          {/* Blocked on a missing upstream artefact: the button for THAT
              stage, right where the message says to run it. Without this the
              only control on the screen was Delete (decision 243). */}
          {control.kind === 'blocked' && control.prerequisite && viewingCurrent ? (
            <RestartRunButton
              projectId={project.id}
              stage={control.prerequisite}
              label={`Run the ${SEGMENT_LABELS[control.prerequisite].toLowerCase()} stage`}
              downstream={downstreamOf(control.prerequisite, views)}
            />
          ) : null}
        </div>
      </header>

      {/* Why there is no button, when there is no button. An empty header on a
          project that is plainly not finished reads as a broken screen. */}
      {control.kind !== 'stop' && viewingCurrent ? (
        <p
          className={
            control.kind === 'working'
              ? 'text-[13px] text-[var(--color-text-secondary)]'
              : 'text-[13px] text-[var(--color-warning)]'
          }
          role={control.kind === 'working' ? 'status' : undefined}
        >
          {control.message}
        </p>
      ) : null}

      {/* The run you are NOT looking at (decision 241). Viewing an earlier
          stage while the pipeline works, the only hint used to be the pulse
          dot in the header; these words name what is actually moving. */}
      {moving && !viewingCurrent ? (
        <p className="text-[13px] text-[var(--color-text-secondary)]" role="status">
          The {project.stage} stage is running in the background. The header updates as it moves,
          and this screen stays fully usable.
        </p>
      ) : null}

      {/* Directly under the header, beside where Stop and the re-run controls
          live — not stuck along the bottom edge. On the Script Studio the
          sticky version permanently covered the last lines of the chapter you
          were reading, on the one screen whose whole job is reading. */}
      {/* The visuals PLAN checkpoint has its own primary button inside the
          board ("Fetch visuals · est $"); the generic Approve here would
          send gate/visuals.approved at a runner parked on plan.approved —
          two buttons, two meanings, one of them lost. */}
      {atGate &&
      !budgetGate &&
      viewingCurrent &&
      project.stage !== 'assembly' &&
      !(project.stage === 'visuals' && project.visualsPhase === 'plan') ? (
        <GateActionBar
          /* One bar per gate. The bar keeps a little state about the approval
             it just handed over, and without a key that state would follow the
             component from the dossier gate to the script gate. */
          key={project.stage}
          projectId={project.id}
          stage={project.stage}
          context={
            project.stage === 'script' && script
              ? scriptGateContext(script.chapters)
              : project.stage === 'voice'
                ? `${voice.coverage.paragraphs} of ${voice.expectedParagraphs} ` +
                  `paragraphs narrated · ` +
                  `${voice.coverage.flagged} flagged. Approving sends this to the visuals stage.`
                : project.stage === 'visuals'
                  ? `${visuals.coverage.slots} slots · ${visuals.coverage.resolved} resolved · ` +
                    `${visuals.coverage.placeholder} placeholder${visuals.coverage.placeholder === 1 ? '' : 's'}. ` +
                    'Approving locks the board and assembles the timeline.'
                  : gateContext(project.stage, dossier)
          }
          {...(project.stage === 'dossier' && blockedReason ? { blockedReason } : {})}
          {...(project.stage === 'voice' && voice.blockedReason
            ? { blockedReason: voice.blockedReason }
            : {})}
          {...(project.stage === 'visuals' && visuals.blockedReason
            ? { blockedReason: visuals.blockedReason }
            : {})}
          {...(project.stage === 'script' && recheckRunning
            ? { blockedReason: RECHECK_RUNNING }
            : {})}
          {...(project.stage === 'visuals' ? { placeholders: visuals.placeholders } : {})}
        />
      ) : null}

      {/* The dossier after approval (design decision 7): read from a later
          stage, it still takes a change request. The same bar, with the note
          box and no Approve, because no dossier gate is open to approve. */}
      {offerDossierChanges ? (
        <GateActionBar
          key="dossier-changes"
          projectId={project.id}
          stage="dossier"
          changesOnly
          context={
            'This dossier is approved. Asking for changes researches it again with your note ' +
            'and brings it back here for review. The work after it is kept, marked as built ' +
            'from an older dossier, and approving it again writes a fresh script.'
          }
        />
      ) : null}

      <PipelineRail views={views} projectId={project.id} viewing={viewing} />

      <Notices
        notices={[
          ...noticesFor(notices, 'project'),
          ...noticesFor(notices, 'project', CARD_NOTICE_ID),
        ]}
      />

      <StageBanner
        projectId={project.id}
        projectStage={project.stage}
        viewed={viewed}
        viewingCurrent={viewingCurrent}
        canRerun={canRerun}
        downstream={downstreamOf(viewing, views)}
      />

      {budgetGate ? <BudgetGateCard gate={budgetGate} /> : null}

      {showCast ? (
        <CastCard
          projectId={project.id}
          members={cast}
          photoUrls={castPhotoUrls}
          restorable={restorableCast}
          notices={notices}
          castMode={castMode}
          outOfStyleHashes={outOfStyleHashes}
          redrawPortraitPriceUsd={redrawPortraitPriceUsd}
          paintPortraitPriceUsd={paintPortraitPriceUsd}
        />
      ) : null}

      {showCast ? (
        <SetCard
          projectId={project.id}
          sets={sets}
          plateUrls={setPlateUrls}
          plateEstimateUsd={plateEstimate}
          viewEstimatesUsd={viewEstimates}
          occupiedEstimatesUsd={occupiedEstimates}
          sheetEstimateUsd={sheetEstimate}
          restorable={restorableSets}
        />
      ) : null}

      {showPreview && previewMaterialised ? (
        <PreviewScreen
          projectId={project.id}
          timeline={previewMaterialised.timeline}
          dropped={previewMaterialised.dropped}
          chapters={preview.stats.chapters}
          version={preview.version}
          slotCount={preview.stats.slotCount}
          beds={preview.beds}
          currentBedKey={preview.currentBedKey}
          estimatedCostUsd={preview.estimatedCostUsd}
          estimatedDraftCostUsd={preview.estimatedDraftCostUsd}
          checks={preview.checks}
          live={!mockProvidersEnabled()}
          atGate={atGate && project.stage === 'assembly'}
          render={previewRender}
          draft={previewDraft}
        />
      ) : showPublish ? (
        <PublishVideos
          projectId={project.id}
          model={publish}
          pulse={pulse}
          live={!mockProvidersEnabled()}
          canFinish={project.stage === 'publish' && !liveRun}
        />
      ) : showsTalkingPoints ? (
        <TalkingPointsScreen
          projectId={project.id}
          model={talkingPoints}
          notices={noticesFor(notices, 'points')}
        />
      ) : showsScripts ? (
        <PointScriptsScreen
          projectId={project.id}
          model={pointScripts}
          live={!mockProvidersEnabled()}
          notices={notices.filter(
            (notice) => notice.subject === 'short' || notice.subject === 'points',
          )}
        />
      ) : showShorts ? (
        <ShortsScreen
          projectId={project.id}
          shorts={shortCards.shorts}
          live={!mockProvidersEnabled()}
          // Nothing is built while the scripts are being read, so there is no handover.
          canAdvance={project.stage === 'shorts' && project.shortsPhase !== 'scripts' && !liveRun}
          teaserNotices={noticesFor(notices, 'teaser')}
          openStudioId={openStudio ?? null}
          pointNotices={pointNotices}
          pointSetNotices={noticesFor(notices, 'points')}
          pointTitles={pointTitles}
          replanBlocked={shortCards.replanBlocked}
        />
      ) : showVisuals ? (
        <VisualBoard
          projectId={project.id}
          channelId={channel.channelId}
          model={visuals}
          setPhotos={setPhotos}
          occupantSets={occupantSets.map((set) => set.name)}
          // For a post card's "one of the cast?" question (decision 284): names
          // only, the cast already loaded above. The posts, their pictures and
          // the linked cast photos are read and presigned by the visuals model.
          castMembers={cast.map((member) => ({ id: member.id, name: member.name }))}
          // Every card on the board picks its own notices (decision 293).
          notices={notices}
          castMode={castMode}
          styleWarnings={styleWarnings}
          colors={{
            accent: settings.brandKit.colors.accent,
            surface: settings.brandKit.colors.surface,
            textPrimary: settings.brandKit.colors.textPrimary,
            textSecondary: settings.brandKit.colors.textSecondary,
            chartSeries: settings.brandKit.colors.chartSeries,
            collapse: settings.brandKit.colors.semantic.collapse,
          }}
          brand={settings.brandKit}
        />
      ) : showVoice ? (
        <VoiceReview projectId={project.id} model={voice} />
      ) : showScript ? (
        <ScriptStudio
          channelId={channel.channelId}
          projectId={project.id}
          chapters={script.chapters}
          targetRuntimeMin={project.targetRuntimeMin}
          scriptId={script.script.id}
          shorts={script.script.shortsCandidates}
          usedFallbackModel={usedFallbackModel}
          notices={noticesFor(notices, 'script')}
          fixedLines={{
            introLine: channel.format.introLine,
            outroLine: channel.format.outroLine,
          }}
          shortsOff={!shortsOn}
          // `channel` is the bible version the project froze, so these are the
          // rules the runner's reviewer hedged by; no completeness guard is
          // needed to read one string.
          hedgingRules={channel.bible.hedgingRules}
          scriptStatus={script.script.status}
          runnerAtGate={scriptRunnerAtGate}
          reviewRunning={recheckRunning}
        />
      ) : showDossier ? (
        <DossierReview
          projectId={project.id}
          contentMd={dossier.contentMd}
          claims={dossier.claims}
          researchProfile={channel.bible.researchProfile}
          supports={dossier.supports}
          research={dossier.research}
          downstream={downstreamOf('dossier', views)}
          liveRun={liveRun}
          documents={dossierDocuments.map((document) => ({
            id: document.id,
            url: document.url,
            title: document.title,
            kind: document.kind,
            rank: document.rank,
            failure: document.failure,
          }))}
          notices={noticesFor(notices, 'dossier')}
        />
      ) : (
        <Card className={control.kind === 'blocked' ? 'border-[var(--color-warning)]' : undefined}>
          <CardHeader>
            <CardTitle className="capitalize">{viewing}</CardTitle>
            {/* Deliberately not repeating `control.message`, which is already
                on screen above: the same sentence twice reads as two problems. */}
            <CardDescription>
              {viewingCurrent ? stageSummary(project.stageStatus, project.stage) : ''}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-[13px] text-[var(--color-text-muted)]">
              {viewing === 'dossier'
                ? 'No dossier has been researched yet.'
                : viewing === 'voice'
                  ? 'Nothing has been narrated yet. Narration is read from the approved script.'
                  : viewing === 'visuals'
                    ? 'No shot list has been planned yet. The board is planned from the approved narration.'
                    : viewing === 'assembly'
                      ? 'No timeline has been compiled yet. Assembly cuts the approved takes and board into one.'
                      : viewing === 'shorts'
                        ? 'No Shorts yet. They are cut from the rendered master, from the segments marked on the script.'
                        : viewing === 'publish'
                          ? 'Nothing to schedule yet. Publishing opens once there is a rendered master.'
                          : 'The review screen for this stage arrives with its runner.'}
            </p>
          </CardContent>
        </Card>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-[15px] font-semibold">Activity</h2>
        <ActivityList entries={activity} emptyMessage="Nothing has happened on this project yet." />
      </section>

      {/* Last on the page and a long way from Approve. A destructive control
          that sits near the one you press every day is a control you will
          eventually press by accident. */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold">Delete this project</h2>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            {liveRun
              ? 'Not while a run is in flight — stop it first.'
              : 'Removes the project and everything produced under it. The case is kept.'}
          </p>
        </div>
        {liveRun ? null : <DeleteProjectButton projectId={project.id} summary={deletionSummary} />}
      </section>
    </div>
  )
}

function scriptGateContext(chapters: Parameters<typeof countBySeverity>[0]): string {
  const { blocking, advisory } = countBySeverity(chapters)
  return (
    `${chapters.length} chapters · ${blocking + advisory} self-check warnings ` +
    `(${blocking} blocking, ${advisory} advisory). Approving sends this to the voice stage.`
  )
}

function gateContext(
  stage: string,
  dossier: { claims: { confidence: string; quarantined: boolean }[] } | undefined,
): string {
  if (stage === 'dossier' && dossier) {
    const blocking = blockingCount(dossier.claims)
    const quarantined = dossier.claims.filter((claim) => claim.quarantined).length
    return (
      `${dossier.claims.length} claims · ${blocking} unsourced · ${quarantined} quarantined. ` +
      'Approving sends this to the script stage.'
    )
  }
  return `${stage} gate`
}

function stageSummary(status: string, stage: string): string {
  switch (status) {
    case 'queued':
      return 'Queued. The pipeline picks it up within a few seconds.'
    case 'running':
      return `Running the ${stage} stage.`
    case 'awaiting_review':
      return 'Waiting for you. Approve or request changes below.'
    case 'approved':
      return 'Approved. Nothing is running.'
    case 'failed':
      return 'This stage failed.'
    case 'cancelled':
      return 'Stopped.'
    default:
      return ''
  }
}
