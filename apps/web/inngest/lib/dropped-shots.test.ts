import { describe, expect, it } from 'vitest'
import { droppedShotsMessage } from './dropped-shots'

const PROMPT = 'brief.prompt: Invalid input: expected string, received undefined'

describe('droppedShotsMessage', () => {
  it('says nothing when no chapter dropped a shot', () => {
    expect(droppedShotsMessage([])).toBeNull()
    expect(droppedShotsMessage([{ chapter: 1, reasons: [] }])).toBeNull()
  })

  it('names each dropping chapter with its count and its distinct reasons', () => {
    expect(
      droppedShotsMessage([
        { chapter: 1, reasons: [] },
        { chapter: 2, reasons: [PROMPT, PROMPT, PROMPT] },
        { chapter: 7, reasons: ['paragraph 9 does not exist in this chapter'] },
      ]),
    ).toBe(
      `4 planned shots dropped as malformed or citing unknown claims: chapter 2, 3 (${PROMPT}); ` +
        'chapter 7, 1 (paragraph 9 does not exist in this chapter). ' +
        'The narration they were for may have no shot; the board notes each gap.',
    )
  })

  it('shows two reasons a chapter and counts the rest, clipping long ones', () => {
    const long = `x${'y'.repeat(300)}`
    const message = droppedShotsMessage([{ chapter: 3, reasons: [long, 'b', 'c', 'd'] }])!
    expect(message).toMatch(/^4 planned shots dropped/)
    expect(message).toContain('chapter 3, 4 (')
    expect(message).toContain('…; b; and 2 more)')
    expect(message).not.toContain('y'.repeat(200))
  })
})
