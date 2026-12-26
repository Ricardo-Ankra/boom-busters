import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { FILM_ID, SHORT_ID, filmItem } from '@/lib/publish-item.fixture'
import type { DeepPartial } from '@/lib/publish-item.fixture'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { actions, resetActions } from './test-actions'
import {
  AHEAD,
  LIVE,
  bar,
  list,
  picture,
  placed,
  purple,
  readyShort,
  show,
  title,
} from './test-screen'
import type { RecordPatch } from './test-screen'
import { whenWords } from './when'

beforeEach(resetActions)

const SCHEDULED = { status: 'scheduled' as const, youtubeVideoId: 'abc', publishAtIso: AHEAD }
const STUDIO = 'https://studio.youtube.com/video/abc/edit'
const film = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  filmItem({
    studioUrl: STUDIO,
    ...item,
    record: { ...placed([['a', 'p1']], { phase: 'published', locked: [0] }), ...LIVE, ...record },
  })
const short = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  readyShort({ ...LIVE, ...record }, { studioUrl: STUDIO, relatedLinkChecked: true, ...item })
const user = userEvent.setup()
const click = (element: HTMLElement) => user.click(element)
const panel = () => within(screen.getByRole('region', { name: 'On YouTube' }))
const part = (name: string) => within(screen.getByRole('region', { name }))
const press = (name: string) => click(bar().getByRole('button', { name }))

describe('the time and what can be done with it', () => {
  it('a scheduled video says when it goes out and can move', () => {
    show([film(SCHEDULED)])
    expect(panel().getByText(/^Goes out/)).toBeInTheDocument()
    expect(panel().getByRole('button', { name: 'Move' })).toBeEnabled()
    expect(panel().getByRole('link', { name: 'Open in Studio' })).toHaveAttribute('href', STUDIO)
  })
  it('a live video says since when, and cannot move', () => {
    show([film()])
    expect(panel().getByText(/^Live since/)).toBeInTheDocument()
    expect(panel().queryByRole('button', { name: 'Move' })).not.toBeInTheDocument()
  })
  it('one whose time has passed says that it is not public yet', () => {
    show([film({ status: 'scheduled' })])
    expect(panel().getByText('Not public yet')).toBeInTheDocument()
    // The bar offers it, so the panel does not.
    expect(bar().getByRole('button', { name: 'Refresh from YouTube' })).toBeEnabled()
    expect(panel().queryByRole('button', { name: 'Refresh from YouTube' })).not.toBeInTheDocument()
  })

  it('Move opens the times, and only the second press changes the time', async () => {
    show([film(SCHEDULED)])
    await click(panel().getByRole('button', { name: 'Move' }))
    const times = part('Move to another time')
    expect(bar().getByRole('button', { name: 'Move' })).toBeDisabled()
    expect(times.queryByRole('button', { name: 'Publish now' })).not.toBeInTheDocument()
    const free = times
      .getAllByRole('button', { pressed: false })
      .find((button) => !button.hasAttribute('disabled'))!
    await click(free)
    await press('Move')
    expect(actions.reschedulePublish).not.toHaveBeenCalled()
    await press('Move it')
    expect(actions.reschedulePublish).toHaveBeenCalledWith(
      'master',
      FILM_ID,
      expect.stringMatching(/T15:00:00\.000Z$/),
    )
    expect(screen.queryByRole('region', { name: 'Move to another time' })).not.toBeInTheDocument()
  })

  it('keeps the time it has', async () => {
    show([film(SCHEDULED)])
    await click(panel().getByRole('button', { name: 'Move' }))
    await press('Keep the time it has')
    expect(screen.queryByRole('region', { name: 'Move to another time' })).not.toBeInTheDocument()
    expect(panel().getByText(/^Goes out/)).toHaveTextContent(whenWords(AHEAD, new Date()))
    expect(actions.reschedulePublish).not.toHaveBeenCalled()
  })
})

