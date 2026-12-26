import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILM_ID, SHORT_ID, shortItem } from '@/lib/publish-item.fixture'
import type { DeepPartial } from '@/lib/publish-item.fixture'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { actions, resetActions } from './test-actions'
import { bar, list, placed, readyShort, show } from './test-screen'
import type { RecordPatch } from './test-screen'
import { filmItem } from '@/lib/publish-item.fixture'
import { whenWords } from './when'

// A Saturday. The film's slot is Friday 15:00, a Short's Saturday 16:00, in UTC.
const NOW = new Date('2026-12-26T10:00:00.000Z')
const FRI_1 = '2027-01-01T15:00:00.000Z'
const FRI_2 = '2027-01-08T15:00:00.000Z'
const SAT_1 = '2026-12-26T16:00:00.000Z'
const SAT_2 = '2027-01-02T16:00:00.000Z'

beforeEach(() => {
  resetActions()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

const panel = () => within(screen.getByRole('region', { name: 'Schedule' }))
const click = (element: HTMLElement) => userEvent.setup().click(element)
const time = (iso: string) =>
  panel().getByRole('button', { name: new RegExp(`^${whenWords(iso, NOW)}`) })
const press = (name: string) => click(bar().getByRole('button', { name }))

const readyFilm = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  filmItem({ ...item, record: { ...placed([['a', 'p1']]), ...record } })

async function open(items: PublishItemModel[], patch: Partial<PublishModel> = {}, at = 0) {
  const view = show(items, patch)
  await click(list().getAllByRole('button')[at]!)
  await click(screen.getByRole('button', { name: /^\d Schedule/ }))
  return view
}

describe('picking a time', () => {
  it("offers the film's slots for two weeks, and picking one runs nothing", async () => {
    await open([readyFilm(), readyShort()])
    expect(time(FRI_1)).toBeEnabled()
    expect(time(FRI_2)).toBeEnabled()
    await click(time(FRI_1))
    expect(time(FRI_1)).toHaveAttribute('aria-pressed', 'true')
    expect(time(FRI_2)).toHaveAttribute('aria-pressed', 'false')
    expect(actions.schedulePublish).not.toHaveBeenCalled()
    await press('Schedule')
    expect(bar().getByRole('status')).toHaveTextContent(whenWords(FRI_1, NOW))
    expect(actions.schedulePublish).not.toHaveBeenCalled()
    await press('Schedule it')
    expect(actions.schedulePublish).toHaveBeenCalledWith('master', FILM_ID, FRI_1)
  })

  it('a Short sees one week, then another', async () => {
    await open([readyFilm(), readyShort()], {}, 1)
    expect(time(SAT_1)).toBeEnabled()
    expect(
      panel().queryByRole('button', { name: new RegExp(`^${whenWords(SAT_2, NOW)}`) }),
    ).not.toBeInTheDocument()
    await click(panel().getByRole('button', { name: 'Show another week' }))
    expect(time(SAT_2)).toBeEnabled()
    expect(panel().queryByRole('button', { name: 'Show another week' })).not.toBeInTheDocument()
  })

  it('keeps the pick while other steps and videos are open', async () => {
    await open([readyFilm(), readyShort()])
    await click(time(FRI_2))
    await click(screen.getByRole('button', { name: /^1 Text/ }))
    await click(list().getAllByRole('button')[1]!)
    await click(list().getAllByRole('button')[0]!)
    await click(screen.getByRole('button', { name: /^3 Schedule/ }))
    expect(time(FRI_2)).toHaveAttribute('aria-pressed', 'true')
  })

  it('a taken time is off and says who has it', async () => {
    await open([readyFilm()], { channelTaken: [{ iso: FRI_1, projectTitle: 'Theranos' }] as never })
    expect(time(FRI_1)).toBeDisabled()
    expect(time(FRI_1)).toHaveTextContent('taken by Theranos')
  })

  it('says when no uploads are left before a time', async () => {
    await open([readyFilm()], { uploadsResumeAtIso: '2027-01-02T08:00:00.000Z' })
    expect(time(FRI_1)).toHaveTextContent('no uploads left before this')
    expect(time(FRI_2)).toBeEnabled()
  })

  it('says so when the channel has no times of this kind', async () => {
    await open([readyFilm()], { slots: [] })
    expect(panel().getByText(/No times are set for full videos/)).toBeInTheDocument()
  })

  it('a pick that is taken while the page is open is dropped, and the bar says why', async () => {
    const { refreshWith } = await open([readyFilm(), readyShort()])
    await click(time(FRI_1))
    refreshWith([readyFilm(), readyShort({ publishAtIso: FRI_1, status: 'scheduled' })])
    expect(bar().getByRole('status')).toHaveTextContent(
      'The time you picked is off now: taken by The signature. Pick another above.',
    )
    expect(bar().getByRole('button', { name: 'Schedule' })).toBeDisabled()
    expect(time(FRI_1)).toHaveAttribute('aria-pressed', 'false')
  })

  it('a pick that passes while the page is open is dropped too', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(NOW)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    show([readyFilm()])
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    await user.click(time(FRI_1))
    vi.setSystemTime(new Date(FRI_1).getTime() + 1000)
    await act(() => vi.advanceTimersByTimeAsync(31_000))
    expect(bar().getByRole('status')).toHaveTextContent(/off now: in the past/)
  })
})

describe('a talking-point Short', () => {
  const point = (item: DeepPartial<PublishItemModel> = {}) =>
    readyShort({}, { shortKind: 'point', ...item })
  const outAt = (iso: string, status: 'scheduled' | 'live' = 'scheduled') =>
    readyFilm({ status, youtubeVideoId: 'abc', publishAtIso: iso })

  it('starts on its suggested time', async () => {
    await open([outAt(FRI_1), point({ suggestedPublishAtIso: SAT_2 })], {}, 1)
    await press('Schedule')
    await press('Schedule it')
    expect(actions.schedulePublish).toHaveBeenCalledWith('short', SHORT_ID, SAT_2)
  })

  it('has no time before the full video', async () => {
    await open([outAt(FRI_1), point()], {}, 1)
    expect(time(SAT_1)).toBeDisabled()
    expect(time(SAT_1)).toHaveTextContent('before the full video')
  })

  it('is not published now until the full video is live', async () => {
    const { unmount } = await open([outAt(FRI_1), point()], {}, 1)
    expect(panel().getByRole('button', { name: 'Publish now' })).toBeDisabled()
    expect(panel().getByText('Publish now opens once the full video is live.')).toBeInTheDocument()
    unmount()
    await open([outAt('2026-12-20T15:00:00.000Z', 'live'), point()], {}, 1)
    expect(panel().getByRole('button', { name: 'Publish now' })).toBeEnabled()
  })
})

describe('another time', () => {
  const type = (value: string) =>
    fireEvent.change(panel().getByLabelText('Another time'), { target: { value } })
  const use = () => panel().getByRole('button', { name: 'Use this time' })

  it('takes any moment ahead of now, in the own time', async () => {
    await open([readyFilm()])
    expect(use()).toBeDisabled()
    type('2027-01-05T18:30')
    await click(use())
    await press('Schedule')
    await press('Schedule it')
    expect(actions.schedulePublish).toHaveBeenCalledWith(
      'master',
      FILM_ID,
      new Date('2027-01-05T18:30').toISOString(),
    )
  })

  it('says why a time cannot be used', async () => {
    await open([readyFilm()], { channelTaken: [{ iso: FRI_1, projectTitle: 'Theranos' }] as never })
    type('2026-12-01T10:00')
    expect(panel().getByText('That time is in the past.')).toBeInTheDocument()
    expect(use()).toBeDisabled()
    const at = new Date(FRI_1)
    const pad = (n: number) => String(n).padStart(2, '0')
    type(
      `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`,
    )
    expect(panel().getByText('That time is taken by Theranos.')).toBeInTheDocument()
    expect(use()).toBeDisabled()
  })
})

describe('Publish now', () => {
  it.each([
    [false, /stays private/, 'Upload it now'],
    [true, /goes public as soon as YouTube finishes it/, 'Upload and go public'],
  ])('says what happens before it uploads (audit passed: %s)', async (passed, words, confirm) => {
    await open([readyFilm()], { apiAuditPassed: passed })
    await click(panel().getByRole('button', { name: 'Publish now' }))
    expect(bar().getByRole('status')).toHaveTextContent(words)
    expect(actions.publishNow).not.toHaveBeenCalled()
    await press(confirm)
    expect(actions.publishNow).toHaveBeenCalledWith('master', FILM_ID)
  })

  it('is off while text is typed and not saved, and says why', async () => {
    await open([readyFilm()])
    await click(screen.getByRole('button', { name: /^1 Text/ }))
    await click(screen.getByRole('button', { name: 'Edit the description' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), {
      target: { value: 'New words.' },
    })
    await click(screen.getByRole('button', { name: /^3 Schedule/ }))
    expect(panel().getByRole('button', { name: 'Publish now' })).toBeDisabled()
    expect(panel().getByText('Save the text first.')).toBeInTheDocument()
  })

  it('repeats the warnings before it asks', async () => {
    await open([readyFilm({ descriptionBody: null })])
    await click(panel().getByRole('button', { name: 'Publish now' }))
    expect(bar().getByRole('status')).toHaveTextContent(/description.*It uploads now/)
  })

  it('a question about one time goes when another is picked', async () => {
    await open([readyFilm()])
    await click(time(FRI_1))
    await press('Schedule')
    await click(time(FRI_2))
    expect(bar().queryByRole('button', { name: 'Schedule it' })).not.toBeInTheDocument()
    await press('Schedule')
    await press('Schedule it')
    expect(actions.schedulePublish).toHaveBeenCalledWith('master', FILM_ID, FRI_2)
  })

  it('is off while something is missing, as the bar says', async () => {
    await open([shortItem()])
    expect(panel().getByRole('button', { name: 'Publish now' })).toBeDisabled()
    expect(bar().getByRole('status')).toHaveTextContent(/^Missing:/)
  })
})

it('says which people are made by AI, and that YouTube is told', async () => {
  await open([
    readyFilm({}, { syntheticLikenesses: ['Jan Marsalek', 'Ann'], inventedPeople: ['Ann'] }),
  ])
  expect(panel().getByText(/AI likenesses of real people: Jan Marsalek\./)).toBeInTheDocument()
  expect(panel().getByText(/People invented with AI: Ann\./)).toBeInTheDocument()
  expect(panel().getByText(/The altered-content label is set on upload\./)).toBeInTheDocument()
})

it('warns before scheduling when words on a picture are not saved', async () => {
  const user = userEvent.setup()
  show([readyFilm()])
  await user.click(screen.getByRole('button', { name: /^2 Thumbnails/ }))
  await user.click(screen.getByRole('button', { name: /^Change picture/ }))
  await user.type(screen.getByRole('textbox', { name: 'Headline' }), '!')
  await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
  await user.click(time(FRI_1))
  expect(bar().getByRole('status')).toHaveTextContent(
    'The words on a picture are changed and not saved.',
  )
})
