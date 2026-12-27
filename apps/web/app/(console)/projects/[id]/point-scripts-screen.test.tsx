import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PointScriptCard } from '@/lib/point-scripts-review'
import { shownScripts } from '@/lib/point-scripts-shown'
import { PointScriptsScreen } from './point-scripts-screen'

/**
 * The scripts screen: every script in full under its format's labels, edits
 * that survive the page reading itself again, and one press that buys the
 * voice and pictures of the set.
 */

// project-controls (for useAction) drags '../actions' in, and with it
// next-auth, which cannot load under jsdom.
vi.mock('../actions', () => ({
  approveGate: vi.fn(),
  stopProject: vi.fn(),
  restartStage: vi.fn(),
}))

const approvePointScripts = vi.fn()
const writePointScriptAgain = vi.fn()
vi.mock('./point-scripts-actions', () => ({
  approvePointScripts: (...args: unknown[]) => approvePointScripts(...args),
  writePointScriptAgain: (...args: unknown[]) => writePointScriptAgain(...args),
}))
const savePointScript = vi.fn()
const rewritePointScript = vi.fn()
vi.mock('./point-studio-actions', () => ({
  savePointScript: (...args: unknown[]) => savePointScript(...args),
  rewritePointScript: (...args: unknown[]) => rewritePointScript(...args),
}))

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('@/app/(console)/notice-actions', () => ({ dismissNoticeAction: vi.fn() }))

const PROJECT = '01J0000000000000000000000A'

const paragraphs = (n: number) =>
  [
    ['hook', 'Hook'],
    ['stakes', 'Why they asked'],
    ['delivery', 'The test'],
    ['resolution', 'What happened'],
    ['bridge', 'What it means'],
  ].map(([phase, label]) => ({
    phase: phase as PointScriptCard['paragraphs'][number]['phase'],
    label: label!,
    text: `Script ${n}, the ${phase} paragraph in full.`,
    chapterIndex: 0,
  }))

function card(n: number, over: Partial<PointScriptCard> = {}): PointScriptCard {
  return {
    pointId: `01HQ0000000000000000000P0${n}`,
    shortId: `01HQ0000000000000000000S0${n}`,
    title: `Script ${n} title`,
    study: null,
    state: 'ready',
    paragraphs: paragraphs(n),
    words: 140,
    estimatedRuntimeMs: 51_300,
    overLength: false,
    coldRead: { state: 'clear', open: [] },
    failure: null,
    ...over,
  }
}

const writing = (n: number) => card(n, { state: 'writing', paragraphs: [], shortId: null })
const failed = (n: number) =>
  card(n, {
    state: 'failed',
    paragraphs: [],
    failure: `The Short "Script ${n} title" was skipped: no facts.`,
  })

type Cards = PointScriptCard[]
const screenOf = (cards: Cards, over: { busy?: boolean; estimateUsd?: number } = {}) => (
  <PointScriptsScreen
    projectId={PROJECT}
    live={false}
    model={{ cards, busy: false, estimateUsd: 1.25, ...over }}
  />
)

const article = (n: number) => within(screen.getByRole('article', { name: `Script ${n} title` }))
const approve = () => screen.getByRole('button', { name: 'Approve scripts' })

beforeEach(() => {
  vi.clearAllMocks()
  for (const action of [approvePointScripts, writePointScriptAgain, savePointScript]) {
    action.mockResolvedValue({ ok: true })
  }
})

