import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { YoutubeTextComparison } from '@/lib/video-text'
import { UpdateOnYoutube } from './update-on-youtube'

vi.mock('../actions', () => ({ approveGate: vi.fn(), stopProject: vi.fn() }))
const compareWithYoutube = vi.fn()
const updateOnYoutube = vi.fn()
vi.mock('./youtube-text-actions', () => ({
  compareWithYoutube: (...args: unknown[]) => compareWithYoutube(...args),
  updateOnYoutube: (...args: unknown[]) => updateOnYoutube(...args),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const COMPARISON: YoutubeTextComparison = {
  live: { title: 'The live title', description: 'Old words.', tags: ['old'] },
  next: { description: 'New words.', tags: ['new'] },
  same: false,
  warning: null,
}

function show(props: Partial<React.ComponentProps<typeof UpdateOnYoutube>> = {}) {
  return render(
    <UpdateOnYoutube
      targetType="short"
      targetId="01HQ00000000000000000000S1"
      live
      blockedReason={null}
      {...props}
    />,
  )
}

const compare = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Update on YouTube' }))

beforeEach(() => {
  vi.clearAllMocks()
  compareWithYoutube.mockResolvedValue({ ok: true, comparison: COMPARISON })
  updateOnYoutube.mockResolvedValue({ ok: true })
})

describe('UpdateOnYoutube', () => {
  it('shows both texts first and sends nothing until the second press', async () => {
    const user = userEvent.setup()
    show()
    await compare(user)
    const now = within(screen.getByRole('region', { name: 'On YouTube now' }))
    expect(now.getByText('Old words.')).toBeInTheDocument()
    expect(now.getByText('Tags: old')).toBeInTheDocument()
    const next = within(screen.getByRole('region', { name: 'From the app' }))
    expect(next.getByText('New words.')).toBeInTheDocument()
    expect(next.getByText('Tags: new')).toBeInTheDocument()
    expect(screen.getByText(/title and thumbnail stay as they are/)).toBeInTheDocument()
    expect(updateOnYoutube).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Replace the text on YouTube' }))
    expect(updateOnYoutube).toHaveBeenCalledWith(
      'short',
      '01HQ00000000000000000000S1',
      expect.objectContaining({ live: COMPARISON.live, next: COMPARISON.next }),
    )
    expect(screen.queryByRole('region', { name: 'On YouTube now' })).toBeNull()
  })

  it('Cancel closes the comparison and sends nothing', async () => {
    const user = userEvent.setup()
    show()
    await compare(user)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('region', { name: 'On YouTube now' })).toBeNull()
    expect(updateOnYoutube).not.toHaveBeenCalled()
  })

  it('offers no replacement when YouTube already has the text', async () => {
    const user = userEvent.setup()
    compareWithYoutube.mockResolvedValue({ ok: true, comparison: { ...COMPARISON, same: true } })
    show()
    await compare(user)
    expect(screen.getByText('YouTube already has this text.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Replace the text on YouTube' })).toBeNull()
  })

  it('shows a warning beside the texts', async () => {
    const user = userEvent.setup()
    compareWithYoutube.mockResolvedValue({
      ok: true,
      comparison: { ...COMPARISON, warning: 'Check the chapter times.' },
    })
    show()
    await compare(user)
    expect(screen.getByRole('alert')).toHaveTextContent('Check the chapter times.')
  })

  it('keeps the comparison open when YouTube refuses', async () => {
    const user = userEvent.setup()
    updateOnYoutube.mockResolvedValue({ ok: false, error: 'quota spent' })
    show()
    await compare(user)
    await user.click(screen.getByRole('button', { name: 'Replace the text on YouTube' }))
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'quota spent' }))
    expect(screen.getByRole('region', { name: 'On YouTube now' })).toBeInTheDocument()
  })

  it('is disabled with its reason in words', () => {
    show({ blockedReason: 'Save the draft first.' })
    expect(screen.getByRole('button', { name: 'Update on YouTube' })).toBeDisabled()
    expect(screen.getByText('Save the draft first.')).toBeInTheDocument()
  })

  it('names mock mode on the button', () => {
    show({ live: false })
    expect(screen.getByRole('button', { name: 'Update on YouTube (mock)' })).toBeInTheDocument()
  })
})
