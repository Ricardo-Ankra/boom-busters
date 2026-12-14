import { PAINTED_STYLE_LINE_MAX, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  buildCharacterStyleRequest,
  MOCK_CHARACTER_STYLE,
  parseCharacterStyle,
  STYLE_LABEL,
} from './character-style'
import type { Repair } from './repair'

const picture = { mimeType: 'image/png' as const, data: 'QUJD' }

describe('buildCharacterStyleRequest', () => {
  const request = buildCharacterStyleRequest({ picture })
  const system = request.system.replace(/\s+/g, ' ')

  it('routes to the direction task, which has vision', () => {
    expect(request.task).toBe('direction')
  })

  it('sends the one picture on the user message', () => {
    expect(request.messages).toHaveLength(1)
    expect(request.messages[0]?.images).toEqual([picture])
  })

  it('asks for the rendering in order, outlines first', () => {
    expect(system).toContain('the outlines (none, thin, bold, their colour)')
    expect(system).toContain('the palette; the light')
  })

  it('names qualities only: nothing the picture contains, no artist or studio', () => {
    expect(system).toContain('Qualities only')
    expect(system).toContain('Never name an artist, a studio, a film, a show or a brand')
  })

  it('states the limit in characters and bans the full word list', () => {
    expect(system).toContain(`"styleLine" at most ${PAINTED_STYLE_LINE_MAX} characters`)
    expect(system).toContain('photorealistic')
  })
})

describe('parseCharacterStyle', () => {
  it('returns the line trimmed of surrounding space', () => {
    expect(
      parseCharacterStyle('{"styleLine": "  A flat vector drawing with bold outlines.  "}'),
    ).toBe('A flat vector drawing with bold outlines.')
  })

  it('trims an over-long line at its end and says so', () => {
    const notes: Repair[] = []
    const line = parseCharacterStyle(
      JSON.stringify({ styleLine: 'a'.repeat(PAINTED_STYLE_LINE_MAX + 50) }),
      (n) => notes.push(n),
    )
    expect(line.length).toBeLessThanOrEqual(PAINTED_STYLE_LINE_MAX)
    expect(notes).toEqual([{ action: 'trimmed', field: STYLE_LABEL }])
  })

  it('refuses an empty or missing line', () => {
    expect(() => parseCharacterStyle('{"styleLine": "  "}')).toThrow(ValidationError)
    expect(() => parseCharacterStyle('{}')).toThrow(ValidationError)
  })
})

it('the mock style line is fixed, marked and within the limit', () => {
  expect(MOCK_CHARACTER_STYLE.startsWith('[mock]')).toBe(true)
  expect(MOCK_CHARACTER_STYLE.length).toBeLessThanOrEqual(PAINTED_STYLE_LINE_MAX)
})
