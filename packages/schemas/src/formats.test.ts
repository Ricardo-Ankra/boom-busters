import { describe, expect, test } from 'vitest'
import {
  ChannelFormatSchema,
  FormatsSchema,
  defaultFormat,
  formatIsDefault,
  leadKeyword,
  openingPaceOf,
  resolveChapterMarking,
  resolveFormat,
  spokenPace,
  formatSpeed,
  type ChannelFormat,
} from './formats'

const base = (over: Partial<ChannelFormat> = {}): ChannelFormat => ({ ...defaultFormat(), ...over })
const sleep = base({ key: 'sleep', name: 'Sleep', primary: false })

describe('ChannelFormatSchema', () => {
  test('defaultFormat parses and carries every default', () => {
    const f = defaultFormat()
    expect(ChannelFormatSchema.parse(f)).toEqual(f)
    expect(f).toEqual({
      key: 'main',
      name: 'Main',
      primary: true,
      keywords: [],
      intent: 'tension',
      runtime: { default: 15, min: 3, max: 30 },
      wordsPerMinute: 150,
      voiceSpeed: 1,
      paragraphPauseMs: 700,
      shotHold: 1,
      titleTemplate: '',
      titleRequiredSlots: [],
      introRule: '',
      introLine: '',
      introLinePlacement: 'start',
      outroLine: '',
      shorts: true,
      chapterMarking: 'inherit',
      readingLevel: 'off',
      openingWindowSeconds: 0,
      openingShotSeconds: 2.5,
      bodyShotSeconds: null,
    })
  })

  test('pace defaults to off and the fields are bounded', () => {
    const f = defaultFormat()
    expect(openingPaceOf(f)).toBeNull()
    expect(f.bodyShotSeconds).toBeNull()
    expect(openingPaceOf({ ...f, openingWindowSeconds: 90, openingShotSeconds: 2.5 })).toEqual({
      windowMs: 90_000,
      shotSeconds: 2.5,
    })
    expect(ChannelFormatSchema.safeParse({ ...f, openingWindowSeconds: 181 }).success).toBe(false)
    expect(ChannelFormatSchema.safeParse({ ...f, openingShotSeconds: 1.5 }).success).toBe(false)
    expect(ChannelFormatSchema.safeParse({ ...f, bodyShotSeconds: 2 }).success).toBe(false)
  })

  test('formatIsDefault sees a pace change', () => {
    expect(formatIsDefault(base({ openingWindowSeconds: 60 }))).toBe(false)
    expect(formatIsDefault(base({ openingShotSeconds: 3 }))).toBe(false)
    expect(formatIsDefault(base({ bodyShotSeconds: 6 }))).toBe(false)
  })

  test('readingLevel: a stored format without it reads as off; each level is kept', () => {
    const { readingLevel: _r, ...stored } = defaultFormat()
    expect(ChannelFormatSchema.parse(stored).readingLevel).toBe('off')
    for (const level of ['grade-5', 'grade-6-7', 'grade-8-9'] as const) {
      expect(ChannelFormatSchema.parse({ ...stored, readingLevel: level }).readingLevel).toBe(level)
    }
    expect(ChannelFormatSchema.safeParse({ ...stored, readingLevel: 'college' }).success).toBe(
      false,
    )
  })

  test('introLinePlacement: a stored format without it reads as start; after-opening is kept', () => {
    const { introLinePlacement: _p, ...stored } = defaultFormat()
    expect(ChannelFormatSchema.parse(stored).introLinePlacement).toBe('start')
    expect(
      ChannelFormatSchema.parse({ ...stored, introLinePlacement: 'after-opening' })
        .introLinePlacement,
    ).toBe('after-opening')
    expect(ChannelFormatSchema.safeParse({ ...stored, introLinePlacement: 'middle' }).success).toBe(
      false,
    )
  })

  test('chapterMarking: absent, "" and null read as inherit; the three values are kept', () => {
    const { chapterMarking: _m, ...stored } = defaultFormat()
    expect(ChannelFormatSchema.parse(stored).chapterMarking).toBe('inherit')
    expect(ChannelFormatSchema.parse({ ...stored, chapterMarking: '' }).chapterMarking).toBe(
      'inherit',
    )
    expect(ChannelFormatSchema.parse({ ...stored, chapterMarking: null }).chapterMarking).toBe(
      'inherit',
    )
    for (const value of ['cards', 'title', 'none'] as const) {
      expect(ChannelFormatSchema.parse({ ...stored, chapterMarking: value }).chapterMarking).toBe(
        value,
      )
    }
    expect(ChannelFormatSchema.safeParse({ ...stored, chapterMarking: 'sometimes' }).success).toBe(
      false,
    )
  })

  test('a stored format without shorts parses to true, and false is kept', () => {
    const { shorts: _shorts, ...stored } = defaultFormat()
    expect(ChannelFormatSchema.parse(stored).shorts).toBe(true)
    expect(ChannelFormatSchema.parse({ ...stored, shorts: false }).shorts).toBe(false)
  })

  test.each([
    ['min below the outer floor', { default: 2, min: 2, max: 60 }],
    ['default above max', { default: 70, min: 3, max: 60 }],
    ['max above the outer ceiling', { default: 15, min: 3, max: 181 }],
  ])('refuses runtime: %s', (_label, runtime) => {
    expect(ChannelFormatSchema.safeParse(base({ runtime })).success).toBe(false)
  })

  test('accepts a longest runtime of 180 minutes and names 180 in the refusal of 181', () => {
    expect(
      ChannelFormatSchema.safeParse(base({ runtime: { default: 60, min: 3, max: 180 } })).success,
    ).toBe(true)
    const refused = ChannelFormatSchema.safeParse(
      base({ runtime: { default: 15, min: 3, max: 181 } }),
    )
    expect(refused.success).toBe(false)
    expect(JSON.stringify(refused.error?.issues)).toContain('<= 180')
  })

  test.each([79, 201])('refuses wordsPerMinute %i', (wordsPerMinute) => {
    expect(ChannelFormatSchema.safeParse(base({ wordsPerMinute })).success).toBe(false)
  })

  test.each([1.25, 4.5])('refuses shotHold %f', (shotHold) => {
    expect(ChannelFormatSchema.safeParse(base({ shotHold })).success).toBe(false)
  })

  test('accepts half-step shot holds', () => {
    expect(ChannelFormatSchema.safeParse(base({ shotHold: 1.5 })).success).toBe(true)
  })

  test('refuses a required slot the template lacks, accepts one it has', () => {
    const bad = base({ titleTemplate: '{topic} for Sleep', titleRequiredSlots: ['pillar'] })
    expect(ChannelFormatSchema.safeParse(bad).success).toBe(false)
    const ok = base({ titleTemplate: '{topic} for Sleep', titleRequiredSlots: ['topic'] })
    expect(ChannelFormatSchema.safeParse(ok).success).toBe(true)
  })

  test('refuses a seventh keyword and a 61 character keyword', () => {
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect(ChannelFormatSchema.safeParse(base({ keywords: seven })).success).toBe(false)
    expect(ChannelFormatSchema.safeParse(base({ keywords: ['x'.repeat(61)] })).success).toBe(false)
  })
})

