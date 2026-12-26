import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublishItemModel, PublishRecordProp, ThumbnailProp } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import { ThumbnailSet } from './thumbnail-set'

/**
 * The master's thumbnail set on the Publish card (design 2026-11-24, 7.7):
 * the packages, their buttons, the gate and the hand-off after the upload.
 */

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom. Same mock every screen test uses.
vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const generateThumbnailSet = vi.fn()
const regenerateThumbnailPicture = vi.fn()
const recomposeThumbnail = vi.fn()
const saveThumbnail = vi.fn()
const removeThumbnailAction = vi.fn()
const changeThumbnailPicture = vi.fn()
const switchThumbnailPicture = vi.fn()
const uploadThumbnailPicture = vi.fn()
const uploadThumbnail = vi.fn()
vi.mock('./publish-actions', () => ({
  uploadThumbnail: (...args: unknown[]) => uploadThumbnail(...args),
}))
vi.mock('./thumbnail-actions', () => ({
  generateThumbnailSet: (...args: unknown[]) => generateThumbnailSet(...args),
  regenerateThumbnailPicture: (...args: unknown[]) => regenerateThumbnailPicture(...args),
  recomposeThumbnail: (...args: unknown[]) => recomposeThumbnail(...args),
  saveThumbnail: (...args: unknown[]) => saveThumbnail(...args),
  removeThumbnailAction: (...args: unknown[]) => removeThumbnailAction(...args),
  changeThumbnailPicture: (...args: unknown[]) => changeThumbnailPicture(...args),
  switchThumbnailPicture: (...args: unknown[]) => switchThumbnailPicture(...args),
  uploadThumbnailPicture: (...args: unknown[]) => uploadThumbnailPicture(...args),
}))

const addAsVariant = vi.fn()
vi.mock('./line-up-actions', () => ({
  addAsVariant: (...args: unknown[]) => addAsVariant(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const PROJECT = '01J0000000000000000000000A'

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    generateThumbnailSet,
    regenerateThumbnailPicture,
    recomposeThumbnail,
    saveThumbnail,
    removeThumbnailAction,
    changeThumbnailPicture,
    switchThumbnailPicture,
    uploadThumbnailPicture,
    addAsVariant,
    uploadThumbnail,
  ]) {
    action.mockResolvedValue({ ok: true })
  }
})

afterEach(() => {
  vi.useRealTimers()
})

function pack(over: Partial<ThumbnailProp> = {}): ThumbnailProp {
  return {
    id: '01HQ00000000000000000000K1',
    position: 0,
    source: 'generated',
    state: 'ready',
    idea: 'person',
    angle: 'The man who signed the accounts',
    headline: 'HE SIGNED',
    highlight: '',
    textSide: 'left',
    depicts: [],
    warnings: [],
    error: null,
    url: 'https://r2.example/a.jpg',
    hasImage: true,
    hasPicture: true,
    hasPrevious: false,
    subject: 'A tired auditor over a ledger',
    framing: 'Close, eye level',
    inFlight: false,
    pairedTitleId: null,
    pairedTitle: null,
    inLineUp: false,
    locked: false,
    ...over,
  }
}

function record(over: Partial<PublishRecordProp> = {}): PublishRecordProp {
  return {
    id: '01HQ00000000000000000000P1',
    status: 'draft',
    publishAtIso: null,
    youtubeVideoId: null,
    errorMessage: null,
    title: null,
    titleScoreNote: '',
    descriptionBody: null,
    bodyScriptVersion: null,
    bodyStale: false,
    chapterGlosses: {},
    hashtags: [],
    tags: [],
    searchTags: [],
    channelTags: [],
    channelTagsDropped: [],
    tagScores: {},
    tagScoreNote: '',
    thumbs: [],
    thumbnails: [pack()],
    titles: [],
    lineUp: null,
    thumbnailCast: [{ name: 'Adam Neumann', hasPortrait: true }],
    thumbnailDismissed: [],
    thumbnailSetNote: '',
    planning: false,
    text: EMPTY_TEXT_PROP,
    youtubeTextPending: false,
    uploadWaitsUntilIso: null,
    testStartedAtIso: null,
    testEndedAtIso: null,
    ...over,
  }
}

function item(over: Partial<PublishItemModel> = {}): PublishItemModel {
  return {
    targetType: 'master',
    targetId: PROJECT,
    label: 'Wirecard: The 1.9 Billion Euro Lie',
    shortKind: null,
    durationMs: 900_000,
    notReadyReason: null,
    syntheticLikenesses: [],
    inventedPeople: [],
    cohesion: null,
    thumbnailSetCostUsd: 0.45,
    pictureCostUsd: null,
    freePictures: 0,
    studioUrl: null,
    styleReferencesLeftOut: null,
    relatedLinkChecked: null,
    spokenText: null,
    textRunCredits: 60,
    record: record(),
    ...over,
  }
}

const three = () => [
  pack({ id: '01HQ00000000000000000000K1', position: 0, idea: 'person' }),
  pack({
    id: '01HQ00000000000000000000K2',
    position: 1,
    idea: 'figure',
    headline: 'NO CASH',
    url: 'https://r2.example/b.jpg',
  }),
  pack({
    id: '01HQ00000000000000000000K3',
    position: 2,
    idea: 'moment',
    headline: 'IT ENDED',
    url: 'https://r2.example/c.jpg',
  }),
]

