import type { PointScriptCard } from '@/lib/point-scripts-review'

/**
 * Which scripts the owner had in front of them: each ready card's point and its
 * exact words. The screen sends it with an approval and the server compares it
 * with what is stored now, so a tab left open cannot buy a voice for words it
 * never showed. Kept free of server imports, since the screen runs it too.
 */
export function shownScripts(
  cards: readonly Pick<PointScriptCard, 'pointId' | 'state' | 'paragraphs'>[],
): string {
  return JSON.stringify(
    cards
      .filter((card) => card.state === 'ready')
      .map((card) => [card.pointId, card.paragraphs.map((paragraph) => paragraph.text)]),
  )
}
