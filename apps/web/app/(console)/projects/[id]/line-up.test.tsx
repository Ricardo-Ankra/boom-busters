import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineUpProp, TitleCandidateProp, VariantProp } from '@/lib/line-up-model'
import type { PublishItemModel, PublishRecordProp, ThumbnailProp } from '@/lib/publish-review'
import { LineUp } from './line-up'

vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const lineUpThePairs = vi.fn()
const saveVariantAction = vi.fn()
const moveVariantFirstAction = vi.fn()
const removeVariantAction = vi.fn()
vi.mock('./line-up-actions', () => ({
  lineUpThePairs: (...args: unknown[]) => lineUpThePairs(...args),
  saveVariantAction: (...args: unknown[]) => saveVariantAction(...args),
  moveVariantFirstAction: (...args: unknown[]) => moveVariantFirstAction(...args),
  removeVariantAction: (...args: unknown[]) => removeVariantAction(...args),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    lineUpThePairs,
    saveVariantAction,
    moveVariantFirstAction,
    removeVariantAction,
  ]) {
    action.mockResolvedValue({ ok: true })
  }
})

const TARGET = '01J0000000000000000000000A'

function thumb(n: number, over: Partial<ThumbnailProp> = {}) {
  return { id: `t${n}`, hasImage: true, url: `https://img/${n}.png`, ...over } as ThumbnailProp
}

function candidate(id: string, text: string, over: Partial<TitleCandidateProp> = {}) {
  return { id, text, score: null, scored: false, ...over } as TitleCandidateProp
}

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
    locked: false,
    onVideo: n === 1,
    warnings: [],
    ...over,
  }
}

function lineUp(over: Partial<LineUpProp> = {}): LineUpProp {
  return { phase: 'open', variants: [], places: [], testType: null, heldResults: false, ...over }
}

function item(lu: LineUpProp): PublishItemModel {
  return {
    targetId: TARGET,
    label: 'WeWork',
    studioUrl: null,
    record: {
      status: 'draft',
      thumbnails: [thumb(1), thumb(2), thumb(3), thumb(4, { hasImage: false })],
      titles: [candidate('c1', 'Title 1'), candidate('c2', 'Title 2'), candidate('c3', 'Title 3')],
      lineUp: lu,
    } as unknown as PublishRecordProp,
  } as PublishItemModel
}

const three = () => [variantOf(1), variantOf(2), variantOf(3)]

