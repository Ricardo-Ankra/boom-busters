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
  splitSentences,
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
  closingCodeStep,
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
 * chapter once with all its findings, check again, at most two rounds, then a
 * final check and a closing fix round, and keep only what survives, each
 * warning with the reason it survived. The script run calls it after its last
 * chapter (Task 15); Script Studio's Recheck and fix calls it from its own
 * function (Phase 3). The caller owns the step runner and the bridge helper,
 * as with the dossier passes.
 *
 * One round: a whole-script step (the lint, the seam lint and the repeated
 * phrases from the current text, then the model's seam check), then each
 * chapter's self-check and craft check (up to three chapters at a time, in
 * fixed chunks in chapter order; the seam step and the revisions stay in
 * order, since a revision reads the earlier chapters' just-revised text), then
 * one revision per chapter with a fixable finding. Round 1 self-checks every chapter; round 2 only the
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
 * The code gate: a revision is saved, then its chapter's lint and repeats are
 * computed on the new text at once (no model, inside `reviseStep`). When a
 * fixable one is left, the chapter is revised again with just those
 * (`review-<r>-revise-<i>-code-<n>`, n = 1 or 2, at most two), each a normal
 * revision with every guard; a refusal or an unchanged answer stops the gate.
 * A revision is also refused for cutting a chapter below the lint's length
 * floor for its target.
 *
 * The closing round (decision 515): after the final check, when
 * it left something fixable, each such chapter gets one last revision
 * (`review-closing-revise-<i>`, with its code gate) and no fresh model read
 * follows. The model notes that were sent (self-check, seam, craft) are
 * verified against what was sent and nothing new (`review-closing-verify-<i>`);
 * the code findings are recomputed for the whole script (`review-closing-code`,
 * no model), so a closing revision that made a repeat in a later chapter is still
 * reported. A chapter's last warnings are its verified notes, the recomputed
 * code findings and what could never be sent. Each survivor says how many
 * revisions it was sent in.
 *
 * Step ids: `review-<r>-seam` (and `-seam-retry`), `review-<r>-self-check-<i>`,
 * `review-<r>-craft-<i>` (round 1 only) and `review-<r>-craft-verify-<i>` (each with
 * `-retry`), `review-<r>-revise-<i>` (and `-retry`, the
 * one more revision a refused one earns, asked with the reason, and
 * `-code-<n>`), where `<r>` is `r1`, `r2` or `final`, then
 * `review-closing-revise-<i>` (`-retry`, `-code-<n>`),
 * `review-closing-verify-<i>` (`-retry`), `review-closing-code`, and
 * `review-save-warnings`.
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
/** The most code-gate revisions one accepted revision earns. */
const CODE_GATE_TRIES = 2

/**
 * How many chapters' checks run at once. The LLM bridge answers three calls at
 * a time by default (`LLM_BRIDGE_CONCURRENCY` in apps/llm-bridge/src/env.ts),
 * so more would only queue. Revisions and the seam step never run this way.
 */
export const REVIEW_CHECKS_AT_ONCE = 3

/** One chapter's check result, applied to the review's state in chapter order. */
type ChapterCheck = { index: number; own: ReviewFinding[]; notices: NewNotice[] }
type ClosingVerify = { index: number; remaining: ReviewFinding[]; notices: NewNotice[] }

/**
 * Runs `work` for each index in fixed chunks of `REVIEW_CHECKS_AT_ONCE`, the
 * next chunk once the whole chunk has settled. Chunks in index order (not a
 * completion-order pool) make the order steps are first reached the same on
 * every Inngest replay. Results come back in index order; no branch is left
 * dangling when one fails, and the first rejection in index order is rethrown.
 * A chunk with a gate in it is the last one run.
 */
async function inChunks<T>(
  indexes: readonly number[],
  work: (index: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = []
  for (let at = 0; at < indexes.length; at += REVIEW_CHECKS_AT_ONCE) {
    const settled = await Promise.allSettled(
      indexes.slice(at, at + REVIEW_CHECKS_AT_ONCE).map((index) => work(index)),
    )
    let stopped = false
    for (const one of settled) {
      if (one.status === 'rejected') throw one.reason
      results.push(one.value)
      if (typeof one.value === 'object' && one.value !== null && 'gate' in one.value) stopped = true
    }
    // A gate ends the loop as it did in order: no later chunk starts.
    if (stopped) break
  }
  return results
}

const craftFinding = (finding: ScriptCraftFinding): ReviewFinding => ({
  warning: craftWarning(finding),
  source: 'craft',
})

const stopped = (message: string): NewNotice => ({ kind: 'stopped', message })

/** A finding by source, kind and sentence hash: what makes it the same note across revisions. */
const sentKey = ({ source, warning }: ReviewFinding): string =>
  `${source}:${warning.kind}:${sentenceHash(warning.sentence)}`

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
  /** Per chapter, how many revisions each finding (by `sentKey`) was sent in. */
  const sentCount = new Map<number, Map<string, number>>()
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
      .map((c) => ({ index: c.index, title: c.title, contentMd: text.get(c.index)! }))

  /** The revisions a finding was sent in: its own history (a verified note keeps its note's) or its sentence's count. */
  const triedOf = (index: number, finding: ReviewFinding): number =>
    Math.max(finding.tried ?? 0, sentCount.get(index)?.get(sentKey(finding)) ?? 0)
  /** One revision of the chapter was sent these findings; a reworded note keeps its history. */
  const markSent = (index: number, findings: readonly ReviewFinding[]) => {
    const counts = sentCount.get(index) ?? new Map<string, number>()
    const best = new Map<string, number>()
    for (const finding of findings) {
      const key = sentKey(finding)
      best.set(key, Math.max(best.get(key) ?? 0, finding.tried ?? 0))
    }
    for (const [key, history] of best) counts.set(key, Math.max(counts.get(key) ?? 0, history) + 1)
    sentCount.set(index, counts)
  }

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
   * After a revision the check only verifies the notes that revision was
   * sent (decision 511): it raises nothing new on revised text, so each
   * round's findings can only shrink.
   */
  const verifyPass = async (
    id: string,
    index: number,
    sent: readonly ReviewFinding[],
  ): Promise<CraftVerifyStep> => {
    const what = `Chapter ${index + 1}'s verify`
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

  /** What a verify says remains, each note as the note it verifies, with that note's count. */
  const remainingOf = (
    index: number,
    sent: readonly ReviewFinding[],
    remaining: readonly { note?: number; sentence: string; message: string }[],
  ): ReviewFinding[] =>
    remaining.flatMap(({ note, sentence, message }) => {
      const origin = typeof note === 'number' ? sent[note - 1] : undefined
      if (origin === undefined) {
        // A verify result stored before notes were numbered: the craft notes it was.
        const old: ReviewFinding = {
          warning: { kind: 'craft', sentence, message },
          source: 'craft',
        }
        return [{ ...old, tried: triedOf(index, old) }]
      }
      return [
        {
          warning: { ...origin.warning, sentence, message },
          source: origin.source,
          tried: triedOf(index, origin),
        },
      ]
    })

  /**
   * One revision of a chapter against its fixable findings, the retry a refusal
   * earns, and the code gate: while the saved text still has a fixable code
   * finding, up to twice, the chapter is revised again with just those. Every
   * one is a normal revision with all its guards; a refusal or an unchanged
   * answer stops the gate and keeps the last accepted text.
   */
  type Revised =
    | ReviewGate
    | { outcome: 'owner' | 'refused' | 'unchanged' }
    | { outcome: 'changed'; spoken: string; codeFixed: ReviewFinding[] }
  const reviseChapter = async (
    label: string,
    index: number,
    fixable: readonly ReviewFinding[],
    round: number,
  ): Promise<Revised> => {
    const chapter = current(index)
    const reviseInput = {
      chapter,
      chapterCount,
      round,
      previousChapters: before(index),
      findings: fixable,
    }
    const id = `review-${label}-revise-${index}`
    let revision = await answered(id, `${chapter.title}'s review revision`, (job) =>
      reviseStep(ctx, reviseInput, job),
    )
    if (!revision.ok) return revision
    // A refused revision is asked once more, in a step of its own, with the reason.
    if ('refused' in revision) {
      const previousRefusal = revision.refused
      revision = await answered(
        `${id}-retry`,
        `${chapter.title}'s review revision (retry)`,
        (job) => reviseStep(ctx, { ...reviseInput, previousRefusal }, job),
      )
      if (!revision.ok) return revision
    }
    markSent(index, fixable)
    const changedOnOwner = () => {
      // The owner typed while the review worked on an older copy: their text stands.
      ownerChanged.add(index)
      notices.push(
        stopped(
          `Chapter ${index + 1} changed while rechecking, so its automatic fix was not saved.`,
        ),
      )
    }
    if ('chapterChanged' in revision) {
      changedOnOwner()
      return { outcome: 'owner' }
    }
    if ('refused' in revision) {
      refused.set(index, revision.refused)
      notices.push(
        ...settleChapter({
          chapterNumber: index + 1,
          before: spoken.get(index) ?? '',
          after: null,
          refused: revision.refused,
          findings: fixable,
          recheck: null,
          protectedSentences: protectedSet,
          final: false,
        }).notices,
      )
      return { outcome: 'refused' }
    }
    refused.set(index, null)
    if (revision.contentMd === text.get(index)) {
      unchangedFor.set(index, findingsKey(fixable))
      return { outcome: 'unchanged' }
    }
    text.set(index, revision.contentMd)
    let revisedSpoken = revision.spoken
    // A result stored before the gate existed has no `codeLeft`: none.
    let codeLeft = revision.codeLeft ?? []
    const codeFixed: ReviewFinding[] = []
    for (let n = 1; n <= CODE_GATE_TRIES && codeLeft.length > 0; n += 1) {
      const gateInput = {
        chapter: current(index),
        chapterCount,
        round,
        previousChapters: before(index),
        findings: codeLeft,
      }
      const gated = await answered(
        `${id}-code-${n}`,
        `${chapter.title}'s code-fix revision`,
        (job) => reviseStep(ctx, gateInput, job),
      )
      if (!gated.ok) return gated
      markSent(index, codeLeft)
      if ('chapterChanged' in gated) {
        // Treated as the main revision's own owner edit: never verified or revised again.
        changedOnOwner()
        return { outcome: 'owner' }
      }
      // A refusal keeps the last accepted text, with no retry; unchanged ends the gate.
      if ('refused' in gated || gated.contentMd === text.get(index)) break
      // A gate finding sits on a sentence the first revision wrote: fixed when it is gone now.
      const wasThere = new Set(splitSentences(revisedSpoken).map(sentenceHash))
      const stillThere = new Set(splitSentences(gated.spoken).map(sentenceHash))
      codeFixed.push(
        ...codeLeft.filter((finding) => {
          const hash = sentenceHash(finding.warning.sentence)
          return wasThere.has(hash) && !stillThere.has(hash)
        }),
      )
      text.set(index, gated.contentMd)
      revisedSpoken = gated.spoken
      codeLeft = gated.codeLeft ?? []
    }
    return { outcome: 'changed', spoken: revisedSpoken, codeFixed }
  }

  /** The craft findings each chapter's last accepted revision was sent. */
  const craftSent = new Map<number, ReviewFinding[]>()

  /** Revisions waiting for the recheck that tells what they fixed. */
  let pending = new Map<
    number,
    { before: string; after: string; findings: ReviewFinding[]; codeFixed: ReviewFinding[] }
  >()
  /** The chapters whose self-check and craft check are run (again) this round. */
  let fresh = order.map((c) => c.index)
  /** The final check ran, so the closing round may. */
  let finalChecked = false

  for (let round = 1; ; round += 1) {
    const label = round > REVIEW_ROUNDS ? 'final' : `r${round}`

    const whole = await wholePass(label)
    if (!whole.ok) return whole
    for (const chapter of whole.spoken) {
      spoken.set(chapter.index, chapter.contentMd)
      if (chapter.contentMd.trim() === '') empty.add(chapter.index)
    }
    fresh = fresh.filter((index) => !empty.has(index))

    // One chapter's self-check then its craft check (or verify), in order. It
    // changes nothing shared: the result is applied in chapter order below.
    const checkChapter = async (index: number): Promise<ChapterCheck | ReviewGate> => {
      const chapter = current(index)
      const found: NewNotice[] = []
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
          found.push(stopped(`Chapter ${index + 1}: the craft check stopped: ${check.stopped}.`))
        }
        craft = check.findings.map(craftFinding)
      } else {
        // A revised chapter's craft is only verified against the notes its revision was sent.
        const sent = craftSent.get(index) ?? []
        craft = []
        if (sent.length > 0) {
          const check = await verifyPass(`review-${label}-craft-verify-${index}`, index, sent)
          if (!check.ok) return check
          if (check.stopped !== undefined) {
            found.push(stopped(`Chapter ${index + 1}: the craft verify stopped: ${check.stopped}.`))
          }
          craft = remainingOf(index, sent, check.remaining)
        }
      }
      return {
        index,
        notices: found,
        own: [
          ...self.warnings.map((warning) => ({ warning, source: 'self-check' as const })),
          ...craft,
        ],
      }
    }
    const checked = await inChunks(fresh, checkChapter)
    for (const result of checked) {
      if ('gate' in result) return result
      own.set(result.index, result.own)
      notices.push(...result.notices)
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
        ...whole.coded
          .filter((c) => c.chapterIndex === index)
          .map((c) => ({ ...c.finding, coded: true })),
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
          codeFixed: revision.codeFixed,
          recheck: latest.get(index) ?? [],
          protectedSentences: protectedSet,
          final: false,
        }).notices,
      )
    }
    pending = new Map()
    if (round > REVIEW_ROUNDS) {
      finalChecked = true
      break
    }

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
      const out = await reviseChapter(label, index, fixable, round)
      if ('gate' in out) return out
      if (out.outcome !== 'changed') continue
      craftSent.set(
        index,
        fixable.filter((finding) => finding.source === 'craft'),
      )
      pending.set(index, {
        before: spoken.get(index) ?? '',
        after: out.spoken,
        findings,
        codeFixed: out.codeFixed,
      })
      next.push(index)
    }
    // Nothing changed, so another read would find the same: the latest check stands.
    if (next.length === 0) break
    fresh = next
  }

  /**
   * The closing round (decision 515): one more revision for each
   * chapter the final check left a fixable finding on, then no fresh model read.
   * The notes that were sent are verified against what was sent; the code
   * findings are recomputed for the whole script. Returns each chapter's final
   * findings, or null when the round did not run.
   */
  const closingRound = async (): Promise<Map<number, ReviewFinding[]> | ReviewGate | null> => {
    const targets: { index: number; fixable: ReviewFinding[] }[] = []
    for (const { index } of order) {
      if (empty.has(index) || ownerChanged.has(index)) continue
      const fixable = (latest.get(index) ?? []).filter(
        (finding) => isFixable(finding, protectedSet).fixable,
      )
      if (fixable.length === 0) continue
      if (unchangedFor.get(index) === findingsKey(fixable)) continue
      targets.push({ index, fixable })
    }
    if (targets.length === 0) return null

    const revised = new Map<
      number,
      { before: string; after: string; fixable: ReviewFinding[]; codeFixed: ReviewFinding[] }
    >()
    for (const { index, fixable } of targets) {
      const beforeText = spoken.get(index) ?? ''
      const out = await reviseChapter('closing', index, fixable, REVIEW_ROUNDS + 1)
      if ('gate' in out) return out
      if (out.outcome !== 'changed') continue
      revised.set(index, {
        before: beforeText,
        after: out.spoken,
        fixable,
        codeFixed: out.codeFixed,
      })
    }

    // The model notes that were sent, verified against what was sent and nothing new.
    const verified = new Map<number, ReviewFinding[]>()
    const verifyChapter = async (index: number): Promise<ClosingVerify | ReviewGate> => {
      const sent = revised.get(index)!.fixable.filter((finding) => finding.coded !== true)
      if (sent.length === 0) return { index, remaining: [], notices: [] }
      const check = await verifyPass(`review-closing-verify-${index}`, index, sent)
      if (!check.ok) return check
      return {
        index,
        remaining: remainingOf(index, sent, check.remaining),
        notices:
          check.stopped !== undefined
            ? [stopped(`Chapter ${index + 1}: the verify stopped: ${check.stopped}.`)]
            : [],
      }
    }
    for (const result of await inChunks([...revised.keys()], verifyChapter)) {
      if ('gate' in result) return result
      verified.set(result.index, result.remaining)
      notices.push(...result.notices)
    }

    // The code findings from the final text, so a closing revision's new repeat shows.
    const coded = await run('review-closing-code', () =>
      closingCodeStep(
        ctx,
        order.map((c) => current(c.index)),
      ),
    )
    const finalFindings = new Map<number, ReviewFinding[]>()
    for (const { index } of order) {
      if (empty.has(index)) continue
      const base = latest.get(index) ?? []
      const model = verified.has(index)
        ? [
            ...verified.get(index)!,
            // What could never be sent stays as the final check read it.
            ...base.filter(
              (finding) => finding.coded !== true && !isFixable(finding, protectedSet).fixable,
            ),
          ]
        : base.filter((finding) => finding.coded !== true)
      const code = coded
        .filter((c) => c.chapterIndex === index)
        .map((c) => ({ ...c.finding, coded: true }))
      finalFindings.set(index, [...model, ...code])
    }
    for (const [index, revision] of revised) {
      notices.push(
        ...settleChapter({
          chapterNumber: index + 1,
          before: revision.before,
          after: revision.after,
          refused: null,
          findings: latest.get(index) ?? [],
          codeFixed: revision.codeFixed,
          recheck: finalFindings.get(index) ?? [],
          protectedSentences: protectedSet,
          final: false,
        }).notices,
      )
    }
    return finalFindings
  }

  let finalFindings: Map<number, ReviewFinding[]> | null = null
  if (finalChecked) {
    const closed = await closingRound()
    if (closed !== null && 'gate' in closed) return closed
    finalFindings = closed
  }

  // Each chapter keeps its latest findings, each with the reason it survived.
  const settled: { chapterId: string; warnings: GutterWarning[] }[] = order.map((chapter) => {
    if (empty.has(chapter.index)) return { chapterId: chapter.chapterId, warnings: [] }
    const findings = finalFindings?.get(chapter.index) ?? latest.get(chapter.index) ?? []
    return {
      chapterId: chapter.chapterId,
      warnings: settleChapter({
        chapterNumber: chapter.index + 1,
        before: spoken.get(chapter.index) ?? '',
        after: null,
        refused: refused.get(chapter.index) ?? null,
        // Each survivor counts the revisions it was sent in.
        findings: findings.map((finding) => ({
          ...finding,
          tried: triedOf(chapter.index, finding),
        })),
        recheck: null,
        protectedSentences: protectedSet,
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
