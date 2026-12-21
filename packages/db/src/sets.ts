import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import {
  MAX_SET_PLATES,
  ProjectSetSchema,
  SET_OCCUPANT_LINE_MAX,
  SET_OCCUPANTS_MAX,
  SET_OCCUPANTS_TEXT_MAX,
  ValidationError,
  formatOccupants,
  parseOccupants,
} from '@boom-busters/schemas'
import type { ProjectSet, SetPlate } from '@boom-busters/schemas'
import type { Database } from './client'
import { projectSets } from './schema'
import type { ProjectSetRow } from './schema'

/**
 * The set library (decision 264): a project's rooms and the reference plates
 * that keep each one the same room in every shot of it.
 *
 * Deliberately `cast.ts` with different nouns, down to the dismissal
 * behaviour, because a producer who has learned the Cast card has learned
 * this one too. The Director's Book seeds both.
 */

function toSet(row: ProjectSetRow): ProjectSet {
  return ProjectSetSchema.parse({
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    look: row.look,
    layout: row.layout,
    plates: row.plates,
    occupants: row.occupants,
    occupiedPlate: row.occupiedPlate,
  })
}

const active = (projectId: string) =>
  and(eq(projectSets.projectId, projectId), isNull(projectSets.dismissedAt))

export async function listProjectSets(db: Database, projectId: string): Promise<ProjectSet[]> {
  const rows = await db
    .select()
    .from(projectSets)
    .where(active(projectId))
    // The id breaks the tie: two sets seeded in one statement share a
    // timestamp, and `newId` mints in creation order (decision 267), so
    // this is insertion order.
    .orderBy(asc(projectSets.createdAt), asc(projectSets.id))
  return rows.map(toSet)
}

/**
 * Every set the project holds, live first and then removed, each name once
 * (decision 535). The Director's Book is told these names so a redraft keeps
 * them for the same rooms: the seeder matches by exact name, so a renamed room
 * came back as a second set, and a removed one came back live under a new name.
 * A removed set the book names again stays removed and is offered for restore.
 *
 * `removed: false` leaves the removed sets out, for a redraft that starts the
 * sets over (decision 550): the book is told only the rooms still built.
 */
export async function listSetsForBook(
  db: Database,
  projectId: string,
  options: { removed?: boolean } = {},
): Promise<{ name: string; look: string }[]> {
  const rows = await db
    .select({
      name: projectSets.name,
      look: projectSets.look,
      dismissedAt: projectSets.dismissedAt,
    })
    .from(projectSets)
    .where(eq(projectSets.projectId, projectId))
    .orderBy(asc(projectSets.createdAt), asc(projectSets.id))
  const ordered = [
    ...rows.filter((row) => row.dismissedAt === null),
    ...(options.removed === false ? [] : rows.filter((row) => row.dismissedAt !== null)),
  ]
  const seen = new Set<string>()
  const sets: { name: string; look: string }[] = []
  for (const row of ordered) {
    const key = row.name.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    sets.push({ name: row.name.trim(), look: row.look.trim() })
  }
  return sets
}

export async function getProjectSet(db: Database, id: string): Promise<ProjectSet | null> {
  const [row] = await db
    .select()
    .from(projectSets)
    .where(and(eq(projectSets.id, id), isNull(projectSets.dismissedAt)))
    .limit(1)
  return row ? toSet(row) : null
}

/**
 * Add a set by hand. Re-adding one the producer dismissed revives the same
 * row (the unique name index would refuse a second one), with the new look;
 * the plates and the occupied view were deleted at dismissal and start empty.
 *
 * The match ignores case, because everything else that joins a name to a set
 * does: seeding and `nameMatches` both do, and an exact-case lookup here let
 * "the lobby" be added beside a dismissed "The Lobby".
 */