describe('FormatsSchema', () => {
  const main = defaultFormat()
  test('accepts one primary with unique keys', () => {
    expect(FormatsSchema.safeParse([main, sleep]).success).toBe(true)
  })
  test.each([
    ['empty', []],
    ['two primaries', [main, { ...sleep, primary: true }]],
    ['no primary', [{ ...main, primary: false }]],
    ['duplicate keys', [main, { ...sleep, key: 'main' }]],
    [
      'seven formats',
      Array.from({ length: 7 }, (_, i) => ({ ...main, key: `f${i}`, primary: i === 0 })),
    ],
  ])('refuses %s', (_label, formats) => {
    expect(FormatsSchema.safeParse(formats).success).toBe(false)
  })
})

describe('helpers', () => {
  const main = defaultFormat()
  test('resolveFormat picks the keyed format, else the primary', () => {
    expect(resolveFormat([main, sleep], 'sleep').key).toBe('sleep')
    expect(resolveFormat([main, sleep], 'gone').key).toBe('main')
    expect(resolveFormat([main], null).key).toBe('main')
    expect(resolveFormat([sleep, main], undefined).key).toBe('main')
  })
  test('leadKeyword is the first keyword or null', () => {
    expect(leadKeyword(base({ keywords: ['history for sleep', 'x'] }))).toBe('history for sleep')
    expect(leadKeyword(defaultFormat())).toBeNull()
  })
  test('formatIsDefault ignores key, name and primary only', () => {
    expect(formatIsDefault(defaultFormat('Documentary'))).toBe(true)
    expect(formatIsDefault(sleep)).toBe(true)
    expect(formatIsDefault(base({ keywords: ['a'] }))).toBe(false)
    expect(formatIsDefault(base({ shorts: false }))).toBe(false)
    expect(formatIsDefault(base({ runtime: { default: 15, min: 3, max: 61 } }))).toBe(false)
  })
})

