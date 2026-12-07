import { setChapterWarnings } from '@boom-busters/db'
import type { ScriptClaim } from '@boom-busters/providers'
import { seamWarning } from '@boom-busters/providers'
import {
  countBySeverity,
  craftWarning,
  type GutterWarning,
  type NewNotice,
  type Outline,
  type ScriptCraftFinding,
  type SeamCheckFinding,
  sentenceHash,
} from '@boom-busters/schemas'
import { db } from '@/lib/db'
import {
  isFixable,
  placeSeamFindings,
  settleChapter,
  type ReviewFinding,
} from '@/lib/script-review-settle'
import type { Answered, StepRunner } from './bridge-jobs'
import {
  craftStep,
  craftVerifyStep,
  reviseStep,
  selfCheckStep,
  wholeScriptStep,
  type CraftStep,
  type CraftVerifyStep,
  type ReviewChapter,
  type ReviewContext,
  type ReviewGate,
  type WholeScript,
} from './script-review-steps'

/**
 * The review loop (spec 2.4): check the whole script, revise each failing
 * chapter once with all its findings, check again, at most two rounds, and
 * keep only what survives, each warning with the reason it survived. The
 * script run calls it after its last chapter (Task 15); Script Studio's
 * Recheck and fix calls it from its own function (Phase 3). The caller owns
 * the step runner and the bridge helper, as with the dossier passes.
 *
 * One round: a whole-script step (the lint, the seam lint and the repeated
 * phrases from the current text, then the model's seam check), then each
 * chapter's self-check and craft check, then one revision per chapter with a
 * fixable finding. Round 1 self-checks every chapter; round 2 only the
 * chapters round 1 changed, the rest keeping their round-1 results; a final
 * check (`review-final-*`) self-checks the chapters round 2 changed, so no
 * revision is settled without a recheck. The whole-script step reads every
 * chapter in every round, and each revision round revises every chapter with
 * a fixable finding, one the last round left alone included, except one whose
 * last revision came back unchanged for the same fixable findings (a refused
 * revision is retried). A round that changes nothing ends the loop. In a run, round 1 reuses the
 * draft-time craft findings (`craftLeft`) and makes no craft call; a studio
 * review checks craft on every chapter in round 1. After round 1 the craft
 * check only verifies (`craftVerifyStep`): a revised chapter's craft is checked
 * against the craft notes its last revision was sent, never raised afresh, so
 * the craft findings only shrink; a chapter whose revision carried no craft note
 * makes no craft call. The self-check, the seam check and the lint stay fresh
 * every round, since a fact must be rechecked. A refused revision is asked once
 * more in the same round, with the reason. A chapter that is only the
 * format's fixed lines is never checked or revised.
 *
 * Step ids: `review-<r>-seam` (and `-seam-retry`), `review-<r>-self-check-<i>`,
 * `review-<r>-craft-<i>` (round 1 only) and `review-<r>-craft-verify-<i>` (each with
 * `-retry`), `review-<r>-revise-<i>` (and `-retry`, the
 * one more revision a refused one earns, asked with the reason), where `<r>`
 * is `r1`, `r2` or `final`, and `review-save-warnings`.
 */

export interface ReviewInput {
  projectId: string
  scriptId: string
  source: 'run' | 'studio'
  outline: Outline
  /** With their quotes. */
  claims: ScriptClaim[]
  chapters: { index: number; title: string; chapterId: string; contentMd: string }[]
  /** The draft-time craft findings by chapter index; empty for a studio review. */
  craftLeft: Record<number, ScriptCraftFinding[]>
  /** The owner's own sentences, never revised; empty for a run. */
  protectedSentences: string[]
  mocked: boolean
  /**
   * Script Studio's review only: re-stamps its busy mark at the start of each
   * round, in each self-check and craft step, and before each save, so a long
   * review never outlives its mark. Ignored for a run.
   */
  heartbeat?: () => Promise<void>
}

export type ReviewResult =
  | {
      ok: true
      blocking: number
      advisory: number
      changedChapters: number[]
      chapters: { index: number; contentMd: string }[]
      notices: NewNotice[]
    }
  | { ok: false; gate: Record<string, unknown> }

/** Revision rounds; a final check follows the last one that changed a chapter. */
export const REVIEW_ROUNDS = 2