describe('a Short', () => {
  it('the link is asked for in the bar, and nowhere else', async () => {
    show([short({}, { relatedLinkChecked: false })])
    expect(panel().queryByRole('button', { name: 'The link is set' })).not.toBeInTheDocument()
    await press('The link is set')
    expect(actions.setShortRelatedLink).toHaveBeenCalledWith(SHORT_ID, true)
  })
  it('and in the panel while the bar asks for something else', async () => {
    show([short({ youtubeTextPending: true }, { relatedLinkChecked: false })])
    expect(bar().getByRole('button', { name: 'Update on YouTube' })).toBeEnabled()
    await click(panel().getByRole('button', { name: 'The link is set' }))
    expect(actions.setShortRelatedLink).toHaveBeenCalledWith(SHORT_ID, true)
  })
  it('says so when the link is set', () => {
    show([short()])
    expect(panel().getByText('The related video link is set.')).toBeInTheDocument()
  })
  it('refreshes from YouTube', async () => {
    show([short()])
    await click(panel().getByRole('button', { name: 'Refresh from YouTube' }))
    expect(actions.refreshAnalytics).toHaveBeenCalledWith(FILM_ID)
  })

  it('posting the link comment asks first', async () => {
    show([short()])
    await click(panel().getByRole('button', { name: 'Post link comment' }))
    expect(actions.requestLinkCommentAction).not.toHaveBeenCalled()
    expect(bar().getByRole('status')).toHaveTextContent(/comment with the link to the full video/)
    await press('Post it')
    expect(actions.requestLinkCommentAction).toHaveBeenCalledWith(SHORT_ID)
  })
  it('a comment that waits has no button', () => {
    show([short({ linkCommentStatus: 'pending' })])
    expect(
      panel().getByText(
        'The link comment posts once this Short and the full video are both public.',
      ),
    ).toBeInTheDocument()
    expect(panel().queryByRole('button', { name: /link comment/ })).not.toBeInTheDocument()
  })
  it('a posted comment leads to Studio to pin it', () => {
    show([short({ linkCommentStatus: 'posted' })])
    expect(panel().getByRole('link', { name: 'Pin it in Studio' })).toHaveAttribute(
      'href',
      'https://studio.youtube.com/video/abc/comments',
    )
  })
  it('a failed comment says why and can be tried again', async () => {
    show([short({ linkCommentStatus: 'failed', linkCommentError: 'Comments are off.' })])
    expect(panel().getByText('Comments are off.')).toBeInTheDocument()
    await click(panel().getByRole('button', { name: 'Post link comment again' }))
    await press('Post it')
    expect(actions.requestLinkCommentAction).toHaveBeenCalledWith(SHORT_ID)
  })
  it('has no viewers part, no test and no search report', () => {
    show([short()])
    expect(screen.queryByText('How many viewers are still watching')).not.toBeInTheDocument()
    expect(screen.queryByText('Title and thumbnail test')).not.toBeInTheDocument()
    expect(screen.queryByText('Search report and demand now')).not.toBeInTheDocument()
  })
})

describe('the viewers of a film', () => {
  it('says when the numbers come, with the refresh beside it', async () => {
    show([film()])
    const viewers = part('How many viewers are still watching')
    expect(viewers.getByText(/once a day/)).toBeInTheDocument()
    await click(viewers.getByRole('button', { name: 'Refresh from YouTube' }))
    expect(actions.refreshAnalytics).toHaveBeenCalledWith(FILM_ID)
  })
  it('draws the curve with the chapters under it', () => {
    show([film()], {
      analytics: {
        videoId: 'abc',
        snapshotDateIso: '2026-12-20T00:00:00.000Z',
        views: 1500,
        avgViewDurationSec: 300,
        retentionCurve: [
          { pct: 0, ratio: 1 },
          { pct: 100, ratio: 0.3 },
        ],
      },
    })
    const viewers = part('How many viewers are still watching')
    expect(viewers.getByRole('img', { name: /3 chapter/ })).toBeInTheDocument()
    expect(viewers.getByText('The hole')).toBeInTheDocument()
  })
})

describe('the text on YouTube', () => {
  const compared = (same: boolean) => ({
    ok: true,
    comparison: {
      live: { title: 'T', description: 'Old words.', tags: ['old'] },
      next: { description: same ? 'Old words.' : 'New words.', tags: ['new'] },
      same,
      warning: null,
    },
  })

  it('is edited here and saved from the bar', async () => {
    show([short()])
    const text = part('Text on YouTube')
    await click(text.getByRole('button', { name: 'Edit the description' }))
    await user.type(text.getByRole('textbox', { name: 'Description' }), ' Ever.')
    expect(text.getByRole('button', { name: 'Compare with YouTube' })).toBeDisabled()
    await press('Save the text')
    expect(actions.savePublishDraft).toHaveBeenCalledWith('short', SHORT_ID, {
      descriptionBody: 'EY would not sign. Ever.',
    })
  })

  it('compares at any time, sends nothing, and closes again', async () => {
    actions.compareWithYoutube.mockResolvedValue(compared(true))
    // Newer browsers answer a scroll with a promise.
    Element.prototype.scrollIntoView = vi.fn(() => Promise.resolve()) as never
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })
    show([short()])
    const text = part('Text on YouTube')
    await click(text.getByRole('button', { name: 'Compare with YouTube' }))
    expect(actions.compareWithYoutube).toHaveBeenCalledWith('short', SHORT_ID)
    expect(await text.findByRole('region', { name: 'On YouTube now' })).toBeInTheDocument()
    expect(bar().getByRole('alert')).toHaveTextContent('YouTube already has this text.')
    expect(bar().queryByRole('button', { name: 'Replace the text' })).not.toBeInTheDocument()
    await click(text.getByRole('button', { name: 'Close the comparison' }))
    expect(screen.queryByRole('region', { name: 'On YouTube now' })).not.toBeInTheDocument()
    expect(actions.updateOnYoutube).not.toHaveBeenCalled()
  })

  it('an update shows both texts in this part', async () => {
    actions.compareWithYoutube.mockResolvedValue(compared(false))
    show([short({ youtubeTextPending: true })])
    await press('Update on YouTube')
    const text = part('Text on YouTube')
    await waitFor(() => expect(text.getByText('New words.')).toBeInTheDocument())
    expect(text.queryByRole('button', { name: 'Close the comparison' })).not.toBeInTheDocument()
  })

  it('waits for the result of a running test, and says so', () => {
    show([film({ testStartedAtIso: LIVE.publishAtIso })])
    const text = part('Text on YouTube')
    expect(text.getByRole('button', { name: 'Compare with YouTube' })).toBeDisabled()
    expect(text.getByText(/Record how the test ended first/)).toBeInTheDocument()
  })
})

