import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDirectorsBook } from '@boom-busters/providers'
import type { Notice } from '@boom-busters/schemas'
import type { ActionResult } from './visuals-actions'
import { DirectionCard, fromForm, toForm } from './direction-card'

const saveDirectionAction = vi.fn()
const redraftDirectionAction = vi.fn()
const redraftDirectionFreshAction = vi.fn()
const replanShotsAction = vi.fn()

vi.mock('./visuals-actions', () => ({
  saveDirectionAction: (...args: unknown[]) => saveDirectionAction(...args),
  redraftDirectionAction: (...args: unknown[]) => redraftDirectionAction(...args),
  redraftDirectionFreshAction: (...args: unknown[]) => redraftDirectionFreshAction(...args),
  replanShotsAction: (...args: unknown[]) => replanShotsAction(...args),
}))

// The notice line's Dismiss (decision 293) refreshes the page through its own
// action; neither is this card's to test.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/(console)/notice-actions', () => ({ dismissNoticeAction: vi.fn() }))

const PROJECT = '01J0000000000000000000000A'
const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 })
const act = vi.fn(async (_key: string, run: () => Promise<ActionResult>) => await run())

beforeEach(() => {
  vi.clearAllMocks()
  saveDirectionAction.mockResolvedValue({ ok: true })
  redraftDirectionAction.mockResolvedValue({ ok: true })
  redraftDirectionFreshAction.mockResolvedValue({ ok: true })
  replanShotsAction.mockResolvedValue({ ok: true })
})

