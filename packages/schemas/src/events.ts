import { z } from 'zod'
import { BibleDraftUnitSchema } from './bible-draft'
import { ExemplarSteerSchema } from './channel-exemplars'
import { UlidSchema } from './ids'
import { ThumbnailSetRequestedSchema } from './thumbnails'
import { ShotSlotTypeSchema } from './visuals'

/**
 * The event contracts that chain the pipeline together (build spec section 7).
 *
 * Naming is the spec's: events are `project/<stage>.<verb>`, functions are
 * `<stage>-runner`. Every payload is a Zod object here rather than a
 * TypeScript interface at the Inngest client, because these cross a process
 * boundary — a `gate/script.approved` can be sent by a server action, replayed
 * from the Inngest dashboard, or fired by a test harness, and only a runtime
 * schema catches a bad one at the edge.
 *
 * Stages that have no runner yet (M3 onward) still define their events here:
 * the contract is what the milestone codes against, and defining it once
 * avoids renaming events later when a runner finally lands.
 *
 * **No `.default()` anywhere in this file.** These schemas are handed to
 * Inngest as Standard Schemas, and Inngest rejects any schema whose input and
 * output types differ — a default is a transform. That constraint is a good
 * one for wire payloads regardless: a field the sender omits should be absent,
 * not silently filled in with a value the sender never chose.
 */

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

const projectRef = { projectId: UlidSchema }

/** The five human gates (spec principle 1). `preview` is Gate 5a. */
export const GATE_STAGES = ['dossier', 'script', 'voice', 'visuals', 'preview'] as const
export const GateStageSchema = z.enum(GATE_STAGES)
export type GateStage = z.infer<typeof GateStageSchema>

const GateApprovedSchema = z.object({
  ...projectRef,
  /** Who clicked. Single-user today, but the audit trail costs nothing. */
  approvedBy: z.email().optional(),
})

const GateChangesRequestedSchema = z.object({
  ...projectRef,
  note: z.string().min(1, 'a change request must say what to change'),
})

// ---------------------------------------------------------------------------
// Payload schemas
// ---------------------------------------------------------------------------

export const ProjectCreatedSchema = z.object({
  ...projectRef,
  caseId: UlidSchema,
})

export const ProjectCancelledSchema = z.object({
  ...projectRef,
  /** Required: a run that vanished without a stated reason is a support case. */
  reason: z.string().min(1),
})

export const ProjectMasterReadySchema = z.object({
  ...projectRef,
  renderId: UlidSchema,
})

/**
 * Script Studio's Recheck and fix (spec 3.4): run the review loop again on the
 * script waiting at its gate, after the owner's edits. Handled by `script-review`.
 */
export const ScriptReviewRequestedSchema = z.object({
  ...projectRef,
  scriptId: UlidSchema,
})

/**
 * Narrate the approved script: the voice runner's trigger. Sent only by the
 * owner's Generate voice press (or a voice re-run), never by script approval,
 * so a new script waits at "approved" rather than buying a voiceover.
 */
export const VoiceGenerateRequestedSchema = z.object({
  ...projectRef,
  /** Who pressed. */
  requestedBy: z.email().optional(),
})

/** Re-render a project's narration at the format's current speed and pause. */
export const VoiceRespeedRequestedSchema = z.object({
  projectId: UlidSchema,
})

export const VoiceRetakeRequestedSchema = z.object({
  ...projectRef,
  takeId: UlidSchema,
  /**
   * The record of why this retake exists — a flag note, "Re-read after an
   * edit", or "Another take". There is no separate `direction` field any
   * more: it existed for Gemini, whose prompt could carry a sentence of
   * English. ElevenLabs is steered *in the text* — audio tags, pause tags,
   * punctuation — so a steer arrives as a re-read of edited words, not as a
   * side channel the vendor may or may not honour.
   */
  note: z.string().min(1),
})

export const VisualsRefetchRequestedSchema = z.object({
  ...projectRef,
  slotId: UlidSchema,
  /**
   * Why this slot is being bought again — "Brief edited", "Regenerate",
   * "Another pass". Required for the same reason a retake note is: a paid
   * call with no stated cause is unauditable.
   */
  note: z.string().min(1),
  /**
   * The stamp this job releases when it lands (decision 286). Optional: an
   * event queued before job ids existed still parses, and releases nothing.
   */
  jobId: UlidSchema.optional(),
})

