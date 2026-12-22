import type { ChannelCharacter, ImageLook } from '@boom-busters/schemas'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChannelCharacterCard } from './channel-character-card'

const saveChannelCharacterAction = vi.fn()
const drawCharacterCandidatesAction = vi.fn()
const chooseCharacterCandidateAction = vi.fn()
const drawThreeQuarterAction = vi.fn()
const removeChannelCharacterAction = vi.fn()
const createCharacterReferenceUploadAction = vi.fn()
const finaliseCharacterReferenceAction = vi.fn()
const describeCharacterAction = vi.fn()
const useReferenceAsFrontAction = vi.fn()
const removeCharacterReferenceAction = vi.fn()
const removeThreeQuarterAction = vi.fn()
vi.mock('./channel-character-actions', () => ({
  createCharacterReferenceUploadAction: (...a: unknown[]) =>
    createCharacterReferenceUploadAction(...a),
  finaliseCharacterReferenceAction: (...a: unknown[]) => finaliseCharacterReferenceAction(...a),
  describeCharacterAction: (...a: unknown[]) => describeCharacterAction(...a),
  useReferenceAsFrontAction: (...a: unknown[]) => useReferenceAsFrontAction(...a),
  removeCharacterReferenceAction: (...a: unknown[]) => removeCharacterReferenceAction(...a),
  removeThreeQuarterAction: (...a: unknown[]) => removeThreeQuarterAction(...a),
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

function character(
  photos: ChannelCharacter['photos'] = [],
  over: Partial<ChannelCharacter> = {},
): ChannelCharacter {
  return {
    id: CHARACTER_ID,
    channelId: CHANNEL_ID,
    name: 'Alex',
    role: 'the viewer',
    identityString: 'late twenties, soft jumper',
    guardrail: '',
    photos,
    reference: null,
    ...over,
  }
}

const REF_HASH = 'e'.repeat(64)
const reference = {
  r2Key: `boom-busters/channels/${CHANNEL_ID}/characters/${CHARACTER_ID}/reference/${REF_HASH}.jpg`,
  contentHash: REF_HASH,
  mimeType: 'image/jpeg' as const,
  width: 800,
  height: 1000,
  view: 'front' as const,
  origin: 'uploaded' as const,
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
    photoUrls?: Record<string, string | null>
    styleLook?: ImageLook
  } = {},
) {
  return render(
    <ChannelCharacterCard
      channelId={CHANNEL_ID}
      character={over.character === undefined ? character() : over.character}
      photoUrls={over.photoUrls ?? {}}
      disabled={over.disabled ?? false}
      castMode={over.castMode ?? 'invented'}
      {...(over.styleLook ? { styleLook: over.styleLook } : {})}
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
    // Once there is one, the button redraws it and a second button removes it.
    expect(screen.getByRole('button', { name: 'Redraw the three-quarter view' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove the three-quarter view' })).toBeTruthy()
  })

  it('removes the three-quarter view and keeps the front', async () => {
    const both = character([photo('front', 'a'.repeat(64)), photo('three-quarter', 'b'.repeat(64))])
    removeThreeQuarterAction.mockResolvedValue({
      ok: true,
      character: character([photo('front', 'a'.repeat(64))]),
      photoUrls: { ['a'.repeat(64)]: 'https://r2/a' },
    })
    renderCard({
      character: both,
      photoUrls: { ['a'.repeat(64)]: 'https://r2/a', ['b'.repeat(64)]: 'https://r2/b' },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Remove the three-quarter view' }))
    expect(removeThreeQuarterAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Draw the three-quarter view' })).toBeTruthy(),
    )
    expect(screen.queryByRole('button', { name: 'Remove the three-quarter view' })).toBeNull()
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
    expect(saveChannelCharacterAction).toHaveBeenCalledWith(CHANNEL_ID, {
      name: 'Sam',
      identityString: 'late twenties, soft jumper',
      guardrail: '',
    })
    await waitFor(() => expect(screen.getByText('Sam')).toBeTruthy())
  })

  it('starts with an Add character button when the channel has none', async () => {
    renderCard({ character: null })
    expect(screen.queryByRole('button', { name: 'Draw candidates' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add character' }))
    const form = screen.getByRole('group', { name: 'Character details' })
    expect(within(form).getByLabelText('Name')).toBeTruthy()
  })

  it('asks for no role, and says what the name is for (decision 533)', async () => {
    renderCard()
    expect(screen.queryByText('the viewer')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.queryByLabelText('Role')).toBeNull()
    expect(screen.getByText('The planner uses it to mark which shots show them.')).toBeTruthy()
  })

  it('saves a new character with only a name', async () => {
    saveChannelCharacterAction.mockResolvedValue({
      ok: true,
      character: character([], { identityString: '' }),
      photoUrls: {},
    })
    renderCard({ character: null })
    await userEvent.click(screen.getByRole('button', { name: 'Add character' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Alex')
    const save = screen.getByRole('button', { name: 'Save character' }) as HTMLButtonElement
    expect(save.disabled).toBe(false)
    await userEvent.click(save)
    expect(saveChannelCharacterAction).toHaveBeenCalledWith(CHANNEL_ID, {
      name: 'Alex',
      identityString: '',
      guardrail: '',
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload picture' })).toBeTruthy())
  })

  it('takes a picture in the new-character form and uploads it once the save made the character', async () => {
    saveChannelCharacterAction.mockResolvedValue({
      ok: true,
      character: character([], { identityString: '' }),
      photoUrls: {},
    })
    createCharacterReferenceUploadAction.mockResolvedValue({ ok: true, url: 'https://r2/put' })
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    finaliseCharacterReferenceAction.mockResolvedValue({
      ok: true,
      character: character([], { identityString: 'forties, round face, bald', reference }),
      photoUrls: { [REF_HASH]: 'https://r2.example/ref.jpg' },
    })
    renderCard({ character: null })
    await userEvent.click(screen.getByRole('button', { name: 'Add character' }))
    const form = screen.getByRole('group', { name: 'Character details' })
    expect(within(form).getByRole('button', { name: 'Upload picture' })).toBeTruthy()
    await userEvent.type(within(form).getByLabelText('Name'), 'Alex')
    const file = new File([new Uint8Array([1, 2, 3])], 'alex.png', { type: 'image/png' })
    await userEvent.upload(within(form).getByLabelText('Picture'), file)
    expect(within(form).getByText('alex.png')).toBeTruthy()
    expect(within(form).getByRole('button', { name: 'Choose another picture' })).toBeTruthy()
    // Nothing goes up before the character exists.
    expect(createCharacterReferenceUploadAction).not.toHaveBeenCalled()
    await userEvent.click(within(form).getByRole('button', { name: 'Save character' }))
    await waitFor(() => expect(screen.getByText('Look: forties, round face, bald')).toBeTruthy())
    expect(createCharacterReferenceUploadAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      CHARACTER_ID,
      expect.objectContaining({ mimeType: 'image/png', fileSize: 3 }),
    )
    expect(finaliseCharacterReferenceAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      CHARACTER_ID,
      expect.objectContaining({ mimeType: 'image/png' }),
    )
    vi.unstubAllGlobals()
  })

  it('uploads nothing when the form picture is cleared, or the save is refused', async () => {
    saveChannelCharacterAction.mockResolvedValueOnce({ ok: false, error: 'Name is taken.' })
    renderCard({ character: null })
    await userEvent.click(screen.getByRole('button', { name: 'Add character' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Alex')
    const file = new File([new Uint8Array([1, 2, 3])], 'alex.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Picture'), file)
    await userEvent.click(screen.getByRole('button', { name: 'Save character' }))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Could not save the character' }),
      ),
    )
    // The form stays open with the picture still chosen.
    expect(screen.getByText('alex.png')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Clear picture' }))
    expect(screen.queryByText('alex.png')).toBeNull()
    saveChannelCharacterAction.mockResolvedValueOnce({
      ok: true,
      character: character([], { identityString: '' }),
      photoUrls: {},
    })
    await userEvent.click(screen.getByRole('button', { name: 'Save character' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy())
    expect(createCharacterReferenceUploadAction).not.toHaveBeenCalled()
  })

  it('drops a chosen picture on Cancel', async () => {
    renderCard()
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const file = new File([new Uint8Array([1, 2, 3])], 'alex.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Picture'), file)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.queryByText('alex.png')).toBeNull()
    expect(screen.getByRole('button', { name: 'Upload picture' })).toBeTruthy()
  })

  it('offers only Upload picture until there is a picture', () => {
    renderCard()
    expect(screen.getByRole('button', { name: 'Upload picture' })).toBeTruthy()
    for (const name of ['Describe again', 'Use my picture as is', 'Remove picture']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByText('No picture yet')).toBeTruthy()
  })

  it('keeps Draw candidates disabled with neither a picture nor a look', () => {
    renderCard({ character: character([], { identityString: '' }) })
    expect(
      (screen.getByRole('button', { name: 'Draw candidates' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('with a picture shows it, enables Draw candidates without a look, and offers its buttons', () => {
    renderCard({
      character: character([], { identityString: '', reference }),
      photoUrls: { [REF_HASH]: 'https://r2.example/ref.jpg' },
    })
    expect(screen.getByAltText('Alex, your picture').getAttribute('src')).toBe(
      'https://r2.example/ref.jpg',
    )
    expect(
      (screen.getByRole('button', { name: 'Draw candidates' }) as HTMLButtonElement).disabled,
    ).toBe(false)
    for (const name of [
      'Replace picture',
      'Describe again',
      'Use my picture as is',
      'Remove picture',
    ]) {
      expect(screen.getByRole('button', { name })).toBeTruthy()
    }
  })

  it('uploads a picture and shows the look written from it', async () => {
    createCharacterReferenceUploadAction.mockResolvedValue({ ok: true, url: 'https://r2/put' })
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    finaliseCharacterReferenceAction.mockResolvedValue({
      ok: true,
      character: character([], { identityString: 'forties, round face, bald', reference }),
      photoUrls: { [REF_HASH]: 'https://r2.example/ref.jpg' },
    })
    renderCard()
    const file = new File([new Uint8Array([1, 2, 3])], 'alex.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Picture of Alex'), file)
    await waitFor(() => expect(screen.getByText('Look: forties, round face, bald')).toBeTruthy())
    expect(createCharacterReferenceUploadAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      CHARACTER_ID,
      expect.objectContaining({ mimeType: 'image/png', fileSize: 3 }),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'https://r2/put',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(finaliseCharacterReferenceAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      CHARACTER_ID,
      expect.objectContaining({ mimeType: 'image/png' }),
    )
    vi.unstubAllGlobals()
  })

  it('says so when the picture is saved but the look could not be written', async () => {
    createCharacterReferenceUploadAction.mockResolvedValue({ ok: true, url: 'https://r2/put' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 })),
    )
    finaliseCharacterReferenceAction.mockResolvedValue({
      ok: true,
      character: character([], { reference }),
      photoUrls: {},
      warning: 'The look could not be written from the picture: no key',
    })
    renderCard()
    const file = new File([new Uint8Array([1])], 'alex.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Picture of Alex'), file)
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'The look could not be written from the picture: no key',
          variant: 'error',
        }),
      ),
    )
    vi.unstubAllGlobals()
  })

  it('uses the picture as is, and removes it, through their buttons', async () => {
    useReferenceAsFrontAction.mockResolvedValue({
      ok: true,
      character: character([{ ...reference, r2Key: 'k' }], { reference }),
      photoUrls: { [REF_HASH]: 'https://r2.example/ref.jpg' },
    })
    removeCharacterReferenceAction.mockResolvedValue({
      ok: true,
      character: character([{ ...reference, r2Key: 'k' }]),
      photoUrls: { [REF_HASH]: 'https://r2.example/ref.jpg' },
    })
    renderCard({ character: character([], { reference }) })
    await userEvent.click(screen.getByRole('button', { name: 'Use my picture as is' }))
    expect(useReferenceAsFrontAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    await waitFor(() => expect(screen.getByAltText('Alex, front view')).toBeTruthy())
    await userEvent.click(screen.getByRole('button', { name: 'Remove picture' }))
    expect(removeCharacterReferenceAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload picture' })).toBeTruthy())
  })

  it('says why when the upload throws, rather than ignoring the click', async () => {
    createCharacterReferenceUploadAction.mockResolvedValue({ ok: true, url: 'https://r2/put' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    renderCard()
    const file = new File([new Uint8Array([1])], 'alex.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Picture of Alex'), file)
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Could not upload the picture',
          description: 'The request never reached the server. Try again.',
          variant: 'error',
        }),
      ),
    )
    expect(finaliseCharacterReferenceAction).not.toHaveBeenCalled()
    expect(
      (screen.getByRole('button', { name: 'Upload picture' }) as HTMLButtonElement).disabled,
    ).toBe(false)
    vi.unstubAllGlobals()
  })

  it('clears faces drawn from the old picture when a new one is uploaded', async () => {
    drawCharacterCandidatesAction.mockResolvedValue({
      ok: true,
      candidates: [candidate(1), candidate(2), candidate(3)],
    })
    createCharacterReferenceUploadAction.mockResolvedValue({ ok: true, url: 'https://r2/put' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 })),
    )
    finaliseCharacterReferenceAction.mockResolvedValue({
      ok: true,
      character: character([], { reference }),
      photoUrls: {},
    })
    renderCard({ character: character([], { reference }) })
    await userEvent.click(screen.getByRole('button', { name: 'Draw candidates' }))
    expect(await screen.findAllByRole('button', { name: /Use candidate/ })).toHaveLength(3)
    const file = new File([new Uint8Array([1])], 'b.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Picture of Alex'), file)
    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: /Use candidate/ })).toHaveLength(0),
    )
    vi.unstubAllGlobals()
  })

  it('describes again from the picture', async () => {
    describeCharacterAction.mockResolvedValue({
      ok: true,
      character: character([], { identityString: 'a new look', reference }),
      photoUrls: {},
    })
    renderCard({ character: character([], { reference }) })
    await userEvent.click(screen.getByRole('button', { name: 'Describe again' }))
    expect(describeCharacterAction).toHaveBeenCalledWith(CHANNEL_ID, CHARACTER_ID)
    await waitFor(() => expect(screen.getByText('Look: a new look')).toBeTruthy())
  })

  it('disables every button on an archived channel', () => {
    renderCard({ disabled: true })
    for (const name of ['Edit', 'Upload picture', 'Draw candidates', 'Remove']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    }
  })

  describe('the older-style badge', () => {
    const BADGE = 'Drawn in an older style'
    const paintedLook: ImageLook = {
      medium: 'painting',
      styleLine: 'Soft gouache.',
      stylePicture: {
        r2Key: 'boom-busters/channels/c/style/p.png',
        contentHash: 'p'.repeat(64),
        mimeType: 'image/png',
        width: 1,
        height: 1,
      },
    }
    const uploadedFront = { ...photo('front', 'u'.repeat(64)), origin: 'uploaded' as const }

    it('flags a generated three-quarter view whose key is old, and only that one', () => {
      renderCard({
        character: character(
          [uploadedFront, { ...photo('three-quarter', 'b'.repeat(64)), styleKey: 'old:1' }],
          { reference },
        ),
        styleLook: paintedLook,
        photoUrls: { ['b'.repeat(64)]: 'https://r2/b' },
      })
      expect(screen.getAllByText(BADGE)).toHaveLength(1)
      const flagged = screen.getByText(BADGE).closest('div')!
      expect(within(flagged).getByAltText('Alex, three-quarter view')).toBeTruthy()
    })

    it('never flags the uploaded front or the reference, even with no key', () => {
      renderCard({
        character: character([uploadedFront], { reference }),
        styleLook: paintedLook,
      })
      expect(screen.queryByText(BADGE)).toBeNull()
    })

    it('shows no badge on a photograph look, or when no look is given', () => {
      const old = character([{ ...photo('three-quarter', 'b'.repeat(64)), styleKey: 'old:1' }])
      renderCard({ character: old, styleLook: { medium: 'photograph' } })
      expect(screen.queryByText(BADGE)).toBeNull()
      renderCard({ character: old })
      expect(screen.queryByText(BADGE)).toBeNull()
    })
  })
})
