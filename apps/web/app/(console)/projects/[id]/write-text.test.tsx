import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchPhrase } from '@boom-busters/schemas'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import type { PublishTextProp } from '@/lib/publish-text-prop'
import { WriteText } from './write-text'

vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))
const writeVideoText = vi.fn()
const chooseSearchPhrase = vi.fn()
vi.mock('./text-actions', () => ({
  writeVideoText: (...args: unknown[]) => writeVideoText(...args),
  chooseSearchPhrase: (...args: unknown[]) => chooseSearchPhrase(...args),
}))
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

beforeEach(() => {
  vi.clearAllMocks()
  writeVideoText.mockResolvedValue({ ok: true })
  chooseSearchPhrase.mockResolvedValue({ ok: true })
})
afterEach(() => vi.useRealTimers())

const phrase = (keyword: string, over: Partial<SearchPhrase> = {}): SearchPhrase => ({
  keyword,
  overall: 70,
  volume: 60,
  competition: 30,
  marketMonthlySearch: 14_800,
  measuredAt: '2026-12-25T10:00:00.000Z',
  weak: false,
  source: 'lookup',
  ...over,
})

function show(
  text: Partial<PublishTextProp> = {},
  options: { live?: boolean; item?: Partial<PublishItemModel>; status?: string } = {},
) {
  const item = {
    targetType: 'master',
    targetId: 'p1',
    textRunCredits: 70,
    record: {
      status: options.status ?? 'draft',
      text: { ...EMPTY_TEXT_PROP, ...text },
    } as unknown as PublishRecordProp,
    ...options.item,
  } as PublishItemModel
  return render(
    <WriteText
      item={item}
      model={{ tagScoreCredits: 5 } as PublishModel}
      live={options.live ?? true}
    />,
  )
}

const MAIN = 'Write title, description and tags'

describe('WriteText (decision 579)', () => {
  it('names the most it can cost and what it replaces before it starts', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: MAIN }))
    expect(writeVideoText).not.toHaveBeenCalled()
    expect(screen.getByText(/Save anything you are typing first/)).toBeInTheDocument()
    expect(screen.getByText(/at most 70 VidIQ credits/)).toBeInTheDocument()
    expect(
      screen.getByText(/replaces the suggested titles you have not used, the opening/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Write them' }))
    expect(writeVideoText).toHaveBeenCalledWith('master', 'p1')
  })

  it('starts at once in mock mode, on a video with no record yet', async () => {
    const user = userEvent.setup()
    show({}, { live: false, item: { record: null } })
    await user.click(screen.getByRole('button', { name: `${MAIN} (mock)` }))
    expect(writeVideoText).toHaveBeenCalledWith('master', 'p1')
  })

  it('shows the step it is on and reads the screen again while it runs', () => {
    vi.useFakeTimers()
    const view = show({
      job: { running: true, state: 'running', step: 'Scoring the titles with VidIQ', error: '' },
    })
    expect(screen.getByRole('status')).toHaveTextContent('Scoring the titles with VidIQ')
    expect(screen.getByRole('button', { name: MAIN })).toBeDisabled()
    act(() => vi.advanceTimersByTime(7000))
    expect(refresh).toHaveBeenCalledTimes(2)
    view.unmount()
    act(() => vi.advanceTimersByTime(7000))
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('does not poll at rest, and shows why the last run fell short', () => {
    vi.useFakeTimers()
    show({ job: { running: false, state: 'failed', step: '', error: 'The model is down.' } })
    expect(screen.getByRole('alert')).toHaveTextContent('The model is down.')
    expect(screen.getByRole('button', { name: MAIN })).toBeEnabled()
    act(() => vi.advanceTimersByTime(7000))
    expect(refresh).not.toHaveBeenCalled()
  })

  it('says a run that died never finished', () => {
    show({ job: { running: false, state: 'running', step: 'Writing titles', error: '' } })
    expect(screen.getByRole('alert')).toHaveTextContent('did not finish')
  })

  it('is closed while the upload is in flight', () => {
    show({ searchPhrase: phrase('emad mostaque') }, { status: 'uploading' })
    expect(screen.getByRole('button', { name: 'Write description and tags' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Change the search phrase' })).toBeDisabled()
  })

  it('promises no titles for a Short already on YouTube', async () => {
    const user = userEvent.setup()
    show({}, { status: 'live', item: { targetType: 'short', targetId: 's1', textRunCredits: 0 } })
    expect(screen.queryByRole('button', { name: MAIN })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Write description and tags' }))
    expect(screen.getByText(/It spends no VidIQ credits/)).toBeInTheDocument()
    expect(screen.queryByText(/suggested titles/)).toBeNull()
  })
})

describe('the search phrase (decision 579)', () => {
  it('shows the phrase with its reading, and marks a weak one', () => {
    const first = show({ searchPhrase: phrase('emad mostaque') })
    expect(screen.getByText('emad mostaque')).toBeInTheDocument()
    expect(screen.getByText(/14,800 searches a month/)).toBeInTheDocument()
    expect(screen.getByText(/25 December 2026/)).toBeInTheDocument()
    expect(screen.queryByText('weak')).toBeNull()
    first.unmount()
    show({ searchPhrase: phrase('stability ai exit', { weak: true, marketMonthlySearch: null }) })
    expect(screen.getByText('weak')).toBeInTheDocument()
    expect(screen.queryByText(/searches a month/)).toBeNull()
  })

  it('says how one is found when there is none, and why the last lookup found none', () => {
    show({ searchPhraseNote: 'No search phrase: the cap is reached.' })
    expect(screen.getByText(/No search phrase yet/)).toBeInTheDocument()
    expect(screen.getByText('No search phrase: the cap is reached.')).toBeInTheDocument()
  })

  it('takes a measured phrase for nothing', async () => {
    const user = userEvent.setup()
    show({
      searchPhrase: phrase('emad mostaque'),
      searchPhraseOptions: [phrase('stability ai', { marketMonthlySearch: 9900 })],
    })
    expect(screen.queryByRole('button', { name: 'Use "stability ai"' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Change the search phrase' }))
    await user.click(screen.getByRole('button', { name: 'Use "stability ai"' }))
    expect(chooseSearchPhrase).toHaveBeenCalledWith('master', 'p1', 'stability ai')
  })

  it('asks before it measures a typed phrase', async () => {
    const user = userEvent.setup()
    show({ searchPhrase: phrase('emad mostaque') })
    await user.click(screen.getByRole('button', { name: 'Change the search phrase' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Another search phrase' }),
      'stable diffusion',
    )
    await user.click(screen.getByRole('button', { name: 'Measure and use it' }))
    expect(chooseSearchPhrase).not.toHaveBeenCalled()
    expect(screen.getByText(/5 VidIQ credits/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Measure it' }))
    expect(chooseSearchPhrase).toHaveBeenCalledWith('master', 'p1', 'stable diffusion')
  })
})
