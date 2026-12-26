import { z } from 'zod'
import { VARIANTS_MAX, type Phase, type VariantRef } from './line-up'

// ---------------------------------------------------------------------------
// The three places a long video's titles can hold: "On the video", "Test
// against it" and "Test against it". A place is a pair (a title with its
// picture) or a chosen title still waiting for a picture. Pure: the database,
// the runner and the page all read the same rules.
// ---------------------------------------------------------------------------

/** A chosen title with no picture yet, and the place it was chosen for. */
export const WaitingTitleSchema = z.object({
  titleId: z.string(),
  place: z
    .number()
    .int()
    .min(0)
    .max(VARIANTS_MAX - 1),
})
export type WaitingTitle = z.infer<typeof WaitingTitleSchema>

export type TitlePlace =
  | { kind: 'pair'; place: number; variantId: string; titleId: string; thumbnailId: string }
  | { kind: 'waiting'; place: number; titleId: string }

type PairRef = Pick<VariantRef, 'id' | 'position' | 'titleId' | 'thumbnailId'>

/**
 * Pairs and waiting titles as places 0, 1, 2 with no gaps. A waiting title
 * keeps the place it was chosen for and the pairs fill the others in order, so
 * a first title whose picture is late stays first. Once the video is on
 * YouTube the first pair is what it carries, and nothing waits before it.
 */
export function titlePlaces(
  phase: Phase,
  variants: readonly PairRef[],
  waiting: readonly WaitingTitle[],
  titleIds: ReadonlySet<string>,
): TitlePlace[] {
  const pairs = [...variants].sort((a, b) => a.position - b.position)
  const taken = new Set(pairs.map((v) => v.titleId))
  const waits: WaitingTitle[] = []
  for (const w of [...waiting].sort((a, b) => a.place - b.place)) {
    if (!titleIds.has(w.titleId) || taken.has(w.titleId)) continue
    if (pairs.length + waits.length >= VARIANTS_MAX) break
    taken.add(w.titleId)
    waits.push(w)
  }

  const slots: ({ pair: PairRef } | { titleId: string } | undefined)[] = Array.from({
    length: Math.max(VARIANTS_MAX, pairs.length),
  })
  if (phase !== 'open' && pairs.length > 0) slots[0] = { pair: pairs.shift()! }
  for (const w of waits) {
    const wanted = slots.findIndex((slot, at) => slot === undefined && at >= w.place)
    slots[wanted >= 0 ? wanted : slots.indexOf(undefined)] = { titleId: w.titleId }
  }
  for (const pair of pairs) slots[slots.indexOf(undefined)] = { pair }

  return slots
    .filter((slot) => slot !== undefined)
    .map((slot, place) =>
      'pair' in slot
        ? {
            kind: 'pair',
            place,
            variantId: slot.pair.id,
            titleId: slot.pair.titleId,
            thumbnailId: slot.pair.thumbnailId,
          }
        : { kind: 'waiting', place, titleId: slot.titleId },
    )
}

export type JoinablePicture = {
  id: string
  position: number
  ready: boolean
  /** Planned or being painted: it may still take the title it was made for. */
  pending: boolean
  pairedTitleId: string | null
}

/**
 * Which unused pictures take which waiting titles now. A picture takes the
 * title it was made for first; what is left takes the lowest waiting place.
 * Until `final`, a title is left for the picture still being made for it.
 */
export function joinWaiting(
  places: readonly TitlePlace[],
  unused: readonly JoinablePicture[],
  final: boolean,
): { thumbnailId: string; titleId: string; place: number }[] {
  const open = places.filter((p) => p.kind === 'waiting').sort((a, b) => a.place - b.place)
  const ready = unused.filter((p) => p.ready).sort((a, b) => a.position - b.position)
  const expected = new Set(unused.filter((p) => p.pending).map((p) => p.pairedTitleId))
  const joins: { thumbnailId: string; titleId: string; place: number }[] = []
  const take = (picture: JoinablePicture, at: number) => {
    const [place] = open.splice(at, 1)
    joins.push({ thumbnailId: picture.id, titleId: place!.titleId, place: place!.place })
  }

  const left: JoinablePicture[] = []
  for (const picture of ready) {
    const own = open.findIndex((p) => p.titleId === picture.pairedTitleId)
    if (own >= 0) take(picture, own)
    else left.push(picture)
  }
  for (const picture of left) {
    const next = open.findIndex((p) => final || !expected.has(p.titleId))
    if (next >= 0) take(picture, next)
  }
  return joins.sort((a, b) => a.place - b.place)
}
