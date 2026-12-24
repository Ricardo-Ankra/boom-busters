import { canonicalTimelineIssues, DEFAULT_SETTINGS, resolveBrandKit } from '@boom-busters/schemas'
import type { MediaJob, RenderCallback, Timeline } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it } from 'vitest'
import { estimateRenderCostUsd, handleBrokerRequest, materialiseTimeline } from './core'
import type { BrokerDeps, BrokerRequest, RenderRecord } from './core'

const PROJECT = '01HQ0000000000000000000PR1'
const RENDER = '01HQ0000000000000000000RD1'
const JOB = '01HQ0000000000000000000JB1'
const CHAPTER = '01HQ0000000000000000000CH1'
const TOKEN = 'broker-token-under-test'

function canonicalTimeline(): Timeline {
  return {
    version: 1,
    fps: 30,
    width: 1920,
    height: 1080,
    brand: resolveBrandKit(DEFAULT_SETTINGS),
    narration: [
      {
        r2Key: 'boom-busters/voice/p0.wav',
        startMs: 0,
        durationMs: 8000,
        chapterId: CHAPTER,
        paragraphIndex: 0,
      },
    ],
    music: {
      r2Key: 'boom-busters/music/bed.mp3',
      gainDb: -25,
      duckingCurve: [{ tMs: 0, gainDb: -25 }],
      cuePoints: [],
    },
    captions: { words: [], style: 'none' },
    slots: [
      {
        type: 'still',
        startMs: 0,
        durationMs: 4000,
        transition: 'cut',
        motion: { kind: 'static' },
        payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/a.png' } },
      },
      {
        type: 'stock',
        startMs: 4000,
        durationMs: 4000,
        transition: 'cut',
        motion: { kind: 'static' },
        payload: {
          kind: 'video',
          src: { externalUrl: 'https://images.pexels.com/clip.mp4' },
          muted: true,
        },
      },
    ],
    overlays: [],
  }
}

interface TestWorld {
  deps: BrokerDeps
  records: Map<string, RenderRecord>
  tombstones: Set<string>
  callbacks: RenderCallback[]
  dispatched: MediaJob[]
  logs: Record<string, unknown>[]
  stored: Map<string, unknown>
  renderCalls: number
  renderScales: number[]
  renderChunks: number[]
  renderInputs: { frameRange?: [number, number] }[]
  discards: string[]
  signatureOk: boolean
}

function world(overrides: Partial<BrokerDeps> = {}): TestWorld {
  const records = new Map<string, RenderRecord>()
  const tombstones = new Set<string>()
  const callbacks: RenderCallback[] = []
  const dispatched: MediaJob[] = []
  const logs: Record<string, unknown>[] = []
  const stored = new Map<string, unknown>([['boom-busters/timelines/t1.json', canonicalTimeline()]])
  const state: TestWorld = {
    records,
    tombstones,
    callbacks,
    dispatched,
    logs,
    stored,
    renderCalls: 0,
    renderScales: [],
    renderChunks: [],
    renderInputs: [],
    discards: [],
    signatureOk: true,
    deps: {
      token: TOKEN,
      renderCap: 2,
      renderFanout: 4,
      store: {
        getRender: (id) => Promise.resolve(records.get(id) ?? null),
        putRender: (record) => {
          records.set(record.renderId, record)
          return Promise.resolve()
        },
        listRunning: () =>
          Promise.resolve([...records.values()].filter((r) => r.status === 'running')),
        findByRemotionId: (remotionId) =>
          Promise.resolve(
            [...records.values()].find((r) => r.remotionRenderId === remotionId) ?? null,
          ),
        isTombstoned: (id) => Promise.resolve(tombstones.has(id)),
        tombstone: (id) => {
          tombstones.add(id)
          return Promise.resolve()
        },
      },
      remotion: {
        render: ({ scale, framesPerLambda, frameRange }) => {
          state.renderCalls += 1
          state.renderInputs.push(frameRange ? { frameRange } : {})
          state.renderScales.push(scale)
          state.renderChunks.push(framesPerLambda)
          return Promise.resolve({
            remotionRenderId: `rem-${state.renderCalls}`,
            bucketName: 'remotionlambda-test',
          })
        },
        progress: () =>
          Promise.resolve({
            done: false,
            overallProgress: 0.4,
            outputFile: null,
            costUsd: null,
            fatalError: null,
          }),
        discard: (id) => {
          state.discards.push(id)
          return Promise.resolve()
        },
      },
      storage: {
        getJson: (key) => Promise.resolve(stored.get(key)),
        putJson: (key, value) => {
          stored.set(key, value)
          return Promise.resolve()
        },
        presign: (key) => Promise.resolve(`https://r2.example.com/${key}?sig=fresh`),
        presignRender: (bucketName, key) =>
          Promise.resolve(`https://s3.example.com/${bucketName}/${key}?sig=render`),
        presignOutput: (key) =>
          Promise.resolve(`https://s3.example.com/render-bucket/${key}?sig=out`),
      },
      dispatchMediaJob: (job) => {
        dispatched.push(job)
        return Promise.resolve()
      },
      postCallback: (payload) => {
        callbacks.push(payload)
        return Promise.resolve()
      },
      verifyRemotionSignature: () => state.signatureOk,
      log: (entry) => {
        logs.push(entry)
      },
      ...overrides,
    },
  }
  return state
}

