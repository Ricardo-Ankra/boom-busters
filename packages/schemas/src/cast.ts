import { z } from 'zod'

/**
 * The cast (decision 253): the real people a film shows, with the producer's
 * reference photographs of them.
 *
 * A text prompt cannot reproduce a face the image model never memorised, so
 * a likeness comes from photographs passed with the prompt. The cast is where
 * those photographs live: per project, one entry per person, up to four
 * photos, reused by every still (and later every hero clip) that depicts
 * them. It is its own table rather than part of the Director's Book because
 * the book's card leaves the screen when the plan is approved and the faces
 * are needed for the rest of the film.
 */

export const CAST_PHOTO_VIEWS = ['front', 'three-quarter', 'profile', 'full', 'other'] as const
export const CastPhotoViewSchema = z.enum(CAST_PHOTO_VIEWS)
export type CastPhotoView = z.infer<typeof CastPhotoViewSchema>

export const CAST_PHOTO_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const
export const CastPhotoMimeSchema = z.enum(CAST_PHOTO_MIME)
export type CastPhotoMime = z.infer<typeof CastPhotoMimeSchema>

/** Two to four help; more than four is noise the model averages into a stranger. */
export const MAX_CAST_PHOTOS = 4

/** Where a photo came from: the producer's upload, or a portrait the app generated. */
export const CAST_PHOTO_ORIGINS = ['uploaded', 'generated'] as const

/** A cast member is a real person shown by likeness, or an invented character. */
export const CAST_KINDS = ['real', 'invented'] as const
export const CastKindSchema = z.enum(CAST_KINDS)
export type CastKind = z.infer<typeof CastKindSchema>

export const CastPhotoSchema = z.object({
  /** boom-busters/cast/<projectId>/<contentHash>.<ext> */
  r2Key: z.string().min(1),
  contentHash: z.string().min(1),
  mimeType: CastPhotoMimeSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  view: CastPhotoViewSchema,
  /** Where the producer found it. Provenance, not a licence: the photo is conditioning input, never output. */
  sourceUrl: z.string().url().optional(),
  origin: z.enum(CAST_PHOTO_ORIGINS).default('uploaded'),
  /** The style a generated portrait was drawn under (see styleKeyOf); absent for an upload or a photograph channel. */
  styleKey: z.string().min(1).optional(),
})
export type CastPhoto = z.infer<typeof CastPhotoSchema>

/**
 * The identity and guardrail limits (decision 293): one source for this
 * schema, the describe prompt that states them and the repair that trims to them.
 */
export const CAST_IDENTITY_MAX = 600
export const CAST_GUARDRAIL_MAX = 600
export const CHANNEL_CHARACTER_NAME_MAX = 120
export const CHANNEL_CHARACTER_ROLE_MAX = 200

/** The exclusions every channel's default guardrail ends with, after its own first clause. */
export const DEFAULT_GUARDRAIL_SUFFIX = '; never mocked, caricatured or shown in humiliation'

export const CastMemberSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  /** Exact full name: the join key `depicts` and the book's principals use. */
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().min(1).max(200),
  kind: CastKindSchema.default('real'),
  /** Written from the photos by a vision call, then edited by hand. Empty until then. */
  identityString: z.string().max(CAST_IDENTITY_MAX),
  guardrail: z.string().max(CAST_GUARDRAIL_MAX),
  /** Lower case, no `@` (decision 284). Optional so existing fixtures keep compiling. */
  xHandle: z
    .string()
    .regex(/^[a-z0-9_]{1,15}$/)
    .nullable()
    .optional(),
  photos: z.array(CastPhotoSchema).max(MAX_CAST_PHOTOS),
  /** The channel character this member was copied from, if any. It stays after that character is redrawn or removed: it only records where the copy came from. */
  channelCharacterId: z.string().min(1).nullable().optional(),
})
export type CastMember = z.infer<typeof CastMemberSchema>

/**
 * A channel's one recurring painted character (the psych channel's "you"):
 * drawn once per channel in Settings and copied into each film's cast. Same
 * shape as a cast member, owned by the channel rather than a project.
 */
export const ChannelCharacterSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  name: z.string().trim().min(1).max(CHANNEL_CHARACTER_NAME_MAX),
  role: z.string().trim().min(1).max(CHANNEL_CHARACTER_ROLE_MAX),
  identityString: z.string().max(CAST_IDENTITY_MAX),
  guardrail: z.string().max(CAST_GUARDRAIL_MAX),
  photos: z.array(CastPhotoSchema).max(MAX_CAST_PHOTOS),
  /**
   * The owner's own picture of the character (decision 533): the look is
   * written from it and the front candidates are drawn from it. Not a face
   * photo, and never copied into a film. Null when none was uploaded.
   */
  reference: CastPhotoSchema.nullable().default(null),
})
export type ChannelCharacter = z.infer<typeof ChannelCharacterSchema>

