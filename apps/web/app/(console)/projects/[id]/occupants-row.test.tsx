import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OccupantsRow } from './occupants-row'

const actions = vi.hoisted(() => ({ editBriefAction: vi.fn(async () => ({ ok: true })) }))
vi.mock('./visuals-actions', () => actions)

const act = vi.fn(
  async (_slot: string, run: () => Promise<{ ok: boolean }>, _success: string, _press?: string) =>
    run(),
)

describe('OccupantsRow', () => {
  beforeEach(() => vi.clearAllMocks())

  it('toggles occupants in shot on through editBriefAction', async () => {
    render(<OccupantsRow slotId="s1" projectId="p1" occupants={false} busy={false} act={act} />)
    const toggle = screen.getByRole('button', { name: 'Occupants in shot' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle)
    expect(actions.editBriefAction).toHaveBeenCalledWith('p1', 's1', { occupants: true })
    expect(act.mock.calls[0]![2]).toMatch(/Fetch this shot again/)
  })

  it('shows the toggle pressed and turns occupants off', async () => {
    render(<OccupantsRow slotId="s1" projectId="p1" occupants busy={false} act={act} />)
    const toggle = screen.getByRole('button', { name: 'Occupants in shot' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(toggle)
    expect(actions.editBriefAction).toHaveBeenCalledWith('p1', 's1', { occupants: false })
  })

  it('is held while the slot is busy', () => {
    render(<OccupantsRow slotId="s1" projectId="p1" occupants={false} busy act={act} />)
    expect(screen.getByRole('button', { name: 'Occupants in shot' })).toBeDisabled()
  })
})
