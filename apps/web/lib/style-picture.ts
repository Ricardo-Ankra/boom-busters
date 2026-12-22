import 'server-only'

import { getChannel } from '@boom-busters/db'
import { DEFAULT_PAINTED_STYLE_LINE, imageLookOf } from '@boom-busters/schemas'
import type { ChannelBible, SlotCandidate, StillBrief, StylePicture } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { channelStyleCandidateKey } from '@/lib/storage'
import { generateStillsInScope } from '@/lib/visual-assets'

/** How many style scenes one draw offers. */
export const STYLE_SCENE_CANDIDATES = 3

/**
 * The route a style scene is drawn on: Gemini 3 Pro takes a style picture as a
 * reference, and a person-free interior is where its output is steadiest.
 * Fixed here, whatever the channel routes its films to, so the draw works on a
 * channel whose stills are routed to a model that takes no style picture.
 */
export const STYLE_SCENE_ROUTE = { provider: 'google', model: 'gemini-3-pro-image' } as const

/**
 * Where this channel's drawn style scenes live, taken from the key helper so
 * there is one spelling of the prefix.
 */
export function styleCandidatePrefix(channelId: string): string {
  const key = channelStyleCandidateKey({ channelId, hash: 'x' })
  return key.slice(0, key.lastIndexOf('/') + 1)
}

/**
 * A style scene: an interior in the channel's look with nobody in it, so the
 * picture the owner picks carries line, colour and finish and no face to be
 * copied into every film.
 */
export function styleSceneBrief(bible: ChannelBible): StillBrief {
  const register = bible.visualRegister.trim()
  const base = "A lived-in interior in keeping with this channel's look"
  return {
    type: 'still',
    coversText: 'A style scene',
    description: 'A person-free interior in the channel look',
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: `${base}${register ? `: ${register}` : ''}. No people anywhere in the picture.`,
  }
}

/**
 * Three style scenes drawn from `source` (an uploaded picture, or the recurring
 * character's), on the channel's own settings and CURRENT bible. Nothing is
 * kept until the owner picks one: the candidates sit under the channel's
 * style-candidates prefix, and the spend is booked to the channel.
 */
export async function drawStyleScenes(
  channelId: string,
  source: StylePicture,
): Promise<SlotCandidate[]> {
  const channel = await getChannel(db, channelId)
  const look = imageLookOf(channel.bible)
  const styleLine = look.medium === 'painting' ? look.styleLine : DEFAULT_PAINTED_STYLE_LINE
  return generateStillsInScope(
    styleSceneBrief(channel.bible),
    {
      settings: channel.settings,
      imageLook: { medium: 'painting', styleLine, stylePicture: source },
      projectId: null,
      channelId,
      cast: [],
      sets: [],
      storeKey: (hash) => channelStyleCandidateKey({ channelId, hash }),
    },
    { stored: STYLE_SCENE_ROUTE, kind: 'still', count: STYLE_SCENE_CANDIDATES },
  )
}
