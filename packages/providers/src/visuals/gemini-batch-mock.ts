import { svgThumb } from './mock'
import type { StillBatchApi, StillBatchOutcome } from './types'

/**
 * The batch API with nothing behind it. Stateless on purpose: a mock run
 * spans several Inngest steps and processes, so the batch name itself carries
 * what `outcomes` needs (each key and its prompt), as base64url JSON. `status`
 * is always `succeeded` and the output file is the batch name.
 *
 * Markers in a prompt, for tests only: `[mock-batch:refuse]` and
 * `[mock-batch:error]` yield that outcome, `[mock-batch:drop]` yields no line.
 */

const PREFIX = 'mock-batches/'

interface MockEntry {
  key: string
  prompt: string
}

/** The prompt of a still body: the last text part, as `geminiStillBody` puts it. */
function promptOf(body: { contents: unknown[] }): string {
  const content = body.contents[0] as { parts?: { text?: string }[] } | undefined
  const texts = (content?.parts ?? []).flatMap((part) =>
    typeof part.text === 'string' ? [part.text] : [],
  )
  return texts.at(-1) ?? ''
}

function decode(name: string): MockEntry[] {
  const encoded = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as MockEntry[]
}

export const mockStillBatch: StillBatchApi = {
  async submit(input) {
    const entries: MockEntry[] = input.lines.map((line) => ({
      key: line.key,
      prompt: promptOf(line.body),
    }))
    return { batchName: PREFIX + Buffer.from(JSON.stringify(entries)).toString('base64url') }
  },

  async status(batchName) {
    return { state: 'succeeded', outputFile: batchName }
  },

  async findByDisplayName() {
    // Nothing is held anywhere: a mock submit never fails half way.
    return null
  },

  async cancel() {
    // Nothing is running.
  },

  async *outcomes(outputFile) {
    for (const { key, prompt } of decode(outputFile)) {
      let outcome: StillBatchOutcome
      if (prompt.includes('[mock-batch:drop]')) continue
      if (prompt.includes('[mock-batch:refuse]')) {
        outcome = { key, kind: 'refused', reason: '[mock] the batch refused this prompt' }
      } else if (prompt.includes('[mock-batch:error]')) {
        outcome = { key, kind: 'error', message: '[mock] the batch failed this prompt' }
      } else {
        // The same thumbnail `mockImageGen` draws for this prompt.
        const url = svgThumb(`[mock still 1] ${prompt}`, `${prompt}:0`)
        const [, mimeType = 'image/svg+xml', data = ''] =
          /^data:([^;]+);base64,(.*)$/.exec(url) ?? []
        outcome = { key, kind: 'image', mimeType, data }
      }
      yield outcome
    }
  },
}
