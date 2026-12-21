import type { ImageLook } from '@boom-busters/schemas'
import type { ReferenceLimits } from '@boom-busters/providers'

/**
 * Whether a painted channel's style picture is left out because the routed
 * model has no style slot. False for a photograph, for a painting with no
 * picture, and for a model that takes one. A picture that is planned but
 * cannot be read is another case, which generation records for itself.
 */
export function styleLeftOut(look: ImageLook, limits: ReferenceLimits): boolean {
  return look.medium === 'painting' && Boolean(look.stylePicture) && limits.styles === 0
}

/**
 * What the board says under "Prompt sent to the model" when the picture cannot
 * travel, or null when it does (or there is none to send).
 */
export function styleLeftOutNote(
  look: ImageLook,
  limits: ReferenceLimits,
  modelLabel: string,
): string | null {
  if (!styleLeftOut(look, limits)) return null
  return (
    `Drawn without the channel's style picture: ${modelLabel} takes none. ` +
    'Route stills at Gemini 3 Pro Image in Settings, Models.'
  )
}
