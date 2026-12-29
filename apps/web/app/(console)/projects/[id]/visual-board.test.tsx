import { act, configure, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SOCIAL_TOO_LONG } from '@boom-busters/compositions/social'
import {
  FAL_MODELS,
  GEMINI_IMAGE_MODELS,
  mockDirectorsBook,
  X_POST_MISSING,
} from '@boom-busters/providers'
import { DEFAULT_SETTINGS, JOB_STALE_MS } from '@boom-busters/schemas'
import type { Notice, ShotBrief } from '@boom-busters/schemas'
import type { SlotView, VisualsReviewModel } from '@/lib/visuals-review'
import { timecode } from '@/lib/visuals-reuse'
import { VisualBoard } from './visual-board'
import type { BrandChartColors } from './slot-previews'

const STILL_OPTIONS = [
  ...GEMINI_IMAGE_MODELS.map((m) => ({ provider: 'google' as const, id: m.id, label: m.label })),
  ...FAL_MODELS.map((m) => ({ provider: 'fal' as const, id: m.id, label: m.label })),
]

const chooseCandidateAction = vi.fn()
const editBriefAction = vi.fn()
const refetchSlotAction = vi.fn()
const createOwnUploadAction = vi.fn()
const finaliseOwnUploadAction = vi.fn()
const addSlotImageFromUrlAction = vi.fn()
const approvePlanAction = vi.fn()
const finishStillBatchesNow = vi.fn()
const retypeSlotAction = vi.fn()
const retypeToHeadlineAction = vi.fn()
const rebriefSlotAction = vi.fn()
const dismissRetypeAction = vi.fn()
const saveDirectionAction = vi.fn()
const redraftDirectionAction = vi.fn()
const replanShotsAction = vi.fn()
const repairPlanAction = vi.fn()
const redirectSceneAction = vi.fn()
const paintRealPersonAction = vi.fn()
const saveHeadlineAction = vi.fn()
const setHeadlineArticleAction = vi.fn()
const refetchArticleAction = vi.fn()
const reuseSlotShotAction = vi.fn()
const unlinkSlotReuseAction = vi.fn()
const showSetPhotoAction = vi.fn()
const setSlotRouteAction = vi.fn()
const attachGraphicLogosAction = vi.fn()
const setSocialPostAction = vi.fn()
const saveSocialPostAction = vi.fn()
const saveSocialCardAction = vi.fn()
const refetchSocialPostAction = vi.fn()
const linkCastHandleAction = vi.fn()
const unlinkCastHandleAction = vi.fn()
const removeSocialImageAction = vi.fn()
const retypeToSocialAction = vi.fn()
const replanStretchAction = vi.fn()
const reopenVisualsAction = vi.fn()
const backToPlanAction = vi.fn()

vi.mock('./visuals-actions', () => ({
  chooseCandidateAction: (...args: unknown[]) => chooseCandidateAction(...args),
  editBriefAction: (...args: unknown[]) => editBriefAction(...args),
  refetchSlotAction: (...args: unknown[]) => refetchSlotAction(...args),
  createOwnUploadAction: (...args: unknown[]) => createOwnUploadAction(...args),
  finaliseOwnUploadAction: (...args: unknown[]) => finaliseOwnUploadAction(...args),
  addSlotImageFromUrlAction: (...args: unknown[]) => addSlotImageFromUrlAction(...args),
  approvePlanAction: (...args: unknown[]) => approvePlanAction(...args),
  finishStillBatchesNow: (...args: unknown[]) => finishStillBatchesNow(...args),
  retypeSlotAction: (...args: unknown[]) => retypeSlotAction(...args),
  retypeToHeadlineAction: (...args: unknown[]) => retypeToHeadlineAction(...args),
  rebriefSlotAction: (...args: unknown[]) => rebriefSlotAction(...args),
  dismissRetypeAction: (...args: unknown[]) => dismissRetypeAction(...args),
  saveDirectionAction: (...args: unknown[]) => saveDirectionAction(...args),
  redraftDirectionAction: (...args: unknown[]) => redraftDirectionAction(...args),
  paintRealPersonAction: (...args: unknown[]) => paintRealPersonAction(...args),
  redraftDirectionFreshAction: vi.fn(),
  replanShotsAction: (...args: unknown[]) => replanShotsAction(...args),
  repairPlanAction: (...args: unknown[]) => repairPlanAction(...args),
  redirectSceneAction: (...args: unknown[]) => redirectSceneAction(...args),
  saveHeadlineAction: (...args: unknown[]) => saveHeadlineAction(...args),
  setHeadlineArticleAction: (...args: unknown[]) => setHeadlineArticleAction(...args),
  refetchArticleAction: (...args: unknown[]) => refetchArticleAction(...args),
  reuseSlotShotAction: (...args: unknown[]) => reuseSlotShotAction(...args),
  unlinkSlotReuseAction: (...args: unknown[]) => unlinkSlotReuseAction(...args),
  showSetPhotoAction: (...args: unknown[]) => showSetPhotoAction(...args),
  setSlotRouteAction: (...args: unknown[]) => setSlotRouteAction(...args),
  attachGraphicLogosAction: (...args: unknown[]) => attachGraphicLogosAction(...args),
  setSocialPostAction: (...args: unknown[]) => setSocialPostAction(...args),
  saveSocialPostAction: (...args: unknown[]) => saveSocialPostAction(...args),
  saveSocialCardAction: (...args: unknown[]) => saveSocialCardAction(...args),
  refetchSocialPostAction: (...args: unknown[]) => refetchSocialPostAction(...args),
  linkCastHandleAction: (...args: unknown[]) => linkCastHandleAction(...args),
  unlinkCastHandleAction: (...args: unknown[]) => unlinkCastHandleAction(...args),
  removeSocialImageAction: (...args: unknown[]) => removeSocialImageAction(...args),
  retypeToSocialAction: (...args: unknown[]) => retypeToSocialAction(...args),
  replanStretchAction: (...args: unknown[]) => replanStretchAction(...args),
  reopenVisualsAction: (...args: unknown[]) => reopenVisualsAction(...args),
  backToPlanAction: (...args: unknown[]) => backToPlanAction(...args),
}))

/** The shared card is the compositions suite's to test; here it only has to be handed its payload. */
vi.mock('./social-preview', () => ({
  SocialPreview: ({ payload }: { payload: { text: string } }) => (
    <div data-testid="social-preview">{payload.text}</div>
  ),
}))

/** The real player is graphic-player.test's; the board only has to mount a frame with a design. */
vi.mock('./graphic-player', () => ({
  GraphicPlayerFrame: ({ design }: { design: { kind: string } }) => (
    <div data-testid="player-frame" data-design={design.kind} />
  ),
}))

/** The still is graphic-code-still.test's; here the board only has to hand it the design. */
const stillProps = vi.hoisted(() => vi.fn())
vi.mock('./graphic-code-still', () => ({
  GraphicCodeStill: (props: Record<string, unknown>) => {
    stillProps(props)
    return <div data-testid="graphic-code-still" />
  },
}))

const createLogoUploadAction = vi.fn()
const finaliseLogoAction = vi.fn()
vi.mock('@/app/(console)/c/[slug]/settings/logo-actions', () => ({
  createLogoUploadAction: (...args: unknown[]) => createLogoUploadAction(...args),
  finaliseLogoAction: (...args: unknown[]) => finaliseLogoAction(...args),
}))

/** The notice line's own action (decision 293); `components/notices.test.tsx` tests it. */
const dismissNoticeAction = vi.hoisted(() => vi.fn())
vi.mock('@/app/(console)/notice-actions', () => ({ dismissNoticeAction }))

/**
 * The real converter needs a browser decoder jsdom does not have, so it is
 * replaced by one that leaves a non-AVIF file alone, the same stand-in
 * `cast-card.test.tsx` uses, minus the AVIF branch nothing here exercises.
 */
vi.mock('@/lib/client-image', () => ({
  readImageSize: async () => ({ width: 0, height: 0 }),
  toUploadableImage: async (file: File) => ({ ok: true, file }),
  toUploadableLogo: async (file: File) => ({ ok: true, file }),
}))

// The whole board redraws after each press, which on a busy machine takes about
// the second `waitFor` allows by default.
configure({ asyncUtilTimeout: 5_000 })

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

beforeEach(() => {
  vi.clearAllMocks()
  chooseCandidateAction.mockResolvedValue({ ok: true })
  refetchSlotAction.mockResolvedValue({ ok: true })
  editBriefAction.mockResolvedValue({ ok: true })
  approvePlanAction.mockResolvedValue({ ok: true })
  repairPlanAction.mockResolvedValue({ ok: true })
  retypeSlotAction.mockResolvedValue({ ok: true })
  retypeToHeadlineAction.mockResolvedValue({ ok: true })
  rebriefSlotAction.mockResolvedValue({ ok: true })
  dismissRetypeAction.mockResolvedValue({ ok: true })
  saveHeadlineAction.mockResolvedValue({ ok: true })
  refetchArticleAction.mockResolvedValue({ ok: true })
  reuseSlotShotAction.mockResolvedValue({ ok: true })
  unlinkSlotReuseAction.mockResolvedValue({ ok: true })
  setSlotRouteAction.mockResolvedValue({ ok: true })
  attachGraphicLogosAction.mockResolvedValue({ ok: true })
  setSocialPostAction.mockResolvedValue({ ok: true })
  saveSocialPostAction.mockResolvedValue({ ok: true })
  saveSocialCardAction.mockResolvedValue({ ok: true })
  refetchSocialPostAction.mockResolvedValue({ ok: true })
  linkCastHandleAction.mockResolvedValue({ ok: true })
  unlinkCastHandleAction.mockResolvedValue({ ok: true })
  removeSocialImageAction.mockResolvedValue({ ok: true })
  retypeToSocialAction.mockResolvedValue({ ok: true })
  replanStretchAction.mockResolvedValue({ ok: true })
  createLogoUploadAction.mockResolvedValue({ ok: true, url: 'https://r2.example/put', key: 'k' })
  finaliseLogoAction.mockResolvedValue({ ok: true })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 200 })),
  )
})

const COLORS: BrandChartColors = {
  accent: '#6366f1',
  surface: '#18181b',
  textPrimary: '#fafafa',
  textSecondary: '#a1a1aa',
  chartSeries: ['#6366f1', '#22c55e', '#f59e0b'],
  collapse: '#ef4444',
}

const BRAND = DEFAULT_SETTINGS.brandKit

const PROJECT = '01J0000000000000000000000A'
const CHANNEL = '01J0000000000000000000000C'
/** The server's clock in every model these tests build (decision 286). */
const RENDERED_AT = '2026-09-30T10:00:00.000Z'
const SLOT_A = '01J000000000000000000000AA'
const SLOT_B = '01J000000000000000000000AB'
const SLOT_C = '01J000000000000000000000AC'
const CLAIM = '01HQ00000000000000000000AA'

const stockSlot: SlotView = {
  id: SLOT_A,
  type: 'stock',
  status: 'resolved',
  chapterIndex: 0,
  chapterTitle: 'The audit',
  startMs: 0,
  durationMs: 8000,
  brief: {
    type: 'stock',
    coversText: 'By June, the auditors could not find the money.',
    description: 'Deserted open-plan office at dusk.',
    motion: { kind: 'static' },
    transition: 'cut',
    query: 'empty office dusk',
    rejectionCriteria: [],
  },
  briefError: undefined,
  scene: null,
  promptSent: null,
  styleNote: null,
  stillEstimateUsd: null,
  candidates: [
    {
      id: 'a1',
      provider: 'pexels',
      kind: 'image',
      sourceUrl: 'https://images.pexels.com/a1.jpg',
      thumbUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
      licence: 'Pexels License',
      attributionText: 'Photo by Christina Morillo on Pexels',
      // A stock photo never has one; set here so the audit line test covers
      // the cast reference wording (decision 253) without a second fixture.
      references: ['Emad Mostaque'],
      score: 90,
      chosen: true,
    },
    {
      id: 'b2',
      provider: 'pixabay',
      kind: 'video',
      sourceUrl: 'https://cdn.pixabay.com/b2.mp4',
      thumbUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
      licence: 'Pixabay Content License',
      score: 60,
    },
  ],
  extraCandidates: 3,
  rightsMissing: false,
  needsFetch: false,
  retype: null,
  refusal: null,
  paintable: null,
  job: null,
  article: null,
  reuse: null,
  route: null,
  derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  logoUrls: {},
  logoMarks: {},
  references: [],
  social: null,
}

const chartSlot: SlotView = {
  id: SLOT_B,
  type: 'chart',
  status: 'resolved',
  chapterIndex: 0,
  chapterTitle: 'The audit',
  startMs: 8000,
  durationMs: 6000,
  brief: {
    type: 'chart',
    coversText: 'The shares collapsed in nine days.',
    description: 'The collapse, drawn on.',
    motion: { kind: 'static' },
    transition: 'cut',
    chartKind: 'line',
    series: [
      {
        label: 'Share price',
        unit: 'EUR',
        points: [
          { x: '2020-06-17', y: 104.5 },
          { x: '2020-06-26', y: 1.28 },
        ],
      },
    ],
    dataRefs: [CLAIM],
    takeaway: 'From €104 to €1.28 in nine days.',
    reveal: 'draw-on',
  },
  briefError: undefined,
  scene: null,
  promptSent: null,
  styleNote: null,
  stillEstimateUsd: null,
  candidates: [],
  extraCandidates: 0,
  rightsMissing: false,
  needsFetch: false,
  retype: null,
  refusal: null,
  paintable: null,
  job: null,
  article: null,
  reuse: null,
  route: null,
  derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  logoUrls: {},
  logoMarks: {},
  references: [],
  social: null,
}

const SLOT_D = '01J000000000000000000000AD'

/** Invented outlet and byline: a fixture must never carry a real one. */
const headlineSlot: SlotView = {
  id: SLOT_D,
  type: 'headline',
  status: 'resolved',
  chapterIndex: 0,
  chapterTitle: 'The audit',
  startMs: 20000,
  durationMs: 7000,
  brief: {
    type: 'headline',
    coversText: 'The morning the story broke.',
    description: 'The clipping that started it.',
    motion: { kind: 'static' },
    transition: 'cut',
    sourceClaimId: CLAIM,
    emphasis: '$1.9 billion',
  },
  briefError: undefined,
  scene: null,
  promptSent: null,
  styleNote: null,
  stillEstimateUsd: null,
  candidates: [],
  extraCandidates: 0,
  rightsMissing: false,
  needsFetch: false,
  retype: null,
  refusal: null,
  paintable: null,
  job: null,
  article: {
    url: 'https://financialrecord.example/2023/03/14/auditors',
    outlet: 'The Financial Record',
    headline: 'Auditors cannot find the $1.9 billion the company says it holds',
    author: 'Elena Marsh',
    publishedAt: '2023-03-14',
    description: 'Three banks say they never held the escrow accounts.',
    provenance: { headline: 'jsonld', outlet: 'og', author: 'meta', publishedAt: 'domain' },
    status: 'fetched',
    failureReason: null,
  },
  reuse: null,
  route: null,
  derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  logoUrls: {},
  logoMarks: {},
  references: [],
  social: null,
}

const SLOT_E = '01J000000000000000000000AE'

const graphicSlot: SlotView = {
  id: SLOT_E,
  type: 'graphic',
  status: 'placeholder',
  chapterIndex: 0,
  chapterTitle: 'The audit',
  startMs: 27000,
  durationMs: 6000,
  brief: {
    type: 'graphic',
    coversText: 'It raised four billion dollars in a single round.',
    description: 'A counting figure beside the mark that backs it.',
    motion: { kind: 'static' },
    transition: 'cut',
    scene: {
      elements: [
        {
          kind: 'figure',
          align: 'start',
          id: 'f1',
          cell: { col: 0, row: 0, colSpan: 7, rowSpan: 4 },
          value: '$4bn',
          label: 'valuation',
          claimRef: CLAIM,
          color: 'accent',
          enter: { kind: 'count', atMs: 300 },
        },
        {
          kind: 'logo',
          id: 'l1',
          cell: { col: 8, row: 0, colSpan: 4, rowSpan: 4 },
          entity: 'Stability AI',
          enter: { kind: 'rise', atMs: 200 },
        },
      ],
    },
  },
  briefError: undefined,
  scene: null,
  promptSent: null,
  styleNote: null,
  stillEstimateUsd: null,
  candidates: [],
  extraCandidates: 0,
  rightsMissing: false,
  needsFetch: false,
  retype: null,
  refusal: null,
  paintable: null,
  job: null,
  article: null,
  reuse: null,
  route: null,
  derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  logoUrls: {},
  logoMarks: {},
  references: [],
  social: null,
}

