import { getLatestScript } from '@boom-busters/db'
import { db } from '@/lib/db'
import type { GraphicDesignContext } from '@/lib/graphic-design-core'
import { loadGraphicContext } from '@/lib/graphic-design'

/**
 * What a Short's new graphics are designed from (New for the Short): the
 * claims and logos of the chapters the point draws on, merged over those
 * chapters and de-duplicated. The designer reads the Short's own script, so
 * `paragraphs` is empty and the chapter title is the first chapter's.
 */
export async function pointGraphicContext(
  projectId: string,
  sourceChapters: readonly number[],
): Promise<GraphicDesignContext> {
  const latest = await getLatestScript(db, projectId)
  const chapters = latest?.chapters ?? []
  const wanted = chapters.filter((chapter) => sourceChapters.includes(chapter.index))
  // A point whose chapters are no longer in the script still gets the script's claims.
  const used = wanted.length > 0 ? wanted : chapters.slice(0, 1)
  const contexts: GraphicDesignContext[] = []
  for (const chapter of used) contexts.push(await loadGraphicContext(projectId, chapter.id))

  const claims = new Map<string, GraphicDesignContext['claims'][number]>()
  const logos = new Map<string, GraphicDesignContext['logos'][number]>()
  for (const context of contexts) {
    for (const claim of context.claims) if (!claims.has(claim.id)) claims.set(claim.id, claim)
    for (const logo of context.logos) {
      const key = logo.title || logo.id
      if (!logos.has(key)) logos.set(key, logo)
    }
  }
  return {
    projectId,
    caseTitle: contexts[0]?.caseTitle ?? '',
    claims: [...claims.values()],
    logos: [...logos.values()],
    paragraphs: [],
    chapterTitle: contexts[0]?.chapterTitle ?? '',
  }
}
