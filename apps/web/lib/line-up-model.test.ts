import { describe, expect, it } from 'vitest'
import type { TitleCandidateRow, VariantRow, ThumbnailRow } from '@boom-busters/db'
import { toLineUpProps } from './line-up-model'

const T0 = new Date('2026-11-01T00:00:00Z')

function candidate(
  id: string,
  text: string,
  over: Partial<TitleCandidateRow> = {},
): TitleCandidateRow {
  return {
    id,
    publishRecordId: 'rec',
    text,
    origin: 'search',
    score: null,
    scoredAt: null,
    createdAt: T0,
    ...over,
  }
}

function thumb(id: string, position: number, over: Partial<ThumbnailRow> = {}): ThumbnailRow {
  return {
    id,
    position,
    headline: '',
    state: 'ready',
    composedKey: `k-${id}`,
    pairedTitleId: null,
    ...over,
  } as ThumbnailRow
}

function variant(id: string, position: number, thumbnailId: string, titleId: string): VariantRow {
  return {
    id,
    publishRecordId: 'rec',
    position,
    thumbnailId,
    titleId,
    result: null,
    watchTimeShare: null,
    createdAt: T0,
  }
}

const open = { status: 'draft', testStartedAt: null, testEndedAt: null }
const live = { status: 'live', testStartedAt: null, testEndedAt: null }

