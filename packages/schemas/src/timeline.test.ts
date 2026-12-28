import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GRAPHIC_CODE_VERSION } from './graphic-code'
import { DEFAULT_SETTINGS, resolveBrandKit } from './settings'
import {
  canonicalTimelineIssues,
  gainAt,
  GraphicCodePayloadSchema,
  GraphicPayloadSchema,
  NarrationSegmentSchema,
  SLOT_PAYLOAD_KINDS,
  TIMELINE_VERSION,
  timelineDurationMs,
  TIMELINE_SLOT_TYPES,
  OverlaySchema,
  TimelineMotionSchema,
  TimelineSchema,
  TimelineSlotSchema,
} from './timeline'
import type { Timeline } from './timeline'

const CHAPTER = '01HQ0000000000000000000CH1'
const CLAIM = '01HQ00000000000000000000AA'

const brand = resolveBrandKit(DEFAULT_SETTINGS)

function fixtureTimeline(): Timeline {
  return TimelineSchema.parse({
    version: TIMELINE_VERSION,
    fps: 30,
    width: 1920,
    height: 1080,
    brand,
    narration: [
      {
        r2Key: 'boom-busters/voice/p0.wav',
        startMs: 0,
        durationMs: 8000,
        chapterId: CHAPTER,
        paragraphIndex: 0,
      },
      {
        r2Key: 'boom-busters/voice/p1.wav',
        startMs: 8000,
        durationMs: 6000,
        chapterId: CHAPTER,
        paragraphIndex: 1,
      },
    ],
    music: {
      r2Key: 'boom-busters/music/bed.mp3',
      gainDb: -25,
      duckingCurve: [
        { tMs: 0, gainDb: -25 },
        { tMs: 500, gainDb: -37 },
      ],
      cuePoints: [{ tMs: 0, style: 'chapter' }],
    },
    captions: {
      words: [
        { text: 'By', startMs: 0, endMs: 180, timestampMs: 90, confidence: null },
        { text: 'June,', startMs: 180, endMs: 520, timestampMs: 350, confidence: null },
      ],
      style: 'karaoke',
    },
    slots: [
      {
        type: 'stock',
        startMs: 0,
        durationMs: 8000,
        transition: 'cut',
        motion: { kind: 'kenburns', direction: 'in', intensity: 0.08 },
        payload: { kind: 'image', src: { externalUrl: 'https://images.pexels.com/a1.jpg' } },
      },
      {
        type: 'chart',
        startMs: 8000,
        durationMs: 6000,
        transition: 'dissolve',
        motion: { kind: 'draw-on' },
        payload: {
          kind: 'chart',
          chartKind: 'line',
          series: [
            {
              label: 'Share price',
              unit: 'EUR',
              points: [
                { x: '2020-06-17', y: 104.5 },
                { x: '2020-06-26', y: 1.28 },
              ],
            },
          ],
          dataRefs: [CLAIM],
          takeaway: 'The nine-day collapse.',
          reveal: 'draw-on',
        },
      },
    ],
    overlays: [
      {
        kind: 'chapterCard',
        startMs: 0,
        durationMs: 2000,
        props: { index: 1, title: 'The audit' },
      },
    ],
  })
}

