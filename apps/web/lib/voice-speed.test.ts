import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeWav, mockNarrationPcm, mockTakeSeed } from '@boom-busters/providers'
import type { WordTiming } from '@boom-busters/schemas'
import type { VoiceTakeRow } from '@boom-busters/db'

const store = vi.hoisted(() => ({
  objects: new Map<string, Uint8Array>(),
  puts: [] as string[],
  mode: 'r2' as 'r2' | 'regenerated',
  stretchFails: false,
  /** The row the last write left, which a derive then updates. */
  row: null as unknown,
  writes: [] as string[],
}))

vi.mock('@boom-busters/providers', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@boom-busters/providers')
  const stretch = actual.mockStretchPcm as (...args: unknown[]) => Promise<Buffer>
  return {
    ...actual,
    mockStretchPcm: (...args: unknown[]) => {
      if (store.stretchFails) return Promise.reject(new Error('ffmpeg is not here'))
      return stretch(...args)
    },
  }
})

vi.mock('@/lib/storage', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/lib/storage')
  return {
    ...actual,
    takeStorage: () => store.mode,
    putObject: async (key: string, body: Buffer | Uint8Array) => {
      store.puts.push(key)
      store.objects.set(key, Uint8Array.from(body))
      return { key }
    },
    getObjectBytes: async (key: string) => {
      const bytes = store.objects.get(key)
      if (!bytes) throw new Error(`no object ${key}`)
      return { bytes, contentType: 'audio/wav' }
    },
  }
})

vi.mock('@boom-busters/db', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@boom-busters/db')
  return {
    ...actual,
    storeTakeAudio: vi.fn(async (_db: unknown, _id: string, audio: Record<string, unknown>) => {
      store.writes.push('storeTakeAudio')
      return (store.row = {
        ...audioRow(),
        r2Key: audio.r2Key,
        durationMs: audio.durationMs,
        costUsd: (audio.costUsd as number).toFixed(6),
        waveform: audio.waveform,
        timings: audio.timings ?? null,
        speed: audio.speed,
        sourceR2Key: (audio.source as { r2Key: string }).r2Key,
        sourceDurationMs: (audio.source as { durationMs: number }).durationMs,
        sourceTimings: (audio.source as { timings: unknown }).timings,
        status: 'generated',
      })
    }),
    storeDerivedTakeAudio: vi.fn(async (_db: unknown, _id: string, d: Record<string, unknown>) => {
      store.writes.push('storeDerivedTakeAudio')
      return (store.row = {
        ...((store.row ?? currentRow) as object),
        r2Key: d.r2Key,
        durationMs: d.durationMs,
        waveform: d.waveform,
        timings: d.timings,
        speed: d.speed,
        ...(d.source
          ? {
              sourceR2Key: (d.source as { r2Key: string }).r2Key,
              sourceDurationMs: (d.source as { durationMs: number }).durationMs,
              sourceTimings: (d.source as { timings: unknown }).timings,
            }
          : {}),
      })
    }),
  }
})

import { pcmStretcher, rederiveTake, resolveVoiceSpeed, storeNarrationTake } from './voice-speed'
import type { Narration } from './tts'

let currentRow: VoiceTakeRow

function audioRow(): VoiceTakeRow {
  return {
    id: 'take-1',
    projectId: 'p1',
    chapterId: 'c1',
    paragraphIndex: 2,
    takeNumber: 1,
    idempotencyKey: 'key-1',
    voiceId: 'voice-1',
    status: 'pending',
    costUsd: '0.000000',
  } as unknown as VoiceTakeRow
}

const TIMINGS: WordTiming[] = [
  { text: 'Hello', startMs: 0, endMs: 500 },
  { text: 'world', startMs: 600, endMs: 1100 },
]

function narration(): Narration {
  const pcm = mockNarrationPcm('hello world and then a good deal more words to speak', 'seed', 150)
  const durationMs = Math.round((pcm.length / 2 / 24000) * 1000)
  return {
    wav: encodeWav(pcm, { sampleRate: 24000 }),
    pcm,
    sampleRate: 24000,
    durationMs,
    costUsd: 0.0123,
    waveform: [1, 2, 3],
    provider: 'elevenlabs',
    voiceId: 'voice-1',
    wordTimings: TIMINGS,
  } as Narration
}

beforeEach(() => {
  store.objects.clear()
  store.puts.length = 0
  store.mode = 'r2'
  store.stretchFails = false
  store.row = null
  store.writes.length = 0
  process.env.MOCK_PROVIDERS = '1'
  currentRow = audioRow()
})