const craftFinding = (finding: ScriptCraftFinding): ReviewFinding => ({
  warning: craftWarning(finding),
  source: 'craft',
})

const stopped = (message: string): NewNotice => ({ kind: 'stopped', message })

/** A set of findings by source, kind and sentence hash (the gutter's matching), order-free. */
function findingsKey(findings: readonly ReviewFinding[]): string {
  const keys = findings.map(
    ({ source, warning }) => `${source}:${warning.kind}:${sentenceHash(warning.sentence)}`,
  )
  return [...new Set(keys)].sort().join('\n')
}

export async function reviewScript(
  answered: Answered,
  run: StepRunner,
  input: ReviewInput,
): Promise<ReviewResult> {
  const ctx: ReviewContext = {
    projectId: input.projectId,
    outline: input.outline,
    claims: input.claims,
    mocked: input.mocked,
    protectedSentences: input.protectedSentences,
    source: input.source,
    // A studio review's mark only: a run has no mark to keep alive.
    ...(input.heartbeat && input.source === 'studio' ? { heartbeat: input.heartbeat } : {}),
  }
  const protectedSet: ReadonlySet<string> = new Set(input.protectedSentences)
  const order = [...input.chapters].sort((a, b) => a.index - b.index)
  const chapterCount = order.length

  /** The stored text, fixed lines included, as each revision leaves it. */
  const text = new Map(order.map((chapter) => [chapter.index, chapter.contentMd]))
  /** The text without fixed lines, as the latest whole-script step read it. */
  const spoken = new Map<number, string>()
  /** The latest self-check and craft findings, kept for a chapter not checked again. */
  const own = new Map<number, ReviewFinding[]>()
  /** Every finding on a chapter at its latest check. */
  const latest = new Map<number, ReviewFinding[]>()
  const tries = new Map<number, number>()
  const refused = new Map<number, string | null>()
  /** The fixable findings a chapter's revision came back unchanged for; a refusal is not recorded, so it is retried. */
  const unchangedFor = new Map<number, string>()
  const empty = new Set<number>()
  /** Studio chapters the owner changed while the review ran: never revised again. */
  const ownerChanged = new Set<number>()
  const notices: NewNotice[] = []

  const current = (index: number): ReviewChapter => {
    const chapter = order.find((c) => c.index === index)!
    return { ...chapter, contentMd: text.get(index)! }
  }
  const before = (index: number) =>
    order
      .filter((c) => c.index < index)
      .map((c) => ({ title: c.title, contentMd: text.get(c.index)! }))

  /** The whole-script step and the retry its seam answer earned, each a step of its own. */
  const wholePass = async (label: string): Promise<WholeScript | ReviewGate> => {
    const id = `review-${label}-seam`
    const what = 'The whole-script check'
    const snapshot = order.map((c) => current(c.index))
    const first = await answered(id, what, (job) =>
      wholeScriptStep(ctx, snapshot, { firstOnly: true }, job),
    )
    if (!first.ok || !('retry' in first.seam)) return first
    const due = first.seam.retry
    return answered(`${id}-retry`, what, (job) =>
      wholeScriptStep(ctx, snapshot, { resume: due }, job),
    )
  }

  const craftPass = async (
    label: string,
    index: number,
    measureReading: boolean,
  ): Promise<CraftStep> => {
    const id = `review-${label}-craft-${index}`
    const what = `Chapter ${index + 1}'s craft check`
    const request = { chapter: current(index), previousChapters: before(index), measureReading }
    const first = await answered(id, what, (job) =>
      craftStep(ctx, request, { firstOnly: true }, job),
    )
    if (!first.ok || first.retry === undefined) return first
    const due = first.retry
    return answered(`${id}-retry`, what, (job) => craftStep(ctx, request, { resume: due }, job))
  }

  /**
   * After a revision the craft check only verifies the notes that revision was
   * sent (decision number at merge): the editor raises nothing new on revised
   * text, so each round's craft findings can only shrink.
   */
  const craftVerifyPass = async (
    label: string,
    index: number,
    sent: readonly ReviewFinding[],
  ): Promise<CraftVerifyStep> => {
    const id = `review-${label}-craft-verify-${index}`
    const what = `Chapter ${index + 1}'s craft verify`
    const request = { chapter: current(index), sent }
    const first = await answered(id, what, (job) =>
      craftVerifyStep(ctx, request, { firstOnly: true }, job),
    )
    if (!first.ok || first.retry === undefined) return first
    const due = first.retry
    return answered(`${id}-retry`, what, (job) =>
      craftVerifyStep(ctx, request, { resume: due }, job),
    )
  }

  /** The craft findings each chapter's last accepted revision was sent. */
  const craftSent = new Map<number, ReviewFinding[]>()

  /** Revisions waiting for the recheck that tells what they fixed. */
  let pending = new Map<number, { before: string; after: string; findings: ReviewFinding[] }>()
  /** The chapters whose self-check and craft check are run (again) this round. */
  let fresh = order.map((c) => c.index)

  for (let round = 1; ; round += 1) {
    const label = round > REVIEW_ROUNDS ? 'final' : `r${round}`

    const whole = await wholePass(label)
    if (!whole.ok) return whole
    for (const chapter of whole.spoken) {
      spoken.set(chapter.index, chapter.contentMd)
      if (chapter.contentMd.trim() === '') empty.add(chapter.index)
    }
    fresh = fresh.filter((index) => !empty.has(index))

    for (const index of fresh) {
      const chapter = current(index)
      const self = await answered(
        `review-${label}-self-check-${index}`,
        `${chapter.title}'s self-check`,
        (job) => selfCheckStep(ctx, chapter, job),
      )
      if (!self.ok) return self
      let craft: ReviewFinding[]
      if (round === 1 && input.source === 'run') {
        craft = (input.craftLeft[index] ?? []).map(craftFinding)
      } else if (round === 1) {
        // A studio review's first pass carries the measured reading notes, as the draft-time check does.
        const check = await craftPass(label, index, true)
        if (!check.ok) return check
        if (check.stopped !== undefined) {
          notices.push(stopped(`Chapter ${index + 1}: the craft check stopped: ${check.stopped}.`))
        }
        craft = check.findings.map(craftFinding)
      } else {
        // A revised chapter's craft is only verified against the notes its revision was sent.
        const sent = craftSent.get(index) ?? []
        craft = []
        if (sent.length > 0) {
          const check = await craftVerifyPass(label, index, sent)
          if (!check.ok) return check
          if (check.stopped !== undefined) {
            notices.push(
              stopped(`Chapter ${index + 1}: the craft verify stopped: ${check.stopped}.`),
            )
          }
          craft = check.remaining.map(({ sentence, message }) => ({
            warning: { kind: 'craft' as const, sentence, message },
            source: 'craft' as const,
          }))
        }
      }
      own.set(index, [
        ...self.warnings.map((warning) => ({ warning, source: 'self-check' as const })),
        ...craft,
      ])
    }

    let seamFindings: SeamCheckFinding[] = []
    if ('stopped' in whole.seam) {
      notices.push(stopped(`The whole-script check stopped: ${whole.seam.stopped}.`))
    } else if ('findings' in whole.seam) {
      seamFindings = whole.seam.findings
    }
    const placed = placeSeamFindings(
      seamFindings,
      whole.spoken.filter((chapter) => !empty.has(chapter.index)),
      // The opening chapter is the first, as the seam lint counts it.
      { openingAsksQuestion: whole.openingAsksQuestion === true, openingIndex: order[0]!.index },
    )
    notices.push(...placed.notices)

    for (const { index } of order) {
      if (empty.has(index)) continue
      latest.set(index, [
        ...(own.get(index) ?? []),
        ...whole.coded.filter((c) => c.chapterIndex === index).map((c) => c.finding),
        ...placed.placed
          .filter((p) => p.chapterIndex === index)
          .map((p) => ({ warning: seamWarning(p.finding), source: 'seam' as const })),
      ])
    }

    // What each revision fixed, now that its chapter has been checked again.
    for (const [index, revision] of pending) {
      notices.push(
        ...settleChapter({
          chapterNumber: index + 1,
          before: revision.before,
          after: revision.after,
          refused: null,
          findings: revision.findings,
          recheck: latest.get(index) ?? [],
          protectedSentences: protectedSet,
          round: tries.get(index) ?? 1,
          final: false,
        }).notices,
      )
    }
    pending = new Map()
    if (round > REVIEW_ROUNDS) break

    // Every chapter with a fixable finding is revised, a chapter the last round
    // left alone included: the whole-script read may have found something new on it.
    const next: number[] = []
    for (const { index } of order) {
      if (empty.has(index) || ownerChanged.has(index)) continue
      const findings = latest.get(index) ?? []
      const fixable = findings.filter((finding) => isFixable(finding, protectedSet).fixable)
      if (fixable.length === 0) continue
      // A revision that came back unchanged would come back unchanged again for the same findings.
      const key = findingsKey(fixable)
      if (unchangedFor.get(index) === key) continue
      const chapter = current(index)
      const reviseInput = {
        chapter,
        chapterCount,
        round,
        previousChapters: before(index),
        findings: fixable,
      }
      let revision = await answered(
        `review-${label}-revise-${index}`,
        `${chapter.title}'s review revision`,
        (job) => reviseStep(ctx, reviseInput, job),
      )
      if (!revision.ok) return revision
      // A refused revision is asked once more, in a step of its own, with the reason.
      if ('refused' in revision) {
        const previousRefusal = revision.refused
        revision = await answered(
          `review-${label}-revise-${index}-retry`,
          `${chapter.title}'s review revision (retry)`,
          (job) => reviseStep(ctx, { ...reviseInput, previousRefusal }, job),
        )
        if (!revision.ok) return revision
      }
      tries.set(index, (tries.get(index) ?? 0) + 1)
      if ('chapterChanged' in revision) {
        // The owner typed while the review worked on an older copy: their text stands.
        ownerChanged.add(index)
        notices.push(
          stopped(
            `Chapter ${index + 1} changed while rechecking, so its automatic fix was not saved.`,
          ),
        )
        continue
      }
      if ('refused' in revision) {
        refused.set(index, revision.refused)
        notices.push(
          ...settleChapter({
            chapterNumber: index + 1,
            before: spoken.get(index) ?? '',
            after: null,
            refused: revision.refused,
            findings,
            recheck: null,
            protectedSentences: protectedSet,
            round,
            final: false,
          }).notices,
        )
        continue
      }
      refused.set(index, null)
      if (revision.contentMd === text.get(index)) {
        unchangedFor.set(index, key)
        continue
      }
      craftSent.set(
        index,
        fixable.filter((finding) => finding.source === 'craft'),
      )
      pending.set(index, { before: spoken.get(index) ?? '', after: revision.spoken, findings })
      text.set(index, revision.contentMd)
      next.push(index)
    }
    // Nothing changed, so another read would find the same: the latest check stands.
    if (next.length === 0) break
    fresh = next
  }

  // Each chapter keeps its latest findings, each with the reason it survived.
  const settled: { chapterId: string; warnings: GutterWarning[] }[] = order.map((chapter) => {
    if (empty.has(chapter.index)) return { chapterId: chapter.chapterId, warnings: [] }
    const made = tries.get(chapter.index) ?? 0
    return {
      chapterId: chapter.chapterId,
      warnings: settleChapter({
        chapterNumber: chapter.index + 1,
        before: spoken.get(chapter.index) ?? '',
        after: null,
        refused: refused.get(chapter.index) ?? null,
        findings: latest.get(chapter.index) ?? [],
        recheck: null,
        protectedSentences: protectedSet,
        // Every fixable survivor was sent to a revision unless it first appeared in
        // the final check, which `round: 0` words as found there.
        round: made,
        final: true,
        ownerChanged: ownerChanged.has(chapter.index),
      }).warnings,
    }
  })

  const counts = await run('review-save-warnings', async () => {
    for (const chapter of settled) {
      await setChapterWarnings(db, chapter.chapterId, chapter.warnings)
    }
    return countBySeverity(settled)
  })

  const seen = new Set<string>()
  return {
    ok: true,
    blocking: counts.blocking,
    advisory: counts.advisory,
    changedChapters: order.filter((c) => text.get(c.index) !== c.contentMd).map((c) => c.index),
    chapters: order.map((c) => ({ index: c.index, contentMd: text.get(c.index)! })),
    notices: notices.filter((notice) => {
      const key = `${notice.kind}:${notice.message}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }),
  }
}
