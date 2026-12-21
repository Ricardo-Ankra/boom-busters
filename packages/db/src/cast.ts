import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { CastMemberSchema, MAX_CAST_PHOTOS, ValidationError } from '@boom-busters/schemas'
import type {
  CastKind,
  CastMember,
  CastPhoto,
  Character,
  ChannelCharacter,
  Depiction,
  Principal,
} from '@boom-busters/schemas'
import type { Database } from './client'
import { castMembers } from './schema'
import type { CastMemberRow } from './schema'

/**
 * The cast (decision 253): per-project reference people and their photos.
 * Read by the Cast card, the Director's Book drafter (names, roles, identity
 * strings) and still generation, which filters this project's cast against a
 * slot's `depicts` in memory — one rule, in one place, so the generator and
 * the price estimate cannot disagree about whom a still shows.
 *
 * The cast is seeded from the book's principals each time the book is
 * drafted (decision 253 (j)), so the producer's only job is the photograph.
 * A person the producer removes is dismissed rather than deleted: the row
 * stays, invisible, so the next draft cannot bring them back. Every reader
 * here skips dismissed rows; only the seeder and `insertCastMember` see them.
 */

/** A named person a book carries: a `Principal` or a `Character` both fit. */
export type BookPerson = {
  name: string
  role: string
  identityString: string
  guardrail: string
  depiction?: Depiction
}

function toMember(row: CastMemberRow): CastMember {
  return CastMemberSchema.parse({
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    role: row.role,
    identityString: row.identityString,
    guardrail: row.guardrail,
    kind: row.kind,
    xHandle: row.xHandle,
    channelCharacterId: row.channelCharacterId,
    photos: row.photos,
  })
}

const active = (projectId: string) =>
  and(eq(castMembers.projectId, projectId), isNull(castMembers.dismissedAt))

const X_HANDLE_RE = /^[a-z0-9_]{1,15}$/

export async function listCastMembers(db: Database, projectId: string): Promise<CastMember[]> {
  const rows = await db
    .select()
    .from(castMembers)
    .where(active(projectId))
    // The id breaks the tie: two members seeded in one statement share a
    // timestamp, and `newId` mints in creation order (decision 267), so
    // this is insertion order.
    .orderBy(asc(castMembers.createdAt), asc(castMembers.id))
  return rows.map(toMember)
}

/** The names of the people the producer removed from this project's cast. */
export async function listDismissedCastNames(db: Database, projectId: string): Promise<string[]> {
  const rows = await db
    .select({ name: castMembers.name })
    .from(castMembers)
    .where(and(eq(castMembers.projectId, projectId), isNotNull(castMembers.dismissedAt)))
    .orderBy(asc(castMembers.createdAt), asc(castMembers.id))
  return rows.map((row) => row.name)
}

/**
 * The people the producer removed, for the Director's Book (decision 536):
 * name, role and kind, each name once, leaving out any name a live member
 * carries in any case. The book is told these names so a redraft keeps them
 * for the same people: the seeder matches by exact name, so a renamed
 * character ("Helen" as "Hannah") was cast beside the removed one. A removed
 * person the book names again stays removed and is offered for restore.
 */
export async function listRemovedCastForBook(
  db: Database,
  projectId: string,
): Promise<{ name: string; role: string; kind: CastKind }[]> {
  const rows = await db
    .select({
      name: castMembers.name,
      role: castMembers.role,
      kind: castMembers.kind,
      dismissedAt: castMembers.dismissedAt,
    })
    .from(castMembers)
    .where(eq(castMembers.projectId, projectId))
    .orderBy(asc(castMembers.createdAt), asc(castMembers.id))
  const key = (name: string) => name.trim().toLowerCase()
  const seen = new Set(rows.filter((row) => row.dismissedAt === null).map((row) => key(row.name)))
  const removed: { name: string; role: string; kind: CastKind }[] = []
  for (const row of rows) {
    if (row.dismissedAt === null || !key(row.name) || seen.has(key(row.name))) continue
    seen.add(key(row.name))
    removed.push({ name: row.name.trim(), role: row.role.trim(), kind: row.kind })
  }
  return removed
}

export async function getCastMember(db: Database, id: string): Promise<CastMember | null> {
  const [row] = await db
    .select()
    .from(castMembers)
    .where(and(eq(castMembers.id, id), isNull(castMembers.dismissedAt)))
    .limit(1)
  return row ? toMember(row) : null
}

/**
 * Add a person by hand. Re-adding someone the producer dismissed revives the
 * same row (the unique name index would refuse a second one), with the new
 * role and whatever identity string and guardrail it already held; the
 * photos were deleted at dismissal and start empty.
 */