/** A line-up with one variant for each package flagged as in it, as the server builds it. */
function lineUpOf(packages: ThumbnailProp[]): PublishRecordProp['lineUp'] {
  return {
    phase: 'open',
    variants: packages
      .filter((p) => p.inLineUp)
      .map((p, at) => ({ id: `v${at}`, thumbnailId: p.id }) as never),
    places: [],
    testType: null,
    heldResults: false,
  }
}

describe('ThumbnailSet', () => {
  it('shows the cost on the generate button', () => {
    render(<ThumbnailSet item={item({ thumbnailSetCostUsd: 0.45 })} />)
    expect(screen.getByRole('button', { name: 'Generate a set · about $0.45' })).toBeEnabled()
  })

  it('says what VidIQ may charge for the titles a set writes', () => {
    render(<ThumbnailSet item={item()} />)
    expect(
      screen.getByText(/New titles it writes are scored by VidIQ, at most 15 credits/),
    ).toBeInTheDocument()
  })

  it('waits while the titles are being written', () => {
    const job = { running: true, state: 'running' as const, step: 'Writing titles', error: '' }
    render(<ThumbnailSet item={item({ record: record({ text: { ...EMPTY_TEXT_PROP, job } }) })} />)
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeDisabled()
  })

  it('says only "Generate a set" when no cost is known', () => {
    render(<ThumbnailSet item={item({ thumbnailSetCostUsd: null })} />)
    expect(screen.getByRole('button', { name: 'Generate a set' })).toBeInTheDocument()
  })

  it('asks for a set when Generate is pressed', async () => {
    const user = userEvent.setup()
    render(<ThumbnailSet item={item()} />)
    await user.click(screen.getByRole('button', { name: /Generate a set/ }))
    expect(generateThumbnailSet).toHaveBeenCalledWith('master', PROJECT)
  })

  it('offers Generate on a master that has no record yet', async () => {
    const user = userEvent.setup()
    render(<ThumbnailSet item={item({ record: null, thumbnailSetCostUsd: 0.45 })} />)
    const generate = screen.getByRole('button', { name: 'Generate a set · about $0.45' })
    expect(generate).toBeEnabled()
    await user.click(generate)
    expect(generateThumbnailSet).toHaveBeenCalledWith('master', PROJECT)
  })

  it('shows each package with its idea, promise, paired title and headline', () => {
    const paired = three().map((p, at) => ({ ...p, pairedTitle: `Paired title ${at + 1}` }))
    render(<ThumbnailSet item={item({ record: record({ thumbnails: paired }) })} />)
    expect(screen.getByText('Idea: Person')).toBeInTheDocument()
    expect(screen.getByText('Idea: Figure')).toBeInTheDocument()
    expect(screen.getAllByText('Promises: The man who signed the accounts')).toHaveLength(3)
    expect(screen.getByText('Paired title: Paired title 2')).toBeInTheDocument()
    const headlines = screen.getAllByRole('textbox', { name: 'Headline' })
    expect(headlines.map((field) => (field as HTMLInputElement).value)).toEqual([
      'HE SIGNED',
      'NO CASH',
      'IT ENDED',
    ])
    expect(headlines[0]).toHaveAttribute('maxlength', '60')
  })

  it('shows a placeholder tile and no previews when a package has no image URL', () => {
    render(<ThumbnailSet item={item({ record: record({ thumbnails: [pack({ url: null })] }) })} />)
    expect(screen.getByText('PNG')).toBeInTheDocument()
    expect(screen.queryByTestId('preview-dark')).not.toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('shows who a package depicts', () => {
    render(
      <ThumbnailSet
        item={item({ record: record({ thumbnails: [pack({ depicts: ['Adam Neumann'] })] }) })}
      />,
    )
    expect(screen.getByText('Shows: Adam Neumann')).toBeInTheDocument()
  })

  it('shows a warning', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [
              pack({
                warnings: ['The headline is 5 words.'],
              }),
            ],
          }),
        })}
      />,
    )
    expect(screen.getByText('The headline is 5 words.')).toBeInTheDocument()
  })

  it('shows a failed package’s reason and a regenerate button', async () => {
    const user = userEvent.setup()
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [
              pack({
                state: 'failed',
                error: 'The image model returned no picture.',
                hasPicture: false,
              }),
            ],
          }),
        })}
      />,
    )
    expect(screen.getByText('The image model returned no picture.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Regenerate picture' }))
    expect(regenerateThumbnailPicture).toHaveBeenCalledWith('01HQ00000000000000000000K1')
  })

  it('shows that the set is being planned and keeps Generate disabled', () => {
    vi.useFakeTimers()
    render(<ThumbnailSet item={item({ record: record({ planning: true, thumbnails: [] }) })} />)
    expect(screen.getByText('Planning the set.')).toBeInTheDocument()
    expect(screen.queryByText('No thumbnails stored yet.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeDisabled()
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('offers a free Compose again when a picture is stored', async () => {
    const user = userEvent.setup()
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ state: 'failed', error: 'Compose failed.', hasPicture: true })],
          }),
        })}
      />,
    )
    expect(
      screen.getByText('Compose again is free. Regenerate picture and Change picture wait for it.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Compose again' }))
    expect(recomposeThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1')
    expect(regenerateThumbnailPicture).not.toHaveBeenCalled()
  })

  it('offers Compose again for a run that died after the picture was stored', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ state: 'painting', inFlight: false, url: null, hasPicture: true })],
          }),
        })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Compose again' })).toBeEnabled()
  })

  it('offers only Regenerate when there is no picture', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ state: 'failed', error: 'No picture.', hasPicture: false })],
          }),
        })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Regenerate picture' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Compose again' })).toBeNull()
    expect(screen.queryByText(/Compose again is free/)).toBeNull()
  })

  it('does not offer Compose again on a ready package', () => {
    render(<ThumbnailSet item={item()} />)
    expect(screen.queryByRole('button', { name: 'Compose again' })).toBeNull()
  })

  it('says a stalled run did not finish, offers a regenerate and does not poll', () => {
    vi.useFakeTimers()
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [
              pack({ state: 'painting', inFlight: false, url: null, hasPicture: false }),
            ],
          }),
        })}
      />,
    )
    expect(screen.getByText('This did not finish.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Regenerate picture' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeEnabled()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('disables generate while a set is being made, and refreshes every 3 seconds', () => {
    vi.useFakeTimers()
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [
              pack({ id: '01HQ00000000000000000000K1' }),
              pack({
                id: '01HQ00000000000000000000K2',
                position: 1,
                state: 'painting',
                inFlight: true,
                url: null,
              }),
            ],
          }),
        })}
      />,
    )
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeDisabled()
    expect(refresh).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(refresh).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('labels the text button with the side it moves the headline to', async () => {
    const user = userEvent.setup()
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [
              pack({ id: '01HQ00000000000000000000K1', textSide: 'left' }),
              pack({ id: '01HQ00000000000000000000K2', position: 1, textSide: 'right' }),
            ],
          }),
        })}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Text right' }))
    expect(saveThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1', {
      textSide: 'right',
    })
    await user.click(screen.getByRole('button', { name: 'Text left' }))
    expect(saveThumbnail).toHaveBeenLastCalledWith('01HQ00000000000000000000K2', {
      textSide: 'left',
    })
  })

  it('Generate is disabled with its reason when three thumbnails are held', () => {
    render(
      <ThumbnailSet
        item={item({
          record: (() => {
            const packages = three().map((p) => ({ ...p, inLineUp: true }))
            return record({ thumbnails: packages, lineUp: lineUpOf(packages) })
          })(),
        })}
      />,
    )
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeDisabled()
    expect(
      screen.getByText(
        'All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.',
      ),
    ).toBeInTheDocument()
  })

  it('Generate is enabled when a held generated thumbnail leaves the line-up', () => {
    const held = (inLine: boolean[]) =>
      three().map((p, at) => ({ ...p, inLineUp: inLine[at] ?? false }))
    const shown = (inLine: boolean[]) => {
      const packages = held(inLine)
      return item({ record: record({ thumbnails: packages, lineUp: lineUpOf(packages) }) })
    }
    const some = render(<ThumbnailSet item={shown([true, true, false])} />)
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeEnabled()
    expect(screen.queryByText(/All three thumbnails are held/)).not.toBeInTheDocument()
    some.unmount()
    render(<ThumbnailSet item={shown([true, true, true])} />)
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeDisabled()
    expect(
      screen.getByText(
        'All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.',
      ),
    ).toBeInTheDocument()
  })

  it('a thumbnail already in the line-up offers no Add as a variant', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ inLineUp: true })],
            lineUp: { phase: 'open', variants: [], places: [], testType: null, heldResults: false },
          }),
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Add as a variant' })).not.toBeInTheDocument()
  })

  it('a locked uploaded thumbnail still takes an idea label', async () => {
    const user = userEvent.setup()
    saveThumbnail.mockResolvedValue({ ok: true })
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ source: 'uploaded', locked: true, inLineUp: true, idea: null })],
            lineUp: {
              phase: 'published',
              variants: [],
              places: [],
              testType: null,
              heldResults: false,
            },
          }),
        })}
      />,
    )
    const card = screen.getByRole('article')
    const select = within(card).getByRole('combobox', { name: 'Idea' })
    expect(select).toBeEnabled()
    await user.selectOptions(select, 'figure')
    await user.click(within(card).getByRole('button', { name: /Save changes/ }))
    expect(saveThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1', { idea: 'figure' })
    expect(within(card).queryByRole('button', { name: 'Regenerate picture' })).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(within(card).queryByRole('textbox')).toBeNull()
  })

  it('an upload holds a place and an unused generated thumbnail does not', () => {
    const [first, second, third] = three()
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [
              { ...first!, source: 'uploaded' as const },
              { ...second!, inLineUp: true },
              third!,
            ],
          }),
        })}
      />,
    )
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeEnabled()
  })

  it('a card shows its paired title and no title field', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ pairedTitle: 'Wirecard: The Man Who Signed Off' })],
          }),
        })}
      />,
    )
    expect(screen.getByText('Paired title: Wirecard: The Man Who Signed Off')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument()
    expect(screen.queryByText(/^Paired title:/)).toBeInTheDocument()
  })

  it('a card with no paired title says nothing about one', () => {
    render(<ThumbnailSet item={item()} />)
    expect(screen.queryByText(/^Paired title:/)).not.toBeInTheDocument()
  })

  it("Add as a variant calls its action with the thumbnail's id", async () => {
    const user = userEvent.setup()
    render(<ThumbnailSet item={item()} />)
    await user.click(screen.getByRole('button', { name: 'Add as a variant' }))
    expect(addAsVariant).toHaveBeenCalledWith(PROJECT, {
      thumbnailId: '01HQ00000000000000000000K1',
    })
  })

  it('Add as a variant waits for a ready image, an open or published phase and a free place', () => {
    const lineUp = (phase: 'open' | 'uploading' | 'published' | 'testing', count: number) => ({
      phase,
      variants: Array.from({ length: count }, (_, at) => ({ id: `v${at}` }) as never),
      places: [],
      testType: null,
      heldResults: false,
    })
    const show = (over: Partial<ThumbnailProp>, up: ReturnType<typeof lineUp>) =>
      render(
        <ThumbnailSet item={item({ record: record({ thumbnails: [pack(over)], lineUp: up }) })} />,
      )
    const button = () => screen.queryByRole('button', { name: 'Add as a variant' })

    const published = show({}, lineUp('published', 1))
    expect(button()).toBeInTheDocument()
    published.unmount()
    const full = show({}, lineUp('open', 3))
    expect(button()).not.toBeInTheDocument()
    full.unmount()
    const testing = show({}, lineUp('testing', 2))
    expect(button()).not.toBeInTheDocument()
    testing.unmount()
    const painting = show({ state: 'painting' }, lineUp('open', 0))
    expect(button()).not.toBeInTheDocument()
    painting.unmount()
    show({ hasImage: false, url: null }, lineUp('open', 0))
    expect(button()).not.toBeInTheDocument()
  })

  it('a locked thumbnail shows no controls', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            thumbnails: [pack({ locked: true, inLineUp: true })],
            lineUp: {
              phase: 'published',
              variants: [],
              places: [],
              testType: null,
              heldResults: false,
            },
          }),
        })}
      />,
    )
    expect(screen.getByRole('img', { name: 'Thumbnail 1' })).toBeInTheDocument()
    expect(screen.getByText('Idea: Person')).toBeInTheDocument()
    const card = screen.getByRole('article')
    expect(within(card).queryAllByRole('button')).toEqual([])
    expect(within(card).queryAllByRole('textbox')).toEqual([])
    expect(within(card).queryAllByRole('combobox')).toEqual([])
  })

  it('the card has no approve, default or hand-off controls', () => {
    render(<ThumbnailSet item={item({ record: record({ thumbnails: three() }) })} />)
    for (const name of [/Approve/, /Make default/, /started the test/i, /Copy title/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.queryByText('Default')).not.toBeInTheDocument()
    expect(screen.queryByText('Approved')).not.toBeInTheDocument()
    expect(screen.queryByText('Test & Compare in Studio')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Thumbnails and titles' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('preview-dark')).not.toBeInTheDocument()
  })

  it('Generate is hidden while the video uploads', () => {
    render(
      <ThumbnailSet
        item={item({
          record: record({
            lineUp: {
              phase: 'uploading',
              variants: [],
              places: [],
              testType: null,
              heldResults: false,
            },
          }),
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: /Generate a set/ })).not.toBeInTheDocument()
  })

  it('shows the last run’s sentence under the generate button', () => {
    render(
      <ThumbnailSet
        item={item({ record: record({ thumbnailSetNote: 'Planned 2 of 3. Figure: no claim.' }) })}
      />,
    )
    expect(screen.getByText('Planned 2 of 3. Figure: no claim.')).toBeInTheDocument()
  })

  it('says when style references were left out', () => {
    render(<ThumbnailSet item={item({ styleReferencesLeftOut: 'Gemini 3 Pro Image' })} />)
    expect(
      screen.getByText('Reference thumbnails were left out: Gemini 3 Pro Image takes none.'),
    ).toBeInTheDocument()
  })

  describe('a change of picture', () => {
    const one = (over: Partial<ThumbnailProp> = {}, rec: Partial<PublishRecordProp> = {}) =>
      item({ record: record({ thumbnails: [pack(over)], ...rec }) })
    const ID = '01HQ00000000000000000000K1'
    const HINT = 'Change picture buys a new image. Back to previous picture is free.'

    it('a generated package with a picture offers a change', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      const field = screen.getByRole('textbox', { name: 'Change the picture' })
      expect(field).toHaveAttribute('maxlength', '300')
      expect(screen.getByText(HINT)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Change picture' })).toBeDisabled()
      await user.type(field, 'darker sky')
      const button = screen.getByRole('button', { name: 'Change picture' })
      expect(button).toBeEnabled()
      await user.click(button)
      expect(changeThumbnailPicture).toHaveBeenCalledWith(ID, 'darker sky')
    })

    it('a note of spaces alone does not enable the change', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      await user.type(screen.getByRole('textbox', { name: 'Change the picture' }), '   ')
      expect(screen.getByRole('button', { name: 'Change picture' })).toBeDisabled()
    })

    it('the note empties when the change is requested', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      const field = screen.getByRole('textbox', { name: 'Change the picture' })
      await user.type(field, 'darker sky')
      await user.click(screen.getByRole('button', { name: 'Change picture' }))
      await vi.waitFor(() => expect(field).toHaveValue(''))
      expect(toast).toHaveBeenCalledWith({ title: 'Changing the picture' })
    })

    it('the note stays when the change is refused', async () => {
      const user = userEvent.setup()
      changeThumbnailPicture.mockResolvedValue({ ok: false, error: 'No budget left.' })
      render(<ThumbnailSet item={one()} />)
      const field = screen.getByRole('textbox', { name: 'Change the picture' })
      await user.type(field, 'darker sky')
      await user.click(screen.getByRole('button', { name: 'Change picture' }))
      await vi.waitFor(() =>
        expect(toast).toHaveBeenCalledWith(
          expect.objectContaining({ description: 'No budget left.', variant: 'error' }),
        ),
      )
      expect(field).toHaveValue('darker sky')
    })

    it('has no change field without a stored picture', () => {
      render(<ThumbnailSet item={one({ hasPicture: false })} />)
      expect(screen.queryByRole('textbox', { name: 'Change the picture' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Change picture' })).toBeNull()
      expect(screen.queryByText(HINT)).toBeNull()
    })

    it('back to previous shows only with a previous picture', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<ThumbnailSet item={one()} />)
      expect(screen.queryByRole('button', { name: 'Back to previous picture' })).toBeNull()
      rerender(<ThumbnailSet item={one({ hasPrevious: true })} />)
      await user.click(screen.getByRole('button', { name: 'Back to previous picture' }))
      expect(switchThumbnailPicture).toHaveBeenCalledWith(ID)
      expect(toast).toHaveBeenCalledWith({ title: 'Putting the previous picture back' })
    })

    it('a painted change that did not compose offers both ways out', () => {
      render(
        <ThumbnailSet
          item={one({
            state: 'failed',
            error: 'Compose failed.',
            hasPicture: true,
            hasPrevious: true,
          })}
        />,
      )
      expect(screen.getByRole('button', { name: 'Compose again' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Back to previous picture' })).toBeInTheDocument()
    })

    it('a package that needs composing holds the change and the repaint back', async () => {
      const user = userEvent.setup()
      render(
        <ThumbnailSet
          item={one({
            state: 'failed',
            error: 'Compose failed.',
            hasPicture: true,
            hasPrevious: true,
          })}
        />,
      )
      await user.type(screen.getByRole('textbox', { name: 'Change the picture' }), 'darker sky')
      expect(screen.getByRole('button', { name: 'Change picture' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Regenerate picture' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Compose again' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Back to previous picture' })).toBeEnabled()
      expect(
        screen.getByText(
          'Compose again is free. Regenerate picture and Change picture wait for it.',
        ),
      ).toBeInTheDocument()
    })

    it('an uploaded thumbnail has no change field', () => {
      render(<ThumbnailSet item={one({ source: 'uploaded', idea: null, hasPrevious: true })} />)
      expect(screen.queryByRole('textbox', { name: 'Change the picture' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Change picture' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Back to previous picture' })).toBeNull()
    })

    it('a locked thumbnail has no change field', () => {
      render(<ThumbnailSet item={one({ locked: true, hasPrevious: true })} />)
      expect(screen.queryByRole('textbox', { name: 'Change the picture' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Change picture' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Back to previous picture' })).toBeNull()
    })

    it('the change waits while the package is being made', () => {
      render(<ThumbnailSet item={one({ inFlight: true, hasPrevious: true })} />)
      expect(screen.getByRole('textbox', { name: 'Change the picture' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Change picture' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Back to previous picture' })).toBeDisabled()
    })
  })

  describe('your own picture', () => {
    const one = (over: Partial<ThumbnailProp> = {}) =>
      item({ record: record({ thumbnails: [pack(over)] }) })
    const ID = '01HQ00000000000000000000K1'
    const LABEL = 'Use my own picture…'
    const HINT = 'Use my own picture is free: the headline goes on your PNG or JPEG.'

    it('a generated card sends your picture with its id', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      expect(screen.getByText(HINT)).toBeInTheDocument()
      const input = screen.getByLabelText(LABEL)
      expect(input).toHaveAttribute('accept', 'image/png,image/jpeg')
      await user.upload(input, new File(['jpeg bytes'], 'mine.jpg', { type: 'image/jpeg' }))
      expect(uploadThumbnailPicture).toHaveBeenCalledTimes(1)
      const formData = uploadThumbnailPicture.mock.calls[0]![0] as FormData
      expect(formData.get('thumbnailId')).toBe(ID)
      expect((formData.get('file') as File).name).toBe('mine.jpg')
      expect(toast).toHaveBeenCalledWith({ title: 'Setting the headline on your picture' })
    })

    it('refuses a file that is neither PNG nor JPEG in words', async () => {
      const user = userEvent.setup({ applyAccept: false })
      render(<ThumbnailSet item={one()} />)
      await user.upload(
        screen.getByLabelText(LABEL),
        new File(['x'], 'mine.webp', { type: 'image/webp' }),
      )
      expect(uploadThumbnailPicture).not.toHaveBeenCalled()
      expect(screen.getByText('Only PNG or JPEG: export one from Canva.')).toBeInTheDocument()
    })

    it('a card whose paint failed with no picture still takes one', () => {
      render(<ThumbnailSet item={one({ state: 'failed', error: 'Refused.', hasPicture: false })} />)
      expect(screen.getByLabelText(LABEL)).toBeEnabled()
    })

    it('waits while the card is being made or needs composing', () => {
      const { rerender } = render(<ThumbnailSet item={one({ inFlight: true })} />)
      expect(screen.getByLabelText(LABEL)).toBeDisabled()
      rerender(
        <ThumbnailSet
          item={one({ state: 'failed', error: 'Compose failed.', hasPicture: true })}
        />,
      )
      expect(screen.getByLabelText(LABEL)).toBeDisabled()
    })

    it('an uploaded thumbnail and a locked one have none', () => {
      const { rerender } = render(<ThumbnailSet item={one({ source: 'uploaded', idea: null })} />)
      expect(screen.queryByLabelText(LABEL)).toBeNull()
      rerender(<ThumbnailSet item={one({ locked: true })} />)
      expect(screen.queryByLabelText(LABEL)).toBeNull()
    })
  })

  describe('the picture brief', () => {
    const one = (over: Partial<ThumbnailProp> = {}, rec: Partial<PublishRecordProp> = {}) =>
      item({ record: record({ thumbnails: [pack(over)], ...rec }) })
    const ID = '01HQ00000000000000000000K1'
    const HINT = 'Regenerate picture paints what this says and buys a new image.'
    const picture = () => screen.getByRole('textbox', { name: 'Picture' })
    const framing = () => screen.getByRole('textbox', { name: 'Framing' })
    const regenerate = () => screen.getByRole('button', { name: 'Regenerate picture' })

    it('the fields open filled', () => {
      render(<ThumbnailSet item={one()} />)
      expect(picture()).toHaveValue('A tired auditor over a ledger')
      expect(picture()).toHaveAttribute('maxlength', '400')
      expect(framing()).toHaveValue('Close, eye level')
      expect(framing()).toHaveAttribute('maxlength', '400')
      expect(screen.getByText(HINT)).toBeInTheDocument()
      expect(screen.queryByText(/^Will show:/)).toBeNull()
    })

    it('Will show follows the text', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      await user.clear(picture())
      await user.type(picture(), 'Adam Neumann at a desk')
      expect(screen.getByText('Will show: Adam Neumann')).toBeInTheDocument()
      await user.clear(picture())
      await user.type(picture(), 'Neumann at a desk')
      expect(screen.getByText('Will show: nobody from the cast')).toBeInTheDocument()
    })

    it('Regenerate sends the brief only when a field changed', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      await user.click(regenerate())
      expect(regenerateThumbnailPicture).toHaveBeenLastCalledWith(ID)

      await user.clear(picture())
      await user.type(picture(), ' A vault door left open ')
      await user.click(regenerate())
      expect(regenerateThumbnailPicture).toHaveBeenLastCalledWith(ID, {
        subject: 'A vault door left open',
        framing: 'Close, eye level',
      })
      expect(toast).toHaveBeenCalledWith({ title: 'Painting a new picture' })
    })

    it('spaces around the saved brief are not a change', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      await user.type(framing(), '  ')
      expect(screen.queryByText(/^Will show:/)).toBeNull()
      await user.click(regenerate())
      expect(regenerateThumbnailPicture).toHaveBeenLastCalledWith(ID)
    })

    it('an empty picture holds Regenerate back', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      await user.clear(picture())
      expect(regenerate()).toBeDisabled()
    })

    it('Save changes does not send the brief', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={one()} />)
      await user.clear(picture())
      await user.type(picture(), 'A vault door left open')
      expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()

      const headline = screen.getByRole('textbox', { name: 'Headline' })
      await user.clear(headline)
      await user.type(headline, 'A NEW ONE')
      await user.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(saveThumbnail).toHaveBeenCalledWith(ID, { headline: 'A NEW ONE' })
      expect(regenerateThumbnailPicture).not.toHaveBeenCalled()
    })

    it('a refresh does not overwrite typing', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<ThumbnailSet item={one()} />)
      await user.clear(picture())
      await user.type(picture(), 'A vault door left open')

      // The poll re-reads the route: same saved brief, new props.
      rerender(<ThumbnailSet item={one({ headline: 'ANOTHER' })} />)
      expect(picture()).toHaveValue('A vault door left open')
      expect(screen.getByText(/^Will show:/)).toBeInTheDocument()

      // The request went through: the saved brief is what was typed.
      rerender(<ThumbnailSet item={one({ subject: 'A vault door left open' })} />)
      expect(picture()).toHaveValue('A vault door left open')
      expect(screen.queryByText(/^Will show:/)).toBeNull()
    })

    it('a failed package still shows its brief fields', () => {
      render(
        <ThumbnailSet
          item={one({ state: 'failed', error: 'The picture was refused.', hasPicture: false })}
        />,
      )
      expect(picture()).toBeEnabled()
      expect(framing()).toBeEnabled()
      expect(regenerate()).toBeEnabled()
    })

    it('a failed repaint of a painted package keeps its brief and waits for Compose again', async () => {
      const user = userEvent.setup()
      const failed = { state: 'failed' as const, error: 'The picture was refused.' }
      const { rerender } = render(<ThumbnailSet item={one(failed)} />)
      expect(screen.getByText('The picture was refused.')).toBeInTheDocument()
      expect(picture()).toBeEnabled()
      expect(framing()).toBeEnabled()
      expect(regenerate()).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Compose again' })).toBeEnabled()

      await user.clear(picture())
      await user.type(picture(), 'A vault door left open')

      // Composed again: the old picture is ready, and what was typed is still there to paint.
      rerender(<ThumbnailSet item={one()} />)
      expect(picture()).toHaveValue('A vault door left open')
      expect(regenerate()).toBeEnabled()
    })

    it('names someone removed from the cast as nobody', async () => {
      const user = userEvent.setup()
      render(
        <ThumbnailSet
          item={one({}, { thumbnailCast: [], thumbnailDismissed: ['Rebekah Neumann'] })}
        />,
      )
      await user.clear(picture())
      await user.type(picture(), 'Rebekah Neumann at a desk')
      expect(screen.getByText('Will show: nobody from the cast')).toBeInTheDocument()
    })

    it('an uploaded thumbnail has no brief', () => {
      render(<ThumbnailSet item={one({ source: 'uploaded', idea: null })} />)
      expect(screen.queryByRole('textbox', { name: 'Picture' })).toBeNull()
      expect(screen.queryByRole('textbox', { name: 'Framing' })).toBeNull()
      expect(screen.queryByText(HINT)).toBeNull()
    })

    it('a locked thumbnail has no brief', () => {
      render(<ThumbnailSet item={one({ locked: true })} />)
      expect(screen.queryByRole('textbox', { name: 'Picture' })).toBeNull()
      expect(screen.queryByText(HINT)).toBeNull()
    })

    it('the brief waits while the package is being made', () => {
      render(<ThumbnailSet item={one({ inFlight: true })} />)
      expect(picture()).toBeDisabled()
      expect(framing()).toBeDisabled()
    })
  })

  describe('editing', () => {
    it('saves only the changed fields, by a button, never on blur', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={item()} />)
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()

      const headline = screen.getByRole('textbox', { name: 'Headline' })
      await user.clear(headline)
      await user.type(headline, 'HE KNEW')
      await user.tab()
      expect(saveThumbnail).not.toHaveBeenCalled()

      await user.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(saveThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1', {
        headline: 'HE KNEW',
      })
    })

    it('a trailing space alone does not make a field dirty', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={item()} />)
      await user.type(screen.getByRole('textbox', { name: 'Highlight' }), ' ')
      await user.type(screen.getByRole('textbox', { name: 'Headline' }), ' ')
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    })

    it('after a save the field shows the trimmed text and Save changes is gone', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<ThumbnailSet item={item()} />)
      await user.type(screen.getByRole('textbox', { name: 'Headline' }), ' AND MORE ')
      await user.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(saveThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1', {
        headline: 'HE SIGNED AND MORE',
      })

      // The refresh after the save brings the trimmed text as the saved one.
      rerender(
        <ThumbnailSet
          item={item({
            record: record({
              thumbnails: [pack({ headline: 'HE SIGNED AND MORE' })],
            }),
          })}
        />,
      )
      expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveValue('HE SIGNED AND MORE')
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    })
  })

  describe('the highlight', () => {
    const MISMATCH = 'The highlight must be words from the headline.'
    const lost = (over: Partial<ThumbnailProp> = {}, status = 'draft') =>
      item({
        record: record({
          status: status as PublishRecordProp['status'],
          thumbnails: [pack({ headline: 'They lost $2 billion', ...over })],
        }),
      })

    it('a generated package has a highlight field under its headline', () => {
      render(<ThumbnailSet item={lost({ highlight: 'billion' })} />)
      const field = screen.getByRole('textbox', { name: 'Highlight' })
      expect(field).toHaveValue('billion')
      expect(field).toHaveAttribute('placeholder', 'A word from the headline')
      expect(field).toHaveAttribute('maxlength', '60')
    })

    it('an uploaded package has no highlight field', () => {
      render(
        <ThumbnailSet
          item={item({
            record: record({
              thumbnails: [pack({ source: 'uploaded', idea: null, headline: '' })],
            }),
          })}
        />,
      )
      expect(screen.queryByRole('textbox', { name: 'Highlight' })).not.toBeInTheDocument()
    })

    it('saving sends only the highlight when only it changed', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={lost()} />)
      await user.type(screen.getByRole('textbox', { name: 'Highlight' }), 'billion')
      await user.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(saveThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1', {
        highlight: 'billion',
      })
    })

    it('a highlight that is not in the headline holds the save back', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={lost()} />)
      const field = screen.getByRole('textbox', { name: 'Highlight' })
      await user.type(field, 'bankrupt')
      expect(screen.getByText(MISMATCH)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
      await user.clear(field)
      expect(screen.queryByText(MISMATCH)).not.toBeInTheDocument()
    })

    it('editing the headline away from its highlight says so', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={lost({ highlight: 'billion' })} />)
      expect(screen.queryByText(MISMATCH)).not.toBeInTheDocument()
      const headline = screen.getByRole('textbox', { name: 'Headline' })
      await user.clear(headline)
      await user.type(headline, 'They lost it all')
      expect(screen.getByText(MISMATCH)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    })

    it('the headline and the highlight are not shown while the video uploads', () => {
      render(
        <ThumbnailSet
          item={item({
            record: record({
              lineUp: {
                phase: 'uploading',
                variants: [],
                places: [],
                testType: null,
                heldResults: false,
              },
              thumbnails: [pack({ headline: 'They lost $2 billion' })],
            }),
          })}
        />,
      )
      expect(screen.queryByRole('textbox', { name: 'Headline' })).not.toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Highlight' })).not.toBeInTheDocument()
    })
  })

  describe('an uploaded package', () => {
    const uploaded = () =>
      pack({
        source: 'uploaded',
        idea: null,
        angle: '',
        headline: '',
      })

    it('has an idea choice, no title, headline, regenerate or text button', async () => {
      const user = userEvent.setup()
      render(<ThumbnailSet item={item({ record: record({ thumbnails: [uploaded()] }) })} />)
      expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Headline' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Regenerate picture' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Text (left|right)$/ })).not.toBeInTheDocument()

      const idea = screen.getByRole('combobox', { name: 'Idea' })
      expect(
        within(idea)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual(['None', 'Person', 'Figure', 'Object', 'Moment', 'Contrast'])
      await user.selectOptions(idea, 'contrast')
      await user.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(saveThumbnail).toHaveBeenCalledWith('01HQ00000000000000000000K1', {
        idea: 'contrast',
      })
    })
  })
})

