import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ValidationError } from '@boom-busters/schemas'
import type { PcmStretcher } from './speed'

/** Folder of the ffmpeg binary Remotion packages per platform (the same one @remotion/renderer uses). */
export function ffmpegBinaryDir(): string {
  const require = createRequire(import.meta.url)
  if (process.platform === 'linux' && process.arch === 'x64') {
    return (require('@remotion/compositor-linux-x64-gnu') as { dir: string }).dir
  }
  if (process.platform === 'win32' && process.arch === 'x64') {
    return (require('@remotion/compositor-win32-x64-msvc') as { dir: string }).dir
  }
  throw new ValidationError(
    `Voice speed needs ffmpeg, which is not packaged for ${process.platform}-${process.arch}.`,
  )
}

/**
 * Remotion's ffmpeg build has no raw s16le muxer, so the filter writes WAV to the pipe. Its sizes
 * are unknown on a pipe, so find the `data` chunk and take everything after its header.
 */
export function wavData(wav: Buffer): Buffer {
  let at = 12
  while (at + 8 <= wav.length) {
    if (wav.toString('ascii', at, at + 4) === 'data') return wav.subarray(at + 8)
    at += 8 + wav.readUInt32LE(at + 4)
  }
  throw new Error('ffmpeg output had no WAV data chunk.')
}

/** How long one stretch may take before the child is killed. A narration paragraph takes well under a second. */
export const FFMPEG_TIMEOUT_MS = 60_000

/** Time-stretches s16le mono PCM with ffmpeg's atempo (pitch kept); a stretch that outlives `timeoutMs` is killed. */
export function ffmpegStretcher(timeoutMs: number = FFMPEG_TIMEOUT_MS): PcmStretcher {
  return async (pcm, sampleRate, speed) => {
    if (speed === 1) return pcm
    const dir = ffmpegBinaryDir()
    const bin = join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      's16le',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      '-i',
      'pipe:0',
      '-filter:a',
      `atempo=${speed}`,
      '-f',
      'wav',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      'pipe:1',
    ]
    return new Promise<Buffer>((resolve, reject) => {
      const child = spawn(bin, args, { cwd: dir, env: { ...process.env, LD_LIBRARY_PATH: dir } })
      const out: Buffer[] = []
      const err: Buffer[] = []
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(
          new Error(`ffmpeg did not finish stretching the audio within ${timeoutMs / 1000} s.`),
        )
      }, timeoutMs)
      child.stdout.on('data', (c: Buffer) => out.push(c))
      child.stderr.on('data', (c: Buffer) => err.push(c))
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) {
          try {
            resolve(wavData(Buffer.concat(out)))
          } catch (e) {
            reject(e)
          }
        } else {
          reject(
            new Error(`ffmpeg exited with ${code}: ${Buffer.concat(err).toString('utf8').trim()}`),
          )
        }
      })
      // ffmpeg may exit before reading all input (bad filter); the exit code carries the failure.
      child.stdin.on('error', () => {})
      child.stdin.end(pcm)
    })
  }
}

/** The stretcher the app uses: ffmpeg with the default 60 s limit. */
export const ffmpegStretchPcm: PcmStretcher = ffmpegStretcher()