/**
 * The claims a headline card may quote (decision 257). Two, so the chooser has
 * to be a list rather than a confirmation.
 */
const ARTICLE_CLAIMS = [
  {
    id: CLAIM,
    text: 'The escrow accounts never existed.',
    label: 'The Financial Record',
    sourceType: 'major_outlet',
    hasAddress: true,
  },
  {
    id: '01HQ00000000000000000000AB',
    text: 'Three banks denied holding the money.',
    label: 'ledgerwire.example/2023/03/…',
    sourceType: 'major_outlet',
    hasAddress: true,
  },
  {
    id: '01HQ00000000000000000000AC',
    text: 'The latent diffusion paper was posted to arXiv in December 2021.',
    label: 'no address yet',
    sourceType: 'other',
    hasAddress: false,
  },
]

/** The claims a post card may show (decision 284). Invented account. */
const POST_CLAIM = '01HQ00000000000000000000S1'
const POST_CLAIMS = [{ id: POST_CLAIM, label: '@DanaOkafor: The audit found nothing.' }]
const ARTICLE_ONLY_CLAIM = '01HQ00000000000000000000S2'
const SUPPORT_CLAIMS = [
  { id: POST_CLAIM, label: 'The audit found nothing.' },
  { id: ARTICLE_ONLY_CLAIM, label: 'The chief executive resigned on 23 March 2024.' },
]

const brokenSlot: SlotView = {
  id: SLOT_C,
  type: 'chart',
  status: 'placeholder',
  chapterIndex: 1,
  chapterTitle: 'The collapse',
  startMs: 14000,
  durationMs: 4000,
  brief: null,
  briefError: 'This brief no longer matches its schema and cannot be rendered or re-fetched as is.',
  scene: null,
  promptSent: null,
  styleNote: null,
  stillEstimateUsd: null,
  candidates: [],
  extraCandidates: 0,
  rightsMissing: false,
  needsFetch: true,
  retype: null,
  refusal: null,
  paintable: null,
  job: null,
  article: null,
  reuse: null,
  route: null,
  derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  logoUrls: {},
  logoMarks: {},
  references: [],
  social: null,
}

function model(slots: SlotView[], overrides: Partial<VisualsReviewModel> = {}): VisualsReviewModel {
  const chapters: VisualsReviewModel['chapters'] = []
  for (const slot of slots) {
    const group = chapters.find((chapter) => chapter.chapterIndex === slot.chapterIndex)
    if (group) group.slots.push(slot)
    else
      chapters.push({
        chapterIndex: slot.chapterIndex,
        chapterTitle: slot.chapterTitle,
        slots: [slot],
      })
  }
  return {
    chapters,
    coverage: {
      slots: slots.length,
      resolved: slots.filter((slot) => slot.status === 'resolved').length,
      placeholder: slots.filter((slot) => slot.status === 'placeholder').length,
      unresolved: slots.filter((slot) => slot.status === 'unresolved').length,
    },
    blockedReason: undefined,
    placeholders: slots.filter((slot) => slot.status === 'placeholder').length,
    segments: [{ takeId: null, startMs: 0, durationMs: 18000 }],
    totalMs: 18000,
    phase: 'board',
    job: null,
    fetching: false,
    renderedAt: RENDERED_AT,
    toFetch: slots.filter((slot) => slot.needsFetch).length,
    toDesign: 0,
    stillsToFetch: slots.filter((slot) => slot.needsFetch && slot.type === 'still').length,
    fetchEstimateUsd: 0,
    stillBatches: null,
    direction: null,
    warnings: [],
    slotNotes: {},
    timingNotes: [],
    stretchOpen: true,
    reopen: { offered: false, blocked: null },
    backToPlan: { offered: false, blocked: null },
    respedSincePlan: false,
    liveRun: false,
    decisions: [],
    repair: { slots: 0, becomeStills: 0, chapters: 0 },
    articleClaims: ARTICLE_CLAIMS,
    postClaims: POST_CLAIMS,
    supportClaims: SUPPORT_CLAIMS,
    stillModelOptions: STILL_OPTIONS,
    medium: 'photograph',
    ...overrides,
  }
}

describe('VisualBoard', () => {
  it('groups slots by chapter with type badges and the covered sentence', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, chartSlot, brokenSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText('Chapter 1 — The audit')).toBeInTheDocument()
    expect(screen.getByText('Chapter 2 — The collapse')).toBeInTheDocument()
    expect(
      screen.getByText(/“By June, the auditors could not find the money.”/),
    ).toBeInTheDocument()
  })

  it('marks the chosen candidate and swaps on click', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText('Selected')).toBeInTheDocument()
    expect(screen.getByText('+3 more fetched')).toBeInTheDocument()

    const strip = screen.getByRole('list', { name: 'Candidates' })
    // Each list item holds a real button, so the thumbs read as pressable.
    expect(within(strip).getAllByRole('listitem')).toHaveLength(2)
    const alternatives = within(strip).getAllByRole('button')
    await userEvent.click(alternatives[1]!)

    expect(chooseCandidateAction).toHaveBeenCalledWith(PROJECT, SLOT_A, 'b2')
  })

  it('shows the chosen candidate’s licence and attribution — the audit line', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText(/Pexels License · Photo by Christina Morillo/)).toBeInTheDocument()
    // The cast member whose photo conditioned the frame (decision 253).
    expect(screen.getAllByText(/reference: Emad Mostaque/).length).toBeGreaterThan(0)
  })

  it('renders a chart with its takeaway and source-claim chips', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([chartSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('img', { name: /line chart/ })).toBeInTheDocument()
    expect(screen.getByText('From €104 to €1.28 in nine days.')).toBeInTheDocument()
    expect(screen.getByTitle(CLAIM)).toHaveTextContent('claim 1')
  })

  it('renders an error card, never a chart, when the brief is broken', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([brokenSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('This chart cannot be rendered')
    expect(screen.queryByRole('img', { name: /chart/ })).not.toBeInTheDocument()
  })

  it('treats a real-footage slot as upload-only (decision 214)', () => {
    const archivalSlot: SlotView = {
      ...stockSlot,
      id: SLOT_B,
      type: 'archival',
      status: 'placeholder',
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      brief: {
        type: 'archival',
        coversText: 'Founded in 1919 as a Wolverhampton builder.',
        description: 'The original headquarters.',
        motion: { kind: 'static' },
        transition: 'cut',
        query: 'Carillion headquarters photograph',
        mustShow: 'the Wolverhampton building',
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([archivalSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    // The badge (and the filmstrip) say what the type IS, not the wire id.
    expect(screen.getAllByText('real footage').length).toBeGreaterThan(0)
    // The placeholder reads as "yours to source", not as a fetch failure.
    expect(screen.getByText(/Real footage is yours to source/)).toBeInTheDocument()
    expect(screen.queryByText(/Nothing usable was found/)).not.toBeInTheDocument()
    // Nothing to fetch: no Regenerate, and the upload takes video too.
    expect(screen.queryByRole('button', { name: /Regenerate/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload footage' })).toBeInTheDocument()
    expect(
      screen.getByLabelText(/Upload your real footage for this slot — image or video/),
    ).toHaveAttribute('accept', expect.stringContaining('video/mp4'))
    // Real footage is usually found online, so an address is as good as a file.
    expect(
      screen.getByLabelText('Add your real footage for this slot by image address'),
    ).toBeInTheDocument()
  })

  it('takes real footage by web address, and only once there is an address', async () => {
    const archivalSlot: SlotView = {
      ...stockSlot,
      id: SLOT_B,
      type: 'archival',
      status: 'placeholder',
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      brief: {
        type: 'archival',
        coversText: 'Founded in 1919 as a Wolverhampton builder.',
        description: 'The original headquarters.',
        motion: { kind: 'static' },
        transition: 'cut',
        query: 'Carillion headquarters photograph',
        mustShow: 'the Wolverhampton building',
      },
    }
    addSlotImageFromUrlAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([archivalSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const add = screen.getByRole('button', { name: 'Add from address' })
    expect(add).toBeDisabled()

    const field = screen.getByLabelText('Add your real footage for this slot by image address')
    await userEvent.type(field, 'https://example.com/hq.jpg')
    await userEvent.click(add)

    expect(addSlotImageFromUrlAction).toHaveBeenCalledWith({
      projectId: PROJECT,
      slotId: SLOT_B,
      url: 'https://example.com/hq.jpg',
    })
    await waitFor(() => expect(field).toHaveValue(''))
  })

  it('re-fetches from the Regenerate button, naming the cost on stills', async () => {
    const still: SlotView = {
      ...stockSlot,
      id: SLOT_B,
      type: 'still',
      brief: {
        type: 'still',
        coversText: 'The trading floor.',
        description: 'CRT monitors.',
        motion: { kind: 'static' },
        transition: 'cut',
        prompt: '1995 trading floor',
      },
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      // The slot's own price from the server (decision 324), never a constant.
      stillEstimateUsd: 0.134,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([still])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Regenerate · ≈$0.13' }))
    expect(refetchSlotAction).toHaveBeenCalledWith(PROJECT, SLOT_B, 'Regenerate')
  })

  it('names no price on a still whose route nothing prices, nor on a stock slot', () => {
    const unpriced: SlotView = {
      ...stockSlot,
      id: SLOT_B,
      type: 'still',
      brief: {
        type: 'still',
        coversText: 'The trading floor.',
        description: 'CRT monitors.',
        motion: { kind: 'static' },
        transition: 'cut',
        prompt: '1995 trading floor',
      },
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      stillEstimateUsd: 0,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([unpriced, stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getAllByRole('button', { name: 'Regenerate' })).toHaveLength(2)
  })

  it('shows the occupants toggle only on a still whose set has occupants (decision 549)', () => {
    const inSet = (id: string, set: string | undefined, occupants?: boolean): SlotView => ({
      ...stockSlot,
      id,
      type: 'still',
      brief: {
        type: 'still',
        coversText: 'The kitchen.',
        description: 'A family kitchen.',
        motion: { kind: 'static' },
        transition: 'cut',
        prompt: 'the kitchen at dinner',
        ...(set ? { set } : {}),
        ...(occupants ? { occupants } : {}),
      },
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      stillEstimateUsd: 0.134,
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([
          inSet(SLOT_A, 'The kitchen', true),
          inSet(SLOT_B, 'The garden'),
          inSet('01J000000000000000000000AC', undefined),
        ])}
        colors={COLORS}
        brand={BRAND}
        occupantSets={['The kitchen']}
      />,
    )
    const toggles = screen.getAllByRole('button', { name: 'Occupants in shot' })
    expect(toggles).toHaveLength(1)
    expect(toggles[0]).toHaveAttribute('aria-pressed', 'true')
    expect(
      within(document.getElementById(`slot-${SLOT_A}`)!).getByRole('button', {
        name: 'Occupants in shot',
      }),
    ).toBeInTheDocument()
  })

  it('keeps the occupants toggle, pressed, on a still flagged after its set lost its occupants', () => {
    const stale: SlotView = {
      ...stockSlot,
      id: SLOT_B,
      type: 'still',
      brief: {
        type: 'still',
        coversText: 'The kitchen.',
        description: 'A kitchen.',
        motion: { kind: 'static' },
        transition: 'cut',
        prompt: 'the kitchen at dinner',
        set: 'The kitchen',
        occupants: true,
      },
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      stillEstimateUsd: 0.134,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stale])}
        colors={COLORS}
        brand={BRAND}
        occupantSets={[]}
      />,
    )
    expect(screen.getByRole('button', { name: 'Occupants in shot' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('edits the brief through the inline form and hands it to the re-fetch', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Edit brief & re-fetch' }))
    const query = screen.getByLabelText('Search query')
    await userEvent.clear(query)
    await userEvent.type(query, 'abandoned trading floor')
    await userEvent.click(screen.getByRole('button', { name: /Save & re-fetch/ }))

    expect(editBriefAction).toHaveBeenCalledWith(
      PROJECT,
      SLOT_A,
      expect.objectContaining({ query: 'abandoned trading floor' }),
    )
  })

  it('says a placeholder slot needs a human, in the explicit-approval wording', () => {
    const placeholder: SlotView = { ...stockSlot, status: 'placeholder', candidates: [] }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([placeholder])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(/Nothing usable was found/)).toBeInTheDocument()
    expect(screen.getByText(/must say so explicitly/)).toBeInTheDocument()
  })

  it('says when there is no narration audio to scrub, rather than a dead Play', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('button', { name: 'Play narration' })).toBeDisabled()
    expect(screen.getByText(/No narration audio to scrub/)).toBeInTheDocument()
  })

  it('offers a filmstrip jump per slot', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, chartSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const filmstrip = screen.getByRole('list', { name: 'Filmstrip' })
    expect(within(filmstrip).getAllByRole('listitem')).toHaveLength(2)
  })

  it('enlarges the chosen candidate from the Preview button, at full size', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))

    const dialog = screen.getByRole('dialog')
    // The full-size source, not the thumbnail — enlarging the thumb would be
    // zooming a 168px jpeg.
    expect(within(dialog).getByRole('img')).toHaveAttribute(
      'src',
      'https://images.pexels.com/a1.jpg',
    )
    expect(within(dialog).getByText(/candidate 1 of 2/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Selected for this slot' })).toBeDisabled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('steps to the next candidate, plays video there, and can select it', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Previous' })).toBeDisabled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))

    // The video candidate gets a real <video>, which the 168px strip cannot.
    const video = within(dialog).getByLabelText('b2')
    expect(video.tagName).toBe('VIDEO')
    expect(video).toHaveAttribute('src', 'https://cdn.pixabay.com/b2.mp4')
    expect(within(dialog).getByRole('button', { name: 'Next' })).toBeDisabled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this candidate' }))
    expect(chooseCandidateAction).toHaveBeenCalledWith(PROJECT, SLOT_A, 'b2')
  })
})

describe('a graphic slot (decision 268, Plan B)', () => {
  it('shows the graphic badge, its claim chips, and an Add logo button for a missing mark', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    // The type badge speaks decision 214's names, same as every other type.
    expect(screen.getAllByText('graphic').length).toBeGreaterThan(0)
    expect(screen.getByTitle(CLAIM)).toHaveTextContent('claim 1')
    expect(screen.getByRole('button', { name: 'Add logo for Stability AI' })).toBeInTheDocument()
  })

  it('offers Add logo again for a mark that was matched then deleted from the library', () => {
    // The stored assetId is real, but the library no longer has it (so it is
    // not a key in logoUrls either): the slot must be repairable exactly
    // like one that never matched, not silently treated as fine because a
    // now-dangling id is on record.
    const danglingSlot: SlotView = {
      ...graphicSlot,
      brief: {
        type: 'graphic',
        coversText: graphicSlot.brief!.coversText,
        description: 'A counting figure beside the mark that backs it.',
        motion: { kind: 'static' },
        transition: 'cut',
        scene: {
          elements: [
            {
              kind: 'figure',
              align: 'start',
              id: 'f1',
              cell: { col: 0, row: 0, colSpan: 7, rowSpan: 4 },
              value: '$4bn',
              label: 'valuation',
              claimRef: CLAIM,
              color: 'accent',
              enter: { kind: 'count', atMs: 300 },
            },
            {
              kind: 'logo',
              id: 'l1',
              cell: { col: 8, row: 0, colSpan: 4, rowSpan: 4 },
              entity: 'Stability AI',
              enter: { kind: 'rise', atMs: 200 },
              assetId: '01HQ00000000000000000000M9',
            },
          ],
        },
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([danglingSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Add logo for Stability AI' })).toBeInTheDocument()
  })

  it('uploads a mark for a missing logo, then re-resolves the graphic against the library', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const file = new File([new Uint8Array([1, 2, 3, 4])], 'stability.png', { type: 'image/png' })
    const picker = screen.getByLabelText('Choose a logo file for Stability AI')
    await userEvent.upload(picker, file)

    await waitFor(() =>
      expect(finaliseLogoAction).toHaveBeenCalledWith(
        CHANNEL,
        expect.objectContaining({ key: 'k', title: 'Stability AI' }),
      ),
    )
    expect(createLogoUploadAction).toHaveBeenCalledWith(
      CHANNEL,
      expect.objectContaining({ fileType: 'image/png' }),
    )
    await waitFor(() => expect(attachGraphicLogosAction).toHaveBeenCalledWith(PROJECT, SLOT_E))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ title: 'Mark added; the graphic has it now' }),
    )
  })

  it('offers graphic in the format picker, and drafts it like chart and map', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'graphic' }))

    expect(retypeSlotAction).toHaveBeenCalledWith(PROJECT, SLOT_A, 'graphic')
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('Drafting the graphic') }),
    )
  })
})

