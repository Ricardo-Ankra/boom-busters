import { ContentPolicyError, RealPersonError, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { slotRefusalOf } from './slot-refusal'

describe('slotRefusalOf', () => {
  it("tells the app's own refusal from the image model's (decision 574)", () => {
    expect(slotRefusalOf(new RealPersonError('Ambady is a real person'))).toMatchObject({
      reason: 'Ambady is a real person',
      withheld: true,
    })
    const theirs = slotRefusalOf(new ContentPolicyError('google', 'SAFETY'))
    expect(theirs?.reason).toBe('google: SAFETY')
    expect(theirs).not.toHaveProperty('withheld')
  })

  it('is null for any other failure', () => {
    expect(slotRefusalOf(new ValidationError('no key'))).toBeNull()
    expect(slotRefusalOf('boom')).toBeNull()
  })
})
