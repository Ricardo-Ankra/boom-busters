import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CastMember, Notice } from '@boom-busters/schemas'
import { CastCard } from './cast-card'

const actions = vi.hoisted(() => ({
  addCastMemberAction: vi.fn(),
  addCastPhotoFromUrlAction: vi.fn(),
  updateCastMemberAction: vi.fn(),
  paintCastMemberAction: vi.fn(),
  removeCastMemberAction: vi.fn(),
  createCastPhotoUploadAction: vi.fn(),
  finaliseCastPhotoAction: vi.fn(),
  removeCastPhotoAction: vi.fn(),
  describeCastMemberAction: vi.fn(),
  restoreCastFromBookAction: vi.fn(),
  generateCastPortraitAction: vi.fn(),
  chooseCastPortraitAction: vi.fn(),
  addCharacterAction: vi.fn(),
  redrawPortraitsAction: vi.fn(),
  keepRedrawnPortraitAction: vi.fn(),
}))
vi.mock('./cast-actions', () => actions)

/**
 * The real converter needs a browser decoder jsdom does not have, so it is
 * replaced by one that renames an AVIF and leaves everything else alone.
 * What the card is on the hook for is using what it hands back.
 */
vi.mock('@/lib/client-image', () => ({
  readImageSize: async () => ({ width: 0, height: 0 }),
  toUploadableImage: async (file: File) =>
    file.type === 'image/avif'
      ? {
          ok: true,
          file: new File([new Uint8Array([9, 9, 9, 9])], 'converted.jpg', { type: 'image/jpeg' }),
        }
      : { ok: true, file },
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))
// The notice's Dismiss is a server action whose module loads next-auth,
// which cannot load under jsdom.
vi.mock('@/app/(console)/notice-actions', () => ({ dismissNoticeAction: vi.fn() }))

const PROJECT = '01J0000000000000000000000A'
const MEMBER = '01J0000000000000000000000B'

const emad: CastMember = {
  id: MEMBER,
  projectId: PROJECT,
  name: 'Emad Mostaque',
  role: 'Founder and former CEO, Stability AI',
  identityString: 'Emad Mostaque, founder: oval face, short dark hair, close-cropped beard',
  guardrail: 'never in handcuffs',
  kind: 'real',
  photos: [
    {
      r2Key: 'boom-busters/cast/p/aaa.jpg',
      contentHash: 'aaa',
      mimeType: 'image/jpeg',
      width: 1200,
      height: 1600,
      view: 'front',
      origin: 'uploaded',
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true })
  actions.createCastPhotoUploadAction.mockResolvedValue({
    ok: true,
    url: 'https://r2.example/put',
    key: 'k',
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 200 })),
  )
})

