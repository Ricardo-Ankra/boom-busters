import { z } from 'zod'

/**
 * Whose footage an upload is, and a clip's own sound (decision 574).
 *
 * Until now every upload was stored as "Uploaded by owner", which says who
 * pressed the button and nothing about who made the picture. A film that shows
 * news, television or another channel's work needs the answer on record before
 * it is approved, because a claim asks for exactly these four things.
 */

export const RIGHTS_BASES = ['own', 'licensed', 'open', 'press', 'commentary'] as const
export type RightsBasis = (typeof RIGHTS_BASES)[number]

/** The question the card asks, one line per answer. */
export const RIGHTS_LABELS: Record<RightsBasis, string> = {
  own: 'I made it',
  licensed: 'Licensed or bought stock',
  open: 'Public domain or Creative Commons',
  press: 'Company press material',
  commentary: 'News, TV, interview or another channel, which the narration discusses',
}

/** What each answer must carry besides itself. */
const NEEDS: Record<RightsBasis, readonly ('sourceUrl' | 'owner' | 'reason')[]> = {
  own: [],
  licensed: ['sourceUrl'],
  open: ['sourceUrl', 'owner'],
  press: ['sourceUrl', 'owner'],
  commentary: ['sourceUrl', 'owner', 'reason'],
}

export const FootageRightsSchema = z.object({
  basis: z.enum(RIGHTS_BASES),
  /** The page the footage came from. */
  sourceUrl: z.url({ protocol: /^https?$/ }).optional(),
  /** Who made or published it, as the screen credits them. */
  owner: z.string().trim().min(1).max(80).optional(),
  /** What the narration says about it: why this film may show it. */
  reason: z.string().trim().min(1).max(300).optional(),
})
export type FootageRights = z.infer<typeof FootageRightsSchema>

const NEED_WORDS = {
  sourceUrl: 'a link to where it came from',
  owner: 'who made it',
  reason: 'what the narration says about it',
} as const

/** What an upload's rights still lack, in the card's words; empty when they are complete. */
export function rightsGaps(rights: FootageRights | undefined): string[] {
  if (!rights) return ['whose footage it is']
  return NEEDS[rights.basis].filter((need) => !rights[need]).map((need) => NEED_WORDS[need])
}

/** The line the screen prints under footage somebody else made, or null when none is owed. */
export function footageCredit(rights: FootageRights | undefined): string | null {
  if (!rights?.owner || rights.basis === 'own' || rights.basis === 'licensed') return null
  return `Source: ${rights.owner}`
}

/** A heard clip's length: long enough to be a person speaking, short enough to be a quotation. */
export const CLIP_SOUND_MIN_MS = 3_000
export const CLIP_SOUND_MAX_MS = 12_000
/** The share of a film its heard clips may take. */
export const CLIP_SOUND_SHARE_MAX = 0.1

/**
 * The stretch of a clip that plays with its own sound. The narrator finishes
 * the sentence the shot covers, stops, and starts again when the clip ends.
 */
export const ClipSoundSchema = z.object({
  /** Where in the source the heard stretch begins. */
  fromMs: z.number().int().min(0),
  durationMs: z.number().int().min(CLIP_SOUND_MIN_MS).max(CLIP_SOUND_MAX_MS),
  /** What is said, printed under the clip: a translation, or poor sound made readable. */
  subtitle: z.string().trim().min(1).max(200).optional(),
})
export type ClipSound = z.infer<typeof ClipSoundSchema>
