import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timelineDurationMs } from '@boom-busters/schemas'
import type { Timeline } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { withCaptions } from './caption-style'
import { compileTimeline } from './compile'
import { goldenInput } from './compile.test'
import { compileShortMaster, POINT_CHAPTER_ID } from './point'
import { pointFixtureInput } from './point.fixture'
import {
  compileShortTimeline,
  DEFAULT_CTA_TEXT,
  END_CTA_MS,
  SHORT_HEIGHT,
  SHORT_MAX_DURATION_MS,
  SHORT_WIDTH,
} from './short'

const CHAPTER_ONE = '01HQ0000000000000000000CH1'
const CHAPTER_TWO = '01HQ0000000000000000000CH2'

/** The master the golden fixture project compiles to — the Short's input. */
function goldenMaster(): Timeline {
  return compileTimeline(goldenInput())
}

function chapterOneShort() {
  return compileShortTimeline({
    master: goldenMaster(),
    segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 1 },
    ending: 'cta',
    music: { r2Key: 'boom-busters/music/shorts-pulse-01.mp3' },
  })
}

const GOLDEN_PATH = join(dirname(fileURLToPath(import.meta.url)), 'golden', 'short-timeline.json')

describe('compileShortTimeline', () => {
  it('matches the committed golden byte for byte', () => {
    const compiled = JSON.stringify(chapterOneShort(), null, 2) + '\n'
    if (process.env['REGEN_GOLDEN'] === '1') {
      writeFileSync(GOLDEN_PATH, compiled)
    }
    // If this fails after an intentional compiler change, regenerate with
    // REGEN_GOLDEN=1 and review the golden's diff — the diff IS the review.
    expect(compiled).toBe(readFileSync(GOLDEN_PATH, 'utf8'))
  })

  it('is a 1080×1920 canvas holding the segment, re-clocked to zero', () => {
    const short = chapterOneShort()
    expect(short.width).toBe(SHORT_WIDTH)
    expect(short.height).toBe(SHORT_HEIGHT)
    // Chapter one is paragraphs at 0..8000 and 8700..14700 on the
    // master (decision 215 breathing room; no opening card, decision 457), so the short keeps the beat
    // between them: 8000ms of words, 700ms of breath, 6000ms of words.
    expect(short.narration.map((segment) => segment.startMs)).toEqual([0, 8700])
    expect(timelineDurationMs(short)).toBe(14_700)
    // Slots inside the window survive whole; later chapters' slots are gone.
    expect(short.slots.map((slot) => [slot.startMs, slot.durationMs])).toEqual([
      [0, 8700],
      [8700, 6000],
    ])
  })

  it('re-clocks captions with the window and keeps their text untouched', () => {
    const master = goldenMaster()
    const short = compileShortTimeline({
      master,
      segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 1, toParagraph: 1 },
      ending: 'loop',
      music: null,
    })
    // Paragraph 1 spans 8700..14700 on the master clock.
    const masterWords = master.captions.words.filter(
      (word) => word.startMs >= 8700 && word.startMs < 14_700,
    )
    expect(short.captions.words.map((word) => word.text)).toEqual(
      masterWords.map((word) => word.text),
    )
    expect(short.captions.words.map((word) => word.startMs)).toEqual(
      masterWords.map((word) => word.startMs - 8700),
    )
    expect(short.captions.words[0]!.startMs).toBeGreaterThanOrEqual(0)
  })

  describe('a paragraph the reading pause split', () => {
    /** Paragraph 1 (8700..14700) cut into 8700..11700 and 12700..15700, a 1000ms pause between. */
    function splitMaster(): Timeline {
      const master = JSON.parse(JSON.stringify(goldenMaster())) as Timeline
      const index = master.narration.findIndex(
        (segment) => segment.chapterId === CHAPTER_ONE && segment.paragraphIndex === 1,
      )
      const whole = master.narration[index]!
      master.narration.splice(
        index,
        1,
        { ...whole, startMs: 8700, durationMs: 3000 },
        { ...whole, startMs: 12_700, durationMs: 3000, trimStartMs: 3000 },
      )
      return master
    }

    it('slices a window holding a split paragraph', () => {
      const master = splitMaster()
      const short = compileShortTimeline({
        master,
        segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 1 },
        ending: 'loop',
        music: null,
      })
      expect(short.narration.map((s) => [s.paragraphIndex, s.startMs, s.durationMs])).toEqual([
        [0, 0, 8000],
        [1, 8700, 3000],
        [1, 12_700, 3000],
      ])
      expect(short.narration[1]!.trimStartMs).toBeUndefined()
      expect(short.narration[2]!.trimStartMs).toBe(3000)
      expect(timelineDurationMs(short)).toBe(15_700)
      // Every master word inside the window lands, re-clocked, on the Short.
      const masterWords = master.captions.words.filter((word) => word.startMs < 15_700)
      expect(short.captions.words.map((word) => word.startMs)).toEqual(
        masterWords.map((word) => word.startMs),
      )
    })

    it('still refuses a window missing a paragraph', () => {
      expect(() =>
        compileShortTimeline({
          master: splitMaster(),
          segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 9 },
          ending: 'loop',
          music: null,
        }),
      ).toThrow(/narration segment/)
    })
  })

  it('takes its captions from the Short, never from the master (decision 326)', () => {
    const base = {
      master: withCaptions(goldenMaster(), false),
      segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 1 },
      ending: 'loop' as const,
      music: null,
    }
    // Absent is on: a master without burned-in captions still cuts captioned Shorts.
    expect(compileShortTimeline(base).captions.style).toBe('karaoke')
    expect(compileShortTimeline({ ...base, captions: true }).captions.style).toBe('karaoke')
    const off = compileShortTimeline({ ...base, master: goldenMaster(), captions: false })
    expect(off.captions.style).toBe('none')
    // The words stay, so switching the Short back on needs nothing re-cut.
    expect(off.captions.words.length).toBeGreaterThan(0)
  })

  it('clips a straddling slot and trims a clipped video into its source', () => {
    const master = goldenMaster()
    // Chapter two starts at 20550; the chart slot (20550..) is inside,
    // and we stretch the opening video slot to straddle the boundary.
    const stretched = JSON.parse(JSON.stringify(master)) as Timeline
    stretched.slots[0]!.durationMs = 19_850 // video now runs 2300..22150
    const short = compileShortTimeline({
      master: stretched,
      segmentRef: { chapterId: CHAPTER_TWO, fromParagraph: 0, toParagraph: 0 },
      ending: 'loop',
      music: null,
    })
    const video = short.slots[0]!
    expect(video.startMs).toBe(0)
    expect(video.durationMs).toBe(1600) // 20550..22150 clipped to the window
    expect(video.payload.kind).toBe('video')
    if (video.payload.kind === 'video') {
      expect(video.payload.trimStartMs).toBe(18_250) // skips what already played
    }
  })

  it('adds no overlay for a bridge ending when the master carries no bridge graphics', () => {
    const short = compileShortTimeline({
      master: goldenMaster(),
      segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 1 },
      ending: 'bridge',
      music: null,
    })
    expect(short.overlays).toEqual([])
  })

  it('adds the endCta overlay for a cta ending and nothing for a loop', () => {
    const short = chapterOneShort()
    expect(short.overlays).toEqual([
      {
        kind: 'endCta',
        startMs: 14_700 - END_CTA_MS,
        durationMs: END_CTA_MS,
        props: { text: DEFAULT_CTA_TEXT },
      },
    ])

    const loop = compileShortTimeline({
      master: goldenMaster(),
      segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 1 },
      ending: 'loop',
      music: null,
    })
    expect(loop.overlays).toEqual([])
  })

  it('rebuilds the ducking curve for the sliced narration with brand gains', () => {
    const short = chapterOneShort()
    expect(short.music?.r2Key).toBe('boom-busters/music/shorts-pulse-01.mp3')
    expect(short.music?.gainDb).toBe(short.brand.music.bedGainDb)
    // Narration starts at 0, so the bed opens already ducked.
    expect(short.music?.duckingCurve[0]).toEqual({
      tMs: 0,
      gainDb: short.brand.music.bedGainDb + short.brand.music.duckDepthDb,
    })
  })

  it('refuses a segment longer than the Shorts limit', () => {
    const master = goldenMaster()
    const bloated = JSON.parse(JSON.stringify(master)) as Timeline
    bloated.narration[0]!.durationMs = SHORT_MAX_DURATION_MS + 1000
    expect(() =>
      compileShortTimeline({
        master: bloated,
        segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 0 },
        ending: 'loop',
        music: null,
      }),
    ).toThrow(/Shorts limit/)
  })

  it('refuses a segment the master narration does not fully contain', () => {
    expect(() =>
      compileShortTimeline({
        master: goldenMaster(),
        segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 5 },
        ending: 'loop',
        music: null,
      }),
    ).toThrow(/2 of the 6/)
  })

  it('refuses an inverted paragraph range', () => {
    expect(() =>
      compileShortTimeline({
        master: goldenMaster(),
        segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 1, toParagraph: 0 },
        ending: 'loop',
        music: null,
      }),
    ).toThrow(/inverted/)
  })

  it('refuses a materialised master — slice the canonical form only', () => {
    const master = goldenMaster()
    const leaked = JSON.parse(JSON.stringify(master)) as Timeline
    leaked.narration[0]!.url = 'https://r2.example.com/presigned?sig=abc'
    expect(() =>
      compileShortTimeline({
        master: leaked,
        segmentRef: { chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 1 },
        ending: 'loop',
        music: null,
      }),
    ).toThrow(/materialised URLs/)
  })
})