export async function insertCastMember(
  db: Database,
  input: {
    projectId: string
    name: string
    role: string
    kind?: CastKind
    identityString?: string
  },
): Promise<CastMember> {
  const name = input.name.trim()
  const role = input.role.trim()
  const identityString = input.identityString?.trim()
  if (!name) throw new ValidationError('A cast member needs a name.', { field: 'name' })
  if (!role) throw new ValidationError('A cast member needs a role.', { field: 'role' })
  const [same] = await db
    .select({ id: castMembers.id, dismissedAt: castMembers.dismissedAt })
    .from(castMembers)
    .where(and(eq(castMembers.projectId, input.projectId), eq(castMembers.name, name)))
    .limit(1)
  if (same && same.dismissedAt === null) {
    throw new ValidationError('Someone with that exact name is already in the cast.', {
      field: 'name',
    })
  }
  if (same) {
    // A fresh `createdAt`: re-adding is adding, and the list is ordered
    // oldest first, so a reused row must not carry the place the book first
    // gave it (decision 267). It comes from `now()`, the DATABASE clock, the
    // same one the insert path's `defaultNow()` uses. A `new Date()` here
    // reads the Node clock instead, and the two drift: when Node runs behind
    // Postgres the revived row sorts before rows inserted before it and leads
    // the references sent to the image model, which is the bug this prevents.
    const [revived] = await db
      .update(castMembers)
      .set({
        role,
        kind: input.kind ?? 'real',
        ...(identityString !== undefined ? { identityString } : {}),
        dismissedAt: null,
        photos: [],
        createdAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(castMembers.id, same.id))
      .returning()
    return toMember(revived!)
  }
  const [row] = await db
    .insert(castMembers)
    .values({
      projectId: input.projectId,
      name,
      role,
      kind: input.kind ?? 'real',
      ...(identityString !== undefined ? { identityString } : {}),
    })
    .returning()
  return toMember(row!)
}

export async function updateCastMember(
  db: Database,
  id: string,
  patch: Partial<Pick<CastMember, 'name' | 'role' | 'identityString' | 'guardrail'>>,
): Promise<CastMember> {
  const values: Partial<typeof castMembers.$inferInsert> = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new ValidationError('A cast member needs a name.', { field: 'name' })
    values.name = name
  }
  if (patch.role !== undefined) values.role = patch.role.trim()
  if (patch.identityString !== undefined) values.identityString = patch.identityString.trim()
  if (patch.guardrail !== undefined) values.guardrail = patch.guardrail.trim()
  const [row] = await db
    .update(castMembers)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(castMembers.id, id), isNull(castMembers.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Cast member ${id} no longer exists`, { field: 'id' })
  return toMember(row)
}

/** Replace the photo list. At most four; the schema and this check agree. */
export async function setCastPhotos(
  db: Database,
  id: string,
  photos: readonly CastPhoto[],
): Promise<CastMember> {
  if (photos.length > MAX_CAST_PHOTOS) {
    throw new ValidationError(
      `A cast member keeps at most ${MAX_CAST_PHOTOS} photos; remove one first.`,
      { field: 'photos' },
    )
  }
  const [row] = await db
    .update(castMembers)
    .set({ photos: photos as unknown as Record<string, unknown>[], updatedAt: new Date() })
    .where(and(eq(castMembers.id, id), isNull(castMembers.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Cast member ${id} no longer exists`, { field: 'id' })
  return toMember(row)
}

/**
 * "Remove person": the row is kept, marked dismissed and emptied of photos
 * (the caller deletes the objects). The name is remembered so a redraft of
 * the Director's Book does not seed the same person again.
 */
export async function dismissCastMember(db: Database, id: string): Promise<void> {
  await db
    .update(castMembers)
    .set({ dismissedAt: new Date(), photos: [], updatedAt: new Date() })
    .where(eq(castMembers.id, id))
}

/** Hard delete, for tests and for tearing a project's cast down completely. */
export async function deleteCastMember(db: Database, id: string): Promise<void> {
  await db.delete(castMembers).where(eq(castMembers.id, id))
}

/**
 * Forget the people the producer removed (decision 550): their rows are
 * deleted, so nothing remembers the names. A redraft that starts the cast
 * over calls this, since a remembered name is handed back to the book and
 * then stays removed (decisions 536, 291), which leaves no way to a new cast.
 * Live members are never touched. The photos went at removal, so no object
 * is orphaned.
 *
 * `only: 'channel-character'` forgets just the channel's recurring character,
 * so the book's draft seeds it again before anything else is forgotten.
 * Returns the names forgotten, in the cast's order.
 */
