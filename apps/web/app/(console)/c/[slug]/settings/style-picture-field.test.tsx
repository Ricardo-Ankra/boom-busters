import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StylePictureField } from './style-picture-field'

const createStylePictureUploadAction = vi.fn()
const finaliseStylePictureAction = vi.fn()
const drawStyleScenesAction = vi.fn()
const chooseStyleSceneAction = vi.fn()
const removeStylePictureAction = vi.fn()
vi.mock('./style-picture-actions', () => ({
  createStylePictureUploadAction: (...a: unknown[]) => createStylePictureUploadAction(...a),
  finaliseStylePictureAction: (...a: unknown[]) => finaliseStylePictureAction(...a),
  drawStyleScenesAction: (...a: unknown[]) => drawStyleScenesAction(...a),
  chooseStyleSceneAction: (...a: unknown[]) => chooseStyleSceneAction(...a),
  removeStylePictureAction: (...a: unknown[]) => removeStylePictureAction(...a),
}))
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
const toast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast }) }))

const CHANNEL_ID = '01J00000000000000000000002'
const HINT =
  "Every portrait, set and still on this channel is drawn in this picture's style. Use a scene with no people in it."

const candidate = (n: number, over: Record<string, unknown> = {}) => ({
  id: `scene-${n}`,
  provider: 'google',
  kind: 'image' as const,
  sourceUrl: `data:image/png;base64,AAA${n}`,
  thumbUrl: `data:image/png;base64,AAA${n}`,
  width: 1344,
  height: 768,
  licence: '[mock] Generated',
  summary: `Scene ${n}`,
  ...over,
})

function renderField(
  over: {
    picture?: { url: string | null; width: number; height: number } | null
    disabled?: boolean
  } = {},
) {
  return render(
    <StylePictureField
      channelId={CHANNEL_ID}
      picture={over.picture === undefined ? null : over.picture}
      disabled={over.disabled ?? false}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('StylePictureField', () => {
  it('offers Upload and Draw style scenes, and no Remove, with no picture', () => {
    renderField()
    expect(screen.getByRole('button', { name: 'Upload style picture' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Draw style scenes/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Draw style scenes/ }).textContent).toContain(
      'est. $0.45',
    )
    expect(screen.queryByRole('button', { name: 'Remove style picture' })).toBeNull()
    expect(screen.getByText(HINT)).toBeTruthy()
  })

  it('shows the picture and Remove when there is one', async () => {
    removeStylePictureAction.mockResolvedValue({ ok: true, draft: {} })
    renderField({ picture: { url: 'https://r2.example/style.png', width: 1344, height: 768 } })
    const image = screen.getByRole('img', { name: 'The channel style picture' })
    expect(image.getAttribute('src')).toBe('https://r2.example/style.png')
    await userEvent.click(screen.getByRole('button', { name: 'Remove style picture' }))
    await waitFor(() => expect(removeStylePictureAction).toHaveBeenCalledWith(CHANNEL_ID))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('draws three candidates and keeps the one chosen, by its key', async () => {
    drawStyleScenesAction.mockResolvedValue({
      ok: true,
      candidates: [
        candidate(1, { r2Key: `boom-busters/style-candidates/${CHANNEL_ID}/a.png` }),
        candidate(2),
        candidate(3),
      ],
    })
    chooseStyleSceneAction.mockResolvedValue({ ok: true, draft: {} })
    renderField()
    await userEvent.click(screen.getByRole('button', { name: /Draw style scenes/ }))
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Use this one' })).toHaveLength(3),
    )
    expect(drawStyleScenesAction).toHaveBeenCalledWith(CHANNEL_ID)

    await userEvent.click(screen.getAllByRole('button', { name: 'Use this one' })[0]!)
    await waitFor(() =>
      expect(chooseStyleSceneAction).toHaveBeenCalledWith(CHANNEL_ID, {
        r2Key: `boom-busters/style-candidates/${CHANNEL_ID}/a.png`,
        width: 1344,
        height: 768,
      }),
    )
    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: 'Use this one' })).toHaveLength(0),
    )
  })

  it('sends a mock candidate by its data URL when it has no key', async () => {
    drawStyleScenesAction.mockResolvedValue({
      ok: true,
      candidates: [candidate(1), candidate(2), candidate(3)],
    })
    chooseStyleSceneAction.mockResolvedValue({ ok: true, draft: {} })
    renderField()
    await userEvent.click(screen.getByRole('button', { name: /Draw style scenes/ }))
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Use this one' })).toHaveLength(3),
    )
    await userEvent.click(screen.getAllByRole('button', { name: 'Use this one' })[1]!)
    await waitFor(() =>
      expect(chooseStyleSceneAction).toHaveBeenCalledWith(CHANNEL_ID, {
        sourceUrl: 'data:image/png;base64,AAA2',
        width: 1344,
        height: 768,
      }),
    )
  })

  it('says why a draw was refused, in words', async () => {
    drawStyleScenesAction.mockResolvedValue({
      ok: false,
      error: 'Picture uploads need R2 configured; there is nowhere to store them.',
    })
    renderField()
    await userEvent.click(screen.getByRole('button', { name: /Draw style scenes/ }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Picture uploads need R2 configured'),
    )
    expect(screen.queryAllByRole('button', { name: 'Use this one' })).toHaveLength(0)
  })

  it('uploads a picture through the presign, PUT and finalise steps', async () => {
    createStylePictureUploadAction.mockResolvedValue({ ok: true, url: 'https://r2/put' })
    finaliseStylePictureAction.mockResolvedValue({ ok: true, draft: {} })
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    renderField()
    const file = new File([new Uint8Array([1, 2, 3])], 'style.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Style picture file'), file)
    await waitFor(() => expect(finaliseStylePictureAction).toHaveBeenCalled())
    expect(createStylePictureUploadAction).toHaveBeenCalledWith(
      CHANNEL_ID,
      expect.objectContaining({ mimeType: 'image/png', fileSize: 3 }),
    )
    expect(fetchMock).toHaveBeenCalledWith(
      'https://r2/put',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(refresh).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('stands every button down while disabled', () => {
    renderField({
      picture: { url: null, width: 10, height: 10 },
      disabled: true,
    })
    for (const button of screen.getAllByRole('button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true)
    }
  })
})
