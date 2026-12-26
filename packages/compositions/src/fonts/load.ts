import { loadFont as loadArchivo } from '@remotion/google-fonts/Archivo'
import { loadFont as loadInter } from '@remotion/google-fonts/Inter'
import { loadFont as loadJetBrainsMono } from '@remotion/google-fonts/JetBrainsMono'
import { getInfo as sourceSerifInfo } from '@remotion/google-fonts/SourceSerif4'
import { loadFontFromInfo } from '@remotion/google-fonts/from-info'
import { cancelRender, continueRender, delayRender, getRemotionEnvironment } from 'remotion'
import type { BrandKitTokens } from '@boom-busters/schemas'
import { assertKnownFamily, googleFontsHref, nearestWeight } from './catalog'

/**
 * Font loading for compositions. The house picks load through their bundled
 * loaders, exactly the weights the catalog bundles, as they always have. Any
 * other Google Fonts family (decision 491) loads from Google's CSS API: one
 * stylesheet for all of them, then the faces are awaited under a
 * delayRender, so no frame draws before they are usable. Both paths are
 * idempotent: callers fire this on every render.
 */

const LOADERS: Record<string, () => { waitUntilDone: () => Promise<unknown> }> = {
  Inter: () =>
    loadInter('normal', { weights: ['400', '500', '600', '700', '800'], subsets: ['latin'] }),
  Archivo: () =>
    loadArchivo('normal', { weights: ['500', '600', '700', '800'], subsets: ['latin'] }),
  'JetBrains Mono': () =>
    loadJetBrainsMono('normal', { weights: ['400', '500', '600', '700'], subsets: ['latin'] }),
  // Registered under Google's name, not the package's "Source Serif Four":
  // everything that sets this face asks for "Source Serif 4", and until
  // decision 580 the headline card drew in whatever serif the machine had.
  'Source Serif 4': () =>
    loadFontFromInfo({ ...sourceSerifInfo(), fontFamily: 'Source Serif 4' }, 'normal', {
      weights: ['400', '600', '700'],
      subsets: ['latin'],
    }),
}

/**
 * Regular, semibold and bold beside the role weights: the end card sets its
 * own 600, and a designed graphic may ask for any of the three.
 */
const ALWAYS_WEIGHTS = [400, 600, 700]

/** The faces to load for a Google family: the nearest it has to each role weight and to regular, semibold and bold. */
export function weightsToLoad(family: string, roleWeights: readonly number[]): number[] {
  const wanted = [...roleWeights, ...ALWAYS_WEIGHTS].map((weight) => nearestWeight(family, weight))
  return [...new Set(wanted)].sort((a, b) => a - b)
}

const pending = new WeakMap<Document, Map<string, Promise<void>>>()

function loadStylesheet(
  doc: Document,
  href: string,
  faces: readonly { family: string; weights: readonly number[] }[],
): Promise<void> {
  let byHref = pending.get(doc)
  if (!byHref) {
    byHref = new Map()
    pending.set(doc, byHref)
  }
  const existing = byHref.get(href)
  if (existing) return existing

  const names = faces.map((face) => face.family).join(', ')
  // Held only in a render (decision 493): in the console a slow font just
  // draws late, and an unreleased hold would cancel nothing but leave a
  // stray timeout behind.
  const rendering = getRemotionEnvironment().isRendering
  const handle = rendering
    ? delayRender(`Loading Google Fonts: ${names}`, { timeoutInMilliseconds: 60_000 })
    : null
  const release = () => {
    if (handle !== null) continueRender(handle)
  }
  const load = new Promise<void>((resolve, reject) => {
    const link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.onload = () => resolve()
    link.onerror = () => reject(new Error(`Google Fonts refused the stylesheet for ${names}`))
    doc.head.appendChild(link)
  })
    .then(() =>
      Promise.all(
        faces.flatMap((face) =>
          face.weights.map((weight) => doc.fonts.load(`${weight} 16px "${face.family}"`)),
        ),
      ),
    )
    .then(release)
    .catch((error: unknown) => {
      // Forget the failure so a later call can try again, then fail loudly in a render.
      byHref.delete(href)
      release()
      if (rendering) cancelRender(error)
      throw error
    })
  byHref.set(href, load)
  return load
}

/**
 * Load every family the brand's typography names. Throws synchronously on a
 * family Google does not serve; resolves when all faces are usable.
 */
export function loadBrandFonts(
  typography: BrandKitTokens['typography'],
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): Promise<void> {
  // Always loaded, whatever the Brand Kit says: the headline card sets the
  // masthead and the headline in this serif rather than in a brand role
  // (decision 257), so no typography choice can announce that it is needed.
  const bundled = new Set<string>(['Source Serif 4'])
  const google = new Map<string, number[]>()
  for (const role of Object.values(typography)) {
    assertKnownFamily(role.family)
    if (LOADERS[role.family]) bundled.add(role.family)
    else google.set(role.family, [...(google.get(role.family) ?? []), role.weight])
  }

  const loads: Promise<unknown>[] = [...bundled].map((family) => {
    const loader = LOADERS[family]
    if (!loader) throw new Error(`font "${family}" is bundled but has no loader`)
    return loader().waitUntilDone()
  })

  const faces = [...google]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([family, weights]) => ({ family, weights: weightsToLoad(family, weights) }))
  const href = googleFontsHref(faces)
  if (href && doc) loads.push(loadStylesheet(doc, href, faces))

  return Promise.all(loads).then(() => undefined)
}
