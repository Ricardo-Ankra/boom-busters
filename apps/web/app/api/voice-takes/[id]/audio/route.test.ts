// @vitest-environment node

import {
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  mockVoiceTakeKey,
  requireTestDatabase,
  saveChapter,
  storeTakeAudio,
} from '@boom-busters/db'
import { mockNarrationPcm, mockTakeSeed, NARRATION_SAMPLE_RATE } from '@boom-busters/providers'
import {
  defaultFormat,
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  takeIdempotencyKey,
} from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { GET } from './route'

/** The mock branch of the audio route serves bytes as long as the take's stored duration. */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const WAV_HEADER_BYTES = 44
const TEXT = 'The first paragraph is here.'

async function mockTakeAt(speed: number) {
  const format = { ...defaultFormat(), voiceSpeed: speed }
  const channel = await createChannel(db, {
    name: 'Audio route channel',
    handle: null,
    slug: `audio-${Math.random().toString(36).slice(2, 8)}`,
    settings: DEFAULT_SETTINGS,
    bible: { ...EMPTY_BIBLE, formats: [format] },
  })
  const kase = await createCase(db, { channelId: channel.id, title: 'A', category: 'con' })
  const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Audio' })
  const script = await createScriptVersion(db, project.id)
  const chapter = await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'One',
    contentMd: TEXT,
    estRuntimeSec: 10,
  })
  const idempotencyKey = takeIdempotencyKey({
    projectId: project.id,
    chapterId: chapter.id,
    paragraphIndex: 0,
    text: TEXT,
    voiceId: 'v-route',
  })
  const claimed = await claimTake(db, {
    projectId: project.id,
    chapterId: chapter.id,
    paragraphIndex: 0,
    idempotencyKey,
    provider: 'elevenlabs',
    voiceId: 'v-route',
    builtFromScriptVersion: script.version,
  })
  const source = mockNarrationPcm(
    TEXT,
    mockTakeSeed('v-route', `${idempotencyKey}#${claimed.take.takeNumber}`),
    format.wordsPerMinute,
  )
  const sourceMs = Math.round((source.length / 2 / NARRATION_SAMPLE_RATE) * 1000)
  const key = mockVoiceTakeKey(claimed.take.id)
  const take = await storeTakeAudio(db, claimed.take.id, {
    r2Key: key,
    durationMs: Math.round(sourceMs / speed),
    costUsd: 0,
    waveform: [0.5],
    speed,
    source: { r2Key: key, durationMs: sourceMs, timings: null },
  })
  return { projectId: project.id, take }
}

async function serve(takeId: string): Promise<Response> {
  return GET(new Request('http://localhost/api/voice-takes/x/audio'), {
    params: Promise.resolve({ id: takeId }),
  })
}

describeDb('GET /api/voice-takes/[id]/audio (mock take)', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
  })

  it("serves bytes as long as the take's stored duration at 1.15", async () => {
    const { projectId, take } = await mockTakeAt(1.15)
    try {
      const response = await serve(take.id)
      expect(response.status).toBe(200)
      const bytes = (await response.arrayBuffer()).byteLength - WAV_HEADER_BYTES
      const servedMs = (bytes / 2 / NARRATION_SAMPLE_RATE) * 1000
      // Within one sample block (a millisecond rounds to 24 samples at 24 kHz).
      expect(Math.abs(servedMs - take.durationMs!)).toBeLessThan(1)
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('serves the unstretched source at speed 1', async () => {
    const { projectId, take } = await mockTakeAt(1)
    try {
      const response = await serve(take.id)
      const bytes = (await response.arrayBuffer()).byteLength - WAV_HEADER_BYTES
      const servedMs = (bytes / 2 / NARRATION_SAMPLE_RATE) * 1000
      expect(Math.abs(servedMs - take.durationMs!)).toBeLessThan(1)
      expect(take.sourceDurationMs).toBe(take.durationMs)
    } finally {
      await deleteProject(db, projectId)
    }
  })
})
