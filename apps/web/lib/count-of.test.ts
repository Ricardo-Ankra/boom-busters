import { describe, expect, it } from 'vitest'

import { countOf } from './count-of'

describe('countOf', () => {
  it('says "1 still", never "1 stills"', () => {
    expect(countOf(1, 'still', 'stills')).toBe('1 still')
  })

  it('uses the plural for none and for many', () => {
    expect(countOf(0, 'still', 'stills')).toBe('0 stills')
    expect(countOf(25, 'still', 'stills')).toBe('25 stills')
  })
})
