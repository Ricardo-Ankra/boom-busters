import type { BrandKitTokens, CropFocus, SlotPayload } from '@boom-busters/schemas'
import { clipWaitMs } from '@boom-busters/schemas'
import {
  AbsoluteFill,
  Freeze,
  interpolate,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'
import { safeArea } from '../lib/graphic'
import { mediaUrl, msToFrames, previewMediaUrl } from '../lib/motion'
import { frameScale, typeStyle, withAlpha } from './brand'
import { StockClip } from './StockClip'

export type VideoPayload = Extract<SlotPayload, { kind: 'video' }>

/**
 * A clip slot (decision 574). Most clips are silent under the narration. One
 * with a `heard` stretch plays in three parts of the same source: silent while
 * the narrator finishes the sentence (on its first frame, where the source has
 * nothing earlier to show), heard while the narrator waits, and
 * silent again for the breath before they go on.
 */
export function ClipShot({
  payload,
  brand,
  crop,
}: {
  payload: VideoPayload
  brand: BrandKitTokens
  crop?: CropFocus
}) {
  const { fps } = useVideoConfig()
  const previewSrc = previewMediaUrl(payload.src)
  const shared = {
    src: mediaUrl(payload.src),
    ...(previewSrc !== undefined ? { previewSrc } : {}),
    ...(crop !== undefined ? { crop } : {}),
  }
  const { heard } = payload
  if (!heard) {
    return (
      <StockClip
        {...shared}
        {...(payload.trimStartMs !== undefined ? { trimStartMs: payload.trimStartMs } : {})}
      />
    )
  }
  const from = msToFrames(heard.atMs, fps)
  const wait = msToFrames(clipWaitMs(payload), fps)
  const leadFromMs = Math.min(payload.trimStartMs ?? 0, heard.fromMs)
  const length = msToFrames(heard.durationMs, fps)
  return (
    <AbsoluteFill>
      {wait > 0 ? (
        <Sequence durationInFrames={wait} name="clip waiting">
          <Freeze frame={0}>
            <StockClip {...shared} trimStartMs={leadFromMs} />
          </Freeze>
        </Sequence>
      ) : null}
      {from > wait ? (
        <Sequence from={wait} durationInFrames={from - wait} name="clip under narration">
          <StockClip {...shared} trimStartMs={leadFromMs} />
        </Sequence>
      ) : null}
      <Sequence from={from} durationInFrames={length} name="clip heard" premountFor={fps * 2}>
        <StockClip {...shared} trimStartMs={heard.fromMs} heardFrames={length} />
        {heard.subtitle !== undefined ? <ClipSubtitle text={heard.subtitle} brand={brand} /> : null}
      </Sequence>
      <Sequence from={from + length} name="clip after">
        <StockClip {...shared} trimStartMs={heard.fromMs + heard.durationMs} />
      </Sequence>
    </AbsoluteFill>
  )
}

/** What the person in the clip says, in the caption face, on a plate so it reads over anything. */
function ClipSubtitle({ text, brand }: { text: string; brand: BrandKitTokens }) {
  const { width, height } = useVideoConfig()
  const scale = frameScale(width, height)
  const area = safeArea({ width, height }, { captions: false })
  return (
    <div
      style={{
        position: 'absolute',
        left: area.x,
        width: area.w,
        bottom: height - area.y - area.h + 48 * scale,
        display: 'flex',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          ...typeStyle(brand.typography.captions, 40, scale),
          maxWidth: area.w * 0.8,
          padding: `${12 * scale}px ${24 * scale}px`,
          borderRadius: 6 * scale,
          textAlign: 'center',
          textWrap: 'balance',
          color: brand.colors.textPrimary,
          background: withAlpha(brand.colors.background, 0.78),
        }}
      >
        {text}
      </div>
    </div>
  )
}

const CREDIT_FADE_MS = 300

/** "Source: France 2", small in the lower left for as long as the footage is up. */
export function SourceCredit({ text, brand }: { text: string; brand: BrandKitTokens }) {
  const frame = useCurrentFrame()
  const { fps, width, height } = useVideoConfig()
  const scale = frameScale(width, height)
  const area = safeArea({ width, height }, { captions: false })
  return (
    <div
      style={{
        ...typeStyle(brand.typography.captions, 24, scale),
        position: 'absolute',
        left: area.x,
        bottom: height - area.y - area.h,
        padding: `${4 * scale}px ${10 * scale}px`,
        borderRadius: 4 * scale,
        color: brand.colors.textPrimary,
        background: withAlpha(brand.colors.background, 0.6),
        opacity: interpolate(frame, [0, msToFrames(CREDIT_FADE_MS, fps)], [0, 1], {
          extrapolateRight: 'clamp',
        }),
      }}
    >
      {text}
    </div>
  )
}
