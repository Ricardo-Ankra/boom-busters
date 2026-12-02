import { describe, expect, it } from 'vitest'
import { formatRuntime, narrationEndMs, overShortLength, shortLengthMessage } from './short-length'

describe('the point Short length gate (decision 500)', () => {
  it('measures the runtime where the narration ends, whatever the order', () => {
    expect(
      narrationEndMs({
        narration: [
          { r2Key: 'b', startMs: 30_000, durationMs: 4_000, chapterId: 'c', paragraphIndex: 1 },
          { r2Key: 'a', startMs: 0, durationMs: 29_850, chapterId: 'c', paragraphIndex: 0 },
        ],
      }),
    ).toBe(34_000)
    expect(narrationEndMs({ narration: [] })).toBe(0)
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
