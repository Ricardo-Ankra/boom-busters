import { buildModelOptions } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, EMPTY_MODEL_PRICES } from '@boom-busters/schemas'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_CHANNEL_VIEW } from './channel-view-fixture'
import { SettingsForm } from './settings-form'

/**
 * The Photographic look card on the Brand Kit tab (decision 287): image
 * prompts carry no grade or grain, so Grade and Grain are set here, once, for
 * the compositor. Rendered through `SettingsForm` the way `models-tab.test.tsx`
 * and `voice-tab.test.tsx` do, with every other tab's actions module stubbed
 * so the suite does not fail on an unrelated `'use server'` import.
 */

const saveSettings = vi.fn()

vi.mock('./actions', () => ({
  saveSettings: (...args: unknown[]) => saveSettings(...args),
}))

vi.mock('./bible-actions', () => ({
  approveBibleSectionAction: vi.fn(),
  copyBibleFromChannelAction: vi.fn(),
  discardBibleDraftAction: vi.fn(),
  draftBibleAction: vi.fn(),
  editBibleSectionAction: vi.fn(),
  saveBibleAction: vi.fn(),
  restoreBibleVersionAction: vi.fn(),
  viewBibleVersionAction: vi.fn(),
  previewStagePromptAction: vi.fn(async () => ({ ok: true, text: '' })),
}))
vi.mock('./channel-actions', () => ({
  createChannelAction: vi.fn(),
  updateChannelAction: vi.fn(),
  archiveChannelAction: vi.fn(),
}))

vi.mock('./exemplar-actions', () => ({
  deriveExemplarsAction: vi.fn(),
  refineExemplarAction: vi.fn(),
  approveExemplarVersionAction: vi.fn(),
  keepApprovedAction: vi.fn(),
  restoreExemplarVersionAction: vi.fn(),
  copyMotionFromChannelAction: vi.fn(),
  latestDerivationAction: vi.fn(async () => ({ ok: true })),
}))
vi.mock('./motion-actions', () => ({
  createReferenceUploadAction: vi.fn(),
  createReferenceFrameUploadsAction: vi.fn(),
  finaliseReferenceAction: vi.fn(),
  updateReferenceAction: vi.fn(),
  remarkReferenceAction: vi.fn(),
  readReferenceAction: vi.fn(),
  saveReadingAction: vi.fn(),
  archiveReferenceAction: vi.fn(),
  draftMotionIdentityAction: vi.fn(),
}))
vi.mock('./thumbnail-reference-actions', () => ({
  uploadThumbnailReference: vi.fn(),
  saveThumbnailReference: vi.fn(),
  removeThumbnailReference: vi.fn(),
  saveThumbnailStyle: vi.fn(),
}))
vi.mock('./logo-actions', () => ({
  createLogoUploadAction: vi.fn(),
  finaliseLogoAction: vi.fn(),
  addLogoFromUrlAction: vi.fn(),
  renameLogoAction: vi.fn(),
  removeLogoAction: vi.fn(),
  setChannelMarkAction: vi.fn(),
}))

vi.mock('./voice-actions', () => ({
  listAuditionVoices: vi.fn(),
  cachedAuditions: vi.fn(),
  generateAuditions: vi.fn(),
  checkPronunciation: vi.fn(),
}))

// The Models tab is the default tab, so it mounts first (decision 288): its
// refresh action and the router it refreshes need stubbing too.
vi.mock('./model-actions', () => ({ refreshModelListsAction: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

/** A fresh list, so the Models tab never refreshes by itself during the test. */
function modelOptions() {
  const now = new Date().toISOString()
  return buildModelOptions({
    listed: [],
    refresh: (['anthropic', 'openai', 'google', 'fal'] as const).map((provider) => ({
      provider,
      lastAttemptAt: now,
      lastSuccessAt: now,
      lastError: null,
    })),
    keys: { anthropic: true, openai: true, google: true, fal: true },
    prices: EMPTY_MODEL_PRICES,
    mock: false,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  saveSettings.mockResolvedValue({ ok: true })
})

async function openBrandKitTab(): Promise<void> {
  render(
    <SettingsForm
      channelId="01J00000000000000000000001"
      channelSlug="first"
      channel={FIXTURE_CHANNEL_VIEW}
      initialSettings={structuredClone(DEFAULT_SETTINGS)}
      modelOptions={modelOptions()}
    />,
  )
  await userEvent.click(screen.getByRole('tab', { name: 'Brand Kit' }))
}

describe('the Photographic look card (decision 287)', () => {
  it('offers grain and grade on the Brand Kit tab, and saves a choice', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()

    const grade = screen.getByLabelText('Grade')
    expect((grade as HTMLSelectElement).value).toBe('muted')

    await user.selectOptions(grade, 'strong')

    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          look: expect.objectContaining({ gradePreset: 'strong' }),
        }),
      }),
    )
    expect(screen.getByLabelText('Grain')).toBeInTheDocument()
  })

  it('offers chapter marking on the Brand Kit tab, defaulting to cards, and saves a choice', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    const marking = screen.getByLabelText('Chapter marking')
    expect((marking as HTMLSelectElement).value).toBe('cards')
    await user.selectOptions(marking, 'none')
    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          look: expect.objectContaining({ chapterMarking: 'none' }),
        }),
      }),
    )
  })

  it('a Brand Kit change carries no thumbnail setting', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    await user.selectOptions(screen.getByLabelText('Grade'), 'strong')

    const patch = saveSettings.mock.calls[0]![1]
    expect(patch.brandKit?.look).toEqual(expect.objectContaining({ gradePreset: 'strong' }))
    expect('thumbnailMarkPlacement' in patch.brandKit!.look!).toBe(false)
    expect('thumbnails' in patch).toBe(false)
  })
})

