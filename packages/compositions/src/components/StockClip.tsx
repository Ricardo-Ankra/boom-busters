import { Video } from '@remotion/media'
import type { CropFocus } from '@boom-busters/schemas'
import { AbsoluteFill, OffthreadVideo, useVideoConfig } from 'remotion'
import { mediaCrossOrigin } from '../lib/cross-origin'
import { mediaEngine } from '../lib/media-engine'
import { cropPosition, msToFrames } from '../lib/motion'

const CLIP_FADE_MS = 80

/**
 * A video slot, silent under narration (the timeline schema pins
 * `muted: true`): narration and music own the mix there. A clip is heard only
 * where `ClipShot` plays its `heard` stretch. `OffthreadVideo` extracts frames server-side during renders,
 * always from the full-quality `src`; in the player, `@remotion/media`'s
 * `<Video>` paints WebCodecs frames onto a canvas in exact timeline sync
 * (see `mediaEngine`), and it decodes `previewSrc` — the small proxy
 * ingestion stored — when one exists, because decode cost scales with
 * source pixels and the moderator's machine may only have software decode.
 */
export function StockClip({
  src,
  previewSrc,
  trimStartMs,
  crop,
  heardFrames,
}: {
  src: string
  previewSrc?: string
  trimStartMs?: number
  crop?: CropFocus
  /**
   * Play the clip's own sound, for this many frames (decision 582). Only
   * `ClipShot` asks, and only where the compiler stopped the narration.
   */
  heardFrames?: number
}) {
  const { fps } = useVideoConfig()
  const trimBefore = msToFrames(trimStartMs ?? 0, fps)
  const fade = Math.max(1, msToFrames(CLIP_FADE_MS, fps))
  // Eased at both ends, so a cut inside a room's noise never clicks.
  const sound =
    heardFrames === undefined
      ? { muted: true }
      : {
          volume: (frame: number) =>
            Math.max(0, Math.min(1, (frame + 1) / fade, (heardFrames - frame) / fade)),
        }
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      {mediaEngine() === 'core-tags' ? (
        <OffthreadVideo
          src={src}
          crossOrigin={mediaCrossOrigin()}
          {...sound}
          startFrom={trimBefore}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            objectPosition: cropPosition(crop),
          }}
        />
      ) : (
        <Video
          src={heardFrames === undefined ? (previewSrc ?? src) : src}
          {...sound}
          trimBefore={trimBefore}
          objectFit="cover"
          style={{ width: '100%', height: '100%', objectPosition: cropPosition(crop) }}
        />
      )}
    </AbsoluteFill>
  )
}
