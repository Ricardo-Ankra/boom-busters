import type { EditType } from '@boom-busters/db'
import { sentenceHash, splitSentences } from '@boom-busters/schemas'

/**
 * The owner's sentences (spec 3.4), which Script Studio's review never revises:
 * every sentence a `human` edit or an accepted `regenerate` left in its after
 * text that was not in its before text, matched by sentence hash (so a reflow
 * or a re-punctuated sentence is not a new one). The run's own `automatic`
 * revisions protect nothing. Each sentence is listed once, in trail order.
 */
export function protectedSentences(
  edits: readonly { editType: EditType; beforeText: string; afterText: string }[],
): string[] {
  const kept: string[] = []
  const seen = new Set<string>()
  for (const edit of edits) {
    if (edit.editType !== 'human' && edit.editType !== 'regenerate') continue
    const before = new Set(splitSentences(edit.beforeText).map(sentenceHash))
    for (const sentence of splitSentences(edit.afterText)) {
      const hash = sentenceHash(sentence)
      if (before.has(hash) || seen.has(hash)) continue
      seen.add(hash)
      kept.push(sentence)
    }
  }
  return kept
}
