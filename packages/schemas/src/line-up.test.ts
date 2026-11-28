import { describe, expect, it } from 'vitest'
import {
  benchLocked,
  duplicateVariant,
  freePlaces,
  headlineRepeatsTitle,
  onVideoVariant,
  phaseOf,
  replaceableThumbnails,
  testType,
  thumbnailLocked,
  titleLocked,
  variantLocked,
  type RecordState,
  type VariantRef,
} from './line-up'

const stamp = new Date('2026-11-01T00:00:00Z')
const stamp2 = new Date('2026-11-08T00:00:00Z')

function record(
  status: string,
  testStartedAt: Date | null = null,
  testEndedAt: Date | null = null,
): RecordState {
  return { status, testStartedAt, testEndedAt }
}

function variant(
  position: number,
  thumbnailId: string,
  titleId: string,
  result: VariantRef['result'] = null,
): VariantRef {
  return { id: `v${position}`, position, thumbnailId, titleId, result }
}

describe('phaseOf', () => {
  it('names the phase of each status', () => {
    expect(phaseOf(record('draft'))).toBe('open')
    expect(phaseOf(record('failed'))).toBe('open')
    expect(phaseOf(record('uploading'))).toBe('uploading')
    expect(phaseOf(record('uploaded'))).toBe('uploading')
    expect(phaseOf(record('scheduled'))).toBe('published')
    expect(phaseOf(record('live'))).toBe('published')
    expect(phaseOf(record('live', stamp))).toBe('testing')
    expect(phaseOf(record('scheduled', stamp))).toBe('testing')
    expect(phaseOf(record('live', stamp, stamp2))).toBe('tested')
    expect(phaseOf(record('scheduled', stamp, stamp2))).toBe('tested')
  })

  it('treats an unknown status as locked', () => {
    expect(phaseOf(record('mystery'))).toBe('uploading')
  })
})

describe('testType', () => {
  it('says one variant is no test', () => {
    expect(testType([])).toBeNull()
    expect(testType([variant(0, 't1', 'a')])).toBeNull()
  })

  it('calls variants on one thumbnail a title test', () => {
    expect(testType([variant(0, 't1', 'a'), variant(1, 't1', 'b')])).toBe('title')
  })

  it('calls variants on one title a thumbnail test', () => {
    expect(testType([variant(0, 't1', 'a'), variant(1, 't2', 'a')])).toBe('thumbnail')
  })

  it('calls two sharing a thumbnail and a third sharing a title both', () => {
    expect(testType([variant(0, 't1', 'a'), variant(1, 't1', 'b'), variant(2, 't2', 'b')])).toBe(
      'both',
    )
  })
})

describe('onVideoVariant', () => {
  const three = (r1: VariantRef['result'], r0: VariantRef['result'] = null) => [
    variant(0, 't1', 'a', r0),
    variant(1, 't2', 'b', r1),
    variant(2, 't3', 'c'),
  ]

  it('puts variant 1 on the video until a winner is recorded', () => {
    expect(onVideoVariant(three('won'), record('live', stamp))?.position).toBe(0)
    expect(onVideoVariant(three('won'), record('live', stamp, stamp2))?.position).toBe(1)
    const same = [variant(0, 't1', 'a', 'same'), variant(1, 't2', 'b', 'same')]
    expect(onVideoVariant(same, record('live', stamp, stamp2))?.position).toBe(0)
  })

  it('answers variant 1 on a draft whatever results it holds', () => {
    const rows = [variant(0, 't1', 'a'), variant(1, 't2', 'b'), variant(2, 't3', 'c', 'won')]
    expect(onVideoVariant(rows, record('draft'))?.position).toBe(0)
  })

  it('answers the lowest position whatever the order and null when empty', () => {
    const rows = [variant(2, 't3', 'c'), variant(1, 't2', 'b')]
    expect(onVideoVariant(rows, record('draft'))?.position).toBe(1)
    expect(onVideoVariant([], record('draft'))).toBeNull()
  })
})

