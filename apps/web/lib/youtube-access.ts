import 'server-only'
import {
  channelYoutubeConnected,
  channelYoutubeToken,
  recordChannelYoutubeVerify,
} from '@boom-busters/db'
import { db } from './db'
import { env } from './env'
import { refreshAccessToken, YoutubeAuthError } from './youtube'

/**
 * A short-lived access token for one of the owner's own presses, or why there
 * is none, in words. The publish-runner mints its own: it notifies and fails
 * the claimed record, which a button must not.
 */
export async function youtubeAccessFor(
  channelId: string,
): Promise<{ ok: true; accessToken: string } | { ok: false; error: string }> {
  const refreshToken = await channelYoutubeToken(db, channelId, env.SECRETS_ENCRYPTION_KEY)
  if (!refreshToken) {
    return { ok: false, error: 'YouTube is not connected — Settings → Connections.' }
  }
  // A token on an unverified or invalid connection may belong to another
  // YouTube account: never touch a video with it.
  if (!(await channelYoutubeConnected(db, channelId))) {
    return {
      ok: false,
      error:
        'The YouTube connection for this channel needs reconnecting. Open Settings, Connections.',
    }
  }
  try {
    return { ok: true, accessToken: (await refreshAccessToken(refreshToken)).accessToken }
  } catch (error) {
    if (error instanceof YoutubeAuthError && error.needsReconnect) {
      await recordChannelYoutubeVerify(db, channelId, 'invalid')
      return {
        ok: false,
        error: 'YouTube no longer honours the stored consent — reconnect in Settings.',
      }
    }
    return { ok: false, error: 'Could not reach YouTube. Try again.' }
  }
}
