import { PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { PublishScreen } from './publish-screen'

/**
 * The Publish screen (build spec section 11.3): the audit checklist, the
 * status chips, the slot calendar's click-first scheduling, the title
 * picker, the composed-description live preview and the failed-upload
 * retry — all driven by visible labelled buttons.
 */

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth — which cannot load under jsdom. Same mock every screen test uses.
vi.mock('../actions', () => ({
  approveGate: vi.fn(),
  stopProject: vi.fn(),
}))

const generateDescription = vi.fn()
const generateTitles = vi.fn()
const markProjectDone = vi.fn()
const publishNow = vi.fn()
const refreshAnalytics = vi.fn()
const removeThumbnail = vi.fn()
const reschedulePublish = vi.fn()
const retryPublish = vi.fn()
const savePublishDraft = vi.fn()
const schedulePublish = vi.fn()
const scoreAllTitlesAction = vi.fn()
const unlinkPublishRecord = vi.fn()
const uploadThumbnail = vi.fn()
vi.mock('./publish-actions', () => ({
  generateDescription: (...args: unknown[]) => generateDescription(...args),
  generateTitles: (...args: unknown[]) => generateTitles(...args),
  markProjectDone: (...args: unknown[]) => markProjectDone(...args),
  publishNow: (...args: unknown[]) => publishNow(...args),
  refreshAnalytics: (...args: unknown[]) => refreshAnalytics(...args),
  removeThumbnail: (...args: unknown[]) => removeThumbnail(...args),
  reschedulePublish: (...args: unknown[]) => reschedulePublish(...args),
  retryPublish: (...args: unknown[]) => retryPublish(...args),
  savePublishDraft: (...args: unknown[]) => savePublishDraft(...args),
  schedulePublish: (...args: unknown[]) => schedulePublish(...args),
  scoreAllTitlesAction: (...args: unknown[]) => scoreAllTitlesAction(...args),
  unlinkPublishRecord: (...args: unknown[]) => unlinkPublishRecord(...args),
  uploadThumbnail: (...args: unknown[]) => uploadThumbnail(...args),
}))

// The master's thumbnail set (its own component) calls these; the screen
// tests never press them (thumbnail-set.test.tsx does).
// The thumbnail cards call the line-up's actions (Add as a variant); the screen tests never press them.
vi.mock('./line-up-actions', () => ({ addAsVariant: vi.fn() }))
vi.mock('./thumbnail-actions', () => ({
  generateThumbnailSet: vi.fn(),
  regenerateThumbnailPicture: vi.fn(),
  removeThumbnailAction: vi.fn(),
  saveThumbnail: vi.fn(),
}))

// The related-link reminder on scheduled Short cards records the Studio act
// through the Shorts screen's own action — same module, same bookkeeping.
const setShortRelatedLink = vi.fn()
vi.mock('@/app/(console)/c/[slug]/settings/thumbnail-reference-actions', () => ({
  addWinnerToReferences: vi.fn(),
}))
vi.mock('./shorts-actions', () => ({
  setShortRelatedLink: (...args: unknown[]) => setShortRelatedLink(...args),
}))

// The Search report card's buttons run these; the screen tests never press them.
vi.mock('./search-report-actions', () => ({
  addTermToKeywordsAction: vi.fn(),
  checkRankAction: vi.fn(),
  dismissTermAction: vi.fn(),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    generateDescription,
    generateTitles,
    markProjectDone,
    publishNow,
    refreshAnalytics,
    removeThumbnail,
    reschedulePublish,
    retryPublish,
    savePublishDraft,
    schedulePublish,
    scoreAllTitlesAction,
    setShortRelatedLink,
    unlinkPublishRecord,
    uploadThumbnail,
  ]) {
    action.mockResolvedValue({ ok: true })
  }
})

const PROJECT = '01J0000000000000000000000A'
const SHORT = '01HQ00000000000000000000S1'

function masterItem(overrides: Partial<PublishItemModel> = {}): PublishItemModel {
  return {
    targetType: 'master',
    targetId: PROJECT,
    label: 'Wirecard: The 1.9 Billion Euro Lie',
    shortKind: null,
    durationMs: 900_000,
    notReadyReason: null,
    syntheticLikenesses: [],
    cohesion: null,
    thumbnailSetCostUsd: null,
    studioUrl: null,
    styleReferencesLeftOut: null,
    relatedLinkChecked: null,
    record: null,
    ...overrides,
  }
}

function shortItem(overrides: Partial<PublishItemModel> = {}): PublishItemModel {
  return {
    targetType: 'short',
    targetId: SHORT,
    label: 'EY refused to sign the accounts.',
    shortKind: 'excerpt',
    durationMs: null,
    notReadyReason: null,
    syntheticLikenesses: [],
    cohesion: null,
    thumbnailSetCostUsd: null,
    studioUrl: null,
    styleReferencesLeftOut: null,
    relatedLinkChecked: false,
    record: null,
    ...overrides,
  }
}

