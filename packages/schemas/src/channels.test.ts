import { describe, expect, it, test } from 'vitest'
import {
  BIBLE_SECTIONS,
  DEFAULT_PAINTED_STYLE_LINE,
  imageLookOf,
  paintedGraphicsOf,
  ChannelBibleReadSchema,
  ChannelBibleSchema,
  ChannelSlugSchema,
  EMPTY_BIBLE,
  FIRST_CHANNEL_BIBLE,
  FIRST_CHANNEL_ID,
  FIRST_CHANNEL_IN_USE,
  isBibleComplete,
  missingBibleFields,
  slugFromName,
  styleKeyOf,
  upgradeStoredBible,
} from './channels'
import { defaultFormat } from './formats'
import { DEFAULT_SETTINGS } from './settings'
import { UlidSchema } from './ids'
import { PUBLISH_DISCLAIMER } from './publish'

/** The eleven keys stage A's migration 0037 wrote. */
const FIRST_CHANNEL_BIBLE_AT_0037_SHAPE = {
  subject: 'corporate collapses, frauds, meltdowns and turnarounds',
  whatACaseIs: 'A good case has a documented paper trail.',
  subjectKind: "the company's common name as Wikipedia titles it",
  audience: 'adults who watch long-form money documentaries',
  narrationRegister: 'plain, specific, unhurried',
  visualRegister: 'the Netflix money documentary.',
  titleStyle: 'Sober, specific, curiosity-driven',
  ctaLine: 'The full story is on the channel',
  caseCategories: [
    { key: 'collapse', label: 'Collapse' },
    { key: 'con', label: 'Con' },
  ],
  scriptRulesMd: '',
  directionRulesMd: '',
}

describe('channels', () => {
  test('FIRST_CHANNEL_ID is a ULID and the first bible is complete', () => {
    expect(UlidSchema.safeParse(FIRST_CHANNEL_ID).success).toBe(true)
    expect(isBibleComplete(FIRST_CHANNEL_BIBLE)).toBe(true)
    expect(FIRST_CHANNEL_BIBLE.caseCategories.map((c) => c.key)).toEqual([
      'collapse',
      'con',
      'meltdown',
      'turnaround',
      'empire',
    ])
  })
  test('an empty bible parses and is incomplete', () => {
    expect(ChannelBibleSchema.parse({})).toEqual(EMPTY_BIBLE)
    expect(isBibleComplete(EMPTY_BIBLE)).toBe(false)
    expect(
      isBibleComplete({
        ...FIRST_CHANNEL_BIBLE,
        caseCategories: [FIRST_CHANNEL_BIBLE.caseCategories[0]!],
      }),
    ).toBe(false)
  })
  test('a stage A bible parses with every new field defaulted', () => {
    const parsed = ChannelBibleSchema.parse(FIRST_CHANNEL_BIBLE_AT_0037_SHAPE)
    expect(parsed.examples).toEqual({})
    expect(parsed.youtubeCategoryId).toBeNull()
    expect(isBibleComplete(parsed)).toBe(false)
    expect(missingBibleFields(parsed)).toEqual(
      expect.arrayContaining([
        'subjectNoun.singular',
        'hedgingRules',
        'disclaimer',
        'auditionLine',
      ]),
    )
  })
  test('an unknown key is refused, not stripped', () => {
    expect(ChannelBibleSchema.safeParse({ ...FIRST_CHANNEL_BIBLE, tone: 'x' }).success).toBe(false)
  })
  test('every slot id in the list must have an entry', () => {
    expect(isBibleComplete(FIRST_CHANNEL_BIBLE, ['script-x'])).toBe(false)
    expect(missingBibleFields(FIRST_CHANNEL_BIBLE, ['script-x'])).toEqual(['examples.script-x'])
    expect(
      isBibleComplete({ ...FIRST_CHANNEL_BIBLE, examples: { 'script-x': 'y' } }, ['script-x']),
    ).toBe(true)
  })
  test("the first bible is complete and carries today's fixed strings", () => {
    expect(isBibleComplete(FIRST_CHANNEL_BIBLE)).toBe(true)
    expect(FIRST_CHANNEL_BIBLE.disclaimer).toBe(PUBLISH_DISCLAIMER)
    expect(FIRST_CHANNEL_BIBLE.subjectNoun).toEqual({ singular: 'company', plural: 'companies' })
    expect(FIRST_CHANNEL_IN_USE.bible).toBe(FIRST_CHANNEL_BIBLE)
  })
  test('every field belongs to exactly one section', () => {
    const keys = Object.values(BIBLE_SECTIONS).flat()
    expect(new Set(keys).size).toBe(keys.length)
    expect([...keys].sort()).toEqual(Object.keys(ChannelBibleSchema.shape).sort())
  })
  test.each(['Settings', 'boom busters', '-boom', 'boom-', 'settings', 'new', 'a'.repeat(41)])(
    'slug %s is refused',
    (slug) => {
      expect(ChannelSlugSchema.safeParse(slug).success).toBe(false)
    },
  )
  test('a good slug is accepted', () => {
    expect(ChannelSlugSchema.safeParse('boom-busters').success).toBe(true)
  })
  test('slugFromName', () => {
    expect(slugFromName('Boom & Busters')).toBe('boom-busters')
    expect(slugFromName('  Psychology: The Mind!! ')).toBe('psychology-the-mind')
  })
})

