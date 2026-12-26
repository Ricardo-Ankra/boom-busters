// @vitest-environment node

import {
  addTitleCandidate,
  claimTextJob,
  chooseTitle,
  getPublishRecord,
  listPlaces,
  listTitleCandidates,
  mergePublishMetadata,
  requireTestDatabase,
  updatePublishRecord,
} from '@boom-busters/db'
import { PublishDraftSchema } from '@boom-busters/schemas'
import { InngestTestEngine } from '@inngest/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { briefWith, keywordRow, withTextWorld } from '@/lib/publish-text.fixture'
import type { TextWorld } from '@/lib/publish-text.fixture'
import { publishTextRunner } from './publish-text-runner'

/** The whole run against the test database, with the model and VidIQ stubbed at their seams. */

const seam = vi.hoisted(() => ({ callLlm: vi.fn(), scoreTitleList: vi.fn() }))
vi.mock('@/lib/llm', () => ({ callLlm: seam.callLlm }))
vi.mock('@/lib/title-scoring', () => ({ scoreTitleList: seam.scoreTitleList }))

const describeDb = requireTestDatabase() ? describe : describe.skip

type Request = { system: string; messages: { content: string }[] }
const kindOf = (request: Request) =>
  request.system.startsWith('You check YouTube')
    ? 'check'
    : request.system.startsWith('You write YouTube titles')
      ? 'titles'
      : 'description'
const kinds = () => seam.callLlm.mock.calls.map(([request]) => kindOf(request as Request))

const BODY = 'Mustafa Suleyman left Inflection AI for Microsoft nine months later.'

/** Writes `rounds` of titles in turn; passes every check unless `check` says otherwise. */
function model(rounds: string[][], check: (text: string) => boolean = () => true) {
  let round = 0
  seam.callLlm.mockImplementation(async (request: Request) => {
    const kind = kindOf(request)
    if (kind === 'titles') {
      const titles = rounds[Math.min(round, rounds.length - 1)]
      round += 1
      return { text: JSON.stringify({ titles }) }
    }
    if (kind === 'description') {
      return {
        text: JSON.stringify({ body: BODY, chapterGlosses: [], hashtags: [], tags: ['ai'] }),
      }
    }
    const listed = [...request.messages.at(-1)!.content.matchAll(/^(\d+)\. (".*")$/gm)]
    return {
      text: JSON.stringify({
        verdicts: listed.map(([, n, text]) => {
          const ok = check(JSON.parse(text!) as string)
          return { n: Number(n), ok, reason: ok ? '' : 'No claim says so.' }
        }),
      }),
    }
  })
}

const STAMP = new Date()
const event = (world: TextWorld, over: Record<string, unknown> = {}) => ({
  name: 'publish/text.requested',
  data: {
    projectId: world.projectId,
    targetType: 'master',
    targetId: world.projectId,
    requestedAt: STAMP.toISOString(),
    ...over,
  },
})
const run = (data: ReturnType<typeof event>) =>
  new InngestTestEngine({ function: publishTextRunner }).execute({ events: [data] })
const draftOf = async (type: 'master' | 'short', id: string) =>
  PublishDraftSchema.parse((await getPublishRecord(db, type, id))!.metadata)
const RESEARCH = briefWith(keywordRow('mustafa suleyman'))

