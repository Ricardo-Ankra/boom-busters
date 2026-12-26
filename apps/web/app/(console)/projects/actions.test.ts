// @vitest-environment node

import {
  FIXTURE_CASE_ID,
  FIXTURE_PROJECT_ID,
  archiveChannel,
  createCase,
  createChannel,
  createProjectFromCase,
  getProject,
  createScriptVersion,
  deleteProject,
  ensureRun,
  getRender,
  ensurePublishRecord,
  getPublishRecord,
  insertRender,
  listShotSlots,
  saveUploadDetails,
  setSlotResolution,
  mergePublishMetadata,
  publishRecords,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  saveDossier,
  scripts,
  seed,
  setProjectStage,
  setProjectVoiceSpeed,
  setReviewStarted,
  setRunStatus,
  setScriptStatus,
  setSlotJob,
  truncateRunMirror,
  updateRender,
  updateRenderParts,
} from '@boom-busters/db'
import { listLedger, reserve } from '@boom-busters/cost'
import {
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SETTINGS,
  FIRST_CHANNEL_BIBLE,
  newId,
} from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BrokerModule from '@/lib/broker'
import { db } from '@/lib/db'
import { narratedProject } from '@/test/narrated-project'
import {
  approveGate,
  renameProjectAction,
  requestChanges,
  restartStage,
  stopProject,
} from './actions'