/**
 * The plan checkpoint inside the visuals stage (staged-visuals design,
 * 2026-08-26): the owner has reviewed and edited the shot PLAN, and asks the
 * parked visuals-runner to fetch and generate the assets. Deliberately a
 * plain event rather than a sixth gate stage — it is the first half of gate
 * 4, not a new gate on the rail.
 */
export const VisualsPlanApprovedSchema = z.object({
  ...projectRef,
})

/**
 * "Fetch visuals" when no run is parked on the plan (decision 279): the run
 * that planned it failed, and re-running the stage would plan again over the
 * producer's work. The visuals-runner takes this as its second trigger and
 * starts at the fetch pass.
 *
 * `reopen` is Back to visuals (decisions 322 and 323): the run skips the
 * fetch pass entirely and opens the board as it stands, so a reopen never
 * buys a shot. Anything owed is left for the owner's Fetch visuals.
 */
export const VisualsFetchResumedSchema = z.object({
  ...projectRef,
  reopen: z.boolean().optional(),
})

/**
 * A Gemini still batch has left its pending states (done, failed, expired or
 * cancelled). Sent by the batch checker; the visuals runner waits on it with
 * the batch id, then collects, which reads Google's state itself.
 */
export const StillBatchSettledSchema = z.object({
  ...projectRef,
  batchId: UlidSchema,
})

/**
 * Change one slot's type (still → stock, still → map, …). Handled by the
 * slot-retyper: mechanical when the target's fields derive from the shared
 * description, one small model call when the target needs structured data
 * (chart series with claim refs, map coordinates).
 */
export const VisualsRetypeRequestedSchema = z.object({
  ...projectRef,
  slotId: UlidSchema,
  targetType: ShotSlotTypeSchema,
})

/**
 * Re-apply direction during the plan checkpoint (decision 252): `direction`
 * redrafts the Director's Book, `shots` regenerates every chapter's slots
 * from the stored book. Handled by the visuals-replanner while the runner
 * stays parked on `visuals/plan.approved`. `repair` rewrites only the briefs
 * the craft check flags, auto and manual findings both, for the Fix button
 * (decision 271).
 */
export const VisualsReplanRequestedSchema = z.object({
  ...projectRef,
  op: z.enum(['direction', 'shots', 'repair']),
  /**
   * The stamp this job releases when it lands (decision 286). Optional: an
   * event queued before job ids existed still parses, and releases nothing.
   */
  jobId: UlidSchema.optional(),
  /**
   * A redraft that starts the cast and the sets over (decision 550): the
   * people and sets the producer removed are forgotten, so the book is not
   * handed their names and what it writes is cast and built as new. Read for
   * `direction` only.
   */
  fresh: z.boolean().optional(),
})

/**
 * Re-plan a run of neighbouring shots in one chapter (the stretch re-plan
 * design, 3.3). Handled by the stretch-replanner, which replaces only the
 * selected rows. `slotIds` are the selection as the owner made it; the
 * function checks they are neighbours. The job id is required: the action
 * stamps every selected slot with it before sending, and the write refuses a
 * slot that no longer carries it.
 */
export const VisualsStretchRequestedSchema = z.object({
  ...projectRef,
  chapterId: UlidSchema,
  slotIds: z.array(UlidSchema).min(1),
  /** What should change, in the owner's words. */
  note: z.string().max(500).optional(),
  jobId: UlidSchema,
})

/**
 * Draft a DIFFERENT brief for one slot (decision 258), with the producer's
 * steer. Handled by the slot-rebriefer. The format never changes: only the
 * idea inside it is in question, which is what separates this from a re-type.
 */
export const VisualsRebriefRequestedSchema = z.object({
  ...projectRef,
  slotId: UlidSchema,
  /**
   * What the owner is picturing, in their words. Optional, because "I do not
   * like this one, give me another" is a complete instruction on its own.
   */
  guidance: z.string().trim().min(1).max(600).optional(),
})