describe('CastCard', () => {
  it('offers to restore the people the book still names after they were removed (decision 291)', async () => {
    render(
      <CastCard
        projectId={PROJECT}
        members={[]}
        photoUrls={{}}
        restorable={['Emad Mostaque', 'Prem Akkaraju']}
      />,
    )
    expect(
      screen.getByText("Removed, but still in the Director's Book: Emad Mostaque, Prem Akkaraju."),
    ).toBeInTheDocument()
    // Restore is not the only way on: a new cast comes from the other redraft (decision 550).
    expect(
      screen.getByText(
        'Restore brings back the same people. For new ones, press Redraft with a new cast and sets on the Direction card.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Restore 2 from the book' }))
    expect(actions.restoreCastFromBookAction).toHaveBeenCalledWith(PROJECT)
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: 'Restored 2 from the book. Press Re-plan shot list for the plan to use them.',
      }),
    )
  })

  it('offers no restore when the book names no one removed', () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} restorable={[]} />)
    expect(screen.queryByRole('button', { name: /from the book/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Redraft with a new cast and sets/)).not.toBeInTheDocument()
  })

  it('collapses to faces and names, and opens for editing', async () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{ aaa: 'https://img/aaa' }} />)
    const list = screen.getByRole('list', { name: 'Cast members' })
    expect(within(list).getByText('Emad Mostaque')).toBeInTheDocument()
    expect(within(list).getByRole('img', { name: 'Emad Mostaque' })).toHaveAttribute(
      'src',
      'https://img/aaa',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))
    expect(screen.getByLabelText('Identity string')).toHaveValue(emad.identityString)
  })

  it('opens itself while someone seeded from the book still has no photo, and says so', () => {
    const prem: CastMember = {
      ...emad,
      id: '01J0000000000000000000000C',
      name: 'Prem Akkaraju',
      role: 'CEO from 2024',
      photos: [],
    }
    render(<CastCard projectId={PROJECT} members={[emad, prem]} photoUrls={{}} />)
    expect(screen.getByRole('status')).toHaveTextContent('1 person still needs a photo.')
    // Open from the start: the rows are on screen, not the collapsed list.
    expect(screen.queryByRole('list', { name: 'Cast members' })).not.toBeInTheDocument()
    const row = screen.getByRole('region', { name: 'Prem Akkaraju' })
    expect(within(row).getByText(/none yet; stills of Prem Akkaraju/)).toBeInTheDocument()
    expect(within(row).getByLabelText('Identity string')).toHaveValue(emad.identityString)
    expect(screen.getByRole('button', { name: 'Hide cast' })).toBeInTheDocument()
  })

  it('opens straight away when the cast is empty and adds a person', async () => {
    render(<CastCard projectId={PROJECT} members={[]} photoUrls={{}} />)
    await userEvent.type(screen.getByLabelText('Full name'), 'Prem Akkaraju')
    await userEvent.type(screen.getByLabelText('Role'), 'CEO, Stability AI')
    await userEvent.click(screen.getByRole('button', { name: 'Add person' }))
    expect(actions.addCastMemberAction).toHaveBeenCalledWith(PROJECT, {
      name: 'Prem Akkaraju',
      role: 'CEO, Stability AI',
    })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('shows the photo tiles with their view labels and removes one', async () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{ aaa: 'https://img/aaa' }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))
    const photos = screen.getByRole('list', { name: 'Emad Mostaque photos' })
    expect(within(photos).getByRole('img', { name: /front view/ })).toBeInTheDocument()
    await userEvent.click(
      within(photos).getByRole('button', { name: 'Remove front photo of Emad Mostaque' }),
    )
    expect(actions.removeCastPhotoAction).toHaveBeenCalledWith({
      memberId: MEMBER,
      contentHash: 'aaa',
    })
  })

  it('uploads a photo: hash, presigned PUT, then finalise with the chosen view', async () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'View of the next photo of Emad Mostaque' }),
      'profile',
    )
    const file = new File([new Uint8Array([1, 2, 3])], 'emad.jpg', { type: 'image/jpeg' })
    await userEvent.upload(screen.getByLabelText('Upload a photo of Emad Mostaque'), file)

    await waitFor(() => expect(actions.finaliseCastPhotoAction).toHaveBeenCalled())
    expect(actions.createCastPhotoUploadAction).toHaveBeenCalledWith(
      expect.objectContaining({
        memberId: MEMBER,
        mimeType: 'image/jpeg',
        fileSize: 3,
        contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    )
    expect(fetch).toHaveBeenCalledWith(
      'https://r2.example/put',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(actions.finaliseCastPhotoAction).toHaveBeenCalledWith(
      expect.objectContaining({ memberId: MEMBER, view: 'profile', mimeType: 'image/jpeg' }),
    )
  })

  it('uploads the converted JPEG when the producer picks an AVIF, never the AVIF', async () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))

    const picker = screen.getByLabelText('Upload a photo of Emad Mostaque')
    expect(picker).toHaveAttribute('accept', expect.stringContaining('image/avif'))
    await userEvent.upload(
      picker,
      new File([new Uint8Array([1, 2, 3])], 'emad.avif', { type: 'image/avif' }),
    )

    await waitFor(() => expect(actions.finaliseCastPhotoAction).toHaveBeenCalled())
    // The four converted bytes, not the three that were picked: the hash and
    // the recorded type describe the file that reaches the image model.
    expect(actions.createCastPhotoUploadAction).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: 'image/jpeg', fileSize: 4 }),
    )
    expect(actions.finaliseCastPhotoAction).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: 'image/jpeg' }),
    )
  })

  it('adds a photo from a pasted address, with the chosen view, and clears the field', async () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))

    const field = screen.getByLabelText('Or paste an image address')
    const add = screen.getByRole('button', { name: 'Add from address' })
    // Nothing to add until something is pasted.
    expect(add).toBeDisabled()

    await userEvent.type(field, 'https://example.com/emad.jpg')
    await userEvent.selectOptions(
      screen.getByLabelText('View of the next photo of Emad Mostaque'),
      'profile',
    )
    await userEvent.click(add)

    expect(actions.addCastPhotoFromUrlAction).toHaveBeenCalledWith({
      memberId: MEMBER,
      url: 'https://example.com/emad.jpg',
      view: 'profile',
    })
    await waitFor(() => expect(field).toHaveValue(''))
  })

  it('saves edited text, describes from photos, and asks before removing a person', async () => {
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))
    const guardrail = screen.getByLabelText('Guardrail')
    await userEvent.clear(guardrail)
    await userEvent.type(guardrail, 'never mocked')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(actions.updateCastMemberAction).toHaveBeenCalledWith(
      MEMBER,
      expect.objectContaining({ guardrail: 'never mocked', name: 'Emad Mostaque' }),
    )

    await userEvent.click(screen.getByRole('button', { name: /Describe from photos/ }))
    expect(actions.describeCastMemberAction).toHaveBeenCalledWith(MEMBER)

    await userEvent.click(screen.getByRole('button', { name: 'Remove person' }))
    expect(actions.removeCastMemberAction).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Remove Emad Mostaque' }))
    expect(actions.removeCastMemberAction).toHaveBeenCalledWith(MEMBER)
  })

  it('reports a refused action in a toast instead of silence', async () => {
    actions.describeCastMemberAction.mockResolvedValue({
      ok: false,
      error: 'Upload a photo first.',
    })
    render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit cast' }))
    await userEvent.click(screen.getByRole('button', { name: /Describe from photos/ }))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: 'error', description: 'Upload a photo first.' }),
      ),
    )
    expect(refresh).not.toHaveBeenCalled()
  })

  it("shows a member's notice in that member's row, opening the card for it (decision 293)", () => {
    const prem: CastMember = {
      ...emad,
      id: '01J0000000000000000000000C',
      name: 'Prem Akkaraju',
      role: 'CEO from 2024',
    }
    const trimmed: Notice = {
      id: '01J0000000000000000000000N',
      projectId: PROJECT,
      subject: 'cast',
      subjectId: MEMBER,
      kind: 'trimmed',
      message: 'Trimmed to fit: the identity.',
      createdAt: new Date('2026-10-09T10:00:00Z'),
    }
    render(
      <CastCard projectId={PROJECT} members={[emad, prem]} photoUrls={{}} notices={[trimmed]} />,
    )

    // Everyone has a photo, yet the card opens: the note sits on the row.
    expect(screen.queryByRole('list', { name: 'Cast members' })).not.toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Emad Mostaque' })).getByRole('status'),
    ).toHaveTextContent('Trimmed to fit: the identity.')
    expect(
      within(screen.getByRole('region', { name: 'Prem Akkaraju' })).queryByRole('status'),
    ).not.toBeInTheDocument()
  })
  describe('invented mode', () => {
    const maya: CastMember = {
      ...emad,
      id: '01J0000000000000000000000D',
      name: 'Maya',
      role: 'a first-time investor',
      identityString: 'woman in her thirties, short black hair, green coat',
      guardrail: 'never a real person',
      kind: 'invented',
      photos: [{ ...emad.photos[0]!, contentHash: 'gen1', origin: 'generated' }],
    }
    const candidate = {
      id: 'cand-1',
      provider: 'gemini',
      kind: 'image',
      sourceUrl: 'https://img/new.png',
      r2Key: 'boom-busters/stills/p/new.png',
      width: 1024,
      height: 1280,
    }
    const renderInvented = (members: CastMember[] = [maya], restorable: string[] = []) =>
      render(
        <CastCard
          projectId={PROJECT}
          members={members}
          photoUrls={{ gen1: 'https://img/gen1' }}
          castMode="invented"
          restorable={restorable}
        />,
      )

    it('shows the invented heading, the generated tag and the portrait buttons', async () => {
      renderInvented()
      expect(screen.getByText('Cast (invented for this film)')).toBeInTheDocument()
      expect(screen.getByText('generated')).toBeInTheDocument()
      expect(screen.getByText(maya.identityString)).toBeInTheDocument()
      for (const name of [
        'Generate again',
        'Generate another angle',
        'Upload a photo instead',
        'Remove',
        'Add a character',
      ]) {
        expect(screen.getByRole('button', { name })).toBeInTheDocument()
      }
      expect(screen.queryByRole('button', { name: /Describe from photos/ })).toBeNull()
    })

    it('says an unpainted real person is not shown, and offers to paint or remove them', async () => {
      const gilovich: CastMember = { ...emad, name: 'Thomas Gilovich', photos: [], kind: 'real' }
      actions.paintCastMemberAction.mockResolvedValue({ ok: true })
      renderInvented([{ ...maya, photos: [] }, gilovich])
      // Only the character counts towards the portraits still needed.
      expect(screen.getByText('1 character still needs a portrait.')).toBeInTheDocument()
      const row = screen.getByRole('region', { name: 'Thomas Gilovich' })
      expect(within(row).getByText(/do not show them until you have them painted/)).toBeVisible()
      expect(screen.getAllByRole('button', { name: 'Generate portrait' })).toHaveLength(1)
      await userEvent.click(within(row).getByRole('button', { name: /^Paint as a cast member/ }))
      expect(actions.paintCastMemberAction).toHaveBeenCalledWith(gilovich.id)
      await userEvent.click(within(row).getByRole('button', { name: 'Remove person' }))
      await userEvent.click(screen.getByRole('button', { name: 'Remove Thomas Gilovich' }))
      expect(actions.removeCastMemberAction).toHaveBeenCalledWith(gilovich.id)
    })

    it('offers no portrait for a row that names two people', () => {
      renderInvented([
        { ...emad, name: 'Kristin Stecher and Scott Counts', photos: [], kind: 'real' },
      ])
      const row = within(screen.getByRole('region', { name: 'Kristin Stecher and Scott Counts' }))
      expect(row.getByText(/no portrait can stand for them/)).toBeInTheDocument()
      expect(row.queryByRole('button', { name: /^Paint/ })).toBeNull()
      expect(row.getByRole('button', { name: 'Remove person' })).toBeInTheDocument()
    })

    it('gives a painted real person a full row that says who they are (decision 589)', () => {
      renderInvented([{ ...maya, name: 'Thomas Gilovich', kind: 'real' }])
      const row = within(screen.getByRole('region', { name: 'Thomas Gilovich' }))
      expect(row.getByText(/A real person\. The face is painted from the look/)).toBeInTheDocument()
      for (const name of ['Edit', 'Generate again', 'Upload a photo instead', 'Remove']) {
        expect(row.getByRole('button', { name })).toBeInTheDocument()
      }
    })

    it('offers Generate portrait to a character with no photo', () => {
      renderInvented([{ ...maya, photos: [] }])
      expect(screen.getByRole('button', { name: 'Generate portrait' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Generate again' })).toBeNull()
    })

    it('tags the channel character and offers no Generate again for it', () => {
      const mara: CastMember = {
        ...maya,
        id: '01J0000000000000000000000M',
        name: 'Mara',
        channelCharacterId: 'chan-1',
      }
      renderInvented([mara, { ...maya, name: 'Sam', channelCharacterId: null }])
      const row = screen.getByRole('region', { name: 'Mara' })
      expect(within(row).getByText('Channel')).toBeInTheDocument()
      expect(within(row).queryByRole('button', { name: 'Generate again' })).toBeNull()
      expect(within(row).queryByRole('button', { name: 'Generate portrait' })).toBeNull()
      expect(within(row).getByRole('button', { name: 'Remove' })).toBeInTheDocument()
      const other = screen.getByRole('region', { name: 'Sam' })
      expect(within(other).queryByText('Channel')).toBeNull()
      expect(within(other).getByRole('button', { name: 'Generate again' })).toBeInTheDocument()
    })

    it('keeps the real card in real mode', () => {
      render(<CastCard projectId={PROJECT} members={[emad]} photoUrls={{}} />)
      expect(screen.getByText('Cast')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Generate again' })).toBeNull()
    })

    it('uses the new candidate only when asked', async () => {
      actions.generateCastPortraitAction.mockResolvedValue({ ok: true, candidates: [candidate] })
      renderInvented([{ ...maya, photos: [] }])
      await userEvent.click(screen.getByRole('button', { name: 'Generate portrait' }))
      expect(actions.generateCastPortraitAction).toHaveBeenCalledWith(maya.id, 'front')
      expect(actions.chooseCastPortraitAction).not.toHaveBeenCalled()
      await userEvent.click(await screen.findByRole('button', { name: 'Use this one' }))
      expect(actions.chooseCastPortraitAction).toHaveBeenCalledWith(
        expect.objectContaining({
          memberId: maya.id,
          view: 'front',
          sourceUrl: candidate.sourceUrl,
          r2Key: candidate.r2Key,
          width: 1024,
          height: 1280,
        }),
      )
    })

    it('drops the candidate on Keep the current one without choosing', async () => {
      actions.generateCastPortraitAction.mockResolvedValue({ ok: true, candidates: [candidate] })
      renderInvented()
      await userEvent.click(screen.getByRole('button', { name: 'Generate another angle' }))
      expect(actions.generateCastPortraitAction).toHaveBeenCalledWith(maya.id, 'three-quarter')
      await userEvent.click(await screen.findByRole('button', { name: 'Keep the current one' }))
      expect(actions.chooseCastPortraitAction).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: 'Use this one' })).toBeNull()
    })

    it('adds a character with a name, role and look', async () => {
      renderInvented([])
      await userEvent.type(screen.getByLabelText('Name'), 'Dev')
      await userEvent.type(screen.getByLabelText('Role'), 'a sceptical saver')
      await userEvent.type(screen.getByLabelText('Look'), 'man in his fifties, grey beard')
      await userEvent.click(screen.getByRole('button', { name: 'Add a character' }))
      expect(actions.addCharacterAction).toHaveBeenCalledWith(PROJECT, {
        name: 'Dev',
        role: 'a sceptical saver',
        look: 'man in his fifties, grey beard',
      })
    })

    it('an upload beside a generated front is labelled as a replacement and sent as the front', async () => {
      renderInvented()
      await userEvent.upload(
        screen.getByLabelText('Upload a photo of Maya'),
        new File([new Uint8Array([1, 2, 3])], 'maya.jpg', { type: 'image/jpeg' }),
      )
      await waitFor(() => expect(actions.finaliseCastPhotoAction).toHaveBeenCalled())
      expect(actions.finaliseCastPhotoAction).toHaveBeenCalledWith(
        expect.objectContaining({ memberId: maya.id, view: 'front' }),
      )
    })

    it('removes one photo of an invented member', async () => {
      renderInvented()
      await userEvent.click(screen.getByRole('button', { name: 'Remove front photo of Maya' }))
      expect(actions.removeCastPhotoAction).toHaveBeenCalledWith({
        memberId: maya.id,
        contentHash: 'gen1',
      })
    })

    it('disables generating beside an uploaded front, and says how to get it back', () => {
      const uploaded: CastMember = {
        ...maya,
        photos: [{ ...maya.photos[0]!, contentHash: 'up1', origin: 'uploaded' }],
      }
      renderInvented([uploaded])
      expect(screen.getByRole('button', { name: 'Generate again' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Generate another angle' })).toBeDisabled()
      expect(screen.getByText('Remove the uploaded photo to generate one')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Upload a photo' })).toBeEnabled()
    })

    it('tells the producer when a character was added without its portrait', async () => {
      actions.addCharacterAction.mockResolvedValue({ ok: true, warning: 'refused' })
      renderInvented([])
      await userEvent.type(screen.getByLabelText('Name'), 'Dev')
      await userEvent.type(screen.getByLabelText('Role'), 'a sceptical saver')
      await userEvent.type(screen.getByLabelText('Look'), 'man in his fifties')
      await userEvent.click(screen.getByRole('button', { name: 'Add a character' }))
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Dev added to the cast; the portrait could not be made: refused',
          }),
        ),
      )
    })

    it('restores from the book', async () => {
      renderInvented([maya], ['Dev'])
      await userEvent.click(screen.getByRole('button', { name: 'Restore from the book' }))
      expect(actions.restoreCastFromBookAction).toHaveBeenCalledWith(PROJECT)
    })

    describe('portraits drawn in an older style', () => {
      const redrawn = {
        id: 'cand-2',
        provider: 'gemini',
        kind: 'image',
        sourceUrl: 'https://img/redrawn.png',
        thumbUrl: 'https://img/redrawn-thumb.png',
        r2Key: 'boom-busters/stills/p/redrawn.png',
        width: 1024,
        height: 1024,
      }
      const renderFlagged = (flagged: string[] = ['gen1']) =>
        render(
          <CastCard
            projectId={PROJECT}
            members={[maya]}
            photoUrls={{ gen1: 'https://img/gen1' }}
            castMode="invented"
            outOfStyleHashes={flagged}
            redrawPortraitPriceUsd={0.15}
          />,
        )

      it('shows the badge and the redraw button with its estimate only when something is flagged', () => {
        renderFlagged()
        expect(screen.getAllByText('Drawn in an older style')).toHaveLength(1)
        expect(
          screen.getByRole('button', {
            name: 'Redraw portraits in the current style · est. $0.15',
          }),
        ).toBeInTheDocument()
      })

      it('prices the button by the flagged count', () => {
        const second = { ...maya.photos[0]!, contentHash: 'gen2', view: 'three-quarter' as const }
        render(
          <CastCard
            projectId={PROJECT}
            members={[{ ...maya, photos: [...maya.photos, second] }]}
            photoUrls={{}}
            castMode="invented"
            outOfStyleHashes={['gen1', 'gen2']}
            redrawPortraitPriceUsd={0.15}
          />,
        )
        expect(
          screen.getByRole('button', {
            name: 'Redraw portraits in the current style · est. $0.30',
          }),
        ).toBeInTheDocument()
      })

      it('shows neither when nothing is flagged', () => {
        renderFlagged([])
        expect(screen.queryByText('Drawn in an older style')).toBeNull()
        expect(screen.queryByRole('button', { name: /Redraw portraits/ })).toBeNull()
      })

      it('shows each redraw beside its photo; Keep sends the candidate', async () => {
        actions.redrawPortraitsAction.mockResolvedValue({
          ok: true,
          redraws: [{ memberId: maya.id, view: 'front', candidate: redrawn }],
        })
        renderFlagged()
        await userEvent.click(screen.getByRole('button', { name: /Redraw portraits/ }))
        expect(actions.redrawPortraitsAction).toHaveBeenCalledWith(PROJECT)
        await userEvent.click(await screen.findByRole('button', { name: 'Keep' }))
        expect(actions.keepRedrawnPortraitAction).toHaveBeenCalledWith({
          memberId: maya.id,
          view: 'front',
          r2Key: redrawn.r2Key,
          sourceUrl: redrawn.sourceUrl,
          width: 1024,
          height: 1024,
        })
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull())
      })

      it('Discard removes the redraw without calling an action', async () => {
        actions.redrawPortraitsAction.mockResolvedValue({
          ok: true,
          redraws: [{ memberId: maya.id, view: 'front', candidate: redrawn }],
        })
        renderFlagged()
        await userEvent.click(screen.getByRole('button', { name: /Redraw portraits/ }))
        await userEvent.click(await screen.findByRole('button', { name: 'Discard' }))
        expect(actions.keepRedrawnPortraitAction).not.toHaveBeenCalled()
        expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
        expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull()
      })

      it('says why when the redraw is refused', async () => {
        actions.redrawPortraitsAction.mockResolvedValue({ ok: false, error: 'Nope.' })
        renderFlagged()
        await userEvent.click(screen.getByRole('button', { name: /Redraw portraits/ }))
        await waitFor(() =>
          expect(toast).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'That did not work', description: 'Nope.' }),
          ),
        )
      })
    })
  })
})
