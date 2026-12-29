import {
  EXAMPLE_SLOT_IDS,
  FIRST_CHANNEL_IN_USE,
  MIN_SHOT_SECONDS,
  minShotSeconds,
  ShotListOutputSchema,
} from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { registerBullet } from './direction-craft-text'
import { PSYCHOLOGY_TEST_BIBLE } from './lift/psychology-bible'
import {
  buildShotListRequest,
  buildShotRepairRequest,
  mockShotList,
  openingParagraphIndexes,
  shotListAnswerTokens,
  parseShotList,
  parseShotRepair,
  parseShotRepairAnswers,
  peopleRules,
  referencesPrefix,
  GRAPHIC_INTENT_RULES,
  GROUP_FRAMING_RULE,
  SET_RULES,
  GRAPHIC_NOT_A_CHART,
  SHOT_LIST_FLOOR_TOKENS,
} from './shotlist'
import { MIN_SHOT_RULE } from './stretch'
import { minShotRule } from './min-shot-rule'
import type { ShotParagraph } from './shotlist'
import type { DirectorsBook } from '@boom-busters/schemas'
import { mockDirectorsBook } from './direction'
import type { ScriptClaim } from './script'
import { MAX_OUTPUT_TOKENS, outputBudget, SHOT_LIST_THINKING_TOKENS } from '../llm/types'

const CLAIMS: ScriptClaim[] = [
  {
    id: '01HQ00000000000000000000AA',
    text: 'Wirecard shares fell from €104.50 on 17 June 2020 to €1.28 on 26 June 2020.',
    sourceUrl: 'https://example.com/price',
    confidence: 'sourced',
    legal: 'ruled',
  },
  {
    id: '01HQ00000000000000000000AB',
    text: 'EY refused to sign off the 2019 accounts on 18 June 2020.',
    sourceUrl: 'https://example.com/ey',
    confidence: 'sourced',
    legal: 'ruled',
  },
]

const PARAGRAPHS: ShotParagraph[] = [
  { index: 0, text: 'By June, the auditors could not find the money.', seconds: 11.4 },
  { index: 1, text: 'The trail led from Munich to Manila.', seconds: 8.2 },
]

const STILL_BRIEF = {
  type: 'still' as const,
  coversText: 'By June, the auditors could not find the money.',
  description: 'An empty audit room.',
  shotSize: 'wide' as const,
  motion: { kind: 'static' as const },
  transition: 'cut' as const,
  prompt: 'An empty audit room at dusk, one lamp on.',
}

function baseRequest() {
  return {
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
  }
}

describe('buildShotListRequest', () => {
  const request = buildShotListRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
  })

  it('routes to the shotlist task', () => {
    expect(request.task).toBe('shotlist')
  })

  it('makes the claim list the cacheable prefix, like every script prompt', () => {
    expect(request.cacheablePrefixMessages).toBe(1)
    expect(request.messages[0]?.content).toContain('EY refused to sign off')
  })

  it('shows the model each paragraph with its measured narration length', () => {
    expect(request.messages[1]?.content).toContain('[paragraph 0 — 11s of narration]')
    expect(request.messages[1]?.content).toContain('The trail led from Munich to Manila.')
  })

  it('plans archival as upload-only real footage — nothing is fetched (decision 214)', () => {
    expect(request.system).toContain('sources and uploads by hand')
    expect(request.system).toContain('Nothing is fetched for these slots')
    expect(request.system).toMatch(/"still" is an AI-GENERATED image/)
  })

  it('forbids hero slots while the flag is off', () => {
    expect(request.system).toContain('Never emit type "hero"')
  })
})

describe('the headline shot (decision 257)', () => {
  const request = buildShotListRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
  })

  it('offers the shape, which carries a claim number and nothing else', () => {
    expect(request.system).toContain('"type": "headline"')
    expect(request.system).toContain('"sourceRef": claim number')
  })

  it('tells the model it writes no part of the card, and plans at most one', () => {
    expect(request.system).toContain('not the outlet')
    expect(request.system).toContain('AT MOST ONE headline shot per chapter')
    expect(request.system).toContain('marked NEWS ARTICLE')
  })

  it('parses a headline slot and drops one with no claim number', () => {
    const good = parseShotList(
      JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 7,
            brief: {
              type: 'headline',
              coversText: 'By June, the auditors could not find the money.',
              description: 'The morning the story broke.',
              motion: { kind: 'static' },
              transition: 'cut',
              sourceRef: 2,
            },
          },
        ],
      }),
    )
    expect(good.slots).toHaveLength(1)
    expect(good.malformed).toHaveLength(0)

    // A slot with no claim number is dropped and named, and the rest of the
    // chapter's plan survives it: the whole chapter is never worth one slot.
    const mixed = parseShotList(
      JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 7,
            brief: {
              type: 'headline',
              coversText: 'By June, the auditors could not find the money.',
              description: 'The morning the story broke.',
              motion: { kind: 'static' },
              transition: 'cut',
            },
          },
          {
            paragraphIndex: 1,
            seconds: 6,
            brief: {
              type: 'stock',
              coversText: 'The trail led from Munich to Manila.',
              description: 'Empty office at dusk.',
              motion: { kind: 'static' },
              transition: 'cut',
              query: 'empty office dusk',
              rejectionCriteria: [],
            },
          },
        ],
      }),
    )
    expect(mixed.slots).toHaveLength(1)
    expect(mixed.malformed).toHaveLength(1)
    expect(mixed.malformed[0]?.reason).toContain('sourceRef')
  })
})

describe('the social shot (decision 284)', () => {
  const request = buildShotListRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
  })

  it('offers the shape, which carries a claim number and nothing else', () => {
    expect(request.system).toContain('"type": "social"')
    expect(request.system).toContain('"sourceRef": claim number')
  })

  it('states the three rules verbatim', () => {
    expect(request.system).toContain(
      'Use a social shot where the narration quotes or refers to a post on X that a claim cites.',
    )
    expect(request.system).toContain(
      'Cite the claim NUMBER marked X POST in the list above; any other claim has no post behind it.',
    )
    expect(request.system).toContain(
      "Never write the post's words, the account's name, its handle or the date: the app reads them from the post.",
    )
  })

  it('parses a social slot and drops one with no claim number', () => {
    const good = parseShotList(
      JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 7,
            brief: {
              type: 'social',
              coversText: 'By June, the auditors could not find the money.',
              description: 'The post the narration quotes.',
              motion: { kind: 'static' },
              transition: 'cut',
              sourceRef: 2,
            },
          },
        ],
      }),
    )
    expect(good.slots).toHaveLength(1)
    expect(good.malformed).toHaveLength(0)

    // A slot with no claim number is dropped and named, and the rest of the
    // chapter's plan survives it: the whole chapter is never worth one slot.
    const mixed = parseShotList(
      JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 7,
            brief: {
              type: 'social',
              coversText: 'By June, the auditors could not find the money.',
              description: 'The post the narration quotes.',
              motion: { kind: 'static' },
              transition: 'cut',
            },
          },
          {
            paragraphIndex: 1,
            seconds: 6,
            brief: {
              type: 'stock',
              coversText: 'The trail led from Munich to Manila.',
              description: 'Empty office at dusk.',
              motion: { kind: 'static' },
              transition: 'cut',
              query: 'empty office dusk',
              rejectionCriteria: [],
            },
          },
        ],
      }),
    )
    expect(mixed.slots).toHaveLength(1)
    expect(mixed.malformed).toHaveLength(1)
    expect(mixed.malformed[0]?.reason).toContain('sourceRef')
  })
})