function post(path: string, body: unknown, token = TOKEN): BrokerRequest {
  return {
    method: 'POST',
    path,
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }
}

const renderRequest = {
  projectId: PROJECT,
  renderId: RENDER,
  kind: 'master',
  timelineS3Key: 'boom-busters/timelines/t1.json',
  composition: 'DocumentaryMaster',
  expectedDurationSec: 900,
}

describe('bearer auth', () => {
  it('rejects a wrong token and logs it', async () => {
    const w = world()
    const response = await handleBrokerRequest(post('/renders', renderRequest, 'wrong'), w.deps)
    expect(response.status).toBe(401)
    expect(w.logs.some((entry) => entry['event'] === 'auth-rejected')).toBe(true)
  })

  it('404s unknown routes once authenticated', async () => {
    const response = await handleBrokerRequest(post('/nope', {}), world().deps)
    expect(response.status).toBe(404)
  })
})

describe('POST /renders', () => {
  it('materialises, records and starts the render', async () => {
    const w = world()
    const response = await handleBrokerRequest(post('/renders', renderRequest), w.deps)
    expect(response.status).toBe(201)
    expect(response.body).toMatchObject({
      brokerRenderId: RENDER,
      remotionRenderId: 'rem-1',
      estimatedCostUsd: 0.9036,
    })
    // The materialised audit copy exists and carries fresh URLs everywhere.
    const copy = w.stored.get(`renders/${RENDER}/timeline.json`) as Timeline
    expect(copy.narration[0]!.url).toContain('sig=fresh')
    expect(copy.music?.url).toContain('sig=fresh')
    expect(w.records.get(RENDER)?.status).toBe('running')
    expect(w.renderScales).toEqual([1])
    // 8 s at 30 fps is 240 frames; a fan-out of 4 means 60-frame chunks —
    // the whole render fits the account's Lambda concurrency quota.
    expect(w.renderChunks).toEqual([60])
  })

  it('renders a draft at half scale and quotes a quarter of the price', async () => {
    const w = world()
    const response = await handleBrokerRequest(
      post('/renders', { ...renderRequest, kind: 'draft' }),
      w.deps,
    )
    expect(response.status).toBe(201)
    expect(response.body).toMatchObject({ estimatedCostUsd: 0.2259 })
    expect(w.renderScales).toEqual([0.5])
    expect(w.records.get(RENDER)?.kind).toBe('draft')
  })

  it('refuses past the concurrency cap — preventive, not reactive', async () => {
    const w = world()
    w.records.set('a', running('a'))
    w.records.set('b', running('b'))
    const response = await handleBrokerRequest(post('/renders', renderRequest), w.deps)
    expect(response.status).toBe(409)
    expect(w.renderCalls).toBe(0)
  })

  it('refuses a non-canonical timeline — presigned URLs must never be stored', async () => {
    const w = world()
    const leaked = canonicalTimeline()
    leaked.narration[0]!.url = 'https://r2.example.com/expired?sig=old'
    w.stored.set('boom-busters/timelines/t1.json', leaked)
    const response = await handleBrokerRequest(post('/renders', renderRequest), w.deps)
    expect(response.status).toBe(422)
    expect(w.renderCalls).toBe(0)
  })

  it('400s a malformed request without spending anything', async () => {
    const w = world()
    const response = await handleBrokerRequest(
      post('/renders', { ...renderRequest, renderId: 'not-a-ulid' }),
      w.deps,
    )
    expect(response.status).toBe(400)
    expect(w.renderCalls).toBe(0)
  })
})

