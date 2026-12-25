// @vitest-environment node

import { getPublishRecord, mergePublishMetadata, requireTestDatabase } from '@boom-busters/db'
import { PublishDraftSchema } from '@boom-busters/schemas'
import type { SearchPhrase } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { briefWith, keywordRow, withTextWorld } from './publish-text.fixture'
import type { TextWorld } from './publish-text.fixture'
import { phraseLookups } from './known-phrase'
import { choosePhrase, knownInputOf, resolveSearchPhrase } from './search-phrase'
import { loadTextContext } from './text-context'
import type * as VidiqSpend from './vidiq-spend'

/** The phrase rules against the test database, with the model and VidIQ stubbed at their seams. */

const seam = vi.hoisted(() => ({
  callLlm: vi.fn(),
  relatedKeywords: vi.fn(),
  measureKeyword: vi.fn(),
  checkVidiqBudget: vi.fn(),
}))
vi.mock('@/lib/llm', () => ({ callLlm: seam.callLlm }))
vi.mock('@/lib/case-evidence', () => ({
  relatedKeywords: seam.relatedKeywords,
  measureKeyword: seam.measureKeyword,
}))
vi.mock('@/lib/vidiq-spend', async (importOriginal) => ({
  ...(await importOriginal<typeof VidiqSpend>()),
  checkVidiqBudget: seam.checkVidiqBudget,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip
const NOW = new Date('2026-12-25T12:00:00.000Z')

const measured = (keyword: string, over: Partial<SearchPhrase> = {}): SearchPhrase => ({
  keyword,
  overall: 70,
  volume: 60,
  competition: 30,
  marketMonthlySearch: 4000,
  measuredAt: '2026-12-20T00:00:00.000Z',
  weak: false,
  source: 'lookup',
  ...over,
})

const phrases = (...names: string[]) => ({ text: JSON.stringify({ phrases: names }) })

async function contextOf(type: 'master' | 'short', id: string) {
  const loaded = await loadTextContext(type, id)
  if (!loaded.ok) throw new Error(loaded.error)
  return loaded.context
}

async function draftOf(type: 'master' | 'short', id: string) {
  return PublishDraftSchema.parse((await getPublishRecord(db, type, id))!.metadata)
}

const resolveFilm = async (world: TextWorld) =>
  resolveSearchPhrase(await contextOf('master', world.projectId), NOW)
const resolveShort = async (world: TextWorld, id = world.shortId) =>
  resolveSearchPhrase(await contextOf('short', id), NOW)

describeDb('the search phrase (decision 579)', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    for (const stub of Object.values(seam)) stub.mockReset()
    seam.checkVidiqBudget.mockResolvedValue({ ok: true, balance: 1000, capLeft: 1000 })
  })

  it("uses a researched film's own target phrase, for nothing", async () => {
    const brief = briefWith(keywordRow('inflection ai'), [keywordRow('mustafa suleyman')])
    await withTextWorld({ brief }, async (world) => {
      const { phrase, note } = await resolveFilm(world)
      expect(phrase).toMatchObject({ keyword: 'inflection ai', source: 'research', weak: false })
      expect(note).toBe('')
      expect(seam.relatedKeywords).not.toHaveBeenCalled()
      const draft = await draftOf('master', world.projectId)
      expect(draft.searchPhrase?.keyword).toBe('inflection ai')
      expect(draft.searchPhraseOptions.map((row) => row.keyword)).toEqual(['mustafa suleyman'])
    })
  })

  it('looks up at most two phrases for a film without research and prefers the person', async () => {
    await withTextWorld({}, async (world) => {
      seam.callLlm.mockResolvedValue(phrases('inflection ai', 'mustafa suleyman', 'a third'))
      seam.relatedKeywords.mockImplementation(async (seed: string) => [
        keywordRow(seed, { estimatedMonthlySearch: seed.startsWith('m') ? 100 : 9000 }),
        keywordRow('chatgpt', { overall: 99, estimatedMonthlySearch: 900_000 }),
      ])
      const { phrase } = await resolveFilm(world)
      expect(seam.relatedKeywords).toHaveBeenCalledTimes(2)
      expect(phrase).toMatchObject({ keyword: 'mustafa suleyman', source: 'lookup' })
      const draft = await draftOf('master', world.projectId)
      // A related search that shares no word with what was looked up is not about this film.
      expect(draft.searchPhraseOptions.map((row) => row.keyword)).toEqual(['inflection ai'])
    })
  })

  it('never takes another person who shares one word with the one looked up', async () => {
    await withTextWorld({}, async (world) => {
      seam.callLlm.mockResolvedValue(phrases('mustafa suleyman'))
      seam.relatedKeywords.mockResolvedValue([
        keywordRow('mustafa suleyman', { estimatedMonthlySearch: 900 }),
        keywordRow('mustafa kemal', { estimatedMonthlySearch: 300_000 }),
        keywordRow('mustafa suleyman microsoft', { estimatedMonthlySearch: 400 }),
      ])
      expect((await resolveFilm(world)).phrase?.keyword).toBe('mustafa suleyman')
      const draft = await draftOf('master', world.projectId)
      expect(draft.searchPhraseOptions.map((row) => row.keyword)).toEqual([
        'mustafa suleyman microsoft',
      ])
    })
  })

  it('marks a phrase under the floor as weak rather than giving none', async () => {
    await withTextWorld({}, async (world) => {
      seam.callLlm.mockResolvedValue(phrases('inflection ai'))
      seam.relatedKeywords.mockResolvedValue([keywordRow('inflection ai', { overall: 31 })])
      expect((await resolveFilm(world)).phrase).toMatchObject({ weak: true, overall: 31 })
    })
  })

  it('gives a Short a phrase its film measured and the Short says, for nothing', async () => {
    const brief = briefWith(keywordRow('inflection ai'), [keywordRow('mustafa suleyman')])
    await withTextWorld({ brief }, async (world) => {
      const { phrase } = await resolveShort(world)
      expect(phrase).toMatchObject({ keyword: 'mustafa suleyman', source: 'film' })
      expect(seam.callLlm).not.toHaveBeenCalled()
      expect(seam.relatedKeywords).not.toHaveBeenCalled()
    })
  })

  it("reads the phrases a lookup measured for the Short's film too", async () => {
    await withTextWorld({}, async (world) => {
      await mergePublishMetadata(db, world.recordId, {
        searchPhrase: measured('inflection ai'),
        searchPhraseOptions: [measured('mustafa suleyman')],
      })
      expect((await resolveShort(world)).phrase?.keyword).toBe('mustafa suleyman')
      expect(seam.relatedKeywords).not.toHaveBeenCalled()
    })
  })

  it('buys one lookup for a Short that says none of them, and keeps only what it says', async () => {
    const brief = briefWith(keywordRow('inflection ai'))
    await withTextWorld({ brief }, async (world) => {
      seam.callLlm.mockResolvedValue(phrases('investors'))
      seam.relatedKeywords.mockResolvedValue([
        keywordRow('investors'),
        keywordRow('angel investors', { estimatedMonthlySearch: 90_000 }),
      ])
      const { phrase } = await resolveShort(world, world.otherShortId)
      expect(seam.relatedKeywords).toHaveBeenCalledTimes(1)
      expect(phrase?.keyword).toBe('investors')
      expect((await draftOf('short', world.otherShortId)).searchPhraseOptions).toEqual([])
    })
  })

  it('asks the model again when it names a phrase the Short never says', async () => {
    await withTextWorld({}, async (world) => {
      seam.callLlm
        .mockResolvedValueOnce(phrases('satya nadella'))
        .mockResolvedValueOnce(phrases('mustafa suleyman'))
      seam.relatedKeywords.mockResolvedValue([keywordRow('mustafa suleyman')])
      expect((await resolveShort(world)).phrase?.keyword).toBe('mustafa suleyman')
      expect(seam.callLlm).toHaveBeenCalledTimes(2)
      expect(seam.relatedKeywords).toHaveBeenCalledTimes(1)
    })
  })

  it('reuses a reading for thirty days and then measures again', async () => {
    await withTextWorld({}, async (world) => {
      await mergePublishMetadata(db, world.recordId, { searchPhrase: measured('inflection ai') })
      expect((await resolveFilm(world)).phrase?.keyword).toBe('inflection ai')
      expect(seam.relatedKeywords).not.toHaveBeenCalled()

      await mergePublishMetadata(db, world.recordId, {
        searchPhrase: measured('inflection ai', { measuredAt: '2026-11-20T00:00:00.000Z' }),
      })
      seam.callLlm.mockResolvedValue(phrases('mustafa suleyman'))
      seam.relatedKeywords.mockResolvedValue([keywordRow('mustafa suleyman')])
      expect((await resolveFilm(world)).phrase?.keyword).toBe('mustafa suleyman')
    })
  })

  it("never replaces the owner's phrase", async () => {
    const brief = briefWith(keywordRow('inflection ai'))
    await withTextWorld({ brief }, async (world) => {
      await mergePublishMetadata(db, world.recordId, {
        searchPhrase: measured('pi chatbot', {
          source: 'owner',
          measuredAt: '2026-01-01T00:00:00.000Z',
        }),
      })
      expect((await resolveFilm(world)).phrase?.keyword).toBe('pi chatbot')
    })
  })

  it('says why there is no phrase and buys nothing when the credits are out', async () => {
    await withTextWorld({}, async (world) => {
      seam.checkVidiqBudget.mockResolvedValue({ ok: false, error: 'The cap is reached.' })
      const { phrase, note } = await resolveFilm(world)
      expect(phrase).toBeNull()
      expect(note).toContain('The cap is reached.')
      expect(seam.callLlm).not.toHaveBeenCalled()
      expect((await draftOf('master', world.projectId)).searchPhraseNote).toBe(note)
    })
  })

  it('keeps what the first lookup bought when the second fails', async () => {
    await withTextWorld({}, async (world) => {
      seam.callLlm.mockResolvedValue(phrases('inflection ai', 'mustafa suleyman'))
      seam.relatedKeywords
        .mockResolvedValueOnce([keywordRow('inflection ai')])
        .mockRejectedValueOnce(new Error('VidIQ is down'))
      const { phrase, note } = await resolveFilm(world)
      expect(phrase?.keyword).toBe('inflection ai')
      expect(note).toContain('VidIQ is down')
    })
  })

  it('counts the lookups a run may still need', async () => {
    const brief = briefWith(keywordRow('inflection ai'), [keywordRow('mustafa suleyman')])
    await withTextWorld({ brief }, async (world) => {
      expect(
        phraseLookups(await knownInputOf(await contextOf('master', world.projectId)), NOW),
      ).toBe(0)
      expect(phraseLookups(await knownInputOf(await contextOf('short', world.shortId)), NOW)).toBe(
        0,
      )
      expect(
        phraseLookups(await knownInputOf(await contextOf('short', world.otherShortId)), NOW),
      ).toBe(1)
    })
    await withTextWorld({}, async (world) => {
      expect(
        phraseLookups(await knownInputOf(await contextOf('master', world.projectId)), NOW),
      ).toBe(2)
    })
  })

  describe('choosing one by hand', () => {
    it('takes an option for nothing and keeps the old phrase as an option', async () => {
      await withTextWorld({}, async (world) => {
        await mergePublishMetadata(db, world.recordId, {
          searchPhrase: measured('inflection ai'),
          searchPhraseOptions: [measured('mustafa suleyman')],
        })
        const chosen = await choosePhrase(
          await contextOf('master', world.projectId),
          'Mustafa  Suleyman',
          NOW,
        )
        expect(chosen).toEqual({ ok: true })
        expect(seam.measureKeyword).not.toHaveBeenCalled()
        const draft = await draftOf('master', world.projectId)
        expect(draft.searchPhrase).toMatchObject({ keyword: 'mustafa suleyman', source: 'owner' })
        expect(draft.searchPhraseOptions.map((row) => row.keyword)).toEqual(['inflection ai'])
      })
    })

    it('measures a typed phrase, and keeps one VidIQ has no figures for', async () => {
      await withTextWorld({}, async (world) => {
        seam.measureKeyword.mockResolvedValue(null)
        expect(
          await choosePhrase(await contextOf('master', world.projectId), 'pi chatbot', NOW),
        ).toEqual({ ok: true })
        expect(seam.measureKeyword).toHaveBeenCalledTimes(1)
        expect((await draftOf('master', world.projectId)).searchPhrase).toMatchObject({
          keyword: 'pi chatbot',
          overall: null,
          weak: true,
          source: 'owner',
        })
      })
    })

    it('refuses a phrase the Short never says, before any credits go', async () => {
      await withTextWorld({}, async (world) => {
        const result = await choosePhrase(
          await contextOf('short', world.shortId),
          'satya nadella',
          NOW,
        )
        expect(result.ok).toBe(false)
        expect(seam.measureKeyword).not.toHaveBeenCalled()
      })
    })
  })
})
