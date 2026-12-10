import { stripNarrationMarkup } from '@boom-busters/schemas'
import { normalizeWord } from './snap'

/**
 * Put every slot on the words it covers (decision 255).
 *
 * The shot list is planned before a word of it has been timed: the model says
 * how many seconds it wants, and `plannedToRows` lays a paragraph's slots end
 * to end from the paragraph's start. Those seconds are a guess. A slot that
 * asks for two seconds more than its sentence takes pushes every slot behind
 * it two seconds late, and because the seam pass holds the outgoing shot
 * until the next one starts, what the viewer sees is the PREVIOUS image still
 * on screen while the narration has moved on to the next subject. The drift
 * resets at each paragraph, so it shows up on a paragraph's second and third
 * shots, never its first.
 *
 * By assembly the narration is timed word by word (snap-to-script), and every
 * brief quotes the sentences it plays under, so the slot's own `coversText`
 * says when it belongs on screen. That is what this module reads.
 *
 * Only the START moves here. Durations are settled afterwards by the seam
 * pass in the compiler: a shot holds until the next shot's words begin.
 */

export interface AnchorableSlot {
  startMs: number
  durationMs: number
  /** The sentence(s) the slot plays under, quoted from the script verbatim. */
  coversText?: string
}

/**
 * A spoken word on the clock the slots are on. Structural rather than
 * `Caption`, so the board can anchor from the two fields it has without
 * carrying caption confidence it does not have (decision 255, amended).
 */
export interface AnchorWord {
  text: string
  startMs: number
}

/** One paragraph's span on the pre-shift clock, which bounds a slot's search. */
export interface ParagraphSpan {
  startMs: number
  endMs: number
}

/**
 * A quoted opening this short is not evidence of a position: three words is
 * where a fallback match stops being a coincidence.
 */
const MIN_ANCHOR_TOKENS = 3

/**
 * Anchor each slot to the first word of the text it covers.
 *
 * A slot keeps its planned start when its quote cannot be found, when it has
 * no quote at all, or when the match would pull it behind the slot before it:
 * the script repeats sentences, and a repeat must never drag a later shot
 * backwards. The search runs inside the slot's OWN paragraph, which is the
 * one thing the planner does get exactly right (paragraph spans are measured
 * take durations), so a quote that appears twice in the film cannot move a
 * shot into a different paragraph.
 */
export function anchorSlots<T extends AnchorableSlot>(
  slots: readonly T[],
  words: readonly AnchorWord[],
  paragraphs: readonly ParagraphSpan[],
): T[] {
  if (slots.length === 0 || words.length === 0) return [...slots]
  const walked = walkSlots(slots, words, paragraphs)
  return slots.map((slot, index) => ({ ...slot, startMs: walked[index]!.startMs }))
}

/** The first and last spoken word of a slot's quote; indexes into `words`, inclusive. */
export interface WordRange {
  first: number
  last: number
}

/**
 * The words each slot's quote covers, in input order, `null` where the quote is
 * not found. Same search, floor and paragraph rules as `anchorSlots`, so the
 * range always starts on the word the slot is anchored to. A quote matched
 * only by its opening is clamped to the end of its paragraph.
 */
export function anchorWordRanges(
  slots: readonly AnchorableSlot[],
  words: readonly AnchorWord[],
  paragraphs: readonly ParagraphSpan[],
): (WordRange | null)[] {
  if (slots.length === 0 || words.length === 0) return slots.map(() => null)
  return walkSlots(slots, words, paragraphs).map((step) =>
    step.at === -1
      ? null
      : { first: step.at, last: Math.min(step.at + step.tokenCount - 1, step.until - 1) },
  )
}

interface WalkedSlot {
  startMs: number
  /** Index into `words` the quote matched at, or -1. */
  at: number
  tokenCount: number
  /** One past the last word of the slot's paragraph. */
  until: number
}

