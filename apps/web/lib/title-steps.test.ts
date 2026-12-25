// @vitest-environment node

import {
  addTitleCandidate,
  getPublishRecord,
  listTitleCandidates,
  mergePublishMetadata,
  replaceSearchCandidates,
  requireTestDatabase,
  setTitleScores,
} from '@boom-busters/db'
import { PublishDraftSchema } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { withTextWorld } from './publish-text.fixture'
import type { TextWorld } from './publish-text.fixture'
import { loadTextContext } from './text-context'
import { scoreTitles, trimTitles, writeTitles } from './title-steps'

/** Writing, checking, scoring and trimming titles, with the model and VidIQ stubbed at their seams. */

const seam = vi.hoisted(() => ({ callLlm: vi.fn(), scoreTitleList: vi.fn() }))
vi.mock('@/lib/llm', () => ({ callLlm: seam.callLlm }))
vi.mock('@/lib/title-scoring', () => ({ scoreTitleList: seam.scoreTitleList }))

const describeDb = requireTestDatabase() ? describe : describe.skip

type Request = { system: string; messages: { content: string }[] }
const isCheck = (request: Request) => request.system.startsWith('You check YouTube')
const sent = (request: Request) => request.messages.map((message) => message.content).join('\n')

/** The model: writes these titles, and refuses the ones named in `refuse`. */
function model(titles: string[], refuse: Record<string, string> = {}) {
  seam.callLlm.mockImplementation(async (request: Request) => {
    if (!isCheck(request)) return { text: JSON.stringify({ titles }) }
    const listed = [...sent(request).matchAll(/^(\d+)\. (".*")$/gm)]
    return {
      text: JSON.stringify({
        verdicts: listed.map(([, n, text]) => {
          const reason = refuse[JSON.parse(text!) as string]
          return { n: Number(n), ok: reason === undefined, reason: reason ?? '' }
        }),
      }),
    }
  })
}
const calls = (kind: 'check' | 'write'): Request[] =>
  seam.callLlm.mock.calls
    .map(([request]) => request as Request)
    .filter((request) => isCheck(request) === (kind === 'check'))

/** VidIQ: scores every title it is given, handing each over as it is bought. */
const scoring =
  (scoreOf: (index: number) => number) =>
  async (input: {
    titles: string[]
    onScored: (title: string, score: number) => Promise<void>
  }) => {
    for (const [index, title] of input.titles.entries()) {
      await input.onScored(title, scoreOf(index))
    }
    return { scores: {}, note: '' }
  }

const film = async (world: TextWorld) => {
  const loaded = await loadTextContext('master', world.projectId)
  if (!loaded.ok) throw new Error(loaded.error)
  return loaded.context
}
const short = async (world: TextWorld) => {
  const loaded = await loadTextContext('short', world.shortId)
  if (!loaded.ok) throw new Error(loaded.error)
  return loaded.context
}
const texts = async (recordId: string) =>
  (await listTitleCandidates(db, recordId)).map((row) => row.text)
const draftOf = async (world: TextWorld) =>
  PublishDraftSchema.parse((await getPublishRecord(db, 'master', world.projectId))!.metadata)

