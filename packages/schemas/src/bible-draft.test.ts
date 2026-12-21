import { describe, expect, it, test } from 'vitest'
import {
  BIBLE_SECTION_LABELS,
  BIBLE_SECTION_ORDER,
  BibleDraftJobSchema,
  bibleDraftUnits,
  bibleProblems,
  bibleSaveBlockers,
  jobIsRunning,
  liveFlags,
  sectionIsEmpty,
  sectionProgress,
  unitKey,
} from './bible-draft'
import type { BibleDraft, BibleSectionStatus } from './bible-draft'
import { CAST_GUARDRAIL_MAX, DEFAULT_GUARDRAIL_SUFFIX } from './cast'
import { EXAMPLE_SLOTS } from './bible-slots'
import { defaultFormat } from './formats'
import {
  BIBLE_SECTIONS,
  ChannelBibleReadSchema,
  ChannelBibleSchema,
  EMPTY_BIBLE,
  FIRST_CHANNEL_BIBLE,
} from './channels'
import type { BibleSection, ChannelBible } from './channels'

function draftOf(
  bible: ChannelBible,
  statuses: Partial<Record<BibleSection, BibleSectionStatus>> = {},
): BibleDraft {
  const all = Object.fromEntries(
    BIBLE_SECTION_ORDER.map((s) => [s, statuses[s] ?? 'approved']),
  ) as Record<BibleSection, BibleSectionStatus>
  return {
    channelId: 'c',
    baseBibleId: 'b',
    bible,
    statuses: all,
    tooClose: {},
    errors: {},
    inputs: null,
    research: null,
    job: null,
    updatedAt: new Date().toISOString(),
  }
}

describe('bibleProblems', () => {
  test('a slot over its maxLength and an over-long default guardrail are problems', () => {
    const slot = EXAMPLE_SLOTS[0]!
    const long = {
      ...FIRST_CHANNEL_BIBLE,
      examples: { ...FIRST_CHANNEL_BIBLE.examples, [slot.id]: 'x'.repeat(slot.maxLength + 1) },
    }
    expect(bibleProblems(long)).toContain(
      `examples.${slot.id} is ${slot.maxLength + 1} characters; the limit is ${slot.maxLength}`,
    )
    const guardSlot = EXAMPLE_SLOTS.find((s) => s.id === 'direction-default-guardrail')!
    const text = 'x'.repeat(CAST_GUARDRAIL_MAX)
    const guard = {
      ...FIRST_CHANNEL_BIBLE,
      examples: { ...FIRST_CHANNEL_BIBLE.examples, 'direction-default-guardrail': text },
    }
    const problems = bibleProblems(guard)
    expect(problems).toContain(
      `The default guardrail is ${text.length + DEFAULT_GUARDRAIL_SUFFIX.length} characters with its ending; the limit is ${CAST_GUARDRAIL_MAX}`,
    )
    if (guardSlot.maxLength < text.length) {
      expect(problems).toContain(
        `examples.direction-default-guardrail is ${text.length} characters; the limit is ${guardSlot.maxLength}`,
      )
    }
    expect(bibleProblems(FIRST_CHANNEL_BIBLE)).toEqual([])
  })
})

describe('bibleSaveBlockers', () => {
  test('a drafted section blocks save, an empty one does not', () => {
    const draft = draftOf(FIRST_CHANNEL_BIBLE, { voice: 'drafted', hooks: 'drafted' })
    expect(bibleSaveBlockers(draft)).toEqual(['Voice is drafted, not approved'])
  })

  test('a too-close flag blocks save by its field path', () => {
    const draft = {
      ...draftOf(FIRST_CHANNEL_BIBLE),
      tooClose: { 'examples.script-close-hedge': { source: 'v1', run: 'a b c' } },
    }
    expect(bibleSaveBlockers(draft)).toEqual([
      'examples.script-close-hedge is too close to its source',
    ])
  })

  test('a flag stored on a retired example slot blocks nothing', () => {
    const draft = {
      ...draftOf(FIRST_CHANNEL_BIBLE),
      tooClose: { 'examples.graphics-worked-beat': { source: 'v1', run: 'a b c' } },
    }
    expect(bibleSaveBlockers(draft)).toEqual([])
  })
})

