import { benchLocked } from '@boom-busters/schemas'

/**
 * The words a video carries on YouTube, and the rules about them (decision
 * 575). Pure, so the YouTube client, the actions, the runner and the screen
 * share it.
 */

export interface VideoText {
  description: string
  tags: string[]
}

export interface YoutubeTextComparison {
  /** What the video carries on YouTube now. Its title is shown and never sent. */
  live: VideoText & { title: string }
  /** What the app would put there. */
  next: VideoText
  /** YouTube already has this text: there is nothing to send. */
  same: boolean
  /** Something to check before sending, in words. */
  warning: string | null
}

/** YouTube trims the ends and may answer with other line breaks than it was sent. */
function plain(description: string): string {
  return description
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

/** The same words, and the same tags in any order. */
export function sameVideoText(a: VideoText, b: VideoText): boolean {
  if (plain(a.description) !== plain(b.description)) return false
  const left = [...a.tags].sort()
  const right = [...b.tags].sort()
  return left.length === right.length && left.every((tag, at) => tag === right[at])
}

/** Said where a Short is written, and by everything that would send it. */
export const SHORT_NEEDS_DESCRIPTION =
  "This Short has no description of its own yet. Write one first, or it goes out with the film's."

/** Whether a Short's opening is its own: written, and not the film's word for word. */
export function hasOwnDescription(body: string | null | undefined, filmHook: string): boolean {
  const own = body?.trim() ?? ''
  return own !== '' && own !== filmHook.trim()
}

/** An upload in flight has already read the text; before and after it, the text is open. */
export function textLocked(status: string | undefined): boolean {
  return status === 'uploading' || status === 'uploaded'
}

/**
 * Whether a video's title list is closed: a master's only while it uploads (a
 * title may still be added for a test once it is live), a Short's as soon as it
 * is on its way.
 */
export function titlesLocked(
  type: 'master' | 'short',
  record: { status: string } | undefined,
): boolean {
  if (!record) return false
  // Uploading is a matter of status alone: a test's dates never lock the list.
  return type === 'master'
    ? benchLocked({ status: record.status, testStartedAt: null, testEndedAt: null })
    : record.status !== 'draft' && record.status !== 'failed'
}