describe('Short hooks (decision 537)', () => {
  it('defaults to an empty list and round trips', () => {
    expect(ChannelBibleSchema.parse({}).shortHooks).toEqual([])
    const entries = [{ text: 'Shape. A line.', note: 'Why it stops a scroll', drawnFrom: [] }]
    const parsed = ChannelBibleSchema.parse({ ...FIRST_CHANNEL_BIBLE, shortHooks: entries })
    expect(parsed.shortHooks).toEqual(entries)
    expect(ChannelBibleSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed)
  })

  it('holds at most twelve entries and sits in the hooks section', () => {
    const entry = { text: 'a', note: '', drawnFrom: [] }
    expect(
      ChannelBibleSchema.safeParse({ shortHooks: Array.from({ length: 13 }, () => entry) }).success,
    ).toBe(false)
    expect(BIBLE_SECTIONS.hooks).toEqual(['hooks', 'openings', 'shortHooks', 'titles'])
    expect(FIRST_CHANNEL_BIBLE.shortHooks).toEqual([])
  })
})

describe('research profile', () => {
  it('reads a stored bible without a research profile as investigation', () => {
    const { researchProfile: _drop, ...stored } = FIRST_CHANNEL_BIBLE
    expect(ChannelBibleReadSchema.parse(stored).researchProfile).toBe('investigation')
  })

  it('refuses a profile that does not exist', () => {
    expect(ChannelBibleSchema.safeParse({ researchProfile: 'history' }).success).toBe(false)
  })
})

describe('bible language', () => {
  const parse = (language: string) => ChannelBibleSchema.safeParse({ language })

  test('accepts empty and well-formed codes, and trims', () => {
    for (const ok of ['', 'en', 'pt-BR', 'zh-Hans-CN', 'fil']) {
      expect(parse(ok).success).toBe(true)
    }
    expect(ChannelBibleSchema.parse({ language: ' en-GB ' }).language).toBe('en-GB')
  })

  test('refuses a language name or a malformed code on write', () => {
    for (const bad of ['English', 'e', 'en_GB', 'en-', '12']) {
      expect(parse(bad).success).toBe(false)
    }
  })

  test('a stored invalid language reads as empty', () => {
    expect(
      ChannelBibleReadSchema.parse({ ...FIRST_CHANNEL_BIBLE, language: 'English' }).language,
    ).toBe('')
    expect(ChannelBibleReadSchema.parse({ ...FIRST_CHANNEL_BIBLE, language: 'en' }).language).toBe(
      'en',
    )
  })
})

/** Boom & Busters' version 1 as production holds it: before formats, hashtag and footer. */
function storedFirstBible(): Record<string, unknown> {
  const { formats: _f, channelHashtag: _h, channelFooter: _t, ...rest } = FIRST_CHANNEL_BIBLE
  return {
    ...rest,
    keywordContext: 'documentary',
    channelTags: [],
    caseCategories: FIRST_CHANNEL_BIBLE.caseCategories.map(({ key, label }) => ({ key, label })),
  }
}

describe('upgradeStoredBible', () => {
  test('the stored first bible reads with one Documentary format and no keywordContext', () => {
    const read = ChannelBibleReadSchema.parse(storedFirstBible())
    expect(read.formats).toEqual([defaultFormat('Documentary')])
    expect(read.formats[0]?.runtime).toEqual({ default: 15, min: 3, max: 30 })
    expect(read.caseCategories.every((c) => c.keywords.length === 0)).toBe(true)
    expect(read).not.toHaveProperty('keywordContext')
  })
  test('the upgraded first bible equals FIRST_CHANNEL_BIBLE field for field, examples aside', () => {
    const { examples: _a, ...read } = ChannelBibleReadSchema.parse(storedFirstBible())
    const { examples: _b, ...first } = FIRST_CHANNEL_BIBLE
    expect(read).toEqual(first)
  })
  test('a blank stored bible upgrades to a Main format and stays incomplete', () => {
    const { formats: _f, channelHashtag: _h, channelFooter: _t, ...rest } = EMPTY_BIBLE
    const read = ChannelBibleReadSchema.parse({ ...rest, keywordContext: '' })
    expect(read.formats).toEqual([defaultFormat('Main')])
    expect(isBibleComplete(read)).toBe(false)
  })
  test('a bible that already has formats passes through unchanged', () => {
    const bible = { ...FIRST_CHANNEL_BIBLE }
    expect(upgradeStoredBible(bible)).toBe(bible)
    expect(ChannelBibleReadSchema.parse(bible)).toEqual(bible)
  })
  test('anything that is not an object passes through', () => {
    expect(upgradeStoredBible(null)).toBeNull()
    expect(upgradeStoredBible('x')).toBe('x')
  })
})

