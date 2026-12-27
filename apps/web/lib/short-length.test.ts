import type { Timeline } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { formatRuntime, overShortLength, shortLengthMessage, shortRuntimeMs } from './short-length'

/** A timeline whose words and pictures end where the case says. */
function timelineOf(ends: { narrationEndMs: number; slotsEndMs: number }): Timeline {
  return {
    narration: [{ startMs: 0, durationMs: ends.narrationEndMs }],
    slots: [{ startMs: 0, durationMs: ends.slotsEndMs }],
  } as unknown as Timeline
}

describe('the point Short length gate (decision 500)', () => {
  it('measures the whole Short, the hold at the end included', () => {
    expect(shortRuntimeMs(timelineOf({ narrationEndMs: 34_000, slotsEndMs: 34_500 }))).toBe(34_500)
    // A Short stored before the hold ends with its words.
    expect(shortRuntimeMs(timelineOf({ narrationEndMs: 34_000, slotsEndMs: 34_000 }))).toBe(34_000)
  })

  it('holds a study that only its hold takes over 60 s (Review Focus 1)', () => {
    const runtimeMs = shortRuntimeMs(timelineOf({ narrationEndMs: 59_800, slotsEndMs: 60_300 }))
    expect(overShortLength(runtimeMs, 'study')).toBe(true)
    expect(overShortLength(60_000, 'study')).toBe(false)
    expect(overShortLength(56_000)).toBe(true)
    expect(shortLengthMessage(60_300, 'study')).toContain('over the 60 s')
  })

  it('holds a Short over 55 s and lets one at 55 s through', () => {
    expect(overShortLength(55_000)).toBe(false)
    expect(overShortLength(55_001)).toBe(true)
    expect(overShortLength(null)).toBe(false)
  })

  it('says the runtime, the limit and both ways on', () => {
    expect(shortLengthMessage(71_400)).toBe(
      'This Short runs 71.4 s, over the 55 s a Short may run. Tighten the script in the studio, or press Render anyway to render it as it is.',
    )
  })

  it('never calls a Short just over the limit "55 s"', () => {
    expect(formatRuntime(55_001)).toBe('55.1 s')
    expect(formatRuntime(61_000)).toBe('61 s')
    expect(formatRuntime(60_600)).toBe('60.6 s')
  })
})
