import { buildModelOptions, mockListedModels } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, EMPTY_MODEL_PRICES, FIRST_CHANNEL_BIBLE } from '@boom-busters/schemas'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type ChannelView } from './channel-tab'
import { FIXTURE_CHANNEL_VIEW } from './channel-view-fixture'
import { SettingsForm } from './settings-form'
import { DEFAULT_SAMPLE, NEUTRAL_SAMPLE } from './voice-tab'

/**
 * Choosing a narrator, through the whole screen rather than the panel alone.
 *
 * It renders `SettingsForm` and not `VoiceTab` deliberately. The bug this file
 * exists for was not in the panel: `Use as narrator` (né `Add voice`) called a server action that
 * wrote the new voice and then `router.refresh()`, which re-renders the server
 * component — while the screen renders from `SettingsForm`'s `useState`, seeded
 * once at mount and deaf to the new prop. Every assertion below passes against
 * a panel tested in isolation with a stub `commit`, and the card still would
 * not have changed in a browser until the page was reloaded.
 *
 * So the thing under test is the state ownership, and the only way to test that
 * is to own the state.
 */

const CHANNEL = '01J00000000000000000000001'
const saveSettings = vi.fn()
const listAuditionVoices = vi.fn()
const cachedAuditions = vi.fn()
const generateAuditions = vi.fn()

vi.mock('./actions', () => ({
  saveSettings: (...args: unknown[]) => saveSettings(...args),
  disconnectYoutubeAction: vi.fn(),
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
  measureKeywordsAction: vi.fn(),
  analyseSearchSpaceAction: vi.fn(),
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
vi.mock('./channel-character-actions', () => ({
  saveChannelCharacterAction: vi.fn(),
  drawCharacterCandidatesAction: vi.fn(),
  chooseCharacterCandidateAction: vi.fn(),
  drawThreeQuarterAction: vi.fn(),
  removeChannelCharacterAction: vi.fn(),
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
  listAuditionVoices: () => listAuditionVoices(),
  cachedAuditions: (...args: unknown[]) => cachedAuditions(...args),
  generateAuditions: (...args: unknown[]) => generateAuditions(...args),
  checkPronunciation: vi.fn(),
}))

const refreshModelListsAction = vi.fn()
vi.mock('./painted-theme-actions', () => ({ proposePaintedThemeAction: vi.fn() }))
vi.mock('./model-actions', () => ({
  refreshModelListsAction: (...args: unknown[]) => refreshModelListsAction(...args),
}))
const routerRefresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: routerRefresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const FRESH = new Date().toISOString()

/** Every provider listed and freshly refreshed, so the Models tab never auto-refreshes. */
function modelOptions(prices = EMPTY_MODEL_PRICES) {
  return buildModelOptions({
    listed: (['anthropic', 'openai', 'google', 'fal'] as const).flatMap(mockListedModels),
    refresh: (['anthropic', 'openai', 'google', 'fal'] as const).map((provider) => ({
      provider,
      lastAttemptAt: FRESH,
      lastSuccessAt: FRESH,
      lastError: null,
    })),
    keys: { anthropic: true, openai: true, google: true, fal: true },
    prices,
    mock: false,
  })
}

const ACHIRD = 'v-achird'
const VINDEMIATRIX = 'v-vindemiatrix'

beforeEach(() => {
  vi.clearAllMocks()
  saveSettings.mockResolvedValue({ ok: true })
  refreshModelListsAction.mockResolvedValue({ ok: true, results: [] })
  cachedAuditions.mockResolvedValue({})
  listAuditionVoices.mockResolvedValue([
    {
      provider: 'elevenlabs',
      voices: [
        { id: ACHIRD, label: 'Achird', description: 'en-GB · warm' },
        { id: VINDEMIATRIX, label: 'Vindemiatrix', description: 'en-GB · dry' },
      ],
    },
  ])
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
})

/** The card for one voice, found by the name printed on it. */
function card(label: string): HTMLElement {
  const heading = screen.getByText(label)
  const listItem = heading.closest('li')
  if (!listItem) throw new Error(`No card for ${label}`)
  return listItem
}

async function openVoiceTab(channel: ChannelView = FIXTURE_CHANNEL_VIEW): Promise<void> {
  render(
    <SettingsForm
      channelId={CHANNEL}
      channelSlug="first"
      channel={channel}
      initialSettings={structuredClone(DEFAULT_SETTINGS)}
      modelOptions={modelOptions()}
    />,
  )
  await userEvent.click(screen.getByRole('tab', { name: 'Voice' }))
  await screen.findByText('Achird')
}

describe('choosing a narrator', () => {
  it('marks the voice on the card straight away, with no refresh', async () => {
    await openVoiceTab()

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /use as narrator/i }))

    expect(within(card('Achird')).getByText('Narrator')).toBeTruthy()
    expect(within(card('Achird')).queryByRole('button', { name: /use as narrator/i })).toBeNull()
    expect(saveSettings).toHaveBeenCalledWith(CHANNEL, {
      tts: { provider: 'elevenlabs', voiceId: ACHIRD },
    })
  })

  it('drops the previous narrator when a second voice is added', async () => {
    await openVoiceTab()

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /use as narrator/i }))
    await userEvent.click(
      within(card('Vindemiatrix')).getByRole('button', { name: /use as narrator/i }),
    )

    // One narrator. Adding the second is the whole of un-choosing the first —
    // there is no second press to undo anything.
    expect(within(card('Vindemiatrix')).getByText('Narrator')).toBeTruthy()
    expect(within(card('Achird')).getByRole('button', { name: /use as narrator/i })).toBeTruthy()
    expect(screen.getAllByText('Narrator')).toHaveLength(1)
  })

  it('puts the narrator back on the card if the write is refused', async () => {
    await openVoiceTab()
    saveSettings.mockResolvedValue({ ok: false, error: 'Database is away' })

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /use as narrator/i }))

    expect(within(card('Achird')).getByRole('button', { name: /use as narrator/i })).toBeTruthy()
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'error', description: 'Database is away' }),
    )
  })

  it('never asks the vendor for audio just because a voice was added', async () => {
    await openVoiceTab()

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /use as narrator/i }))

    // Add is free; Play is the only button on the card that spends.
    expect(generateAuditions).not.toHaveBeenCalled()
  })
})

