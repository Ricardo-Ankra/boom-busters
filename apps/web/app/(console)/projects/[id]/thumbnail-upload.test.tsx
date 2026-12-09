import { describe, expect, it, vi } from 'vitest'

vi.mock('./publish-actions', () => ({ uploadThumbnail: vi.fn() }))

import { prepareThumbnailFile } from './thumbnail-upload'

const MB = 1024 * 1024

type FakeBitmap = { width: number; height: number; close: () => void }

/** A file of `bytes` bytes; its content is never read by the fake codec. */
function sized(bytes: number, name = 'cover.png', type = 'image/png'): File {
  return new File([new Uint8Array(bytes)], name, { type })
}

/** Decodes to width × height and encodes to `bytes` bytes. */
function codecOf(width: number, height: number, bytes: number) {
  const encode = vi.fn(
    async (_image: FakeBitmap, _w: number, _h: number, type: string, _quality?: number) =>
      new Blob([new Uint8Array(bytes)], { type }),
  )
  return { decode: async (): Promise<FakeBitmap> => ({ width, height, close: () => {} }), encode }
}

describe('prepareThumbnailFile (decision 526)', () => {
  it('sends a file under 2 MB as it was picked, with no note', async () => {
    const file = sized(MB)
    const codec = codecOf(1280, 720, 0)
    expect(await prepareThumbnailFile(file, 'master', codec)).toEqual({
      ok: true,
      file,
      note: null,
    })
    expect(codec.encode).not.toHaveBeenCalled()
  })

  it('makes a big master a 1280×720 JPEG and says so', async () => {
    const codec = codecOf(3840, 2160, 600_000)
    const result = await prepareThumbnailFile(sized(6 * MB, 'cover.png'), 'master', codec)

    expect(codec.encode).toHaveBeenCalledWith(expect.anything(), 1280, 720, 'image/jpeg', 0.92)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.file.name).toBe('cover.jpg')
    expect(result.file.type).toBe('image/jpeg')
    expect(result.note).toBe('Made smaller to fit: 6 MB became 0.6 MB, 1280×720, JPEG.')
  })

  it('makes a big Short cover its own 1080×1920', async () => {
    const codec = codecOf(2160, 3840, 500_000)
    const result = await prepareThumbnailFile(sized(5 * MB), 'short', codec)
    expect(codec.encode).toHaveBeenCalledWith(expect.anything(), 1080, 1920, 'image/jpeg', 0.92)
    expect(result.ok).toBe(true)
  })

  it('refuses a file that is neither PNG nor JPEG before trying to shrink it', async () => {
    const codec = codecOf(3840, 2160, 500_000)
    const result = await prepareThumbnailFile(
      sized(5 * MB, 'cover.webp', 'image/webp'),
      'master',
      codec,
    )
    expect(result).toEqual({ ok: false, error: 'Only PNG or JPEG: export one from Canva.' })
    expect(codec.encode).not.toHaveBeenCalled()
  })
})
