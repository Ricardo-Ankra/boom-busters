'use server'

import {
  channelForProject,
  getLatestScript,
  getProject,
  getRender,
  getShort,
  latestTimeline,
  updateShort,
} from '@boom-busters/db'
import {
  buildShortRewriteRequest,
  buildTeaserRequest,
  mockProvidersEnabled,
  mockShortRewrite,
  parseTeaserRewrite,
  REWRITE_NOTE_MAX,
  tensionFromOutline,
} from '@boom-busters/providers'
import {
  BudgetExceededError,
  OutlineSchema,
  PointScriptRecordSchema,
  serialiseError,
  teaserTextHash,
  TeaserFetchesRecordSchema,
  TeaserScriptRecordSchema,
  TeaserShotsRecordSchema,
  TeaserVoiceRecordSchema,
  TimelineSchema,
  TimelineSlotSchema,
  UlidSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  TeaserFetchesRecord,
  TeaserFetchState,
  TeaserShotsRecord,
} from '@boom-busters/schemas'
import {
  compileTeaserMaster,
  segmentInMaster,
  STALE_EXCERPT,
  TEASER_CHAPTER_ID,
} from '@boom-busters/timeline'
import type { TeaserParagraphAudio } from '@boom-busters/timeline'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { requireCompleteBible } from '@/inngest/lib/channel'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { db } from '@/lib/db'
import { presignPictureUpload, storePictureUpload } from '@/lib/picture-upload'
import { overShortLength, shortLengthMessage, shortRuntimeMs } from '@/lib/short-length'
import { slotFromTeaserCandidate } from '@/lib/teaser-fetch'
import { inngest } from '@/inngest/client'
import { events } from '@/inngest/events'

/**
 * The Shorts screen's actions (build spec section 11.3): edit a card's
 * metadata, toggle its ending, tick the related-link checklist, and ask for
 * a (re-)render. Scheduling is NOT here — that is the Publish screen (M7.7).
 * The related-link chip is bookkeeping, not a scheduling precondition
 * (decision 226): the Publish screen also calls `setShortRelatedLink` from
 * its post-upload reminder.
 */

export interface ActionResult {
  ok: boolean
  error?: string
}

/**
 * How long a beat's `fetching` state refuses a second request (decision 234).
 * Long enough to outlive the runner's retries on a slow provider; short
 * enough that a runner that vanished without writing its failure cannot lock
 * the beat for good.
 */
const TEASER_FETCH_COOLDOWN_MS = 10 * 60 * 1000

async function requireOwner(): Promise<void> {
  const session = await auth()
  if (!session?.user?.email) throw new Error('Not signed in')
}

async function loadShort(shortId: string) {
  if (!UlidSchema.safeParse(shortId).success) return undefined
  return getShort(db, shortId)
}

/**
 * Whether the card's current render is still moving (decision 234). The
 * runner points `renderId` at its row the moment one is queued, so this is
 * the truth a re-render or re-assemble must check before spending again;
 * the runner's singleton covers the seconds before that pointer lands.
 */
async function renderStillMoving(short: { renderId: string | null }): Promise<boolean> {
  if (!short.renderId) return false
  const render = await getRender(db, short.renderId)
  if (!render) return false
  return ['queued', 'invoking', 'rendering', 'qc'].includes(render.status)
}

export async function updateShortDetails(
  shortId: string,
  details: { title: string; description: string },
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }

  const title = details.title.trim()
  if (title === '') return { ok: false, error: 'A Short needs a title.' }
  if (title.length > 100) {
    // YouTube truncates at 100 characters; storing more would publish less.
    return { ok: false, error: 'YouTube titles are limited to 100 characters.' }
  }

  await updateShort(db, shortId, { title, description: details.description.trim() })
  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/**
 * The ending is part of what gets rendered, so changing it makes the last
 * render a render of something else: the card's pointer is nulled and the
 * card offers "Render" again. The old render row keeps existing — the money
 * it cost is still real.
 */
