import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { contrast } from '../components/brand'
import { FIXTURE_BRAND } from '../fixtures/timeline'
import { PaperGround, darken, paperEdgeTone, paperLayers } from './paper'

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

  it('darken scales each channel towards black, rounding half up', () => {
    expect(darken('#ffffff', 0.5)).toBe('#808080')
    expect(darken('#102030', 0)).toBe('#102030')
    expect(darken('#102030', 1)).toBe('#000000')
  })

  // Decision 588: in the drawing's own layer the fibre filter is worked out again
  // for every tile the drawing touches, and without a graphics card that leaves
  // pieces of earlier frames on screen.
  it('sits on a layer of its own, so a drawing moving over it never redraws it', () => {
    const markup = renderToStaticMarkup(createElement(PaperGround, { colors }))
    expect(markup).toMatch(/^<div style="[^"]*will-change:transform/)
  })

  it('two grounds on one page get different filter and gradient ids, and no blend mode', () => {
    const markup = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(PaperGround, { colors }),
        createElement(PaperGround, { colors }),
      ),
    )
    const filters = [...markup.matchAll(/<filter id="([^"]+)"/g)].map((m) => m[1])
    const gradients = [...markup.matchAll(/<radialGradient id="([^"]+)"/g)].map((m) => m[1])
    expect(filters).toHaveLength(2)
    expect(gradients).toHaveLength(2)
    expect(filters[0]).not.toBe(filters[1])
    expect(gradients[0]).not.toBe(gradients[1])
    expect(markup).not.toMatch(/mix-blend-mode/i)
  })
})
