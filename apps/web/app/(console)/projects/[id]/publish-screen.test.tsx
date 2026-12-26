import { DEFAULT_RESEARCH_THRESHOLDS, PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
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
const markProjectDone = vi.fn()
const publishNow = vi.fn()
const refreshAnalytics = vi.fn()
const removeThumbnail = vi.fn()
const reschedulePublish = vi.fn()
const requestLinkCommentAction = vi.fn()
const retryPublish = vi.fn()
const savePublishDraft = vi.fn()
const schedulePublish = vi.fn()
const unlinkPublishRecord = vi.fn()
const uploadThumbnail = vi.fn()
vi.mock('./youtube-text-actions', () => ({
  compareWithYoutube: vi.fn(),
  updateOnYoutube: vi.fn(),
}))
vi.mock('./publish-actions', () => ({
  generateDescription: (...args: unknown[]) => generateDescription(...args),
  markProjectDone: (...args: unknown[]) => markProjectDone(...args),
  publishNow: (...args: unknown[]) => publishNow(...args),
  refreshAnalytics: (...args: unknown[]) => refreshAnalytics(...args),
  removeThumbnail: (...args: unknown[]) => removeThumbnail(...args),
  reschedulePublish: (...args: unknown[]) => reschedulePublish(...args),
  requestLinkCommentAction: (...args: unknown[]) => requestLinkCommentAction(...args),
  retryPublish: (...args: unknown[]) => retryPublish(...args),
  savePublishDraft: (...args: unknown[]) => savePublishDraft(...args),
  schedulePublish: (...args: unknown[]) => schedulePublish(...args),
  unlinkPublishRecord: (...args: unknown[]) => unlinkPublishRecord(...args),
  uploadThumbnail: (...args: unknown[]) => uploadThumbnail(...args),
}))

// The master's thumbnail set (its own component) calls these; the screen
// tests never press them (thumbnail-set.test.tsx does).
// The thumbnail cards call the line-up's actions (Add as a variant); the screen tests never press them.
vi.mock('./line-up-actions', () => ({
  addAsVariant: vi.fn(),
  lineUpThePairs: vi.fn(),
  saveVariantAction: vi.fn(),
  moveVariantFirstAction: vi.fn(),
  removeVariantAction: vi.fn(),
  markLineUpTestStarted: vi.fn(),
  recordLineUpResult: vi.fn(),
}))
// The master's title list and the Short's generate button call these.
vi.mock('./text-actions', () => ({ writeVideoText: vi.fn(), chooseSearchPhrase: vi.fn() }))
vi.mock('./title-actions', () => ({
  addTitle: vi.fn(),
  editTitle: vi.fn(),
  removeTitle: vi.fn(),
  scoreAllTitles: vi.fn(),
  scoreTitle: vi.fn(),
  suggestTitles: vi.fn(),
}))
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

// The Demand now card's button runs this; the screen tests never press it.
vi.mock('./demand-actions', () => ({ recheckDemandAction: vi.fn() }))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    generateDescription,
    markProjectDone,
    publishNow,
    refreshAnalytics,
    removeThumbnail,
    requestLinkCommentAction,
    reschedulePublish,
    retryPublish,
    savePublishDraft,
    schedulePublish,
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
    inventedPeople: [],
    cohesion: null,
    thumbnailSetCostUsd: null,
    pictureCostUsd: null,
    freePictures: 0,
    studioUrl: null,
    styleReferencesLeftOut: null,
    relatedLinkChecked: null,
    spokenText: null,
    textRunCredits: 60,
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
    inventedPeople: [],
    cohesion: null,
    thumbnailSetCostUsd: null,
    pictureCostUsd: null,
    freePictures: 0,
    studioUrl: null,
    styleReferencesLeftOut: null,
    relatedLinkChecked: false,
    spokenText: null,
    textRunCredits: 60,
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
    titleScoreCredits: 5,
    tagScoreCredits: 5,
    shortTitleCount: 3,
    // Friday 15:00 UTC long-form, Saturday 16:00 UTC Short — the defaults.
    slots: [
      { kind: 'longform', weekday: 5, timeUtc: '15:00' },
      { kind: 'short', weekday: 6, timeUtc: '16:00' },
    ],
    channelTaken: [],
    apiAuditPassed: false,
    dailyUploadBudget: 4,
    uploadsToday: 1,
    uploadsResumeAtIso: null,
    masterDurationMs: 900_000,
    analytics: null,
    searchReports: { frozen: [], live: null, rankChecks: [], dismissed: [] },
    demandNow: null,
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

type RecordProp = NonNullable<PublishItemModel['record']>

/** A record in the given status; a master's carries a line-up in the phase that status implies. */
function recordIn(
  status: RecordProp['status'],
  over: Partial<RecordProp> = {},
  phase: 'open' | 'uploading' | 'published' = 'open',
): RecordProp {
  return {
    id: '01HQ00000000000000000000P1',
    status,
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
    thumbnails: [],
    titles: [],
    lineUp: { phase, variants: [], places: [], testType: null, heldResults: false },
    thumbnailCast: [],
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

const NOT_READY = 'There is no finished master render yet.'

describe("the Publish card is the master's panel and the Short's editor", () => {
  const liveMaster = () =>
    masterItem({
      record: recordIn(
        'live',
        { publishAtIso: '2026-08-28T15:00:00.000Z', youtubeVideoId: 'dQw4w9WgXcQ' },
        'published',
      ),
    })
  const liveShort = () =>
    shortItem({
      record: recordIn('live', {
        publishAtIso: '2026-08-28T15:00:00.000Z',
        youtubeVideoId: 'mock-short-1',
        lineUp: null,
      }),
    })

  it('shows the Demand now card only when the project has a brief', () => {
    renderScreen()
    expect(screen.queryByText('Demand now')).not.toBeInTheDocument()
    cleanup()
    renderScreen({
      demandNow: {
        target: 'enron collapse',
        then: { researchedAt: '2026-11-13T12:00:00Z', keyword: null, field: null },
        topic: null,
        published: false,
        checks: [],
        thresholds: DEFAULT_RESEARCH_THRESHOLDS,
      },
    })
    expect(screen.getByText('Demand now')).toBeInTheDocument()
  })

  it("a published project opens on the master's test kit", () => {
    renderScreen({ items: [liveMaster(), liveShort()] })
    expect(screen.getByRole('heading', { name: 'Test kit' })).toBeInTheDocument()
    expect(screen.getByText('Full video: Wirecard: The 1.9 Billion Euro Lie')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Test kit open' })).toBeInTheDocument()
  })

  it('a project with a schedulable Short opens on it', () => {
    renderScreen({
      items: [liveMaster(), shortItem({ record: recordIn('draft', { lineUp: null }) })],
    })
    // The Short's editor, not the master's panel.
    expect(screen.queryByRole('heading', { name: '1 Titles' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Test kit' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate 3 titles \(mock\)/ })).toBeInTheDocument()
  })

  it("a draft project opens on the master's four sections", () => {
    renderScreen({ items: [masterItem(), shortItem()] })
    for (const name of [
      '1 Titles',
      '2 Thumbnails',
      '3 Line-up for YouTube',
      '4 Description and tags',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('heading', { name: 'Test kit' })).not.toBeInTheDocument()
  })

  it('opens on nothing when there is no master and nothing can be scheduled', () => {
    renderScreen({ items: [liveShort()] })
    expect(screen.queryByRole('heading', { name: '1 Titles' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument()
    expect(screen.getAllByText('Select an item above').length).toBeGreaterThan(0)
  })

  it("the master's button names the test kit after the upload", async () => {
    const user = userEvent.setup()
    const scheduled = masterItem({
      record: recordIn(
        'scheduled',
        { publishAtIso: '2035-08-28T15:00:00.000Z', youtubeVideoId: 'dQw4w9WgXcQ' },
        'published',
      ),
    })
    renderScreen({
      items: [scheduled, shortItem({ record: recordIn('draft', { lineUp: null }) })],
    })
    // The Short is selected first, so the master's card is not.
    expect(screen.queryByText('Pick a new slot below to move it.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open the test kit' }))
    expect(screen.getByRole('button', { name: 'Test kit open' })).toBeInTheDocument()
    expect(screen.getByText('Pick a new slot below to move it.')).toBeInTheDocument()
    // Selecting it arms the calendar's Move here buttons, as the old button did.
    expect(screen.getAllByRole('button', { name: 'Move here' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('heading', { name: 'Test kit' })).toBeInTheDocument()
  })

  it('names the test kit for an uploading, uploaded or live master too', () => {
    for (const status of ['uploading', 'uploaded', 'live'] as const) {
      const { unmount } = renderScreen({
        items: [
          masterItem({ record: recordIn(status, { youtubeVideoId: 'dQw4w9WgXcQ' }, 'published') }),
          shortItem({ record: recordIn('draft', { lineUp: null }) }),
        ],
      })
      expect(screen.getByRole('button', { name: 'Open the test kit' })).toBeInTheDocument()
      unmount()
    }
  })

  it("the master's button names titles and thumbnails before the upload", async () => {
    const user = userEvent.setup()
    // Not schedulable, so the Short opens and the master's card is not selected.
    renderScreen({
      items: [
        masterItem({ notReadyReason: NOT_READY }),
        shortItem({ record: recordIn('draft', { lineUp: null }) }),
      ],
    })
    expect(screen.queryByRole('button', { name: 'Open the test kit' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open titles and thumbnails' }))
    expect(screen.getByRole('button', { name: 'Titles and thumbnails open' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '2 Thumbnails' })).toBeInTheDocument()
  })

  it('a failed master still says titles and thumbnails', () => {
    renderScreen({
      items: [
        masterItem({ notReadyReason: NOT_READY, record: recordIn('failed') }),
        shortItem({ record: recordIn('draft', { lineUp: null }) }),
      ],
    })
    expect(screen.getByRole('button', { name: 'Open titles and thumbnails' })).toBeInTheDocument()
  })

  it("a Short's button keeps its labels", async () => {
    const user = userEvent.setup()
    const second = '01HQ00000000000000000000S2'
    const scheduledShort = shortItem({
      targetId: second,
      label: 'A second excerpt',
      record: recordIn('scheduled', {
        publishAtIso: '2035-08-28T16:00:00.000Z',
        youtubeVideoId: 'mock-short-2',
        lineUp: null,
      }),
    })
    renderScreen({
      items: [
        masterItem({ notReadyReason: NOT_READY }),
        shortItem({ record: recordIn('draft', { lineUp: null }) }),
        scheduledShort,
      ],
    })
    expect(screen.getByRole('button', { name: 'Editing' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Move the slot or edit the text' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Move the slot or edit the text' }))
    expect(screen.getByRole('button', { name: 'Pick a new slot below' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit metadata' })).toBeInTheDocument()
  })

  it('a master has no title field of its own on the card', () => {
    renderScreen({ items: [masterItem()] })
    // The line-up's choosers are selects and the title list adds through its own labelled field.
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('the card’s title line still reads the record’s title, else the label', () => {
    renderScreen({
      items: [
        masterItem({ record: recordIn('draft', { title: 'The line-up put this on the video' }) }),
        shortItem(),
      ],
    })
    expect(screen.getByText('The line-up put this on the video')).toBeInTheDocument()
    expect(screen.getByText('EY refused to sign the accounts.')).toBeInTheDocument()
  })

  it('switching items resets the editor: the Short’s typed title does not leak', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [masterItem({ notReadyReason: NOT_READY }), shortItem()],
    })
    const title = screen.getByRole('textbox', { name: 'Title' })
    await user.type(title, ' edited')
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
      'EY refused to sign the accounts. edited',
    )
    await user.click(screen.getByRole('button', { name: 'Open titles and thumbnails' }))
    await user.click(screen.getByRole('button', { name: 'Edit metadata' }))
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
      'EY refused to sign the accounts.',
    )
  })
})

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
  it('names invented people apart from real ones', () => {
    renderScreen({
      items: [masterItem({ syntheticLikenesses: ['Maya'], inventedPeople: ['Maya'] })],
    })
    expect(screen.getByText('AI-generated invented people (Maya).')).toBeInTheDocument()
    expect(screen.queryByText(/AI likenesses of real people/)).toBeNull()
    expect(screen.getByText('The altered-content label is set on upload.')).toBeInTheDocument()
  })

  it('lists real likenesses and invented people on their own lines, with the label sentence once', () => {
    renderScreen({
      items: [
        masterItem({
          syntheticLikenesses: ['Emad Mostaque', 'Maya'],
          inventedPeople: ['Maya'],
        }),
      ],
    })
    expect(screen.getByText('AI likenesses of real people (Emad Mostaque).')).toBeInTheDocument()
    expect(screen.getByText('AI-generated invented people (Maya).')).toBeInTheDocument()
    expect(screen.getAllByText('The altered-content label is set on upload.')).toHaveLength(1)
  })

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

  /** The first future instant of a weekly UTC slot, the way the grid materialises it. */
  function nextSlotAt(weekday: number, hour: number): Date {
    const now = new Date()
    for (let day = 0; day < 14; day += 1) {
      const at = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + day, hour),
      )
      if (at.getUTCDay() === weekday && at.getTime() > now.getTime()) return at
    }
    throw new Error('no slot in two weeks')
  }

  it('shows a slot another project holds as taken, and offers nothing there (decision 568)', async () => {
    const user = userEvent.setup()
    const first = nextSlotAt(5, 15)
    renderScreen({
      channelTaken: [
        {
          iso: first.toISOString(),
          targetType: 'master',
          projectTitle: 'Project B',
          label: 'Project B',
        },
      ],
    })

    expect(screen.getByText('Taken by Project B')).toBeInTheDocument()
    // The earliest button left is a later long-form slot, never the taken one.
    const buttons = screen.queryAllByRole('button', { name: 'Schedule here' })
    if (buttons.length > 0) {
      await user.click(buttons[0]!)
      expect(schedulePublish.mock.calls[0]?.[2]).not.toBe(first.toISOString())
    }
  })

  it("names another project's Short in the slot it holds", () => {
    renderScreen({
      items: [shortItem()],
      channelTaken: [
        {
          iso: nextSlotAt(6, 16).toISOString(),
          targetType: 'short',
          projectTitle: 'Saylor',
          label: 'He bought at the top',
        },
      ],
    })

    expect(screen.getByText('Taken by Saylor')).toBeInTheDocument()
    expect(screen.getByText('He bought at the top')).toBeInTheDocument()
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
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScoreNote: '',
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            tagScores: {},
            tagScoreNote: '',
            thumbs: [],
            thumbnails: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            text: EMPTY_TEXT_PROP,
            youtubeTextPending: false,
            uploadWaitsUntilIso: null,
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
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScoreNote: '',
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            tagScores: {},
            tagScoreNote: '',
            thumbs: [],
            thumbnails: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            text: EMPTY_TEXT_PROP,
            youtubeTextPending: false,
            uploadWaitsUntilIso: null,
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
        shortItem({ record: recordIn('draft', { lineUp: null }) }),
        masterItem({
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'scheduled',
            publishAtIso: '2026-08-28T15:00:00.000Z',
            youtubeVideoId: 'dQw4w9WgXcQ',
            errorMessage: null,
            title: 'How Wirecard Fell',
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScoreNote: '',
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            tagScores: {},
            tagScoreNote: '',
            thumbs: [],
            thumbnails: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            text: EMPTY_TEXT_PROP,
            youtubeTextPending: false,
            uploadWaitsUntilIso: null,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })

    // Nothing is armed yet, so no slot offers a move.
    expect(screen.queryByRole('button', { name: 'Move here' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open the test kit' }))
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

  it('a custom time another project holds is refused in words, not a call', () => {
    renderScreen({
      channelTaken: [
        {
          iso: new Date('2035-06-15T09:30').toISOString(),
          targetType: 'short',
          projectTitle: 'Saylor',
          label: 'He bought at the top',
        },
      ],
    })

    fireEvent.change(screen.getByLabelText(/custom time/i), {
      target: { value: '2035-06-15T09:30' },
    })
    expect(
      screen.getByText(/Saylor already has a video going out at this moment/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Schedule at this time' })).toBeDisabled()
    expect(schedulePublish).not.toHaveBeenCalled()
  })

  it('a scheduled Short without its Studio link wears the reminder, and one click records it', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        shortItem({
          relatedLinkChecked: false,
          spokenText: null,
          textRunCredits: 60,
          record: {
            id: '01HQ00000000000000000000P1',
            status: 'scheduled',
            publishAtIso: '2026-08-28T15:00:00.000Z',
            youtubeVideoId: 'mock-short-1',
            errorMessage: null,
            title: 'EY refused to sign.',
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScoreNote: '',
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            tagScores: {},
            tagScoreNote: '',
            thumbs: [],
            thumbnails: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            text: EMPTY_TEXT_PROP,
            youtubeTextPending: false,
            uploadWaitsUntilIso: null,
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
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScoreNote: '',
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            tagScores: {},
            tagScoreNote: '',
            thumbs: [],
            thumbnails: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            text: EMPTY_TEXT_PROP,
            youtubeTextPending: false,
            uploadWaitsUntilIso: null,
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
            descriptionBody: null,
            bodyScriptVersion: null,
            bodyStale: false,
            chapterGlosses: {},
            hashtags: [],
            tags: [],
            titleScoreNote: '',
            searchTags: [],
            channelTags: [],
            channelTagsDropped: [],
            tagScores: {},
            tagScoreNote: '',
            thumbs: [],
            thumbnails: [],
            titles: [],
            lineUp: null,
            thumbnailCast: [],
            thumbnailDismissed: [],
            thumbnailSetNote: '',
            planning: false,
            text: EMPTY_TEXT_PROP,
            youtubeTextPending: false,
            uploadWaitsUntilIso: null,
            testStartedAtIso: null,
            testEndedAtIso: null,
          },
        }),
      ],
    })
    expect(
      screen.queryByRole('button', { name: 'Move the slot or edit the text' }),
    ).not.toBeInTheDocument()
  })
})

describe('the link comment on a Short (decision 538)', () => {
  const onYoutube = (over: Partial<RecordProp> = {}) =>
    recordIn('live', { youtubeVideoId: 'short123', ...over })

  it('offers Post link comment before it is asked for, and sends the Short id', async () => {
    const user = userEvent.setup()
    renderScreen({ items: [shortItem({ record: onYoutube() })] })

    await user.click(screen.getByRole('button', { name: 'Post link comment' }))
    expect(requestLinkCommentAction).toHaveBeenCalledWith(SHORT)
  })

  it('says when it will post while pending, with no button', () => {
    renderScreen({ items: [shortItem({ record: onYoutube({ linkCommentStatus: 'pending' }) })] })

    expect(
      screen.getByText(
        'The link comment posts once this Short and the documentary are both public.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Post link comment' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('says it is posted and links to the Short comments in Studio', () => {
    renderScreen({ items: [shortItem({ record: onYoutube({ linkCommentStatus: 'posted' }) })] })

    expect(
      screen.getByText(/Link comment posted\. Pin it on the Short in YouTube Studio\./),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open in Studio' })).toHaveAttribute(
      'href',
      'https://studio.youtube.com/video/short123/comments',
    )
    expect(screen.queryByRole('button', { name: 'Post link comment' })).toBeNull()
  })

  it('shows the stored error with Try again when it failed', async () => {
    const user = userEvent.setup()
    renderScreen({
      items: [
        shortItem({
          record: onYoutube({ linkCommentStatus: 'failed', linkCommentError: 'Comments are off' }),
        }),
      ],
    })

    expect(screen.getByText('Comments are off')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(requestLinkCommentAction).toHaveBeenCalledWith(SHORT)
  })

  it('shows nothing for a Short that is not on YouTube, or for a master', () => {
    renderScreen({
      items: [shortItem({ record: recordIn('draft') }), masterItem({ record: onYoutube() })],
    })

    expect(screen.queryByRole('button', { name: 'Post link comment' })).toBeNull()
  })
})
