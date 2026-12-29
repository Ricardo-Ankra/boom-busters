import { channelForProject, getProject, listCastMembers } from '@boom-busters/db'
import {
  castRealPeople,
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

/** Whom a film's pictures may not show, and whom only when they are listed. */
export interface FilmPeople {
  withheld: string[]
  /** Real people the owner cast and had painted, by the names the cast uses. */
  ownerCast: string[]
}

const NOBODY: FilmPeople = { withheld: [], ownerCast: [] }

/** A film's real people, from rows already loaded. */
export function filmPeopleFrom(
  book: DirectorsBook | null,
  castMode: CastMode,
  cast: readonly Pick<CastMember, 'name' | 'photos'>[],
): FilmPeople {
  const ownerCast = castRealPeople(book, ownerCastNames(castMode, withPortraits(cast)))
  return { withheld: withheldPeople(book, ownerCast), ownerCast }
}

/** A project's real people; nobody without a readable book. */
export async function filmPeopleFor(projectId: string): Promise<FilmPeople> {
  const project = await getProject(db, projectId)
  const book = DirectorsBookSchema.safeParse(project?.direction)
  if (!book.success) return NOBODY
  // Most films hold nobody back, and then the cast changes nothing.
  if (withheldPeople(book.data).length === 0) return NOBODY
  const [{ bible }, cast] = await Promise.all([
    channelForProject(db, projectId),
    listCastMembers(db, projectId),
  ])
  return filmPeopleFrom(book.data, bible.castMode, cast)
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
  const held = withheldPersonIn(brief, filmPeopleFrom(book, castMode, cast).withheld)
  if (held !== null) return { name: held, hasPortrait: false }
  const drawn = withheldPersonIn(brief, withheldPeople(book))
  return drawn === null ? null : { name: drawn, hasPortrait: true }
}

function withPortraits(cast: readonly Pick<CastMember, 'name' | 'photos'>[]) {
  return cast.map((member) => ({ name: member.name, photographed: member.photos.length > 0 }))
}
