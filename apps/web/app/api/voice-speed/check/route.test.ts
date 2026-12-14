// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Ffmpeg from '@boom-busters/providers/ffmpeg'
import { GET } from './route'

/** The voice-speed check: owner only, stretches one second of silence with the real ffmpeg. */

const session = vi.hoisted(() => ({ value: null as { user: { email: string } } | null }))
vi.mock('@/auth', () => ({ auth: () => Promise.resolve(session.value) }))

const stretch = vi.hoisted(() => ({ failWith: null as Error | null }))
vi.mock('@boom-busters/providers/ffmpeg', async (importActual) => {
  const actual = await importActual<typeof Ffmpeg>()
  return {
    ...actual,
    ffmpegStretchPcm: (...args: Parameters<typeof actual.ffmpegStretchPcm>) =>
      stretch.failWith ? Promise.reject(stretch.failWith) : actual.ffmpegStretchPcm(...args),
  }
})

beforeEach(() => {
  session.value = { user: { email: 'owner@example.com' } }
  stretch.failWith = null
})

describe('GET /api/voice-speed/check', () => {
  it('requires a session', async () => {
    session.value = null
    const response = await GET()
    expect(response.status).toBe(401)
  })

  it('stretches one second at 1.15 with the real binary', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    const body = (await response.json()) as { ok: boolean; inMs: number; outMs: number }
    expect(body.ok).toBe(true)
    expect(body.inMs).toBe(1000)
    expect(Math.abs(body.outMs - 870)).toBeLessThanOrEqual(25)
  })

  it('answers 500 with the message when the stretcher throws', async () => {
    stretch.failWith = new Error('ffmpeg is missing')
    const response = await GET()
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ ok: false, error: 'ffmpeg is missing' })
  })
})
