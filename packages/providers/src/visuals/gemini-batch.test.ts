import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  GEMINI_BATCH_MODELS,
  GEMINI_BATCH_PRICE_FACTOR,
  StillBatchGoneError,
  StillBatchRejectedError,
  geminiStillBatch,
  supportsStillBatch,
} from './gemini-batch'
import type { StillBatchOutcome } from './types'

const FIXTURE = readFileSync(join(__dirname, '__fixtures__', 'gemini-batch-output.jsonl'), 'utf8')

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: string
}

/** A scripted fetch: each call takes the next reply and is recorded. */
function scripted(replies: (Response | Error)[], calls: Call[] = []): typeof fetch {
  let at = 0
  return (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: String(init?.body ?? ''),
    })
    const reply = replies[at++]
    if (reply === undefined) throw new Error('unexpected extra fetch')
    if (reply instanceof Error) throw reply
    return reply
  }) as typeof fetch
}

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

const BODY = { contents: [{ parts: [{ text: 'a cat' }] }], generationConfig: { imageConfig: {} } }

async function collect(iterable: AsyncIterable<StillBatchOutcome>): Promise<StillBatchOutcome[]> {
  const out: StillBatchOutcome[] = []
  for await (const outcome of iterable) out.push(outcome)
  return out
}

function streamOf(chunks: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }),
    { status: 200 },
  )
}

describe('supportsStillBatch', () => {
  it('is true for the batch-tested Gemini image models and their families, false for fal', () => {
    for (const id of GEMINI_BATCH_MODELS) expect(supportsStillBatch(id)).toBe(true)
    expect(supportsStillBatch('gemini-3.1-flash-image')).toBe(true)
    expect(supportsStillBatch('fal-ai/flux/dev')).toBe(false)
    expect(supportsStillBatch('fal-ai/nano-banana')).toBe(false)
  })

  it('batches Nano Banana 3, which a live batch took on 2026-12-24 (decision 570)', () => {
    expect(supportsStillBatch('gemini-nano-banana-3')).toBe(true)
  })

  it('is false for the models no batch has been tried on (ruling R14)', () => {
    for (const id of ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image']) {
      expect(supportsStillBatch(id)).toBe(false)
    }
  })

  it('prices a batch at half the instant rate', () => {
    expect(GEMINI_BATCH_PRICE_FACTOR).toBe(0.5)
  })
})

describe('geminiStillBatch.submit', () => {
  const input = {
    model: 'gemini-3.1-flash-image',
    displayName: 'stills-1',
    lines: [
      { key: 'a', body: BODY },
      { key: 'b', body: BODY },
    ],
  }

  it('uploads one JSONL through the resumable Files API, then creates the batch', async () => {
    const calls: Call[] = []
    const fetchImpl = scripted(
      [
        new Response('{}', {
          status: 200,
          headers: { 'x-goog-upload-url': 'https://upload.example/session-1' },
        }),
        json({ file: { name: 'files/abc' } }),
        json({ name: 'batches/xyz', metadata: { state: 'BATCH_STATE_PENDING' } }),
      ],
      calls,
    )

    const result = await geminiStillBatch.submit(input, { apiKey: 'k', fetchImpl })

    expect(result).toEqual({ batchName: 'batches/xyz' })
    expect(calls).toHaveLength(3)

    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/upload/v1beta/files')
    expect(calls[0]!.headers['x-goog-api-key']).toBe('k')
    expect(calls[0]!.headers['X-Goog-Upload-Protocol']).toBe('resumable')
    expect(calls[0]!.headers['X-Goog-Upload-Command']).toBe('start')
    expect(calls[0]!.headers['X-Goog-Upload-Header-Content-Type']).toBe('application/jsonl')
    expect(JSON.parse(calls[0]!.body)).toEqual({ file: { display_name: 'stills-1' } })

    expect(calls[1]!.url).toBe('https://upload.example/session-1')
    expect(calls[1]!.headers['X-Goog-Upload-Offset']).toBe('0')
    expect(calls[1]!.headers['X-Goog-Upload-Command']).toBe('upload, finalize')
    expect(calls[0]!.headers['X-Goog-Upload-Header-Content-Length']).toBe(
      String(Buffer.byteLength(calls[1]!.body)),
    )
    const lines = calls[1]!.body.split('\n').filter(Boolean)
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { key: 'a', request: BODY },
      { key: 'b', request: BODY },
    ])

    expect(calls[2]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:batchGenerateContent',
    )
    expect(JSON.parse(calls[2]!.body)).toEqual({
      batch: { display_name: 'stills-1', input_config: { file_name: 'files/abc' } },
    })
  })

  it('surfaces a 400 at create as a StillBatchRejectedError carrying Google message', async () => {
    const fetchImpl = scripted([
      new Response('{}', { headers: { 'x-goog-upload-url': 'https://upload.example/s' } }),
      json({ file: { name: 'files/abc' } }),
      json({ error: { code: 400, message: 'Error on line 2: invalid base64' } }, 400),
    ])
    const error = await geminiStillBatch
      .submit(input, { apiKey: 'k', fetchImpl })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(StillBatchRejectedError)
    expect((error as Error).message).toContain('Error on line 2: invalid base64')
  })

  it('sends other HTTP failures through the provider error mapping, not the rejected error', async () => {
    const fetchImpl = scripted([
      new Response('{}', { headers: { 'x-goog-upload-url': 'https://upload.example/s' } }),
      json({ file: { name: 'files/abc' } }),
      json({ error: { message: 'boom' } }, 500),
    ])
    const error = await geminiStillBatch
      .submit(input, { apiKey: 'k', fetchImpl })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(StillBatchRejectedError)
  })

  it('refuses to submit without a key', async () => {
    await expect(geminiStillBatch.submit(input, {})).rejects.toThrow(/Google API key/)
  })
})

