import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SlotCandidate } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UploadDetails } from './upload-details'

const actions = vi.hoisted(() => ({ saveUploadDetailsAction: vi.fn(async () => ({ ok: true })) }))
vi.mock('./visuals-actions', () => actions)

const act = vi.fn(
  async (_slot: string, run: () => Promise<{ ok: boolean }>, _success: string, _press?: string) =>
    run(),
)

const upload = (over: Partial<SlotCandidate> = {}): SlotCandidate => ({
  id: 'upload-abc',
  provider: 'upload',
  kind: 'image',
  sourceUrl: 'upload://abc',
  licence: 'Uploaded by owner',
  chosen: true,
  ...over,
})

const show = (candidate: SlotCandidate) =>
  render(<UploadDetails slotId="s1" projectId="p1" candidate={candidate} busy={false} act={act} />)

describe('UploadDetails', () => {
  beforeEach(() => vi.clearAllMocks())

  it('asks whose footage it is, and nothing more for the owner’s own', async () => {
    show(upload())
    const save = screen.getByRole('button', { name: 'Save footage details' })
    expect(save).toBeDisabled()
    await userEvent.selectOptions(screen.getByLabelText('Whose footage is this?'), 'own')
    expect(screen.queryByLabelText('Link to the original')).toBeNull()
    await userEvent.click(save)
    expect(actions.saveUploadDetailsAction).toHaveBeenCalledWith('p1', 's1', 'upload-abc', {
      rights: { basis: 'own', sourceUrl: undefined, owner: undefined, reason: undefined },
      sound: null,
    })
  })

  it('takes the source, the owner and the reason for a news clip, with its sound', async () => {
    show(upload({ kind: 'video', durationMs: 60_000 }))
    await userEvent.selectOptions(screen.getByLabelText('Whose footage is this?'), 'commentary')
    await userEvent.type(screen.getByLabelText('Link to the original'), 'https://example.com/a')
    await userEvent.type(
      screen.getByLabelText('Who made it, as the film credits them'),
      'France 24',
    )
    await userEvent.type(
      screen.getByLabelText('What does the narration say about it?'),
      'It answers the claim',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Play with its own sound' }))
    await userEvent.clear(screen.getByLabelText('Start at (seconds)'))
    await userEvent.type(screen.getByLabelText('Start at (seconds)'), '12.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save footage details' }))
    expect(actions.saveUploadDetailsAction).toHaveBeenCalledWith('p1', 's1', 'upload-abc', {
      rights: {
        basis: 'commentary',
        sourceUrl: 'https://example.com/a',
        owner: 'France 24',
        reason: 'It answers the claim',
      },
      sound: { fromMs: 12_500, durationMs: 8_000, subtitle: undefined },
    })
  })

  it('starts from the address a pasted picture came from', async () => {
    show(upload({ sourceUrl: 'https://example.com/photo.jpg' }))
    await userEvent.selectOptions(screen.getByLabelText('Whose footage is this?'), 'open')
    expect(screen.getByLabelText('Link to the original')).toHaveValue(
      'https://example.com/photo.jpg',
    )
  })

  it('folds to one line once answered, and opens again to edit', async () => {
    show(
      upload({
        kind: 'video',
        rights: { basis: 'press', sourceUrl: 'https://example.com/p', owner: 'Mistral AI' },
        sound: { fromMs: 2_000, durationMs: 6_000 },
      }),
    )
    expect(
      screen.getByText('Company press material · Mistral AI · heard for 6 s from 2 s'),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Edit source and sound' }))
    expect(screen.getByLabelText('Whose footage is this?')).toHaveValue('press')
  })

  it('opens on what is stored, not on an edit that was cancelled', async () => {
    const press = {
      basis: 'press' as const,
      sourceUrl: 'https://example.com/p',
      owner: 'Mistral AI',
    }
    show(upload({ kind: 'video', rights: press }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit source and sound' }))
    await userEvent.type(screen.getByLabelText('Who made it, as the film credits them'), ' x')
    await userEvent.click(screen.getByRole('button', { name: 'Play with its own sound' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit source and sound' }))
    expect(screen.getByLabelText('Who made it, as the film credits them')).toHaveValue('Mistral AI')
    expect(screen.getByRole('button', { name: 'Play with its own sound' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('shows an answer that arrived from another card with the same file', async () => {
    const { rerender } = show(upload())
    const answered = upload({
      rights: { basis: 'press', sourceUrl: 'https://example.com/p', owner: 'Mistral AI' },
    })
    rerender(
      <UploadDetails slotId="s1" projectId="p1" candidate={answered} busy={false} act={act} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Edit source' }))
    expect(screen.getByLabelText('Whose footage is this?')).toHaveValue('press')
    expect(screen.getByRole('button', { name: 'Save footage details' })).toBeEnabled()
  })

  it('sends only what the chosen answer asks for', async () => {
    show(upload())
    const basis = screen.getByLabelText('Whose footage is this?')
    await userEvent.selectOptions(basis, 'press')
    await userEvent.type(screen.getByLabelText('Link to the original'), 'nonsense')
    await userEvent.selectOptions(basis, 'own')
    await userEvent.click(screen.getByRole('button', { name: 'Save footage details' }))
    expect(actions.saveUploadDetailsAction).toHaveBeenCalledWith(
      'p1',
      's1',
      'upload-abc',
      expect.objectContaining({
        rights: { basis: 'own', sourceUrl: undefined, owner: undefined, reason: undefined },
      }),
    )
  })

  it('offers no sound on a picture or on a reused clip', () => {
    const { unmount } = show(upload())
    expect(screen.queryByRole('button', { name: 'Play with its own sound' })).toBeNull()
    unmount()
    show(upload({ kind: 'video', reusedFrom: { slotId: '01HQ00000000000000000000M1' } }))
    expect(screen.queryByRole('button', { name: 'Play with its own sound' })).toBeNull()
  })
})