function model(overrides: Partial<PublishModel> = {}): PublishModel {
  return {
    items: [masterItem()],
    chapters: [
      { id: '01HQ0000000000000000000CH1', title: 'The rise', startMs: 0 },
      { id: '01HQ0000000000000000000CH2', title: 'The hole', startMs: 312_000 },
      { id: '01HQ0000000000000000000CH3', title: 'The fall', startMs: 771_000 },
    ],
    sources: [{ url: 'https://example.com/ft-report', label: null }],
    hook: 'On a June morning in 2020, 1.9 billion euros stopped existing.',
    scriptVersion: 4,
    musicAttribution: null,
    disclaimer: PUBLISH_DISCLAIMER,
    footer: '',
    hasSearchBrief: false,
    titleScoreCredits: 5,
    // Friday 15:00 UTC long-form, Saturday 16:00 UTC Short — the defaults.
    slots: [
      { kind: 'longform', weekday: 5, timeUtc: '15:00' },
      { kind: 'short', weekday: 6, timeUtc: '16:00' },
    ],
    apiAuditPassed: false,
    dailyUploadBudget: 4,
    uploadsToday: 1,
    masterDurationMs: 900_000,
    analytics: null,
    searchReports: { frozen: [], live: null, rankChecks: [], dismissed: [] },
    ...overrides,
  }
}

function renderScreen(
  overrides: Partial<PublishModel> = {},
  live = false,
  canFinish = false,
  shortsOff = false,
) {
  return render(
    <PublishScreen
      projectId={PROJECT}
      model={model(overrides)}
      live={live}
      canFinish={canFinish}
      shortsOff={shortsOff}
    />,
  )
}

describe('PublishScreen when the format has Shorts off', () => {
  it('leaves the Short slots out of the calendar when the project has no Shorts', () => {
    renderScreen({}, false, false, true)
    expect(screen.queryAllByText(/· Short$/)).toHaveLength(0)
    expect(screen.getAllByText(/· long-form/).length).toBeGreaterThan(0)
  })

  it('keeps them when the project has Shorts rows, and when the format makes Shorts', () => {
    const { unmount } = renderScreen({ items: [masterItem(), shortItem()] }, false, false, true)
    expect(screen.getAllByText(/· Short$/).length).toBeGreaterThan(0)
    unmount()
    renderScreen()
    expect(screen.getAllByText(/· Short$/).length).toBeGreaterThan(0)
  })
})