describe('locks', () => {
  const rows = [variant(0, 't1', 'a'), variant(1, 't2', 'b')]

  it('locks only variant 1 on a published video', () => {
    const r = record('live')
    expect(variantLocked(r, 0)).toBe(true)
    expect(variantLocked(r, 1)).toBe(false)
    expect(variantLocked(record('draft'), 0)).toBe(false)
  })

  it('locks every variant once a test is marked', () => {
    expect(variantLocked(record('live', stamp), 1)).toBe(true)
    expect(variantLocked(record('live', stamp, stamp2), 2)).toBe(true)
  })

  it('locks everything while uploading', () => {
    const r = record('uploading')
    expect(variantLocked(r, 2)).toBe(true)
    expect(thumbnailLocked(r, rows, 'unused')).toBe(true)
    expect(titleLocked(r, rows, 'unused')).toBe(true)
    expect(benchLocked(r)).toBe(true)
    expect(benchLocked(record('live'))).toBe(false)
    expect(benchLocked(record('draft'))).toBe(false)
  })

  it('frees everything on a draft', () => {
    expect(thumbnailLocked(record('draft'), rows, 't1')).toBe(false)
    expect(titleLocked(record('draft'), rows, 'a')).toBe(false)
  })

  it('leaves a title used only by variant 2 free on a published video and locks it once the test starts', () => {
    expect(titleLocked(record('live'), rows, 'a')).toBe(true)
    expect(titleLocked(record('live'), rows, 'b')).toBe(false)
    expect(thumbnailLocked(record('live'), rows, 't2')).toBe(false)
    expect(titleLocked(record('live', stamp), rows, 'b')).toBe(true)
    expect(thumbnailLocked(record('live', stamp), rows, 't2')).toBe(true)
    expect(titleLocked(record('live', stamp), rows, 'unused')).toBe(false)
  })
})

describe('duplicateVariant', () => {
  const rows = [variant(0, 't1', 'a'), variant(1, 't2', 'b')]

  it('refuses a variant that copies another', () => {
    expect(duplicateVariant(rows, { thumbnailId: 't2', titleId: 'b' })).toBe(true)
    expect(duplicateVariant(rows, { thumbnailId: 't2', titleId: 'a' })).toBe(false)
  })

  it('allows the same pair when exceptId is that variant', () => {
    expect(duplicateVariant(rows, { thumbnailId: 't2', titleId: 'b' }, 'v1')).toBe(false)
  })
})

describe('thumbnail places', () => {
  const rows = [
    { id: 'g1', source: 'generated' as const },
    { id: 'g2', source: 'generated' as const },
    { id: 'u1', source: 'uploaded' as const },
  ]
  const rows2 = [variant(0, 'g1', 'a')]

  it('replaces only generated thumbnails no variant uses', () => {
    expect(replaceableThumbnails(rows, rows2)).toEqual(['g2'])
    expect(freePlaces(rows, rows2)).toBe(1)
  })

  it('never reports fewer than no free places', () => {
    const held = [
      { id: 'u1', source: 'uploaded' as const },
      { id: 'u2', source: 'uploaded' as const },
      { id: 'u3', source: 'uploaded' as const },
      { id: 'u4', source: 'uploaded' as const },
    ]
    expect(freePlaces(held, [])).toBe(0)
  })
})

describe('headlineRepeatsTitle', () => {
  it('spots a headline that repeats the title', () => {
    expect(headlineRepeatsTitle('$47 Billion', 'The $47 Billion Lie')).toBe(true)
    expect(headlineRepeatsTitle('The Lie', 'The $47 Billion Lie')).toBe(true)
    expect(headlineRepeatsTitle('Gone in Nine Days', 'The $47 Billion Lie')).toBe(false)
    expect(headlineRepeatsTitle('', 'Anything')).toBe(false)
  })

  it('matches a figure with or without its currency sign', () => {
    expect(headlineRepeatsTitle('47', 'The $47 Billion Lie')).toBe(true)
    expect(headlineRepeatsTitle('$47', 'The 47 Billion Lie')).toBe(true)
  })

  it('ignores a word that strips to nothing', () => {
    expect(headlineRepeatsTitle('Lie !!', 'The Lie')).toBe(true)
    expect(headlineRepeatsTitle('!!', 'The Lie')).toBe(false)
  })
})