describeDb('publish-text-runner (decision 579)', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    seam.callLlm.mockReset()
    seam.scoreTitleList.mockReset()
    seam.scoreTitleList.mockImplementation(
      async (input: {
        titles: string[]
        onScored: (title: string, score: number) => Promise<void>
      }) => {
        for (const [index, title] of input.titles.entries()) await input.onScored(title, 60 + index)
        return { scores: {}, note: '' }
      },
    )
  })

  it('finds the phrase, writes and scores two rounds of titles, then the description', async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([
        ['Suleyman Left', 'Suleyman Took the Team'],
        ['What Microsoft Paid', 'The Suleyman Exit'],
      ])
      await claimTextJob(db, world.recordId, STAMP, 'x')
      const { result } = await run(event(world))
      expect(result).toEqual({ problems: 0 })
      expect(kinds()).toEqual(['titles', 'check', 'titles', 'check', 'description', 'check'])
      const titles = await listTitleCandidates(db, world.recordId)
      expect(titles).toHaveLength(4)
      expect(titles.every((title) => title.score !== null)).toBe(true)
      const draft = await draftOf('master', world.projectId)
      expect(draft).toMatchObject({
        searchPhrase: { keyword: 'mustafa suleyman', source: 'research' },
        descriptionBody: BODY,
        textJob: { state: 'done', error: '' },
      })
      expect(draft.tags[0]).toBe('mustafa suleyman')
      // The chosen titles wait for their pictures, so none is on the video yet.
      expect(draft.title).toBeUndefined()
    })
  })

  it('still writes the text when VidIQ cannot score, and does not write a second round', async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([['Suleyman Left', 'Suleyman Took the Team']])
      seam.scoreTitleList.mockResolvedValue({ scores: {}, note: 'VidIQ did not score: capped' })
      await claimTextJob(db, world.recordId, STAMP, 'x')
      await run(event(world))
      expect(kinds().filter((kind) => kind === 'titles')).toHaveLength(1)
      expect(await listTitleCandidates(db, world.recordId)).toHaveLength(2)
      const draft = await draftOf('master', world.projectId)
      expect(draft.descriptionBody).toBe(BODY)
      expect(draft.titleScoreNote).toBe('VidIQ did not score: capped')
    })
  })

  it('writes the description when the titles could not be written, and says what failed', async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([['Suleyman Left']])
      const answer = seam.callLlm.getMockImplementation()!
      seam.callLlm.mockImplementation(async (request: Request) => {
        if (kindOf(request) === 'titles') throw new Error('the model is down')
        return answer(request)
      })
      await claimTextJob(db, world.recordId, STAMP, 'x')
      await run(event(world))
      const draft = await draftOf('master', world.projectId)
      expect(draft.descriptionBody).toBe(BODY)
      expect(draft.textJob).toMatchObject({
        state: 'failed',
        error: expect.stringContaining('the model is down'),
      })
    })
  })

  it('replaces the old suggestions from the second round when the first left nothing', async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([['Microsoft Bought It'], ['Suleyman Left']], (text) => text !== 'Microsoft Bought It')
      await claimTextJob(db, world.recordId, STAMP, 'x')
      await run(event(world))
      expect((await listTitleCandidates(db, world.recordId)).map((row) => row.text)).toEqual([
        'Suleyman Left',
      ])
      expect((await draftOf('master', world.projectId)).titlesLeftOut).toHaveLength(1)
    })
  })

  it("keeps a Short's best three, and leaves a scheduled Short's titles alone", async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      const short = event(world, { targetType: 'short', targetId: world.shortId })
      model([
        ['Suleyman a', 'Suleyman b', 'Suleyman c'],
        ['Suleyman d', 'Suleyman e'],
      ])
      await claimTextJob(db, world.shortRecordId, STAMP, 'x')
      await run(short)
      expect(await listTitleCandidates(db, world.shortRecordId)).toHaveLength(3)

      await updatePublishRecord(db, world.shortRecordId, { status: 'scheduled' })
      await claimTextJob(db, world.shortRecordId, new Date(STAMP.getTime() + 1), 'x')
      seam.callLlm.mockClear()
      await run(
        event(world, {
          targetType: 'short',
          targetId: world.shortId,
          requestedAt: new Date(STAMP.getTime() + 1).toISOString(),
        }),
      )
      expect(kinds()).toEqual(['description', 'check'])
    })
  })

  it('does nothing once a newer run holds the record', async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([['Suleyman Left']])
      await claimTextJob(db, world.recordId, new Date(STAMP.getTime() + 5), 'x')
      const { result } = await run(event(world))
      expect(result).toEqual({ stopped: 'phrase' })
      expect(seam.callLlm).not.toHaveBeenCalled()
    })
  })

  it('a dead run says why, and a newer one is not touched by it', async () => {
    await withTextWorld({}, async (world) => {
      const { onFailure } = (
        publishTextRunner as unknown as { opts: { onFailure: (ctx: unknown) => Promise<void> } }
      ).opts
      const dead = (requestedAt: string) => ({
        event: {
          data: {
            error: { message: 'timed out' },
            event: { data: event(world, { requestedAt }).data },
          },
        },
      })
      await claimTextJob(db, world.recordId, STAMP, 'x')
      await onFailure(dead(new Date(STAMP.getTime() - 1).toISOString()))
      expect((await draftOf('master', world.projectId)).textJob?.state).toBe('running')
      await onFailure(dead(STAMP.toISOString()))
      expect((await draftOf('master', world.projectId)).textJob).toMatchObject({
        state: 'failed',
        error: 'timed out',
      })
    })
  })

  it("keeps a Short's saved title and own phrase through a run", async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([['Suleyman Left']])
      const own = {
        keyword: 'inflection ai',
        overall: 40,
        volume: null,
        competition: null,
        marketMonthlySearch: null,
        measuredAt: STAMP.toISOString(),
        weak: true,
        source: 'owner' as const,
      }
      await mergePublishMetadata(db, world.shortRecordId, { title: 'My title', searchPhrase: own })
      await claimTextJob(db, world.shortRecordId, STAMP, 'x')
      await run(event(world, { targetType: 'short', targetId: world.shortId }))
      expect(await draftOf('short', world.shortId)).toMatchObject({
        title: 'My title',
        searchPhrase: own,
      })
    })
  })

  it('a full run chooses the best three for a film with nothing chosen', async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      model([
        ['Suleyman a', 'Suleyman b'],
        ['Suleyman c', 'Suleyman d'],
      ])
      await claimTextJob(db, world.recordId, STAMP, 'x')
      await run(event(world))
      const titles = await listTitleCandidates(db, world.recordId)
      const best = [...titles].sort((a, b) => b.score! - a.score!).slice(0, 3)
      const chosen = (await listPlaces(db, world.recordId)).map((place) => place.titleId)
      expect(chosen).toHaveLength(3)
      expect(chosen.map((id) => titles.find((t) => t.id === id)!.score)).toEqual(
        best.map((t) => t.score),
      )
    })
  })

  it("a full run leaves the owner's choice alone", async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      const mine = await addTitleCandidate(db, world.recordId, { text: 'Mine', origin: 'owner' })
      if (!mine.ok) throw new Error('setup failed')
      await chooseTitle(db, world.recordId, mine.row.id)
      model([['Suleyman a', 'Suleyman b']])
      await claimTextJob(db, world.recordId, STAMP, 'x')
      await run(event(world))
      expect((await listPlaces(db, world.recordId)).map((p) => p.titleId)).toEqual([mine.row.id])
    })
  })

  it("a full run chooses a Short's best title, and keeps a saved one", async () => {
    await withTextWorld({ brief: RESEARCH }, async (world) => {
      const again = new Date(STAMP.getTime() + 1)
      const short = (requestedAt: Date) =>
        event(world, {
          targetType: 'short',
          targetId: world.shortId,
          requestedAt: requestedAt.toISOString(),
        })
      model([['Suleyman a', 'Suleyman b', 'Suleyman c']])
      await claimTextJob(db, world.shortRecordId, STAMP, 'x')
      await run(short(STAMP))
      expect((await draftOf('short', world.shortId)).title).toBe('Suleyman c')

      model([['Suleyman d', 'Suleyman e', 'Suleyman f']])
      await claimTextJob(db, world.shortRecordId, again, 'x')
      await run(short(again))
      expect((await draftOf('short', world.shortId)).title).toBe('Suleyman c')
    })
  })
})
