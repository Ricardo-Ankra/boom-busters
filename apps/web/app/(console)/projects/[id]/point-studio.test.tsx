import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PointStudioModel } from '@/lib/point-studio-model'
import type { ShortCardModel } from '@/lib/shorts-review'
import { PointStudio } from './point-studio'

/**
 * The point Short studio (design 6): every action a visible, labelled button;
 * Script as five phase blocks against its format's aim; Shots as a list
 * of rows with Swap, crop and motion; Re-plan with a note; Findings; Assemble
 * and render; and the earlier-script notice with its Rebuild button.
 */

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom.
vi.mock('../actions', () => ({
  approveGate: vi.fn(),
  stopProject: vi.fn(),
  restartStage: vi.fn(),
}))

const actions = vi.hoisted(() => ({
  savePointScript: vi.fn(),
  revoicePoint: vi.fn(),
  replanPoint: vi.fn(),
  redesignPointGraphic: vi.fn(),
  savePointShot: vi.fn(),
  fetchPointShotOptions: vi.fn(),
  generatePointStill: vi.fn(),
  assemblePoint: vi.fn(),
  rebuildPointFromScript: vi.fn(),
  rewritePointScript: vi.fn(),
  tightenPointScript: vi.fn(),
  createPointUpload: vi.fn(),
  finalisePointUpload: vi.fn(),
}))
vi.mock('./point-studio-actions', () => ({
  createPointUpload: (...args: unknown[]) => actions.createPointUpload(...args),
  finalisePointUpload: (...args: unknown[]) => actions.finalisePointUpload(...args),
  tightenPointScript: (...args: unknown[]) => actions.tightenPointScript(...args),
  savePointScript: (...args: unknown[]) => actions.savePointScript(...args),
  revoicePoint: (...args: unknown[]) => actions.revoicePoint(...args),
  replanPoint: (...args: unknown[]) => actions.replanPoint(...args),
  redesignPointGraphic: (...args: unknown[]) => actions.redesignPointGraphic(...args),
  savePointShot: (...args: unknown[]) => actions.savePointShot(...args),
  fetchPointShotOptions: (...args: unknown[]) => actions.fetchPointShotOptions(...args),
  generatePointStill: (...args: unknown[]) => actions.generatePointStill(...args),
  assemblePoint: (...args: unknown[]) => actions.assemblePoint(...args),
  rebuildPointFromScript: (...args: unknown[]) => actions.rebuildPointFromScript(...args),
  rewritePointScript: (...args: unknown[]) => actions.rewritePointScript(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const SHORT_ID = '01HQ00000000000000000000S1'

function slot(r2Key: string) {
  return {
    type: 'still' as const,
    startMs: 0,
    durationMs: 5000,
    transition: 'cut' as const,
    motion: { kind: 'static' as const },
    payload: { kind: 'image' as const, src: { r2Key } },
  }
}

function studioModel(overrides: Partial<PointStudioModel> = {}): PointStudioModel {
  const paragraph = (text: string, voiced = true) => ({
    text,
    chapterIndex: 0,
    chapterTitle: 'The audit',
    voiced,
  })
  return {
    format: null,
    phases: [
      { phase: 'hook', paragraphs: [paragraph('Nobody checked the one number that mattered.')] },
      { phase: 'stakes', paragraphs: [paragraph('Billions rested on a single signature.')] },
      { phase: 'delivery', paragraphs: [paragraph('The auditors asked, but nobody answered.')] },
      { phase: 'resolution', paragraphs: [paragraph('The cash was never there at all.')] },
      {
        phase: 'bridge',
        paragraphs: [paragraph('The full video walks through how it unravelled.')],
      },
    ],
    words: 112,
    estimatedRuntimeSec: 43,
    estimatedRuntimeMs: 43_200,
    shots: [
      {
        index: 0,
        startMs: 0,
        durationMs: 2100,
        thumbUrl: 'https://r2.example.com/shot-0.png',
        thumbKind: 'image',
        type: 'still',
        crop: 'centre',
        motion: 'kenburns-in',
        source: 'long form',
        narration: 'Nobody checked the one number that mattered.',
      },
      {
        index: 1,
        startMs: 2100,
        durationMs: 2400,
        thumbUrl: null,
        thumbKind: null,
        type: 'headline',
        crop: 'left',
        motion: 'static',
        source: 'new',
        narration: '',
      },
    ],
    library: [
      {
        kind: 'image',
        url: 'https://r2.example.com/lib-a.png',
        slot: slot('boom-busters/stills/a.png'),
        selected: false,
      },
      {
        kind: 'image',
        url: 'https://r2.example.com/lib-b.png',
        slot: slot('boom-busters/stills/b.png'),
        selected: false,
      },
    ],
    fetched: [
      {
        id: 'cand-1',
        kind: 'image',
        origin: 'still',
        url: 'https://r2.example.com/fetched-1.png',
        previewKind: 'image',
        slot: slot('boom-busters/fetched/1.png'),
        selected: false,
      },
    ],
    findings: [
      {
        rule: 'pace',
        message: 'Shot 2 runs 3.9 s; the rule book wants 3.5 s at most',
        shotIndex: 1,
      },
      { rule: 'words', message: 'The script is 98 words; the rule book wants 110 to 160' },
    ],
    stillEstimateUsd: 0.08,
    medium: 'photograph',
    scriptBehind: false,
    planBehind: false,
    planUnreadable: null,
    pending: null,
    failure: null,
    ...overrides,
  }
}

function card(studio: PointStudioModel | null = studioModel()): ShortCardModel {
  return {
    id: SHORT_ID,
    title: 'Why the auditors missed it',
    description: '',
    ending: 'cta',
    captions: true,
    relatedLinkChecked: false,
    kind: 'point',
    pointId: null,
    format: studio?.format ?? null,
    chapterTitle: null,
    fromParagraph: 0,
    toParagraph: 4,
    durationMs: 52_000,
    stale: false,
    estimatedCostUsd: 0.0117,
    render: null,
    teaser: null,
    point: {
      type: 'forensic-breakdown',
      bridgeChapterTitles: ['The audit'],
      findings: studio?.findings.length ?? 0,
      scriptBehind: studio?.scriptBehind ?? false,
      notes: [],
    },
    studio,
  }
}

function renderStudio(studio: PointStudioModel | null = studioModel(), live = true) {
  const onClose = vi.fn()
  render(<PointStudio short={card(studio)} live={live} onClose={onClose} />)
  return { onClose }
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true })
  actions.createPointUpload.mockResolvedValue({ ok: true, url: 'https://r2.example/put' })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 200 })),
  )
})

