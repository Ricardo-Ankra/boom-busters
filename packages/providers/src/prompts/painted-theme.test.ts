import { DEFAULT_SETTINGS, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  buildPaintedThemeRequest,
  mockPaintedTheme,
  parsePaintedTheme,
  type PaintedThemeInput,
} from './painted-theme'
import type { Repair } from './repair'

const colors = DEFAULT_SETTINGS.brandKit.colors
const input: PaintedThemeInput = {
  picture: { mimeType: 'image/png', data: 'QUJD' },
  styleLine: 'A gouache painting with soft edges and warm paper grain.',
  colors,
  fonts: { heading: 'Inter', title: 'Inter', body: 'Inter' },
  styleGuideMd: 'Arrivals settle long. Nothing moves without a reason.',
}

const answer = {
  colors: { ...colors, background: '#f4efe4' },
  fonts: { heading: 'Fraunces', title: 'Fraunces', body: 'Nunito' },
  styleGuideMd: 'Arrivals settle long. Shapes are drawn with a dry brush.',
  why: 'The stills are painted on warm paper.',
}

describe('buildPaintedThemeRequest', () => {
  const request = buildPaintedThemeRequest(input)
  const system = request.system.replace(/\s+/g, ' ')

  it('carries the picture, the style line and the current guide length', () => {
    expect(request.task).toBe('direction')
    expect(request.messages.some((m) => m.images?.length === 1)).toBe(true)
    expect(JSON.stringify(request)).toContain(input.styleLine)
    expect(JSON.stringify(request)).toContain(String(input.styleGuideMd.length))
  })

  it('lists every colour role, including the series and the semantic pair', () => {
    for (const key of [
      'background',
      'surface',
      'textPrimary',
      'textSecondary',
      'primary',
      'accent',
      'captionHighlight',
      'chartSeries',
      'semantic.collapse',
      'semantic.recovery',
    ]) {
      expect(system).toContain(key)
    }
  })

  it('says a light or dark palette is fine and fonts are Google Fonts', () => {
    expect(system).toContain('A light or dark palette is fine')
    expect(system).toContain('Google Fonts families')
  })

  it('states the contrast rules in words', () => {
    expect(system).toContain('4.5:1')
    expect(system).toContain('7:1 against black')
    expect(system).toContain('3:1 against the background')
  })

  it('ends its rules with the plain-writing line', () => {
    expect(system.endsWith('Write plainly. Use no dash characters.')).toBe(true)
  })

  it('leaves the rejection out unless there is one, then puts it last', () => {
    expect(JSON.stringify(request)).not.toContain('Your last answer was refused')
    const again = buildPaintedThemeRequest({ ...input, rejection: 'Text on the surface was 2:1.' })
    const last = again.messages[again.messages.length - 1]!
    expect(last.content).toContain('Text on the surface was 2:1.')
  })
})

describe('parsePaintedTheme', () => {
  it('parses a proposal', () => {
    const proposal = parsePaintedTheme(JSON.stringify(answer))
    expect(proposal.colors.background).toBe('#f4efe4')
    expect(proposal.fonts.body).toBe('Nunito')
    expect(proposal.why).toBe(answer.why)
  })

  it('refuses a colour that is not #rrggbb', () => {
    const bad = { ...answer, colors: { ...answer.colors, accent: 'orange' } }
    expect(() => parsePaintedTheme(JSON.stringify(bad))).toThrow(ValidationError)
  })

  it('trims why at 1200 characters and says so', () => {
    const repairs: Repair[] = []
    const proposal = parsePaintedTheme(JSON.stringify({ ...answer, why: 'x'.repeat(1500) }), (r) =>
      repairs.push(r),
    )
    expect(proposal.why.length).toBeLessThanOrEqual(1200)
    expect(repairs).toHaveLength(1)
  })

  it('does not cap the style guide here', () => {
    const proposal = parsePaintedTheme(
      JSON.stringify({ ...answer, styleGuideMd: 'y'.repeat(6000) }),
    )
    expect(proposal.styleGuideMd).toHaveLength(6000)
  })
})

describe('mockPaintedTheme', () => {
  it('returns Fraunces and Nunito and appends a [mock] paragraph to the guide', () => {
    const mock = mockPaintedTheme(input)
    expect(mock.fonts).toEqual({ heading: 'Fraunces', title: 'Fraunces', body: 'Nunito' })
    expect(mock.styleGuideMd.startsWith(input.styleGuideMd)).toBe(true)
    expect(mock.styleGuideMd).toContain('[mock]')
  })
})
