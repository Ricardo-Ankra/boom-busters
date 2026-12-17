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
      semantic: { collapse: '#b3261e', recovery: '#1f6f64' },
    }
    expect(paletteIssues(colors)).toEqual([])
  })

  it('flags textPrimary that does not read on the background even when another ink would', () => {
    const colors = { ...house, background: '#f4efe4', surface: '#ffffff', textPrimary: '#b0a89a' }
    expect(paletteIssues(colors).join(' ')).toMatch(/textPrimary \(#b0a89a\) on the background/)
  })

  it('flags textPrimary that reads on the background but not on the darker paper edge', () => {
    const colors = { ...house, background: '#808080', surface: '#808080', textPrimary: '#000000' }
    const issues = paletteIssues(colors).join(' ')
    expect(issues).not.toMatch(/textPrimary \(#000000\) on the background/)
    expect(issues).toMatch(/textPrimary \(#000000\) on the paper edge/)
  })

  it('flags a semantic colour that is faint on the background', () => {
    const colors = {
      ...house,
      background: '#f4efe4',
      semantic: { collapse: '#f0e0d0', recovery: '#1f6f64' },
    }
    const issues = paletteIssues(colors).join(' ')
    expect(issues).toMatch(/semantic\.collapse \(#f0e0d0\)/)
    expect(issues).not.toMatch(/semantic\.recovery/)
  })
})
