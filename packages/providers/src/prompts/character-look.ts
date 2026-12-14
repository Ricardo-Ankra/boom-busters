import { CAST_IDENTITY_MAX, ValidationError } from '@boom-busters/schemas'
import { z } from 'zod'
import { BANNED_PROMPT_WORDS } from './direction-craft'
import { formatIssues, parseJsonCompletion } from './json'
import { ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest, MsgImage } from '../llm/types'

/**
 * The channel character's look, written from the owner's own picture
 * (decision 533): one vision call when the picture lands, and again on
 * Describe again. The cast-identity prompt's sibling, for an invented
 * character rather than a real person: no name leads the sentence, no
 * defamation guardrail, and the drawing style is left out because the
 * channel's look decides how the character is drawn.
 * Routed to the `direction` task, as cast identity, because it needs vision.
 */

/** How a notice names the field on the card (decision 293). */
export const LOOK_LABEL = 'the look'

export function buildCharacterLookRequest(input: { picture: MsgImage }): LLMTaskRequest {
  return {
    task: 'direction',
    system: `You describe an invented character from a picture so that an image model
can draw the same character again in another style. Write what an illustrator
would note about the character and nothing else.

Return JSON: {"look": string}

Rules:
- "look" is one sentence, in this order: apparent age range; face shape; hair
  (colour, length, style, or bald); beard or moustache or clean-shaven;
  glasses or none; build; the clothes the picture shows, with their colours.
- Only what is visible. No character, mood, health, nationality or ethnicity
  beyond what the picture plainly shows; no guesses about anything the frame
  does not contain.
- Never name a real or public person the picture resembles, and never say
  that it resembles anyone.
- Never describe the picture's own style or medium (photograph, painting,
  cartoon, line weight, palette): the channel decides how the character is
  drawn.
- Do not begin with a name; the character's name travels separately.
- No banned words: ${BANNED_PROMPT_WORDS.join(', ')}.

Limit (the app checks it): "look" at most ${CAST_IDENTITY_MAX} characters.`,
    messages: [
      {
        role: 'user',
        content: 'Describe the character in the picture attached.',
        images: [input.picture],
      },
    ],
    maxTokens: outputBudget(300),
  }
}

const LookSchema = z.object({ look: z.string().trim().min(1).max(CAST_IDENTITY_MAX) })

/** The look as the model answered it, trimmed at its end when over the limit (decision 293). */
export function parseCharacterLook(text: string, note: Note = ignoreRepairs): string {
  const raw = parseJsonCompletion(text, z.looseObject({}), 'character look')
  const parsed = LookSchema.safeParse({
    look: trimField(raw['look'], CAST_IDENTITY_MAX, LOOK_LABEL, note),
  })
  if (!parsed.success) {
    throw new ValidationError(`The look answer was malformed: ${formatIssues(parsed.error)}`, {
      field: 'identityString',
    })
  }
  return parsed.data.look
}

/** Deterministic stand-in for mock-provider mode; no picture is read. */
export const MOCK_CHARACTER_LOOK =
  '[mock] early thirties, oval face, shoulder-length dark wavy hair, clean-shaven, ' +
  'no glasses, slim build, grey oversized T-shirt'
