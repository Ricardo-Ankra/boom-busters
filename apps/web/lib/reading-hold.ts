import { FIGURE_HOLD_MS, GRAPHIC_PAUSE_MS, READING_HOLD_MS } from '@boom-busters/schemas'

/**
 * How long the board's preview runs on from the start of a graphic's last word,
 * so it ends about when the film's does: the second of silence after the word,
 * and half a second for the word itself, whose end a stored design does not carry.
 */
export const PREVIEW_HOLD_MS = 500 + GRAPHIC_PAUSE_MS

/**
 * How long the film's last graphic holds after its last word, and how far the
 * designer's rest check samples. Any other graphic leaves sooner. A chart,
 * or a graphic that cites a figure (a fact with a digit in it), needs longer
 * to take in. The brief carries no technique, so a cited figure is the proxy
 * for a chart or a counter.
 */
export function holdMsFor(
  type: 'chart' | 'graphic',
  code: { facts: readonly { text: string }[] },
): number {
  if (type === 'chart') return FIGURE_HOLD_MS
  return code.facts.some((fact) => /\d/.test(fact.text)) ? FIGURE_HOLD_MS : READING_HOLD_MS
}