describe('liveFlags', () => {
  const flag = { source: 'v1', run: 'a b c' }

  test('drops a retired example path and keeps registered and other paths', () => {
    const flags = {
      'examples.graphics-worked-beat': flag,
      'examples.graphics-worked-chart': flag,
      'examples.script-close-hedge': flag,
      'hooks.0': flag,
      'openings.1': flag,
      'titles.2': flag,
    }
    expect(Object.keys(liveFlags(flags)).sort()).toEqual([
      'examples.script-close-hedge',
      'hooks.0',
      'openings.1',
      'titles.2',
    ])
  })
})

describe('sectionIsEmpty', () => {
  test('the empty bible is empty everywhere, the first bible is not', () => {
    for (const s of BIBLE_SECTION_ORDER) expect(sectionIsEmpty(EMPTY_BIBLE, s)).toBe(true)
    expect(sectionIsEmpty(FIRST_CHANNEL_BIBLE, 'voice')).toBe(false)
    expect(sectionIsEmpty(FIRST_CHANNEL_BIBLE, 'hooks')).toBe(true)
  })

  it('counts an identity section holding only the default profile as empty', () => {
    expect(sectionIsEmpty(EMPTY_BIBLE, 'identity')).toBe(true)
    expect(sectionIsEmpty({ ...EMPTY_BIBLE, researchProfile: 'science' }, 'identity')).toBe(false)
  })

  test('a null style picture leaves the look section as empty as it was', () => {
    expect(EMPTY_BIBLE.stylePicture).toBeNull()
    expect(sectionIsEmpty(EMPTY_BIBLE, 'look')).toBe(true)
  })

  test('identity is not empty when only case categories are set', () => {
    const bible = { ...EMPTY_BIBLE, caseCategories: [{ key: 'a', label: 'A', keywords: [] }] }
    expect(sectionIsEmpty(bible, 'identity')).toBe(false)
  })
})

describe('formats section', () => {
  test('empty while the one format is the default, not once it has a keyword', () => {
    expect(sectionIsEmpty(EMPTY_BIBLE, 'formats')).toBe(true)
    const [only] = EMPTY_BIBLE.formats
    const bible = { ...EMPTY_BIBLE, formats: [{ ...only!, keywords: ['sleep'] }] }
    expect(sectionIsEmpty(bible, 'formats')).toBe(false)
  })
})

describe('section order and labels', () => {
  test('the order holds every section once', () => {
    expect(new Set(BIBLE_SECTION_ORDER).size).toBe(BIBLE_SECTION_ORDER.length)
    expect(BIBLE_SECTION_ORDER).toHaveLength(Object.keys(BIBLE_SECTIONS).length)
    expect(BIBLE_SECTION_ORDER[1]).toBe('formats')
    expect(BIBLE_SECTION_LABELS.formats).toBe('Formats')
  })
  test('every section is ordered and labelled', () => {
    expect([...BIBLE_SECTION_ORDER].sort()).toEqual(Object.keys(BIBLE_SECTIONS).sort())
    expect(BIBLE_SECTION_LABELS.hooks).toBe('Hooks, openings and titles')
  })
})

describe('ChannelBibleReadSchema', () => {
  test('a stored version with a key the schema dropped still reads', () => {
    expect(
      ChannelBibleReadSchema.parse({ ...FIRST_CHANNEL_BIBLE, musicMood: 'x' }),
    ).not.toHaveProperty('musicMood')
    expect(ChannelBibleSchema.safeParse({ ...FIRST_CHANNEL_BIBLE, musicMood: 'x' }).success).toBe(
      false,
    )
  })
})

describe('bibleDraftUnits', () => {
  test('examples expand into one unit per craft file, in registry order', () => {
    const units = bibleDraftUnits(['examples'])
    expect(units.map(unitKey)).toEqual(
      [...new Set(EXAMPLE_SLOTS.map((s) => s.source))].map((s) => `examples:${s}`),
    )
  })

  test('units follow the section order and a slot unit keys by id', () => {
    const keys = bibleDraftUnits().map(unitKey)
    expect(keys[0]).toBe('identity')
    expect(keys.at(-1)).toBe('publishing')
    expect(unitKey({ section: 'examples', slotId: 'script-close-hedge' })).toBe(
      'slot:script-close-hedge',
    )
  })
})