describe('LineUp', () => {
  it('shows three variants with their choosers', () => {
    render(<LineUp item={item(lineUp({ variants: three() }))} />)
    for (const n of [1, 2, 3]) {
      expect(screen.getByRole('combobox', { name: `Thumbnail for variant ${n}` })).toHaveValue(
        `t${n}`,
      )
      expect(screen.getByRole('combobox', { name: `Title for variant ${n}` })).toHaveValue(`c${n}`)
    }
    expect(screen.getByText('goes up with the video')).toBeInTheDocument()
    const chooser = screen.getByRole('combobox', { name: 'Thumbnail for variant 1' })
    expect(
      within(chooser)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Thumbnail 1', 'Thumbnail 2', 'Thumbnail 3'])
  })

  it('says there are no variants yet', () => {
    render(<LineUp item={item(lineUp())} />)
    expect(
      screen.getByText(
        'No variants yet. Line up the pairs, or add a title or a thumbnail as a variant.',
      ),
    ).toBeInTheDocument()
  })

  it('Save variant sends the chosen thumbnail and title', async () => {
    const user = userEvent.setup()
    render(<LineUp item={item(lineUp({ variants: [variantOf(1)] }))} />)
    expect(screen.queryByRole('button', { name: 'Save variant' })).not.toBeInTheDocument()
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Thumbnail for variant 1' }),
      't2',
    )
    await user.selectOptions(screen.getByRole('combobox', { name: 'Title for variant 1' }), 'c3')
    await user.click(screen.getByRole('button', { name: 'Save variant' }))
    expect(saveVariantAction).toHaveBeenCalledWith('v1', { thumbnailId: 't2', titleId: 'c3' })
  })

  it('Line up the pairs calls its action', async () => {
    const user = userEvent.setup()
    render(<LineUp item={item(lineUp({ variants: [variantOf(1)] }))} />)
    await user.click(screen.getByRole('button', { name: 'Line up the pairs' }))
    expect(lineUpThePairs).toHaveBeenCalledWith(TARGET)
  })

  it('hides Line up the pairs when three variants exist', () => {
    render(<LineUp item={item(lineUp({ variants: three() }))} />)
    expect(screen.queryByRole('button', { name: 'Line up the pairs' })).not.toBeInTheDocument()
  })

  it('variant 1 has no Move to first', async () => {
    const user = userEvent.setup()
    render(<LineUp item={item(lineUp({ variants: [variantOf(1), variantOf(2)] }))} />)
    expect(screen.getAllByRole('button', { name: 'Move to first' })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Move to first' }))
    expect(moveVariantFirstAction).toHaveBeenCalledWith('v2')
  })

  it('Remove calls its action with the variant', async () => {
    const user = userEvent.setup()
    render(<LineUp item={item(lineUp({ variants: [variantOf(1), variantOf(2)] }))} />)
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[1]!)
    expect(removeVariantAction).toHaveBeenCalledWith('v2')
  })

  it('shows the two previews on dark and light and the warnings', () => {
    render(
      <LineUp
        item={item(lineUp({ variants: [variantOf(1, { warnings: ['Missing: topic'] })] }))}
      />,
    )
    expect(screen.getByTestId('preview-dark')).toBeInTheDocument()
    expect(screen.getByTestId('preview-light')).toBeInTheDocument()
    expect(screen.getByText('Missing: topic')).toBeInTheDocument()
  })

  it.each([
    ['title', 'This is a title only test.'],
    ['thumbnail', 'This is a thumbnail only test.'],
    ['both', 'This is a title and thumbnail test.'],
  ] as const)('names the test type: %s', (type, sentence) => {
    render(
      <LineUp item={item(lineUp({ variants: [variantOf(1), variantOf(2)], testType: type }))} />,
    )
    expect(screen.getByText(sentence)).toBeInTheDocument()
  })

  it('says nothing about a test with one variant', () => {
    render(<LineUp item={item(lineUp({ variants: [variantOf(1)], testType: null }))} />)
    expect(screen.queryByText(/^This is a .* test\.$/)).not.toBeInTheDocument()
  })

  it('notes that changing the line-up clears an earlier result', () => {
    render(<LineUp item={item(lineUp({ variants: [variantOf(1)], heldResults: true }))} />)
    expect(
      screen.getByText('Changing the line-up clears the result recorded for the earlier upload.'),
    ).toBeInTheDocument()
  })

  it('marks the on-video variant once the video is up', () => {
    render(
      <LineUp
        item={item(
          lineUp({
            phase: 'published',
            variants: [variantOf(1, { onVideo: false }), variantOf(2, { onVideo: true })],
          }),
        )}
      />,
    )
    expect(screen.getByText('On the video')).toBeInTheDocument()
    expect(screen.queryByText('goes up with the video')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Move to first' })).not.toBeInTheDocument()
  })

  it('a locked variant has no choosers', () => {
    render(
      <LineUp
        item={item(
          lineUp({
            phase: 'published',
            variants: [variantOf(1, { locked: true }), variantOf(2)],
          }),
        )}
      />,
    )
    expect(
      screen.queryByRole('combobox', { name: 'Thumbnail for variant 1' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Title for variant 1' })).not.toBeInTheDocument()
    const locked = screen.getAllByRole('listitem')[0] as HTMLElement
    expect(within(locked).getByText('Thumbnail 1')).toBeInTheDocument()
    expect(within(locked).getAllByText('Title 1').length).toBeGreaterThan(0)
    expect(screen.getByRole('combobox', { name: 'Title for variant 2' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
  })

  it("shows each variant's title score, and the scores beside the titles to choose from", () => {
    const scored = item(
      lineUp({ variants: [variantOf(1, { titleScore: 78, titleScored: true }), variantOf(2)] }),
    )
    scored.record!.titles = [
      candidate('c1', 'Title 1', { scored: true, score: 78 }),
      candidate('c2', 'Title 2'),
    ]
    render(<LineUp item={scored} />)
    expect(screen.getByText('VidIQ 78')).toBeInTheDocument()
    expect(screen.getByText('not scored')).toBeInTheDocument()
    const chooser = screen.getByRole('combobox', { name: 'Title for variant 1' })
    expect(
      within(chooser)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Title 1 (VidIQ 78)', 'Title 2'])
  })
})
