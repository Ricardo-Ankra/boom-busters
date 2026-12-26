import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import { MasterPanel } from './master-panel'

vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('./line-up-actions', () => ({
  lineUpThePairs: vi.fn(),
  saveVariantAction: vi.fn(),
  moveVariantFirstAction: vi.fn(),
  removeVariantAction: vi.fn(),
  markLineUpTestStarted: vi.fn(),
  recordLineUpResult: vi.fn(),
  addAsVariant: vi.fn(),
}))
vi.mock('@/app/(console)/c/[slug]/settings/thumbnail-reference-actions', () => ({
  addWinnerToReferences: vi.fn(),
}))
vi.mock('./thumbnail-set', () => ({ ThumbnailSet: () => <div>ThumbnailSet stand-in</div> }))
vi.mock('./write-text', () => ({ WriteText: () => <div>WriteText stand-in</div> }))
vi.mock('./title-candidates', () => ({
  TitleCandidates: () => <div>TitleCandidates stand-in</div>,
}))
vi.mock('./description-editor', () => ({
  DescriptionEditor: ({ disabled }: { disabled: boolean }) => (
    <div>DescriptionEditor stand-in {disabled ? 'disabled' : 'enabled'}</div>
  ),
}))

function item(phase: 'open' | 'published'): PublishItemModel {
  return {
    targetId: 'p1',
    label: 'WeWork',
    studioUrl: null,
    record: {
      status: phase === 'open' ? 'draft' : 'live',
      testStartedAtIso: null,
      testEndedAtIso: null,
      thumbnails: [],
      titles: [],
      text: EMPTY_TEXT_PROP,
      youtubeTextPending: false,
      uploadWaitsUntilIso: null,
      lineUp: { phase, variants: [], places: [], testType: null, heldResults: false },
    } as unknown as PublishRecordProp,
  } as PublishItemModel
}

describe('MasterPanel', () => {
  it('the master panel opens on the test kit once the video is on YouTube and not before', () => {
    const { unmount } = render(
      <MasterPanel item={item('open')} model={{} as PublishModel} live={false} />,
    )
    expect(screen.queryByRole('heading', { name: 'Test kit' })).not.toBeInTheDocument()
    expect(screen.getByText('Full video: WeWork')).toBeInTheDocument()
    expect(screen.getByText('WriteText stand-in')).toBeInTheDocument()
    for (const name of [
      '1 Titles',
      '2 Thumbnails',
      '3 Line-up for YouTube',
      '4 Description and tags',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    }
    expect(screen.getByText('DescriptionEditor stand-in enabled')).toBeInTheDocument()
    unmount()

    render(<MasterPanel item={item('published')} model={{} as PublishModel} live={false} />)
    const kit = screen.getByRole('heading', { name: 'Test kit' })
    const titles = screen.getByRole('heading', { name: '1 Titles' })
    expect(kit.compareDocumentPosition(titles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The text stays open there: "Update on YouTube" sends it (decision 575).
    expect(screen.getByText('DescriptionEditor stand-in enabled')).toBeInTheDocument()
  })

  it('closes the description while the upload is in flight', () => {
    const uploading = item('open')
    uploading.record!.status = 'uploading'
    render(<MasterPanel item={uploading} model={{} as PublishModel} live={false} />)
    expect(screen.getByText('DescriptionEditor stand-in disabled')).toBeInTheDocument()
  })

  it('closes the description while a run is writing it', () => {
    const writing = item('open')
    writing.record!.text = {
      ...EMPTY_TEXT_PROP,
      job: { running: true, state: 'running', step: 'Writing', error: '' },
    }
    render(<MasterPanel item={writing} model={{} as PublishModel} live={false} />)
    expect(screen.getByText('DescriptionEditor stand-in disabled')).toBeInTheDocument()
  })

  it('treats a record not yet saved as open with no variants', () => {
    const empty = {
      targetId: 'p1',
      label: 'WeWork',
      studioUrl: null,
      record: null,
    } as PublishItemModel
    render(<MasterPanel item={empty} model={{} as PublishModel} live={false} />)
    expect(screen.queryByRole('heading', { name: 'Test kit' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '3 Line-up for YouTube' })).toBeInTheDocument()
  })
})