describe('bible formats, hashtag and footer', () => {
  test('keywordContext is refused', () => {
    expect(ChannelBibleSchema.safeParse({ keywordContext: 'documentary' }).success).toBe(false)
  })
  test('the channel hashtag takes letters and digits only', () => {
    for (const bad of ['#history', 'history sleep', 'history,', 'a'.repeat(31)]) {
      expect(ChannelBibleSchema.safeParse({ channelHashtag: bad }).success).toBe(false)
    }
    expect(ChannelBibleSchema.safeParse({ channelHashtag: 'HistoryForSleep' }).success).toBe(true)
    expect(ChannelBibleSchema.safeParse({ channelHashtag: '' }).success).toBe(true)
  })
  test('the empty bible starts with one default format', () => {
    expect(EMPTY_BIBLE.formats).toEqual([defaultFormat()])
    expect(EMPTY_BIBLE.channelFooter).toBe('')
  })
  test('a category takes up to six keywords', () => {
    const category = { key: 'a', label: 'A' }
    expect(
      ChannelBibleSchema.safeParse({
        caseCategories: [{ ...category, keywords: ['1', '2', '3', '4', '5', '6', '7'] }],
      }).success,
    ).toBe(false)
    expect(
      ChannelBibleSchema.parse({ caseCategories: [category] }).caseCategories[0]?.keywords,
    ).toEqual([])
  })
})

describe('the seed bible hedging rules', () => {
  test('speak of ALLEGED and RULED, never adjudicated', () => {
    const rules = FIRST_CHANNEL_BIBLE.hedgingRules
    expect(rules).toContain('marked ALLEGED')
    expect(rules).toContain('marked RULED')
    expect(rules).toContain('no marker')
    expect(rules).not.toContain('adjudicated')
  })
})

describe('cast mode', () => {
  it('reads a stored bible without castMode as real', () => {
    expect(ChannelBibleReadSchema.parse({}).castMode).toBe('real')
  })
  it('refuses an unknown cast mode', () => {
    expect(ChannelBibleSchema.safeParse({ castMode: 'mascot' }).success).toBe(false)
  })
  it('puts castMode in the look section', () => {
    expect(BIBLE_SECTIONS.look).toContain('castMode')
  })
})

describe('medium', () => {
  it('reads a stored bible without the new keys as photograph', () => {
    const bible = ChannelBibleSchema.parse({})
    expect(bible.medium).toBe('photograph')
    expect(bible.paintedStyleLine).toBe(DEFAULT_PAINTED_STYLE_LINE)
    expect(imageLookOf(bible)).toEqual({ medium: 'photograph' })
  })
  it('imageLookOf falls back to the default line when painting has an empty line', () => {
    const bible = ChannelBibleSchema.parse({ medium: 'painting', paintedStyleLine: '  ' })
    expect(imageLookOf(bible)).toEqual({
      medium: 'painting',
      styleLine: DEFAULT_PAINTED_STYLE_LINE,
    })
  })
  it('keeps a channel-written painted line', () => {
    const bible = ChannelBibleSchema.parse({ medium: 'painting', paintedStyleLine: ' Gouache. ' })
    expect(imageLookOf(bible)).toEqual({ medium: 'painting', styleLine: 'Gouache.' })
  })
  it('rejects a painted line over 400 characters', () => {
    expect(ChannelBibleSchema.safeParse({ paintedStyleLine: 'x'.repeat(401) }).success).toBe(false)
  })
  it('puts both keys in the look section', () => {
    expect(BIBLE_SECTIONS.look).toEqual([
      'visualRegister',
      'castMode',
      'medium',
      'paintedStyleLine',
      'stylePicture',
      'directionRulesMd',
    ])
  })
})

