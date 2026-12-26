import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FILM_ID, filmItem, SHORT_ID, shortItem } from '@/lib/publish-item.fixture'
import type { PublishItemModel } from '@/lib/publish-review'
import { actions, refresh, resetActions, toast } from './test-actions'
import {
  AHEAD,
  bar,
  list,
  LIVE,
  PAST,
  picture,
  placed,
  purple,
  readyShort,
  show,
  textDone,
} from './test-screen'

beforeEach(resetActions)

describe('the list', () => {
  it('opens on the video that needs the owner first, at its first open step', () => {
    show([textDone(), readyShort()])
    expect(screen.getByRole('heading', { name: 'Title a' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^2 Thumbnails/ })).toHaveAttribute(
      'aria-current',
      'step',
    )
  })

  it('gives each video its kind, name, status and what is left to do', () => {
    show([textDone(LIVE), readyShort(LIVE), shortItem({ targetId: 's2', notReadyReason: 'x' })])
    const [film, short, other] = list().getAllByRole('button')
    expect(film).toHaveTextContent(/Full video.*Title a|Full video.*Wirecard/)
    expect(film).toHaveTextContent('Live since')
    expect(short).toHaveTextContent('To do: set the related video link')
    expect(short).toHaveAttribute('aria-current', 'true')
    expect(film).not.toHaveAttribute('aria-current')
    expect(other).toHaveTextContent('Not rendered yet')
  })

  it("says how many uploads are used and confirms Done in place, not in the open video's bar", async () => {
    const user = userEvent.setup()
    show([textDone()])
    expect(list().getByText(/1 of 4 uploads used today/)).toBeInTheDocument()
    await user.click(list().getByRole('button', { name: 'Mark project as Done' }))
    expect(actions.markProjectDone).not.toHaveBeenCalled()
    await user.click(list().getByRole('button', { name: 'Mark it Done' }))
    expect(actions.markProjectDone).toHaveBeenCalledWith(FILM_ID)
  })

  it('shows the private-uploads line only until the audit has passed', () => {
    const { unmount } = show([textDone()])
    expect(screen.getByText(/Uploads stay private for now/)).toBeInTheDocument()
    unmount()
    show([textDone()], { apiAuditPassed: true })
    expect(screen.queryByText(/Uploads stay private for now/)).not.toBeInTheDocument()
  })

  it('has a screen with no videos', () => {
    show([])
    expect(screen.getByText('There is nothing to publish yet.')).toBeInTheDocument()
  })

  it('a film with no record, and a Short with none, open on a working first step', async () => {
    const user = userEvent.setup()
    show([filmItem(), shortItem()])
    expect(bar().getByRole('button', { name: 'Write title, description and tags' })).toBeEnabled()
    await user.click(list().getAllByRole('button')[1]!)
    expect(screen.getByRole('button', { name: /^1 Text/ })).toHaveAttribute('aria-current', 'step')
    expect(bar().getByRole('button', { name: 'Write title, description and tags' })).toBeEnabled()
  })
})