describe('the graphic shot (decision 268, Plan B)', () => {
  it('describes the graphic shape, its rules, and lists the marks the library holds', () => {
    const request = buildShotListRequest({
      ...baseRequest(),
      logos: ['Stability AI', 'Wirecard AG'],
    })
    const system = request.system
    expect(system).toContain('"type": "graphic"')
    expect(system).toMatch(/never a chart with fewer points/i)
    const prefix = request.messages[0]!.content
    expect(prefix).toContain('Logos (marks the producer holds; a graphic may show them):')
    expect(prefix).toContain('- Stability AI')
  })

  it('asks for a graphic intent and carries no graphic vocabulary (decision 289)', () => {
    const request = buildShotListRequest(baseRequest())
    expect(request.system).toContain('"intent"')
    expect(request.system).toContain('"intentRefs"')
    expect(request.system).toContain(GRAPHIC_INTENT_RULES)
    // The caps the schema enforces, said where the model reads (final review M1).
    expect(GRAPHIC_INTENT_RULES).toMatch(/"intentRefs" lists at most 6 claim numbers/)
    expect(GRAPHIC_INTENT_RULES).toMatch(/"intent" is at most 300 characters/)
    expect(GRAPHIC_INTENT_RULES).not.toMatch(/list every claim/)
    expect(request.system).not.toContain('"kind": "figure"')
    expect(request.system).not.toContain('12 by 12 grid')
    expect(request.system).not.toMatch(/six elements at most/i)
  })

  it('plans a graphic for any beat it can illustrate, with no number or claim needed (decision 540)', () => {
    const rules = GRAPHIC_INTENT_RULES.replace(/\s+/g, ' ')
    expect(rules).toContain(
      'a flow or cycle of steps, a list, a contrast of two ideas, a simple diagram that illustrates what the narration describes',
    )
    expect(rules).toContain('A graphic needs no number and no claim.')
    expect(rules).toContain('empty when the beat rests on none')
    expect(rules).not.toContain('the claims its figures or names come from')
  })

  it('scopes a graphic to what a motion designer could illustrate (decisions 295 and 540)', () => {
    const rules = GRAPHIC_INTENT_RULES.replace(/\s+/g, ' ')
    expect(rules).toContain(
      'a figure, a comparison, a timeline of dated moments, a diagram of who did what to whom,',
    )
    expect(rules).toContain("or the narration's own words set as kinetic type.")
    expect(rules).toContain('a designer writes it afterwards')
    expect(rules).not.toContain('one or two cited figures')
  })

  it('draws the line between a graphic and a chart in the shot list alone (decision 470)', () => {
    // The shared rules also go to a retype to graphic, where the line read as
    // a reason to refuse the producer's choice.
    expect(GRAPHIC_INTENT_RULES).not.toMatch(/fewer points/)
    expect(GRAPHIC_NOT_A_CHART.replace(/\s+/g, ' ')).toContain(
      'never a chart with fewer points: a value moving through time is a "chart"',
    )
    expect(buildShotListRequest(baseRequest()).system).toContain(GRAPHIC_NOT_A_CHART)
  })

  it('says nothing about logos when the library is empty', () => {
    const request = buildShotListRequest(baseRequest())
    expect(request.messages[0]?.content).not.toContain('Logos')
  })
})

describe('parseShotList', () => {
  it('parses a fenced completion', () => {
    const output = parseShotList(
      'Here is the plan:\n```json\n' +
        JSON.stringify({
          slots: [
            {
              paragraphIndex: 0,
              seconds: 8,
              brief: {
                type: 'stock',
                coversText: 'By June, the auditors could not find the money.',
                description: 'Deserted office at dusk.',
                motion: { kind: 'static' },
                transition: 'cut',
                query: 'empty office dusk',
                rejectionCriteria: [],
              },
            },
          ],
        }) +
        '\n```',
    )
    expect(output.slots).toHaveLength(1)
  })

  it('refuses a chart slot with no claim refs', () => {
    expect(() =>
      parseShotList(
        JSON.stringify({
          slots: [
            {
              paragraphIndex: 0,
              seconds: 8,
              brief: {
                type: 'chart',
                coversText: 'x',
                description: 'x',
                motion: { kind: 'static' },
                transition: 'cut',
                chartKind: 'line',
                series: [
                  {
                    label: 'p',
                    unit: 'EUR',
                    points: [
                      { x: 'a', y: 1 },
                      { x: 'b', y: 2 },
                    ],
                  },
                ],
                dataRefs: [],
                takeaway: 'x',
                reveal: 'none',
              },
            },
          ],
        }),
      ),
    ).toThrow(/cite the claims/)
  })

  /**
   * The Carillion failure, pinned. Live Haiku plans one-point chart series and
   * array era ranges as habits, so a strict whole-list parse burned five paid
   * retries on the same chapter and then killed the run. A malformed slot is
   * dropped and reported; only a list with nothing usable in it throws.
   */
  it('drops a malformed slot and keeps the rest, reporting why', () => {
    const good = {
      paragraphIndex: 0,
      seconds: 8,
      brief: {
        type: 'stock',
        coversText: 'By June, the auditors could not find the money.',
        description: 'Deserted office at dusk.',
        motion: { kind: 'static' },
        transition: 'cut',
        query: 'empty office dusk',
        rejectionCriteria: [],
      },
    }
    const onePointChart = {
      paragraphIndex: 1,
      seconds: 8,
      brief: {
        type: 'chart',
        coversText: 'x',
        description: 'x',
        motion: { kind: 'static' },
        transition: 'cut',
        chartKind: 'line',
        series: [{ label: 'p', unit: 'GBP', points: [{ x: '2018', y: 845 }] }],
        dataRefs: [1],
        takeaway: 'x',
        reveal: 'none',
      },
    }

    const output = parseShotList(JSON.stringify({ slots: [good, onePointChart] }))
    expect(output.slots).toHaveLength(1)
    expect(output.slots[0]?.brief.type).toBe('stock')
    expect(output.malformed).toHaveLength(1)
    expect(output.malformed[0]).toMatchObject({
      index: 1,
      reason: expect.stringContaining('at least two points'),
    })
  })

  it('accepts an archival era range written as an array', () => {
    const output = parseShotList(
      JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 6,
            brief: {
              type: 'archival',
              coversText: 'Founded in 1919 as a Wolverhampton builder.',
              description: 'The original headquarters.',
              motion: { kind: 'static' },
              transition: 'cut',
              query: 'Carillion headquarters',
              mustShow: 'the Wolverhampton building',
              eraRange: ['1919', '2008'],
            },
          },
        ],
      }),
    )
    expect(output.malformed).toHaveLength(0)
    const brief = output.slots[0]?.brief
    if (brief?.type === 'archival') expect(brief.eraRange).toBe('1919–2008')
  })
})

/** `n` sentences of five words each, so a run of them is easy to time. */
const lines = (name: string, n: number): string =>
  Array.from({ length: n }, (_, at) => `${name} line ${at + 1} stands here.`).join(' ')
const words = (text: string): number => text.split(/\s+/).filter(Boolean).length

// Eight sentences over 16 s: 2 s a sentence, room for a stock slot and the
// extras, each at or over its type's minimum.
const LONG_PARAGRAPHS: ShotParagraph[] = [
  { index: 0, text: lines('Alpha', 8), seconds: 16 },
  { index: 1, text: lines('Beta', 8), seconds: 16 },
  { index: 2, text: lines('Gamma', 8), seconds: 16 },
]

