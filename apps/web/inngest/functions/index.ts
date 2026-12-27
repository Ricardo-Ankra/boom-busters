import { analyticsRunner } from './analytics-runner'
import { assemblyRunner } from './assembly-runner'
import { bibleDrafter } from './bible-drafter'
import { bibleResearcher } from './bible-researcher'
import { caseResearcher } from './case-researcher'
import { cancellationMirror } from './cancellation-mirror'
import { cancelReconciler } from './cancel-reconciler'
import { dossierReviser } from './dossier-reviser'
import { dossierRunner } from './dossier-runner'
import { draftRunner } from './draft-runner'
import { failureMirror } from './failure-mirror'
import { keywordMeasurer } from './keyword-measurer'
import { linkCommentRunner } from './link-comment-runner'
import { stillBatchChecker } from './still-batch-checker'
import { motionDerivationCancelled, motionExemplarDeriver } from './motion-exemplar-deriver'
import { motionExemplarRefiner } from './motion-exemplar-refiner'
import { motionReferenceReader } from './motion-reference-reader'
import { searchSpaceAnalyser } from './search-space-analyser'
import { pointScriptRunner } from './point-script-runner'
import { pointShortRunner } from './point-short-runner'
import { pointStudioRunner } from './point-studio-runner'
import { publishRunner } from './publish-runner'
import { renderRunner } from './render-runner'
import { scriptReview, scriptReviewCancelled } from './script-review'
import { scriptRunner } from './script-runner'
import { shortRenderRunner } from './short-render-runner'
import { shortsRunner } from './shorts-runner'
import { talkingPointsRunner } from './talking-points-runner'
import { teaserRebuildRunner } from './teaser-rebuild-runner'
import { teaserShotFetcher } from './teaser-shot-fetcher'
import { publishTextRunner } from './publish-text-runner'
import { thumbnailSetRunner } from './thumbnail-set-runner'
import { slotRefetcher } from './slot-refetcher'
import { slotRebriefer } from './slot-rebriefer'
import { slotRedirector } from './slot-redirector'
import { slotRetyper } from './slot-retyper'
import { stretchReplanner } from './stretch-replanner'
import { visualsReplanner } from './visuals-replanner'
import { visualsRunner } from './visuals-runner'
import { voiceRespeeder } from './voice-respeeder'
import { voiceRetaker } from './voice-retaker'
import { voiceRunner } from './voice-runner'

/**
 * Every Inngest function this app serves. The serve route registers exactly
 * this array, so a function that is not here is not deployed — which is the
 * behaviour you want when a half-written runner is sitting on a branch.
 *
 * M8 completed the set: `analytics-runner` (the only cron) closed spec
 * section 7.2's list of nine.
 *
 * **`demoPipeline` is deliberately not here.** It did its job — spec section
 * 14.2 asked it to prove park/resume/cancel on production infra, and the M2
 * trace in PROGRESS.md is that proof. What it does now is damage: it waits on
 * the same `gate/dossier.approved` and `gate/script.approved` events the real
 * runners do, so any demo run left parked on a real project resumes on that
 * project's next approval and its `finish` step drops the project straight to
 * `done`. Production had exactly that — a stale `demo-runner` parked at the
 * script gate of a project whose real script was written and waiting for
 * review.
 *
 * Unregistering it archives it on the next sync, which is what stops those
 * parked runs resuming at all. The function and its tests stay in the tree, so
 * `pnpm test` still exercises the orchestration spine end to end without
 * anything being able to reach it in production.
 */
export const functions = [
  analyticsRunner,
  bibleDrafter,
  bibleResearcher,
  caseResearcher,
  keywordMeasurer,
  motionDerivationCancelled,
  motionExemplarDeriver,
  motionExemplarRefiner,
  motionReferenceReader,
  searchSpaceAnalyser,
  cancellationMirror,
  failureMirror,
  cancelReconciler,
  dossierRunner,
  dossierReviser,
  scriptRunner,
  scriptReview,
  scriptReviewCancelled,
  voiceRunner,
  voiceRespeeder,
  voiceRetaker,
  visualsRunner,
  slotRefetcher,
  slotRetyper,
  slotRebriefer,
  slotRedirector,
  visualsReplanner,
  stretchReplanner,
  assemblyRunner,
  draftRunner,
  renderRunner,
  shortsRunner,
  talkingPointsRunner,
  pointScriptRunner,
  pointShortRunner,
  pointStudioRunner,
  shortRenderRunner,
  teaserRebuildRunner,
  teaserShotFetcher,
  publishRunner,
  linkCommentRunner,
  stillBatchChecker,
  publishTextRunner,
  thumbnailSetRunner,
]

// `demoPipeline` is deliberately absent here too: its test imports it from
// `./demo-pipeline` directly, and a barrel export made an unregistered
// function look registered.
export {
  analyticsRunner,
  assemblyRunner,
  bibleDrafter,
  bibleResearcher,
  caseResearcher,
  cancellationMirror,
  cancelReconciler,
  draftRunner,
  failureMirror,
  keywordMeasurer,
  linkCommentRunner,
  stillBatchChecker,
  motionDerivationCancelled,
  motionExemplarDeriver,
  motionExemplarRefiner,
  motionReferenceReader,
  searchSpaceAnalyser,
  pointScriptRunner,
  pointShortRunner,
  pointStudioRunner,
  publishRunner,
  publishTextRunner,
  thumbnailSetRunner,
  renderRunner,
  dossierReviser,
  dossierRunner,
  scriptReview,
  scriptReviewCancelled,
  scriptRunner,
  shortRenderRunner,
  shortsRunner,
  talkingPointsRunner,
  teaserRebuildRunner,
  teaserShotFetcher,
  slotRebriefer,
  slotRedirector,
  slotRefetcher,
  slotRetyper,
  stretchReplanner,
  visualsReplanner,
  visualsRunner,
  voiceRunner,
  voiceRespeeder,
  voiceRetaker,
}