describe('TimelineSchema', () => {
  it('accepts the full fixture, and it round-trips byte-stable', () => {
    const timeline = fixtureTimeline()
    // The golden-test property M6.2 depends on: parse(serialise(x)) is
    // byte-identical, so compiled timelines can be compared as strings.
    expect(JSON.stringify(TimelineSchema.parse(JSON.parse(JSON.stringify(timeline))))).toBe(
      JSON.stringify(timeline),
    )
  })

  it('pins the version — an unknown version must be rejected, never guessed at', () => {
    const raw = { ...fixtureTimeline(), version: 2 }
    expect(TimelineSchema.safeParse(raw).success).toBe(false)
  })

  it('accepts a headline slot and refuses one on another type (decision 257)', () => {
    const payload = {
      kind: 'headline',
      outlet: 'The Financial Record',
      headline: 'Auditors cannot find the $1.9 billion the company says it holds',
      publishedAt: '2023-03-14',
      author: 'Elena Marsh',
      emphasis: '$1.9 billion',
      sourceLabel: 'financialrecord.example/2023/03/14',
      sourceUrl: 'https://financialrecord.example/2023/03/14',
      claimId: CLAIM,
    }
    const slot = {
      type: 'headline' as const,
      startMs: 0,
      durationMs: 6000,
      transition: 'cut' as const,
      motion: { kind: 'static' as const },
      payload,
    }
    expect(TimelineSlotSchema.parse(slot).payload.kind).toBe('headline')
    expect(TimelineSlotSchema.safeParse({ ...slot, type: 'still' }).success).toBe(false)
    // A timestamp where a date belongs would print a time on screen.
    expect(
      TimelineSlotSchema.safeParse({
        ...slot,
        payload: { ...payload, publishedAt: '2023-03-14T06:02:11Z' },
      }).success,
    ).toBe(false)
  })

  it('accepts a social slot and refuses one on another type (decision 284)', () => {
    const payload = {
      kind: 'social',
      platform: 'x',
      authorName: 'Alex Rivera',
      handle: '@alexrivera',
      text: 'The audit found nothing. That is the headline.',
      cutBefore: false,
      cutAfter: true,
      postedAt: '2023-03-15',
      initials: 'AR',
      sourceLabel: 'x.com/alexrivera/status/1234567890',
      sourceUrl: 'https://x.com/alexrivera/status/1234567890',
      claimId: CLAIM,
    }
    const slot = {
      type: 'social' as const,
      startMs: 0,
      durationMs: 5000,
      transition: 'cut' as const,
      motion: { kind: 'static' as const },
      payload,
    }
    expect(TimelineSlotSchema.parse(slot).payload.kind).toBe('social')
    expect(TimelineSlotSchema.safeParse({ ...slot, type: 'still' }).success).toBe(false)
    // A timestamp where a date belongs would print a time on screen.
    expect(
      TimelineSlotSchema.safeParse({
        ...slot,
        payload: { ...payload, postedAt: '2023-03-15T06:02:11Z' },
      }).success,
    ).toBe(false)
  })

  it('rejects a slot whose payload contradicts its type', () => {
    const result = TimelineSlotSchema.safeParse({
      type: 'chart',
      startMs: 0,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/x.png' } },
    })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('cannot carry')
    }
  })

  it('rejects a media reference with neither key nor stable URL', () => {
    const result = TimelineSlotSchema.safeParse({
      type: 'still',
      startMs: 0,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: { kind: 'image', src: {} },
    })
    expect(result.success).toBe(false)
  })

  it('requires video payloads to be muted — narration and music own the mix', () => {
    const result = TimelineSlotSchema.safeParse({
      type: 'stock',
      startMs: 0,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'video',
        src: { externalUrl: 'https://cdn.example.com/b.mp4' },
        muted: false,
      },
    })
    expect(result.success).toBe(false)
  })

  it('accepts a titleCard overlay and an optional chapters list, and strips neither', () => {
    const parsed = TimelineSchema.parse({
      ...fixtureTimeline(),
      chapters: [{ id: '01J00000000000000000000001', title: 'The audit' }],
      overlays: [
        {
          kind: 'titleCard',
          startMs: 15_500,
          durationMs: 3200,
          props: { title: 'The Wirecard Hole' },
        },
      ],
    })
    expect(parsed.chapters).toEqual([{ id: '01J00000000000000000000001', title: 'The audit' }])
    expect(parsed.overlays[0]?.kind).toBe('titleCard')
  })

  it('a timeline without a chapters list still parses (compiled before decision 457)', () => {
    expect(TimelineSchema.parse(fixtureTimeline()).chapters).toBeUndefined()
  })

  it('accepts an endCta overlay (a Short CTA ending) and demands its text', () => {
    const timeline = JSON.parse(JSON.stringify(fixtureTimeline())) as Timeline
    timeline.overlays.push({
      kind: 'endCta',
      startMs: 11_400,
      durationMs: 2600,
      props: { text: 'The full story is on the channel' },
    })
    expect(TimelineSchema.safeParse(timeline).success).toBe(true)

    const textless = JSON.parse(JSON.stringify(timeline)) as { overlays: { props: object }[] }
    textless.overlays[1]!.props = {}
    expect(TimelineSchema.safeParse(textless).success).toBe(false)
  })

  it('keeps chart payloads on the anti-slop leash: claim refs required', () => {
    const timeline = fixtureTimeline()
    const chart = timeline.slots[1]!
    const raw = JSON.parse(JSON.stringify(chart)) as { payload: { dataRefs: string[] } }
    raw.payload.dataRefs = []
    expect(TimelineSlotSchema.safeParse(raw).success).toBe(false)
  })

  it('a graphic slot carries a scene graphic payload', () => {
    expect(TIMELINE_SLOT_TYPES).toContain('graphic')
    expect(SLOT_PAYLOAD_KINDS.graphic).toEqual(['graphic', 'graphic-code'])
    const parsed = GraphicPayloadSchema.parse({
      kind: 'graphic',
      scene: {
        elements: [
          {
            kind: 'text',
            id: 't',
            cell: { col: 0, row: 0, colSpan: 4, rowSpan: 2 },
            content: 'Hello',
            role: 'heading',
            color: 'textPrimary',
          },
        ],
      },
      logos: { l1: { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 } },
      claimIds: ['01HQ00000000000000000000A1'],
    })
    expect(parsed.logos['l1']?.width).toBe(1200)
  })

  it('does not require a graphic to cite a claim: a logo beside a heading cites nothing, correctly', () => {
    // Only a figure or a bars item can cite a claim, enforced element by
    // element in GraphicElementSchema; a scene of neither is a legitimate
    // graphic and must compile end to end rather than crash the whole
    // timeline on an empty claimIds array (decision 268).
    const timeline = JSON.parse(JSON.stringify(fixtureTimeline())) as Timeline
    timeline.slots.push({
      type: 'graphic',
      startMs: 14_000,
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
              cell: { col: 0, row: 0, colSpan: 4, rowSpan: 4 },
              entity: 'Stability AI',
              assetId: '01HQ00000000000000000000M1',
              enter: { kind: 'fade', atMs: 0 },
            },
            {
              kind: 'text',
              id: 't1',
              cell: { col: 4, row: 0, colSpan: 8, rowSpan: 4 },
              content: 'Funding round',
              role: 'heading',
              color: 'textPrimary',
              align: 'start',
              enter: { kind: 'fade', atMs: 0 },
            },
          ],
        },
        logos: { l1: { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 } },
        claimIds: [],
      },
    })
    expect(TimelineSchema.safeParse(timeline).success).toBe(true)
  })
})

