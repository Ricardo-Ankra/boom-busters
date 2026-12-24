import { DEFAULT_SETTINGS, resolveBrandKit } from '@boom-busters/schemas'
import type { Timeline } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { materialiseForPreview } from './materialise'

const CHAPTER = '01HQ0000000000000000000CH1'
const TAKE = '01HQ0000000000000000000TK1'

function canonical(overrides: Partial<Timeline> = {}): Timeline {
  return {
    version: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    brand: resolveBrandKit(DEFAULT_SETTINGS),
    narration: [
      {
        r2Key: `mock://voice/${TAKE}.wav`,
        startMs: 0,
        durationMs: 8000,
        chapterId: CHAPTER,
        paragraphIndex: 0,
      },
    ],
    music: null,
    captions: { words: [], style: 'karaoke' },
    slots: [
      {
        type: 'stock',
        startMs: 0,
        durationMs: 4000,
        transition: 'cut',
        motion: { kind: 'static' },
        payload: {
          kind: 'video',
          src: { externalUrl: 'https://cdn.example.com/clip.mp4' },
          muted: true,
        },
      },
      {
        type: 'still',
        startMs: 4000,
        durationMs: 4000,
        transition: 'cut',
        motion: { kind: 'static' },
        payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/a.png' } },
      },
    ],
    overlays: [],
    ...overrides,
  }
}

const ORIGIN = 'http://localhost:3000'