describe('the graphic card (decision 289)', () => {
  it('shows the intent under the preview', () => {
    const slot = {
      ...graphicSlot,
      brief: { ...graphicSlot.brief!, intent: 'Four billion is the story.' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('Intent: Four billion is the story.')).toBeInTheDocument()
  })

  it('reads the description as the intent of an older graphic', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText(`Intent: ${graphicSlot.brief!.description}`)).toBeInTheDocument()
  })

  it('says why a graphic was not designed, beside Redesign graphic', () => {
    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const slot = {
      ...graphicSlot,
      brief: { ...rest, intent: 'i', designIssue: 'no claim holds $5bn' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('Not designed: no claim holds $5bn')).toBeInTheDocument()
    // Persistent state, not an event: nothing announces it on load.
    expect(screen.queryByRole('alert')).toBeNull()
    // The generic placeholder line would say the wrong thing here.
    expect(slot.status).toBe('placeholder')
    expect(screen.queryByText(/Nothing usable was found/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Redesign graphic' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /^graphic:/ })).toBeNull()
  })

  it('says a graphic is being designed when it has neither scene nor issue', () => {
    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const slot = {
      ...graphicSlot,
      status: 'unresolved',
      brief: { ...rest, intent: 'i' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('Being designed. This card updates when it lands.')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Being designed.')
    expect(screen.queryByText(/Being fetched/)).toBeNull()
  })

  it('says a graphic is being designed when it has neither scene nor issue, on a placeholder too', () => {
    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const slot = { ...graphicSlot, brief: { ...rest, intent: 'i' } } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByText(/Nothing usable was found/)).toBeNull()
  })

  it('lets the redesigning line announce alone while a redesign runs', () => {
    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const slot = {
      ...graphicSlot,
      brief: { ...rest, intent: 'i' },
      retype: { state: 'rebriefing' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.getByText('Claude is redesigning this graphic. This card updates when it lands.'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Being designed/)).toBeNull()
  })

  it('locks the card while a retyped graphic is designed (final review I4)', () => {
    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const slot = {
      ...graphicSlot,
      status: 'unresolved',
      brief: { ...rest, intent: 'i' },
      retype: { state: 'drafting', target: 'graphic' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    // One line announces, the format row's own.
    expect(screen.getByRole('status')).toHaveTextContent(
      'Claude is drafting the graphic. This card updates when it lands.',
    )
    expect(screen.queryByText(/Being designed/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Redesign graphic' })).toBeDisabled()
    const formats = within(screen.getByRole('group', { name: 'Slot format' }))
    expect(formats.getByRole('button', { name: 'AI image' })).toBeDisabled()
  })

  it('does not say the graphic keeps a design it never had', () => {
    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const slot = {
      ...graphicSlot,
      brief: { ...rest, intent: 'i', designIssue: 'old issue' },
      retype: { state: 'rebrief-refused', reason: 'no claim holds $5bn' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('No new design: no claim holds $5bn')).toBeInTheDocument()
    expect(screen.queryByText(/keeps the one it has/)).toBeNull()
  })

  it('offers Redesign graphic, with its own form', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Draft a different brief' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Redesign graphic' }))
    expect(screen.getByLabelText('What should change? (optional)')).toBeInTheDocument()
    expect(
      screen.getByText(
        "The designer starts from this graphic's intent and current design. The steer is used once and not kept.",
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Redesign it' }))
    expect(rebriefSlotAction).toHaveBeenCalledWith(PROJECT, graphicSlot.id, '')
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Redesigning: this card updates when it lands' }),
    )
  })

  it('words a running redesign as a design', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([{ ...graphicSlot, retype: { state: 'rebriefing' } }])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.getByText('Claude is redesigning this graphic. This card updates when it lands.'),
    ).toBeInTheDocument()
  })

  it('words a refused redesign as a design, and says the graphic keeps its own', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([
          {
            ...graphicSlot,
            retype: { state: 'rebrief-refused', reason: 'no claim holds $5bn' },
          },
        ])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.getByText('No new design: no claim holds $5bn The graphic keeps the one it has.'),
    ).toBeInTheDocument()
  })

  it('edits the intent from Edit brief', async () => {
    const slot = {
      ...graphicSlot,
      brief: { ...graphicSlot.brief!, intent: 'Old intent.' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))
    const intent = screen.getByLabelText('Intent')
    await userEvent.clear(intent)
    await userEvent.type(intent, 'New intent.')
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    expect(editBriefAction).toHaveBeenCalledWith(
      PROJECT,
      slot.id,
      expect.objectContaining({ intent: 'New intent.' }),
    )
  })

  it('saves an older graphic with a long description without sending an intent (final review M2)', async () => {
    const description = `${'A counting figure beside the mark. '.repeat(12)}`.slice(0, 400)
    const slot = {
      ...graphicSlot,
      brief: { ...graphicSlot.brief!, description },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))
    // No intent stored: the field may be left empty.
    expect(screen.getByLabelText('Intent')).not.toBeRequired()
    const field = screen.getByLabelText('Visual description')
    await userEvent.type(field, ' More.')
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    expect(editBriefAction).toHaveBeenCalledTimes(1)
    const sent = editBriefAction.mock.calls[0]![2] as Record<string, unknown>
    expect(sent['description']).toBe(`${description} More.`)
    expect(sent).not.toHaveProperty('intent')
  })

  it('sends an older graphic its first intent once the field is changed', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))
    const intent = screen.getByLabelText('Intent')
    await userEvent.clear(intent)
    await userEvent.type(intent, 'Four billion is the story.')
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }))
    expect(editBriefAction).toHaveBeenCalledWith(
      PROJECT,
      graphicSlot.id,
      expect.objectContaining({ intent: 'Four billion is the story.' }),
    )
  })

  it('requires the intent on a graphic that has one', async () => {
    const slot = {
      ...graphicSlot,
      brief: { ...graphicSlot.brief!, intent: 'Old intent.' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))
    expect(screen.getByLabelText('Intent')).toBeRequired()
    expect(screen.getByLabelText('Intent')).toHaveAttribute('maxLength', '300')
  })

  it('offers Play graphic on a designed graphic, and not on an undesigned one', async () => {
    const { unmount } = render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Play graphic' })).toBeInTheDocument()
    unmount()

    const { scene: _scene, ...rest } = graphicSlot.brief as Record<string, unknown>
    const undesigned = { ...graphicSlot, brief: { ...rest, intent: 'i' } } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([undesigned])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Play graphic' })).toBeNull()
  })

  it('swaps the thumbnail for the player while playing, and back on Close player', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([graphicSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('img', { name: /^graphic:/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Play graphic' }))
    expect(await screen.findByTestId('player-frame')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /^graphic:/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Close player' }))
    expect(screen.getByRole('img', { name: /^graphic:/ })).toBeInTheDocument()
  })

  it('keeps the other types on the old wording', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Redesign graphic' })).toBeNull()
    expect(
      screen.getAllByRole('button', { name: 'Draft a different brief' }).length,
    ).toBeGreaterThan(0)
  })
})

describe('a design written as code (decision 295)', () => {
  /** Plain JS, so the source is its own compiled form. */
  const CODE_SOURCE =
    "function Graphic(props) { return React.createElement('p', null, props.logos['Acme'] ? 'Acme' : 'none') }"
  const CODE = {
    version: 1 as const,
    source: CODE_SOURCE,
    compiled: CODE_SOURCE,
    title: 'Four billion, counted up',
    facts: [{ text: '4', claimId: CLAIM }],
    words: [{ text: 'four', atMs: 300 }],
    durationMs: 6000,
  }
  const { scene: _scene, ...unscened } = graphicSlot.brief as Record<string, unknown>
  const codedGraphic = {
    ...graphicSlot,
    status: 'resolved',
    brief: { ...unscened, intent: 'Four billion is the story.', code: CODE },
  } as SlotView
  const codedChart = {
    ...chartSlot,
    brief: { ...chartSlot.brief!, code: { ...CODE, title: 'The fall, in nine days' } },
  } as SlotView
  const chartSeries = (chartSlot.brief as Extract<ShotBrief, { type: 'chart' }>).series

  it('shows a coded graphic by its title and its own still, with Play and no SVG preview', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([codedGraphic])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('Four billion, counted up')).toBeInTheDocument()
    expect(await screen.findByTestId('graphic-code-still')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Play graphic' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Redesign graphic' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /^graphic:/ })).toBeNull()
    expect(screen.queryByText(/Being designed/)).toBeNull()
    // The chips are the claims the code's facts cite.
    expect(screen.getByTitle(CLAIM)).toHaveTextContent('claim 1')
  })

  it("shows the designer's concept and storyboard under the title on a graphic and a chart (decision 388)", async () => {
    const plan = { concept: 'the count is the story', storyboard: ['0.3 s the figure counts up'] }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([
          {
            ...codedGraphic,
            brief: { ...codedGraphic.brief!, code: { ...CODE, ...plan } },
          } as SlotView,
          {
            ...codedChart,
            brief: {
              ...codedChart.brief!,
              code: { ...CODE, title: 'The fall', concept: 'the floor gives way' },
            },
          } as SlotView,
        ])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('the count is the story')).toBeInTheDocument()
    expect(screen.getByText('the floor gives way')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show storyboard (1)' }))
    expect(screen.getByText('0.3 s the figure counts up')).toBeVisible()
  })

  it('hands the still every mark in the library, keyed by title, whatever the code reads (ruling 5)', async () => {
    const slot = {
      ...codedGraphic,
      logoUrls: { A1: 'https://r2.example/acme.png', A2: 'https://r2.example/globex.png' },
      logoMarks: {
        A1: { title: 'Acme', width: 400, height: 200 },
        A2: { title: 'Globex', width: 300, height: 300 },
      },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await screen.findByTestId('graphic-code-still')
    // The code reads only Acme; it is handed Globex too, as the dry run and the render hand it.
    expect(stillProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        code: CODE,
        logos: {
          Acme: { assetId: 'A1', url: 'https://r2.example/acme.png', width: 400, height: 200 },
          Globex: { assetId: 'A2', url: 'https://r2.example/globex.png', width: 300, height: 300 },
        },
      }),
    )
  })

  it('plays the code when the brief still carries the scene it replaced', async () => {
    const slot = {
      ...graphicSlot,
      brief: { ...graphicSlot.brief!, code: CODE },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('img', { name: /^graphic:/ })).toBeNull()
    // The old scene's missing mark is not asked for: the code draws the card now.
    expect(screen.queryByRole('button', { name: /^Add logo for/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Play graphic' }))
    expect(await screen.findByTestId('player-frame')).toHaveAttribute('data-design', 'code')
  })

  it('shows a coded chart by its title and still, with Play chart and Redesign chart', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([codedChart])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('The fall, in nine days')).toBeInTheDocument()
    expect(await screen.findByTestId('graphic-code-still')).toBeInTheDocument()
    expect(stillProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { series: chartSeries, takeaway: 'From €104 to €1.28 in nine days.' },
      }),
    )
    expect(screen.queryByRole('img', { name: /line chart/ })).toBeNull()
    expect(screen.getByText('From €104 to €1.28 in nine days.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Redesign chart' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Draft a different brief' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Play chart' }))
    expect(await screen.findByTestId('player-frame')).toHaveAttribute('data-design', 'code')
  })

  it('says why a chart was not designed, and keeps the chart it renders', () => {
    const slot = {
      ...chartSlot,
      brief: { ...chartSlot.brief!, designIssue: 'no claim holds 7bn' },
    } as SlotView
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([slot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText('Not designed: no claim holds 7bn')).toBeInTheDocument()
    // Persistent state, not an event: nothing announces it on load.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('img', { name: /line chart/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Play chart' })).toBeNull()
  })

  it('redesigns a chart from its own form', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([chartSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Redesign chart' }))
    expect(screen.getByLabelText('What should change? (optional)')).toBeInTheDocument()
    expect(
      screen.getByText(
        "The designer starts from this chart's data and its current design, if it has one. The steer is used once and not kept.",
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Redesign it' }))
    expect(rebriefSlotAction).toHaveBeenCalledWith(PROJECT, chartSlot.id, '')
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Redesigning: this card updates when it lands' }),
    )
  })

  it('words a running chart redesign as a design', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([{ ...chartSlot, retype: { state: 'rebriefing' } }])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.getByText('Claude is redesigning this chart. This card updates when it lands.'),
    ).toBeInTheDocument()
  })

  it('words a refused chart redesign as a design, and says the chart keeps its own', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([
          { ...chartSlot, retype: { state: 'rebrief-refused', reason: 'no claim holds 7bn' } },
        ])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.getByText('No new design: no claim holds 7bn The chart keeps the one it has.'),
    ).toBeInTheDocument()
  })
})