describe('the graphic-code payload (decision 295)', () => {
  const payload = {
    kind: 'graphic-code',
    version: 1,
    compiled: 'function Graphic(props) { return null }',
    title: 'Four billion, on paper',
    words: [
      { text: 'Four', atMs: 0 },
      { text: 'billion.', atMs: 380 },
    ],
    durationMs: 6000,
    logos: {
      'Stability AI': { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 },
    },
    claimIds: [CLAIM],
  }
  const slot = (type: string, body: object = payload) => ({
    type,
    startMs: 0,
    durationMs: 6000,
    transition: 'cut',
    motion: { kind: 'static' },
    payload: body,
  })

  it('rides a graphic slot or a chart slot, and no other', () => {
    expect(SLOT_PAYLOAD_KINDS.graphic).toEqual(['graphic', 'graphic-code'])
    expect(SLOT_PAYLOAD_KINDS.chart).toEqual(['chart', 'graphic-code'])
    expect(TimelineSlotSchema.parse(slot('graphic')).payload.kind).toBe('graphic-code')
    expect(TimelineSlotSchema.parse(slot('chart')).payload.kind).toBe('graphic-code')
    const still = TimelineSlotSchema.safeParse(slot('still'))
    expect(still.success).toBe(false)
    if (!still.success) {
      expect(still.error.issues[0]?.message).toBe(
        'a still slot cannot carry a graphic-code payload',
      )
    }
  })

  it('refuses a payload kind the timeline does not know', () => {
    const unknown = slot('graphic', { ...payload, kind: 'graphic-script' })
    expect(TimelineSlotSchema.safeParse(unknown).success).toBe(false)
  })

  it("keys its logos by entity and carries a chart's series as data", () => {
    const parsed = GraphicCodePayloadSchema.parse({
      ...payload,
      data: {
        series: [
          {
            label: 'Valuation',
            unit: 'USD Millions',
            points: [
              { x: '2022', y: 1000 },
              { x: '2023', y: 4000 },
            ],
          },
        ],
        takeaway: 'Four times in a year.',
      },
    })
    expect(parsed.logos['Stability AI']?.width).toBe(1200)
    expect(parsed.data?.series[0]?.points).toHaveLength(2)
  })

  it('keeps a sandbox version it does not know, for the renderer to refuse in words', () => {
    expect(GraphicCodePayloadSchema.parse({ ...payload, version: 2 }).version).toBe(2)
    expect(GraphicCodePayloadSchema.safeParse({ ...payload, version: 0 }).success).toBe(false)
  })

  it('needs compiled code to run', () => {
    expect(GraphicCodePayloadSchema.safeParse({ ...payload, compiled: '' }).success).toBe(false)
  })
})