describe('PublishScreen', () => {
  it('shows the private-until-audit checklist, ending in the Studio step', () => {
    renderScreen()
    expect(screen.getByText(/going public is a manual step/i)).toBeInTheDocument()
    expect(screen.getByText(/flip it to public in YouTube Studio/i)).toBeInTheDocument()
  })

  it('drops the checklist once the audit has passed', () => {
    renderScreen({ apiAuditPassed: true })
    expect(screen.queryByText(/going public is a manual step/i)).not.toBeInTheDocument()
  })

  it('says where the daily upload budget stands', () => {
    renderScreen()
    expect(screen.getByText(/1 of 4 upload starts used/i)).toBeInTheDocument()
  })

  it('the analytics pass has its promised button — one click, no ceremony', async () => {
    const user = userEvent.setup()
    renderScreen()
    await user.click(screen.getByRole('button', { name: 'Refresh analytics now' }))
    expect(refreshAnalytics).toHaveBeenCalledTimes(1)
    expect(refreshAnalytics).toHaveBeenCalledWith(expect.any(String))
  })

  it('schedules the selected item from the slot button, record-first ISO in hand', async () => {
    const user = userEvent.setup()
    renderScreen()

    const buttons = screen.getAllByRole('button', { name: 'Schedule here' })
    expect(buttons.length).toBeGreaterThan(0)
    await user.click(buttons[0]!)

    expect(schedulePublish).toHaveBeenCalledTimes(1)
    const [targetType, targetId, iso] = schedulePublish.mock.calls[0] as [string, string, string]
    expect(targetType).toBe('master')
    expect(targetId).toBe(PROJECT)
    // A real future instant on the configured long-form slot: Friday 15:00 UTC.
    const at = new Date(iso)
    expect(at.getTime()).toBeGreaterThan(Date.now())
    expect(at.getUTCDay()).toBe(5)
    expect(at.getUTCHours()).toBe(15)
  })

  it('never offers a long-form slot to a Short, and says why', () => {
    renderScreen({ items: [shortItem()] })
    // The only offered slots are the Saturday Short ones; the Friday
    // long-form cells explain themselves instead of offering a button.
    expect(screen.getAllByText('Wrong format for this slot').length).toBeGreaterThan(0)
    for (const button of screen.getAllByRole('button', { name: 'Schedule here' })) {
      expect(button).toBeInTheDocument()
    }
  })

  it('each card says which video it is: the full video, the teaser, an excerpt', () => {
    renderScreen({
      items: [
        masterItem(),
        shortItem({
          targetId: '01HQ00000000000000000TEASER',
          label: 'How Wirecard hid 1.9 billion',
          shortKind: 'teaser',
        }),
        shortItem(),
      ],
    })
    expect(screen.getByText('Full video')).toBeInTheDocument()
    expect(screen.getByText('Teaser short')).toBeInTheDocument()
    expect(screen.getByText('Excerpt short')).toBeInTheDocument()
  })

  it('an unready item gets its reason, not a schedule button', () => {
    renderScreen({
      items: [masterItem({ notReadyReason: 'There is no finished master render yet.' })],
    })
    expect(screen.getByText('There is no finished master render yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Schedule here' })).not.toBeInTheDocument()
  })

  it('previews exactly what will be written: hook, chapters, sources, disclaimer', () => {
    renderScreen()
    const preview = screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40)))
    expect(preview.textContent).toContain('1.9 billion euros stopped existing')
    expect(preview.textContent).toContain('Chapters:')
    expect(preview.textContent).toContain('0:00 The rise')
    expect(preview.textContent).toContain('5:12 The hole')
    expect(preview.textContent).toContain('Sources:')
    expect(preview.textContent).toContain('https://example.com/ft-report')
  })

  it("previews the channel's own disclaimer, not Boom & Busters'", () => {
    renderScreen({ disclaimer: 'This is education, not advice.' })
    const preview = screen.getByText(/This is education, not advice\./)
    expect(preview.textContent).not.toContain(PUBLISH_DISCLAIMER.slice(0, 40))
  })

  it('a Short composes without chapter stamps — they mean nothing there', () => {
    renderScreen({ items: [shortItem()] })
    const preview = screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40)))
    expect(preview.textContent).not.toContain('Chapters:')
  })

  it('picking a generated title fills the field; saving is explicit', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'draft',
            publishAtIso: null,
            youtubeVideoId: null,
            errorMessage: null,
            title: null,
            titleOptions: ['[mock] How Wirecard actually happened', '[mock] Nine days to zero'],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    await user.click(screen.getByRole('radio', { name: /nine days to zero/i }))
    await user.click(screen.getByRole('button', { name: /save draft/i }))

    expect(savePublishDraft).toHaveBeenCalledWith(
      'master',
      PROJECT,
      expect.objectContaining({ title: '[mock] Nine days to zero' }),
    )
  })

  it('generating titles is one click in mock mode, two when it spends', async () => {
    const user = userEvent.setup()
    const { unmount } = renderScreen()
    await user.click(screen.getByRole('button', { name: /generate 8 title options \(mock\)/i }))
    expect(generateTitles).toHaveBeenCalledWith('master', PROJECT)
    unmount()

    generateTitles.mockClear()
    renderScreen({}, true)
    await user.click(screen.getByRole('button', { name: /generate 8 title options/i }))
    expect(generateTitles).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    expect(generateTitles).toHaveBeenCalledWith('master', PROJECT)
  })

  it('a failed upload shows the mapped error and a retry button', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'failed',
            publishAtIso: new Date(Date.now() + 86_400_000).toISOString(),
            youtubeVideoId: null,
            errorMessage: 'YouTube had a transient problem — retrying.',
            title: 'How Wirecard Fell',
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    expect(screen.getByText('YouTube had a transient problem — retrying.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /retry upload/i }))
    expect(retryPublish).toHaveBeenCalledWith('master', PROJECT)
  })

  it('the thumbnail dropzone refuses the wrong file client-side', async () => {
    // applyAccept off: the accept attribute filters in real browsers, but the
    // handler's own validation is what shows the reason — that is under test.
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderScreen()

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['x'], 'thumb.jpg', { type: 'image/jpeg' }))
    expect(uploadThumbnail).not.toHaveBeenCalled()
    expect(screen.getByText(/only pngs/i)).toBeInTheDocument()

    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await user.upload(input, big)
    expect(uploadThumbnail).not.toHaveBeenCalled()
    expect(screen.getByText(/2 MB thumbnail limit/i)).toBeInTheDocument()
  })

  it('a valid PNG goes to the action as FormData, naming its target', async () => {
    const user = userEvent.setup()
    const { container } = renderScreen()

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['png bytes'], 'thumb.png', { type: 'image/png' }))

    expect(uploadThumbnail).toHaveBeenCalledTimes(1)
    const formData = uploadThumbnail.mock.calls[0]![0] as FormData
    expect(formData.get('targetType')).toBe('master')
    expect(formData.get('targetId')).toBe(PROJECT)
    expect((formData.get('file') as File).name).toBe('thumb.png')
  })

  it('a master shows the thumbnail set in place of the strip; a Short keeps the plain strip', () => {
    const { unmount } = renderScreen()
    expect(screen.queryByText('Thumbnails and titles')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate a set/ })).toBeInTheDocument()
    expect(screen.queryByText('Set via the API')).not.toBeInTheDocument()
    unmount()

    renderScreen({ items: [shortItem()] })
    expect(screen.queryByText('Thumbnails and titles')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Generate a set/ })).not.toBeInTheDocument()
    expect(screen.getByText('No thumbnails stored yet.')).toBeInTheDocument()
  })

  it('a Short gets the dropzone too, marked optional (decision 232)', async () => {
    const user = userEvent.setup()
    const { container } = renderScreen({ items: [shortItem()] })

    expect(screen.getByTestId('thumb-dropzone')).toBeInTheDocument()
    const hint = screen.getByText(/optional for a Short/i)
    expect(hint).toBeInTheDocument()
    // A Short's thumbnail is vertical. Quoting the master's 16:9 floor at it
    // refused the correct Canva export (decision 251).
    expect(hint.textContent).toMatch(/9:16/)
    expect(hint.textContent).toMatch(/1080×1920/)
    expect(hint.textContent).not.toMatch(/1280×720/)

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['png bytes'], 'thumb.png', { type: 'image/png' }))
    const formData = uploadThumbnail.mock.calls[0]![0] as FormData
    expect(formData.get('targetType')).toBe('short')
    expect(formData.get('targetId')).toBe(SHORT)
  })

  it('a Short’s strip reserves its space — an empty dropzone says so instead of shrinking', () => {
    renderScreen({ items: [shortItem()] })
    // The placeholder and the API note are ALWAYS on screen, so an upload
    // swaps pixels inside a fixed-height strip instead of lurching the
    // Schedule card below (the reported drastic shift, decision 232).
    expect(screen.getByText('No thumbnails stored yet.')).toBeInTheDocument()
    expect(screen.getByText(/set up test & compare with the others/i)).toBeInTheDocument()
  })

  it('a Short marks the first thumbnail as the API one; removing names the target', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        shortItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'draft',
            publishAtIso: null,
            youtubeVideoId: null,
            errorMessage: null,
            title: null,
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [
              { key: 'boom-busters/thumbs/p/a.png', url: null },
              { key: 'boom-busters/thumbs/p/b.png', url: null },
            ],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    expect(screen.getByText('Set via the API')).toBeInTheDocument()
    expect(screen.getByText('Test & Compare')).toBeInTheDocument()
    expect(screen.getByText(/set up test & compare with the others/i)).toBeInTheDocument()
    expect(screen.queryByText('No thumbnails stored yet.')).not.toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /remove/i })[0]!)
    expect(removeThumbnail).toHaveBeenCalledWith('short', SHORT, 'boom-busters/thumbs/p/a.png')
  })

  it('a scheduled item wears its chip and its public moment', () => {
    const publishAtIso = '2026-08-28T15:00:00.000Z'
    renderScreen({
      items: [
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'scheduled',
            publishAtIso,
            youtubeVideoId: 'dQw4w9WgXcQ',
            errorMessage: null,
            title: 'How Wirecard Fell',
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    expect(screen.getByText('Scheduled')).toBeInTheDocument()
    expect(screen.getByText(/dQw4w9WgXcQ/)).toBeInTheDocument()
    expect(screen.getByText(/goes public/i)).toBeInTheDocument()
    // The occupied slot on the calendar wears the item too.
    expect(screen.getAllByText('How Wirecard Fell').length).toBeGreaterThanOrEqual(1)
  })

  it('a scheduled item can be moved: arm it, press an empty slot, new ISO through', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'scheduled',
            publishAtIso: '2026-08-28T15:00:00.000Z',
            youtubeVideoId: 'dQw4w9WgXcQ',
            errorMessage: null,
            title: 'How Wirecard Fell',
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    // Nothing is armed yet, so no slot offers a move.
    expect(screen.queryByRole('button', { name: 'Move here' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Move the slot' }))
    const slots = screen.getAllByRole('button', { name: 'Move here' })
    expect(slots.length).toBeGreaterThan(0)
    await user.click(slots[0]!)

    expect(reschedulePublish).toHaveBeenCalledTimes(1)
    expect(schedulePublish).not.toHaveBeenCalled()
    const [targetType, targetId, iso] = reschedulePublish.mock.calls[0] as [string, string, string]
    expect(targetType).toBe('master')
    expect(targetId).toBe(PROJECT)
    // A real future instant on the configured long-form slot: Friday 15:00 UTC.
    const at = new Date(iso)
    expect(at.getTime()).toBeGreaterThan(Date.now())
    expect(at.getUTCDay()).toBe(5)
    expect(at.getUTCHours()).toBe(15)
  })

  it('Publish now is a two-step; pre-audit the consequence keeps the Studio flip human', async () => {
    const user = userEvent.setup()
    renderScreen({}, true)

    await user.click(screen.getByRole('button', { name: 'Publish now' }))
    expect(publishNow).not.toHaveBeenCalled()
    expect(screen.getByText(/flip it public in YouTube Studio yourself/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Upload it now' }))
    expect(publishNow).toHaveBeenCalledWith('master', PROJECT)
  })

  it('post-audit, Publish now says the video goes public on its own', async () => {
    const user = userEvent.setup()
    renderScreen({ apiAuditPassed: true }, true)

    await user.click(screen.getByRole('button', { name: 'Publish now' }))
    expect(
      screen.getByText(/goes public as soon as YouTube finishes processing/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Upload and go public' }))
    expect(publishNow).toHaveBeenCalledWith('master', PROJECT)
  })

  it('an unready item offers no Publish now either', () => {
    renderScreen({
      items: [masterItem({ notReadyReason: 'There is no finished master render yet.' })],
    })
    expect(screen.queryByRole('button', { name: 'Publish now' })).not.toBeInTheDocument()
  })

  it('a custom time schedules the selected item at exactly that moment', async () => {
    const user = userEvent.setup()
    renderScreen()

    const input = screen.getByLabelText(/custom time/i)
    // Ahead of any conceivable test clock; datetime-local speaks local time.
    // fireEvent.change, because user-event cannot type into datetime-local.
    fireEvent.change(input, { target: { value: '2035-06-15T09:30' } })
    await user.click(screen.getByRole('button', { name: 'Schedule at this time' }))

    expect(schedulePublish).toHaveBeenCalledWith(
      'master',
      PROJECT,
      new Date('2035-06-15T09:30').toISOString(),
    )
  })

  it('pre-fills an unscheduled point Short with its suggested slot, and waits for the Schedule click', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({ notReadyReason: 'There is no finished master render yet.' }),
        shortItem({
          shortKind: 'point',
          suggestedPublishAtIso: new Date('2035-06-16T16:00').toISOString(),
        }),
      ],
    })

    expect(screen.getByLabelText(/custom time/i)).toHaveValue('2035-06-16T16:00')
    expect(screen.getByText(/suggested.*after the long-form video/i)).toBeInTheDocument()
    expect(schedulePublish).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Schedule at this time' }))
    expect(schedulePublish).toHaveBeenCalledWith(
      'short',
      SHORT,
      new Date('2035-06-16T16:00').toISOString(),
    )
  })

  it('names a point Short on its card', () => {
    renderScreen({ items: [masterItem(), shortItem({ shortKind: 'point' })] })
    expect(screen.getByText('Point short')).toBeInTheDocument()
  })

  it('a past custom time gets a refusal in words, not a call', () => {
    renderScreen()

    fireEvent.change(screen.getByLabelText(/custom time/i), {
      target: { value: '2001-01-01T00:00' },
    })
    expect(screen.getByText('Pick a moment ahead of now.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Schedule at this time' })).toBeDisabled()
    expect(schedulePublish).not.toHaveBeenCalled()
  })

  it('a scheduled Short without its Studio link wears the reminder, and one click records it', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        shortItem({
          relatedLinkChecked: false,
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'scheduled',
            publishAtIso: '2026-08-28T15:00:00.000Z',
            youtubeVideoId: 'mock-short-1',
            errorMessage: null,
            title: 'EY refused to sign.',
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    const reminder = screen.getByRole('button', { name: /set the related video link in Studio/i })
    await user.click(reminder)
    expect(setShortRelatedLink).toHaveBeenCalledWith(SHORT, true)
  })

  it('a draft Short shows no reminder — there is nothing on YouTube to link yet', () => {
    renderScreen({ items: [shortItem({ relatedLinkChecked: false })] })
    expect(
      screen.queryByRole('button', { name: /set the related video link in Studio/i }),
    ).not.toBeInTheDocument()
  })

  it('Mark project as Done is offered only while the project owns the stage, and confirms', async () => {
    const user = userEvent.setup()
    const { unmount } = renderScreen()
    expect(screen.queryByRole('button', { name: 'Mark project as Done' })).not.toBeInTheDocument()
    unmount()

    renderScreen({}, false, true)
    await user.click(screen.getByRole('button', { name: 'Mark project as Done' }))
    expect(markProjectDone).not.toHaveBeenCalled()
    expect(screen.getByText(/Nothing is cancelled/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark it Done' }))
    expect(markProjectDone).toHaveBeenCalledWith(PROJECT)
  })

  it('a scheduled item can start over: forget the upload, become schedulable', async () => {
    // The wrong-channel recovery (2026-09-10): the app forgets, the human
    // deletes the stray video in Studio.
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'scheduled',
            publishAtIso: '2026-09-11T15:00:00.000Z',
            youtubeVideoId: 'qCI4-WbhKB4',
            errorMessage: null,
            title: 'How Wirecard Fell',
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    await user.click(screen.getByRole('button', { name: 'Start over on YouTube' }))
    expect(unlinkPublishRecord).not.toHaveBeenCalled()
    expect(screen.getByText(/delete it in Studio yourself/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Forget this upload' }))
    expect(unlinkPublishRecord).toHaveBeenCalledWith('master', PROJECT)
  })

  it('a draft item has no upload to start over from', () => {
    renderScreen()
    expect(screen.queryByRole('button', { name: 'Start over on YouTube' })).not.toBeInTheDocument()
  })

  it('a live item offers no move — there is no moment left to change', () => {
    renderScreen({
      items: [
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'live',
            publishAtIso: '2026-08-28T15:00:00.000Z',
            youtubeVideoId: 'dQw4w9WgXcQ',
            errorMessage: null,
            title: 'How Wirecard Fell',
            titleOptions: [],
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScores: {},
            titleScoreNote: '',
            titleSlotMisses: {},
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            thumbs: [],
            packages: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })
    expect(screen.queryByRole('button', { name: 'Move the slot' })).not.toBeInTheDocument()
  })
})

/**
 * Decision 303: the description is written for search. An opening saved for
 * an earlier script says so; one button writes the opening, chapter notes,
 * hashtags and tags; every part stays editable and shows in the preview.
 */
describe('the search description (decision 303)', () => {
  const draft = (over: Partial<NonNullable<PublishItemModel['record']>> = {}) => ({
    id: '01HQ00000000000000000000P1',
    status: 'draft' as const,
    publishAtIso: null,
    youtubeVideoId: null,
    errorMessage: null,
    title: null,
    titleOptions: [],
    descriptionBody: null,
    bodyScriptVersion: null,
    bodyStale: false,
    chapterGlosses: {},
    hashtags: [],
    tags: [],
    titleScores: {},
    titleScoreNote: '',
    titleSlotMisses: {},
    searchTags: [],
    channelTags: [],
    channelTagsDropped: [],
    thumbs: [],
    packages: [],
    titles: [],
    lineUp: null,
    thumbnailCast: [],
    thumbnailDismissed: [],
    thumbnailSetNote: '',
    planning: false,
    testStartedAtIso: null,
    testEndedAtIso: null,
    ...over,
  })

  it('says when the opening was written for an earlier script, and swaps in the current one', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({
          record: draft({
            descriptionBody: 'March 2024. An opening from the September script.',
            bodyScriptVersion: 2,
            bodyStale: true,
          }),
        }),
      ],
    })

    expect(screen.getByText(/written for script v2; the film is now script v4/)).toBeInTheDocument()
    // Editing does not hide it: a typo fixed in a stale opening is still stale.
    await user.type(screen.getByRole('textbox', { name: /Description/ }), ' Edited.')
    expect(screen.getByText(/written for script v2; the film is now script v4/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use the current opening' }))
    expect(screen.getByRole('textbox', { name: /Description/ })).toHaveValue(
      'On a June morning in 2020, 1.9 billion euros stopped existing.',
    )
    expect(screen.getByRole('button', { name: /save draft/i })).toBeInTheDocument()
  })

  it('names an opening saved before versions were kept without inventing a version', () => {
    renderScreen({
      items: [masterItem({ record: draft({ descriptionBody: 'Old.', bodyStale: true }) })],
    })
    expect(
      screen.getByText(/written before the current script; the film is now script v4/),
    ).toBeInTheDocument()
  })

  it('writes a search description in one click in mock mode, two when it spends', async () => {
    const user = userEvent.setup()
    const { unmount } = renderScreen()
    await user.click(screen.getByRole('button', { name: /Write a search description \(mock\)/ }))
    expect(generateDescription).toHaveBeenCalledWith('master', PROJECT)
    unmount()

    vi.clearAllMocks()
    generateDescription.mockResolvedValue({ ok: true })
    renderScreen({}, true)
    await user.click(screen.getByRole('button', { name: /Write a search description/ }))
    expect(generateDescription).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Write it' }))
    expect(generateDescription).toHaveBeenCalledWith('master', PROJECT)
  })

  it('previews the chapter notes and hashtags, and saves what was edited', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        masterItem({
          record: draft({
            descriptionBody: 'How Wirecard collapsed.',
            bodyScriptVersion: 4,
            chapterGlosses: {
              '01HQ0000000000000000000CH1': 'Founded as a payments processor',
              // A chapter the rewritten script no longer has: never shown.
              '01HQ0000000000000000000OLD': 'A chapter that was cut',
            },
            hashtags: ['#Wirecard'],
          }),
        }),
      ],
    })
    const preview = screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40)))
    expect(preview.textContent).toContain('0:00 The rise: Founded as a payments processor')
    expect(preview.textContent).not.toContain('A chapter that was cut')
    expect(preview.textContent).toContain('#Wirecard')

    await user.type(
      screen.getByRole('textbox', { name: 'Search note for The hole' }),
      'The missing billions',
    )
    const hashtags = screen.getByRole('textbox', { name: /Hashtags/ })
    await user.clear(hashtags)
    // The preview reads the field as the save does: "Payments Fraud" is one tag.
    await user.type(hashtags, 'Payments Fraud')
    expect(screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40))).textContent).toContain(
      '#PaymentsFraud',
    )
    await user.clear(hashtags)
    await user.type(hashtags, '#Wirecard #Fraud')
    expect(screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40))).textContent).toContain(
      '5:12 The hole: The missing billions',
    )
    await user.click(screen.getByRole('button', { name: /save draft/i }))
    expect(savePublishDraft).toHaveBeenCalledWith(
      'master',
      PROJECT,
      expect.objectContaining({
        chapterGlosses: {
          '01HQ0000000000000000000CH1': 'Founded as a payments processor',
          '01HQ0000000000000000000CH2': 'The missing billions',
          '01HQ0000000000000000000CH3': '',
        },
        hashtags: '#Wirecard #Fraud',
      }),
    )
  })

  it('a Short gets no chapter notes, only the hashtags', () => {
    renderScreen({ items: [shortItem()] })
    expect(screen.queryByRole('textbox', { name: /Search note for/ })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Hashtags/ })).toBeInTheDocument()
  })
})

