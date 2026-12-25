// @vitest-environment node

import {
  claimTextJob,
  getPublishRecord,
  mergePublishMetadata,
  requireTestDatabase,
  updatePublishRecord,
  updateTextJob,
} from '@boom-busters/db'
import { PublishDraftSchema } from '@boom-busters/schemas'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { withTextWorld } from '@/lib/publish-text.fixture'
import type { TextWorld } from '@/lib/publish-text.fixture'
import { generateDescription, publishNow, savePublishDraft, scoreTags } from './publish-actions'
import { chooseSearchPhrase, writeVideoText } from './text-actions'
import { generateThumbnailSet } from './thumbnail-actions'
import { scoreAllTitles, suggestTitles } from './title-actions'
import { compareWithYoutube } from './youtube-text-actions'

/** Starting the run and choosing its phrase, in mock-provider mode. */

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const seam = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({ inngest: { send: seam.send } }))

const describeDb = requireTestDatabase() ? describe : describe.skip
const draftOf = async (world: TextWorld) =>
  PublishDraftSchema.parse((await getPublishRecord(db, 'master', world.projectId))!.metadata)

describeDb('the text actions (decision 579)', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    seam.send.mockReset()
    seam.send.mockResolvedValue({ ids: [] })
  })
  afterEach(() => vi.unstubAllEnvs())

  it('starts one run, and refuses a second press while it works', async () => {
    await withTextWorld({}, async (world) => {
      expect(await writeVideoText('master', world.projectId)).toEqual({ ok: true })
      const { textJob } = await draftOf(world)
      expect(textJob).toMatchObject({ state: 'running', step: 'Waiting to start' })
      expect(seam.send).toHaveBeenCalledTimes(1)
      expect(seam.send.mock.calls[0]![0]).toMatchObject({
        name: 'publish/text.requested',
        data: {
          projectId: world.projectId,
          targetType: 'master',
          targetId: world.projectId,
          requestedAt: textJob!.requestedAt,
        },
      })
      const busy = { ok: false, error: expect.stringContaining('being written now') }
      expect(await writeVideoText('master', world.projectId)).toEqual(busy)
      // The single-part buttons wait for it too.
      expect(await suggestTitles('master', world.projectId)).toEqual(busy)
      expect(await generateDescription('master', world.projectId)).toEqual(busy)
      expect(await chooseSearchPhrase('master', world.projectId, 'wirecard')).toEqual(busy)
      expect(await generateThumbnailSet('master', world.projectId)).toEqual(busy)
      expect(await scoreAllTitles('master', world.projectId)).toEqual(busy)
      expect(await scoreTags('master', world.projectId)).toEqual(busy)
      expect(
        await savePublishDraft('master', world.projectId, { descriptionBody: 'Mine.' }),
      ).toEqual(busy)
      expect(seam.send).toHaveBeenCalledTimes(1)
    })
  })

  it('sends nothing to YouTube while its text is being written', async () => {
    await withTextWorld({}, async (world) => {
      await claimTextJob(db, world.recordId, new Date(), 'Writing')
      const busy = { ok: false, error: expect.stringContaining('being written now') }
      expect(await publishNow('master', world.projectId)).toEqual(busy)
      await updatePublishRecord(db, world.recordId, { status: 'live', youtubeVideoId: 'v1' })
      expect(await compareWithYoutube('master', world.projectId)).toEqual(busy)
    })
  })

  it('a single-part button holds the record while it works, and gives it back', async () => {
    await withTextWorld({}, async (world) => {
      for (const press of [suggestTitles, generateDescription]) {
        const [first, second] = await Promise.all([
          press('master', world.projectId),
          writeVideoText('master', world.projectId),
        ])
        expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1)
        if (second.ok) {
          // The run won: end it, so the next button can be tried.
          const { textJob } = await draftOf(world)
          await updateTextJob(db, world.recordId, textJob!.requestedAt, { state: 'done' })
        }
        expect(await press('master', world.projectId)).toEqual({ ok: true })
        expect((await draftOf(world)).textJob).toMatchObject({ state: 'done', error: '' })
      }
    })
  })

  it('gives the record back when the run could not be started', async () => {
    await withTextWorld({}, async (world) => {
      seam.send.mockRejectedValueOnce(new Error('no connection'))
      expect(await writeVideoText('master', world.projectId)).toMatchObject({
        ok: false,
        error: expect.stringContaining('no connection'),
      })
      expect((await draftOf(world)).textJob).toMatchObject({ state: 'failed' })
      expect(await writeVideoText('master', world.projectId)).toEqual({ ok: true })
    })
  })

  it('refuses a video whose upload is in flight, and an unknown target', async () => {
    await withTextWorld({}, async (world) => {
      await updatePublishRecord(db, world.recordId, { status: 'uploading' })
      expect((await writeVideoText('master', world.projectId)).ok).toBe(false)
      expect((await chooseSearchPhrase('master', world.projectId, 'x y')).ok).toBe(false)
      expect((await writeVideoText('clip', world.projectId)).ok).toBe(false)
      expect(seam.send).not.toHaveBeenCalled()
    })
  })

  it('chooses a phrase already measured for nothing', async () => {
    await withTextWorld({}, async (world) => {
      const phrase = (keyword: string) => ({
        keyword,
        overall: 60,
        volume: 50,
        competition: 40,
        marketMonthlySearch: 900,
        measuredAt: new Date().toISOString(),
        weak: false,
        source: 'lookup' as const,
      })
      await mergePublishMetadata(db, world.recordId, {
        searchPhrase: phrase('inflection ai'),
        searchPhraseOptions: [phrase('mustafa suleyman')],
      })
      expect(await chooseSearchPhrase('master', world.projectId, 'mustafa suleyman')).toEqual({
        ok: true,
      })
      const draft = await draftOf(world)
      expect(draft.searchPhrase).toMatchObject({ keyword: 'mustafa suleyman', source: 'owner' })
      expect(draft.searchPhraseOptions.map((option) => option.keyword)).toEqual(['inflection ai'])
    })
  })

  it('takes a finished run as finished', async () => {
    await withTextWorld({}, async (world) => {
      // A run that died sixteen minutes ago does not hold the button for ever.
      await claimTextJob(db, world.recordId, new Date(Date.now() - 16 * 60_000), 'Writing')
      expect(await writeVideoText('master', world.projectId)).toEqual({ ok: true })
    })
  })
})
