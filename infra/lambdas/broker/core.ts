import {
  canonicalTimelineIssues,
  CancelAcceptedSchema,
  estimateRenderCostUsd,
  MediaJobSchema,
  PresignRequestSchema,
  RemotionWebhookSchema,
  RENDER_SCALES,
  RenderRequestSchema,
  timelineDurationMs,
  TimelineSchema,
} from '@boom-busters/schemas'
import type {
  MediaJob,
  RenderCallback,
  RenderKind,
  RenderProgress,
  RenderStatus,
  Timeline,
} from '@boom-busters/schemas'

/**
 * The broker's brain (build spec section 8), pure and dependency-injected:
 * every AWS surface — S3 state, R2 presigning, Remotion Lambda, async
 * media-utils dispatch, the signed callback into the app — arrives as an
 * interface, so the whole request lifecycle is unit-tested without a single
 * network call. `handler.ts` is the only file that knows AWS exists.
 */

// ---------------------------------------------------------------------------
// Injected surfaces
// ---------------------------------------------------------------------------

/** One render's durable state, keyed by the app's ULID. */
export interface RenderRecord {
  renderId: string
  projectId: string
  kind: RenderKind
  composition: string
  remotionRenderId: string
  /** Remotion's render bucket — progress and discard both need it. */
  bucketName: string
  status: RenderStatus
  /** Set for one part of a long render; its output is MKV, not MP4. */
  frameRange?: [number, number]
  outputS3Key?: string
  costUsd?: number
  message?: string
}

export interface BrokerStore {
  getRender(renderId: string): Promise<RenderRecord | null>
  putRender(record: RenderRecord): Promise<void>
  /** Renders currently believed to be running — the concurrency cap's input. */
  listRunning(): Promise<RenderRecord[]>
  findByRemotionId(remotionRenderId: string): Promise<RenderRecord | null>
  isTombstoned(renderId: string): Promise<boolean>
  tombstone(renderId: string): Promise<void>
}

export interface RemotionClient {
  render(input: {
    composition: string
    timeline: Timeline
    /** Forwarded so the webhook can be verified and routed back here. */
    renderId: string
    /** Remotion's scale — 1 for masters and shorts, 0.5 for drafts. */
    scale: number
    /** Chunk size chosen so the fan-out fits the account's concurrency. */
    framesPerLambda: number
    /** One part of a long render: inclusive first and last frame. */
    frameRange?: [number, number]
  }): Promise<{ remotionRenderId: string; bucketName: string }>
  progress(
    remotionRenderId: string,
    bucketName: string,
  ): Promise<{
    done: boolean
    overallProgress: number
    outputFile: string | null
    costUsd: number | null
    fatalError: string | null
  }>
  /** deleteRender(): discard a tombstoned render's artefacts. */
  discard(remotionRenderId: string, bucketName: string): Promise<void>
}

export interface StorageClient {
  /** Read the canonical timeline JSON from app storage. */
  getJson(key: string): Promise<unknown>
  /** Write the materialised copy for audit: renders/<id>/timeline.json. */
  putJson(key: string, value: unknown): Promise<void>
  /** Fresh presigned GET (24 h) for a media storage key. */
  presign(key: string): Promise<string>
  /**
   * Presigned GET for a finished render in Remotion's own bucket — the
   * app's "master playable from S3" (section 11.3) comes through here,
   * because the broker is the only party holding AWS credentials.
   */
  presignRender(bucketName: string, key: string): Promise<string>
  /**
   * Presigned GET for any key in the render bucket: the joined master of a
   * long render is written by media-utils, so no render record names it.
   */
  presignOutput(key: string): Promise<string>
}