describe('toLineUpProps', () => {
  it("places carry their titles' words, the waiting ones in the place chosen for them", () => {
    const out = toLineUpProps({
      record: open,
      candidates: [candidate('t1', 'One'), candidate('t2', 'Two'), candidate('t3', 'Three')],
      thumbnails: [thumb('a', 0)],
      variants: [variant('v1', 0, 'a', 't2')],
      waiting: [{ titleId: 't1', place: 0 }],
      frame: null,
      urls: new Map(),
    })
    expect(out.lineUp.places).toEqual([
      { kind: 'waiting', place: 0, titleId: 't1', title: 'One' },
      {
        kind: 'pair',
        place: 1,
        variantId: 'v1',
        titleId: 't2',
        thumbnailId: 'a',
        title: 'Two',
      },
    ])
    expect(out.titles.map((t) => [t.id, t.place])).toEqual([
      ['t1', 0],
      ['t2', 1],
      ['t3', null],
    ])
  })

  it('a title on several pairs is in its lowest place', () => {
    const out = toLineUpProps({
      record: open,
      candidates: [candidate('t1', 'One')],
      thumbnails: [thumb('a', 0), thumb('b', 1)],
      variants: [variant('v2', 1, 'b', 't1'), variant('v1', 0, 'a', 't1')],
      frame: null,
      urls: new Map(),
    })
    expect(out.titles[0]!.place).toBe(0)
  })

  it('marks the title and thumbnail a published video is on', () => {
    const out = toLineUpProps({
      record: live,
      candidates: [candidate('t1', 'One'), candidate('t2', 'Two')],
      thumbnails: [thumb('a', 0), thumb('b', 1)],
      variants: [variant('v1', 0, 'a', 't1'), variant('v2', 1, 'b', 't2')],
      frame: null,
      urls: new Map([['a', 'https://img/a']]),
    })
    expect(out.lineUp.phase).toBe('published')
    expect(out.lineUp.variants[0]).toMatchObject({
      onVideo: true,
      locked: true,
      thumbnailUrl: 'https://img/a',
      title: 'One',
      thumbnailNumber: 1,
    })
    expect(out.lineUp.variants[1]).toMatchObject({ onVideo: false, locked: false })
    expect(out.titles.find((t) => t.id === 't1')).toMatchObject({ locked: true, inLineUp: true })
    expect(out.thumbnailFacts.get('a')).toMatchObject({ locked: true, inLineUp: true })
    expect(out.lineUp.testType).toBe('both')
  })

  it('a title in variant 2 is in the line-up and not locked on a published video', () => {
    const out = toLineUpProps({
      record: live,
      candidates: [candidate('t1', 'One'), candidate('t2', 'Two'), candidate('t3', 'Three')],
      thumbnails: [thumb('a', 0), thumb('b', 1)],
      variants: [variant('v1', 0, 'a', 't1'), variant('v2', 1, 'b', 't2')],
      frame: null,
      urls: new Map(),
    })
    const two = out.titles.find((t) => t.id === 't2')!
    expect(two).toMatchObject({ inLineUp: true, locked: false })
    const three = out.titles.find((t) => t.id === 't3')!
    expect(three).toMatchObject({ inLineUp: false, locked: false })
    expect(out.lineUp.variants[1]!.thumbnailUrl).toBeNull()
  })

  it("warns when a headline repeats its variant's title", () => {
    const out = toLineUpProps({
      record: open,
      candidates: [candidate('t1', 'The Big Lie Of WeWork')],
      thumbnails: [thumb('a', 0, { headline: 'Big Lie' })],
      variants: [variant('v1', 0, 'a', 't1')],
      frame: {
        slots: ['topic', 'formatKeyword'],
        values: { topic: 'WeWork', formatKeyword: 'Documentary', pillar: null, runtime: null },
      },
      urls: new Map(),
    })
    expect(out.lineUp.variants[0]!.warnings).toEqual([
      'Missing: format keyword',
      'The headline repeats the title.',
    ])
    expect(out.titles[0]!.slotMisses).toEqual(['formatKeyword'])
  })

  it("numbers a paired title by its thumbnail's card", () => {
    const out = toLineUpProps({
      record: open,
      candidates: [
        candidate('t1', 'One', { origin: 'thumbnail' }),
        candidate('t2', 'Two', { score: null, scoredAt: T0 }),
      ],
      thumbnails: [thumb('b', 5, { pairedTitleId: 't1' }), thumb('a', 2)],
      variants: [],
      frame: null,
      urls: new Map(),
    })
    expect(out.titles[0]!.pairedWith).toBe(2)
    expect(out.titles[1]).toMatchObject({ pairedWith: null, scored: true, score: null })
    expect(out.thumbnailFacts.get('b')).toMatchObject({ pairedTitle: 'One' })
    expect(out.lineUp.heldResults).toBe(false)
  })

  it('ranks the titles, and leaves the order alone without a subject', () => {
    const scored = (id: string, text: string, score: number | null) =>
      candidate(id, text, { score, scoredAt: T0 })
    const input = {
      record: open,
      candidates: [
        candidate('t1', 'Inflection AI, unscored'),
        scored('t2', 'A Lab Nobody Remembers', 95),
        scored('t3', 'Inflection AI Had Everything', 60),
        scored('t4', 'Why Suleyman Walked Away', 71),
      ],
      thumbnails: [thumb('a', 0)],
      variants: [variant('v1', 0, 'a', 't4')],
      frame: null,
      urls: new Map<string, string>(),
    }
    expect(toLineUpProps(input).titles.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4'])
    const ranked = toLineUpProps({
      ...input,
      subject: { phrase: null, subject: 'Inflection AI', people: ['Mustafa Suleyman'] },
    })
    expect(ranked.titles.map((t) => t.id)).toEqual(['t4', 't3', 't2', 't1'])
    // The line-up shows its title's score too.
    expect(ranked.lineUp.variants[0]).toMatchObject({ titleScore: 71, titleScored: true })
  })

  it("notes when a title's figure is first heard late", () => {
    const { titles } = toLineUpProps({
      record: open,
      candidates: [candidate('t1', 'He Lost $4 Billion'), candidate('t2', 'He Left in 9 Months')],
      thumbnails: [],
      variants: [],
      frame: null,
      urls: new Map(),
      paragraphs: [
        { text: 'He left after nine months.', startMs: 0 },
        { text: 'It was worth four billion dollars.', startMs: 711_000 },
      ],
    })
    expect(titles.map((t) => t.lateFigureMs)).toEqual([711_000, null])
  })
})
