import { PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineUpProp, TitleCandidateProp, VariantProp } from '@/lib/line-up-model'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import { TitleCandidates } from './title-candidates'

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom. Same mock every screen test uses.
vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const suggestTitles = vi.fn()
const addTitle = vi.fn()
const editTitle = vi.fn()
const removeTitle = vi.fn()
const scoreTitle = vi.fn()
const scoreAllTitles = vi.fn()
vi.mock('./title-actions', () => ({
  suggestTitles: (...args: unknown[]) => suggestTitles(...args),
  addTitle: (...args: unknown[]) => addTitle(...args),
  editTitle: (...args: unknown[]) => editTitle(...args),
  removeTitle: (...args: unknown[]) => removeTitle(...args),
  scoreTitle: (...args: unknown[]) => scoreTitle(...args),
  scoreAllTitles: (...args: unknown[]) => scoreAllTitles(...args),
}))

const addAsVariant = vi.fn()
vi.mock('./line-up-actions', () => ({
  addAsVariant: (...args: unknown[]) => addAsVariant(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const writeText = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    suggestTitles,
    addTitle,
    editTitle,
    removeTitle,
    scoreTitle,
    scoreAllTitles,
    addAsVariant,
  ]) {
    action.mockResolvedValue({ ok: true })
  }
  writeText.mockResolvedValue(undefined)
})

const PROJECT = '01J0000000000000000000000A'

function candidate(id: string, text: string, over: Partial<TitleCandidateProp> = {}) {
  return {
    id,
    text,
    origin: 'search',
    score: null,
    scored: false,
    slotMisses: [],
    pairedWith: null,
    inLineUp: false,
    locked: false,
    lateFigureMs: null,
    ...over,
  } as TitleCandidateProp
}

function variantOf(position: number, titleId: string): VariantProp {
  return {
    id: `v${position}`,
    position,
    thumbnailId: `t${position}`,
    titleId,
    title: titleId,
    titleScore: null,
    titleScored: false,
    thumbnailUrl: null,
    thumbnailNumber: position + 1,
    result: null,
    watchTimeShare: null,
    locked: false,
    onVideo: position === 0,
    warnings: [],
  }
}

