import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineUpProp, TitleCandidateProp, VariantProp } from '@/lib/line-up-model'
import type { PublishItemModel, PublishRecordProp, ThumbnailProp } from '@/lib/publish-review'
import { TestKit } from './test-kit'

vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const markLineUpTestStarted = vi.fn()
const recordLineUpResult = vi.fn()
const addAsVariant = vi.fn()
vi.mock('./line-up-actions', () => ({
  markLineUpTestStarted: (...args: unknown[]) => markLineUpTestStarted(...args),
  recordLineUpResult: (...args: unknown[]) => recordLineUpResult(...args),
  addAsVariant: (...args: unknown[]) => addAsVariant(...args),
}))
const addWinnerToReferences = vi.fn()
vi.mock('@/app/(console)/c/[slug]/settings/thumbnail-reference-actions', () => ({
  addWinnerToReferences: (...args: unknown[]) => addWinnerToReferences(...args),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    markLineUpTestStarted,
    recordLineUpResult,
    addAsVariant,
    addWinnerToReferences,
  ]) {
    action.mockResolvedValue({ ok: true })
  }
})

const TARGET = '01J0000000000000000000000A'
const STARTED = '2026-11-20T10:00:00.000Z'

function variantOf(n: number, over: Partial<VariantProp> = {}): VariantProp {
  return {
    id: `v${n}`,
    position: n - 1,
    thumbnailId: `t${n}`,
    titleId: `c${n}`,
    title: `Title ${n}`,
    titleScore: null,
    titleScored: false,
    thumbnailUrl: `https://img/${n}.png`,
    thumbnailNumber: n,
    result: null,
    watchTimeShare: null,
    locked: true,
    onVideo: n === 1,
    warnings: [],
    ...over,
  }
}

function lineUp(over: Partial<LineUpProp> = {}): LineUpProp {
  return {
    phase: 'published',
    variants: [],
    places: [],
    testType: null,
    heldResults: false,
    ...over,
  }
}

function build(
  lu: LineUpProp,
  over: Partial<PublishRecordProp> = {},
  studioUrl: string | null = 'https://studio.youtube.com/video/x/edit',
): PublishItemModel {
  return {
    targetId: TARGET,
    label: 'WeWork',
    studioUrl,
    record: {
      status: 'live',
      testStartedAtIso: null,
      testEndedAtIso: null,
      thumbnails: [],
      titles: [],
      lineUp: lu,
      ...over,
    } as unknown as PublishRecordProp,
  } as PublishItemModel
}

const two = (a: Partial<VariantProp> = {}, b: Partial<VariantProp> = {}) => [
  variantOf(1, a),
  variantOf(2, b),
]

