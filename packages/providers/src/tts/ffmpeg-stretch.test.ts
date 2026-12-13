import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { ffmpegBinaryDir, ffmpegStretchPcm, wavData } from './ffmpeg-stretch'

// 24 kHz mono s16le tone of the given length.
function sinePcm(ms: number): Buffer {
  const samples = Math.round((24_000 * ms) / 1000)
  const buf = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 24_000)), i * 2)
  }
  return buf
}

describe('ffmpegStretchPcm (runs the real binary: win32 locally, linux in CI)', () => {
  test('the packaged ffmpeg binary exists', () => {
    const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    expect(existsSync(join(ffmpegBinaryDir(), name))).toBe(true)
  })

  test('makes one second of tone 1/1.15 as long', async () => {
    const out = await ffmpegStretchPcm(sinePcm(1000), 24_000, 1.15)
    expect(Math.abs(out.length / 2 / 24 - 1000 / 1.15)).toBeLessThan(25) // ms
  })

  test('at 1 returns the input without spawning', async () => {
    const pcm = sinePcm(100)
    expect(await ffmpegStretchPcm(pcm, 24_000, 1)).toBe(pcm)
  })

  test('rejects with ffmpeg stderr on a bad speed', async () => {
    await expect(ffmpegStretchPcm(sinePcm(100), 24_000, 0)).rejects.toThrow(/atempo/i)
  })
})

describe('wavData', () => {
  test('returns the bytes after the data chunk header', () => {
    const wav = Buffer.concat([
      Buffer.from('RIFF\xff\xff\xff\xffWAVE', 'latin1'),
      Buffer.from('fmt ', 'ascii'),
      Buffer.from([4, 0, 0, 0, 1, 2, 3, 4]),
      Buffer.from('data\xff\xff\xff\xff', 'latin1'),
      Buffer.from([9, 8, 7]),
    ])
    expect([...wavData(wav)]).toEqual([9, 8, 7])
  })

  test('throws on empty or chunkless output', () => {
    expect(() => wavData(Buffer.alloc(0))).toThrow(/data chunk/)
    expect(() => wavData(Buffer.from('RIFF\x00\x00\x00\x00WAVE', 'latin1'))).toThrow(/data chunk/)
  })
})