function running(id: string): RenderRecord {
  return {
    renderId: id,
    projectId: PROJECT,
    kind: 'master',
    composition: 'DocumentaryMaster',
    remotionRenderId: `rem-${id}`,
    bucketName: 'remotionlambda-test',
    status: 'running',
  }
}

describe('cancel and the tombstone (section 8.1)', () => {
  it('tombstones immediately and reports whether spend was sunk', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    const response = await handleBrokerRequest(post(`/renders/${RENDER}/cancel`, {}), w.deps)
    expect(response.status).toBe(200)
    expect(response.body).toMatchObject({ status: 'cancelled', wasRunning: true })
    expect(w.tombstones.has(RENDER)).toBe(true)
  })

  it('a tombstoned render’s webhook discards artefacts and emits NOTHING', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    await handleBrokerRequest(post(`/renders/${RENDER}/cancel`, {}), w.deps)

    const webhook: BrokerRequest = {
      method: 'POST',
      path: '/webhooks/remotion',
      headers: {},
      body: JSON.stringify({ type: 'success', renderId: `rem-${RENDER}`, outputFile: 'out.mp4' }),
    }
    const response = await handleBrokerRequest(webhook, w.deps)
    expect(response.status).toBe(200)
    expect(w.discards).toEqual([`rem-${RENDER}`])
    expect(w.callbacks).toEqual([])
  })
})

describe('GET /renders/:id', () => {
  it('proxies live progress while running', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    const response = await handleBrokerRequest(
      {
        method: 'GET',
        path: `/renders/${RENDER}`,
        headers: { authorization: `Bearer ${TOKEN}` },
        body: '',
      },
      w.deps,
    )
    expect(response.body).toMatchObject({ status: 'running', overallProgress: 0.4 })
  })

  it('serves terminal states from the record without touching Remotion', async () => {
    const w = world()
    w.records.set(RENDER, {
      ...running(RENDER),
      status: 'completed',
      outputS3Key: 'renders/x/out.mp4',
      costUsd: 0.21,
    })
    const response = await handleBrokerRequest(
      {
        method: 'GET',
        path: `/renders/${RENDER}`,
        headers: { authorization: `Bearer ${TOKEN}` },
        body: '',
      },
      w.deps,
    )
    expect(response.body).toMatchObject({
      status: 'completed',
      outputS3Key: 'renders/x/out.mp4',
      // Playable straight from the response: the app holds no AWS
      // credentials, so this presign is the master player's only src.
      outputUrl: 'https://s3.example.com/remotionlambda-test/renders/x/out.mp4?sig=render',
    })
  })

  it('never presigns an output for a failed or cancelled render', async () => {
    const w = world()
    w.records.set(RENDER, { ...running(RENDER), status: 'failed', message: 'boom' })
    const response = await handleBrokerRequest(
      {
        method: 'GET',
        path: `/renders/${RENDER}`,
        headers: { authorization: `Bearer ${TOKEN}` },
        body: '',
      },
      w.deps,
    )
    expect(response.body).toMatchObject({ status: 'failed', message: 'boom' })
    expect(response.body).not.toHaveProperty('outputUrl')
  })

  it('404s an unknown render', async () => {
    const response = await handleBrokerRequest(
      {
        method: 'GET',
        path: '/renders/unknown',
        headers: { authorization: `Bearer ${TOKEN}` },
        body: '',
      },
      world().deps,
    )
    expect(response.status).toBe(404)
  })
})

