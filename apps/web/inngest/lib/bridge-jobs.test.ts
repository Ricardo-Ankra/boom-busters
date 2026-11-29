import { describe, expect, it } from 'vitest'
import { BRIDGE_COLLECTS_MAX, untilAnswered, type StepRunner } from './bridge-jobs'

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