describe('the chapter planning rules about minimums and sentences', () => {
  it('puts the minimums and the one-slot-per-sentence rule in the planning rules', () => {
    const { system } = buildShotListRequest(baseRequest())
    expect(system).toContain(MIN_SHOT_RULE)
    expect(system).toContain('exactly one slot')
  })

  it('carries the minimums times the format shot hold', () => {
    const at2 = buildShotListRequest({ ...baseRequest(), shotHold: 2 }).system
    expect(at2).toContain(minShotRule(2))
    expect(at2).not.toContain(MIN_SHOT_RULE)
    expect(buildShotListRequest({ ...baseRequest(), shotHold: 1 }).system).toBe(
      buildShotListRequest(baseRequest()).system,
    )
  })
})

describe('the slot ceiling follows the shot hold', () => {
  const ceilingAt = (shotHold: number): number => {
    const { system } = buildShotListRequest({ ...baseRequest(), shotHold })
    return Number(/A slot runs 4-(\d+) seconds/.exec(system)?.[1])
  }

  it('is never under a type minimum, for every hold from 1 to 4', () => {
    for (let hold = 1; hold <= 4; hold += 0.5) {
      for (const type of Object.keys(MIN_SHOT_SECONDS) as (keyof typeof MIN_SHOT_SECONDS)[]) {
        expect(ceilingAt(hold), `${type} at hold ${hold}`).toBeGreaterThanOrEqual(
          minShotSeconds(type, hold),
        )
      }
    }
  })

  it('stays 15 at hold 1, and the prompt is unchanged', () => {
    expect(ceilingAt(1)).toBe(15)
    expect(buildShotListRequest({ ...baseRequest(), shotHold: 1 }).system).toBe(
      buildShotListRequest(baseRequest()).system,
    )
  })
})

describe('mockShotList at a shot hold', () => {
  it('plans no slot under its type minimum times the hold', () => {
    const { slots } = mockShotList({ paragraphs: LONG_PARAGRAPHS, claimCount: 2, shotHold: 2 })
    for (const slot of slots) {
      const paragraph = LONG_PARAGRAPHS[slot.paragraphIndex] as ShotParagraph
      const estimate = (words(slot.brief.coversText) / words(paragraph.text)) * paragraph.seconds
      expect(estimate).toBeGreaterThanOrEqual(minShotSeconds(slot.brief.type, 2))
    }
  })
})

describe('mockShotList quotes', () => {
  it('gives each mock slot its own sentence', () => {
    const { slots } = mockShotList({
      paragraphs: LONG_PARAGRAPHS,
      claimCount: 2,
      newsClaimRefs: [1],
      socialClaimRefs: [2],
      claimTexts: ['Revenue fell 40%', 'x'],
    })
    const quotes = slots.map((slot) => slot.brief.coversText)
    expect(new Set(quotes).size).toBe(quotes.length)
    expect(slots.map((slot) => slot.brief.type)).toEqual(
      expect.arrayContaining(['chart', 'map', 'headline', 'social', 'graphic']),
    )
    expect(() => ShotListOutputSchema.parse({ slots })).not.toThrow()
  })

  it("splits a paragraph's seconds between the slots on it", () => {
    const { slots } = mockShotList({ paragraphs: LONG_PARAGRAPHS, claimCount: 2 })
    const onSecond = slots.filter((slot) => slot.paragraphIndex === 1)
    expect(onSecond.length).toBeGreaterThan(1)
    expect(onSecond.reduce((sum, slot) => sum + slot.seconds, 0)).toBeCloseTo(16, 5)
  })

  it('moves an extra to the next paragraph that can hold it', () => {
    const paragraphs: ShotParagraph[] = [
      { index: 0, text: lines('Short', 1), seconds: 2 },
      { index: 1, text: lines('Beta', 8), seconds: 16 },
    ]
    const { slots } = mockShotList({ paragraphs, claimCount: 2 })
    const chart = slots.find((slot) => slot.brief.type === 'chart')
    expect(chart?.paragraphIndex).toBe(1)
    expect(chart?.brief.coversText).toBe('Beta line 3 stands here. Beta line 4 stands here.')
  })

  it('plans no slot under its type minimum on a short paragraph', () => {
    const paragraphs: ShotParagraph[] = [
      { index: 0, text: lines('Quick', 3), seconds: 3 },
      { index: 1, text: lines('Brief', 3), seconds: 3 },
    ]
    const { slots } = mockShotList({
      paragraphs,
      claimCount: 2,
      newsClaimRefs: [1],
      socialClaimRefs: [2],
      claimTexts: ['Revenue fell 40%', 'x'],
    })
    for (const slot of slots) {
      const paragraph = paragraphs[slot.paragraphIndex] as ShotParagraph
      const estimate = (words(slot.brief.coversText) / words(paragraph.text)) * paragraph.seconds
      expect(estimate).toBeGreaterThanOrEqual(MIN_SHOT_SECONDS[slot.brief.type])
      expect(slot.seconds).toBeGreaterThanOrEqual(MIN_SHOT_SECONDS[slot.brief.type])
    }
    // Each paragraph is only long enough for its stock slot, which keeps all of it.
    expect(slots.map((slot) => slot.brief.type)).toEqual(['stock', 'stock'])
    expect(slots[0]?.brief.coversText).toBe(paragraphs[0]?.text)
  })

  it('keeps the extras on paragraphs long enough for them', () => {
    const { slots } = mockShotList({
      paragraphs: LONG_PARAGRAPHS,
      claimCount: 2,
      newsClaimRefs: [1],
      claimTexts: ['Revenue fell 40%', 'x'],
    })
    const types = slots.map((slot) => slot.brief.type)
    expect(types).toEqual(expect.arrayContaining(['chart', 'map', 'graphic', 'headline']))
    for (const slot of slots) {
      const paragraph = LONG_PARAGRAPHS[slot.paragraphIndex] as ShotParagraph
      const estimate = (words(slot.brief.coversText) / words(paragraph.text)) * paragraph.seconds
      expect(estimate).toBeGreaterThanOrEqual(MIN_SHOT_SECONDS[slot.brief.type])
    }
    // The slots on a paragraph quote all of it, once, in order.
    const first = slots.filter((slot) => slot.paragraphIndex === 0)
    expect(first.map((slot) => slot.brief.coversText).join(' ')).toBe(LONG_PARAGRAPHS[0]?.text)
  })
})

const THREE_SENTENCE_PARAGRAPHS = LONG_PARAGRAPHS.slice(0, 2)