test('formatIsDefault is false once chapterMarking is set', () => {
  expect(formatIsDefault(base({ chapterMarking: 'none' }))).toBe(false)
})

test('formatIsDefault is false once the opening line moves after the opening', () => {
  expect(formatIsDefault(base({ introLinePlacement: 'after-opening' }))).toBe(false)
})

test('formatIsDefault is false once a reading level is set', () => {
  expect(formatIsDefault(base({ readingLevel: 'grade-6-7' }))).toBe(false)
})

test('resolveChapterMarking: the format wins unless it inherits', () => {
  expect(resolveChapterMarking({ chapterMarking: 'cards' }, { chapterMarking: 'inherit' })).toBe(
    'cards',
  )
  expect(resolveChapterMarking({ chapterMarking: 'cards' }, { chapterMarking: 'none' })).toBe(
    'none',
  )
  expect(resolveChapterMarking({ chapterMarking: 'none' }, { chapterMarking: 'title' })).toBe(
    'title',
  )
})

const parsePatch = (patch: Record<string, unknown>) =>
  ChannelFormatSchema.safeParse({ ...defaultFormat(), ...patch })

test('a stored format without the fields reads speed 1 and pause 700', () => {
  const { voiceSpeed: _s, paragraphPauseMs: _p, ...legacy } = defaultFormat()
  const parsed = ChannelFormatSchema.parse(legacy)
  expect(parsed.voiceSpeed).toBe(1)
  expect(parsed.paragraphPauseMs).toBe(700)
})

test('voice speed takes only the listed steps', () => {
  for (const ok of [1, 1.05, 1.1, 1.15, 1.2, 1.25])
    expect(parsePatch({ voiceSpeed: ok }).success).toBe(true)
  for (const bad of [0.95, 1.12, 1.3]) expect(parsePatch({ voiceSpeed: bad }).success).toBe(false)
})

test('pause is a whole number from 650 to 1500', () => {
  for (const ok of [650, 652, 1500]) expect(parsePatch({ paragraphPauseMs: ok }).success).toBe(true)
  for (const bad of [649, 1501, 700.5])
    expect(parsePatch({ paragraphPauseMs: bad }).success).toBe(false)
})

test('formatIsDefault is false once speed or pause moves', () => {
  expect(formatIsDefault(base({ voiceSpeed: 1.15 }))).toBe(false)
  expect(formatIsDefault(base({ paragraphPauseMs: 652 }))).toBe(false)
})

test('spokenPace and formatSpeed', () => {
  expect(spokenPace(138, 1.15)).toBe(159)
  expect(formatSpeed(1.15)).toBe('1.15x')
  expect(formatSpeed(1)).toBe('1.00x')
})