describe('timelineDurationMs', () => {
  it('is the furthest end among narration and slots', () => {
    expect(timelineDurationMs(fixtureTimeline())).toBe(14000)
  })
})

describe('gainAt', () => {
  it('interpolates the ducking curve piecewise-linearly, clamped at the ends', () => {
    const curve = [
      { tMs: 1000, gainDb: -25 },
      { tMs: 2000, gainDb: -37 },
    ]
    expect(gainAt(curve, 0)).toBe(-25)
    expect(gainAt(curve, 1500)).toBeCloseTo(-31)
    expect(gainAt(curve, 9000)).toBe(-37)
    expect(gainAt([], 500)).toBe(0)
  })
})

describe('canonicalTimelineIssues', () => {
  it('passes a keys-only timeline and names any materialised URL', () => {
    const timeline = fixtureTimeline()
    expect(canonicalTimelineIssues(timeline)).toEqual([])

    const leaked = JSON.parse(JSON.stringify(timeline)) as Timeline
    const payload = leaked.slots[0]!.payload
    if (payload.kind === 'image') payload.src.url = 'https://r2.example.com/presigned?sig=abc'
    expect(canonicalTimelineIssues(TimelineSchema.parse(leaked))).toEqual([
      'slots.0.payload.src.url',
    ])
  })

  it('names materialised narration and music URLs too', () => {
    const leaked = JSON.parse(JSON.stringify(fixtureTimeline())) as Timeline
    leaked.narration[0]!.url = 'https://r2.example.com/presigned?sig=abc'
    if (leaked.music) leaked.music.url = 'https://r2.example.com/presigned?sig=def'
    const issues = canonicalTimelineIssues(TimelineSchema.parse(leaked))
    expect(issues).toContain('narration.0.url')
    if (leaked.music) expect(issues).toContain('music.url')
  })

  it('names a materialised avatar URL on a social payload', () => {
    const timeline = JSON.parse(JSON.stringify(fixtureTimeline())) as Timeline
    timeline.slots.push({
      type: 'social',
      startMs: 14_000,
      durationMs: 5000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'social',
        platform: 'x',
        authorName: 'Alex Rivera',
        handle: '@alexrivera',
        text: 'The audit found nothing.',
        cutBefore: false,
        cutAfter: false,
        postedAt: '2023-03-15',
        initials: 'AR',
        avatar: {
          r2Key: 'boom-busters/social/avatar.png',
          url: 'https://r2.example.com/presigned?sig=abc',
        },
        sourceLabel: 'x.com/alexrivera/status/1234567890',
        sourceUrl: 'https://x.com/alexrivera/status/1234567890',
        claimId: CLAIM,
      },
    })
    const parsed = TimelineSchema.parse(timeline)
    expect(canonicalTimelineIssues(parsed)).toContain('slots.2.payload.avatar.url')
  })

  it('names a materialised media previewUrl on a social payload, with no url set', () => {
    const timeline = JSON.parse(JSON.stringify(fixtureTimeline())) as Timeline
    timeline.slots.push({
      type: 'social',
      startMs: 14_000,
      durationMs: 5000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'social',
        platform: 'x',
        authorName: 'Alex Rivera',
        handle: '@alexrivera',
        text: 'The audit found nothing.',
        cutBefore: false,
        cutAfter: false,
        postedAt: '2023-03-15',
        initials: 'AR',
        media: {
          r2Key: 'boom-busters/social/media.png',
          previewR2Key: 'boom-busters/social/media-preview.png',
          previewUrl: 'https://r2.example.com/presigned?sig=def',
        },
        sourceLabel: 'x.com/alexrivera/status/1234567890',
        sourceUrl: 'https://x.com/alexrivera/status/1234567890',
        claimId: CLAIM,
      },
    })
    const parsed = TimelineSchema.parse(timeline)
    const issues = canonicalTimelineIssues(parsed)
    expect(issues).toContain('slots.2.payload.media.previewUrl')
    expect(issues).not.toContain('slots.2.payload.media.url')
  })
})

