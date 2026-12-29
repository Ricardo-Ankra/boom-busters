import {
  bannedWordsFor,
  buildShotListRequest,
  buildShotRepairRequest,
  parseShotRepair,
  withoutBannedWords,
} from '@boom-busters/providers'
import type { LLMTaskRequest, ScriptClaim } from '@boom-busters/providers'
import {
  BridgeAnswerPending,
  craftFindings,
  findingContext,
  repairTargets,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  DirectorsBook,
  FindingContext,
  LogoIndex,
  OpeningPace,
  PlannedSlot,
} from '@boom-busters/schemas'
import { promptParagraphs, type TimedParagraph } from '@/inngest/lib/shot-list'
import type { AnswerCall } from '@/lib/answer'

/**
 * What chapter planning and stretch planning share: the completion they are
 * handed, the chapter they plan, the request both are asked under and the
 * automatic brief repair both run. Its own module so that `plan-chapter` can
 * call `plan-stretch` (the automatic timing repair) without an import cycle.
 */

/**
 * One chapter's shot list, planned through whatever completes a request
 * (decision 287). The app passes its ledgered `callLlm`; the live harness
 * passes a Google call held under its own spend cap. Both then plan under
 * exactly the same request, retry and repair rules.
 */
export type CompleteFn = (
  request: LLMTaskRequest,
  purpose: 'plan' | 'repair' | 'stretch' | Exclude<AnswerCall, 'answer'>,
) => Promise<{ text: string; truncated?: boolean }>

export interface PlanChapterInput {
  /**
   * The project's frozen channel bible. The caller reads it with
   * `channelForProject` inside the step that plans, once for the chapter.
   */
  bible: BibleInUse
  caseTitle: string
  chapter: { id: string; title: string; number: number }
  paragraphs: readonly TimedParagraph[]
  claims: readonly ScriptClaim[]
  direction: DirectorsBook | null
  photographed?: readonly string[]
  /** The name of the channel's recurring character, if the film's cast holds one. */
  protagonist?: string
  sets?: readonly { name: string; look: string; layout?: string; occupants?: string }[]
  logos?: readonly LogoIndex[]
  /**
   * The project format's shot hold, a multiplier on the minimum seconds per
   * shot type. Read with the bible inside the step; absent means 1.
   */
  shotHold?: number
  /**
   * The project format's fast opening and body shot length. Read with the bible
   * inside the step, never outside it. Absent or null means one pace throughout.
   */
  opening?: OpeningPace | null
  bodyShotSeconds?: number | null
  /** The film tells a plot (`filmIsDocumentary`), read with the bible inside the step. */
  documentary?: boolean
}

/**
 * Where a chapter starts on the film's clock, in seconds: the timed narration
 * of every chapter before it. The paragraphs carry the whole film's clock, so
 * it is the first paragraph's start; the chapter's own paragraphs are `input`,
 * so no extra read is made.
 */
export function chapterStartSeconds(
  paragraphs: readonly TimedParagraph[],
  chapterId: string,
): number {
  const first = paragraphs.find((paragraph) => paragraph.chapterId === chapterId)
  return first ? first.startMs / 1000 : 0
}

/**
 * The shot-list request for one chapter, or null when the chapter has no
 * narration to plan. Shared by planning and by the Fix button (decision 271),
 * so a repair is asked under exactly the rules and context the plan was.
 */
export function chapterShotListRequest(input: PlanChapterInput): LLMTaskRequest | null {
  const paragraphs = promptParagraphs(input.paragraphs, input.chapter.id)
  if (paragraphs.length === 0) return null
  return buildShotListRequest({
    bible: input.bible,
    caseTitle: input.caseTitle,
    chapterTitle: input.chapter.title,
    chapterNumber: input.chapter.number,
    paragraphs,
    claims: input.claims,
    ...(input.direction ? { direction: input.direction } : {}),
    ...(input.photographed && input.photographed.length > 0
      ? { photographed: input.photographed }
      : {}),
    ...(input.protagonist ? { protagonist: input.protagonist } : {}),
    ...(input.sets && input.sets.length > 0
      ? {
          sets: input.sets.map((set) => ({
            name: set.name,
            look: set.look,
            layout: set.layout,
            ...(set.occupants ? { occupants: set.occupants } : {}),
          })),
        }
      : {}),
    logos: input.logos?.map((logo) => logo.title),
    ...(input.shotHold !== undefined ? { shotHold: input.shotHold } : {}),
    ...(input.opening
      ? {
          opening: input.opening,
          chapterStartSeconds: chapterStartSeconds(input.paragraphs, input.chapter.id),
        }
      : {}),
    ...(input.bodyShotSeconds ? { bodyShotSeconds: input.bodyShotSeconds } : {}),
    ...(input.documentary ? { documentary: true } : {}),
  })
}

/** What the craft findings of a chapter's briefs are judged against. */
export function chapterFindingContext(input: PlanChapterInput): FindingContext {
  return findingContext({
    direction: input.direction,
    cast: (input.photographed ?? []).map((name) => ({ name, photographed: true })),
    sets: (input.sets ?? []).map((set) => ({
      name: set.name,
      look: set.look,
      layout: set.layout,
      ...(set.occupants ? { occupants: set.occupants } : {}),
    })),
    bannedWords: bannedWordsFor(input.bible.bible.medium),
    painted: input.bible.bible.medium === 'painting',
    castMode: input.bible.bible.castMode,
  })
}

/**
 * One automatic repair of a freshly planned chapter (decision 271).
 *
 * Only `auto` findings are sent, so a clean chapter, or one whose only
 * findings are the producer's to weigh, costs nothing. `parseShotRepair`
 * refuses any change of type here, so this can never turn a free slot into a
 * paid one unasked. Any failure, budget included, keeps the plan exactly as
 * planned: an unrepaired plan is still a valid plan, and the Fix button can
 * repair it later.
 */
export async function repairPlannedChapter(
  complete: CompleteFn,
  input: {
    request: LLMTaskRequest
    slots: PlannedSlot[]
    chapterNumber: number
    context: FindingContext
    bible: BibleInUse
  },
): Promise<PlannedSlot[]> {
  const findings = craftFindings(
    input.slots.map((slot) => ({ brief: slot.brief, chapter: `chapter ${input.chapterNumber}` })),
    input.context,
  )
  const targets = repairTargets(findings, ['auto'])
  if (targets.length === 0) return input.slots
  const originals = targets.map((target) => input.slots[target.slotIndex]!.brief)
  try {
    const answer = await complete(
      buildShotRepairRequest(
        input.request,
        targets.map((target, at) => ({
          brief: originals[at],
          problems: target.findings.map((finding) => finding.message),
        })),
        { allowStockToStill: false, bible: input.bible },
      ),
      'repair',
    )
    const replacements = parseShotRepair(answer.text, originals, { allowStockToStill: false })
    const repaired = [...input.slots]
    targets.forEach((target, at) => {
      const brief = replacements[at]
      if (brief) {
        repaired[target.slotIndex] = {
          ...repaired[target.slotIndex]!,
          brief: withoutBannedWords(brief),
        }
      }
    })
    return repaired
  } catch (error) {
    // Still being written on the bridge: the step hands it back and collects it later.
    if (error instanceof BridgeAnswerPending) throw error
    console.warn('[visuals] chapter repair skipped; the plan is kept as planned', error)
    return input.slots
  }
}