describe('mockShotList', () => {
  it('emits a valid plan with a chart and a map, so the board UI is exercised', () => {
    const output = mockShotList({ paragraphs: THREE_SENTENCE_PARAGRAPHS, claimCount: 2 })
    expect(() => ShotListOutputSchema.parse(output)).not.toThrow()

    const types = output.slots.map((slot) => slot.brief.type)
    expect(types.filter((type) => type === 'stock')).toHaveLength(2)
    expect(types).toContain('chart')
    expect(types).toContain('map')
  })

  it('emits no chart when there are no claims to cite', () => {
    const output = mockShotList({ paragraphs: THREE_SENTENCE_PARAGRAPHS, claimCount: 0 })
    expect(output.slots.every((slot) => slot.brief.type !== 'chart')).toBe(true)
  })

  it('emits a headline card only when a news claim can back one', () => {
    const without = mockShotList({ paragraphs: THREE_SENTENCE_PARAGRAPHS, claimCount: 2 })
    expect(without.slots.every((slot) => slot.brief.type !== 'headline')).toBe(true)

    const output = mockShotList({
      paragraphs: THREE_SENTENCE_PARAGRAPHS,
      claimCount: 2,
      newsClaimRefs: [2],
    })
    expect(() => ShotListOutputSchema.parse(output)).not.toThrow()
    const card = output.slots.find((slot) => slot.brief.type === 'headline')
    expect(card?.brief.type === 'headline' && card.brief.sourceRef).toBe(2)
  })

  it('emits a social card, on the third paragraph, only when socialClaimRefs is given (decision 284)', () => {
    const paragraphsWithThird = LONG_PARAGRAPHS

    const without = mockShotList({ paragraphs: paragraphsWithThird, claimCount: 2 })
    expect(without.slots.every((slot) => slot.brief.type !== 'social')).toBe(true)

    const output = mockShotList({
      paragraphs: paragraphsWithThird,
      claimCount: 2,
      socialClaimRefs: [2],
    })
    expect(() => ShotListOutputSchema.parse(output)).not.toThrow()
    const card = output.slots.find((slot) => slot.brief.type === 'social')
    expect(card?.paragraphIndex).toBe(2)
    expect(card?.brief.type === 'social' && card.brief.sourceRef).toBe(2)

    // No third paragraph means no social card: there is nowhere to put it.
    const noThird = mockShotList({
      paragraphs: THREE_SENTENCE_PARAGRAPHS,
      claimCount: 2,
      socialClaimRefs: [2],
    })
    expect(noThird.slots.every((slot) => slot.brief.type !== 'social')).toBe(true)
  })

  it('plans a mock graphic as an intent citing claim 1 (decision 289)', () => {
    const out = mockShotList({
      paragraphs: THREE_SENTENCE_PARAGRAPHS,
      claimCount: 2,
      claimTexts: ['The company raised $4 billion.', 'x'],
      logoTitles: ['Wirecard AG'],
    })
    const graphic = out.slots.find((slot) => slot.brief.type === 'graphic')
    expect(graphic?.brief).toMatchObject({
      intent: '[mock] The figure, large, with the mark beside it.',
      intentRefs: [1],
    })
    expect(graphic?.brief).not.toHaveProperty('scene')
    expect(() => ShotListOutputSchema.parse(out)).not.toThrow()
  })

  it('plans a graphic only when the first claim carries a digit to cite', () => {
    const withDigits = mockShotList({
      paragraphs: THREE_SENTENCE_PARAGRAPHS,
      claimCount: 1,
      claimTexts: ['The company raised $4 billion.'],
    })
    expect(withDigits.slots.some((slot) => slot.brief.type === 'graphic')).toBe(true)

    // No digit anywhere in the cited claim: a figure would cite nothing, so
    // `resolvePlannedBrief` would reject it and drop it without a trace. The
    // mock must not invent a digit to dodge that, so it plans no graphic at
    // all, and the rest of the plan (both stock slots, the chart, the map)
    // is exactly as it would otherwise be.
    const withoutDigits = mockShotList({
      paragraphs: THREE_SENTENCE_PARAGRAPHS,
      claimCount: 1,
      claimTexts: ['The auditors resigned without warning.'],
    })
    expect(withoutDigits.slots.some((slot) => slot.brief.type === 'graphic')).toBe(false)
    expect(withoutDigits.slots.map((slot) => slot.brief.type)).toEqual([
      'stock',
      'stock',
      'chart',
      'map',
    ])
  })
})

