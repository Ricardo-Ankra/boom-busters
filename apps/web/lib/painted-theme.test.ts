// @vitest-environment node

import { paletteIssues } from '@boom-busters/compositions'
import { mockPaintedTheme } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, EMPTY_BIBLE, ValidationError } from '@boom-busters/schemas'
import type { ChannelBible, ChannelCharacter } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as DbModule from '@boom-busters/db'
import type * as ProvidersModule from '@boom-busters/providers'
import { proposePaintedTheme } from './painted-theme'

/**
 * The painted theme proposal with the model call mocked and counted: at most
 * two calls per Propose, the second told what was wrong.
 */

const state = vi.hoisted(() => ({
  bible: null as unknown,
  character: null as unknown,
  settings: null as unknown,
  mock: false,
  answers: [] as string[],
  requests: [] as { messages: { content: string }[]; maxTokens: number }[],
  options: [] as { purpose?: string }[],
  truncated: [] as boolean[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({ db: {} }))
vi.mock('@boom-busters/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  currentBible: async () => ({ bible: state.bible }),
  getActiveChannelCharacter: async () => state.character,
  getChannelSettings: async () => state.settings,
}))
vi.mock('@boom-busters/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof ProvidersModule>()),
  mockProvidersEnabled: () => state.mock,
}))
vi.mock('@/lib/storage', () => ({
  getObjectBytes: async () => ({ bytes: new Uint8Array([1]), contentType: 'image/jpeg' }),
}))
vi.mock('@/lib/reference-images', () => ({
  imageForModel: async () => ({ mimeType: 'image/jpeg', data: 'AA==' }),
}))
vi.mock('@/lib/llm', () => ({
  callLlm: vi.fn(
    async (
      request: { messages: { content: string }[]; maxTokens: number },
      options: { purpose?: string },
    ) => {
      state.requests.push(request)
      state.options.push(options)
      const text = state.answers.shift()
      if (text === undefined) throw new Error('no answer queued')
      return { text, truncated: state.truncated.shift() ?? false }
    },
  ),
}))

const CHANNEL = '01HZZZZZZZZZZZZZZZZZZZZZZZ'
const CURRENT = {
  colors: DEFAULT_SETTINGS.brandKit.colors,
  fonts: { heading: 'Inter', title: 'Inter', body: 'Inter' },
  styleGuideMd: 'Things rise and settle.',
}

const paintedBible = (): ChannelBible => ({
  ...EMPTY_BIBLE,
  medium: 'painting',
  paintedStyleLine: 'loose gouache on cream paper',
})

const photo = {
  view: 'front',
  r2Key: 'k/front.jpg',
  mimeType: 'image/jpeg',
  sha256: 'x',
  bytes: 1,
} as unknown as ChannelCharacter['photos'][number]

function character(): ChannelCharacter {
  return {
    id: '01HZZZZZZZZZZZZZZZZZZZZZZY',
    channelId: CHANNEL,
    name: 'Viewer',
    role: 'viewer',
    identityString: '',
    guardrail: '',
    photos: [photo],
    reference: null,
  } as unknown as ChannelCharacter
}

function answer(overrides: Record<string, unknown> = {}): string {
  const good = mockPaintedTheme(CURRENT)
  return JSON.stringify({ ...good, ...overrides })
}

async function llmCalls(): Promise<number> {
  const { callLlm } = await import('@/lib/llm')
  return vi.mocked(callLlm).mock.calls.length
}

beforeEach(async () => {
  const { callLlm } = await import('@/lib/llm')
  vi.mocked(callLlm).mockClear()
  state.bible = paintedBible()
  state.character = character()
  state.settings = {
    ...DEFAULT_SETTINGS,
    brandKit: {
      ...DEFAULT_SETTINGS.brandKit,
      typography: {
        ...DEFAULT_SETTINGS.brandKit.typography,
        heading: { ...DEFAULT_SETTINGS.brandKit.typography.heading, family: 'Inter' },
        title: { ...DEFAULT_SETTINGS.brandKit.typography.title, family: 'Inter' },
        body: { ...DEFAULT_SETTINGS.brandKit.typography.body, family: 'Inter' },
      },
    },
    motion: { ...DEFAULT_SETTINGS.motion, styleGuideMd: CURRENT.styleGuideMd },
  }
  state.mock = false
  state.answers = []
  state.requests = []
  state.options = []
  state.truncated = []
})