describe('the bar', () => {
  it('goes to the next step, which opens it', async () => {
    const user = userEvent.setup()
    show([textDone()])
    await user.click(screen.getByRole('button', { name: /^1 Text/ }))
    expect(screen.getByRole('region', { name: 'Text' })).toBeInTheDocument()
    await user.click(bar().getByRole('button', { name: 'Next: Thumbnails' }))
    expect(screen.getByRole('region', { name: 'Thumbnails' })).toBeInTheDocument()
  })

  it('asks in the bar, and runs only on the second press', async () => {
    const user = userEvent.setup()
    show([filmItem()])
    await user.click(bar().getByRole('button', { name: 'Write title, description and tags' }))
    expect(bar().getByRole('status')).toHaveTextContent(/at most 60 VidIQ credits/)
    expect(actions.writeVideoText).not.toHaveBeenCalled()
    const confirm = bar().getByRole('button', { name: 'Write it' })
    expect(confirm).toHaveFocus()
    expect(confirm).toHaveAccessibleDescription(/at most 60 VidIQ credits/)
    await user.click(confirm)
    expect(actions.writeVideoText).toHaveBeenCalledWith('master', FILM_ID)
    expect(refresh).toHaveBeenCalled()
    expect(bar().queryByRole('button', { name: 'Write it' })).not.toBeInTheDocument()
  })

  it('the second half of a double click does not confirm', () => {
    show([filmItem()])
    fireEvent.click(bar().getByRole('button', { name: 'Write title, description and tags' }), {
      detail: 1,
    })
    fireEvent.click(bar().getByRole('button', { name: 'Write it' }), { detail: 2 })
    expect(actions.writeVideoText).not.toHaveBeenCalled()
  })

  it('Cancel puts the focus back and runs nothing', async () => {
    const user = userEvent.setup()
    show([filmItem()])
    await user.click(bar().getByRole('button', { name: 'Write title, description and tags' }))
    await user.click(bar().getByRole('button', { name: 'Cancel' }))
    expect(bar().getByRole('button', { name: 'Write title, description and tags' })).toHaveFocus()
    expect(actions.writeVideoText).not.toHaveBeenCalled()
  })

  it('another step or video drops the question', async () => {
    const user = userEvent.setup()
    show([filmItem(), readyShort()])
    const ask = () =>
      user.click(bar().getByRole('button', { name: 'Write title, description and tags' }))
    await ask()
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    expect(bar().queryByRole('button', { name: 'Write it' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^1 Text/ }))
    await ask()
    await user.click(list().getAllByRole('button')[1]!)
    expect(bar().queryByRole('button', { name: 'Write it' })).not.toBeInTheDocument()
    expect(actions.writeVideoText).not.toHaveBeenCalled()
  })

  it("shows the server's refusal where the press was", async () => {
    const user = userEvent.setup()
    actions.writeVideoText.mockResolvedValueOnce({ ok: false, error: 'There are no claims.' })
    show([filmItem()])
    await user.click(bar().getByRole('button', { name: 'Write title, description and tags' }))
    await user.click(bar().getByRole('button', { name: 'Write it' }))
    expect(await bar().findByText('There are no claims.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    expect(bar().queryByText('There are no claims.')).not.toBeInTheDocument()
  })

  it('says why Schedule is off and goes to what is missing', async () => {
    const user = userEvent.setup()
    show([filmItem()])
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    const off = bar().getByRole('button', { name: 'Schedule' })
    expect(off).toBeDisabled()
    expect(off).toHaveAccessibleDescription(/^Missing: a title/)
    await user.click(bar().getByRole('button', { name: 'Go to Text' }))
    expect(screen.getByRole('region', { name: 'Text' })).toBeInTheDocument()
  })

  it('leads to another stage by a link', async () => {
    const user = userEvent.setup()
    show([filmItem({ notReadyReason: 'x' })])
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    expect(bar().getByRole('link', { name: 'Go to Assembly' })).toHaveAttribute(
      'href',
      '?stage=assembly',
    )
  })

  it('one press is enough for what costs nothing: the link, a retry', async () => {
    const user = userEvent.setup()
    show([
      textDone(LIVE),
      readyShort(LIVE),
      readyShort(
        { status: 'failed', publishAtIso: AHEAD, errorMessage: 'No.' },
        { targetId: 's2' },
      ),
    ])
    // The failed Short opens first.
    await user.click(bar().getByRole('button', { name: 'Retry upload' }))
    expect(actions.retryPublish).toHaveBeenCalledWith('short', 's2')
    await user.click(list().getAllByRole('button')[1]!)
    await user.click(bar().getByRole('button', { name: 'The link is set' }))
    expect(actions.setShortRelatedLink).toHaveBeenCalledWith(SHORT_ID, true)
  })

  it('starts a waiting upload again on the time it holds', async () => {
    const user = userEvent.setup()
    show([textDone(LIVE), readyShort({ publishAtIso: AHEAD, errorMessage: 'No.' })])
    await user.click(bar().getByRole('button', { name: 'Start the upload again' }))
    expect(actions.schedulePublish).toHaveBeenCalledWith('short', SHORT_ID, AHEAD)
  })

  it('asks before it starts one whose time has passed: that would go public at once', async () => {
    const user = userEvent.setup()
    show([textDone(LIVE), readyShort({ publishAtIso: PAST, uploadWaitsUntilIso: AHEAD })], {
      apiAuditPassed: true,
    })
    await user.click(list().getAllByRole('button')[1]!)
    await user.click(screen.getByRole('button', { name: /^2 Schedule/ }))
    await user.click(bar().getByRole('button', { name: 'Start the upload again' }))
    expect(actions.publishNow).not.toHaveBeenCalled()
    expect(bar().getByRole('status')).toHaveTextContent(/goes public as soon as/)
    await user.click(bar().getByRole('button', { name: 'Upload and go public' }))
    expect(actions.publishNow).toHaveBeenCalledWith('short', SHORT_ID)
  })
})

describe('a question that is out of date', () => {
  it('goes when the words it was asked about change', async () => {
    const user = userEvent.setup()
    show([
      filmItem({
        record: placed([['a', 'p1']], { pictures: { p1: { hasPicture: true } } }),
      }),
    ])
    await user.click(screen.getByRole('button', { name: /^2 Thumbnails/ }))
    await user.click(screen.getByRole('button', { name: /^Change picture/ }))
    const words = screen.getByLabelText('What to change in it')
    await user.type(words, 'Make it darker')
    await user.click(screen.getByRole('button', { name: 'Change this picture' }))
    expect(bar().getByRole('button', { name: 'Change it' })).toBeInTheDocument()
    await user.type(words, ', at night')
    expect(bar().queryByRole('button', { name: 'Change it' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change this picture' }))
    await user.click(bar().getByRole('button', { name: 'Change it' }))
    expect(actions.changeThumbnailPicture).toHaveBeenCalledWith('p1', 'Make it darker, at night')
  })

  it('is never asked under another video, nor is its refusal shown there', async () => {
    const user = userEvent.setup()
    let answer: (value: unknown) => void = () => {}
    actions.compareWithYoutube.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    show([textDone({ ...LIVE, youtubeTextPending: true }), readyShort(LIVE)])
    await user.click(bar().getByRole('button', { name: 'Update on YouTube' }))
    await user.click(list().getAllByRole('button')[1]!)
    await act(async () =>
      answer({
        ok: true,
        comparison: {
          live: { title: 'T', description: 'Old words.', tags: [] },
          next: { description: 'New words.', tags: [] },
          same: false,
          warning: null,
        },
      }),
    )
    expect(screen.getByRole('heading', { name: 'The signature' })).toBeInTheDocument()
    expect(bar().queryByRole('button', { name: 'Replace the text' })).not.toBeInTheDocument()
    expect(screen.queryByText('Old words.')).not.toBeInTheDocument()
  })

  it('a slow refusal is not said under another video', async () => {
    const user = userEvent.setup()
    let answer: (value: unknown) => void = () => {}
    actions.compareWithYoutube.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    show([textDone({ ...LIVE, youtubeTextPending: true }), readyShort(LIVE)])
    await user.click(bar().getByRole('button', { name: 'Update on YouTube' }))
    await user.click(list().getAllByRole('button')[1]!)
    await act(async () => answer({ ok: false, error: 'YouTube did not answer.' }))
    expect(bar().queryByText('YouTube did not answer.')).not.toBeInTheDocument()
  })
})

describe('Update on YouTube', () => {
  const pending = () => textDone({ ...LIVE, youtubeTextPending: true })
  const texts = (same: boolean) => ({
    ok: true,
    comparison: {
      live: { title: 'T', description: 'Old words.', tags: ['old'] },
      next: { description: 'New words.', tags: ['new'] },
      same,
      warning: same ? null : 'Check the chapter times.',
    },
  })

  it('shows both texts, and sends the shown ones on the second press', async () => {
    const user = userEvent.setup()
    actions.compareWithYoutube.mockResolvedValue(texts(false))
    show([pending()])
    await user.click(bar().getByRole('button', { name: 'Update on YouTube' }))
    expect(
      within(screen.getByRole('region', { name: 'On YouTube now' })).getByText('Old words.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Check the chapter times.')).toBeInTheDocument()
    expect(actions.updateOnYoutube).not.toHaveBeenCalled()
    const confirm = bar().getByRole('button', { name: 'Replace the text' })
    await waitFor(() => expect(confirm).toHaveFocus())
    await user.click(confirm)
    expect(actions.updateOnYoutube).toHaveBeenCalledWith('master', FILM_ID, {
      live: texts(false).comparison.live,
      next: texts(false).comparison.next,
    })
    expect(screen.queryByText('Old words.')).not.toBeInTheDocument()
  })

  it('Cancel puts both texts away', async () => {
    const user = userEvent.setup()
    actions.compareWithYoutube.mockResolvedValue(texts(false))
    show([pending()])
    await user.click(bar().getByRole('button', { name: 'Update on YouTube' }))
    await user.click(bar().getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Old words.')).not.toBeInTheDocument()
    expect(actions.updateOnYoutube).not.toHaveBeenCalled()
  })

  it('says so when YouTube already has it, and asks nothing', async () => {
    const user = userEvent.setup()
    actions.compareWithYoutube.mockResolvedValue(texts(true))
    show([pending()])
    await user.click(bar().getByRole('button', { name: 'Update on YouTube' }))
    expect(await bar().findByText('YouTube already has this text.')).toBeInTheDocument()
    expect(bar().queryByRole('button', { name: 'Replace the text' })).not.toBeInTheDocument()
  })
})

describe('one main button', () => {
  it.each([
    ['text needed', [filmItem()], null],
    ['schedule off', [filmItem()], /^3 Schedule/],
    ['after upload', [textDone(LIVE), readyShort(LIVE)], null],
  ])('%s', async (_name, items, open) => {
    const user = userEvent.setup()
    show(items as PublishItemModel[])
    if (open) await user.click(screen.getByRole('button', { name: open as RegExp }))
    expect(purple()).toHaveLength(1)
  })
  it('and while asking', async () => {
    const user = userEvent.setup()
    show([filmItem()])
    await user.click(bar().getByRole('button', { name: 'Write title, description and tags' }))
    expect(purple().map((button) => button.textContent)).toEqual(['Write it'])
  })
})

describe('opening a video', () => {
  it('moves the focus to its heading and marks its row', async () => {
    const user = userEvent.setup()
    show([textDone(), readyShort()])
    const row = list().getAllByRole('button')[1]!
    await user.click(row)
    expect(screen.getByRole('heading', { name: 'The signature' })).toHaveFocus()
    expect(row).toHaveAttribute('aria-current', 'true')
  })
  it('comes back to the step it was left on', async () => {
    const user = userEvent.setup()
    show([textDone(), readyShort()])
    await user.click(screen.getByRole('button', { name: /^3 Schedule/ }))
    await user.click(list().getAllByRole('button')[1]!)
    await user.click(list().getAllByRole('button')[0]!)
    expect(screen.getByRole('region', { name: 'Schedule' })).toBeInTheDocument()
  })
  it('stays on its step when the data under it changes', () => {
    const { refreshWith } = show([filmItem()])
    refreshWith([textDone()])
    expect(screen.getByRole('region', { name: 'Text' })).toBeInTheDocument()
  })
  it('shows what matters after upload in place of the steps', () => {
    show([textDone(LIVE)])
    expect(screen.queryByRole('button', { name: /^1 Text/ })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'On YouTube' })).toBeInTheDocument()
  })
})

describe('following a run', () => {
  it('re-reads the page while an upload is on its way, and not when all is still', () => {
    const { refreshWith } = show([textDone({ status: 'uploading' })])
    expect(screen.getByText('Updating automatically')).toBeInTheDocument()
    refreshWith([textDone()])
    expect(screen.queryByText('Updating automatically')).not.toBeInTheDocument()
  })
  const job = { running: true, state: 'running' as const, step: 'Writing', error: '' }
  it.each([
    ['a text is being written', filmItem({ record: { text: { job } } })],
    [
      'a picture is being made',
      filmItem({ record: { thumbnails: [picture('p1', { inFlight: true })] } }),
    ],
    ['an upload is on its way', textDone({ status: 'uploading' })],
  ])('while %s it re-reads the page only when something changed', async (_name, item) => {
    vi.useFakeTimers()
    const pulse = vi.fn(async () => Response.json({ pulse: 'at-render' }))
    vi.stubGlobal('fetch', pulse)
    try {
      show([item])
      await vi.advanceTimersByTimeAsync(3100)
      expect(pulse).toHaveBeenCalled()
      expect(refresh).not.toHaveBeenCalled()
      pulse.mockImplementation(async () => Response.json({ pulse: 'later' }))
      await vi.advanceTimersByTimeAsync(3100)
      expect(refresh).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('sees what changed between the page being read and its first look', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ pulse: 'refused-already' })),
    )
    try {
      show([textDone({ status: 'uploading' })])
      await vi.advanceTimersByTimeAsync(3100)
      expect(refresh).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('after asking YouTube it says so and keeps looking, then reads the page itself', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ pulse: 'at-render' })),
    )
    try {
      show([textDone({ ...LIVE, status: 'scheduled' })])
      expect(screen.queryByText('Updating automatically')).not.toBeInTheDocument()
      fireEvent.click(bar().getByRole('button', { name: 'Refresh from YouTube' }))
      await act(() => vi.advanceTimersByTimeAsync(100))
      expect(actions.refreshAnalytics).toHaveBeenCalled()
      expect(screen.getByText('Updating automatically')).toBeInTheDocument()
      expect(
        bar().getByText(/YouTube was asked\. The answer can take a minute or two/),
      ).toBeVisible()
      refresh.mockClear()
      await act(() => vi.advanceTimersByTimeAsync(121_000))
      expect(refresh).toHaveBeenCalled()
      expect(screen.queryByText('Updating automatically')).not.toBeInTheDocument()
      expect(bar().queryByText(/YouTube was asked/)).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})

it('tells the owner a press worked', async () => {
  const user = userEvent.setup()
  show([textDone(LIVE), readyShort(LIVE)])
  await user.click(bar().getByRole('button', { name: 'The link is set' }))
  await waitFor(() => expect(toast).toHaveBeenCalledWith({ title: 'Related link recorded' }))
})
