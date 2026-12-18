import { encodeWav, scaleTimings } from '@boom-busters/providers'
import type { WordTiming } from '@boom-busters/schemas'
import { putObject } from '@/lib/storage'
import { pcmStretcher } from '@/lib/voice-speed'

/**
 * A Short paragraph at its film's speed (decision 548). The vendor's own audio
 * stays at its plain key as the source; this makes the copy stretched to the
 * speed, so a later speed change re-derives from the source and never buys the
 * paragraph again. The long form's `deriveCopy` is the model, and the `@1.15`
 * suffix is written as its `voiceTakeKey` writes it.
 */

/** A WAV header from `encodeWav` is 44 bytes. */
const WAV_HEADER_BYTES = 44

/** The speed as a key and a hash write it, so 1.15 never becomes 1.1500000001. */
export function speedSuffix(speed: number): string {
  return `@${speed.toFixed(2)}`
}

export interface StretchedParagraph {
  r2Key: string
  durationMs: number
  wordTimings: WordTiming[] | null
}

export async function stretchPointParagraph(input: {
  /** The source's R2 key, or null when the audio was made by the mock. */
  sourceKey: string | null
  /** The source as a complete WAV file. */
  wav: Buffer
  durationMs: number
  wordTimings: WordTiming[] | null
  speed: number
  /** The mock key naming the source when nothing is written to R2. */
  mockKey: string | null
}): Promise<StretchedParagraph> {
  const { sourceKey, wav, durationMs, wordTimings, speed, mockKey } = input
  const base = sourceKey ?? mockKey
  if (base === null) throw new Error('A paragraph has to have a source key or a mock key.')
  if (speed === 1) return { r2Key: base, durationMs, wordTimings }

  const sampleRate = wav.readUInt32LE(24)
  const pcm = wav.subarray(WAV_HEADER_BYTES)
  const stretched = await pcmStretcher()(pcm, sampleRate, speed)
  const suffix = speedSuffix(speed)

  if (sourceKey === null) {
    // The mock wrote nothing, so the copy is a key only; its length is the source's over the speed.
    const mockDuration = Math.round(durationMs / speed)
    return {
      r2Key: `${base}${suffix}`,
      durationMs: mockDuration,
      wordTimings: wordTimings ? scaleTimings(wordTimings, speed, mockDuration) : null,
    }
  }

  const stretchedMs = Math.round((stretched.length / 2 / sampleRate) * 1000)
  const stored = await putObject(
    `${sourceKey.replace(/\.wav$/, '')}${suffix}.wav`,
    encodeWav(stretched, { sampleRate }),
    'audio/wav',
  )
  return {
    r2Key: stored.key,
    durationMs: stretchedMs,
    wordTimings: wordTimings ? scaleTimings(wordTimings, speed, stretchedMs) : null,
  }
}
