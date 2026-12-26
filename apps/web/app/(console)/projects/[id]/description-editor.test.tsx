import { PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import { DescriptionEditor } from './description-editor'

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom. Same mock every screen test uses.
vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const savePublishDraft = vi.fn()
const generateDescription = vi.fn()
const scoreTags = vi.fn()
vi.mock('./youtube-text-actions', () => ({
  compareWithYoutube: vi.fn(),
  updateOnYoutube: vi.fn(),
}))
vi.mock('./publish-actions', () => ({
  savePublishDraft: (...args: unknown[]) => savePublishDraft(...args),
  generateDescription: (...args: unknown[]) => generateDescription(...args),
  scoreTags: (...args: unknown[]) => scoreTags(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  savePublishDraft.mockResolvedValue({ ok: true })
  generateDescription.mockResolvedValue({ ok: true })
  scoreTags.mockResolvedValue({ ok: true })
})

const PROJECT = '01J0000000000000000000000A'
const SHORT = '01HQ00000000000000000000S1'

function record(over: Partial<PublishRecordProp> = {}): PublishRecordProp {
  return {
    id: '01HQ00000000000000000000P1',
    status: 'draft',
    publishAtIso: null,
    youtubeVideoId: null,
    errorMessage: null,
    title: 'Saved title',
    titleScoreNote: '',
    descriptionBody: 'My opening.',
    bodyScriptVersion: 4,
    bodyStale: false,
    chapterGlosses: {},
    hashtags: [],
    tags: ['one'],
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
    ...over,
  }
}

function item(over: Partial<PublishItemModel> = {}): PublishItemModel {
  return {
    targetType: 'master',
    targetId: PROJECT,
    label: 'Wirecard',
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
    record: record(),
    ...over,
  }
}

function model(over: Partial<PublishModel> = {}): PublishModel {
  return {
    items: [],
    chapters: [
      { id: '01HQ0000000000000000000CH1', title: 'The rise', startMs: 0 },
      { id: '01HQ0000000000000000000CH2', title: 'The hole', startMs: 312_000 },
      { id: '01HQ0000000000000000000CH3', title: 'The fall', startMs: 771_000 },
    ],
    sources: [],
    hook: 'The current opening.',
    scriptVersion: 5,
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

function renderEditor(
  props: {
    item?: PublishItemModel
    live?: boolean
    disabled?: boolean
    model?: Partial<PublishModel>
  } = {},
) {
  return render(
    <DescriptionEditor
      item={props.item ?? item()}
      model={model(props.model)}
      live={props.live ?? false}
      disabled={props.disabled ?? false}
    />,
  )
}

describe('DescriptionEditor', () => {
  it('the description editor saves without a title', async () => {
    const user = userEvent.setup()
    renderEditor()
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /Tags, comma-separated/ }), ', two')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(savePublishDraft).toHaveBeenCalledTimes(1)
    const [type, id, draft] = savePublishDraft.mock.calls[0]!
    expect(type).toBe('master')
    expect(id).toBe(PROJECT)
    expect(draft).not.toHaveProperty('title')
    expect(draft).toMatchObject({ descriptionBody: 'My opening.', tags: 'one, two' })
    expect(draft.chapterGlosses).toEqual({
      '01HQ0000000000000000000CH1': '',
      '01HQ0000000000000000000CH2': '',
      '01HQ0000000000000000000CH3': '',
    })
  })

  it('says when the opening is for an older script and offers the current one', async () => {
    const user = userEvent.setup()
    renderEditor({ item: item({ record: record({ bodyStale: true }) }) })
    expect(screen.getByText(/written for script v4; the film is now script v5/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use the current opening' }))
    expect(screen.getByRole('textbox', { name: /^Description/ })).toHaveValue(
      'The current opening.',
    )
  })

  it('counts the tag characters and warns over the limit', async () => {
    const user = userEvent.setup()
    renderEditor()
    expect(screen.getByText(/Tags, comma-separated/)).toHaveTextContent('3/500')
    await user.type(
      screen.getByRole('textbox', { name: /Tags, comma-separated/ }),
      `, ${'x'.repeat(100)}, ${'y'.repeat(100)}, ${'z'.repeat(100)}, ${'w'.repeat(100)}, ${'v'.repeat(100)}`,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(/Over YouTube/)
  })

  it('marks the VidIQ and channel tags and names the ones left out', () => {
    renderEditor({
      item: item({
        record: record({
          tags: ['Wirecard', 'Documentary'],
          searchTags: ['wirecard'],
          channelTags: ['documentary'],
          channelTagsDropped: ['History'],
          tagScores: {},
          tagScoreNote: '',
        }),
      }),
    })
    const check = within(screen.getByRole('list', { name: 'Tag check' }))
    expect(check.getByText('Wirecard').closest('li')).toHaveTextContent('from VidIQ')
    expect(check.getByText('Documentary').closest('li')).toHaveTextContent('Channel')
    expect(screen.getByText(/Left out to keep room: History/)).toBeInTheDocument()
  })

  it('the description editor renders no heading of its own', () => {
    renderEditor()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByRole('region', { name: 'Description and tags' })).toBeInTheDocument()
  })

  describe("a Short's own description (decision 575)", () => {
    const short = (over: Partial<PublishRecordProp> = {}) =>
      item({
        targetType: 'short',
        targetId: SHORT,
        shortKind: 'excerpt',
        record: record(over),
      })
    const note = /This Short has no description of its own yet/

    it("starts empty, never with the film's opening, and says one is needed", () => {
      renderEditor({ item: short({ descriptionBody: null }) })
      expect(screen.getByRole('textbox', { name: /^Description/ })).toHaveValue('')
      expect(screen.getByText(note)).toBeInTheDocument()
    })

    it("says so when the saved one is the film's opening", () => {
      renderEditor({ item: short({ descriptionBody: 'The current opening.' }) })
      expect(screen.getByText(note)).toBeInTheDocument()
    })

    it('says nothing once it has its own', () => {
      renderEditor({ item: short() })
      expect(screen.queryByText(note)).toBeNull()
    })

    it("offers no way back to the film's opening on a stale one", () => {
      renderEditor({ item: short({ bodyStale: true }) })
      expect(screen.getByText(/the film is now script v5/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Use the current opening' })).toBeNull()
    })

    it("a master still starts with the film's opening", () => {
      renderEditor({ item: item({ record: record({ descriptionBody: null }) }) })
      expect(screen.getByRole('textbox', { name: /^Description/ })).toHaveValue(
        'The current opening.',
      )
    })
  })

  describe('Update on YouTube (decision 575)', () => {
    const button = () => screen.queryByRole('button', { name: 'Update on YouTube (mock)' })
    const onYoutube = (over: Partial<PublishRecordProp> = {}) =>
      item({ record: record({ status: 'live', youtubeVideoId: 'vid-1', ...over }) })

    it.each(['scheduled', 'live'] as const)('is offered on a %s video', (status) => {
      renderEditor({ item: onYoutube({ status }) })
      expect(button()).toBeEnabled()
    })

    it.each(['draft', 'failed', 'uploading', 'uploaded'] as const)(
      'is not offered while the item is %s',
      (status) => {
        renderEditor({ item: onYoutube({ status }) })
        expect(button()).toBeNull()
      },
    )

    it('waits for the draft to be saved', async () => {
      const user = userEvent.setup()
      renderEditor({ item: onYoutube() })
      await user.type(screen.getByRole('textbox', { name: /^Description/ }), ' More.')
      expect(button()).toBeDisabled()
      expect(screen.getByText('Save the draft first: YouTube gets the saved text.')).toBeVisible()
    })

    it('is blocked while a Test & Compare runs', () => {
      renderEditor({ item: onYoutube({ testStartedAtIso: '2026-12-20T10:00:00.000Z' }) })
      expect(button()).toBeDisabled()
      expect(screen.getByText(/A Test & Compare is running/)).toBeVisible()
    })
  })

  it('a Short has no chapter notes', () => {
    renderEditor({ item: item({ targetType: 'short', targetId: SHORT, shortKind: 'excerpt' }) })
    expect(screen.queryByRole('textbox', { name: /Search note for/ })).not.toBeInTheDocument()
  })

  it('Write a search description (mock) calls its action', async () => {
    const user = userEvent.setup()
    renderEditor()
    await user.click(screen.getByRole('button', { name: 'Write a search description (mock)' }))
    expect(generateDescription).toHaveBeenCalledWith('master', PROJECT)
  })

  it('Write a search description asks first when live', async () => {
    const user = userEvent.setup()
    renderEditor({ live: true })
    await user.click(screen.getByRole('button', { name: 'Write a search description' }))
    expect(generateDescription).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Write it' }))
    expect(generateDescription).toHaveBeenCalledWith('master', PROJECT)
  })

  it('shows the description preview with the disclaimer', () => {
    renderEditor()
    expect(screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40)))).toBeInTheDocument()
  })

  it('previews exactly what will be written: opening, chapters, sources, disclaimer', () => {
    renderEditor({
      item: item({ record: record({ descriptionBody: 'Euros stopped existing.' }) }),
      model: { sources: [{ url: 'https://example.com/ft-report', label: null }] },
    })
    const preview = screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40)))
    expect(preview.textContent).toContain('Euros stopped existing.')
    expect(preview.textContent).toContain('Chapters:')
    expect(preview.textContent).toContain('0:00 The rise')
    expect(preview.textContent).toContain('5:12 The hole')
    expect(preview.textContent).toContain('Sources:')
    expect(preview.textContent).toContain('https://example.com/ft-report')
  })

  it("previews the channel's own disclaimer, not Boom & Busters'", () => {
    renderEditor({ model: { disclaimer: 'This is education, not advice.' } })
    const preview = screen.getByText(/This is education, not advice\./)
    expect(preview.textContent).not.toContain(PUBLISH_DISCLAIMER.slice(0, 40))
  })

  it("previews the channel's footer on a master and leaves it out of a Short's", () => {
    const { unmount } = renderEditor({ model: { footer: 'About this channel.' } })
    expect(screen.getByText(/About this channel./).textContent).toContain('0:00 The rise')
    unmount()
    renderEditor({
      item: item({ targetType: 'short', targetId: SHORT, shortKind: 'excerpt' }),
      model: { footer: 'About this channel.' },
    })
    expect(screen.queryByText(/About this channel./)).toBeNull()
  })

  it('a Short composes without chapter stamps and keeps only the hashtags', () => {
    renderEditor({ item: item({ targetType: 'short', targetId: SHORT, shortKind: 'excerpt' }) })
    const preview = screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40)))
    expect(preview.textContent).not.toContain('Chapters:')
    expect(screen.getByRole('textbox', { name: /Hashtags/ })).toBeInTheDocument()
  })

  it('keeps the stale note after an edit, and names an opening saved before versions were kept', async () => {
    const user = userEvent.setup()
    const { unmount } = renderEditor({ item: item({ record: record({ bodyStale: true }) }) })
    // Editing does not hide it: a typo fixed in a stale opening is still stale.
    await user.type(screen.getByRole('textbox', { name: /^Description/ }), ' Edited.')
    expect(screen.getByText(/written for script v4; the film is now script v5/)).toBeInTheDocument()
    unmount()

    renderEditor({
      item: item({ record: record({ bodyStale: true, bodyScriptVersion: null }) }),
    })
    expect(
      screen.getByText(/written before the current script; the film is now script v5/),
    ).toBeInTheDocument()
  })

  it('previews the chapter notes and hashtags as they are typed, and saves what was edited', async () => {
    const user = userEvent.setup()
    renderEditor({
      item: item({
        record: record({
          chapterGlosses: {
            '01HQ0000000000000000000CH1': 'Founded as a payments processor',
            // A chapter the rewritten script no longer has: never shown.
            '01HQ0000000000000000000OLD': 'A chapter that was cut',
          },
          hashtags: ['#Wirecard'],
        }),
      }),
    })
    const preview = () => screen.getByText(new RegExp(PUBLISH_DISCLAIMER.slice(0, 40))).textContent
    expect(preview()).toContain('0:00 The rise: Founded as a payments processor')
    expect(preview()).not.toContain('A chapter that was cut')
    expect(preview()).toContain('#Wirecard')

    await user.type(
      screen.getByRole('textbox', { name: 'Search note for The hole' }),
      'The missing billions',
    )
    const hashtags = screen.getByRole('textbox', { name: /Hashtags/ })
    await user.clear(hashtags)
    // The preview reads the field as the save does: "Payments Fraud" is one tag.
    await user.type(hashtags, 'Payments Fraud')
    expect(preview()).toContain('#PaymentsFraud')
    await user.clear(hashtags)
    await user.type(hashtags, '#Wirecard #Fraud')
    expect(preview()).toContain('5:12 The hole: The missing billions')
    await user.click(screen.getByRole('button', { name: 'Save draft' }))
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

  it('marks tags from VidIQ whatever their case, and no others; shows no channel marks when there are none', () => {
    renderEditor({
      item: item({
        record: record({
          tags: ['Owner tag', 'wirecard scandal', 'Markus Braun'],
          searchTags: ['Wirecard Scandal', 'markus braun'],
        }),
      }),
    })
    const check = within(screen.getByRole('list', { name: 'Tag check' }))
    expect(check.getByText('wirecard scandal').closest('li')).toHaveTextContent('from VidIQ')
    expect(check.getByText('Markus Braun').closest('li')).toHaveTextContent('from VidIQ')
    expect(check.getByText('Owner tag').closest('li')).not.toHaveTextContent('from VidIQ')
    expect(screen.getAllByText('from VidIQ')).toHaveLength(2)
    expect(screen.queryByText('Channel')).toBeNull()
    expect(screen.queryByText(/Left out to keep room/)).toBeNull()
  })

  describe('the tag check (decision 564)', () => {
    const shortItem = (over: Partial<PublishRecordProp> = {}) =>
      item({
        targetType: 'short',
        targetId: SHORT,
        shortKind: 'excerpt',
        spokenText: "In June 2020 Wirecard's auditors found nothing in Manila.",
        record: record({ tags: ['wirecard auditors', 'wirecard documentary'], ...over }),
      })

    it("marks the tags a Short's narration names, and the film-wide rest", () => {
      renderEditor({ item: shortItem() })
      const check = within(screen.getByRole('list', { name: 'Tag check' }))
      expect(check.getByText('wirecard auditors').closest('li')).toHaveTextContent('In this Short')
      expect(check.getByText('wirecard documentary').closest('li')).toHaveTextContent('Film-wide')
    })

    it('follows the field as it is typed, before it is saved', async () => {
      const user = userEvent.setup()
      renderEditor({ item: shortItem() })
      const field = screen.getByRole('textbox', { name: /Tags, comma-separated/ })
      await user.type(field, ', manila')
      const check = within(screen.getByRole('list', { name: 'Tag check' }))
      expect(check.getByText('manila').closest('li')).toHaveTextContent('In this Short')
    })

    it('gives a master no Short marks', () => {
      renderEditor({ item: item({ record: record({ tags: ['wirecard auditors'] }) }) })
      expect(screen.queryByText('In this Short')).toBeNull()
      expect(screen.queryByText('Film-wide')).toBeNull()
    })

    it("shows each tag's VidIQ numbers, and says when it is not scored or VidIQ has no data", () => {
      renderEditor({
        item: shortItem({
          tags: ['wirecard auditors', 'wirecard documentary', 'manila'],
          tagScores: {
            'wirecard auditors': {
              overall: 72,
              volume: 40.4,
              competition: 20,
              checkedAt: '2026-12-24T10:00:00.000Z',
            },
            manila: {
              overall: null,
              volume: null,
              competition: null,
              checkedAt: '2026-12-24T10:00:00.000Z',
            },
          },
        }),
      })
      const check = within(screen.getByRole('list', { name: 'Tag check' }))
      expect(check.getByText('wirecard auditors').closest('li')).toHaveTextContent(
        'VidIQ 72 · volume 40 · competition 20',
      )
      expect(check.getByText('wirecard documentary').closest('li')).toHaveTextContent('not scored')
      expect(check.getByText('manila').closest('li')).toHaveTextContent('VidIQ has no data')
    })

    it('Score tags (mock) scores the saved tags on a press', async () => {
      const user = userEvent.setup()
      renderEditor({ item: shortItem() })
      expect(screen.getByText('2 saved tags not scored yet.')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Score tags with VidIQ (mock)' }))
      expect(scoreTags).toHaveBeenCalledWith('short', SHORT)
    })

    it('asks first when live, with the credits it will cost', async () => {
      const user = userEvent.setup()
      renderEditor({ item: shortItem(), live: true })
      await user.click(
        screen.getByRole('button', { name: 'Score tags with VidIQ (about 10 credits)' }),
      )
      expect(scoreTags).not.toHaveBeenCalled()
      expect(screen.getByText(/VidIQ measures 2 saved tags at 5 credits each/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Score them' }))
      expect(scoreTags).toHaveBeenCalledWith('short', SHORT)
    })

    it('waits for unsaved tags to be saved, and stops when every tag is scored', async () => {
      const user = userEvent.setup()
      const { unmount } = renderEditor({ item: shortItem() })
      await user.type(screen.getByRole('textbox', { name: /Tags, comma-separated/ }), ', more')
      expect(screen.getByRole('button', { name: 'Score tags with VidIQ (mock)' })).toBeDisabled()
      expect(screen.getByText('Save the draft first: only saved tags are scored.')).toBeVisible()
      unmount()

      const score = {
        overall: 50,
        volume: 50,
        competition: 50,
        checkedAt: '2026-12-24T10:00:00.000Z',
      }
      renderEditor({
        item: shortItem({
          tagScores: { 'wirecard auditors': score, 'wirecard documentary': score },
        }),
      })
      expect(screen.getByRole('button', { name: 'Score tags with VidIQ (mock)' })).toBeDisabled()
      expect(screen.getByText('Every saved tag is scored.')).toBeVisible()
    })

    it('shows why the last run stopped', () => {
      renderEditor({
        item: shortItem({ tagScoreNote: 'VidIQ did not score the tags: the cap is reached' }),
      })
      expect(screen.getByRole('alert')).toHaveTextContent('the cap is reached')
    })
  })

  it('makes every field and button inert when disabled', () => {
    renderEditor({ disabled: true })
    expect(screen.getByRole('textbox', { name: /^Description/ })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: /Hashtags/ })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: /Tags, comma-separated/ })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: 'Search note for The rise' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Write a search description (mock)' })).toBeDisabled()
  })

  describe('what the checks found (decision 579)', () => {
    const checked = (problems: string[], text = 'My opening.') =>
      item({
        record: record({ text: { ...EMPTY_TEXT_PROP, descriptionCheck: { text, problems } } }),
      })

    it('says a description passed, or lists what is wrong', () => {
      const first = render(
        <DescriptionEditor item={checked([])} model={model()} live disabled={false} />,
      )
      expect(
        screen.getByText(/Checked against the research: nothing wrong was found/),
      ).toBeInTheDocument()
      first.unmount()
      render(
        <DescriptionEditor
          item={checked(['The research does not carry the figure 77.'])}
          model={model()}
          live
          disabled={false}
        />,
      )
      expect(screen.getByText('The research does not carry the figure 77.')).toBeInTheDocument()
    })

    it('retires the check when the words change', async () => {
      const user = userEvent.setup()
      render(<DescriptionEditor item={checked([])} model={model()} live disabled={false} />)
      await user.type(screen.getByRole('textbox', { name: /^Description/ }), ' And more.')
      expect(screen.queryByText(/nothing wrong was found/)).toBeNull()
      expect(screen.getByText(/edited since it was checked/i)).toBeInTheDocument()
    })

    it('does not claim a check in mock mode', () => {
      render(<DescriptionEditor item={checked([])} model={model()} live={false} disabled={false} />)
      expect(screen.queryByText(/Checked against the research/)).toBeNull()
    })
  })
})
