import type { ChannelFormat, IntroLinePlacement } from './formats'

/**
 * The two lines of a format that code places verbatim in the narration, and
 * where the opening one goes; an absent placement is "start".
 */
export type FixedLines = Pick<ChannelFormat, 'introLine' | 'outroLine'> & {
  introLinePlacement?: IntroLinePlacement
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

/**
 * The format's fixed lines placed in a script's chapters: the opening line as
 * the first paragraph of the first chapter, or its last when the format places
 * it after the opening; the closing line as the last paragraph of the last
 * chapter. Each only when set. The opening line is taken out of chapter 0
 * before it is placed, so a second pass changes nothing and a line stored at
 * the other end moves. Chapters are paragraphs separated by blank lines.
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
    const placed =
      paragraphs.filter((p) => p === intro).length === 1 &&
      (after ? paragraphs[end] === intro : paragraphs[0] === intro)
    if (!placed) {
      const rest = withoutParagraph(closes ? withoutParagraph(first, outro) : first, intro)
      out[0] = after
        ? appendParagraph(rest, intro)
        : rest.trim() === ''
          ? intro
          : `${intro}\n\n${rest}`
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
 * A chapter's text split around the fixed paragraphs that open and close it,
 * for an editor that shows those read-only: `body` is what can be edited and
 * `joinFixedParagraphs` puts the pieces back, blank lines between.
 */
export function splitFixedParagraphs(
  text: string,
  format: FixedLines,
): { head: string[]; body: string; tail: string[] } {
  const paragraphs = text.split(PARAGRAPH_BREAK)
  let start = 0
  while (start < paragraphs.length && isFixedParagraph(paragraphs[start] ?? '', format)) start += 1
  let end = paragraphs.length
  while (end > start && isFixedParagraph(paragraphs[end - 1] ?? '', format)) end -= 1
  return {
    head: paragraphs.slice(0, start).map((p) => p.trim()),
    body: paragraphs.slice(start, end).join('\n\n'),
    tail: paragraphs.slice(end).map((p) => p.trim()),
  }
}

/** The inverse of `splitFixedParagraphs`. */
export function joinFixedParagraphs(parts: {
  head: readonly string[]
  body: string
  tail: readonly string[]
}): string {
  return [...parts.head, parts.body, ...parts.tail].filter((p) => p.trim() !== '').join('\n\n')
}