describe('resolveVoiceSpeed', () => {
  it('prefers the project, then the format, then 1', () => {
    expect(resolveVoiceSpeed({ voiceSpeed: 1.1 }, { voiceSpeed: 1.2 })).toBe(1.1)
    expect(resolveVoiceSpeed({ voiceSpeed: null }, { voiceSpeed: 1.2 })).toBe(1.2)
    expect(resolveVoiceSpeed({ voiceSpeed: null }, {})).toBe(1)
  })
})

describe('pcmStretcher', () => {
  it('is the mock stretcher in mock mode', async () => {
    const pcm = Buffer.alloc(4800)
    expect((await pcmStretcher()(pcm, 24000, 1.25)).length).toBe(3840)
  })
})

describe('storeNarrationTake', () => {
  it('at speed 1 puts one object and points r2Key at the source', async () => {
    const row = await storeNarrationTake({} as never, {
      take: audioRow(),
      narration: narration(),
      speed: 1,
    })
    expect(store.puts).toHaveLength(1)
    expect(store.puts[0]).toMatch(/\/002-take-1\.wav$/)
    expect(row.r2Key).toBe(row.sourceR2Key)
    expect(row.speed).toBe(1)
    expect(row.timings).toEqual(TIMINGS)
  })

  it('at 1.15 puts the source then the stretched copy at the @speed key', async () => {
    const n = narration()
    const row = await storeNarrationTake({} as never, {
      take: audioRow(),
      narration: n,
      speed: 1.15,
    })
    expect(store.puts).toHaveLength(2)
    expect(store.puts[1]).toMatch(/\/002-take-1@1\.15\.wav$/)
    expect(row.sourceR2Key).toBe(store.puts[0])
    expect(row.r2Key).toBe(store.puts[1])
    expect(Math.abs((row.durationMs ?? 0) - Math.round(n.durationMs / 1.15))).toBeLessThanOrEqual(1)
    expect(row.sourceDurationMs).toBe(n.durationMs)
    expect(row.timings).toEqual([
      { text: 'Hello', startMs: 0, endMs: Math.round(500 / 1.15) },
      { text: 'world', startMs: Math.round(600 / 1.15), endMs: Math.round(1100 / 1.15) },
    ])
    expect(row.sourceTimings).toEqual(TIMINGS)
  })

  it('in mock storage keeps the mock key for both and derives the duration', async () => {
    store.mode = 'regenerated'
    const n = narration()
    const row = await storeNarrationTake({} as never, {
      take: audioRow(),
      narration: n,
      speed: 1.15,
    })
    expect(store.puts).toHaveLength(0)
    expect(row.r2Key).toBe('mock://voice/take-1.wav')
    expect(row.sourceR2Key).toBe('mock://voice/take-1.wav')
    expect(row.durationMs).toBe(Math.round(n.durationMs / 1.15))
  })
})

describe('storeNarrationTake when the stretch fails', () => {
  it('has already stored the bought take at speed 1, and still throws', async () => {
    store.stretchFails = true
    const n = narration()
    await expect(
      storeNarrationTake({} as never, { take: audioRow(), narration: n, speed: 1.15 }),
    ).rejects.toThrow('ffmpeg is not here')
    expect(store.writes).toEqual(['storeTakeAudio'])
    expect(store.puts).toHaveLength(1)
    expect(store.row).toMatchObject({
      r2Key: store.puts[0],
      sourceR2Key: store.puts[0],
      speed: 1,
      costUsd: '0.012300',
      durationMs: n.durationMs,
      status: 'generated',
    })
  })

  it('makes one write at speed 1 and two when it stretches', async () => {
    await storeNarrationTake({} as never, { take: audioRow(), narration: narration(), speed: 1 })
    expect(store.writes).toEqual(['storeTakeAudio'])
    store.writes.length = 0
    await storeNarrationTake({} as never, { take: audioRow(), narration: narration(), speed: 1.15 })
    expect(store.writes).toEqual(['storeTakeAudio', 'storeDerivedTakeAudio'])
  })
})

