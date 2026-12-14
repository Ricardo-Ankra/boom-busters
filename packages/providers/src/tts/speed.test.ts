import { describe, expect, test } from 'vitest'
import { mockStretchPcm, scaleTimings } from './speed'

describe('speed helpers', () => {
  test('scaleTimings divides by the speed and rounds', () => {
    expect(scaleTimings([{ text: 'a', startMs: 0, endMs: 1150 }], 1.15, 1000)).toEqual([
      { text: 'a', startMs: 0, endMs: 1000 },
    ])
  })

  test('scaleTimings keeps words in order and inside the take', () => {
    const out = scaleTimings(
      [
        { text: 'a', startMs: 0, endMs: 101 },
        { text: 'b', startMs: 100, endMs: 2400 },
      ],
      1.2,
      1990,
    )
    expect(out[1]!.startMs).toBeGreaterThanOrEqual(out[0]!.endMs)
    expect(out[1]!.endMs).toBe(1990)
  })

  test('scaleTimings at speed 1 returns equal timings', () => {
    const input = [
      { text: 'a', startMs: 0, endMs: 400 },
      { text: 'b', startMs: 450, endMs: 900 },
    ]
    const out = scaleTimings(input, 1, 1000)
    expect(out).toEqual(input)
    expect(out).not.toBe(input)
  })

  test('mockStretchPcm shortens by the speed and is the identity at 1', async () => {
    const pcm = Buffer.alloc(24_000 * 2) // 1 s
    expect((await mockStretchPcm(pcm, 24_000, 1.15)).length).toBe(Math.floor(24_000 / 1.15) * 2)
    expect(await mockStretchPcm(pcm, 24_000, 1)).toBe(pcm)
  })
})
