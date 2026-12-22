import { ContentPolicyError } from '@boom-busters/schemas'
import { mapNetworkError, throwForResponse } from '../llm/http'
import { readGeminiStill } from './gemini'
import {
  GEMINI_BATCH_MODELS,
  GEMINI_BATCH_PRICE_FACTOR,
  supportsStillBatch,
} from './gemini-batch-models'
import type {
  StillBatchApi,
  StillBatchLine,
  StillBatchOutcome,
  StillBatchState,
  StockCallOptions,
} from './types'

export { GEMINI_BATCH_MODELS, GEMINI_BATCH_PRICE_FACTOR, supportsStillBatch }

/**
 * Gemini's batch service for stills (spike findings, 2026-12-21). The flow is
 * upload one JSONL through the resumable Files API, create a batch over that
 * file, check its state later, and stream the output file when it succeeds.
 */

const ROOT = 'https://generativelanguage.googleapis.com'

/**
 * Google checks every input line at create time and refuses the whole file
 * with HTTP 400 if one is malformed ("Error on line N: ..."). Distinct from a
 * provider failure so the caller can draw those stills instantly instead.
 */
export class StillBatchRejectedError extends Error {
  constructor(message: string) {
    super(`google rejected the batch: ${message}`)
    this.name = 'StillBatchRejectedError'
  }
}

/**
 * Google no longer knows the job: the status call answered 404 (purged, or a
 * key from another Cloud project) or 403 (the key may not see it). Distinct
 * from a transient failure so the caller can treat the job as gone for good
 * instead of retrying it forever.
 */
export class StillBatchGoneError extends Error {
  constructor(
    readonly httpStatus: 403 | 404,
    message: string,
  ) {
    super(`google no longer holds the batch (${httpStatus}): ${message}`)
    this.name = 'StillBatchGoneError'
  }
}

/** Newest first, so a job just created is on the first page; five pages is a bound, not a need. */
const MAX_LIST_PAGES = 5

interface ListedBatch {
  name?: unknown
  displayName?: unknown
  metadata?: { displayName?: unknown }
}

const STATES: Record<string, StillBatchState> = {
  BATCH_STATE_PENDING: 'pending',
  BATCH_STATE_RUNNING: 'running',
  BATCH_STATE_SUCCEEDED: 'succeeded',
  BATCH_STATE_FAILED: 'failed',
  BATCH_STATE_CANCELLED: 'cancelled',
  BATCH_STATE_EXPIRED: 'expired',
}

function keyOf(options: StockCallOptions): string {
  if (!options.apiKey) throw new Error('Gemini batch stills require the Google API key')
  return options.apiKey
}

async function send(url: string, init: RequestInit, options: StockCallOptions): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch
  try {
    return await fetchImpl(url, {
      ...init,
      ...(options.signal ? { signal: options.signal } : {}),
    })
  } catch (cause) {
    throw mapNetworkError('google', cause)
  }
}

async function upload(
  displayName: string,
  jsonl: string,
  apiKey: string,
  options: StockCallOptions,
): Promise<string> {
  const start = await send(
    `${ROOT}/upload/v1beta/files`,
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(Buffer.byteLength(jsonl)),
        'X-Goog-Upload-Header-Content-Type': 'application/jsonl',
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    },
    options,
  )
  if (!start.ok) await throwForResponse('google', start)
  const uploadUrl = start.headers.get('x-goog-upload-url')
  if (!uploadUrl) throw new Error('google: the Files API gave no upload URL for the batch input')

  const finish = await send(
    uploadUrl,
    {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: jsonl,
    },
    options,
  )
  if (!finish.ok) await throwForResponse('google', finish)
  const name = ((await finish.json()) as { file?: { name?: string } }).file?.name
  if (!name) throw new Error('google: the Files API reply named no file for the batch input')
  return name
}

/** Google's message from an error body, else the raw text. */
async function errorMessage(response: Response): Promise<string> {
  const text = await response.text()
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } }
    if (typeof parsed.error?.message === 'string') return parsed.error.message
  } catch {
    // not JSON: fall through to the raw text
  }
  return text.slice(0, 500) || `HTTP ${response.status}`
}

interface OutputLine {
  key?: unknown
  response?: unknown
  error?: { message?: unknown }
}

function outcomeOf(line: OutputLine): StillBatchOutcome | null {
  if (typeof line.key !== 'string' || line.key === '') return null
  const key = line.key
  if (line.response === undefined && line.error !== undefined) {
    // Assumed shape: a per-request failure was never observed live; the batch
    // guide's sample parser reads a top-level `error` object.
    const message =
      typeof line.error?.message === 'string' ? line.error.message : JSON.stringify(line.error)
    return { key, kind: 'error', message }
  }
  const modelVersion = (line.response as { modelVersion?: unknown } | null)?.modelVersion
  try {
    const image = readGeminiStill(
      line.response,
      typeof modelVersion === 'string' ? modelVersion : 'batch',
    )
    return { key, kind: 'image', mimeType: image.mimeType, data: image.data }
  } catch (cause) {
    if (cause instanceof ContentPolicyError) return { key, kind: 'refused', reason: cause.message }
    return {
      key,
      kind: 'error',
      message: cause instanceof Error ? cause.message : String(cause),
    }
  }
}