describe('buildShotListRequest with direction (decision 252)', () => {
  const direction = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 })
  const request = buildShotListRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    chapterNumber: 2,
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
    direction,
  })

  it('embeds the bible in the system prompt', () => {
    expect(request.system).toContain('# Direction craft')
  })

  it('puts the rendered book in the cacheable prefix beside the claims', () => {
    expect(request.cacheablePrefixMessages).toBe(1)
    expect(request.messages[0]?.content).toContain('Motifs: [mock] reflections in dark glass')
    expect(request.messages[0]?.content).toContain('Claims:')
  })

  it('tells the model which chapter entry is this one', () => {
    expect(request.messages[1]?.content).toContain('This is chapter 2 of the book')
  })

  it('keeps the guardrail out of the image prompt; code owns the reference photo (decision 287)', () => {
    expect(request.system).not.toContain('quote their guardrail line in the prompt')
    expect(request.system).toContain('never pasted into the image')
    expect(request.system).toContain('the code tells the model which photograph is theirs.')
    expect(request.system).toContain('it decides what you plan, not what the image model reads')
  })

  /**
   * The bug this replaced: the rule told the model to write the identity
   * string for anyone shown, so a photographed person's prompt read "Emad
   * Mostaque, founder and former CEO of Stability AI, the person in the
   * reference photo. Emad Mostaque, founder and former CEO of Stability AI,
   * male in his 40s, short dark hair, closely cropped beard..." The model had
   * followed the instruction exactly; the instruction was wrong.
   */
  describe('a photographed person carries no written description', () => {
    const withPhotos = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Stability AI',
      chapterTitle: 'The Missing Billions',
      chapterNumber: 2,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction,
      photographed: ['Emad Mostaque'],
    })

    it('lists the photographed people in the cacheable prefix', () => {
      const prefix = withPhotos.messages[0]?.content ?? ''
      expect(prefix).toContain('Photographed')
      expect(prefix).toContain('- Emad Mostaque')
      // The book's Identity line is planning context, never prompt text.
      expect(prefix).toContain('must never')
    })

    it('forbids age, build and hair for them, and still allows clothing and posture', () => {
      expect(withPhotos.system).toContain('write NO physical description')
      expect(withPhotos.system).toContain('no age, build, height, hair, beard, glasses, skin or')
      expect(withPhotos.system).toContain('Clothing, posture, place, light')
    })

    it('keeps the identity string for a named person who has no photograph', () => {
      expect(withPhotos.system).toContain('A named person NOT in that list')
      expect(withPhotos.system).toContain('it already begins with their full name and role')
    })

    // Decision 287: how an unnamed extra is written is the bible's alone now.
    it('still describes an unnamed extra, from the bible', () => {
      expect(withPhotos.system).toContain('Anyone unnamed')
      expect(withPhotos.system).toContain('role, age range, build and clothing')
    })

    // Decision 273: extras had their faces turned away or shadowed, which the
    // owner read as blurred. Investors and employees get ordinary faces.
    it('gives extras a visible, realistic face that resembles no real person', () => {
      expect(withPhotos.system).toContain('visible and in focus.')
      expect(withPhotos.system).toContain('Their faces resemble no real or public person')
      expect(withPhotos.system).toContain(
        'A face is never blurred, smeared, hidden or turned away as a device.',
      )
      expect(withPhotos.system).not.toContain('face turned away or in shadow')
    })

    // Decision 273: a likeness pasted onto a plate rose through the table.
    // Decision 287: how they are staged is the bible's alone, not the planner's.
    it('stages a photographed person physically in the scene, from the bible', () => {
      expect(withPhotos.system).toContain(
        'A person is photographed in the room, never pasted onto it',
      )
      expect(withPhotos.system).toContain('at true scale')
    })

    it('says nothing about photographs when the cast has none', () => {
      // `request` is built without `photographed`.
      expect(request.messages[0]?.content).not.toContain('Photographed')
    })
  })

  it('asks for shotSize on every slot and depicts on likenesses, and bans the pan', () => {
    expect(request.system).toContain('"shotSize"')
    expect(request.system).toContain('"depicts"')
    expect(request.system).toContain('Never "pan"')
  })

  it('asks each still for its own lens and camera height (decision 275)', () => {
    expect(request.system).toContain('the light of the moment, then lens and camera')
  })

  it('asks for the scene alone, and no pasted lines (decision 287)', () => {
    expect(request.system).toContain('"prompt" is the scene alone')
    expect(request.system).not.toContain('verbatim: "')
    // The bible names the house photograph line as code's; what must be gone is
    // any instruction to paste it, or the anchors themselves.
    expect(request.system).not.toMatch(/film grain|line verbatim|anchors verbatim/)
  })

  it('asks for the name alone in depicts: the role stays in the prompt', () => {
    // The 2026-09-19 plan wrote "Emad Mostaque, founder and former CEO of
    // Stability AI" into the list, and the exact-name join sent every such
    // still to the plain route without its photographs.
    expect(request.system).toContain('by name alone')
    expect(request.system).toContain('never "Jane Doe, chief executive"')
  })

  it('sizes the answer budget to the chapter: a long chapter gets room, a short one the floor', () => {
    // Two paragraphs, twenty seconds: the floor. The first live run under the
    // book cut off mid-JSON at the old flat 8,000 because every brief now
    // carries a shot size, physical facts, palette, anchors and a guardrail.
    // Decision 507: 16,000 to think, for Opus through the bridge.
    expect(request.maxTokens).toBe(outputBudget(SHOT_LIST_FLOOR_TOKENS, SHOT_LIST_THINKING_TOKENS))
    expect(request.maxTokens).toBe(24_000)

    const longChapter = Array.from({ length: 60 }, (_, index) => ({
      index,
      text: `Paragraph ${index} of a long chapter.`,
      seconds: 10,
    }))
    const long = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      chapterTitle: 'x',
      paragraphs: longChapter,
      claims: CLAIMS,
      direction,
    })
    expect(long.maxTokens).toBeGreaterThan(request.maxTokens)
    // 600 s of narration → 120 possible slots × 400 tokens = 48,000: capped.
    expect(long.maxTokens).toBe(MAX_OUTPUT_TOKENS)
  })

  it('still works with no book, for re-runs of projects planned before it', () => {
    const bare = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      chapterTitle: 'x',
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
    })
    expect(bare.messages[0]?.content).not.toContain('Motifs:')
    expect(bare.messages[1]?.content).not.toContain('of the book')
  })

  it('parses shotSize and depicts on a planned still', () => {
    const parsed = parseShotList(
      JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 6,
            brief: {
              type: 'still',
              coversText: 'By June, the auditors could not find the money.',
              description: 'An empty audit room.',
              shotSize: 'wide',
              motion: { kind: 'static' },
              transition: 'cut',
              prompt: 'An empty audit room at dusk, one lamp on.',
              depicts: ['Markus Braun'],
            },
          },
        ],
      }),
    )
    expect(parsed.slots[0]?.brief).toMatchObject({ shotSize: 'wide', depicts: ['Markus Braun'] })
  })

  it('gives the mock plan alternating sizes so the lint stays quiet', () => {
    const plan = mockShotList({ paragraphs: THREE_SENTENCE_PARAGRAPHS, claimCount: 0 })
    expect(plan.slots.map((slot) => slot.brief.shotSize)).toEqual(['wide', 'medium', 'graphic'])
  })

  describe('the film knows its sets', () => {
    const withSets = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Stability AI',
      chapterTitle: 'The Missing Billions',
      chapterNumber: 2,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction,
      sets: [{ name: 'Venture Capital Boardroom', look: 'A long polished table, a glass wall.' }],
    })

    const withLayout = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Stability AI',
      chapterTitle: 'The Missing Billions',
      chapterNumber: 2,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction,
      sets: [
        {
          name: 'Venture Capital Boardroom',
          look: 'A long polished table, a glass wall.',
          layout: 'North wall: three tall windows.',
        },
      ],
    })

    it('puts a set by its inventory alone in the cacheable prefix, not its look, once it has one (decision 287)', () => {
      const prefix = withLayout.messages[0]?.content ?? ''
      expect(prefix).toContain('- Venture Capital Boardroom\n  North wall: three tall windows.')
      expect(prefix).not.toContain('A long polished table, a glass wall.')
    })

    it('shows a set by its inventory alone once it has one (decision 287)', () => {
      const text = referencesPrefix(
        [],
        [{ name: 'B', look: 'Endless racks.', layout: 'North wall: a door.' }],
      )
      expect(text).toContain('- B\n  North wall: a door.')
      expect(text).not.toContain('Endless racks.')
      expect(referencesPrefix([], [{ name: 'C', look: 'A glass box.', layout: '' }])).toContain(
        '- C: A glass box.',
      )
    })

    it("lists a set's occupants for the planner", () => {
      const text = referencesPrefix(
        [],
        [{ name: 'Kitchen', look: 'x', layout: '', occupants: 'the father: 50s\nthe mother: 40s' }],
      )
      expect(text).toContain('Occupants: the father (50s); the mother (40s)')
      expect(referencesPrefix([], [{ name: 'Kitchen', look: 'x', layout: '' }])).not.toContain(
        'Occupants',
      )
    })

    it('lists a label-only occupant without empty brackets', () => {
      const text = referencesPrefix(
        [],
        [{ name: 'Kitchen', look: 'x', layout: '', occupants: 'the father\nthe mother: 40s' }],
      )
      expect(text).toContain('Occupants: the father; the mother (40s)')
      expect(text).not.toContain('()')
    })

    it('tells the planner to flag occupants and never describe them', () => {
      expect(SET_RULES).toContain('"occupants": true')
      expect(SET_RULES).toContain('by label')
    })

    it('frames group shots around at most three faces', () => {
      expect(GROUP_FRAMING_RULE(3)).toContain('at most 3 cast members')
      expect(withSets.system).toContain('at most 3 cast members')
    })

    it('limits cast faces only, never the occupants, and is sent without sets too', () => {
      expect(GROUP_FRAMING_RULE(3)).not.toMatch(/occupant/i)
      expect(buildShotListRequest(baseRequest()).system).toContain('at most 3 cast members')
    })

    it('offers the occupants field only when sets exist', () => {
      expect(withSets.system).toContain('"occupants"?: true')
      expect(buildShotListRequest(baseRequest()).system).not.toContain('"occupants"')
    })

    it('asks every still in a set for a camera, placed physically', () => {
      expect(withSets.system).toContain(
        '"camera"?: {"facing": "north"|"east"|"south"|"west", "position", "lens"?}',
      )
      expect(withSets.system).toContain('the still a "camera"')
      // The lens and height of a set shot go in "camera", not the prose.
      expect(withSets.system).toContain('its lens and camera height go in "camera" instead')
      expect(withSets.system).not.toContain('"lens" when it matters')
      expect(withSets.system).toContain(
        'Two stills of the same room never share a camera position.',
      )
    })

    // Live run 2 (2026-09-24): a prompt that said "rain beads on the window
    // behind them" turned a south-facing camera to the window wall. Decision
    // 287: this rule now lives once, in the bible.
    it('keeps the details a set prompt names inside the frame of its camera', () => {
      expect(withSets.system).toContain(
        "Name only details on the walls in frame for the camera's facing, " +
          'never on the wall behind it, or the image model turns to show it.',
      )
    })

    it('parses a still with a camera, and one with a broken camera without it', () => {
      const text = JSON.stringify({
        slots: [
          {
            paragraphIndex: 0,
            seconds: 4,
            brief: {
              ...STILL_BRIEF,
              set: 'Venture Capital Boardroom',
              camera: { facing: 'south', position: 'the north windows, seated height' },
            },
          },
          {
            paragraphIndex: 0,
            seconds: 4,
            brief: {
              ...STILL_BRIEF,
              set: 'Venture Capital Boardroom',
              camera: { facing: 'sideways' },
            },
          },
        ],
      })
      const parsed = parseShotList(text)
      expect(parsed.slots).toHaveLength(2)
      expect((parsed.slots[0]!.brief as { camera?: unknown }).camera).toEqual({
        facing: 'south',
        position: 'the north windows, seated height',
      })
      expect((parsed.slots[1]!.brief as { camera?: unknown }).camera).toBeUndefined()
    })

    it('lists the sets and their look in the cacheable prefix', () => {
      const prefix = withSets.messages[0]?.content ?? ''
      expect(prefix).toContain('Sets')
      expect(prefix).toContain('- Venture Capital Boardroom: A long polished table, a glass wall.')
    })

    it('asks for the set by name alone and forbids re-describing the room', () => {
      expect(withSets.system).toContain(
        'in "set" by name alone, name it in the prompt in the same words',
      )
      // The bible states the same rule once (decision 287): the planner is
      // never asked to restate the room's walls, furniture or materials.
      expect(withSets.system).toContain(
        'describe its walls, furniture or materials again; the inventory states them.',
      )
    })

    // Decision 273: every still of a set kept the plate's exact framing.
    // Decision 287: the room-versus-camera split now lives once, in the bible.
    it('asks each still of a set for its own camera position', () => {
      expect(withSets.system).toContain(
        "The plates and the room inventory are the room; the camera is the brief's.",
      )
      expect(withSets.system).toContain(
        'Two stills of the same room never share a camera position.',
      )
      expect(withSets.system).not.toContain('the photographs are the room')
    })

    // Decision 275 final review: a board override changes only "camera", so a
    // camera also written into the prose left a regenerated prompt with two.
    it('keeps the camera out of the prose of a still that names a set', () => {
      expect(withSets.system).toContain(
        'The prompt never places the camera and never describes the room',
      )
      expect(withSets.system).not.toContain('where the camera stands in the room')
      expect(withSets.system).not.toContain('from the head of the table')
      expect(withSets.system).not.toContain('close over one investor')
      expect(withSets.system).not.toContain("never the photographs' framing")
    })

    // The prompt is what the image model reads; `set` only decides which
    // photographs travel. A prompt that never says the room's name leaves the
    // attached plates with no noun to attach to, which is how a shot ends up
    // following the prose and ignoring the reference.
    //
    // Review round 1: SET_RULES used to spell out what to write happening in
    // the room ("who is there, what they are doing and the light"), which
    // duplicated the still bullet's general "prompt is the scene alone" rule
    // and was dropped for it (decision 287). What SET_RULES still carries is
    // that the room itself is named in the prompt, in the sentence's words.
    it('asks for the room to be named in the prompt, not only in the field', () => {
      expect(withSets.system).toContain('name it in the prompt in the same words')
    })

    it('says nothing about sets when the film has none', () => {
      expect(request.messages[0]?.content).not.toContain('Sets')
      expect(request.system).not.toContain('"set"')
    })
  })
})