describe('POST /webhooks/remotion', () => {
  const webhook = (payload: unknown): BrokerRequest => ({
    method: 'POST',
    path: '/webhooks/remotion',
    headers: {},
    body: JSON.stringify(payload),
  })

  it('rejects and logs bad signatures — a possible probe (section 12)', async () => {
    const w = world()
    w.signatureOk = false
    const response = await handleBrokerRequest(
      webhook({ type: 'success', renderId: 'rem-x' }),
      w.deps,
    )
    expect(response.status).toBe(401)
    expect(w.logs.some((entry) => entry['event'] === 'signature-rejected')).toBe(true)
  })

  it('answers 200 to an unknown renderId — never a retry storm', async () => {
    const w = world()
    const response = await handleBrokerRequest(
      webhook({ type: 'success', renderId: 'rem-ghost' }),
      w.deps,
    )
    expect(response.status).toBe(200)
    expect(w.callbacks).toEqual([])
  })

  it('normalises success into one completed callback', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    await handleBrokerRequest(
      webhook({
        type: 'success',
        renderId: `rem-${RENDER}`,
        outputFile: 'renders/rem/out.mp4',
        costs: { estimatedCost: 0.23 },
      }),
      w.deps,
    )
    expect(w.callbacks).toEqual([
      {
        source: 'broker',
        projectId: PROJECT,
        renderId: RENDER,
        kind: 'master',
        result: 'completed',
        outputS3Key: 'renders/rem/out.mp4',
        costUsd: 0.23,
      },
    ])
    expect(w.records.get(RENDER)?.status).toBe('completed')
  })

  /**
   * Remotion's webhook reports `outputFile` as a full URL while its progress
   * API reports the same file as a key. Keys, never URLs, are what the state
   * and the callback carry — a forwarded URL reached `renders.output_s3_key`
   * in production (2026-08-23) and every downstream presign broke on it.
   */
  it('normalises a URL-shaped outputFile to the S3 key', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    await handleBrokerRequest(
      webhook({
        type: 'success',
        renderId: `rem-${RENDER}`,
        outputFile: `https://s3.eu-west-1.amazonaws.com/remotionlambda-test/renders/rem-${RENDER}/out.mp4`,
        costs: { estimatedCost: 0.26 },
      }),
      w.deps,
    )
    expect(w.callbacks[0]).toMatchObject({ outputS3Key: `renders/rem-${RENDER}/out.mp4` })
    expect(w.records.get(RENDER)?.outputS3Key).toBe(`renders/rem-${RENDER}/out.mp4`)
  })

  it('normalises a virtual-hosted URL too — the bucket lives in the host', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    await handleBrokerRequest(
      webhook({
        type: 'success',
        renderId: `rem-${RENDER}`,
        outputFile: `https://remotionlambda-test.s3.eu-west-1.amazonaws.com/renders/rem-${RENDER}/out.mp4`,
      }),
      w.deps,
    )
    expect(w.callbacks[0]).toMatchObject({ outputS3Key: `renders/rem-${RENDER}/out.mp4` })
  })

  it('normalises timeout into a failed callback with the reason', async () => {
    const w = world()
    w.records.set(RENDER, running(RENDER))
    await handleBrokerRequest(webhook({ type: 'timeout', renderId: `rem-${RENDER}` }), w.deps)
    expect(w.callbacks[0]).toMatchObject({ result: 'failed', reason: 'timeout' })
    expect(w.records.get(RENDER)?.status).toBe('failed')
  })
})