describe('PointStudio', () => {
  it('renders every labelled button the design names', () => {
    renderStudio()

    expect(screen.getByRole('button', { name: 'Close the studio' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-voice' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-plan shots' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Assemble and render' })).toBeInTheDocument()
    for (const n of [1, 2]) {
      expect(screen.getByRole('button', { name: `Swap shot ${n}` })).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: `Upload a picture for shot ${n}` }),
      ).toBeInTheDocument()
      for (const crop of ['Left', 'Centre', 'Right']) {
        expect(screen.getByRole('button', { name: `Shot ${n} crop ${crop}` })).toBeInTheDocument()
      }
      for (const motion of ['Still', 'Push in', 'Pull out', 'Punch']) {
        expect(
          screen.getByRole('button', { name: `Shot ${n} motion ${motion}` }),
        ).toBeInTheDocument()
      }
    }
  })

  it('shows the script as five labelled phase blocks with the words against the window', () => {
    renderStudio()

    for (const label of ['Hook', 'Stakes', 'Delivery', 'Resolution', 'Loop']) {
      expect(screen.getByRole('group', { name: `${label} phase` })).toBeInTheDocument()
    }
    expect(screen.getByText('112 words, about 43 s; aim for 45 s, 35 to 55 s')).toBeInTheDocument()
    // The phase windows are the rule book's (decision 500).
    const stakes = screen.getByRole('group', { name: 'Stakes phase' })
    expect(within(stakes).getByText('3.6 to 10 s')).toBeInTheDocument()
    const hook = screen.getByRole('group', { name: 'Hook phase' })
    expect(
      within(hook).getByDisplayValue('Nobody checked the one number that mattered.'),
    ).toBeInTheDocument()
  })

  it("shows a study's own part names, windows and aim", () => {
    renderStudio(
      studioModel({
        format: 'study',
        findings: [{ rule: 'phase-timing', message: 'Too slow', phase: 'stakes' }],
      }),
    )

    for (const label of ['Hook', 'Why they asked', 'The test', 'What happened', 'What it means']) {
      expect(screen.getByRole('group', { name: `${label} phase` })).toBeInTheDocument()
    }
    const asked = screen.getByRole('group', { name: 'Why they asked phase' })
    expect(within(asked).getByText('10 to 24 s')).toBeInTheDocument()
    expect(within(asked).getByText(/Why they asked words, from/)).toBeInTheDocument()
    expect(screen.getByText('112 words, about 43 s; aim for 55 s, 45 to 60 s')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Findings' })).getByText(
        'Too slow (Why they asked)',
      ),
    ).toBeInTheDocument()
  })

  it.each([
    ['study', 160, 55],
    ['story', 140, 50],
  ] as const)('offers a %s Short Tighten only over %i words, to %i s', (format, most, aim) => {
    const within_ = studioModel({ format, words: most })
    const { unmount } = render(<PointStudio short={card(within_)} live onClose={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Tighten/ })).not.toBeInTheDocument()
    unmount()

    renderStudio(studioModel({ format, words: most + 1 }))
    expect(screen.getByRole('button', { name: `Tighten to ${aim} s` })).toBeInTheDocument()
  })

  it('names a missing part by its label, not by its stored phase', () => {
    renderStudio(
      studioModel({
        format: 'study',
        phases: studioModel().phases.map((block) =>
          block.phase === 'delivery' ? { ...block, paragraphs: [] } : block,
        ),
      }),
    )

    expect(screen.getByText('This script has no "The test" paragraph.')).toBeInTheDocument()
  })

  it('names the format target when a long cut asks to render anyway', async () => {
    const user = userEvent.setup()
    renderStudio(
      studioModel({ format: 'study', estimatedRuntimeSec: 62, estimatedRuntimeMs: 62_000 }),
    )

    await user.click(screen.getByRole('button', { name: 'Assemble and render anyway' }))

    expect(
      screen.getByText(/over the 60 s a Short may run; Tighten is the way to 55 s/),
    ).toBeInTheDocument()
  })

  it('lists each shot with its time, type and source', () => {
    renderStudio()

    const first = screen.getByRole('group', { name: 'Shot 1' })
    expect(within(first).getByText(/0\.0 s for 2\.1 s · still · long form/)).toBeInTheDocument()
    const second = screen.getByRole('group', { name: 'Shot 2' })
    expect(within(second).getByText(/2\.1 s for 2\.4 s · headline · new/)).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: 'Shot 1 crop Centre' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(first).getByRole('button', { name: 'Shot 1 motion Push in' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('shows the words heard over each shot, and nothing for a shot with none', () => {
    renderStudio()

    const first = screen.getByRole('group', { name: 'Shot 1' })
    expect(within(first).getByLabelText('Shot 1 narration')).toHaveTextContent(
      '“Nobody checked the one number that mattered.”',
    )
    const second = screen.getByRole('group', { name: 'Shot 2' })
    expect(within(second).queryByLabelText('Shot 2 narration')).not.toBeInTheDocument()
  })

  it('lists the rule book findings with the shot they concern', () => {
    renderStudio()

    const findings = screen.getByRole('region', { name: 'Findings' })
    expect(within(findings).getByText(/Shot 2 runs 3\.9 s.*\(shot 2\)/)).toBeInTheDocument()
    expect(within(findings).getByText(/The script is 98 words/)).toBeInTheDocument()
  })

  it('crop and motion buttons keep the picture and send the new crop or motion', async () => {
    const user = userEvent.setup()
    renderStudio()

    await user.click(screen.getByRole('button', { name: 'Shot 1 crop Right' }))
    expect(actions.savePointShot).toHaveBeenLastCalledWith(
      SHORT_ID,
      0,
      null,
      'right',
      'kenburns-in',
    )

    await user.click(screen.getByRole('button', { name: 'Shot 2 motion Punch' }))
    expect(actions.savePointShot).toHaveBeenLastCalledWith(SHORT_ID, 1, null, 'left', 'punch')
  })

  it('frames the shot preview with its saved crop, as the render crops it', () => {
    renderStudio()

    const preview = screen.getByLabelText('Shot 1 preview, cropped centre')
    const picture = preview.querySelector('img')
    expect(picture).toHaveAttribute('src', 'https://r2.example.com/shot-0.png')
    expect(picture).toHaveStyle({ objectPosition: '50% 50%' })
    expect(screen.queryByText('Preview: not saved')).not.toBeInTheDocument()
  })

  it('previews a crop on hover or focus without saving it, and drops it on leave', async () => {
    const user = userEvent.setup()
    renderStudio()

    await user.hover(screen.getByRole('button', { name: 'Shot 1 crop Right' }))
    const right = screen.getByLabelText('Shot 1 preview, cropped right')
    expect(right.querySelector('img')).toHaveStyle({ objectPosition: '100% 50%' })
    expect(screen.getByText('Preview: not saved')).toBeInTheDocument()
    expect(actions.savePointShot).not.toHaveBeenCalled()

    await user.unhover(screen.getByRole('group', { name: 'Shot 1 crop' }))
    expect(screen.getByLabelText('Shot 1 preview, cropped centre')).toBeInTheDocument()
    expect(screen.queryByText('Preview: not saved')).not.toBeInTheDocument()

    screen.getByRole('button', { name: 'Shot 1 crop Left' }).focus()
    expect(
      (await screen.findByLabelText('Shot 1 preview, cropped left')).querySelector('img'),
    ).toHaveStyle({ objectPosition: '0% 50%' })
  })

  it('previews a clip shot as a video, framed by its crop', () => {
    const base = studioModel()
    renderStudio({
      ...base,
      shots: [
        {
          ...base.shots[0]!,
          thumbUrl: 'https://r2.example.com/shot-0.mp4',
          thumbKind: 'video',
          crop: 'left',
        },
        ...base.shots.slice(1),
      ],
    })

    const preview = screen.getByLabelText('Shot 1 preview, cropped left')
    expect(preview.querySelector('img')).toBeNull()
    const clip = preview.querySelector('video')
    expect(clip).toHaveAttribute('src', 'https://r2.example.com/shot-0.mp4')
    expect(clip).toHaveStyle({ objectPosition: '0% 50%' })
  })

  it('Swap opens the library and the fetched pool and swaps by ref or candidate', async () => {
    const user = userEvent.setup()
    renderStudio()

    await user.click(screen.getByRole('button', { name: 'Swap shot 1' }))
    await user.click(screen.getByRole('button', { name: 'Shot 1 library option 2 (image)' }))
    expect(actions.savePointShot).toHaveBeenLastCalledWith(
      SHORT_ID,
      0,
      { ref: 1 },
      'centre',
      'kenburns-in',
    )

    await user.click(
      screen.getByRole('button', { name: 'Shot 1 fetched option cand-1 (still image)' }),
    )
    expect(actions.savePointShot).toHaveBeenLastCalledWith(
      SHORT_ID,
      0,
      { candidateId: 'cand-1' },
      'centre',
      'kenburns-in',
    )
  })

  it('uploads a picture for one shot, straight to storage, and puts it in that shot (decision 560)', async () => {
    renderStudio()

    const file = new File([new Uint8Array([1, 2, 3, 4])], 'ledger.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Shot 2 picture file'), file)

    await waitFor(() =>
      expect(actions.finalisePointUpload).toHaveBeenCalledWith(
        SHORT_ID,
        1,
        expect.objectContaining({ fileType: 'image/png', fileName: 'ledger.png' }),
      ),
    )
    const [, shotIndex, sent] = actions.createPointUpload.mock.calls[0]!
    expect(shotIndex).toBe(1)
    expect(sent).toMatchObject({ fileType: 'image/png', fileSize: 4 })
    expect(sent.contentHash).toMatch(/^[0-9a-f]{64}$/)
    expect(fetch).toHaveBeenCalledWith(
      'https://r2.example/put',
      expect.objectContaining({ method: 'PUT', body: file }),
    )
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ title: 'Uploaded. Shot 2 shows it now' }),
    )
  })

  it('stops before storage when the upload is refused, and says why', async () => {
    actions.createPointUpload.mockResolvedValue({
      ok: false,
      error: 'Uploads need R2 configured: there is nowhere to store the file.',
    })
    renderStudio()

    const file = new File([new Uint8Array([1])], 'ledger.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Shot 1 picture file'), file)

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'Uploads need R2 configured: there is nowhere to store the file.',
        }),
      ),
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(actions.finalisePointUpload).not.toHaveBeenCalled()
  })

  it('offers no stock search on a painted project, only the still', async () => {
    const user = userEvent.setup()
    renderStudio(studioModel({ medium: 'painting' }))
    await user.click(screen.getByRole('button', { name: 'Swap shot 2' }))

    expect(screen.queryByLabelText('Shot 2 stock search')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Fetch stock options/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Shot 2 still prompt')).toBeInTheDocument()
  })

  it('searches stock and generates a still for the open shot, the still behind a confirm', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.click(screen.getByRole('button', { name: 'Swap shot 2' }))

    await user.type(screen.getByLabelText('Shot 2 stock search'), 'ledger pages')
    await user.click(screen.getByRole('button', { name: 'Fetch stock options (free)' }))
    expect(actions.fetchPointShotOptions).toHaveBeenCalledWith(SHORT_ID, 1, 'ledger pages')

    await user.type(screen.getByLabelText('Shot 2 still prompt'), 'A cracked ledger')
    await user.click(screen.getByRole('button', { name: 'Generate a still · est. $0.08' }))
    expect(actions.generatePointStill).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Generate it' }))
    expect(actions.generatePointStill).toHaveBeenCalledWith(SHORT_ID, 1, 'A cracked ledger')
  })

  it('offers Redesign on a graphic shot alone, and sends the shot and its note (decision 546)', async () => {
    const user = userEvent.setup()
    const base = studioModel()
    renderStudio(
      studioModel({
        shots: [base.shots[0]!, { ...base.shots[1]!, type: 'graphic', source: 'long form' }],
      }),
    )
    expect(screen.queryByRole('button', { name: "Redesign shot 1's graphic" })).toBeNull()

    await user.click(screen.getByRole('button', { name: "Redesign shot 2's graphic" }))
    await user.type(
      screen.getByLabelText('Shot 2: what should change? (optional)'),
      'Show 21,000 whole',
    )
    await user.click(screen.getByRole('button', { name: 'Redesign it' }))
    expect(actions.redesignPointGraphic).toHaveBeenCalledWith(SHORT_ID, 1, 'Show 21,000 whole')
    // The form closes once the request is in.
    expect(screen.queryByLabelText('Shot 2: what should change? (optional)')).toBeNull()
  })

  it('offers Redesign on a still standing in for a graphic, and says why it is a still (decision 581)', async () => {
    const user = userEvent.setup()
    const base = studioModel()
    renderStudio(
      studioModel({
        shots: [
          base.shots[0]!,
          { ...base.shots[1]!, type: 'still', source: 'new', fellBack: 'the figure is not cited' },
        ],
      }),
    )
    expect(
      screen.getByText('A still, because its graphic could not be made: the figure is not cited'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: "Redesign shot 1's graphic" })).toBeNull()

    await user.click(screen.getByRole('button', { name: "Redesign shot 2's graphic" }))
    expect(screen.getByText(/If no design comes back, the still stays\./)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Redesign it' }))
    expect(actions.redesignPointGraphic).toHaveBeenCalledWith(SHORT_ID, 1, '')
  })

  it('offers no Redesign on a graphic still to be made, and says why', () => {
    const base = studioModel()
    renderStudio(
      studioModel({
        shots: [
          base.shots[0]!,
          { ...base.shots[1]!, type: 'graphic', source: 'new', pendingGraphic: true },
        ],
      }),
    )
    expect(screen.queryByRole('button', { name: "Redesign shot 2's graphic" })).toBeNull()
    expect(
      screen.getByText('Redesign is available once this graphic has been made.'),
    ).toBeInTheDocument()
  })

  it('shows the prompt and who a new still depicts while it waits', () => {
    const base = studioModel()
    renderStudio(
      studioModel({
        shots: [
          {
            ...base.shots[0]!,
            type: 'pending',
            thumbUrl: null,
            thumbKind: null,
            source: 'new',
            prompt: 'Vertical 9:16 close-up of a vault',
            depicts: ['Ricardo', 'Priya'],
            set: 'The vault',
          },
          { ...base.shots[1]!, type: 'pending', source: 'new', prompt: 'An empty desk' },
        ],
      }),
    )
    expect(screen.getByText(/Still prompt: Vertical 9:16 close-up of a vault/)).toBeInTheDocument()
    expect(screen.getByText(/Shows: Ricardo, Priya · set: The vault/)).toBeInTheDocument()
    expect(screen.getByText(/Shows: nobody/)).toBeInTheDocument()
  })

  it('marks the redesign as mock in mock mode, and says it is running while it runs', async () => {
    const user = userEvent.setup()
    const base = studioModel()
    const graphicShots = [base.shots[0]!, { ...base.shots[1]!, type: 'graphic' }]
    const { unmount } = render(
      <PointStudio
        short={card(studioModel({ shots: graphicShots }))}
        live={false}
        onClose={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: "Redesign shot 2's graphic" }))
    expect(screen.getByRole('button', { name: 'Redesign it (mock)' })).toBeInTheDocument()
    unmount()

    renderStudio(studioModel({ shots: graphicShots, pending: 'graphic' }))
    expect(screen.getByRole('status')).toHaveTextContent('Redesigning the graphic')
    expect(screen.getByRole('button', { name: "Redesign shot 2's graphic" })).toBeDisabled()
  })

  it('Re-voice and Re-plan shots each ask first, and Re-plan carries the note', async () => {
    const user = userEvent.setup()
    renderStudio()

    await user.click(screen.getByRole('button', { name: 'Re-voice' }))
    expect(actions.revoicePoint).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Synthesise the paragraphs' }))
    expect(actions.revoicePoint).toHaveBeenCalledWith(SHORT_ID)

    await user.type(screen.getByLabelText('Note for the plan (optional)'), 'more footage')
    await user.click(screen.getByRole('button', { name: 'Re-plan shots' }))
    await user.click(screen.getByRole('button', { name: 'Plan the shots again' }))
    expect(actions.replanPoint).toHaveBeenCalledWith(SHORT_ID, 'more footage')
  })

  it('Assemble and render asks first, then assembles', async () => {
    const user = userEvent.setup()
    renderStudio()

    await user.click(screen.getByRole('button', { name: 'Assemble and render' }))
    expect(actions.assemblePoint).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cut it and start the render' }))
    expect(actions.assemblePoint).toHaveBeenCalledWith(SHORT_ID, {})
  })

  it('a voice over 55 s assembles only as "anyway", and says so first (decision 500)', async () => {
    const user = userEvent.setup()
    renderStudio(studioModel({ words: 150, estimatedRuntimeSec: 62, estimatedRuntimeMs: 61_800 }))

    expect(screen.queryByRole('button', { name: 'Assemble and render' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Assemble and render anyway' }))
    expect(
      screen.getByText(/The voice runs 61.8 s, over the 55 s a Short may run/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cut it and start the render' }))
    expect(actions.assemblePoint).toHaveBeenCalledWith(SHORT_ID, { overLength: true })
  })

  it('reads the gate to the millisecond: 55.3 s, shown as about 55 s, is over', () => {
    renderStudio(studioModel({ words: 120, estimatedRuntimeSec: 55, estimatedRuntimeMs: 55_300 }))
    expect(screen.getByRole('button', { name: 'Assemble and render anyway' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tighten to 45 s' })).toBeInTheDocument()
  })

  it('an edit offers Save the script, sends every paragraph in phase order, and holds the spends', async () => {
    const user = userEvent.setup()
    renderStudio()
    expect(screen.queryByRole('button', { name: 'Save the script' })).not.toBeInTheDocument()

    const stakes = within(screen.getByRole('group', { name: 'Stakes phase' })).getByRole('textbox')
    await user.clear(stakes)
    await user.type(stakes, 'Billions rested on one signature nobody read.')

    expect(screen.getByRole('button', { name: 'Re-voice' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Re-plan shots' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Assemble and render' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save the script' }))

    expect(actions.savePointScript).toHaveBeenCalledWith(SHORT_ID, [
      { phase: 'hook', text: 'Nobody checked the one number that mattered.', chapterIndex: 0 },
      { phase: 'stakes', text: 'Billions rested on one signature nobody read.', chapterIndex: 0 },
      { phase: 'delivery', text: 'The auditors asked, but nobody answered.', chapterIndex: 0 },
      { phase: 'resolution', text: 'The cash was never there at all.', chapterIndex: 0 },
      {
        phase: 'bridge',
        text: 'The full video walks through how it unravelled.',
        chapterIndex: 0,
      },
    ])
  })

  it('says so in words when the Short was written from an earlier script, and rebuilds on confirm', async () => {
    const user = userEvent.setup()
    renderStudio(studioModel({ scriptBehind: true }))

    expect(screen.getByText('This Short was written from an earlier script.')).toBeInTheDocument()
    // What will happen is said before the owner confirms.
    expect(screen.getByText(/leaves the Shorts screen while it rebuilds/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Rebuild from the new script' }))
    expect(actions.rebuildPointFromScript).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Rebuild it' }))
    expect(actions.rebuildPointFromScript).toHaveBeenCalledWith(SHORT_ID)
  })

  it('offers no rebuild when the Short is current', () => {
    renderStudio()

    expect(
      screen.queryByText('This Short was written from an earlier script.'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Rebuild from the new script' }),
    ).not.toBeInTheDocument()
  })

  it('shows work in flight, holds the buttons, and refreshes until it lands', () => {
    vi.useFakeTimers()
    try {
      renderStudio(studioModel({ pending: 'plan' }))

      expect(screen.getByRole('status')).toHaveTextContent('Re-planning the shots')
      expect(screen.getByRole('button', { name: 'Re-voice' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Assemble and render' })).toBeDisabled()
      vi.advanceTimersByTime(2600)
      expect(refresh).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says why the last request stopped, and warns when the plan is behind the voice', () => {
    renderStudio(studioModel({ failure: 'the model refused that picture', planBehind: true }))

    expect(
      screen.getByText(/The last request stopped: the model refused that picture/),
    ).toBeInTheDocument()
    expect(screen.getByText(/planned for an earlier voice/)).toBeInTheDocument()
  })

  it('says when the stored plan cannot be read, naming the bad field (decision 559)', () => {
    renderStudio(studioModel({ shots: [], planUnreadable: 'shots.1.graphicBrief.intent: Too big' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      /has a shot plan, but the app cannot read it.*shots\.1\.graphicBrief\.intent: Too big/,
    )
  })

  it('says nothing about the plan when it reads', () => {
    renderStudio(studioModel())

    expect(screen.queryByText(/cannot read it/)).not.toBeInTheDocument()
  })

  it('marks mock mode on every spending button', () => {
    renderStudio(studioModel(), false)

    expect(screen.getByRole('button', { name: 'Re-voice (mock)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Re-plan shots (mock)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Assemble and render (mock)' })).toBeInTheDocument()
  })

  it('closes', async () => {
    const user = userEvent.setup()
    const { onClose } = renderStudio()

    await user.click(screen.getByRole('button', { name: 'Close the studio' }))

    expect(onClose).toHaveBeenCalled()
  })
})

describe('Rewrite with AI (decision 478)', () => {
  const stored = () =>
    studioModel().phases.flatMap((block) =>
      block.paragraphs.map(({ text, chapterIndex }) => ({
        phase: block.phase,
        text,
        chapterIndex,
      })),
    )

  it('rewrites the chosen section on the note, shows the proposal, and saves it on accept', async () => {
    const user = userEvent.setup()
    const proposal = stored().map((paragraph) =>
      paragraph.phase === 'stakes'
        ? { ...paragraph, text: 'Four billion euros rested on one signature.' }
        : paragraph,
    )
    actions.rewritePointScript.mockResolvedValue({ ok: true, paragraphs: proposal })
    renderStudio()

    const box = screen.getByRole('region', { name: 'Rewrite with AI' })
    await user.type(within(box).getByLabelText('Your note (optional)'), 'lead with the number')
    await user.click(within(box).getByRole('button', { name: 'Stakes' }))
    await user.click(within(box).getByRole('button', { name: 'Rewrite with AI' }))

    expect(actions.rewritePointScript).toHaveBeenCalledWith(SHORT_ID, 'lead with the number', 1)
    expect(within(box).getByText('1 of 5 paragraphs changed. Not saved yet.')).toBeInTheDocument()
    expect(within(box).getByText('Four billion euros rested on one signature.')).toBeInTheDocument()
    expect(actions.savePointScript).not.toHaveBeenCalled()

    await user.click(within(box).getByRole('button', { name: 'Use this rewrite' }))
    expect(actions.savePointScript).toHaveBeenCalledWith(SHORT_ID, proposal)
  })

  it('asks for the whole script by default, and Discard drops the proposal unsaved', async () => {
    const user = userEvent.setup()
    actions.rewritePointScript.mockResolvedValue({ ok: true, paragraphs: stored() })
    renderStudio(studioModel(), false)

    const box = screen.getByRole('region', { name: 'Rewrite with AI' })
    await user.click(within(box).getByRole('button', { name: 'Rewrite with AI (mock)' }))
    expect(actions.rewritePointScript).toHaveBeenCalledWith(SHORT_ID, '', null)

    await user.click(within(box).getByRole('button', { name: 'Discard' }))
    expect(within(box).queryByRole('button', { name: 'Use this rewrite' })).toBeNull()
    expect(actions.savePointScript).not.toHaveBeenCalled()
  })

  it('is held while the editor has unsaved edits', async () => {
    const user = userEvent.setup()
    renderStudio()

    const [hook] = screen.getAllByRole('textbox')
    await user.type(hook!, ' Really.')

    const box = screen.getByRole('region', { name: 'Rewrite with AI' })
    expect(within(box).getByRole('button', { name: 'Rewrite with AI' })).toBeDisabled()
    expect(within(box).getByText(/Save or undo your edits first/)).toBeInTheDocument()
  })
})

describe('Tighten to 45 s (decision 500)', () => {
  it('is not offered while the script is inside the rule book', () => {
    renderStudio()
    expect(screen.queryByRole('button', { name: /Tighten to 45 s/ })).toBeNull()
  })

  it('is offered for a long script, says why, and shows its proposal unsaved', async () => {
    const user = userEvent.setup()
    const proposal = studioModel().phases.flatMap((block) =>
      block.paragraphs.map(({ text, chapterIndex }) => ({
        phase: block.phase,
        text,
        chapterIndex,
      })),
    )
    actions.tightenPointScript.mockResolvedValue({ ok: true, paragraphs: proposal })
    renderStudio(studioModel({ words: 160, estimatedRuntimeSec: 64, estimatedRuntimeMs: 64_000 }))

    const box = screen.getByRole('region', { name: 'Rewrite with AI' })
    expect(
      within(box).getByText(
        'The saved script is 160 words, about 64 s. Shorts aim for 95 to 125 words, about 45 s.',
      ),
    ).toBeInTheDocument()
    await user.click(within(box).getByRole('button', { name: 'Tighten to 45 s' }))
    expect(actions.tightenPointScript).toHaveBeenCalledWith(SHORT_ID)
    expect(within(box).getByRole('button', { name: 'Use this rewrite' })).toBeInTheDocument()
    expect(actions.savePointScript).not.toHaveBeenCalled()
  })

  it('is offered on runtime alone, and held while edits are unsaved', async () => {
    const user = userEvent.setup()
    renderStudio(
      studioModel({ words: 120, estimatedRuntimeSec: 58, estimatedRuntimeMs: 58_000 }),
      false,
    )

    expect(screen.getByRole('button', { name: 'Tighten to 45 s (mock)' })).toBeEnabled()
    const [hook] = screen.getAllByRole('textbox')
    await user.type(hook!, ' Really.')
    expect(screen.getByRole('button', { name: 'Tighten to 45 s (mock)' })).toBeDisabled()
  })
})