describe('the audition sample', () => {
  const sample = () => screen.getByLabelText<HTMLTextAreaElement>('Sample paragraph').value

  it('is the first channel’s own audition line, kept as the fallback constant', () => {
    expect(FIRST_CHANNEL_BIBLE.auditionLine).toBe(DEFAULT_SAMPLE)
  })

  it('reads the line from the channel’s bible', async () => {
    await openVoiceTab({
      ...FIXTURE_CHANNEL_VIEW,
      bible: { ...FIXTURE_CHANNEL_VIEW.bible, auditionLine: 'A line for another channel.' },
    })
    expect(sample()).toBe('A line for another channel.')
  })

  it('shows the first channel’s line unchanged', async () => {
    await openVoiceTab({
      ...FIXTURE_CHANNEL_VIEW,
      bible: { ...FIXTURE_CHANNEL_VIEW.bible, auditionLine: FIRST_CHANNEL_BIBLE.auditionLine },
    })
    expect(sample()).toBe(DEFAULT_SAMPLE)
  })

  it('falls back to the neutral line when the bible leaves it blank', async () => {
    await openVoiceTab({
      ...FIXTURE_CHANNEL_VIEW,
      bible: { ...FIXTURE_CHANNEL_VIEW.bible, auditionLine: '   ' },
    })
    expect(sample()).toBe(NEUTRAL_SAMPLE)
    expect(NEUTRAL_SAMPLE).toBe(
      "This is a short sample, read so you can hear the voice before you choose it. Write the channel's own audition line in its bible.",
    )
  })
})

describe('delivery stability', () => {
  it('saves the chosen tier and shows it pressed, with no refresh', async () => {
    await openVoiceTab()

    await userEvent.click(screen.getByRole('button', { name: 'Robust' }))

    expect(saveSettings).toHaveBeenCalledWith(CHANNEL, { tts: { stability: 'robust' } })
    expect(screen.getByRole('button', { name: 'Robust' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('starts at Natural, the vendor default', async () => {
    await openVoiceTab()
    expect(screen.getByRole('button', { name: 'Natural' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the voice list', () => {
  it('splits the account’s voices by category, its own before the defaults', async () => {
    listAuditionVoices.mockResolvedValue([
      {
        provider: 'elevenlabs',
        voices: [
          { id: 'v-rachel', label: 'Rachel', category: 'premade' },
          { id: ACHIRD, label: 'Achird', description: 'en-GB · warm', category: 'cloned' },
          { id: 'v-library', label: 'Library Narrator', category: 'professional' },
          { id: 'v-adam', label: 'Adam', category: 'premade' },
        ],
      },
    ])
    await openVoiceTab()

    const lists = screen.getAllByRole('list', { name: /voice/i })
    expect(lists.map((list) => list.getAttribute('aria-labelledby'))).toEqual([
      'voices-elevenlabs-cloned',
      'voices-elevenlabs-professional',
      'voices-elevenlabs-premade',
    ])

    const defaults = screen.getByRole('list', { name: /default voices/i })
    expect(
      within(defaults)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('p')?.textContent),
    ).toEqual(['Adam', 'Rachel'])
    expect(
      within(screen.getByRole('list', { name: /instant voice clones/i })).getByText('Achird'),
    ).toBeTruthy()
  })

  it('still lets a grouped voice be chosen as the narrator', async () => {
    listAuditionVoices.mockResolvedValue([
      {
        provider: 'elevenlabs',
        voices: [{ id: ACHIRD, label: 'Achird', category: 'professional' }],
      },
    ])
    await openVoiceTab()

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /use as narrator/i }))

    expect(saveSettings).toHaveBeenCalledWith(CHANNEL, {
      tts: { provider: 'elevenlabs', voiceId: ACHIRD },
    })
  })
})

describe('hearing a voice', () => {
  it('synthesises on the first press and replays without paying again', async () => {
    generateAuditions.mockResolvedValue({
      ok: true,
      auditions: [{ provider: 'elevenlabs', voiceId: ACHIRD, label: 'Achird', audio: 'AAAA' }],
    })
    await openVoiceTab()

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /hear it/i }))
    expect(generateAuditions).toHaveBeenCalledTimes(1)

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /play again/i }))
    expect(generateAuditions).toHaveBeenCalledTimes(1)
  })

  it('does not change the narrator', async () => {
    generateAuditions.mockResolvedValue({
      ok: true,
      auditions: [{ provider: 'elevenlabs', voiceId: ACHIRD, label: 'Achird', audio: 'AAAA' }],
    })
    await openVoiceTab()

    await userEvent.click(within(card('Achird')).getByRole('button', { name: /hear it/i }))

    // The press that used to adopt a voice as a side effect of listening to it.
    expect(saveSettings).not.toHaveBeenCalled()
    expect(within(card('Achird')).getByRole('button', { name: /use as narrator/i })).toBeTruthy()
  })
})
