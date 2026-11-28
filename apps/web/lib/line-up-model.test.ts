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
})