describe('the plan phase (staged-visuals design)', () => {
  const plannedStock: SlotView = {
    ...stockSlot,
    status: 'unresolved',
    candidates: [],
    extraCandidates: 0,
    rightsMissing: false,
    needsFetch: true,
  }
  const plannedStill: SlotView = {
    ...stockSlot,
    id: SLOT_B,
    type: 'still',
    status: 'unresolved',
    candidates: [],
    extraCandidates: 0,
    rightsMissing: false,
    needsFetch: true,
    stillEstimateUsd: 0.07,
    brief: {
      type: 'still',
      coversText: 'By June, the auditors could not find the money.',
      description: 'Deserted open-plan office at dusk.',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: 'Deserted office at dusk, painterly.',
    },
  }

  function planModel() {
    return model([plannedStock, plannedStill], {
      phase: 'plan',
      toFetch: 2,
      stillsToFetch: 1,
      fetchEstimateUsd: 0.08,
    })
  }

  it('offers one Fetch visuals button carrying the count and the price, behind a confirm', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={planModel()}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    // Nothing is "being fetched" during plan review — the chip says planned.
    expect(screen.getAllByText('planned')).toHaveLength(2)
    expect(screen.queryByText(/Being fetched/)).not.toBeInTheDocument()

    await userEvent.click(
      screen.getByRole('button', { name: /Fetch visuals · 2 slots · est\. \$0\.08/ }),
    )
    expect(approvePlanAction).not.toHaveBeenCalled()
    expect(screen.getByText(/generates 1 AI image at est\. \$0\.08/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Fetch now$/ }))
    expect(approvePlanAction).toHaveBeenCalledWith(PROJECT)
  })

  it('offers the re-plan beside the fetch, naming the slots it discards', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={planModel()}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    // Both spends sit in one row: fetch this plan, or plan again.
    expect(screen.getByRole('button', { name: /Fetch visuals/ })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /Re-plan shot list · ≈\$0\.15/ }))
    expect(replanShotsAction).not.toHaveBeenCalled()
    expect(screen.getByText(/planned again from the saved direction/)).toBeInTheDocument()
    // The per-shot model choices go with the briefs, and the copy says so.
    expect(screen.getByText(/image model you picked per shot is discarded/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Re-plan now$/ }))
    expect(replanShotsAction).toHaveBeenCalledWith(PROJECT)
  })

  it('offers Fix these N slots behind a confirm, naming how many become stills', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={{ ...planModel(), repair: { slots: 3, becomeStills: 1, chapters: 2 } }}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: /Fix these 3 slots · ≈\$0\.06 · 1 becomes a still/ }),
    )
    expect(repairPlanAction).not.toHaveBeenCalled()
    expect(screen.getByText(/one call per chapter \(2\)/)).toBeInTheDocument()
    expect(screen.getByText(/1 becomes a generated still/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Fix now$/ }))
    expect(repairPlanAction).toHaveBeenCalledWith(PROJECT)
  })

  it('shows no Fix button when nothing is flagged', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={planModel()}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: /Fix these/ })).not.toBeInTheDocument()
  })

  it('re-types a slot through the format picker — the suggestion is not a lock', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={planModel()}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const pickers = screen.getAllByRole('group', { name: 'Slot format' })
    const first = pickers[0]!
    // The current type is pressed and disabled; the others are one click.
    expect(within(first).getByRole('button', { name: 'stock' })).toBeDisabled()
    // The picker speaks the decision-214 names, never the wire ids.
    expect(within(first).getByRole('button', { name: 'real footage' })).toBeInTheDocument()
    expect(within(first).getByRole('button', { name: 'AI image' })).toBeInTheDocument()
    expect(within(first).queryByRole('button', { name: 'archival' })).not.toBeInTheDocument()
    expect(within(first).queryByRole('button', { name: 'still' })).not.toBeInTheDocument()
    await userEvent.click(within(first).getByRole('button', { name: 'map' }))
    expect(retypeSlotAction).toHaveBeenCalledWith(PROJECT, SLOT_A, 'map')
  })

  it('asks which article a headline would quote, and never guesses one', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const picker = screen.getByRole('group', { name: 'Slot format' })
    const button = within(picker).getByRole('button', { name: 'news headline' })

    // The format is not re-typed by pressing it: the card cannot know which
    // article, and no model may choose one (decision 257).
    await userEvent.click(button)
    expect(retypeSlotAction).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('aria-expanded', 'true')

    const chooser = screen.getByRole('group', { name: 'Which article this card quotes' })
    expect(within(chooser).getByText(/The escrow accounts never existed/)).toBeInTheDocument()
    expect(within(chooser).getByText('The Financial Record')).toBeInTheDocument()

    await userEvent.click(within(chooser).getAllByRole('button', { name: 'Quote this' })[0]!)
    expect(retypeToHeadlineAction).toHaveBeenCalledWith(PROJECT, SLOT_A, CLAIM)
    // It took, so the chooser closes on its own.
    await waitFor(() =>
      expect(
        screen.queryByRole('group', { name: 'Which article this card quotes' }),
      ).not.toBeInTheDocument(),
    )
  })

  /**
   * Decision 298: a claim with no address is still offered; the owner pastes
   * the page it comes from (a paper, a report) and the card quotes that.
   */
  it('lets the owner paste the address of a source a claim lacks, and quotes it', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'news headline' }))
    const chooser = screen.getByRole('group', { name: 'Which article this card quotes' })
    expect(within(chooser).getByText(/latent diffusion paper/)).toBeInTheDocument()

    const quote = within(chooser).getByRole('button', { name: 'Quote this with the address' })
    expect(quote).toBeDisabled()
    const address = within(chooser).getByRole('textbox', { name: 'Source address' })
    await userEvent.type(address, 'https://arxiv.org/abs/2112.10752')
    expect(quote).toBeEnabled()
    await userEvent.click(quote)
    expect(retypeToHeadlineAction).toHaveBeenCalledWith(
      PROJECT,
      SLOT_A,
      '01HQ00000000000000000000AC',
      'https://arxiv.org/abs/2112.10752',
    )
  })

  it('says so when the dossier carries no news claim, instead of offering nothing', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot], { articleClaims: [] })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'news headline' }))
    const chooser = screen.getByRole('group', { name: 'Which article this card quotes' })
    expect(chooser).toHaveTextContent(/no claim in this project’s dossier has one behind it/)
    expect(within(chooser).queryByRole('button', { name: 'Quote this' })).not.toBeInTheDocument()
    expect(retypeToHeadlineAction).not.toHaveBeenCalled()
  })

  it('re-points a headline card at a different article', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([headlineSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const picker = screen.getByRole('group', { name: 'Slot format' })
    const button = within(picker).getByRole('button', { name: 'news headline' })

    // The deliberate exception to "the current format's button is disabled":
    // on a headline slot this button does not change the format, it changes
    // which article is quoted, which is the only way to change it at all.
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(button).toBeEnabled()
    await userEvent.click(button)

    const chooser = screen.getByRole('group', { name: 'Which article this card quotes' })
    // The article it already quotes is marked, not offered again.
    expect(within(chooser).getByText('quoted now')).toBeInTheDocument()
    const offers = within(chooser).getAllByRole('button', { name: 'Quote this' })
    expect(offers).toHaveLength(1)

    await userEvent.click(offers[0]!)
    expect(retypeToHeadlineAction).toHaveBeenCalledWith(PROJECT, SLOT_D, ARTICLE_CLAIMS[1]!.id)
  })

  it('keeps the chooser open when the save is refused, so the pick is not lost', async () => {
    retypeToHeadlineAction.mockResolvedValue({ ok: false, error: 'That claim has no article.' })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'news headline' }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Quote this' })[0]!)

    expect(
      screen.getByRole('group', { name: 'Which article this card quotes' }),
    ).toBeInTheDocument()
  })

  it('edits just save during plan review, and the per-slot fetch is offered', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={planModel()}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    // The board-phase wording promises a re-fetch; the plan must not.
    expect(screen.queryByRole('button', { name: /Edit brief & re-fetch/ })).not.toBeInTheDocument()
    const editButtons = screen.getAllByRole('button', { name: 'Edit brief' })
    await userEvent.click(editButtons[0]!)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(editBriefAction).toHaveBeenCalled()
    expect(refetchSlotAction).not.toHaveBeenCalled()

    // A single risky slot can be tried before committing to the lot.
    await userEvent.click(screen.getByRole('button', { name: 'Fetch this slot · ≈$0.07' }))
    expect(refetchSlotAction).toHaveBeenCalledWith(PROJECT, SLOT_B, 'Fetched early from the plan')
  })

  it('keeps the picker on the board phase too, with the re-fetch wording back', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('group', { name: 'Slot format' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit brief & re-fetch' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Fetch visuals/ })).not.toBeInTheDocument()
  })

  it('says the model is drafting a chart, and holds the picker until it lands', () => {
    const drafting: SlotView = { ...plannedStock, retype: { state: 'drafting', target: 'chart' } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([drafting], { phase: 'plan', toFetch: 1, stillsToFetch: 0 })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent(/drafting the chart series and claim refs/)
    // And it is the CHART sentence, not the else branch of a two-way ternary.
    expect(screen.getByRole('status')).not.toHaveTextContent(/map locations/)
    // Every format button waits — a second re-type racing the draft would
    // write over whichever finished last.
    const picker = screen.getByRole('group', { name: 'Slot format' })
    for (const button of within(picker).getAllByRole('button')) {
      expect(button).toBeDisabled()
    }
  })

  it('asks for a different brief, with an optional steer', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'Draft a different brief' })[0]!)
    // The steer is optional, so the form must submit empty (decision 258).
    await userEvent.click(screen.getByRole('button', { name: 'Draft it' }))
    expect(rebriefSlotAction).toHaveBeenCalledWith(PROJECT, SLOT_A, '')
  })

  it('sends what the owner typed, and says the steer is not kept', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getAllByRole('button', { name: 'Draft a different brief' })[0]!)
    const form = screen.getByLabelText(/What are you picturing/)
    await userEvent.type(form, 'People, not another empty room.')
    // The one-off nature is on the form, not discovered later when a re-plan
    // wipes the result.
    expect(screen.getByText(/used once and not kept/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Draft it' }))
    expect(rebriefSlotAction).toHaveBeenCalledWith(
      PROJECT,
      SLOT_A,
      'People, not another empty room.',
    )
  })

  it('never offers a headline card a new brief — its words are the article’s', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([headlineSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.queryByRole('button', { name: 'Draft a different brief' }),
    ).not.toBeInTheDocument()
  })

  it('says a new brief is being drafted, and holds the card while it is', () => {
    const drafting: SlotView = { ...stockSlot, retype: { state: 'rebriefing' } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([drafting])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('status')).toHaveTextContent(/drafting a new brief/)
    // Not the re-type sentence, which would name a format nobody asked about.
    expect(screen.getByRole('status')).not.toHaveTextContent(/map locations/)
    const picker = screen.getByRole('group', { name: 'Slot format' })
    for (const button of within(picker).getAllByRole('button')) {
      expect(button).toBeDisabled()
    }
  })

  it('shows a refused re-brief in the model’s words, keeping the brief it has', async () => {
    const refused: SlotView = {
      ...stockSlot,
      retype: { state: 'rebrief-refused', reason: 'This beat has only one honest image.' },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([refused])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(/only one honest image/)
    expect(alert).toHaveTextContent(/keeps the one it has/)
    await userEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }))
    expect(dismissRetypeAction).toHaveBeenCalledWith(PROJECT, SLOT_A)
  })

  // Decision 277: a Fix that did not clear a slot says why on its card.
  it('shows what the Fix did to a slot it did not clear, until it is dismissed', async () => {
    const noted: SlotView = {
      ...stockSlot,
      retype: { state: 'fix-note', note: 'Fix kept this brief: the answer changed its format.' },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([noted])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const note = screen.getByText('Fix kept this brief: the answer changed its format.')
    const box = note.closest('div')!
    await userEvent.click(within(box).getByRole('button', { name: 'Dismiss' }))
    expect(dismissRetypeAction).toHaveBeenCalledWith(PROJECT, SLOT_A)
    // The note holds no button: it is a report, not a model at work. The
    // Dismiss press itself holds the card until its refresh lands, then lets go.
    const picker = screen.getByRole('group', { name: 'Slot format' })
    await waitFor(() =>
      expect(
        within(picker)
          .getAllByRole('button')
          .some((button) => !button.hasAttribute('disabled')),
      ).toBe(true),
    )
  })

  it('lists what Fix cannot clear apart from the craft notes', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([plannedStock], {
          phase: 'plan',
          toFetch: 1,
          stillsToFetch: 0,
          warnings: ['this is the third "wide" shot in a row; use a different shot size (slot 2)'],
          decisions: ['no brief depicts Sean Parker, so their photographs are never sent'],
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('list', { name: 'Craft notes' })).toHaveTextContent(/third "wide"/)
    const decide = screen.getByRole('list', { name: 'For you to decide' })
    expect(decide).toHaveTextContent(/Sean Parker/)
    expect(decide).not.toHaveTextContent(/third "wide"/)
  })

  it('names the format it is drafting, whatever the format is', () => {
    // The bug this replaces (2026-09-18): a two-way ternary made every target
    // that was not a chart announce "map locations", so a headline re-type
    // said the wrong thing on the way to failing.
    const plan = { phase: 'plan', toFetch: 1, stillsToFetch: 0 } as const
    const drafting: SlotView = { ...plannedStock, retype: { state: 'drafting', target: 'map' } }
    const { rerender } = render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([drafting], plan)}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(/drafting the map locations/)

    const stale: SlotView = { ...plannedStock, retype: { state: 'drafting', target: 'headline' } }
    rerender(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stale], plan)}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('status')).toHaveTextContent(/drafting the news headline brief/)
    expect(screen.getByRole('status')).not.toHaveTextContent(/map locations/)
  })

  it('shows a refusal with the model’s reason, dismissable, keeping the old brief', async () => {
    const refused: SlotView = {
      ...plannedStock,
      retype: {
        state: 'refused',
        target: 'chart',
        reason: 'The claims contain no usable numbers.',
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([refused], { phase: 'plan', toFetch: 1, stillsToFetch: 0 })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Could not re-type to chart')
    expect(alert).toHaveTextContent('The claims contain no usable numbers.')
    // The slot still offers its old format's actions — nothing was lost.
    expect(screen.getByRole('group', { name: 'Slot format' })).toBeInTheDocument()

    await userEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }))
    expect(dismissRetypeAction).toHaveBeenCalledWith(PROJECT, SLOT_A)
  })

  it("puts the book's notices on the Direction card and no other subject's (decision 293)", () => {
    const notice = (over: Partial<Notice>): Notice => ({
      id: '01J0000000000000000000000N',
      projectId: PROJECT,
      subject: 'direction',
      subjectId: null,
      kind: 'trimmed',
      message: 'Trimmed to fit: the visual thesis.',
      createdAt: new Date('2026-10-09T10:00:00Z'),
      ...over,
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={planModel()}
        colors={COLORS}
        brand={BRAND}
        notices={[
          notice({}),
          notice({
            id: '01J0000000000000000000000P',
            subject: 'dossier',
            kind: 'dropped',
            message: 'Dropped claim 37: its text ran over 1,000 characters.',
          }),
          notice({
            id: '01J0000000000000000000000Q',
            subject: 'slot',
            subjectId: 'gone',
            kind: 'stopped',
            message: 'The retype stopped.',
          }),
        ]}
      />,
    )
    expect(screen.getByText('Trimmed to fit: the visual thesis.')).toBeInTheDocument()
    expect(screen.queryByText(/Dropped claim 37/)).not.toBeInTheDocument()
    expect(screen.queryByText('The retype stopped.')).not.toBeInTheDocument()
  })
})

describe('a refused still (decision 252)', () => {
  const refused: SlotView = {
    ...stockSlot,
    id: SLOT_C,
    type: 'still',
    status: 'placeholder',
    candidates: [],
    extraCandidates: 0,
    rightsMissing: false,
    needsFetch: true,
    brief: {
      type: 'still',
      coversText: 'Braun took the stage.',
      description: 'The chief executive at the results presentation.',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: 'Markus Braun at a podium.',
      depicts: ['Markus Braun'],
    },
    refusal: { reason: 'google: blocked the prompt (SAFETY)', at: '2026-09-14T00:00:00.000Z' },
  }

  it('offers Redirect the scene and Upload a real image, with the depiction brief', async () => {
    redirectSceneAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([refused])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const card = screen.getByRole('group', { name: 'Refused by the image model' })
    expect(within(card).getByText(/declined this person: google: blocked/)).toBeInTheDocument()
    expect(within(card).getByText(/Showing Markus Braun\./)).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: /Upload/ })).toBeInTheDocument()
    // The generic "nothing usable" line yields to the refusal.
    expect(screen.queryByText(/Nothing usable was found/)).toBeNull()

    await userEvent.click(within(card).getByRole('button', { name: /Redirect the scene/ }))
    expect(redirectSceneAction).toHaveBeenCalledWith(PROJECT, SLOT_C)
  })

  it('says when the app held the prompt back itself (decision 574)', () => {
    const held: SlotView = {
      ...refused,
      refusal: {
        reason: 'Markus Braun is a real person, and this film never draws them',
        at: '2026-12-25T00:00:00.000Z',
        withheld: true,
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([held])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const card = screen.getByRole('group', { name: 'Not drawn' })
    expect(
      within(card).getByText(/^Not sent to the image model: Markus Braun is/),
    ).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: /Redirect the scene/ })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: /Upload/ })).toBeInTheDocument()
  })

  describe('painting the person as a cast member (decision 589)', () => {
    const held = (paintable: SlotView['paintable']): SlotView => ({
      ...refused,
      refusal: {
        reason: 'Thomas Gilovich is a real person, and this film never draws them',
        at: '2026-12-25T00:00:00.000Z',
        withheld: true,
      },
      paintable,
    })
    const card = (slot: SlotView) => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([slot])}
          colors={COLORS}
          brand={BRAND}
        />,
      )
      return within(screen.getByRole('group', { name: 'Not drawn' }))
    }

    it('offers it with its cost, and says the face is made up', async () => {
      paintRealPersonAction.mockResolvedValue({ ok: true })
      const box = card(held({ name: 'Thomas Gilovich', hasPortrait: false, estimateUsd: 0.28 }))
      expect(box.getByText(/Without a photo the painted face is made up/)).toBeInTheDocument()
      await userEvent.click(
        box.getByRole('button', { name: 'Paint Thomas Gilovich as a cast member · ≈$0.28' }),
      )
      expect(paintRealPersonAction).toHaveBeenCalledWith(PROJECT, SLOT_C)
      expect(box.getByRole('button', { name: /Redirect the scene/ })).toBeInTheDocument()
      expect(box.getByRole('button', { name: /Upload/ })).toBeInTheDocument()
    })

    it('says the portrait exists once it does, with no price where nothing is bought', () => {
      const box = card(held({ name: 'Thomas Gilovich', hasPortrait: true, estimateUsd: 0 }))
      expect(
        box.getByRole('button', { name: "Show Thomas Gilovich's painted portrait here" }),
      ).toBeInTheDocument()
    })

    it('is not offered where the film has nobody to paint', () => {
      expect(card(held(null)).queryByRole('button', { name: /Paint/ })).toBeNull()
    })
  })
})

