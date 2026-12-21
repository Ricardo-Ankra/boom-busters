import 'server-only'

import { getChannel } from '@boom-busters/db'
import {
  buildCharacterLookRequest,
  buildCharacterStyleRequest,
  mockProvidersEnabled,
  MOCK_CHARACTER_LOOK,
  MOCK_CHARACTER_STYLE,
  parseCharacterLook,
  parseCharacterStyle,
} from '@boom-busters/providers'
import type { Repair } from '@boom-busters/providers'
import { imageLookOf, ValidationError } from '@boom-busters/schemas'
import type {
  CastMember,
  CastPhoto,
  ChannelCharacter,
  SlotCandidate,
  StylePicture,
} from '@boom-busters/schemas'
import { callForAnswer } from '@/lib/answer'
import type { AnswerComplete } from '@/lib/answer'
import { candidateBytes } from '@/lib/candidate-bytes'
import { portraitBrief } from '@/lib/cast-portraits'
import type { PortraitView } from '@/lib/cast-portraits'
import { db } from '@/lib/db'
import { callLlm } from '@/lib/llm'
import { imageForModel } from '@/lib/reference-images'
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
 * character in `depicts`). When the owner has uploaded a picture of the
 * character (decision 533) the front candidates are drawn from it: the
 * picture rides as the only reference, and the brief asks for the same
 * character in the channel's look rather than the picture's own style.
 */
export async function drawCharacterCandidates(
  channelId: string,
  character: ChannelCharacter,
  view: PortraitView,
): Promise<SlotCandidate[]> {
  const channel = await getChannel(db, channelId)
  const whole = asCastMember(character)
  // The three-quarter view is the front turned: only the front rides along,
  // never an earlier three-quarter view it is about to replace.
  const member: CastMember =
    view === 'three-quarter'
      ? { ...whole, photos: whole.photos.filter((photo) => photo.view === 'front') }
      : whole
  const fromReference = view === 'front' && character.reference !== null
  const reference: CastMember | null = fromReference
    ? { ...member, photos: [character.reference!] }
    : null
  return generateStillsInScope(
    portraitBrief(reference ?? member, fromReference ? 'front-from-reference' : view),
    {
      settings: channel.settings,
      imageLook: imageLookOf(channel.bible),
      projectId: null,
      channelId,
      cast: reference ? [reference] : view === 'three-quarter' ? [member] : [],
      sets: [],
      storeKey: (hash) =>
        channelCharacterCandidateKey({ channelId, characterId: character.id, hash }),
    },
    { kind: 'portrait', count: view === 'front' ? CHARACTER_CANDIDATES : 1 },
  )
}

/** The routed, ledgered call for a channel's own request: no project, the spend booked to the channel. */
function completeForChannel(channelId: string): AnswerComplete {
  return (request, call) =>
    callLlm(request, { channelId, ...(call === 'answer' ? {} : { purpose: call }) })
}

/**
 * The character's look, written from the owner's picture (decision 533): at
 * most two calls, the second told what was wrong (decision 293). Throws a
 * `ValidationError` the card can show when there is no picture or no usable
 * answer. Mock mode returns a fixed look and reads nothing.
 */
export async function describeCharacterLook(
  channelId: string,
  character: ChannelCharacter,
): Promise<{ look: string; repairs: Repair[] }> {
  const picture = character.reference
  if (!picture) {
    throw new ValidationError('Upload a picture of the character first.', { field: 'reference' })
  }
  if (mockProvidersEnabled()) return { look: MOCK_CHARACTER_LOOK, repairs: [] }
  // The card takes up to 15 MB and the vision call refuses over 5 MB: shrink as the critic does.
  const object = await getObjectBytes(picture.r2Key)
  const answer = await callForAnswer({
    request: buildCharacterLookRequest({ picture: await imageForModel(object) }),
    parse: (text, note) => parseCharacterLook(text, note),
    complete: completeForChannel(channelId),
  })
  if (!answer.ok) throw new ValidationError(answer.issue, { field: 'identityString' })
  return { look: answer.value, repairs: answer.repairs ?? [] }
}

/**
 * The picture the channel's style is read from: the bible's own style picture
 * when it has one, else the owner's own picture of the character, else the
 * front view the owner kept. Null when there is none of them.
 */
export function styleSourceOf(
  character: ChannelCharacter | null,
  stylePicture?: StylePicture | null,
): CastPhoto | StylePicture | null {
  if (stylePicture) return stylePicture
  if (!character) return null
  return character.reference ?? character.photos.find((photo) => photo.view === 'front') ?? null
}

/**
 * A painted style line written from the character's picture, so the channel's
 * stills are drawn the way that picture is drawn: at most two calls, the
 * second told what was wrong (decision 293). Throws a `ValidationError` the
 * card can show when there is no picture or no usable answer. Mock mode
 * returns a fixed line and reads nothing.
 */
export async function describeCharacterStyle(
  channelId: string,
  character: ChannelCharacter | null,
  stylePicture?: StylePicture | null,
): Promise<{ styleLine: string; repairs: Repair[] }> {
  const picture = styleSourceOf(character, stylePicture)
  if (!picture) {
    throw new ValidationError('Upload a picture of the recurring character first.', {
      field: 'paintedStyleLine',
    })
  }
  if (mockProvidersEnabled()) return { styleLine: MOCK_CHARACTER_STYLE, repairs: [] }
  const object = await getObjectBytes(picture.r2Key)
  const answer = await callForAnswer({
    request: buildCharacterStyleRequest({ picture: await imageForModel(object) }),
    parse: (text, note) => parseCharacterStyle(text, note),
    complete: completeForChannel(channelId),
  })
  if (!answer.ok) throw new ValidationError(answer.issue, { field: 'paintedStyleLine' })
  return { styleLine: answer.value, repairs: answer.repairs ?? [] }
}
