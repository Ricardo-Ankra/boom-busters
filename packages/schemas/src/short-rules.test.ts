import { describe, expect, it } from 'vitest'
import {
  CARD_SLOT_TYPES,
  SHORT_PHASE_WINDOWS,
  SHORT_PHASES,
  SHORT_RULES,
  SHORT_TYPES,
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
      tailMaxMs: 100,
      safeArea: { x0: 60, x1: 960, y0: 380, y1: 1540 },
      newImagesMax: 4,
      newStillsMax: 8,
      newGraphicsMax: 3,
      graphicsOnlyMax: 8,
      pointsMin: 3,
      pointsMax: 5,
      paragraphGapMs: 150,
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
