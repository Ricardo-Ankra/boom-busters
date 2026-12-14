// @vitest-environment node

import {
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  listVoiceTakes,
  mockVoiceTakeKey,
  requireTestDatabase,
  saveChapter,
  seed,
  setCredential,
  setProjectVoiceSpeed,
  storeTakeAudio,
  truncateRunMirror,
} from '@boom-busters/db'
import {
  defaultFormat,
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  takeIdempotencyKey,
} from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Tts from '@/lib/tts'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { synthesise } from '@/lib/tts'
import { voiceKeyFacts } from '@/lib/voice-identity'
import { forgetRunRows } from '../middleware/run-mirror'
import { voiceRetaker } from './voice-retaker'

/** A retake is narrated at the project's speed, whatever speed the take it replaces was at. */

vi.mock('@/lib/storage', () => ({
  storageConfigured: () => false,
  putObject: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
vi.mock('@/lib/tts', async (importOriginal) => {
  const actual = await importOriginal<typeof Tts>()
  return { ...actual, synthesise: vi.fn(actual.synthesise) }
})

// The mock stretcher, which a test can make fail the way a missing ffmpeg would.
const stretch = vi.hoisted(() => ({ fails: false }))
vi.mock('@boom-busters/providers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const real = actual.mockStretchPcm as (...args: unknown[]) => Promise<Buffer>
  return {
    ...actual,
    mockStretchPcm: (...args: unknown[]) =>
      stretch.fails ? Promise.reject(new Error('ffmpeg is not here')) : real(...args),
  }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

const TEXT = 'The first paragraph is here.'

async function projectWithTake(projectSpeed: number) {
  const settings = {
    ...DEFAULT_SETTINGS,
    tts: { ...DEFAULT_SETTINGS.tts, provider: 'elevenlabs' as const, voiceId: 'voice-retake' },
  }
  const channel = await createChannel(db, {
    name: 'Retake channel',
    handle: null,
    slug: `retake-${Math.random().toString(36).slice(2, 8)}`,
    settings,
    bible: { ...EMPTY_BIBLE, formats: [{ ...defaultFormat(), voiceSpeed: 1 }] },
  })
  const kase = await createCase(db, { channelId: channel.id, title: 'R', category: 'con' })
  const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Retake' })
  await setProjectVoiceSpeed(db, project.id, projectSpeed, { resped: false })
  const script = await createScriptVersion(db, project.id)
  const chapter = await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'One',
    contentMd: TEXT,
    estRuntimeSec: 10,
  })
  const claimed = await claimTake(db, {
    projectId: project.id,
    chapterId: chapter.id,
    paragraphIndex: 0,
    idempotencyKey: takeIdempotencyKey({
      projectId: project.id,
      chapterId: chapter.id,
      paragraphIndex: 0,
      text: TEXT,
      ...voiceKeyFacts(settings.tts),
    }),
    provider: 'elevenlabs',
    voiceId: 'voice-retake',
    builtFromScriptVersion: script.version,
  })
  const key = mockVoiceTakeKey(claimed.take.id)
  const take = await storeTakeAudio(db, claimed.take.id, {
    r2Key: key,
    durationMs: 3000,
    costUsd: 0,
    waveform: [0.5],
    speed: 1,
    source: { r2Key: key, durationMs: 3000, timings: null },
  })
  return { projectId: project.id, take }
}

describeDb('voice-retaker narration speed', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    vi.mocked(synthesise).mockClear()
    stretch.fails = false
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await setCredential(db, 'elevenlabs', 'xi-test-key-0000', env.SECRETS_ENCRYPTION_KEY)
  })

  it("stores a retake at the project's speed", async () => {
    const { projectId, take } = await projectWithTake(1.15)
    try {
      const engine = new InngestTestEngine({ function: voiceRetaker })
      await engine.execute({
        events: [
          {
            name: 'voice/retake.requested',
            data: { projectId, takeId: take.id, note: 'Too flat' },
          },
        ],
      })

      expect(vi.mocked(synthesise)).toHaveBeenCalledTimes(1)
      const takes = await listVoiceTakes(db, projectId)
      const retake = takes.find((t) => t.takeNumber === take.takeNumber + 1)
      expect(retake?.speed).toBe(1.15)
      expect(retake?.durationMs).toBe(Math.round(retake!.sourceDurationMs! / 1.15))
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('keeps a bought retake when the stretch fails, and the next run stretches it without buying again', async () => {
    const { projectId, take } = await projectWithTake(1.15)
    const event = {
      name: 'voice/retake.requested' as const,
      data: { projectId, takeId: take.id, note: 'Too flat' },
    }
    try {
      stretch.fails = true
      await new InngestTestEngine({ function: voiceRetaker }).execute({ events: [event] })

      expect(vi.mocked(synthesise)).toHaveBeenCalledTimes(1)
      const bought = await vi.mocked(synthesise).mock.results[0]!.value
      const stored = (await listVoiceTakes(db, projectId)).find(
        (t) => t.takeNumber === take.takeNumber + 1,
      )
      expect(stored?.r2Key).not.toBeNull()
      expect(stored?.speed).toBe(1)
      expect(stored?.status).toBe('generated')
      expect(Number(stored?.costUsd)).toBe(Number(bought.costUsd.toFixed(4)))

      stretch.fails = false
      // A fresh engine: one engine replays the first execute's step results.
      await new InngestTestEngine({ function: voiceRetaker }).execute({ events: [event] })

      expect(vi.mocked(synthesise)).toHaveBeenCalledTimes(1)
      const after = (await listVoiceTakes(db, projectId)).find(
        (t) => t.takeNumber === take.takeNumber + 1,
      )
      expect(after?.speed).toBe(1.15)
      expect(after?.costUsd).toBe(stored?.costUsd)
    } finally {
      await deleteProject(db, projectId)
    }
  })
})
