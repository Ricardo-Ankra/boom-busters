import { DEFAULT_SETTINGS, type BrandKitTokens } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const bundled = vi.hoisted(() => ({ calls: [] as string[] }))
const env = vi.hoisted(() => ({ isRendering: false }))
const remotion = vi.hoisted(() => ({ delayRender: vi.fn(() => 1), continueRender: vi.fn() }))

function stubLoader(name: string) {
  return () => {
    bundled.calls.push(name)
    return { waitUntilDone: () => Promise.resolve(undefined) }
  }
}
vi.mock('@remotion/google-fonts/Inter', () => ({ loadFont: stubLoader('Inter') }))
vi.mock('@remotion/google-fonts/Archivo', () => ({ loadFont: stubLoader('Archivo') }))
vi.mock('@remotion/google-fonts/JetBrainsMono', () => ({ loadFont: stubLoader('JetBrains Mono') }))
vi.mock('@remotion/google-fonts/SourceSerif4', () => ({ getInfo: () => ({}) }))
vi.mock('@remotion/google-fonts/from-info', () => ({
  loadFontFromInfo: (info: { fontFamily: string }) => stubLoader(info.fontFamily)(),
}))
vi.mock('remotion', () => ({
  delayRender: remotion.delayRender,
  continueRender: remotion.continueRender,
  cancelRender: vi.fn(),
  getRemotionEnvironment: () => env,
}))

const { loadBrandFonts, weightsToLoad } = await import('./load')

/** A document just big enough for the loader: a head to append links to, and a font set. */
function fakeDocument(fail = false) {
  const links: { rel: string; href: string; onload?: () => void; onerror?: () => void }[] = []
  const loaded: string[] = []
  const doc = {
    head: {
      appendChild: (link: (typeof links)[number]) => {
        links.push(link)
        queueMicrotask(() => (fail ? link.onerror?.() : link.onload?.()))
      },
    },
    createElement: () => ({ rel: '', href: '' }),
    querySelector: (selector: string) => links.find((link) => selector.includes(link.href)) ?? null,
    fonts: { load: async (font: string) => (loaded.push(font), []) },
  }
  return { doc: doc as unknown as Document, links, loaded }
}

function typography(
  overrides: Partial<
    Record<keyof BrandKitTokens['typography'], { family: string; weight: number }>
  >,
): BrandKitTokens['typography'] {
  const t = structuredClone(DEFAULT_SETTINGS.brandKit.typography)
  for (const [role, face] of Object.entries(overrides)) {
    Object.assign(t[role as keyof typeof t], face)
  }
  return t
}

beforeEach(() => {
  bundled.calls = []
  env.isRendering = false
  remotion.delayRender.mockClear()
  remotion.continueRender.mockClear()
})

describe('loadBrandFonts', () => {
  it('loads the house picks through their bundled loaders and asks Google for nothing', async () => {
    const { doc, links } = fakeDocument()
    await loadBrandFonts(DEFAULT_SETTINGS.brandKit.typography, doc)
    expect(new Set(bundled.calls)).toEqual(new Set(['Inter', 'JetBrains Mono', 'Source Serif 4']))
    expect(links).toHaveLength(0)
  })

  it('loads any other Google family from the CSS API and waits for its faces', async () => {
    const { doc, links, loaded } = fakeDocument()
    await loadBrandFonts(
      typography({
        heading: { family: 'Playfair Display', weight: 800 },
        title: { family: 'Playfair Display', weight: 700 },
        body: { family: 'Lora', weight: 400 },
      }),
      doc,
    )
    expect(links).toHaveLength(1)
    expect(links[0]!.href).toBe(
      'https://fonts.googleapis.com/css2?family=Lora:wght@400;600;700&family=Playfair+Display:wght@400;600;700;800&display=block',
    )
    expect(loaded).toContain('800 16px "Playfair Display"')
    expect(loaded).toContain('400 16px "Lora"')
  })

  it('does not add the same stylesheet twice', async () => {
    const { doc, links } = fakeDocument()
    const t = typography({ body: { family: 'Lora', weight: 400 } })
    await loadBrandFonts(t, doc)
    await loadBrandFonts(t, doc)
    expect(links).toHaveLength(1)
  })

  it('fails when Google refuses the stylesheet', async () => {
    const { doc } = fakeDocument(true)
    await expect(
      loadBrandFonts(typography({ body: { family: 'Lora', weight: 400 } }), doc),
    ).rejects.toThrow(/Lora/)
  })

  it('throws at once for a family Google does not serve', () => {
    const { doc } = fakeDocument()
    expect(() =>
      loadBrandFonts(typography({ body: { family: 'Comic Sans MS', weight: 400 } }), doc),
    ).toThrow(/not a Google Fonts family/)
  })
})

describe('the render hold (decision 493)', () => {
  it('holds a render until the faces load, and releases it', async () => {
    env.isRendering = true
    const { doc } = fakeDocument()
    await loadBrandFonts(typography({ body: { family: 'Merriweather', weight: 400 } }), doc)
    expect(remotion.delayRender).toHaveBeenCalledTimes(1)
    expect(remotion.continueRender).toHaveBeenCalledWith(1)
  })

  it('holds nothing in the console, where a slow font just draws late', async () => {
    const { doc } = fakeDocument()
    await loadBrandFonts(typography({ body: { family: 'Karla', weight: 400 } }), doc)
    expect(remotion.delayRender).not.toHaveBeenCalled()
  })
})

describe('weightsToLoad', () => {
  it('takes the nearest faces to the role weights and to regular, semibold and bold', () => {
    expect(weightsToLoad('Lora', [800])).toEqual([400, 600, 700])
    expect(weightsToLoad('Space Grotesk', [300])).toEqual([300, 400, 600, 700])
  })
})
