import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '@boom-busters/schemas'
import type { ShortCardModel, TeaserShotOption } from '@/lib/shorts-review'
import { ShortsScreen } from './shorts-screen'

/**
 * The Shorts screen's cards (build spec section 11.3): segment source line,
 * editable title + description behind an explicit Save, the ending toggle
 * with its stale-render consequence, the two-step render button, the
 * related-link chip — all visible labelled buttons, nothing hidden.
 */

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth — which cannot load under jsdom. Same mock the preview test uses.
const restartStage = vi.fn()
vi.mock('../actions', () => ({
  approveGate: vi.fn(),
  stopProject: vi.fn(),
  restartStage: (...args: unknown[]) => restartStage(...args),
}))

const updateShortDetails = vi.fn()
const setShortEnding = vi.fn()
const setShortCaptions = vi.fn()
const setShortRelatedLink = vi.fn()
const requestShortRender = vi.fn()
const saveTeaserScript = vi.fn()
const saveTeaserShot = vi.fn()
const rebuildTeaser = vi.fn()
const assembleTeaser = vi.fn()
const fetchTeaserShotOptions = vi.fn()
const generateTeaserStill = vi.fn()
const pickFetchedTeaserShot = vi.fn()
const rewriteTeaserScript = vi.fn()
const createTeaserUpload = vi.fn()
const finaliseTeaserUpload = vi.fn()
vi.mock('./shorts-actions', () => ({
  createTeaserUpload: (...args: unknown[]) => createTeaserUpload(...args),
  finaliseTeaserUpload: (...args: unknown[]) => finaliseTeaserUpload(...args),
  updateShortDetails: (...args: unknown[]) => updateShortDetails(...args),
  setShortEnding: (...args: unknown[]) => setShortEnding(...args),
  setShortCaptions: (...args: unknown[]) => setShortCaptions(...args),
  setShortRelatedLink: (...args: unknown[]) => setShortRelatedLink(...args),
  requestShortRender: (...args: unknown[]) => requestShortRender(...args),
  saveTeaserScript: (...args: unknown[]) => saveTeaserScript(...args),
  saveTeaserShot: (...args: unknown[]) => saveTeaserShot(...args),
  rebuildTeaser: (...args: unknown[]) => rebuildTeaser(...args),
  assembleTeaser: (...args: unknown[]) => assembleTeaser(...args),
  fetchTeaserShotOptions: (...args: unknown[]) => fetchTeaserShotOptions(...args),
  generateTeaserStill: (...args: unknown[]) => generateTeaserStill(...args),
  pickFetchedTeaserShot: (...args: unknown[]) => pickFetchedTeaserShot(...args),
  rewriteTeaserScript: (...args: unknown[]) => rewriteTeaserScript(...args),
}))

// The point Short studio's actions load next-auth too; the screen test only
// needs the studio to open, so they are inert here.
const planShortsAgain = vi.fn()
vi.mock('./talking-points-actions', () => ({
  planShortsAgain: (...args: unknown[]) => planShortsAgain(...args),
}))

vi.mock('./point-studio-actions', () => ({
  savePointScript: vi.fn(),
  revoicePoint: vi.fn(),
  replanPoint: vi.fn(),
  savePointShot: vi.fn(),
  fetchPointShotOptions: vi.fn(),
  generatePointStill: vi.fn(),
  assemblePoint: vi.fn(),
  rebuildPointFromScript: vi.fn(),
}))

// The Continue-to-Publish handover lives in publish-actions, whose real
// module is server-only (storage, Inngest). Mocked like the others.
const advanceToPublish = vi.fn()
vi.mock('./publish-actions', () => ({
  advanceToPublish: (...args: unknown[]) => advanceToPublish(...args),
}))

const refresh = vi.fn()
const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, replace }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

// The notice's Dismiss is a server action whose module loads next-auth,
// which cannot load under jsdom.
vi.mock('@/app/(console)/notice-actions', () => ({ dismissNoticeAction: vi.fn() }))

function pointNotice(
  subject: 'short' | 'points',
  subjectId: string | null,
  message: string,
  id = '01HQ00000000000000000000N2',
): Notice {
  return {
    id,
    projectId: PROJECT,
    subject,
    subjectId,
    kind: 'skipped',
    message,
    createdAt: new Date('2026-10-09T10:00:00Z'),
  }
}

function teaserNotice(message: string): Notice {
  return {
    id: '01HQ00000000000000000000N1',
    projectId: PROJECT,
    subject: 'teaser',
    subjectId: null,
    kind: 'skipped',
    message,
    createdAt: new Date('2026-10-09T10:00:00Z'),
  }
}

/** The render-progress poll stays unavailable — cards answer from props. */
function pollFetch() {
  return Promise.resolve({ ok: false, json: () => Promise.resolve({}) } as unknown as Response)
}

