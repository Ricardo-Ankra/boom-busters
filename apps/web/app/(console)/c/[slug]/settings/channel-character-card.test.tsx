import type { ChannelCharacter } from '@boom-busters/schemas'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChannelCharacterCard } from './channel-character-card'

const saveChannelCharacterAction = vi.fn()
const drawCharacterCandidatesAction = vi.fn()
const chooseCharacterCandidateAction = vi.fn()
const drawThreeQuarterAction = vi.fn()
const removeChannelCharacterAction = vi.fn()
vi.mock('./channel-character-actions', () => ({
  saveChannelCharacterAction: (...a: unknown[]) => saveChannelCharacterAction(...a),
  drawCharacterCandidatesAction: (...a: unknown[]) => drawCharacterCandidatesAction(...a),
  chooseCharacterCandidateAction: (...a: unknown[]) => chooseCharacterCandidateAction(...a),
  drawThreeQuarterAction: (...a: unknown[]) => drawThreeQuarterAction(...a),
  removeChannelCharacterAction: (...a: unknown[]) => removeChannelCharacterAction(...a),
}))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const CHANNEL_ID = '01J00000000000000000000002'
const CHARACTER_ID = '01J00000000000000000000077'

const photo = (view: 'front' | 'three-quarter', hash: string) => ({
  r2Key: `boom-busters/channels/${CHANNEL_ID}/characters/${CHARACTER_ID}/${hash}.png`,
  contentHash: hash,
  mimeType: 'image/png' as const,
  width: 1024,
  height: 1024,
  view,
  origin: 'generated' as const,
})

function character(photos: ChannelCharacter['photos'] = []): ChannelCharacter {
  return {
    id: CHARACTER_ID,
    channelId: CHANNEL_ID,
    name: 'Alex',
    role: 'You, the viewer',
    identityString: 'late twenties, soft jumper',
    guardrail: '',
    photos,
  }
}

const candidate = (n: number) => ({
  id: `mock-${n}`,
  provider: 'google',
  kind: 'image' as const,
  sourceUrl: `data:image/svg+xml;base64,AAA${n}`,
  thumbUrl: `data:image/svg+xml;base64,AAA${n}`,
  width: 1024,
  height: 1024,
  licence: '[mock] Generated',
  summary: `Candidate ${n}`,
})

function renderCard(
  over: {
    character?: ChannelCharacter | null
    disabled?: boolean
    castMode?: 'real' | 'invented'
  } = {},
) {
  return render(
    <ChannelCharacterCard
      channelId={CHANNEL_ID}
      character={over.character === undefined ? character() : over.character}
      photoUrls={{}}
      disabled={over.disabled ?? false}
      castMode={over.castMode ?? 'invented'}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ChannelCharacterCard', () => {
  it('says what the card is for', () => {
    renderCard()
    expect(screen.getByText('Recurring character')).toBeTruthy()
    expect(
      screen.getByText(
        'Shown wherever the narration means you. Drawn once for the channel; every new film gets a copy.',
      ),
    ).toBeTruthy()
  })

  it('on a real-cast channel shows one plain line and no controls', () => {
    renderCard({ castMode: 'real' })
    expect(screen.getByText('Used only when Cast is Invented characters.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText(/every new film gets a copy/)).toBeNull()
  })

  it('offers Edit, Draw candidates, Draw the three-quarter view and Remove as buttons', () => {
    renderCard()
    for (const name of ['Edit', 'Draw candidates', 'Draw the three-quarter view', 'Remove']) {
      expect(screen.getByRole('button', { name })).toBeTruthy()
    }
  })

  it('keeps Draw the three-quarter view disabled until a front exists', () => {
    renderCard()
    expect(
      (screen.getByRole('button', { name: 'Draw the three-quarter view' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('enables the three-quarter view once there is a front, and draws it', async () => {
    const front = character([photo('front', 'a'.repeat(64))])
    drawThreeQuarterAction.mockResolvedValue({
      ok: true,
      character: character([...front.photos, photo('three-quarter', 'b'.repeat(64))]),
      photoUrls: { ['a'.repeat(64)]: 'https://r2/a', ['b'.repeat(64)]: 'https://r2/b' },
    })
    renderCard({ character: front })
    const button = screen.getByRole('button', { name: 'Draw the three-quarter view' })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    await userEvent.click(button)
    expect(drawThreeQuarterAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    await waitFor(() => expect(screen.getByAltText('Alex, three-quarter view')).toBeTruthy())
  })

  it('draws candidates, and choosing one shows it as the front', async () => {
    drawCharacterCandidatesAction.mockResolvedValue({
      ok: true,
      candidates: [candidate(1), candidate(2), candidate(3)],
    })
    chooseCharacterCandidateAction.mockResolvedValue({
      ok: true,
      character: character([photo('front', 'c'.repeat(64))]),
      photoUrls: { ['c'.repeat(64)]: 'https://r2.example/front.png' },
    })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Draw candidates' }))
    expect(drawCharacterCandidatesAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    const choices = await screen.findAllByRole('button', { name: /Use candidate/ })
    expect(choices).toHaveLength(3)

    await userEvent.click(choices[1]!)
    expect(chooseCharacterCandidateAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      CHARACTER_ID,
      expect.objectContaining({ sourceUrl: candidate(2).sourceUrl, width: 1024, height: 1024 }),
    )
    const front = await screen.findByAltText('Alex, front view')
    expect(front.getAttribute('src')).toBe('https://r2.example/front.png')
    expect(screen.queryAllByRole('button', { name: /Use candidate/ })).toHaveLength(0)
  })

  it('limits the text fields to what the schema accepts, so a save cannot be unreadable', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Name').getAttribute('maxlength')).toBe('120')
    expect(screen.getByLabelText('Role').getAttribute('maxlength')).toBe('200')
    expect(screen.getByLabelText('Look').getAttribute('maxlength')).toBe('600')
    expect(screen.getByLabelText('Never show').getAttribute('maxlength')).toBe('600')
  })

  it('tells the owner why a draw failed', async () => {
    drawCharacterCandidatesAction.mockResolvedValue({ ok: false, error: 'No key stored.' })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Draw candidates' }))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'No key stored.', variant: 'error' }),
      ),
    )
  })

  it('asks to confirm before removing, with a visible button', async () => {
    removeChannelCharacterAction.mockResolvedValue({ ok: true })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(removeChannelCharacterAction).not.toHaveBeenCalled()
    const confirm = screen.getByRole('button', { name: 'Remove character' })
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    await userEvent.click(confirm)
    expect(removeChannelCharacterAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add character' })).toBeTruthy())
  })

  it('saves the description from the Edit form', async () => {
    saveChannelCharacterAction.mockResolvedValue({
      ok: true,
      character: { ...character(), name: 'Sam' },
      photoUrls: {},
    })
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const name = screen.getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Sam')
    await userEvent.click(screen.getByRole('button', { name: 'Save character' }))
    expect(saveChannelCharacterAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      expect.objectContaining({ name: 'Sam', role: 'You, the viewer' }),
    )
    await waitFor(() => expect(screen.getByText('Sam')).toBeTruthy())
  })

  it('starts with an Add character button when the channel has none', async () => {
    renderCard({ character: null })
    expect(screen.queryByRole('button', { name: 'Draw candidates' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add character' }))
    const form = screen.getByRole('group', { name: 'Character details' })
    expect(within(form).getByLabelText('Name')).toBeTruthy()
  })

  it('disables every button on an archived channel', () => {
    renderCard({ disabled: true })
    for (const name of ['Edit', 'Draw candidates', 'Remove']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    }
  })
})