describe('the model select on a shot (decision 264)', () => {
  const stillSlot: SlotView = {
    ...stockSlot,
    id: SLOT_B,
    type: 'still',
    brief: {
      type: 'still',
      coversText: 'The trading floor, 1995.',
      description: 'CRT monitors, cigarette smoke.',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: '1995 trading floor',
    },
    candidates: [],
    extraCandidates: 0,
    rightsMissing: false,
    route: null,
    derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  }

  it('offers a model select on a still card, and changing it calls the action', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stillSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    const select = screen.getByLabelText('Image model') as HTMLSelectElement
    expect(select.tagName).toBe('SELECT')
    expect(within(select).getByText('Planned default (Gemini 3 Pro Image)')).toBeInTheDocument()
    expect(within(select).getByText('Gemini 3.1 Flash Image')).toBeInTheDocument()
    expect(within(select).getByText('FLUX.1 dev')).toBeInTheDocument()
    // The groups read as the providers are written, not as they are keyed.
    expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
      'Google',
      'fal.ai',
    ])

    await userEvent.selectOptions(select, 'fal:fal-ai/flux/dev')
    expect(setSlotRouteAction).toHaveBeenCalledWith(PROJECT, SLOT_B, {
      provider: 'fal',
      model: 'fal-ai/flux/dev',
    })
    expect(toast).toHaveBeenCalledWith({ title: 'Model changed; re-fetch this shot to buy it' })
  })

  it('shows the stored route when there is one', async () => {
    const routed: SlotView = { ...stillSlot, route: { provider: 'fal', model: 'fal-ai/flux/dev' } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([routed])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    const select = screen.getByLabelText('Image model') as HTMLSelectElement
    expect(select.value).toBe('fal:fal-ai/flux/dev')
  })

  it('marks the plan’s own choice as the default', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stillSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    const select = screen.getByLabelText('Image model') as HTMLSelectElement
    expect(select.value).toBe('')
    expect(screen.getByText('Planned default (Gemini 3 Pro Image)')).toBeInTheDocument()
  })

  it('a chart card has no model select', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([chartSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    expect(screen.queryByLabelText('Image model')).toBeNull()
  })

  it('offers a live model the server listed (decision 288)', async () => {
    const live = {
      ...model([stillSlot]),
      stillModelOptions: [
        ...STILL_OPTIONS,
        { provider: 'fal' as const, id: 'fal-ai/mock-flux', label: 'Mock FLUX' },
      ],
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={live}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    const select = screen.getByLabelText('Image model') as HTMLSelectElement
    expect(within(select).getByText('Mock FLUX')).toBeInTheDocument()
  })

  describe('a model kept only because a route holds it', () => {
    const dropped = {
      provider: 'google' as const,
      id: 'gemini-8-flash-image',
      label: 'gemini-8-flash-image (no longer listed)',
      routedOnly: true as const,
    }
    const withDropped = (slot: SlotView) => ({
      ...model([slot]),
      stillModelOptions: [...STILL_OPTIONS, dropped],
    })

    it('shows on the slot routed at it', async () => {
      const routed: SlotView = {
        ...stillSlot,
        route: { provider: 'google', model: 'gemini-8-flash-image' },
      }
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={withDropped(routed)}
          colors={COLORS}
          brand={BRAND}
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

      const select = screen.getByLabelText('Image model') as HTMLSelectElement
      expect(select.value).toBe('google:gemini-8-flash-image')
      expect(
        within(select).getByText('gemini-8-flash-image (no longer listed)'),
      ).toBeInTheDocument()
    })

    it('is not offered to any other slot', async () => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={withDropped(stillSlot)}
          colors={COLORS}
          brand={BRAND}
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

      const select = screen.getByLabelText('Image model') as HTMLSelectElement
      expect(within(select).queryByText('gemini-8-flash-image (no longer listed)')).toBeNull()
    })
  })
})

describe('the board edits the scene and shows the prompt sent (decision 287)', () => {
  const promptSentSlot: SlotView = {
    ...stockSlot,
    id: SLOT_B,
    type: 'still',
    brief: {
      type: 'still',
      coversText: 'The trading floor, 1995.',
      description: 'CRT monitors, cigarette smoke.',
      motion: { kind: 'static' },
      transition: 'cut',
      // A stored prompt still carrying the legacy house line: `scene` is what
      // it reads with that stripped back out.
      prompt:
        'A desk. An available-light documentary photograph, warm film grain; muted ' +
        'documentary colour grade anchored on #111111 and #eeeeee against #222222; ' +
        'sombre, photographic realism.',
    },
    candidates: [],
    extraCandidates: 0,
    rightsMissing: false,
    route: null,
    derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
    scene: 'A desk.',
    promptSent:
      'A desk.\n\nAn available-light documentary photograph: light from the scene’s own ' +
      'sources, surfaces showing ordinary daily use, people caught candid and mid-moment, ' +
      'never posing or acting for the camera.',
  }

  it('edits the scene and shows the prompt sent, read-only', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([promptSentSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    expect(screen.getByLabelText('Scene')).toHaveValue('A desk.')
    expect(screen.queryByLabelText('Generation prompt')).toBeNull()

    await userEvent.click(screen.getByText('Prompt sent to the model'))
    expect(screen.getByText(/An available-light documentary photograph:/)).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(editBriefAction).toHaveBeenCalledWith(
      PROJECT,
      SLOT_B,
      expect.objectContaining({ prompt: 'A desk.' }),
    )
  })

  it('says under the prompt when the routed model draws without the style picture', async () => {
    const note =
      "Drawn without the channel's style picture: Gemini 2.5 Flash Image takes none. " +
      'Route stills at Gemini 3 Pro Image in Settings, Models.'
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([{ ...promptSentSlot, styleNote: note }])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))
    expect(screen.getByText(note)).toBeVisible()
  })

  it('shows no style note when the picture travels', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([promptSentSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))
    expect(screen.queryByText(/Drawn without the channel's style picture/)).toBeNull()
  })

  it('has nothing to disclose when the slot carries no prompt preview yet', async () => {
    const noPreview: SlotView = { ...promptSentSlot, promptSent: null }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([noPreview])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /Edit brief/ }))

    expect(screen.queryByText('Prompt sent to the model')).toBeNull()
  })
})

describe('the headline card (decision 257)', () => {
  it('shows what the article said, and where each field came from', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([headlineSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const card = screen.getByLabelText('Headline card preview')
    expect(within(card).getByText('The Financial Record')).toBeTruthy()
    expect(within(card).getByText('2023-03-14')).toBeTruthy()
    expect(within(card).getByText('By Elena Marsh')).toBeTruthy()
    // The marker splits the headline, so it is rendered in pieces.
    expect(within(card).getByText('$1.9 billion')).toBeTruthy()

    const provenance = screen.getByLabelText('Where each field came from')
    expect(within(provenance).getByText(/headline . from the article/)).toBeTruthy()
    // A guess must read as a guess.
    expect(within(provenance).getByText(/date . guessed from the domain/)).toBeTruthy()
  })

  it('asks for the fields when the publisher would not say', () => {
    const unread: SlotView = {
      ...headlineSlot,
      status: 'placeholder',
      article: {
        url: headlineSlot.article?.url ?? '',
        outlet: null,
        headline: null,
        author: null,
        publishedAt: null,
        description: null,
        provenance: {},
        status: 'failed',
        failureReason: 'The publisher returned 403',
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([unread])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(/The publisher returned 403/)).toBeTruthy()
    expect(screen.getByText(/Open it and fill these in/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Fill these in' })).toBeTruthy()
  })

  // Decision 280: a card whose claim names only a front page asks for the article.
  it("asks for the article's address when the source is a front page", async () => {
    const user = userEvent.setup()
    setHeadlineArticleAction.mockResolvedValue({ ok: true })
    const front: SlotView = {
      ...headlineSlot,
      status: 'placeholder',
      article: {
        ...headlineSlot.article!,
        url: 'https://semafor.com',
        headline: null,
        publishedAt: null,
        status: 'failed',
        failureReason:
          "This source is the site's front page, not an article, so it has no headline or date to read.",
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([front])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('link', { name: "Open the site's front page" })).toBeTruthy()
    const form = screen.getByRole('form', { name: "The article's address" })
    await user.type(
      within(form).getByRole('textbox'),
      'https://www.semafor.com/article/10/2023/stability-ai-cash',
    )
    await user.click(within(form).getByRole('button', { name: 'Use this article' }))
    await waitFor(() =>
      expect(setHeadlineArticleAction).toHaveBeenCalledWith(
        PROJECT,
        headlineSlot.id,
        'https://www.semafor.com/article/10/2023/stability-ai-cash',
      ),
    )
  })

  // Decision 280: a card with a headline but no date said nothing at all.
  it('says what a placeholder card still needs, even when it has a headline', () => {
    const undated: SlotView = {
      ...headlineSlot,
      status: 'placeholder',
      article: { ...headlineSlot.article!, publishedAt: null },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([undated])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByText(/stays a placeholder until it has the date/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Fill these in' })).toBeTruthy()
  })

  it('saves a correction, the marker phrase and the standfirst together', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([headlineSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Correct the details' }))
    const byline = screen.getByLabelText('Byline')
    await user.clear(byline)
    await user.type(byline, 'Tom Vieira')
    await user.click(screen.getByLabelText('Show the standfirst on the card'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(saveHeadlineAction).toHaveBeenCalled())
    const [, slotId, input] = saveHeadlineAction.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ]
    expect(slotId).toBe(SLOT_D)
    expect(input).toMatchObject({
      author: 'Tom Vieira',
      headline: 'Auditors cannot find the $1.9 billion the company says it holds',
      emphasis: '$1.9 billion',
      showDeck: true,
    })
  })

  it('re-reads the article on request', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([headlineSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Re-fetch' }))
    await waitFor(() => expect(refetchArticleAction).toHaveBeenCalledWith(PROJECT, SLOT_D))
  })
})

describe('reusing a shot (decision 261)', () => {
  const placeholder: SlotView = {
    ...stockSlot,
    id: SLOT_C,
    status: 'placeholder',
    startMs: 12000,
    brief: {
      ...stockSlot.brief!,
      coversText: 'The trail led to Manila.',
      description: 'A courtroom sketch nothing free will ever have.',
    } as SlotView['brief'],
    candidates: [],
    extraCandidates: 0,
    rightsMissing: false,
    needsFetch: true,
  }

  it('offers the film’s other shots to a picture card, with their distance, and links on Use this', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, placeholder])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const card = document.getElementById(`slot-${SLOT_C}`)!
    await user.click(within(card).getByRole('button', { name: 'Use an existing shot' }))

    const picker = within(card).getByRole('group', { name: 'Shots to reuse' })
    expect(within(picker).getByRole('group', { name: 'Shot at 0:00' })).toBeInTheDocument()
    expect(
      within(picker).getByText(/By June, the auditors could not find the money/),
    ).toBeInTheDocument()
    expect(within(picker).getByText('12 s earlier')).toBeInTheDocument()
    expect(within(picker).getByText('plays within a minute of this slot')).toBeInTheDocument()

    await user.click(within(picker).getByRole('button', { name: 'Use this' }))
    await waitFor(() =>
      expect(reuseSlotShotAction).toHaveBeenCalledWith(PROJECT, SLOT_C, SLOT_A, 'a1'),
    )
    expect(toast).toHaveBeenCalledWith({ title: 'Now showing the shot from 0:00' })
  })

  it('before Fetch offers the link without a picture, and says Fetch will copy', async () => {
    const user = userEvent.setup()
    const plannedStock: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      needsFetch: true,
    }
    const plannedTarget: SlotView = { ...placeholder, status: 'unresolved' }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([plannedStock, plannedTarget], { phase: 'plan', toFetch: 2 })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const card = document.getElementById(`slot-${SLOT_C}`)!
    await user.click(within(card).getByRole('button', { name: 'Use an existing shot' }))
    await user.click(within(card).getByRole('button', { name: 'Use whatever this slot chooses' }))
    await waitFor(() =>
      expect(reuseSlotShotAction).toHaveBeenCalledWith(PROJECT, SLOT_C, SLOT_A, undefined),
    )
    expect(toast).toHaveBeenCalledWith({
      title: 'Linked. Fetch visuals will copy the shot when it lands',
    })
  })

  it('a linked card says where its shot came from, hides the fetch buttons, and offers its own shot back', async () => {
    const user = userEvent.setup()
    const linked: SlotView = {
      ...placeholder,
      status: 'resolved',
      candidates: [{ ...stockSlot.candidates[0]!, reusedFrom: { slotId: SLOT_A } }],
      needsFetch: false,
      reuse: { sourceSlotId: SLOT_A, chapterIndex: 0, startMs: 0, sourceStatus: 'resolved' },
    }
    const source: SlotView = { ...stockSlot }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([source, linked])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const card = document.getElementById(`slot-${SLOT_C}`)!
    expect(within(card).getByText('Reused from ch 1 · 0:00')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /^Regenerate/ })).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Upload own' })).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Draft a different brief' })).toBeNull()
    expect(within(card).queryByRole('button', { name: 'Use an existing shot' })).toBeNull()
    // A name string is matched whole, so this is the plain label and never
    // "Edit brief & re-fetch".
    expect(within(card).getByRole('button', { name: 'Edit brief' })).toBeInTheDocument()

    const sourceCard = document.getElementById(`slot-${SLOT_A}`)!
    expect(within(sourceCard).getByText('Also used at 0:12.')).toBeInTheDocument()
    expect(within(sourceCard).queryByRole('button', { name: 'Use an existing shot' })).toBeNull()

    await user.click(within(card).getByRole('button', { name: 'Choose its own shot' }))
    await waitFor(() => expect(unlinkSlotReuseAction).toHaveBeenCalledWith(PROJECT, SLOT_C))
  })

  it('never offers a chart, a map or a headline the picker, and offers a source with nothing chosen nothing', async () => {
    const user = userEvent.setup()
    const emptySource: SlotView = {
      ...stockSlot,
      id: SLOT_A,
      status: 'placeholder',
      candidates: [],
      extraCandidates: 0,
      rightsMissing: false,
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([emptySource, chartSlot, headlineSlot, placeholder])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    for (const id of [chartSlot.id, headlineSlot.id]) {
      const card = document.getElementById(`slot-${id}`)!
      expect(within(card).queryByRole('button', { name: 'Use an existing shot' })).toBeNull()
    }
    // On the board a source with nothing chosen has nothing to lend, so it is
    // not offered: no copy step runs there, and a link to it would never fill.
    const card = document.getElementById(`slot-${SLOT_C}`)!
    await user.click(within(card).getByRole('button', { name: 'Use an existing shot' }))
    const picker = within(card).getByRole('group', { name: 'Shots to reuse' })
    expect(within(picker).queryByRole('group', { name: /^Shot at/ })).toBeNull()
    expect(
      within(picker).getByText(
        'No other stock, AI image or real-footage slot in this film has a shot to offer yet.',
      ),
    ).toBeInTheDocument()
  })
})

// Decision 278: the photos of the film's sets sit beside its other shots.
describe('VisualBoard: set photos in "Use an existing shot"', () => {
  const SET = '01J000000000000000000000S1'
  const boardroom = {
    id: SET,
    name: 'Stability AI Boardroom',
    plates: [
      {
        contentHash: 'n1',
        view: 'north' as const,
        origin: 'uploaded' as const,
        url: 'https://r2/n1.jpg',
      },
      {
        contentHash: 'e1',
        view: 'east' as const,
        origin: 'generated' as const,
        url: 'https://r2/e1.png',
      },
    ],
  }

  it('offers each set photo, and uses the one picked', async () => {
    const user = userEvent.setup()
    showSetPhotoAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
        setPhotos={[boardroom]}
      />,
    )
    const card = document.getElementById(`slot-${SLOT_A}`)!
    await user.click(within(card).getByRole('button', { name: 'Use an existing shot' }))
    const photos = within(card).getByRole('group', { name: 'Photos of Stability AI Boardroom' })
    expect(within(photos).getByAltText('Stability AI Boardroom, North wall')).toBeInTheDocument()
    expect(within(photos).getByText('East wall · generated')).toBeInTheDocument()
    // With a set photo on offer, the picker does not say there is nothing.
    expect(within(card).queryByText(/has a shot to offer yet/)).toBeNull()

    await user.click(
      within(photos).getByRole('button', {
        name: 'Use the east wall photo of Stability AI Boardroom',
      }),
    )
    await waitFor(() =>
      expect(showSetPhotoAction).toHaveBeenCalledWith({
        projectId: PROJECT,
        slotId: SLOT_A,
        setId: SET,
        contentHash: 'e1',
      }),
    )
  })

  it('offers a real-footage slot only the photos the producer uploaded', async () => {
    const user = userEvent.setup()
    const archivalSlot: SlotView = {
      ...stockSlot,
      type: 'archival',
      brief: {
        type: 'archival',
        coversText: 'The boardroom in 2023.',
        description: 'The real room.',
        motion: { kind: 'static' },
        transition: 'cut',
        query: 'Stability AI office',
        mustShow: 'the boardroom',
      },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([archivalSlot])}
        colors={COLORS}
        brand={BRAND}
        setPhotos={[boardroom]}
      />,
    )
    const card = document.getElementById(`slot-${SLOT_A}`)!
    await user.click(within(card).getByRole('button', { name: 'Use an existing shot' }))
    const photos = within(card).getByRole('group', { name: 'Photos of Stability AI Boardroom' })
    expect(within(photos).getAllByRole('button', { name: /Use the/ })).toHaveLength(1)
    expect(within(photos).queryByText(/generated/)).toBeNull()
  })
})

