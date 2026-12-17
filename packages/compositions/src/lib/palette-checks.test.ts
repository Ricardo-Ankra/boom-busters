import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { paletteIssues } from './palette-checks'

const house = DEFAULT_SETTINGS.brandKit.colors

describe('paletteIssues', () => {
  it('the house Brand Kit passes the palette checks', () => {
    expect(paletteIssues(house)).toEqual([])
  })

  it('names the roles when body text fails on the background', () => {
    const colors = { ...house, background: '#777777', surface: '#777777', textPrimary: '#808080' }
    expect(paletteIssues(colors).join(' ')).toMatch(/background/)
  })

  it('flags two chart series that are near the same colour', () => {
    const colors = { ...house, chartSeries: ['#c8553d', '#c9563e', '#2a9d8f'] }
    expect(paletteIssues(colors).some((issue) => issue.includes('chart'))).toBe(true)
  })

  it('flags a chart series that is too faint against the background', () => {
    const colors = {
      ...house,
      background: '#f4efe4',
      chartSeries: ['#c8553d', '#2a9d8f', '#f0ead8'],
    }
    const issues = paletteIssues(colors).join(' ')
    expect(issues).toMatch(/chart series/)
    expect(issues).toMatch(/#f0ead8/)
  })

  it('flags footage ink that does not reach 7:1 on black', () => {
    const colors = { ...house, textPrimary: '#444444', background: '#333333', surface: '#222222' }
    expect(paletteIssues(colors).join(' ')).toMatch(/footage/)
  })

  it('passes a light paper palette', () => {
    const colors = {
      ...house,
      background: '#f4efe4',
      surface: '#e8dfcc',
      textPrimary: '#2b2118',
      textSecondary: '#5c4d3c',
      chartSeries: ['#c8553d', '#2a7f8f', '#6b8f3a', '#8a5a9a'],
    }
    expect(paletteIssues(colors)).toEqual([])
  })
})
