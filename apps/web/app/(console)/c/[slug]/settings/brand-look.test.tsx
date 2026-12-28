import { buildModelOptions } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, EMPTY_MODEL_PRICES } from '@boom-busters/schemas'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type * as React from 'react'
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

// The Models tab is the default tab, so it mounts first (decision 288): its
// refresh action and the router it refreshes need stubbing too.
vi.mock('./model-actions', () => ({ refreshModelListsAction: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const loadFontPreviews = vi.fn(async () => undefined)
vi.mock('./font-previews', () => ({
  loadFontPreviews: (...args: unknown[]) => loadFontPreviews(...(args as [])),
  previewFamily: (family: string) => `preview ${family}`,
}))

vi.mock('./painted-theme-actions', () => ({ proposePaintedThemeAction: vi.fn() }))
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

async function openBrandKitTab(
  props: Partial<
    Pick<React.ComponentProps<typeof SettingsForm>, 'initialSettings' | 'musicBeds'>
  > = {},
): Promise<void> {
  render(
    <SettingsForm
      channelId="01J00000000000000000000001"
      channelSlug="first"
      channel={FIXTURE_CHANNEL_VIEW}
      initialSettings={structuredClone(DEFAULT_SETTINGS)}
      modelOptions={modelOptions()}
      {...props}
    />,
  )
  await userEvent.click(screen.getByRole('tab', { name: 'Brand Kit' }))
}

describe('the Music card: the channel’s default bed', () => {
  const BEDS = [
    { id: 'b-new', title: 'Driving pulse', moodTags: ['driving'] },
    { id: 'b-piano', title: 'Ambient Piano Documentary', moodTags: ['calm', 'piano'] },
  ]

  it('starts on the newest track, lists the library, and saves a pick on its own', async () => {
    const user = userEvent.setup()
    await openBrandKitTab({ musicBeds: BEDS })

    const select = screen.getByLabelText('Default music bed') as HTMLSelectElement
    expect(select.value).toBe('')
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'The newest track in the library',
      'Driving pulse (driving)',
      'Ambient Piano Documentary (calm, piano)',
    ])

    await user.selectOptions(select, 'b-piano')
    expect(saveSettings).toHaveBeenCalledWith('01J00000000000000000000001', {
      music: { defaultBedId: 'b-piano' },
    })
    expect(select.value).toBe('b-piano')
  })

  it('saves null when the owner goes back to the newest track', async () => {
    const user = userEvent.setup()
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.music.defaultBedId = 'b-piano'
    await openBrandKitTab({ initialSettings: settings, musicBeds: BEDS })

    await user.selectOptions(screen.getByLabelText('Default music bed'), '')
    expect(saveSettings).toHaveBeenCalledWith('01J00000000000000000000001', {
      music: { defaultBedId: null },
    })
  })

  it('says so when the chosen bed has left the library', async () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.music.defaultBedId = 'b-deleted'
    await openBrandKitTab({ initialSettings: settings, musicBeds: BEDS })

    expect((screen.getByLabelText('Default music bed') as HTMLSelectElement).value).toBe('')
    expect(screen.getByText(/no longer in the music library/)).toBeInTheDocument()
  })

  it('points an empty library at the workspace music library', async () => {
    await openBrandKitTab({ musicBeds: [] })

    expect(screen.getByLabelText('Default music bed')).toBeDisabled()
    expect(screen.getByRole('link', { name: 'Open the music library' })).toHaveAttribute(
      'href',
      '/settings?tab=music',
    )
  })
})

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

  it('offers the numbered picture card on the Brand Kit tab and saves the choice (decision 572)', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    const card = screen.getByLabelText('Chapter card')
    expect((card as HTMLSelectElement).value).toBe('full')
    await user.selectOptions(card, 'picture')
    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          look: expect.objectContaining({ chapterCardVariant: 'picture' }),
        }),
      }),
    )
  })

  it('offers the numbered seal card, and shows it once it is the saved choice (decision 587)', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    const card = screen.getByLabelText<HTMLSelectElement>('Chapter card')
    await user.selectOptions(card, 'A large number in a banknote seal, with a bold title')
    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          look: expect.objectContaining({ chapterCardVariant: 'seal' }),
        }),
      }),
    )
    expect(card.value).toBe('seal')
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

