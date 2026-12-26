import { describe, expect, it } from 'vitest'
import type { ShotBrief, SlotCandidate, Timeline } from '@boom-busters/schemas'
import { defaultFormat } from '@boom-busters/schemas'
import {
  boardFilmNotes,
  crowdedSetNotes,
  drawnShareNotes,
  drawnShotNotes,
  filmPace,
  firstShotEmptyMs,
  heardShareNotes,
  openingFault,
  repeatedMapNotes,
  retypedShare,
  silencedClipNotes,
  slowPaceNotes,
  timelineFilmNotes,
} from './film-checks'

const CLAIM = '01HQ00000000000000000000C1'
const common = {
  description: 'a shot',
  motion: { kind: 'static' as const },
  transition: 'cut' as const,
}
const still = (set?: string): ShotBrief => ({
  type: 'still',
  ...common,
  coversText: 'He signed.',
  prompt: 'A desk.',
  ...(set ? { set } : {}),
})
const map = (...labels: string[]): ShotBrief => ({
  type: 'map',
  ...common,
  coversText: 'From there to here.',
  locations: labels.map((label, at) => ({ label, lat: 10 * at, lon: 20 * at })),
  route: true,
})
const graphic = (coversText: string, facts: string[], emptyMs?: number): ShotBrief => ({
  type: 'graphic',
  ...common,
  coversText,
  code: {
    version: 1,
    source: 'x',
    compiled: 'x',
    title: 'A graphic',
    facts: facts.map((text) => ({ text, claimId: CLAIM })),
    words: [],
    durationMs: 5000,
    ...(emptyMs ? { emptyMs } : {}),
  },
})
/** Shots laid end to end. */
const laid = (durations: number[], type = 'still') => {
  let at = 0
  return durations.map((durationMs) => {
    const shot = { type, startMs: at, durationMs, brief: null as ShotBrief | null }
    at += durationMs
    return shot
  })
}

describe('film pace', () => {
  const pace = filmPace(defaultFormat(), true)

  it('holds a documentary to the house pace, and leaves other films to their format', () => {
    expect(pace).toEqual({ openingMs: 60_000, openingShot: 2.5, bodyShot: 5 })
    expect(filmPace(defaultFormat(), false)).toMatchObject({ openingShot: null, bodyShot: null })
    expect(
      filmPace({ openingWindowSeconds: 90, openingShotSeconds: 3, bodyShotSeconds: 7 }, false),
    ).toEqual({ openingMs: 90_000, openingShot: 3, bodyShot: 7 })
  })

  it('says a slow opening and a slow body once each, with the longest shots', () => {
    const slow = laid([...Array<number>(12).fill(5_000), 7_000, 12_000, 7_000, 7_000, 9_000])
    expect(slowPaceNotes(slow, pace)).toEqual([
      'the opening averages 5.0 s a shot against 2.5 s; the longest are at 0:00 (5.0 s), 0:05 (5.0 s) and 0:10 (5.0 s)',
      'the film after the opening averages 8.4 s a shot against 5 s; the longest are at 1:00 (7.0 s), 1:07 (12.0 s) and 1:33 (9.0 s)',
    ])
  })

  it('says nothing about a film near its pace', () => {
    expect(
      slowPaceNotes(
        laid([...Array<number>(20).fill(3_000), ...Array<number>(9).fill(6_000)]),
        pace,
      ),
    ).toEqual([])
  })
})

describe('shot mix', () => {
  it('notes drawn shots over a third of the film', () => {
    const shots = [...laid([6_000, 6_000]), ...laid([4_000, 4_000], 'graphic')]
    expect(drawnShareNotes(shots)[0]).toMatch(/take 40% of the film/)
    expect(drawnShareNotes([...shots, ...laid([20_000])])).toEqual([])
  })

  it('notes a room that carries too many shots', () => {
    const briefs = [
      ...Array<ShotBrief>(8).fill(still('Mistral office')),
      ...Array(20).fill(still()),
    ]
    expect(crowdedSetNotes(briefs)).toEqual([
      '8 shots happen in Mistral office; move some to another place',
    ])
    expect(crowdedSetNotes(briefs.slice(3))).toEqual([])
  })

  it('holds heard clips to a tenth of the film', () => {
    expect(heardShareNotes(laid([60_000]), [8_000])[0]).toMatch(
      /13% of the film; keep them under 10%/,
    )
    expect(heardShareNotes(laid([60_000]), [5_000])).toEqual([])
  })

  it('notes one map drawn twice, in any order of its places', () => {
    const [a, b, c] = laid([5_000, 5_000, 5_000], 'map')
    const reversed = map('Paris', 'Abu Dhabi') as Extract<ShotBrief, { type: 'map' }>
    expect(
      repeatedMapNotes([
        { ...a!, brief: map('Paris', 'Abu Dhabi') },
        { ...b!, brief: map('Paris') },
        { ...c!, brief: { ...reversed, locations: [...reversed.locations].reverse() } },
      ]),
    ).toEqual(['the map of Paris and Abu Dhabi plays 2 times, at 0:00 and 0:10; keep one'])
  })
})