describe('VisualBoard: reference chips', () => {
  const withReferences = (references: SlotView['references']): SlotView => ({
    ...stockSlot,
    references,
  })

  it('names each reference a brief calls on, and marks an unresolved one', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([
          withReferences([
            { kind: 'person', name: 'Markus Braun', resolved: true },
            { kind: 'set', name: 'Aschheim headquarters', resolved: false },
          ]),
        ])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(/photograph · Markus Braun/)).toBeInTheDocument()
    // The actionable half: named, but nothing backs it, so the shot is plain.
    const missing = screen.getByText(/no plate · Aschheim headquarters/)
    expect(missing).toBeInTheDocument()
    expect(missing).toHaveAttribute(
      'title',
      'Aschheim headquarters: no plate is stored, so this shot is generated without one',
    )
  })

  it('renders no reference row for a brief that names nothing', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([withReferences([])])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.queryByLabelText('References this brief uses')).not.toBeInTheDocument()
  })
})

const SLOT_F = '01J000000000000000000000AF'
const CAST_MEMBER = '01HQ00000000000000000000C1'

/** Invented account and words: a fixture must never carry a real one. */
const fetchedPost = {
  url: 'https://x.com/i/status/1734567890123456789',
  platform: 'x' as const,
  postId: '1734567890123456789',
  handle: 'DanaOkafor',
  authorName: 'Dana Okafor',
  text: 'The audit is finished and the $1.9 billion is not there.',
  postedAt: '2023-03-14',
  endedWithMediaLink: false,
  provenance: {
    authorName: 'oembed' as const,
    handle: 'oembed' as const,
    text: 'oembed' as const,
    postedAt: 'manual' as const,
  },
  status: 'fetched' as const,
  failureReason: null,
}

const socialSlot: SlotView = {
  id: SLOT_F,
  type: 'social',
  status: 'resolved',
  chapterIndex: 0,
  chapterTitle: 'The audit',
  startMs: 33000,
  durationMs: 6000,
  brief: {
    type: 'social',
    coversText: 'She said it herself, in public.',
    description: 'The post, on screen.',
    motion: { kind: 'static' },
    transition: 'cut',
    sourceClaimId: POST_CLAIM,
    postUrl: 'https://x.com/i/status/1734567890123456789',
  },
  briefError: undefined,
  scene: null,
  promptSent: null,
  styleNote: null,
  stillEstimateUsd: null,
  candidates: [],
  extraCandidates: 0,
  rightsMissing: false,
  needsFetch: false,
  retype: null,
  refusal: null,
  paintable: null,
  job: null,
  article: null,
  reuse: null,
  route: null,
  derivedRoute: { provider: 'google', model: 'gemini-3-pro-image' },
  logoUrls: {},
  logoMarks: {},
  references: [],
  social: {
    post: fetchedPost,
    avatar: { source: 'initials', url: null, castName: null, castId: null },
    mediaUrl: null,
    issues: [],
    suggestedExcerpt: null,
    payload: {
      kind: 'social',
      platform: 'x',
      authorName: 'Dana Okafor',
      handle: 'DanaOkafor',
      text: 'The audit is finished and the $1.9 billion is not there.',
      cutBefore: false,
      cutAfter: false,
      postedAt: '2023-03-14',
      initials: 'DO',
      sourceLabel: 'x.com/DanaOkafor/status/1734567890123456789',
      sourceUrl: 'https://x.com/DanaOkafor/status/1734567890123456789',
      claimId: POST_CLAIM,
    },
  },
}

function socialWith(social: Partial<NonNullable<SlotView['social']>>): SlotView {
  return { ...socialSlot, status: 'placeholder', social: { ...socialSlot.social!, ...social } }
}

describe('the post card (decision 284)', () => {
  it('draws the shared card and says where each field came from', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getAllByText('Post on X').length).toBeGreaterThan(0)
    expect(screen.getByTestId('social-preview')).toHaveTextContent('$1.9 billion is not there')

    const fields = screen.getByLabelText('Where each field came from')
    expect(within(fields).getByText(/name . from X/)).toBeInTheDocument()
    expect(within(fields).getByText(/handle . from X/)).toBeInTheDocument()
    expect(within(fields).getByText(/text . from X/)).toBeInTheDocument()
    expect(within(fields).getByText(/date . typed by you/)).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Edit details' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Set the post's address" })).toBeInTheDocument()
    // Nothing is missing, so the address form stays shut until asked for.
    expect(screen.queryByRole('form', { name: "The post's address" })).not.toBeInTheDocument()
  })

  it('shows why a post could not be read, with the address form already open', async () => {
    const user = userEvent.setup()
    const failed = socialWith({
      post: {
        ...fetchedPost,
        authorName: null,
        text: null,
        postedAt: null,
        provenance: {},
        status: 'failed',
        failureReason: X_POST_MISSING,
      },
      issues: [
        'A post card needs the name, the handle, the text and the date. Missing: the name, the text, the date.',
      ],
      payload: null,
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([failed])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(X_POST_MISSING, { exact: false })).toBeInTheDocument()
    expect(screen.getByText(/Missing: the name, the text, the date/)).toBeInTheDocument()
    expect(screen.queryByTestId('social-preview')).not.toBeInTheDocument()

    const form = screen.getByRole('form', { name: "The post's address" })
    await user.type(within(form).getByRole('textbox'), 'https://x.com/DanaOkafor')
    await user.click(within(form).getByRole('button', { name: 'Use this post' }))
    await waitFor(() =>
      expect(setSocialPostAction).toHaveBeenCalledWith(PROJECT, SLOT_F, 'https://x.com/DanaOkafor'),
    )
  })

  it('reads the post again on request', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Read again' }))
    await waitFor(() => expect(refetchSocialPostAction).toHaveBeenCalledWith(PROJECT, SLOT_F))
  })

  it('saves corrected details to the post', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Edit details' }))
    const form = screen.getByRole('form', { name: "The post's details" })
    const name = within(form).getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'Dana K. Okafor')
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(saveSocialPostAction).toHaveBeenCalledWith(PROJECT, SLOT_F, {
        authorName: 'Dana K. Okafor',
        handle: 'DanaOkafor',
        text: fetchedPost.text,
        postedAt: '2023-03-14',
      }),
    )
  })

  it('pre-fills the highlight with the first figure, and saves it', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const highlight = screen.getByLabelText('Highlight')
    expect(highlight).toHaveValue('$1.9 billion')
    await user.click(screen.getByRole('button', { name: 'Save highlight' }))
    await waitFor(() =>
      expect(saveSocialCardAction).toHaveBeenCalledWith(PROJECT, SLOT_F, {
        emphasis: '$1.9 billion',
      }),
    )
  })

  it('offers no excerpt for a post that fits', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.queryByLabelText('Excerpt')).not.toBeInTheDocument()
  })

  it('pre-fills the excerpt with the suggestion when the post is too long', async () => {
    const user = userEvent.setup()
    const suggestion = 'The audit is finished.'
    const long = socialWith({
      issues: [SOCIAL_TOO_LONG],
      suggestedExcerpt: suggestion,
      payload: null,
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([long])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(SOCIAL_TOO_LONG)).toBeInTheDocument()
    expect(screen.getByLabelText('Excerpt')).toHaveValue(suggestion)
    await user.click(screen.getByRole('button', { name: 'Save excerpt' }))
    await waitFor(() =>
      expect(saveSocialCardAction).toHaveBeenCalledWith(PROJECT, SLOT_F, { excerpt: suggestion }),
    )
  })

  it('asks whether the handle is one of the cast, and links the member chosen', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
        castMembers={[
          { id: '01HQ00000000000000000000C0', name: 'Someone Else' },
          { id: CAST_MEMBER, name: 'Dana Okafor' },
        ]}
      />,
    )

    expect(screen.getByText('Is @DanaOkafor one of the cast?')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Cast member'), CAST_MEMBER)
    await user.click(screen.getByRole('button', { name: 'Link' }))
    await waitFor(() =>
      expect(linkCastHandleAction).toHaveBeenCalledWith(PROJECT, CAST_MEMBER, 'DanaOkafor'),
    )
  })

  it('does not ask about the cast when the picture already comes from it', () => {
    const fromCast = socialWith({
      avatar: { source: 'cast', url: null, castName: 'Dana Okafor', castId: CAST_MEMBER },
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([fromCast])}
        colors={COLORS}
        brand={BRAND}
        castMembers={[{ id: CAST_MEMBER, name: 'Dana Okafor' }]}
      />,
    )

    expect(screen.getByText(/cast photo of Dana Okafor/)).toBeInTheDocument()
    expect(screen.queryByText(/one of the cast\?/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload profile picture' })).toBeInTheDocument()
  })

  it('undoes a wrong cast link with a visible Unlink button', async () => {
    const fromCast = socialWith({
      avatar: { source: 'cast', url: null, castName: 'Dana Okafor', castId: CAST_MEMBER },
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([fromCast])}
        colors={COLORS}
        brand={BRAND}
        castMembers={[{ id: CAST_MEMBER, name: 'Dana Okafor' }]}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Unlink' }))
    await waitFor(() =>
      expect(unlinkCastHandleAction).toHaveBeenCalledWith(PROJECT, CAST_MEMBER, SLOT_F),
    )
  })

  it('offers Unlink for a linked member with no photo yet, and not when nothing is linked', () => {
    const linkedNoPhoto = socialWith({
      avatar: { source: 'initials', url: null, castName: 'Dana Okafor', castId: CAST_MEMBER },
    })
    const { unmount } = render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([linkedNoPhoto])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Unlink' })).toBeInTheDocument()
    unmount()

    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Unlink' })).not.toBeInTheDocument()
  })

  it('names what each Close button closes', async () => {
    const user = userEvent.setup()
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Edit details' }))
    await user.click(screen.getByRole('button', { name: "Set the post's address" }))
    expect(screen.getByRole('button', { name: 'Close details' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close address' })).toBeInTheDocument()
  })

  it('caps the name, highlight and excerpt at what the post card can store', async () => {
    const user = userEvent.setup()
    const long = socialWith({
      issues: [SOCIAL_TOO_LONG],
      suggestedExcerpt: 'The audit is finished.',
      payload: null,
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([long])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByLabelText('Highlight')).toHaveAttribute('maxLength', '120')
    expect(screen.getByLabelText('Excerpt')).toHaveAttribute('maxLength', '2000')
    await user.click(screen.getByRole('button', { name: 'Edit details' }))
    const form = screen.getByRole('form', { name: "The post's details" })
    expect(within(form).getByLabelText('Name')).toHaveAttribute('maxLength', '50')
  })

  it('says a post ended with a link, and offers the image upload', () => {
    const linked = socialWith({ post: { ...fetchedPost, endedWithMediaLink: true } })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([linked])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(
      screen.getByText(
        'This post ended with a link, usually its image. Upload it to show it under the text.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Upload the post's image" })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('removes an attached image', async () => {
    const withImage = socialWith({ mediaUrl: 'https://r2.example/media.png' })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([withImage])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() =>
      expect(removeSocialImageAction).toHaveBeenCalledWith(PROJECT, SLOT_F, 'media'),
    )
  })

  it('uploads a profile picture through the presigned pair, marked as an avatar', async () => {
    createOwnUploadAction.mockResolvedValue({ ok: true, url: 'https://r2.example/put', key: 'k' })
    finaliseOwnUploadAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const file = new File([new Uint8Array([1, 2, 3])], 'dana.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Choose a profile picture for this post'), file)

    await waitFor(() => expect(finaliseOwnUploadAction).toHaveBeenCalled())
    expect(createOwnUploadAction).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: PROJECT, slotId: SLOT_F, purpose: 'social-avatar' }),
    )
    expect(finaliseOwnUploadAction).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: PROJECT, slotId: SLOT_F, purpose: 'social-avatar' }),
    )
  })

  it('asks which post a card would show, and re-types on the pick', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const picker = screen.getByRole('group', { name: 'Slot format' })
    const button = within(picker).getByRole('button', { name: 'Post on X' })
    await userEvent.click(button)
    expect(retypeSlotAction).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('aria-expanded', 'true')

    const chooser = screen.getByRole('group', { name: 'Which post this card shows' })
    expect(within(chooser).getByText(/@DanaOkafor: The audit found nothing/)).toBeInTheDocument()
    await userEvent.click(within(chooser).getByRole('button', { name: 'Show this post' }))
    await waitFor(() =>
      expect(retypeToSocialAction).toHaveBeenCalledWith(PROJECT, SLOT_A, POST_CLAIM),
    )
  })

  // Amended 2026-09-30: a post no claim is sourced to used to be a dead end.
  it('takes a pasted post filed under any claim when no claim cites one', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot], { postClaims: [] })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Post on X' }))
    const chooser = screen.getByRole('group', { name: 'Which post this card shows' })
    expect(within(chooser).getByText(/is sourced to a post on X yet/)).toBeInTheDocument()

    const form = within(chooser).getByRole('form', { name: 'Paste a post' })
    const use = within(form).getByRole('button', { name: 'Use this post' })
    expect(use).toBeDisabled()

    await userEvent.type(
      within(form).getByRole('textbox'),
      'https://x.com/EMostaque/status/1771400218170519741',
    )
    expect(use).toBeDisabled()
    await userEvent.selectOptions(within(form).getByRole('combobox'), ARTICLE_ONLY_CLAIM)
    await userEvent.click(use)

    await waitFor(() =>
      expect(retypeToSocialAction).toHaveBeenCalledWith(
        PROJECT,
        SLOT_A,
        ARTICLE_ONLY_CLAIM,
        'https://x.com/EMostaque/status/1771400218170519741',
      ),
    )
  })

  it('still offers the paste form beside the claims that cite a post', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Post on X' }))
    const chooser = screen.getByRole('group', { name: 'Which post this card shows' })
    expect(within(chooser).getByRole('button', { name: 'Show this post' })).toBeInTheDocument()
    const form = within(chooser).getByRole('form', { name: 'Paste a post' })
    expect(within(form).getByText(/Or paste the address of another post/)).toBeInTheDocument()
  })

  it('offers a stock format button on a photographed project', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const formats = within(screen.getByRole('group', { name: 'Slot format' }))
    expect(formats.getByRole('button', { name: 'stock' })).toBeInTheDocument()
  })

  it('offers no stock format button on a painted project, and keeps still and real footage', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot], { medium: 'painting' })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const formats = within(screen.getByRole('group', { name: 'Slot format' }))
    expect(formats.queryByRole('button', { name: /^stock$/i })).not.toBeInTheDocument()
    expect(formats.getByRole('button', { name: 'AI image' })).toBeInTheDocument()
    expect(formats.getByRole('button', { name: 'real footage' })).toBeInTheDocument()
  })

  it('says so when the dossier has no claims to file a post under', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot], { postClaims: [], supportClaims: [] })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Post on X' }))
    const chooser = screen.getByRole('group', { name: 'Which post this card shows' })
    expect(within(chooser).getByText(/no claims to file a post under/)).toBeInTheDocument()
    expect(within(chooser).queryByRole('button')).not.toBeInTheDocument()
  })
})