describe('the Typography card (decision 491)', () => {
  const ROLES = ['Headings', 'Titles', 'Body', 'Numbers', 'Captions']

  it('offers a font and a weight for every text role, showing the current choice', async () => {
    await openBrandKitTab()
    for (const role of ROLES) {
      expect(screen.getByLabelText(`${role} font`)).toBeInTheDocument()
      expect(screen.getByLabelText(`${role} weight`)).toBeInTheDocument()
    }
    expect((screen.getByLabelText('Headings font') as HTMLInputElement).value).toBe('Inter')
    expect((screen.getByLabelText('Numbers font') as HTMLInputElement).value).toBe('JetBrains Mono')
    expect((screen.getByLabelText('Headings weight') as HTMLSelectElement).value).toBe('700')
  })

  it('saves any Google font typed in any case, under its own name, at the nearest weight it has', async () => {
    await openBrandKitTab()
    const font = screen.getByLabelText('Headings font')
    fireEvent.change(font, { target: { value: 'lora' } })
    fireEvent.blur(font)

    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          typography: expect.objectContaining({
            heading: expect.objectContaining({ family: 'Lora', weight: 700 }),
          }),
        }),
      }),
    )
    // The row remounts under the saved family, showing Google's own name.
    expect((screen.getByLabelText('Headings font') as HTMLInputElement).value).toBe('Lora')
    // The weight list is now Lora's own.
    const weights = [...(screen.getByLabelText('Headings weight') as HTMLSelectElement).options]
    expect(weights.map((option) => option.value)).toEqual(['400', '500', '600', '700'])
  })

  it('refuses a name Google Fonts does not have, and saves nothing', async () => {
    await openBrandKitTab()
    const font = screen.getByLabelText('Body font')
    fireEvent.change(font, { target: { value: 'Comic Sans MS' } })
    fireEvent.blur(font)

    expect(saveSettings).not.toHaveBeenCalled()
    expect(screen.getByText(/not a Google Fonts family/)).toBeInTheDocument()
  })

  it('saves a weight', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    await user.selectOptions(screen.getByLabelText('Body weight'), '600')

    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          typography: expect.objectContaining({
            body: expect.objectContaining({ family: 'Inter', weight: 600 }),
          }),
        }),
      }),
    )
  })
})

describe('the Colours card', () => {
  it('offers every base colour, the background and text included', async () => {
    await openBrandKitTab()
    for (const label of [
      'Background',
      'Surface',
      'Text',
      'Secondary text',
      'Primary',
      'Accent',
      'Caption highlight',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument()
    }
    expect((screen.getByLabelText('Background') as HTMLInputElement).value).toBe(
      DEFAULT_SETTINGS.brandKit.colors.background,
    )
  })

  it('saves a new background', async () => {
    await openBrandKitTab()
    const background = screen.getByLabelText('Background')
    fireEvent.change(background, { target: { value: '#f6f5f1' } })
    fireEvent.blur(background)

    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          colors: expect.objectContaining({ background: '#f6f5f1' }),
        }),
      }),
    )
  })

  it('warns when the text no longer reads on the background, and clears once it does', async () => {
    await openBrandKitTab()
    expect(screen.queryByText(/hard to read/)).toBeNull()

    const background = screen.getByLabelText('Background')
    fireEvent.change(background, { target: { value: '#f6f5f1' } })
    fireEvent.blur(background)
    expect(await screen.findByText(/hard to read/)).toBeInTheDocument()

    const text = screen.getByLabelText('Text')
    fireEvent.change(text, { target: { value: '#0f172a' } })
    fireEvent.blur(text)
    await waitFor(() => expect(screen.queryByText(/hard to read/)).toBeNull())
  })
})
