// @vitest-environment node

import {
  addTitleCandidate,
  getPublishRecord,
  mergePublishMetadata,
  requireTestDatabase,
  updatePublishRecord,
} from '@boom-busters/db'
import { PublishDraftSchema } from '@boom-busters/schemas'
import type { SearchPhrase } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { writeDescription } from './description-writing'
import { withTextWorld } from './publish-text.fixture'
import type { TextWorld } from './publish-text.fixture'
import { loadTextContext } from './text-context'

/** Writing and checking a description, with the model stubbed at its seam. */

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

const describeDb = requireTestDatabase() ? describe : describe.skip

type Request = { system: string; messages: { content: string }[] }
const isCheck = (request: Request) => request.system.startsWith('You check YouTube')
const sent = (request: Request) => request.messages.map((message) => message.content).join('\n')
const calls = (kind: 'check' | 'write'): Request[] =>
  callLlm.mock.calls
    .map(([request]) => request as Request)
    .filter((request) => isCheck(request) === (kind === 'check'))

/** The model: writes these openings in turn (the last again), and refuses a text holding `refuse`. */
function model(bodies: string[], refuse: { holds: string; reason: string } | null = null) {
  let written = 0
  callLlm.mockImplementation(async (request: Request) => {
    if (isCheck(request)) {
      const bad = refuse !== null && sent(request).includes(refuse.holds)
      return {
        text: JSON.stringify({
          verdicts: [{ n: 1, ok: !bad, reason: bad ? refuse!.reason : '' }],
        }),
      }
    }
    const body = bodies[Math.min(written, bodies.length - 1)]
    written += 1
    return {
      text: JSON.stringify({
        body,
        chapterGlosses: [],
        hashtags: ['#InflectionAI'],
        tags: ['ai startups', 'mustafa suleyman'],
      }),
    }
  })
}

const PHRASE: SearchPhrase = {
  keyword: 'mustafa suleyman',
  overall: 70,
  volume: 60,
  competition: 30,
  marketMonthlySearch: 14800,
  measuredAt: '2026-12-25T10:00:00.000Z',
  weak: false,
  source: 'lookup',
}
const GOOD = 'Mustafa Suleyman left Inflection AI for Microsoft after nine months.'

const load = async (type: 'master' | 'short', id: string) => {
  const loaded = await loadTextContext(type, id)
  if (!loaded.ok) throw new Error(loaded.error)
  return loaded.context
}
const film = (world: TextWorld) => load('master', world.projectId)
const draftOf = async (type: 'master' | 'short', id: string) =>
  PublishDraftSchema.parse((await getPublishRecord(db, type, id))!.metadata)
const withPhrase = (recordId: string) =>
  mergePublishMetadata(db, recordId, { searchPhrase: PHRASE })

