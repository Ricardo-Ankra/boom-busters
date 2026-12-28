import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { paperHtml, paperLayers } from './paper-layers'

const colors = DEFAULT_SETTINGS.brandKit.colors

describe('paperHtml', () => {
  it('draws the same layers as PaperGround: base, fibre and vignette', () => {
    const layers = paperLayers(colors)
    const html = paperHtml(colors)
    expect(html).toContain(`background-color:${layers.base}`)
    expect(html).toContain(`baseFrequency="${layers.fibre.baseFrequency}"`)
    expect(html).toContain(`numOctaves="${layers.fibre.numOctaves}"`)
    expect(html).toContain(`seed="${layers.fibre.seed}"`)
    expect(html).toContain(`stop-color="${layers.vignette.color}"`)
  })

  it('sits on a layer of its own, as PaperGround does (decision 588)', () => {
    expect(paperHtml(colors)).toMatch(/^<div style="[^"]*will-change:transform/)
  })
})