export interface BrokerDeps {
  token: string
  renderCap: number
  /**
   * How many renderer chunks one render may fan out to. This account's
   * Lambda concurrency quota is 10 (new-account throttle; AWS raises it
   * on request), and Remotion's default fan-out for a long video spawns
   * far more — every invoke died on "Rate Exceeded" (2026-08-21). The
   * cap keeps one render + its orchestrator + the broker + media-utils
   * inside the quota (10 at first deploy, 1000 since 2026-08-22).
   */
  renderFanout: number
  store: BrokerStore
  remotion: RemotionClient
  storage: StorageClient
  /** Fire-and-forget async invoke of the media-utils Lambda. */
  dispatchMediaJob(job: MediaJob): Promise<void>
  /** POST the HMAC-signed callback into the app. */
  postCallback(payload: RenderCallback): Promise<void>
  /** True when the webhook request really came from Remotion. */
  verifyRemotionSignature(body: string, headers: Record<string, string>): boolean
  log(entry: Record<string, unknown>): void
}

export interface BrokerRequest {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

export interface BrokerResponse {
  status: number
  body: unknown
}

// ---------------------------------------------------------------------------
// Cost estimate
// ---------------------------------------------------------------------------

/**
 * Moved into `@boom-busters/schemas` (M6.8): the preview screen's Render
 * button quotes the same number the broker's accept response does, so the
 * formula lives in the contract package. Re-exported to keep one import
 * path on this side.
 */
export { ESTIMATED_COST_PER_VIDEO_SECOND_USD, estimateRenderCostUsd } from '@boom-busters/schemas'

// ---------------------------------------------------------------------------
// Materialisation (spec section 8.2)
// ---------------------------------------------------------------------------

/**
 * Canonical timeline in, render-ready copy out: every storage key gains a
 * fresh presigned URL. Stable external URLs are already loadable and pass
 * through untouched. The canonical original is never mutated.
 */
export async function materialiseTimeline(
  timeline: Timeline,
  presign: (key: string) => Promise<string>,
): Promise<Timeline> {
  const copy = JSON.parse(JSON.stringify(timeline)) as Timeline
  for (const segment of copy.narration) {
    segment.url = await presign(segment.r2Key)
  }
  if (copy.music) {
    copy.music.url = await presign(copy.music.r2Key)
  }
  if (copy.brand.look.logoR2Key) {
    copy.brand.look.logoUrl = await presign(copy.brand.look.logoR2Key)
  }
  for (const slot of copy.slots) {
    if (slot.payload.kind === 'image' || slot.payload.kind === 'video') {
      const src = slot.payload.src
      if (src.r2Key !== undefined) {
        src.url = await presign(src.r2Key)
      } else if (src.externalUrl !== undefined) {
        src.url = src.externalUrl
      }
    }
    // A scene graphic's logos and, since decision 295, a coded graphic's.
    if (slot.payload.kind === 'graphic' || slot.payload.kind === 'graphic-code') {
      for (const ref of Object.values(slot.payload.logos)) {
        if (ref.r2Key !== undefined) ref.url = await presign(ref.r2Key)
        else if (ref.externalUrl !== undefined) ref.url = ref.externalUrl
      }
    }
    if (slot.payload.kind === 'social') {
      const { avatar, media } = slot.payload
      if (avatar) {
        if (avatar.r2Key !== undefined) avatar.url = await presign(avatar.r2Key)
        else if (avatar.externalUrl !== undefined) avatar.url = avatar.externalUrl
      }
      if (media) {
        if (media.r2Key !== undefined) media.url = await presign(media.r2Key)
        else if (media.externalUrl !== undefined) media.url = media.externalUrl
      }
    }
  }
  // The picture on a chapter card (decision 572).
  for (const overlay of copy.overlays) {
    const src = overlay.kind === 'chapterCard' ? overlay.pictureCard?.src : undefined
    if (!src) continue
    if (src.r2Key !== undefined) src.url = await presign(src.r2Key)
    else if (src.externalUrl !== undefined) src.url = src.externalUrl
  }
  return copy
}

// ---------------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------------

const MEDIA_PATHS: Record<string, MediaJob['kind']> = {
  '/media/qc': 'qc',
  '/media/loudnorm': 'loudnorm',
  '/media/transcribe': 'transcribe',
  '/media/upload-youtube': 'upload-youtube',
  '/media/join': 'join',
}

export async function handleBrokerRequest(
  request: BrokerRequest,
  deps: BrokerDeps,
): Promise<BrokerResponse> {
  const path = request.path.replace(/\/+$/, '') || '/'

  // The Remotion webhook authenticates by signature, not bearer token.
  if (request.method === 'POST' && path === '/webhooks/remotion') {
    return handleRemotionWebhook(request, deps)
  }

  const auth = request.headers['authorization'] ?? ''
  if (auth !== `Bearer ${deps.token}`) {
    deps.log({ event: 'auth-rejected', path })
    return { status: 401, body: { error: 'invalid bearer token' } }
  }

  if (request.method === 'POST' && path === '/renders') {
    return handleCreateRender(request, deps)
  }

  if (request.method === 'POST' && path === '/presign') {
    return handlePresign(request, deps)
  }

  const cancelMatch = /^\/renders\/([^/]+)\/cancel$/.exec(path)
  if (request.method === 'POST' && cancelMatch) {
    return handleCancel(cancelMatch[1]!, deps)
  }

  const progressMatch = /^\/renders\/([^/]+)$/.exec(path)
  if (request.method === 'GET' && progressMatch) {
    return handleProgress(progressMatch[1]!, deps)
  }

  const mediaKind = MEDIA_PATHS[path]
  if (request.method === 'POST' && mediaKind !== undefined) {
    return handleMediaDispatch(request, mediaKind, deps)
  }

  return { status: 404, body: { error: `no route for ${request.method} ${path}` } }
}

async function handleCreateRender(
  request: BrokerRequest,
  deps: BrokerDeps,
): Promise<BrokerResponse> {
  const parsed = RenderRequestSchema.safeParse(safeJson(request.body))
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'invalid render request', issues: issueList(parsed.error) },
    }
  }
  const render = parsed.data

  // Preventive runaway protection: the cap refuses before money moves.
  const running = await deps.store.listRunning()
  if (running.length >= deps.renderCap) {
    return {
      status: 409,
      body: {
        error: `render concurrency cap (${deps.renderCap}) reached — ${running.length} running`,
      },
    }
  }

  const rawTimeline = await deps.storage.getJson(render.timelineS3Key)
  const timelineParsed = TimelineSchema.safeParse(rawTimeline)
  if (!timelineParsed.success) {
    return {
      status: 422,
      body: { error: 'timeline does not validate', issues: issueList(timelineParsed.error) },
    }
  }
  const canonicalIssues = canonicalTimelineIssues(timelineParsed.data)
  if (canonicalIssues.length > 0) {
    // A stored timeline carrying URLs breaks "re-renderable forever" — the
    // broker refuses rather than rendering from something that will expire.
    return { status: 422, body: { error: 'timeline is not canonical', issues: canonicalIssues } }
  }

  // Chunk size from the timeline's own clock: the whole render must fit
  // in `renderFanout` chunks. Remotion refuses framesPerLambda below 4.
  const totalFrames = Math.ceil(
    (timelineDurationMs(timelineParsed.data) / 1000) * timelineParsed.data.fps,
  )
  const { frameRange } = render
  if (frameRange && frameRange[1] >= totalFrames) {
    return { status: 400, body: { error: "frame range past the timeline's last frame" } }
  }

  const materialised = await materialiseTimeline(timelineParsed.data, (key) =>
    deps.storage.presign(key),
  )
  await deps.storage.putJson(`renders/${render.renderId}/timeline.json`, materialised)

  const framesToRender = frameRange ? frameRange[1] - frameRange[0] + 1 : totalFrames
  const framesPerLambda = Math.max(4, Math.ceil(framesToRender / Math.max(1, deps.renderFanout)))

  const { remotionRenderId, bucketName } = await deps.remotion.render({
    composition: render.composition,
    timeline: materialised,
    renderId: render.renderId,
    scale: RENDER_SCALES[render.kind],
    framesPerLambda,
    ...(frameRange ? { frameRange } : {}),
  })

  await deps.store.putRender({
    renderId: render.renderId,
    projectId: render.projectId,
    kind: render.kind,
    composition: render.composition,
    remotionRenderId,
    bucketName,
    status: 'running',
    ...(frameRange ? { frameRange } : {}),
  })

  deps.log({ event: 'render-started', renderId: render.renderId, remotionRenderId })
  return {
    status: 201,
    body: {
      brokerRenderId: render.renderId,
      remotionRenderId,
      estimatedCostUsd: estimateRenderCostUsd(render.expectedDurationSec, render.kind),
    },
  }
}

