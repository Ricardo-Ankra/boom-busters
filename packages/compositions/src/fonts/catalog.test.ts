import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  AVAILABLE_FONTS,
  GOOGLE_FONTS,
  assertKnownFamily,
  availableFont,
  findGoogleFont,
  googleFont,
  googleFontsHref,
  isMonospaced,
  nearestWeight,
} from './catalog'

describe('AVAILABLE_FONTS (the house picks)', () => {
  it('covers every typography role', () => {
    for (const role of ['heading', 'title', 'body', 'numbers', 'captions'] as const) {
      expect(AVAILABLE_FONTS.some((font) => font.roles.includes(role))).toBe(true)
    }
  })

  it('is SIL OFL throughout, safe for commercial video', () => {
    for (const font of AVAILABLE_FONTS) {
      expect(font.licence).toBe('SIL OFL 1.1')
    }
  })

  it("bundles the default brand's families and weights", () => {
    const typography = DEFAULT_SETTINGS.brandKit.typography
    for (const role of Object.values(typography)) {
      const font = availableFont(role.family)
      expect(font, `family ${role.family}`).toBeDefined()
      expect(font!.weights, `${role.family} ${role.weight}`).toContain(role.weight)
    }
  })

  it('keeps the bundled weights for a bundled family, not every weight Google serves', () => {
    expect(availableFont('Inter')!.weights).toEqual([400, 500, 600, 700, 800])
  })
})

describe('GOOGLE_FONTS', () => {
  it('holds the Google Fonts library, under Google’s own names', () => {
    expect(GOOGLE_FONTS.length).toBeGreaterThan(1500)
    expect(googleFont('Lora')!.weights).toEqual([400, 500, 600, 700])
    expect(googleFont('Source Serif 4')).toBeDefined()
    expect(googleFont('Baloo 2')).toBeDefined()
    expect(googleFont('Source Serif Four')).toBeUndefined()
    expect(googleFont('Comic Sans MS')).toBeUndefined()
  })

  it('holds every house pick', () => {
    for (const font of AVAILABLE_FONTS) expect(googleFont(font.family)).toBeDefined()
  })

  it('finds a family typed in any case, with stray spaces', () => {
    expect(findGoogleFont('  playfair display ')?.family).toBe('Playfair Display')
    expect(findGoogleFont('nope nope')).toBeUndefined()
  })

  it('serves any Google family through availableFont', () => {
    expect(availableFont('Lora')!.weights).toEqual([400, 500, 600, 700])
  })

  it('knows which families are monospaced', () => {
    expect(isMonospaced('JetBrains Mono')).toBe(true)
    expect(isMonospaced('Roboto Mono')).toBe(true)
    expect(isMonospaced('Inter')).toBe(false)
  })
})

describe('nearestWeight', () => {
  it('snaps a weight the face lacks to the nearest it has, the heavier on a tie', () => {
    expect(nearestWeight('Lora', 800)).toBe(700)
    expect(nearestWeight('Lora', 300)).toBe(400)
    expect(nearestWeight('Lora', 600)).toBe(600)
    expect(nearestWeight('Space Grotesk', 250)).toBe(300)
  })

  it('leaves the weight alone for an unknown family', () => {
    expect(nearestWeight('Comic Sans MS', 650)).toBe(650)
  })
})

describe('assertKnownFamily', () => {
  it('returns the entry for a bundled or Google family', () => {
    expect(assertKnownFamily('Inter').family).toBe('Inter')
    expect(assertKnownFamily('Lora').family).toBe('Lora')
  })

  it('fails loudly for a family Google does not serve', () => {
    expect(() => assertKnownFamily('Comic Sans MS')).toThrow(/not a Google Fonts family/)
  })
})

describe('googleFontsHref', () => {
  it('asks the CSS API for each family at its weights', () => {
    expect(
      googleFontsHref([
        { family: 'Lora', weights: [700, 400, 400] },
        { family: 'Playfair Display', weights: [700] },
      ]),
    ).toBe(
      'https://fonts.googleapis.com/css2?family=Lora:wght@400;700&family=Playfair+Display:wght@700&display=block',
    )
  })

  it('is null with nothing to ask for', () => {
    expect(googleFontsHref([])).toBeNull()
  })
})
