// @vitest-environment node

import {
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  getProject,
  listVoiceTakes,
  requireTestDatabase,
  saveChapter,
  seed,
  setCredential,
  setProjectVoiceSpeed,
  truncateRunMirror,
  updateChannelSettings,
} from '@boom-busters/db'
import {
  defaultFormat,
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  FIRST_CHANNEL_ID,
} from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Tts from '@/lib/tts'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { forgetRunRows } from '../middleware/run-mirror'
import { synthesise } from '@/lib/tts'
import { voiceRunner } from './voice-runner'

/**
 * The voice runner's pre-flight reads the narrator from the settings of the
 * channel the project belongs to, not from the first channel's: the voice
 * check is the first thing `load-script` does, so which channel it reads
 * decides whether the run goes on or stops with the voice refusal.
 */

vi.mock('@/lib/storage', () => ({
  storageConfigured: () => false,
  putObject: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))
// The real mock-mode synthesis, wrapped so a test can count the vendor calls.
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

async function projectOnNewChannel(voiceId: string) {
  const channel = await createChannel(db, {
    name: 'Voice channel B',
    handle: null,
    slug: `voice-${Math.random().toString(36).slice(2, 8)}`,
    settings: {
      ...DEFAULT_SETTINGS,
      tts: { ...DEFAULT_SETTINGS.tts, provider: 'elevenlabs', voiceId },
    },
    bible: EMPTY_BIBLE,
  })
  const kase = await createCase(db, { channelId: channel.id, title: 'B', category: 'con' })
  return createProjectFromCase(db, { caseId: kase.id, title: 'On B' })
}

async function runFor(projectId: string): Promise<string> {
  const engine = new InngestTestEngine({ function: voiceRunner })
  const { error } = await engine.execute({
    events: [{ name: 'voice/generate.requested', data: { projectId } }],
  })
  return String((error as { message?: string } | undefined)?.message ?? '')
}

describeDb('voice-runner load-script', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await setCredential(db, 'elevenlabs', 'xi-test-key-0000', env.SECRETS_ENCRYPTION_KEY)
  })

  it("stops on the project channel's missing voice, though the first channel has one", async () => {
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      tts: { provider: 'elevenlabs', voiceId: 'voice-a' },
    })
    const project = await projectOnNewChannel('')

    expect(await runFor(project.id)).toContain('No narration voice has been chosen')
  })

  it("goes past the voice check on the project channel's voice, though the first channel has none", async () => {
    await updateChannelSettings(db, FIRST_CHANNEL_ID, {
      tts: { provider: 'elevenlabs', voiceId: '' },
    })
    const project = await projectOnNewChannel('voice-b')

    const message = await runFor(project.id)
    expect(message).not.toContain('No narration voice')
    expect(message).toContain('no script')
  })
})

describeDb('voice-runner narration speed', () => {
  async function scriptedProject(formatSpeed: number) {
    const channel = await createChannel(db, {
      name: 'Speed channel',
      handle: null,
      slug: `speed-${Math.random().toString(36).slice(2, 8)}`,
      settings: {
        ...DEFAULT_SETTINGS,
        tts: { ...DEFAULT_SETTINGS.tts, provider: 'elevenlabs', voiceId: 'voice-speed' },
      },
      bible: { ...EMPTY_BIBLE, formats: [{ ...defaultFormat(), voiceSpeed: formatSpeed }] },
    })
    const kase = await createCase(db, { channelId: channel.id, title: 'S', category: 'con' })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Speed' })
    const script = await createScriptVersion(db, project.id)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'One',
      contentMd: 'The first paragraph is here.\n\nThe second paragraph follows it.',
      estRuntimeSec: 30,
    })
    return project.id
  }

  // A fresh engine per run: one engine replays the first execute's step results.
  async function narrate(projectId: string) {
    const engine = new InngestTestEngine({ function: voiceRunner })
    await engine.execute({
      events: [{ name: 'voice/generate.requested', data: { projectId } }],
      // Nobody approves the gate here; the run ends at its timeout.
      steps: [{ id: 'await-voice-gate', handler: () => null }],
    })
  }

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    vi.mocked(synthesise).mockClear()
    stretch.fails = false
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
    await setCredential(db, 'elevenlabs', 'xi-test-key-0000', env.SECRETS_ENCRYPTION_KEY)
  })

  it("settles the project's speed from the format and narrates every take at it", async () => {
    const projectId = await scriptedProject(1.15)
    try {
      expect((await getProject(db, projectId))?.voiceSpeed).toBeNull()
      await narrate(projectId)

      expect((await getProject(db, projectId))?.voiceSpeed).toBe(1.15)
      const takes = await listVoiceTakes(db, projectId)
      expect(takes).toHaveLength(2)
      expect(takes.every((take) => take.speed === 1.15)).toBe(true)
      for (const take of takes) {
        expect(take.durationMs).toBe(Math.round(take.sourceDurationMs! / 1.15))
      }
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it("lets the project's own speed win over the format's", async () => {
    const projectId = await scriptedProject(1.15)
    try {
      await setProjectVoiceSpeed(db, projectId, 1, { resped: false })
      await narrate(projectId)

      const takes = await listVoiceTakes(db, projectId)
      expect(takes).toHaveLength(2)
      expect(takes.every((take) => take.speed === 1)).toBe(true)
      expect((await getProject(db, projectId))?.voiceSpeed).toBe(1)
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('keeps a bought take when the stretch fails, and the next run stretches it without buying again', async () => {
    const projectId = await scriptedProject(1.15)
    try {
      stretch.fails = true
      await narrate(projectId)

      expect(vi.mocked(synthesise).mock.calls.length).toBe(2)
      const stored = await listVoiceTakes(db, projectId)
      expect(stored).toHaveLength(2)
      for (const take of stored) {
        expect(take.r2Key).not.toBeNull()
        expect(take.speed).toBe(1)
        expect(take.status).toBe('generated')
      }
      // The cost was recorded: what the two syntheses charged, whatever the order.
      const charged = await Promise.all(
        vi
          .mocked(synthesise)
          .mock.results.map(async (result) => Number((await result.value).costUsd.toFixed(4))),
      )
      expect(stored.map((take) => Number(take.costUsd)).sort()).toEqual(charged.sort())

      stretch.fails = false
      await narrate(projectId)

      expect(vi.mocked(synthesise).mock.calls.length).toBe(2)
      const after = await listVoiceTakes(db, projectId)
      expect(after.every((take) => take.speed === 1.15)).toBe(true)
      expect(after.map((take) => take.costUsd)).toEqual(stored.map((take) => take.costUsd))
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('re-derives an unchanged take to the new speed without a vendor call', async () => {
    const projectId = await scriptedProject(1)
    try {
      await narrate(projectId)
      expect((await listVoiceTakes(db, projectId)).every((take) => take.speed === 1)).toBe(true)
      const bought = vi.mocked(synthesise).mock.calls.length
      expect(bought).toBe(2)

      await setProjectVoiceSpeed(db, projectId, 1.15, { resped: false })
      await narrate(projectId)

      expect(vi.mocked(synthesise).mock.calls.length).toBe(bought)
      const takes = await listVoiceTakes(db, projectId)
      expect(takes).toHaveLength(2)
      expect(takes.every((take) => take.speed === 1.15)).toBe(true)
    } finally {
      await deleteProject(db, projectId)
    }
  })
})
