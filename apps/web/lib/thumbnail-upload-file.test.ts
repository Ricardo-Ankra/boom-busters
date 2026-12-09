import { describe, expect, it } from 'vitest'
import { THUMBNAIL_FORMAT_REFUSAL, readThumbnailUpload } from './thumbnail-upload-file'

/** A PNG header with the given size: all the check reads. */
function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'ascii')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

/** A JPEG start, one APP0 segment, then the frame header with the given size. */
function jpegBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(48)
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(bytes, 0)
  bytes.writeUInt16BE(16, 4)
  bytes.write('JFIF', 6, 'ascii')
  Buffer.from([0xff, 0xc0]).copy(bytes, 20)
  bytes.writeUInt16BE(17, 22)
  bytes[24] = 8
  bytes.writeUInt16BE(height, 25)
  bytes.writeUInt16BE(width, 27)
  return bytes
}

const file = (bytes: Buffer, name: string) => new File([new Uint8Array(bytes)], name)

describe('readThumbnailUpload', () => {
  it('reads a PNG and a JPEG from their bytes, not their names', async () => {
    const png = await readThumbnailUpload(file(pngBytes(1280, 720), 'named.jpg'), 'master')
    expect(png).toMatchObject({ ok: true, mime: 'image/png', ext: 'png' })

    const jpeg = await readThumbnailUpload(file(jpegBytes(1920, 1080), 'named.png'), 'master')
    expect(jpeg).toMatchObject({ ok: true, mime: 'image/jpeg', ext: 'jpg' })
  })

  it('refuses a format that is neither, and bytes it cannot size', async () => {
    const webp = Buffer.alloc(32)
    webp.write('RIFF', 0, 'ascii')
    webp.write('WEBPVP8 ', 8, 'ascii')
    expect(await readThumbnailUpload(file(webp, 'thumb.webp'), 'master')).toEqual({
      ok: false,
      error: THUMBNAIL_FORMAT_REFUSAL,
    })
    // A JPEG start with no frame header.
    const headless = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    expect(await readThumbnailUpload(file(headless, 'thumb.jpg'), 'master')).toEqual({
      ok: false,
      error: THUMBNAIL_FORMAT_REFUSAL,
    })
  })

  it('refuses an image under the target’s floor', async () => {
    const small = await readThumbnailUpload(file(jpegBytes(640, 360), 'small.jpg'), 'master')
    expect(small.ok).toBe(false)
    // The same file is the right shape for neither target: a Short wants a vertical one.
    const wide = await readThumbnailUpload(file(jpegBytes(1280, 720), 'wide.jpg'), 'short')
    expect(wide.ok).toBe(false)
  })

  it('refuses a file over 2 MB before reading it, and a missing file', async () => {
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png')
    expect(await readThumbnailUpload(big, 'master')).toEqual({
      ok: false,
      error: 'YouTube thumbnails must be 2 MB or less.',
    })
    expect(await readThumbnailUpload('not a file', 'master')).toEqual({
      ok: false,
      error: 'No file arrived.',
    })
  })
})
