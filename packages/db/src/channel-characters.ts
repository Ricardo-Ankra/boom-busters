import { and, desc, eq, isNull } from 'drizzle-orm'
import { ChannelCharacterSchema, MAX_CAST_PHOTOS, ValidationError } from '@boom-busters/schemas'
import type { CastPhoto, ChannelCharacter } from '@boom-busters/schemas'
import type { Database } from './client'
import { channelCharacters } from './schema'
import type { ChannelCharacterRow } from './schema'

/**
 * A channel's recurring painted character: drawn once in Settings, copied into
 * each film's cast. Redrawing or removing it dismisses the row rather than
 * deleting it, so a film that already copied it keeps a readable origin. Every
 * reader here skips dismissed rows.
 */

function toCharacter(row: ChannelCharacterRow): ChannelCharacter {
  return ChannelCharacterSchema.parse({
    id: row.id,
    channelId: row.channelId,
    name: row.name,
    role: row.role,
    identityString: row.identityString,
    guardrail: row.guardrail,
    photos: row.photos,
  })
}

/** The newest character the channel has not dismissed, or null. */
export async function getActiveChannelCharacter(
  db: Database,
  channelId: string,
): Promise<ChannelCharacter | null> {
  const [row] = await db
    .select()
    .from(channelCharacters)
    .where(and(eq(channelCharacters.channelId, channelId), isNull(channelCharacters.dismissedAt)))
    // The id breaks a timestamp tie: `newId` mints in creation order.
    .orderBy(desc(channelCharacters.createdAt), desc(channelCharacters.id))
    .limit(1)
  return row ? toCharacter(row) : null
}

export async function createChannelCharacter(
  db: Database,
  input: {
    channelId: string
    name: string
    role: string
    identityString: string
    guardrail: string
  },
): Promise<ChannelCharacter> {
  const name = input.name.trim()
  const role = input.role.trim()
  if (!name) throw new ValidationError('A character needs a name.', { field: 'name' })
  if (!role) throw new ValidationError('A character needs a role.', { field: 'role' })
  const [row] = await db
    .insert(channelCharacters)
    .values({
      channelId: input.channelId,
      name,
      role,
      identityString: input.identityString.trim(),
      guardrail: input.guardrail.trim(),
    })
    .returning()
  return toCharacter(row!)
}

export async function updateChannelCharacter(
  db: Database,
  id: string,
  patch: Partial<Pick<ChannelCharacter, 'name' | 'role' | 'identityString' | 'guardrail'>>,
): Promise<ChannelCharacter> {
  const values: Partial<typeof channelCharacters.$inferInsert> = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new ValidationError('A character needs a name.', { field: 'name' })
    values.name = name
  }
  if (patch.role !== undefined) values.role = patch.role.trim()
  if (patch.identityString !== undefined) values.identityString = patch.identityString.trim()
  if (patch.guardrail !== undefined) values.guardrail = patch.guardrail.trim()
  const [row] = await db
    .update(channelCharacters)
    .set({ ...values, updatedAt: new Date() })
    .where(and(eq(channelCharacters.id, id), isNull(channelCharacters.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Channel character ${id} no longer exists`, { field: 'id' })
  return toCharacter(row)
}

/** Replace the photo list. At most four, as for a cast member. */
export async function setChannelCharacterPhotos(
  db: Database,
  id: string,
  photos: readonly CastPhoto[],
): Promise<ChannelCharacter> {
  if (photos.length > MAX_CAST_PHOTOS) {
    throw new ValidationError(`A character keeps at most ${MAX_CAST_PHOTOS} photos.`, {
      field: 'photos',
    })
  }
  const [row] = await db
    .update(channelCharacters)
    .set({ photos: photos as unknown as Record<string, unknown>[], updatedAt: new Date() })
    .where(and(eq(channelCharacters.id, id), isNull(channelCharacters.dismissedAt)))
    .returning()
  if (!row) throw new ValidationError(`Channel character ${id} no longer exists`, { field: 'id' })
  return toCharacter(row)
}

/** Redraw or remove: the row stays, marked dismissed, so films that copied it are unaffected. */
export async function dismissChannelCharacter(db: Database, id: string): Promise<void> {
  await db
    .update(channelCharacters)
    .set({ dismissedAt: new Date(), updatedAt: new Date() })
    .where(eq(channelCharacters.id, id))
}
