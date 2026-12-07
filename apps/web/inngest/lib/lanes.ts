/**
 * Fixed lanes for the visuals stage (decision 516): the items are dealt round
 * a set number of lanes by position, each lane runs its items in order, and
 * the lanes run together. The split depends only on the item count and the
 * lane count, never on timing, so Inngest replays every lane from its own
 * stored step results the same way each time.
 */

/** Graphics designed at the same time. */
export const GRAPHIC_LANES = 4

/** Chapters whose shot lists are planned at the same time. */
export const SHOT_LIST_LANES = 4

/** Positions `k, k + lanes, k + 2 * lanes ...` for each lane `k`; empty lanes are omitted. */
function dealPositions(count: number, lanes: number): number[][] {
  const dealt: number[][] = Array.from({ length: lanes }, () => [])
  for (let position = 0; position < count; position += 1) dealt[position % lanes]!.push(position)
  return dealt.filter((lane) => lane.length > 0)
}

/** Lane `k` holds items `k, k + lanes, k + 2 * lanes ...` in order; empty lanes are omitted. */
export function dealLanes<T>(items: readonly T[], lanes: number): T[][] {
  return dealPositions(items.length, lanes).map((lane) => lane.map((position) => items[position]!))
}

/**
 * Runs each lane's items in order, the lanes under `Promise.all`. `stoppedBy`
 * is the first result in this lane for which `stops` returned true, else
 * `null`, so a stop reaches only the lane that met it. Results come back in
 * `items` order.
 */
export async function runLanes<T, R>(
  items: readonly T[],
  lanes: number,
  work: (item: T, index: number, stoppedBy: R | null) => Promise<R>,
  stops: (result: R) => boolean,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length)
  await Promise.all(
    dealPositions(items.length, lanes).map(async (lane) => {
      let stoppedBy: R | null = null
      for (const index of lane) {
        const result = await work(items[index]!, index, stoppedBy)
        results[index] = result
        if (stoppedBy === null && stops(result)) stoppedBy = result
      }
    }),
  )
  return results
}