/** A server action the test answers when it chooses to, so the in-flight state can be read. */
function deferred<T = { ok: boolean; error?: string }>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/** One slot's card, found by the id the filmstrip scrolls to. */
const card = (slotId: string) => within(document.getElementById(`slot-${slotId}`)!)

describe('button state on the board (decision 240)', () => {
  it('spins the pressed button and holds the rest of the card until it lands', async () => {
    const pending = deferred()
    refetchSlotAction.mockReturnValueOnce(pending.promise)
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const regenerate = screen.getByRole('button', { name: 'Regenerate' })
    await userEvent.click(regenerate)

    expect(regenerate).toHaveAttribute('aria-busy', 'true')
    expect(regenerate).toBeDisabled()
    // The siblings stand down without spinning, so the eye finds the one pressed.
    const upload = screen.getByRole('button', { name: 'Upload own' })
    expect(upload).toBeDisabled()
    expect(upload).not.toHaveAttribute('aria-busy')
    const strip = screen.getByRole('list', { name: 'Candidates' })
    for (const candidate of within(strip).getAllByRole('button')) {
      expect(candidate).toBeDisabled()
    }
    // Opening the editor is not an action, so it stays offered.
    expect(screen.getByRole('button', { name: 'Edit brief & re-fetch' })).toBeEnabled()

    pending.resolve({ ok: true })
    await waitFor(() => expect(regenerate).toBeEnabled())
    expect(regenerate).not.toHaveAttribute('aria-busy')
    expect(upload).toBeEnabled()
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('fires a double click once', async () => {
    const pending = deferred()
    refetchSlotAction.mockReturnValueOnce(pending.promise)
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.dblClick(screen.getByRole('button', { name: 'Regenerate' })).catch(() => {
      // The second click lands on a disabled control, which is the point.
    })
    expect(refetchSlotAction).toHaveBeenCalledOnce()
    pending.resolve({ ok: true })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled())
  })

  it('keeps each card’s lock its own when two are in flight', async () => {
    const second: SlotView = { ...stockSlot, id: SLOT_B, startMs: 8000 }
    const first = deferred()
    const other = deferred()
    refetchSlotAction.mockImplementation((_project: string, slotId: string) =>
      slotId === SLOT_A ? first.promise : other.promise,
    )
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(card(SLOT_A).getByRole('button', { name: 'Regenerate' }))
    await userEvent.click(card(SLOT_B).getByRole('button', { name: 'Regenerate' }))
    first.resolve({ ok: true })

    await waitFor(() =>
      expect(card(SLOT_A).getByRole('button', { name: 'Regenerate' })).toBeEnabled(),
    )
    // With one `busySlot`, A finishing unlocked B while B was still sending.
    expect(card(SLOT_B).getByRole('button', { name: 'Regenerate' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    other.resolve({ ok: true })
    await waitFor(() =>
      expect(card(SLOT_B).getByRole('button', { name: 'Regenerate' })).toBeEnabled(),
    )
  })

  it('lets go at once and says why when the server refuses', async () => {
    refetchSlotAction.mockResolvedValueOnce({ ok: false, error: 'This slot no longer exists.' })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Regenerate' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled())
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'This slot no longer exists.', variant: 'error' }),
    )
    expect(refresh).not.toHaveBeenCalled()
  })

  it('says the request never arrived when the call itself fails, and lets go', async () => {
    refetchSlotAction.mockRejectedValueOnce(new Error('network down'))
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Regenerate' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled())
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringMatching(/never reached the server/) }),
    )
  })

  it('spins the brief editor’s Save and holds the card’s other actions while it saves', async () => {
    const pending = deferred()
    editBriefAction.mockReturnValueOnce(pending.promise)
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Edit brief & re-fetch' }))
    const save = screen.getByRole('button', { name: 'Save & re-fetch' })
    await userEvent.click(save)

    expect(save).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled()
    // Before, the spinner landed on the "Close brief editor" toggle instead.
    expect(screen.getByRole('button', { name: 'Close brief editor' })).not.toHaveAttribute(
      'aria-busy',
    )

    pending.resolve({ ok: true })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save & re-fetch' })).not.toBeInTheDocument(),
    )
  })

  it('keeps Upload own busy through the whole presign, upload and finalise', async () => {
    const created = deferred<{ ok: boolean; url?: string }>()
    createOwnUploadAction.mockReturnValueOnce(created.promise)
    finaliseOwnUploadAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.upload(
      screen.getByLabelText('Upload your own image for this slot'),
      new File(['pixels'], 'shot.png', { type: 'image/png' }),
    )

    const upload = screen.getByRole('button', { name: 'Upload own' })
    await waitFor(() => expect(upload).toHaveAttribute('aria-busy', 'true'))
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled()

    created.resolve({ ok: true, url: 'https://r2.example/put' })
    await waitFor(() => expect(finaliseOwnUploadAction).toHaveBeenCalled())
    await waitFor(() => expect(upload).not.toHaveAttribute('aria-busy'))
    expect(toast).toHaveBeenCalledWith({ title: 'Uploaded and selected' })
  })

  it('spins only the post card control pressed, where every one used to spin together', async () => {
    const pending = deferred()
    refetchSocialPostAction.mockReturnValueOnce(pending.promise)
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([socialSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Read again' }))

    expect(screen.getByRole('button', { name: 'Read again' })).toHaveAttribute('aria-busy', 'true')
    const highlight = screen.getByRole('button', { name: 'Save highlight' })
    expect(highlight).toBeDisabled()
    expect(highlight).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('button', { name: "Upload the post's image" })).toBeDisabled()

    pending.resolve({ ok: true })
    await waitFor(() => expect(highlight).toBeEnabled())
  })

  it('holds a headline card’s Re-fetch and its format picker while the article is read', async () => {
    const pending = deferred()
    refetchArticleAction.mockReturnValueOnce(pending.promise)
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([headlineSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Re-fetch' }))

    expect(screen.getByRole('button', { name: 'Re-fetch' })).toHaveAttribute('aria-busy', 'true')
    const picker = screen.getByRole('group', { name: 'Slot format' })
    for (const format of within(picker).getAllByRole('button')) expect(format).toBeDisabled()

    pending.resolve({ ok: true })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Re-fetch' })).toBeEnabled())
  })

  it('holds every plan-card spend while one of them is being sent', async () => {
    const pending = deferred()
    approvePlanAction.mockReturnValueOnce(pending.promise)
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned], {
          phase: 'plan',
          repair: { slots: 1, becomeStills: 0, chapters: 1 },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: /Fetch visuals/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Fetch now$/ }))

    expect(screen.getByRole('button', { name: /^Fetch now$/ })).toHaveAttribute('aria-busy', 'true')
    // A re-plan sent beside a fetch would discard the slots the fetch is buying.
    expect(screen.getByRole('button', { name: /Re-plan shot list/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Fix these 1 slot/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Redraft direction/ })).toBeDisabled()

    pending.resolve({ ok: true })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Re-plan shot list/ })).toBeEnabled(),
    )
  })

  describe('the re-sped notice', () => {
    const NOTICE =
      'The narration was re-sped after this shot list was planned, so its timings are out of date. Re-plan the shot list before fetching visuals or approving the board.'

    it('shows above Re-plan shot list while the flag is set', () => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([stockSlot], { phase: 'plan', respedSincePlan: true })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

      const notice = screen.getByText(NOTICE)
      const replan = screen.getByRole('button', { name: /Re-plan shot list/ })
      expect(notice.compareDocumentPosition(replan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('tells a fetched board with a live run to press Stop, then Run the visuals stage again', () => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([stockSlot], { phase: 'board', respedSincePlan: true, liveRun: true })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

      expect(
        screen.getByText(
          'The narration was re-sped after this shot list was planned, so its timings are out of date. Press Stop, then Run the visuals stage again: it plans the shot list again and buys its shots again.',
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(NOTICE)).toBeNull()
    })

    it('does not name Stop on a stranded board, where the header has no Stop', () => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([stockSlot], { phase: 'board', respedSincePlan: true, liveRun: false })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

      expect(
        screen.getByText(
          'The narration was re-sped after this shot list was planned, so its timings are out of date. Press Run the visuals stage again: it plans the shot list again and buys its shots again.',
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Press Stop/)).toBeNull()
    })

    it('shows nothing on a fetched board once the flag is clear', () => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([stockSlot], { phase: 'board', respedSincePlan: false })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

      expect(screen.queryByText(/re-sped/)).toBeNull()
    })

    it('is absent once a re-plan has cleared the flag', () => {
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([stockSlot], { phase: 'plan', respedSincePlan: false })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

      expect(screen.queryByText(NOTICE)).toBeNull()
    })
  })

  it('makes every filmstrip thumb a button inside its list item', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, chartSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const filmstrip = screen.getByRole('list', { name: 'Filmstrip' })
    expect(within(filmstrip).getAllByRole('listitem')).toHaveLength(2)
    expect(within(filmstrip).getAllByRole('button', { name: /^Jump to/ })).toHaveLength(2)
  })
})

describe('folding chapters', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  const threeSlots = () => model([stockSlot, chartSlot, brokenSlot])
  const chapterTwo = () => screen.getByRole('button', { name: /^Chapter 2 — The collapse/ })

  it('folds a chapter from its header, and the header still says what it holds', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={threeSlots()}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(chapterTwo()).toHaveAttribute('aria-expanded', 'true')
    expect(chapterTwo()).toHaveTextContent('1 shot')
    expect(chapterTwo()).toHaveTextContent('1 placeholder')

    await userEvent.click(chapterTwo())

    expect(chapterTwo()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText(/no longer matches its schema/)).not.toBeVisible()
    // Folded, it still names the problem inside it.
    expect(chapterTwo()).toHaveTextContent('1 placeholder')
    // The other chapter is untouched.
    expect(screen.getByText(/“By June, the auditors could not find the money.”/)).toBeVisible()

    await userEvent.click(chapterTwo())
    expect(screen.getByText(/no longer matches its schema/)).toBeVisible()
  })

  it('folds and opens every chapter at once, offering only the one that changes something', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={threeSlots()}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const expand = screen.getByRole('button', { name: 'Expand all chapters' })
    const collapse = screen.getByRole('button', { name: 'Collapse all chapters' })
    expect(expand).toBeDisabled()

    await userEvent.click(collapse)
    expect(collapse).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Chapter 1 — The audit/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(chapterTwo()).toHaveAttribute('aria-expanded', 'false')

    await userEvent.click(expand)
    expect(chapterTwo()).toHaveAttribute('aria-expanded', 'true')
    expect(expand).toBeDisabled()
  })

  it('offers no fold-all row for a one-chapter film', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Collapse all chapters' })).not.toBeInTheDocument()
  })

  it('remembers the fold for this project in this browser', async () => {
    const { unmount } = render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={threeSlots()}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(chapterTwo())
    unmount()

    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={threeSlots()}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await waitFor(() => expect(chapterTwo()).toHaveAttribute('aria-expanded', 'false'))
  })

  it('opens a folded chapter when the filmstrip jumps into it', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => {
      run(0)
      return 0
    })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={threeSlots()}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(chapterTwo())

    const filmstrip = screen.getByRole('list', { name: 'Filmstrip' })
    await userEvent.click(
      within(filmstrip).getByRole('button', {
        name: `Jump to chart slot at ${timecode(brokenSlot.startMs)}`,
      }),
    )

    expect(chapterTwo()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/no longer matches its schema/)).toBeVisible()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
  })

  it('keeps a half-typed brief when its chapter folds', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={threeSlots()}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const chapterOne = screen.getByRole('button', { name: /^Chapter 1 — The audit/ })

    await userEvent.click(card(SLOT_A).getByRole('button', { name: 'Edit brief & re-fetch' }))
    const description = card(SLOT_A).getByLabelText('Visual description')
    await userEvent.clear(description)
    await userEvent.type(description, 'A half-typed idea')

    await userEvent.click(chapterOne)
    await userEvent.click(chapterOne)

    expect(card(SLOT_A).getByLabelText('Visual description')).toHaveValue('A half-typed idea')
  })

  it('counts a chapter’s drafting and refused cards on its header', () => {
    const drafting: SlotView = {
      ...stockSlot,
      retype: { state: 'drafting', target: 'chart' },
    }
    const refused: SlotView = {
      ...chartSlot,
      retype: { state: 'refused', target: 'map', reason: 'No places in the text.' },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([drafting, refused])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const header = screen.getByRole('button', { name: /^Chapter 1 — The audit/ })
    expect(header).toHaveTextContent('1 in progress')
    expect(header).toHaveTextContent('1 to look at')
  })
})

describe('craft notes on the card (decision 277)', () => {
  const note = 'this is the third "wide" shot in a row; use a different shot size'

  it('puts a note on the card it is about and counts it on the chapter', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned, { ...chartSlot, status: 'unresolved' }], {
          phase: 'plan',
          warnings: [`${note} (ch 1 · ${timecode(0)})`],
          slotNotes: { [SLOT_A]: [note] },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(card(SLOT_A).getByRole('list', { name: 'Craft notes on this shot' })).toHaveTextContent(
      note,
    )
    expect(card(SLOT_B).queryByRole('list', { name: 'Craft notes on this shot' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Chapter 1 — The audit/ })).toHaveTextContent(
      '1 craft note',
    )
  })

  it('keeps notes off the cards once the board is fetched', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot], { slotNotes: { [SLOT_A]: [note] } })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('list', { name: 'Craft notes on this shot' })).toBeNull()
  })
})