describe('compileShortTimeline and the hold at the end of a point Short', () => {
  const narrationEnd = (timeline: Timeline) =>
    Math.max(...timeline.narration.map((segment) => segment.startMs + segment.durationMs))
  const window = (master: Timeline, toParagraph = master.narration.length - 1) =>
    compileShortTimeline({
      master,
      segmentRef: { chapterId: POINT_CHAPTER_ID, fromParagraph: 0, toParagraph },
      ending: 'loop',
      music: null,
    })

  it('keeps a point Short’s hold', () => {
    const master = compileShortMaster(pointFixtureInput())
    const short = window(master)
    expect(timelineDurationMs(short)).toBe(narrationEnd(master) + 500)
    expect(short.slots).toEqual(master.slots)
  })

  it('cuts an excerpt at its narration, as before', () => {
    const excerpt = chapterOneShort()
    expect(timelineDurationMs(excerpt)).toBe(narrationEnd(excerpt))
  })

  it('cuts a window that stops before the last paragraph at its own narration', () => {
    const short = window(compileShortMaster(pointFixtureInput()), 1)
    expect(timelineDurationMs(short)).toBe(narrationEnd(short))
  })

  it('compiles a point master stored before the hold as it did', () => {
    const old = compileShortMaster(pointFixtureInput())
    old.slots.at(-1)!.durationMs -= 500
    expect(timelineDurationMs(window(old))).toBe(narrationEnd(old))
  })
})
