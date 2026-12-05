import type * as TiptapReact from '@tiptap/react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Notice, ShortsCandidate } from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  regenerateSection,
  requestScriptReview,
  saveChapterText,
  scriptReviewStatus,
} from './actions'
import { hedgeInstruction } from '@/lib/script-editing'
import { ScriptStudio, ShortsStrip } from './script-studio'

// The editor's options, captured so a test can fire its update hook.
const editorHooks: { onUpdate: (arg: unknown) => void }[] = []
vi.mock('@tiptap/react', async (importOriginal) => {
  const actual = await importOriginal<typeof TiptapReact>()
  return {
    ...actual,
    useEditor: (options: Parameters<typeof actual.useEditor>[0]) => {
      editorHooks.push(options as unknown as (typeof editorHooks)[number])
      return actual.useEditor(options)
    },
  }
})

vi.mock('./actions', () => ({
  applyRegeneratedText: vi.fn(),
  regenerateSection: vi.fn(),
  reorderScriptChapters: vi.fn(),
  requestScriptReview: vi.fn(),
  saveChapterText: vi.fn(),
  scriptReviewStatus: vi.fn(),
}))
vi.mock('@/app/(console)/c/[slug]/settings/voice-actions', () => ({ addPronunciation: vi.fn() }))
const dismissNoticeAction = vi.fn()
vi.mock('@/app/(console)/notice-actions', () => ({
  dismissNoticeAction: (...args: unknown[]) => dismissNoticeAction(...args),
}))
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

/**
 * Script Studio's Shorts strip (decision 293): what the marking's repair
 * changed, or why it stopped, with a Dismiss on each line. A stop leaves no
 * candidates, so the strip must still show for its notice alone.
 */

const notice = (id: string, kind: Notice['kind'], message: string): Notice => ({
  id,
  projectId: '01J0000000000000000000000P',
  subject: 'script',
  subjectId: null,
  kind,
  message,
  createdAt: new Date('2026-10-09T10:00:00Z'),
})

const candidate: ShortsCandidate = {
  chapterIndex: 0,
  startSentence: 'EY refused to sign the accounts.',
  endSentence: 'The shares collapsed in nine days.',
  hookRationale: 'The auditor said no.',
}

const STOPPED =
  'Shorts marking stopped: the answer was cut off at its length limit. You can mark Shorts again from the Shorts stage if you need them.'