describe('playbook Shorts additions', () => {
  it('parses a punch motion and refuses a scale outside 1 to 1.3', () => {
    expect(
      TimelineMotionSchema.safeParse({ kind: 'punch', scale: 1.08, durationMs: 300 }).success,
    ).toBe(true)
    expect(
      TimelineMotionSchema.safeParse({ kind: 'punch', scale: 1.5, durationMs: 300 }).success,
    ).toBe(false)
    expect(
      TimelineMotionSchema.safeParse({ kind: 'punch', scale: 1, durationMs: 300 }).success,
    ).toBe(false)
    expect(
      TimelineMotionSchema.safeParse({ kind: 'punch', scale: 1.08, durationMs: 20 }).success,
    ).toBe(false)
  })

  it('accepts an optional crop on a slot and refuses an unknown focus', () => {
    const base = fixtureTimeline().slots[0]!
    expect(TimelineSlotSchema.safeParse({ ...base, crop: 'left' }).success).toBe(true)
    expect(TimelineSlotSchema.safeParse(base).success).toBe(true)
    expect(TimelineSlotSchema.safeParse({ ...base, crop: 'top' }).success).toBe(false)
  })

  it('parses the relatedArrow and subscribeBadge overlays', () => {
    expect(
      OverlaySchema.safeParse({
        kind: 'relatedArrow',
        startMs: 0,
        durationMs: 2000,
        props: { label: 'Next: the full story' },
      }).success,
    ).toBe(true)
    expect(
      OverlaySchema.safeParse({
        kind: 'relatedArrow',
        startMs: 0,
        durationMs: 2000,
        props: { label: '' },
      }).success,
    ).toBe(false)
    expect(
      OverlaySchema.safeParse({
        kind: 'subscribeBadge',
        startMs: 0,
        durationMs: 2000,
        props: { channelName: 'Boom & Busters', handle: '' },
      }).success,
    ).toBe(true)
  })

  it('still parses the committed goldens unchanged', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../timeline/src/golden')
    for (const name of ['master-timeline.json', 'short-timeline.json']) {
      const json = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      expect(TimelineSchema.safeParse(json).success, name).toBe(true)
    }
  })

  describe('narration trim and card code', () => {
    const segment = {
      r2Key: 'narration/a.mp3',
      startMs: 0,
      durationMs: 4000,
      chapterId: CHAPTER,
      paragraphIndex: 0,
    }
    const code = {
      version: GRAPHIC_CODE_VERSION,
      compiled: 'x',
      title: 'T',
      words: [{ text: 'T', atMs: 300 }],
      durationMs: 3400,
    }
    it('accepts a narration segment with a trim start', () => {
      const parsed = NarrationSegmentSchema.parse({ ...segment, trimStartMs: 2310 })
      expect(parsed.trimStartMs).toBe(2310)
    })
    it('refuses a negative trim start', () => {
      expect(NarrationSegmentSchema.safeParse({ ...segment, trimStartMs: -1 }).success).toBe(false)
    })
    it('accepts a chapter card carrying code and one without', () => {
      const withCode = OverlaySchema.parse({
        kind: 'chapterCard',
        startMs: 0,
        durationMs: 3400,
        props: { index: 2, title: 'T' },
        code,
      })
      expect(withCode).toHaveProperty('code', code)
      const without = OverlaySchema.parse({
        kind: 'chapterCard',
        startMs: 0,
        durationMs: 3200,
        props: { index: 2, title: 'T' },
      })
      expect(without).not.toHaveProperty('code')
    })
    it('keeps the seal card on a chapter card, and refuses a number below 1 (decision 587)', () => {
      const card = {
        kind: 'chapterCard',
        startMs: 0,
        durationMs: 3400,
        props: { index: 2, title: 'T' },
      }
      const sealCard = { number: 1, total: 2 }
      expect(OverlaySchema.parse({ ...card, sealCard })).toHaveProperty('sealCard', sealCard)
      expect(OverlaySchema.safeParse({ ...card, sealCard: { number: 0, total: 2 } }).success).toBe(
        false,
      )
    })
    it('accepts a title card carrying code', () => {
      const parsed = OverlaySchema.parse({
        kind: 'titleCard',
        startMs: 0,
        durationMs: 3400,
        props: { title: 'T' },
        code,
      })
      expect(parsed).toHaveProperty('code', code)
    })
  })
})