beforeEach(() => {
  vi.clearAllMocks()
  updateShortDetails.mockResolvedValue({ ok: true })
  setShortEnding.mockResolvedValue({ ok: true })
  setShortCaptions.mockResolvedValue({ ok: true })
  setShortRelatedLink.mockResolvedValue({ ok: true })
  requestShortRender.mockResolvedValue({ ok: true })
  saveTeaserScript.mockResolvedValue({ ok: true })
  saveTeaserShot.mockResolvedValue({ ok: true })
  rebuildTeaser.mockResolvedValue({ ok: true })
  assembleTeaser.mockResolvedValue({ ok: true })
  fetchTeaserShotOptions.mockResolvedValue({ ok: true })
  generateTeaserStill.mockResolvedValue({ ok: true })
  pickFetchedTeaserShot.mockResolvedValue({ ok: true })
  createTeaserUpload.mockResolvedValue({ ok: true, url: 'https://r2.example/put' })
  finaliseTeaserUpload.mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', vi.fn(pollFetch))
})

const PROJECT = '01J0000000000000000000000A'

function card(overrides: Partial<ShortCardModel> = {}): ShortCardModel {
  return {
    id: '01HQ00000000000000000000S1',
    title: 'EY refused to sign the accounts.',
    description: '',
    ending: 'cta',
    captions: true,
    relatedLinkChecked: false,
    kind: 'excerpt',
    pointId: null,
    format: null,
    chapterTitle: 'The audit',
    fromParagraph: 1,
    toParagraph: 2,
    durationMs: 42_000,
    stale: false,
    estimatedCostUsd: 0.0117,
    render: null,
    teaser: null,
    point: null,
    studio: null,
    ...overrides,
  }
}

/** A minimal, schema-valid master slot for the picker fixtures. */
function poolSlot(r2Key: string): TeaserShotOption['slot'] {
  return {
    type: 'stock',
    startMs: 0,
    durationMs: 5000,
    transition: 'cut',
    motion: { kind: 'static' },
    payload: { kind: 'image', src: { r2Key } },
  }
}

/** A teaser card with a stored script, voice state and shot pool (230). */
function teaserCard(overrides: Partial<ShortCardModel> = {}): ShortCardModel {
  return card({
    kind: 'teaser',
    durationMs: 32_000,
    teaser: {
      hasScript: true,
      stillEstimateUsd: 0.08,
      medium: 'photograph',
      beats: [
        {
          text: 'One number was missing, and it was billions.',
          chapterIndex: 0,
          chapterTitle: 'The audit',
          audioUrl: 'https://r2.example.com/beat-0.wav',
          durationMs: 4200,
          voiced: true,
          auto: { kind: 'image', url: 'https://r2.example.com/auto-0.png' },
          autoSelected: true,
          pool: [
            {
              kind: 'image',
              url: 'https://r2.example.com/shot-a.png',
              slot: poolSlot('boom-busters/stills/a.png'),
              selected: false,
            },
            {
              kind: 'chart',
              url: null,
              slot: poolSlot('boom-busters/stills/b.png'),
              selected: false,
            },
          ],
          fetchState: null,
          fetched: [],
        },
        {
          text: 'The auditors finally refused to sign anything at all.',
          chapterIndex: 0,
          chapterTitle: 'The audit',
          audioUrl: null,
          durationMs: 5100,
          voiced: true,
          auto: null,
          autoSelected: true,
          pool: [],
          fetchState: null,
          fetched: [],
        },
      ],
    },
    ...overrides,
  })
}

function renderScreen(shorts: ShortCardModel[], live = false) {
  return render(<ShortsScreen projectId={PROJECT} shorts={shorts} live={live} />)
}

