// @vitest-environment node

import { BridgeAnswerPending } from '@boom-busters/schemas'
import { Inngest } from 'inngest'
import { InngestTestEngine } from '@inngest/test'
import { describe, expect, it } from 'vitest'
import { asBridgeStep, untilAnswered } from './bridge-jobs'
import { dealLanes, GRAPHIC_LANES, runLanes, SHOT_LIST_LANES } from './lanes'

describe('dealLanes', () => {
  it('deals by position round the lanes', () => {
    expect(dealLanes([0, 1, 2, 3, 4, 5], 4)).toEqual([[0, 4], [1, 5], [2], [3]])
  })

  it('omits empty lanes', () => {
    expect(dealLanes(['a'], 4)).toEqual([['a']])
    expect(dealLanes([], 4)).toEqual([])
  })

  it('names four lanes for graphics and for the shot list', () => {
    expect(GRAPHIC_LANES).toBe(4)
    expect(SHOT_LIST_LANES).toBe(4)
  })
})

describe('runLanes', () => {
  it('returns results in item order and runs a lane in order', async () => {
    const calls: number[] = []
    const out = await runLanes(
      [10, 11, 12, 13, 14, 15],
      4,
      async (item, index) => {
        calls.push(index)
        return item * 2
      },
      () => false,
    )
    expect(out).toEqual([20, 22, 24, 26, 28, 30])
    expect(calls.indexOf(0)).toBeLessThan(calls.indexOf(4))
    expect(calls.indexOf(1)).toBeLessThan(calls.indexOf(5))
  })

  it('runs lanes at the same time', async () => {
    let started = 0
    let release: () => void = () => {}
    const barrier = new Promise<void>((resolve) => {
      release = resolve
    })
    const out = await runLanes(
      [0, 1, 2, 3],
      4,
      async (item) => {
        started += 1
        if (started === 4) release()
        await barrier
        return item
      },
      () => false,
    )
    expect(out).toEqual([0, 1, 2, 3])
  })

  it('a stop in one lane reaches only that lane', async () => {
    const seen = new Map<number, string | null>()
    await runLanes(
      [0, 1, 2, 3, 4, 5, 6, 7],
      4,
      async (item, index, stoppedBy: string | null) => {
        seen.set(index, stoppedBy)
        return `r${item}`
      },
      (result) => result === 'r1',
    )
    expect(seen.get(5)).toBe('r1')
    for (const i of [0, 1, 2, 3, 4, 6, 7]) expect(seen.get(i)).toBeNull()
  })
})

describe('Promise.all over step chains in an Inngest function', () => {
  it('replays every lane from its own step results', async () => {
    let pendingSent = false
    const inngest = new Inngest({ id: 'lanes-spike' })
    const fn = inngest.createFunction(
      { id: 'lanes-spike-fn', triggers: [{ event: 'spike/run' }] },
      async ({ step }) => {
        const run = (id: string, body: () => Promise<unknown>) => step.run(id, body) as never
        return runLanes(
          [0, 1, 2, 3, 4],
          2,
          async (item) => {
            const attempt = () =>
              asBridgeStep('spike', async () => {
                if (item === 2 && !pendingSent) {
                  pendingSent = true
                  throw new BridgeAnswerPending('job-2')
                }
                return item * 10
              })
            return untilAnswered<unknown>(run, `item-${item}`, attempt)
          },
          () => false,
        )
      },
    )
    const ran: string[] = []
    const engine = new InngestTestEngine({
      function: fn,
      transformCtx: (ctx) => {
        const original = ctx.step.run.bind(ctx.step)
        ctx.step.run = ((id: string, ...rest: unknown[]) => {
          ran.push(id)
          return (original as (...a: unknown[]) => unknown)(id, ...rest)
        }) as never
        return ctx
      },
    })
    const { result } = await engine.execute({ events: [{ name: 'spike/run' }] })
    expect(result).toEqual([0, 10, 20, 30, 40])
    // The handler re-runs after each step lands, so an id is seen again on replay;
    // what matters is that every id appears and no lane invents another.
    expect([...new Set(ran)].sort()).toEqual(
      ['item-0', 'item-1', 'item-2', 'item-2-collect-1', 'item-3', 'item-4'].sort(),
    )
  })
})