describe('geminiStillBatch.status', () => {
  const cases: [string, string][] = [
    ['BATCH_STATE_PENDING', 'pending'],
    ['BATCH_STATE_RUNNING', 'running'],
    ['BATCH_STATE_SUCCEEDED', 'succeeded'],
    ['BATCH_STATE_FAILED', 'failed'],
    ['BATCH_STATE_CANCELLED', 'cancelled'],
    ['BATCH_STATE_EXPIRED', 'expired'],
  ]
  for (const [google, state] of cases) {
    it(`maps ${google} to ${state}`, async () => {
      const calls: Call[] = []
      const fetchImpl = scripted(
        [json({ name: 'batches/xyz', metadata: { state: google } })],
        calls,
      )
      const result = await geminiStillBatch.status('batches/xyz', { apiKey: 'k', fetchImpl })
      expect(result).toEqual({ state, outputFile: null })
      expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/batches/xyz')
      expect(calls[0]!.headers['x-goog-api-key']).toBe('k')
    })
  }

  it('reads the output file from metadata.output.responsesFile, else response.responsesFile', async () => {
    const first = await geminiStillBatch.status('batches/x', {
      apiKey: 'k',
      fetchImpl: scripted([
        json({
          metadata: {
            state: 'BATCH_STATE_SUCCEEDED',
            output: { responsesFile: 'files/batch-1' },
          },
        }),
      ]),
    })
    expect(first.outputFile).toBe('files/batch-1')
    const second = await geminiStillBatch.status('batches/x', {
      apiKey: 'k',
      fetchImpl: scripted([
        json({
          metadata: { state: 'BATCH_STATE_SUCCEEDED' },
          response: { responsesFile: 'files/batch-2' },
        }),
      ]),
    })
    expect(second.outputFile).toBe('files/batch-2')
  })

  for (const code of [404, 403] as const) {
    it(`throws StillBatchGoneError on ${code}, apart from other failures`, async () => {
      const gone = geminiStillBatch.status('batches/x', {
        apiKey: 'k',
        fetchImpl: scripted([json({ error: { message: 'not found or no access' } }, code)]),
      })
      await expect(gone).rejects.toBeInstanceOf(StillBatchGoneError)
      await expect(gone).rejects.toMatchObject({ httpStatus: code })

      const other = geminiStillBatch.status('batches/x', {
        apiKey: 'k',
        fetchImpl: scripted([json({ error: { message: 'boom' } }, 500)]),
      })
      await expect(other).rejects.not.toBeInstanceOf(StillBatchGoneError)
    })
  }

  it('keeps waiting on a state it does not know', async () => {
    const result = await geminiStillBatch.status('batches/x', {
      apiKey: 'k',
      fetchImpl: scripted([json({ metadata: { state: 'BATCH_STATE_SOMETHING_NEW' } })]),
    })
    expect(result.state).toBe('pending')
  })
})

describe('geminiStillBatch.cancel', () => {
  it('posts to :cancel', async () => {
    const calls: Call[] = []
    await geminiStillBatch.cancel('batches/xyz', {
      apiKey: 'k',
      fetchImpl: scripted([json({})], calls),
    })
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/batches/xyz:cancel',
    )
  })
})

