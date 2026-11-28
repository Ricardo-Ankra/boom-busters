import { PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { DescriptionEditor } from './description-editor'

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom. Same mock every screen test uses.
vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))

const savePublishDraft = vi.fn()
const generateDescription = vi.fn()
vi.mock('./publish-actions', () => ({
  savePublishDraft: (...args: unknown[]) => savePublishDraft(...args),
  generateDescription: (...args: unknown[]) => generateDescription(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  savePublishDraft.mockResolvedValue({ ok: true })
  generateDescription.mockResolvedValue({ ok: true })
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
    titleOptions: [],
    titleScores: {},
    titleScoreNote: '',
    titleSlotMisses: {},
    descriptionBody: 'My opening.',
    bodyScriptVersion: 4,
    bodyStale: false,
    chapterGlosses: {},
    hashtags: [],
    tags: ['one'],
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
    cohesion: null,
    thumbnailSetCostUsd: null,
    studioUrl: null,
    styleReferencesLeftOut: null,
    relatedLinkChecked: null,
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
    ],
    sources: [],
    hook: 'The current opening.',
    scriptVersion: 5,
    musicAttribution: null,
    disclaimer: PUBLISH_DISCLAIMER,
    footer: '',
    hasSearchBrief: false,
    titleScoreCredits: 5,
    slots: [],
    apiAuditPassed: false,
    dailyUploadBudget: 4,
    uploadsToday: 0,
    masterDurationMs: 900_000,
    analytics: null,
    searchReports: { frozen: [], live: null, rankChecks: [], dismissed: [] },
    ...over,
  }
}

function renderEditor(props: { item?: PublishItemModel; live?: boolean; disabled?: boolean } = {}) {
  return render(
    <DescriptionEditor
      item={props.item ?? item()}
      model={model()}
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
        }),
      }),
    })
    expect(screen.getByLabelText('Tags that came from VidIQ')).toHaveTextContent('from VidIQ')
    expect(screen.getByLabelText('Tags that came from the channel')).toHaveTextContent('Channel')
    expect(screen.getByText(/Left out to keep room: History/)).toBeInTheDocument()
  })

  it('the description editor renders no heading of its own', () => {
    renderEditor()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByRole('region', { name: 'Description and tags' })).toBeInTheDocument()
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

  it('makes every field and button inert when disabled', () => {
    renderEditor({ disabled: true })
    expect(screen.getByRole('textbox', { name: /^Description/ })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: /Hashtags/ })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: /Tags, comma-separated/ })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: 'Search note for The rise' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Write a search description (mock)' })).toBeDisabled()
  })
})