export async function setShortEnding(
  shortId: string,
  ending: 'loop' | 'cta',
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.ending === ending) return { ok: true }

  await updateShort(db, shortId, { ending, renderId: null })
  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/**
 * Burned-in captions on or off for one Short (decision 326). Captions are
 * part of the picture, so the rule is the ending's: the last render is of
 * the other setting, its pointer is nulled, and the card offers Render.
 */
export async function setShortCaptions(shortId: string, on: boolean): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.captions === on) return { ok: true }

  await updateShort(db, shortId, { captions: on, renderId: null })
  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

export async function setShortRelatedLink(
  shortId: string,
  checked: boolean,
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }

  await updateShort(db, shortId, { relatedLinkChecked: checked })
  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/**
 * The teaser studio's script save (decisions 227, 230). Edits are stored on
 * the row and the render pointer is nulled — the last render is a render of
 * the old words, the same rule the ending toggle lives by. Nothing is
 * re-voiced here: Voice the script spends, a Save never does.
 */
export async function saveTeaserScript(
  shortId: string,
  paragraphs: { text: string; chapterIndex: number }[],
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.kind !== 'teaser') {
    return { ok: false, error: 'Only a teaser has an editable script.' }
  }

  const stored = TeaserScriptRecordSchema.safeParse(short.teaserScript)
  const record = TeaserScriptRecordSchema.safeParse({
    title: stored.success ? stored.data.title : short.title.slice(0, 90),
    paragraphs,
    scriptVersion: stored.success ? stored.data.scriptVersion : 1,
  })
  if (!record.success) {
    return {
      ok: false,
      error:
        'That script does not fit a teaser — 2 to 5 beats, each 10 to 400 characters, read aloud.',
    }
  }

  await updateShort(db, shortId, {
    teaserScript: record.data as unknown as Record<string, unknown>,
    renderId: null,
  })
  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

export type TeaserRewriteResult =
  { ok: true; paragraphs: { text: string; chapterIndex: number }[] } | { ok: false; error: string }

/**
 * Ask the teaser writer for a rewrite of the stored script on the owner's note
 * (decision 478): one beat (`target`) or every beat (`null`). The beats keep
 * their number and chapters, because the shot picks are stored per beat. It
 * never writes: the studio saves the proposal through `saveTeaserScript` only
 * when the owner accepts it.
 */
export async function rewriteTeaserScript(
  shortId: string,
  note: string,
  target: number | null,
): Promise<TeaserRewriteResult> {
  await requireOwner()
  if (note.length > REWRITE_NOTE_MAX) {
    return { ok: false, error: `A note is limited to ${REWRITE_NOTE_MAX} characters.` }
  }
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.kind !== 'teaser') return { ok: false, error: 'Only a teaser has this script.' }
  const stored = TeaserScriptRecordSchema.safeParse(short.teaserScript)
  if (!stored.success) return { ok: false, error: 'This teaser has no stored script to rewrite.' }
  const current = stored.data.paragraphs
  if (target !== null && (!Number.isInteger(target) || target < 0 || target >= current.length)) {
    return { ok: false, error: 'That beat is not in the stored script.' }
  }

  const latest = await getLatestScript(db, short.projectId)
  if (!latest) return { ok: false, error: 'There is no long-form script to write from.' }
  const chapters = latest.chapters.map((chapter) => ({
    index: chapter.index,
    title: chapter.title,
    contentMd: chapter.contentMd,
  }))
  const outline = OutlineSchema.safeParse(latest.script.outline)
  const tension = outline.success ? tensionFromOutline(outline.data) : undefined

  try {
    // Read here, in the action that builds the request, before any mock branch.
    const bible = requireCompleteBible(await channelForProject(db, short.projectId))
    if (mockProvidersEnabled()) {
      return { ok: true, paragraphs: mockShortRewrite(current, target) }
    }
    const project = await getProject(db, short.projectId)
    const answer = await callForAnswer({
      request: buildShortRewriteRequest({
        base: buildTeaserRequest({
          bible,
          caseTitle: project?.title ?? '',
          chapters,
          ...(tension ? { tension } : {}),
        }),
        current: stored.data,
        note,
        target,
        keepShape: true,
      }),
      parse: (text, repair) =>
        parseTeaserRewrite(text, { current, target, chapterCount: chapters.length }, repair),
      complete: completeForProject(short.projectId),
    })
    if (!answer.ok) return { ok: false, error: `The rewrite stopped: ${answer.issue}` }
    return { ok: true, paragraphs: answer.value }
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return { ok: false, error: `The project budget stopped the rewrite: ${error.message}` }
    }
    console.error('[teaser] rewrite failed', serialiseError(error))
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'The rewrite call failed.',
    }
  }
}