/**
 * Redirect a still an image model refused (decision 252): the same beat
 * without the likeness. Handled by the slot-redirector.
 */
export const VisualsRedirectRequestedSchema = z.object({
  ...projectRef,
  slotId: UlidSchema,
  /**
   * The stamp this job releases when it lands (decision 286). Optional: an
   * event queued before job ids existed still parses, and releases nothing.
   */
  jobId: UlidSchema.optional(),
})

/**
 * A media-utils job finished (M6.7). The broker hook route verifies the
 * HMAC and emits this; the waiting runner matches on jobId. `result` stays
 * untyped here — the waiting step parses it against the job kind's result
 * schema from broker.ts, which owns those shapes.
 */
export const MediaJobCompletedSchema = z.object({
  ...projectRef,
  jobId: UlidSchema,
  kind: z.enum(['qc', 'loudnorm', 'transcribe', 'upload-youtube', 'join']),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
})

/**
 * Ask for a cheap half-resolution draft of the latest timeline (M6.8). The
 * assembly-runner sends it after storing a compiled timeline, and the
 * preview screen's "Render draft" button re-sends it after a music swap.
 * The draft-runner never touches gates or stages — a draft is advisory.
 */
export const RenderDraftRequestedSchema = z.object({
  ...projectRef,
})

/**
 * Render (or re-render) one Short (M7.3). The shorts-runner fans these out
 * after resolving candidates, and the Shorts screen's per-card render button
 * re-sends one after an ending change made the last render stale. Handled by
 * the short-render-runner, one Short per run, concurrency-capped.
 */
export const ShortsRenderRequestedSchema = z.object({
  ...projectRef,
  shortId: UlidSchema,
})

/**
 * Propose, redo or add talking points for the playbook Shorts stage (design
 * 3.2). `one` replaces the point `pointId`; `add` appends one. Sent by the
 * Talking points screen; handled by the talking-points-runner, which parks the
 * stage at the points review.
 */
export const ShortsPointsRequestedSchema = z.discriminatedUnion('mode', [
  z.object({
    ...projectRef,
    mode: z.literal('all'),
    note: z.string().nullable(),
    /** Proposes from nothing: the current set is not shown to the model. */
    fresh: z.boolean().optional(),
  }),
  z.object({
    ...projectRef,
    mode: z.literal('one'),
    pointId: UlidSchema,
    note: z.string().nullable(),
  }),
  z.object({ ...projectRef, mode: z.literal('add'), note: z.string().nullable() }),
])

/**
 * Write one approved talking point's script and read it cold, buying no voice
 * (study Shorts design); one run per point.
 */
export const ShortsPointScriptRequestedSchema = z.object({
  ...projectRef,
  pointId: UlidSchema,
})

/** Build one approved talking point into a Short (design 3.4); one run per point. */
export const ShortsPointBuildRequestedSchema = z.object({
  ...projectRef,
  pointId: UlidSchema,
})

/**
 * The Short studio's Re-voice and Re-plan acts on one point Short (design 6),
 * and its Redesign of one graphic shot (decision 546), which names the shot.
 */
export const ShortsPointStudioRequestedSchema = z.object({
  ...projectRef,
  shortId: UlidSchema,
  op: z.enum(['voice', 'plan', 'graphic']),
  note: z.string().nullable(),
  /** The graphic shot to redesign; only with `op: 'graphic'`. */
  shotIndex: z.number().int().min(0).optional(),
})

/**
 * Rebuild one teaser from its stored script (decision 227): re-voice the
 * beats (idempotency-keyed, so unchanged text is re-served free), recut over
 * the current master board, and queue a fresh render. Sent by the teaser
 * studio's "Re-voice & recut" button; handled by the teaser-rebuild-runner.
 */
export const TeaserRebuildRequestedSchema = z.object({
  ...projectRef,
  shortId: UlidSchema,
})