/** The role every channel character carries (decision 533): the card no longer asks for it. */
export const CHANNEL_CHARACTER_ROLE = 'the viewer'

/** The order references are sent: a front view first, then upload order. */
export function referencePhotos(member: Pick<CastMember, 'photos'>, limit = 1): CastPhoto[] {
  const front = member.photos.filter((photo) => photo.view === 'front')
  const rest = member.photos.filter((photo) => photo.view !== 'front')
  return [...front, ...rest].slice(0, Math.max(0, limit))
}

/**
 * What one still carries of the people in it, as the app's own policy
 * (decision 264). The routed model's own limits sit above this and are asked
 * for separately. People come before the set's plates when both cannot fit,
 * because a wrong face is worse than a wrong room.
 */
export const MAX_CHARACTER_REFERENCES = 3

/**
 * How the reference slots are spent across the people in the frame.
 *
 * Everyone depicted gets a photograph first, because a face that is never
 * shown cannot be matched at all. Whatever is left goes round-robin to
 * further angles of those same people, front view first. One person in the
 * frame is the common case, and three views of them pin a likeness far
 * better than one — which is what the Cast card has been asking for all
 * along, and what every angle past the first was never used for.
 *
 * The extra angles are only ever spent on photographs the producer actually
 * uploaded, so a cast of single front views behaves exactly as before.
 * Pure, so the live set harness spends the slots exactly as the app does.
 */
export function spreadReferencePhotos<M extends Pick<CastMember, 'photos'>>(
  members: readonly M[],
  budget: number,
): { member: M; photo: CastPhoto }[] {
  const queues = members.map((member) =>
    referencePhotos(member, budget).map((photo) => ({ member, photo })),
  )
  const chosen: { member: M; photo: CastPhoto }[] = []
  for (let round = 0; round < budget; round += 1) {
    for (const queue of queues) {
      if (chosen.length >= budget) return chosen
      const next = queue[round]
      if (next) chosen.push(next)
    }
  }
  return chosen
}

/** The extension a stored photo takes from its MIME type. */
export function castPhotoExtension(mimeType: CastPhotoMime): 'jpg' | 'png' | 'webp' {
  return mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp'
}

/** Lower-cased, trimmed, runs of whitespace collapsed: how two names are compared. */
function normaliseName(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** What may follow the name in a "depicts" entry: a role after a comma, a bracket, a dash. */
const AFTER_NAME = /^\s*[,;:(/.\-\u2013\u2014]/

/**
 * Whether one list entry names this thing, where the join key is an exact
 * name the model was asked to write alone.
 *
 * Two joins use it: a still brief's "depicts" against the cast, and its
 * "set" against the project's sets. The model does not always comply: the
 * plan of 2026-09-19 wrote "Emad Mostaque, founder and former CEO of
 * Stability AI", the prompt's own "full name and role" phrasing carried
 * into the list, and an exact-string join read every such entry as a
 * stranger. Six cast stills were routed, priced and generated as plain
 * ones, with no reference photograph, while the two whose list held the
 * bare name went to the likeness generator.
 *
 * So an entry names a thing when, ignoring case and runs of whitespace, it
 * IS the name, or it begins with the name and goes on with a separator. A
 * name that merely appears inside a longer entry ("an aide to Emad
 * Mostaque") does not match, and neither does a longer name that happens
 * to start the same way.
 */
export function nameMatches(entry: string, name: string): boolean {
  const wanted = normaliseName(name)
  const given = normaliseName(entry)
  if (wanted.length === 0 || given.length === 0) return false
  if (given === wanted) return true
  return given.startsWith(wanted) && AFTER_NAME.test(given.slice(wanted.length))
}

/**
 * The cast members a brief's "depicts" list names, in cast order, each once.
 * THE join between a brief and the cast. Routing, pricing, the photographs
 * sent and the altered-content label all go through it, so none of them can
 * answer differently.
 */
export function depictedMembers<T extends Pick<CastMember, 'name'>>(
  depicts: readonly string[] | undefined,
  cast: readonly T[],
): T[] {
  const entries = (depicts ?? []).filter((entry) => entry.trim().length > 0)
  if (entries.length === 0) return []
  return cast.filter((member) => entries.some((entry) => nameMatches(entry, member.name)))
}
