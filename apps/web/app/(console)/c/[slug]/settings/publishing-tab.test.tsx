import { buildModelOptions } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, EMPTY_MODEL_PRICES } from '@boom-busters/schemas'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_CHANNEL_VIEW } from './channel-view-fixture'
import { SettingsForm } from './settings-form'

/**
 * The daily upload budget on the Publishing tab (decision 302). The runner
 * reads it before every upload, and a stored value outlives any change to the
 * default, so the owner sets it here rather than waiting on a deploy. Rendered
 * through `SettingsForm` with every other tab's actions module stubbed, the
 * way `brand-look.test.tsx` does.
 */

const saveSettings = vi.fn()

vi.mock('./actions', () => ({
  saveSettings: (...args: unknown[]) => saveSettings(...args),
}))

vi.mock('./channel-character-actions', () => ({
  saveChannelCharacterAction: vi.fn(),
  drawCharacterCandidatesAction: vi.fn(),
  chooseCharacterCandidateAction: vi.fn(),
  drawThreeQuarterAction: vi.fn(),
  removeChannelCharacterAction: vi.fn(),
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

vi.mock('./style-picture-actions', () => ({
  createStylePictureUploadAction: vi.fn(),
  finaliseStylePictureAction: vi.fn(),
  drawStyleScenesAction: vi.fn(),
  chooseStyleSceneAction: vi.fn(),
  removeStylePictureAction: vi.fn(),
}))
vi.mock('./voice-actions', () => ({
  listAuditionVoices: vi.fn(),
  cachedAuditions: vi.fn(),
  generateAuditions: vi.fn(),
  checkPronunciation: vi.fn(),
}))

vi.mock('./model-actions', () => ({ refreshModelListsAction: vi.fn() }))
vi.mock('./painted-theme-actions', () => ({ proposePaintedThemeAction: vi.fn() }))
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

describe('the daily upload budget (decision 302)', () => {
  it('shows the stored budget and saves a new one', async () => {
    const user = userEvent.setup()
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.publish.dailyUploadBudget = 4
    render(
      <SettingsForm
        channelId="01J00000000000000000000001"
        channelSlug="first"
        channel={FIXTURE_CHANNEL_VIEW}
        initialSettings={settings}
        modelOptions={modelOptions()}
      />,
    )
    await user.click(screen.getByRole('tab', { name: 'Publishing' }))

    const budget = screen.getByLabelText('Uploads per quota day')
    expect((budget as HTMLSelectElement).value).toBe('4')

    await user.selectOptions(budget, '6')

    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        publish: expect.objectContaining({ dailyUploadBudget: 6 }),
      }),
    )
  })

  it('offers every budget from 1 to 25 and saves 25 (decision 566)', async () => {
    const user = userEvent.setup()
    render(
      <SettingsForm
        channelId="01J00000000000000000000001"
        channelSlug="first"
        channel={FIXTURE_CHANNEL_VIEW}
        initialSettings={structuredClone(DEFAULT_SETTINGS)}
        modelOptions={modelOptions()}
      />,
    )
    await user.click(screen.getByRole('tab', { name: 'Publishing' }))

    const budget = screen.getByLabelText('Uploads per quota day') as HTMLSelectElement
    expect(Array.from(budget.options, (option) => option.value)).toEqual(
      Array.from({ length: 25 }, (_, index) => String(index + 1)),
    )

    await user.selectOptions(budget, '25')

    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        publish: expect.objectContaining({ dailyUploadBudget: 25 }),
      }),
    )
  })

  it('defaults to six', () => {
    expect(DEFAULT_SETTINGS.publish.dailyUploadBudget).toBe(6)
  })
})
