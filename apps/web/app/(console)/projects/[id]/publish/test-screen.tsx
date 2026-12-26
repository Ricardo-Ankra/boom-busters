import { render, screen, within } from '@testing-library/react'
import { vi } from 'vitest'
import type { TitleCandidateProp, TitlePlaceProp } from '@/lib/line-up-model'
import { FILM_ID, filmItem, publishModelWith, shortItem } from '@/lib/publish-item.fixture'
import type { DeepPartial } from '@/lib/publish-item.fixture'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { PublishVideos } from './publish-videos'
import { refresh, toast } from './test-actions'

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

export function show(items: PublishItemModel[], patch: Partial<PublishModel> = {}, live = true) {
  const model = publishModelWith(items, patch)
  const view = render(<PublishVideos projectId={FILM_ID} model={model} live={live} canFinish />)
  return {
    ...view,
    refreshWith: (next: PublishItemModel[]) =>
      view.rerender(
        <PublishVideos
          projectId={FILM_ID}
          model={publishModelWith(next, patch)}
          live={live}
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