describe('the Shorts strip (decision 293)', () => {
  beforeEach(() => {
    dismissNoticeAction.mockReset()
    refresh.mockReset()
  })

  it('says why the marking stopped, though the chapter has no candidates', () => {
    render(
      <ShortsStrip
        shorts={[]}
        notices={[notice('01J000000000000000000000S1', 'stopped', STOPPED)]}
      />,
    )
    expect(screen.getByText(STOPPED)).toHaveAttribute('role', 'status')
    expect(screen.getByRole('button', { name: 'Dismiss note' })).toBeInTheDocument()
    expect(screen.queryByText(/Shorts candidate/)).toBeNull()
  })

  it("shows what the marking's repair changed above the chapter's candidates", async () => {
    render(
      <ShortsStrip
        shorts={[candidate]}
        notices={[
          notice('01J000000000000000000000S2', 'trimmed', "Trimmed to fit: candidate 2's hook."),
        ]}
      />,
    )
    expect(screen.getByText("Trimmed to fit: candidate 2's hook.")).toHaveAttribute(
      'role',
      'status',
    )
    await userEvent.click(
      screen.getByRole('button', { name: /1 Shorts candidate in this chapter/ }),
    )
    expect(screen.getByText('The auditor said no.')).toBeInTheDocument()
  })

  it('shows nothing with no candidates and no notices', () => {
    const { container } = render(<ShortsStrip shorts={[]} notices={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('dismisses a notice from the strip', async () => {
    dismissNoticeAction.mockResolvedValue({ ok: true })
    render(
      <ShortsStrip
        shorts={[]}
        notices={[notice('01J000000000000000000000S1', 'stopped', STOPPED)]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss note' }))
    expect(dismissNoticeAction).toHaveBeenCalledWith('01J000000000000000000000S1')
  })
})

describe('the format fixed lines in the chapter editor', () => {
  const chapter = {
    id: '01J000000000000000000000C1',
    index: 0,
    title: 'The audit',
    contentMd: 'Settle in.\n\nEY refused to sign the accounts.\n\nSleep well.',
    warnings: [],
    estRuntimeSec: 12,
  } as never

  const studio = (fixedLines?: { introLine: string; outroLine: string }) => (
    <ScriptStudio
      hedgingRules=""
      channelId="01J000000000000000000000H1"
      projectId="01J0000000000000000000000P"
      scriptId="01J000000000000000000000S1"
      chapters={[chapter]}
      targetRuntimeMin={10}
      shorts={[]}
      usedFallbackModel={false}
      {...(fixedLines ? { fixedLines } : {})}
    />
  )

  it('shows each fixed line read-only, labelled', () => {
    render(studio({ introLine: 'Settle in.', outroLine: 'Sleep well.' }))
    expect(screen.getAllByText('Fixed line from the bible')).toHaveLength(2)
    expect(screen.getByText('Settle in.')).toBeInTheDocument()
    expect(screen.getByText('Sleep well.')).toBeInTheDocument()
  })

  it('keeps a new paragraph typed before the fixed closing line, and saves the line intact', async () => {
    vi.mocked(saveChapterText).mockResolvedValue({ ok: true } as never)
    render(studio({ introLine: 'Settle in.', outroLine: 'Sleep well.' }))
    await screen.findByLabelText('The audit narration')
    // jsdom cannot type into ProseMirror: feed the editor's own update hook the
    // text it would report after each key (an empty paragraph reads as a blank line).
    const type = (text: string) =>
      act(() => editorHooks.at(-1)!.onUpdate({ editor: { getText: () => text } }))
    const base = 'EY refused to sign the accounts.'
    type(`${base} A`)
    type(`${base} A\n\n`)
    type(`${base} A\n\n\n\n`)
    type(`${base} A\n\n\n\nB`)
    await waitFor(
      () => {
        const text = vi.mocked(saveChapterText).mock.calls.at(-1)![2]
        expect(text).toMatch(/accounts\. A\n\n+B\n\nSleep well\.$/)
        expect(text.startsWith('Settle in.\n\nEY refused')).toBe(true)
      },
      { timeout: 3000 },
    )
  })

  it('keeps a fixed line in the middle of a chapter read-only between two editors', async () => {
    vi.mocked(saveChapterText).mockResolvedValue({ ok: true } as never)
    const midChapter = {
      ...(chapter as object),
      contentMd: 'Hook?\n\nSettle in.\n\nStory.',
    } as never
    render(
      <ScriptStudio
        hedgingRules=""
        channelId="01J000000000000000000000H1"
        projectId="01J0000000000000000000000P"
        scriptId="01J000000000000000000000S1"
        chapters={[midChapter]}
        targetRuntimeMin={10}
        shorts={[]}
        usedFallbackModel={false}
        fixedLines={{ introLine: 'Settle in.', outroLine: '' }}
      />,
    )
    await screen.findByLabelText('The audit narration before the fixed line')
    expect(screen.getAllByText('Fixed line from the bible')).toHaveLength(1)
    expect(editorHooks.length).toBeGreaterThanOrEqual(2)
    act(() => editorHooks.at(-1)!.onUpdate({ editor: { getText: () => 'Story, edited.' } }))
    await waitFor(
      () => {
        const text = vi.mocked(saveChapterText).mock.calls.at(-1)![2]
        expect(text).toBe('Hook?\n\nSettle in.\n\nStory, edited.')
      },
      { timeout: 3000 },
    )
  })

  it('shows none for a format without fixed lines', () => {
    render(studio())
    expect(screen.queryByText('Fixed line from the bible')).toBeNull()
  })
})

describe('the Shorts strip when the format has Shorts off', () => {
  const chapter = {
    id: '01J000000000000000000000C1',
    index: 0,
    title: 'The audit',
    contentMd: 'EY refused to sign the accounts.',
    warnings: [],
    estRuntimeSec: 12,
  } as never

  const studio = (
    shorts: (typeof candidate)[],
    shortsOff: boolean,
    notices = [notice('01J000000000000000000000S1', 'stopped', STOPPED)],
  ) => (
    <ScriptStudio
      hedgingRules=""
      channelId="01J000000000000000000000H1"
      projectId="01J0000000000000000000000P"
      scriptId="01J000000000000000000000S1"
      chapters={[chapter]}
      targetRuntimeMin={10}
      shorts={shorts}
      usedFallbackModel={false}
      notices={notices}
      shortsOff={shortsOff}
    />
  )

  it('hides the strip when off with no candidates and no notices', () => {
    const { container } = render(studio([], true, []))
    expect(screen.queryByText(STOPPED)).toBeNull()
    expect(container.querySelector('section')).toBeNull()
  })

  it('shows the notices when Shorts are off', () => {
    render(studio([], true))
    expect(screen.getByText(STOPPED)).toBeInTheDocument()
  })

  it('still shows the strip when off but candidates exist, and when on', () => {
    const { unmount } = render(studio([candidate], true))
    expect(screen.getByText(STOPPED)).toBeInTheDocument()
    unmount()
    render(studio([], false))
    expect(screen.getByText(STOPPED)).toBeInTheDocument()
  })
})

describe('the gutter shows blocking and advisory warnings apart (decision 458)', () => {
  const contentMd = 'EY refused to sign. The shares fell. Nobody saw it coming.'
  const warn = (kind: string, sentence: string, extra: object = {}) => ({
    kind,
    sentence,
    message: `A note about ${kind}.`,
    ...extra,
  })
  const studio = (warnings: object[], text: string = contentMd) => (
    <ScriptStudio
      channelId="01J000000000000000000000H1"
      projectId="01J0000000000000000000000P"
      scriptId="01J000000000000000000000S1"
      chapters={
        [
          {
            id: '01J000000000000000000000C1',
            index: 0,
            title: 'The audit',
            contentMd: text,
            warnings,
            estRuntimeSec: 12,
          },
        ] as never
      }
      targetRuntimeMin={10}
      shorts={[]}
      usedFallbackModel={false}
      hedgingRules="Kilroy."
    />
  )
  const base = [
    warn('unsourced-claim', 'EY refused to sign.'),
    warn('style', 'The shares fell.'),
    warn('overstated-standing', 'Nobody saw it coming.', { severity: 'advisory' }),
  ]

  it('counts the two apart in the gutter header', () => {
    render(studio(base))
    expect(screen.getByText(/1 blocking · 2 advisory/)).toBeInTheDocument()
  })

  it('offers the channel hedge only for a missing-alleged warning', () => {
    const { unmount } = render(studio(base))
    expect(screen.queryByRole('button', { name: /Rewrite with the channel's hedge/ })).toBeNull()
    unmount()
    render(studio([...base, warn('missing-alleged', 'The shares fell.')]))
    expect(
      screen.getByRole('button', { name: /Rewrite with the channel's hedge/ }),
    ).toBeInTheDocument()
  })

  const twoParagraphs =
    'EY refused to sign. Then it left.\n\nThe shares fell. Nobody saw it coming.'

  it('sends the warning paragraph, not the sentence, with the channel hedge instruction', async () => {
    vi.mocked(regenerateSection).mockResolvedValue({ ok: true, proposal: 'Reportedly, it fell.' })
    render(studio([warn('missing-alleged', 'The shares fell.')], twoParagraphs))
    await userEvent.click(screen.getByRole('button', { name: /Rewrite with the channel's hedge/ }))
    await waitFor(() =>
      expect(regenerateSection).toHaveBeenCalledWith(
        '01J0000000000000000000000P',
        '01J000000000000000000000C1',
        'The shares fell. Nobody saw it coming.',
        hedgeInstruction('Kilroy.'),
      ),
    )
  })

  it('shows what a rewrite adds, and still lets the owner accept', async () => {
    vi.mocked(regenerateSection).mockResolvedValue({
      ok: true,
      proposal: 'The shares fell in 1999. Nobody saw it coming.',
      addedFacts: ['1999'],
    })
    render(studio([warn('craft', 'The shares fell.')], twoParagraphs))
    await userEvent.click(screen.getByRole('button', { name: /Rewrite this passage/ }))
    expect(await screen.findByText('This rewrite adds: 1999')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Apply/ })).toBeEnabled()
  })

  it('offers a passage rewrite for a craft warning', () => {
    render(studio([warn('craft', 'The shares fell.')]))
    expect(screen.getByRole('button', { name: /Rewrite this passage/ })).toBeInTheDocument()
  })

  it('states the channel rules in the hedge instruction', () => {
    expect(hedgeInstruction('Kilroy.').endsWith('Kilroy.')).toBe(true)
  })
})

describe('Recheck and fix (spec 3.4)', () => {
  const chapter = {
    id: '01J000000000000000000000C1',
    index: 0,
    title: 'The audit',
    contentMd: 'EY refused to sign the accounts.',
    warnings: [],
    estRuntimeSec: 12,
  } as never

  const studio = (
    extra: {
      scriptStatus?: 'draft' | 'self_checked' | 'approved'
      runnerAtGate?: boolean
      reviewRunning?: boolean
      chapters?: never[]
      fixedLines?: { introLine: string; outroLine: string }
    } = {},
  ) => (
    <ScriptStudio
      hedgingRules=""
      channelId="01J000000000000000000000H1"
      projectId="01J0000000000000000000000P"
      scriptId="01J000000000000000000000S1"
      chapters={extra.chapters ?? [chapter]}
      targetRuntimeMin={10}
      shorts={[]}
      usedFallbackModel={false}
      scriptStatus={extra.scriptStatus ?? 'self_checked'}
      runnerAtGate={extra.runnerAtGate ?? true}
      reviewRunning={extra.reviewRunning ?? false}
      {...(extra.fixedLines ? { fixedLines: extra.fixedLines } : {})}
    />
  )

  beforeEach(() => {
    vi.mocked(requestScriptReview).mockReset()
    vi.mocked(scriptReviewStatus).mockReset()
    vi.mocked(saveChapterText).mockReset()
    vi.mocked(saveChapterText).mockResolvedValue({ ok: true } as never)
    refresh.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const editorOf = () => screen.getByLabelText('The audit narration')
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })

  it('offers the button in the header for a script waiting at its gate', async () => {
    render(studio())
    await screen.findByLabelText('The audit narration')
    expect(screen.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled()
  })

  it('is absent when the script is not self-checked, or its runner is not at the gate', () => {
    const { unmount } = render(studio({ scriptStatus: 'approved' }))
    expect(screen.queryByRole('button', { name: /Recheck and fix/ })).toBeNull()
    unmount()
    const second = render(studio({ scriptStatus: 'draft' }))
    expect(screen.queryByRole('button', { name: /Recheck and fix/ })).toBeNull()
    second.unmount()
    render(studio({ runnerAtGate: false }))
    expect(screen.queryByRole('button', { name: /Recheck and fix/ })).toBeNull()
  })

  it('locks the button and every editor while it runs, polls every 5 s, then refreshes and unlocks', async () => {
    vi.mocked(requestScriptReview).mockResolvedValue({ ok: true })
    vi.mocked(scriptReviewStatus)
      .mockResolvedValueOnce({ running: true })
      .mockResolvedValueOnce({ running: false })
    render(studio())
    await screen.findByLabelText('The audit narration')
    expect(editorOf()).toHaveAttribute('contenteditable', 'true')
    vi.useFakeTimers()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Recheck and fix' }))
    })

    expect(requestScriptReview).toHaveBeenCalledWith(
      '01J0000000000000000000000P',
      '01J000000000000000000000S1',
    )
    expect(screen.getByRole('button', { name: 'Rechecking...' })).toBeDisabled()
    expect(editorOf()).toHaveAttribute('contenteditable', 'false')

    await advance(4900)
    expect(scriptReviewStatus).not.toHaveBeenCalled()
    await advance(200)
    expect(scriptReviewStatus).toHaveBeenCalledTimes(1)
    expect(scriptReviewStatus).toHaveBeenCalledWith(
      '01J0000000000000000000000P',
      '01J000000000000000000000S1',
    )
    expect(screen.getByRole('button', { name: 'Rechecking...' })).toBeDisabled()
    const refreshedWhileRunning = refresh.mock.calls.length

    await advance(5000)
    expect(scriptReviewStatus).toHaveBeenCalledTimes(2)
    expect(refresh.mock.calls.length).toBe(refreshedWhileRunning + 1)
    expect(screen.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled()
    expect(editorOf()).toHaveAttribute('contenteditable', 'true')

    // Done: the polling stops.
    await advance(20000)
    expect(scriptReviewStatus).toHaveBeenCalledTimes(2)
  })

  it('stays unlocked and offers the button again when the request is refused', async () => {
    vi.mocked(requestScriptReview).mockResolvedValue({
      ok: false,
      error: 'A recheck is already running',
    })
    render(studio())
    await screen.findByLabelText('The audit narration')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Recheck and fix' }))
    })
    expect(screen.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled()
    expect(editorOf()).toHaveAttribute('contenteditable', 'true')
  })

  it('opens locked and polling when a recheck is already running on load', async () => {
    vi.mocked(scriptReviewStatus).mockResolvedValue({ running: false })
    // Fake timers from the start, since the poll begins at first render; the
    // real clock still ticks so findBy can wait for the editor.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(studio({ reviewRunning: true }))
    await screen.findByLabelText('The audit narration')
    expect(screen.getByRole('button', { name: 'Rechecking...' })).toBeDisabled()
    expect(editorOf()).toHaveAttribute('contenteditable', 'false')
    await advance(5100)
    expect(scriptReviewStatus).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("shows the review's revised text once the refreshed page lands, and the next save builds on it", async () => {
    vi.mocked(scriptReviewStatus).mockResolvedValue({ running: false })
    vi.mocked(saveChapterText).mockResolvedValue({ ok: true } as never)
    const fixedLines = { introLine: 'Settle in.', outroLine: '' }
    const loaded = { ...(chapter as object), contentMd: 'Hook?\n\nSettle in.\n\nStory.' } as never
    // The review rewrote the opening, before the fixed line; the owner then edits after it.
    const revised = {
      ...(chapter as object),
      contentMd: 'Hook, revised.\n\nSettle in.\n\nStory.',
    } as never
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { rerender } = render(studio({ reviewRunning: true, chapters: [loaded], fixedLines }))
    const lead = 'The audit narration before the fixed line'
    expect(await screen.findByLabelText(lead)).toHaveTextContent('Hook?')

    await advance(5100)
    expect(refresh).toHaveBeenCalledTimes(1)
    // The refreshed page: the mark is gone and the chapter holds the review's revision.
    rerender(studio({ reviewRunning: false, chapters: [revised], fixedLines }))

    await waitFor(() => expect(screen.getByLabelText(lead)).toHaveTextContent('Hook, revised.'))
    expect(screen.getByLabelText(lead)).toHaveAttribute('contenteditable', 'true')
    act(() => editorHooks.at(-1)!.onUpdate({ editor: { getText: () => 'Story, edited.' } }))
    await advance(600)
    await waitFor(() =>
      expect(vi.mocked(saveChapterText).mock.calls.at(-1)![2]).toBe(
        'Hook, revised.\n\nSettle in.\n\nStory, edited.',
      ),
    )
  })

  it('keeps the editor locked until the refreshed page lands after the poll', async () => {
    vi.mocked(scriptReviewStatus).mockResolvedValue({ running: false })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(studio({ reviewRunning: true }))
    await screen.findByLabelText('The audit narration')
    await advance(5100)
    expect(refresh).toHaveBeenCalledTimes(1)
    // The refresh has not landed: typing now would save over the review's revision.
    expect(editorOf()).toHaveAttribute('contenteditable', 'false')
  })

  it('saves a pending keystroke before it sends the recheck', async () => {
    let landed: (value: never) => void = () => {}
    vi.mocked(saveChapterText).mockImplementation(
      () => new Promise((resolve) => (landed = resolve as never)),
    )
    vi.mocked(requestScriptReview).mockResolvedValue({ ok: true })
    render(studio())
    await screen.findByLabelText('The audit narration')
    act(() => editorHooks.at(-1)!.onUpdate({ editor: { getText: () => 'EY refused, typed.' } }))

    // Pressed before the autosave's 500 ms debounce has fired.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Recheck and fix' }))
    })
    expect(saveChapterText).toHaveBeenCalledWith(
      '01J0000000000000000000000P',
      '01J000000000000000000000C1',
      'EY refused, typed.',
    )
    expect(requestScriptReview).not.toHaveBeenCalled()

    await act(async () => {
      landed({ ok: true } as never)
    })
    await waitFor(() => expect(requestScriptReview).toHaveBeenCalledTimes(1))
    expect(saveChapterText).toHaveBeenCalledTimes(1)
  })

  it('does not send the recheck when the pending keystroke fails to save', async () => {
    vi.mocked(saveChapterText).mockResolvedValue({ ok: false, error: 'Database down' } as never)
    render(studio())
    await screen.findByLabelText('The audit narration')
    act(() => editorHooks.at(-1)!.onUpdate({ editor: { getText: () => 'EY refused, typed.' } }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Recheck and fix' }))
    })
    expect(saveChapterText).toHaveBeenCalledTimes(1)
    expect(requestScriptReview).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Recheck and fix' })).toBeEnabled()
  })

  it('locks the reorder handles while it runs, and says why', async () => {
    const second = { ...(chapter as object), id: '01J000000000000000000000C2', index: 1 } as never
    vi.mocked(scriptReviewStatus).mockResolvedValue({ running: true })
    const { rerender } = render(studio({ reviewRunning: true, chapters: [chapter, second] }))
    await screen.findByLabelText('The audit narration')
    for (const handle of screen.getAllByRole('button', { name: /^Reorder The audit/ })) {
      expect(handle).toBeDisabled()
    }
    expect(screen.getByText(/A recheck is running/)).toBeInTheDocument()

    rerender(studio({ reviewRunning: false, chapters: [chapter, second] }))
    for (const handle of screen.getAllByRole('button', { name: /^Reorder The audit/ })) {
      expect(handle).toBeEnabled()
    }
    expect(screen.queryByText(/A recheck is running/)).toBeNull()
  })

  it('stops polling when it unmounts', async () => {
    vi.mocked(scriptReviewStatus).mockResolvedValue({ running: true })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { unmount } = render(studio({ reviewRunning: true }))
    await screen.findByLabelText('The audit narration')
    await advance(5100)
    expect(scriptReviewStatus).toHaveBeenCalledTimes(1)
    unmount()
    await advance(30000)
    expect(scriptReviewStatus).toHaveBeenCalledTimes(1)
  })
})
