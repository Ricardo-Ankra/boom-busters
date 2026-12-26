import { render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { When, whenWords } from './when'

const NOW = new Date('2026-12-26T10:00:00Z')

describe('whenWords', () => {
  it.each([
    ['2026-12-27T15:00:00Z', 'Sun 27 Dec, 15:00'],
    ['2027-01-02T00:05:00Z', 'Sat 2 Jan, 00:05'],
    ['2025-11-03T09:30:00Z', 'Mon 3 Nov 2025, 09:30'],
  ])('%s', (iso, words) => expect(whenWords(iso, NOW, 'UTC')).toBe(words))
  it('writes the time of the zone it is given', () => {
    expect(whenWords('2026-12-27T23:00:00Z', NOW, 'Africa/Johannesburg')).toBe('Mon 28 Dec, 01:00')
  })
})

describe('When', () => {
  const iso = '2099-12-27T15:00:00Z'
  it('names UTC in what the server sends, and the own time in the browser', () => {
    expect(renderToString(<When iso={iso} />)).toContain('Sun 27 Dec, 15:00 UTC')
    render(<When iso={iso} />)
    expect(screen.getByText(whenWords(iso, NOW))).toBeInTheDocument()
  })
})
