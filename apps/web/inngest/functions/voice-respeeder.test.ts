// @vitest-environment node

import {
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  getProject,
  getVoiceTake,
  listVoiceTakes,
  mockVoiceTakeKey,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  seed,
  setProjectVoiceSpeed,
  storeTakeAudio,
  truncateRunMirror,
} from '@boom-busters/db'
import { defaultFormat, DEFAULT_SETTINGS, EMPTY_BIBLE } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { forgetRunRows } from '../middleware/run-mirror'
import { voiceRespeeder } from './voice-respeeder'

/**
 * Re-speed narration: every current take is re-derived from its stored original at the
 * format's speed. No vendor is called, so nothing here needs a credential.
 */

vi.mock('@/lib/storage', () => ({
  storageConfigured: () => false,
  putObject: vi.fn(),
  takeStorage: () => 'regenerated' as const,
}))
vi.mock('@/lib/notify', () => ({ notify: vi.fn() }))

const describeDb = requireTestDatabase() ? describe : describe.skip

const TEXTS = ['The first paragraph is here.', 'The second paragraph follows it.']

async function project(input: {
  projectSpeed: number
  formatSpeed: number
  shots?: boolean
  takeSpeeds?: number[]
}) {
  const channel = await createChannel(db, {
    name: 'Respeed channel',
    handle: null,
    slug: `respeed-${Math.random().toString(36).slice(2, 8)}`,
    settings: DEFAULT_SETTINGS,
    bible: { ...EMPTY_BIBLE, formats: [{ ...defaultFormat(), voiceSpeed: input.formatSpeed }] },
  })
  const kase = await createCase(db, { channelId: channel.id, title: 'R', category: 'con' })
  const created = await createProjectFromCase(db, { caseId: kase.id, title: 'Respeed' })
  await setProjectVoiceSpeed(db, created.id, input.projectSpeed, { resped: false })
  const script = await createScriptVersion(db, created.id)
  const chapter = await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'One',
    contentMd: TEXTS.join('\n\n'),
    estRuntimeSec: 10,
  })
  const takes = []
  for (const [paragraphIndex] of TEXTS.entries()) {
    const claimed = await claimTake(db, {
      projectId: created.id,
      chapterId: chapter.id,
      paragraphIndex,
      idempotencyKey: `key-${paragraphIndex}`,
      provider: 'elevenlabs',
      voiceId: 'voice-respeed',
      builtFromScriptVersion: script.version,
    })
    const key = mockVoiceTakeKey(claimed.take.id)
    takes.push(
      await storeTakeAudio(db, claimed.take.id, {
        r2Key: key,
        durationMs: 3000,
        costUsd: 0.01,
        waveform: [0.5],
        speed: input.takeSpeeds?.[paragraphIndex] ?? input.projectSpeed,
        source: { r2Key: key, durationMs: 3000, timings: null },
      }),
    )
  }
  if (input.shots) {
    await replaceShotList(db, created.id, [
      {
        chapterId: chapter.id,
        index: 0,
        type: 'stock',
        brief: {
          type: 'stock',
          coversText: 'One.',
          description: 'the lobby',
          motion: { kind: 'static' },
          transition: 'cut',
          query: 'office',
          rejectionCriteria: [],
        },
        startMs: 0,
        durationMs: 6000,
      },
    ])
  }
  return { projectId: created.id, chapterId: chapter.id, takes }
}

async function run(projectId: string) {
  const engine = new InngestTestEngine({ function: voiceRespeeder })
  return engine.execute({ events: [{ name: 'voice/respeed.requested', data: { projectId } }] })
}

describeDb('voice-respeeder', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await truncateRunMirror(db)
    forgetRunRows()
  })

  it('re-derives only the takes at another speed and sets the project speed', async () => {
    const { projectId, takes } = await project({
      projectSpeed: 1,
      formatSpeed: 1.15,
      takeSpeeds: [1, 1.15],
    })
    try {
      // The second take is already at the format's speed: it must be left as it is.
      const before = await getVoiceTake(db, takes[1]!.id)

      const { error } = await run(projectId)
      expect(error).toBeUndefined()

      const first = await getVoiceTake(db, takes[0]!.id)
      expect(first?.speed).toBe(1.15)
      expect(first?.durationMs).toBe(Math.round(3000 / 1.15))
      expect(first?.sourceDurationMs).toBe(3000)
      expect(first?.costUsd).toBe(takes[0]!.costUsd)
      expect((await getVoiceTake(db, takes[1]!.id))?.updatedAt).toEqual(before?.updatedAt)

      const after = await getProject(db, projectId)
      expect(after?.voiceSpeed).toBe(1.15)
      expect(after?.voiceRespedAt).toBeNull()
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('stamps resped only when the project has shot slots', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15, shots: true })
    try {
      const { error } = await run(projectId)
      expect(error).toBeUndefined()
      const after = await getProject(db, projectId)
      expect(after?.voiceSpeed).toBe(1.15)
      expect(after?.voiceRespedAt).toBeInstanceOf(Date)
      expect((await listVoiceTakes(db, projectId)).every((t) => t.speed === 1.15)).toBe(true)
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('leaves takes of a replaced script alone', async () => {
    const { projectId, takes } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      await createScriptVersion(db, projectId)
      const { error } = await run(projectId)
      expect(error).toBeUndefined()
      expect((await getVoiceTake(db, takes[0]!.id))?.speed).toBe(1)
    } finally {
      await deleteProject(db, projectId)
    }
  })
})
