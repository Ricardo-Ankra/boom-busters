import type { GraphicCodeWord, TechniqueKey } from '@boom-busters/schemas'

/** Why a labelled design draws no card, in the words the preview and Settings both use. */
export const LABELLED_CARD_REASON =
  'its sample has a label line above the title, and a card has only the title to show'

/** Whether films skip this approved design (decision 577): a card design whose sample is labelled. */
export function skippedAsCard(technique: TechniqueKey, words: readonly GraphicCodeWord[]): boolean {
  return (technique === 'chapter-title' || technique === 'film-title') && !isTitleOnlySample(words)
}

/**
 * True when the sample has no label line: no word before the last ends a
 * sentence. A card drawn from a labelled sample would show the label where
 * the film has only a title to give it.
 */
export function isTitleOnlySample(words: readonly GraphicCodeWord[]): boolean {
  return !words.slice(0, -1).some((word) => word.text.endsWith('.'))
}
