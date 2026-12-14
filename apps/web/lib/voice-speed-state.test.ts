// @vitest-environment node

import {
  deleteProject,
  ensureRun,
  requireTestDatabase,
  seed,
  truncateRunMirror,
} from '@boom-busters/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { narratedProject } from '@/test/narrated-project'
import { narrationSpeedRefusal } from './voice-speed-state'
import { voiceReviewModel } from './voice-review'

/**
 * What every reader of narration timings asks before it reads them: is a
 * re-speed rewriting the takes, and are the current takes all at one speed.
 */

const describeDb = requireTestDatabase() ? describe : describe.skip

const RUNNING = 'The narration is being re-sped. Wait for it to finish.'
const MIXED =
  'Some narration takes are at a different speed from the rest. ' +
  'Press Re-speed narration to bring them all to 1.15x.'

describeDb('narrationSpeedRefusal', () => {
  beforeEach(async () => {
    await seed(db)
    await truncateRunMirror(db)
  })

  it('has no refusal when every take is at the narration speed', async () => {
    const { projectId } = await narratedProject(db, {
      formatSpeed: 1.15,
      projectSpeed: 1.15,
      takeSpeeds: [1.15, 1.15],
    })
    try {
      expect(await narrationSpeedRefusal(db, projectId)).toBeUndefined()
      expect((await voiceReviewModel(db, projectId)).speed.mixed).toBe(false)
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('does not call a format that moved on mixed: the takes still agree with each other', async () => {
    const { projectId } = await narratedProject(db, {
      formatSpeed: 1.15,
      projectSpeed: 1,
      takeSpeeds: [1, 1],
    })
    try {
      expect(await narrationSpeedRefusal(db, projectId)).toBeUndefined()
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses while a re-speed runs', async () => {
    const { projectId } = await narratedProject(db, {
      formatSpeed: 1.15,
      projectSpeed: 1,
      takeSpeeds: [1, 1],
    })
    try {
      await ensureRun(db, {
        inngestRunId: `respeed-${projectId}`,
        functionName: 'voice-respeeder',
        projectId,
        stage: 'voice',
      })
      expect(await narrationSpeedRefusal(db, projectId)).toBe(RUNNING)
      expect((await voiceReviewModel(db, projectId)).blockedReason).toBe(RUNNING)
    } finally {
      await deleteProject(db, projectId)
    }
  })

  it('refuses when one take is at 1.00 and the rest at 1.15', async () => {
    const { projectId } = await narratedProject(db, {
      formatSpeed: 1.15,
      projectSpeed: 1.15,
      takeSpeeds: [1, 1.15, 1.15],
    })
    try {
      expect(await narrationSpeedRefusal(db, projectId)).toBe(MIXED)
      const model = await voiceReviewModel(db, projectId)
      expect(model.speed).toMatchObject({ narration: 1.15, format: 1.15, mixed: true })
      expect(model.blockedReason).toBe(MIXED)
    } finally {
      await deleteProject(db, projectId)
    }
  })
})
