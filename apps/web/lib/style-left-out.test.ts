// @vitest-environment node

import type { ImageLook } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { styleLeftOut, styleLeftOutNote } from './style-left-out'

const picture = {
  r2Key: 'boom-busters/style/c/abc.png',
  contentHash: 'abc',
  mimeType: 'image/png' as const,
  width: 800,
  height: 600,
}
const withPicture: ImageLook = { medium: 'painting', styleLine: 'Gouache.', stylePicture: picture }
const withoutPicture: ImageLook = { medium: 'painting', styleLine: 'Gouache.' }
const photograph: ImageLook = { medium: 'photograph' }
const takesNone = { characters: 3, objects: 2, styles: 0 }
const takesOne = { characters: 3, objects: 2, styles: 1 }

describe('styleLeftOutNote', () => {
  it('says the model takes no style picture, and where to route instead', () => {
    expect(styleLeftOutNote(withPicture, takesNone, 'Gemini 2.5 Flash Image')).toBe(
      "Drawn without the channel's style picture: Gemini 2.5 Flash Image takes none. " +
        'Route stills at Gemini 3 Pro Image in Settings, Models.',
    )
    expect(styleLeftOut(withPicture, takesNone)).toBe(true)
  })

  it('is null when the model takes the picture', () => {
    expect(styleLeftOutNote(withPicture, takesOne, 'Gemini 3 Pro Image')).toBeNull()
    expect(styleLeftOut(withPicture, takesOne)).toBe(false)
  })

  it('is null when the look has no picture, or is a photograph', () => {
    expect(styleLeftOutNote(withoutPicture, takesNone, 'Any')).toBeNull()
    expect(styleLeftOutNote(photograph, takesNone, 'Any')).toBeNull()
    expect(styleLeftOut(photograph, takesNone)).toBe(false)
  })
})
