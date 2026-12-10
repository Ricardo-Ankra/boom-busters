import 'server-only'

import { getChannel } from '@boom-busters/db'
import { imageLookOf } from '@boom-busters/schemas'
import type { CastMember, ChannelCharacter, SlotCandidate } from '@boom-busters/schemas'
import { candidateBytes } from '@/lib/candidate-bytes'
import { portraitBrief } from '@/lib/cast-portraits'
import type { PortraitView } from '@/lib/cast-portraits'
import { db } from '@/lib/db'
import { channelCharacterCandidateKey, getObjectBytes } from '@/lib/storage'
import { generateStillsInScope } from '@/lib/visual-assets'

/**
 * The channel's recurring character, drawn in Settings (spec 2026-12-10). The
 * generation runs on the channel's own provider routing and its CURRENT bible
 * look: there is no film here, so there is no frozen bible to read. The cost
 * row carries no project and names the channel.
 */

/** How many front candidates one draw offers. */
export const CHARACTER_CANDIDATES = 3

/** Where this character's drawn candidates live, taken from the key helper so there is one spelling. */
export function characterCandidatePrefix(channelId: string, characterId: string): string {
  const key = channelCharacterCandidateKey({ channelId, characterId, hash: 'x' })
  return key.slice(0, key.lastIndexOf('/') + 1)
}

/**
 * The bytes of one candidate this character's draw made, read the one safe way
 * (the channel-scoped `candidateBytes`): a stored candidate only under the
 * character's own candidate prefix, a mock candidate's `data:` thumbnail
 * decoded in place. The server never fetches a client-supplied URL.
 */
export async function characterCandidateBytes(
  channelId: string,
  characterId: string,
  candidate: { r2Key?: string | null; sourceUrl: string },
): Promise<Buffer | null> {
  if (candidate.r2Key) {
    if (!candidate.r2Key.startsWith(characterCandidatePrefix(channelId, characterId))) return null
    try {
      const object = await getObjectBytes(candidate.r2Key)
      return Buffer.from(object.bytes)
    } catch {
      return null
    }
  }
  // No key: only a self-contained thumbnail can be read, and `candidateBytes`
  // already refuses anything else. A project id is not involved on this path.
  return candidateBytes('', { r2Key: null, sourceUrl: candidate.sourceUrl })
}

/** A cast-shaped stand-in for the character, so the front photo can ride as a reference. */
function asCastMember(character: ChannelCharacter): CastMember {
  return {
    id: character.id,
    projectId: character.channelId,
    name: character.name,
    role: character.role,
    kind: 'invented',
    identityString: character.identityString,
    guardrail: character.guardrail,
    photos: character.photos,
  }
}

/**
 * Three front candidates, or one three-quarter view conditioned on the front
 * photo (the cast portrait step's own conditioning: the brief names the
 * character in `depicts`).
 */
export async function drawCharacterCandidates(
  channelId: string,
  character: ChannelCharacter,
  view: PortraitView,
): Promise<SlotCandidate[]> {
  const channel = await getChannel(db, channelId)
  const member = asCastMember(character)
  return generateStillsInScope(
    portraitBrief(member, view),
    {
      settings: channel.settings,
      imageLook: imageLookOf(channel.bible),
      projectId: null,
      channelId,
      cast: view === 'three-quarter' ? [member] : [],
      sets: [],
      storeKey: (hash) =>
        channelCharacterCandidateKey({ channelId, characterId: character.id, hash }),
    },
    { kind: 'portrait', count: view === 'front' ? CHARACTER_CANDIDATES : 1 },
  )
}
