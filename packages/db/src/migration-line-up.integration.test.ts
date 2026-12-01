import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from './client'
import { requireTestDatabase } from './test-database'

/**
 * The four line-up migrations (0060 to 0063) applied the way a deploy applies
 * them: in one run of Drizzle's own migrator, on legacy data. The production
 * build applies every pending migration in one go, and the 0062 suite applies
 * its statements one by one, so this is the test that proves the four work
 * together (a rename, two new tables, a backfill, then the drops).
 *
 * The suite builds `<test db>_mlineup`: migrations 0000 to 0059 through the
 * migrator pointed at a temporary copy of the first sixty journal entries,
 * the legacy rows as raw SQL into the tables as they exist at 0059, then the
 * migrator again against the real folder, which applies 0060 to 0063.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

const DRIZZLE_DIR = fileURLToPath(new URL('../drizzle/', import.meta.url))
const LAST_BEFORE = '0059_thumbnail_highlight'

type Journal = { entries: { idx: number; tag: string }[] }
type Row = Record<string, unknown>

function scratchUrl(main: string): { url: string; name: string } {
  const u = new URL(main)
  const name = `${u.pathname.replace(/^\//, '')}_mlineup`
  u.pathname = `/${name}`
  return { url: u.toString(), name }
}

suite('the line-up migrations together', () => {
  const scratch = scratchUrl(url ?? 'postgresql://localhost/none')
  let admin: ReturnType<typeof createDb> | undefined
  let work: ReturnType<typeof createDb> | undefined
  let upToFolder: string | undefined
  let applied = 0

  function q(text: string, params: unknown[] = []): Promise<Row[]> {
    if (!work) throw new Error('no scratch connection')
    return work.sql.unsafe(text, params as never[]) as unknown as Promise<Row[]>
  }

  async function record(
    tag: string,
    opts: {
      type?: 'master' | 'short'
      status?: string
      keys?: string[]
      metadata?: Record<string, unknown>
      testEnded?: boolean
    },
  ): Promise<string> {
    const rid = `rec-${tag}`
    await q(`INSERT INTO channels (id, slug, name, settings) VALUES ($1, $2, $3, '{}'::jsonb)`, [
      `ch-${tag}`,
      `ch-${tag}`,
      `Channel ${tag}`,
    ])
    await q(
      `INSERT INTO publish_records
         (id, channel_id, target_type, target_id, status, uploaded_thumb_keys, metadata, test_ended_at)
       VALUES ($1, $2, $3::publish_target, $4, $5::publish_status, $6::text[], $7::jsonb,
               CASE WHEN $8::boolean THEN now() ELSE NULL END)`,
      [
        rid,
        `ch-${tag}`,
        opts.type ?? 'master',
        `target-${tag}`,
        opts.status ?? 'draft',
        `{${(opts.keys ?? []).map((k) => `"${k}"`).join(',')}}`,
        JSON.stringify(opts.metadata ?? {}),
        opts.testEnded ?? false,
      ],
    )
    return rid
  }

  /** A legacy package, in the table as it is at 0059. */
  async function legacyPackage(
    rid: string,
    id: string,
    o: {
      position: number
      title: string
      key: string
      result?: string
      share?: number
      approved?: boolean
    },
  ): Promise<void> {
    await q(
      `INSERT INTO thumbnail_packages
         (id, publish_record_id, position, source, title, composed_key, approved_at, result, watch_time_share)
       VALUES ($1, $2, $3, 'generated', $4, $5,
               CASE WHEN $8::boolean THEN now() ELSE NULL END, $6, $7::real)`,
      [id, rid, o.position, o.title, o.key, o.result ?? null, o.share ?? null, o.approved ?? true],
    )
  }

  beforeAll(async () => {
    if (!url) return
    admin = createDb(url, { max: 1 })
    await admin.sql.unsafe(`DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
    await admin.sql.unsafe(`CREATE DATABASE "${scratch.name}"`)
    work = createDb(scratch.url, { max: 1 })

    // A folder holding only 0000 to 0059, so the migrator stops there.
    const journal = JSON.parse(
      readFileSync(`${DRIZZLE_DIR}meta/_journal.json`, 'utf8'),
    ) as Journal & {
      entries: Record<string, unknown>[]
    }
    const stop = journal.entries.findIndex((e) => e['tag'] === LAST_BEFORE)
    if (stop === -1) throw new Error(`${LAST_BEFORE} is not in the journal`)
    const kept = journal.entries.slice(0, stop + 1)
    upToFolder = mkdtempSync(join(tmpdir(), 'bb-mlineup-'))
    mkdirSync(join(upToFolder, 'meta'))
    writeFileSync(
      join(upToFolder, 'meta', '_journal.json'),
      JSON.stringify({ ...journal, entries: kept }),
    )
    for (const entry of kept) {
      const tag = String(entry['tag'])
      cpSync(`${DRIZZLE_DIR}${tag}.sql`, join(upToFolder, `${tag}.sql`))
    }
    await migrate(work.db, { migrationsFolder: upToFolder })
    const before = await q(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`)
    expect(before[0]?.['n']).toBe(kept.length)

    // 1. a live master: three approved packages with titles, a recorded winner
    //    and a test that ended.
    const live = await record('live', {
      status: 'live',
      testEnded: true,
      keys: ['k-live-1', 'k-live-2', 'k-live-3'],
      metadata: { title: 'Alpha' },
    })
    await legacyPackage(live, 'th-live-1', {
      position: 0,
      title: 'Alpha',
      key: 'k-live-1',
      result: 'lost',
      share: 0.3,
    })
    await legacyPackage(live, 'th-live-2', {
      position: 1,
      title: 'Beta',
      key: 'k-live-2',
      result: 'won',
      share: 0.5,
    })
    await legacyPackage(live, 'th-live-3', {
      position: 2,
      title: 'Gamma',
      key: 'k-live-3',
      result: 'lost',
      share: 0.2,
    })

    // 2. a draft master with options and scores, and no thumbnails.
    await record('draft', {
      keys: [],
      metadata: {
        title: 'Opt one',
        titleOptions: ['Opt one', 'Opt two', 'Opt three'],
        titleScores: { 'Opt one': 90, 'Opt two': 80 },
        titleSlotMisses: { 'Opt three': ['topic'] },
      },
    })

    // 3. a master from before the sets: two stored keys and no rows.
    await record('pre', {
      status: 'uploaded',
      keys: ['k-pre-1', 'k-pre-2'],
      metadata: { title: 'Pre title' },
    })

    // 4. a Short with options and a title.
    await record('short', {
      type: 'short',
      keys: ['k-short'],
      metadata: {
        title: 'Short title',
        titleOptions: ['S one', 'S two'],
        titleScores: { 'S one': 50 },
      },
    })

    // 5. a live master whose thumbnail on the video was never approved.
    const onvid = await record('onvideo', {
      status: 'live',
      keys: ['k-ov-1'],
      metadata: { title: 'On video' },
    })
    await legacyPackage(onvid, 'th-ov-1', {
      position: 1,
      title: 'Ov one',
      key: 'k-ov-1',
      approved: false,
    })
    await legacyPackage(onvid, 'th-ov-2', { position: 0, title: 'Ov two', key: 'k-ov-2' })

    // The deploy: one migrator run over the real folder applies 0060 to 0063.
    await migrate(work.db, { migrationsFolder: DRIZZLE_DIR })
    applied = (await q(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`))[0]?.[
      'n'
    ] as number
  }, 600_000)

  afterAll(async () => {
    await work?.sql.end({ timeout: 5 })
    if (admin) {
      await admin.sql.unsafe(`DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      await admin.sql.end({ timeout: 5 })
    }
    if (upToFolder) rmSync(upToFolder, { recursive: true, force: true })
  }, 60_000)

  it('the four line-up migrations apply together on legacy data', async () => {
    const journal = JSON.parse(readFileSync(`${DRIZZLE_DIR}meta/_journal.json`, 'utf8')) as Journal
    // The migrator finished: every journal entry is recorded as applied.
    expect(applied).toBe(journal.entries.length)
    expect(
      journal.entries.map((e) => e.tag.slice(0, 4)).filter((n) => n >= '0060' && n <= '0063'),
    ).toEqual(['0060', '0061', '0062', '0063'])

    // The three tables hold what the legacy rows become.
    const tables = await q(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN
         ('thumbnails', 'title_candidates', 'publish_variants', 'thumbnail_packages')
       ORDER BY table_name`,
    )
    expect(tables.map((t) => t['table_name'])).toEqual([
      'publish_variants',
      'thumbnails',
      'title_candidates',
    ])

    const thumbs = await q(
      `SELECT publish_record_id AS rid, composed_key, source FROM thumbnails ORDER BY rid, position`,
    )
    expect(thumbs.filter((t) => t['rid'] === 'rec-live')).toHaveLength(3)
    expect(
      thumbs.filter((t) => t['rid'] === 'rec-pre').map((t) => [t['composed_key'], t['source']]),
    ).toEqual([
      ['k-pre-1', 'uploaded'],
      ['k-pre-2', 'uploaded'],
    ])
    expect(thumbs.filter((t) => t['rid'] === 'rec-draft')).toHaveLength(0)
    expect(thumbs.filter((t) => t['rid'] === 'rec-short')).toHaveLength(0)

    const candidates = async (tag: string) =>
      (
        await q(
          `SELECT text, origin, score FROM title_candidates
           WHERE publish_record_id = $1 ORDER BY created_at, id`,
          [`rec-${tag}`],
        )
      ).map((r) => [r['text'], r['origin'], r['score']])
    expect(await candidates('live')).toEqual([
      ['Alpha', 'thumbnail', null],
      ['Beta', 'thumbnail', null],
      ['Gamma', 'thumbnail', null],
    ])
    expect(await candidates('draft')).toEqual([
      ['Opt one', 'search', 90],
      ['Opt two', 'search', 80],
      ['Opt three', 'search', null],
    ])
    expect(await candidates('pre')).toEqual([['Pre title', 'owner', null]])
    expect(await candidates('short')).toEqual([
      ['S one', 'search', 50],
      ['S two', 'search', null],
      ['Short title', 'owner', null],
    ])

    const variants = async (tag: string) =>
      (
        await q(
          `SELECT v.position, c.text, t.composed_key, v.result FROM publish_variants v
           JOIN title_candidates c ON c.id = v.title_id
           JOIN thumbnails t ON t.id = v.thumbnail_id
           WHERE v.publish_record_id = $1 ORDER BY v.position`,
          [`rec-${tag}`],
        )
      ).map((r) => [r['position'], r['text'], r['composed_key'], r['result']])
    expect(await variants('live')).toEqual([
      [0, 'Alpha', 'k-live-1', 'lost'],
      [1, 'Beta', 'k-live-2', 'won'],
      [2, 'Gamma', 'k-live-3', 'lost'],
    ])
    expect(await variants('pre')).toEqual([
      [0, 'Pre title', 'k-pre-1', null],
      [1, 'Pre title', 'k-pre-2', null],
    ])
    expect(await variants('draft')).toEqual([])
    expect(await variants('short')).toEqual([])

    // The thumbnail on the video is variant 1 although it was never approved.
    expect(await variants('onvideo')).toEqual([
      [0, 'On video', 'k-ov-1', null],
      [1, 'Ov two', 'k-ov-2', null],
    ])

    // The four columns are gone.
    const columns = await q(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'thumbnails'
         AND column_name IN ('title', 'approved_at', 'result', 'watch_time_share')`,
    )
    expect(columns).toEqual([])

    // No record's metadata holds the three draft keys.
    const leftovers = await q(
      `SELECT id FROM publish_records
       WHERE jsonb_exists_any(metadata, ARRAY['titleOptions', 'titleScores', 'titleSlotMisses'])`,
    )
    expect(leftovers).toEqual([])

    // The live master's record holds the winner's title and key; the Short keeps its title.
    const rec = async (tag: string) =>
      (
        await q(`SELECT metadata, uploaded_thumb_keys FROM publish_records WHERE id = $1`, [
          `rec-${tag}`,
        ])
      )[0] as { metadata: Record<string, unknown>; uploaded_thumb_keys: string[] }
    const live = await rec('live')
    expect(live.metadata['title']).toBe('Beta')
    expect(live.uploaded_thumb_keys).toEqual(['k-live-2'])
    const onvideo = await rec('onvideo')
    expect(onvideo.metadata['title']).toBe('On video')
    expect(onvideo.uploaded_thumb_keys).toEqual(['k-ov-1'])
    expect((await rec('draft')).metadata['title']).toBe('Opt one')
    expect((await rec('short')).metadata).toEqual({ title: 'Short title' })
    expect((await rec('short')).uploaded_thumb_keys).toEqual(['k-short'])
  })
})
