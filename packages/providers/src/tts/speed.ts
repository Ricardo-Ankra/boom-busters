import type { WordTiming } from '@boom-busters/schemas'

/** Time-stretches s16le mono PCM by `speed` (pitch kept) and returns the shorter PCM. */
export type PcmStretcher = (pcm: Buffer, sampleRate: number, speed: number) => Promise<Buffer>

/**
 * Word timings of a take after it was stretched by `speed`: both ends divided and rounded, words
 * kept in order and inside the stretched take's `durationMs`.
 */
export function scaleTimings(
  timings: readonly WordTiming[],
  speed: number,
  durationMs: number,
): WordTiming[] {
  if (speed === 1) return timings.map((t) => ({ ...t }))
  const out: WordTiming[] = []
  let previousEnd = 0
  for (const t of timings) {
    const startMs = Math.min(Math.max(Math.round(t.startMs / speed), previousEnd), durationMs)
    const endMs = Math.min(Math.max(Math.round(t.endMs / speed), startMs), durationMs)
    out.push({ ...t, startMs, endMs })
    previousEnd = endMs
  }
  return out
}

/** Mock-mode stretcher: drops samples to reach the length. It shifts pitch, which nobody hears. */
export const mockStretchPcm: PcmStretcher = async (pcm, _sampleRate, speed) => {
  if (speed === 1) return pcm
  const samples = Math.floor(pcm.length / 2 / speed)
  const out = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) {
    pcm.copy(out, i * 2, Math.floor(i * speed) * 2, Math.floor(i * speed) * 2 + 2)
  }
  return out
}