describe('the folded parts', () => {
  it('everything else: writing again, other titles and pictures', async () => {
    const extra = picture('p9')
    show([
      film({
        ...placed([['a', 'p1']], { phase: 'published', locked: [0], spare: [extra] }),
        ...LIVE,
      }),
    ])
    expect(screen.getByText('Everything else made for this video')).toBeInTheDocument()
    const others = within(screen.getByRole('list', { name: 'Other titles' }))
    expect(others.queryByText('Title a')).not.toBeInTheDocument()
    await click(others.getByRole('button', { name: 'Use Title b' }))
    expect(actions.chooseTitleAction).toHaveBeenCalledWith('b')
    await click(part('Not in use').getByRole('button', { name: /^Use this picture/ }))
    expect(actions.addAsVariant).toHaveBeenCalledWith(FILM_ID, { thumbnailId: 'p9' })
    await click(screen.getByRole('button', { name: 'Write the description and tags' }))
    expect(bar().getByRole('button', { name: 'Write them' })).toBeInTheDocument()
  })

  it('nothing more goes into a test that has started', () => {
    show([
      film({
        ...placed(
          [
            ['a', 'p1'],
            ['b', 'p2'],
          ],
          {
            phase: 'testing',
            locked: [0, 1],
            spare: [picture('p9')],
          },
        ),
        ...LIVE,
        testStartedAtIso: LIVE.publishAtIso,
      }),
    ])
    expect(screen.getByRole('button', { name: 'Use Title c' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Use this picture/ })).toBeDisabled()
  })

  it('a Short can copy its other titles, and no more', () => {
    show([short({ titles: [title('a'), title('b')] })])
    expect(screen.getByRole('button', { name: 'Copy Title a' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Use Title a' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit Title a' })).not.toBeInTheDocument()
  })

  it('Start over asks first and says what stays on YouTube', async () => {
    show([film()])
    await click(screen.getByRole('button', { name: 'Start over on YouTube' }))
    expect(bar().getByRole('status')).toHaveTextContent(/delete it in Studio/)
    expect(actions.unlinkPublishRecord).not.toHaveBeenCalled()
    await press('Forget this upload')
    expect(actions.unlinkPublishRecord).toHaveBeenCalledWith('master', FILM_ID)
  })

  it('a failed upload with a video on YouTube has it under the steps, one without has not', () => {
    const { unmount } = show([film({ status: 'failed', errorMessage: 'It broke.' })])
    expect(screen.getByRole('navigation', { name: 'Steps' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start over on YouTube' })).toBeInTheDocument()
    unmount()
    show([film({ status: 'failed', youtubeVideoId: null, errorMessage: 'It broke.' })])
    expect(screen.queryByRole('button', { name: 'Start over on YouTube' })).not.toBeInTheDocument()
  })
})

const demand: Partial<PublishModel> = {
  searchReports: {
    frozen: [],
    live: null,
    rankChecks: [],
    dismissed: [],
  },
}
it('the search part is only there when there is something in it', () => {
  show([film()], demand)
  expect(screen.queryByText('Search report and demand now')).not.toBeInTheDocument()
})

it('has one purple button at most in every state', async () => {
  for (const items of [
    [film()],
    [film(SCHEDULED)],
    [film({ youtubeTextPending: true })],
    [short()],
    [short({}, { relatedLinkChecked: false })],
  ]) {
    const { unmount } = show(items)
    await click(list().getAllByRole('button')[0]!)
    expect(screen.queryAllByRole('button').length).toBeGreaterThan(3)
    expect(purple().length).toBeLessThanOrEqual(1)
    unmount()
  }
})
