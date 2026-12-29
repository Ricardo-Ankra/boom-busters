import {
  channelForProject,
  getLatestScript,
  getProject,
  insertShort,
  isMockKey,
  listCastMembers,
  listProjectSets,
  MOCK_KEY_PREFIX,
  shortForPoint,
  updateShort,
} from '@boom-busters/db'
import {
  CLIPPED_END_DBFS,
  encodeWav,
  fadeWavEnd,
  mockNarrationPcm,
  mockPointPlan,
  mockPointScript,
  mockProvidersEnabled,
  NARRATION_SAMPLE_RATE,
  wavEndLevelDbfs,
} from '@boom-busters/providers'
import type {
  PlanLibraryEntry,
  PlannedPointShot,
  PointPlanCast,
  Repair,
} from '@boom-busters/providers'
import {
  BudgetExceededError,
  PAINTED_NO_STOCK_REFUSAL,
  PointFetchesRecordSchema,
  PointPlanRecordSchema,
  PointScriptRecordSchema,
  PointVoiceRecordSchema,
  serialiseError,
  splitParagraphs,
  stripNarrationMarkup,
  teaserTextHash,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  CastMode,
  ColdRead,
  PointFetchesRecord,
  PointPending,
  PointPlanRecord,
  PointPlanShot,
  PointScript,
  PointScriptRecord,
  PointVoiceParagraph,
  PointVoiceRecord,
  ShortFormat,
  ShortPictures,
  SlotCandidate,
  TalkingPoint,
  Timeline,
  TimelineSlot,
  WordTiming,
} from '@boom-busters/schemas'
import {
  checkShortRules,
  compileShortMaster,
  isCommentary,
  layoutPointNarration,
  masterChapterIds,
  pacePointShots,
  POINT_CHAPTER_ID,
} from '@boom-busters/timeline'
import type { PointParagraphAudio, ResolvedPointShot, RuleFinding } from '@boom-busters/timeline'
import { NonRetriableError } from 'inngest'
import { completeForProject } from '@/lib/answer-call'
import { db } from '@/lib/db'
import { planPointShotsWith, writePointScriptWith } from '@/lib/point-answers'
import { pointWriterInput } from './point-writer-input'
import { getObjectBytes, putObject, takeStorage } from '@/lib/storage'
import { ingestCandidateBytes } from '@/lib/stock-ingest'
import { slotFromTeaserCandidate } from '@/lib/teaser-fetch'
import { synthesise } from '@/lib/tts'
import { resolveVoiceSpeed } from '@/lib/voice-speed'
import {
  fetchStockCandidates,
  generateStillCandidates,
  requireVisualKeys,
} from '@/lib/visual-assets'
import type { StepBridgeJob } from './bridge-jobs'
import { requireCompleteBible } from './channel'
import { budgetGateData } from './gates'
import { speedSuffix, stretchPointParagraph } from './point-voice-speed'

/**
 * A point Short's build steps (playbook Shorts design 3.4), shared by the
 * point-short-runner (which builds one per approved talking point) and the
 * Short studio's runner (which redoes a voice or a plan). One implementation,
 * so the two can never disagree about an idempotency key or an audio key:
 * that agreement is what makes a re-voice re-serve unchanged paragraphs for
 * free, the rule `teaser-build.ts` keeps for the teaser.
 *
 * Every function here is meant to run inside one Inngest step. Nothing a later
 * step relies on is read outside a step, and nothing is compared to a stored
 * row by `JSON.stringify` (step data comes back with its keys sorted).
 */

/** The bridge's arrow label (design 4.6). */
export const BRIDGE_LABEL = 'Full video'

/** How many stock results a fetched shot's pool keeps, as the teaser's strip does. */
const STOCK_KEPT = 12

/** The record caps `PointFetchesRecordSchema` holds. */
const FETCH_POOL_MAX = 60

// ---------------------------------------------------------------------------
// The long form's numbered library (design 5.1)
// ---------------------------------------------------------------------------

const BRIEF_MAX = 160

