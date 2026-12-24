import { geminiImageFamily } from '../catalogue/families'

/**
 * What a batched still costs against the instant price. Google's batch guide
 * says batch is "priced at 50% of the standard interactive API cost"; its
 * pricing page lists the half rate for 2.5 Flash Image only, so the factor for
 * the two newer models is the guide's, not a listed price (spike findings,
 * 2026-12-21). Compare the Google billing page after the first real batch.
 */
export const GEMINI_BATCH_PRICE_FACTOR = 0.5

/**
 * The image models `batchGenerateContent` accepted at create time. Kept in a
 * module of its own that imports nothing from the adapters, so `gemini.ts` and
 * `gemini-batch.ts` can both read it without an import cycle. Nano Banana 3
 * was added after a live batch on 2026-12-24 (decision 570): a plain still and
 * one carrying a labelled style picture, both built by `geminiStillBody` at
 * 1K. Its id matches neither family pattern, so it has to be named here.
 * Nano Banana 2.1 and 3.1 Flash Lite Image stay out until a batch of theirs
 * is tried.
 */
export const GEMINI_BATCH_MODELS: readonly string[] = [
  'gemini-3.1-flash-image',
  'gemini-2.5-flash-image',
  'gemini-3-pro-image',
  'gemini-nano-banana-3',
]

/**
 * Whether a still on this model can ride a batch. Family-aware, the way
 * `flagsOf` in gemini.ts is: a live `gemini-9-flash-image` is batched as its
 * family's representative is. A fal id is in no family and is false.
 */
export function supportsStillBatch(modelId: string): boolean {
  if (GEMINI_BATCH_MODELS.includes(modelId)) return true
  const representative = geminiImageFamily(modelId)?.representative
  return representative !== undefined && GEMINI_BATCH_MODELS.includes(representative)
}
