import { trimText } from '@boom-busters/providers'
import { craftWarning, NOTICE_MESSAGE_MAX } from '@boom-busters/schemas'
import type { GutterWarning, NewNotice, ScriptCraftFinding } from '@boom-busters/schemas'

/** A revision under this share of the draft's words is refused and the draft kept. */
export const CRAFT_REVISION_FLOOR = 0.7

/**
 * What one craft check of a chapter came back with (decision 464). `stopped`
 * is the reason a check that could not be read gives; its loop ends there.
 */
export type CraftPass = { findings: ScriptCraftFinding[]; stopped?: string }

const sentenceIn = (text: string, finding: ScriptCraftFinding) =>
  text.includes(finding.sentence.trim())

const stop = (message: string): NewNotice => ({ kind: 'stopped', message })

/**
 * Turns the craft loop's results for one chapter into gutter warnings and
 * notice lines. `chapterNumber` is 1-based. `draftMd` and `revisedMd` may carry
 * the format's fixed lines: the runner passes the stored texts, because the
 * format is read only inside steps. That is safe, since a finding's sentence
 * is quoted from text that never held the fixed lines, so the substring tests
 * below give the same answer with or without them. A finding is fixed when
 * its sentence is in the draft and no longer in the revision: a finding whose
 * sentence the model paraphrased is not in the draft, so it is never counted
 * as fixed. A revision that landed always leaves a notice, bare when no
 * finding counts as fixed.
 */
export function settleCraft(input: CraftSettleInput): {
  warnings: GutterWarning[]
  notices: NewNotice[]
} {
  const { findings, notices } = settleCraftFindings(input)
  return { warnings: findings.map(craftWarning), notices }
}

type CraftSettleInput = {
  chapterNumber: number
  draftMd: string
  first: CraftPass
  revisedMd: string | null
  reviseStopped?: string
  recheck: CraftPass | null
}

/**
 * `settleCraft` with the surviving findings as the editor wrote them, before
 * they become gutter warnings. The run's review loop takes them as each
 * chapter's craft findings in its first round, which makes no craft call of
 * its own (spec 2.4).
 */
export function settleCraftFindings(input: CraftSettleInput): {
  findings: ScriptCraftFinding[]
  notices: NewNotice[]
} {
  const { chapterNumber: n, draftMd, first, revisedMd, reviseStopped, recheck } = input
  if (first.stopped !== undefined) {
    return {
      findings: [],
      notices: [
        stop(
          `Chapter ${n}: the craft check stopped: ${first.stopped}. The chapter keeps its first draft.`,
        ),
      ],
    }
  }
  if (first.findings.length === 0) return { findings: [], notices: [] }

  const all = first.findings
  if (reviseStopped !== undefined) {
    return {
      findings: all,
      notices: [
        stop(
          `Chapter ${n}: the craft revision stopped: ${reviseStopped}. Its craft notes are in the gutter.`,
        ),
      ],
    }
  }
  if (revisedMd === null) return { findings: all, notices: [] }

  const problems: string[] = []
  for (const finding of first.findings) {
    if (!sentenceIn(draftMd, finding) || sentenceIn(revisedMd, finding)) continue
    const problem = finding.problem.trim().replace(/\.+$/, '')
    if (!problems.includes(problem)) problems.push(problem)
  }
  const notices: NewNotice[] = [
    {
      kind: 'trimmed',
      message:
        problems.length === 0
          ? `Chapter ${n} revised for craft.`
          : trimText(`Chapter ${n} revised for craft: ${problems.join('; ')}.`, NOTICE_MESSAGE_MAX),
    },
  ]

  if (recheck !== null && recheck.stopped === undefined) {
    return { findings: recheck.findings, notices }
  }
  if (recheck !== null && recheck.stopped !== undefined) {
    notices.push(stop(`Chapter ${n}: the craft recheck stopped: ${recheck.stopped}.`))
  }
  return { findings: first.findings.filter((f) => sentenceIn(revisedMd, f)), notices }
}
