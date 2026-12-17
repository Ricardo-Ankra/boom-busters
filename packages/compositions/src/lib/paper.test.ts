import { describe, expect, it } from 'vitest'
import { contrast } from '../components/brand'
import { FIXTURE_BRAND } from '../fixtures/timeline'
import { paperEdgeTone, paperLayers } from './paper'

const colors = {
  ...FIXTURE_BRAND.colors,
  background: '#f3ead8',
  surface: '#fbf6ea',
  textPrimary: '#2b2118',
}

describe('paper', () => {
  it('paper layers start from the background and tint with the surface', () => {
    const layers = paperLayers(colors)
    expect(layers.base).toBe(colors.background)
    expect(layers.fibre.tint).toBe(colors.surface)
  })

  it('the same colours give the same layers', () => {
    expect(paperLayers(colors)).toEqual(paperLayers(structuredClone(colors)))
  })

  it('the edge tone is darker than the background and a #rrggbb', () => {
    const edge = paperEdgeTone(colors)
    expect(edge).toMatch(/^#[0-9a-f]{6}$/)
    expect(contrast(edge, '#000000')).toBeLessThan(contrast(colors.background, '#000000'))
  })
})