export async function forgetRemovedCast(
  db: Database,
  projectId: string,
  only?: 'channel-character',
): Promise<string[]> {
  const rows = await db
    .delete(castMembers)
    .where(
      and(
        eq(castMembers.projectId, projectId),
        isNotNull(castMembers.dismissedAt),
        only === 'channel-character' ? isNotNull(castMembers.channelCharacterId) : undefined,
      ),
    )
    .returning({ id: castMembers.id, name: castMembers.name, createdAt: castMembers.createdAt })
  return rows
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
    .map((row) => row.name)
}

/**
 * The X handle this person posts under (decision 284). Stored lower case
 * without a leading `@`, whatever case or form the owner typed it in, so the
 * social card's avatar lookup (`castMemberByXHandle`) is a plain equality
 * check. `null` clears it.
 */
export async function setCastXHandle(
  db: Database,
  castMemberId: string,
  handle: string | null,
): Promise<void> {
  const value = handle === null ? null : handle.trim().replace(/^@/, '').toLowerCase()
  if (value !== null && !X_HANDLE_RE.test(value)) {
    throw new ValidationError('That is not a valid X handle.', { field: 'xHandle' })
  }
  await db
    .update(castMembers)
    .set({ xHandle: value, updatedAt: new Date() })
    .where(eq(castMembers.id, castMemberId))
}

/**
 * The cast member this handle belongs to, if any (decision 284, spec section
 * 8.4's avatar rule). Case-insensitive, scoped to one project, and never
 * matches a dismissed member.
 */
export async function castMemberByXHandle(
  db: Database,
  projectId: string,
  handle: string,
): Promise<CastMember | null> {
  const value = handle.trim().replace(/^@/, '').toLowerCase()
  const [row] = await db
    .select()
    .from(castMembers)
    .where(and(active(projectId), sql`lower(${castMembers.xHandle}) = ${value}`))
    .limit(1)
  return row ? toMember(row) : null
}

/**
 * Seed the cast from a freshly drafted Director's Book (decision 253 (j)).
 *
 * Every named principal becomes a member, with the book's role, identity
 * string and guardrail, so the name and description are written before the
 * producer opens the card. Anonymous principals are unnamed by definition
 * and are skipped. A name already in the cast, live or dismissed, compared
 * without regard to case, is left alone: what the producer edited or removed
 * stays edited or removed. Returns the members it added.
 */
export async function seedCastFromPrincipals(
  db: Database,
  projectId: string,
  principals: readonly Principal[],
): Promise<CastMember[]> {
  const existing = await db
    .select({ name: castMembers.name })
    .from(castMembers)
    .where(eq(castMembers.projectId, projectId))
  const taken = new Set(existing.map((row) => row.name.trim().toLowerCase()))

  const added: CastMember[] = []
  for (const principal of principals) {
    if (principal.depiction === 'anonymous') continue
    const name = principal.name.trim()
    const key = name.toLowerCase()
    if (!name || taken.has(key)) continue
    taken.add(key)
    const [row] = await db
      .insert(castMembers)
      .values({
        projectId,
        name,
        role: principal.role.trim(),
        identityString: principal.identityString.trim(),
        guardrail: principal.guardrail.trim(),
      })
      // Two drafts racing on the same book must not fail the step.
      .onConflictDoNothing()
      .returning()
    if (row) added.push(toMember(row))
  }
  return added
}

/**
 * Seed the cast from the book's invented characters (the psych channel's
 * per-film cast). Same skip rules as `seedCastFromPrincipals`: a name already
 * in the cast, live or dismissed, in any case, is left alone. Returns the
 * members it added, each `kind: 'invented'`.
 */
export async function seedCastFromCharacters(
  db: Database,
  projectId: string,
  characters: readonly Character[],
): Promise<CastMember[]> {
  const existing = await db
    .select({ name: castMembers.name })
    .from(castMembers)
    .where(eq(castMembers.projectId, projectId))
  const taken = new Set(existing.map((row) => row.name.trim().toLowerCase()))

  const added: CastMember[] = []
  for (const character of characters) {
    const name = character.name.trim()
    const key = name.toLowerCase()
    if (!name || taken.has(key)) continue
    taken.add(key)
    const [row] = await db
      .insert(castMembers)
      .values({
        projectId,
        name,
        role: character.role.trim(),
        identityString: character.identityString.trim(),
        guardrail: character.guardrail.trim(),
        kind: 'invented',
      })
      .onConflictDoNothing()
      .returning()
    if (row) added.push(toMember(row))
  }
  return added
}

