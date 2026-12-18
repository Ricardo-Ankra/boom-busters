// @vitest-environment node

import { encodeWav, mockNarrationPcm } from '@boom-busters/providers'
import type { WordTiming } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stretchPointParagraph } from './point-voice-speed'

const store = vi.hoisted(() => ({ puts: [] as { key: string; bytes: number }[] }))

vi.mock('@/lib/storage', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/storage')
  return {
    ...actual,
    putObject: async (key: string, body: Buffer | Uint8Array) => {
      store.puts.push({ key, bytes: body.length })
      return { key }
    },
  }
})

const TIMINGS: WordTiming[] = [
  { text: 'one', startMs: 0, endMs: 1000, confidence: 1 },
  { text: 'two', startMs: 1200, endMs: 2300, confidence: 1 },
] as unknown as WordTiming[]

function source() {
  const pcm = mockNarrationPcm('one two three four five six seven eight nine ten', 'seed')
  const wav = encodeWav(pcm, { sampleRate: 24000 })
  const durationMs = Math.round((pcm.length / 2 / 24000) * 1000)
  return { wav, durationMs }
}

describe('stretchPointParagraph', () => {
  beforeEach(() => {
    store.puts.length = 0
    // The mock stretcher stands in for ffmpeg.
    vi.stubEnv('MOCK_PROVIDERS', '1')
  })

  it('returns the source unchanged at speed 1', async () => {
    const { wav, durationMs } = source()
    const out = await stretchPointParagraph({
      sourceKey: 'boom-busters/voice/P/point/S/v1-0-abc.wav',
      wav,
      durationMs,
      wordTimings: TIMINGS,
      speed: 1,
      mockKey: null,
    })
    expect(out).toEqual({
      r2Key: 'boom-busters/voice/P/point/S/v1-0-abc.wav',
      durationMs,
      wordTimings: TIMINGS,
    })
    expect(store.puts).toEqual([])
  })

  it('stores a stretched copy beside the source and scales the timings', async () => {
    const { wav, durationMs } = source()
    const out = await stretchPointParagraph({
      sourceKey: 'boom-busters/voice/P/point/S/v1-0-abc.wav',
      wav,
      durationMs,
      wordTimings: TIMINGS,
      speed: 1.15,
      mockKey: null,
    })
    expect(out.r2Key).toBe('boom-busters/voice/P/point/S/v1-0-abc@1.15.wav')
    expect(store.puts.map((p) => p.key)).toEqual([out.r2Key])
    expect(Math.abs(out.durationMs - durationMs / 1.15)).toBeLessThan((durationMs / 1.15) * 0.02)
    expect(out.wordTimings?.[1]?.startMs).toBe(Math.round(1200 / 1.15))
  })

  it('names a mock copy by its mock key and writes nothing', async () => {
    const { wav, durationMs } = source()
    const out = await stretchPointParagraph({
      sourceKey: null,
      wav,
      durationMs,
      wordTimings: null,
      speed: 1.15,
      mockKey: 'mock://voice/point-P-S-0.wav',
    })
    expect(out.r2Key).toBe('mock://voice/point-P-S-0.wav@1.15')
    expect(out.durationMs).toBe(Math.round(durationMs / 1.15))
    expect(out.wordTimings).toBeNull()
    expect(store.puts).toEqual([])
  })
})
