import { recordRunEvent } from '@boom-busters/db'
import { db } from '@/lib/db'
import { resolveRunRowId } from '../middleware/run-mirror'
import type { GateContext } from './gates'

/**
 * The planned shots a shot list threw away, said where the Activity drawer
 * shows them (2026-12-17). A re-plan of the embarrassing-moments film dropped
 * 14 malformed shots, every still of chapter 2 among them, and said so only in
 * a notification production logs and keeps for an hour.
 */

export interface ChapterDrops {
  /** The chapter's number as the screens count it, from 1. */
  chapter: number
  reasons: readonly string[]
}

/** Reasons a chapter names at most; the event's data keeps them all. */
const REASONS_SHOWN = 2
const REASON_CHARS = 140

const clip = (reason: string): string =>
  reason.length <= REASON_CHARS ? reason : `${reason.slice(0, REASON_CHARS - 1).trimEnd()}…`

/** One line for the drawer, or null when nothing was dropped. */
export function droppedShotsMessage(drops: readonly ChapterDrops[]): string | null {
  const dropping = drops.filter((entry) => entry.reasons.length > 0)
  const total = dropping.reduce((sum, entry) => sum + entry.reasons.length, 0)
  if (total === 0) return null
  const chapters = dropping.map((entry) => {
    const distinct = [...new Set(entry.reasons)]
    const shown = distinct.slice(0, REASONS_SHOWN).map(clip).join('; ')
    const more =
      distinct.length > REASONS_SHOWN ? `; and ${distinct.length - REASONS_SHOWN} more` : ''
    return `chapter ${entry.chapter}, ${entry.reasons.length} (${shown}${more})`
  })
  return (
    `${total} planned shot${total === 1 ? '' : 's'} dropped as malformed or citing unknown claims: ` +
    `${chapters.join('; ')}. The narration they were for may have no shot; the board notes each gap.`
  )
}

export async function recordDroppedShots(
  ctx: GateContext,
  drops: readonly ChapterDrops[],
): Promise<void> {
  const message = droppedShotsMessage(drops)
  if (message === null) return
  await recordRunEvent(db, {
    runId: await resolveRunRowId({
      inngestRunId: ctx.inngestRunId,
      functionId: ctx.functionId,
      projectId: ctx.projectId,
    }),
    kind: 'plan.dropped',
    message,
    data: {
      chapters: drops
        .filter((entry) => entry.reasons.length > 0)
        .map((entry) => ({ chapter: entry.chapter, reasons: [...entry.reasons] })),
    },
  })
}