describe('materialiseForPreview', () => {
  it('routes mock narration to the voice-audio route and presigns real keys', async () => {
    const result = await materialiseForPreview(canonical(), {
      origin: ORIGIN,
      presign: (key) => Promise.resolve(`https://r2.example.com/${key}?sig=x`),
    })
    expect(result.timeline.narration[0]?.url).toBe(`${ORIGIN}/api/voice-takes/${TAKE}/audio`)
    expect(result.timeline.slots[1]?.payload).toMatchObject({
      src: { url: 'https://r2.example.com/boom-busters/stills/a.png?sig=x' },
    })
    expect(result.dropped).toEqual({ narration: 0, slots: 0, music: false })
  })

  it("resolves a chapter card's picture, and drops only the picture when it cannot (decision 572)", async () => {
    const card = (r2Key: string): Timeline['overlays'][number] => ({
      kind: 'chapterCard',
      startMs: 1000,
      durationMs: 3400,
      props: { index: 2, title: 'The collapse' },
      pictureCard: { number: 1, total: 2, src: { r2Key } },
    })
    const result = await materialiseForPreview(
      canonical({ overlays: [card('boom-busters/stills/b.png'), card('mock://still/b.png')] }),
      { origin: ORIGIN, presign: (key) => Promise.resolve(`https://r2.example.com/${key}`) },
    )
    expect(result.timeline.overlays[0]).toMatchObject({
      pictureCard: { src: { url: 'https://r2.example.com/boom-busters/stills/b.png' } },
    })
    expect(result.timeline.overlays[1]).toMatchObject({ pictureCard: { number: 1, total: 2 } })
    expect(result.timeline.overlays[1]).not.toHaveProperty('pictureCard.src')
    expect(result.dropped).toEqual({ narration: 0, slots: 0, music: false })
  })

  it('passes stable external URLs through and leaves chart/map slots alone', async () => {
    const chartSlot: Timeline['slots'][number] = {
      type: 'chart',
      startMs: 0,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'draw-on' },
      payload: {
        kind: 'chart',
        chartKind: 'line',
        series: [
          {
            label: 'x',
            unit: '€',
            points: [
              { x: 'A', y: 1 },
              { x: 'B', y: 2 },
            ],
          },
        ],
        dataRefs: ['01HQ00000000000000000000AA'],
        takeaway: 'Up.',
        reveal: 'draw-on',
      },
    }
    const result = await materialiseForPreview(
      canonical({ slots: [canonical().slots[0]!, chartSlot] }),
      { origin: ORIGIN, presign: null },
    )
    expect(result.timeline.slots[0]?.payload).toMatchObject({
      src: { url: 'https://cdn.example.com/clip.mp4' },
    })
    expect(result.timeline.slots[1]?.payload.kind).toBe('chart')
    expect(result.dropped.slots).toBe(0)
  })

  it('drops what it cannot resolve and counts it — the player must still mount', async () => {
    const result = await materialiseForPreview(
      canonical({
        narration: [
          {
            r2Key: 'boom-busters/voice/real.wav',
            startMs: 0,
            durationMs: 8000,
            chapterId: CHAPTER,
            paragraphIndex: 0,
          },
        ],
        music: {
          r2Key: 'boom-busters/music/bed.mp3',
          gainDb: -25,
          duckingCurve: [{ tMs: 0, gainDb: -25 }],
          cuePoints: [],
        },
      }),
      // R2 not configured: nothing real is resolvable.
      { origin: ORIGIN, presign: null },
    )
    expect(result.timeline.narration).toEqual([])
    expect(result.timeline.music).toBeNull()
    expect(result.timeline.slots).toHaveLength(1) // the external-URL clip survives
    expect(result.dropped).toEqual({ narration: 1, slots: 1, music: true })
  })

  it("resolves a graphic's logo keys, and drops the slot when one will not resolve", async () => {
    const timeline = structuredClone(canonical())
    timeline.slots.push({
      type: 'graphic',
      startMs: 0,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'graphic',
        scene: {
          elements: [
            {
              kind: 'logo',
              id: 'l1',
              cell: { col: 0, row: 0, colSpan: 4, rowSpan: 2 },
              entity: 'Stability AI',
              assetId: '01HQ00000000000000000000M1',
              enter: { kind: 'fade', atMs: 0 },
            },
          ],
        },
        logos: { l1: { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 } },
        claimIds: ['01HQ00000000000000000000A1'],
      },
    })
    const resolved = await materialiseForPreview(timeline, {
      origin: ORIGIN,
      presign: (key) => Promise.resolve(`https://r2.example.com/${key}`),
    })
    const graphic = resolved.timeline.slots.find((slot) => slot.payload.kind === 'graphic')
    expect(
      graphic && graphic.payload.kind === 'graphic' ? graphic.payload.logos['l1']?.url : null,
    ).toBe('https://r2.example.com/boom-busters/logos/abc.png')

    const dropped = await materialiseForPreview(timeline, { origin: ORIGIN, presign: null })
    expect(dropped.timeline.slots.some((slot) => slot.payload.kind === 'graphic')).toBe(false)
    expect(dropped.dropped.slots).toBeGreaterThanOrEqual(1)
  })

  it("resolves a graphic-code payload's logo keys, leaving out one it cannot rather than the slot (decision 295)", async () => {
    const timeline = structuredClone(canonical())
    timeline.slots.push({
      type: 'graphic',
      startMs: 0,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'graphic-code',
        version: 1,
        compiled: 'function Graphic() { return null }',
        title: 'Funding round',
        words: [],
        durationMs: 4000,
        logos: {
          'Stability AI': { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 },
        },
        claimIds: [],
      },
    })
    const resolved = await materialiseForPreview(timeline, {
      origin: ORIGIN,
      presign: (key) => Promise.resolve(`https://r2.example.com/${key}`),
    })
    const graphic = resolved.timeline.slots.find((slot) => slot.payload.kind === 'graphic-code')
    expect(
      graphic && graphic.payload.kind === 'graphic-code'
        ? graphic.payload.logos['Stability AI']?.url
        : null,
    ).toBe('https://r2.example.com/boom-busters/logos/abc.png')

    // The payload carries the whole library (ruling 5) and the code may read
    // none of it: the slot stays, without the mark it cannot have.
    const unsigned = await materialiseForPreview(timeline, { origin: ORIGIN, presign: null })
    const kept = unsigned.timeline.slots.find((slot) => slot.payload.kind === 'graphic-code')
    expect(kept && kept.payload.kind === 'graphic-code' ? kept.payload.logos : null).toEqual({})
  })

  it("presigns a social post's avatar and media, and leaves an externalUrl as it is", async () => {
    const timeline = structuredClone(canonical())
    timeline.slots.push({
      type: 'social',
      startMs: 0,
      durationMs: 6000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'social',
        platform: 'x',
        authorName: 'Emad',
        handle: 'EMostaque',
        text: 'As my notifications are RIP some notes',
        cutBefore: false,
        cutAfter: true,
        postedAt: '2024-03-23',
        initials: 'E',
        avatar: { r2Key: 'boom-busters/cast/p1/avatar.png' },
        media: { externalUrl: 'https://cdn.example.com/attached.png' },
        sourceLabel: 'x.com/EMostaque/status/1',
        sourceUrl: 'https://x.com/EMostaque/status/1',
        claimId: '01HQ00000000000000000000A1',
      },
    })

    const resolved = await materialiseForPreview(timeline, {
      origin: ORIGIN,
      presign: (key) => Promise.resolve(`https://r2.example.com/${key}`),
    })
    const social = resolved.timeline.slots.find((slot) => slot.payload.kind === 'social')
    expect(social && social.payload.kind === 'social' ? social.payload.avatar?.url : null).toBe(
      'https://r2.example.com/boom-busters/cast/p1/avatar.png',
    )
    expect(social && social.payload.kind === 'social' ? social.payload.media?.url : null).toBe(
      'https://cdn.example.com/attached.png',
    )
    expect(resolved.dropped).toEqual({ narration: 0, slots: 0, music: false })
  })

  it('drops only the avatar it cannot resolve, keeping the card on its words', async () => {
    // Only the external-URL stock slot from `canonical()`; its "still" slot
    // carries a real r2Key that would itself drop with no presign, muddying
    // the count this test is about.
    const timeline = canonical({ slots: [canonical().slots[0]!] })
    timeline.slots.push({
      type: 'social',
      startMs: 0,
      durationMs: 6000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'social',
        platform: 'x',
        authorName: 'Emad',
        handle: 'EMostaque',
        text: 'As my notifications are RIP some notes',
        cutBefore: false,
        cutAfter: true,
        postedAt: '2024-03-23',
        initials: 'E',
        avatar: { r2Key: 'boom-busters/cast/p1/avatar.png' },
        sourceLabel: 'x.com/EMostaque/status/1',
        sourceUrl: 'https://x.com/EMostaque/status/1',
        claimId: '01HQ00000000000000000000A1',
      },
    })

    // R2 not configured: the avatar cannot resolve, but the post's own words
    // still preview fine on initials.
    const resolved = await materialiseForPreview(timeline, { origin: ORIGIN, presign: null })
    const social = resolved.timeline.slots.find((slot) => slot.payload.kind === 'social')
    expect(social).toBeDefined()
    expect(social && social.payload.kind === 'social' ? social.payload.avatar : 'missing').toBe(
      undefined,
    )
    expect(resolved.dropped).toEqual({ narration: 0, slots: 0, music: false })
  })

  it('never mutates the canonical timeline', async () => {
    const original = canonical()
    const before = JSON.stringify(original)
    await materialiseForPreview(original, { origin: ORIGIN, presign: null })
    expect(JSON.stringify(original)).toBe(before)
  })

  it('resolves the channel mark to a URL, and leaves it out when it cannot', async () => {
    const withMark = structuredClone(canonical())
    withMark.brand.look.logoR2Key = 'boom-busters/logos/abc.png'

    const resolved = await materialiseForPreview(withMark, {
      origin: ORIGIN,
      presign: (key) => Promise.resolve(`https://r2.example.com/${key}?sig=x`),
    })
    expect(resolved.timeline.brand.look.logoUrl).toBe(
      'https://r2.example.com/boom-busters/logos/abc.png?sig=x',
    )
    // Nothing was dropped: the mark is not a slot.
    expect(resolved.dropped).toEqual({ narration: 0, slots: 0, music: false })

    const unresolved = await materialiseForPreview(withMark, { origin: ORIGIN, presign: null })
    expect(unresolved.timeline.brand.look.logoUrl).toBeUndefined()
  })
})