describeDb('writing a description (decision 579)', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
  })

  it('writes once when every check passes, and records that it did', async () => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.recordId)
      model([GOOD])
      expect(await writeDescription(await film(world))).toEqual({ ok: true, problems: [] })
      expect(calls('write')).toHaveLength(1)
      expect(calls('write')[0]!.system).toContain('The words of "mustafa suleyman"')
      const draft = await draftOf('master', world.projectId)
      expect(draft.descriptionBody).toBe(GOOD)
      expect(draft.descriptionCheck).toEqual({ text: GOOD, problems: [] })
    })
  })

  it.each([
    [
      'the search phrase',
      'A founder walked out of a lab and nobody saw it coming.',
      /search phrase/,
    ],
    ['a figure', `${GOOD} It cost $77 million.`, /figure 77/],
    ['a title said again', 'Suleyman Walks Out: Mustafa Suleyman left Microsoft.', /title/],
  ])('sends a failed opening back once: %s', async (_, bad, problem) => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.recordId)
      await addTitleCandidate(db, world.recordId, { text: 'Suleyman Walks Out', origin: 'owner' })
      model([bad, GOOD])
      expect(await writeDescription(await film(world))).toEqual({ ok: true, problems: [] })
      expect(calls('write')).toHaveLength(2)
      expect(sent(calls('write')[1]!)).toContain(bad)
      expect(sent(calls('write')[1]!)).toMatch(problem)
      expect((await draftOf('master', world.projectId)).descriptionBody).toBe(GOOD)
    })
  })

  it('keeps the text and says what is wrong when the rewrite fails too', async () => {
    await withTextWorld({}, async (world) => {
      model([GOOD], { holds: 'nine months', reason: 'He left later than that.' })
      expect(await writeDescription(await film(world))).toEqual({
        ok: true,
        problems: ['He left later than that.'],
      })
      expect(calls('write')).toHaveLength(2)
      const draft = await draftOf('master', world.projectId)
      expect(draft.descriptionBody).toBe(GOOD)
      expect(draft.descriptionCheck).toEqual({
        text: GOOD,
        problems: ['He left later than that.'],
      })
    })
  })

  it('keeps the first text when the rewrite is worse', async () => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.recordId)
      const first = `${GOOD} It cost $77 million.`
      model([first, 'A founder left for $88 million.'])
      const result = await writeDescription(await film(world))
      expect(result).toMatchObject({ ok: true, problems: [expect.stringContaining('77')] })
      expect((await draftOf('master', world.projectId)).descriptionBody).toBe(first)
    })
  })

  it('never trades a missing phrase for a figure nobody researched', async () => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.recordId)
      const first = 'A founder walked out of a lab and nobody saw it coming.'
      model([first, `${GOOD} It cost $77 million.`])
      expect(await writeDescription(await film(world))).toMatchObject({
        ok: true,
        problems: [expect.stringContaining('search phrase')],
      })
      expect((await draftOf('master', world.projectId)).descriptionBody).toBe(first)
    })
  })

  it('stores nothing when the upload began while it was writing', async () => {
    await withTextWorld({}, async (world) => {
      const context = await film(world)
      model([GOOD])
      await updatePublishRecord(db, world.recordId, { status: 'uploading' })
      expect(await writeDescription(context)).toMatchObject({
        ok: false,
        error: expect.stringContaining('uploading'),
      })
      expect((await draftOf('master', world.projectId)).descriptionCheck).toBeUndefined()
    })
  })

  it("leaves the phrase out of the tags before one of the owner's", async () => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.recordId)
      const own = Array.from({ length: 25 }, (_, index) => `typedtagnumber${index + 100}ab`)
      await mergePublishMetadata(db, world.recordId, { tags: own })
      model([GOOD])
      await writeDescription(await film(world))
      const draft = await draftOf('master', world.projectId)
      expect(draft.tags.slice(0, 25)).toEqual(own)
      expect(draft.tags).not.toContain('mustafa suleyman')
    })
  })

  it('keeps the first text when the rewrite cannot be made', async () => {
    await withTextWorld({}, async (world) => {
      const first = `${GOOD} It cost $77 million.`
      model([first])
      const answer = callLlm.getMockImplementation()!
      callLlm.mockImplementation(async (request: Request) => {
        if (!isCheck(request) && calls('write').length > 1) throw new Error('over budget')
        return answer(request)
      })
      expect(await writeDescription(await film(world))).toMatchObject({ ok: true })
      expect((await draftOf('master', world.projectId)).descriptionBody).toBe(first)
    })
  })

  it('does not start a rewrite it may not have time to finish', async () => {
    await withTextWorld({}, async (world) => {
      const context = await film(world)
      model([`${GOOD} It cost $77 million.`, GOOD])
      const answer = callLlm.getMockImplementation()!
      const start = Date.now()
      let slow = 0
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => start + slow)
      callLlm.mockImplementation(async (request: Request) => {
        slow += 130_000
        return answer(request)
      })
      try {
        expect(await writeDescription(context)).toMatchObject({
          ok: true,
          problems: [expect.stringContaining('77')],
        })
      } finally {
        clock.mockRestore()
      }
      expect(calls('write')).toHaveLength(1)
    })
  })

  it('says so when the fact check cannot be read, and does not rewrite for it', async () => {
    await withTextWorld({}, async (world) => {
      model([GOOD])
      const answer = callLlm.getMockImplementation()!
      callLlm.mockImplementation(async (request: Request) =>
        isCheck(request) ? { text: 'no idea' } : answer(request),
      )
      const result = await writeDescription(await film(world))
      expect(result).toMatchObject({
        ok: true,
        problems: [expect.stringContaining('could not be fact checked')],
      })
      expect(calls('write')).toHaveLength(1)
      expect((await draftOf('master', world.projectId)).descriptionBody).toBe(GOOD)
    })
  })

  it("checks a Short's description against what the Short says", async () => {
    await withTextWorld({}, async (world) => {
      model([GOOD])
      await writeDescription(await load('short', world.shortId))
      expect(sent(calls('check')[0]!)).toContain('What this Short says:')
      expect(calls('check')[0]!.system).toContain('about something this Short does not say')
    })
  })

  it('puts the search phrase first in the tags, and replaces it when the phrase changes', async () => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.recordId)
      await mergePublishMetadata(db, world.recordId, { tags: ['my own'] })
      model([GOOD])
      await writeDescription(await film(world))
      const first = await draftOf('master', world.projectId)
      expect(first.tags.slice(0, 2)).toEqual(['mustafa suleyman', 'my own'])
      expect(first.tags.filter((tag) => tag === 'mustafa suleyman')).toHaveLength(1)

      await mergePublishMetadata(db, world.recordId, {
        searchPhrase: { ...PHRASE, keyword: 'inflection ai microsoft' },
      })
      model(['Inflection AI lost its founder to Microsoft.'])
      await writeDescription(await film(world))
      const second = await draftOf('master', world.projectId)
      expect(second.tags.slice(0, 2)).toEqual(['inflection ai microsoft', 'my own'])
    })
  })

  it("puts the search phrase first in a Short's tags too", async () => {
    await withTextWorld({}, async (world) => {
      await withPhrase(world.shortRecordId)
      await mergePublishMetadata(db, world.shortRecordId, { tags: ['whole team'] })
      model([GOOD])
      await writeDescription(await load('short', world.shortId))
      expect((await draftOf('short', world.shortId)).tags[0]).toBe('mustafa suleyman')
    })
  })

  it('marks a live video as holding text YouTube does not have, and a draft not', async () => {
    await withTextWorld({}, async (world) => {
      model([GOOD])
      await writeDescription(await film(world))
      expect((await draftOf('master', world.projectId)).youtubeTextPending).toBe(false)
      await updatePublishRecord(db, world.recordId, { status: 'live', youtubeVideoId: 'vid-1' })
      await writeDescription(await film(world))
      expect((await draftOf('master', world.projectId)).youtubeTextPending).toBe(true)
    })
  })
})
