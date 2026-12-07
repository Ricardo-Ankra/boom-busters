import { describe, expect, it } from 'vitest'
import { BridgeAnswerPending } from '@boom-busters/schemas'
import {
  BRIDGE_COLLECTS_MAX,
  optionalAnsweredSteps,
  untilAnswered,
  type StepRunner,
} from './bridge-jobs'

/**
 * The collect loop (decisions 472, 494), driven by a list of step outcomes in
 * order, as Inngest would hand them back.
 */
function steps(outcomes: unknown[]) {
  const ids: string[] = []
  let at = 0
  const run: StepRunner = async <T>(id: string, fn: () => Promise<T>) => {
    ids.push(id)
    await fn()
    return outcomes[at++] as T
  }
  return { run, ids }
}

const attempt = async () => undefined

describe('untilAnswered (decisions 472, 494)', () => {
  it('returns the first outcome that is not pending', async () => {
    const { run, ids } = steps([{ pending: true, job: 'a' }, { ok: true }])
    expect(await untilAnswered(run, 'outline', attempt)).toEqual({ ok: true })
    expect(ids).toEqual(['outline', 'outline-collect-1'])
  })

  it('gives one job the first step and its collects, then hands back pending', async () => {
    const pending = { pending: true, job: 'a' }
    const { run, ids } = steps(Array(1 + BRIDGE_COLLECTS_MAX).fill(pending))
    expect(await untilAnswered(run, 'outline', attempt)).toEqual(pending)
    expect(ids).toHaveLength(1 + BRIDGE_COLLECTS_MAX)
  })

  it('counts as before for a step that names no job (the designer)', async () => {
    const { run, ids } = steps(Array(1 + BRIDGE_COLLECTS_MAX).fill({ pending: true }))
    expect(await untilAnswered(run, 'graphic-0', attempt)).toEqual({ pending: true })
    expect(ids).toHaveLength(1 + BRIDGE_COLLECTS_MAX)
  })

  it('gives a retry that goes pending in a late collect collects of its own (decision 494)', async () => {
    const answer = { pending: true, job: 'run/draft-chapter-2:answer@m' }
    const retry = { pending: true, job: 'run/draft-chapter-2:retry: cut off@m' }
    // The answer lands in the third collect, cut off; its retry is still being written.
    const outcomes = [answer, answer, answer, retry, ...Array(BRIDGE_COLLECTS_MAX).fill(retry)]
    const { run, ids } = steps([...outcomes, { ok: true }])
    expect(await untilAnswered(run, 'draft-chapter-2', attempt)).toEqual(retry)
    // The answer's step and three collects, then the retry's four of its own.
    expect(ids).toHaveLength(4 + BRIDGE_COLLECTS_MAX)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.at(-1)).toBe(`draft-chapter-2-collect-${3 + BRIDGE_COLLECTS_MAX}`)
  })
})

describe('optionalAnsweredSteps (decision 513)', () => {
  /** A runner that really runs each step, as Inngest does. */
  const running = () => {
    const ids: string[] = []
    const run: StepRunner = async (id, fn) => {
      ids.push(id)
      return fn()
    }
    return { run, ids }
  }

  it('returns the answer, under the job name of the attempt', async () => {
    const { run } = running()
    const scopes: string[] = []
    const out = await optionalAnsweredSteps(run, 'run-1')('review', async (job) => {
      scopes.push(job.scope)
      return { ok: true }
    })
    expect(out).toEqual({ ok: true })
    expect(scopes).toEqual(['run-1/review'])
  })

  it('collects a pending answer in further steps', async () => {
    const { run, ids } = running()
    let calls = 0
    const out = await optionalAnsweredSteps(run, 'run-1')('review', async () => {
      calls += 1
      if (calls === 1) throw new BridgeAnswerPending('job-1')
      return 'reviewed'
    })
    expect(out).toBe('reviewed')
    expect(ids).toEqual(['review', 'review-collect-1'])
  })

  it('gives null, and never throws, when still pending after every collect', async () => {
    const { run, ids } = running()
    const out = await optionalAnsweredSteps(run, 'run-1')('review', async () => {
      throw new BridgeAnswerPending('job-1')
    })
    expect(out).toBeNull()
    expect(ids).toHaveLength(1 + BRIDGE_COLLECTS_MAX)
  })

  it('lets any other error through', async () => {
    const { run } = running()
    await expect(
      optionalAnsweredSteps(run, 'run-1')('review', async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
  })
})