/** Ask the voice runner to synthesise the stored script's beats (decision 230). */
export async function rebuildTeaser(shortId: string): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.kind !== 'teaser') {
    return { ok: false, error: 'Only a teaser can be voiced here — excerpts slice the master.' }
  }

  try {
    await inngest.send(
      events.teaserRebuildRequested.create({ projectId: short.projectId, shortId }),
    )
  } catch (error) {
    console.error('[teaser] could not request the voicing', error)
    return { ok: false, error: 'Could not reach Inngest to start the voicing.' }
  }

  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/**
 * Choose (or clear) one beat's shot (decision 230). A full slot snapshot is
 * stored, never an index — a re-assembled master reorders its slots, and an
 * index would silently point the choice at other footage. Free: choices take
 * effect at Assemble & render.
 */
export async function saveTeaserShot(
  shortId: string,
  beatIndex: number,
  slot: unknown | null,
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.kind !== 'teaser') return { ok: false, error: 'Only a teaser has a shot picker.' }
  if (!Number.isInteger(beatIndex) || beatIndex < 0 || beatIndex > 4) {
    return { ok: false, error: 'Unknown beat.' }
  }

  const chosen = slot === null ? null : TimelineSlotSchema.safeParse(slot)
  if (chosen !== null && !chosen.success) {
    return { ok: false, error: 'That is not a slot this master ever resolved.' }
  }

  const stored = TeaserShotsRecordSchema.safeParse(short.teaserShots)
  const choices = stored.success ? [...stored.data.choices] : []
  while (choices.length <= beatIndex) choices.push(null)
  choices[beatIndex] = chosen === null ? null : chosen.data

  const record: TeaserShotsRecord = { choices }
  await updateShort(db, shortId, {
    teaserShots: record as unknown as Record<string, unknown>,
  })
  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/**
 * The studio's final act (decision 230): compile the mini master from the
 * stored voice and shot choices — free and synchronous, no vendor touched —
 * then queue the render. Refuses in words when the voice is missing or has
 * fallen behind the script, because assembling stale audio would bake the
 * old words into a new cut.
 */
export async function assembleTeaser(shortId: string): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.kind !== 'teaser') return { ok: false, error: 'Only a teaser assembles here.' }

  // Re-assembling while the current cut renders would null the pointer the
  // card is tracking and queue a second spend (decision 234).
  if (await renderStillMoving(short)) {
    return { ok: false, error: 'This teaser is already rendering. The card updates as it moves.' }
  }

  const script = TeaserScriptRecordSchema.safeParse(short.teaserScript)
  if (!script.success) {
    return {
      ok: false,
      error: 'This teaser has no stored script yet — Voice the script first; it writes one.',
    }
  }
  const voice = TeaserVoiceRecordSchema.safeParse(short.teaserVoice)
  if (!voice.success) {
    return { ok: false, error: 'The beats are not voiced yet — Voice the script first.' }
  }
  const current = script.data.paragraphs.map((paragraph) => teaserTextHash(paragraph.text))
  const voicedHashes = voice.data.beats.map((beat) => beat.textHash)
  if (
    current.length !== voicedHashes.length ||
    current.some((hash, index) => hash !== voicedHashes[index])
  ) {
    return {
      ok: false,
      error: 'The script has changed since it was voiced — Voice the script again first.',
    }
  }

  const timelineRow = await latestTimeline(db, short.projectId)
  if (!timelineRow) {
    return { ok: false, error: 'There is no master timeline to lift visuals from.' }
  }

  const shots = TeaserShotsRecordSchema.safeParse(short.teaserShots)
  const paragraphs: TeaserParagraphAudio[] = script.data.paragraphs.map((paragraph, index) => ({
    text: paragraph.text,
    chapterIndex: paragraph.chapterIndex,
    r2Key: voice.data.beats[index]!.r2Key,
    durationMs: voice.data.beats[index]!.durationMs,
    wordTimings: voice.data.beats[index]!.wordTimings,
  }))

  try {
    const teaserTimeline = compileTeaserMaster({
      master: TimelineSchema.parse(timelineRow.json),
      paragraphs,
      ...(shots.success ? { chosen: shots.data.choices } : {}),
    })
    await updateShort(db, shortId, {
      sourceTimeline: teaserTimeline as unknown as Record<string, unknown>,
      segmentRef: {
        chapterId: TEASER_CHAPTER_ID,
        fromParagraph: 0,
        toParagraph: paragraphs.length - 1,
      },
      // The old render is a render of the old cut.
      renderId: null,
    })
  } catch (error) {
    if (error instanceof ValidationError) {
      return { ok: false, error: `The teaser could not be assembled: ${error.message}` }
    }
    throw error
  }

  try {
    await inngest.send(events.shortsRenderRequested.create({ projectId: short.projectId, shortId }))
  } catch (error) {
    console.error('[teaser] could not request the render', error)
    return {
      ok: false,
      error: 'The cut is saved, but Inngest could not be reached to start the render.',
    }
  }

  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/**
 * Whether the runner is still at work on a beat. The cooldown is the escape
 * hatch for a runner that died without a trace, since a record with no
 * timestamp predates the guard and may retry (decision 234).
 */
