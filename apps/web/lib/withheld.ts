import { channelForProject, getProject, listCastMembers } from '@boom-busters/db'
import {
  DirectorsBookSchema,
  ownerCastNames,
  withheldPeople,
  withheldPersonIn,
} from '@boom-busters/schemas'
import type { CastMember, CastMode, DirectorsBook } from '@boom-busters/schemas'
import { db } from '@/lib/db'

/**
 * Who a film never draws (decisions 574 and 589), read in one place so the
 * format picker, the redirect, the board and the image call cannot disagree:
 * the book's archival-only people, less the ones the owner has cast.
 */

/** The people a film holds back, from rows already loaded. */
export function withheldFrom(
  book: DirectorsBook | null,
  castMode: CastMode,
  cast: readonly Pick<CastMember, 'name' | 'photos'>[],
): string[] {
  return withheldPeople(book, ownerCastNames(castMode, withPortraits(cast)))
}

/** The real people a project's pictures may not show; none without a readable book. */
export async function withheldFor(projectId: string): Promise<string[]> {
  const project = await getProject(db, projectId)
  const book = DirectorsBookSchema.safeParse(project?.direction)
  if (!book.success) return []
  // Most films hold nobody back, and then the cast changes nothing.
  if (withheldPeople(book.data).length === 0) return []
  const [{ bible }, cast] = await Promise.all([
    channelForProject(db, projectId),
    listCastMembers(db, projectId),
  ])
  return withheldFrom(book.data, bible.castMode, cast)
}

/**
 * The real person a held shot could show as a painting, and whether their
 * portrait exists already. Null in a real-cast film, where the Direction card
 * decides who is shown. Someone still held back comes before someone cast.
 */
export function paintableIn(
  brief: { prompt?: string | undefined; depicts?: readonly string[] | undefined },
  book: DirectorsBook | null,
  castMode: CastMode,
  cast: readonly Pick<CastMember, 'name' | 'photos'>[],
): { name: string; hasPortrait: boolean } | null {
  if (castMode !== 'invented') return null
  const held = withheldPersonIn(brief, withheldFrom(book, castMode, cast))
  if (held !== null) return { name: held, hasPortrait: false }
  const drawn = withheldPersonIn(brief, withheldPeople(book))
  return drawn === null ? null : { name: drawn, hasPortrait: true }
}

function withPortraits(cast: readonly Pick<CastMember, 'name' | 'photos'>[]) {
  return cast.map((member) => ({ name: member.name, photographed: member.photos.length > 0 }))
}
