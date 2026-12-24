import { ensureFirstChannel } from './channels'
import {
  newId,
  type DirectorsBook,
  type ShotBrief,
  type SlotCandidate,
} from '@boom-busters/schemas'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createCase, truncateCases } from './cases'
import { createDb } from './client'
import {
  backdateProject,
  createProjectFromCase,
  getProject,
  releaseVisualsJob,
  setProjectDirection,
  setVisualsJob,
} from './projects'
import { createScriptVersion, saveChapter } from './scripts'
import { shotSlots } from './schema'
import { requireTestDatabase } from './test-database'
import {
  chooseSlotCandidate,
  clearProjectJobs,
  copyReusedShots,
  fillPlannedDesigns,
  getAsset,
  getShotSlot,
  linkSlotReuse,
  saveUploadDetails,
  listShotSlots,
  listSlotDependants,
  markUndesignedGraphics,
  releaseSlotJob,
  replaceShotList,
  replaceStretch,
  retypeShotSlot,
  setSlotJob,
  setSlotRefusal,
  setSlotResolution,
  setSlotRetype,
  setSlotRoute,
  shotBriefHash,
  shotSlotStatuses,
  slotNeedsResolution,
  unlinkSlotReuse,
  updateSlotBrief,
  upsertAssetByHash,
} from './visuals'

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('shot slots', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  let projectId = ''
  let chapterA = ''
  let chapterB = ''

  /**
   * The snapshot a resolved outcome carries (decision 264): the slot as the
   * resolver read it before it went to work. Read from the row here, the way
   * every production caller does.
   */
  async function answering(slotId: string): Promise<{ brief: unknown; route: unknown }> {
    const row = (await getShotSlot(db, slotId))!
    return { brief: row.brief, route: row.route }
  }

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  beforeEach(async () => {
    await truncateCases(db)
    const source = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Wirecard',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: source.id, title: 'Wirecard' })
    projectId = project.id
    const script = await createScriptVersion(db, projectId)
    // Chapter B saved FIRST so listing order provably follows chapter index,
    // not insertion order or ULID order.
    chapterB = (
      await saveChapter(db, {
        scriptId: script.id,
        index: 1,
        title: 'The collapse',
        contentMd: 'Second chapter.',
        estRuntimeSec: 30,
      })
    ).id
    chapterA = (
      await saveChapter(db, {
        scriptId: script.id,
        index: 0,
        title: 'The audit',
        contentMd: 'First chapter.',
        estRuntimeSec: 30,
      })
    ).id
  })

  const stockBrief: ShotBrief = {
    type: 'stock',
    coversText: 'By June, the auditors could not find the money.',
    description: 'Deserted open-plan office at dusk.',
    motion: { kind: 'static' },
    transition: 'cut',
    query: 'empty office dusk',
    rejectionCriteria: [],
  }

  const graphicBrief: ShotBrief = {
    type: 'graphic',
    coversText: 'It raised four billion dollars.',
    description: 'A single heading on the left of the grid.',
    motion: { kind: 'static' },
    transition: 'cut',
    shotSize: 'graphic',
    scene: {
      elements: [
        {
          kind: 'text',
          id: 't1',
          cell: { col: 0, row: 0, colSpan: 6, rowSpan: 3 },
          enter: { kind: 'fade', atMs: 0 },
          content: 'Raised',
          role: 'heading',
          color: 'textPrimary',
          align: 'start',
        },
      ],
    },
  }

  function slots() {
    return [
      {
        chapterId: chapterB,
        index: 0,
        type: 'stock' as const,
        brief: stockBrief,
        startMs: 0,
        durationMs: 8000,
      },
      {
        chapterId: chapterA,
        index: 0,
        type: 'stock' as const,
        brief: stockBrief,
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapterA,
        index: 1,
        type: 'stock' as const,
        brief: stockBrief,
        startMs: 6000,
        durationMs: 5000,
      },
    ]
  }

  const candidate = (id: string, extra: Partial<SlotCandidate> = {}): SlotCandidate => ({
    id,
    provider: 'pexels',
    kind: 'image',
    sourceUrl: `https://images.pexels.com/${id}.jpg`,
    licence: 'Pexels License',
    ...extra,
  })

  it('lists the board in script order — chapter index, then slot index', async () => {
    await replaceShotList(db, projectId, slots())
    const board = await listShotSlots(db, projectId)

    expect(board.map((slot) => [slot.chapterIndex, slot.index])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ])
    expect(board[0]?.chapterTitle).toBe('The audit')
    expect(board.every((slot) => slot.status === 'unresolved')).toBe(true)
  })

  describe('the graphics sweep (decision 510)', () => {
    const plain = { ...graphicBrief, scene: undefined } as unknown as ShotBrief
    const designed = {
      ...plain,
      code: { version: 1, source: 'a', compiled: 'a', title: 'A' },
    } as unknown as ShotBrief
    const refused = { ...plain, designIssue: 'the designer failed' } as unknown as ShotBrief
    const planned = () => [
      {
        chapterId: chapterA,
        index: 0,
        type: 'graphic' as const,
        brief: plain,
        startMs: 0,
        durationMs: 6000,
      },
      {
        chapterId: chapterA,
        index: 1,
        type: 'graphic' as const,
        brief: plain,
        startMs: 6000,
        durationMs: 5000,
      },
      {
        chapterId: chapterB,
        index: 0,
        type: 'stock' as const,
        brief: stockBrief,
        startMs: 0,
        durationMs: 8000,
      },
    ]

    it('fills each design onto the slot that still holds the brief planned there', async () => {
      const rows = planned()
      await replaceShotList(db, projectId, rows)

      const first = await fillPlannedDesigns(db, projectId, rows, [
        { brief: designed },
        { brief: refused },
        // No outcome on it: nothing to write.
        { brief: stockBrief },
      ])
      expect(first).toBe(2)

      // A replay over a plan already filled writes nothing.
      const again = await fillPlannedDesigns(db, projectId, rows, [
        { brief: refused },
        { brief: designed },
        { brief: stockBrief },
      ])
      expect(again).toBe(0)

      const board = await listShotSlots(db, projectId)
      expect(board[0]?.brief).toMatchObject({ code: { source: 'a' } })
      expect(board[1]?.brief).toMatchObject({ designIssue: 'the designer failed' })
      expect(board[2]?.brief).toEqual(stockBrief)
    })

    it('leaves a slot whose brief changed since it was planned', async () => {
      const rows = planned()
      await replaceShotList(db, projectId, rows)
      const [moved] = await listShotSlots(db, projectId)
      // A stretch re-plan put a different plain graphic at this index.
      const other = { ...plain, coversText: 'A sentence the stretch re-plan wrote.' }
      await db
        .update(shotSlots)
        .set({ brief: other as unknown as Record<string, unknown> })
        .where(eq(shotSlots.id, moved!.id))

      const written = await fillPlannedDesigns(db, projectId, rows.slice(0, 1), [
        { brief: designed },
      ])
      expect(written).toBe(0)
      expect((await getShotSlot(db, moved!.id))?.brief).toEqual(other)
    })

    it('refuses rows that do not line up', async () => {
      await expect(fillPlannedDesigns(db, projectId, planned(), [])).rejects.toThrow(
        /3 planned rows, 0 designed/,
      )
    })

    it('marks only graphics and charts with no design, no reason and no scene', async () => {
      const scened = graphicBrief
      await replaceShotList(db, projectId, [
        ...planned(),
        {
          chapterId: chapterB,
          index: 1,
          type: 'graphic',
          brief: scened,
          startMs: 8000,
          durationMs: 4000,
        },
        {
          chapterId: chapterB,
          index: 2,
          type: 'graphic',
          brief: designed,
          startMs: 12000,
          durationMs: 4000,
        },
      ])

      expect(await markUndesignedGraphics(db, projectId, 'the run ended')).toBe(2)

      const board = await listShotSlots(db, projectId)
      expect(board.map((slot) => (slot.brief as { designIssue?: string }).designIssue)).toEqual([
        'the run ended',
        'the run ended',
        undefined,
        undefined,
        undefined,
      ])
      expect(await markUndesignedGraphics(db, projectId, 'again')).toBe(0)
    })

    it('with createdSince, leaves slots created before it alone (decision 529)', async () => {
      await replaceShotList(db, projectId, planned())
      const later = new Date(Date.now() + 60_000)
      expect(
        await markUndesignedGraphics(db, projectId, 'the run ended', { createdSince: later }),
      ).toBe(0)
      const earlier = new Date(Date.now() - 60_000)
      expect(
        await markUndesignedGraphics(db, projectId, 'the run ended', { createdSince: earlier }),
      ).toBe(2)
    })
  })

  it('replaces the whole board on a re-run, never interleaving plans', async () => {
    await replaceShotList(db, projectId, slots())
    await replaceShotList(db, projectId, [
      {
        chapterId: chapterA,
        index: 0,
        type: 'still',
        brief: stockBrief,
        startMs: 0,
        durationMs: 4000,
      },
    ])

    const board = await listShotSlots(db, projectId)
    expect(board).toHaveLength(1)
    expect(board[0]?.type).toBe('still')
  })

  it('lets two writers of one board finish one after the other (2026-12-17)', async () => {
    await replaceShotList(db, projectId, slots())
    await Promise.all([
      replaceShotList(db, projectId, slots()),
      replaceShotList(db, projectId, slots()),
    ])
    expect(await listShotSlots(db, projectId)).toHaveLength(slots().length)
  })

  it('leaves the chapters it is told to keep exactly as they were (2026-12-17)', async () => {
    await replaceShotList(db, projectId, slots())
    const keptBefore = (await listShotSlots(db, projectId)).filter(
      (slot) => slot.chapterId === chapterA,
    )
    await replaceShotList(
      db,
      projectId,
      [
        {
          chapterId: chapterB,
          index: 0,
          type: 'still',
          brief: stockBrief,
          startMs: 0,
          durationMs: 4000,
        },
      ],
      { keepChapterIds: [chapterA] },
    )

    const board = await listShotSlots(db, projectId)
    expect(board.filter((slot) => slot.chapterId === chapterA)).toEqual(keptBefore)
    expect(board.filter((slot) => slot.chapterId === chapterB).map((slot) => slot.type)).toEqual([
      'still',
    ])
  })

  it('round-trips a graphic slot, scene and all (decision 268)', async () => {
    await replaceShotList(db, projectId, [
      {
        chapterId: chapterA,
        index: 0,
        type: 'graphic' as const,
        brief: graphicBrief,
        startMs: 0,
        durationMs: 5000,
      },
    ])

    const board = await listShotSlots(db, projectId)
    expect(board).toHaveLength(1)
    expect(board[0]?.type).toBe('graphic')
    expect(board[0]?.brief).toEqual(graphicBrief)

    const stored = await getShotSlot(db, board[0]!.id)
    expect(stored?.type).toBe('graphic')
    expect(stored?.brief).toEqual(graphicBrief)
  })

  it('stores a resolution: candidates, status, and the chosen flag', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)

    await setSlotResolution(db, slot!.id, {
      candidates: [candidate('a1', { score: 90, chosen: true }), candidate('b2', { score: 40 })],
      status: 'resolved',
      answered: await answering(slot!.id),
    })

    const stored = await getShotSlot(db, slot!.id)
    expect(stored?.status).toBe('resolved')
    const stateful = stored?.candidates as unknown as SlotCandidate[]
    expect(stateful.find((entry) => entry.chosen)?.id).toBe('a1')
  })

  it('swaps the choice with one call and keeps exactly one candidate chosen', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)
    await setSlotResolution(db, slot!.id, {
      candidates: [candidate('a1', { chosen: true }), candidate('b2')],
      status: 'resolved',
      answered: await answering(slot!.id),
    })

    const updated = await chooseSlotCandidate(db, slot!.id, 'b2')
    const stateful = updated?.candidates as unknown as SlotCandidate[]
    expect(stateful.filter((entry) => entry.chosen).map((entry) => entry.id)).toEqual(['b2'])
  })

  it('refuses to choose a candidate the slot does not hold', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)
    expect(await chooseSlotCandidate(db, slot!.id, 'nope')).toBeUndefined()
  })

  it('re-opens a slot when its brief is edited, keeping the stale candidates visible', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)
    await setSlotResolution(db, slot!.id, {
      candidates: [candidate('a1', { chosen: true })],
      status: 'resolved',
      answered: await answering(slot!.id),
    })

    await updateSlotBrief(db, slot!.id, { ...stockBrief, query: 'abandoned trading floor' })

    const stored = await getShotSlot(db, slot!.id)
    expect(stored?.status).toBe('unresolved')
    expect((stored?.brief as { query?: string }).query).toBe('abandoned trading floor')
    expect(stored?.candidates).toHaveLength(1)
  })

  it('stores a refusal, and a brief edit clears it (decision 252)', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)
    await setSlotRefusal(db, slot!.id, {
      reason: 'google: SAFETY',
      at: new Date().toISOString(),
    })
    expect((await getShotSlot(db, slot!.id))?.refusal).toMatchObject({ reason: 'google: SAFETY' })

    await updateSlotBrief(db, slot!.id, { ...stockBrief, query: 'the empty podium' })
    expect((await getShotSlot(db, slot!.id))?.refusal).toBeNull()
  })

  it('stores, replaces and clears the Director’s Book on the project (decision 252)', async () => {
    const book: DirectorsBook = {
      visualThesis: 'Solid from the street, hollow inside.',
      eraLocks: [{ span: '2011 to 2020', rules: 'flat screens, glass offices' }],
      palette: { accent: '#c9a227', temperature: 'cold', note: 'gold on money only' },
      motifs: ['dark glass', 'empty chairs', 'pages under lamplight'],
      anchorObject: 'a bound annual report',
      neverShow: [],
      principals: [],
      characters: [],
      locations: [],
      chapters: [
        {
          chapter: 1,
          dominantShotFamily: 'environment',
          moodShift: 'confident to uneasy',
          keyImage: 'the empty stage',
        },
      ],
      finalImage: 'one lit floor at night',
    }
    await setProjectDirection(db, projectId, book)
    expect((await getProject(db, projectId))?.direction).toMatchObject({ motifs: book.motifs })

    await setProjectDirection(db, projectId, null)
    expect((await getProject(db, projectId))?.direction).toBeNull()
  })

  it('counts statuses without loading briefs', async () => {
    await replaceShotList(db, projectId, slots())
    const board = await listShotSlots(db, projectId)
    await setSlotResolution(db, board[0]!.id, { candidates: [], status: 'placeholder' })

    const statuses = await shotSlotStatuses(db, projectId)
    expect(statuses.filter((row) => row.status === 'placeholder')).toHaveLength(1)
    expect(statuses.filter((row) => row.status === 'unresolved')).toHaveLength(2)
  })

  it('stamps, replaces and clears a re-type state', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)

    await setSlotRetype(db, slot!.id, { state: 'drafting', target: 'chart' })
    expect((await getShotSlot(db, slot!.id))?.retype).toEqual({
      state: 'drafting',
      target: 'chart',
    })

    await setSlotRetype(db, slot!.id, {
      state: 'refused',
      target: 'chart',
      reason: 'No usable numbers in the claims.',
    })
    expect((await getShotSlot(db, slot!.id))?.retype).toMatchObject({ state: 'refused' })

    await setSlotRetype(db, slot!.id, null)
    expect((await getShotSlot(db, slot!.id))?.retype).toBeNull()
  })

  it('a re-type clears the pending state along with the old resolution', async () => {
    await replaceShotList(db, projectId, slots())
    const [slot] = await listShotSlots(db, projectId)
    await setSlotResolution(db, slot!.id, {
      candidates: [candidate('a1', { chosen: true })],
      status: 'resolved',
      answered: await answering(slot!.id),
    })
    await setSlotRetype(db, slot!.id, { state: 'drafting', target: 'still' })

    await retypeShotSlot(db, slot!.id, 'still', {
      type: 'still',
      coversText: stockBrief.coversText,
      description: stockBrief.description,
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: 'Deserted office at dusk, painterly.',
    })

    const stored = await getShotSlot(db, slot!.id)
    expect(stored?.type).toBe('still')
    expect(stored?.status).toBe('unresolved')
    expect(stored?.candidates).toEqual([])
    expect(stored?.chosenAssetId).toBeNull()
    expect(stored?.resolvedBriefHash).toBeNull()
    // The write IS the pending re-type's answer — nothing left to show.
    expect(stored?.retype).toBeNull()
  })

  describe('reusing a shot (decision 261)', () => {
    const stillBrief: ShotBrief = {
      type: 'still',
      coversText: 'Braun stood at the podium.',
      description: 'A podium, one light.',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: 'Markus Braun at a podium, 35mm.',
      depicts: ['Markus Braun'],
    }

    async function twoSlots() {
      await replaceShotList(db, projectId, slots())
      const [source, dependant] = await listShotSlots(db, projectId)
      return { source: source!, dependant: dependant! }
    }

    it('links before Fetch, and the fetch guard owes the linked slot nothing', async () => {
      const { source, dependant } = await twoSlots()
      expect(await linkSlotReuse(db, dependant.id, source.id)).toEqual({ copied: false })
      const linked = (await getShotSlot(db, dependant.id))!
      expect(linked.reuseOfSlotId).toBe(source.id)
      expect(linked.status).toBe('unresolved')
      expect(linked.candidates).toEqual([])
      expect(slotNeedsResolution(linked)).toBe(false)
    })

    it('copies the source’s chosen shot after the pass, once, pointing at its asset', async () => {
      const { source, dependant } = await twoSlots()
      await linkSlotReuse(db, dependant.id, source.id)
      const asset = await upsertAssetByHash(db, {
        kind: 'image',
        r2Key: 'boom-busters/stills/p1.png',
        licence: 'Generated',
        contentHash: 'c'.repeat(64),
      })
      await setSlotResolution(db, source.id, {
        candidates: [
          candidate('p1', { chosen: true, assetId: asset.id, score: 91, scoreReason: 'fits' }),
          candidate('p2'),
        ],
        status: 'resolved',
        chosenAssetId: asset.id,
        answered: await answering(source.id),
      })

      expect(await copyReusedShots(db, projectId)).toEqual({ copied: 1, placeholders: 0 })
      const after = (await getShotSlot(db, dependant.id))!
      expect(after.status).toBe('resolved')
      expect(after.chosenAssetId).toBe(asset.id)
      expect(after.resolvedBriefHash).toBe(shotBriefHash(after.brief))
      const [copy, ...rest] = after.candidates as unknown as SlotCandidate[]
      expect(rest).toEqual([])
      expect(copy).toMatchObject({
        id: 'p1',
        chosen: true,
        assetId: asset.id,
        reusedFrom: { slotId: source.id },
      })
      // The score was against the source's brief, so it does not travel.
      expect(copy?.score).toBeUndefined()
      // Idempotent: a second pass leaves the copy alone.
      expect(await copyReusedShots(db, projectId)).toEqual({ copied: 0, placeholders: 0 })
    })

    it('carries who a reused still depicts, for the altered-content label', async () => {
      const { source, dependant } = await twoSlots()
      await retypeShotSlot(db, source.id, 'still', stillBrief)
      await setSlotResolution(db, source.id, {
        candidates: [candidate('g1', { provider: 'google', chosen: true })],
        status: 'resolved',
        answered: await answering(source.id),
      })
      expect(await linkSlotReuse(db, dependant.id, source.id, 'g1')).toEqual({ copied: true })
      const [copy] = (await getShotSlot(db, dependant.id))!.candidates as unknown as SlotCandidate[]
      expect(copy?.reusedFrom).toEqual({ slotId: source.id, depicts: ['Markus Braun'] })
    })

    it('saves an upload’s rights on every slot that shows it, and its sound on one (decision 572)', async () => {
      const { source, dependant } = await twoSlots()
      await setSlotResolution(db, source.id, {
        candidates: [
          candidate('u1', {
            provider: 'upload',
            kind: 'video',
            chosen: true,
            sound: { fromMs: 0, durationMs: 5_000 },
          }),
          candidate('p2'),
        ],
        status: 'resolved',
        answered: await answering(source.id),
      })
      await linkSlotReuse(db, dependant.id, source.id, 'u1')
      const held = async (id: string) =>
        (await getShotSlot(db, id))!.candidates as unknown as SlotCandidate[]
      // A reused clip is silent: it was heard where it was first shown.
      expect((await held(dependant.id))[0]?.sound).toBeUndefined()
      const missing = async () =>
        (await shotSlotStatuses(db, projectId)).filter((slot) => slot.rightsMissing).length
      expect(await missing()).toBe(2)

      const rights = {
        basis: 'press' as const,
        sourceUrl: 'https://example.com/p',
        owner: 'Mistral AI',
      }
      const sound = { fromMs: 1_000, durationMs: 6_000 }
      await saveUploadDetails(db, source.id, 'u1', { rights, sound })
      expect((await held(source.id))[0]).toMatchObject({ rights, sound, chosen: true })
      expect((await held(source.id))[1]?.rights).toBeUndefined()
      expect((await held(dependant.id))[0]).toMatchObject({ rights })
      expect((await held(dependant.id))[0]?.sound).toBeUndefined()
      expect(await missing()).toBe(0)

      await saveUploadDetails(db, source.id, 'u1', { rights, sound: null })
      expect((await held(source.id))[0]?.sound).toBeUndefined()
      // Only an upload has rights to record.
      expect(await saveUploadDetails(db, source.id, 'p2', { rights, sound: null })).toBeUndefined()
    })

    it('leaves a dependant a placeholder when its source has nothing chosen', async () => {
      const { source, dependant } = await twoSlots()
      await linkSlotReuse(db, dependant.id, source.id)
      await setSlotResolution(db, source.id, { candidates: [], status: 'placeholder' })
      expect(await copyReusedShots(db, projectId)).toEqual({ copied: 0, placeholders: 1 })
      expect((await getShotSlot(db, dependant.id))?.status).toBe('placeholder')
    })

    it('copies at once when a candidate is named, and refuses one the source does not hold', async () => {
      const { source, dependant } = await twoSlots()
      await setSlotResolution(db, source.id, {
        candidates: [candidate('p1', { chosen: true }), candidate('p2')],
        status: 'resolved',
        answered: await answering(source.id),
      })
      expect(await linkSlotReuse(db, dependant.id, source.id, 'nope')).toBeNull()
      expect(await linkSlotReuse(db, dependant.id, source.id, 'p2')).toEqual({ copied: true })
      const after = (await getShotSlot(db, dependant.id))!
      expect(after.status).toBe('resolved')
      expect((after.candidates as unknown as SlotCandidate[])[0]).toMatchObject({
        id: 'p2',
        chosen: true,
        reusedFrom: { slotId: source.id },
      })
    })

    it('a brief edit keeps a linked slot resolved, and still re-opens an ordinary one', async () => {
      const { source, dependant } = await twoSlots()
      await setSlotResolution(db, source.id, {
        candidates: [candidate('p1', { chosen: true })],
        status: 'resolved',
        answered: await answering(source.id),
      })
      await linkSlotReuse(db, dependant.id, source.id, 'p1')
      await updateSlotBrief(db, dependant.id, { ...stockBrief, description: 'new words' })
      await updateSlotBrief(db, source.id, { ...stockBrief, description: 'new words' })
      expect((await getShotSlot(db, dependant.id))?.status).toBe('resolved')
      expect((await getShotSlot(db, source.id))?.status).toBe('unresolved')
    })

    it('fills a two-step chain in one pass, whatever order the rows arrive in', async () => {
      await replaceShotList(db, projectId, slots())
      const [a, b, c] = await listShotSlots(db, projectId)
      await setSlotResolution(db, c!.id, {
        candidates: [candidate('p1', { chosen: true })],
        status: 'resolved',
        answered: await answering(c!.id),
      })
      // Built directly, past the action layer's refusal, so the write is
      // proved right on its own.
      await linkSlotReuse(db, b!.id, a!.id)
      await linkSlotReuse(db, a!.id, c!.id)

      expect(await copyReusedShots(db, projectId)).toEqual({ copied: 2, placeholders: 0 })
      for (const id of [a!.id, b!.id]) {
        const row = (await getShotSlot(db, id))!
        expect(row.status).toBe('resolved')
        expect((row.candidates as unknown as SlotCandidate[])[0]).toMatchObject({
          id: 'p1',
          chosen: true,
        })
      }
      expect(await listSlotDependants(db, a!.id)).toHaveLength(1)
      expect(await listSlotDependants(db, b!.id)).toHaveLength(0)
    })

    it('unlinking gives the slot its own fetch back', async () => {
      const { source, dependant } = await twoSlots()
      await setSlotResolution(db, source.id, {
        candidates: [candidate('p1', { chosen: true })],
        status: 'resolved',
        answered: await answering(source.id),
      })
      await linkSlotReuse(db, dependant.id, source.id, 'p1')
      await unlinkSlotReuse(db, dependant.id)
      const after = (await getShotSlot(db, dependant.id))!
      expect(after).toMatchObject({
        reuseOfSlotId: null,
        status: 'unresolved',
        chosenAssetId: null,
        resolvedBriefHash: null,
        candidates: [],
      })
      expect(slotNeedsResolution(after)).toBe(true)
    })
  })

  async function onlySlot() {
    await replaceShotList(db, projectId, [
      {
        chapterId: chapterA,
        index: 0,
        type: 'still' as const,
        brief: {
          type: 'still',
          coversText: stockBrief.coversText,
          description: stockBrief.description,
          motion: { kind: 'static' },
          transition: 'cut',
          prompt: 'Deserted office at dusk, painterly.',
        },
        startMs: 0,
        durationMs: 6000,
      },
    ])
    const [slot] = await listShotSlots(db, projectId)
    return slot!
  }

  describe('the route a slot generates on', () => {
    it('changing the route makes a resolved slot owe work again', async () => {
      const slot = await onlySlot()
      await setSlotResolution(db, slot.id, {
        status: 'resolved',
        candidates: [],
        answered: await answering(slot.id),
      })
      expect(slotNeedsResolution((await getShotSlot(db, slot.id))!)).toBe(false)

      await setSlotRoute(db, slot.id, { provider: 'google', model: 'gemini-3-pro-image' })
      expect(slotNeedsResolution((await getShotSlot(db, slot.id))!)).toBe(true)
    })

    it('clearing the route back to null makes it owe work again too', async () => {
      const slot = await onlySlot()
      await setSlotRoute(db, slot.id, { provider: 'google', model: 'gemini-3-pro-image' })
      await setSlotResolution(db, slot.id, {
        status: 'resolved',
        candidates: [],
        answered: await answering(slot.id),
      })
      expect(slotNeedsResolution((await getShotSlot(db, slot.id))!)).toBe(false)

      await setSlotRoute(db, slot.id, null)
      expect(slotNeedsResolution((await getShotSlot(db, slot.id))!)).toBe(true)
    })

    it('a brief edit leaves the route alone', async () => {
      const slot = await onlySlot()
      const route = { provider: 'google' as const, model: 'gemini-3-pro-image' }
      await setSlotRoute(db, slot.id, route)
      await updateSlotBrief(db, slot.id, { ...(slot.brief as ShotBrief), description: 'new words' })
      expect((await getShotSlot(db, slot.id))?.route).toEqual(route)
    })

    it('a resolve that answers an older brief leaves the slot owing work', async () => {
      // The snapshot is the caller's, not the row's (decision 264): a brief
      // edited while the candidates were being fetched must not be stamped
      // as answered by a fetch that never saw it.
      const slot = await onlySlot()
      const answeredBefore = await answering(slot.id)
      await updateSlotBrief(db, slot.id, {
        ...(slot.brief as ShotBrief),
        description: 'the owner changed it mid-fetch',
      })

      await setSlotResolution(db, slot.id, {
        status: 'resolved',
        candidates: [],
        answered: answeredBefore,
      })
      expect(slotNeedsResolution((await getShotSlot(db, slot.id))!)).toBe(true)
    })

    it('a slot with no route hashes exactly as it did before routes existed', () => {
      const brief = { type: 'still', prompt: 'p' }
      expect(shotBriefHash(brief)).toBe(shotBriefHash(brief, null))
      expect(shotBriefHash(brief)).not.toBe(
        shotBriefHash(brief, { provider: 'google', model: 'gemini-3-pro-image' }),
      )
    })
  })

  describe('job stamps (decision 286)', () => {
    const startedAt = () => new Date().toISOString()
    const slotJob = () => ({ kind: 'refetch' as const, jobId: newId(), startedAt: startedAt() })

    async function twoSlots(): Promise<[string, string]> {
      await replaceShotList(db, projectId, [
        {
          chapterId: chapterA,
          index: 0,
          type: 'stock',
          brief: stockBrief,
          startMs: 0,
          durationMs: 6000,
        },
        {
          chapterId: chapterA,
          index: 1,
          type: 'stock',
          brief: stockBrief,
          startMs: 6000,
          durationMs: 6000,
        },
      ])
      const [a, b] = await listShotSlots(db, projectId)
      return [a!.id, b!.id]
    }

    it('releases a slot stamp only for the job that owns it', async () => {
      const [slotId] = await twoSlots()
      const first = slotJob()
      const second = slotJob()
      await setSlotJob(db, slotId, first)
      await setSlotJob(db, slotId, second)

      // The first job finishing late must not unlock the second press.
      expect(await releaseSlotJob(db, slotId, first.jobId)).toBe(false)
      expect((await getShotSlot(db, slotId))!.pendingJob).toEqual(second)

      expect(await releaseSlotJob(db, slotId, second.jobId)).toBe(true)
      expect((await getShotSlot(db, slotId))!.pendingJob).toBeNull()
    })

    it('moves the project’s pulse when a slot stamp comes and goes', async () => {
      // The page polls `projects.updated_at`, not the slot rows: without this a
      // job that lands leaves the card saying it is still running.
      const [slotId] = await twoSlots()
      const long = new Date('2026-01-01T00:00:00.000Z')
      const own = slotJob()

      await backdateProject(db, projectId, long)
      await setSlotJob(db, slotId, own)
      expect((await getProject(db, projectId))!.updatedAt.getTime()).toBeGreaterThan(long.getTime())

      await backdateProject(db, projectId, long)
      expect(await releaseSlotJob(db, slotId, newId())).toBe(false)
      expect((await getProject(db, projectId))!.updatedAt.getTime()).toBe(long.getTime())
      expect(await releaseSlotJob(db, slotId, own.jobId)).toBe(true)
      expect((await getProject(db, projectId))!.updatedAt.getTime()).toBeGreaterThan(long.getTime())
    })

    it('releases a project stamp by its job id, or by its op for the runner', async () => {
      const fetch = { op: 'fetch' as const, jobId: newId(), startedAt: startedAt() }
      await setVisualsJob(db, projectId, fetch)
      expect(await releaseVisualsJob(db, projectId, { op: 'shots' })).toBe(false)
      expect(await releaseVisualsJob(db, projectId, { op: 'fetch' })).toBe(true)
      expect((await getProject(db, projectId))!.visualsJob).toBeNull()

      const shots = { op: 'shots' as const, jobId: newId(), startedAt: startedAt() }
      await setVisualsJob(db, projectId, shots)
      expect(await releaseVisualsJob(db, projectId, { jobId: newId() })).toBe(false)
      expect((await getProject(db, projectId))!.visualsJob).toEqual(shots)
      expect(await releaseVisualsJob(db, projectId, { jobId: shots.jobId })).toBe(true)
    })

    it('clears every stamp on the project for Stop, and only the in-flight retypes', async () => {
      const [a, b] = await twoSlots()
      await setSlotJob(db, a, slotJob())
      await setSlotRetype(db, a, { state: 'drafting', target: 'chart' })
      await setSlotRetype(db, b, {
        state: 'refused',
        target: 'map',
        reason: 'No places in the text.',
      })
      await setVisualsJob(db, projectId, { op: 'repair', jobId: newId(), startedAt: startedAt() })

      await clearProjectJobs(db, projectId)

      const slotA = (await getShotSlot(db, a))!
      expect(slotA.pendingJob).toBeNull()
      expect(slotA.retype).toBeNull()
      // A refusal is an answer, not a job: it stays until dismissed.
      expect((await getShotSlot(db, b))!.retype).toMatchObject({ state: 'refused' })
      expect((await getProject(db, projectId))!.visualsJob).toBeNull()
    })
  })

  describe('writing a stretch over the old rows', () => {
    const jobId = newId()
    const stamp = { kind: 'stretch' as const, jobId, startedAt: new Date().toISOString() }

    function row(chapterId: string, index: number, startMs: number, durationMs = 4000) {
      return {
        chapterId,
        index,
        type: 'stock' as const,
        brief: { ...stockBrief, description: `Shot ${index}` },
        startMs,
        durationMs,
      }
    }

    async function fourRows() {
      await replaceShotList(db, projectId, [
        row(chapterA, 0, 0),
        row(chapterA, 1, 4000),
        row(chapterA, 2, 8000),
        row(chapterA, 3, 12000),
        row(chapterB, 0, 0),
      ])
      const all = await listShotSlots(db, projectId)
      return {
        a: all.filter((s) => s.chapterId === chapterA).map((s) => s.id),
        b: all.filter((s) => s.chapterId === chapterB).map((s) => s.id),
      }
    }

    it('replaces two rows with one and renumbers the chapter', async () => {
      const { a } = await fourRows()
      await setSlotJob(db, a[1]!, stamp)
      await setSlotJob(db, a[2]!, stamp)
      const before = await getShotSlot(db, a[3]!)

      const ids = await replaceStretch(db, {
        projectId,
        chapterId: chapterA,
        removeIds: [a[1]!, a[2]!],
        rows: [row(chapterA, 99, 4000, 8000)],
        jobId,
      })

      expect(ids).toHaveLength(1)
      const now = (await listShotSlots(db, projectId)).filter((s) => s.chapterId === chapterA)
      expect(now.map((s) => s.index)).toEqual([0, 1, 2])
      expect(now.map((s) => s.id)).toEqual([a[0], ids[0], a[3]])
      expect(now.map((s) => s.startMs)).toEqual([0, 4000, 12000])
      expect(now[1]!.pendingJob).toBeNull()
      const last = (await getShotSlot(db, a[3]!))!
      expect(last.brief).toEqual(before!.brief)
      expect(last.candidates).toEqual(before!.candidates)
    })

    it('puts the new rows where the removed ones were, whatever their stored times', async () => {
      // A voice retake moves the clock but never the stored `startMs`: the
      // new rows arrive on the current clock, later than the shot after them.
      const { a } = await fourRows()
      await setSlotJob(db, a[1]!, stamp)
      await setSlotJob(db, a[2]!, stamp)

      const ids = await replaceStretch(db, {
        projectId,
        chapterId: chapterA,
        removeIds: [a[1]!, a[2]!],
        rows: [row(chapterA, 0, 20000), row(chapterA, 0, 14000)],
        jobId,
      })

      const now = (await listShotSlots(db, projectId)).filter((s) => s.chapterId === chapterA)
      expect(now.map((s) => s.index)).toEqual([0, 1, 2, 3])
      expect(now.map((s) => s.id)).toEqual([a[0], ids[0], ids[1], a[3]])
      // Stored as given, not re-timed.
      expect(now.map((s) => s.startMs)).toEqual([0, 20000, 14000, 12000])
    })

    it('keeps survivors in their old order when their stored times disagree', async () => {
      await replaceShotList(db, projectId, [
        row(chapterA, 0, 9000),
        row(chapterA, 1, 4000),
        row(chapterA, 2, 8000),
        row(chapterA, 3, 1000),
      ])
      const a = (await listShotSlots(db, projectId)).map((s) => s.id)
      await setSlotJob(db, a[2]!, stamp)

      const ids = await replaceStretch(db, {
        projectId,
        chapterId: chapterA,
        removeIds: [a[2]!],
        rows: [row(chapterA, 0, 0)],
        jobId,
      })

      const now = await listShotSlots(db, projectId)
      expect(now.map((s) => s.id)).toEqual([a[0], a[1], ids[0], a[3]])
      expect(now.map((s) => s.index)).toEqual([0, 1, 2, 3])
    })

    it('leaves another chapter untouched', async () => {
      const { a, b } = await fourRows()
      await setSlotJob(db, a[1]!, stamp)
      await replaceStretch(db, {
        projectId,
        chapterId: chapterA,
        removeIds: [a[1]!],
        rows: [row(chapterA, 0, 4000), row(chapterA, 0, 6000)],
        jobId,
      })
      const mine = (await listShotSlots(db, projectId)).filter((s) => s.chapterId === chapterA)
      expect(mine.map((s) => s.index)).toEqual([0, 1, 2, 3, 4])
      const other = (await listShotSlots(db, projectId)).filter((s) => s.chapterId === chapterB)
      expect(other.map((s) => [s.id, s.index])).toEqual([[b[0], 0]])
    })

    it('nulls the link of a row that borrowed from a removed row', async () => {
      const { a } = await fourRows()
      await sql`update shot_slots set reuse_of_slot_id = ${a[1]!}, candidates = '[{"id":"keep-me"}]'::jsonb where id = ${a[3]!}`
      const held = (await getShotSlot(db, a[3]!))!.candidates
      await setSlotJob(db, a[1]!, stamp)

      await replaceStretch(db, {
        projectId,
        chapterId: chapterA,
        removeIds: [a[1]!],
        rows: [row(chapterA, 0, 4000)],
        jobId,
      })

      const borrower = (await getShotSlot(db, a[3]!))!
      expect(borrower.reuseOfSlotId).toBeNull()
      expect(borrower.candidates).toEqual(held)
    })

    it('changes nothing when a row lost its stretch stamp', async () => {
      const { a } = await fourRows()
      await setSlotJob(db, a[1]!, stamp)
      // a[2] never carried the stamp (a Stop cleared it).
      const before = await listShotSlots(db, projectId)

      await expect(
        replaceStretch(db, {
          projectId,
          chapterId: chapterA,
          removeIds: [a[1]!, a[2]!],
          rows: [row(chapterA, 0, 4000)],
          jobId,
        }),
      ).rejects.toThrow(/stretch stamp/)
      await expect(
        replaceStretch(db, {
          projectId,
          chapterId: chapterB,
          removeIds: [a[1]!],
          rows: [],
          jobId,
        }),
      ).rejects.toThrow(/chapter/)

      const after = await listShotSlots(db, projectId)
      expect(after.map((s) => [s.id, s.index])).toEqual(before.map((s) => [s.id, s.index]))
    })
  })
})

suite('assets', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  it('dedupes on contentHash — same bytes, one row, metadata refreshed', async () => {
    const first = await upsertAssetByHash(db, {
      kind: 'image',
      r2Key: 'boom-busters/stills/abc.png',
      licence: 'generated',
      contentHash: 'hash-abc',
    })
    const second = await upsertAssetByHash(db, {
      kind: 'image',
      r2Key: 'boom-busters/stills/abc-again.png',
      licence: 'generated (FLUX.1 dev)',
      contentHash: 'hash-abc',
    })

    expect(second.id).toBe(first.id)
    // The bytes are identical, so the original key survives; the licence
    // string was better the second time and is kept.
    expect(second.r2Key).toBe('boom-busters/stills/abc.png')
    expect(second.licence).toBe('generated (FLUX.1 dev)')
    expect((await getAsset(db, first.id))?.licence).toBe('generated (FLUX.1 dev)')
  })
})
