import {
  AnalyticsRefreshRequestedSchema,
  PublishLinkCommentRequestedSchema,
  BibleDraftRequestedSchema,
  BibleResearchRequestedSchema,
  BudgetApprovedSchema,
  CaseResearchRequestedSchema,
  MediaJobCompletedSchema,
  MotionExemplarRefineSchema,
  MotionExemplarsDeriveSchema,
  MotionExemplarsDeriveStopSchema,
  MotionReferenceIngestedSchema,
  DemoRequestedSchema,
  EVENT_NAMES,
  KeywordsMeasureSchema,
  ProjectCancelledSchema,
  ProjectCreatedSchema,
  ProjectMasterReadySchema,
  PublishRequestedSchema,
  PublishTextRequestedSchema,
  RenderDraftRequestedSchema,
  RenderSettledSchema,
  ScriptReviewRequestedSchema,
  SearchSpaceAnalyseSchema,
  ShortsRenderRequestedSchema,
  ShortsPointBuildRequestedSchema,
  ShortsPointScriptRequestedSchema,
  ShortsPointsRequestedSchema,
  ShortsPointStudioRequestedSchema,
  TeaserRebuildRequestedSchema,
  TeaserShotsRequestedSchema,
  ThumbnailSetRequestedSchema,
  StillBatchSettledSchema,
  VisualsFetchResumedSchema,
  VisualsPlanApprovedSchema,
  VisualsRebriefRequestedSchema,
  VisualsRedirectRequestedSchema,
  VisualsRefetchRequestedSchema,
  VisualsReplanRequestedSchema,
  VisualsRetypeRequestedSchema,
  VisualsStretchRequestedSchema,
  VoiceGenerateRequestedSchema,
  VoiceRespeedRequestedSchema,
  VoiceRetakeRequestedSchema,
  EVENT_SCHEMAS,
} from '@boom-busters/schemas'
import { eventType } from 'inngest'

/**
 * The event registry from `@boom-busters/schemas`, bound to Inngest.
 *
 * Inngest 4 dropped `EventSchemas` in favour of `eventType(name, {schema})`,
 * which takes a Standard Schema — Zod 4 is one natively. The names are spelled
 * out here rather than generated from `EVENT_SCHEMAS`, because a mapped object
 * loses the string literal types and with them every bit of type safety on
 * `inngest.send()` and on triggers. A test asserts the two stay in step.
 *
 * `packages/schemas` deliberately does not import `inngest`: the schemas are a
 * contract that server actions, tests and (later) the render broker all read,
 * none of which should have to depend on the orchestrator.
 */