describe('the master’s uploader', () => {
  const fileInput = (container: HTMLElement) =>
    container.querySelector('input[type="file"]') as HTMLInputElement

  it('Choose an image stores a thumbnail for a master', async () => {
    const user = userEvent.setup()
    const { container } = render(<ThumbnailSet item={item()} />)
    expect(screen.getByText('Choose an image…')).toBeInTheDocument()
    expect(fileInput(container)).toHaveAttribute('accept', 'image/png,image/jpeg')
    expect(
      screen.getByRole('link', { name: 'Open the Canva thumbnail templates' }),
    ).toHaveAttribute('href', 'https://www.canva.com/youtube-thumbnails/templates/')
    await user.upload(
      fileInput(container),
      new File(['png bytes'], 'thumb.png', { type: 'image/png' }),
    )
    expect(uploadThumbnail).toHaveBeenCalledTimes(1)
    const formData = uploadThumbnail.mock.calls[0]![0] as FormData
    expect(formData.get('targetType')).toBe('master')
    expect(formData.get('targetId')).toBe(PROJECT)
    expect((formData.get('file') as File).name).toBe('thumb.png')
  })

  it('sends a JPEG like a PNG', async () => {
    const user = userEvent.setup()
    const { container } = render(<ThumbnailSet item={item()} />)
    await user.upload(
      fileInput(container),
      new File(['jpeg bytes'], 'thumb.jpg', { type: 'image/jpeg' }),
    )
    expect(uploadThumbnail).toHaveBeenCalledTimes(1)
    const formData = uploadThumbnail.mock.calls[0]![0] as FormData
    expect((formData.get('file') as File).name).toBe('thumb.jpg')
  })

  it('refuses a file that is neither PNG nor JPEG in words', async () => {
    // applyAccept off: a real browser filters on the accept attribute; the
    // handler's own refusal, which shows the reason, is what is under test.
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<ThumbnailSet item={item()} />)
    await user.upload(fileInput(container), new File(['x'], 'thumb.webp', { type: 'image/webp' }))
    expect(uploadThumbnail).not.toHaveBeenCalled()
    expect(screen.getByText('Only PNG or JPEG: export one from Canva.')).toBeInTheDocument()

    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await user.upload(fileInput(container), big)
    expect(uploadThumbnail).not.toHaveBeenCalled()
    // A file over 2 MB is made smaller first (decision 526); jsdom cannot
    // decode an image, so here the shrink is refused in words.
    expect(
      await screen.findByText(/could not make that image smaller\. Export it under 2 MB/i),
    ).toBeInTheDocument()
  })

  it('the uploader is disabled with its reason when three thumbnails are held', () => {
    const held = three().map((p) => ({ ...p, inLineUp: true }))
    const { container } = render(
      <ThumbnailSet
        item={item({ record: record({ thumbnails: held, lineUp: lineUpOf(held) }) })}
      />,
    )
    expect(fileInput(container)).toBeDisabled()
    expect(
      screen.getByText(
        'All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.',
      ),
    ).toBeInTheDocument()
  })

  it('the uploader is hidden while uploading', () => {
    const { container } = render(
      <ThumbnailSet
        item={item({
          record: record({
            lineUp: {
              phase: 'uploading',
              variants: [],
              places: [],
              testType: null,
              heldResults: false,
            },
          }),
        })}
      />,
    )
    expect(screen.queryByText('Choose an image…')).not.toBeInTheDocument()
    expect(container.querySelector('input[type="file"]')).toBeNull()
    expect(
      screen.queryByRole('link', { name: 'Open the Canva thumbnail templates' }),
    ).not.toBeInTheDocument()
  })
})
