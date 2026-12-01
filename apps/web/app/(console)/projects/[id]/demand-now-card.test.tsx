import { DEFAULT_RESEARCH_THRESHOLDS, UENO_FIELD, UENO_TARGET } from '@boom-busters/schemas'
import type { DemandCheck } from '@boom-busters/schemas'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DemandNowModel } from '@/lib/demand-now'
import { DemandNowCard } from './demand-now-card'

const recheckDemandAction = vi.fn()
vi.mock('./demand-actions', () => ({
  recheckDemandAction: (...args: unknown[]) => recheckDemandAction(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

beforeEach(() => {
  vi.clearAllMocks()
  recheckDemandAction.mockResolvedValue({ ok: true, message: 'Demand re-checked.' })
})

const PROJECT = '01J0000000000000000000000A'

const CHECK: DemandCheck = {
  checkedAt: '2026-12-01T12:00:00Z',
  keyword: UENO_TARGET,
  field: UENO_FIELD,
  skipped: [],
}

const model = (overrides: Partial<DemandNowModel> = {}): DemandNowModel => ({
  target: 'ueno bank paraguay',
  then: {
    researchedAt: '2026-11-13T12:00:00Z',
    keyword: {
      keyword: 'ueno bank paraguay',
      volume: 77,
      competition: 50,
      overall: 66,
      estimatedMonthlySearch: 79_000,
      growthPct: 410,
    },
    field: null,
  },
  checks: [],
  thresholds: DEFAULT_RESEARCH_THRESHOLDS,
  ...overrides,
})

describe('DemandNowCard', () => {
  it('with no checks shows the nudge and the button, and no table', () => {
    render(<DemandNowCard projectId={PROJECT} model={model()} />)
    expect(screen.getByText('Demand now')).toBeInTheDocument()
    expect(
      screen.getByText(/Research is \d+ days old\. Re-check before you publish\./),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-check demand' })).toBeEnabled()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('with a check shows both column heads, the note and the demand reason', () => {
    render(<DemandNowCard projectId={PROJECT} model={model({ checks: [CHECK] })} />)
    expect(screen.getByRole('columnheader', { name: 'Then (13 Nov)' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Now (1 Dec)' })).toBeInTheDocument()
    expect(
      screen.getByText(
        'Research did not measure US searches, so Then shows worldwide figures only.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText(/US searches/, { selector: 'th' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').length).toBe(2)
  })

  it('disables the button with a title when there is no target', () => {
    render(<DemandNowCard projectId={PROJECT} model={model({ target: null })} />)
    const button = screen.getByRole('button', { name: 'Re-check demand' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('title', "This project's research has no target keyword.")
  })

  it('shows both skips and the not-checked lines', () => {
    const skipped: DemandCheck = {
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: null,
      field: null,
      skipped: ['demand: credit cap', 'field check: credit cap'],
    }
    render(<DemandNowCard projectId={PROJECT} model={model({ checks: [skipped] })} />)
    expect(screen.getByText('Skipped: demand: credit cap')).toBeInTheDocument()
    expect(screen.getByText('Skipped: field check: credit cap')).toBeInTheDocument()
    expect(screen.getByText('Not re-checked: credit cap')).toBeInTheDocument()
    expect(screen.getByText('Not checked: credit cap')).toBeInTheDocument()
  })

  it('calls the action once with the project id after the confirm', async () => {
    const user = userEvent.setup()
    render(<DemandNowCard projectId={PROJECT} model={model()} />)
    await user.click(screen.getByRole('button', { name: 'Re-check demand' }))
    expect(screen.getByText('About 10 VidIQ credits.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Re-check now' }))
    expect(recheckDemandAction).toHaveBeenCalledTimes(1)
    expect(recheckDemandAction).toHaveBeenCalledWith(PROJECT)
    expect(await screen.findByText('Demand re-checked.')).toBeInTheDocument()
    expect(refresh).toHaveBeenCalled()
  })

  it('shows an action error as an alert', async () => {
    recheckDemandAction.mockResolvedValue({ ok: false, error: 'Nothing was measured.' })
    const user = userEvent.setup()
    render(<DemandNowCard projectId={PROJECT} model={model()} />)
    await user.click(screen.getByRole('button', { name: 'Re-check demand' }))
    await user.click(screen.getByRole('button', { name: 'Re-check now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was measured.')
    expect(refresh).not.toHaveBeenCalled()
  })
})