describe('ShortsScreen', () => {
  it('shows the segment source line with chapter, paragraphs and runtime', () => {
    renderScreen([card()])
    expect(screen.getByText('The audit · ¶2–3 · 0:42')).toBeInTheDocument()
  })

  /**
   * Decision 300: an excerpt whose narration the master no longer has says
   * so and offers no render; the stage's own re-run cuts fresh ones.
   */
  it('says when an excerpt was cut from an earlier script, and offers no render', () => {
    renderScreen([card({ stale: true, durationMs: null, estimatedCostUsd: 0 })])
    expect(
      screen.getByText(/cut from an earlier script.*Run the Shorts stage again/),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Render/ })).not.toBeInTheDocument()
  })

  it('labels a teaser and says where its narration comes from', () => {
    renderScreen([card({ kind: 'teaser', durationMs: 32_000 })])
    expect(screen.getByText('Teaser')).toBeInTheDocument()
    expect(
      screen.getByText('Teaser · its own narration, cut over the board · 0:32'),
    ).toBeInTheDocument()
  })

  /** A point Short's card and its studio (design 6); teaser cards keep theirs. */
  describe('point cards', () => {
    const studio: NonNullable<ShortCardModel['studio']> = {
      format: null,
      phases: (['hook', 'stakes', 'delivery', 'resolution', 'bridge'] as const).map((phase) => ({
        phase,
        paragraphs: [
          {
            text: `The ${phase} words are here.`,
            chapterIndex: 0,
            chapterTitle: null,
            voiced: true,
          },
        ],
      })),
      words: 120,
      estimatedRuntimeSec: 50,
      estimatedRuntimeMs: 50_000,
      shots: [],
      library: [],
      fetched: [],
      findings: [],
      stillEstimateUsd: 0.08,
      medium: 'photograph',
      scriptBehind: false,
      planBehind: false,
      planUnreadable: null,
      pending: null,
      failure: null,
    }
    const pointCard = (overrides: Partial<NonNullable<ShortCardModel['point']>> = {}) =>
      card({
        kind: 'point',
        durationMs: 52_000,
        point: {
          type: 'forensic-breakdown',
          bridgeChapterTitles: ['The audit', 'The collapse'],
          findings: 2,
          scriptBehind: false,
          notes: [],
          ...overrides,
        },
        studio,
      })

    it('shows the type, the bridge chapters and the findings count', () => {
      renderScreen([pointCard()])

      expect(screen.getByText('Forensic breakdown')).toBeInTheDocument()
      expect(screen.getByText('Full video covers: The audit, The collapse')).toBeInTheDocument()
      expect(screen.getByText('2 rule book findings')).toBeInTheDocument()
      expect(
        screen.getByText('Point Short · its own narration, cut from the long form · 0:52'),
      ).toBeInTheDocument()
    })

    it('calls a study Short a study, and says nothing of a loop on either format', () => {
      const { unmount } = renderScreen([{ ...pointCard(), format: 'study' }])
      expect(screen.getByText('Study')).toBeInTheDocument()
      expect(screen.queryByText('Forensic breakdown')).not.toBeInTheDocument()
      expect(screen.getByText('Ends on its last line, with no end card')).toBeInTheDocument()
      unmount()

      renderScreen([{ ...pointCard(), format: 'story' }])
      expect(screen.getByText('Forensic breakdown')).toBeInTheDocument()
      expect(screen.getByText('Ends on its last line, with no end card')).toBeInTheDocument()
    })

    it("shows the card's notes", () => {
      renderScreen([
        pointCard({
          notes: [
            'A first-time listener may not follow: who the two men are',
            '"The test" stopped mid-sound twice, so its ending was faded. Change its words and voice it again for a new take.',
          ],
        }),
      ])

      expect(
        screen.getByText('A first-time listener may not follow: who the two men are'),
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          '"The test" stopped mid-sound twice, so its ending was faded. Change its words and voice it again for a new take.',
        ),
      ).toBeInTheDocument()
    })

    it('says when the Short was written from an earlier script', () => {
      renderScreen([pointCard({ scriptBehind: true, findings: 0 })])

      expect(screen.getByText('No rule book findings')).toBeInTheDocument()
      expect(screen.getByText(/Written from an earlier script/)).toBeInTheDocument()
    })

    it('has no ending toggle, and says it ends on the bridge', () => {
      renderScreen([pointCard()])

      expect(screen.queryByRole('button', { name: 'Loop' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'CTA' })).not.toBeInTheDocument()
      expect(screen.getByText('Ends on a loop back to the hook')).toBeInTheDocument()
    })

    describe('notices', () => {
      const POINT = '01HQ00000000000000000000P1'
      const short1 = () => '01HQ00000000000000000000S1'

      it('shows a point’s notices on its own card, by Short id or point id', () => {
        render(
          <ShortsScreen
            projectId={PROJECT}
            shorts={[pointCard()].map((short) => ({ ...short, pointId: POINT }))}
            live={false}
            pointNotices={[
              pointNotice('short', short1(), 'A new picture could not be had.'),
              pointNotice(
                'short',
                POINT,
                'An earlier attempt was skipped.',
                '01HQ00000000000000000000N3',
              ),
            ]}
          />,
        )

        expect(screen.getByText('A new picture could not be had.')).toBeInTheDocument()
        expect(screen.getByText('An earlier attempt was skipped.')).toBeInTheDocument()
        expect(screen.queryByLabelText('Point without a Short')).not.toBeInTheDocument()
      })

      it('lists a skipped point with its title and reason, though it has no card', () => {
        render(
          <ShortsScreen
            projectId={PROJECT}
            shorts={[]}
            live={false}
            pointNotices={[
              pointNotice(
                'short',
                '01HQ00000000000000000000P2',
                'The Short was skipped: no script.',
              ),
            ]}
            pointTitles={{ '01HQ00000000000000000000P2': 'Why the audit failed' }}
          />,
        )

        const section = screen.getByLabelText('Point without a Short')
        expect(within(section).getByText('Why the audit failed')).toBeInTheDocument()
        expect(within(section).getByText('The Short was skipped: no script.')).toBeInTheDocument()
      })

      it('shows the talking points’ own notes after approval', () => {
        render(
          <ShortsScreen
            projectId={PROJECT}
            shorts={[pointCard()]}
            live={false}
            pointSetNotices={[pointNotice('points', null, 'Two points were trimmed.')]}
          />,
        )

        expect(
          within(screen.getByLabelText('Talking points notes')).getByText(
            'Two points were trimmed.',
          ),
        ).toBeInTheDocument()
      })
    })

    it('opens the point Short studio, not the teaser studio', async () => {
      const user = userEvent.setup()
      renderScreen([pointCard()])

      await user.click(screen.getByRole('button', { name: 'Open the Short studio' }))

      expect(screen.getByLabelText('Point Short studio')).toBeInTheDocument()
      expect(screen.queryByLabelText('Teaser studio')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Open the teaser studio' }),
      ).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Close the studio' }))
      expect(screen.queryByLabelText('Point Short studio')).not.toBeInTheDocument()
    })

    it('writes the open studio to the address and takes it off on close', async () => {
      const user = userEvent.setup()
      renderScreen([pointCard()])

      await user.click(screen.getByRole('button', { name: 'Open the Short studio' }))
      expect(replace).toHaveBeenLastCalledWith(
        `/projects/${PROJECT}?stage=shorts&studio=01HQ00000000000000000000S1`,
        { scroll: false },
      )
      await user.click(screen.getByRole('button', { name: 'Close the studio' }))
      expect(replace).toHaveBeenLastCalledWith(`/projects/${PROJECT}?stage=shorts`, {
        scroll: false,
      })
    })

    it('says the studio is opening until the page brings its model, and when the row is unreadable', async () => {
      const user = userEvent.setup()
      const { unmount } = renderScreen([{ ...pointCard(), studio: null }])
      await user.click(screen.getByRole('button', { name: 'Open the Short studio' }))
      expect(screen.getByText('Opening the Short studio…')).toBeInTheDocument()
      unmount()

      renderScreen([{ ...pointCard(), studio: null, point: null }])
      await user.click(screen.getByRole('button', { name: 'Open the Short studio' }))
      expect(
        screen.getByText(/stored record could not be read|record could not be read/),
      ).toBeInTheDocument()
    })

    it('leaves the address alone when a teaser studio opens', async () => {
      const user = userEvent.setup()
      renderScreen([teaserCard()])

      await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

      expect(replace).not.toHaveBeenCalled()
    })

    it('leaves the teaser card on its own studio and excerpts with none', () => {
      renderScreen([teaserCard(), card({ id: '01HQ00000000000000000000S3' })])

      expect(screen.getByRole('button', { name: 'Open the teaser studio' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Open the Short studio' }),
      ).not.toBeInTheDocument()
    })
  })

  it('saving the title and description is an explicit act, not an autosave', async () => {
    const user = userEvent.setup()
    renderScreen([card()])

    // No save offered until something changed.
    expect(screen.queryByRole('button', { name: /save title/i })).not.toBeInTheDocument()

    await user.clear(screen.getByLabelText('Title'))
    await user.type(screen.getByLabelText('Title'), 'The auditor said no')
    await user.type(screen.getByLabelText('Description'), 'Wirecard in 60 seconds.')
    await user.click(screen.getByRole('button', { name: /save title & description/i }))

    expect(updateShortDetails).toHaveBeenCalledWith('01HQ00000000000000000000S1', {
      title: 'The auditor said no',
      description: 'Wirecard in 60 seconds.',
    })
  })

  it('rendering is a two-step with the cost as the consequence', async () => {
    const user = userEvent.setup()
    renderScreen([card()], true)

    await user.click(screen.getByRole('button', { name: 'Render · est. $0.01' }))
    expect(requestShortRender).not.toHaveBeenCalled()
    expect(screen.getByText(/Renders this Short on Remotion Lambda/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Start the render' }))
    expect(requestShortRender).toHaveBeenCalledWith('01HQ00000000000000000000S1', {})
  })

  it('a point Short over 55 s offers only Render anyway, with the reason (decision 500)', async () => {
    const user = userEvent.setup()
    renderScreen([card({ kind: 'point', durationMs: 71_400 })], true)

    expect(
      screen.getByText(
        'This Short runs 71.4 s, over the 55 s a Short may run. Tighten the script in the studio, or press Render anyway to render it as it is.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Render · est. $0.01' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Render anyway · est. $0.01' }))
    expect(
      screen.getByText(/Renders it at 71.4 s, longer than a Short should run/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Start the render' }))
    expect(requestShortRender).toHaveBeenCalledWith('01HQ00000000000000000000S1', {
      overLength: true,
    })
  })

  it('holds only point Shorts to the length: a long excerpt renders as before', () => {
    renderScreen([card({ kind: 'excerpt', durationMs: 71_400 })], true)
    expect(screen.getByRole('button', { name: 'Render · est. $0.01' })).toBeInTheDocument()
    expect(screen.queryByText(/over the 55 s a Short may run/)).toBeNull()
  })

  it('an unrendered card switches its ending without ceremony', async () => {
    const user = userEvent.setup()
    renderScreen([card({ render: null })])

    await user.click(screen.getByRole('button', { name: 'Loop' }))
    expect(setShortEnding).toHaveBeenCalledWith('01HQ00000000000000000000S1', 'loop')
  })

  it('a rendered card warns that switching the ending stales the render', async () => {
    const user = userEvent.setup()
    renderScreen([
      card({
        render: {
          id: '01HQ00000000000000000000R1',
          status: 'done',
          progressPct: 100,
          costUsd: '0.0117',
          error: null,
        },
      }),
    ])

    await user.click(screen.getByRole('button', { name: 'Loop' }))
    expect(setShortEnding).not.toHaveBeenCalled()
    expect(screen.getByText(/will need re-rendering/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Switch to loop' }))
    expect(setShortEnding).toHaveBeenCalledWith('01HQ00000000000000000000S1', 'loop')
  })

  it('an unrendered card turns its captions off without ceremony (decision 326)', async () => {
    const user = userEvent.setup()
    renderScreen([card({ render: null })])

    expect(screen.getByRole('button', { name: 'Captions On' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Captions Off' }))
    expect(setShortCaptions).toHaveBeenCalledWith('01HQ00000000000000000000S1', false)
  })

  it('a rendered card warns that switching captions stales the render', async () => {
    const user = userEvent.setup()
    renderScreen([
      card({
        captions: false,
        render: {
          id: '01HQ00000000000000000000R1',
          status: 'done',
          progressPct: 100,
          costUsd: '0.0117',
          error: null,
        },
      }),
    ])

    await user.click(screen.getByRole('button', { name: 'On' }))
    expect(setShortCaptions).not.toHaveBeenCalled()
    expect(screen.getByText(/other captions setting/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Turn captions on' }))
    expect(setShortCaptions).toHaveBeenCalledWith('01HQ00000000000000000000S1', true)
  })

  it('an in-flight render shows progress and hides the render button', () => {
    renderScreen([
      card({
        render: {
          id: '01HQ00000000000000000000R1',
          status: 'rendering',
          progressPct: 40,
          costUsd: '0.0117',
          error: null,
        },
      }),
    ])

    expect(screen.getByText('Rendering 40%')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /render/i })).not.toBeInTheDocument()
  })

  it('a failed render says why, beside the button that retries it', () => {
    renderScreen([
      card({
        render: {
          id: '01HQ00000000000000000000R1',
          status: 'failed',
          progressPct: 0,
          costUsd: '0.0117',
          error: { message: 'timeout: render timeout' },
        },
      }),
    ])

    expect(screen.getByText(/The render failed: timeout: render timeout/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /render again/i })).toBeInTheDocument()
  })

  it('the related-link chip records the Studio act and reads back', async () => {
    const user = userEvent.setup()
    renderScreen([card()])

    const chip = screen.getByRole('button', { name: /set related video link in studio/i })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    await user.click(chip)
    expect(setShortRelatedLink).toHaveBeenCalledWith('01HQ00000000000000000000S1', true)
  })

  it('offers Continue to Publish only while the project owns this stage', async () => {
    const user = userEvent.setup()
    const { rerender } = renderScreen([card()])
    expect(screen.queryByRole('button', { name: /continue to publish/i })).not.toBeInTheDocument()

    rerender(<ShortsScreen projectId={PROJECT} shorts={[card()]} live={false} canAdvance />)
    advanceToPublish.mockResolvedValue({ ok: true })
    await user.click(screen.getByRole('button', { name: /continue to publish/i }))
    expect(advanceToPublish).toHaveBeenCalledWith(PROJECT)
  })

  it('the curation footer can re-run the stage, and says the cards are kept', async () => {
    // Without this button the curation state had no way to run the stage:
    // the header shows no restart while there is something to curate, and
    // the only path was a detour through Publish and back (owner report,
    // 2026-09-08).
    const user = userEvent.setup()
    render(<ShortsScreen projectId={PROJECT} shorts={[card()]} live={false} canAdvance />)

    await user.click(screen.getByRole('button', { name: /run the shorts stage again/i }))
    expect(restartStage).not.toHaveBeenCalled()
    expect(screen.getByText(/Your cards are kept exactly as curated/)).toBeInTheDocument()

    restartStage.mockResolvedValue({ ok: true })
    await user.click(screen.getByRole('button', { name: 'Run it again' }))
    expect(restartStage).toHaveBeenCalledWith(PROJECT, 'shorts')
  })

  it('only a teaser offers the studio, and opening it shows the beats', async () => {
    const user = userEvent.setup()
    renderScreen([card(), teaserCard({ id: '01HQ00000000000000000000T1' })])

    const open = screen.getAllByRole('button', { name: 'Open the teaser studio' })
    expect(open).toHaveLength(1)
    await user.click(open[0]!)

    expect(screen.getByLabelText('Teaser studio')).toBeInTheDocument()
    expect(
      screen.getByDisplayValue('One number was missing, and it was billions.'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Beat 1 · cut over The audit/)).toBeInTheDocument()
    // Voiced audio plays inline; a beat without a playable file says so.
    expect(screen.getByLabelText('Beat 1 audio')).toBeInTheDocument()
    expect(screen.getByText(/No playable audio for this beat/)).toBeInTheDocument()
  })

  it('editing a beat offers an explicit Save that stores the whole script', async () => {
    const user = userEvent.setup()
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    // Nothing changed yet: no save; voicing and assembling are on offer.
    expect(screen.queryByRole('button', { name: 'Save the script' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /voice the script/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /assemble & render/i })).toBeInTheDocument()

    const beat = screen.getByLabelText('Beat 1 words')
    await user.clear(beat)
    await user.type(beat, 'Nine days was all it took to erase the company.')

    // Dirty: both acts step aside until the edit is stored.
    expect(screen.queryByRole('button', { name: /voice the script/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /assemble & render/i })).not.toBeInTheDocument()
    expect(screen.getByText(/Save first/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save the script' }))
    expect(saveTeaserScript).toHaveBeenCalledWith('01HQ00000000000000000000T1', [
      { text: 'Nine days was all it took to erase the company.', chapterIndex: 0 },
      { text: 'The auditors finally refused to sign anything at all.', chapterIndex: 0 },
    ])
  })

  it('Rewrite with AI proposes new beat words and saves them on accept (decision 478)', async () => {
    const user = userEvent.setup()
    const proposal = [
      { text: 'One number was missing, and it was billions.', chapterIndex: 0 },
      { text: 'Then the auditors refused to sign a single page.', chapterIndex: 0 },
    ]
    rewriteTeaserScript.mockResolvedValue({ ok: true, paragraphs: proposal })
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })], true)
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    const box = screen.getByRole('region', { name: 'Rewrite with AI' })
    await user.click(within(box).getByRole('button', { name: 'Beat 2' }))
    await user.click(within(box).getByRole('button', { name: 'Rewrite with AI' }))
    expect(rewriteTeaserScript).toHaveBeenCalledWith('01HQ00000000000000000000T1', '', 1)
    expect(within(box).getByText('1 of 2 paragraphs changed. Not saved yet.')).toBeInTheDocument()

    await user.click(within(box).getByRole('button', { name: 'Use this rewrite' }))
    expect(saveTeaserScript).toHaveBeenCalledWith('01HQ00000000000000000000T1', proposal)
  })

  it('Voice the script is a two-step, and says what is re-billed', async () => {
    const user = userEvent.setup()
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })], true)
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    await user.click(screen.getByRole('button', { name: 'Voice the script' }))
    expect(rebuildTeaser).not.toHaveBeenCalled()
    expect(screen.getByText(/unchanged text is re-served free/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Synthesise the beats' }))
    expect(rebuildTeaser).toHaveBeenCalledWith('01HQ00000000000000000000T1')
  })

  it('picking a shot stores the snapshot; Auto clears back to the board pick', async () => {
    const user = userEvent.setup()
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    await user.click(screen.getByRole('button', { name: 'Beat 1 shot option 1 (image)' }))
    expect(saveTeaserShot).toHaveBeenCalledWith(
      '01HQ00000000000000000000T1',
      0,
      expect.objectContaining({ payload: expect.objectContaining({ kind: 'image' }) }),
    )

    await user.click(screen.getByRole('button', { name: 'Auto' }))
    expect(saveTeaserShot).toHaveBeenCalledWith('01HQ00000000000000000000T1', 0, null)
  })

  it('Assemble & render is the free compile plus the render spend, confirmed', async () => {
    const user = userEvent.setup()
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })], true)
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    await user.click(screen.getByRole('button', { name: 'Assemble & render' }))
    expect(assembleTeaser).not.toHaveBeenCalled()
    expect(screen.getByText(/renders on Remotion Lambda/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cut it and start the render' }))
    expect(assembleTeaser).toHaveBeenCalledWith('01HQ00000000000000000000T1')
  })

  it('a pre-studio teaser explains itself and offers only the voicing', async () => {
    const user = userEvent.setup()
    renderScreen([
      teaserCard({
        id: '01HQ00000000000000000000T1',
        teaser: { hasScript: false, beats: [], stillEstimateUsd: 0.08, medium: 'photograph' },
      }),
    ])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    expect(screen.getByText(/predates the studio/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save the script' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /assemble & render/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /voice the script/i })).toBeInTheDocument()
  })

  it('a painted project offers no stock search in the teaser strip, only the still', async () => {
    const user = userEvent.setup()
    const base = teaserCard({ id: '01HQ00000000000000000000T1' })
    renderScreen([{ ...base, teaser: { ...base.teaser!, medium: 'painting' } }])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    const [openTools] = screen.getAllByRole('button', { name: 'Fetch new shots for this beat' })
    await user.click(openTools!)
    expect(screen.queryByLabelText('Beat 1 stock search')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Fetch stock options/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Beat 1 still prompt')).toBeInTheDocument()
  })

  it('uploads a picture for a beat, straight to storage, and makes it the beat’s shot (decision 562)', async () => {
    const user = userEvent.setup()
    // The render poll stays unavailable; the upload's PUT is answered.
    vi.mocked(fetch).mockImplementation(async (_url, init) =>
      init?.method === 'PUT' ? new Response(null, { status: 200 }) : pollFetch(),
    )
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    expect(screen.getByRole('button', { name: 'Upload a picture for beat 1' })).toBeInTheDocument()
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'vault.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText('Beat 1 picture file'), file)

    await waitFor(() =>
      expect(finaliseTeaserUpload).toHaveBeenCalledWith(
        '01HQ00000000000000000000T1',
        0,
        expect.objectContaining({ fileType: 'image/png', fileName: 'vault.png' }),
      ),
    )
    expect(createTeaserUpload).toHaveBeenCalledWith(
      '01HQ00000000000000000000T1',
      0,
      expect.objectContaining({ fileType: 'image/png', fileSize: 4 }),
    )
    expect(fetch).toHaveBeenCalledWith(
      'https://r2.example/put',
      expect.objectContaining({ method: 'PUT', body: file }),
    )
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ title: 'Uploaded. Beat 1 uses it now' }),
    )
  })

  it('fetching stock options sends the edited query, not the beat text', async () => {
    const user = userEvent.setup()
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    const [openTools] = screen.getAllByRole('button', { name: 'Fetch new shots for this beat' })
    await user.click(openTools!)
    const query = screen.getByLabelText('Beat 1 stock search')
    // Seeded from the beat's words, then edited.
    expect(query).toHaveValue('One number was missing, and it was billions.')
    await user.clear(query)
    await user.type(query, 'empty vault door')
    await user.click(screen.getByRole('button', { name: 'Fetch stock options (mock)' }))

    expect(fetchTeaserShotOptions).toHaveBeenCalledWith(
      '01HQ00000000000000000000T1',
      0,
      'empty vault door',
    )
  })

  it('generating a still is a two-step spend carrying the routed estimate', async () => {
    const user = userEvent.setup()
    renderScreen([teaserCard({ id: '01HQ00000000000000000000T1' })], true)
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    const [openTools] = screen.getAllByRole('button', { name: 'Fetch new shots for this beat' })
    await user.click(openTools!)
    await user.click(screen.getByRole('button', { name: 'Generate a still · est. $0.08' }))
    expect(screen.getByText(/Buys a generation pass/)).toBeInTheDocument()
    expect(generateTeaserStill).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Generate it' }))
    expect(generateTeaserStill).toHaveBeenCalledWith(
      '01HQ00000000000000000000T1',
      0,
      'One number was missing, and it was billions.',
    )
  })

  it('a settled fetched option saves its slot; live stock goes through the ingest pick', async () => {
    const user = userEvent.setup()
    const readySlot = poolSlot('boom-busters/stills/fal-1.png')
    const teaser = teaserCard({ id: '01HQ00000000000000000000T1' })
    teaser.teaser!.beats[0]!.fetched = [
      {
        id: 'fal-1',
        kind: 'image',
        origin: 'still',
        url: 'https://r2.example.com/fal-1.png',
        previewKind: 'image',
        slot: readySlot,
        selected: false,
      },
      {
        id: 'pexels-9',
        kind: 'video',
        origin: 'stock',
        url: 'https://cdn.example.com/thumb-9.jpg',
        previewKind: 'image',
        slot: null,
        selected: false,
      },
    ]
    renderScreen([teaser])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    await user.click(screen.getByRole('button', { name: 'Beat 1 new shot fal-1 (still image)' }))
    expect(saveTeaserShot).toHaveBeenCalledWith('01HQ00000000000000000000T1', 0, readySlot)
    expect(pickFetchedTeaserShot).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Beat 1 new shot pexels-9 (stock video)' }))
    expect(pickFetchedTeaserShot).toHaveBeenCalledWith('01HQ00000000000000000000T1', 0, 'pexels-9')
  })

  it('an in-flight fetch shows words, and a failure shows its reason', async () => {
    const user = userEvent.setup()
    const teaser = teaserCard({ id: '01HQ00000000000000000000T1' })
    teaser.teaser!.beats[0]!.fetchState = { state: 'fetching', what: 'stock' }
    teaser.teaser!.beats[1]!.fetchState = {
      state: 'failed',
      what: 'still',
      reason: 'the budget ceiling refused it',
    }
    renderScreen([teaser])
    await user.click(screen.getByRole('button', { name: 'Open the teaser studio' }))

    expect(screen.getByText('Searching the stock providers…')).toBeInTheDocument()
    expect(screen.getByText(/the budget ceiling refused it/)).toBeInTheDocument()
  })

  it('every action is a visible labelled button — no menus, no shortcuts', () => {
    renderScreen([card()])
    const scoped = within(screen.getByLabelText('Shorts'))
    // The full vocabulary of the card, on the card.
    expect(scoped.getByRole('button', { name: /render \(mock\)/i })).toBeInTheDocument()
    expect(scoped.getByRole('button', { name: 'Loop' })).toBeInTheDocument()
    expect(scoped.getByRole('button', { name: /related video link/i })).toBeInTheDocument()
  })

  it("shows the teaser's notices on the Teaser card and nowhere else (decision 293)", () => {
    render(
      <ShortsScreen
        projectId={PROJECT}
        shorts={[card(), teaserCard({ id: '01HQ00000000000000000000T1' })]}
        live={false}
        teaserNotices={[teaserNotice('Trimmed to fit: beat 2.')]}
      />,
    )
    const line = screen.getByRole('status')
    expect(line).toHaveTextContent('Trimmed to fit: beat 2.')
    // On the card that carries the studio button.
    expect(
      screen.getByRole('button', { name: 'Open the teaser studio' }).parentElement,
    ).toContainElement(line)
    expect(screen.queryByRole('region', { name: 'Teaser' })).not.toBeInTheDocument()
  })

  it('shows them where the Teaser card would be when there is none (decision 293)', () => {
    render(
      <ShortsScreen
        projectId={PROJECT}
        shorts={[card()]}
        live={false}
        teaserNotices={[
          teaserNotice('The teaser was skipped: the answer was cut off at its length limit'),
        ]}
      />,
    )
    const place = screen.getByRole('region', { name: 'Teaser' })
    expect(within(place).getByRole('status')).toHaveTextContent(
      'The teaser was skipped: the answer was cut off at its length limit',
    )
    expect(within(place).getByRole('button', { name: 'Dismiss note' })).toBeInTheDocument()
  })

  it('offers to build a missing teaser where it would be, by running the stage again (decision 294)', async () => {
    const user = userEvent.setup()
    restartStage.mockResolvedValue({ ok: true })
    render(
      <ShortsScreen
        projectId={PROJECT}
        shorts={[card()]}
        live={false}
        canAdvance
        teaserNotices={[teaserNotice('The teaser was skipped: its script could not be written')]}
      />,
    )
    const place = screen.getByRole('region', { name: 'Teaser' })

    await user.click(within(place).getByRole('button', { name: 'Build the teaser' }))
    expect(restartStage).not.toHaveBeenCalled()
    expect(place).toHaveTextContent(
      'Your excerpts are kept exactly as curated. The run writes, voices and cuts a teaser, then starts its render: one script call, its narration and one render.',
    )
    await user.click(within(place).getByRole('button', { name: 'Build it' }))
    expect(restartStage).toHaveBeenCalledWith(PROJECT, 'shorts')
  })

  it('says there is no teaser yet when nothing explains it, and offers the build', () => {
    render(<ShortsScreen projectId={PROJECT} shorts={[card()]} live={false} canAdvance />)
    const place = screen.getByRole('region', { name: 'Teaser' })
    expect(place).toHaveTextContent('There is no teaser yet.')
    expect(within(place).getByRole('button', { name: 'Build the teaser' })).toBeInTheDocument()
  })

  // `canAdvance` false is how the page says both "moved on" and "a run is
  // live" (project.stage === 'shorts' && !liveRun).
  it('offers no build when the stage cannot be re-run, nor beside a teaser', () => {
    const { unmount } = render(
      <ShortsScreen
        projectId={PROJECT}
        shorts={[card()]}
        live={false}
        teaserNotices={[teaserNotice('The teaser was skipped: beat 1 could not be synthesised')]}
      />,
    )
    expect(screen.getByRole('region', { name: 'Teaser' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Build the teaser' })).not.toBeInTheDocument()
    unmount()

    render(
      <ShortsScreen
        projectId={PROJECT}
        shorts={[card(), teaserCard({ id: '01HQ00000000000000000000T1' })]}
        live={false}
        canAdvance
      />,
    )
    expect(screen.queryByRole('region', { name: 'Teaser' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Build the teaser' })).not.toBeInTheDocument()
  })
})

describe('Plan these Shorts again', () => {
  const consequence =
    'The current Shorts stay until you approve new talking points, and are then removed. ' +
    'Proposing a new set costs one script call.'

  it('asks first, saying what happens to the current Shorts', async () => {
    const user = userEvent.setup()
    planShortsAgain.mockResolvedValue({ ok: true })
    renderScreen([card({ kind: 'point' })])

    await user.click(screen.getByRole('button', { name: 'Plan these Shorts again' }))
    expect(screen.getByText(consequence)).toBeInTheDocument()
    expect(planShortsAgain).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Plan again' }))
    expect(planShortsAgain).toHaveBeenCalledTimes(1)
  })

  it('is disabled and names the Short in the way', () => {
    const blocked = 'The Short "Held" is live, so these Shorts cannot be planned again.'
    render(
      <ShortsScreen
        projectId="01J0000000000000000000000A"
        shorts={[card({ kind: 'point' })]}
        live={false}
        replanBlocked={blocked}
      />,
    )

    expect(screen.getByRole('button', { name: 'Plan these Shorts again' })).toBeDisabled()
    expect(screen.getByText(blocked)).toBeInTheDocument()
  })

  it('is not offered where there is no point Short', () => {
    renderScreen([card({ kind: 'excerpt' })])

    expect(
      screen.queryByRole('button', { name: 'Plan these Shorts again' }),
    ).not.toBeInTheDocument()
  })
})
