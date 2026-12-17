import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import type { Settings } from '@boom-busters/schemas'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PaintedThemeCard } from './painted-theme-card'

/**
 * "Match the painted look": one paid call, the proposal shown as current
 * against proposed, and Apply or Discard. Nothing is saved until Apply, and
 * Apply builds its patch from the settings as they are at the click.
 */

const CH = '01J00000000000000000000001'

const actions = vi.hoisted(() => ({ proposePaintedThemeAction: vi.fn() }))
vi.mock('./painted-theme-actions', () => actions)
vi.mock('./font-previews', () => ({
  loadFontPreviews: vi.fn(async () => {}),
  previewFamily: (family: string) => `BB Preview ${family}`,
}))

const BASE = DEFAULT_SETTINGS.brandKit
const PROPOSED_COLORS = {
  ...BASE.colors,
  background: '#f1e6d0',
  surface: '#e8dcc2',
  textPrimary: '#2b2118',
  chartSeries: ['#8a3b2a', '#2f5d62', '#c58b2b'],
  semantic: { collapse: '#8a3b2a', recovery: '#2f5d62' },
}

function result(over: Partial<{ issues: string[]; notes: string[]; guide: string | null }> = {}) {
  return {
    ok: true as const,
    result: {
      proposal: {
        colors: PROPOSED_COLORS,
        fonts: { heading: 'Fraunces', title: 'Fraunces', body: 'Nunito' },
        styleGuideMd: over.guide === undefined ? 'Painted edges.' : over.guide,
        why: 'The paper is warm.',
      },
      issues: over.issues ?? [],
      notes: over.notes ?? [],
    },
  }
}

const commit = vi.fn(async () => {})

function settingsWith(guide: string): Settings {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.motion.styleGuideMd = guide
  return settings
}

function card(settings: Settings, painted = true) {
  return (
    <PaintedThemeCard
      channelId={CH}
      settings={settings}
      saving={false}
      commit={commit}
      estimateUsd={0.04}
      painted={painted}
    />
  )
}

async function propose() {
  await userEvent.click(screen.getByRole('button', { name: /^Propose/ }))
  await screen.findByRole('button', { name: 'Apply' })
}

beforeEach(() => {
  vi.clearAllMocks()
  actions.proposePaintedThemeAction.mockResolvedValue(result())
})