describe('paintedGraphicsOf', () => {
  const colors = DEFAULT_SETTINGS.brandKit.colors // dark house: textPrimary contrasts most
  it('is null for a photograph without paper', () => {
    expect(paintedGraphicsOf(EMPTY_BIBLE, {}, colors)).toBeNull()
  })
  it('gives a painted bible its style line and stroke role', () => {
    const bible = {
      ...EMPTY_BIBLE,
      medium: 'painting' as const,
      paintedStyleLine: 'A gouache painting.',
    }
    expect(paintedGraphicsOf(bible, {}, colors)).toEqual({
      styleLine: 'A gouache painting.',
      paperGround: false,
      strokeRole: 'textPrimary',
    })
  })
  it('on a light background the darkest role is the stroke', () => {
    const light = { ...colors, background: '#f3ead8', textPrimary: '#2b2118', primary: '#c8553d' }
    const bible = { ...EMPTY_BIBLE, medium: 'painting' as const }
    expect(paintedGraphicsOf(bible, {}, light)?.strokeRole).toBe('textPrimary')
  })
  it('picks another role when it contrasts most with a dark background', () => {
    const dim = {
      ...colors,
      background: '#101010',
      textPrimary: '#6b6b6b',
      textSecondary: '#2a2a2a',
      primary: '#303030',
      accent: '#ffe08a',
    }
    const bible = { ...EMPTY_BIBLE, medium: 'painting' as const }
    expect(paintedGraphicsOf(bible, {}, dim)?.strokeRole).toBe('accent')
  })
  it('breaks a tie in the order textPrimary, textSecondary, primary, accent', () => {
    const bible = { ...EMPTY_BIBLE, medium: 'painting' as const }
    const tied = (over: object) => ({
      ...colors,
      background: '#000000',
      textPrimary: '#808080',
      textSecondary: '#808080',
      primary: '#808080',
      accent: '#808080',
      ...over,
    })
    expect(paintedGraphicsOf(bible, {}, tied({}))?.strokeRole).toBe('textPrimary')
    expect(paintedGraphicsOf(bible, {}, tied({ textPrimary: '#101010' }))?.strokeRole).toBe(
      'textSecondary',
    )
    expect(
      paintedGraphicsOf(bible, {}, tied({ textPrimary: '#101010', textSecondary: '#101010' }))
        ?.strokeRole,
    ).toBe('primary')
    expect(
      paintedGraphicsOf(
        bible,
        {},
        tied({ textPrimary: '#101010', textSecondary: '#101010', primary: '#101010' }),
      )?.strokeRole,
    ).toBe('accent')
  })
  it('paper on a photograph bible still says paper', () => {
    expect(paintedGraphicsOf(EMPTY_BIBLE, { graphicGround: 'paper' }, colors)).toEqual({
      styleLine: null,
      paperGround: true,
      strokeRole: null,
    })
  })
})

describe('the style picture', () => {
  const pic = {
    r2Key: 'boom-busters/style/c1/abc.png',
    contentHash: 'abc',
    mimeType: 'image/png' as const,
    width: 1024,
    height: 768,
  }
  const painted = ChannelBibleSchema.parse({ medium: 'painting', paintedStyleLine: 'Gouache.' })

  it('defaults to null, on write and on reading a stored bible without the key', () => {
    expect(ChannelBibleSchema.parse({}).stylePicture).toBeNull()
    const { stylePicture: _gone, ...stored } = ChannelBibleSchema.parse({})
    expect(ChannelBibleReadSchema.parse(stored)).toMatchObject({ stylePicture: null })
  })

  it('goes into a painted look and never into a photograph look', () => {
    expect(imageLookOf({ ...painted, stylePicture: pic })).toEqual({
      medium: 'painting',
      styleLine: 'Gouache.',
      stylePicture: pic,
    })
    expect(imageLookOf(painted)).toEqual({ medium: 'painting', styleLine: 'Gouache.' })
    const photograph = ChannelBibleSchema.parse({ stylePicture: pic })
    expect(imageLookOf(photograph)).toEqual({ medium: 'photograph' })
  })

  it('keys the style by the line and by the picture, and not at all for a photograph', () => {
    const base = styleKeyOf(imageLookOf(painted))
    expect(base).toMatch(/^none:[0-9a-f]{8}$/)
    expect(styleKeyOf(imageLookOf({ ...painted, paintedStyleLine: 'Oils.' }))).not.toBe(base)
    const withPicture = styleKeyOf(imageLookOf({ ...painted, stylePicture: pic }))
    expect(withPicture).not.toBe(base)
    expect(withPicture).toMatch(/^abc:/)
    expect(
      styleKeyOf(imageLookOf({ ...painted, stylePicture: { ...pic, contentHash: 'def' } })),
    ).not.toBe(withPicture)
    expect(styleKeyOf({ medium: 'photograph' })).toBeNull()
  })
})
