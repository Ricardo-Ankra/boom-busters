import { arrived } from '../lib/motion'

/** How long one part of a numbered card takes to arrive. */
export const CARD_ENTER_MS = 350

/** One word of a numbered card's title: it rises a little as it fades in, at its own time. */
export function CardWord({
  word,
  tMs,
  scale,
}: {
  word: { text: string; atMs: number }
  tMs: number
  scale: number
}) {
  const shown = arrived(tMs, word.atMs, CARD_ENTER_MS)
  return (
    <span
      style={{
        position: 'relative',
        display: 'inline-block',
        opacity: shown,
        transform: `translateY(${24 * scale * (1 - shown)}px)`,
      }}
    >
      {word.text}
    </span>
  )
}