describe('PaintedThemeCard', () => {
  it('is absent when the channel is not painted', () => {
    render(card(settingsWith(''), false))
    expect(screen.queryByText('Match the painted look')).not.toBeInTheDocument()
  })

  it('names the price on the Propose button', () => {
    render(card(settingsWith('')))
    expect(screen.getByRole('button', { name: 'Propose (from about $0.04)' })).toBeEnabled()
  })

  it('shows a swatch row per colour role and the fonts', async () => {
    render(card(settingsWith('')))
    await propose()
    expect(actions.proposePaintedThemeAction).toHaveBeenCalledWith(CH)
    for (const role of ['Background', 'Surface', 'Text', 'Secondary text', 'Primary', 'Accent']) {
      expect(screen.getByRole('row', { name: new RegExp(`^${role}\\b`) })).toBeInTheDocument()
    }
    expect(screen.getByRole('row', { name: /^Background/ })).toHaveTextContent('#f1e6d0')
    expect(screen.getByRole('row', { name: /^Heading/ })).toHaveTextContent('Fraunces')
    expect(screen.getByText('The paper is warm.')).toBeInTheDocument()
  })

  it('applies the proposed colours, the fonts and the paper ground, and clears the proposal', async () => {
    render(card(settingsWith('')))
    await propose()
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(commit).toHaveBeenCalledTimes(1)
    const [patch, next] = commit.mock.calls[0] as unknown as [
      { brandKit: Settings['brandKit']; motion?: Settings['motion'] },
      Settings,
    ]
    expect(patch.brandKit.colors.background).toBe('#f1e6d0')
    expect(patch.brandKit.look.graphicGround).toBe('paper')
    expect(patch.brandKit.typography.heading.family).toBe('Fraunces')
    expect(patch.brandKit.typography.body.family).toBe('Nunito')
    // An empty current guide: the box starts ticked, and the whole motion identity goes with it.
    expect(patch.motion?.styleGuideMd).toBe('Painted edges.')
    expect(patch.motion?.changeEveryMs).toBe(DEFAULT_SETTINGS.motion.changeEveryMs)
    expect(next.brandKit.colors.background).toBe('#f1e6d0')
    expect(screen.queryByText('The paper is warm.')).not.toBeInTheDocument()
  })

  it('leaves a hand-written style guide alone unless its box is ticked', async () => {
    render(card(settingsWith('Never bounce.')))
    await propose()
    const box = screen.getByRole('checkbox', { name: 'Replace the style guide' })
    expect(box).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    const [patch] = commit.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(patch).not.toHaveProperty('motion')
  })

  it('writes the new style guide when its box is ticked over a written one', async () => {
    render(card(settingsWith('Never bounce.')))
    await propose()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Replace the style guide' }))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    const [patch] = commit.mock.calls[0] as unknown as [{ motion: Settings['motion'] }]
    expect(patch.motion.styleGuideMd).toBe('Painted edges.')
  })

  it('hides the style guide box when the proposal has no guide', async () => {
    actions.proposePaintedThemeAction.mockResolvedValue(
      result({ guide: null, notes: ['The style guide came back too long, so it was left out.'] }),
    )
    render(card(settingsWith('')))
    await propose()
    expect(screen.queryByRole('checkbox', { name: 'Replace the style guide' })).toBeNull()
    expect(screen.getByText(/came back too long/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    const [patch] = commit.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(patch).not.toHaveProperty('motion')
  })

  it('keeps the current fonts when Change the fonts is unticked, and still changes the colours', async () => {
    render(card(settingsWith('')))
    await propose()
    const box = screen.getByRole('checkbox', { name: 'Change the fonts' })
    expect(box).toBeChecked()
    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    const [patch] = commit.mock.calls[0] as unknown as [{ brandKit: Settings['brandKit'] }]
    expect(patch.brandKit.typography).toEqual(BASE.typography)
    expect(patch.brandKit.colors.background).toBe('#f1e6d0')
  })

  it('disables Apply while the proposal still fails a colour check', async () => {
    actions.proposePaintedThemeAction.mockResolvedValue(
      result({ issues: ['Text on the paper edge is hard to read.'] }),
    )
    render(card(settingsWith('')))
    await userEvent.click(screen.getByRole('button', { name: /^Propose/ }))
    expect(await screen.findByText('Text on the paper edge is hard to read.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
  })

  it('reads the settings at the click: a change made after Propose outside the proposal survives', async () => {
    const view = render(card(settingsWith('')))
    await propose()
    const changed = settingsWith('')
    changed.brandKit.look.grainPreset = 'heavy'
    view.rerender(card(changed))
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    const [patch] = commit.mock.calls[0] as unknown as [{ brandKit: Settings['brandKit'] }]
    expect(patch.brandKit.look.grainPreset).toBe('heavy')
    expect(patch.brandKit.colors.background).toBe('#f1e6d0')
  })

  it('keeps the proposal on screen when the save fails, and drops it when the save works', async () => {
    render(card(settingsWith('')))
    await propose()
    commit.mockResolvedValueOnce(false as never)
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(screen.getByText('The paper is warm.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled()
    commit.mockResolvedValueOnce(true as never)
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.queryByText('The paper is warm.')).not.toBeInTheDocument())
  })

  it('discards without saving anything', async () => {
    render(card(settingsWith('')))
    await propose()
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(commit).not.toHaveBeenCalled()
    expect(screen.queryByText('The paper is warm.')).not.toBeInTheDocument()
  })

  it('shows a refusal in words and no proposal', async () => {
    actions.proposePaintedThemeAction.mockResolvedValue({
      ok: false,
      error: 'Upload a picture of the recurring character first.',
    })
    render(card(settingsWith('')))
    await userEvent.click(screen.getByRole('button', { name: /^Propose/ }))
    expect(
      await screen.findByText('Upload a picture of the recurring character first.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
  })

  it('disables the button and reads Proposing while the call runs', async () => {
    let finish: (value: ReturnType<typeof result>) => void = () => {}
    actions.proposePaintedThemeAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    render(card(settingsWith('')))
    await userEvent.click(screen.getByRole('button', { name: /^Propose/ }))
    expect(screen.getByRole('button', { name: 'Proposing...' })).toBeDisabled()
    finish(result())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument())
  })
})