/**
 * The teaser studio's per-beat new-material acts (decision 231, phase 2 of
 * the studio). One event, one runner (`teaser-shot-fetcher`), three ops:
 *
 *  - `stock`: search the stock providers with the human-edited query. Free,
 *    unscored (the studio's strip is picked by eye, not by a paid judge).
 *  - `still`: generate images from the human-edited prompt. Paid, routed and
 *    cost-guarded exactly like a board still.
 *  - `ingest`: the human picked a fetched stock candidate, whose provider
 *    URL expires, so pull its bytes into R2 and store the slot snapshot as the
 *    beat's choice. Free; generated stills never need this (their bytes are
 *    stored at birth) and are picked synchronously instead.
 */
export const TeaserShotsRequestedSchema = z.discriminatedUnion('op', [
  z.object({
    ...projectRef,
    shortId: UlidSchema,
    beatIndex: z.number().int().min(0).max(4),
    op: z.literal('stock'),
    /** The literal search query, seeded from the beat's words and edited. */
    query: z.string().trim().min(2).max(200),
  }),
  z.object({
    ...projectRef,
    shortId: UlidSchema,
    beatIndex: z.number().int().min(0).max(4),
    op: z.literal('still'),
    /** The full generation prompt, seeded from the beat's words and edited. */
    prompt: z.string().trim().min(4).max(2000),
  }),
  z.object({
    ...projectRef,
    shortId: UlidSchema,
    beatIndex: z.number().int().min(0).max(4),
    op: z.literal('ingest'),
    /** The fetched candidate's id inside the beat's stored pool. */
    candidateId: z.string().min(1),
  }),
])

/**
 * Publish one item (M7.6) — the UI's schedule action creates/updates the
 * publish_records row FIRST, then sends this. `attempt` exists for the
 * error mapper's `retry` action: a transient upload failure re-emits with
 * attempt+1, capped in the runner, so a flapping YouTube cannot loop forever.
 */
export const PublishRequestedSchema = z.object({
  ...projectRef,
  targetType: z.enum(['master', 'short']),
  targetId: UlidSchema,
  attempt: z.number().int().min(0).optional(),
  /**
   * The upload was asked for on a slot, not with "Publish now" (decision 575):
   * once that slot has passed it is refused, because YouTube publishes a video
   * at once on a past `publishAt`. Absent on events sent before this existed.
   */
  slotted: z.boolean().optional(),
})

/**
 * Write one film's or Short's title, description and tags (decision 579). The
 * action claims the job on the publish record first; `requestedAt` is that
 * claim, so a run that a newer press has replaced stops writing.
 */
export const PublishTextRequestedSchema = z.object({
  ...projectRef,
  targetType: z.enum(['master', 'short']),
  targetId: UlidSchema,
  requestedAt: z.string().datetime(),
})

/**
 * ONE event per render outcome, success or failure in its `result` field —
 * exactly the section 9 wording ("normalise into one Inngest event").
 *
 * It replaced a `render/completed`/`render/failed` pair on 2026-08-23,
 * because two event names force the runner into two `waitForEvent` steps,
 * and `Promise.all` over them cannot settle until BOTH do — the one that
 * never fires only settles at its timeout, so every render sat "rendering"
 * for the full timeout window after it had actually finished.
 */
export const RenderSettledSchema = z.object({
  ...projectRef,
  renderId: UlidSchema,
  result: z.enum(['completed', 'failed']),
  /** Present on completions. */
  outputS3Key: z.string().min(1).optional(),
  costUsd: z.number().min(0).optional(),
  /** Present on failures. */
  reason: z.enum(['error', 'timeout']).optional(),
  message: z.string().optional(),
})

/**
 * The budget gate (spec section 6). `BudgetExceededError` parks the run here;
 * approving records the acknowledged overage so the guard lets the retry past.
 */
export const BudgetApprovedSchema = z.object({
  ...projectRef,
  provider: z.string().min(1),
  /** Extra headroom granted for this month, in USD, on top of the cap. */
  additionalUsd: z.number().min(0),
})

/**
 * The M2 demo pipeline: a no-op run with two gates that proves park, resume
 * and cancel against real Inngest infrastructure (spec section 14.2). It is
 * not part of the production pipeline and is replaced stage by stage from M3.
 */
export const DemoRequestedSchema = z.object({
  ...projectRef,
  /** Forces a `BudgetExceededError` at step 2, to exercise the budget gate. */
  forceBudgetGate: z.boolean().optional(),
})

