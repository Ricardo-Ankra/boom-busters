import 'server-only'

import {
  isMockKey,
  mockVoiceTakeKey,
  storeDerivedTakeAudio,
  storeTakeAudio,
} from '@boom-busters/db'
import type { Database, VoiceTakeRow } from '@boom-busters/db'
import {
  encodeWav,
  mockNarrationPcm,
  mockProvidersEnabled,
  mockStretchPcm,
  mockTakeSeed,
  NARRATION_SAMPLE_RATE,
  scaleTimings,
  waveformPeaks,
} from '@boom-busters/providers'
import { ffmpegStretchPcm } from '@boom-busters/providers/ffmpeg'
import type { PcmStretcher } from '@boom-busters/providers'
import { ValidationError, WaveformSchema } from '@boom-busters/schemas'
import type { WordTiming } from '@boom-busters/schemas'
import type { Narration } from '@/lib/tts'
import { getObjectBytes, putObject, takeStorage, voiceTakeKey } from '@/lib/storage'

/**
 * Narration speed: where a take's two copies are made.
 *
 * Every take keeps the vendor's own audio (the source) and a copy time-stretched
 * to the project's speed. A speed change re-derives the copy from the source, so
 * it never calls the vendor and never touches `costUsd`. `storeNarrationTake` and
 * `rederiveTake` are the only writers of those copies.
 */

/** The project's own speed, else its format's, else the vendor's pace. */
export function resolveVoiceSpeed(
  project: { voiceSpeed: number | null },
  format: { voiceSpeed?: number },
): number {
  return project.voiceSpeed ?? format.voiceSpeed ?? 1
}

export function pcmStretcher(): PcmStretcher {
  return mockProvidersEnabled() ? mockStretchPcm : ffmpegStretchPcm
}

/** A WAV header from `encodeWav` is 44 bytes. */
export const WAV_HEADER_BYTES = 44

function durationOf(pcm: Buffer, sampleRate: number): number {
  return Math.round((pcm.length / 2 / sampleRate) * 1000)
}

function waveformOf(pcm: Buffer) {
  return WaveformSchema.parse(waveformPeaks(pcm))
}

interface Derived {
  r2Key: string
  durationMs: number
  waveform: number[]
  timings: WordTiming[] | null
}

/**
 * Stretches `pcm` (the source) to `speed` and stores the copy. At speed 1 there
 * is no copy: the row points back at the source.
 */
async function deriveCopy(input: {
  take: VoiceTakeRow
  pcm: Buffer
  sampleRate: number
  speed: number
  sourceKey: string
  sourceDurationMs: number
  sourceTimings: WordTiming[] | null
  /** True when the mock made the audio and nothing is written to R2. */
  mockStorage: boolean
}): Promise<Derived> {
  const { take, pcm, sampleRate, speed } = input

  if (speed === 1) {
    return {
      r2Key: input.sourceKey,
      durationMs: input.sourceDurationMs,
      waveform: waveformOf(pcm),
      timings: input.sourceTimings,
    }
  }

  const stretched = await pcmStretcher()(pcm, sampleRate, speed)

  const durationMs = input.mockStorage
    ? Math.round(input.sourceDurationMs / speed)
    : durationOf(stretched, sampleRate)
  const timings = input.sourceTimings ? scaleTimings(input.sourceTimings, speed, durationMs) : null

  const r2Key = input.mockStorage
    ? mockVoiceTakeKey(take.id)
    : (
        await putObject(
          voiceTakeKey({
            projectId: take.projectId,
            chapterId: take.chapterId,
            paragraphIndex: take.paragraphIndex,
            takeId: take.id,
            speed,
          }),
          encodeWav(stretched, { sampleRate }),
          'audio/wav',
        )
      ).key

  return { r2Key, durationMs, waveform: waveformOf(stretched), timings }
}

/**
 * The only place a synthesised take is stored: the source WAV at the plain key,
 * and, when the project's speed is not 1, a stretched copy at the `@speed` key.
 *
 * The row is written at speed 1 first, with the vendor's audio and its cost, and
 * only then stretched. A stretch that fails (ffmpeg missing, a bad buffer) must
 * never leave a bought take without its audio: the next run finds it stored and
 * re-derives it with no vendor call. The error still propagates, so the paragraph
 * is reported failed, and the take at the wrong speed is refused by the gates.
 */