/**
 * Whether this project's cast already holds the channel's recurring
 * character, live or dismissed: by its id, or by its name in any case (the
 * unique name index would refuse a second one anyway). The caller asks before
 * it copies any photo, so a retry never copies twice.
 */
export async function castHasChannelCharacter(
  db: Database,
  projectId: string,
  character: Pick<ChannelCharacter, 'id' | 'name'>,
): Promise<boolean> {
  const rows = await db
    .select({ name: castMembers.name, channelCharacterId: castMembers.channelCharacterId })
    .from(castMembers)
    .where(eq(castMembers.projectId, projectId))
  const key = character.name.trim().toLowerCase()
  return rows.some(
    (row) => row.channelCharacterId === character.id || row.name.trim().toLowerCase() === key,
  )
}

/**
 * Seed the film's cast with the channel's recurring character, photos already
 * copied to this project's keys by the caller. An invented member linked to
 * the character (`channelCharacterId`), carrying its own copies of the photos
 * so redrawing or removing the character in Settings never touches the film.
 * Skips, returning null, when the character's name or id is already in the
 * cast, live or dismissed.
 */
export async function seedCastFromChannelCharacter(
  db: Database,
  projectId: string,
  character: ChannelCharacter,
  photos: readonly CastPhoto[],
): Promise<CastMember | null> {
  if (await castHasChannelCharacter(db, projectId, character)) return null
  const name = character.name.trim()
  if (!name) return null
  const [row] = await db
    .insert(castMembers)
    .values({
      projectId,
      name,
      role: character.role.trim(),
      identityString: character.identityString.trim(),
      guardrail: character.guardrail.trim(),
      kind: 'invented',
      channelCharacterId: character.id,
      photos: photos.map((photo) => ({
        ...photo,
        origin: 'generated' as const,
      })) as unknown as Record<string, unknown>[],
    })
    .onConflictDoNothing()
    .returning()
  return row ? toMember(row) : null
}

/** The removed members a book still names, each with the principal that names it. */
async function removedNamedBy(
  db: Database,
  projectId: string,
  principals: readonly BookPerson[],
): Promise<{ row: CastMemberRow; principal: BookPerson }[]> {
  const rows = await db.select().from(castMembers).where(eq(castMembers.projectId, projectId))
  const key = (name: string) => name.trim().toLowerCase()
  // A name someone live already carries, in any case, is never offered back:
  // the hand-add revival matches exact names, so a removed "Emad Mostaque"
  // can sit beside a live "emad mostaque", and restoring would cast him twice.
  const live = new Set(rows.filter((row) => row.dismissedAt === null).map((row) => key(row.name)))
  const byName = new Map(
    rows
      .filter((row) => row.dismissedAt !== null && !live.has(key(row.name)))
      .map((row) => [key(row.name), row]),
  )
  const found: { row: CastMemberRow; principal: BookPerson }[] = []
  for (const principal of principals) {
    if (principal.depiction === 'anonymous') continue
    const row = byName.get(key(principal.name))
    if (!row) continue
    byName.delete(key(principal.name))
    found.push({ row, principal })
  }
  return found
}

/**
 * The people the producer removed whom the Director's Book still names
 * (decision 291): what "Restore from the book" would bring back. Matched as
 * seeding matches, without regard to case; anonymous principals have no name
 * to match.
 */
export async function restorableCastNames(
  db: Database,
  projectId: string,
  principals: readonly BookPerson[],
): Promise<string[]> {
  return (await removedNamedBy(db, projectId, principals)).map(({ row }) => row.name)
}

/**
 * "Restore from the book" (decision 291). Removals stick when the book is
 * drafted again, so a producer who removed the cast to start over had no way
 * back but retyping every name. This revives every removed member the book
 * still names, with the book's current role, identity string and guardrail;
 * the photos were deleted at removal and start empty. A revived member goes
 * where a new one goes (decision 267). Live members, and removed names the
 * book does not carry, are left as they are. Returns the members restored.
 */
export async function restoreCastFromPrincipals(
  db: Database,
  projectId: string,
  principals: readonly BookPerson[],
): Promise<CastMember[]> {
  const restored: CastMember[] = []
  for (const { row, principal } of await removedNamedBy(db, projectId, principals)) {
    const [revived] = await db
      .update(castMembers)
      .set({
        role: principal.role.trim(),
        identityString: principal.identityString.trim(),
        guardrail: principal.guardrail.trim(),
        dismissedAt: null,
        photos: [],
        // The database clock, as `insertCastMember`'s revival uses (decision 267).
        createdAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(castMembers.id, row.id))
      .returning()
    if (revived) restored.push(toMember(revived))
  }
  return restored
}
