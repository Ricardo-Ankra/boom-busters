import 'server-only'
import { channelYoutubeConnection } from '@boom-busters/db'
import { searchBriefLine } from '@boom-busters/schemas'
import { VIDIQ_CREDIT_COST } from '@boom-busters/providers/vidiq'
import { db } from '@/lib/db'
import { checkVidiqBudget, spendVidiq } from '@/lib/vidiq-spend'

/**
 * Title scoring, shared by every step and action that buys a title's score.
 */

/**
 * VidIQ's score for each title, one `spendVidiq` call apiece (ledger purpose
 * 'title-score'), after one budget check for the lot. Never throws: a refusal
 * or a failure comes back as a note saying why, and the scores already bought
 * stay, since their credits are in the ledger. `onScored` gets each score as it
 * is bought, so a run cut off half-way does not buy it again; `needed` is asked
 * before each purchase, since another button may have bought it meanwhile.
 */
export async function scoreTitleList(input: {
  channelId: string
  projectId: string
  titles: readonly string[]
  type: 'long' | 'short'
  needed?: (title: string) => Promise<boolean>
  onScored?: (title: string, score: number | null) => Promise<void>
}): Promise<{ scores: Record<string, number | null>; note: string }> {
  const scores: Record<string, number | null> = {}
  // One purchase per title, whatever its case: a duplicate shares the first one's score.
  const first = new Map<string, string>()
  for (const title of input.titles) {
    if (!first.has(title.toLowerCase())) first.set(title.toLowerCase(), title)
  }
  const distinct = [...first.values()]
  // A duplicate takes the score of the title it copies: bought once, never read as unscored.
  const copyToDuplicates = (): void => {
    for (const title of input.titles) {
      const bought = scores[first.get(title.toLowerCase())!]
      if (bought !== undefined) scores[title] = bought
    }
  }
  if (distinct.length === 0) return { scores, note: '' }
  const cost = VIDIQ_CREDIT_COST.scoreTitle
  // Kept to what a draft may store, on one line: a longer note would make the whole draft unreadable.
  const noteOf = (text: string): string => searchBriefLine(text, 480)
  try {
    const budget = await checkVidiqBudget(cost * distinct.length)
    if (!budget.ok) {
      return { scores, note: noteOf(`VidIQ did not score the titles: ${budget.error}`) }
    }
    // The channel's own YouTube id sharpens the score; a channel not yet connected is scored without it.
    const connection = await channelYoutubeConnection(db, input.channelId)
    const youtubeChannelId = connection?.youtubeChannelId ?? undefined
    for (const title of distinct) {
      if (input.needed && !(await input.needed(title))) continue
      const call = await spendVidiq(
        {
          channelId: input.channelId,
          projectId: input.projectId,
          purpose: 'title-score',
          tool: 'vidiq_score_title',
          cost,
        },
        (client) =>
          client.scoreTitle({
            title,
            type: input.type,
            ...(youtubeChannelId ? { channelId: youtubeChannelId } : {}),
          }),
      )
      scores[title] = call.data.score
      await input.onScored?.(title, call.data.score)
    }
    copyToDuplicates()
    return { scores, note: '' }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    copyToDuplicates()
    const done = distinct.filter((title) => title in scores).length
    return {
      scores,
      note: noteOf(
        done > 0
          ? `VidIQ scored ${done} of ${distinct.length} titles, then stopped: ${reason}`
          : `VidIQ did not score the titles: ${reason}`,
      ),
    }
  }
}
