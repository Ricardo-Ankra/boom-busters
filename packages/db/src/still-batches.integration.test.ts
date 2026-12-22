import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@boom-busters/schemas'
import { ensureFirstChannel } from './channels'
import { createDb } from './client'
import { fixtureCase, fixtureProject } from './fixtures'
import { cases, projects, stillBatches } from './schema'
import {
  adoptStillBatch,
  createStillBatch,
  getStillBatch,
  listProjectOpenStillBatches,
  listUncollectedStillBatches,
  markStillBatchCollected,
  markStillBatchSent,
  setStillBatchState,
  setStillBatchStateFrom,
} from './still-batches'
import type { StillBatchItem } from './still-batches'
import { requireTestDatabase } from './test-database'

/**
 * still_batches against a real database. The suite makes its own case and
 * project (never the shared fixture, which other suites and e2e read) and
 * deletes them afterwards.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('still batch bookkeeping', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  const caseId = newId()
  const projectId = newId()
  const otherProjectId = newId()

  const items: StillBatchItem[] = [
    {
      slotId: 'slot-1',
      key: 'k1',
      briefHash: 'h1',
      route: { provider: 'google', model: 'gemini-3-pro-image-preview' },
    },
  ]

  const make = (project = projectId) =>
    createStillBatch(db, {
      projectId: project,
      runId: 'run-1',
      model: 'gemini-3-pro-image-preview',
      items,
      ledgerId: null,
      reservedUsd: '1.25',
    })

  beforeEach(async () => {
    await ensureFirstChannel(db)
    await db.insert(cases).values({ ...fixtureCase, id: caseId })
    await db.insert(projects).values([
      { ...fixtureProject, id: projectId, caseId },
      { ...fixtureProject, id: otherProjectId, caseId },
    ])
  })

  afterEach(async () => {
    await db.delete(projects).where(eq(projects.caseId, caseId))
    await db.delete(cases).where(eq(cases.id, caseId))
  })

  afterAll(async () => {
    await sql.end()
  })

  it('creates a sending row, then marks it sent with the batch name', async () => {
    const row = await make()
    expect(row.state).toBe('sending')
    expect(row.batchName).toBeNull()
    expect(row.items).toEqual(items)
    expect(row.reservedUsd).toBe('1.2500')

    await markStillBatchSent(db, row.id, 'batches/abc')
    const sent = await getStillBatch(db, row.id)
    expect(sent?.state).toBe('sent')
    expect(sent?.batchName).toBe('batches/abc')
    expect(sent?.sentAt).toBeInstanceOf(Date)
  })

  it('does not move a settled row back to sent on a late markStillBatchSent', async () => {
    const row = await make()
    await markStillBatchSent(db, row.id, 'batches/abc')
    await setStillBatchState(db, row.id, 'done')
    await markStillBatchSent(db, row.id, 'batches/late')
    const after = await getStillBatch(db, row.id)
    expect(after?.state).toBe('done')
    expect(after?.batchName).toBe('batches/abc')
  })

  it.each(['done', 'expired', 'failed', 'cancelled', 'finish-now'] as const)(
    'stamps settledAt for %s',
    async (state) => {
      const row = await make()
      const at = new Date('2026-12-21T11:00:00Z')
      await setStillBatchState(db, row.id, state, at)
      const settled = await getStillBatch(db, row.id)
      expect(settled?.state).toBe(state)
      expect(settled?.settledAt?.toISOString()).toBe(at.toISOString())
    },
  )

  it('stamps settledAt when a batch settles, but not for sent', async () => {
    const row = await make()
    await setStillBatchState(db, row.id, 'sent')
    expect((await getStillBatch(db, row.id))?.settledAt).toBeNull()

    const at = new Date('2026-12-21T10:00:00Z')
    await setStillBatchState(db, row.id, 'done', at)
    const done = await getStillBatch(db, row.id)
    expect(done?.state).toBe('done')
    expect(done?.settledAt?.toISOString()).toBe(at.toISOString())
  })

  it('moves a row only from the state the caller read', async () => {
    const row = await make()
    await markStillBatchSent(db, row.id, 'batches/x')
    expect(await setStillBatchStateFrom(db, row.id, 'sent', 'done')).toBe(true)
    expect((await getStillBatch(db, row.id))?.settledAt).not.toBeNull()
    // Stale read: it is done now, so a move from sent misses and changes nothing.
    expect(await setStillBatchStateFrom(db, row.id, 'sent', 'cancelled')).toBe(false)
    expect((await getStillBatch(db, row.id))?.state).toBe('done')
    await markStillBatchCollected(db, row.id)
    expect(await setStillBatchStateFrom(db, row.id, 'done', 'abandoned')).toBe(false)
    expect((await getStillBatch(db, row.id))?.state).toBe('collected')
  })

  it('collects once: true the first time, false the second', async () => {
    const row = await make()
    await setStillBatchState(db, row.id, 'done')
    expect(await markStillBatchCollected(db, row.id)).toBe(true)
    expect(await markStillBatchCollected(db, row.id)).toBe(false)
    const collected = await getStillBatch(db, row.id)
    expect(collected?.state).toBe('collected')
    expect(collected?.collectedAt).toBeInstanceOf(Date)
  })

  it('does not overwrite a collected row with a later state', async () => {
    const row = await make()
    await markStillBatchCollected(db, row.id)
    await setStillBatchState(db, row.id, 'failed')
    expect((await getStillBatch(db, row.id))?.state).toBe('collected')
  })

  it('lists uncollected batches, leaving out collected and abandoned', async () => {
    const open = await make()
    const collected = await make()
    const abandoned = await make()
    const other = await make(otherProjectId)
    await markStillBatchCollected(db, collected.id)
    await setStillBatchState(db, abandoned.id, 'abandoned')

    const all = (await listUncollectedStillBatches(db)).map((r) => r.id)
    expect(all).toContain(open.id)
    expect(all).toContain(other.id)
    expect(all).not.toContain(collected.id)
    expect(all).not.toContain(abandoned.id)

    const mine = await listProjectOpenStillBatches(db, projectId)
    expect(mine.map((r) => r.id)).toEqual([open.id])
  })

  it('adopts a batch into a new run', async () => {
    const row = await make()
    await adoptStillBatch(db, row.id, 'run-2')
    expect((await getStillBatch(db, row.id))?.runId).toBe('run-2')
  })

  it('deletes the rows of a deleted project', async () => {
    const row = await make()
    await db.delete(projects).where(eq(projects.id, projectId))
    expect(await getStillBatch(db, row.id)).toBeUndefined()
    expect(await db.select().from(stillBatches).where(eq(stillBatches.id, row.id))).toHaveLength(0)
  })
})