function beatFetching(state: TeaserFetchState | null | undefined): boolean {
  if (state?.state !== 'fetching') return false
  const startedAt = state.startedAt ? Date.parse(state.startedAt) : Number.NaN
  return Number.isFinite(startedAt) && Date.now() - startedAt < TEASER_FETCH_COOLDOWN_MS
}

/**
 * Ask for one beat's new material or a fetched pick (decision 231): mark the
 * beat as fetching so the studio shows words immediately, then hand the op to
 * the teaser-shot-fetcher. Stock searches and ingests are free; a still
 * generation spends inside the runner's cost guard, and the UI's confirm
 * carries the estimate.
 */
async function requestTeaserFetch(
  shortId: string,
  beatIndex: number,
  op:
    | { op: 'stock'; query: string }
    | { op: 'still'; prompt: string }
    | { op: 'ingest'; candidateId: string },
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }
  if (short.kind !== 'teaser') return { ok: false, error: 'Only a teaser fetches new shots.' }

  const script = TeaserScriptRecordSchema.safeParse(short.teaserScript)
  if (!script.success || script.data.paragraphs[beatIndex] === undefined) {
    return { ok: false, error: 'There is no such beat. Save the script first.' }
  }

  // The state is written BEFORE the event: the studio must show "fetching"
  // words on the very next render, not whenever the runner gets scheduled.
  const parsed = TeaserFetchesRecordSchema.safeParse(short.teaserFetches)
  const beats = parsed.success ? [...parsed.data.beats] : []
  while (beats.length <= beatIndex) beats.push(null)
  const stored = beats[beatIndex] ?? { state: null, candidates: [] }

  // One request per beat at a time (decision 234). A beat already fetching
  // refuses a second ask rather than double-spending or double-writing.
  if (beatFetching(stored.state)) {
    return {
      ok: false,
      error: `Beat ${beatIndex + 1} is already fetching. Its results land in a moment.`,
    }
  }

  const state: TeaserFetchState = {
    state: 'fetching',
    what: op.op,
    startedAt: new Date().toISOString(),
  }
  beats[beatIndex] = { ...stored, state }
  const record: TeaserFetchesRecord = { beats }
  await updateShort(db, shortId, {
    teaserFetches: record as unknown as Record<string, unknown>,
  })

  try {
    await inngest.send(
      events.teaserShotsRequested.create({
        projectId: short.projectId,
        shortId,
        beatIndex,
        ...op,
      }),
    )
  } catch (error) {
    console.error('[teaser] could not request the shot fetch', error)
    // Undo the optimistic state: nothing is coming.
    beats[beatIndex] = { ...stored, state: stored.state }
    await updateShort(db, shortId, {
      teaserFetches: { beats } as unknown as Record<string, unknown>,
    })
    return { ok: false, error: 'Could not reach Inngest to start the fetch.' }
  }

  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}