describe('jobIsRunning', () => {
  test('a job running for over thirty minutes is not running', () => {
    const startedAt = new Date(Date.now() - 31 * 60_000).toISOString()
    expect(
      jobIsRunning({ kind: 'draft', state: 'running', current: null, error: null, startedAt }),
    ).toBe(false)
  })

  test('a heartbeat keeps a job started forty minutes ago running', () => {
    const startedAt = new Date(Date.now() - 40 * 60_000).toISOString()
    const heartbeatAt = new Date(Date.now() - 60_000).toISOString()
    expect(
      jobIsRunning({
        kind: 'draft',
        state: 'running',
        current: null,
        error: null,
        startedAt,
        heartbeatAt,
      }),
    ).toBe(true)
  })

  test('a job with no heartbeat for thirty-one minutes is stale, whatever its start', () => {
    const startedAt = new Date(Date.now() - 40 * 60_000).toISOString()
    const heartbeatAt = new Date(Date.now() - 31 * 60_000).toISOString()
    expect(
      jobIsRunning({
        kind: 'draft',
        state: 'running',
        current: null,
        error: null,
        startedAt,
        heartbeatAt,
      }),
    ).toBe(false)
  })

  test('a job row written before heartbeats and units still parses', () => {
    const old = {
      kind: 'draft',
      state: 'running',
      current: null,
      error: null,
      startedAt: new Date().toISOString(),
    }
    expect(BibleDraftJobSchema.parse(old)).toEqual(old)
    const withUnits = { ...old, units: [{ section: 'voice' }], steer: 'shorter' }
    expect(BibleDraftJobSchema.parse(withUnits)).toEqual(withUnits)
  })

  test('a recent running job is running, a done one is not', () => {
    const startedAt = new Date(Date.now() - 60_000).toISOString()
    const job = { kind: 'draft', current: null, error: null, startedAt } as const
    expect(jobIsRunning({ ...job, state: 'running' })).toBe(true)
    expect(jobIsRunning({ ...job, state: 'done' })).toBe(false)
  })
})

describe('sectionProgress', () => {
  test('says how much of a section is filled', () => {
    expect(sectionProgress({ ...FIRST_CHANNEL_BIBLE, examples: {} }, 'examples')).toBe(
      '0 of 44 examples written',
    )
    expect(
      sectionProgress(
        { ...FIRST_CHANNEL_BIBLE, hooks: [], openings: [], shortHooks: [], titles: [] },
        'hooks',
      ),
    ).toBe('0 hooks, 0 openings, 0 Short hooks, 0 titles')
    expect(sectionProgress({ ...FIRST_CHANNEL_BIBLE, channelTags: [] }, 'search')).toBe(
      '2 of 4 filled',
    )
    expect(
      sectionProgress(
        {
          ...FIRST_CHANNEL_BIBLE,
          examples: { ...FIRST_CHANNEL_BIBLE.examples, 'graphics-worked-beat': 'x' },
        },
        'examples',
      ),
    ).toBe('44 of 44 examples written')
  })

  test('counts the style picture on a painted channel only', () => {
    const total = (medium: 'photograph' | 'painting') =>
      Number(
        /of (\d+) filled/.exec(sectionProgress({ ...FIRST_CHANNEL_BIBLE, medium }, 'look'))![1],
      )
    // A painted channel adds the medium itself (counted once chosen away from the default)
    // and the style picture; a photograph channel counts neither.
    expect(total('painting')).toBe(total('photograph') + 2)
  })

  test('leaves the default research profile out of the Identity count, and counts science', () => {
    expect(
      sectionProgress({ ...FIRST_CHANNEL_BIBLE, researchProfile: 'investigation' }, 'identity'),
    ).toBe('6 of 6 filled')
    expect(
      sectionProgress({ ...FIRST_CHANNEL_BIBLE, researchProfile: 'science' }, 'identity'),
    ).toBe('7 of 7 filled')
  })

  test('counts formats, and agrees with the empty chip about an untouched default', () => {
    expect(sectionIsEmpty({ ...FIRST_CHANNEL_BIBLE, formats: [defaultFormat()] }, 'formats')).toBe(
      true,
    )
    expect(sectionProgress({ ...FIRST_CHANNEL_BIBLE, formats: [defaultFormat()] }, 'formats')).toBe(
      '0 formats',
    )
    const tuned = { ...defaultFormat(), keywords: ['ancient history'] }
    expect(sectionProgress({ ...FIRST_CHANNEL_BIBLE, formats: [tuned] }, 'formats')).toBe(
      '1 format',
    )
    const second = { ...tuned, key: 'sleep', primary: false }
    expect(sectionProgress({ ...FIRST_CHANNEL_BIBLE, formats: [tuned, second] }, 'formats')).toBe(
      '2 formats',
    )
  })
})
