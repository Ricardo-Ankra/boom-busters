/**
 * How the picture chapter card (decision 572) breaks its title: into the few
 * lines that let the type run big, each about as long as the next.
 */

export interface CardTitleLayout {
  /** Word indexes, line by line. */
  lines: number[][]
  /** The drawn type size, px. */
  px: number
}

const MAX_LINES = 4
/** Type this near the full size is big enough: no further line is worth it. */
const BIG_ENOUGH = 0.75

/** Every way to break `count` words into exactly `parts` runs. */
function breaks(count: number, parts: number, from = 0): number[][][] {
  const run = (start: number, end: number) =>
    Array.from({ length: end - start }, (_, i) => start + i)
  if (parts === 1) return [[run(from, count)]]
  const out: number[][][] = []
  for (let end = from + 1; end <= count - (parts - 1); end += 1) {
    for (const rest of breaks(count, parts - 1, end)) out.push([run(from, end), ...rest])
  }
  return out
}

/**
 * The fewest lines that keep the type big, else the lines that make it biggest,
 * so every card in a film sets its title at about one size. `glyphEm` is the
 * face's average advance. Among equal breaks the later lines take the extra
 * word, so a title ends on its weight rather than on a stray word.
 */
export function cardTitleLayout(
  words: readonly string[],
  box: { width: number; height: number; maxPx: number; glyphEm: number; lineHeight: number },
): CardTitleLayout {
  if (words.length === 0) return { lines: [], px: box.maxPx }
  const lengthOf = (line: readonly number[]) =>
    line.reduce((sum, index) => sum + words[index]!.length, line.length - 1)

  let best: CardTitleLayout | null = null
  for (let parts = 1; parts <= Math.min(MAX_LINES, words.length); parts += 1) {
    let lines: number[][] = []
    let longest = Infinity
    for (const option of breaks(words.length, parts)) {
      const length = Math.max(...option.map(lengthOf))
      if (length < longest) {
        longest = length
        lines = option
      }
    }
    const px = Math.floor(
      Math.min(
        box.maxPx,
        box.width / (longest * box.glyphEm),
        box.height / (parts * box.lineHeight),
      ),
    )
    if (best === null || px > best.px) best = { lines, px }
    if (px >= box.maxPx * BIG_ENOUGH) break
  }
  return best!
}

/**
 * The words the highlighter marks: the title's last two, or the last alone
 * when the line it closes holds only that, or when the title is two words.
 */
export function highlightedWords(lines: readonly (readonly number[])[]): number[] {
  const last = lines.at(-1) ?? []
  const count = lines.reduce((sum, line) => sum + line.length, 0)
  return last.slice(count > 2 ? -2 : -1)
}