/** Search the stock providers for one beat: free, and results replace the last search. */
export async function fetchTeaserShotOptions(
  shortId: string,
  beatIndex: number,
  query: string,
): Promise<ActionResult> {
  const trimmed = query.trim()
  if (trimmed.length < 2 || trimmed.length > 200) {
    return { ok: false, error: 'A search needs 2 to 200 characters.' }
  }
  if (!Number.isInteger(beatIndex) || beatIndex < 0 || beatIndex > 4) {
    return { ok: false, error: 'Unknown beat.' }
  }
  return requestTeaserFetch(shortId, beatIndex, { op: 'stock', query: trimmed })
}

/** Generate a still for one beat: paid; the runner's cost guard holds the ceiling. */
export async function generateTeaserStill(
  shortId: string,
  beatIndex: number,
  prompt: string,
): Promise<ActionResult> {
  const trimmed = prompt.trim()
  if (trimmed.length < 4 || trimmed.length > 2000) {
    return { ok: false, error: 'A generation prompt needs 4 to 2000 characters.' }
  }
  if (!Number.isInteger(beatIndex) || beatIndex < 0 || beatIndex > 4) {
    return { ok: false, error: 'Unknown beat.' }
  }
  return requestTeaserFetch(shortId, beatIndex, { op: 'still', prompt: trimmed })
}

/**
 * Pick a fetched stock option whose bytes are not ours yet: the runner
 * ingests them into R2 and stores the slot as the beat's choice. Fetched
 * options that already hold bytes (generated stills, mock mode, re-picks)
 * never come here; the studio saves their pre-built slot via
 * `saveTeaserShot` instead.
 */
export async function pickFetchedTeaserShot(
  shortId: string,
  beatIndex: number,
  candidateId: string,
): Promise<ActionResult> {
  if (candidateId.trim() === '') return { ok: false, error: 'Unknown option.' }
  if (!Number.isInteger(beatIndex) || beatIndex < 0 || beatIndex > 4) {
    return { ok: false, error: 'Unknown beat.' }
  }
  return requestTeaserFetch(shortId, beatIndex, { op: 'ingest', candidateId })
}

// ---------------------------------------------------------------------------
// The owner's own picture (decision 562)
// ---------------------------------------------------------------------------

/** The teaser, when the beat is one of its stored script's. */
async function uploadBeat(
  shortId: string,
  beatIndex: number,
): Promise<{ short: NonNullable<Awaited<ReturnType<typeof loadShort>>> } | { error: string }> {
  const short = await loadShort(shortId)
  if (!short) return { error: 'Unknown Short' }
  if (short.kind !== 'teaser') return { error: 'Only a teaser has beats to upload for.' }
  const script = TeaserScriptRecordSchema.safeParse(short.teaserScript)
  if (
    !Number.isInteger(beatIndex) ||
    !script.success ||
    script.data.paragraphs[beatIndex] === undefined
  ) {
    return { error: 'There is no such beat. Save the script first.' }
  }
  return { short }
}

/** Upload a picture for one beat, step one: a presigned PUT (see `lib/picture-upload`). */
export async function createTeaserUpload(
  shortId: string,
  beatIndex: number,
  file: { fileType: string; fileSize: number; contentHash: string },
): Promise<ActionResult & { url?: string }> {
  await requireOwner()
  const target = await uploadBeat(shortId, beatIndex)
  if ('error' in target) return { ok: false, error: target.error }
  return presignPictureUpload(target.short.projectId, file)
}

/**
 * Upload a picture for one beat, step two: the stored picture joins the
 * beat's new-shot strip as an upload and becomes the beat's shot, as a pick
 * does. Refused while the runner is at work on the beat, which would write
 * the beat's strip over it. Free: the cut changes at Assemble & render.
 */
