import { describe, expect, it, vi } from 'vitest'
import type { LLMTaskRequest } from '@boom-busters/providers'
import type * as Db from '@boom-busters/db'

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

// The wrappers resolve the project's channel before they call the model; this
// file has no database, so the lookup answers with a fixed channel.
vi.mock('@boom-busters/db', async (importOriginal) => ({
  ...(await importOriginal<typeof Db>()),
  channelForProject: async () => ({
    channelId: '01J00000000000000000000CH1',
    slug: 'first',
    settings: {},
    bible: {},
  }),
}))

import { BRIDGE_HOLD_MS, bridgeHoldMs, completeForProject } from './answer-call'

const PROJECT = '01J0000000000000000000000P'
const CHANNEL = '01J00000000000000000000CH1'

const request: LLMTaskRequest = {
  task: 'scripting',
  system: 'system',
  messages: [{ role: 'user', content: 'Write chapter two.' }],
  maxTokens: 1000,
}

describe('completeForProject (decisions 292, 293)', () => {
  it('estimates the first call as the task says, and a labelled retry at its full budget', async () => {
    callLlm.mockReset()
    callLlm.mockResolvedValue({ text: 'A chapter.' })
    const complete = completeForProject(PROJECT, { estimateOutputTokens: 800 })
    await complete(request, 'answer')
    await complete({ ...request, maxTokens: 2000 }, 'retry: cut off')
    expect(callLlm.mock.calls[0]![1]).toEqual({
      projectId: PROJECT,
      channelId: CHANNEL,
      estimateOutputTokens: 800,
    })
    expect(callLlm.mock.calls[1]![1]).toEqual({
      projectId: PROJECT,
      channelId: CHANNEL,
      purpose: 'retry: cut off',
    })
  })

  it('leaves the estimate to the budget when the task gives none', async () => {
    callLlm.mockReset()
    callLlm.mockResolvedValue({ text: 'A passage.' })
    await completeForProject(PROJECT)(request, 'answer')
    expect(callLlm).toHaveBeenCalledWith(request, { projectId: PROJECT, channelId: CHANNEL })
  })
})

describe('completeForProject on a bridge job (decision 494)', () => {
  it('names each call for the attempt and its label, so a later step collects the same job', async () => {
    callLlm.mockReset()
    callLlm.mockResolvedValue({ text: 'A chapter.' })
    const complete = completeForProject(
      PROJECT,
      { estimateOutputTokens: 800 },
      { scope: 'run-1/draft-chapter-2', startedAt: Date.now() },
    )
    await complete(request, 'answer')
    await complete(request, 'retry: cut off')
    expect(callLlm.mock.calls[0]![1]).toMatchObject({
      estimateOutputTokens: 800,
      bridgeJob: { scope: 'run-1/draft-chapter-2:answer' },
    })
    expect(callLlm.mock.calls[1]![1]).toMatchObject({
      purpose: 'retry: cut off',
      bridgeJob: { scope: 'run-1/draft-chapter-2:retry: cut off' },
    })
  })

  it('holds a call made late in the step only for what the step has left', async () => {
    callLlm.mockReset()
    callLlm.mockResolvedValue({ text: 'A chapter.' })
    const complete = completeForProject(
      PROJECT,
      {},
      {
        scope: 'run-1/outline',
        startedAt: Date.now() - 200_000,
      },
    )
    await complete(request, 'answer')
    const held = (callLlm.mock.calls[0]![1] as { bridgeJob: { holdMs: number } }).bridgeJob.holdMs
    // 240 s into the step less the 200 s gone: about 40 s, never the full hold.
    expect(held).toBeGreaterThan(35_000)
    expect(held).toBeLessThanOrEqual(40_000)
  })

  it('asks no job without one', async () => {
    callLlm.mockReset()
    callLlm.mockResolvedValue({ text: 'A passage.' })
    await completeForProject(PROJECT, {})(request, 'answer')
    expect(callLlm.mock.calls[0]![1]).not.toHaveProperty('bridgeJob')
  })
})

describe('bridgeHoldMs (decision 494)', () => {
  it('holds a call made at the step start for the whole hold', () => {
    expect(bridgeHoldMs(1_000, 1_000)).toBe(BRIDGE_HOLD_MS)
  })

  it("holds a later call only until the step's budget ends, and none past it", () => {
    expect(bridgeHoldMs(0, 100_000)).toBe(140_000)
    expect(bridgeHoldMs(0, 250_000)).toBe(0)
  })
})