function lineUp(over: Partial<LineUpProp> = {}): LineUpProp {
  return { phase: 'open', variants: [], places: [], testType: null, heldResults: false, ...over }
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
    thumbnails: [],
    titles: [
      candidate('c1', 'The Lie Neumann Sold', { score: 71, scored: true }),
      candidate('c2', 'How WeWork Burned Billions'),
    ],
    lineUp: lineUp(),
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

function item(over: Partial<PublishRecordProp> = {}): PublishItemModel {
  return {
    targetType: 'master',
    targetId: PROJECT,
    label: 'WeWork',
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
    record: record(over),
  }
}

function model(over: Partial<PublishModel> = {}): PublishModel {
  return {
    items: [],
    chapters: [],
    sources: [],
    hook: 'The hook.',
    scriptVersion: 1,
    musicAttribution: null,
    disclaimer: PUBLISH_DISCLAIMER,
    footer: '',
    titleScoreCredits: 5,
    tagScoreCredits: 5,
    shortTitleCount: 3,
    slots: [],
    channelTaken: [],
    apiAuditPassed: false,
    dailyUploadBudget: 4,
    uploadsToday: 0,
    uploadsResumeAtIso: null,
    masterDurationMs: 900_000,
    analytics: null,
    searchReports: { frozen: [], live: null, rankChecks: [], dismissed: [] },
    demandNow: null,
    ...over,
  }
}

function renderList(
  over: Partial<PublishRecordProp> = {},
  options: { live?: boolean; model?: Partial<PublishModel> } = {},
) {
  return render(
    <TitleCandidates item={item(over)} model={model(options.model)} live={options.live ?? false} />,
  )
}

const row = (text: string) => screen.getByText(text).closest('li') as HTMLElement

describe('TitleCandidates', () => {
  it('shows each title with its score, its origin and what it lacks', () => {
    renderList({
      titles: [
        candidate('c1', 'Scored title', { score: 71, scored: true }),
        candidate('c2', 'No score title', { scored: true }),
        candidate('c3', 'Fresh title'),
        candidate('c4', 'Thumbnail title', { origin: 'thumbnail', pairedWith: 2 }),
        candidate('c5', 'Orphan title', { origin: 'thumbnail' }),
        candidate('c6', 'Typed title', { origin: 'owner', pairedWith: 3 }),
        candidate('c7', 'Lacking title', { slotMisses: ['formatKeyword', 'topic'] }),
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /^Show \d more title/ }))
    expect(within(row('Scored title')).getByText('VidIQ 71')).toBeInTheDocument()
    expect(within(row('Scored title')).getByText('search')).toBeInTheDocument()
    expect(within(row('No score title')).getByText('VidIQ gave no score')).toBeInTheDocument()
    expect(within(row('Fresh title')).getByText('not scored')).toBeInTheDocument()
    expect(within(row('Thumbnail title')).getByText('written for thumbnail 2')).toBeInTheDocument()
    expect(within(row('Orphan title')).getByText('written for a thumbnail')).toBeInTheDocument()
    expect(within(row('Typed title')).getByText('typed')).toBeInTheDocument()
    expect(within(row('Typed title')).getByText('paired with thumbnail 3')).toBeInTheDocument()
    expect(
      within(row('Lacking title')).getByText('Missing: format keyword, topic'),
    ).toBeInTheDocument()
  })

  it('Suggest 8 titles calls its action', async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(screen.getByRole('button', { name: 'Suggest 8 titles (mock)' }))
    expect(suggestTitles).toHaveBeenCalledWith('master', PROJECT)
  })

  it('Suggest 8 titles asks first when live, naming the consequence', async () => {
    const user = userEvent.setup()
    renderList({}, { live: true })
    await user.click(screen.getByRole('button', { name: 'Suggest 8 titles' }))
    expect(screen.getByText(/replaces the suggestions you have not used/)).toBeInTheDocument()
    expect(screen.getByText(/at most 40 credits/)).toBeInTheDocument()
    expect(suggestTitles).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Suggest' }))
    expect(suggestTitles).toHaveBeenCalledWith('master', PROJECT)
  })

  it("Add as a variant calls its action with the row's id", async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Add as a variant' }),
    )
    expect(addAsVariant).toHaveBeenCalledWith(PROJECT, { titleId: 'c2' })
  })

  it("Edit calls its action with the row's id", async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Edit' }),
    )
    const field = screen.getByRole('textbox', { name: 'Edit title' })
    await user.clear(field)
    await user.type(field, 'A better title')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(editTitle).toHaveBeenCalledWith('c2', 'A better title')
  })

  it('Cancel leaves the title as it was', async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Edit' }),
    )
    await user.type(screen.getByRole('textbox', { name: 'Edit title' }), ' more')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(editTitle).not.toHaveBeenCalled()
    expect(screen.getByText('How WeWork Burned Billions')).toBeInTheDocument()
  })

  it("Score calls its action with the row's id", async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Score' }),
    )
    expect(scoreTitle).toHaveBeenCalledWith('c2')
  })

  it('Score names its credits when live', async () => {
    const user = userEvent.setup()
    renderList({}, { live: true })
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Score' }),
    )
    expect(screen.getByText(/this title at 5 credits/)).toBeInTheDocument()
    expect(scoreTitle).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Score it' }))
    expect(scoreTitle).toHaveBeenCalledWith('c2')
  })

  it('offers no Score on a scored title', () => {
    renderList()
    expect(within(row('The Lie Neumann Sold')).queryByRole('button', { name: 'Score' })).toBeNull()
  })

  it("Remove calls its action with the row's id", async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Remove' }),
    )
    expect(removeTitle).toHaveBeenCalledWith('c2')
  })

  it('Copy puts the title on the clipboard', async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText)
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Copy' }),
    )
    expect(writeText).toHaveBeenCalledWith('How WeWork Burned Billions')
    expect(toast).toHaveBeenCalledWith({ title: 'Title copied' })
  })

  it('says so when the title could not be copied', async () => {
    const user = userEvent.setup()
    writeText.mockRejectedValue(new Error('denied'))
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText)
    renderList()
    await user.click(
      within(row('How WeWork Burned Billions')).getByRole('button', { name: 'Copy' }),
    )
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'The title could not be copied', variant: 'error' }),
    )
  })

  it('a locked title offers only Copy', () => {
    renderList({
      titles: [candidate('c1', 'On the video', { locked: true, inLineUp: true, scored: true })],
    })
    const locked = row('On the video')
    expect(
      within(locked)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Copy'])
  })

  it('score all names its credits', async () => {
    const user = userEvent.setup()
    renderList({
      titles: [
        candidate('c1', 'One'),
        candidate('c2', 'Two'),
        candidate('c3', 'Three', { scored: true }),
      ],
    })
    await user.click(screen.getByRole('button', { name: 'Score all (about 10 credits)' }))
    expect(screen.getByText(/2 titles at 5 credits each/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Score them' }))
    expect(scoreAllTitles).toHaveBeenCalledWith('master', PROJECT)
  })

  it('has no Score all when every title is scored', () => {
    renderList({ titles: [candidate('c1', 'One', { scored: true })] })
    expect(screen.queryByRole('button', { name: /Score all/ })).not.toBeInTheDocument()
  })

  it("shows the best three, the owner's and the lined-up ones, and the rest on a press", async () => {
    const user = userEvent.setup()
    renderList({
      titles: [
        candidate('c1', 'First', { score: 78, scored: true }),
        candidate('c2', 'Second', { score: 74, scored: true }),
        candidate('c3', 'Third', { score: 71, scored: true }),
        candidate('c4', 'Fourth', { score: 60, scored: true }),
        candidate('c5', 'Lined up', { inLineUp: true }),
        candidate('c6', 'Mine', { origin: 'owner' }),
        candidate('c7', 'On a thumbnail', { origin: 'thumbnail', pairedWith: 1 }),
        candidate('c8', 'Last'),
      ],
    })
    for (const text of ['First', 'Second', 'Third', 'Lined up', 'Mine', 'On a thumbnail']) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    expect(screen.queryByText('Fourth')).toBeNull()
    expect(within(row('First')).getByText('Best')).toBeInTheDocument()
    expect(screen.getAllByText('Best')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Show 2 more titles' }))
    expect(screen.getByText('Fourth')).toBeInTheDocument()
    expect(screen.getByText('Last')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show fewer titles' }))
    expect(screen.queryByText('Fourth')).toBeNull()
  })

  it('calls no title the best before one is scored', () => {
    renderList({ titles: [candidate('c1', 'One'), candidate('c2', 'Two')] })
    expect(screen.queryByText('Best')).toBeNull()
  })

  it("notes when a title's figure is first heard late", () => {
    renderList({ titles: [candidate('c1', 'He Lost $9 Billion', { lateFigureMs: 711_000 })] })
    expect(
      within(row('He Lost $9 Billion')).getByText('Its figure is first heard at 11:51'),
    ).toBeInTheDocument()
  })

  it('lists what the fact check left out, on a press', async () => {
    const user = userEvent.setup()
    renderList({
      text: {
        ...EMPTY_TEXT_PROP,
        titlesLeftOut: [
          { text: 'He Stole It All', reason: 'No claim says he stole.' },
          { text: 'It Was Fraud', reason: 'Nobody was found guilty.' },
        ],
      },
    })
    await user.click(screen.getByRole('button', { name: 'Show 2 titles left out' }))
    expect(screen.getByText('It Was Fraud')).toBeInTheDocument()
    expect(screen.getByText('Nobody was found guilty.')).toBeInTheDocument()
  })

  it('waits for a run that is writing titles', () => {
    renderList({
      text: {
        ...EMPTY_TEXT_PROP,
        job: { running: true, state: 'running', step: 'Writing titles', error: '' },
      },
    })
    expect(screen.getByRole('button', { name: 'Suggest 8 titles (mock)' })).toBeDisabled()
  })

  it('Add stores the typed title', async () => {
    const user = userEvent.setup()
    renderList()
    await user.type(screen.getByRole('textbox', { name: 'Add a title' }), 'My own title')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(addTitle).toHaveBeenCalledWith('master', PROJECT, 'My own title')
  })

  it('Add as a variant is hidden while uploading', () => {
    renderList({ status: 'uploading', lineUp: lineUp({ phase: 'uploading' }) })
    expect(screen.queryByRole('button', { name: 'Add as a variant' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Add a title' })).not.toBeInTheDocument()
  })

  it('hides Add as a variant once the test is running or done, and when the line-up is full', () => {
    const testing = renderList({ lineUp: lineUp({ phase: 'testing' }) })
    expect(screen.queryByRole('button', { name: 'Add as a variant' })).not.toBeInTheDocument()
    testing.unmount()
    const tested = renderList({ lineUp: lineUp({ phase: 'tested' }) })
    expect(screen.queryByRole('button', { name: 'Add as a variant' })).not.toBeInTheDocument()
    tested.unmount()
    renderList({
      lineUp: lineUp({ variants: [variantOf(0, 'a'), variantOf(1, 'b'), variantOf(2, 'c')] }),
    })
    expect(screen.queryByRole('button', { name: 'Add as a variant' })).not.toBeInTheDocument()
  })

  it('the title list renders no heading of its own', () => {
    renderList()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByRole('region', { name: 'Titles' })).toBeInTheDocument()
  })

  it('a row that becomes locked while being edited closes its editor', async () => {
    const user = userEvent.setup()
    const unlocked = [candidate('c1', 'Soon locked')]
    const view = renderList({ titles: unlocked })
    await user.click(within(row('Soon locked')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByRole('textbox', { name: 'Edit title' })).toBeInTheDocument()
    view.rerender(
      <TitleCandidates
        item={item({ titles: [candidate('c1', 'Soon locked', { locked: true })] })}
        model={model()}
        live={false}
      />,
    )
    expect(screen.queryByRole('textbox', { name: 'Edit title' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
    expect(
      within(row('Soon locked'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Copy'])
  })

  it('has no Add once the list holds 24 candidates', () => {
    renderList({ titles: Array.from({ length: 24 }, (_, i) => candidate(`c${i}`, `Title ${i}`)) })
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('shows the last scoring note under the list', () => {
    renderList({ titleScoreNote: 'VidIQ kept no scores this time.' })
    expect(screen.getByText('VidIQ kept no scores this time.')).toBeInTheDocument()
  })
})