/**
 * Run the analytics pass NOW rather than at the next 06:00 UTC cron tick
 * (M8). Carries at most a channel: the pass reads everything else it needs from the
 * database. Exists so the owner has a button and the tests have a trigger —
 * the cron stays the only *schedule*.
 */
export const AnalyticsRefreshRequestedSchema = z.object({
  requestedBy: z.string().min(1).optional(),
  /** Limits the pass to one channel; absent means every connected channel. */
  channelId: UlidSchema.optional(),
})

/**
 * Decision 538: post the documentary link comment on one Short now, rather
 * than at the next half-hourly sweep. The poster still posts only when the
 * Short and the documentary are both public.
 */
export const PublishLinkCommentRequestedSchema = z.object({
  /** The Short's publish record. */
  recordId: UlidSchema,
})

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/**
 * Research a channel's bible draft with VidIQ, keep a digest, then hand over
 * to the drafting run. The run reads the draft's `inputs` itself: nothing the
 * owner typed travels in the event.
 */
export const BibleResearchRequestedSchema = z.object({
  channelId: UlidSchema,
  /** The `startedAt` of the draft job this run owns; a run that no longer matches leaves the job alone. */
  jobStartedAt: z.string().datetime().optional(),
})

/** Draft these units of the channel's bible draft, with an optional steer. */
export const BibleDraftRequestedSchema = z.object({
  channelId: UlidSchema,
  units: z.array(BibleDraftUnitSchema).min(1),
  steer: z.string().max(1000).optional(),
  /** The `startedAt` of the draft job this run owns; a run that no longer matches leaves the job alone. */
  jobStartedAt: z.string().datetime().optional(),
})

/**
 * Research a case's subject with VidIQ and keep a search brief on the case. The
 * run reads the case's subject from its research job: only the case and the job
 * it owns travel in the event.
 */
export const CaseResearchRequestedSchema = z.object({
  caseId: UlidSchema,
  /** The `startedAt` of the case's research job this run owns; a run that no longer matches leaves the job alone. */
  jobStartedAt: z.string().datetime(),
})

/**
 * Measure these keywords in VidIQ, one volume and competition reading each. The
 * action checked the cap and chose the keywords; the run buys one reading per
 * keyword it has not already got.
 */
export const KeywordsMeasureSchema = z.object({
  channelId: UlidSchema,
  keywords: z.array(z.string().trim().min(1).max(120)).min(1).max(100),
})

/**
 * Analyse the search space of these format keywords: the winners' title
 * patterns and how long they run. The action checked the cap and chose the
 * keywords; the run skips any analysed inside the stale window.
 */
export const SearchSpaceAnalyseSchema = z.object({
  channelId: UlidSchema,
  keywords: z.array(z.string().trim().min(1).max(120)).min(1).max(100),
})

/**
 * Read one motion reference (spec 2026-11-04, section 7.2): sent on "Save and
 * read" or "Read", never on the upload alone. The reader is a singleton per
 * reference, so a re-mark during a read cancels the older run.
 */
export const MotionReferenceIngestedSchema = z.object({
  channelId: UlidSchema,
  referenceId: UlidSchema,
})

/**
 * A derivation (spec 2026-11-04, section 9.1): the row the launch created
 * carries the techniques, the rounds and the cap; the job is a singleton
 * per channel and a second launch while one runs is skipped.
 */
export const MotionExemplarsDeriveSchema = z.object({
  channelId: UlidSchema,
  derivationId: UlidSchema,
})

/** "Stop the derivation" (decision 445): the run of this derivation is cancelled between steps. */
export const MotionExemplarsDeriveStopSchema = z.object({
  channelId: UlidSchema,
  derivationId: UlidSchema,
})

/** A refine (section 9.3): one build from the parent version under the steer. */
export const MotionExemplarRefineSchema = z.object({
  channelId: UlidSchema,
  parentId: UlidSchema,
  steer: ExemplarSteerSchema,
})

/**
 * Every event the system sends, by name. This object is the single source the
 * Inngest client's `EventSchemas` is built from, so an event that is not here
 * cannot be sent in typed code at all.
 */
