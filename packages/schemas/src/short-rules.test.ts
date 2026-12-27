import { describe, expect, it } from 'vitest'
import { filmShortFormat } from './script'
import {
  CARD_SLOT_TYPES,
  estimateShortRuntimeMs,
  SHORT_FORMATS,
  SHORT_PHASE_WINDOWS,
  SHORT_PHASES,
  SHORT_RULES,
  SHORT_TYPES,
  ShortFormatSchema,
  shortPhaseWindows,
  shortRulesFor,
} from './short-rules'

describe('short rules', () => {
  it('pins the playbook numbers', () => {
    expect(SHORT_RULES).toEqual({
      wordsMin: 95,
      wordsMax: 125,
      wordsRefuseAbove: 140,
      runtimeMinMs: 35_000,
      runtimeTargetMs: 45_000,
      runtimeMaxMs: 55_000,
      wpmMin: 150,
      wpmMax: 170,
      phaseEndMs: {
        hook: 3_600,
        stakes: 10_000,
        delivery: 32_000,
        resolution: 41_000,
        bridge: 45_000,
      },
      bridgeMinMs: 1_500,
      bridgeMaxMs: 4_000,
      shotMinMs: 2_500,
      shotTargetMaxMs: 4_000,
      shotMaxMs: 5_000,
      cardShotMaxMs: 6_000,
      graphicSettleMs: 700,
      graphicHoldMs: 1_500,
      hookPunchByMs: 1_200,
      punchScale: 1.15,
      punchMs: 250,
      endHoldMs: 500,
      safeArea: { x0: 60, x1: 960, y0: 380, y1: 1540 },
      newImagesMax: 4,
      newStillsMax: 8,
      newGraphicsMax: 3,
      graphicsOnlyMax: 8,
      pointsMin: 3,
      pointsMax: 5,
      paragraphGapMs: 700,
      kenburnsIntensity: 0.3,
    })
    expect(SHORT_PHASES).toEqual(['hook', 'stakes', 'delivery', 'resolution', 'bridge'])
    expect(SHORT_TYPES).toEqual([
      'forensic-breakdown',
      'contrarian-thesis',
      'incomplete-mechanism',
      'result-first',
    ])
    expect(CARD_SLOT_TYPES).toEqual(['headline', 'social', 'chart'])
  })

  it('says each phase window from the phase ends', () => {
    expect(SHORT_PHASE_WINDOWS).toEqual({
      hook: '0 to 3.6 s',
      stakes: '3.6 to 10 s',
      delivery: '10 to 32 s',
      resolution: '32 to 41 s',
      bridge: '41 to 45 s',
    })
  })
})

describe('the rule book per Short format', () => {
  it('names two formats', () => {
    expect(SHORT_FORMATS).toEqual(['story', 'study'])
    expect(ShortFormatSchema.options).toEqual(['story', 'study'])
  })

  it('keeps the numbers and labels of a Short made without a format', () => {
    expect(shortRulesFor(undefined)).toEqual({
      wordsMin: 95,
      wordsMax: 125,
      wordsRefuseAbove: 140,
      runtimeMinMs: 35_000,
      runtimeTargetMs: 45_000,
      runtimeMaxMs: 55_000,
      wpmMin: 150,
      wpmMax: 170,
      estimateWpm: 160,
      phaseEndMs: {
        hook: 3_600,
        stakes: 10_000,
        delivery: 32_000,
        resolution: 41_000,
        bridge: 45_000,
      },
      bridgeMinMs: 1_500,
      bridgeMaxMs: 4_000,
      pointsMin: 3,
      pointsMax: 5,
      labels: {
        hook: 'Hook',
        stakes: 'Stakes',
        delivery: 'Delivery',
        resolution: 'Resolution',
        bridge: 'Loop',
      },
    })
  })

  it('pins the story numbers and labels', () => {
    expect(shortRulesFor('story')).toEqual({
      wordsMin: 110,
      wordsMax: 140,
      wordsRefuseAbove: 155,
      runtimeMinMs: 40_000,
      runtimeTargetMs: 50_000,
      runtimeMaxMs: 60_000,
      wpmMin: 150,
      wpmMax: 170,
      estimateWpm: 160,
      phaseEndMs: {
        hook: 7_000,
        stakes: 14_000,
        delivery: 36_000,
        resolution: 48_000,
        bridge: 55_000,
      },
      bridgeMinMs: 2_000,
      bridgeMaxMs: 7_000,
      pointsMin: 3,
      pointsMax: 5,
      labels: {
        hook: 'Hook',
        stakes: 'Stakes',
        delivery: 'Delivery',
        resolution: 'Resolution',
        bridge: 'Last line',
      },
    })
  })

  it('pins the study numbers and labels', () => {
    expect(shortRulesFor('study')).toEqual({
      wordsMin: 135,
      wordsMax: 160,
      wordsRefuseAbove: 165,
      runtimeMinMs: 45_000,
      runtimeTargetMs: 55_000,
      runtimeMaxMs: 60_000,
      wpmMin: 150,
      wpmMax: 200,
      estimateWpm: 175,
      phaseEndMs: {
        hook: 10_000,
        stakes: 24_000,
        delivery: 36_000,
        resolution: 50_000,
        bridge: 60_000,
      },
      bridgeMinMs: 5_000,
      bridgeMaxMs: 14_000,
      pointsMin: 1,
      pointsMax: 5,
      labels: {
        hook: 'Hook',
        stakes: 'Why they asked',
        delivery: 'The test',
        resolution: 'What happened',
        bridge: 'What it means',
      },
    })
  })

  it('says each format its own phase windows', () => {
    expect(shortPhaseWindows('study').stakes).toBe('10 to 24 s')
    expect(shortPhaseWindows('story').hook).toBe('0 to 7 s')
    expect(shortPhaseWindows(undefined)).toEqual(SHORT_PHASE_WINDOWS)
  })

  it('estimates the runtime from the words, the gaps and the hold', () => {
    // 160 words, five paragraphs: speech at 175 a minute, four gaps, the hold.
    expect(estimateShortRuntimeMs({ words: 160, paragraphs: 5, format: 'study' })).toBe(
      54_857 + 4 * SHORT_RULES.paragraphGapMs + 500,
    )
    // No paragraph means no gap, never a negative one.
    expect(estimateShortRuntimeMs({ words: 0, paragraphs: 0, format: undefined })).toBe(500)
  })

  it('makes a film that explains a study film', () => {
    expect(filmShortFormat('tension', { researchProfile: 'science' })).toBe('study')
    expect(filmShortFormat(undefined, { researchProfile: 'science' })).toBe('study')
    expect(filmShortFormat('calm', { researchProfile: 'science' })).toBe('story')
    expect(filmShortFormat('tension', undefined)).toBe('story')
  })
})
