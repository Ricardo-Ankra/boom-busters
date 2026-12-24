import 'server-only'
import { searchBriefLine } from '@boom-busters/schemas'
import type { TagScore } from '@boom-busters/schemas'
import { VIDIQ_CREDIT_COST } from '@boom-busters/providers/vidiq'
import { measureKeyword } from '@/lib/case-evidence'
import { checkVidiqBudget } from '@/lib/vidiq-spend'

/**
 * Score tags (decision 564): VidIQ's own reading of each tag, its overall
 * score, search volume and competition, bought one tag at a time through
 * `measureKeyword` (ledger purpose 'tag-score') after one budget check for
 * the lot. Only ever on the owner's press. Never throws: a refusal or a
 * failure comes back as a note, and the scores already bought are returned
 * so they are kept.
 */
export async function scoreTagList(input: {
  channelId: string
  projectId: string
  tags: readonly string[]
  now?: Date
}): Promise<{ scores: Record<string, TagScore>; note: string }> {
  // A Map, made an object at the end: a tag spelt "__proto__" stays a key.
  const bought = new Map<string, TagScore>()
  const scores = (): Record<string, TagScore> => Object.fromEntries(bought)
  // One purchase per tag, whatever its case: the scores are keyed lower-cased.
  const distinct = [...new Set(input.tags.map((tag) => tag.trim().toLowerCase()))].filter(
    (tag) => tag !== '',
  )
  if (distinct.length === 0) return { scores: scores(), note: '' }
  // Kept to what a draft may store, on one line.
  const noteOf = (text: string): string => searchBriefLine(text, 480)
  const checkedAt = (input.now ?? new Date()).toISOString()
  try {
    const budget = await checkVidiqBudget(VIDIQ_CREDIT_COST.keywordResearch * distinct.length)
    if (!budget.ok) {
      return { scores: scores(), note: noteOf(`VidIQ did not score the tags: ${budget.error}`) }
    }
    for (const tag of distinct) {
      const row = await measureKeyword(tag, input.channelId, 'tag-score', input.projectId)
      bought.set(tag, {
        overall: row?.overall ?? null,
        volume: row?.volume ?? null,
        competition: row?.competition ?? null,
        checkedAt,
      })
    }
    return { scores: scores(), note: '' }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    const done = bought.size
    return {
      scores: scores(),
      note: noteOf(
        done > 0
          ? `VidIQ scored ${done} of ${distinct.length} tags, then stopped: ${reason}`
          : `VidIQ did not score the tags: ${reason}`,
      ),
    }
  }
}