describe('the sentence, staging and era-lock rules live once, in the bible (decision 287)', () => {
  const request = buildShotListRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    chapterNumber: 2,
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
    direction: mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 }),
  })

  // The bible already states these (decision 260, 271); a planner rule that
  // paraphrased them was a second place the same rule could drift from.
  it('does not repeat the sentence, staging, era-lock or motif rules in the planning rules', () => {
    const rules = request.system.slice(request.system.indexOf('Planning rules:'))
    expect(rules).not.toContain('The sentence decides the frame')
    expect(rules).not.toContain('Stage an abstract sentence')
    expect(rules).not.toContain('The era lock is a constraint on what may appear')
    expect(rules).not.toContain('each motif at most once across the chapter')
  })

  it('still reaches the model once, through the bible', () => {
    expect(request.system).toContain('The sentence decides the frame')
    expect(request.system).toContain('An abstract sentence is staged, not symbolised.')
    expect(request.system).toContain('The era lock is a constraint, not a list to paste')
    expect(request.system).toContain('each motif at most once per chapter')
  })

  it('drops the colour grade a description used to carry: the compositor grades now', () => {
    expect(request.system).toContain('era, mood and lighting in "description"')
    expect(request.system).not.toContain('colour grade in "description"')
  })
})

describe("restoring the planner's own field rule (decision 287 follow-up, task 10a)", () => {
  // The live plan harness planned fewer sets and no cast member once the
  // bible alone stated this; the fields are the planner's own job (spec
  // 6.1), so this bullet comes back as the first planning rule.
  const direction = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 })

  it('states the field rule first, with the set clause, when the film has sets', () => {
    const withSets = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Stability AI',
      chapterTitle: 'The Missing Billions',
      chapterNumber: 2,
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction,
      sets: [{ name: 'Venture Capital Boardroom', look: 'A long polished table, a glass wall.' }],
    })
    const rules = withSets.system.slice(withSets.system.indexOf('Planning rules:'))
    const normalised = rules.replace(/\s+/g, ' ')
    expect(normalised.indexOf('Read "coversText" before anything else')).toBeGreaterThan(-1)
    expect(normalised.indexOf('Read "coversText" before anything else')).toBeLessThan(
      normalised.indexOf('Cover every paragraph'),
    )
    expect(normalised).toContain(
      'a sentence that names a person shows that person and lists them in "depicts"',
    )
    expect(normalised).toContain('names it in "set"')
  })

  it('drops the set clause when the film has no sets', () => {
    const noSets = buildShotListRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      chapterTitle: 'The Missing Billions',
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
    })
    const normalised = noSets.system.replace(/\s+/g, ' ')
    expect(normalised).toContain(
      'a sentence that names a person shows that person and lists them in "depicts"',
    )
    expect(normalised).not.toContain('names it in "set"')
  })
})