describe('background jobs on the board (decision 286)', () => {
  /** An ISO time `ms` before the model was rendered. */
  const ago = (ms: number) => new Date(Date.parse(RENDERED_AT) - ms).toISOString()

  afterEach(() => {
    vi.useRealTimers()
  })

  it('locks a card while its regenerate runs, keeps the button spinning, and says for how long', () => {
    const running: SlotView = { ...stockSlot, job: { kind: 'refetch', startedAt: ago(42_000) } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([running])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    const regenerate = screen.getByRole('button', { name: 'Regenerate' })
    expect(regenerate).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Upload own' })).toBeDisabled()
    for (const candidate of within(screen.getByRole('list', { name: 'Candidates' })).getAllByRole(
      'button',
    )) {
      expect(candidate).toBeDisabled()
    }
    expect(
      screen.getByText(
        `Regenerating, started ${timecode(42_000)} ago. The new candidates replace these when they land.`,
      ),
    ).toBeInTheDocument()
  })

  it('lets go of a stamp older than 10 minutes and says it may have stopped', () => {
    const stuck: SlotView = { ...stockSlot, job: { kind: 'refetch', startedAt: ago(11 * 60_000) } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stuck])}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled()
    expect(
      screen.getByText(
        'This has been running for 11 minutes, longer than it should. It may have stopped. You can try again.',
      ),
    ).toBeInTheDocument()
  })

  it('unlocks on its own once the clock passes the limit', () => {
    vi.useFakeTimers()
    const nearly: SlotView = {
      ...stockSlot,
      job: { kind: 'refetch', startedAt: ago(10 * 60_000 - 5_000) },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([nearly])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled()

    act(() => {
      vi.advanceTimersByTime(15_000)
    })
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled()
  })

  it('judges age by the server’s clock, so a wrong browser clock changes nothing', () => {
    vi.useFakeTimers()
    // The laptop thinks it is three months later than the server does.
    vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'))
    const fresh: SlotView = { ...stockSlot, job: { kind: 'refetch', startedAt: ago(60_000) } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([fresh])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    act(() => {
      vi.advanceTimersByTime(15_000)
    })
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled()
  })

  it('says a redirect is running in its own words', () => {
    const redirecting: SlotView = {
      ...stockSlot,
      job: { kind: 'redirect', startedAt: ago(5_000) },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([redirecting])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(
      screen.getByText(
        `Redirecting the scene without the likeness, started ${timecode(5_000)} ago.`,
      ),
    ).toBeInTheDocument()
  })

  it('locks the whole board while the shot list is re-planned', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned, { ...planned, id: SLOT_B }], {
          phase: 'plan',
          job: { op: 'shots', startedAt: ago(65_000) },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(
      screen.getByText(
        `Re-planning the shot list, started ${timecode(65_000)} ago. The plan below is replaced when it lands, then its graphics are designed.`,
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Re-plan shot list/ })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    expect(screen.getByRole('button', { name: /Fetch visuals/ })).toBeDisabled()
    for (const fetch of screen.getAllByRole('button', { name: 'Fetch this slot' })) {
      expect(fetch).toBeDisabled()
    }
  })

  describe('a redraft in flight on the Direction card (decision 550)', () => {
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1 })
    const board = (job: NonNullable<VisualsReviewModel['job']>) =>
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([stockSlot], { phase: 'plan', direction: book, job })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

    it('spins the new-cast redraft and says what it replaces', () => {
      board({ op: 'direction', startedAt: ago(65_000), fresh: true })

      expect(
        screen.getByText(
          `Redrafting the direction with a new cast and sets, started ${timecode(65_000)} ago. The book above is replaced when it lands, and what it names is added to the Cast and Sets cards.`,
        ),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: /Redraft with a new cast and sets/ }),
      ).toHaveAttribute('aria-busy', 'true')
      const redraft = screen.getByRole('button', { name: /Redraft direction/ })
      expect(redraft).toBeDisabled()
      expect(redraft).not.toHaveAttribute('aria-busy')
    })

    it('spins the ordinary redraft for an ordinary redraft', () => {
      board({ op: 'direction', startedAt: ago(65_000) })

      expect(
        screen.getByText(
          `Redrafting the direction, started ${timecode(65_000)} ago. The book above is replaced when it lands.`,
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Redraft direction/ })).toHaveAttribute(
        'aria-busy',
        'true',
      )
      const fresh = screen.getByRole('button', { name: /Redraft with a new cast and sets/ })
      expect(fresh).toBeDisabled()
      expect(fresh).not.toHaveAttribute('aria-busy')
    })
  })

  it('keeps the board locked for a re-plan still running past the stale limit (decision 530)', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    const age = JOB_STALE_MS * 4
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned], {
          phase: 'plan',
          job: { op: 'shots', startedAt: ago(age), running: true },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(/^Re-planning the shot list, started/)).toBeInTheDocument()
    expect(screen.queryByText(/longer than it should/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Fetch visuals/ })).toBeDisabled()
  })

  it('says how many slots are still to land while Fetch visuals runs, and offers no second fetch', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned, { ...planned, id: SLOT_B }], { phase: 'plan', fetching: true })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText('Fetching visuals: 2 slots still to land.')).toBeInTheDocument()
    expect(screen.queryByText(/Nothing has been fetched or generated yet/)).not.toBeInTheDocument()
    const fetch = screen.getByRole('button', { name: /Fetch visuals/ })
    expect(fetch).toBeDisabled()
    expect(fetch).toHaveAttribute('aria-busy', 'true')
  })

  describe('the still batch line (batched stills)', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    const sentAt = new Date(2026, 11, 21, 9, 5).toISOString()
    const batches = {
      stills: 40,
      batches: 2,
      back: 1,
      sentAt,
      heldUsd: 1.2,
      finishNowUsd: 2.4,
      finishable: true,
      halfPrice: true,
    }
    const renderBoard = (stillBatches: VisualsReviewModel['stillBatches']) =>
      render(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([planned], { phase: 'plan', fetching: true, stillBatches })}
          colors={COLORS}
          brand={BRAND}
        />,
      )

    it('says what is happening and offers Finish now at full price, behind a confirmation', async () => {
      finishStillBatchesNow.mockResolvedValue({ ok: true })
      renderBoard(batches)

      expect(
        screen.getByText("Drawing 40 stills at half price with Google's batch service."),
      ).toBeInTheDocument()
      expect(
        screen.getByText(
          'Sent 09:05 · 1 of 2 batches back · usually minutes to a few hours, at most 24 h · $1.20 held against the budget.',
        ),
      ).toBeInTheDocument()
      await userEvent.click(
        screen.getByRole('button', { name: 'Finish now at full price · about $2.40' }),
      )
      expect(finishStillBatchesNow).not.toHaveBeenCalled()
      expect(
        screen.getByText(
          'Stills Google has not handed back yet are drawn again now at full price, about $2.40. Stills already back are kept.',
        ),
      ).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: /^Finish now$/ }))
      expect(finishStillBatchesNow).toHaveBeenCalledWith(PROJECT)
    })

    it('says "at the batch price" when the batch factor is not a half', () => {
      renderBoard({ ...batches, halfPrice: false })
      expect(
        screen.getByText("Drawing 40 stills at the batch price with Google's batch service."),
      ).toBeInTheDocument()
    })

    it('says "1 still" and "of 1 batch" in the singular', () => {
      renderBoard({ ...batches, stills: 1, batches: 1, back: 0 })
      expect(
        screen.getByText("Drawing 1 still at half price with Google's batch service."),
      ).toBeInTheDocument()
      expect(screen.getByText(/ · 0 of 1 batch back · usually/)).toBeInTheDocument()
    })

    it('offers no Finish now while every open row is still being sent', () => {
      renderBoard({ ...batches, back: 0, finishable: false })
      expect(screen.getByText(/^Sent 09:05 · 0 of 2 batches back/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Finish now at full price/ })).toBeNull()
    })

    it("reads the time on the browser's clock after mount, never from the server render", () => {
      // The server's timezone must not decide the time: it renders a placeholder,
      // and the browser fills in its own local time once mounted.
      const html = renderToString(
        <VisualBoard
          projectId={PROJECT}
          channelId={CHANNEL}
          model={model([planned], { phase: 'plan', fetching: true, stillBatches: batches })}
          colors={COLORS}
          brand={BRAND}
        />,
      )
      expect(html).toContain('Sent --:--')
      expect(html).not.toContain('09:05')

      const hours = vi.spyOn(Date.prototype, 'getHours').mockReturnValue(14)
      const minutes = vi.spyOn(Date.prototype, 'getMinutes').mockReturnValue(37)
      try {
        renderBoard(batches)
        expect(screen.getByText(/^Sent 14:37 · 1 of 2 batches back/)).toBeInTheDocument()
      } finally {
        hours.mockRestore()
        minutes.mockRestore()
      }
    })

    it('shows no batch line while there are no open batches', () => {
      renderBoard(null)
      expect(screen.getByText('Fetching visuals: 1 slot still to land.')).toBeInTheDocument()
      expect(screen.queryByText(/batch service/)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Finish now at full price/ })).toBeNull()
    })
  })

  it('says the graphics are being designed while the planning run designs them (decision 510)', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned], { phase: 'plan', fetching: true, toDesign: 3 })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.getByText(/^Designing graphics: 3 still to design\./)).toBeInTheDocument()
    expect(screen.queryByText(/Fetching visuals:/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Fetch visuals/ })).toBeDisabled()
  })

  it('counts the fetch, not the designs, once Fetch visuals has been pressed (decision 510)', () => {
    const planned: SlotView = {
      ...stockSlot,
      status: 'unresolved',
      candidates: [],
      needsFetch: true,
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([planned], {
          phase: 'plan',
          fetching: true,
          toDesign: 3,
          job: { op: 'fetch', startedAt: RENDERED_AT },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )

    expect(screen.queryByText(/Designing graphics:/)).not.toBeInTheDocument()
    expect(screen.getByText('Fetching visuals: 1 slot still to land.')).toBeInTheDocument()
  })

  it('counts running jobs as in progress and stuck ones as to look at on the chapter', () => {
    const running: SlotView = { ...stockSlot, job: { kind: 'refetch', startedAt: ago(1_000) } }
    const stuck: SlotView = {
      ...chartSlot,
      job: { kind: 'refetch', startedAt: ago(20 * 60_000) },
    }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([running, stuck])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const header = screen.getByRole('button', { name: /^Chapter 1/ })
    expect(header).toHaveTextContent('1 in progress')
    expect(header).toHaveTextContent('1 to look at')
  })
})

describe('notices on the slot card (decision 293)', () => {
  beforeEach(() => {
    // A chapter folded by an earlier test must not hide these cards.
    window.localStorage.clear()
  })

  const notice = (
    id: string,
    subjectId: string | null,
    message: string,
    subject: Notice['subject'] = 'slot',
  ): Notice => ({
    id,
    projectId: PROJECT,
    subject,
    subjectId,
    kind: 'trimmed',
    message,
    createdAt: new Date('2026-10-09T10:00:00Z'),
  })

  it("shows each slot its own notices, never another slot's, and none for a slot gone from the board", () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, chartSlot])}
        colors={COLORS}
        brand={BRAND}
        notices={[
          notice('01J000000000000000000000N1', SLOT_A, "Kept the first 8 of the map's places."),
          notice(
            '01J000000000000000000000N2',
            SLOT_B,
            'The re-type stopped: the answer was cut off.',
          ),
          // SLOT_C is not on this board: re-planned away (Review Focus 1).
          notice(
            '01J000000000000000000000N3',
            SLOT_C,
            'The redirect stopped: the slot was re-planned.',
          ),
          notice('01J000000000000000000000N4', null, 'Trimmed to fit: era rule 1.', 'direction'),
        ]}
      />,
    )

    const cardA = document.getElementById(`slot-${SLOT_A}`)!
    const cardB = document.getElementById(`slot-${SLOT_B}`)!
    expect(within(cardA).getByText("Kept the first 8 of the map's places.")).toHaveAttribute(
      'role',
      'status',
    )
    expect(within(cardA).queryByText('The re-type stopped: the answer was cut off.')).toBeNull()
    expect(within(cardA).queryByText('Trimmed to fit: era rule 1.')).toBeNull()
    expect(within(cardB).getByText('The re-type stopped: the answer was cut off.')).toHaveAttribute(
      'role',
      'status',
    )
    expect(screen.queryByText('The redirect stopped: the slot was re-planned.')).toBeNull()
  })

  it('dismisses a slot notice with its own button', async () => {
    dismissNoticeAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot])}
        colors={COLORS}
        brand={BRAND}
        notices={[
          notice('01J000000000000000000000N1', SLOT_A, "Kept the first 8 of the map's places."),
        ]}
      />,
    )

    const cardA = document.getElementById(`slot-${SLOT_A}`)!
    await userEvent.click(within(cardA).getByRole('button', { name: 'Dismiss note' }))
    expect(dismissNoticeAction).toHaveBeenCalledWith('01J000000000000000000000N1')
  })
})

describe('the stretch re-plan on the board', () => {
  const ago = (ms: number) => new Date(Date.parse(RENDERED_AT) - ms).toISOString()
  const second: SlotView = { ...stockSlot, id: SLOT_B, startMs: 8000 }
  const third: SlotView = { ...stockSlot, id: SLOT_C, startMs: 16000 }
  const NOTE = {
    slotIds: [SLOT_A],
    stretch: [SLOT_A, SLOT_B],
    message: 'This shot is on screen for under 2 seconds.',
    listed: 'This shot is on screen for under 2 seconds. (ch 1 · 0:00)',
  }

  it('selects shots from their cards and sends them with the note', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second, third])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const selects = screen.getAllByRole('button', { name: 'Select' })
    expect(selects).toHaveLength(3)
    await userEvent.click(selects[0]!)
    await userEvent.click(screen.getAllByRole('button', { name: 'Select' })[0]!)
    expect(screen.getAllByRole('button', { name: 'Selected' })[0]).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.type(screen.getByLabelText('What should change? (optional)'), 'hold the card')
    await userEvent.click(screen.getByRole('button', { name: 'Re-plan these 2 shots · ≈$0.03' }))
    expect(replanStretchAction).toHaveBeenCalledWith(PROJECT, [SLOT_A, SLOT_B], 'hold the card')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Re-plan these/ })).not.toBeInTheDocument(),
    )
  })

  it('shows timing notes on board cards and selects their stretch', async () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second, third], { timingNotes: [NOTE] })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const cardA = document.getElementById(`slot-${SLOT_A}`)!
    expect(within(cardA).getByText(NOTE.message)).toBeInTheDocument()
    expect(
      within(document.getElementById(`slot-${SLOT_B}`)!).queryByText(NOTE.message),
    ).not.toBeInTheDocument()
    await userEvent.click(within(cardA).getByRole('button', { name: 'Re-plan this stretch' }))
    expect(screen.getAllByRole('button', { name: 'Selected' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Re-plan these 2 shots · ≈$0.03' })).toBeEnabled()
  })

  it('lists timing notes apart from craft notes on the plan card', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], {
          phase: 'plan',
          warnings: ['a craft note'],
          timingNotes: [NOTE],
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    const timing = screen.getByRole('list', { name: 'Timing notes' })
    expect(within(timing).getByText(NOTE.listed)).toBeInTheDocument()
    expect(within(timing).queryByText('a craft note')).not.toBeInTheDocument()
    expect(
      within(screen.getByRole('list', { name: 'Craft notes' })).queryByText(NOTE.listed),
    ).not.toBeInTheDocument()
  })

  it('offers no re-plan once the project has moved past the visuals stage', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], { timingNotes: [NOTE], stretchOpen: false })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Re-plan this stretch' })).not.toBeInTheDocument()
    // The notes themselves still show.
    expect(
      within(document.getElementById(`slot-${SLOT_A}`)!).getByText(NOTE.message),
    ).toBeInTheDocument()
  })

  it('offers Back to visuals on a board that was moved on from, behind a confirm', async () => {
    reopenVisualsAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], {
          stretchOpen: false,
          reopen: { offered: true, blocked: null },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Back to visuals' }))
    expect(reopenVisualsAction).not.toHaveBeenCalled()
    expect(screen.getByText(/assembly runs again at its usual cost/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Reopen the board$/ }))
    expect(reopenVisualsAction).toHaveBeenCalledWith(PROJECT)
  })

  it('says why Back to visuals cannot be pressed while a later run is live', () => {
    const blocked = 'A later stage is still running or waiting for your review.'
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], {
          stretchOpen: false,
          reopen: { offered: true, blocked },
        })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Back to visuals' })).toBeDisabled()
    expect(screen.getByText(blocked)).toBeInTheDocument()
  })

  it('offers Back to plan on the board, behind a confirm (decision 534)', async () => {
    backToPlanAction.mockResolvedValue({ ok: true })
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], { backToPlan: { offered: true, blocked: null } })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Back to plan' }))
    expect(backToPlanAction).not.toHaveBeenCalled()
    expect(screen.getByText(/Re-plan shot list replaces every shot/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Go back to the plan$/ }))
    expect(backToPlanAction).toHaveBeenCalledWith(PROJECT)
  })

  it('says why Back to plan cannot be pressed while the board run waits', () => {
    const blocked = 'A visuals run is still going or waiting for your review.'
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], { backToPlan: { offered: true, blocked } })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Back to plan' })).toBeDisabled()
    expect(screen.getByText(blocked)).toBeInTheDocument()
  })

  it('shows no Back to plan where it is not offered', () => {
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Back to plan' })).toBeNull()
  })

  it('keeps the selection but locks its send while the fetch pass runs', async () => {
    const { rerender } = render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], { phase: 'plan' })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    await userEvent.click(screen.getAllByRole('button', { name: 'Select' })[0]!)
    rerender(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([stockSlot, second], { phase: 'plan', fetching: true })}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getByRole('button', { name: 'Re-plan this shot · ≈$0.03' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Clear selection' })).toBeEnabled()
  })

  it('hides Select on a busy card', () => {
    const busy: SlotView = { ...stockSlot, job: { kind: 'stretch', startedAt: ago(5000) } }
    render(
      <VisualBoard
        projectId={PROJECT}
        channelId={CHANNEL}
        model={model([busy, second])}
        colors={COLORS}
        brand={BRAND}
      />,
    )
    expect(screen.getAllByRole('button', { name: 'Select' })).toHaveLength(1)
    expect(
      screen.getByText(
        'Re-planning these shots, started 0:05 ago. New shots replace them when the planner answers.',
      ),
    ).toBeInTheDocument()
  })
})