export const events = {
  projectCreated: eventType('project/created', { schema: ProjectCreatedSchema }),
  projectCancelled: eventType('project/cancelled', { schema: ProjectCancelledSchema }),
  projectMasterReady: eventType('project/master.ready', { schema: ProjectMasterReadySchema }),

  dossierApproved: eventType('gate/dossier.approved', {
    schema: EVENT_SCHEMAS['gate/dossier.approved'],
  }),
  dossierChangesRequested: eventType('gate/dossier.changes_requested', {
    schema: EVENT_SCHEMAS['gate/dossier.changes_requested'],
  }),
  scriptApproved: eventType('gate/script.approved', {
    schema: EVENT_SCHEMAS['gate/script.approved'],
  }),
  scriptChangesRequested: eventType('gate/script.changes_requested', {
    schema: EVENT_SCHEMAS['gate/script.changes_requested'],
  }),
  voiceApproved: eventType('gate/voice.approved', {
    schema: EVENT_SCHEMAS['gate/voice.approved'],
  }),
  voiceChangesRequested: eventType('gate/voice.changes_requested', {
    schema: EVENT_SCHEMAS['gate/voice.changes_requested'],
  }),
  visualsApproved: eventType('gate/visuals.approved', {
    schema: EVENT_SCHEMAS['gate/visuals.approved'],
  }),
  visualsChangesRequested: eventType('gate/visuals.changes_requested', {
    schema: EVENT_SCHEMAS['gate/visuals.changes_requested'],
  }),
  previewApproved: eventType('gate/preview.approved', {
    schema: EVENT_SCHEMAS['gate/preview.approved'],
  }),
  previewChangesRequested: eventType('gate/preview.changes_requested', {
    schema: EVENT_SCHEMAS['gate/preview.changes_requested'],
  }),

  budgetApproved: eventType('budget/approved', { schema: BudgetApprovedSchema }),

  scriptReviewRequested: eventType('script/review.requested', {
    schema: ScriptReviewRequestedSchema,
  }),

  voiceGenerateRequested: eventType('voice/generate.requested', {
    schema: VoiceGenerateRequestedSchema,
  }),
  voiceRetakeRequested: eventType('voice/retake.requested', {
    schema: VoiceRetakeRequestedSchema,
  }),
  voiceRespeedRequested: eventType('voice/respeed.requested', {
    schema: VoiceRespeedRequestedSchema,
  }),
  visualsRefetchRequested: eventType('visuals/refetch.requested', {
    schema: VisualsRefetchRequestedSchema,
  }),
  visualsPlanApproved: eventType('visuals/plan.approved', {
    schema: VisualsPlanApprovedSchema,
  }),
  visualsFetchResumed: eventType('visuals/fetch.resume', {
    schema: VisualsFetchResumedSchema,
  }),
  stillBatchSettled: eventType('visuals/still-batch.settled', {
    schema: StillBatchSettledSchema,
  }),
  visualsRetypeRequested: eventType('visuals/retype.requested', {
    schema: VisualsRetypeRequestedSchema,
  }),
  visualsReplanRequested: eventType('visuals/replan.requested', {
    schema: VisualsReplanRequestedSchema,
  }),
  visualsStretchRequested: eventType('visuals/stretch.requested', {
    schema: VisualsStretchRequestedSchema,
  }),
  visualsRedirectRequested: eventType('visuals/redirect.requested', {
    schema: VisualsRedirectRequestedSchema,
  }),
  visualsRebriefRequested: eventType('visuals/rebrief.requested', {
    schema: VisualsRebriefRequestedSchema,
  }),
  mediaJobCompleted: eventType('media/job.completed', { schema: MediaJobCompletedSchema }),
  renderDraftRequested: eventType('render/draft.requested', {
    schema: RenderDraftRequestedSchema,
  }),
  shortsRenderRequested: eventType('shorts/render.requested', {
    schema: ShortsRenderRequestedSchema,
  }),
  shortsPointsRequested: eventType('shorts/points.requested', {
    schema: ShortsPointsRequestedSchema,
  }),
  shortsPointScriptRequested: eventType('shorts/point.script.requested', {
    schema: ShortsPointScriptRequestedSchema,
  }),
  shortsPointBuildRequested: eventType('shorts/point.build.requested', {
    schema: ShortsPointBuildRequestedSchema,
  }),
  shortsPointStudioRequested: eventType('shorts/point.studio.requested', {
    schema: ShortsPointStudioRequestedSchema,
  }),
  teaserRebuildRequested: eventType('teaser/rebuild.requested', {
    schema: TeaserRebuildRequestedSchema,
  }),
  teaserShotsRequested: eventType('teaser/shots.requested', {
    schema: TeaserShotsRequestedSchema,
  }),
  publishRequested: eventType('publish/requested', { schema: PublishRequestedSchema }),
  publishTextRequested: eventType('publish/text.requested', {
    schema: PublishTextRequestedSchema,
  }),
  thumbnailSetRequested: eventType('thumbnails/set.requested', {
    schema: ThumbnailSetRequestedSchema,
  }),
  renderSettled: eventType('render/settled', { schema: RenderSettledSchema }),

  analyticsRefreshRequested: eventType('analytics/refresh.requested', {
    schema: AnalyticsRefreshRequestedSchema,
  }),

  publishLinkCommentRequested: eventType('publish/link_comment.requested', {
    schema: PublishLinkCommentRequestedSchema,
  }),

  bibleResearchRequested: eventType('bible/research.requested', {
    schema: BibleResearchRequestedSchema,
  }),
  bibleDraftRequested: eventType('bible/draft.requested', {
    schema: BibleDraftRequestedSchema,
  }),

  caseResearchRequested: eventType('case/research.requested', {
    schema: CaseResearchRequestedSchema,
  }),

  keywordsMeasure: eventType('channel/keywords.measure', { schema: KeywordsMeasureSchema }),
  searchSpaceAnalyse: eventType('channel/search_space.analyse', {
    schema: SearchSpaceAnalyseSchema,
  }),

  demoRequested: eventType('demo/pipeline.requested', { schema: DemoRequestedSchema }),

  motionReferenceIngested: eventType('motion/reference.ingested', {
    schema: MotionReferenceIngestedSchema,
  }),
  motionExemplarsDerive: eventType('motion/exemplars.derive', {
    schema: MotionExemplarsDeriveSchema,
  }),
  motionExemplarsDeriveStop: eventType('motion/exemplars.derive.stop', {
    schema: MotionExemplarsDeriveStopSchema,
  }),
  motionExemplarRefine: eventType('motion/exemplar.refine', {
    schema: MotionExemplarRefineSchema,
  }),
} as const

/** Every event name bound above, for the drift test. */
export const BOUND_EVENT_NAMES = Object.values(events).map((event) => event.name)

export { EVENT_NAMES }