describe('buildShotRepairRequest and parseShotRepair (decision 271)', () => {
  const base = buildShotListRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Stability AI',
    chapterTitle: 'The exit',
    paragraphs: [{ index: 0, text: 'Mostaque told the investors.', seconds: 9 }],
    claims: [],
  })
  const still = {
    type: 'still',
    coversText: 'Mostaque told the investors.',
    description: 'A server rack.',
    shotSize: 'close',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'A server rack in the dark.',
  }
  const stock = {
    type: 'stock',
    coversText: 'Mostaque told the investors.',
    description: 'An office.',
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    query: 'office',
    rejectionCriteria: [],
  }

  it("asks under the chapter's own rules and prefix, adding one message", () => {
    const repair = buildShotRepairRequest(
      base,
      [{ brief: still, problems: ['Emad Mostaque is named here and photographed'] }],
      { allowStockToStill: false, bible: FIRST_CHANNEL_IN_USE },
    )
    expect(repair.system).toBe(base.system)
    expect(repair.cacheablePrefixMessages).toBe(base.cacheablePrefixMessages)
    expect(repair.messages.slice(0, base.messages.length)).toEqual(base.messages)
    expect(repair.messages).toHaveLength(base.messages.length + 1)
    const ask = repair.messages.at(-1)?.content ?? ''
    expect(ask).toContain('Emad Mostaque is named here and photographed')
    expect(ask).toContain('"briefs"')
    expect(ask).toContain('Keep each brief\'s "type" exactly as it is.')
  })

  it('lets the Fix button turn stock into a still, and says so', () => {
    const repair = buildShotRepairRequest(base, [{ brief: stock, problems: ['p'] }], {
      allowStockToStill: true,
      bible: FIRST_CHANNEL_IN_USE,
    })
    expect(repair.messages.at(-1)?.content).toContain('may become a "still"')
  })

  // Decision 277: a Fix that kept a brief said nothing about why.
  it('says why each refused answer was kept', () => {
    const originals = [still, still, still, stock]
    const answer = JSON.stringify({
      briefs: [
        { ...still, coversText: 'Something else entirely.' },
        { type: 'still' },
        { ...stock, coversText: still.coversText },
      ],
    })
    expect(
      parseShotRepairAnswers(answer, originals, {
        allowStockToStill: false,
      }).map((a) => ('kept' in a ? a.kept : 'used')),
    ).toEqual([
      'the answer changed the sentence it covers',
      'the answer was not a valid brief',
      'the answer changed its format',
      'no answer came back for it',
    ])
  })

  it('reads a brief wrapped as a planned slot', () => {
    const answer = JSON.stringify({
      briefs: [{ paragraphIndex: 0, seconds: 9, brief: { ...still, prompt: 'New.' } }],
    })
    expect(
      parseShotRepair(answer, [still], {
        allowStockToStill: false,
      })[0],
    ).toMatchObject({
      prompt: 'New.',
    })
  })

  it('treats straightened quotes and dashes as the same sentence, and keeps the original', () => {
    const curly = {
      ...still,
      coversText: '“It’s over” — Mostaque told the investors.',
    }
    const answer = JSON.stringify({
      briefs: [
        { ...curly, coversText: '"It\'s over" - Mostaque told the investors.', prompt: 'New.' },
      ],
    })
    expect(
      parseShotRepair(answer, [curly], {
        allowStockToStill: false,
      })[0],
    ).toMatchObject({
      prompt: 'New.',
      coversText: curly.coversText,
    })
  })

  it('returns the replacements in order, with the original sentence forced back', () => {
    const rewritten = JSON.stringify({
      briefs: [{ ...still, coversText: 'rewritten', prompt: 'Emad Mostaque at the table.' }],
    })
    expect(
      parseShotRepair(rewritten, [still], {
        allowStockToStill: false,
      }),
    ).toEqual([null])
    const respaced = JSON.stringify({
      briefs: [
        {
          ...still,
          coversText: 'Mostaque  told the investors.  ',
          prompt: 'Emad Mostaque at the table.',
        },
      ],
    })
    expect(
      parseShotRepair(respaced, [still], {
        allowStockToStill: false,
      })[0],
    ).toMatchObject({
      type: 'still',
      prompt: 'Emad Mostaque at the table.',
      coversText: 'Mostaque told the investors.',
    })
  })

  it('refuses a reply that has shifted onto the wrong brief', () => {
    const second = { ...still, coversText: 'The money was gone.' }
    // The model skipped brief 1: its first answer is brief 2's.
    const reply = JSON.stringify({ briefs: [second] })
    expect(
      parseShotRepair(reply, [still, second], {
        allowStockToStill: false,
      }),
    ).toEqual([null, null])
  })

  it('refuses stock to still for a slot not cleared to become one, even when the call allows it', () => {
    const reply = JSON.stringify({ briefs: [still] })
    expect(parseShotRepair(reply, [stock], { allowStockToStill: true })).toEqual([null])
  })

  it('refuses a type change unless stock-to-still was allowed', () => {
    const reply = JSON.stringify({ briefs: [still] })
    const cleared = { ...stock, mayBecomeStill: true }
    expect(parseShotRepair(reply, [cleared], { allowStockToStill: false })).toEqual([null])
    expect(
      parseShotRepair(reply, [cleared], {
        allowStockToStill: true,
      })[0],
    ).toMatchObject({
      type: 'still',
    })
    // Only stock may change, and only into a still.
    const toStock = JSON.stringify({ briefs: [stock] })
    expect(parseShotRepair(toStock, [still], { allowStockToStill: true })).toEqual([null])
  })

  it('keeps the original where a reply is missing or malformed, and ignores extras', () => {
    const short = JSON.stringify({ briefs: [{ type: 'still' }] })
    expect(
      parseShotRepair(short, [still, still], {
        allowStockToStill: false,
      }),
    ).toEqual([null, null])
    const extra = JSON.stringify({ briefs: [still, still, still] })
    expect(parseShotRepair(extra, [still], { allowStockToStill: false })).toHaveLength(1)
  })

  it('throws on an answer that is not JSON, for the caller to handle', () => {
    expect(() =>
      parseShotRepair('no json here', [still], {
        allowStockToStill: false,
      }),
    ).toThrow()
  })
})

describe('the shot list for a second channel (the channel bible lift)', () => {
  const inUse = { bible: PSYCHOLOGY_TEST_BIBLE, slotIds: EXAMPLE_SLOT_IDS }

  it("reads the channel's own premise, unnamed people, cues and units", () => {
    const { system } = buildShotListRequest({ ...baseRequest(), bible: inUse })
    const examples = PSYCHOLOGY_TEST_BIBLE.examples
    expect(system).toContain(`a documentary about\n${examples['direction-premise']}.`)
    expect(system).toContain(`(c) Anyone unnamed: ${examples['direction-background-people']},`)
    expect(system).toContain(`(${examples['shotlist-two-units']}) need "axis"`)
    expect(system).toContain(examples['shotlist-headline-cue']!)
    expect(system).toContain(`reads ${examples['shotlist-guardrail-negation']}.`)
    expect(system).toContain(registerBullet(PSYCHOLOGY_TEST_BIBLE.visualRegister))
  })

  it("appends the channel's direction rules after the craft text, as typed", () => {
    const rules = 'Hold every wide shot for six seconds. [[example:direction-premise]] stays.'
    const { system } = buildShotListRequest({
      ...baseRequest(),
      bible: { ...inUse, bible: { ...PSYCHOLOGY_TEST_BIBLE, directionRulesMd: rules } },
    })
    const at = system.indexOf("## This channel's rules")
    expect(at).toBeGreaterThan(system.indexOf('Shot rules adapted in part from'))
    expect(system.slice(at)).toContain(`\n\n${rules}`)
    expect(system.indexOf('Return JSON: {"slots"')).toBeGreaterThan(at)
  })

  it('holds an owner example that looks like a marker as typed, in the people rules too', () => {
    const typed = 'staff [[example:direction-premise]]'
    const { system } = buildShotListRequest({
      ...baseRequest(),
      bible: {
        ...inUse,
        bible: {
          ...PSYCHOLOGY_TEST_BIBLE,
          examples: { ...PSYCHOLOGY_TEST_BIBLE.examples, 'direction-background-people': typed },
        },
      },
    })
    expect(system).toContain(`(c) Anyone unnamed: ${typed},`)
  })
})

describe('the people rules by cast mode', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }

  it('never lets a real person the claims name into a still in invented mode', () => {
    const rules = peopleRules(invented)
    expect(rules).toContain('People come in four kinds')
    expect(rules).toContain('A real person the claims name: never in a still.')
    expect(rules).not.toContain('Write their identity string from the')
  })

  it('keeps the real-mode rules as they were', () => {
    const rules = peopleRules(FIRST_CHANNEL_IN_USE)
    expect(rules).toContain('People come in three kinds')
    expect(rules).toContain('Write their identity string from the')
    expect(rules).not.toContain('A real person the claims name: never in a still.')
  })
})