/** The per-slot walk both entry points share, results in input order. */
function walkSlots(
  slots: readonly AnchorableSlot[],
  words: readonly AnchorWord[],
  paragraphs: readonly ParagraphSpan[],
): WalkedSlot[] {
  const spoken = words.map((word) => normalizeWord(word.text))
  const walked: WalkedSlot[] = []
  // Clock order, because the floor below is "wherever the previous shot went".
  const order = slots.map((_, index) => index).sort((a, b) => slots[a]!.startMs - slots[b]!.startMs)

  let floorMs = 0
  // Word floor: once a slot's WHOLE quote matched, the next slot searches past
  // those words, so a short phrase that repeats (a phrase-level opening shot)
  // lands on its own occurrence and not inside the previous quote.
  let wordFloor = 0
  for (const index of order) {
    const slot = slots[index]!
    const span = paragraphAt(paragraphs, slot.startMs)
    const timeFrom = firstWordFrom(words, Math.max(span.startMs, floorMs))
    const until = firstWordFrom(words, span.endMs)
    const tokens = coverTokens(slot.coversText)
    // Past the previous quote's words first; where the quote is not there (it
    // sits inside the previous quote, which the shared-sentence check reads),
    // the time floor alone decides, as it always has.
    let from = Math.max(timeFrom, wordFloor)
    let whole = tokens.length > 0 ? findRun(spoken, tokens, from, until) : -1
    let at = whole !== -1 ? whole : anchorIndex(spoken, tokens, from, until)
    if (at === -1 && from > timeFrom) {
      from = timeFrom
      whole = tokens.length > 0 ? findRun(spoken, tokens, from, until) : -1
      at = whole !== -1 ? whole : anchorIndex(spoken, tokens, from, until)
    }
    const startMs = at === -1 ? Math.max(slot.startMs, floorMs) : words[at]!.startMs
    walked[index] = { startMs, at, tokenCount: tokens.length, until }
    floorMs = startMs
    wordFloor = whole !== -1 ? whole + tokens.length : 0
  }
  return walked
}

/** The quote as comparable tokens: performance tags and punctuation gone. */
function coverTokens(coversText: string | undefined): string[] {
  if (coversText === undefined) return []
  return stripNarrationMarkup(coversText)
    .split(/\s+/)
    .map((word) => normalizeWord(word))
    .filter((word) => word.length > 0)
}

/**
 * Where the quote starts in the spoken words, or -1.
 *
 * The whole quote first, since that is the case the prompt asks for ("EXACTLY
 * as written"); then its opening words, which survives a model that trimmed a
 * clause, merged two sentences or fixed a typo on the way past.
 */
function anchorIndex(
  spoken: readonly string[],
  tokens: readonly string[],
  from: number,
  until: number,
): number {
  if (tokens.length === 0) return -1
  const whole = findRun(spoken, tokens, from, until)
  if (whole !== -1) return whole
  const opening = Math.min(tokens.length, MIN_ANCHOR_TOKENS)
  if (opening === tokens.length) return -1
  return findRun(spoken, tokens.slice(0, opening), from, until)
}

function findRun(
  spoken: readonly string[],
  tokens: readonly string[],
  from: number,
  until: number,
): number {
  for (let start = from; start + tokens.length <= until; start += 1) {
    let hit = true
    for (let step = 0; step < tokens.length; step += 1) {
      if (spoken[start + step] !== tokens[step]) {
        hit = false
        break
      }
    }
    if (hit) return start
  }
  return -1
}

/** The paragraph a planned start falls in; the whole film when there are none. */
function paragraphAt(paragraphs: readonly ParagraphSpan[], tMs: number): ParagraphSpan {
  let found: ParagraphSpan | undefined
  for (const span of paragraphs) {
    if (span.startMs > tMs) break
    found = span
  }
  return found ?? paragraphs[0] ?? { startMs: 0, endMs: Number.MAX_SAFE_INTEGER }
}

/** Index of the first word at or after `tMs`; the end of the list if none. */
function firstWordFrom(words: readonly AnchorWord[], tMs: number): number {
  for (let index = 0; index < words.length; index += 1) {
    if (words[index]!.startMs >= tMs) return index
  }
  return words.length
}
