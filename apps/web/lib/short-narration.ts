import { splitParagraphs, TeaserScriptSchema } from '@boom-busters/schemas'

/**
 * What a Short says: a teaser's own beats, an excerpt's paragraphs of the
 * script. Pure, so the title writer, the description writer and the Publish
 * screen's tag check (decision 564) read the same words. `textOf` maps a
 * chapter id to the latest script's chapter text.
 */
export function narrationOfShort(
  short: {
    kind: string
    teaserScript: unknown
    segmentRef: { chapterId: string; fromParagraph: number; toParagraph: number }
  },
  textOf: ReadonlyMap<string, string>,
): string | undefined {
  if (short.kind === 'teaser') {
    const script = TeaserScriptSchema.safeParse(short.teaserScript)
    return script.success ? script.data.paragraphs.map((p) => p.text).join(' ') : undefined
  }
  const chapter = textOf.get(short.segmentRef.chapterId)
  if (chapter === undefined) return undefined
  return splitParagraphs(chapter)
    .slice(short.segmentRef.fromParagraph, short.segmentRef.toParagraph + 1)
    .join(' ')
}
