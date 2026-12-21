import { MAX_SET_PLATES, ValidationError } from '@boom-busters/schemas'
import { ensureFirstChannel } from './channels'
import type { SetPlate } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createCase, truncateCases } from './cases'
import { createDb } from './client'
import { projectSets } from './schema'
import { createProjectFromCase, deleteProjectsExcept } from './projects'
import {
  dismissProjectSet,
  forgetRemovedSets,
  getProjectSet,
  insertProjectSet,
  listProjectSets,
  listSetsForBook,
  restorableSetNames,
  restoreSetsFromLocations,
  seedSetsFromLocations,
  setOccupiedPlate,
  setSetPlates,
  updateProjectSet,
} from './sets'
import { requireTestDatabase } from './test-database'

/**
 * The set table (decision 264) against the test container: one name per
 * project, MAX_SET_PLATES plates at most (decision 275), gone with the project.
 */
const url = requireTestDatabase()
const suite = url ? describe : describe.skip

function plate(hash: string, view: SetPlate['view'] = 'other'): SetPlate {
  return {
    r2Key: `boom-busters/sets/p/${hash}.jpg`,
    contentHash: hash,
    mimeType: 'image/jpeg',
    width: 1600,
    height: 900,
    view,
    origin: 'generated',
  }
}

suite('project sets', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  let projectId = ''

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  beforeEach(async () => {
    await deleteProjectsExcept(db, [])
    await truncateCases(db)
    const kase = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Wirecard',
      category: 'con',
    })
    projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'Wirecard' })).id
  })

  it('lists only the sets that are not dismissed, oldest first', async () => {
    const a = await insertProjectSet(db, {
      projectId,
      name: 'The trading floor',
      look: 'cold blue light',
    })
    const b = await insertProjectSet(db, { projectId, name: 'The boardroom' })
    const c = await insertProjectSet(db, { projectId, name: 'The lobby' })
    await dismissProjectSet(db, b.id)

    const sets = await listProjectSets(db, projectId)
    expect(sets.map((set) => set.name)).toEqual(['The trading floor', 'The lobby'])
    expect(sets[0]).toMatchObject({ id: a.id, look: 'cold blue light', plates: [] })
    expect(sets[1]?.id).toBe(c.id)
  })

  it('refuses a second set with the same name in one project', async () => {
    await insertProjectSet(db, { projectId, name: 'The trading floor' })
    await expect(insertProjectSet(db, { projectId, name: 'The trading floor' })).rejects.toThrow(
      /already exists/,
    )
  })

  it('allows the same set name in a different project', async () => {
    await insertProjectSet(db, { projectId, name: 'The trading floor' })
    const otherCase = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Enron',
      category: 'collapse',
    })
    const otherProjectId = (
      await createProjectFromCase(db, { caseId: otherCase.id, title: 'Enron' })
    ).id

    const set = await insertProjectSet(db, { projectId: otherProjectId, name: 'The trading floor' })
    expect(set.name).toBe('The trading floor')
    expect((await listProjectSets(db, otherProjectId)).map((s) => s.id)).toEqual([set.id])
  })

  it('revives a dismissed set rather than refusing the name, with the new look and no plates', async () => {
    const original = await insertProjectSet(db, {
      projectId,
      name: 'The trading floor',
      look: 'cold blue light',
    })
    await setSetPlates(db, original.id, [plate('a')])
    await dismissProjectSet(db, original.id)

    const revived = await insertProjectSet(db, {
      projectId,
      name: 'The trading floor',
      look: 'warmer, brass fittings',
    })
    expect(revived.id).toBe(original.id)
    expect(revived).toMatchObject({ look: 'warmer, brass fittings', plates: [] })
    expect((await listProjectSets(db, projectId)).map((s) => s.name)).toEqual(['The trading floor'])
  })

  it('puts a revived set where a new one goes, not back in its old place', async () => {
    // Re-adding a room is adding it now (decision 267); the reused row must
    // not carry the position the book first gave it.
    const first = await insertProjectSet(db, { projectId, name: 'The trading floor' })
    await insertProjectSet(db, { projectId, name: 'The server hall' })
    await dismissProjectSet(db, first.id)
    await insertProjectSet(db, { projectId, name: 'The trading floor' })

    expect((await listProjectSets(db, projectId)).map((set) => set.name)).toEqual([
      'The server hall',
      'The trading floor',
    ])
  })

  it('refuses a set with no name', async () => {
    await expect(insertProjectSet(db, { projectId, name: '  ' })).rejects.toThrow(ValidationError)
  })

  it(`keeps at most ${MAX_SET_PLATES} plates`, async () => {
    const set = await insertProjectSet(db, { projectId, name: 'The trading floor' })
    const hashes = 'abcdefghijklmnopqrstuvwxyz'.slice(0, MAX_SET_PLATES).split('')
    const full = hashes.map((h) => plate(h))
    expect((await setSetPlates(db, set.id, full)).plates).toHaveLength(MAX_SET_PLATES)
    await expect(setSetPlates(db, set.id, [...full, plate('over')])).rejects.toThrow(
      `A set keeps at most ${MAX_SET_PLATES} plates; remove one first.`,
    )
  })

  it('updating a set that was dismissed throws', async () => {
    const set = await insertProjectSet(db, { projectId, name: 'The trading floor' })
    await dismissProjectSet(db, set.id)
    await expect(updateProjectSet(db, set.id, { look: 'x' })).rejects.toThrow(ValidationError)
  })

  it('dismissing empties the plates and hides the set from the list', async () => {
    const set = await insertProjectSet(db, { projectId, name: 'The trading floor' })
    await setSetPlates(db, set.id, [plate('a')])
    await dismissProjectSet(db, set.id)
    expect(await listProjectSets(db, projectId)).toEqual([])
    expect(await getProjectSet(db, set.id)).toBeNull()
    // The row itself, past the two readers that hide it: the plates are the
    // half of "dismissed" neither of them can show.
    const [row] = await db.select().from(projectSets).where(eq(projectSets.id, set.id))
    expect(row?.dismissedAt).not.toBeNull()
    expect(row?.plates).toEqual([])
  })

  it("seeds a new set with the location's occupants", async () => {
    const [added] = await seedSetsFromLocations(db, projectId, [
      {
        name: 'The kitchen',
        look: 'a small kitchen',
        occupants: [
          { label: 'the father', look: '50s' },
          { label: 'the mother', look: '40s' },
        ],
      },
    ])
    expect(added?.occupants).toBe('the father: 50s\nthe mother: 40s')
    expect(added?.occupiedPlate).toBeNull()
  })

  it("clips a book's over-long occupants so the set still parses and saves", async () => {
    const long = 'x'.repeat(600)
    await seedSetsFromLocations(db, projectId, [
      {
        name: 'The hall',
        look: 'a hall',
        occupants: [
          { label: 'the father', look: long },
          { label: 'the mother', look: long },
          { label: 'the son', look: long },
          { label: 'the daughter', look: long },
          { label: 'the dog', look: long },
        ],
      },
    ])
    const sets = await listProjectSets(db, projectId)
    const set = sets.find((s) => s.name === 'The hall')!
    const lines = set.occupants.split('\n')
    expect(lines).toHaveLength(4)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(200)
    expect(set.occupants.length).toBeLessThanOrEqual(1200)
    expect(lines[0]!.startsWith('the father: ')).toBe(true)
    const again = await updateProjectSet(db, set.id, { occupants: set.occupants })
    expect(again.occupants).toBe(set.occupants)
  })

  it("leaves an existing set's occupants alone on a reseed, even when empty", async () => {
    await seedSetsFromLocations(db, projectId, [{ name: 'Kitchen', look: 'small' }])
    const added = await seedSetsFromLocations(db, projectId, [
      { name: 'Kitchen', look: 'small', occupants: [{ label: 'the father', look: '50s' }] },
    ])
    expect(added).toEqual([])
    const [set] = await listProjectSets(db, projectId)
    expect(set?.occupants).toBe('')
  })

  it('saves occupants and refuses five lines, a 201-character line or a blank label', async () => {
    const set = await insertProjectSet(db, { projectId, name: 'Kitchen' })
    expect(set.occupants).toBe('')
    const saved = await updateProjectSet(db, set.id, { occupants: '  the father: 50s  ' })
    expect(saved.occupants).toBe('the father: 50s')

    const refused = async (occupants: string) =>
      expect(updateProjectSet(db, set.id, { occupants })).rejects.toMatchObject({
        name: 'ValidationError',
        field: 'occupants',
      })
    await refused(['a: 1', 'b: 2', 'c: 3', 'd: 4', 'e: 5'].join('\n'))
    await refused(`a: ${'x'.repeat(198)}`)
    await refused(': a tall man')
    await refused(Array.from({ length: 4 }, () => `a: ${'x'.repeat(300)}`).join('\n'))
    // A refused write leaves the stored value as it was.
    expect((await getProjectSet(db, set.id))?.occupants).toBe('the father: 50s')
    // 200 characters exactly is allowed.
    const edge = `a: ${'x'.repeat(197)}`
    expect((await updateProjectSet(db, set.id, { occupants: edge })).occupants).toBe(edge)
  })

  it('stores, replaces and clears the occupied view', async () => {
    const set = await insertProjectSet(db, { projectId, name: 'Kitchen' })
    expect(set.occupiedPlate).toBeNull()
    const first = await setOccupiedPlate(db, set.id, plate('o1'))
    expect(first.occupiedPlate?.contentHash).toBe('o1')
    const second = await setOccupiedPlate(db, set.id, plate('o2'))
    expect(second.occupiedPlate?.contentHash).toBe('o2')
    expect((await setOccupiedPlate(db, set.id, null)).occupiedPlate).toBeNull()
    await dismissProjectSet(db, set.id)
    await expect(setOccupiedPlate(db, set.id, null)).rejects.toThrow(ValidationError)
  })

  it('clears the occupied view when a set is removed, and a revived set starts without one', async () => {
    const set = await insertProjectSet(db, { projectId, name: 'Kitchen' })
    await setOccupiedPlate(db, set.id, plate('o1'))
    await dismissProjectSet(db, set.id)
    const [row] = await db.select().from(projectSets).where(eq(projectSets.id, set.id))
    expect(row?.occupiedPlate).toBeNull()

    // Both revival routes: re-adding by hand and restoring from the book. A
    // stale view is planted first so the revival itself has to clear it.
    const stale = { occupiedPlate: plate('stale') as unknown as Record<string, unknown> }
    await db.update(projectSets).set(stale).where(eq(projectSets.id, set.id))
    expect((await insertProjectSet(db, { projectId, name: 'Kitchen' })).occupiedPlate).toBeNull()

    await dismissProjectSet(db, set.id)
    await db.update(projectSets).set(stale).where(eq(projectSets.id, set.id))
    const [restored] = await restoreSetsFromLocations(db, projectId, [
      { name: 'Kitchen', look: 'small' },
    ])
    expect(restored?.occupiedPlate).toBeNull()
  })

  it('treats a name as taken whatever its case, reviving the dismissed row', async () => {
    const original = await insertProjectSet(db, { projectId, name: 'The Lobby' })
    await dismissProjectSet(db, original.id)

    const revived = await insertProjectSet(db, { projectId, name: 'the lobby', look: 'marble' })
    expect(revived.id).toBe(original.id)
    expect(revived).toMatchObject({ name: 'The Lobby', look: 'marble' })
    expect((await listProjectSets(db, projectId)).map((s) => s.name)).toEqual(['The Lobby'])

    // And a live one under another case is still refused, not duplicated.
    await expect(insertProjectSet(db, { projectId, name: 'THE LOBBY' })).rejects.toThrow(
      ValidationError,
    )
  })

  it('stores and trims a room inventory, and refuses one over 1,500 characters', async () => {
    const set = await insertProjectSet(db, { projectId, name: 'Inventory room' })
    expect(set.layout).toBe('')
    const updated = await updateProjectSet(db, set.id, { layout: '  North wall: windows  ' })
    expect(updated.layout).toBe('North wall: windows')
    await expect(updateProjectSet(db, set.id, { layout: 'x'.repeat(1501) })).rejects.toThrow(
      /at most 1,500/,
    )
  })

  it("seedSetsFromLocations inserts the book's locations and skips one already held", async () => {
    await insertProjectSet(db, { projectId, name: 'The boardroom', look: 'already here' })
    const locations = [
      { name: 'The trading floor', look: 'cold blue light, rows of monitors' },
      { name: 'The boardroom', look: 'a look the book would have written' },
    ]

    const added = await seedSetsFromLocations(db, projectId, locations)
    expect(added.map((set) => set.name)).toEqual(['The trading floor'])
    const sets = await listProjectSets(db, projectId)
    expect(sets.map((set) => set.name)).toEqual(['The boardroom', 'The trading floor'])
    expect(sets.find((set) => set.name === 'The boardroom')?.look).toBe('already here')
  })

  it('seedSetsFromLocations does not resurrect a dismissed set', async () => {
    const gone = await insertProjectSet(db, { projectId, name: 'The lobby', look: 'marble floor' })
    await dismissProjectSet(db, gone.id)

    const added = await seedSetsFromLocations(db, projectId, [
      { name: 'The lobby', look: 'a brand new look' },
    ])
    expect(added).toEqual([])
    expect(await listProjectSets(db, projectId)).toEqual([])
    expect(await getProjectSet(db, gone.id)).toBeNull()
  })

  describe('forgetting removed sets (decision 550)', () => {
    const locations = [
      { name: 'The lobby', look: 'marble floor, a glass revolving door' },
      { name: 'The trading floor', look: 'cold blue light, rows of monitors' },
    ]

    it('deletes every removed set of this project, and no live one', async () => {
      await seedSetsFromLocations(db, projectId, locations)
      const [lobby] = await listProjectSets(db, projectId)
      await dismissProjectSet(db, lobby!.id)
      const park = await insertProjectSet(db, { projectId, name: 'The car park', look: 'x' })
      await dismissProjectSet(db, park.id)

      expect(await forgetRemovedSets(db, projectId)).toEqual(['The lobby', 'The car park'])

      expect((await listProjectSets(db, projectId)).map((set) => set.name)).toEqual([
        'The trading floor',
      ])
      expect(await restorableSetNames(db, projectId, locations)).toEqual([])
      expect(await forgetRemovedSets(db, projectId)).toEqual([])
    })

    it('lets the book build a forgotten name as a new set', async () => {
      await seedSetsFromLocations(db, projectId, locations)
      const [lobby] = await listProjectSets(db, projectId)
      await dismissProjectSet(db, lobby!.id)
      expect(await seedSetsFromLocations(db, projectId, locations)).toEqual([])

      await forgetRemovedSets(db, projectId)

      const [again] = await seedSetsFromLocations(db, projectId, locations)
      expect(again).toMatchObject({ name: 'The lobby', look: locations[0]!.look, plates: [] })
      expect(again!.id).not.toBe(lobby!.id)
    })

    it('lists only the live sets for a book that starts over', async () => {
      await seedSetsFromLocations(db, projectId, locations)
      const [lobby] = await listProjectSets(db, projectId)
      await dismissProjectSet(db, lobby!.id)

      expect((await listSetsForBook(db, projectId)).map((set) => set.name)).toEqual([
        'The trading floor',
        'The lobby',
      ])
      expect(await listSetsForBook(db, projectId, { removed: false })).toEqual([
        { name: 'The trading floor', look: locations[1]!.look },
      ])
    })
  })

  describe('restoring removed sets from the book (decision 291)', () => {
    const locations = [
      { name: 'The lobby', look: 'marble floor, a glass revolving door' },
      { name: 'The trading floor', look: 'cold blue light, rows of monitors' },
    ]

    it('names the removed sets the book still carries, and no other', async () => {
      await seedSetsFromLocations(db, projectId, locations)
      const [lobby] = await listProjectSets(db, projectId)
      await dismissProjectSet(db, lobby!.id)
      const other = await insertProjectSet(db, { projectId, name: 'The car park', look: 'x' })
      await dismissProjectSet(db, other.id)

      expect(await restorableSetNames(db, projectId, locations)).toEqual(['The lobby'])
    })

    it("revives them with the book's look, after the live sets, with no plates", async () => {
      await seedSetsFromLocations(db, projectId, locations)
      const [lobby] = await listProjectSets(db, projectId)
      await setSetPlates(db, lobby!.id, [plate('a')])
      await updateProjectSet(db, lobby!.id, { look: 'an older look' })
      await dismissProjectSet(db, lobby!.id)

      const restored = await restoreSetsFromLocations(db, projectId, locations)
      expect(restored.map((set) => set.name)).toEqual(['The lobby'])
      const sets = await listProjectSets(db, projectId)
      expect(sets.map((set) => set.name)).toEqual(['The trading floor', 'The lobby'])
      expect(sets[1]).toMatchObject({ id: lobby!.id, look: locations[0]!.look, plates: [] })
      expect(await restorableSetNames(db, projectId, locations)).toEqual([])
    })

    it('never restores a name a live set already carries, whatever its case', async () => {
      const gone = await insertProjectSet(db, { projectId, name: 'The lobby', look: 'x' })
      await dismissProjectSet(db, gone.id)
      // A row the hand-add path cannot make today (it revives regardless of
      // case), written directly so the guard is proven for sets as for cast.
      await db.insert(projectSets).values({ projectId, name: 'THE LOBBY', look: 'live' })

      expect(await restorableSetNames(db, projectId, locations)).toEqual([])
      expect(await restoreSetsFromLocations(db, projectId, locations)).toEqual([])
      expect((await listProjectSets(db, projectId)).map((set) => set.name)).toEqual(['THE LOBBY'])
    })

    it('matches a name whatever its case, and leaves sets the book does not name removed', async () => {
      const gone = await insertProjectSet(db, { projectId, name: 'THE LOBBY', look: 'x' })
      await dismissProjectSet(db, gone.id)
      const other = await insertProjectSet(db, { projectId, name: 'The car park', look: 'x' })
      await dismissProjectSet(db, other.id)

      const restored = await restoreSetsFromLocations(db, projectId, locations)
      expect(restored.map((set) => set.name)).toEqual(['THE LOBBY'])
      expect((await listProjectSets(db, projectId)).map((set) => set.name)).toEqual(['THE LOBBY'])
      expect(await restoreSetsFromLocations(db, projectId, locations)).toEqual([])
    })
  })
})