export async function finaliseTeaserUpload(
  shortId: string,
  beatIndex: number,
  file: {
    fileType: string
    fileName: string
    contentHash: string
    width?: number
    height?: number
  },
): Promise<ActionResult> {
  await requireOwner()
  const target = await uploadBeat(shortId, beatIndex)
  if ('error' in target) return { ok: false, error: target.error }
  const fetchingRefusal = {
    ok: false,
    error: `Beat ${beatIndex + 1} is fetching. Upload again once its results land.`,
  }
  const before = TeaserFetchesRecordSchema.safeParse(target.short.teaserFetches)
  if (before.success && beatFetching(before.data.beats[beatIndex]?.state)) return fetchingRefusal

  const stored = await storePictureUpload(target.short.projectId, file)
  if (!stored.ok) return stored
  const { candidate } = stored
  const slot = slotFromTeaserCandidate(candidate, { mocked: mockProvidersEnabled() })
  if (!slot) return { ok: false, error: 'That picture could not become a timeline shot.' }

  // Read again just before writing, as the runner's own writes do: the
  // storage round trip is the slow part, and a fetch may have started.
  const fresh = await getShort(db, shortId)
  if (!fresh) return { ok: false, error: 'Unknown Short' }
  const fetches = TeaserFetchesRecordSchema.safeParse(fresh.teaserFetches)
  const beats = fetches.success ? [...fetches.data.beats] : []
  while (beats.length <= beatIndex) beats.push(null)
  const beat = beats[beatIndex] ?? { state: null, candidates: [] }
  if (beatFetching(beat.state)) return fetchingRefusal
  // The same file again replaces its own entry; the strip keeps its newest 40.
  const candidates = [
    ...beat.candidates.filter((entry) => entry.id !== candidate.id),
    candidate,
  ].slice(-40)
  beats[beatIndex] = { ...beat, candidates }

  const shots = TeaserShotsRecordSchema.safeParse(fresh.teaserShots)
  const choices = shots.success ? [...shots.data.choices] : []
  while (choices.length <= beatIndex) choices.push(null)
  choices[beatIndex] = slot

  const fetchRecord: TeaserFetchesRecord = { beats }
  const shotRecord: TeaserShotsRecord = { choices }
  await updateShort(db, shortId, {
    teaserFetches: fetchRecord as unknown as Record<string, unknown>,
    teaserShots: shotRecord as unknown as Record<string, unknown>,
  })
  revalidatePath(`/projects/${fresh.projectId}`)
  return { ok: true }
}

/**
 * Ask for a Short's (re-)render. A point Short over the rule book's longest
 * runtime is refused in words unless the owner pressed "Render anyway"
 * (`overLength`, decision 500).
 */
export async function requestShortRender(
  shortId: string,
  options: { overLength?: boolean } = {},
): Promise<ActionResult> {
  await requireOwner()
  const short = await loadShort(shortId)
  if (!short) return { ok: false, error: 'Unknown Short' }

  if (await renderStillMoving(short)) {
    return { ok: false, error: 'This Short is already rendering. The card updates as it moves.' }
  }

  if (short.kind === 'point' && options.overLength !== true) {
    const source = TimelineSchema.safeParse(short.sourceTimeline)
    const runtimeMs = source.success ? shortRuntimeMs(source.data) : null
    const script = PointScriptRecordSchema.safeParse(short.pointScript)
    const format = script.success ? script.data.format : undefined
    if (runtimeMs !== null && overShortLength(runtimeMs, format)) {
      return { ok: false, error: shortLengthMessage(runtimeMs, format) }
    }
  }

  // An excerpt cut from an earlier script (decision 300): the master was
  // rebuilt without its narration, and a run would only fail at compile.
  if (short.kind === 'excerpt') {
    const timelineRow = await latestTimeline(db, short.projectId)
    const master = timelineRow ? TimelineSchema.safeParse(timelineRow.json) : null
    if (master?.success && !segmentInMaster(master.data, short.segmentRef)) {
      return { ok: false, error: STALE_EXCERPT }
    }
  }

  try {
    await inngest.send(events.shortsRenderRequested.create({ projectId: short.projectId, shortId }))
  } catch (error) {
    console.error('[shorts] could not request a render', error)
    return { ok: false, error: 'Could not reach Inngest to start the render.' }
  }

  revalidatePath(`/projects/${short.projectId}`)
  return { ok: true }
}