export const geminiStillBatch: StillBatchApi = {
  async submit(input, options) {
    const apiKey = keyOf(options)
    const jsonl =
      input.lines
        .map((line: StillBatchLine) => JSON.stringify({ key: line.key, request: line.body }))
        .join('\n') + '\n'
    const fileName = await upload(input.displayName, jsonl, apiKey, options)

    const response = await send(
      `${ROOT}/v1beta/models/${input.model}:batchGenerateContent`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch: { display_name: input.displayName, input_config: { file_name: fileName } },
        }),
      },
      options,
    )
    if (response.status === 400) throw new StillBatchRejectedError(await errorMessage(response))
    if (!response.ok) await throwForResponse('google', response)
    const name = ((await response.json()) as { name?: string }).name
    if (!name) throw new Error('google: the batch create reply carried no batch name')
    return { batchName: name }
  },

  async status(batchName, options) {
    const apiKey = keyOf(options)
    const response = await send(
      `${ROOT}/v1beta/${batchName}`,
      { method: 'GET', headers: { 'x-goog-api-key': apiKey } },
      options,
    )
    if (response.status === 404 || response.status === 403) {
      throw new StillBatchGoneError(response.status, await errorMessage(response))
    }
    if (!response.ok) await throwForResponse('google', response)
    const body = (await response.json()) as {
      metadata?: { state?: string; output?: { responsesFile?: string } }
      response?: { responsesFile?: string }
    }
    return {
      // An unknown state keeps the batch waiting; Google expires it at 48 hours.
      state: STATES[body.metadata?.state ?? ''] ?? 'pending',
      outputFile: body.metadata?.output?.responsesFile ?? body.response?.responsesFile ?? null,
    }
  },

  async cancel(batchName, options) {
    const apiKey = keyOf(options)
    const response = await send(
      `${ROOT}/v1beta/${batchName}:cancel`,
      { method: 'POST', headers: { 'x-goog-api-key': apiKey } },
      options,
    )
    if (!response.ok) await throwForResponse('google', response)
  },

  async findByDisplayName(displayName, options) {
    const apiKey = keyOf(options)
    let pageToken: string | undefined
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const query = new URLSearchParams({ pageSize: '100' })
      if (pageToken) query.set('pageToken', pageToken)
      const response = await send(
        `${ROOT}/v1beta/batches?${query.toString()}`,
        { method: 'GET', headers: { 'x-goog-api-key': apiKey } },
        options,
      )
      if (!response.ok) await throwForResponse('google', response)
      const body = (await response.json()) as {
        operations?: ListedBatch[]
        batches?: ListedBatch[]
        nextPageToken?: string
      }
      for (const listed of body.operations ?? body.batches ?? []) {
        const name = listed.metadata?.displayName ?? listed.displayName
        if (name === displayName && typeof listed.name === 'string') {
          return { batchName: listed.name }
        }
      }
      if (!body.nextPageToken) return null
      pageToken = body.nextPageToken
    }
    return null
  },

  async *outcomes(outputFile, options) {
    const apiKey = keyOf(options)
    const response = await send(
      `${ROOT}/download/v1beta/${outputFile}:download?alt=media`,
      { method: 'GET', headers: { 'x-goog-api-key': apiKey } },
      options,
    )
    if (!response.ok) await throwForResponse('google', response)
    if (!response.body) throw new Error('google: the batch output download had no body')

    // One line is 2 to 3 MB (a large thoughtSignature), so the file is read
    // line by line across chunk boundaries and never joined whole.
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    const parse = (text: string): StillBatchOutcome | null => {
      if (text.trim() === '') return null
      try {
        return outcomeOf(JSON.parse(text) as OutputLine)
      } catch {
        // A line that is not JSON has no key to report against; the caller
        // treats a missing key as a leftover.
        return null
      }
    }
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        pending += decoder.decode(value, { stream: true })
        let newline = pending.indexOf('\n')
        while (newline !== -1) {
          const outcome = parse(pending.slice(0, newline))
          pending = pending.slice(newline + 1)
          if (outcome) yield outcome
          newline = pending.indexOf('\n')
        }
      }
      pending += decoder.decode()
      const last = parse(pending)
      if (last) yield last
    } finally {
      reader.releaseLock()
    }
  },
}
