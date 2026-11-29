import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Previews from './font-previews'

// A fresh module per test: it remembers which faces it has fetched.
let loadFontPreviews: typeof Previews.loadFontPreviews
let previewFamily: typeof Previews.previewFamily

/**
 * Font names in the picker draw in their own faces (decision 493). Google is
 * asked only for the letters of the names, and the faces come back under a
 * preview name, so a cut-down face never stands in for the real one.
 */

const CSS = `@font-face {
  font-family: 'Lora';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/l/font?kit=abc) format('woff2');
}
@font-face {
  font-family: 'Playfair Display';
  font-weight: 400;
  src: url(https://fonts.gstatic.com/l/font?kit=def) format('woff2');
}`

const fetchMock = vi.fn(async () => new Response(CSS, { status: 200 }))

beforeEach(async () => {
  vi.resetModules()
  ;({ loadFontPreviews, previewFamily } = await import('./font-previews'))
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  document.head.querySelectorAll('style[data-font-previews]').forEach((node) => node.remove())
})
afterEach(() => vi.unstubAllGlobals())

describe('loadFontPreviews', () => {
  it('asks Google for only the letters of the names, at a weight each face has', async () => {
    await loadFontPreviews(['Lora', 'Playfair Display'])
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]))
    expect(url.origin + url.pathname).toBe('https://fonts.googleapis.com/css2')
    expect(url.searchParams.getAll('family')).toEqual([
      'Lora:wght@400',
      'Playfair Display:wght@400',
    ])
    const text = url.searchParams.get('text')!
    for (const char of 'LoraPlayfir Dsp') expect(text).toContain(char)
    expect(new Set(text).size).toBe(text.length)
  })

  it('renames the faces, so the real font is never shadowed', async () => {
    await loadFontPreviews(['Lora', 'Playfair Display'])
    const style = document.head.querySelector('style[data-font-previews]')!
    expect(style.textContent).toContain(`font-family: '${previewFamily('Lora')}'`)
    expect(style.textContent).toContain(`font-family: '${previewFamily('Playfair Display')}'`)
    expect(style.textContent).not.toContain("font-family: 'Lora'")
  })

  it('does not ask twice for a face it has', async () => {
    await loadFontPreviews(['Lora', 'Playfair Display'])
    await loadFontPreviews(['Lora'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('tries again later when Google fails', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 400 }))
    await loadFontPreviews(['Abel'])
    await loadFontPreviews(['Abel'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
