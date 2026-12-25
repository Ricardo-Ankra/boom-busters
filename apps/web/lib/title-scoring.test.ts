// @vitest-environment node

import { VIDIQ_CREDIT_COST } from '@boom-busters/providers/vidiq'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { scoreTitleList } from './title-scoring'

/**
 * `scoreTitleList` on its own, with the VidIQ spend seam stubbed: candidate
 * rows are unique whatever their case, so the case-insensitive dedupe cannot
 * be reached through the actions.
 */

const seam = vi.hoisted(() => ({
  spendVidiq: vi.fn(),
  checkVidiqBudget: vi.fn(),
}))
vi.mock('@/lib/vidiq-spend', () => ({
  spendVidiq: seam.spendVidiq,
  checkVidiqBudget: seam.checkVidiqBudget,
}))
vi.mock('@/lib/db', () => ({ db: {} }))

vi.mock('@boom-busters/db', () => ({
  channelYoutubeConnection: vi.fn(async () => null),
}))

describe('scoreTitleList', () => {
  beforeEach(() => {
    seam.spendVidiq.mockReset()
    seam.checkVidiqBudget.mockReset()
    seam.checkVidiqBudget.mockResolvedValue({ ok: true, balance: 1000, capLeft: 1000 })
    let next = 60
    seam.spendVidiq.mockImplementation(
      async (_meta: unknown, run: (client: unknown) => Promise<unknown>) => ({
        data: await run({
          scoreTitle: async ({ title }: { title: string }) => ({ title, score: (next += 1) }),
        }),
      }),
    )
  })

  it('buys one score for titles that differ only in case', async () => {
    const result = await scoreTitleList({
      channelId: 'channel',
      projectId: 'project',
      titles: ['Same title here', 'SAME TITLE HERE', 'Other title here'],
      type: 'long',
    })
    // Two purchases, and the budget was checked for two.
    expect(seam.spendVidiq).toHaveBeenCalledTimes(2)
    expect(seam.checkVidiqBudget).toHaveBeenCalledWith(VIDIQ_CREDIT_COST.scoreTitle * 2)
    expect(result.note).toBe('')
    expect(Object.keys(result.scores).sort()).toEqual([
      'Other title here',
      'SAME TITLE HERE',
      'Same title here',
    ])
    // The duplicate takes the first one's score.
    expect(result.scores['SAME TITLE HERE']).toBe(result.scores['Same title here'])
    expect(result.scores['Same title here']).not.toBe(result.scores['Other title here'])
  })

  it('hands over each score as it is bought, and skips one no longer needed', async () => {
    const order: string[] = []
    seam.spendVidiq.mockImplementation(async () => {
      order.push('bought')
      return { data: { score: 70 } }
    })
    const result = await scoreTitleList({
      channelId: 'channel',
      projectId: 'project',
      titles: ['One', 'Two', 'Three'],
      type: 'long',
      needed: async (title) => title !== 'Two',
      onScored: async (title) => {
        order.push(title)
      },
    })
    expect(order).toEqual(['bought', 'One', 'bought', 'Three'])
    expect(result).toEqual({ scores: { One: 70, Three: 70 }, note: '' })
  })
})
