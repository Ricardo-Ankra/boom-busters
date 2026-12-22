import type { ImageGenProvider } from '@boom-busters/providers'
import type { ImageLook, ModelRouting, StillProvider } from '@boom-busters/schemas'

const LIKENESS_WARNING =
  "Stills of the cast on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image."
const STILLS_WARNING =
  "Other stills on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image, Gemini 3.1 Flash Image or Nano Banana 3."

/** True when the model has no style slot. An id the adapter does not list says nothing. */
function hasNoStyleSlot(
  catalogue: Record<StillProvider, ImageGenProvider>,
  route: { provider: StillProvider; model: string },
): boolean {
  try {
    return catalogue[route.provider].referenceLimits(route.model).styles === 0
  } catch {
    return false
  }
}

/**
 * One sentence for each still route whose model cannot carry the channel's
 * style picture while the look has one. Empty for a photograph, for a
 * painting with no picture, and when every still route takes it.
 */
export function routeStyleWarnings(
  routing: Pick<ModelRouting, 'stills' | 'stillsLikeness'>,
  catalogue: Record<StillProvider, ImageGenProvider>,
  look: ImageLook,
): string[] {
  if (look.medium !== 'painting' || !look.stylePicture) return []
  const warnings: string[] = []
  if (hasNoStyleSlot(catalogue, routing.stills)) warnings.push(STILLS_WARNING)
  if (routing.stillsLikeness && hasNoStyleSlot(catalogue, routing.stillsLikeness)) {
    warnings.push(LIKENESS_WARNING)
  }
  return warnings
}