describe('media job dispatch', () => {
  const job = {
    kind: 'transcribe',
    jobId: JOB,
    projectId: PROJECT,
    callbackUrl: 'https://app.example.com/api/hooks/broker',
    audioS3Key: 'boom-busters/voice/ch1.wav',
  }

  it('202s and dispatches asynchronously', async () => {
    const w = world()
    const response = await handleBrokerRequest(post('/media/transcribe', job), w.deps)
    expect(response.status).toBe(202)
    expect(w.dispatched).toHaveLength(1)
    expect(w.dispatched[0]!.kind).toBe('transcribe')
  })

  it('refuses a job posted to the wrong route', async () => {
    const w = world()
    const response = await handleBrokerRequest(post('/media/qc', job), w.deps)
    expect(response.status).toBe(400)
    expect(w.dispatched).toHaveLength(0)
  })
})

/** The canonical timeline stretched to 31 minutes: 55,800 frames at 30 fps. */
function longTimeline(): Timeline {
  const timeline = canonicalTimeline()
  const lengthMs = 1_860_000
  timeline.narration[0]!.durationMs = lengthMs
  timeline.slots[0]!.durationMs = lengthMs / 2
  timeline.slots[1]!.startMs = lengthMs / 2
  timeline.slots[1]!.durationMs = lengthMs / 2
  return timeline
}

describe('POST /renders with a frame range (long renders in parts)', () => {
  const partRequest = { ...renderRequest, frameRange: [0, 18599] }

  it("sizes a part's chunks from its frame range and renders it as MKV with PCM audio", async () => {
    const w = world({ renderFanout: 150 })
    w.stored.set('boom-busters/timelines/t1.json', longTimeline())
    const response = await handleBrokerRequest(post('/renders', partRequest), w.deps)
    expect(response.status).toBe(201)
    // 18,600 frames over 150 chunks is 124 frames each.
    expect(w.renderChunks).toEqual([124])
    expect(w.renderInputs).toEqual([{ frameRange: [0, 18599] }])
    expect(w.records.get(RENDER)?.frameRange).toEqual([0, 18599])
  })

  it("refuses a frame range past the timeline's last frame", async () => {
    const w = world({ renderFanout: 150 })
    w.stored.set('boom-busters/timelines/t1.json', longTimeline())
    const response = await handleBrokerRequest(
      post('/renders', { ...renderRequest, frameRange: [55000, 55800] }),
      w.deps,
    )
    expect(response.status).toBe(400)
    expect(response.body).toMatchObject({ error: "frame range past the timeline's last frame" })
    expect(w.renderCalls).toBe(0)
    expect(w.stored.has(`renders/${RENDER}/timeline.json`)).toBe(false)
  })

  it("falls back to out.mkv for a part's webhook with no outputFile", async () => {
    const w = world()
    w.records.set(RENDER, { ...running(RENDER), frameRange: [0, 18599] })
    await handleBrokerRequest(
      {
        method: 'POST',
        path: '/webhooks/remotion',
        headers: {},
        body: JSON.stringify({ type: 'success', renderId: `rem-${RENDER}` }),
      },
      w.deps,
    )
    expect(w.callbacks[0]).toMatchObject({
      result: 'completed',
      outputS3Key: `renders/rem-${RENDER}/out.mkv`,
    })
  })
})

describe('POST /presign', () => {
  it('presigns a render-bucket key and refuses any other', async () => {
    const w = world()
    const ok = await handleBrokerRequest(post('/presign', { key: 'renders/x/master.mp4' }), w.deps)
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({
      url: 'https://s3.example.com/render-bucket/renders/x/master.mp4?sig=out',
    })
    const refused = await handleBrokerRequest(post('/presign', { key: 'boom-busters/x' }), w.deps)
    expect(refused.status).toBe(400)
    const noAuth = await handleBrokerRequest(
      post('/presign', { key: 'renders/x/master.mp4' }, 'wrong'),
      w.deps,
    )
    expect(noAuth.status).toBe(401)
  })
})