/** VidIQ's title scores and the tags it supplied, on a master with a frozen search brief. */
describe('the search brief on the Publish screen', () => {
  const record = (over: Partial<NonNullable<PublishItemModel['record']>> = {}) => ({
    id: '01HQ00000000000000000000P1',
    status: 'draft' as const,
    publishAtIso: null,
    youtubeVideoId: null,
    errorMessage: null,
    title: null,
    titleOptions: [
      'First title here',
      'Second title here',
      'Third title here',
      'Fourth title here',
    ],
    titleScores: { 'First title here': 72, 'Second title here': null } as Record<
      string,
      number | null
    >,
    titleScoreNote: '',
    titleSlotMisses: {},
    descriptionBody: null,
    bodyScriptVersion: null,
    bodyStale: false,
    chapterGlosses: {},
    hashtags: [],
    tags: ['Owner tag', 'wirecard scandal', 'Markus Braun'],
    searchTags: ['Wirecard Scandal', 'markus braun'],
    channelTags: [],
    channelTagsDropped: [],
    thumbs: [],
    packages: [],
    titles: [],
    lineUp: null,
    thumbnailCast: [],
    thumbnailDismissed: [],
    thumbnailSetNote: '',
    planning: false,
    testStartedAtIso: null,
    testEndedAtIso: null,
    ...over,
  })

  it('shows each title its VidIQ score, or says VidIQ gave none', () => {
    renderScreen({ hasSearchBrief: true, items: [masterItem({ record: record() })] })
    expect(screen.getByText('VidIQ score 72')).toBeInTheDocument()
    expect(screen.getByText('VidIQ gave no score')).toBeInTheDocument()
    expect(screen.getAllByText(/VidIQ score/)).toHaveLength(1)
  })

  it('offers Score all for the unscored titles, with the credits, and runs it on a second click', async () => {
    const user = userEvent.setup()
    renderScreen({ hasSearchBrief: true, items: [masterItem({ record: record() })] })
    await user.click(screen.getByRole('button', { name: 'Score all titles (about 10 credits)' }))
    await user.click(screen.getByRole('button', { name: 'Score them' }))
    expect(scoreAllTitlesAction).toHaveBeenCalledWith('master', PROJECT)
  })

  it('counts titles that differ only in case once, in the estimate and the consequence', async () => {
    const user = userEvent.setup()
    renderScreen({
      hasSearchBrief: true,
      items: [
        masterItem({
          record: record({
            titleOptions: ['Same title here', 'SAME TITLE HERE', 'Other title here'],
            titleScores: {},
          }),
        }),
      ],
    })
    await user.click(screen.getByRole('button', { name: 'Score all titles (about 10 credits)' }))
    expect(screen.getByText(/VidIQ scores 2 titles at 5 credits each/)).toBeInTheDocument()
  })

  it('has no Score all when a case-variant of every title is already scored', () => {
    renderScreen({
      hasSearchBrief: true,
      items: [
        masterItem({
          record: record({
            titleOptions: ['Same title here', 'SAME TITLE HERE'],
            titleScores: { 'Same title here': 40 },
          }),
        }),
      ],
    })
    expect(screen.queryByRole('button', { name: /Score all titles/ })).not.toBeInTheDocument()
  })

  it('has no Score all on a Short, which is not scored', () => {
    renderScreen({ hasSearchBrief: true, items: [shortItem({ record: record() })] })
    expect(screen.queryByRole('button', { name: /Score all titles/ })).not.toBeInTheDocument()
  })

  it('has no Score all without a brief, or when every title is scored', () => {
    const { unmount } = renderScreen({ items: [masterItem({ record: record() })] })
    expect(screen.queryByRole('button', { name: /Score all titles/ })).not.toBeInTheDocument()
    unmount()
    renderScreen({
      hasSearchBrief: true,
      items: [
        masterItem({
          record: record({
            titleScores: {
              'First title here': 72,
              'Second title here': 60,
              'Third title here': 55,
              'Fourth title here': null,
            },
          }),
        }),
      ],
    })
    expect(screen.queryByRole('button', { name: /Score all titles/ })).not.toBeInTheDocument()
  })

  it('notes the format keyword a candidate lacks, and only on that candidate', () => {
    renderScreen({
      items: [
        masterItem({
          record: record({
            titleOptions: ['[mock] How Wirecard actually happened', '[mock] Nine days to zero'],
            titleSlotMisses: { '[mock] Nine days to zero': ['formatKeyword'] },
          }),
        }),
      ],
    })
    expect(screen.getAllByText('Missing: format keyword')).toHaveLength(1)
    expect(screen.getByText('[mock] Nine days to zero').closest('label')).toHaveTextContent(
      'Missing: format keyword',
    )
  })

  it('says under the list why no scores were kept', () => {
    renderScreen({
      hasSearchBrief: true,
      items: [
        masterItem({
          record: record({
            titleScores: {},
            titleScoreNote: 'VidIQ did not score the titles: the cap is reached.',
          }),
        }),
      ],
    })
    expect(screen.getByText('VidIQ did not score the titles: the cap is reached.')).toBeVisible()
  })

  it('marks the tags that came from VidIQ, whatever their case, and no others', () => {
    renderScreen({ hasSearchBrief: true, items: [masterItem({ record: record() })] })
    const marked = screen.getByRole('list', { name: 'Tags that came from VidIQ' })
    expect(marked).toHaveTextContent('wirecard scandal')
    expect(marked).toHaveTextContent('Markus Braun')
    expect(marked).not.toHaveTextContent('Owner tag')
    expect(screen.getAllByText('from VidIQ')).toHaveLength(2)
  })

  it('marks the channel, format and pillar tags, and says which were left out', () => {
    renderScreen({
      items: [
        masterItem({
          record: record({
            tags: ['Owner tag', 'history', 'History for Sleep', 'wirecard scandal'],
            searchTags: ['wirecard scandal'],
            channelTags: ['history', 'History for Sleep'],
            channelTagsDropped: ['sleep', 'calm'],
          }),
        }),
      ],
    })
    const marked = screen.getByRole('list', { name: 'Tags that came from the channel' })
    expect(marked).toHaveTextContent('history')
    expect(marked).toHaveTextContent('History for Sleep')
    expect(marked).not.toHaveTextContent('Owner tag')
    expect(screen.getAllByText('Channel')).toHaveLength(2)
    expect(screen.getByText('Left out to keep room: sleep, calm')).toBeVisible()
  })

  it('shows no channel marks or left-out line when there are none', () => {
    renderScreen({ items: [masterItem({ record: record() })] })
    expect(screen.queryByRole('list', { name: 'Tags that came from the channel' })).toBeNull()
    expect(screen.queryByText(/Left out to keep room/)).toBeNull()
  })

  it("previews the channel's footer on a master and not on a Short", () => {
    renderScreen({ footer: 'About this channel.' })
    expect(screen.getByText(/About this channel./).textContent).toContain('0:00 The rise')
  })

  it("leaves the footer out of a Short's preview", () => {
    renderScreen({ footer: 'About this channel.', items: [shortItem()] })
    expect(screen.queryByText(/About this channel./)).toBeNull()
  })
})
