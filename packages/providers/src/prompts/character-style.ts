import { PAINTED_STYLE_LINE_MAX, ValidationError } from '@boom-busters/schemas'
import { z } from 'zod'
import { BANNED_PROMPT_WORDS } from './direction-craft'
import { formatIssues, parseJsonCompletion } from './json'
import { ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest, MsgImage } from '../llm/types'

/**
 * A painted channel's style line, written from the owner's picture of the
 * recurring character, so every still is drawn the way that picture is drawn.
 * The look prompt's opposite half: it describes how the picture is drawn and
 * nothing about who is in it. The line closes every image prompt, so it names
 * qualities, never objects (the rule `DEFAULT_PAINTED_STYLE_LINE` follows).
 * Routed to the `direction` task because it needs vision.
 */

/** How a notice names the field (decision 293). */
export const STYLE_LABEL = 'the painted style'

export function buildCharacterStyleRequest(input: { picture: MsgImage }): LLMTaskRequest {
  return {
    task: 'direction',
    system: `You describe how a picture is drawn, so that an image model can draw
other scenes in exactly the same style. Write what an art director would note
about the rendering and nothing about what the picture shows.

Return JSON: {"styleLine": string}

Rules:
- "styleLine" is one sentence that begins "A" and names the kind of picture
  (for example a hand-drawn digital illustration, a gouache painting, a flat
  vector drawing), then, in this order: the outlines (none, thin, bold, their
  colour); how colour is laid down (flat, soft gradients, washes); the
  shading and texture (cel shading, grain, brushstrokes, paper); how far
  faces and bodies are simplified from life; the palette; the light.
- Qualities only. Never name a person, a garment, an object, a room or
  anything else the picture contains: the line is added to scenes that
  contain other things.
- Never name an artist, a studio, a film, a show or a brand.
- Say what is there rather than what is not, except for the outlines, where
  "no outlines" is allowed.
- No banned words: ${BANNED_PROMPT_WORDS.join(', ')}.

Limit (the app checks it): "styleLine" at most ${PAINTED_STYLE_LINE_MAX} characters.`,
    messages: [
      {
        role: 'user',
        content: 'Describe how the picture attached is drawn.',
        images: [input.picture],
      },
    ],
    maxTokens: outputBudget(300),
  }
}

const StyleSchema = z.object({
  styleLine: z.string().trim().min(1).max(PAINTED_STYLE_LINE_MAX),
})

/** The style line as the model answered it, trimmed at its end when over the limit (decision 293). */
export function parseCharacterStyle(text: string, note: Note = ignoreRepairs): string {
  const raw = parseJsonCompletion(text, z.looseObject({}), 'character style')
  const parsed = StyleSchema.safeParse({
    styleLine: trimField(raw['styleLine'], PAINTED_STYLE_LINE_MAX, STYLE_LABEL, note),
  })
  if (!parsed.success) {
    throw new ValidationError(`The style answer was malformed: ${formatIssues(parsed.error)}`, {
      field: 'paintedStyleLine',
    })
  }
  return parsed.data.styleLine
}

/** Deterministic stand-in for mock-provider mode; no picture is read. */
export const MOCK_CHARACTER_STYLE =
  '[mock] A hand-drawn digital illustration with bold dark outlines, flat warm colours, ' +
  'soft grainy shading and gently simplified faces, lit by soft daylight.'