async function handlePresign(request: BrokerRequest, deps: BrokerDeps): Promise<BrokerResponse> {
  const parsed = PresignRequestSchema.safeParse(safeJson(request.body))
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'invalid presign request', issues: issueList(parsed.error) },
    }
  }
  return { status: 200, body: { url: await deps.storage.presignOutput(parsed.data.key) } }
}

async function handleCancel(renderId: string, deps: BrokerDeps): Promise<BrokerResponse> {
  const record = await deps.store.getRender(renderId)
  const wasRunning = record?.status === 'running'

  // Tombstone FIRST: even if the record write below races the webhook, the
  // tombstone is what guarantees no completion event ever fires (8.1).
  await deps.store.tombstone(renderId)
  if (record) {
    await deps.store.putRender({ ...record, status: 'cancelled' })
  }

  deps.log({ event: 'render-cancelled', renderId, wasRunning })
  return {
    status: 200,
    body: CancelAcceptedSchema.parse({ renderId, status: 'cancelled', wasRunning }),
  }
}

async function handleProgress(renderId: string, deps: BrokerDeps): Promise<BrokerResponse> {
  const record = await deps.store.getRender(renderId)
  if (!record) return { status: 404, body: { error: `unknown render ${renderId}` } }

  // A completed render answers with a playable URL, not only a key: the app
  // has no AWS credentials, so a presign minted here is the only way the
  // preview screen's master player gets its src (section 11.3).
  const playable = async (key: string | undefined) =>
    key !== undefined ? { outputUrl: await deps.storage.presignRender(record.bucketName, key) } : {}

  if (record.status !== 'running') {
    const body: RenderProgress = {
      renderId,
      status: record.status,
      overallProgress: record.status === 'completed' ? 1 : 0,
      ...(record.outputS3Key !== undefined ? { outputS3Key: record.outputS3Key } : {}),
      ...(record.status === 'completed' ? await playable(record.outputS3Key) : {}),
      ...(record.costUsd !== undefined ? { costUsd: record.costUsd } : {}),
      ...(record.message !== undefined ? { message: record.message } : {}),
    }
    return { status: 200, body }
  }

  const progress = await deps.remotion.progress(record.remotionRenderId, record.bucketName)
  const body: RenderProgress = progress.fatalError
    ? { renderId, status: 'failed', overallProgress: 0, message: progress.fatalError }
    : progress.done
      ? {
          renderId,
          status: 'completed',
          overallProgress: 1,
          ...(progress.outputFile !== null ? { outputS3Key: progress.outputFile } : {}),
          ...(await playable(progress.outputFile ?? undefined)),
          ...(progress.costUsd !== null ? { costUsd: progress.costUsd } : {}),
        }
      : { renderId, status: 'running', overallProgress: progress.overallProgress }
  return { status: 200, body }
}

