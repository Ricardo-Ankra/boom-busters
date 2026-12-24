import { describe, expect, it } from 'vitest'
import { ClipSoundSchema, footageCredit, FootageRightsSchema, rightsGaps } from './footage'

describe('footage rights (decision 573)', () => {
  it('asks each kind of footage for what a claim would ask', () => {
    expect(rightsGaps(undefined)).toEqual(['whose footage it is'])
    expect(rightsGaps({ basis: 'own' })).toEqual([])
    expect(rightsGaps({ basis: 'licensed' })).toEqual(['a link to where it came from'])
    expect(rightsGaps({ basis: 'commentary', sourceUrl: 'https://youtu.be/x' })).toEqual([
      'who made it',
      'what the narration says about it',
    ])
  })

  it('credits other people on screen, and neither the owner nor a stock licence', () => {
    expect(footageCredit({ basis: 'commentary', owner: 'France 2' })).toBe('Source: France 2')
    expect(footageCredit({ basis: 'own', owner: 'Me' })).toBeNull()
    expect(footageCredit({ basis: 'licensed', owner: 'Getty' })).toBeNull()
    expect(footageCredit(undefined)).toBeNull()
  })

  it('takes only a web address as a source', () => {
    expect(
      FootageRightsSchema.safeParse({ basis: 'open', sourceUrl: 'javascript:alert(1)' }).success,
    ).toBe(false)
  })

  it('keeps a heard clip between 3 and 12 seconds', () => {
    expect(ClipSoundSchema.safeParse({ fromMs: 0, durationMs: 2_000 }).success).toBe(false)
    expect(ClipSoundSchema.safeParse({ fromMs: 0, durationMs: 12_000 }).success).toBe(true)
    expect(ClipSoundSchema.safeParse({ fromMs: 0, durationMs: 13_000 }).success).toBe(false)
  })
})
