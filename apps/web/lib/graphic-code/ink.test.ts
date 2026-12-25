// @vitest-environment node

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { EMPTY_FRAME_INK, inkShare, openingMoments } from './ink'

/** A 960 x 540 ground with one block of another colour on it. */
const frame = (ground: string, block?: { colour: string; width: number; height: number }) => {
  const base = sharp({ create: { width: 960, height: 540, channels: 3, background: ground } })
  return (
    block
      ? base.composite([
          {
            input: {
              create: {
                width: block.width,
                height: block.height,
                channels: 3 as const,
                background: block.colour,
              },
            },
            left: 100,
            top: 100,
          },
        ])
      : base
  )
    .jpeg()
    .toBuffer()
}

describe('inkShare (decision 574)', () => {
  it('reads a bare ground, dark or light, as empty', async () => {
    expect(await inkShare(await frame('#0b0f14'))).toBeLessThan(0.001)
    expect(await inkShare(await frame('#f3ecdf'))).toBeLessThan(0.001)
  })

  it('reads one small line of type as empty, and a filled panel as drawn', async () => {
    const line = await frame('#0b0f14', { colour: '#ffffff', width: 200, height: 24 })
    expect(await inkShare(line)).toBeLessThan(EMPTY_FRAME_INK)
    const panel = await frame('#f3ecdf', { colour: '#1d3b5c', width: 400, height: 200 })
    expect(await inkShare(panel)).toBeCloseTo(80_000 / 518_400, 1)
  })
})

describe('openingMoments', () => {
  it('stays inside the slot', () => {
    expect(openingMoments(1800)).toEqual([500, 1000, 1500])
  })
})
