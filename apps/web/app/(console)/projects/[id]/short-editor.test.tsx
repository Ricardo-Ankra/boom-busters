import { PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TitleCandidateProp } from '@/lib/line-up-model'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import { ShortEditor } from './short-editor'

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom. Same mock every screen test uses.
vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const savePublishDraft = vi.fn()
const generateDescription = vi.fn()
const removeThumbnail = vi.fn()
const uploadThumbnail = vi.fn()
vi.mock('./youtube-text-actions', () => ({
  compareWithYoutube: vi.fn(),
  updateOnYoutube: vi.fn(),
}))
vi.mock('./publish-actions', () => ({
  savePublishDraft: (...args: unknown[]) => savePublishDraft(...args),
  generateDescription: (...args: unknown[]) => generateDescription(...args),
  removeThumbnail: (...args: unknown[]) => removeThumbnail(...args),
  uploadThumbnail: (...args: unknown[]) => uploadThumbnail(...args),
}))

const suggestTitles = vi.fn()
const scoreAllTitles = vi.fn()
vi.mock('./text-actions', () => ({ writeVideoText: vi.fn(), chooseSearchPhrase: vi.fn() }))
vi.mock('./title-actions', () => ({
  suggestTitles: (...args: unknown[]) => suggestTitles(...args),
  scoreAllTitles: (...args: unknown[]) => scoreAllTitles(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [
    savePublishDraft,
    generateDescription,
    removeThumbnail,
    uploadThumbnail,
    suggestTitles,
    scoreAllTitles,
  ]) {
    action.mockResolvedValue({ ok: true })
  }
})

const SHORT = '01HQ00000000000000000000S1'

function candidate(id: string, text: string): TitleCandidateProp {
  return {
    id,
    text,
    origin: 'search',
    score: null,
    scored: false,
    slotMisses: [],
    pairedWith: null,
    inLineUp: false,
    place: null,
    locked: false,
    lateFigureMs: null,
  }
}

function record(over: Partial<PublishRecordProp> = {}): PublishRecordProp {
  return {
    id: '01HQ00000000000000000000P2',
    status: 'draft',
    publishAtIso: null,
    youtubeVideoId: null,
    errorMessage: null,
    title: 'Saved short title',
    titleScoreNote: '',
    descriptionBody: 'Short opening.',
    bodyScriptVersion: 4,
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
    titles: [candidate('c1', 'First option'), candidate('c2', 'Second option')],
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
    ...over,
  }
}

function item(over: Partial<PublishItemModel> = {}): PublishItemModel {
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
    record: record(),
    ...over,
  }
}

const model: PublishModel = {
  items: [],
  chapters: [],
  sources: [],
  hook: 'The hook.',
  scriptVersion: 4,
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
  masterDurationMs: null,
  analytics: null,
  searchReports: { frozen: [], live: null, rankChecks: [], dismissed: [] },
  demandNow: null,
}

function renderEditor(
  props: { item?: PublishItemModel; live?: boolean; model?: Partial<PublishModel> } = {},
) {
  return render(
    <ShortEditor
      item={props.item ?? item()}
      model={{ ...model, ...props.model }}
      live={props.live ?? false}
    />,
  )
}

