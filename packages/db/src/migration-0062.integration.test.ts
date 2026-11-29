import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UlidSchema } from '@boom-busters/schemas'
import { createDb } from './client'
import { requireTestDatabase } from './test-database'

/**
 * The line-up backfill (migration 0062) on a database of its own. The main
 * test database is already past 0062, so the suite builds `<name>_m0062` from
 * the migration files up to 0061, inserts every legacy shape, applies 0062
 * once, and asserts each shape's rows.
 */

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

const DRIZZLE_DIR = fileURLToPath(new URL('../drizzle/', import.meta.url))

type Journal = { entries: { tag: string }[] }

function statementsOf(tag: string): string[] {
  return readFileSync(`${DRIZZLE_DIR}${tag}.sql`, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function scratchUrl(main: string): { url: string; name: string } {
  const u = new URL(main)
  const name = `${u.pathname.replace(/^\//, '')}_m0062`
  u.pathname = `/${name}`
  return { url: u.toString(), name }
}

type Row = Record<string, unknown>

suite('migration 0062, the line-up backfill', () => {
  const scratch = scratchUrl(url ?? 'postgresql://localhost/none')
  let admin: ReturnType<typeof createDb> | undefined
  let work: ReturnType<typeof createDb> | undefined

  function q(text: string, params: unknown[] = []): Promise<Row[]> {
    if (!work) throw new Error('no scratch connection')
    return work.sql.unsafe(text, params as never[]) as unknown as Promise<Row[]>
  }

  /** One channel and one record per fixture, so no test sees another's rows. */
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

  async function thumb(
    rid: string,
    id: string,
    o: {
      position: number
      title?: string
      key?: string | null
      approved?: boolean
      result?: string
      share?: number
    },
  ): Promise<void> {
    await q(
      `INSERT INTO thumbnails
         (id, publish_record_id, position, source, title, composed_key, approved_at, result, watch_time_share)
       VALUES ($1, $2, $3, 'generated', $4, $5,
               CASE WHEN $6::boolean THEN now() ELSE NULL END, $7, $8::real)`,
      [
        id,
        rid,
        o.position,
        o.title ?? '',
        o.key === undefined ? null : o.key,
        o.approved ?? true,
        o.result ?? null,
        o.share ?? null,
      ],
    )
  }

  const OPTIONS = [
    'Opt one',
    'Opt two',
    'Opt three',
    'Opt four',
    'Opt five',
    'Opt six',
    'Opt seven',
    'Opt eight',
  ]

  beforeAll(async () => {
    if (!url) return
    admin = createDb(url, { max: 1 })
    await admin.sql.unsafe(`DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
    await admin.sql.unsafe(`CREATE DATABASE "${scratch.name}"`)
    work = createDb(scratch.url, { max: 1 })

    const journal = JSON.parse(readFileSync(`${DRIZZLE_DIR}meta/_journal.json`, 'utf8')) as Journal
    const tags = journal.entries.map((e) => e.tag)
    const last = tags.indexOf('0062_line_up_backfill')
    const before = last === -1 ? tags : tags.slice(0, last)
    for (const tag of before) {
      for (const stmt of statementsOf(tag)) await q(stmt)
    }

    // 1. a draft with eight options and no thumbnails
    await record('draft8', {
      keys: [],
      metadata: {
        title: 'Opt one',
        titleOptions: OPTIONS,
        titleScores: {
          'Opt one': 91,
          'Opt two': 84,
          'Opt three': null,
          'Opt four': 70,
          'Opt five': 66,
          'Opt six': 60,
          'Opt seven': 55,
        },
      },
    })

    // 2. a live master whose top title was edited away from row 1's
    const live = await record('live', {
      status: 'live',
      keys: ['k-live-1', 'k-live-2', 'k-live-3'],
      metadata: { title: 'D' },
    })
    await thumb(live, 'th-live-1', { position: 0, title: 'A', key: 'k-live-1' })
    await thumb(live, 'th-live-2', { position: 1, title: 'B', key: 'k-live-2' })
    await thumb(live, 'th-live-3', { position: 2, title: 'C', key: 'k-live-3' })

    // 3. a master from before the sets: keys, no rows
    await record('pre', {
      status: 'uploaded',
      keys: ['k-pre-1', 'k-pre-2'],
      metadata: { title: 'T' },
    })

    // 4. the first stored key is variant 1 whatever its position
    const first = await record('first', { keys: ['k-first-1', 'k-first-0'] })
    await thumb(first, 'th-first-0', { position: 0, title: 'X0', key: 'k-first-0' })
    await thumb(first, 'th-first-1', { position: 1, title: 'X1', key: 'k-first-1' })

    // 5. a recorded winner
    const won = await record('won', {
      status: 'live',
      testEnded: true,
      keys: ['k-won-1', 'k-won-2'],
      metadata: { title: 'A' },
    })
    await thumb(won, 'th-won-1', {
      position: 0,
      title: 'A',
      key: 'k-won-1',
      result: 'lost',
      share: 0.4,
    })
    await thumb(won, 'th-won-2', {
      position: 1,
      title: 'B',
      key: 'k-won-2',
      result: 'won',
      share: 0.6,
    })

    // 6. a package title that matches an option but for its case
    const kase = await record('case', { keys: ['k-case-1'], metadata: {} })
    await q(`UPDATE publish_records SET metadata = $2::jsonb WHERE id = $1`, [
      kase,
      JSON.stringify({ titleOptions: ['Same Title', 'Other'] }),
    ])
    await thumb(kase, 'th-case-1', { position: 0, title: '  same   TITLE ', key: 'k-case-1' })

    // 7. four stored keys
    await record('four', {
      keys: ['k-four-1', 'k-four-2', 'k-four-3', 'k-four-4'],
      metadata: { title: 'Four' },
    })

    // 8. a Short with options
    await record('short', {
      type: 'short',
      keys: ['k-short'],
      metadata: {
        title: 'Short title',
        titleOptions: ['S one', 'S two'],
        titleScores: { 'S one': 50 },
      },
    })

    // 9. a master with a key and no title anywhere
    await record('blank', { keys: ['k-blank'], metadata: {} })

    // 10. legacy keys of the wrong JSON type must not stop the migration
    await record('odd', {
      keys: [],
      metadata: { title: 7, titleOptions: 'not an array', titleScores: [1, 2] },
    })
    await record('odd2', {
      keys: ['k-odd2'],
      metadata: { title: 7, titleOptions: ['A'], titleScores: [1, 2] },
    })

    // 11. won results are honoured only when the record says a test ended
    for (const [tag, status, ended] of [
      ['draftwon', 'draft', true],
      ['schedwon', 'scheduled', true],
      ['livenoend', 'live', false],
    ] as const) {
      const rid = await record(tag, {
        status,
        testEnded: ended,
        keys: [`k-${tag}-a`, `k-${tag}-b`],
        metadata: { title: 'A' },
      })
      await thumb(rid, `th-${tag}-a`, { position: 0, title: 'A', key: `k-${tag}-a` })
      await thumb(rid, `th-${tag}-b`, {
        position: 1,
        title: 'B',
        key: `k-${tag}-b`,
        result: 'won',
      })
    }

    // 12. an option repeated but for case or spacing
    await record('dupopt', {
      keys: [],
      metadata: { titleOptions: ['Dup Title', ' dup   title', 'DUP TITLE', 'Last'] },
    })

    // 13. a repeated stored key
    await record('repkey', { keys: ['k-rk', 'k-rk'], metadata: { title: 'R' } })

    // 14. an approved and an unapproved titled row
    const unappr = await record('unappr', { keys: ['k-ua-1'], metadata: {} })
    await thumb(unappr, 'th-ua-1', { position: 0, title: 'Ap', key: 'k-ua-1' })
    await thumb(unappr, 'th-ua-2', { position: 1, title: 'Un', key: 'k-ua-2', approved: false })

    // 15. two approved rows with one title
    const same = await record('sametitle', { keys: ['k-st-1', 'k-st-2'], metadata: {} })
    await thumb(same, 'th-st-1', { position: 0, title: 'Same', key: 'k-st-1' })
    await thumb(same, 'th-st-2', { position: 1, title: 'same', key: 'k-st-2' })

    // 16. a score keyed with different case
    await record('scorecase', {
      keys: [],
      metadata: { titleOptions: ['Cased Option'], titleScores: { 'cased option': 80 } },
    })

    // 17. a Short with approved thumbnail rows
    const shortRows = await record('shortrows', {
      type: 'short',
      keys: ['k-sr'],
      metadata: { title: 'Short Row' },
    })
    await thumb(shortRows, 'th-sr-1', { position: 0, title: 'Sr', key: 'k-sr' })

    // 18. the saved title's spelling wins over an option's
    const spell = await record('spell', {
      status: 'live',
      keys: ['k-sp'],
      metadata: { title: 'foo bar', titleOptions: ['Foo Bar'], titleScores: { 'Foo Bar': 60 } },
    })
    await thumb(spell, 'th-sp-1', { position: 0, key: 'k-sp' })

    // 19. scores that are not numbers, or absurd ones
    await record('absurd', {
      keys: [],
      metadata: {
        titleOptions: ['Big', 'Str', 'Neg', 'Fine'],
        titleScores: { Big: 1000000000, Str: '70', Neg: -2000000000, Fine: 12 },
      },
    })

    // 20. a live master whose thumbnail on the video was never approved
    const onvid = await record('onvideo', {
      status: 'live',
      keys: ['k-ov-1'],
      metadata: { title: 'On Video  Title' },
    })
    await thumb(onvid, 'th-ov-1', {
      position: 1,
      title: 'Ov',
      key: 'k-ov-1',
      approved: false,
    })
    await thumb(onvid, 'th-ov-2', { position: 0, title: 'Ov2', key: 'k-ov-2' })

    for (const stmt of statementsOf('0062_line_up_backfill')) await q(stmt)
  }, 600_000)

  afterAll(async () => {
    await work?.sql.end({ timeout: 5 })
    if (admin) {
      await admin.sql.unsafe(`DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
      await admin.sql.end({ timeout: 5 })
    }
  }, 60_000)

  const candidates = (tag: string) =>
    q(
      `SELECT id, text, origin, score, scored_at FROM title_candidates
       WHERE publish_record_id = $1 ORDER BY created_at, id`,
      [`rec-${tag}`],
    )
  const variants = (tag: string) =>
    q(
      `SELECT v.position, v.result, v.watch_time_share, c.text AS title, c.origin, t.composed_key, t.id AS thumb_id, c.id AS title_id
       FROM publish_variants v
       JOIN title_candidates c ON c.id = v.title_id
       JOIN thumbnails t ON t.id = v.thumbnail_id
       WHERE v.publish_record_id = $1 ORDER BY v.position`,
      [`rec-${tag}`],
    )
  const record_ = async (tag: string) =>
    (
      await q(`SELECT metadata, uploaded_thumb_keys FROM publish_records WHERE id = $1`, [
        `rec-${tag}`,
      ])
    )[0] as { metadata: Record<string, unknown>; uploaded_thumb_keys: string[] }

  it('a draft with eight scored options becomes eight search candidates with their scores', async () => {
    const rows = await candidates('draft8')
    expect(rows.map((r) => r['text'])).toEqual(OPTIONS)
    expect(rows.every((r) => r['origin'] === 'search')).toBe(true)
    expect(rows[0]?.['score']).toBe(91)
    expect(rows[0]?.['scored_at']).not.toBeNull()
    expect(rows[2]?.['score']).toBeNull()
    expect(rows[2]?.['scored_at']).not.toBeNull()
    expect(rows[7]?.['score']).toBeNull()
    expect(rows[7]?.['scored_at']).toBeNull()
    expect(await variants('draft8')).toHaveLength(0)
    const rec = await record_('draft8')
    expect(rec.metadata['title']).toBe('Opt one')
    expect(rec.metadata['titleOptions']).toEqual(OPTIONS)
    expect(rec.uploaded_thumb_keys).toEqual([])
  })

  it('a live master takes its top title for variant 1', async () => {
    const v = await variants('live')
    expect(v.map((r) => r['title'])).toEqual(['D', 'B', 'C'])
    expect(v[0]?.['origin']).toBe('owner')
    expect(v.map((r) => r['composed_key'])).toEqual(['k-live-1', 'k-live-2', 'k-live-3'])
    const a = (await candidates('live')).find((r) => r['text'] === 'A')
    expect(a?.['origin']).toBe('thumbnail')
    const paired = await q(`SELECT paired_title_id FROM thumbnails WHERE id = 'th-live-1'`)
    expect(paired[0]?.['paired_title_id']).toBe(a?.['id'])
    const rec = await record_('live')
    expect(rec.uploaded_thumb_keys).toEqual(['k-live-1'])
    expect(rec.metadata['title']).toBe('D')
  })

  it('a master from before the sets gets its thumbnails and variants', async () => {
    const thumbs = await q(
      `SELECT composed_key, source, state, approved_at, position FROM thumbnails
       WHERE publish_record_id = 'rec-pre' ORDER BY position`,
    )
    expect(thumbs.map((t) => t['composed_key'])).toEqual(['k-pre-1', 'k-pre-2'])
    expect(thumbs.every((t) => t['source'] === 'uploaded' && t['state'] === 'ready')).toBe(true)
    expect(thumbs.every((t) => t['approved_at'] !== null)).toBe(true)
    expect(thumbs.map((t) => t['position'])).toEqual([0, 1])
    const c = await candidates('pre')
    expect(c.map((r) => r['text'])).toEqual(['T'])
    const v = await variants('pre')
    expect(v).toHaveLength(2)
    expect(v.map((r) => r['title'])).toEqual(['T', 'T'])
    expect(v[0]?.['title_id']).toBe(v[1]?.['title_id'])
    expect(v[0]?.['composed_key']).toBe('k-pre-1')
  })

  it('the first stored key is variant 1 whatever its position', async () => {
    const v = await variants('first')
    expect(v.map((r) => r['composed_key'])).toEqual(['k-first-1', 'k-first-0'])
    expect(v.map((r) => r['title'])).toEqual(['X1', 'X0'])
    expect(v[0]?.['thumb_id']).toBe('th-first-1')
  })

  it('the thumbnail on the video is variant 1 even when it was never approved', async () => {
    const v = await variants('onvideo')
    expect(v.map((r) => r['thumb_id'])).toEqual(['th-ov-1', 'th-ov-2'])
    expect(v.map((r) => r['composed_key'])).toEqual(['k-ov-1', 'k-ov-2'])
    const rec = await record_('onvideo')
    expect(rec.uploaded_thumb_keys).toEqual(['k-ov-1'])
    expect(rec.metadata['title']).toBe('On Video Title')
  })

  it('a recorded winner is what the record says is on the video', async () => {
    const v = await variants('won')
    expect(v.map((r) => r['result'])).toEqual(['lost', 'won'])
    expect(v.map((r) => r['watch_time_share'])).toEqual([0.4, 0.6])
    expect(v.map((r) => r['title'])).toEqual(['A', 'B'])
    const rec = await record_('won')
    expect(rec.metadata['title']).toBe('B')
    expect(rec.uploaded_thumb_keys).toEqual(['k-won-2'])
  })

  it('a package title that matches an option but for its case makes one candidate', async () => {
    const c = await candidates('case')
    expect(c.map((r) => r['text'])).toEqual(['Same Title', 'Other'])
    expect(c[0]?.['origin']).toBe('search')
    const paired = await q(`SELECT paired_title_id FROM thumbnails WHERE id = 'th-case-1'`)
    expect(paired[0]?.['paired_title_id']).toBe(c[0]?.['id'])
    const v = await variants('case')
    expect(v).toHaveLength(1)
    expect(v[0]?.['title']).toBe('Same Title')
  })

  it('four stored keys make three variants', async () => {
    const thumbs = await q(`SELECT id FROM thumbnails WHERE publish_record_id = 'rec-four'`)
    expect(thumbs).toHaveLength(4)
    const v = await variants('four')
    expect(v.map((r) => r['composed_key'])).toEqual(['k-four-1', 'k-four-2', 'k-four-3'])
    expect(v.map((r) => r['position'])).toEqual([0, 1, 2])
  })

  it('a Short keeps its options as candidates and its title untouched', async () => {
    const c = await candidates('short')
    expect(c.map((r) => r['text'])).toEqual(['S one', 'S two', 'Short title'])
    expect(c.map((r) => r['origin'])).toEqual(['search', 'search', 'owner'])
    expect(c[0]?.['score']).toBe(50)
    expect(await variants('short')).toHaveLength(0)
    const thumbs = await q(`SELECT id FROM thumbnails WHERE publish_record_id = 'rec-short'`)
    expect(thumbs).toHaveLength(0)
    const rec = await record_('short')
    expect(rec.metadata['title']).toBe('Short title')
    expect(rec.uploaded_thumb_keys).toEqual(['k-short'])
  })

  it('a master with no title anywhere gets thumbnails and no variant', async () => {
    const thumbs = await q(
      `SELECT composed_key, source FROM thumbnails WHERE publish_record_id = 'rec-blank'`,
    )
    expect(thumbs).toEqual([{ composed_key: 'k-blank', source: 'uploaded' }])
    expect(await candidates('blank')).toHaveLength(0)
    expect(await variants('blank')).toHaveLength(0)
    expect((await record_('blank')).uploaded_thumb_keys).toEqual(['k-blank'])
  })

  it('a record whose legacy keys have the wrong JSON type is left alone', async () => {
    expect(await candidates('odd')).toHaveLength(0)
    const rec = await record_('odd')
    expect(rec.metadata['title']).toBe(7)
    expect(rec.uploaded_thumb_keys).toEqual([])
    const c = await candidates('odd2')
    expect(c.map((r) => [r['text'], r['score'], r['scored_at']])).toEqual([['A', null, null]])
    expect(await variants('odd2')).toHaveLength(0)
    const rec2 = await record_('odd2')
    expect(rec2.metadata['title']).toBe(7)
    expect(rec2.uploaded_thumb_keys).toEqual(['k-odd2'])
  })

  it('an absurd score is kept as scored with no number', async () => {
    const c = await candidates('absurd')
    expect(c.map((r) => r['text'])).toEqual(['Big', 'Str', 'Neg', 'Fine'])
    expect(c.map((r) => r['score'])).toEqual([null, null, null, 12])
    expect(c.every((r) => r['scored_at'] !== null)).toBe(true)
  })

  it('a won result on a draft is not what the record says is on the video', async () => {
    const v = await variants('draftwon')
    expect(v.map((r) => r['result'])).toEqual([null, 'won'])
    const rec = await record_('draftwon')
    expect(rec.metadata['title']).toBe('A')
    expect(rec.uploaded_thumb_keys).toEqual(['k-draftwon-a'])
  })

  it('a won result on a scheduled video whose test ended is on the video', async () => {
    const rec = await record_('schedwon')
    expect(rec.metadata['title']).toBe('B')
    expect(rec.uploaded_thumb_keys).toEqual(['k-schedwon-b'])
  })

  it('a live video whose test has not ended stays on variant 1', async () => {
    const v = await variants('livenoend')
    expect(v.map((r) => r['result'])).toEqual([null, 'won'])
    const rec = await record_('livenoend')
    expect(rec.metadata['title']).toBe('A')
    expect(rec.uploaded_thumb_keys).toEqual(['k-livenoend-a'])
  })

  it('an option repeated but for case or spacing makes one candidate with the first spelling', async () => {
    const c = await candidates('dupopt')
    expect(c.map((r) => r['text'])).toEqual(['Dup Title', 'Last'])
  })

  it('a repeated stored key makes one thumbnail', async () => {
    const thumbs = await q(
      `SELECT composed_key FROM thumbnails WHERE publish_record_id = 'rec-repkey'`,
    )
    expect(thumbs).toEqual([{ composed_key: 'k-rk' }])
    expect(await variants('repkey')).toHaveLength(1)
  })

  it('an unapproved row gives a paired candidate and no variant', async () => {
    const c = await candidates('unappr')
    expect(c.map((r) => r['text'])).toEqual(['Ap', 'Un'])
    const paired = await q(
      `SELECT id, paired_title_id FROM thumbnails WHERE publish_record_id = 'rec-unappr' ORDER BY position`,
    )
    expect(paired.map((p) => p['paired_title_id'])).toEqual([c[0]?.['id'], c[1]?.['id']])
    const v = await variants('unappr')
    expect(v.map((r) => r['title'])).toEqual(['Ap'])
  })

  it('two approved rows with one title share its candidate', async () => {
    const c = await candidates('sametitle')
    expect(c.map((r) => r['text'])).toEqual(['Same'])
    const v = await variants('sametitle')
    expect(v).toHaveLength(2)
    expect(v[0]?.['title_id']).toBe(v[1]?.['title_id'])
  })

  it('a score keyed with different case is not attached', async () => {
    const c = await candidates('scorecase')
    expect(c).toHaveLength(1)
    expect(c[0]?.['score']).toBeNull()
    expect(c[0]?.['scored_at']).toBeNull()
  })

  it('a Short with thumbnail rows gets candidates and no variants', async () => {
    const c = await candidates('shortrows')
    expect(c.map((r) => r['text'])).toEqual(['Sr', 'Short Row'])
    expect(await variants('shortrows')).toHaveLength(0)
    const rec = await record_('shortrows')
    expect(rec.metadata['title']).toBe('Short Row')
    expect(rec.uploaded_thumb_keys).toEqual(['k-sr'])
  })

  it("a saved title's spelling wins over an option's", async () => {
    const c = await candidates('spell')
    expect(c.map((r) => [r['text'], r['origin'], r['score']])).toEqual([['foo bar', 'search', 60]])
    const rec = await record_('spell')
    expect(rec.metadata['title']).toBe('foo bar')
    expect(rec.uploaded_thumb_keys).toEqual(['k-sp'])
    const v = await variants('spell')
    expect(v.map((r) => r['title'])).toEqual(['foo bar'])
  })

  it('every new id passes UlidSchema', async () => {
    const rows = await q(
      `SELECT id FROM title_candidates
       UNION ALL SELECT id FROM publish_variants
       UNION ALL SELECT id FROM thumbnails WHERE source = 'uploaded'`,
    )
    expect(rows.length).toBeGreaterThan(20)
    const ids = rows.map((r) => r['id'] as string)
    for (const id of ids) expect(UlidSchema.safeParse(id).success).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