/**
 * What the state and the callback store for a finished render: an S3 KEY,
 * never a URL. Remotion's completion webhook reports `outputFile` as a full
 * `https://s3…/bucket/renders/<id>/out.mp4` URL (its progress API reports
 * the same file as `outKey`, a key — the two halves disagree), and a URL
 * forwarded as a key broke every downstream presign: the app stored it in
 * `renders.output_s3_key` and the draft player got an unloadable source
 * (found in production 2026-08-23).
 */
function outputKeyFrom(
  outputFile: string | null | undefined,
  record: Pick<RenderRecord, 'remotionRenderId' | 'bucketName' | 'frameRange'>,
): string {
  // Parts carry PCM audio, which makes Remotion write MKV: see handler.ts.
  const fallback = `renders/${record.remotionRenderId}/out.${record.frameRange ? 'mkv' : 'mp4'}`
  if (!outputFile) return fallback
  if (!/^https?:\/\//i.test(outputFile)) return outputFile
  try {
    const path = decodeURIComponent(new URL(outputFile).pathname).replace(/^\/+/, '')
    // Path-style URLs (s3.<region>.amazonaws.com/<bucket>/<key>) carry the
    // bucket as the first segment; virtual-hosted ones carry it in the host.
    return path.startsWith(`${record.bucketName}/`)
      ? path.slice(record.bucketName.length + 1)
      : path
  } catch {
    return fallback
  }
}

async function handleRemotionWebhook(
  request: BrokerRequest,
  deps: BrokerDeps,
): Promise<BrokerResponse> {
  if (!deps.verifyRemotionSignature(request.body, request.headers)) {
    // Signature failures are alarm-worthy (section 12): possible probe.
    deps.log({ event: 'signature-rejected', source: 'remotion' })
    return { status: 401, body: { error: 'bad signature' } }
  }

  const parsed = RemotionWebhookSchema.safeParse(safeJson(request.body))
  if (!parsed.success) {
    // Verified-but-unreadable: log loudly, 200 quietly — a 4xx would only
    // make Remotion retry a payload that will never parse.
    deps.log({ event: 'webhook-unparseable', issues: issueList(parsed.error) })
    return { status: 200, body: { ok: true } }
  }
  const webhook = parsed.data

  const record = await deps.store.findByRemotionId(webhook.renderId)
  if (!record) {
    deps.log({ event: 'webhook-unknown-render', remotionRenderId: webhook.renderId })
    return { status: 200, body: { ok: true } }
  }

  if (await deps.store.isTombstoned(record.renderId)) {
    // Cancelled mid-flight (8.1): acknowledge, discard artefacts, and emit
    // NOTHING — the Inngest run is already gone.
    await deps.remotion.discard(record.remotionRenderId, record.bucketName)
    await deps.store.putRender({ ...record, status: 'cancelled' })
    deps.log({ event: 'webhook-tombstoned', renderId: record.renderId })
    return { status: 200, body: { ok: true } }
  }

  if (webhook.type === 'success') {
    const outputS3Key = outputKeyFrom(webhook.outputFile, record)
    const costUsd = webhook.costs?.estimatedCost ?? undefined
    await deps.store.putRender({
      ...record,
      status: 'completed',
      outputS3Key,
      ...(costUsd !== undefined ? { costUsd } : {}),
    })
    await deps.postCallback({
      source: 'broker',
      projectId: record.projectId,
      renderId: record.renderId,
      kind: record.kind,
      result: 'completed',
      outputS3Key,
      ...(costUsd !== undefined ? { costUsd } : {}),
    })
  } else {
    const reason = webhook.type === 'timeout' ? 'timeout' : 'error'
    const message = webhook.errors?.[0]?.message ?? `render ${reason}`
    await deps.store.putRender({ ...record, status: 'failed', message })
    await deps.postCallback({
      source: 'broker',
      projectId: record.projectId,
      renderId: record.renderId,
      kind: record.kind,
      result: 'failed',
      reason,
      message,
    })
  }

  deps.log({ event: 'webhook-normalised', renderId: record.renderId, type: webhook.type })
  return { status: 200, body: { ok: true } }
}

async function handleMediaDispatch(
  request: BrokerRequest,
  pathKind: MediaJob['kind'],
  deps: BrokerDeps,
): Promise<BrokerResponse> {
  const parsed = MediaJobSchema.safeParse(safeJson(request.body))
  if (!parsed.success) {
    return { status: 400, body: { error: 'invalid media job', issues: issueList(parsed.error) } }
  }
  if (parsed.data.kind !== pathKind) {
    return {
      status: 400,
      body: { error: `job kind ${parsed.data.kind} does not match route /media/${pathKind}` },
    }
  }
  await deps.dispatchMediaJob(parsed.data)
  deps.log({ event: 'media-dispatched', jobId: parsed.data.jobId, kind: parsed.data.kind })
  return {
    status: 202,
    body: { jobId: parsed.data.jobId, kind: parsed.data.kind, status: 'dispatched' },
  }
}

// ---------------------------------------------------------------------------

function safeJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

function issueList(error: { issues: { path: PropertyKey[]; message: string }[] }): string[] {
  return error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}