describe('ShortEditor', () => {
  it("the Short's editor names the Short it edits", () => {
    renderEditor()
    expect(screen.getByText('Excerpt short: EY refused to sign the accounts.')).toBeInTheDocument()
  })

  it('the Short editor lists its candidates and saves the chosen one', async () => {
    const user = userEvent.setup()
    renderEditor()
    expect(screen.getByRole('radio', { name: 'First option' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save title' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Second option' }))
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('Second option')
    await user.click(screen.getByRole('button', { name: 'Save title' }))
    expect(savePublishDraft).toHaveBeenCalledWith('short', SHORT, { title: 'Second option' })
  })

  it('offers no Save title for a blank title', async () => {
    const user = userEvent.setup()
    renderEditor()
    await user.clear(screen.getByRole('textbox', { name: 'Title' }))
    await user.type(screen.getByRole('textbox', { name: 'Title' }), '   ')
    expect(screen.queryByRole('button', { name: 'Save title' })).not.toBeInTheDocument()
  })

  it('counts the title against the 100 character limit', async () => {
    const user = userEvent.setup()
    renderEditor()
    expect(screen.getByText('17/100')).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Title' }), '!')
    expect(screen.getByText('18/100')).toBeInTheDocument()
  })

  it('Generate 3 titles (mock) calls suggestTitles for the Short', async () => {
    const user = userEvent.setup()
    renderEditor()
    await user.click(screen.getByRole('button', { name: 'Generate 3 titles (mock)' }))
    expect(suggestTitles).toHaveBeenCalledWith('short', SHORT)
  })

  it('Generate 3 titles asks first when live', async () => {
    const user = userEvent.setup()
    renderEditor({ live: true })
    await user.click(screen.getByRole('button', { name: 'Generate 3 titles' }))
    expect(suggestTitles).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    expect(suggestTitles).toHaveBeenCalledWith('short', SHORT)
  })

  it('Generate 3 titles names the VidIQ spend before it is confirmed', async () => {
    const user = userEvent.setup()
    renderEditor({ live: true, model: { titleScoreCredits: 5 } })
    await user.click(screen.getByRole('button', { name: 'Generate 3 titles' }))
    expect(screen.getByText(/as a Short: at most 15 credits/)).toBeInTheDocument()
  })

  it('carries the description editor, saving without a title', async () => {
    const user = userEvent.setup()
    renderEditor()
    await user.type(screen.getByRole('textbox', { name: /Hashtags/ }), '#Short')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(savePublishDraft.mock.calls[0]![2]).not.toHaveProperty('title')
  })

  it('shows the thumbnail strip with a Remove button per stored thumbnail', async () => {
    const user = userEvent.setup()
    renderEditor({
      item: item({ record: record({ thumbs: [{ key: 'k/one.png', url: 'https://r2/one.png' }] }) }),
    })
    expect(screen.getByTestId('thumb-dropzone')).toBeInTheDocument()
    expect(screen.getByText('Choose an image…')).toBeInTheDocument()
    expect(screen.getByText('Set via the API')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(removeThumbnail).toHaveBeenCalledWith('short', SHORT, 'k/one.png')
  })

  it('a Short gets the dropzone, marked optional, with the vertical size in its hint (decision 232)', async () => {
    const user = userEvent.setup()
    const { container } = renderEditor()
    const hint = screen.getByText(/optional for a Short/i)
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

  it('refuses a file that is neither PNG nor JPEG, or cannot be made under 2 MB, in words', async () => {
    // applyAccept off: a real browser filters on the accept attribute; the
    // handler's own refusal, which shows the reason, is what is under test.
    const user = userEvent.setup({ applyAccept: false })
    const { container } = renderEditor()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input, new File(['x'], 'thumb.webp', { type: 'image/webp' }))
    expect(uploadThumbnail).not.toHaveBeenCalled()
    expect(screen.getByText('Only PNG or JPEG: export one from Canva.')).toBeInTheDocument()

    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await user.upload(input, big)
    expect(uploadThumbnail).not.toHaveBeenCalled()
    // A file over 2 MB is made smaller first (decision 526); jsdom cannot
    // decode an image, so here the shrink is refused in words.
    expect(
      await screen.findByText(/could not make that image smaller\. Export it under 2 MB/i),
    ).toBeInTheDocument()
  })

  it('reserves the strip’s space: an empty dropzone says so, and the API note is always there', () => {
    renderEditor()
    // The placeholder and the API note are ALWAYS on screen, so an upload
    // swaps pixels inside a fixed-height strip instead of lurching the
    // Schedule card below (decision 232).
    expect(screen.getByText('No thumbnails stored yet.')).toBeInTheDocument()
    expect(screen.getByText(/set up test & compare with the others/i)).toBeInTheDocument()
  })

  it('marks the first thumbnail as the API one and the rest Test & Compare', async () => {
    const user = userEvent.setup()
    renderEditor({
      item: item({
        record: record({
          thumbs: [
            { key: 'boom-busters/thumbs/p/a.png', url: null },
            { key: 'boom-busters/thumbs/p/b.png', url: null },
          ],
        }),
      }),
    })
    expect(screen.getByText('Set via the API')).toBeInTheDocument()
    expect(screen.getByText('Test & Compare')).toBeInTheDocument()
    expect(screen.queryByText('No thumbnails stored yet.')).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[0]!)
    expect(removeThumbnail).toHaveBeenCalledWith('short', SHORT, 'boom-busters/thumbs/p/a.png')
  })

  describe("a Short's title scores (decision 564)", () => {
    const scoredOptions = () =>
      record({
        titles: [
          { ...candidate('c1', 'First option'), scored: true, score: 64 },
          { ...candidate('c2', 'Second option'), scored: true, score: null },
          candidate('c3', 'Third option'),
        ],
      })

    it("shows each option's VidIQ score beside it", () => {
      renderEditor({ item: item({ record: scoredOptions() }) })
      expect(screen.getByRole('radio', { name: 'First option' })).toHaveAccessibleDescription(
        'VidIQ 64',
      )
      expect(screen.getByRole('radio', { name: 'Second option' })).toHaveAccessibleDescription(
        'VidIQ gave no score',
      )
      expect(screen.getByRole('radio', { name: 'Third option' })).toHaveAccessibleDescription(
        'not scored',
      )
    })

    it('Score all titles (mock) scores the Short', async () => {
      const user = userEvent.setup()
      renderEditor({ item: item({ record: scoredOptions() }) })
      await user.click(screen.getByRole('button', { name: 'Score all titles (mock)' }))
      expect(scoreAllTitles).toHaveBeenCalledWith('short', SHORT)
    })

    it('asks first when live, pricing only the unscored titles', async () => {
      const user = userEvent.setup()
      renderEditor({
        item: item({ record: scoredOptions() }),
        live: true,
      })
      await user.click(screen.getByRole('button', { name: 'Score all titles (about 5 credits)' }))
      expect(scoreAllTitles).not.toHaveBeenCalled()
      expect(screen.getByText(/VidIQ scores 1 title as a Short at 5 credits/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Score them' }))
      expect(scoreAllTitles).toHaveBeenCalledWith('short', SHORT)
    })

    it('offers Score all (decision 565), and none when every title is scored', () => {
      const { unmount } = renderEditor({
        item: item({ record: scoredOptions() }),
      })
      expect(screen.getByRole('button', { name: 'Score all titles (mock)' })).toBeInTheDocument()
      unmount()
      renderEditor({
        item: item({
          record: record({ titles: [{ ...candidate('c1', 'First option'), scored: true }] }),
        }),
      })
      expect(screen.queryByRole('button', { name: /Score all titles/ })).toBeNull()
    })

    it('says how many written titles the fact check left out, and why on a press', async () => {
      const user = userEvent.setup()
      renderEditor({
        item: item({
          record: record({
            text: {
              ...EMPTY_TEXT_PROP,
              titlesLeftOut: [{ text: 'He Stole It All', reason: 'No claim says he stole.' }],
            },
          }),
        }),
      })
      expect(screen.queryByText('No claim says he stole.')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Show 1 title left out' }))
      expect(screen.getByText('He Stole It All')).toBeInTheDocument()
      expect(screen.getByText('No claim says he stole.')).toBeInTheDocument()
    })

    it('shows why the last scoring run stopped', () => {
      renderEditor({
        item: item({
          record: record({ titleScoreNote: 'VidIQ did not score the titles: capped' }),
        }),
      })
      expect(screen.getByText('VidIQ did not score the titles: capped')).toBeInTheDocument()
    })
  })

  it('closes the title and keeps the text open once the Short is on YouTube (decision 575)', () => {
    renderEditor({ item: item({ record: record({ status: 'scheduled' }) }) })
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'First option' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: /^Description/ })).toBeEnabled()
  })

  it('closes every field while the upload is in flight', () => {
    renderEditor({ item: item({ record: record({ status: 'uploading' }) }) })
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: /^Description/ })).toBeDisabled()
  })
})
