import { NARRATION_SAMPLE_RATE } from '@boom-busters/providers'
import { ffmpegStretchPcm } from '@boom-busters/providers/ffmpeg'
import { auth } from '@/auth'

/**
 * Production self-check for the narration time-stretch (voice speed). It runs the real ffmpeg
 * that Remotion packages on one second of silence at 1.15x and reports the length that comes
 * back (about 870 ms). Owner only; open it once after a deploy to prove the binary shipped.
 */

export const runtime = 'nodejs'

const SAMPLE_RATE = NARRATION_SAMPLE_RATE
const SPEED = 1.15

export async function GET(): Promise<Response> {
  const session = await auth()
  if (!session?.user?.email) return new Response('Unauthorized', { status: 401 })

  try {
    const silence = Buffer.alloc(SAMPLE_RATE * 2)
    const out = await ffmpegStretchPcm(silence, SAMPLE_RATE, SPEED)
    const outMs = Math.round((out.length / 2 / SAMPLE_RATE) * 1000)
    return Response.json(
      { ok: true, inMs: 1000, outMs },
      { headers: { 'cache-control': 'no-store' } },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return Response.json({ ok: false, error: message }, { status: 500 })
  }
}
