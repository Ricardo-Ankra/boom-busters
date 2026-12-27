// @vitest-environment node

import {
  chapters,
  FIXTURE_PROJECT_ID,
  getShort,
  insertRender,
  insertShort,
  insertTimeline,
  renders,
  requireTestDatabase,
  scripts,
  seed,
  shorts,
  timelines,
  updateRender,
  updateShort,
} from '@boom-busters/db'
import {
  DEFAULT_SETTINGS,
  resolveBrandKit,
  SHORT_PHASES,
  TeaserFetchesRecordSchema,
  TeaserShotsRecordSchema,
} from '@boom-busters/schemas'
import type { TeaserFetchesRecord } from '@boom-busters/schemas'
import { TEASER_CHAPTER_ID } from '@boom-busters/timeline'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { seedLongForm } from '@/lib/point-studio.fixture'
import {
  createTeaserUpload,
  fetchTeaserShotOptions,
  finaliseTeaserUpload,
  requestShortRender,
  rewriteTeaserScript,
  setShortCaptions,
} from './shorts-actions'

/**
 * The in-flight refusals (decision 234): a button pressed twice must spend
 * once. These run the real actions against the test database, with only the
 * seams a server action cannot bring to a unit test (session, cache
 * revalidation, the Inngest client) replaced.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const send = vi.hoisted(() => vi.fn())
vi.mock('@/inngest/client', () => ({ inngest: { send } }))

const storage = vi.hoisted(() => ({
  configured: vi.fn(() => true),
  presignPut: vi.fn(async (key: string) => `https://r2.example/put/${key}`),
  headObject: vi.fn(async (): Promise<{ size: number } | null> => ({ size: 1024 })),
  deleteObject: vi.fn(),
}))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  R2_PREFIX: 'boom-busters',
  storageConfigured: () => storage.configured(),
  presignPut: storage.presignPut,
  headObject: storage.headObject,
  deleteObject: storage.deleteObject,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const STORED_SCRIPT = {
  title: 'The audit that said no',
  paragraphs: [
    { text: 'One number was missing, and it was billions.', chapterIndex: 0 },
    { text: 'The auditors finally refused to sign anything at all.', chapterIndex: 0 },
  ],
  scriptVersion: 1,
}

async function insertTeaser(fetches?: TeaserFetchesRecord) {
  const short = await insertShort(db, {
    projectId: FIXTURE_PROJECT_ID,
    title: 'Curated by hand',
    segmentRef: { chapterId: TEASER_CHAPTER_ID, fromParagraph: 0, toParagraph: 1 },
    kind: 'teaser',
    teaserScript: STORED_SCRIPT,
  })
  if (fetches) {
    await updateShort(db, short.id, {
      teaserFetches: fetches as unknown as Record<string, unknown>,
    })
  }
  return short
}

function fetchingBeat(startedAt: string | undefined): TeaserFetchesRecord {
  return {
    beats: [
      {
        state: { state: 'fetching', what: 'stock', ...(startedAt ? { startedAt } : {}) },
        candidates: [],
      },
    ],
  }
}

describeDb('shorts action guards (decision 234)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    send.mockResolvedValue(undefined)
    await seed(db)
    await db.delete(renders)
    await db.delete(shorts)
  })

  it('refuses a second fetch while the beat is freshly fetching', async () => {
    const short = await insertTeaser(fetchingBeat(new Date().toISOString()))

    const result = await fetchTeaserShotOptions(short.id, 0, 'collapsing headquarters')

    expect(result.ok).toBe(false)
    expect(result.error).toContain('already fetching')
    expect(send).not.toHaveBeenCalled()
  })

  it('lets a stale fetching state retry: a dead runner cannot lock the beat', async () => {
    const short = await insertTeaser(
      fetchingBeat(new Date(Date.now() - 11 * 60 * 1000).toISOString()),
    )

    const result = await fetchTeaserShotOptions(short.id, 0, 'collapsing headquarters')

    expect(result.ok).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a record from before the guard (no timestamp) may also retry', async () => {
    const short = await insertTeaser(fetchingBeat(undefined))

    const result = await fetchTeaserShotOptions(short.id, 0, 'collapsing headquarters')

    expect(result.ok).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('stamps startedAt on the state it writes', async () => {
    const short = await insertTeaser()

    await fetchTeaserShotOptions(short.id, 0, 'collapsing headquarters')

    const stored = (await getShort(db, short.id))?.teaserFetches as TeaserFetchesRecord
    const state = stored.beats[0]?.state
    expect(state?.state).toBe('fetching')
    expect(state && 'startedAt' in state && state.startedAt).toBeTruthy()
  })

  it('refuses a re-render while the card render is still moving', async () => {
    const short = await insertTeaser()
    const render = await insertRender(db, {
      projectId: FIXTURE_PROJECT_ID,
      timelineVersion: 1,
      kind: 'short',
      shortId: short.id,
      costUsd: '0.05',
    })
    await updateShort(db, short.id, { renderId: render.id })

    const result = await requestShortRender(short.id)

    expect(result.ok).toBe(false)
    expect(result.error).toContain('already rendering')
    expect(send).not.toHaveBeenCalled()
  })

  /**
   * Decision 300: an excerpt cut from an earlier script points at narration
   * the master no longer has. The button says so instead of starting a run
   * that can only fail.
   */
  it('refuses to render an excerpt whose narration is no longer in the master', async () => {
    await insertTimeline(db, {
      projectId: FIXTURE_PROJECT_ID,
      json: {
        version: 1,
        fps: 30,
        width: 1920,
        height: 1080,
        brand: resolveBrandKit(DEFAULT_SETTINGS),
        narration: [
          {
            r2Key: 'mock://voice/p0.wav',
            startMs: 0,
            durationMs: 6000,
            chapterId: '01HQ0000000000000000000CH1',
            paragraphIndex: 0,
          },
        ],
        music: null,
        captions: { words: [], style: 'karaoke' },
        slots: [
          {
            type: 'still',
            startMs: 0,
            durationMs: 6000,
            transition: 'cut',
            motion: { kind: 'static' },
            payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/x.png' } },
          },
        ],
        overlays: [],
      },
      s3Key: '',
    })
    const stale = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'Cut from the old script',
      segmentRef: { chapterId: '01HQ0000000000000000000OLD', fromParagraph: 3, toParagraph: 4 },
    })

    const result = await requestShortRender(stale.id)

    expect(result.ok).toBe(false)
    expect(result.error).toContain('cut from an earlier script')
    expect(send).not.toHaveBeenCalled()
  })

  it('a captions switch stores the setting and drops the stale render (decision 326)', async () => {
    const short = await insertTeaser()
    expect(short.captions).toBe(true)
    const render = await insertRender(db, {
      projectId: FIXTURE_PROJECT_ID,
      timelineVersion: 1,
      kind: 'short',
      shortId: short.id,
      costUsd: '0.05',
    })
    await updateRender(db, render.id, { status: 'done' })
    await updateShort(db, short.id, { renderId: render.id })

    expect(await setShortCaptions(short.id, false)).toEqual({ ok: true })

    const stored = await getShort(db, short.id)
    expect(stored?.captions).toBe(false)
    expect(stored?.renderId).toBeNull()
    // The render row stays: its cost was real.
    expect(await db.select().from(renders)).toHaveLength(1)
  })

  it('allows a re-render once the render settled', async () => {
    const short = await insertTeaser()
    const render = await insertRender(db, {
      projectId: FIXTURE_PROJECT_ID,
      timelineVersion: 1,
      kind: 'short',
      shortId: short.id,
      costUsd: '0.05',
    })
    await updateRender(db, render.id, { status: 'done' })
    await updateShort(db, short.id, { renderId: render.id })

    const result = await requestShortRender(short.id)

    expect(result.ok).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  describe('the point Short length gate (decision 500)', () => {
    /** A point Short whose compiled narration ends at `endMs`. */
    async function insertPoint(endMs: number) {
      const short = await insertShort(db, {
        projectId: FIXTURE_PROJECT_ID,
        title: 'A point Short',
        segmentRef: { chapterId: TEASER_CHAPTER_ID, fromParagraph: 0, toParagraph: 0 },
        kind: 'point',
      })
      await updateShort(db, short.id, {
        sourceTimeline: {
          version: 1,
          fps: 30,
          width: 1080,
          height: 1920,
          brand: resolveBrandKit(DEFAULT_SETTINGS),
          narration: [
            {
              r2Key: 'mock://voice/point-0.wav',
              startMs: 0,
              durationMs: endMs,
              chapterId: TEASER_CHAPTER_ID,
              paragraphIndex: 0,
            },
          ],
          music: null,
          captions: { words: [], style: 'karaoke' },
          slots: [
            {
              type: 'still',
              startMs: 0,
              durationMs: endMs,
              transition: 'cut',
              motion: { kind: 'static' },
              payload: { kind: 'image', src: { r2Key: 'boom-busters/stills/x.png' } },
            },
          ],
          overlays: [],
        },
      })
      return short
    }

    it('refuses a point Short over 55 s on a plain Render, in words', async () => {
      const short = await insertPoint(61_000)

      const result = await requestShortRender(short.id)

      expect(result).toEqual({
        ok: false,
        error:
          'This Short runs 61 s, over the 55 s a Short may run. Tighten the script in the studio, or press Render anyway to render it as it is.',
      })
      expect(send).not.toHaveBeenCalled()
    })

    it('renders it on Render anyway, and one at 55 s on a plain Render', async () => {
      const long = await insertPoint(61_000)
      expect(await requestShortRender(long.id, { overLength: true })).toEqual({ ok: true })
      const edge = await insertPoint(55_000)
      expect(await requestShortRender(edge.id)).toEqual({ ok: true })
      expect(send).toHaveBeenCalledTimes(2)
    })

    it('judges a study by its own 60 s, from the format on its stored script', async () => {
      const study = async (endMs: number) => {
        const short = await insertPoint(endMs)
        await updateShort(db, short.id, {
          pointScript: {
            title: 'A study',
            scriptVersion: 1,
            pointId: '01HQ00000000000000000000P1',
            format: 'study',
            paragraphs: SHORT_PHASES.map((phase) => ({
              phase,
              text: 'A sentence long enough to parse.',
              chapterIndex: 0,
            })),
          },
        })
        return short
      }

      expect(await requestShortRender((await study(58_000)).id)).toEqual({ ok: true })
      const over = await requestShortRender((await study(60_300)).id)
      expect(over).toMatchObject({ ok: false, error: expect.stringContaining('over the 60 s') })
      expect(send).toHaveBeenCalledTimes(1)
    })
  })
})

