// @vitest-environment node

import { BudgetExceededError, ValidationError } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { proposePaintedThemeAction } from './painted-theme-actions'

const state = vi.hoisted(() => ({
  channel: null as unknown,
  propose: vi.fn(),
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })) }))
vi.mock('@/lib/channel-lookup', () => ({
  findChannel: async () => state.channel,
  writeRefusalFor: (channel: { archivedAt: Date | null } | null) =>
    !channel
      ? { ok: false, error: 'Unknown channel' }
      : channel.archivedAt
        ? { ok: false, error: 'This channel is archived.' }
        : null,
}))
vi.mock('@/lib/painted-theme', () => ({ proposePaintedTheme: state.propose }))

const CHANNEL = '01HZZZZZZZZZZZZZZZZZZZZZZZ'
const RESULT = { proposal: { styleGuideMd: 'x' }, issues: [], notes: [] }

beforeEach(() => {
  state.channel = { slug: 'money', archivedAt: null }
  state.propose.mockReset()
})

describe('proposePaintedThemeAction', () => {
  it('returns the proposal for a writable channel', async () => {
    state.propose.mockResolvedValue(RESULT)
    expect(await proposePaintedThemeAction(CHANNEL)).toEqual({ ok: true, result: RESULT })
  })

  it('refuses an archived channel without proposing', async () => {
    state.channel = { slug: 'money', archivedAt: new Date() }
    expect(await proposePaintedThemeAction(CHANNEL)).toEqual({
      ok: false,
      error: 'This channel is archived.',
    })
    expect(state.propose).not.toHaveBeenCalled()
  })

  it('turns a budget stop and a validation error into their messages', async () => {
    const stop = new BudgetExceededError({
      provider: 'anthropic',
      operation: 'direction',
      budgetUsd: 10,
      monthSpendUsd: 11,
      estimateUsd: 0.1,
    })
    state.propose.mockRejectedValueOnce(stop)
    expect(await proposePaintedThemeAction(CHANNEL)).toEqual({ ok: false, error: stop.message })
    state.propose.mockRejectedValueOnce(new ValidationError('No picture.'))
    expect(await proposePaintedThemeAction(CHANNEL)).toEqual({ ok: false, error: 'No picture.' })
  })

  it('rethrows anything else', async () => {
    state.propose.mockRejectedValue(new Error('boom'))
    await expect(proposePaintedThemeAction(CHANNEL)).rejects.toThrow('boom')
  })
})
