import { describe, expect, it } from 'vitest'
import { MIN_SHOT_RULE, minShotRule } from './min-shot-rule'

describe('minShotRule', () => {
  it('with no opening is the unchanged line', () => {
    expect(minShotRule(1, null)).toBe(MIN_SHOT_RULE)
    expect(minShotRule(1)).toBe(MIN_SHOT_RULE)
  })
  it('with an opening adds the window allowance', () => {
    const line = minShotRule(1, { windowMs: 90_000, shotSeconds: 2.5 })
    expect(line).toBe(
      MIN_SHOT_RULE.replace(/\.$/, '; inside the opening window a still needs only 2 seconds.'),
    )
  })
})