describe('the fast opening window', () => {
  const pace90 = { windowMs: 90_000, shotSeconds: 2.5 }
  const p = (index: number, seconds: number, text = `Paragraph ${index} text.`): ShotParagraph => ({
    index,
    text,
    seconds,
  })
  const openingText =
    'You lie awake, replaying it, and the cringe comes back because it never left. It is old.'
  const shotInput = () => ({
    ...baseRequest(),
    paragraphs: [p(0, 12, openingText), p(1, 20)],
  })

  it('marks a paragraph starting inside the window as opening, even if it runs past', () => {
    expect(openingParagraphIndexes([p(0, 85), p(1, 20), p(2, 10)], 0, pace90)).toEqual(
      new Set([0, 1]),
    )
  })

  it('a paragraph starting exactly at the window end is body', () => {
    expect(openingParagraphIndexes([p(0, 90), p(1, 10)], 0, pace90)).toEqual(new Set([0]))
  })

  it('a chapter starting after the window has no opening paragraphs', () => {
    expect(openingParagraphIndexes([p(0, 30)], 120, pace90).size).toBe(0)
  })

  it('no pace means no opening paragraphs', () => {
    expect(openingParagraphIndexes([p(0, 30)], 0, null).size).toBe(0)
  })

  it('the request marks opening paragraphs and allows phrase slots only there', () => {
    const request = buildShotListRequest({
      ...shotInput(),
      opening: pace90,
      chapterStartSeconds: 80,
    })
    const body = request.messages[1]!.content as string
    expect(body).toContain('[paragraph 0 — 12s of narration, OPENING: about one shot per 2.5 s]')
    expect(body).toContain('[paragraph 1 — 20s of narration]')
    expect(request.system).toContain(
      'In an OPENING paragraph a slot may start at a phrase boundary inside a sentence',
    )
    expect(request.system).toContain('A slot runs 2-15 seconds')
  })

  it('a chapter with no opening paragraph is asked exactly as today', () => {
    expect(
      buildShotListRequest({ ...shotInput(), opening: pace90, chapterStartSeconds: 200 }),
    ).toEqual(buildShotListRequest(shotInput()))
  })

  it('no opening pace leaves the request byte for byte as today', () => {
    expect(buildShotListRequest(shotInput())).toEqual(
      buildShotListRequest({ ...shotInput(), opening: null }),
    )
  })

  it('a body shot length is named on body paragraphs', () => {
    const body = buildShotListRequest({ ...shotInput(), bodyShotSeconds: 6 }).messages[1]!
      .content as string
    expect(body).toContain('[paragraph 1 — 20s of narration, about one shot per 6 s]')
  })

  it('the mock plans phrase slots in opening paragraphs', () => {
    const paragraphs = [p(0, 12, openingText), p(1, 20, 'A body sentence here.')]
    const plain = mockShotList({ paragraphs, claimCount: 0 }).slots.filter(
      (slot) => slot.paragraphIndex === 0,
    )
    const fast = mockShotList({
      paragraphs,
      claimCount: 0,
      opening: pace90,
      chapterStartSeconds: 0,
    }).slots.filter((slot) => slot.paragraphIndex === 0)
    expect(fast.length).toBeGreaterThan(plain.length)
    expect(fast.map((slot) => slot.brief.coversText)).toEqual([
      'You lie awake,',
      'replaying it,',
      'and the cringe comes back',
      'because it never left.',
      'It is old.',
    ])
  })

  it('answer tokens grow for an opening chapter', () => {
    const long = [p(0, 80), p(1, 60)]
    expect(shotListAnswerTokens(long, pace90, 0)).toBeGreaterThan(shotListAnswerTokens(long))
    expect(shotListAnswerTokens(long, pace90, 200)).toBe(shotListAnswerTokens(long))
  })
})

describe('the protagonist in the shot list', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const base = {
    bible: invented,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
  }

  it('shows the protagonist only where the narration means you', () => {
    const { system } = buildShotListRequest({ ...base, protagonist: 'Mara' })
    expect(system).toMatch(/only where the sentence addresses or describes the viewer/)
    expect(system).toContain(
      'Show Mara only where the sentence addresses or describes the viewer; shots about other people, rooms, apparatus, a metaphor without a person, graphics and archive do not carry them.',
    )
  })

  it("shows the viewer's partner as the book's wife or husband for the protagonist (decision 544)", () => {
    const { system } = buildShotListRequest({ ...base, protagonist: 'Mara' })
    expect(system).toContain(
      "Where the sentence speaks of the viewer's partner, wife or husband, show the character the book makes Mara's wife or husband. Never show another character in Mara's place.",
    )
  })

  it('leaves the request unchanged without a protagonist', () => {
    expect(buildShotListRequest(base)).toEqual(
      buildShotListRequest({ ...base, protagonist: undefined }),
    )
    expect(buildShotListRequest(base).system).not.toContain('addresses or describes the viewer')
  })

  it('is ignored on a real-cast channel', () => {
    const { system } = buildShotListRequest({
      ...base,
      bible: FIRST_CHANNEL_IN_USE,
      protagonist: 'Mara',
    })
    expect(system).not.toContain('addresses or describes the viewer')
  })
})

describe('a documentary shot plan (decision 582)', () => {
  const plain = buildShotListRequest(baseRequest()).system
  const documentary = buildShotListRequest({ ...baseRequest(), documentary: true }).system

  it('makes a drawn shot earn its place and caps their share', () => {
    expect(documentary).toContain('earns its place only when it compares things')
    expect(documentary).toContain("about a fifth of the chapter's narration")
    expect(documentary).toContain(
      "Never plan a graphic that sets the narrator's own sentence in type",
    )
    expect(documentary).not.toContain('Prefer "chart" wherever the narration cites numbers')
    expect(documentary).not.toContain("the narration's own words set as kinetic type")
    // The parts every plan shares still reach it.
    expect(documentary).toContain('"intentRefs" lists at most 6 claim numbers')
    expect(documentary).toContain(GRAPHIC_NOT_A_CHART)
  })

  it('limits repeats and keeps map labels to place names', () => {
    expect(documentary).toContain('no set carries more than three shots')
    expect(documentary).toContain('Each label is the place name alone')
    expect(documentary).toContain('A new thought gets a new picture.')
  })

  it('opens on a person or a place, and finds where one can be heard', () => {
    expect(documentary).toContain("The film's very first shot is a person or a place")
    expect(documentary).toContain('Let a person be heard.')
    expect(plain).not.toContain('Let a person be heard.')
  })

  it('leaves every other film as it was', () => {
    expect(plain).toContain('Prefer "chart" wherever the narration cites numbers')
    expect(plain).toContain(GRAPHIC_INTENT_RULES)
    expect(plain).not.toContain('earns its place only when it compares things')
  })
})

describe('a real person the owner cast (decision 589)', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const direction: DirectorsBook = {
    ...mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1 }),
    principals: [
      {
        name: 'Thomas Gilovich',
        role: 'psychologist',
        depiction: 'archival-only',
        identityString: 'A man of about 45.',
        guardrail: 'None.',
      },
    ],
    characters: [],
  }
  const base = {
    bible: invented,
    caseTitle: 'Wirecard',
    chapterTitle: 'The Missing Billions',
    paragraphs: PARAGRAPHS,
    claims: CLAIMS,
    direction,
  }
  const rule = 'One exception to (c)'

  it('may be shown, by name, once photographed', () => {
    const { system } = buildShotListRequest({ ...base, photographed: ['Mara', 'Thomas Gilovich'] })
    expect(system).toContain(rule)
    expect(system).toContain('for these names only: Thomas Gilovich.')
  })

  it('changes nothing with no portrait, or on a real-cast channel', () => {
    expect(buildShotListRequest(base).system).not.toContain(rule)
    expect(buildShotListRequest({ ...base, photographed: ['Mara'] }).system).toBe(
      buildShotListRequest(base).system,
    )
    expect(
      buildShotListRequest({
        ...base,
        bible: FIRST_CHANNEL_IN_USE,
        photographed: ['Thomas Gilovich'],
      }).system,
    ).not.toContain(rule)
  })
})