describe('rederiveTake', () => {
  it('round trip 1.00 to 1.15 to 1.00 restores the source and leaves the cost alone', async () => {
    const n = narration()
    const first = await storeNarrationTake({} as never, {
      take: audioRow(),
      narration: n,
      speed: 1,
    })
    currentRow = first
    const objectsAfterBuy = store.objects.size

    const fast = await rederiveTake({} as never, currentRow, 1.15, null)
    expect(fast.speed).toBe(1.15)
    expect(fast.r2Key).toMatch(/@1\.15\.wav$/)
    expect(fast.r2Key).not.toBe(first.sourceR2Key)
    expect(Math.abs((fast.durationMs ?? 0) - Math.round(n.durationMs / 1.15))).toBeLessThanOrEqual(
      1,
    )
    expect(fast.timings).not.toEqual(first.sourceTimings)
    currentRow = fast
    expect(store.objects.size).toBe(objectsAfterBuy + 1)

    const back = await rederiveTake({} as never, currentRow, 1, null)
    expect(back.r2Key).toBe(first.sourceR2Key)
    expect(back.durationMs).toBe(first.sourceDurationMs)
    expect(back.timings).toEqual(first.sourceTimings)
    expect(back.speed).toBe(1)
    expect(currentRow.costUsd).toBe(first.costUsd)
    expect(first.costUsd).toBe('0.012300')
    // The source object was never rewritten.
    expect(store.objects.get(first.sourceR2Key as string)).toEqual(Uint8Array.from(n.wav))
  })

  it('stretches from the source each time, never from the stretched copy', async () => {
    const n = narration()
    currentRow = await storeNarrationTake({} as never, {
      take: audioRow(),
      narration: n,
      speed: 1.15,
    })
    const slower = await rederiveTake({} as never, currentRow, 0.9, null)
    expect(Math.abs((slower.durationMs ?? 0) - Math.round(n.durationMs / 0.9))).toBeLessThanOrEqual(
      1,
    )
  })

  it('regenerates a mock take from its seed and stretches it', async () => {
    store.mode = 'regenerated'
    const text = 'hello world and then a good deal more words to speak'
    const base = {
      ...audioRow(),
      r2Key: 'mock://voice/take-1.wav',
      sourceR2Key: 'mock://voice/take-1.wav',
    }
    const pcm = mockNarrationPcm(text, mockTakeSeed('voice-1', 'key-1#1'), 150)
    const sourceMs = Math.round((pcm.length / 2 / 24000) * 1000)
    currentRow = {
      ...base,
      sourceDurationMs: sourceMs,
      sourceTimings: TIMINGS,
      durationMs: sourceMs,
      costUsd: '0.5',
    } as unknown as VoiceTakeRow

    const fast = await rederiveTake({} as never, currentRow, 1.25, { text, wordsPerMinute: 150 })
    expect(store.puts).toHaveLength(0)
    expect(Math.abs((fast.durationMs ?? 0) - Math.round(sourceMs / 1.25))).toBeLessThanOrEqual(1)
    expect(fast.r2Key).toBe('mock://voice/take-1.wav')
  })

  it('takes a speed-1 take with no source columns as its own source, and records it', async () => {
    const n = narration()
    const first = await storeNarrationTake({} as never, {
      take: audioRow(),
      narration: n,
      speed: 1,
    })
    // What the old code left between the migration and the cut-over.
    const legacy = {
      ...first,
      sourceR2Key: null,
      sourceDurationMs: null,
      sourceTimings: null,
    } as unknown as VoiceTakeRow
    store.row = null
    currentRow = legacy

    const fast = await rederiveTake({} as never, legacy, 1.15, null)
    expect(fast.speed).toBe(1.15)
    expect(fast.r2Key).toMatch(/@1\.15\.wav$/)
    expect(Math.abs((fast.durationMs ?? 0) - Math.round(n.durationMs / 1.15))).toBeLessThanOrEqual(
      1,
    )
    expect(fast.sourceR2Key).toBe(first.r2Key)
    expect(fast.sourceDurationMs).toBe(first.durationMs)
    expect(fast.sourceTimings).toEqual(TIMINGS)
    expect(fast.timings).toEqual([
      { text: 'Hello', startMs: 0, endMs: Math.round(500 / 1.15) },
      { text: 'world', startMs: Math.round(600 / 1.15), endMs: Math.round(1100 / 1.15) },
    ])
  })

  it('still refuses a stretched take with no source, whose original is gone', async () => {
    const stretched = {
      ...audioRow(),
      speed: 1.15,
      r2Key: 'voice/x@1.15.wav',
      durationMs: 2000,
      sourceR2Key: null,
      sourceDurationMs: null,
    } as unknown as VoiceTakeRow
    await expect(rederiveTake({} as never, stretched, 1, null)).rejects.toThrow(/source/i)
  })

  it('refuses a take that has no source audio', async () => {
    await expect(rederiveTake({} as never, audioRow(), 1.1, null)).rejects.toThrow(/source/i)
  })
})