export async function insertProjectSet(
  db: Database,
  input: { projectId: string; name: string; look?: string },
): Promise<ProjectSet> {
  const name = input.name.trim()
  const look = (input.look ?? '').trim()
  if (!name) throw new ValidationError('A set needs a name.', { field: 'name' })
  const [same] = await db
    .select({ id: projectSets.id, dismissedAt: projectSets.dismissedAt })
    .from(projectSets)
    .where(
      and(
        eq(projectSets.projectId, input.projectId),
        sql`lower(${projectSets.name}) = lower(${name})`,
      ),
    )
    .limit(1)
  if (same && same.dismissedAt === null) {
    throw new ValidationError('A set with that name already exists.', {
      field: 'name',
    })
  }
  if (same) {
    // A fresh `createdAt`: re-adding is adding, and the list is ordered
    // oldest first, so a reused row must not carry the place the book first
    // gave it (decision 267). It comes from `now()`, the DATABASE clock, the
    // same one the insert path's `defaultNow()` uses. A `new Date()` here
    // reads the Node clock instead, and the two drift: when Node runs behind
    // Postgres the revived row sorts before rows inserted before it and lands
    // back in its old place, which is the bug this line exists to prevent.
    const [revived] = await db
      .update(projectSets)
      .set({
        look,
        dismissedAt: null,
        plates: [],
        occupiedPlate: null,
        createdAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(projectSets.id, same.id))
      .returning()
    return toSet(revived!)
  }
  const [row] = await db
    .insert(projectSets)
    .values({ projectId: input.projectId, name, look })
    .returning()
  return toSet(row!)
}

export async function updateProjectSet(
  db: Database,
  id: string,
  patch: Partial<Pick<ProjectSet, 'name' | 'look' | 'layout' | 'occupants'>>,
): Promise<ProjectSet> {
  const values: Partial<typeof projectSets.$inferInsert> = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new ValidationError('A set needs a name.', { field: 'name' })
    values.name = name
  }
  if (patch.look !== undefined) values.look = patch.look.trim()
  if (patch.layout !== undefined) {
    const layout = patch.layout.trim()
    if (layout.length > 1500) {
      throw new ValidationError('The room inventory is at most 1,500 characters.', {
        field: 'layout',
      })
    }
    values.layout = layout
  }
  if (patch.occupants !== undefined) {
    const occupants = patch.occupants.trim()
    const lines = parseOccupants(occupants)
    const tooLong = occupants.split(/\r?\n/).some((l) => l.trim().length > SET_OCCUPANT_LINE_MAX)
    if (occupants.length > SET_OCCUPANTS_TEXT_MAX || lines.length > SET_OCCUPANTS_MAX || tooLong) {
      throw new ValidationError(
        `A room holds at most ${SET_OCCUPANTS_MAX} people, one line each of at most ${SET_OCCUPANT_LINE_MAX} characters.`,
        { field: 'occupants' },
      )
    }
    // A blank label would reach a prompt as a person nobody can name; the
    // parser lets one through, so it is refused here (decision 549).
    if (lines.some((o) => o.label === '')) {
      throw new ValidationError('Each occupant needs a label before the colon.', {
        field: 'occupants',
      })
    }
    values.occupants = occupants
  }
  const [row] = await db
    .update(projectSets)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(projectSets.id, id), isNull(projectSets.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Set ${id} no longer exists`, { field: 'id' })
  return toSet(row)
}

/** Replace the plate list. At most six; the schema and this check agree. */
export async function setSetPlates(
  db: Database,
  id: string,
  plates: readonly SetPlate[],
): Promise<ProjectSet> {
  if (plates.length > MAX_SET_PLATES) {
    throw new ValidationError(`A set keeps at most ${MAX_SET_PLATES} plates; remove one first.`, {
      field: 'plates',
    })
  }
  const [row] = await db
    .update(projectSets)
    .set({ plates: plates as unknown as Record<string, unknown>[], updatedAt: new Date() })
    .where(and(eq(projectSets.id, id), isNull(projectSets.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Set ${id} no longer exists`, { field: 'id' })
  return toSet(row)
}

/**
 * Store, replace or clear the occupied view: the one image of the room with its
 * occupants in it (decision 549). The caller deletes a replaced object.
 */