function clip(text: string, max = BRIEF_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`
}

/** What a slot shows, in a line. Slots carry no brief, so this reads the payload. */
function describePayload(slot: TimelineSlot): string {
  const payload = slot.payload
  switch (payload.kind) {
    case 'headline':
      return clip(`${payload.outlet}: "${payload.headline}"`)
    case 'social':
      return clip(`${payload.authorName} (@${payload.handle}): ${payload.text}`)
    case 'chart':
      return clip(`${payload.chartKind} chart. ${payload.takeaway}`)
    case 'map':
      return `map of ${payload.locations.length} place${payload.locations.length === 1 ? '' : 's'}`
    case 'graphic':
      return 'a composed graphic'
    case 'graphic-code':
      return clip(payload.title || 'a composed graphic')
    case 'video':
      return `${slot.type} footage`
    case 'image':
      return `${slot.type} image`
  }
}

/**
 * The master's slots as a numbered library for one plan call. `entries[i].ref`
 * is `i` and `slots[i]` is the full snapshot, so a planned
 * `{ kind: 'library', ref }` is `slots[ref]` and nothing else: the number is
 * valid for the one master this was built from (design 5.1).
 */
export function planLibrary(
  master: Timeline,
  script: { chapters: readonly { index: number; contentMd: string }[] },
): { entries: PlanLibraryEntry[]; slots: TimelineSlot[] } {
  const chapterIds = masterChapterIds(master)
  const segments = [...master.narration].sort((a, b) => a.startMs - b.startMs)
  // Footage the film only discusses never travels into a Short (decision 582).
  const slots = master.slots.filter((slot) => !isCommentary(slot))

  const entries = slots.map((slot, ref): PlanLibraryEntry => {
    const segment =
      [...segments].reverse().find((candidate) => candidate.startMs <= slot.startMs) ?? segments[0]
    const chapterIndex = segment ? Math.max(0, chapterIds.indexOf(segment.chapterId)) : 0

    // The sentence it covered: the narration paragraph under the slot's start,
    // else the words the captions have there.
    const chapter = script.chapters.find((candidate) => candidate.index === chapterIndex)
    const paragraph =
      segment && chapter ? splitParagraphs(chapter.contentMd)[segment.paragraphIndex] : undefined
    const spoken = master.captions.words
      .filter(
        (word) => word.startMs >= slot.startMs && word.startMs < slot.startMs + slot.durationMs,
      )
      .map((word) => word.text)
      .join(' ')
    const covered = paragraph ? stripNarrationMarkup(paragraph) : spoken

    return {
      ref,
      type: slot.type,
      payloadKind: slot.payload.kind,
      covered: clip(covered),
      brief: describePayload(slot),
      chapterIndex,
    }
  })
  return { entries, slots }
}

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

export type PointWriteResult =
  | {
      ok: true
      script: PointScript
      scriptVersion: number
      repairs: Repair[]
      /**
       * What the script was written under, for a later step to store with it. A
       * result replayed from before there were formats has neither field.
       */
      format?: ShortFormat
      coldRead?: ColdRead
    }
  | { ok: false; gate: Record<string, unknown> }
  | { ok: false; skipped: string }

/**
 * Write one point's script on the answer helper (decision 293): at most two
 * calls, the second told what was wrong. Two refused answers skip the Short
 * with the reason; the budget keeps its gate; a provider outage is thrown so
 * Inngest retries the step instead of skipping a Short a passing outage cost.
 * The notices are the caller's, written once the row exists.
 */
export async function writePointScript(
  projectId: string,
  point: TalkingPoint,
  /**
   * The step's bridge job (decision 495): a `BridgeAnswerPending` is thrown
   * on for the step to hand back as still writing, never read as a skip.
   */
  job?: StepBridgeJob,
): Promise<PointWriteResult> {
  const latest = await getLatestScript(db, projectId)
  if (!latest) return { ok: false, skipped: 'there is no script to write a Short from' }
  const format = point.format ? { format: point.format } : {}

  // Read here, inside the step, before any mock branch: an incomplete frozen bible sends nothing.
  const input = await pointWriterInput(projectId, point)
  if (mockProvidersEnabled()) {
    return {
      ok: true,
      script: mockPointScript(point),
      scriptVersion: latest.script.version,
      repairs: [],
      ...format,
    }
  }

  try {
    const written = await writePointScriptWith(
      completeForProject(projectId, {}, job),
      input,
      input.chapters.length,
    )
    return {
      ok: true,
      script: written.script,
      scriptVersion: latest.script.version,
      repairs: written.repairs,
      ...format,
    }
  } catch (error) {
    if (error instanceof BudgetExceededError) return { ok: false, gate: budgetGateData(error) }
    // A stopped answer (two refusals, a rejected key) is a skip, not a retry.
    if (error instanceof NonRetriableError) {
      return { ok: false, skipped: `its script could not be written: ${error.message}` }
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

/**
 * The paragraph's synthesis identity: same project, Short, version, position
 * and TEXT re-serves the earlier purchase (the text rides as a hash, not a
 * length, as the teaser's does).
 */
export function pointParagraphIdempotencyKey(
  projectId: string,
  shortKey: string,
  scriptVersion: number,
  index: number,
  text: string,
): string {
  return `point:${projectId}:${shortKey}:${scriptVersion}:${index}:${teaserTextHash(text)}`
}

/**
 * Where a paragraph's audio lives. The text hash is part of the key: a studio
 * edit keeps the script version, so without it Re-voice would overwrite audio
 * an existing timeline or an in-flight render still reads.
 */
export function pointParagraphR2Key(
  projectId: string,
  shortKey: string,
  scriptVersion: number,
  index: number,
  text: string,
): string {
  return `boom-busters/voice/${projectId}/point/${shortKey}/v${scriptVersion}-${index}-${teaserTextHash(text)}.wav`
}

/**
 * What a voiced paragraph hands back. The fields after `wordTimings` are the
 * speed (decision 548) and the source the speed was made from; a result
 * replayed from before them has none, so a reader copies them only when present.
 */
export type PointVoiceResult =
  | {
      ok: true
      r2Key: string
      durationMs: number
      wordTimings: WordTiming[] | null
      speed?: number
      sourceR2Key?: string
      sourceDurationMs?: number
      sourceWordTimings?: WordTiming[] | null
      /** Both takes stopped mid-sound, so the one kept was faded out. */
      clippedEnd?: true
    }
  | { ok: false; gate: Record<string, unknown> }
  | { ok: false; skipped: string }

/** The stored paragraph a voiced result makes, copying the speed fields only when it has them. */
export function voicedParagraph(
  text: string,
  spoken: Extract<PointVoiceResult, { ok: true }>,
): PointVoiceParagraph {
  return {
    textHash: teaserTextHash(text),
    r2Key: spoken.r2Key,
    durationMs: spoken.durationMs,
    wordTimings: spoken.wordTimings,
    ...(spoken.speed !== undefined ? { speed: spoken.speed } : {}),
    ...(spoken.sourceR2Key !== undefined ? { sourceR2Key: spoken.sourceR2Key } : {}),
    ...(spoken.sourceDurationMs !== undefined ? { sourceDurationMs: spoken.sourceDurationMs } : {}),
    ...(spoken.sourceWordTimings !== undefined
      ? { sourceWordTimings: spoken.sourceWordTimings }
      : {}),
    ...(spoken.clippedEnd ? { clippedEnd: true } : {}),
  }
}

/** The speed a Short is voiced at: the project's own, else its format's, else the vendor's pace. */
async function pointVoiceSpeed(projectId: string): Promise<number> {
  const { format } = await channelForProject(db, projectId)
  const project = await getProject(db, projectId)
  return resolveVoiceSpeed(project ?? { voiceSpeed: null }, format)
}

/**
 * The take to keep of one paragraph. The voice vendor sometimes stops a take in
 * the middle of a sound, so such a take is bought once more, through the same
 * budget check. When both are clipped the quieter one is faded out. The take is
 * returned whole, so its audio, length and word times always agree. Mock audio
 * ends mid-tone, so it is not judged.
 */
async function takeWithCleanEnd(
  request: Parameters<typeof synthesise>[0],
  settings: Parameters<typeof synthesise>[1],
): Promise<{ narration: Awaited<ReturnType<typeof synthesise>>; clippedEnd?: true }> {
  const first = await synthesise(request, settings)
  if (mockProvidersEnabled()) return { narration: first }
  const firstLevel = wavEndLevelDbfs(first.wav)
  if (firstLevel <= CLIPPED_END_DBFS) return { narration: first }

  let kept = first
  try {
    const second = await synthesise(
      { ...request, idempotencyKey: `${request.idempotencyKey}:retake` },
      settings,
    )
    const secondLevel = wavEndLevelDbfs(second.wav)
    if (secondLevel <= CLIPPED_END_DBFS) return { narration: second }
    if (secondLevel < firstLevel) kept = second
  } catch (error) {
    // Refused or failed, the retake never loses the take already paid for;
    // `clippedEnd` on the paragraph is the record that it was faded.
    console.warn(
      `[point-voice] the retake of a clipped take was not bought: ${request.idempotencyKey}`,
      serialiseError(error),
    )
  }
  return { narration: { ...kept, wav: fadeWavEnd(kept.wav) }, clippedEnd: true }
}

/**
 * Synthesise one paragraph and store its audio; budget-gated like all TTS. The
 * vendor's own audio is stored at the plain key as the source, and a speed other
 * than 1 stores a stretched copy beside it. The speed is read here, inside the
 * step: a parked run replays old step results.
 */
export async function voicePointParagraph(input: {
  projectId: string
  shortKey: string
  scriptVersion: number
  index: number
  text: string
}): Promise<
  | (Extract<PointVoiceResult, { ok: true }> & {
      speed: number
      sourceR2Key: string
      sourceDurationMs: number
      sourceWordTimings: WordTiming[] | null
    })
  | Exclude<PointVoiceResult, { ok: true }>
> {
  const { projectId, shortKey, scriptVersion, index, text } = input
  try {
    const { settings } = await channelForProject(db, projectId)
    const speed = await pointVoiceSpeed(projectId)
    const { narration, clippedEnd } = await takeWithCleanEnd(
      {
        text,
        idempotencyKey: pointParagraphIdempotencyKey(
          projectId,
          shortKey,
          scriptVersion,
          index,
          text,
        ),
        projectId,
      },
      settings,
    )
    const stored = takeStorage() === 'r2'
    const mockKey = `${MOCK_KEY_PREFIX}voice/point-${projectId}-${shortKey}-${index}.wav`
    const sourceKey = stored
      ? (
          await putObject(
            pointParagraphR2Key(projectId, shortKey, scriptVersion, index, text),
            narration.wav,
            'audio/wav',
          )
        ).key
      : mockKey
    const sourceWordTimings = narration.wordTimings ?? null
    const copy = await stretchPointParagraph({
      sourceKey: stored ? sourceKey : null,
      wav: narration.wav,
      durationMs: narration.durationMs,
      wordTimings: sourceWordTimings,
      speed,
      mockKey: stored ? null : mockKey,
    })
    return {
      ok: true,
      r2Key: copy.r2Key,
      durationMs: copy.durationMs,
      wordTimings: copy.wordTimings,
      speed,
      sourceR2Key: sourceKey,
      sourceDurationMs: narration.durationMs,
      sourceWordTimings,
      ...(clippedEnd ? { clippedEnd } : {}),
    }
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return { ok: false, gate: budgetGateData(error) }
    }
    return {
      ok: false,
      skipped: `paragraph ${index + 1} could not be synthesised: ${String(serialiseError(error).message ?? 'unknown')}`,
    }
  }
}

/**
 * A digest of what was voiced, so a plan can say which voice it was made for.
 * A speed present and not 1 joins its paragraph's part; a paragraph at 1.00x,
 * with a `speed` or without, keeps the digest it always had.
 */
export function pointVoiceHash(voice: PointVoiceRecord): string {
  return teaserTextHash(
    [
      voice.scriptVersion,
      ...voice.paragraphs.map(
        (p) =>
          `${p.textHash}:${p.durationMs}:${p.r2Key}${
            p.speed !== undefined && p.speed !== 1 ? speedSuffix(p.speed) : ''
          }`,
      ),
    ].join('|'),
  )
}

/**
 * The script's paragraphs joined to their voiced audio. A voice that is not
 * the script's (a different count, or a paragraph whose text was edited since
 * it was voiced) cannot be cut, and says so rather than cutting the wrong words.
 */
export function pointParagraphAudio(
  script: PointScript,
  voice: PointVoiceRecord,
): PointParagraphAudio[] {
  if (voice.paragraphs.length !== script.paragraphs.length) {
    throw new ValidationError(
      `the voice has ${voice.paragraphs.length} paragraphs but the script has ${script.paragraphs.length}`,
      { field: 'voice' },
    )
  }
  return script.paragraphs.map((paragraph, index) => {
    const voiced = voice.paragraphs[index]!
    if (voiced.textHash !== teaserTextHash(paragraph.text)) {
      throw new ValidationError(
        `paragraph ${index + 1} was edited after it was voiced; voice it again`,
        { field: 'voice' },
      )
    }
    return {
      text: paragraph.text,
      phase: paragraph.phase,
      r2Key: voiced.r2Key,
      durationMs: voiced.durationMs,
      wordTimings: voiced.wordTimings,
    }
  })
}

// ---------------------------------------------------------------------------
// Shot plan
// ---------------------------------------------------------------------------

/**
 * What the planner is told in New for the Short: the cast, the sets and the numbered claims.
 * Graphics only is told the claims alone, since no shot shows a person or a set.
 */
interface NewPictureContext {
  cast: PointPlanCast[]
  sets: { name: string; look: string; layout?: string }[]
  /** Numbered 1..n, in the order `claimIds` indexes. */
  claims: { n: number; text: string }[]
  claimIds: string[]
  protagonist: string | null
}

async function newPictureContext(
  projectId: string,
  sourceChapters: readonly number[],
  pictures: 'new' | 'graphics',
  castMode: CastMode,
): Promise<NewPictureContext> {
  // Loaded lazily: point-claims reaches the graphic compiler (esbuild), which the studio
  // and Shorts review pages, importing this module for its pure helpers, must not bundle.
  const { pointGraphicContext } = await import('./point-claims')
  const [members, sets, context] = await Promise.all([
    pictures === 'new' ? listCastMembers(db, projectId) : [],
    pictures === 'new' ? listProjectSets(db, projectId) : [],
    pointGraphicContext(projectId, sourceChapters),
  ])
  return {
    // An invented film shows a real person only once the owner has cast them with a
    // portrait (decision 589); one without would be planned and then held back.
    cast: members
      .filter((m) => castMode !== 'invented' || m.kind === 'invented' || m.photos.length > 0)
      .map((m) => ({
        name: m.name,
        role: m.role,
        look: m.identityString,
        photographed: m.photos.length > 0,
        ...(m.kind === 'real' ? { real: true } : {}),
      })),
    sets: sets.map((s) => ({ name: s.name, look: s.look, layout: s.layout })),
    claims: context.claims.map((claim, i) => ({ n: i + 1, text: claim.text })),
    claimIds: context.claims.map((claim) => claim.id),
    protagonist: members.find((m) => m.channelCharacterId)?.name ?? null,
  }
}

/** The pending picture a planned source asks for, or null for a library reuse. */
function pendingFor(
  source: PlannedPointShot['source'],
  painted: boolean,
  context: NewPictureContext | null,
): PointPending | null {
  switch (source.kind) {
    case 'stock':
      return painted
        ? { kind: 'still', prompt: source.query }
        : { kind: 'stock', query: source.query }
    case 'still': {
      if (!context) return { kind: 'still', prompt: source.prompt }
      // The parser answers `depicts` as the model wrote it; store each cast member's own name.
      const norm = (text: string) => text.trim().toLowerCase()
      const depicts = (source.depicts ?? []).map(
        (name) => context.cast.find((c) => norm(c.name) === norm(name))?.name ?? name,
      )
      return {
        kind: 'still',
        prompt: source.prompt,
        ...(depicts.length > 0 ? { depicts } : {}),
        ...(source.set
          ? {
              set: context.sets.find((s) => norm(s.name) === norm(source.set!))?.name ?? source.set,
            }
          : {}),
      }
    }
    case 'graphic': {
      // The parser checked every number against the claims it was given, so none can miss.
      const claimIds = source.claims.map((n) => {
        const id = context?.claimIds[n - 1]
        if (id === undefined) throw new Error(`the plan cites claim ${n}, which does not exist`)
        return id
      })
      return { kind: 'graphic', idea: source.idea, claimIds, fallback: source.fallback }
    }
    default:
      return null
  }
}

export type PointPlanResult =
  | { ok: true; plan: PointPlanRecord; repairs: Repair[] }
  | { ok: false; gate: Record<string, unknown> }
  | { ok: false; skipped: string }

/**
 * Plan the shots over the voiced words and the master's numbered library.
 * Reuses are stored as full slot snapshots (design 5.1), so a re-assembled
 * master can never shift a Short's pictures. `sourceChapters` is the point's,
 * the chapters the planner is told to prefer.
 */
export async function planPointShots(
  projectId: string,
  input: {
    script: PointScript
    voice: PointVoiceRecord
    master: Timeline
    sourceChapters: readonly number[]
    note: string | null
  },
): Promise<PointPlanResult> {
  const audio = pointParagraphAudio(input.script, input.voice)
  const narration = layoutPointNarration(audio)
  const words = narration.words.map((word, index) => ({
    index,
    text: word.text,
    startMs: word.startMs,
  }))
  const latest = await getLatestScript(db, projectId)
  const library = planLibrary(input.master, { chapters: latest?.chapters ?? [] })

  // Read here, inside the step, before any mock branch: an incomplete frozen bible sends nothing.
  const frozen = requireCompleteBible(await channelForProject(db, projectId))
  // The channel's choice, read inside this step so a run parked before the setting existed is not
  // handed a field outside a step: absent means the film.
  const pictures: ShortPictures = frozen.settings?.features?.shortPictures ?? 'film'
  const newContext =
    pictures === 'film'
      ? null
      : await newPictureContext(projectId, input.sourceChapters, pictures, frozen.bible.castMode)
  let planned
  let repairs: Repair[] = []
  if (mockProvidersEnabled()) {
    planned = newContext
      ? mockPointPlan(words, library.entries, pictures, newContext.claims.length)
      : mockPointPlan(words, library.entries)
  } else {
    try {
      const answered = await planPointShotsWith(completeForProject(projectId), {
        bible: frozen,
        script: input.script,
        words,
        library: library.entries,
        sourceChapters: input.sourceChapters,
        note: input.note,
        ...(newContext && pictures === 'graphics' ? { pictures, claims: newContext.claims } : {}),
        ...(newContext && pictures === 'new'
          ? {
              pictures,
              cast: newContext.cast,
              sets: newContext.sets,
              claims: newContext.claims,
              ...(newContext.protagonist ? { protagonist: newContext.protagonist } : {}),
            }
          : {}),
      })
      planned = answered.shots
      repairs = answered.repairs
    } catch (error) {
      if (error instanceof BudgetExceededError) return { ok: false, gate: budgetGateData(error) }
      if (error instanceof NonRetriableError) {
        return { ok: false, skipped: `its shots could not be planned: ${error.message}` }
      }
      throw error
    }
  }

  // The frozen bible's medium, read in this step: a painted channel has no stock, so a
  // stock source that still arrives becomes a still, its query the prompt.
  const painted = frozen.bible.medium === 'painting'
  const unpaced: PointPlanShot[] = planned.map((shot) => ({
    startWord: shot.startWord,
    crop: shot.crop,
    motion: shot.motion,
    slot: shot.source.kind === 'library' ? library.slots[shot.source.ref]! : null,
    pending: pendingFor(shot.source, painted, newContext),
  }))
  // Graphics and pictures are paced now, so the studio shows the cut the render makes.
  const shots = pacePointShots(unpaced, narration.words, narration.narrationEndMs, pictures).shots
  if (pictures === 'graphics') {
    // Every shot here is a graphic to be designed, so one that is gone is said on the card.
    const left = new Set<unknown>(shots.flatMap((shot) => [shot.slot, shot.pending]))
    unpaced.forEach((shot, index) => {
      if (left.has(shot.slot ?? shot.pending)) return
      repairs.push({
        action: 'dropped',
        field: `shot ${index + 1}`,
        reason: 'a graphic with too little time on screen to be read',
      })
    })
  }
  return {
    ok: true,
    plan: {
      shots,
      pictures,
      plannedFor: {
        scriptVersion: input.voice.scriptVersion,
        voiceHash: pointVoiceHash(input.voice),
      },
    },
    repairs,
  }
}

// ---------------------------------------------------------------------------
// New pictures (design 5.2)
// ---------------------------------------------------------------------------

export type PendingOutcome =
  | { ok: true; slot: TimelineSlot; candidates: SlotCandidate[] }
  | { ok: false; reason: string }
  | { ok: false; gate: Record<string, unknown> }

/** The still model follows the opening words: make sure they name the 9:16 frame. */
export function framedPrompt(prompt: string): string {
  return /^\s*vertical\b/i.test(prompt) ? prompt : `Vertical 9:16 frame: ${prompt}`
}

/**
 * Fetch one new picture. Stock takes the first result and ingests its bytes;
 * a still is generated through the same cost-guarded path as a board still,
 * framed 9:16. A refusal the provider or the keys cause comes back as words
 * (the shot before simply runs on); the budget keeps its gate; anything else
 * is thrown for Inngest to retry.
 */
export async function fetchPendingShot(
  projectId: string,
  pending: PointPending,
): Promise<PendingOutcome> {
  // A pending graphic is designed, not fetched; the caller skips it before this.
  if (pending.kind === 'graphic') return { ok: false, reason: 'a graphic is designed, not fetched' }
  const mocked = mockProvidersEnabled()
  try {
    let pool: SlotCandidate[]
    if (pending.kind === 'stock') {
      // The project's frozen medium, read here inside the step: a plan stored before
      // this rule may still hold a stock search.
      const { bible } = await channelForProject(db, projectId)
      if (bible.medium === 'painting') return { ok: false, reason: PAINTED_NO_STOCK_REFUSAL }
      await requireVisualKeys(new Set(['stock']))
      const found = await fetchStockCandidates({
        type: 'stock',
        coversText: pending.query,
        description: pending.query,
        query: pending.query,
        rejectionCriteria: [],
        motion: { kind: 'static' },
        transition: 'cut',
      })
      pool = found.slice(0, STOCK_KEPT)
    } else {
      const prompt = framedPrompt(pending.prompt)
      pool = await generateStillCandidates(
        {
          type: 'still',
          coversText: prompt,
          description: prompt,
          prompt,
          // The cast and set the plan named travel with the still, as a board still's do.
          ...(pending.depicts && pending.depicts.length > 0 ? { depicts: pending.depicts } : {}),
          ...(pending.set ? { set: pending.set } : {}),
          motion: { kind: 'static' },
          transition: 'cut',
        },
        projectId,
        null,
        'short',
      )
    }

    const first = pool[0]
    if (!first) return { ok: false, reason: 'nothing came back for it' }
    const settled = mocked
      ? { ok: true as const, candidate: first }
      : await ingestCandidateBytes(first)
    if (!settled.ok) return { ok: false, reason: settled.reason }
    const slot = slotFromTeaserCandidate(settled.candidate, { mocked })
    if (!slot) return { ok: false, reason: 'the picture could not become a timeline shot' }
    return { ok: true, slot, candidates: [settled.candidate, ...pool.slice(1)] }
  } catch (error) {
    if (error instanceof BudgetExceededError) return { ok: false, gate: budgetGateData(error) }
    if (error instanceof ValidationError) return { ok: false, reason: error.message }
    throw error
  }
}

export type PointFetchResult =
  | {
      ok: true
      plan: PointPlanRecord
      fetches: PointFetchesRecord
      /** How many new pictures the Short now holds, for the rule book's cap. */
      fetched: number
      /** One `dropped` repair per shot a failed fetch removed. */
      repairs: Repair[]
    }
  | { ok: false; gate: Record<string, unknown> }
  | { ok: false; skipped: string }

type RunFetch = (name: string, fn: () => Promise<PendingOutcome>) => Promise<PendingOutcome>

/**
 * Settle every pending shot of a plan. A failed fetch drops its shot, so the
 * shot before it runs on (the plan stays valid and the card says so through
 * the repairs); a first shot that fails hands word 0 to the next. `run` lets
 * the runner make each fetch its own Inngest step, so a retry after the third
 * paid still never buys the first two again; it defaults to calling directly.
 */
export async function fetchPendingShots(
  projectId: string,
  plan: PointPlanRecord,
  run: RunFetch = (_name, fn) => fn(),
  options: { prefix?: string } = {},
): Promise<PointFetchResult> {
  // The default keeps today's step names: Inngest memoises steps by name.
  const prefix = options.prefix ?? 'fetch-new'
  const shots: PointPlanShot[] = []
  const candidates: SlotCandidate[] = []
  const repairs: Repair[] = []
  let fetched = 0

  for (const [index, shot] of plan.shots.entries()) {
    // A graphic is designed by its own step, so it passes through here unchanged.
    if (shot.pending === null || shot.pending.kind === 'graphic') {
      shots.push(shot)
      continue
    }
    const pending = shot.pending
    const outcome = await run(`${prefix}-${index}`, () => fetchPendingShot(projectId, pending))
    if ('gate' in outcome) return { ok: false, gate: outcome.gate }
    if (!outcome.ok) {
      repairs.push({
        action: 'dropped',
        field: `shot ${index + 1}`,
        reason: `a new ${pending.kind} could not be fetched: ${outcome.reason}`,
      })
      continue
    }
    shots.push({ ...shot, slot: outcome.slot, pending: null })
    candidates.push(...outcome.candidates)
    fetched++
  }

  if (shots.length === 0) {
    return { ok: false, skipped: 'none of its new pictures could be fetched and it has no others' }
  }
  // Word 0 always opens the Short, whichever shot ended up first.
  shots[0] = { ...shots[0]!, startWord: 0 }

  return {
    ok: true,
    plan: { ...plan, shots },
    fetches: { candidates: candidates.slice(-FETCH_POOL_MAX), state: null },
    fetched,
    repairs,
  }
}

/**
 * A still standing in for a graphic that could not be made in a Graphics only Short (decision
 * 581). It keeps the brief, so the studio can offer to draw the graphic again; a picture the
 * owner chose instead has none (`planWithChoice`).
 */
export function isFallbackStill(shot: PointPlanShot): boolean {
  return (
    shot.slot?.payload.kind === 'image' &&
    shot.shortDesign?.outcome === 'kept' &&
    shot.graphicBrief !== undefined
  )
}

/**
 * The two counts the rule book's New cap reads, from the plan as stored. They follow the
 * planner's caps (decision 548): a fallback still, which replaces an allowed graphic, is not
 * counted as a new still, and a library graphic counts toward the graphic cap with a graphic
 * made for the Short. In film the rule book reads only `newImageCount`, as before. Graphics
 * only (decision 581) has a cap on graphics alone, and counts those on screen.
 */
export function pointRuleCounts(
  plan: PointPlanRecord,
  fetches: PointFetchesRecord | null,
  pictures: ShortPictures | undefined,
): { newImageCount: number; newGraphicCount: number } {
  if (pictures === 'graphics') {
    return {
      newImageCount: 0,
      newGraphicCount: plan.shots.filter((shot) => shot.slot?.payload.kind === 'graphic-code')
        .length,
    }
  }
  if (pictures !== 'new') {
    return {
      newImageCount: countNewPictures(plan, fetches),
      newGraphicCount: plan.shots.filter((shot) => shot.graphicBrief !== undefined).length,
    }
  }
  const fallbacks = {
    ...plan,
    shots: plan.shots.filter((shot) => shot.shortDesign?.outcome === 'kept'),
  }
  return {
    newImageCount: countNewPictures(plan, fetches) - countNewPictures(fallbacks, fetches),
    newGraphicCount: plan.shots.filter(
      (shot) =>
        shot.graphicBrief !== undefined ||
        shot.slot?.payload.kind === 'graphic-code' ||
        shot.slot?.payload.kind === 'chart',
    ).length,
  }
}

// ---------------------------------------------------------------------------
// Assemble
// ---------------------------------------------------------------------------

/**
 * The Short's own master and what the rule book says of it. Free and
 * synchronous: it touches no provider. A plan that still holds a pending shot
 * is not assemblable, and says so.
 */
export function assemblePointShort(input: {
  master: Timeline
  script: PointScript
  voice: PointVoiceRecord
  plan: PointPlanRecord
  bridge: { label: string; channelName: string; handle: string }
  newImageCount: number
  /** The choice the plan was made with (`planPictures`); absent means the film's, as before. */
  pictures?: ShortPictures
  /** The Short's graphics, for the rule book's cap in New and in Graphics only. */
  newGraphicCount?: number
  /** The format stored on the script, so the findings are judged by its rules. */
  format?: ShortFormat
}): { timeline: Timeline; findings: RuleFinding[]; plan: PointPlanRecord } {
  const paragraphs = pointParagraphAudio(input.script, input.voice)
  input.plan.shots.forEach((shot, index) => {
    if (shot.slot === null) {
      throw new ValidationError(`shot ${index + 1} still waits for its new picture`, {
        field: `plan.shots.${index}`,
      })
    }
  })
  // Pace the stored plan as the compiler will, so a plan made before the
  // pacing rules is stored as the cut the render makes.
  const narration = layoutPointNarration(paragraphs)
  const plan: PointPlanRecord = {
    ...input.plan,
    shots: pacePointShots(
      input.plan.shots,
      narration.words,
      narration.narrationEndMs,
      input.pictures,
    ).shots,
  }
  const shots = plan.shots.map((shot): ResolvedPointShot => ({
    startWord: shot.startWord,
    slot: shot.slot!,
    crop: shot.crop,
    motion: shot.motion,
    ...(shot.cueEndWord !== undefined ? { cueEndWord: shot.cueEndWord } : {}),
  }))
  const timeline = compileShortMaster({
    master: input.master,
    paragraphs,
    shots,
    bridge: input.bridge,
    ...(input.pictures ? { pictures: input.pictures } : {}),
  })
  const findings = checkShortRules({
    timeline,
    paragraphs,
    newImageCount: input.newImageCount,
    ...(input.pictures ? { pictures: input.pictures } : {}),
    ...(input.newGraphicCount !== undefined ? { newGraphicCount: input.newGraphicCount } : {}),
    ...(input.format ? { format: input.format } : {}),
  })
  return { timeline, findings, plan }
}

/** A point Short's whole narration as a segment: the pseudo chapter, every paragraph. */
function pointSegmentRef(paragraphCount: number) {
  return {
    chapterId: POINT_CHAPTER_ID,
    fromParagraph: 0,
    toParagraph: paragraphCount - 1,
  }
}

/**
 * Store a built Short on its row: inserted when the point has none, otherwise
 * its script, voice, plan, pool and compiled master are replaced. The row's
 * title and the owner's other edits are never touched on an update.
 */
export async function savePointShort(input: {
  projectId: string
  pointId: string
  script: PointScriptRecord
  voice: PointVoiceRecord
  plan: PointPlanRecord
  fetches: PointFetchesRecord
  timeline: Timeline
}): Promise<{ shortId: string; created: boolean }> {
  const sourceTimeline = input.timeline as unknown as Record<string, unknown>
  const existing = await shortForPoint(db, input.projectId, input.pointId)
  if (existing) {
    await updateShort(db, existing.id, {
      // A rebuild can change the paragraph count: the stored window follows it.
      segmentRef: pointSegmentRef(input.script.paragraphs.length),
      sourceTimeline,
      pointScript: input.script,
      pointVoice: input.voice,
      pointPlan: input.plan,
      pointFetches: input.fetches,
    })
    return { shortId: existing.id, created: false }
  }
  const row = await insertShort(db, {
    projectId: input.projectId,
    title: input.script.title,
    segmentRef: pointSegmentRef(input.script.paragraphs.length),
    kind: 'point',
    sourceTimeline,
    pointId: input.pointId,
    pointScript: input.script,
    pointVoice: input.voice,
    pointPlan: input.plan,
    pointFetches: input.fetches,
  })
  return { shortId: row.id, created: true }
}

// ---------------------------------------------------------------------------
// Progress and resuming
// ---------------------------------------------------------------------------

/**
 * Every paid call lands on the point's row as it finishes (the row is a draft,
 * not a Short, until its master is compiled: `isAssembledShort`), so a second
 * run for the same point (a budget Re-run, an exhausted retry, a re-sent event)
 * reuses what was bought instead of buying it again. The script call has no
 * idempotency key of its own, and new text would change every paragraph's key.
 */
export async function savePointProgress(input: {
  projectId: string
  pointId: string
  script?: PointScriptRecord
  voice?: PointVoiceRecord
  plan?: PointPlanRecord
  fetches?: PointFetchesRecord
}): Promise<void> {
  const { projectId, pointId, ...records } = input
  const existing = await shortForPoint(db, projectId, pointId)
  const patch = {
    ...(records.script ? { pointScript: records.script } : {}),
    ...(records.voice ? { pointVoice: records.voice } : {}),
    ...(records.plan ? { pointPlan: records.plan } : {}),
    ...(records.fetches ? { pointFetches: records.fetches } : {}),
  }
  if (existing) {
    await updateShort(db, existing.id, {
      ...patch,
      ...(records.script ? { segmentRef: pointSegmentRef(records.script.paragraphs.length) } : {}),
    })
    return
  }
  if (!records.script) return
  await insertShort(db, {
    projectId,
    title: records.script.title,
    segmentRef: pointSegmentRef(records.script.paragraphs.length),
    kind: 'point',
    pointId,
    ...patch,
  })
}

/** The point's stored records, each undefined when absent or not parseable. */
async function storedRecords(projectId: string, pointId: string) {
  const row = await shortForPoint(db, projectId, pointId)
  const script = PointScriptRecordSchema.safeParse(row?.pointScript)
  const voice = PointVoiceRecordSchema.safeParse(row?.pointVoice)
  const plan = PointPlanRecordSchema.safeParse(row?.pointPlan)
  const fetches = PointFetchesRecordSchema.safeParse(row?.pointFetches)
  return {
    script: script.success && script.data.pointId === pointId ? script.data : undefined,
    voice: voice.success ? voice.data : undefined,
    plan: plan.success ? plan.data : undefined,
    fetches: fetches.success ? fetches.data : undefined,
  }
}

/** The stored script when there is one (no model call), otherwise write and store it. */
export async function writeOrReusePointScript(
  projectId: string,
  point: TalkingPoint,
  /** The step's bridge job (decision 495), for a script that has to be written. */
  job?: StepBridgeJob,
  /** Marks a newly written script as not yet read cold; the caller takes the mark off. */
  mark: { drafting?: true } = {},
): Promise<PointWriteResult> {
  const stored = (await storedRecords(projectId, point.id)).script
  if (stored) {
    return {
      ok: true,
      script: { title: stored.title, paragraphs: stored.paragraphs },
      scriptVersion: stored.scriptVersion,
      repairs: [],
      ...(stored.format ? { format: stored.format } : {}),
      ...(stored.coldRead ? { coldRead: stored.coldRead } : {}),
    }
  }
  const written = await writePointScript(projectId, point, job)
  if (written.ok) {
    await savePointProgress({
      projectId,
      pointId: point.id,
      script: PointScriptRecordSchema.parse({
        ...written.script,
        scriptVersion: written.scriptVersion,
        pointId: point.id,
        format: written.format,
        coldRead: written.coldRead,
        ...mark,
      }),
    })
  }
  return written
}

/**
 * One paragraph's audio: the stored paragraph when its version and text are
 * unchanged (no synthesis call at all), otherwise voiced and stored. Voicing
 * is sequential on a first build, and a studio Re-voice splices one paragraph
 * into the full stored voice.
 */
export async function voiceOrReusePointParagraph(input: {
  projectId: string
  pointId: string
  scriptVersion: number
  index: number
  text: string
}): Promise<PointVoiceResult> {
  const { projectId, pointId, scriptVersion, index, text } = input
  const stored = (await storedRecords(projectId, pointId)).voice
  const current = stored && stored.scriptVersion === scriptVersion ? stored : undefined
  const kept = current?.paragraphs[index]
  let spoken: PointVoiceResult | undefined

  if (kept && kept.textHash === teaserTextHash(text)) {
    // The speed is read here, inside the step: a parked run replays old step results.
    const speed = await pointVoiceSpeed(projectId)
    if ((kept.speed ?? 1) === speed) {
      return {
        ok: true,
        r2Key: kept.r2Key,
        durationMs: kept.durationMs,
        wordTimings: kept.wordTimings,
        ...(kept.speed !== undefined ? { speed: kept.speed } : {}),
        ...(kept.sourceR2Key !== undefined ? { sourceR2Key: kept.sourceR2Key } : {}),
        ...(kept.sourceDurationMs !== undefined ? { sourceDurationMs: kept.sourceDurationMs } : {}),
        ...(kept.sourceWordTimings !== undefined
          ? { sourceWordTimings: kept.sourceWordTimings }
          : {}),
        ...(kept.clippedEnd ? { clippedEnd: true as const } : {}),
      }
    }
    // The same words at another speed: restretch the stored source, no vendor call.
    if (kept.sourceR2Key !== undefined && kept.sourceDurationMs !== undefined) {
      spoken = await rederivePointParagraph({ kept, text, speed })
    }
  }
  spoken ??= await voicePointParagraph({
    projectId,
    shortKey: pointId,
    scriptVersion,
    index,
    text,
  })
  // Splice into the stored voice, never truncate it: the paragraphs after this
  // one were bought and must stay reusable (real adapters ignore the key).
  const base = current?.paragraphs ?? []
  if (spoken.ok && index <= base.length) {
    const paragraphs = [...base]
    paragraphs[index] = voicedParagraph(text, spoken)
    await savePointProgress({ projectId, pointId, voice: { scriptVersion, paragraphs } })
  }
  return spoken
}

/**
 * A stored paragraph's source, restretched to `speed`. Never calls the vendor.
 * A source that cannot be read (a deleted object, storage not configured)
 * answers undefined, so the caller voices the paragraph again; a stretch or put
 * fault is a skip.
 */
async function rederivePointParagraph(input: {
  kept: PointVoiceParagraph
  text: string
  speed: number
}): Promise<PointVoiceResult | undefined> {
  const { kept, text, speed } = input
  const sourceKey = kept.sourceR2Key!
  const sourceDurationMs = kept.sourceDurationMs!
  const sourceWordTimings = kept.sourceWordTimings ?? null
  // The mark travels with the source: its fade was made before it was stored.
  const source = {
    sourceR2Key: sourceKey,
    sourceDurationMs,
    sourceWordTimings,
    ...(kept.clippedEnd ? { clippedEnd: true as const } : {}),
  }
  if (speed === 1) {
    return {
      ok: true,
      r2Key: sourceKey,
      durationMs: sourceDurationMs,
      wordTimings: sourceWordTimings,
      speed,
      ...source,
    }
  }
  const mocked = isMockKey(sourceKey)
  let wav: Buffer
  if (mocked) {
    wav = encodeWav(mockNarrationPcm(text, `rederive:${sourceKey}`), {
      sampleRate: NARRATION_SAMPLE_RATE,
    })
  } else {
    try {
      wav = Buffer.from((await getObjectBytes(sourceKey)).bytes)
    } catch {
      // The source is gone: only this case is bought again.
      return undefined
    }
  }
  // A stretch or put fault is not a missing source: it ends the paragraph as
  // skipped, as it did before, rather than buying the paragraph again.
  try {
    const copy = await stretchPointParagraph({
      sourceKey: mocked ? null : sourceKey,
      wav,
      durationMs: sourceDurationMs,
      wordTimings: sourceWordTimings,
      speed,
      mockKey: mocked ? sourceKey : null,
    })
    return {
      ok: true,
      r2Key: copy.r2Key,
      durationMs: copy.durationMs,
      wordTimings: copy.wordTimings,
      speed,
      ...source,
    }
  } catch (error) {
    return {
      ok: false,
      skipped: `a paragraph could not be restretched: ${String(serialiseError(error).message ?? 'unknown')}`,
    }
  }
}

export type PointPlanOrReuse =
  | { ok: true; plan: PointPlanRecord; repairs: Repair[]; fetches: PointFetchesRecord | null }
  | { ok: false; gate: Record<string, unknown> }
  | { ok: false; skipped: string }

/**
 * The stored plan when it was made for this script version and this voice (no
 * model call, and its fetched pictures with it), otherwise plan and store it.
 */
export async function planOrReusePointShots(
  projectId: string,
  pointId: string,
  input: Parameters<typeof planPointShots>[1],
): Promise<PointPlanOrReuse> {
  const stored = await storedRecords(projectId, pointId)
  if (
    stored.plan &&
    stored.plan.plannedFor.scriptVersion === input.voice.scriptVersion &&
    stored.plan.plannedFor.voiceHash === pointVoiceHash(input.voice)
  ) {
    return { ok: true, plan: stored.plan, repairs: [], fetches: stored.fetches ?? null }
  }
  const planned = await planPointShots(projectId, input)
  if (!planned.ok) return planned
  await savePointProgress({
    projectId,
    pointId,
    plan: planned.plan,
    fetches: { candidates: [], state: null },
  })
  return { ...planned, fetches: null }
}

/** How many of a plan's shots are new pictures: those whose file is in the fetched pool. */
export function countNewPictures(
  plan: PointPlanRecord,
  fetches: PointFetchesRecord | null,
): number {
  const keys = new Set<string>()
  for (const candidate of fetches?.candidates ?? []) {
    if (candidate.r2Key !== undefined) keys.add(candidate.r2Key)
  }
  return plan.shots.filter((shot) => {
    const src = shot.slot && 'src' in shot.slot.payload ? shot.slot.payload.src : undefined
    return src?.r2Key !== undefined && keys.has(src.r2Key)
  }).length
}