export async function storeNarrationTake(
  db: Database,
  input: { take: VoiceTakeRow; narration: Narration; speed: number },
): Promise<VoiceTakeRow> {
  const { take, narration, speed } = input
  const mockStorage = takeStorage() !== 'r2'
  const sourceTimings = narration.wordTimings ?? null

  const sourceKey = mockStorage
    ? mockVoiceTakeKey(take.id)
    : (
        await putObject(
          voiceTakeKey({
            projectId: take.projectId,
            chapterId: take.chapterId,
            paragraphIndex: take.paragraphIndex,
            takeId: take.id,
          }),
          narration.wav,
          'audio/wav',
        )
      ).key
  const sourceDurationMs = narration.durationMs

  const stored = await storeTakeAudio(db, take.id, {
    r2Key: sourceKey,
    durationMs: sourceDurationMs,
    costUsd: narration.costUsd,
    waveform: narration.waveform,
    timings: sourceTimings,
    speed: 1,
    source: { r2Key: sourceKey, durationMs: sourceDurationMs, timings: sourceTimings },
  })
  if (speed === 1) return stored

  // The audio is still in hand, so there is nothing to read back from R2.
  const copy = await deriveCopy({
    take,
    pcm: narration.pcm,
    sampleRate: narration.sampleRate,
    speed,
    sourceKey,
    sourceDurationMs,
    sourceTimings,
    mockStorage,
  })
  return storeDerivedTakeAudio(db, take.id, { ...copy, speed })
}

/**
 * Re-stretches an existing take to `speed` from its source. No vendor call, and
 * `costUsd`, status and the source columns are left alone.
 *
 * `mock` carries what regenerates a `mock://` take's audio (its text and pace);
 * it is null for real takes, whose source is read back from R2.
 */
export async function rederiveTake(
  db: Database,
  take: VoiceTakeRow,
  speed: number,
  mock: { text: string; wordsPerMinute: number } | null,
): Promise<VoiceTakeRow> {
  let sourceKey = take.sourceR2Key
  let sourceDurationMs = take.sourceDurationMs
  let sourceTimings = take.sourceTimings ?? null
  // Written in the same update when the take had none (below).
  let backfill: { r2Key: string; durationMs: number; timings: WordTiming[] | null } | undefined

  // A take written by the old code between the migration and the cut-over has
  // its audio but no source columns. At speed 1 that audio is the vendor's own,
  // so it is the source; at any other speed the original is gone.
  if (!sourceKey && take.speed === 1 && take.r2Key !== null && take.durationMs !== null) {
    sourceKey = take.r2Key
    sourceDurationMs = take.durationMs
    sourceTimings = take.timings ?? null
    backfill = { r2Key: sourceKey, durationMs: sourceDurationMs, timings: sourceTimings }
  }

  if (!sourceKey || sourceDurationMs === null) {
    throw new ValidationError(
      `Take ${take.id} has no source audio to re-derive from, so its speed cannot change.`,
      { field: 'sourceR2Key' },
    )
  }

  const mockStorage = isMockKey(sourceKey)
  let pcm: Buffer
  let sampleRate = NARRATION_SAMPLE_RATE
  if (mockStorage) {
    if (!mock) {
      throw new ValidationError(
        `Take ${take.id} is a mock take and needs its text to be regenerated.`,
        { field: 'mock' },
      )
    }
    pcm = mockNarrationPcm(
      mock.text,
      mockTakeSeed(take.voiceId, `${take.idempotencyKey}#${take.takeNumber}`),
      mock.wordsPerMinute,
    )
  } else {
    const { bytes } = await getObjectBytes(sourceKey)
    const wav = Buffer.from(bytes)
    // The sample rate is the vendor's, and the header is where it was recorded.
    sampleRate = wav.readUInt32LE(24)
    pcm = wav.subarray(WAV_HEADER_BYTES)
  }

  const copy = await deriveCopy({
    take,
    pcm,
    sampleRate,
    speed,
    sourceKey,
    sourceDurationMs,
    sourceTimings,
    mockStorage,
  })

  return storeDerivedTakeAudio(db, take.id, {
    ...copy,
    speed,
    ...(backfill === undefined ? {} : { source: backfill }),
  })
}
