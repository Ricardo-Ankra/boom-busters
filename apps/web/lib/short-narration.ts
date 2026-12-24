import { splitParagraphs, TeaserScriptSchema } from '@boom-busters/schemas'
import { z } from 'zod'

/**
 * A point Short's spoken words. Only the texts: the full `PointScriptSchema`
 * also checks the phases and the paragraph count, which say nothing about
 * what the Short says, and a script it refused would leave the title writer
 * with the film's hook instead.
 */
const PointWordsSchema = z.object({
  paragraphs: z.array(z.object({ text: z.string() })).min(1),
})

/**
 * What a Short says: a teaser's own beats, a point Short's own script, an
 * excerpt's paragraphs of the script. Pure, so the title writer, the
 * description writer and the Publish screen's tag check (decision 564) read
 * the same words. `textOf` maps a chapter id to the latest script's chapter
 * text. A teaser's and a point Short's `segmentRef` point into their own
 * timelines, never at a chapter of the film.
 */
export function narrationOfShort(
  short: {
    kind: string
    teaserScript: unknown
    pointScript: unknown
    segmentRef: { chapterId: string; fromParagraph: number; toParagraph: number }
  },
  textOf: ReadonlyMap<string, string>,
): string | undefined {
  if (short.kind === 'teaser') {
    const script = TeaserScriptSchema.safeParse(short.teaserScript)
    return script.success ? script.data.paragraphs.map((p) => p.text).join(' ') : undefined
  }
  if (short.kind === 'point') {
    const script = PointWordsSchema.safeParse(short.pointScript)
    return script.success ? script.data.paragraphs.map((p) => p.text).join(' ') : undefined
  }
  const chapter = textOf.get(short.segmentRef.chapterId)
  if (chapter === undefined) return undefined
  return splitParagraphs(chapter)
    .slice(short.segmentRef.fromParagraph, short.segmentRef.toParagraph + 1)
    .join(' ')
}