describe('single drawn shots', () => {
  it('measures how much of the sentence a graphic sets in type', () => {
    const said = 'Mistral had not found its business model.'
    expect(retypedShare(said, ['had not found its business model'])).toBeCloseTo(6 / 7)
    // A figure or a name alone is a label, not the sentence.
    expect(retypedShare(said, ['Mistral', 'business model'])).toBe(0)
    expect(retypedShare('It raised €1.3bn, from ASML.', ['raised €1.3bn from ASML'])).toBeCloseTo(
      4 / 5,
    )
  })

  it('notes retyping in a documentary only, and an empty opening in any film', () => {
    const [shot] = laid([5_000], 'graphic')
    const typed = {
      ...shot!,
      brief: graphic('It had not found its model.', ['it had not found its model'], 2_000),
    }
    expect(drawnShotNotes([typed], true)).toHaveLength(2)
    expect(drawnShotNotes([typed], false)).toEqual([
      'the graphic at 0:00 is nearly empty for its first 2.0 s; redesign it',
    ])
  })

  it('passes on what is wrong with a map', () => {
    const [shot] = laid([5_000], 'map')
    expect(drawnShotNotes([{ ...shot!, brief: map('Sweden (second site)') }], true)[0]).toMatch(
      /^the map at 0:00: the label/,
    )
  })
})

describe('the two readings', () => {
  it('keeps the documentary notes off a film that explains', () => {
    const shots = laid([9_000, 9_000, 9_000, 9_000], 'graphic').map((shot) => ({
      ...shot,
      candidates: [],
    }))
    const said = (documentary: boolean) =>
      boardFilmNotes({ shots, format: defaultFormat(), documentary })
    expect(said(true).length).toBeGreaterThan(0)
    expect(said(false)).toEqual([])
  })

  const timeline = (firstStart: number, over: Partial<Timeline> = {}): Timeline =>
    ({
      overlays: [],
      slots: [
        { type: 'still', startMs: firstStart, durationMs: 3_000, payload: { kind: 'image' } },
        { type: 'still', startMs: 3_000, durationMs: 3_000, payload: { kind: 'image' } },
      ],
      ...over,
    }) as unknown as Timeline

  it('blocks a film that opens on black, and nothing else', () => {
    expect(openingFault(timeline(0), 0)).toBeUndefined()
    expect(openingFault(timeline(0), 1_000)).toBeUndefined()
    expect(openingFault(timeline(900), 0)).toMatch(/opens on black for 0\.9 s/)
    expect(openingFault(timeline(0), 2_000)).toMatch(/nearly empty for 2\.0 s/)
    const titled = timeline(900, {
      overlays: [{ kind: 'titleCard', startMs: 0, durationMs: 900, props: { title: 'A film' } }],
    })
    expect(openingFault(titled, 0)).toBeUndefined()
  })

  it('reads the first shot of the compiled film, not the first card on the board', () => {
    const design = (compiled: string, emptyMs?: number) =>
      ({
        type: 'graphic',
        code: { compiled, ...(emptyMs ? { emptyMs } : {}) },
      }) as unknown as ShotBrief
    const opens = (compiled: string) =>
      timeline(0, {
        slots: [
          {
            type: 'graphic',
            startMs: 0,
            durationMs: 3_000,
            payload: { kind: 'graphic-code', compiled },
          },
        ] as unknown as Timeline['slots'],
      })
    const briefs = [design('skipped', 5_000), null, design('plays', 2_000)]
    expect(firstShotEmptyMs(opens('plays'), briefs)).toBe(2_000)
    // Redesigned since this film was compiled: nothing is known about what plays.
    expect(firstShotEmptyMs(opens('older'), briefs)).toBe(0)
    expect(firstShotEmptyMs(timeline(0), briefs)).toBe(0)
  })

  it('names a clip that was set to be heard and plays silent', () => {
    const clip = (heard: boolean) =>
      timeline(0, {
        slots: [
          {
            type: 'archival',
            startMs: 65_000,
            durationMs: 9_000,
            payload: {
              kind: 'video',
              src: { r2Key: 'a.mp4' },
              ...(heard ? { heard: { atMs: 0, durationMs: 5_000, fromMs: 0 } } : {}),
            },
          },
        ] as unknown as Timeline['slots'],
      })
    const board = (sound: boolean) => [
      {
        startMs: 60_000,
        candidates: [
          {
            chosen: true,
            r2Key: 'a.mp4',
            ...(sound ? { sound: { fromMs: 0, durationMs: 5_000 } } : {}),
          },
        ] as unknown as SlotCandidate[],
      },
    ]
    expect(silencedClipNotes(clip(false), board(true))[0]).toMatch(/clip at 1:05 .*plays silent/)
    expect(silencedClipNotes(clip(true), board(true))).toEqual([])
    expect(silencedClipNotes(clip(false), board(false))).toEqual([])
  })

  it('reads heard clips and a drawn opening off the compiled film', () => {
    const film = {
      overlays: [],
      slots: [
        { type: 'chart', startMs: 0, durationMs: 4_000, payload: { kind: 'chart' } },
        {
          type: 'archival',
          startMs: 4_000,
          durationMs: 20_000,
          payload: { kind: 'video', heard: { atMs: 6_000, durationMs: 8_000, fromMs: 0 } },
        },
      ],
    } as unknown as Timeline
    const notes = timelineFilmNotes(film, defaultFormat(), true)
    expect(notes[0]).toMatch(/opens on a drawn graphic/)
    expect(notes.at(-1)).toMatch(/33% of the film/)
    expect(timelineFilmNotes(film, defaultFormat(), false)).toHaveLength(1)
  })
})
