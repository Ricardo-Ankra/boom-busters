import { DEFAULT_SETTINGS, EMPTY_BIBLE } from '@boom-busters/schemas'
import type { DemandCheck } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createCase } from './cases'
import { createChannel } from './channels'
import { createDb } from './client'
import { addDemandCheck, listDemandChecks } from './demand-checks'
import { createProjectFromCase, deleteProject } from './projects'
import { cases, channelBibles, channels } from './schema'
import { requireTestDatabase } from './test-database'

/** Re-checks kept on a project, against a real database. */
const url = requireTestDatabase()
const suite = url ? describe : describe.skip

const check = (n: number): DemandCheck => ({
  checkedAt: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
  keyword: {
    keyword: `keyword ${n}`,
    volume: n,
    competition: null,
    overall: null,
    estimatedMonthlySearch: null,
    growthPct: null,
    market: 'US',
    marketMonthlySearch: n * 10,
    topMarkets: null,
  },
  field: null,
  skipped: n % 2 === 0 ? ['field'] : [],
})

suite('demand checks', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 12 })

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  async function withProject(run: (projectId: string) => Promise<void>) {
    const slug = `demand-checks-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const channel = await createChannel(db, {
      name: slug,
      handle: null,
      slug,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    const kase = await createCase(db, { channelId: channel.id, title: 'T', category: 'collapse' })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'T' })
    try {
      await run(project.id)
    } finally {
      await deleteProject(db, project.id)
      await db.delete(cases).where(eq(cases.id, kase.id))
      await db.update(channels).set({ currentBibleId: null }).where(eq(channels.id, channel.id))
      await db.delete(channelBibles).where(eq(channelBibles.channelId, channel.id))
      await db.delete(channels).where(eq(channels.id, channel.id))
    }
  }

  it('reads an empty list for a fresh or unknown project', async () => {
    await withProject(async (id) => {
      expect(await listDemandChecks(db, id)).toEqual([])
    })
    expect(await listDemandChecks(db, '00000000-0000-0000-0000-000000000000')).toEqual([])
  })

  it('returns three adds newest first, with nested values intact', async () => {
    await withProject(async (id) => {
      for (const n of [1, 2, 3]) await addDemandCheck(db, id, check(n))
      expect(await listDemandChecks(db, id)).toEqual([check(3), check(2), check(1)])
    })
  })

  it('keeps the newest ten of twelve adds', async () => {
    await withProject(async (id) => {
      for (let n = 1; n <= 12; n++) await addDemandCheck(db, id, check(n))
      const list = await listDemandChecks(db, id)
      expect(list).toHaveLength(10)
      expect(list[0]).toEqual(check(12))
      expect(list[9]).toEqual(check(3))
    })
  })

  it('leaves exactly ten after twelve concurrent adds', async () => {
    await withProject(async (id) => {
      await Promise.all(Array.from({ length: 12 }, (_, i) => addDemandCheck(db, id, check(i + 1))))
      expect(await listDemandChecks(db, id)).toHaveLength(10)
    })
  })

  it('reads a column that is not a list as empty, and a later add starts afresh', async () => {
    await withProject(async (id) => {
      await sql`update projects set demand_checks = '{"not":"a list"}'::jsonb where id = ${id}`
      expect(await listDemandChecks(db, id)).toEqual([])
      await addDemandCheck(db, id, check(1))
      expect(await listDemandChecks(db, id)).toEqual([check(1)])
    })
  })

  it('hides only an unreadable entry, and the next add reads back exactly the new check', async () => {
    await withProject(async (id) => {
      await sql`update projects set demand_checks = '[{"bad":1}]'::jsonb where id = ${id}`
      expect(await listDemandChecks(db, id)).toEqual([])
      await addDemandCheck(db, id, check(1))
      expect(await listDemandChecks(db, id)).toEqual([check(1)])
      await addDemandCheck(db, id, check(2))
      expect(await listDemandChecks(db, id)).toEqual([check(2), check(1)])
    })
  })
})