describeDb('rewriteTeaserScript (decision 478)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '1')
    await seed(db)
    await db.delete(renders)
    await db.delete(shorts)
    await clearLongForm()
    // The writer reads the long form's chapters, as the first draft did.
    await seedLongForm()
  })

  afterEach(async () => {
    await db.delete(shorts)
    await clearLongForm()
    vi.unstubAllEnvs()
  })

  async function clearLongForm() {
    await db.delete(timelines)
    await db.delete(chapters)
    await db.delete(scripts)
  }

  it('proposes one beat rewritten, the others and every chapter kept, and stores nothing', async () => {
    const short = await insertTeaser()

    const result = await rewriteTeaserScript(short.id, 'sharper', 1)

    expect(result).toEqual({
      ok: true,
      paragraphs: [
        STORED_SCRIPT.paragraphs[0],
        {
          text: `MOCK REWRITE: ${STORED_SCRIPT.paragraphs[1]!.text}`,
          chapterIndex: 0,
        },
      ],
    })
    expect((await getShort(db, short.id))?.teaserScript).toEqual(STORED_SCRIPT)
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses an excerpt, a beat that is not there and a long note', async () => {
    const teaser = await insertTeaser()
    expect(await rewriteTeaserScript(teaser.id, '', 5)).toMatchObject({ ok: false })
    expect(await rewriteTeaserScript(teaser.id, 'x'.repeat(501), null)).toMatchObject({
      ok: false,
    })
    const excerpt = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'An excerpt',
      segmentRef: { chapterId: TEASER_CHAPTER_ID, fromParagraph: 0, toParagraph: 0 },
    })
    expect(await rewriteTeaserScript(excerpt.id, '', null)).toMatchObject({
      ok: false,
      error: 'Only a teaser has this script.',
    })
  })
})

