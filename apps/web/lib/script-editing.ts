import { diffArrays } from 'diff'
import { sentenceHash, splitSentences } from '@boom-busters/schemas'
import type { GutterWarning } from '@boom-busters/schemas'

/**
 * The pure logic behind Script Studio (build spec section 11.3).
 *
 * Kept out of the components so the parts that can be wrong in a way nobody
 * notices — which hunks a partial accept produces, where a gutter marker
 * lands — are testable without a browser.
 */

// ---------------------------------------------------------------------------
// Diff hunks
// ---------------------------------------------------------------------------

export interface Hunk {
  /** Stable within one diff; used as the React key and the accept-set member. */
  id: number
  /** Sentences present before and not after. */
  removed: string[]
  /** Sentences present after and not before. */
  added: string[]
}

export interface ScriptDiff {
  /** Every sentence of the result, in order, tagged by where it came from. */
  parts: { kind: 'same' | 'removed' | 'added'; sentences: string[]; hunkId?: number }[]
  hunks: Hunk[]
}

/**
 * Diff two versions of a chapter by sentence.
 *
 * Sentences rather than words or lines, because a sentence is already the unit
 * this app reasons in: warnings attach to sentences and claims pin to
 * sentences. A word-level diff would render prettier and produce hunks a
 * reviewer cannot accept individually without splitting a claim reference in
 * half.
 *
 * Adjacent removals and additions are paired into one hunk, so a rewritten
 * sentence reads as one decision — "replace this with that" — rather than two
 * unrelated ones the reviewer could accept half of and end up with both
 * versions in the script.
 */
export function diffChapters(before: string, after: string): ScriptDiff {
  const changes = diffArrays(tokenise(before), tokenise(after))
  const parts: ScriptDiff['parts'] = []
  const hunks: Hunk[] = []

  for (let index = 0; index < changes.length; index += 1) {
    const change = changes[index]!

    if (!change.added && !change.removed) {
      parts.push({ kind: 'same', sentences: change.value })
      continue
    }

    const next = changes[index + 1]
    const paired = change.removed && next?.added ? next : undefined

    const removed = change.removed ? change.value : []
    const added = change.added ? change.value : (paired?.value ?? [])
    const hunk: Hunk = {
      id: hunks.length,
      removed: removed.filter((token) => token !== PARAGRAPH_BREAK),
      added: added.filter((token) => token !== PARAGRAPH_BREAK),
    }
    hunks.push(hunk)

    // The parts keep the break tokens, so accepting a hunk keeps the layout.
    if (removed.length > 0) parts.push({ kind: 'removed', sentences: removed, hunkId: hunk.id })
    if (added.length > 0) parts.push({ kind: 'added', sentences: added, hunkId: hunk.id })

    if (paired) index += 1
  }

  return { parts, hunks }
}

/**
 * Rebuild the chapter with only the accepted hunks applied.
 *
 * A rejected hunk keeps what was there before; an accepted one takes the new
 * text. Accepting none must return the original exactly, which is the property
 * that makes "Reject all" safe to click.
 */
export function applyHunks(diff: ScriptDiff, accepted: ReadonlySet<number>): string {
  const out: string[] = []

  for (const part of diff.parts) {
    if (part.kind === 'same') {
      out.push(...part.sentences)
      continue
    }

    const isAccepted = part.hunkId !== undefined && accepted.has(part.hunkId)

    if (part.kind === 'removed' && !isAccepted) out.push(...part.sentences)
    if (part.kind === 'added' && isAccepted) out.push(...part.sentences)
  }

  return joinTokens(out)
}

/** Stands between two paragraphs in a diff's token list. */
export const PARAGRAPH_BREAK = '\n\n'

/** Paragraphs split on blank lines, each split into sentences, with a break token between paragraphs. */
function tokenise(text: string): string[] {
  const tokens: string[] = []
  for (const paragraph of text.split(/\n\s*\n/)) {
    const sentences = splitSentences(paragraph)
    if (sentences.length === 0) continue
    if (tokens.length > 0) tokens.push(PARAGRAPH_BREAK)
    tokens.push(...sentences)
  }
  return tokens
}