describe('the Typography card (decisions 491, 493)', () => {
  const ROLES = ['Headings', 'Titles', 'Body', 'Numbers', 'Captions']

  it('shows each role’s font with a Change font button and a weight', async () => {
    await openBrandKitTab()
    for (const role of ROLES) {
      expect(screen.getByRole('button', { name: `Change ${role} font` })).toBeInTheDocument()
      expect(screen.getByLabelText(`${role} weight`)).toBeInTheDocument()
    }
    expect(screen.getByTestId('font-heading')).toHaveTextContent('Inter')
    expect(screen.getByTestId('font-numbers')).toHaveTextContent('JetBrains Mono')
    expect((screen.getByLabelText('Headings weight') as HTMLSelectElement).value).toBe('700')
  })

  it('opens on the whole Google Fonts library, a page at a time', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    await user.click(screen.getByRole('button', { name: 'Change Headings font' }))

    const dialog = screen.getByRole('dialog', { name: 'Choose the Headings font' })
    expect(within(dialog).getByText(/1,835 Google fonts/)).toBeInTheDocument()
    const options = () => within(dialog).getAllByRole('button', { name: /^Use / })
    expect(options()).toHaveLength(60)
    await user.click(within(dialog).getByRole('button', { name: 'Show more' }))
    expect(options()).toHaveLength(120)
    // Previews are asked for the fonts on show.
    expect(loadFontPreviews).toHaveBeenCalled()
  })

  it('searches in any case, and saves the pick at the nearest weight it has', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    await user.click(screen.getByRole('button', { name: 'Change Headings font' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose the Headings font' })
    await user.type(within(dialog).getByLabelText('Search Google Fonts'), 'LORA')
    await user.click(within(dialog).getByRole('button', { name: 'Use Lora' }))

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
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByTestId('font-heading')).toHaveTextContent('Lora')
    const weights = [...(screen.getByLabelText('Headings weight') as HTMLSelectElement).options]
    expect(weights.map((option) => option.value)).toEqual(['400', '500', '600', '700'])
  })

  it('puts names that start with the search first', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    await user.click(screen.getByRole('button', { name: 'Change Body font' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose the Body font' })
    await user.type(within(dialog).getByLabelText('Search Google Fonts'), 'mono')
    const first = within(dialog).getAllByRole('button', { name: /^Use / })[0]!
    expect(first.getAttribute('aria-label')).toMatch(/^Use Mono/)
  })

  it('says so when nothing matches, and saves nothing', async () => {
    const user = userEvent.setup()
    await openBrandKitTab()
    await user.click(screen.getByRole('button', { name: 'Change Body font' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose the Body font' })
    await user.type(within(dialog).getByLabelText('Search Google Fonts'), 'zzzzqq')
    expect(within(dialog).getByText(/No Google font matches/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveSettings).not.toHaveBeenCalled()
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

describe('the Graphic ground select', () => {
  it('is hidden on a channel that is not painted and has no paper', async () => {
    await openBrandKitTab()
    expect(screen.queryByLabelText('Graphic ground')).toBeNull()
  })

  it('stays offered when paper is on, so it can be turned off after the medium changes', async () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.brandKit.look.graphicGround = 'paper'
    await openBrandKitTab({ initialSettings: settings })
    const select = screen.getByLabelText('Graphic ground') as HTMLSelectElement
    expect(select.value).toBe('paper')
    await userEvent.selectOptions(select, 'flat')
    expect(saveSettings).toHaveBeenCalledWith(
      '01J00000000000000000000001',
      expect.objectContaining({
        brandKit: expect.objectContaining({
          look: expect.objectContaining({ graphicGround: 'flat' }),
        }),
      }),
    )
  })
})