describe('TestKit', () => {
  it('marks what is on the video', () => {
    render(<TestKit item={build(lineUp({ variants: two(), testType: 'both' }))} />)
    expect(screen.getByRole('heading', { name: 'Test kit' })).toBeInTheDocument()
    expect(screen.getByText('On the video')).toBeInTheDocument()
    expect(screen.getByText('Variant 2')).toBeInTheDocument()
    expect(screen.getByText('Title 1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open this video in Studio' })).toHaveAttribute(
      'href',
      'https://studio.youtube.com/video/x/edit',
    )
  })

  it('a title test offers titles to copy and no thumbnail to download', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText)
    render(
      <TestKit
        item={build(
          lineUp({
            variants: two({}, { thumbnailId: 't1', thumbnailNumber: 1 }),
            testType: 'title',
          }),
        )}
      />,
    )
    // Only the on-video row offers its thumbnail; variant 2 shares it.
    expect(screen.getAllByRole('link', { name: 'Download thumbnail' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Download thumbnail' })).not.toBeInTheDocument()
    expect(screen.getByText('In Studio choose "Title only".')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Copy title' })[1]!)
    expect(writeText).toHaveBeenCalledWith('Title 2')
  })

  it('a thumbnail test offers downloads and no title to copy', () => {
    render(
      <TestKit
        item={build(
          lineUp({
            variants: two({}, { titleId: 'c1', title: 'Title 1' }),
            testType: 'thumbnail',
          }),
        )}
      />,
    )
    // Only the on-video row offers its title; variant 2 shares it.
    expect(screen.getAllByRole('button', { name: 'Copy title' })).toHaveLength(1)
    const download = screen.getAllByRole('link', { name: 'Download thumbnail' })[1]!
    expect(download).toHaveAttribute('href', 'https://img/2.png')
    expect(download).toHaveAttribute('download')
    expect(screen.getByText('In Studio choose "Thumbnail only".')).toBeInTheDocument()
  })

  it('offers a disabled download when the thumbnail has no URL', () => {
    render(
      <TestKit
        item={build(lineUp({ variants: two({}, { thumbnailUrl: null }), testType: 'both' }))}
      />,
    )
    expect(screen.getByRole('button', { name: 'Download thumbnail' })).toBeDisabled()
  })

  it('one variant shows the rest to line up and no start button', () => {
    render(<TestKit item={build(lineUp({ variants: [variantOf(1)] }))} />)
    expect(screen.getByText('Line up a second variant to test.')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'I have started the test' }),
    ).not.toBeInTheDocument()
  })

  it('starts the test and says a non-public video cannot test yet', async () => {
    const user = userEvent.setup()
    render(<TestKit item={build(lineUp({ variants: two() }), { status: 'scheduled' })} />)
    expect(
      screen.getByText(
        'YouTube tests only a public video. Start the test once this one is public.',
      ),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'I have started the test' }))
    expect(markLineUpTestStarted).toHaveBeenCalledWith(TARGET)
  })

  it('offers no start button while the video is uploading', () => {
    render(<TestKit item={build(lineUp({ variants: two() }), { status: 'uploading' })} />)
    expect(
      screen.getByText('The video is still uploading. Start the test once it is on YouTube.'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'I have started the test' }),
    ).not.toBeInTheDocument()
  })

  it('the on-video row offers its thumbnail and title too', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText)
    render(<TestKit item={build(lineUp({ variants: [variantOf(1)], testType: 'both' }))} />)
    const download = screen.getByRole('link', { name: 'Download thumbnail' })
    expect(download).toHaveAttribute('href', 'https://img/1.png')
    await user.click(screen.getByRole('button', { name: 'Copy title' }))
    expect(writeText).toHaveBeenCalledWith('Title 1')
  })

  it('records a winner with the shares typed', async () => {
    const user = userEvent.setup()
    render(
      <TestKit
        item={build(lineUp({ variants: two(), testType: 'both' }), { testStartedAtIso: STARTED })}
      />,
    )
    expect(screen.getByText(/A Test & Compare is running/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'How did the test end?' })).toBeInTheDocument()
    await user.type(screen.getByRole('spinbutton', { name: 'Watch time share, variant 2' }), '58.5')
    await user.click(screen.getByRole('button', { name: '2 won' }))
    expect(recordLineUpResult).toHaveBeenCalledWith(TARGET, {
      outcome: { winner: 'v2' },
      shares: { v2: 58.5 },
    })
  })

  it('records the same and inconclusive outcomes', async () => {
    const user = userEvent.setup()
    render(<TestKit item={build(lineUp({ variants: two() }), { testStartedAtIso: STARTED })} />)
    await user.click(screen.getByRole('button', { name: 'Performed the same' }))
    expect(recordLineUpResult).toHaveBeenLastCalledWith(TARGET, { outcome: 'same', shares: {} })
    await user.click(screen.getByRole('button', { name: 'Inconclusive' }))
    expect(recordLineUpResult).toHaveBeenLastCalledWith(TARGET, {
      outcome: 'inconclusive',
      shares: {},
    })
  })

  it('a recorded winner is marked as on the video', async () => {
    const user = userEvent.setup()
    render(
      <TestKit
        item={build(
          lineUp({
            phase: 'tested',
            testType: 'both',
            variants: [
              variantOf(1, { onVideo: false, result: 'lost', watchTimeShare: 40 }),
              variantOf(2, { onVideo: true, result: 'won', watchTimeShare: 60 }),
            ],
          }),
          { testStartedAtIso: STARTED, testEndedAtIso: '2026-11-27T10:00:00.000Z' },
        )}
      />,
    )
    const onVideo = screen.getByText('On the video').closest('li') as HTMLElement
    expect(within(onVideo).getByText('Title 2')).toBeInTheDocument()
    expect(screen.getByText('Variant 2 won.')).toBeInTheDocument()
    expect(screen.getByText('Variant 1: 40%')).toBeInTheDocument()
    expect(screen.getByText('Variant 2: 60%')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add to references' }))
    expect(addWinnerToReferences).toHaveBeenCalledWith('v2')
    await user.click(screen.getByRole('button', { name: 'Change the result' }))
    await user.click(screen.getByRole('button', { name: 'Keep the recorded result' }))
    expect(screen.getByRole('button', { name: 'Change the result' })).toBeInTheDocument()
  })

  it('lists what was made and not lined up', async () => {
    const user = userEvent.setup()
    const titles = [
      { id: 'c1', text: 'Title 1', score: null, scored: false, inLineUp: true },
      { id: 'c9', text: 'Spare title', score: 64, scored: true, inLineUp: false },
    ] as TitleCandidateProp[]
    const packages = [
      { id: 't1', url: 'https://img/1.png', hasImage: true, idea: null, inLineUp: true },
      { id: 't9', url: 'https://img/9.png', hasImage: true, idea: 'Contrast', inLineUp: false },
      { id: 't8', url: null, hasImage: false, idea: null, inLineUp: false },
    ] as unknown as ThumbnailProp[]
    render(
      <TestKit
        item={build(lineUp({ variants: [variantOf(1)] }), { titles, thumbnails: packages })}
      />,
    )
    expect(screen.getByText('Also made, not in the line-up')).toBeInTheDocument()
    const spare = screen.getByText('Spare title').closest('li') as HTMLElement
    expect(within(spare).getByText('VidIQ 64')).toBeInTheDocument()
    expect(within(spare).getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    await user.click(within(spare).getByRole('button', { name: 'Add as a variant' }))
    expect(addAsVariant).toHaveBeenCalledWith(TARGET, { titleId: 'c9' })
    const thumbRow = screen.getByText('Idea: Contrast').closest('li') as HTMLElement
    expect(within(thumbRow).getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      'https://img/9.png',
    )
    await user.click(within(thumbRow).getByRole('button', { name: 'Add as a variant' }))
    expect(addAsVariant).toHaveBeenLastCalledWith(TARGET, { thumbnailId: 't9' })
  })

  it('hides Add as a variant once testing has begun', () => {
    const titles = [
      { id: 'c9', text: 'Spare title', score: null, scored: false, inLineUp: false },
    ] as TitleCandidateProp[]
    render(<TestKit item={build(lineUp({ phase: 'testing', variants: two() }), { titles })} />)
    expect(screen.getByText('Spare title')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add as a variant' })).not.toBeInTheDocument()
  })
})
