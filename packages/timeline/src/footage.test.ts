import type { SlotPayload } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { isCommentary, withoutClipSound } from './footage'

const video: SlotPayload = {
  kind: 'video',
  src: { r2Key: 'a.mp4' },
  muted: true,
  heard: { atMs: 0, durationMs: 5_000, fromMs: 0 },
}

describe('footage a Short may lift (decision 574)', () => {
  it('drops the sound and keeps the picture', () => {
    expect(withoutClipSound(video)).toEqual({ kind: 'video', src: { r2Key: 'a.mp4' }, muted: true })
    const image: SlotPayload = { kind: 'image', src: { r2Key: 'a.jpg' } }
    expect(withoutClipSound(image)).toBe(image)
  })

  it('knows footage the film only discusses', () => {
    expect(isCommentary({ payload: { ...video, commentary: true } })).toBe(true)
    expect(isCommentary({ payload: video })).toBe(false)
  })
})