/** Sentences joined with a space, and a blank line where a break token stands. */
export function joinTokens(tokens: readonly string[]): string {
  let out = ''
  for (const token of tokens) {
    if (token === PARAGRAPH_BREAK) {
      out = out.replace(/ $/, '') + PARAGRAPH_BREAK
    } else {
      out += (out === '' || out.endsWith(PARAGRAPH_BREAK) ? '' : ' ') + token
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Fix instructions
// ---------------------------------------------------------------------------

/**
 * What the one-click hedge fix asks for. It carries the channel's own hedging
 * rules rather than fixed words, and is written out here so the note recorded
 * in `script_edits` reads the same every time.
 */
export function hedgeInstruction(hedgingRules: string): string {
  return (
    'This states as fact what an ALLEGED claim only accuses. Rewrite it carrying the hedge ' +
    "inline, as the channel's rules say, changing as little else as possible.\n\n" +
    `The channel's rules:\n${hedgingRules}`
  )
}

/** What the passage rewrite asks for: the reviewer's craft note, and nothing else changed. */
export function craftInstruction(message: string): string {
  return `Rewrite this passage. ${message} Change nothing else.`
}

// ---------------------------------------------------------------------------
// Gutter warnings
// ---------------------------------------------------------------------------

export interface PlacedWarning extends GutterWarning {
  /** Character offset of the sentence in the chapter, or -1 if not found. */
  start: number
  end: number
  /** The 0-based sentence index, for the gutter rail. */
  sentenceIndex: number
}

/**
 * Locate each warning's sentence in the chapter text.
 *
 * Matched by hash rather than by string equality, so a warning survives the
 * human fixing a comma in the sentence it points at. A warning whose sentence
 * has been genuinely rewritten no longer matches, and is reported with
 * `start: -1` — the UI lists it as "no longer in the text" instead of silently
 * dropping it, because a warning that vanishes when you edit near it teaches
 * you to edit near it.
 */
export function placeWarnings(
  contentMd: string,
  warnings: readonly GutterWarning[],
): PlacedWarning[] {
  const sentences = splitSentences(contentMd)
  const byHash = new Map<string, { index: number; start: number; end: number }>()

  let cursor = 0
  for (const [index, sentence] of sentences.entries()) {
    const start = contentMd.indexOf(sentence, cursor)
    if (start >= 0) {
      byHash.set(sentenceHash(sentence), { index, start, end: start + sentence.length })
      cursor = start + sentence.length
    }
  }

  return warnings.map((warning) => {
    const found = byHash.get(sentenceHash(warning.sentence))
    return {
      ...warning,
      start: found?.start ?? -1,
      end: found?.end ?? -1,
      sentenceIndex: found?.index ?? -1,
    }
  })
}

/** Replace one sentence in a chapter, leaving everything else byte-identical. */
export function replaceSentence(contentMd: string, target: string, replacement: string): string {
  const at = contentMd.indexOf(target)
  if (at < 0) return contentMd

  return contentMd.slice(0, at) + replacement + contentMd.slice(at + target.length)
}

/** Replace one paragraph in a chapter, leaving everything else byte-identical. */
export function replaceParagraph(
  contentMd: string,
  paragraph: string,
  replacement: string,
): string {
  return replaceSentence(contentMd, paragraph, replacement)
}

/** Quotes and apostrophes dropped, case and whitespace folded: the same text however it is printed. */
function foldForMatch(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201c\u201d'"]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** The paragraph (split on blank lines) that holds the sentence, as the chapter prints it, or null. */
export function paragraphOf(text: string, sentence: string): string | null {
  const wanted = foldForMatch(sentence)
  if (wanted === '') return null
  for (const paragraph of text.split(/\n\s*\n/)) {
    if (foldForMatch(paragraph).includes(wanted)) return paragraph.trim()
  }
  return null
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

const ASKS_FOR_A_CUT = /\b(cut|drop|remove|shorten|delete)\b/i
const REPEAT_MIN_WORDS = 8

/**
 * Why a proposed rewrite must be refused, or null. A rewrite far longer than
 * the passage, or one that repeats text from elsewhere in the chapter, is a
 * runaway that would duplicate the chapter once spliced in. Repeats are
 * checked first: the 19:53 case is both long and a repeat.
 */
export function proposalRefusal(
  chapter: string,
  selection: string,
  proposal: string,
  note: string,
): string | null {
  const foldedSelection = foldForMatch(selection)
  const outside = foldedSelection
    ? foldForMatch(chapter).split(foldedSelection).join(' ')
    : foldForMatch(chapter)
  for (const sentence of splitSentences(proposal)) {
    if (wordCount(sentence) < REPEAT_MIN_WORDS) continue
    if (outside.includes(foldForMatch(sentence))) {
      return 'The rewrite repeats text from elsewhere in the chapter; nothing changed.'
    }
  }

  const was = wordCount(selection)
  const now = wordCount(proposal)
  if (was > 0 && now > was * 1.6) {
    return 'The rewrite came back much longer than the passage; nothing changed.'
  }
  if (was > 0 && now < was * 0.5 && !ASKS_FOR_A_CUT.test(note)) {
    return 'The rewrite came back much shorter than the passage; nothing changed.'
  }
  return null
}

// ---------------------------------------------------------------------------
// Header stats
// ---------------------------------------------------------------------------

/**
 * How far the script is from its target runtime.
 *
 * Returned as a signed number of seconds so the header can say "2 min over"
 * rather than making the reader subtract two timecodes.
 */
export function runtimeDelta(chapters: readonly { estRuntimeSec: number }[], targetMin: number) {
  const totalSec = chapters.reduce((total, chapter) => total + chapter.estRuntimeSec, 0)
  const targetSec = targetMin * 60

  return { totalSec, targetSec, deltaSec: totalSec - targetSec }
}

export function formatDuration(seconds: number): string {
  const abs = Math.abs(Math.round(seconds))
  const minutes = Math.floor(abs / 60)
  const rest = abs % 60

  return `${minutes}:${String(rest).padStart(2, '0')}`
}
