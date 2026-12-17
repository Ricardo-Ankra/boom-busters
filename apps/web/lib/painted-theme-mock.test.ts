import { paletteIssues } from '@boom-busters/compositions'
import { mockPaintedTheme } from '@boom-busters/providers'
import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'

describe('mockPaintedTheme', () => {
  it('the mock proposal passes the palette checks', () => {
    const current = {
      colors: DEFAULT_SETTINGS.brandKit.colors,
      fonts: { heading: 'Inter', title: 'Inter', body: 'Inter' },
      styleGuideMd: 'Arrivals settle long.',
    }
    expect(paletteIssues(mockPaintedTheme(current).colors)).toEqual([])
  })

  it('caps the style guide at 4000 characters so Apply can save it', () => {
    const current = {
      colors: DEFAULT_SETTINGS.brandKit.colors,
      fonts: { heading: 'Inter', title: 'Inter', body: 'Inter' },
      styleGuideMd: 'x'.repeat(3990),
    }
    expect(mockPaintedTheme(current).styleGuideMd).toHaveLength(4000)
  })
})
