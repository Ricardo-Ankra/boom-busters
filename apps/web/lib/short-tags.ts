import { tagNamedIn, YOUTUBE_TAGS_MAX_CHARS, youtubeTagChars } from '@boom-busters/schemas'

/**
 * A Short's tag list (decision 563). The film's search brief brings the whole
 * film's search phrases, and they used to go first, so YouTube's 500
 * characters were spent before the Short's own tags were reached. Now:
 *
 * 1. Every tag the Short's narration names, whoever wrote it.
 * 2. The rest of the tags that are not the brief's: the owner's, then the ones
 *    the model wrote for this Short. Never dropped except at the 500 limit.
 * 3. The brief's film-wide tags the Short does not name, best VidIQ score
 *    first (unscored last, in the brief's order), at most
 *    `FILM_WIDE_TAGS_MAX`: the rest are left out.
 *
 * Then cut to YouTube's limit at the first tag that does not fit.
 */

/** How many of the film's own search phrases a Short carries when it does not name them. */
export const FILM_WIDE_TAGS_MAX = 5

export function orderShortTags(input: {
  /** The Short's spoken words, from `spokenWordSet`. */
  spoken: ReadonlySet<string>
  /** The tags already on the draft, the owner's edits included. */
  kept: readonly string[]
  /** The tags the model wrote for this Short. */
  written: readonly string[]
  /** The tags the case's search brief supplies (`searchTags`). */
  fromBrief: readonly string[]
  /** Tags, lower-cased, that came from the brief on an earlier write; treated as the brief's. */
  briefBefore?: ReadonlySet<string>
  /** A tag's VidIQ overall score, when one is known. */
  scoreOf: (tag: string) => number | null
}): { tags: string[]; leftOut: string[] } {
  const brief = new Set([
    ...input.fromBrief.map((tag) => tag.toLowerCase()),
    ...(input.briefBefore ?? []),
  ])
  const seen = new Set<string>()
  const pool: string[] = []
  for (const raw of [...input.kept, ...input.written, ...input.fromBrief]) {
    const tag = raw.trim()
    const key = tag.toLowerCase()
    if (tag === '' || seen.has(key)) continue
    seen.add(key)
    pool.push(tag)
  }

  const named = pool.filter((tag) => tagNamedIn(tag, input.spoken))
  const rest = pool.filter((tag) => !tagNamedIn(tag, input.spoken))
  const own = rest.filter((tag) => !brief.has(tag.toLowerCase()))
  const filmWide = rest
    .filter((tag) => brief.has(tag.toLowerCase()))
    .map((tag, order) => ({ tag, order, score: input.scoreOf(tag) }))
    .sort(
      (a, b) =>
        (b.score ?? Number.NEGATIVE_INFINITY) - (a.score ?? Number.NEGATIVE_INFINITY) ||
        a.order - b.order,
    )
    .map((entry) => entry.tag)

  const ordered = [...named, ...own, ...filmWide.slice(0, FILM_WIDE_TAGS_MAX)]
  const leftOut = filmWide.slice(FILM_WIDE_TAGS_MAX)
  const tags: string[] = []
  for (const tag of ordered) {
    if (youtubeTagChars([...tags, tag]) > YOUTUBE_TAGS_MAX_CHARS || tags.length >= 60) {
      leftOut.push(...ordered.slice(tags.length))
      break
    }
    tags.push(tag)
  }
  return { tags, leftOut }
}
