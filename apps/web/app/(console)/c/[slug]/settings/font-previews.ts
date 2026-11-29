import { nearestWeight } from '@boom-busters/compositions/fonts'

/**
 * Previews for the font picker (decision 493): each name drawn in its own
 * face. Google's CSS API is asked only for the letters of the names on show,
 * a few kilobytes a face, and the faces are registered under a preview name,
 * because a face cut down to a few letters, registered under the real name,
 * would stand in for the real font wherever that font is used on the page.
 */

const PREVIEW_PREFIX = 'BB Preview '
const loaded = new Set<string>()

/** The family name a font's preview face is registered under. */
export function previewFamily(family: string): string {
  return `${PREVIEW_PREFIX}${family}`
}

export async function loadFontPreviews(families: readonly string[]): Promise<void> {
  const fresh = [...new Set(families)].filter((family) => !loaded.has(family))
  if (fresh.length === 0 || typeof document === 'undefined') return
  for (const family of fresh) loaded.add(family)

  const params = new URLSearchParams()
  for (const family of fresh)
    params.append('family', `${family}:wght@${nearestWeight(family, 400)}`)
  params.set('text', [...new Set(fresh.join(''))].join(''))
  params.set('display', 'swap')

  try {
    const response = await fetch(`https://fonts.googleapis.com/css2?${params.toString()}`)
    if (!response.ok) throw new Error(`Google Fonts answered ${response.status}`)
    const css = await response.text()
    const style = document.createElement('style')
    style.dataset['fontPreviews'] = ''
    style.textContent = css.replace(
      /font-family:\s*'([^']+)'/g,
      (_match, name: string) => `font-family: '${previewFamily(name)}'`,
    )
    document.head.appendChild(style)
  } catch {
    // The names still show, in the console's own face; a later look tries again.
    for (const family of fresh) loaded.delete(family)
  }
}