export const EVENT_SCHEMAS = {
  'project/created': ProjectCreatedSchema,
  'project/cancelled': ProjectCancelledSchema,
  'project/master.ready': ProjectMasterReadySchema,

  'thumbnails/set.requested': ThumbnailSetRequestedSchema,

  'gate/dossier.approved': GateApprovedSchema,
  'gate/dossier.changes_requested': GateChangesRequestedSchema,
  'gate/script.approved': GateApprovedSchema,
  'gate/script.changes_requested': GateChangesRequestedSchema,
  'gate/voice.approved': GateApprovedSchema,
  'gate/voice.changes_requested': GateChangesRequestedSchema,
  'gate/visuals.approved': GateApprovedSchema,
  'gate/visuals.changes_requested': GateChangesRequestedSchema,
  'gate/preview.approved': GateApprovedSchema,
  'gate/preview.changes_requested': GateChangesRequestedSchema,

  'budget/approved': BudgetApprovedSchema,

  'script/review.requested': ScriptReviewRequestedSchema,
  'voice/generate.requested': VoiceGenerateRequestedSchema,
  'voice/retake.requested': VoiceRetakeRequestedSchema,
  'voice/respeed.requested': VoiceRespeedRequestedSchema,
  'visuals/refetch.requested': VisualsRefetchRequestedSchema,
  'visuals/plan.approved': VisualsPlanApprovedSchema,
  'visuals/fetch.resume': VisualsFetchResumedSchema,
  'visuals/still-batch.settled': StillBatchSettledSchema,
  'visuals/retype.requested': VisualsRetypeRequestedSchema,
  'visuals/replan.requested': VisualsReplanRequestedSchema,
  'visuals/stretch.requested': VisualsStretchRequestedSchema,
  'visuals/redirect.requested': VisualsRedirectRequestedSchema,
  'visuals/rebrief.requested': VisualsRebriefRequestedSchema,
  'media/job.completed': MediaJobCompletedSchema,
  'render/draft.requested': RenderDraftRequestedSchema,
  'shorts/render.requested': ShortsRenderRequestedSchema,
  'shorts/points.requested': ShortsPointsRequestedSchema,
  'shorts/point.script.requested': ShortsPointScriptRequestedSchema,
  'shorts/point.build.requested': ShortsPointBuildRequestedSchema,
  'shorts/point.studio.requested': ShortsPointStudioRequestedSchema,
  'teaser/rebuild.requested': TeaserRebuildRequestedSchema,
  'teaser/shots.requested': TeaserShotsRequestedSchema,
  'publish/requested': PublishRequestedSchema,
  'publish/text.requested': PublishTextRequestedSchema,
  'render/settled': RenderSettledSchema,

  'analytics/refresh.requested': AnalyticsRefreshRequestedSchema,
  'publish/link_comment.requested': PublishLinkCommentRequestedSchema,

  'bible/research.requested': BibleResearchRequestedSchema,
  'bible/draft.requested': BibleDraftRequestedSchema,

  'case/research.requested': CaseResearchRequestedSchema,

  'channel/keywords.measure': KeywordsMeasureSchema,
  'channel/search_space.analyse': SearchSpaceAnalyseSchema,

  'demo/pipeline.requested': DemoRequestedSchema,

  'motion/reference.ingested': MotionReferenceIngestedSchema,
  'motion/exemplars.derive': MotionExemplarsDeriveSchema,
  'motion/exemplars.derive.stop': MotionExemplarsDeriveStopSchema,
  'motion/exemplar.refine': MotionExemplarRefineSchema,
} as const

export type EventName = keyof typeof EVENT_SCHEMAS
export type EventPayload<N extends EventName> = z.infer<(typeof EVENT_SCHEMAS)[N]>

export const EVENT_NAMES = Object.keys(EVENT_SCHEMAS) as EventName[]

/**
 * Parse an untrusted payload for a named event. Server actions and webhooks
 * both go through this, so a malformed event never reaches a runner.
 */
export function parseEventData<N extends EventName>(name: N, data: unknown): EventPayload<N> {
  return EVENT_SCHEMAS[name].parse(data) as EventPayload<N>
}
