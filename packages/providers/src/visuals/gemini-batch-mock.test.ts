import { describe, expect, it } from 'vitest'
import { mockStillBatch } from './gemini-batch-mock'
import { mockImageGen } from './mock'
import type { StillBatchLine, StillBatchOutcome } from './types'

const line = (key: string, prompt: string): StillBatchLine => ({
  key,
  body: {
    contents: [
      {
        parts: [
          { text: 'Reference image 1 of 1: Maya.' },
          { inlineData: { mimeType: 'image/png', data: 'AA' } },
          { text: prompt },
        ],
      },
    ],
    generationConfig: {},
  },
})

async function run(lines: StillBatchLine[]): Promise<StillBatchOutcome[]> {
  const { batchName } = await mockStillBatch.submit(
    { model: 'gemini-3.1-flash-image', displayName: 'x', lines },
    {},
  )
  const status = await mockStillBatch.status(batchName, {})
  expect(status.state).toBe('succeeded')
  expect(status.outputFile).toBe(batchName)
  const out: StillBatchOutcome[] = []
  for await (const outcome of mockStillBatch.outcomes(status.outputFile!, {})) out.push(outcome)
  return out
}

describe('mockStillBatch', () => {
  it('round-trips keys and prompts statelessly, drawing the same still as mockImageGen', async () => {
    const outcomes = await run([line('a', 'a cat'), line('b', 'a dog')])
    expect(outcomes.map((outcome) => outcome.key)).toEqual(['a', 'b'])
    const first = outcomes[0]!
    expect(first.kind).toBe('image')
    const drawn = await mockImageGen.generate({ prompt: 'a cat', count: 1 } as never, {})
    if (first.kind === 'image') {
      expect(`data:${first.mimeType};base64,${first.data}`).toBe(drawn.images[0]!.url)
    }
  })

  it('names the batch mock-batches/ plus base64url JSON', async () => {
    const { batchName } = await mockStillBatch.submit(
      { model: 'm', displayName: 'x', lines: [line('a', 'a cat')] },
      {},
    )
    expect(batchName.startsWith('mock-batches/')).toBe(true)
    expect(batchName.slice('mock-batches/'.length)).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('honours the refuse, error and drop markers', async () => {
    const outcomes = await run([
      line('r', 'x [mock-batch:refuse]'),
      line('e', 'x [mock-batch:error]'),
      line('d', 'x [mock-batch:drop]'),
      line('ok', 'fine'),
    ])
    expect(outcomes.map((outcome) => [outcome.key, outcome.kind])).toEqual([
      ['r', 'refused'],
      ['e', 'error'],
      ['ok', 'image'],
    ])
  })

  it('cancel resolves', async () => {
    await expect(mockStillBatch.cancel('mock-batches/x', {})).resolves.toBeUndefined()
  })
})
