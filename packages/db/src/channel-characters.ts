import { and, desc, eq, isNull } from 'drizzle-orm'
import {
  CAST_GUARDRAIL_MAX,
  CAST_IDENTITY_MAX,
  CastPhotoSchema,
  CHANNEL_CHARACTER_NAME_MAX,
  CHANNEL_CHARACTER_ROLE_MAX,
  ChannelCharacterSchema,
  MAX_CAST_PHOTOS,
  ValidationError,
} from '@boom-busters/schemas'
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

const CharacterTextSchema = ChannelCharacterSchema.pick({
  name: true,
  role: true,
  identityString: true,
  guardrail: true,
})
type CharacterText = Pick<ChannelCharacter, 'name' | 'role' | 'identityString' | 'guardrail'>

/** What the owner reads when a field is out of bounds: its label and the schema's own limit. */
const FIELD_LIMITS: Record<keyof CharacterText, [label: string, max: number]> = {
  name: ['name', CHANNEL_CHARACTER_NAME_MAX],
  role: ['role', CHANNEL_CHARACTER_ROLE_MAX],
  identityString: ['look', CAST_IDENTITY_MAX],
  guardrail: ['guardrail', CAST_GUARDRAIL_MAX],
}

/**
 * Check the text fields a write carries against the schema every read applies,
 * so a row that cannot be read back is never written. Values arrive trimmed.
 */
function assertValidText(values: Partial<CharacterText>): void {
  const result = CharacterTextSchema.partial().safeParse(values)
  if (result.success) return
  const issue = result.error.issues[0]!
  const field = String(issue.path[0]) as keyof CharacterText
  const [label, max] = FIELD_LIMITS[field] ?? [String(field), 0]
  const message =
    issue.code === 'too_big'
      ? `A character's ${label} can be at most ${max} characters.`
      : `A character needs a ${label}.`
  throw new ValidationError(message, { field })
}

function toCharacter(row: ChannelCharacterRow): ChannelCharacter {
  return ChannelCharacterSchema.parse({
    id: row.id,
    channelId: row.channelId,
    name: row.name,
    role: row.role,
    identityString: row.identityString,
    guardrail: row.guardrail,
    photos: row.photos,
    reference: row.reference ?? null,
  })
}

/**
 * The newest character the channel has not dismissed, or null. A row that
 * fails the schema (written before writes were checked) is logged and treated
 * as no character, so a bad row can never take down Settings or a book draft.
 */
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
  if (!row) return null
  try {
    return toCharacter(row)
  } catch (error) {
    console.error(
      `[channel-characters] row ${row.id} of channel ${channelId} fails the schema and is ignored`,
      error,
    )
    return null
  }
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
  const identityString = input.identityString.trim()
  const guardrail = input.guardrail.trim()
  assertValidText({ name, role, identityString, guardrail })
  const [row] = await db
    .insert(channelCharacters)
    .values({
      channelId: input.channelId,
      name,
      role,
      identityString,
      guardrail,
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
  if (patch.name !== undefined) values.name = patch.name.trim()
  if (patch.role !== undefined) values.role = patch.role.trim()
  if (patch.identityString !== undefined) values.identityString = patch.identityString.trim()
  if (patch.guardrail !== undefined) values.guardrail = patch.guardrail.trim()
  assertValidText(values)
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

/**
 * Record the owner's own picture of the character, or clear it with null
 * (decision 533). The photos are not touched.
 */
export async function setChannelCharacterReference(
  db: Database,
  id: string,
  reference: CastPhoto | null,
): Promise<ChannelCharacter> {
  // A row that cannot be read back is never written: a bad reference would hide the character.
  if (reference !== null && !CastPhotoSchema.safeParse(reference).success) {
    throw new ValidationError('That picture could not be recorded.', { field: 'reference' })
  }
  const [row] = await db
    .update(channelCharacters)
    .set({
      reference: reference as unknown as Record<string, unknown> | null,
      updatedAt: new Date(),
    })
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
