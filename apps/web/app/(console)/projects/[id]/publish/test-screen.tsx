import { act, render, screen, within } from '@testing-library/react'
import realUserEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import type { LineUpProp, TitleCandidateProp, TitlePlaceProp } from '@/lib/line-up-model'
import { FILM_ID, filmItem, publishModelWith, shortItem } from '@/lib/publish-item.fixture'
import type { DeepPartial } from '@/lib/publish-item.fixture'
import type {
  PublishItemModel,
  PublishModel,
  PublishRecordProp,
  ThumbnailProp,
} from '@/lib/publish-review'
import { PublishVideos } from './publish-videos'
import { actions, refresh, toast } from './test-actions'

/** The whole screen for its component tests, with every server action stood in for. */

vi.mock('../../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))
vi.mock('../publish-actions', async () => (await import('./test-actions')).publishActions)
vi.mock('../text-actions', async () => (await import('./test-actions')).textActions)
vi.mock('../title-actions', async () => (await import('./test-actions')).titleActions)
vi.mock('../line-up-actions', async () => (await import('./test-actions')).lineUpActions)
vi.mock('../thumbnail-actions', async () => (await import('./test-actions')).thumbnailActions)
vi.mock('../youtube-text-actions', async () => (await import('./test-actions')).youtubeTextActions)
vi.mock('../shorts-actions', async () => (await import('./test-actions')).shortsActions)
vi.mock(
  '../search-report-actions',
  async () => (await import('./test-actions')).searchReportActions,
)
vi.mock('../demand-actions', async () => (await import('./test-actions')).demandActions)
vi.mock('@/app/(console)/c/[slug]/settings/thumbnail-reference-actions', async () => ({
  addWinnerToReferences: (await import('./test-actions')).actions.addWinnerToReferences,
}))
vi.mock('next/navigation', async () => ({
  useRouter: () => ({ refresh }),
}))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

// Taken before a test can put fake timers in their place.
const wait = globalThis.setTimeout.bind(globalThis)

/** Waits for `done`, for a second at most: what a test asserts next says what is wrong. */
async function until(done: () => boolean) {
  for (let tries = 0; tries < 100 && !done(); tries += 1) {
    await act(() => new Promise<void>((resolve) => wait(resolve, 10)))
  }
}
const answered = () =>
  Object.values(actions).every(({ mock }) =>
    mock.settledResults.every(({ type }) => type !== 'incomplete'),
  )

/**
 * A user who presses as a person does: not on a button that is still off, and
 * looking only once the action has answered. Without it a slow machine presses
 * the second button while the first press still holds the screen, and the press
 * does nothing.
 */
export const userEvent = {
  setup(options?: Parameters<typeof realUserEvent.setup>[0]) {
    const user = realUserEvent.setup(options)
    const calmly =
      <A extends unknown[]>(press: (element: Element, ...rest: A) => Promise<void>) =>
      async (element: Element, ...rest: A) => {
        await until(() => !element.matches(':disabled'))
        await press(element, ...rest)
        await until(answered)
      }
    return {
      ...user,
      click: calmly(user.click),
      upload: calmly((element: Element, file: File | File[]) =>
        user.upload(element as HTMLElement, file),
      ),
    }
  },
}

export const AHEAD = new Date(Date.now() + 2 * 86_400_000).toISOString()
export const PAST = new Date(Date.now() - 2 * 86_400_000).toISOString()

export type RecordPatch = DeepPartial<PublishRecordProp>
export const title = (id: string, over: Partial<TitleCandidateProp> = {}): TitleCandidateProp => ({
  id,
  text: `Title ${id}`,
  origin: 'search',
  score: 60,
  scored: true,
  slotMisses: [],
  pairedWith: null,
  inLineUp: false,
  place: null,
  locked: false,
  lateFigureMs: null,
  ...over,
})
export const waiting: TitlePlaceProp = { kind: 'waiting', place: 0, titleId: 'a', title: 'Title a' }
export const textDone = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  filmItem({
    ...item,
    record: {
      descriptionBody: 'How it happened.',
      titles: [title('a', { place: 0 })],
      lineUp: { places: [waiting] },
      ...record,
    },
  })
export const readyShort = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  shortItem({
    ...item,
    record: { title: 'The signature', descriptionBody: 'EY would not sign.', ...record },
  })
export const LIVE = { status: 'live' as const, youtubeVideoId: 'abc', publishAtIso: PAST }

export const picture = (id: string, over: Partial<ThumbnailProp> = {}): ThumbnailProp => ({
  id,
  position: 0,
  source: 'generated',
  state: 'ready',
  idea: 'person',
  angle: 'He lied',
  headline: 'GONE FOREVER',
  highlight: 'GONE',
  textSide: 'left',
  depicts: ['Jan'],
  warnings: [],
  error: null,
  url: `https://r2.test/${id}.png`,
  hasImage: true,
  hasPicture: true,
  hasPrevious: false,
  subject: 'Jan at a desk',
  framing: 'Close',
  inFlight: false,
  pairedTitleId: null,
  pairedTitle: null,
  inLineUp: false,
  locked: false,
  ...over,
})

/**
 * A film's record with places in order: `['a', 'p1']` is title a with picture
 * p1, `['b', null]` a title that waits. `spare` pictures are in no place.
 */
export function placed(
  pairs: (readonly [titleId: string, pictureId: string | null])[],
  {
    pictures = {},
    spare = [],
    locked = [],
    phase = 'open',
  }: {
    pictures?: Record<string, Partial<ThumbnailProp>>
    spare?: ThumbnailProp[]
    /** Pairs that can no longer change, by place. */
    locked?: number[]
    phase?: LineUpProp['phase']
  } = {},
): RecordPatch {
  const used = [...new Set(pairs.flatMap(([, id]) => (id ? [id] : [])))]
  const places = pairs.map(([titleId, thumbnailId], place): TitlePlaceProp => {
    const base = { place, titleId, title: `Title ${titleId}` }
    return thumbnailId
      ? { ...base, kind: 'pair', variantId: `v${place}`, thumbnailId }
      : { ...base, kind: 'waiting' }
  })
  const variants = places
    .filter((place) => place.kind === 'pair')
    .map((place, position) => ({
      id: place.variantId,
      position,
      thumbnailId: place.thumbnailId,
      titleId: place.titleId,
      title: place.title,
      titleScore: 60,
      titleScored: true,
      thumbnailUrl: `https://r2.test/${place.thumbnailId}.png`,
      thumbnailNumber: used.indexOf(place.thumbnailId) + 1,
      result: null,
      watchTimeShare: null,
      locked: locked.includes(place.place),
      onVideo: phase !== 'open' && position === 0,
      warnings: [],
    }))
  return {
    descriptionBody: 'How it happened.',
    titles: ['a', 'b', 'c', 'd'].map((id) => {
      const place = pairs.findIndex(([titleId]) => titleId === id)
      return title(id, { place: place < 0 ? null : place, inLineUp: place >= 0 })
    }),
    thumbnails: [...used.map((id) => picture(id, { inLineUp: true, ...pictures[id] })), ...spare],
    lineUp: { phase, places, variants, testType: null, heldResults: false },
  }
}

export function show(items: PublishItemModel[], patch: Partial<PublishModel> = {}, live = true) {
  const model = publishModelWith(items, patch)
  const view = render(
    <PublishVideos projectId={FILM_ID} model={model} live={live} pulse="at-render" canFinish />,
  )
  return {
    ...view,
    refreshWith: (next: PublishItemModel[]) =>
      view.rerender(
        <PublishVideos
          projectId={FILM_ID}
          model={publishModelWith(next, patch)}
          live={live}
          pulse="at-render"
          canFinish
        />,
      ),
  }
}
export const bar = () => within(screen.getByRole('region', { name: 'Next step' }))
export const list = () => within(screen.getByRole('region', { name: 'Videos' }))
export const purple = () =>
  screen
    .getAllByRole('button')
    .filter((button) => /bg-\[var\(--color-accent\)\]/.test(button.className))