describe('DirectionCard', () => {
  it('shows the book’s fields as labelled text areas and saves edits', async () => {
    render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    const thesis = screen.getByLabelText('Visual thesis')
    await userEvent.clear(thesis)
    await userEvent.type(thesis, 'A hollow tower.')
    await userEvent.click(screen.getByRole('button', { name: 'Save direction' }))
    expect(saveDirectionAction).toHaveBeenCalledWith(
      PROJECT,
      expect.objectContaining({ visualThesis: 'A hollow tower.', motifs: book.motifs }),
    )
  })

  it('round-trips the principals through the one-line form', async () => {
    render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    const principals = screen.getByLabelText(/^Principals/)
    await userEvent.clear(principals)
    await userEvent.type(
      principals,
      'Jan Marsalek | chief operating officer | likeness | man in his forties, dark hair | shown in corridors only',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save direction' }))
    expect(saveDirectionAction).toHaveBeenCalledWith(
      PROJECT,
      expect.objectContaining({
        principals: [
          {
            name: 'Jan Marsalek',
            role: 'chief operating officer',
            depiction: 'likeness',
            identityString: 'man in his forties, dark hair',
            guardrail: 'shown in corridors only',
          },
        ],
      }),
    )
  })

  it('offers a priced redraft that names what is lost', async () => {
    render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    await userEvent.click(screen.getByRole('button', { name: /Redraft direction · ≈\$0\.05/ }))
    expect(screen.getByText(/Your edits to the book are replaced/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Redraft now' }))
    expect(redraftDirectionAction).toHaveBeenCalledWith(PROJECT)
  })

  it('offers a priced redraft with a new cast and sets that names what is forgotten (decision 550)', async () => {
    render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    await userEvent.click(
      screen.getByRole('button', { name: /Redraft with a new cast and sets · ≈\$0\.05/ }),
    )
    expect(
      screen.getByText(/Everyone and every set you removed from this film is forgotten/),
    ).toBeVisible()
    expect(screen.getByText(/still on the Cast and Sets cards are kept/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Start over now' }))
    expect(redraftDirectionFreshAction).toHaveBeenCalledWith(PROJECT)
    expect(redraftDirectionAction).not.toHaveBeenCalled()
    expect(act).toHaveBeenCalledWith(
      'direction-fresh',
      expect.any(Function),
      'Redrafting the direction with a new cast and sets',
    )
  })

  it('says an invented film pays for a portrait of each new character, and a real one does not', async () => {
    const { unmount } = render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    await userEvent.click(screen.getByRole('button', { name: /Redraft with a new cast and sets/ }))
    expect(screen.queryByText(/generated portrait/)).toBeNull()
    unmount()

    render(<DirectionCard projectId={PROJECT} direction={book} act={act} castMode="invented" />)
    await userEvent.click(screen.getByRole('button', { name: /Redraft with a new cast and sets/ }))
    expect(
      screen.getByText(/Each new character then gets a generated portrait, which costs extra\./),
    ).toBeVisible()
  })

  it('spins the new-cast redraft alone while it runs', () => {
    render(
      <DirectionCard
        projectId={PROJECT}
        direction={book}
        busy
        pressed="direction-fresh"
        act={act}
      />,
    )
    const fresh = screen.getByRole('button', { name: /Redraft with a new cast and sets/ })
    expect(fresh).toHaveAttribute('aria-busy', 'true')
    const redraft = screen.getByRole('button', { name: /Redraft direction/ })
    expect(redraft).toBeDisabled()
    expect(redraft).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('button', { name: 'Save direction' })).toBeDisabled()
  })

  it('leaves re-planning to the Shot plan card, where the plan is', () => {
    render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    expect(screen.queryByRole('button', { name: /Re-plan shot list/ })).toBeNull()
    expect(replanShotsAction).not.toHaveBeenCalled()
  })

  it('keeps what the owner is typing when a refresh hands back the same book', async () => {
    // The plan checkpoint refreshes itself while the run is parked, and every
    // refresh is a new object for an unchanged book.
    const { rerender } = render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    const thesis = screen.getByLabelText('Visual thesis')
    await userEvent.clear(thesis)
    await userEvent.type(thesis, 'Half a thought')

    rerender(
      <DirectionCard
        projectId={PROJECT}
        direction={JSON.parse(JSON.stringify(book)) as typeof book}
        act={act}
      />,
    )
    expect(screen.getByLabelText('Visual thesis')).toHaveValue('Half a thought')

    // A book that really changed (a redraft landed) does replace the form.
    rerender(
      <DirectionCard
        projectId={PROJECT}
        direction={{ ...book, visualThesis: 'The redrafted thesis.' }}
        act={act}
      />,
    )
    expect(screen.getByLabelText('Visual thesis')).toHaveValue('The redrafted thesis.')
  })

  it('spins only the pressed button and holds the other while a plan action runs', () => {
    render(
      <DirectionCard
        projectId={PROJECT}
        direction={book}
        busy
        pressed="direction-save"
        act={act}
      />,
    )
    const save = screen.getByRole('button', { name: 'Save direction' })
    expect(save).toHaveAttribute('aria-busy', 'true')
    const redraft = screen.getByRole('button', { name: /Redraft direction/ })
    expect(redraft).toBeDisabled()
    expect(redraft).not.toHaveAttribute('aria-busy')
  })

  it('with no book yet, offers only the redraft', () => {
    render(<DirectionCard projectId={PROJECT} direction={null} act={act} />)
    expect(screen.getByText(/No direction has been written for this film yet/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Save direction' })).toBeNull()
    expect(screen.getByRole('button', { name: /Redraft direction/ })).toBeVisible()
    // Nothing to start over from before the first book.
    expect(screen.queryByRole('button', { name: /new cast and sets/ })).toBeNull()
  })
})

describe('toForm and fromForm', () => {
  it('round-trip a book without loss', async () => {
    const { fromForm, toForm } = await import('./direction-card')
    expect(fromForm(toForm(book))).toEqual(book)
  })

  it('keeps a location’s occupants on save, matched by name; a renamed or new one gets none', () => {
    const father = { label: 'the father', look: 'fifties, stocky, grey cardigan' }
    const opened = {
      ...book,
      locations: [
        { name: 'The dinner table', look: 'oak', occupants: [father] },
        { name: 'The office', look: 'open plan', occupants: [father] },
      ],
    }
    const form = toForm(opened)
    // The first keeps its name in another case; the second is renamed; a third is new.
    form.locations = [
      '  the dinner TABLE : a long oak table',
      'The head office: open plan',
      'The garage: dim',
    ].join('\n')
    const saved = fromForm(form, opened).locations
    expect(saved.map((place) => place.occupants)).toEqual([[father], [], []])
    expect(fromForm(form).locations.map((place) => place.occupants)).toEqual([[], [], []])
  })
})

describe('DirectionCard notices (decision 293)', () => {
  const notice = (over: Partial<Notice>): Notice => ({
    id: '01J0000000000000000000000N',
    projectId: PROJECT,
    subject: 'direction',
    subjectId: null,
    kind: 'trimmed',
    message: 'Trimmed to fit: era rule 1.',
    createdAt: new Date('2026-10-09T10:00:00Z'),
    ...over,
  })

  it("says what the book's repair trimmed, with its own Dismiss button", () => {
    render(
      <DirectionCard
        projectId={PROJECT}
        direction={book}
        act={act}
        notices={[
          notice({
            message:
              "Trimmed to fit: era rule 1; Emad Mostaque's identity. Kept the first 12 never-shows.",
          }),
        ]}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      "Trimmed to fit: era rule 1; Emad Mostaque's identity. Kept the first 12 never-shows.",
    )
    expect(screen.getByRole('button', { name: 'Dismiss note' })).toBeVisible()
    // The book's own buttons stay beside it.
    expect(screen.getByRole('button', { name: 'Save direction' })).toBeVisible()
  })

  it('says why a draft stopped when there is no book yet', () => {
    render(
      <DirectionCard
        projectId={PROJECT}
        direction={null}
        act={act}
        notices={[
          notice({
            kind: 'stopped',
            message:
              'The redraft stopped: the answer was cut off at its length limit. The book you had is kept.',
          }),
        ]}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'The redraft stopped: the answer was cut off at its length limit.',
    )
    expect(screen.getByText(/No direction has been written for this film yet/)).toBeVisible()
  })

  it('shows no notice line without notices', () => {
    render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Dismiss note' })).toBeNull()
  })
  describe('characters', () => {
    const maya = {
      name: 'Maya',
      role: 'a first-time investor',
      identityString: 'woman in her thirties, short black hair',
      guardrail: 'never shown as a real person',
    }
    it('round-trips characters through the form', () => {
      const withCast = { ...book, characters: [maya] }
      expect(fromForm(toForm(withCast)).characters).toEqual([maya])
    })
    it('shows the field only for a book with characters or an invented channel', () => {
      const { rerender } = render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
      expect(screen.queryByLabelText(/^Characters/)).toBeNull()
      rerender(<DirectionCard projectId={PROJECT} direction={book} act={act} castMode="invented" />)
      expect(screen.getByLabelText(/^Characters/)).toBeInTheDocument()
      rerender(
        <DirectionCard projectId={PROJECT} direction={{ ...book, characters: [maya] }} act={act} />,
      )
      expect(screen.getByLabelText(/^Characters/)).toHaveValue(
        'Maya | a first-time investor | woman in her thirties, short black hair | never shown as a real person',
      )
    })
    it('saves an edited characters line', async () => {
      render(<DirectionCard projectId={PROJECT} direction={book} act={act} castMode="invented" />)
      await userEvent.type(
        screen.getByLabelText(/^Characters/),
        'Dev | a saver | man in his fifties | never a real person',
      )
      await userEvent.click(screen.getByRole('button', { name: 'Save direction' }))
      expect(saveDirectionAction).toHaveBeenCalledWith(
        PROJECT,
        expect.objectContaining({
          characters: [
            {
              name: 'Dev',
              role: 'a saver',
              identityString: 'man in his fifties',
              guardrail: 'never a real person',
            },
          ],
        }),
      )
    })
  })
  describe('the style picture warning', () => {
    const SENTENCE =
      "Stills of the cast on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image."

    it('shows each sentence it is given', () => {
      render(
        <DirectionCard projectId={PROJECT} direction={book} act={act} styleWarnings={[SENTENCE]} />,
      )
      expect(screen.getByText(SENTENCE)).toBeInTheDocument()
    })

    it('shows none by default', () => {
      render(<DirectionCard projectId={PROJECT} direction={book} act={act} />)
      expect(screen.queryByText(/style picture/)).toBeNull()
    })
  })
})