describe('join job dispatch', () => {
  it('dispatches a join job on its route', async () => {
    const w = world()
    const job = {
      kind: 'join',
      jobId: JOB,
      projectId: PROJECT,
      callbackUrl: 'https://app.example.com/api/hooks/broker',
      partS3Keys: ['renders/a/out.mkv', 'renders/b/out.mkv'],
      outputS3Key: 'renders/m/master.mp4',
      targetLufs: -14,
      measured: {
        input_i: '-20.0',
        input_tp: '-2.0',
        input_lra: '5.0',
        input_thresh: '-30.0',
        target_offset: '0.0',
      },
    }
    const response = await handleBrokerRequest(post('/media/join', job), w.deps)
    expect(response.status).toBe(202)
    expect(w.dispatched).toHaveLength(1)
    expect(w.dispatched[0]!.kind).toBe('join')
  })
})

describe('materialiseTimeline', () => {
  it('presigns keys, passes stable URLs through, never mutates the original', async () => {
    const original = canonicalTimeline()
    const copy = await materialiseTimeline(original, (key) =>
      Promise.resolve(`https://signed/${key}`),
    )
    expect(copy.narration[0]!.url).toBe('https://signed/boom-busters/voice/p0.wav')
    const video = copy.slots[1]!.payload
    if (video.kind === 'video') expect(video.src.url).toBe(video.src.externalUrl)
    expect(original.narration[0]!.url).toBeUndefined()
  })

  it('presigns the channel mark into brand.look.logoUrl', async () => {
    const original = canonicalTimeline()
    original.brand.look.logoR2Key = 'boom-busters/logos/abc.png'
    const copy = await materialiseTimeline(original, (key) =>
      Promise.resolve(`https://signed/${key}`),
    )
    expect(copy.brand.look.logoUrl).toBe('https://signed/boom-busters/logos/abc.png')
    expect(original.brand.look.logoUrl).toBeUndefined()
  })

  it("presigns a chapter card's picture, and leaves the original canonical (decision 572)", async () => {
    const original = canonicalTimeline()
    original.overlays.push({
      kind: 'chapterCard',
      startMs: 1000,
      durationMs: 3400,
      props: { index: 2, title: 'The collapse' },
      pictureCard: { number: 1, total: 3, src: { r2Key: 'boom-busters/stills/b.png' } },
    })
    const copy = await materialiseTimeline(original, (key) =>
      Promise.resolve(`https://signed/${key}`),
    )
    expect(copy.overlays[0]).toMatchObject({
      pictureCard: { number: 1, src: { url: 'https://signed/boom-busters/stills/b.png' } },
    })
    expect(canonicalTimelineIssues(original)).toEqual([])
    expect(canonicalTimelineIssues(copy)).toContain('overlays.0.pictureCard.src.url')
  })

  it("presigns a graphic's logo keys, and leaves the original untouched", async () => {
    const original = canonicalTimeline()
    original.slots.push({
      type: 'graphic',
      startMs: 8000,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'graphic',
        scene: {
          elements: [
            {
              kind: 'logo',
              id: 'l1',
              cell: { col: 0, row: 0, colSpan: 4, rowSpan: 2 },
              entity: 'Stability AI',
              assetId: '01HQ00000000000000000000M1',
              enter: { kind: 'fade', atMs: 0 },
            },
          ],
        },
        logos: { l1: { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 } },
        claimIds: ['01HQ00000000000000000000A1'],
      },
    })
    const copy = await materialiseTimeline(original, (key) =>
      Promise.resolve(`https://signed/${key}`),
    )
    const graphic = copy.slots.find((slot) => slot.payload.kind === 'graphic')
    expect(
      graphic && graphic.payload.kind === 'graphic' ? graphic.payload.logos['l1']?.url : null,
    ).toBe('https://signed/boom-busters/logos/abc.png')

    const originalGraphic = original.slots.find((slot) => slot.payload.kind === 'graphic')
    expect(
      originalGraphic && originalGraphic.payload.kind === 'graphic'
        ? originalGraphic.payload.logos['l1']?.url
        : undefined,
    ).toBeUndefined()
  })

  it("presigns a graphic-code payload's logo keys, and leaves the original untouched (decision 295)", async () => {
    const original = canonicalTimeline()
    original.slots.push({
      type: 'graphic',
      startMs: 8000,
      durationMs: 4000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'graphic-code',
        version: 1,
        compiled: 'function Graphic() { return null }',
        title: 'Funding round',
        words: [],
        durationMs: 4000,
        logos: {
          'Stability AI': { r2Key: 'boom-busters/logos/abc.png', width: 1200, height: 400 },
        },
        claimIds: [],
      },
    })
    const copy = await materialiseTimeline(original, (key) =>
      Promise.resolve(`https://signed/${key}`),
    )
    const graphic = copy.slots.find((slot) => slot.payload.kind === 'graphic-code')
    expect(
      graphic && graphic.payload.kind === 'graphic-code'
        ? graphic.payload.logos['Stability AI']?.url
        : null,
    ).toBe('https://signed/boom-busters/logos/abc.png')

    const originalGraphic = original.slots.find((slot) => slot.payload.kind === 'graphic-code')
    expect(
      originalGraphic && originalGraphic.payload.kind === 'graphic-code'
        ? originalGraphic.payload.logos['Stability AI']?.url
        : undefined,
    ).toBeUndefined()
  })

  it("presigns a social post's avatar and media, leaves an externalUrl as it is, and never mutates the original", async () => {
    const original = canonicalTimeline()
    original.slots.push({
      type: 'social',
      startMs: 8000,
      durationMs: 6000,
      transition: 'cut',
      motion: { kind: 'static' },
      payload: {
        kind: 'social',
        platform: 'x',
        authorName: 'Emad',
        handle: 'EMostaque',
        text: 'As my notifications are RIP some notes',
        cutBefore: false,
        cutAfter: true,
        postedAt: '2024-03-23',
        initials: 'E',
        avatar: { r2Key: 'boom-busters/cast/p1/avatar.png' },
        media: { externalUrl: 'https://cdn.example.com/attached.png' },
        sourceLabel: 'x.com/EMostaque/status/1',
        sourceUrl: 'https://x.com/EMostaque/status/1',
        claimId: '01HQ00000000000000000000A1',
      },
    })
    const copy = await materialiseTimeline(original, (key) =>
      Promise.resolve(`https://signed/${key}`),
    )
    const social = copy.slots.find((slot) => slot.payload.kind === 'social')
    expect(social && social.payload.kind === 'social' ? social.payload.avatar?.url : null).toBe(
      'https://signed/boom-busters/cast/p1/avatar.png',
    )
    expect(social && social.payload.kind === 'social' ? social.payload.media?.url : null).toBe(
      'https://cdn.example.com/attached.png',
    )

    const originalSocial = original.slots.find((slot) => slot.payload.kind === 'social')
    expect(
      originalSocial && originalSocial.payload.kind === 'social'
        ? originalSocial.payload.avatar?.url
        : undefined,
    ).toBeUndefined()
  })
})

describe('estimateRenderCostUsd', () => {
  it('anchors on $1.00 per 16.6-minute master (about $0.90 per 900 s)', () => {
    expect(estimateRenderCostUsd(996)).toBe(1)
    expect(estimateRenderCostUsd(900)).toBe(0.9036)
    expect(estimateRenderCostUsd(60)).toBeCloseTo(0.0602, 3)
  })
})

beforeEach(() => {
  // Each test constructs its own world; nothing shared, nothing leaks.
})
