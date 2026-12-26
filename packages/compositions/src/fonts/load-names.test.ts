import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AVAILABLE_FONTS } from './catalog'
import { loadBrandFonts } from './load'

/**
 * Against the real font package, unlike load.test.ts: it renames some of
 * Google's families ("Source Serif 4" became "Source Serif Four"), and a face
 * registered under a name no component asks for falls back without a word.
 */
describe('the bundled faces', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('register under the names the catalogue and the components use', async () => {
    const registered = new Map<string, Set<number>>()
    class StubFontFace {
      status = 'unloaded'
      constructor(
        readonly family: string,
        readonly source: string,
        readonly descriptors: { weight: string },
      ) {}
      load() {
        return Promise.resolve(this)
      }
    }
    vi.stubGlobal('FontFace', StubFontFace)
    vi.stubGlobal('document', {
      fonts: {
        add: (face: StubFontFace) => {
          const weights = registered.get(face.family) ?? new Set<number>()
          registered.set(face.family, weights.add(Number(face.descriptors.weight)))
        },
      },
    })

    for (const font of AVAILABLE_FONTS) {
      const typography = structuredClone(DEFAULT_SETTINGS.brandKit.typography)
      typography.body = { ...typography.body, family: font.family }
      await loadBrandFonts(typography)
    }

    for (const font of AVAILABLE_FONTS) {
      expect([...(registered.get(font.family) ?? [])].sort(), font.family).toEqual(font.weights)
    }
  })
})