describe('geminiStillBatch.outcomes', () => {
  it('reads the recorded output: two images and one refusal, by key', async () => {
    const calls: Call[] = []
    const outcomes = await collect(
      geminiStillBatch.outcomes('files/batch-1', {
        apiKey: 'k',
        fetchImpl: scripted([streamOf([FIXTURE])], calls),
      }),
    )
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/download/v1beta/files/batch-1:download?alt=media',
    )
    expect(calls[0]!.headers['x-goog-api-key']).toBe('k')
    expect(outcomes).toHaveLength(3)
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(['image', 'image', 'refused'])
    const image = outcomes[0]!
    expect(image).toMatchObject({ kind: 'image', mimeType: 'image/png' })
    expect(image.kind === 'image' && image.data.length).toBeGreaterThan(10)
    expect(JSON.stringify(outcomes)).not.toContain('thoughtSignature')
    const refused = outcomes[2]!
    expect(refused.kind === 'refused' && refused.reason).toContain('returned no image')
    for (const outcome of outcomes) expect(outcome.key.length).toBeGreaterThan(0)
  })

  it('streams a body of three chunks, with a line split across chunk boundaries', async () => {
    const lines = FIXTURE.split('\n').filter(Boolean)
    const joined = lines.join('\n') + '\n'
    const cutA = Math.floor(lines[0]!.length / 2)
    const cutB = lines[0]!.length + 1 + Math.floor(lines[1]!.length / 2)
    const chunks = [joined.slice(0, cutA), joined.slice(cutA, cutB), joined.slice(cutB)]
    const outcomes = await collect(
      geminiStillBatch.outcomes('files/batch-1', {
        apiKey: 'k',
        fetchImpl: scripted([streamOf(chunks)]),
      }),
    )
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(['image', 'image', 'refused'])
  })

  it('yields lazily: the first outcome arrives before the later chunks are read', async () => {
    const encoder = new TextEncoder()
    const lines = FIXTURE.split('\n').filter(Boolean)
    let pulledSecond = false
    const body = new ReadableStream({
      pull(controller) {
        if (!pulledSecond) {
          pulledSecond = true
          controller.enqueue(encoder.encode(lines[0]! + '\n'))
        } else {
          controller.enqueue(encoder.encode(lines[1]! + '\n'))
          controller.close()
        }
      },
    })
    const iterator = geminiStillBatch
      .outcomes('files/batch-1', {
        apiKey: 'k',
        fetchImpl: scripted([new Response(body, { status: 200 })]),
      })
      [Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.done).toBe(false)
    expect(first.value.kind).toBe('image')
  })

  it('ASSUMPTION (never observed live): a line with a top-level error and no response is an error outcome', async () => {
    const line = JSON.stringify({ key: 'k1', error: { code: 13, message: 'internal failure' } })
    const outcomes = await collect(
      geminiStillBatch.outcomes('files/batch-1', {
        apiKey: 'k',
        fetchImpl: scripted([streamOf([line + '\n'])]),
      }),
    )
    expect(outcomes).toEqual([{ key: 'k1', kind: 'error', message: 'internal failure' }])
  })

  it('maps a blocked prompt to a refusal with the block reason', async () => {
    const line = JSON.stringify({
      key: 'k1',
      response: { promptFeedback: { blockReason: 'SAFETY' } },
    })
    const [outcome] = await collect(
      geminiStillBatch.outcomes('files/batch-1', {
        apiKey: 'k',
        fetchImpl: scripted([streamOf([line])]),
      }),
    )
    expect(outcome!.kind).toBe('refused')
    expect(outcome!.kind === 'refused' && outcome!.reason).toContain('SAFETY')
  })

  it('skips a line whose key is missing, and a line that is not JSON', async () => {
    const good = JSON.stringify({
      key: 'ok',
      response: {
        candidates: [
          { content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } },
        ],
      },
    })
    const noKey = JSON.stringify({ response: { candidates: [] } })
    const outcomes = await collect(
      geminiStillBatch.outcomes('files/batch-1', {
        apiKey: 'k',
        fetchImpl: scripted([streamOf([noKey + '\n', 'not json\n\n', good + '\n'])]),
      }),
    )
    expect(outcomes).toEqual([{ key: 'ok', kind: 'image', mimeType: 'image/png', data: 'AAAA' }])
  })
})

describe('geminiStillBatch.findByDisplayName', () => {
  const opts = (fetchImpl: typeof fetch) => ({ apiKey: 'k', fetchImpl })

  it('finds a job on the second page by metadata.displayName', async () => {
    const calls: Call[] = []
    const fetchImpl = scripted(
      [
        json({
          operations: [{ name: 'batches/a', metadata: { displayName: 'other' } }],
          nextPageToken: 'p2',
        }),
        json({ operations: [{ name: 'batches/b', metadata: { displayName: 'row-1' } }] }),
      ],
      calls,
    )

    expect(await geminiStillBatch.findByDisplayName('row-1', opts(fetchImpl))).toEqual({
      batchName: 'batches/b',
    })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.url).toContain('/v1beta/batches?')
    expect(calls[1]!.url).toContain('pageToken=p2')
    expect(calls[1]!.headers['x-goog-api-key']).toBe('k')
  })

  it('returns null when the listing ends without it', async () => {
    const fetchImpl = scripted([json({ operations: [] })])
    expect(await geminiStillBatch.findByDisplayName('row-1', opts(fetchImpl))).toBeNull()
  })

  it('stops after five pages', async () => {
    const calls: Call[] = []
    const page = () => json({ operations: [], nextPageToken: 'more' })
    const fetchImpl = scripted([page(), page(), page(), page(), page(), page()], calls)
    expect(await geminiStillBatch.findByDisplayName('row-1', opts(fetchImpl))).toBeNull()
    expect(calls).toHaveLength(5)
  })
})
