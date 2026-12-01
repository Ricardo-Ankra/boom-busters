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
  topic: null,
  published: false,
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

  it('with no target disables the button, says why in visible text and shows no nudge', () => {
    render(<DemandNowCard projectId={PROJECT} model={model({ target: null })} />)
    expect(screen.getByRole('button', { name: 'Re-check demand' })).toBeDisabled()
    expect(screen.getByText("This project's research has no target keyword.")).toBeVisible()
    expect(screen.queryByText(/Re-check before you publish/)).not.toBeInTheDocument()
  })

  it('shows no nudge once the video is published, and keeps the button', () => {
    render(<DemandNowCard projectId={PROJECT} model={model({ published: true })} />)
    expect(screen.queryByText(/Re-check before you publish/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-check demand' })).toBeEnabled()
  })

  it('notes that research judged the topic total when the model carries one', () => {
    render(
      <DemandNowCard
        projectId={PROJECT}
        model={model({ checks: [CHECK], topic: { searches: 300_000, terms: 4 } })}
      />,
    )
    expect(
      screen.getByText(
        "Research judged demand on the topic's 4 terms (~300,000 a month); the re-check measures the target keyword alone.",
      ),
    ).toBeInTheDocument()
  })

  it('says VidIQ had no figures, not that it failed', () => {
    const none: DemandCheck = {
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: null,
      field: UENO_FIELD,
      skipped: ['demand: VidIQ had no figures'],
    }
    render(<DemandNowCard projectId={PROJECT} model={model({ checks: [none] })} />)
    expect(screen.getByText('Not re-checked: VidIQ had no figures')).toBeInTheDocument()
    expect(screen.queryByText(/VidIQ failed/)).not.toBeInTheDocument()
  })

  it('tells the owner when the action throws', async () => {
    recheckDemandAction.mockRejectedValue(new Error('network'))
    const user = userEvent.setup()
    render(<DemandNowCard projectId={PROJECT} model={model()} />)
    await user.click(screen.getByRole('button', { name: 'Re-check demand' }))
    await user.click(screen.getByRole('button', { name: 'Re-check now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The re-check did not finish. Reload to see whether it was saved before trying again.',
    )
    expect(refresh).not.toHaveBeenCalled()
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