describe('proposePaintedTheme', () => {
  it('refuses a channel with no picture, before any call', async () => {
    state.character = null
    await expect(proposePaintedTheme(CHANNEL)).rejects.toThrow(
      'Upload a picture of the recurring character first.',
    )
    expect(await llmCalls()).toBe(0)
  })

  it('refuses a photograph bible, before any call', async () => {
    state.bible = { ...EMPTY_BIBLE, medium: 'photograph' }
    const failure = proposePaintedTheme(CHANNEL)
    await expect(failure).rejects.toBeInstanceOf(ValidationError)
    await expect(failure).rejects.toThrow("Set the channel's medium to painting first.")
    expect(await llmCalls()).toBe(0)
  })

  it('returns the mock proposal in mock mode, with no call', async () => {
    state.mock = true
    const result = await proposePaintedTheme(CHANNEL)
    expect(result.proposal.colors).toEqual(mockPaintedTheme(CURRENT).colors)
    expect(result.issues).toEqual([])
    expect(result.notes).toEqual([])
    expect(await llmCalls()).toBe(0)
  })

  it('makes one call when the first answer passes', async () => {
    state.answers = [answer()]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(1)
    expect(result.issues).toEqual([])
    expect(result.proposal.fonts.body).toBe('Nunito')
  })

  it('asks again naming a contrast failure, then takes the passing answer', async () => {
    const bad = { ...mockPaintedTheme(CURRENT).colors, textPrimary: '#f4efe4' }
    expect(paletteIssues(bad).length).toBeGreaterThan(0)
    state.answers = [answer({ colors: bad }), answer()]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    const second = state.requests[1]!.messages.at(-1)!.content
    expect(second).toContain('textPrimary')
    expect(second).toContain('the background')
    expect(result.issues).toEqual([])
  })

  it('reports the remaining colour issues when both answers fail', async () => {
    const bad = { ...mockPaintedTheme(CURRENT).colors, textPrimary: '#f4efe4' }
    state.answers = [answer({ colors: bad }), answer({ colors: bad })]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    expect(result.issues.length).toBeGreaterThan(0)
  })

  it('keeps the current family for an unknown font and says so', async () => {
    const fonts = { heading: 'Zzyzx Not A Font', title: 'Fraunces', body: 'Nunito' }
    state.answers = [answer({ fonts }), answer({ fonts })]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    expect(result.proposal.fonts.heading).toBe('Inter')
    expect(result.proposal.fonts.title).toBe('Fraunces')
    expect(result.notes.join(' ')).toContain('Zzyzx Not A Font')
  })

  it('leaves out a style guide that is still too long on the second answer', async () => {
    const long = 'x'.repeat(4001)
    state.answers = [answer({ styleGuideMd: long }), answer({ styleGuideMd: long })]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    expect(result.proposal.styleGuideMd).toBeNull()
    expect(result.notes).toContain('The style guide came back too long, so it was left out.')
  })

  it('doubles the budget and says why when the first reply was cut off', async () => {
    state.answers = ['{"colors": {"primary": "#3b2', answer()]
    state.truncated = [true, false]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    expect(state.requests[1]!.maxTokens).toBe(state.requests[0]!.maxTokens * 2)
    expect(state.options[0]!.purpose).toBeUndefined()
    expect(state.options[1]!.purpose).toBe('retry: cut off')
    // A cut-off is asked again as it was; no refusal note is added.
    expect(state.requests[1]!.messages).toHaveLength(1)
    expect(result.issues).toEqual([])
  })

  it('marks a retry after a refusal with its purpose and keeps the budget', async () => {
    state.answers = ['not json', answer()]
    await proposePaintedTheme(CHANNEL)
    expect(state.requests[1]!.maxTokens).toBe(state.requests[0]!.maxTokens)
    expect(state.options[1]!.purpose).toBe('retry: refused')
  })

  it('asks again after an unparseable first answer, and throws if the second is too', async () => {
    state.answers = ['not json', 'still not json']
    await expect(proposePaintedTheme(CHANNEL)).rejects.toBeInstanceOf(ValidationError)
    expect(await llmCalls()).toBe(2)
  })

  it('falls back to the first proposal when the second cannot be read', async () => {
    const bad = { ...mockPaintedTheme(CURRENT).colors, textPrimary: '#f4efe4' }
    state.answers = [answer({ colors: bad }), 'not json']
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    expect(result.issues.length).toBeGreaterThan(0)
    expect(result.notes).toContain('The second answer could not be read, so the first is shown.')
  })

  it('recovers when only the first answer is unparseable', async () => {
    state.answers = ['not json', answer()]
    const result = await proposePaintedTheme(CHANNEL)
    expect(await llmCalls()).toBe(2)
    expect(result.issues).toEqual([])
  })
})