export async function setOccupiedPlate(
  db: Database,
  id: string,
  plate: SetPlate | null,
): Promise<ProjectSet> {
  const [row] = await db
    .update(projectSets)
    .set({
      occupiedPlate: plate as unknown as Record<string, unknown> | null,
      updatedAt: new Date(),
    })
    .where(and(eq(projectSets.id, id), isNull(projectSets.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Set ${id} no longer exists`, { field: 'id' })
  return toSet(row)
}

/**
 * "Remove set": the row is kept, marked dismissed and emptied of plates and
 * the occupied view (the caller deletes the objects). The name is remembered so a redraft of the
 * Director's Book does not seed the same set again.
 */
export async function dismissProjectSet(db: Database, id: string): Promise<void> {
  await db
    .update(projectSets)
    .set({ dismissedAt: new Date(), plates: [], occupiedPlate: null, updatedAt: new Date() })
    .where(eq(projectSets.id, id))
}

/** Hard delete, for tests and for tearing a project's sets down completely. */
export async function deleteProjectSet(db: Database, id: string): Promise<void> {
  await db.delete(projectSets).where(eq(projectSets.id, id))
}

/**
 * Forget the sets the producer removed (decision 550), `forgetRemovedCast`
 * with different nouns: their rows are deleted, so a redraft that starts the
 * sets over is not handed the old names and builds what it writes as new.
 * Live sets are never touched. The plates went at removal, so no object is
 * orphaned. Returns the names forgotten, in the sets' order.
 */
export async function forgetRemovedSets(db: Database, projectId: string): Promise<string[]> {
  const rows = await db
    .delete(projectSets)
    .where(and(eq(projectSets.projectId, projectId), isNotNull(projectSets.dismissedAt)))
    .returning({ id: projectSets.id, name: projectSets.name, createdAt: projectSets.createdAt })
  return rows
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map((row) => row.name)
}

/**
 * Seed the sets from a freshly drafted Director's Book (decision 264).
 *
 * Every named location becomes a set, with the book's look line, so the name
 * and description are written before the producer opens the card. A name
 * already in the sets, live or dismissed, compared without regard to case,
 * is left alone: what the producer edited or removed stays edited or
 * removed. A new set takes the location's occupants (decision 549); an existing
 * one keeps what the producer left, even when that is nothing. Returns the
 * sets it added.
 */
export async function seedSetsFromLocations(
  db: Database,
  projectId: string,
  locations: readonly {
    name: string
    look: string
    occupants?: readonly { label: string; look: string }[]
  }[],
): Promise<ProjectSet[]> {
  const existing = await db
    .select({ name: projectSets.name })
    .from(projectSets)
    .where(eq(projectSets.projectId, projectId))
  const taken = new Set(existing.map((row) => row.name.trim().toLowerCase()))

  const added: ProjectSet[] = []
  for (const location of locations) {
    const name = location.name.trim()
    const key = name.toLowerCase()
    if (!name || taken.has(key)) continue
    taken.add(key)
    const [row] = await db
      .insert(projectSets)
      .values({
        projectId,
        name,
        look: location.look.trim(),
        occupants: formatOccupants(fitOccupants(location.occupants ?? [])),
      })
      // Two drafts racing on the same book must not fail the step.
      .onConflictDoNothing()
      .returning()
    if (row) added.push(toSet(row))
  }
  return added
}

/**
 * A book's occupants cut to a set's limits: the first few, each line at most
 * SET_OCCUPANT_LINE_MAX. The look is clipped and the label kept whole where it
 * fits, so a long draft never leaves a set that fails to parse.
 */
function fitOccupants(
  list: readonly { label: string; look: string }[],
): { label: string; look: string }[] {
  return list
    .slice(0, SET_OCCUPANTS_MAX)
    .map((o) => {
      const label = o.label.replace(/\s+/g, ' ').trim().slice(0, SET_OCCUPANT_LINE_MAX)
      const look = o.look.replace(/\s+/g, ' ').trim()
      if (look === '') return { label, look }
      const room = SET_OCCUPANT_LINE_MAX - label.length - 2
      return { label, look: room > 0 ? look.slice(0, room).trim() : '' }
    })
    .filter((o) => o.label !== '')
}

/** The removed sets a book still names, each with the location that names it. */
async function removedNamedBy(
  db: Database,
  projectId: string,
  locations: readonly { name: string; look: string }[],
): Promise<{ row: ProjectSetRow; location: { name: string; look: string } }[]> {
  const rows = await db.select().from(projectSets).where(eq(projectSets.projectId, projectId))
  const key = (name: string) => name.trim().toLowerCase()
  // A name a live set already carries, in any case, is never offered back, as
  // for the cast: restoring it would put the same room in twice.
  const live = new Set(rows.filter((row) => row.dismissedAt === null).map((row) => key(row.name)))
  const byName = new Map(
    rows
      .filter((row) => row.dismissedAt !== null && !live.has(key(row.name)))
      .map((row) => [key(row.name), row]),
  )
  const found: { row: ProjectSetRow; location: { name: string; look: string } }[] = []
  for (const location of locations) {
    const row = byName.get(key(location.name))
    if (!row) continue
    byName.delete(key(location.name))
    found.push({ row, location })
  }
  return found
}

/**
 * The sets the producer removed that the Director's Book still names
 * (decision 291): what "Restore from the book" would bring back, matched
 * without regard to case, as seeding matches.
 */
export async function restorableSetNames(
  db: Database,
  projectId: string,
  locations: readonly { name: string; look: string }[],
): Promise<string[]> {
  return (await removedNamedBy(db, projectId, locations)).map(({ row }) => row.name)
}

/**
 * "Restore from the book" for sets (decision 291), `restoreCastFromPrincipals`
 * with different nouns: every removed set the book still names comes back
 * with the book's current look; the plates were deleted at removal and start
 * empty, and the room inventory stays as a re-add by hand leaves it. A
 * revived set goes where a new one goes (decision 267). Returns the sets
 * restored.
 */
export async function restoreSetsFromLocations(
  db: Database,
  projectId: string,
  locations: readonly { name: string; look: string }[],
): Promise<ProjectSet[]> {
  const restored: ProjectSet[] = []
  for (const { row, location } of await removedNamedBy(db, projectId, locations)) {
    const [revived] = await db
      .update(projectSets)
      .set({
        look: location.look.trim(),
        dismissedAt: null,
        plates: [],
        occupiedPlate: null,
        // The database clock, as `insertProjectSet`'s revival uses (decision 267).
        createdAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(projectSets.id, row.id))
      .returning()
    if (revived) restored.push(toSet(revived))
  }
  return restored
}