describeDb('teaser picture upload (decision 562)', () => {
  const HASH = 'cd'.repeat(32)
  const KEY = `boom-busters/uploads/${FIXTURE_PROJECT_ID}/${HASH}.png`
  const file = { fileType: 'image/png', fileName: 'ledger.png', contentHash: HASH }
  const stock = {
    id: 'pexels-1',
    provider: 'pexels' as const,
    kind: 'image' as const,
    sourceUrl: 'https://images.example/1.jpg',
    licence: 'Pexels',
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    storage.configured.mockReturnValue(true)
    storage.headObject.mockResolvedValue({ size: 1024 })
    await seed(db)
    await db.delete(renders)
    await db.delete(shorts)
  })

  const fetchesOf = async (id: string) =>
    TeaserFetchesRecordSchema.parse((await getShort(db, id))?.teaserFetches)
  const choicesOf = async (id: string) =>
    TeaserShotsRecordSchema.parse((await getShort(db, id))?.teaserShots).choices

  it('presigns the long form’s upload key for the file', async () => {
    const teaser = await insertTeaser()

    expect(
      await createTeaserUpload(teaser.id, 1, {
        fileType: 'image/png',
        fileSize: 2048,
        contentHash: HASH,
      }),
    ).toEqual({ ok: true, url: `https://r2.example/put/${KEY}` })
  })

  it('adds the picture to the beat’s strip and makes it the beat’s shot', async () => {
    const teaser = await insertTeaser({ beats: [null, { state: null, candidates: [stock] }] })

    expect(
      await finaliseTeaserUpload(teaser.id, 1, { ...file, width: 1080, height: 1920 }),
    ).toEqual({ ok: true })

    const beat = (await fetchesOf(teaser.id)).beats[1]!
    expect(beat.candidates.map((entry) => entry.id)).toEqual([
      'pexels-1',
      `upload-${HASH.slice(0, 12)}`,
    ])
    expect(beat.candidates[1]).toMatchObject({
      provider: 'upload',
      r2Key: KEY,
      summary: 'ledger.png',
    })
    const choices = await choicesOf(teaser.id)
    expect(choices[0]).toBeNull()
    expect(choices[1]).toMatchObject({
      type: 'upload',
      payload: { kind: 'image', src: { r2Key: KEY }, width: 1080, height: 1920 },
    })
  })

  it('the same file twice keeps one entry, and a teaser with no strip gets one', async () => {
    const teaser = await insertTeaser()

    expect(await finaliseTeaserUpload(teaser.id, 0, file)).toEqual({ ok: true })
    expect(await finaliseTeaserUpload(teaser.id, 0, file)).toEqual({ ok: true })

    const beat = (await fetchesOf(teaser.id)).beats[0]!
    expect(beat.state).toBeNull()
    expect(beat.candidates.map((entry) => entry.provider)).toEqual(['upload'])
  })

  it('refuses while the beat is fetching, and stores nothing', async () => {
    const teaser = await insertTeaser(fetchingBeat(new Date().toISOString()))

    const result = await finaliseTeaserUpload(teaser.id, 0, file)

    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/is fetching/)
    expect(storage.headObject).not.toHaveBeenCalled()
    expect((await getShort(db, teaser.id))?.teaserShots).toBeNull()
  })

  it('refuses a missing or oversized object, a beat that is not there, an excerpt and no storage', async () => {
    const teaser = await insertTeaser()
    storage.headObject.mockResolvedValueOnce(null)
    expect((await finaliseTeaserUpload(teaser.id, 0, file)).error).toMatch(/never arrived/)
    storage.headObject.mockResolvedValueOnce({ size: 9 * 1024 * 1024 })
    expect((await finaliseTeaserUpload(teaser.id, 0, file)).error).toMatch(/8 MB/)
    expect(storage.deleteObject).toHaveBeenCalledWith(KEY)

    expect((await finaliseTeaserUpload(teaser.id, 2, file)).error).toMatch(/no such beat/)
    const excerpt = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'An excerpt',
      segmentRef: { chapterId: TEASER_CHAPTER_ID, fromParagraph: 0, toParagraph: 0 },
    })
    expect((await finaliseTeaserUpload(excerpt.id, 0, file)).error).toMatch(/Only a teaser/)

    storage.configured.mockReturnValue(false)
    const refused = await createTeaserUpload(teaser.id, 0, {
      fileType: 'image/png',
      fileSize: 2048,
      contentHash: HASH,
    })
    expect(refused.error).toMatch(/R2/)
    expect(storage.presignPut).not.toHaveBeenCalled()
    expect(
      (
        await createTeaserUpload(teaser.id, 0, {
          fileType: 'video/mp4',
          fileSize: 1,
          contentHash: HASH,
        })
      ).error,
    ).toMatch(/PNG, JPEG or WebP/)
  })
})