/**
 * The dossier's change request and approval against the test database, with
 * the seams a server action cannot bring to a unit test replaced: session,
 * cache revalidation and Inngest. Changes can be asked for at any time a
 * dossier exists and no run is writing from it (design decision 7).
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const broker = vi.hoisted(() => ({ cancelRender: vi.fn() }))
vi.mock('@/lib/broker', async (importOriginal) => ({
  ...(await importOriginal<typeof BrokerModule>()),
  brokerConfigured: () => true,
  cancelRender: (...args: unknown[]) => broker.cancelRender(...args),
}))
const inngest = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({
  inngest: { send: (...args: unknown[]) => inngest.send(...args) },
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const NOTE = 'More on the auditors, please.'

describeDb('requestChanges on the dossier', () => {
  let projectId = ''

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    // A project of its own with a dossier of no claims, so nothing blocks
    // Approve and the fixture dossier other suites read is never rewritten.
    projectId = (
      await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Changes test (unit)' })
    ).id
    await saveDossier(db, { projectId, contentMd: '# A dossier', claims: [] })
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'dossier', stageStatus: 'queued' })
  })

  it('sends the note at the open dossier gate', async () => {
    await setProjectStage(db, projectId, { stage: 'dossier', stageStatus: 'awaiting_review' })

    expect(await requestChanges(projectId, 'dossier', NOTE)).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'gate/dossier.changes_requested',
        data: { projectId, note: NOTE },
      }),
    )
  })

  it('sends the note after approval, with the project at the script gate', async () => {
    await setProjectStage(db, projectId, { stage: 'script', stageStatus: 'awaiting_review' })

    expect(await requestChanges(projectId, 'dossier', NOTE)).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'gate/dossier.changes_requested',
        data: { projectId, note: NOTE },
      }),
    )
  })

  it('refuses while the dossier is being researched', async () => {
    await setProjectStage(db, projectId, { stage: 'dossier', stageStatus: 'running' })

    const result = await requestChanges(projectId, 'dossier', NOTE)

    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/being researched/)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses a second request, and the parked script gate, while a revision after approval runs', async () => {
    // What the reviser's load-case leaves after approval: the project back on
    // the dossier, running, with the script runner still parked at its gate.
    await setProjectStage(db, projectId, { stage: 'dossier', stageStatus: 'running' })
    const scriptRun = await ensureRun(db, {
      inngestRunId: `script-${projectId}`,
      functionName: 'script-runner',
      projectId,
      stage: 'script',
    })
    await setRunStatus(db, scriptRun, 'awaiting_gate')

    const again = await requestChanges(projectId, 'dossier', 'And the escrow accounts.')
    expect(again.ok).toBe(false)
    expect(again.error).toMatch(/being researched/)
    expect(await approveGate(projectId, 'script')).toEqual({
      ok: false,
      error: 'No run is waiting at this gate.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses while the script is being written from the dossier', async () => {
    await setProjectStage(db, projectId, { stage: 'script', stageStatus: 'running' })

    const result = await requestChanges(projectId, 'dossier', NOTE)

    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/script stage is running/)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses a project with no dossier', async () => {
    const bare = await createProjectFromCase(db, {
      caseId: FIXTURE_CASE_ID,
      title: 'No dossier yet (unit)',
    })
    try {
      await setProjectStage(db, bare.id, { stage: 'script', stageStatus: 'failed' })

      const result = await requestChanges(bare.id, 'dossier', NOTE)

      expect(result).toEqual({ ok: false, error: 'There is no dossier yet to change.' })
      expect(inngest.send).not.toHaveBeenCalled()
    } finally {
      await deleteProject(db, bare.id)
    }
  })

  it('still asks for a note before anything else', async () => {
    expect(await requestChanges(projectId, 'dossier', '   ')).toEqual({
      ok: false,
      error: 'Say what needs to change.',
    })
  })

  it('approves the re-opened gate held by the revision, which starts a fresh script', async () => {
    // What the reviser leaves after a revision asked for at the script gate:
    // the project back at the dossier review, and its own run waiting on it.
    await setProjectStage(db, projectId, { stage: 'dossier', stageStatus: 'awaiting_review' })
    const runId = await ensureRun(db, {
      inngestRunId: `reviser-${projectId}`,
      functionName: 'dossier-reviser',
      projectId,
    })
    await setRunStatus(db, runId, 'awaiting_gate')

    expect(await approveGate(projectId, 'dossier')).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'gate/dossier.approved',
        data: { projectId, approvedBy: 'owner@example.com' },
      }),
    )
  })
})

describeDb('approving the script gate while a recheck runs (spec 3.4)', () => {
  let projectId = ''
  let scriptId = ''

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    projectId = (
      await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Recheck gate (unit)' })
    ).id
    const script = await createScriptVersion(db, projectId)
    scriptId = script.id
    await saveChapter(db, {
      scriptId,
      index: 0,
      title: 'The audit',
      contentMd: 'One.',
      estRuntimeSec: 30,
    })
    await setScriptStatus(db, scriptId, 'self_checked')
    await setProjectStage(db, projectId, { stage: 'script', stageStatus: 'awaiting_review' })
    const runId = await ensureRun(db, {
      inngestRunId: `script-${projectId}`,
      functionName: 'script-runner',
      projectId,
      stage: 'script',
    })
    await setRunStatus(db, runId, 'awaiting_gate')
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'dossier', stageStatus: 'queued' })
  })

  it('refuses, so an approval cannot land on text the recheck is about to rewrite', async () => {
    await setReviewStarted(db, scriptId)
    expect(await approveGate(projectId, 'script')).toEqual({
      ok: false,
      error: 'A recheck is running',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('approves once the mark is older than 20 minutes (a lost run never blocks for good)', async () => {
    await db
      .update(scripts)
      .set({ reviewStartedAt: new Date(Date.now() - 21 * 60_000) })
      .where(eq(scripts.id, scriptId))
    expect(await approveGate(projectId, 'script')).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledTimes(1)
  })

  it('approves with no recheck running', async () => {
    expect(await approveGate(projectId, 'script')).toEqual({ ok: true })
  })
})

describeDb('approving the visuals gate while a stretch re-plan runs', () => {
  let projectId = ''

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    projectId = (
      await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Stretch gate (unit)' })
    ).id
    const script = await createScriptVersion(db, projectId)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One.',
      estRuntimeSec: 30,
    })
    await replaceShotList(db, projectId, [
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
    await setProjectStage(db, projectId, { stage: 'visuals', stageStatus: 'awaiting_review' })
    const runId = await ensureRun(db, {
      inngestRunId: `visuals-${projectId}`,
      functionName: 'visuals-runner',
      projectId,
      stage: 'visuals',
    })
    await setRunStatus(db, runId, 'awaiting_gate')
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'dossier', stageStatus: 'queued' })
  })

  it('refuses, so the write cannot land on an approved list', async () => {
    const [slot] = await listShotSlots(db, projectId)
    await setSlotJob(db, slot!.id, {
      kind: 'stretch',
      jobId: newId(),
      startedAt: new Date().toISOString(),
    })
    expect(await approveGate(projectId, 'visuals')).toEqual({
      ok: false,
      error: 'Wait for the stretch re-plan to finish.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses while an upload does not say whose footage it is (decision 582)', async () => {
    const [slot] = await listShotSlots(db, projectId)
    await setSlotResolution(db, slot!.id, {
      candidates: [
        {
          id: 'upload-1',
          provider: 'upload',
          kind: 'image',
          sourceUrl: 'upload://1',
          licence: 'Uploaded by owner',
          chosen: true,
        },
      ],
      status: 'resolved',
      answered: { brief: slot!.brief, route: slot!.route },
    })
    const refused = await approveGate(projectId, 'visuals')
    expect(refused).toEqual({
      ok: false,
      error:
        '1 upload does not say whose footage it is. Fill in "Whose footage is this?" on each card first.',
    })
    await saveUploadDetails(db, slot!.id, 'upload-1', { rights: { basis: 'own' }, sound: null })
    expect(await approveGate(projectId, 'visuals')).toEqual({ ok: true })
  })

  it('refuses after a re-speed until the shot list is re-planned', async () => {
    await setProjectVoiceSpeed(db, projectId, 1.1, { resped: true })
    expect(await approveGate(projectId, 'visuals')).toEqual({
      ok: false,
      error:
        'The narration was re-sped after this shot list was planned. Re-plan the shot list first.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })
})

describeDb('the voice and visuals gates and the narration speed', () => {
  const RUNNING = 'The narration is being re-sped. Wait for it to finish.'
  const MIXED =
    'Some narration takes are at a different speed from the rest. ' +
    'Press Re-speed narration to bring them all to 1.15x.'
  let projectId = ''

  async function at(stage: 'voice' | 'visuals', takeSpeeds: number[], respeeding: boolean) {
    projectId = (await narratedProject(db, { formatSpeed: 1.15, projectSpeed: 1.15, takeSpeeds }))
      .projectId
    await setProjectStage(db, projectId, { stage, stageStatus: 'awaiting_review' })
    const runId = await ensureRun(db, {
      inngestRunId: `${stage}-${projectId}`,
      functionName: `${stage}-runner`,
      projectId,
      stage,
    })
    await setRunStatus(db, runId, 'awaiting_gate')
    if (respeeding) {
      await ensureRun(db, {
        inngestRunId: `respeed-${projectId}`,
        functionName: 'voice-respeeder',
        projectId,
        stage: 'voice',
      })
    }
  }

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'dossier', stageStatus: 'queued' })
  })

  it('refuses the voice gate while a re-speed runs', async () => {
    await at('voice', [1.15, 1.15], true)
    expect(await approveGate(projectId, 'voice')).toEqual({ ok: false, error: RUNNING })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses the visuals gate while a re-speed runs', async () => {
    await at('visuals', [1.15, 1.15], true)
    expect(await approveGate(projectId, 'visuals')).toEqual({ ok: false, error: RUNNING })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses the voice gate with one take at 1.00 and the rest at 1.15', async () => {
    await at('voice', [1, 1.15, 1.15], false)
    expect(await approveGate(projectId, 'voice')).toEqual({ ok: false, error: MIXED })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('refuses the visuals gate with one take at 1.00 and the rest at 1.15', async () => {
    await at('visuals', [1, 1.15, 1.15], false)
    expect(await approveGate(projectId, 'visuals')).toEqual({ ok: false, error: MIXED })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('approves the voice gate when every take is at the narration speed', async () => {
    await at('voice', [1.15, 1.15], false)
    expect(await approveGate(projectId, 'voice')).toEqual({ ok: true })
  })

  it('refuses a re-run of the voice stage while a re-speed runs', async () => {
    await at('voice', [1.15, 1.15], true)
    expect(await restartStage(projectId, 'voice')).toEqual({ ok: false, error: RUNNING })
    expect(inngest.send).not.toHaveBeenCalled()
  })
})

describeDb('Generate voice on an approved script (decision 558)', () => {
  let projectId = ''

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    await seed(db)
    await truncateRunMirror(db)
    projectId = (await narratedProject(db, { formatSpeed: 1, projectSpeed: null, takeSpeeds: [1] }))
      .projectId
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
  })

  it('moves an approved script on to voice and sends the generate event', async () => {
    await setProjectStage(db, projectId, { stage: 'script', stageStatus: 'approved' })

    expect(await restartStage(projectId, 'voice')).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'voice/generate.requested',
        data: { projectId, requestedBy: 'owner@example.com' },
      }),
    )
    expect(await getProject(db, projectId)).toMatchObject({ stage: 'voice', stageStatus: 'queued' })
  })

  it('still refuses voice on a script that is not approved', async () => {
    await setProjectStage(db, projectId, { stage: 'script', stageStatus: 'awaiting_review' })

    expect(await restartStage(projectId, 'voice')).toEqual({
      ok: false,
      error: 'This project has not reached the voice stage yet.',
    })
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('re-runs voice from the voice stage with the same event', async () => {
    await setProjectStage(db, projectId, { stage: 'voice', stageStatus: 'failed' })

    expect(await restartStage(projectId, 'voice')).toEqual({ ok: true })
    expect(inngest.send).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'voice/generate.requested' }),
    )
  })
})

describeDb('stopping a master rendered in parts', () => {
  let projectId = ''

  beforeEach(async () => {
    inngest.send.mockReset()
    inngest.send.mockResolvedValue(undefined)
    broker.cancelRender.mockReset()
    broker.cancelRender.mockResolvedValue({})
    await seed(db)
    await truncateRunMirror(db)
    projectId = (
      await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Stop parts test (unit)' })
    ).id
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
    await setProjectStage(db, FIXTURE_PROJECT_ID, { stage: 'dossier', stageStatus: 'queued' })
  })

  it('cancels every rendering part, not the master row', async () => {
    const row = await insertRender(db, {
      projectId,
      timelineVersion: 1,
      kind: 'master',
      costUsd: '0.60',
    })
    const parts = Array.from({ length: 12 }, (_, index) => ({
      index,
      renderId: newId(),
      frameRange: [index * 100, index * 100 + 99] as [number, number],
      startMs: index * 1000,
      durationMs: 1000,
      status: index < 2 ? ('rendering' as const) : ('queued' as const),
      attempt: 1,
      priorRenderIds: [],
    }))
    await updateRender(db, row.id, { status: 'rendering', startedAt: new Date() })
    await updateRenderParts(db, row.id, parts)

    expect((await stopProject(projectId)).ok).toBe(true)

    const called = broker.cancelRender.mock.calls.map((call) => call[0]).sort()
    expect(called).toEqual([parts[0]!.renderId, parts[1]!.renderId].sort())
    expect(called).not.toContain(row.id)
    expect((await getRender(db, row.id))?.status).toBe('cancelled')
  })

  it('stopping a project gives back a thumbnail claim', async () => {
    const record = await ensurePublishRecord(db, 'master', projectId)
    await mergePublishMetadata(db, record.id, { thumbnailSetRequestedAt: new Date().toISOString() })

    try {
      expect((await stopProject(projectId)).ok).toBe(true)

      const stored = await getPublishRecord(db, 'master', projectId)
      expect(stored?.metadata['thumbnailSetRequestedAt']).toBeUndefined()
    } finally {
      // Deleting the project does not take its publish record with it.
      await db.delete(publishRecords).where(eq(publishRecords.id, record.id))
    }
  })

  it('settles the reservation at the parts that ran, not the full estimate', async () => {
    const row = await insertRender(db, {
      projectId,
      timelineVersion: 1,
      kind: 'master',
      costUsd: '1.20',
    })
    const ledgerId = await reserve(
      db,
      {
        provider: 'remotion',
        operation: 'render-master',
        projectId,
        estimateUsd: 1.2,
        meta: { renderId: row.id },
      },
      { ...DEFAULT_WORKSPACE_SETTINGS.budgets, monthlyCeilingUsd: 1000 },
    )
    const parts = Array.from({ length: 12 }, (_, index) => ({
      index,
      renderId: newId(),
      frameRange: [index * 100, index * 100 + 99] as [number, number],
      startMs: index * 1000,
      durationMs: 1000,
      status:
        index === 0
          ? ('completed' as const)
          : index === 1
            ? ('rendering' as const)
            : ('queued' as const),
      attempt: 1,
      priorRenderIds: [],
      ...(index === 0 ? { costUsd: 0.1 } : {}),
    }))
    await updateRender(db, row.id, { status: 'rendering', startedAt: new Date() })
    await updateRenderParts(db, row.id, parts)

    await stopProject(projectId)

    const entry = (await listLedger(db, { projectId })).find((one) => one.id === ledgerId)
    expect(entry?.settled).toBe(true)
    // One completed part at its cost, one rendering part at its 1/12 share.
    expect(entry?.actualUsd).toBeCloseTo(0.2, 4)
  })
})

describeDb('renameProjectAction', () => {
  let projectId = ''

  beforeEach(async () => {
    await seed(db)
    projectId = (await createProjectFromCase(db, { caseId: FIXTURE_CASE_ID, title: 'Old title' }))
      .id
  })

  afterEach(async () => {
    await deleteProject(db, projectId)
  })

  it('renames, trimmed', async () => {
    expect(await renameProjectAction(projectId, '  The Four Billion Euros  ')).toEqual({ ok: true })
    expect((await getProject(db, projectId))?.title).toBe('The Four Billion Euros')
  })

  it('refuses a blank or short title and a long one', async () => {
    expect(await renameProjectAction(projectId, '  ')).toEqual({
      ok: false,
      error: 'Give the project a title of at least 3 characters.',
    })
    expect(await renameProjectAction(projectId, 'x'.repeat(201))).toEqual({
      ok: false,
      error: 'Keep the title under 200 characters.',
    })
    expect((await getProject(db, projectId))?.title).toBe('Old title')
  })

  it('refuses an unknown project', async () => {
    expect(await renameProjectAction(newId(), 'A fine title')).toEqual({
      ok: false,
      error: 'Unknown project',
    })
  })

  it('refuses on an archived channel', async () => {
    const channel = await createChannel(db, {
      name: 'Rename archived channel',
      handle: null,
      slug: `rename-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: FIRST_CHANNEL_BIBLE,
    })
    const kase = await createCase(db, { channelId: channel.id, title: 'R', category: 'collapse' })
    const archivedProject = (
      await createProjectFromCase(db, { caseId: kase.id, title: 'Archived one' })
    ).id
    await archiveChannel(db, channel.id)

    expect(await renameProjectAction(archivedProject, 'A fine title')).toEqual({
      ok: false,
      error: 'This channel is archived',
    })
    expect((await getProject(db, archivedProject))?.title).toBe('Archived one')
  })
})
