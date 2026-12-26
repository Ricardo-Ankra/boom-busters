import { DEFAULT_RESEARCH_THRESHOLDS, UENO_FIELD, UENO_TARGET } from '@boom-busters/schemas'
import type { DemandCheck } from '@boom-busters/schemas'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DemandNowModel } from '@/lib/demand-now'
import { FILM_ID, filmItem } from '@/lib/publish-item.fixture'
import { actions, refresh, resetActions } from './publish/test-actions'
import { bar, LIVE, show } from './publish/test-screen'
// After the line above: it is what stands in for the server actions.
import { DemandNowCard } from './demand-now-card'

beforeEach(resetActions)

const PROJECT = FILM_ID
const idle = { live: true, disabled: false, runner: { act: vi.fn(), busy: false, pressed: null } }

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
    render(<DemandNowCard {...idle} projectId={PROJECT} model={model()} />)
    expect(screen.getByText('Demand now')).toBeInTheDocument()
    expect(
      screen.getByText(/Research is \d+ days old\. Re-check before you publish\./),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-check demand' })).toBeEnabled()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('with a check shows both column heads, the note and the demand reason', () => {
    render(<DemandNowCard {...idle} projectId={PROJECT} model={model({ checks: [CHECK] })} />)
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
    render(<DemandNowCard {...idle} projectId={PROJECT} model={model({ target: null })} />)
    expect(screen.getByRole('button', { name: 'Re-check demand' })).toBeDisabled()
    expect(screen.getByText("This project's research has no target keyword.")).toBeVisible()
    expect(screen.queryByText(/Re-check before you publish/)).not.toBeInTheDocument()
  })

  it('shows no nudge once the video is published, and keeps the button', () => {
    render(<DemandNowCard {...idle} projectId={PROJECT} model={model({ published: true })} />)
    expect(screen.queryByText(/Re-check before you publish/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-check demand' })).toBeEnabled()
  })

  it('notes that research judged the topic total when the model carries one', () => {
    render(
      <DemandNowCard
        {...idle}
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
    render(<DemandNowCard {...idle} projectId={PROJECT} model={model({ checks: [none] })} />)
    expect(screen.getByText('Not re-checked: VidIQ had no figures')).toBeInTheDocument()
    expect(screen.queryByText(/VidIQ failed/)).not.toBeInTheDocument()
  })

  it('shows both skips and the not-checked lines', () => {
    const skipped: DemandCheck = {
      checkedAt: '2026-12-01T12:00:00Z',
      keyword: null,
      field: null,
      skipped: ['demand: credit cap', 'field check: credit cap'],
    }
    render(<DemandNowCard {...idle} projectId={PROJECT} model={model({ checks: [skipped] })} />)
    expect(screen.getByText('Skipped: demand: credit cap')).toBeInTheDocument()
    expect(screen.getByText('Skipped: field check: credit cap')).toBeInTheDocument()
    expect(screen.getByText('Not re-checked: credit cap')).toBeInTheDocument()
    expect(screen.getByText('Not checked: credit cap')).toBeInTheDocument()
  })

  /** On the page, where the bar asks: after upload it is one of the folded parts. */
  const onThePage = async () => {
    show([filmItem({ record: LIVE })], { demandNow: model({ published: true }) })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Re-check demand' }))
    expect(bar().getByRole('status')).toHaveTextContent(/about 10 VidIQ credits/)
    expect(actions.recheckDemandAction).not.toHaveBeenCalled()
    await userEvent.setup().click(bar().getByRole('button', { name: 'Re-check now' }))
  }

  it('asks in the bar, then calls the action once with the project id', async () => {
    actions.recheckDemandAction.mockResolvedValue({ ok: true, message: 'Measured again.' })
    await onThePage()
    expect(actions.recheckDemandAction).toHaveBeenCalledTimes(1)
    expect(actions.recheckDemandAction).toHaveBeenCalledWith(PROJECT)
    expect(await screen.findByText('Measured again.')).toBeInTheDocument()
    expect(refresh).toHaveBeenCalled()
  })

  it('says in the bar what the action refused', async () => {
    actions.recheckDemandAction.mockResolvedValue({ ok: false, error: 'Nothing was measured.' })
    await onThePage()
    expect(await bar().findByRole('alert')).toHaveTextContent('Nothing was measured.')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('tells the owner when the action throws', async () => {
    actions.recheckDemandAction.mockRejectedValue(new Error('network'))
    await onThePage()
    expect(await bar().findByRole('alert')).toHaveTextContent(
      'The re-check did not finish. Reload to see whether it was saved before trying again.',
    )
  })
})
