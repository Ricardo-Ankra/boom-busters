import type { ChannelFormat, IntroLinePlacement } from './formats'
import { endsOnQuestion, splitSentences, stripNarrationMarkup } from './script'

/**
 * The two lines of a format that code places verbatim in the narration, and
 * where the opening one goes; an absent placement is "start". Under tension
 * (an absent intent is tension) the opening line is spoken at the handover,
 * straight after the opening's question, when chapter 0 has one.
 */
export type FixedLines = Pick<ChannelFormat, 'introLine' | 'outroLine'> & {
  introLinePlacement?: IntroLinePlacement
  intent?: ChannelFormat['intent']
}

const PARAGRAPH_BREAK = /\n{2,}/

/** The text without any paragraph that is exactly `line`, paragraphs rejoined by one blank line. */
function withoutParagraph(text: string, line: string): string {
  return text
    .split(PARAGRAPH_BREAK)
    .filter((paragraph) => paragraph.trim() !== line)
    .join('\n\n')
}

/** `line` as a new last paragraph of `text`, or alone when the text is blank. */
function appendParagraph(text: string, line: string): string {
  return text.trim() === '' ? line : `${text.trimEnd()}\n\n${line}`
}

/** Whether a text's last spoken sentence is a question; a trailing `[pause]` is not a sentence. */
export function paragraphAsks(paragraph: string): boolean {
  const spoken = splitSentences(paragraph).filter((s) => stripNarrationMarkup(s).trim() !== '')
  const last = spoken[spoken.length - 1]
  return last !== undefined && endsOnQuestion(last)
}

/**
 * An opening chapter's text up to and including its first paragraph that ends
 * on a question, the one `withFixedLines` puts the opening line after; the whole
 * text when none asks. What that chapter keeps when its fixed line closes it
 * (decision 520).
 */
export function throughOpeningQuestion(text: string): string {
  const paragraphs = text.split(PARAGRAPH_BREAK)
  const anchor = paragraphs.findIndex((paragraph) => paragraphAsks(paragraph))
  return anchor < 0 ? text : paragraphs.slice(0, anchor + 1).join('\n\n')
}

/**
 * The format's fixed lines placed in a script's chapters: the opening line
 * straight after the first question paragraph of the first chapter (tension),
 * else as that chapter's first paragraph, or its last when the format places
 * it after the opening; the closing line as the last paragraph of the last
 * chapter. Each only when set. The opening line is taken out of chapter 0
 * before it is placed, so a second pass changes nothing and a line stored
 * elsewhere moves. Chapters are paragraphs separated by blank lines.
 */
export function withFixedLines(chapters: readonly string[], format: FixedLines): string[] {
  const out = [...chapters]
  const intro = format.introLine.trim()
  const outro = format.outroLine.trim()
  const last = out.length - 1
  if (last < 0) return out

  if (intro !== '') {
    const first = out[0] ?? ''
    const after = format.introLinePlacement === 'after-opening'
    const paragraphs = first.split(PARAGRAPH_BREAK).map((p) => p.trim())
    // A single chapter also ends on the closing line: after the opening, the
    // opening line sits just before it, and it is taken out to place the line.
    const closes = outro !== '' && last === 0 && paragraphs[paragraphs.length - 1] === outro
    const end = paragraphs.length - (closes ? 2 : 1)
    const rest = withoutParagraph(closes ? withoutParagraph(first, outro) : first, intro)
    const restParagraphs = rest === '' ? [] : rest.split(PARAGRAPH_BREAK).map((p) => p.trim())
    // The opening's question: the first paragraph of chapter 0 that ends on one,
    // never the closing line, which is placed on its own.
    const anchor =
      format.intent === 'calm'
        ? -1
        : restParagraphs.findIndex((p) => p !== outro && paragraphAsks(p))
    if (anchor >= 0) {
      const wanted = [
        ...restParagraphs.slice(0, anchor + 1),
        intro,
        ...restParagraphs.slice(anchor + 1),
        ...(closes ? [outro] : []),
      ]
      const same =
        paragraphs.length === wanted.length && paragraphs.every((p, at) => p === wanted[at])
      if (!same) out[0] = wanted.join('\n\n')
    } else {
      const placed =
        paragraphs.filter((p) => p === intro).length === 1 &&
        (after ? paragraphs[end] === intro : paragraphs[0] === intro)
      if (!placed) {
        out[0] = after
          ? appendParagraph(rest, intro)
          : rest.trim() === ''
            ? intro
            : `${intro}\n\n${rest}`
      }
    }
  }
  if (outro !== '') {
    const text = out[last] ?? ''
    const paragraphs = text.split(PARAGRAPH_BREAK)
    const tail = paragraphs[paragraphs.length - 1]?.trim()
    if (tail !== outro) out[last] = appendParagraph(text, outro)
  }
  return out
}

/** Whether a paragraph is one of the format's fixed lines: an exact match after trimming. */
export function isFixedParagraph(text: string, format: FixedLines): boolean {
  const trimmed = text.trim()
  if (trimmed === '') return false
  return trimmed === format.introLine.trim() || trimmed === format.outroLine.trim()
}

/** The text without its fixed paragraphs, for every reader that must not see them. */
export function dropFixedParagraphs(text: string, format: FixedLines): string {
  if (format.introLine.trim() === '' && format.outroLine.trim() === '') return text
  return text
    .split(PARAGRAPH_BREAK)
    .filter((paragraph) => !isFixedParagraph(paragraph, format))
    .join('\n\n')
}

/**
 * A chapter's text split around the fixed paragraphs, for an editor that shows
 * those read-only: `head` and `tail` are the fixed runs at each end; a fixed
 * run inside the chapter (the opening line spoken at the handover) is `middle`,
 * with the editable text before it as `lead` and after it as `body`. `lead` is
 * empty and `middle` has no paragraphs when none sits inside.
 * `joinFixedParagraphs` puts the pieces back, blank lines between.
 */
export function splitFixedParagraphs(
  text: string,
  format: FixedLines,
): { head: string[]; lead: string; middle: string[]; body: string; tail: string[] } {
  const paragraphs = text.split(PARAGRAPH_BREAK)
  const fixed = (at: number) => isFixedParagraph(paragraphs[at] ?? '', format)
  let start = 0
  while (start < paragraphs.length && fixed(start)) start += 1
  let end = paragraphs.length
  while (end > start && fixed(end - 1)) end -= 1
  let from = start
  while (from < end && !fixed(from)) from += 1
  let to = from
  while (to < end && fixed(to)) to += 1
  return {
    head: paragraphs.slice(0, start).map((p) => p.trim()),
    lead: from < end ? paragraphs.slice(start, from).join('\n\n') : '',
    middle: paragraphs.slice(from, to).map((p) => p.trim()),
    body: (from < end ? paragraphs.slice(to, end) : paragraphs.slice(start, end)).join('\n\n'),
    tail: paragraphs.slice(end).map((p) => p.trim()),
  }
}

/** The inverse of `splitFixedParagraphs`. */
export function joinFixedParagraphs(parts: {
  head: readonly string[]
  lead: string
  middle: readonly string[]
  body: string
  tail: readonly string[]
}): string {
  return [...parts.head, parts.lead, ...parts.middle, parts.body, ...parts.tail]
    .filter((p) => p.trim() !== '')
    .join('\n\n')
}
