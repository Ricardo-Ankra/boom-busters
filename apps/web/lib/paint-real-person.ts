import {
  getCastMember,
  insertCastMember,
  listCastMembers,
  updateCastMember,
} from '@boom-busters/db'
import { realPersonLook, withheldPeople } from '@boom-busters/schemas'
import type { CastMember, DirectorsBook } from '@boom-busters/schemas'
import { makePortrait } from '@/inngest/lib/cast-portraits'
import { db } from '@/lib/db'
import { storageConfigured } from '@/lib/storage'

/**
 * Casting a real person the film holds back (decision 589): they join the cast
 * as themselves (`kind: 'real'`, so Publish names them as a real person) and
 * get one painted portrait, which is what lets the film's pictures show them.
 */

export type Painted = { ok: true; member: CastMember } | { ok: false; error: string }

const NO_STORAGE = 'Portraits need R2 configured; there is nowhere to store them.'

/** What the book says of a held person: the principal whose entry names them. */
function principalFor(book: DirectorsBook, name: string) {
  return book.principals.find((person) =>
    withheldPeople({ principals: [person] }).some((held) => held === name),
  )
}

/** The cast member who is this person and no one else, with or without a title. */
async function memberFor(projectId: string, name: string): Promise<CastMember | undefined> {
  const alone = (entry: string) =>
    withheldPeople({ principals: [{ name: entry, depiction: 'archival-only' }] })
  return (await listCastMembers(db, projectId)).find((member) => {
    const people = alone(member.name)
    return people.length === 1 && people[0]!.toLowerCase() === name.toLowerCase()
  })
}

/** One portrait for a member who has none. A failure keeps the member, so a second press only paints. */
export async function paintMember(member: CastMember): Promise<Painted> {
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  if (member.identityString.trim() === '') {
    await updateCastMember(db, member.id, { identityString: realPersonLook(member) })
  }
  const portrait = await makePortrait(member.id)
  if (!portrait.ok) {
    return {
      ok: false,
      error: `${member.name} is in the cast, but the portrait could not be painted: ${portrait.reason} Press again to retry.`,
    }
  }
  const painted = await getCastMember(db, member.id)
  return painted && painted.photos.length > 0
    ? { ok: true, member: painted }
    : { ok: false, error: `${member.name} was removed from the cast.` }
}

/** The held person as a cast member with a portrait, added and painted where needed. */
export async function castAndPaint(
  projectId: string,
  book: DirectorsBook,
  name: string,
): Promise<Painted> {
  // Before anyone is added: with nowhere to keep a portrait the press changes nothing.
  if (!storageConfigured()) return { ok: false, error: NO_STORAGE }
  const known = await memberFor(projectId, name)
  if (known) return known.photos.length > 0 ? { ok: true, member: known } : paintMember(known)
  const principal = principalFor(book, name)
  // The cast's role is shorter than the book's.
  const role = (principal?.role ?? 'a real person in this story').slice(0, 200)
  const member = await insertCastMember(db, {
    projectId,
    name,
    role,
    identityString: realPersonLook({ role, identityString: principal?.identityString ?? '' }),
  })
  return paintMember(member)
}
