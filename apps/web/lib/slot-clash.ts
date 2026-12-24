import type { ScheduledPublishItem } from '@boom-busters/db'

/**
 * One channel, one video per moment (decision 568). The publish slots are the
 * channel's, not a project's, so a slot another project's Short or long form
 * already holds is taken for every project. Pure: the caller reads the
 * channel's slotted items (`scheduledPublishItems`), this file decides.
 *
 * A failed record frees its moment, the same rule the project's own slot grid
 * has always used; any other status holds it, a draft with a slot included
 * (a refused upload keeps its moment until the owner presses again).
 */

/** A moment another project holds, as the Publish screen's grid shows it. */
export interface ChannelTakenSlot {
  iso: string
  targetType: 'master' | 'short'
  projectTitle: string
  /** The project's title for a long form, the Short's card title for a Short. */
  label: string
}

const holds = (item: ScheduledPublishItem) => item.status !== 'failed'

/** The future moments other projects on the channel hold, in time order. */
export function takenByOtherProjects(
  items: readonly ScheduledPublishItem[],
  projectId: string,
  now: Date,
): ChannelTakenSlot[] {
  return items
    .filter(
      (item) =>
        holds(item) && item.projectId !== projectId && item.publishAt.getTime() > now.getTime(),
    )
    .sort((a, b) => a.publishAt.getTime() - b.publishAt.getTime())
    .map((item) => ({
      iso: item.publishAt.toISOString(),
      targetType: item.targetType,
      projectTitle: item.projectTitle,
      label: item.label,
    }))
}

/**
 * The item that already holds this exact moment, other than the one being
 * scheduled, or null when the moment is free. The item's own record never
 * clashes with itself: re-pressing its own slot retries a refused upload, and
 * a move to where it already is changes nothing.
 */
export function clashAt(
  items: readonly ScheduledPublishItem[],
  publishAt: Date,
  self: { targetType: 'master' | 'short'; targetId: string },
): ScheduledPublishItem | null {
  return (
    items.find(
      (item) =>
        holds(item) &&
        item.publishAt.getTime() === publishAt.getTime() &&
        !(item.targetType === self.targetType && item.targetId === self.targetId),
    ) ?? null
  )
}

/** The refusal for a clash, naming what holds the moment. */
export function clashRefusal(clash: ScheduledPublishItem, projectId: string): string {
  const what =
    clash.targetType === 'master'
      ? `the long-form video "${clash.label}"`
      : clash.projectId === projectId
        ? `this project's Short "${clash.label}"`
        : `the Short "${clash.label}" from "${clash.projectTitle}"`
  return `That moment is already taken by ${what}. Pick another time.`
}