describe('PointScriptsScreen', () => {
  it('shows every paragraph in full under its label, with words and seconds', () => {
    render(screenOf([card(1, { study: 'Who was filmed.' }), card(2)]))

    for (const paragraph of paragraphs(1)) {
      expect(article(1).getByRole('textbox', { name: paragraph.label })).toHaveValue(paragraph.text)
    }
    expect(article(1).getByText('140 words, about 51.3 s')).toBeInTheDocument()
    expect(article(1).getByText(/Who was filmed/)).toBeInTheDocument()
    expect(article(2).getByRole('textbox', { name: 'Hook' })).toBeInTheDocument()
  })

  it('lists what the cold read left open, or says it did not run', () => {
    render(
      screenOf([
        card(1, { coldRead: { state: 'open', open: ['Which teachers?', 'Scores of what?'] } }),
        card(2, { coldRead: { state: 'skipped', open: [] } }),
        card(3, { coldRead: { state: 'edited', open: [] } }),
        card(4, { coldRead: null }),
      ]),
    )

    expect(article(1).getByText('Which teachers?')).toBeInTheDocument()
    expect(article(1).getByText('Scores of what?')).toBeInTheDocument()
    expect(article(2).getByText('The first-listener check did not run.')).toBeInTheDocument()
    for (const n of [1, 3, 4]) {
      expect(article(n).queryByText('The first-listener check did not run.')).toBeNull()
    }
    expect(article(3).queryByRole('list')).toBeNull()
  })

  it('shows why a script failed and writes it again', async () => {
    const user = userEvent.setup()
    render(screenOf([card(1), failed(2)]))

    expect(article(2).getByText(/was skipped: no facts/)).toBeInTheDocument()
    await user.click(article(2).getByRole('button', { name: 'Write it again' }))

    expect(writePointScriptAgain).toHaveBeenCalledWith(PROJECT, card(2).pointId)
  })

  it('approves with the cost and what it covers beside the button', async () => {
    const user = userEvent.setup()
    render(screenOf([card(1), card(2), failed(3)]))

    expect(
      screen.getByText(/\$1\.25 for the voice, pictures and build of 2 Shorts/),
    ).toBeInTheDocument()
    await user.click(approve())

    // Nothing is bought on the first press.
    expect(approvePointScripts).not.toHaveBeenCalled()
    expect(
      screen.getByText(/voice, pictures and build of 2 Shorts, about \$1\.25/),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Build 2 Shorts' }))

    expect(approvePointScripts).toHaveBeenCalledWith(
      PROJECT,
      shownScripts([card(1), card(2), failed(3)]),
    )
  })

  it('goes back from the confirm without buying', async () => {
    const user = userEvent.setup()
    render(screenOf([card(1)]))

    await user.click(approve())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(approve()).toBeEnabled()
    expect(approvePointScripts).not.toHaveBeenCalled()
  })

  it('says the estimate once, and not beside an open confirm that says it', async () => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1)]))
    const line = () => screen.queryByText(/^Estimated cost/)

    expect(line()).toHaveTextContent(
      /^Estimated cost: \$1\.25 for the voice, pictures and build of 1 Short$/,
    )
    await user.click(approve())
    expect(line()).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(line()).not.toBeNull()

    // A change under the confirm closes it, so the line is back.
    await user.click(approve())
    view.rerender(screenOf([card(1), card(2)]))
    expect(line()).not.toBeNull()
  })

  it('closes the confirm when the scripts change under it', async () => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1)]))
    await user.click(approve())

    view.rerender(screenOf([card(1), card(2)]))

    expect(screen.queryByRole('button', { name: 'Build 1 Short' })).toBeNull()
    expect(approve()).toBeEnabled()
  })

  it('reads the page again when the server says the scripts changed', async () => {
    const user = userEvent.setup()
    approvePointScripts.mockResolvedValue({ ok: false, error: 'These scripts have changed.' })
    render(screenOf([card(1)]))

    await user.click(approve())
    await user.click(screen.getByRole('button', { name: 'Build 1 Short' }))

    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('turns the text areas off while the approval is on its way', async () => {
    const user = userEvent.setup()
    approvePointScripts.mockReturnValue(new Promise(() => {}))
    render(screenOf([card(1)]))

    await user.click(approve())
    await user.click(screen.getByRole('button', { name: 'Build 1 Short' }))

    expect(article(1).getByRole('textbox', { name: 'Hook' })).toBeDisabled()
  })

  it.each([
    ['is gone', paragraphs(1).slice(0, 4)],
    [
      'is now another part',
      paragraphs(1).map((p, i) =>
        i === 4 ? { ...p, phase: 'resolution' as const, label: 'What happened' } : p,
      ),
    ],
  ])('keeps typed words apart when their paragraph %s', async (_, now) => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1)]))
    await user.type(article(1).getByRole('textbox', { name: 'What it means' }), ' More.')

    view.rerender(screenOf([card(1, { paragraphs: now })]))

    for (const box of article(1).getAllByRole('textbox')) {
      expect((box as HTMLTextAreaElement).value).not.toContain('More.')
    }
    expect(article(1).getByText(/rewritten since you typed/)).toBeInTheDocument()
    expect(article(1).getByText(/bridge paragraph in full\. More\./)).toBeInTheDocument()
    expect(approve()).toBeDisabled()
    await user.click(article(1).getByRole('button', { name: 'Discard my words' }))
    expect(approve()).toBeEnabled()
  })

  it('keeps typed words apart when their paragraph was rewritten elsewhere', async () => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1)]))
    await user.type(article(1).getByRole('textbox', { name: 'Hook' }), ' More.')

    // The same five parts, with another tab's words in the one typed in.
    const rewritten = paragraphs(1).map((p, i) =>
      i === 0 ? { ...p, text: 'Rewritten elsewhere.' } : p,
    )
    view.rerender(screenOf([card(1, { paragraphs: rewritten })]))

    const hook = article(1).getByRole('textbox', { name: 'Hook' })
    expect(hook).toHaveValue('Rewritten elsewhere.')
    // Typing here would take the stranded words' place, so it waits for Discard.
    expect(hook).toBeDisabled()
    expect(article(1).getByText(/rewritten since you typed/)).toBeInTheDocument()
    expect(article(1).getByText(/hook paragraph in full\. More\./)).toBeInTheDocument()
    expect(article(1).queryByRole('button', { name: 'Save the script' })).toBeNull()
    expect(approve()).toBeDisabled()
    await user.click(article(1).getByRole('button', { name: 'Discard my words' }))
    expect(hook).toBeEnabled()
    expect(hook).toHaveValue('Rewritten elsewhere.')
    expect(approve()).toBeEnabled()
  })

  it("strands nothing while the owner's own save is on its way", async () => {
    const user = userEvent.setup()
    savePointScript.mockReturnValue(new Promise(() => {}))
    const view = render(screenOf([card(1)]))
    const hook = article(1).getByRole('textbox', { name: 'Hook' })
    await user.clear(hook)
    await user.type(hook, 'Saved words here.')
    await user.click(article(1).getByRole('button', { name: 'Save the script' }))

    // Words added now would be neither the old ones nor the ones being saved.
    await user.type(hook, ' And more.')
    const saved = paragraphs(1).map((p, i) => (i === 0 ? { ...p, text: 'Saved words here.' } : p))
    view.rerender(screenOf([card(1, { paragraphs: saved })]))

    expect(article(1).queryByText(/rewritten since you typed/)).toBeNull()
    expect(article(1).getByRole('textbox', { name: 'Hook' })).toHaveValue('Saved words here.')
  })

  it('keeps Approve off while a script is being written', () => {
    render(screenOf([card(1), writing(2)], { busy: true }))

    expect(article(2).getByText('Being written…')).toBeInTheDocument()
    expect(approve()).toBeDisabled()
  })

  it('keeps Approve off while a card holds unsaved edits, and saves them', async () => {
    const user = userEvent.setup()
    render(screenOf([card(1), card(2)]))
    const hook = article(1).getByRole('textbox', { name: 'Hook' })

    await user.clear(hook)
    await user.type(hook, 'A new opening line.')

    expect(approve()).toBeDisabled()
    await user.click(article(1).getByRole('button', { name: 'Save the script' }))
    expect(savePointScript).toHaveBeenCalledWith(
      card(1).shortId,
      paragraphs(1).map(({ phase, text, chapterIndex }, index) => ({
        phase,
        text: index === 0 ? 'A new opening line.' : text,
        chapterIndex,
      })),
    )
  })

  it('keeps what is being typed when the page reads itself again', async () => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1), writing(2)], { busy: true }))
    const hook = article(1).getByRole('textbox', { name: 'Hook' })
    await user.clear(hook)
    await user.type(hook, 'Half a sentence ')

    view.rerender(screenOf([card(1), card(2)]))

    expect(article(1).getByRole('textbox', { name: 'Hook' })).toHaveValue('Half a sentence ')
    expect(article(2).getByRole('textbox', { name: 'Hook' })).toHaveValue(paragraphs(2)[0]!.text)
  })

  it('shows the stored words again once the save has landed', async () => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1)]))
    const hook = article(1).getByRole('textbox', { name: 'Hook' })
    await user.clear(hook)
    await user.type(hook, 'Saved words here. ')

    const saved = paragraphs(1).map((p, i) => (i === 0 ? { ...p, text: 'Saved words here.' } : p))
    view.rerender(screenOf([card(1, { paragraphs: saved })]))

    await waitFor(() => expect(approve()).toBeEnabled())
    expect(article(1).getByRole('textbox', { name: 'Hook' })).toHaveValue('Saved words here.')
    // A later rewrite must not be hidden behind the old edit.
    const rewritten = saved.map((p, i) => (i === 0 ? { ...p, text: 'Rewritten words.' } : p))
    view.rerender(screenOf([card(1, { paragraphs: rewritten })]))
    await waitFor(() =>
      expect(article(1).getByRole('textbox', { name: 'Hook' })).toHaveValue('Rewritten words.'),
    )
  })

  it('does not count a stray space as an edit, or let it hide a later rewrite', async () => {
    const user = userEvent.setup()
    const view = render(screenOf([card(1)]))
    await user.type(article(1).getByRole('textbox', { name: 'Hook' }), ' ')

    // The save trims it, so a space alone could never be saved away.
    expect(approve()).toBeEnabled()
    const rewritten = paragraphs(1).map((p, i) => (i === 0 ? { ...p, text: 'Rewritten.' } : p))
    view.rerender(screenOf([card(1, { paragraphs: rewritten })]))
    await waitFor(() =>
      expect(article(1).getByRole('textbox', { name: 'Hook' })).toHaveValue('Rewritten.'),
    )
  })

  it('offers a rewrite per card, saved only when used', async () => {
    const user = userEvent.setup()
    rewritePointScript.mockResolvedValue({
      ok: true,
      paragraphs: paragraphs(1).map(({ phase, chapterIndex }) => ({
        phase,
        chapterIndex,
        text: `A rewritten ${phase} paragraph.`,
      })),
    })
    render(screenOf([card(1), card(2)]))

    await user.click(article(1).getByRole('button', { name: 'Rewrite with AI (mock)' }))
    await user.click(await article(1).findByRole('button', { name: 'Use this rewrite' }))

    expect(rewritePointScript).toHaveBeenCalledWith(card(1).shortId, '', null)
    expect(savePointScript).toHaveBeenCalledWith(card(1).shortId, expect.any(Array))
    expect(toast).toHaveBeenCalledWith({ title: 'Rewrite saved' })
  })

  it('warns of a script that runs too long', () => {
    render(screenOf([card(1, { overLength: true, estimatedRuntimeMs: 63_000 })]))

    expect(article(1).getByText(/longer than a Short may run/)).toBeInTheDocument()
  })

  it('offers to continue without the Shorts when none is ready', async () => {
    const user = userEvent.setup()
    render(screenOf([failed(1)], { estimateUsd: 0 }))

    expect(screen.queryByRole('button', { name: 'Approve scripts' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Continue without these Shorts' }))

    expect(approvePointScripts).toHaveBeenCalledWith(PROJECT, shownScripts([failed(1)]))
  })

  it('reads the page again every 2.5 s while busy, and not otherwise', () => {
    vi.useFakeTimers()
    const view = render(screenOf([writing(1)], { busy: true }))
    vi.advanceTimersByTime(5000)
    expect(refresh).toHaveBeenCalledTimes(2)

    view.rerender(screenOf([card(1)]))
    vi.advanceTimersByTime(5000)
    expect(refresh).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})