describeDb('the title steps (decision 579)', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    seam.callLlm.mockReset()
    seam.scoreTitleList.mockReset()
    seam.scoreTitleList.mockImplementation(scoring((index) => 60 + index))
  })

  it('stores only the titles that pass, and says why the others were left out', async () => {
    await withTextWorld({}, async (world) => {
      model(['Suleyman Left in 9 Months', 'Microsoft Bought Inflection', 'He Lost $77 Million'], {
        'Microsoft Bought Inflection': 'Microsoft did not buy it.',
      })
      const written = await writeTitles(await film(world), { round: 1 })
      expect(written).toMatchObject({ ok: true, refused: 2 })
      // "9" is the claims' "nine".
      expect(await texts(world.recordId)).toEqual(['Suleyman Left in 9 Months'])
      const { titlesLeftOut } = await draftOf(world)
      expect(titlesLeftOut).toContainEqual({
        text: 'Microsoft Bought Inflection',
        reason: 'Microsoft did not buy it.',
      })
      expect(titlesLeftOut.find((row) => row.text === 'He Lost $77 Million')?.reason).toContain(
        '77',
      )
      // A title already refused on its figures is not sent to the model.
      expect(sent(calls('check')[0]!)).not.toContain('$77 Million')
    })
  })

  it('keeps the old suggestions when nothing new passes', async () => {
    await withTextWorld({}, async (world) => {
      await replaceSearchCandidates(db, world.recordId, ['An earlier suggestion'])
      model(['Microsoft Bought Inflection'], { 'Microsoft Bought Inflection': 'It did not.' })
      expect(await writeTitles(await film(world), { round: 1 })).toEqual({
        ok: true,
        ids: [],
        refused: 1,
        dropped: 0,
      })
      expect(await texts(world.recordId)).toEqual(['An earlier suggestion'])
      expect((await draftOf(world)).titlesLeftOut).toHaveLength(1)
    })
  })

  it('stores nothing when the check cannot be read, and says so', async () => {
    await withTextWorld({}, async (world) => {
      seam.callLlm.mockImplementation(async (request: Request) => ({
        text: isCheck(request) ? '{"verdicts": []}' : JSON.stringify({ titles: ['A new title'] }),
      }))
      const written = await writeTitles(await film(world), { round: 1 })
      expect(written.ok).toBe(false)
      expect(await texts(world.recordId)).toEqual([])
    })
  })

  it('writes a second round from the scores and the refusals, beside the first', async () => {
    await withTextWorld({}, async (world) => {
      model(['Suleyman Left', 'Microsoft Bought It'], { 'Microsoft Bought It': 'It did not.' })
      const first = await writeTitles(await film(world), { round: 1 })
      if (!first.ok) throw new Error(first.error)
      await scoreTitles(await film(world), first.ids)

      model(['suleyman left', 'The Fee That Repaid Investors'])
      const second = await writeTitles(await film(world), { round: 2 })
      expect(second).toMatchObject({ ok: true, refused: 0 })
      const request = calls('write')[1]!
      expect(request.system).toContain('exactly 4 strings')
      expect(sent(request)).toContain('"Suleyman Left" (60 of 100)')
      expect(sent(request)).toContain('"Microsoft Bought It": It did not.')
      // The repeat is not checked, stored or counted again.
      expect(await texts(world.recordId)).toEqual([
        'Suleyman Left',
        'The Fee That Repaid Investors',
      ])
      expect((await draftOf(world)).titlesLeftOut).toHaveLength(1)
    })
  })

  it("writes and checks a Short's titles against what the Short says", async () => {
    await withTextWorld({}, async (world) => {
      model(['Suleyman Took the Whole Team'])
      await writeTitles(await short(world), { round: 1 })
      expect(sent(calls('check')[0]!)).toContain('Mustafa Suleyman took the whole team')
      expect(calls('check')[0]!.system).toContain('this Short')
      expect(await texts(world.shortRecordId)).toEqual(['Suleyman Took the Whole Team'])
    })
  })

  it('scores a film without research, once per title', async () => {
    await withTextWorld({}, async (world) => {
      const { inserted } = await replaceSearchCandidates(db, world.recordId, ['One', 'Two'])
      await setTitleScores(db, [{ id: inserted[0]!.id, text: 'One', score: 50 }], new Date())
      const note = await scoreTitles(
        await film(world),
        inserted.map((row) => row.id),
      )
      expect(note).toBe('')
      expect(seam.scoreTitleList).toHaveBeenCalledTimes(1)
      expect(seam.scoreTitleList.mock.calls[0]![0]).toMatchObject({ titles: ['Two'], type: 'long' })
    })
  })

  it('keeps the best eight, and never removes the owner’s titles', async () => {
    await withTextWorld({}, async (world) => {
      const names = Array.from({ length: 11 }, (_, i) => `Suleyman title ${'abcdefghijk'[i]}`)
      const { inserted } = await replaceSearchCandidates(db, world.recordId, names)
      await setTitleScores(
        db,
        inserted.map((row, i) => ({ id: row.id, text: row.text, score: 50 + i })),
        new Date(),
      )
      await addTitleCandidate(db, world.recordId, { text: 'My own', origin: 'owner' })
      await trimTitles(await film(world))
      const left = await texts(world.recordId)
      expect(left).toHaveLength(9)
      expect(left).toContain('My own')
      expect(left).not.toContain('Suleyman title a')
      expect(left).toContain('Suleyman title k')
    })
  })

  it("keeps a Short's saved title among its suggestions", async () => {
    await withTextWorld({}, async (world) => {
      const { inserted } = await replaceSearchCandidates(db, world.shortRecordId, [
        'Low but chosen',
        'B',
        'C',
        'D',
        'E',
      ])
      await setTitleScores(
        db,
        inserted.map((row, i) => ({ id: row.id, text: row.text, score: 10 + i })),
        new Date(),
      )
      await mergePublishMetadata(db, world.shortRecordId, { title: 'Low but chosen' })
      await trimTitles(await short(world))
      expect((await texts(world.shortRecordId)).sort()).toEqual(['C', 'D', 'E', 'Low but chosen'])
    })
  })

  it('stores each score as it is bought, so a run cut off never pays for it again', async () => {
    await withTextWorld({}, async (world) => {
      const { inserted } = await replaceSearchCandidates(db, world.recordId, ['One', 'Two'])
      const ids = inserted.map((row) => row.id)
      seam.scoreTitleList.mockImplementationOnce(
        async (input: { onScored: (title: string, score: number) => Promise<void> }) => {
          await input.onScored('One', 71)
          throw new Error('cut off')
        },
      )
      await expect(scoreTitles(await film(world), ids)).rejects.toThrow('cut off')
      await scoreTitles(await film(world), ids)
      expect(seam.scoreTitleList.mock.calls[1]![0]).toMatchObject({ titles: ['Two'] })
    })
  })

  it('does not buy a score another button has bought meanwhile', async () => {
    await withTextWorld({}, async (world) => {
      const { inserted } = await replaceSearchCandidates(db, world.recordId, ['One', 'Two'])
      const needed: boolean[] = []
      seam.scoreTitleList.mockImplementationOnce(
        async (input: { needed: (title: string) => Promise<boolean> }) => {
          await setTitleScores(db, [{ id: inserted[0]!.id, text: 'One', score: 50 }], new Date())
          needed.push(await input.needed('One'), await input.needed('Two'))
          return { scores: {}, note: '' }
        },
      )
      await scoreTitles(
        await film(world),
        inserted.map((row) => row.id),
      )
      expect(needed).toEqual([false, true])
    })
  })

  it("keeps a Short's saved title through a whole first round", async () => {
    await withTextWorld({}, async (world) => {
      await replaceSearchCandidates(db, world.shortRecordId, ['The saved one', 'Another'])
      await mergePublishMetadata(db, world.shortRecordId, { title: 'The saved one' })
      model(['Suleyman Left in 9 Months'])
      await writeTitles(await short(world), { round: 1 })
      expect(await texts(world.shortRecordId)).toEqual([
        'The saved one',
        'Suleyman Left in 9 Months',
      ])
    })
  })

  it('drops the scoring note once every title left in the list is scored', async () => {
    await withTextWorld({}, async (world) => {
      const { inserted } = await replaceSearchCandidates(
        db,
        world.recordId,
        Array.from({ length: 9 }, (_, index) => `Title ${'abcdefghi'[index]}`),
      )
      await setTitleScores(
        db,
        inserted.slice(0, 8).map((row) => ({ id: row.id, text: row.text, score: 60 })),
        new Date(),
      )
      await mergePublishMetadata(db, world.recordId, { titleScoreNote: 'The cap is reached.' })
      await trimTitles(await film(world))
      expect(await texts(world.recordId)).toHaveLength(8)
      expect((await draftOf(world)).titleScoreNote).toBe('')
    })
  })
})
