import { trimText } from '@boom-busters/providers'
import { NOTICE_MESSAGE_MAX, sentenceHash, splitSentences } from '@boom-busters/schemas'
import type { GutterWarning, NewNotice, SeamCheckFinding } from '@boom-busters/schemas'

/** The gutter's message limit, which `GutterWarningSchema` enforces. */
const GUTTER_MESSAGE_MAX = 500

export type ReviewFindingSource = 'self-check' | 'seam' | 'lint' | 'craft'
export type NotFixedReason = 'length' | 'protected' | 'style'

/**
 * One finding in a review round. `notFixed` is the reason the loop did not send
 * it to the reviser (what `isFixable` answered); the loop stamps it so the
 * settled warning can say why it stayed.
 */
export type ReviewFinding = {
  warning: GutterWarning
  source: ReviewFindingSource
  notFixed?: NotFixedReason
}

/**
 * The lint messages a revision can fix, matched as substrings of what
 * `scriptLint` writes (packages/schemas/src/script-lint.ts). The test builds
 * real lint output for each, so a reworded message breaks that test.
 */
export const FIXABLE_LINT: readonly string[] = [
  'A rhetorical question',
  'Banned word',
  'Spell it out',
  '-word limit for',
  'reads at Flesch',
  'narration tags in',
  '[long pause] more than once',
  "The answer is framed as the channel's view",
  'A tag as its own paragraph',
]

/**
 * Whether the reviser may be asked to fix a finding. A length finding never is
 * (a revision cannot hit a word target on purpose), a protected sentence is the
 * owner's own edit, and a lint style note outside the fixable list is a matter
 * of taste. Grounding, seam and craft findings are fixable. Where a finding asks
 * for what the chapter's contract forbids, the reviser's prompt tells it to
 * leave the sentence alone.
 */
export function isFixable(
  finding: ReviewFinding,
  protectedSentences: ReadonlySet<string>,
): { fixable: true } | { fixable: false; reason: NotFixedReason } {
  const { warning, source } = finding
  if (warning.kind === 'off-target-length') return { fixable: false, reason: 'length' }
  const hash = sentenceHash(warning.sentence)
  for (const kept of protectedSentences) {
    if (sentenceHash(kept) === hash) return { fixable: false, reason: 'protected' }
  }
  if (source === 'lint' && !FIXABLE_LINT.some((part) => warning.message.includes(part))) {
    return { fixable: false, reason: 'style' }
  }
  return { fixable: true }
}

const droppedSeam = (): NewNotice => ({
  kind: 'dropped',
  message: 'Dropped: a seam note quoted a sentence that is not in the script.',
})

/**
 * Puts each seam finding on the chapter that holds its sentence. A finding whose
 * sentence is in the chapter it names stays there; one found in exactly one other
 * chapter moves there; one found nowhere, or in several chapters none of them the
 * named one, is dropped with a notice. This guards a 1-based chapter number from
 * the model and a paraphrased sentence. "In the chapter" is the gutter's meaning:
 * the sentence hash against the chapter's split sentences.
 */
export function placeSeamFindings(
  findings: readonly SeamCheckFinding[],
  chapters: readonly { index: number; contentMd: string }[],
): { placed: { chapterIndex: number; finding: SeamCheckFinding }[]; notices: NewNotice[] } {
  const hashes = new Map(
    chapters.map((c) => [c.index, new Set(splitSentences(c.contentMd).map(sentenceHash))]),
  )
  const placed: { chapterIndex: number; finding: SeamCheckFinding }[] = []
  const notices: NewNotice[] = []
  for (const finding of findings) {
    const hash = sentenceHash(finding.sentence)
    if (hashes.get(finding.chapterIndex)?.has(hash)) {
      placed.push({ chapterIndex: finding.chapterIndex, finding })
      continue
    }
    const holders = chapters.filter((c) => hashes.get(c.index)!.has(hash))
    if (holders.length === 1) {
      placed.push({ chapterIndex: holders[0]!.index, finding })
    } else {
      notices.push(droppedSeam())
    }
  }
  return { placed, notices }
}

const sentenceIn = (text: string, finding: ReviewFinding) =>
  text.includes(finding.warning.sentence.trim())

function suffixFor(
  finding: ReviewFinding,
  round: number,
  final: boolean,
  refused: string | null,
): string {
  if (finding.notFixed === 'length') return ' (length)'
  if (finding.notFixed === 'protected') return ' (your edit; not changed automatically)'
  if (finding.notFixed === 'style') return ' (style note; left for you)'
  if (refused !== null) return ` (the automatic fix was refused: ${refused})`
  if (!final) return ''
  return round >= 2 ? ' (tried twice)' : ' (tried once)'
}

/** The message with its reason appended, cut so the whole stays within the gutter's limit. */
function withSuffix(warning: GutterWarning, suffix: string): GutterWarning {
  if (suffix === '') return warning
  const room = GUTTER_MESSAGE_MAX - suffix.length
  const message =
    warning.message.length > room ? `${warning.message.slice(0, room - 1)}…` : warning.message
  return { ...warning, message: `${message}${suffix}` }
}

/** A short line for what a finding asked, for the notice. */
function describe(finding: ReviewFinding): string {
  const first = finding.warning.message.split(/(?<=[.!?])\s/)[0] ?? finding.warning.message
  return trimText(first.trim().replace(/\.+$/, ''), 120)
}

/**
 * Turns one chapter's round into the warnings it keeps and the notices it
 * leaves. `before` is the text the findings were written against, `after` the
 * revision (null when none was made), `refused` the reason a revision was
 * refused, and `recheck` the findings on the revised text (null when it was not
 * rechecked). A finding counts as fixed when its sentence was in `before` and is
 * not in `after` (the craft loop's rule). Without a recheck a finding stays while
 * its sentence is still in `after`. Severity is never changed: a survivor only
 * gains a reason in its message. A changed chapter leaves one `trimmed` notice
 * listing what was fixed; a refusal adds a `stopped` one.
 */
export function settleChapter(input: {
  chapterNumber: number
  before: string
  after: string | null
  refused: string | null
  findings: readonly ReviewFinding[]
  recheck: readonly ReviewFinding[] | null
  round: number
  final: boolean
}): { warnings: GutterWarning[]; notices: NewNotice[] } {
  const { chapterNumber: n, before, after, refused, findings, recheck, round, final } = input
  const keep = (list: readonly ReviewFinding[]) =>
    list.map((f) => withSuffix(f.warning, suffixFor(f, round, final, refused)))

  if (refused !== null) {
    return {
      warnings: keep(findings),
      notices: [
        {
          kind: 'stopped',
          message: trimText(
            `Chapter ${n}: the automatic fix was refused: ${refused}. Its findings are in the gutter.`,
            NOTICE_MESSAGE_MAX,
          ),
        },
      ],
    }
  }
  if (after === null) return { warnings: keep(findings), notices: [] }

  const notices: NewNotice[] = []
  if (after !== before) {
    const fixed: string[] = []
    for (const finding of findings) {
      if (finding.notFixed !== undefined) continue
      if (!sentenceIn(before, finding) || sentenceIn(after, finding)) continue
      const line = describe(finding)
      if (!fixed.includes(line)) fixed.push(line)
    }
    notices.push({
      kind: 'trimmed',
      message:
        fixed.length === 0
          ? `Chapter ${n} revised in review.`
          : trimText(`Chapter ${n} revised in review: ${fixed.join('; ')}.`, NOTICE_MESSAGE_MAX),
    })
  }

  const survivors = recheck ?? findings.filter((f) => sentenceIn(after, f))
  return { warnings: keep(survivors), notices }
}
