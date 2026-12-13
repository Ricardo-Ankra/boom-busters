// @vitest-environment node

import {
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteProject,
  ensureRun,
  mockVoiceTakeKey,
  requireTestDatabase,
  saveChapter,
  seed,
  setProjectStage,
  setProjectVoiceSpeed,
  setVisualsJob,
  storeTakeAudio,
  truncateRunMirror,
} from '@boom-busters/db'
import { defaultFormat, DEFAULT_SETTINGS, EMPTY_BIBLE, newId } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import {
  regenerateChangedParagraphs,
  respeedNarrationAction,
  retakeVoiceTake,
  rereadParagraph,
} from './voice-actions'

/** Re-speed narration: its refusals in order, and the refusals it adds to the retake buttons. */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const inngest = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({
  inngest: { send: (...args: unknown[]) => inngest.send(...args) },
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const BEING_RESPED = 'The narration is being re-sped. Wait for it to finish, then retake.'

async function project(input: {
  projectSpeed: number | null
  formatSpeed: number
  takes?: boolean
  /** The speed the take is stored at; the project's speed when left out. */
  takeSpeed?: number
}) {
  const channel = await createChannel(db, {
    name: 'Respeed actions',
    handle: null,
    slug: `respeed-act-${Math.random().toString(36).slice(2, 8)}`,
    settings: DEFAULT_SETTINGS,
    bible: { ...EMPTY_BIBLE, formats: [{ ...defaultFormat(), voiceSpeed: input.formatSpeed }] },
  })
  const kase = await createCase(db, { channelId: channel.id, title: 'R', category: 'con' })
  const created = await createProjectFromCase(db, { caseId: kase.id, title: 'Respeed' })
  if (input.projectSpeed !== null) {
    await setProjectVoiceSpeed(db, created.id, input.projectSpeed, { resped: false })
  }
  const script = await createScriptVersion(db, created.id)
  const chapter = await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'One',
    contentMd: 'The first paragraph is here.',
    estRuntimeSec: 10,
  })
  let takeId = ''
  if (input.takes !== false) {
    const claimed = await claimTake(db, {
      projectId: created.id,
      chapterId: chapter.id,
      paragraphIndex: 0,
      idempotencyKey: 'key-0',
      provider: 'elevenlabs',
      voiceId: 'voice-respeed',
      builtFromScriptVersion: script.version,
    })
    const key = mockVoiceTakeKey(claimed.take.id)
    await storeTakeAudio(db, claimed.take.id, {
      r2Key: key,
      durationMs: 3000,
      costUsd: 0,
      waveform: [0.5],
      speed: input.takeSpeed ?? input.projectSpeed ?? 1,
      source: { r2Key: key, durationMs: 3000, timings: null },
    })
    takeId = claimed.take.id
  }
  return { projectId: created.id, takeId }
}

async function liveRun(projectId: string, functionName: string) {
  await ensureRun(db, {
    inngestRunId: `run-${functionName}-${projectId}`,
    functionName,
    projectId,
    stage: 'voice',
  })
}

describeDb('respeedNarrationAction', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
  })

  async function refusal(projectId: string) {
    const result = await respeedNarrationAction(projectId)
    expect(inngest.send).not.toHaveBeenCalled()
    return result
  }

  it('queues the re-speed when the narration is at another speed', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      expect(await respeedNarrationAction(projectId)).toEqual({ ok: true })
      expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
        name: 'voice/respeed.requested',
        data: { projectId },
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses while a stage is running', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'running' })
      expect(await refusal(projectId)).toEqual({
        ok: false,
        error: 'A stage is running. Wait for it to finish, then re-speed the narration.',
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses while a re-speed is already running', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      await liveRun(projectId, 'voice-respeeder')
      expect(await refusal(projectId)).toEqual({
        ok: false,
        error: 'The narration is already being re-sped.',
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses while a retake is being made', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      await liveRun(projectId, 'voice-retaker')
      expect(await refusal(projectId)).toEqual({
        ok: false,
        error: 'A retake is still being made. Wait for it to finish, then re-speed.',
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses while a re-plan is writing the shot list', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      await setVisualsJob(db, projectId, {
        op: 'shots',
        jobId: newId(),
        startedAt: new Date().toISOString(),
      })
      await liveRun(projectId, 'visuals-replanner')
      expect(await refusal(projectId)).toEqual({
        ok: false,
        error:
          'The re-plan is still running. Fetch visuals when it has landed and its graphics are designed.',
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses when there is no narration yet', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15, takes: false })
    try {
      expect(await refusal(projectId)).toEqual({
        ok: false,
        error: 'There is no narration to re-speed yet.',
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses when the narration is already at the format speed', async () => {
    const { projectId } = await project({ projectSpeed: 1.15, formatSpeed: 1.15 })
    try {
      expect(await refusal(projectId)).toEqual({
        ok: false,
        error: 'The narration is already at 1.15x.',
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('queues the re-speed for a take off the narration speed, though the speeds agree', async () => {
    const { projectId } = await project({ projectSpeed: 1.15, formatSpeed: 1.15, takeSpeed: 1 })
    try {
      expect(await respeedNarrationAction(projectId)).toEqual({ ok: true })
      expect(inngest.send.mock.calls[0]?.[0]).toMatchObject({
        name: 'voice/respeed.requested',
        data: { projectId },
      })
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('says Inngest is unreachable when the send fails', async () => {
    const { projectId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      inngest.send.mockRejectedValue(new Error('down'))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const result = await respeedNarrationAction(projectId)
      expect(result.ok).toBe(false)
      expect(!result.ok && result.error).toContain('Inngest is unreachable')
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('makes the retake buttons refuse while it runs', async () => {
    const { projectId, takeId } = await project({ projectSpeed: 1, formatSpeed: 1.15 })
    try {
      await liveRun(projectId, 'voice-respeeder')
      expect(await retakeVoiceTake(takeId)).toEqual({ ok: false, error: BEING_RESPED })
      expect(await rereadParagraph(takeId, 'Other words entirely.')).toEqual({
        ok: false,
        error: BEING_RESPED,
      })
      expect(await regenerateChangedParagraphs(projectId)).toEqual({
        ok: false,
        error: BEING_RESPED,
      })
      expect(inngest.send).not.toHaveBeenCalled()
    } finally {
      await deleteProject(db, projectId)
    }
  })
})
