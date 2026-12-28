import { latestTimeline, listShotSlots } from '@boom-busters/db'
import { BudgetExceededError, TimelineSlotSchema } from '@boom-busters/schemas'
import { StepError } from 'inngest'
import type {
  DesignableBrief,
  GraphicBrief,
  GraphicCode,
  GraphicCodePayload,
  PointPlanRecord,
  PointPlanShot,
  PointScript,
  PointVoiceRecord,
} from '@boom-busters/schemas'
import {
  layoutPointNarration,
  pacePointShots,
  POINT_CHAPTER_ID,
  pointGraphicWindow,
} from '@boom-busters/timeline'
import type { AnswerRetry } from '@/lib/answer'
import { db } from '@/lib/db'
import {
  designGraphic,
  designIssueText,
  loadGraphicContext,
  reviewGraphic,
  type GraphicDesignContext,
  type GraphicSlotTiming,
} from '@/lib/graphic-design'
import { codePayload } from './assembly'
import { budgetGateData } from './gates'
import { optionalAnsweredSteps, withDesignRetries, type StepBridgeJob } from './bridge-jobs'
import { designableBrief, untilAnswered, type StepRunner } from './graphic-steps'
import { codeLogoLibraryFor } from './logo-library'
import { pointParagraphAudio } from './point-build'
import { pointGraphicContext } from './point-claims'

/**
 * A point Short's own graphics (decision 476). The planner lifts the film's
 * designed graphics from its library, but a lifted design is the film's: its
 * beats wait for the film's words, which the Short words differently, and it
 * was laid out for 16:9 first. So while the Short is made, each graphic shot
 * is designed again by the same designer: from the Short's words, for the
 * Short's 9:16 frame alone, shown the film's design for its idea and look,
 * then reviewed as a film design is. A design that cannot be made keeps the
 * film's, says why on the Short's card, and never stops the Short.
 *
 * Each design is its own steps, as the film's are (decisions 470 and 472):
 * the first answer, the retry it earned with a fresh 240 s, each collected
 * from the bridge over further steps, then the review.
 */

/** What a Short design says when the bridge never answered. */
export const SHORT_GAVE_UP_ISSUE =
  'the designer took too long (no answer after about 14 minutes); Re-plan the shots to try again'

/**
 * Why a graphic shot kept the film's design when no board brief holds the
 * code it plays: the film's graphic was redesigned after the film was last
 * assembled (or its slot is gone), so the lifted code is not on the board.
 */
export const NO_FILM_BRIEF_ISSUE =
  "the film's graphic has changed on the board since the film was last assembled, so its brief could not be found; assemble the film again, then Re-plan"

/** Which graphic shot a redesign means (decision 546): its slot's start and the code it plays. */
export interface GraphicShotKey {
  startMs: number
  compiled: string
}

/**
 * Which pending graphic a redesign means: the shot waiting for this very one. It is how a still
 * standing in for a graphic is drawn again (decision 581), as it plays no code to be named by.
 * Compared by reference, which pacing keeps: a shot's first word it may move.
 */
export interface PendingGraphicKey {
  pending: PointPlanShot['pending']
}

/** Whether this shot is the graphic shot `key` names. */
export function isShot(shot: PointPlanShot, key: GraphicShotKey | PendingGraphicKey): boolean {
  if ('pending' in key) return shot.pending !== null && shot.pending === key.pending
  const payload = shot.slot?.payload
  return (
    payload?.kind === 'graphic-code' &&
    shot.slot!.startMs === key.startMs &&
    payload.compiled === key.compiled
  )
}

/**
 * A shot playing a film graphic, or waiting for a graphic made for the Short,
 * that this Short has not yet tried to design for itself.
 */
export function wantsShortDesign(shot: PointPlanShot): boolean {
  return (
    (shot.slot?.payload.kind === 'graphic-code' || shot.pending?.kind === 'graphic') &&
    shot.shortDesign === undefined
  )
}

/**
 * The film's brief for a graphic shot: the board row whose stored design is
 * the code the shot plays. The master's slots carry no row id, so the code is
 * the join; a row redesigned since the master was compiled no longer matches.
 *
 * A shot already designed for the Short plays the Short's code, which no
 * board row holds, so its film code is read off the master's graphic at the
 * same start (decision 546): a planned shot is the master's slot whole, and
 * the Short's design keeps that slot's time.
 */
async function filmBrief(
  projectId: string,
  compiled: string,
  startMs?: number,
): Promise<{ brief: DesignableBrief & { code: GraphicCode }; chapterId: string } | null> {
  const rows = await listShotSlots(db, projectId)
  const byCode = (code: string) => {
    for (const row of rows) {
      const brief = designableBrief(row)
      if (brief?.code?.compiled === code) {
        return { brief: { ...brief, code: brief.code }, chapterId: row.chapterId }
      }
    }
    return null
  }
  const found = byCode(compiled)
  if (found || startMs === undefined) return found
  const master = await latestTimeline(db, projectId)
  const slots = (master?.json as { slots?: unknown } | undefined)?.slots
  for (const raw of Array.isArray(slots) ? slots : []) {
    const slot = TimelineSlotSchema.safeParse(raw)
    if (!slot.success || slot.data.startMs !== startMs) continue
    const payload = slot.data.payload
    if (payload.kind === 'graphic-code' && payload.compiled !== compiled) {
      return byCode(payload.compiled)
    }
  }
  return null
}

/** The Short's clock: its words and length, and its plan paced as the compile paces it. */
export function shortClock(script: PointScript, voice: PointVoiceRecord, plan: PointPlanRecord) {
  const narration = layoutPointNarration(pointParagraphAudio(script, voice))
  // The choice the plan itself was made with: a plan without one was paced as the film's.
  const shots = pacePointShots(
    plan.shots,
    narration.words,
    narration.narrationEndMs,
    plan.pictures,
  ).shots
  return { narration, shots }
}

type Clock = ReturnType<typeof shortClock>

/**
 * What the designer is given for the graphic shot at `at`: the film's
 * context (its claims, logos and chapter), with the Short's narration as the
 * one paragraph and only the shot's cue words timed in it, and the window
 * `compileShortMaster` will play the code in. The brief is the film's, its
 * covered words the Short's.
 */
export async function shortDesignSlot(
  projectId: string,
  film: { brief: DesignableBrief; chapterId: string },
  clock: Clock,
  at: number,
  scriptText: string,
): Promise<{
  context: GraphicDesignContext
  slot: GraphicSlotTiming & { brief: DesignableBrief }
}> {
  const { words, narrationEndMs } = clock.narration
  const window = pointGraphicWindow(clock.shots, at, words, narrationEndMs)
  const cues = words
    .slice(window.firstWord, window.cueEndWord + 1)
    .map((word) => ({ text: word.text, startMs: word.startMs }))
  const filmContext = await loadGraphicContext(projectId, film.chapterId)
  return {
    context: {
      ...filmContext,
      paragraphs: [
        {
          chapterId: POINT_CHAPTER_ID,
          index: 0,
          text: scriptText,
          startMs: 0,
          durationMs: narrationEndMs,
          words: cues,
        },
      ],
    },
    slot: {
      chapterId: POINT_CHAPTER_ID,
      startMs: window.startMs,
      durationMs: window.plannedMs,
      brief: { ...film.brief, coversText: cues.map((word) => word.text).join(' ') },
    },
  }
}

/**
 * What the designer is given for a graphic made for the Short (New for the
 * Short): no film design to start from, so the context is the point's claims
 * and logos with the Short's narration as the one paragraph, and the brief is
 * the shot's own, its covered words the cue words the window plays.
 */
export async function newGraphicSlot(
  projectId: string,
  sourceChapters: readonly number[],
  brief: GraphicBrief,
  clock: Clock,
  at: number,
  scriptText: string,
): Promise<{
  context: GraphicDesignContext
  slot: GraphicSlotTiming & { brief: GraphicBrief }
  window: ReturnType<typeof pointGraphicWindow>
}> {
  const { words, narrationEndMs } = clock.narration
  const window = pointGraphicWindow(clock.shots, at, words, narrationEndMs)
  const cues = words
    .slice(window.firstWord, window.cueEndWord + 1)
    .map((word) => ({ text: word.text, startMs: word.startMs }))
  const base = await pointGraphicContext(projectId, sourceChapters)
  const covers = cues.map((word) => word.text).join(' ')
  return {
    context: {
      ...base,
      paragraphs: [
        {
          chapterId: POINT_CHAPTER_ID,
          index: 0,
          text: scriptText,
          startMs: 0,
          durationMs: narrationEndMs,
          words: cues,
        },
      ],
    },
    slot: {
      chapterId: POINT_CHAPTER_ID,
      startMs: window.startMs,
      durationMs: window.plannedMs,
      brief: { ...brief, coversText: covers || brief.coversText },
    },
    window,
  }
}

/** The brief a pending graphic is designed from: its idea and the claims it rests on. */
function pendingGraphicBrief(pending: { idea: string; claimIds: string[] }): GraphicBrief {
  return {
    type: 'graphic',
    coversText: pending.idea,
    description: pending.idea,
    intent: pending.idea,
    intentClaimIds: pending.claimIds,
    motion: { kind: 'static' },
    transition: 'cut',
  }
}

/** The shot's payload playing the Short's design: the film's logos and chart data, the new code. */
export function shortPayload(film: GraphicCodePayload, code: GraphicCode): GraphicCodePayload {
  return {
    ...film,
    version: code.version,
    compiled: code.compiled,
    title: code.title,
    words: code.words,
    durationMs: code.durationMs,
    claimIds: [...new Set([...code.facts.map((fact) => fact.claimId), ...film.claimIds])],
  }
}

type DesignOutcome =
  | { ok: true; pending: true }
  | { ok: true; code: GraphicCode }
  | { ok: true; issue: string; retry?: AnswerRetry }
  | { ok: false; gate: Record<string, unknown> }

export type ShortGraphicsResult =
  | {
      ok: true
      plan: PointPlanRecord
      /** True when any shot was tried, so the caller stores the plan. */
      changed: boolean
      /** One line per graphic that kept the film's design, for the Short's card. */
      kept: string[]
      /** The shots this call tried, as they came out, in order. */
      tried: PointPlanShot[]
    }
  | { ok: false; gate: Record<string, unknown> }

/**
 * Design every graphic shot of a plan for the Short (decision 476), each in
 * steps of its own named `<prefix>-<n>`. The plan comes back paced, as the
 * compile paces it, with each tried graphic marked `shortDesign`; a shot
 * already marked, as on a resumed build, is left as it is. Running out of
 * budget stops it; nothing else does.
 */
export async function designShortGraphics(
  run: StepRunner,
  input: {
    projectId: string
    script: PointScript
    voice: PointVoiceRecord
    plan: PointPlanRecord
    /** The Inngest run, which names each attempt's bridge job (decision 472). */
    runId?: string
    prefix?: string
    /**
     * Store the plan after each graphic, in a step of its own (`<id>-save`),
     * so a later run of the first build reuses what was designed rather than
     * buying it again. The studio's Re-plan stores once, at the end.
     */
    save?: (plan: PointPlanRecord) => Promise<void>
    /**
     * Design only the graphic shot playing this code at this start, whether
     * or not it was tried before (decision 546): the studio's Redesign of one
     * graphic. Named by its slot, not its index, since pacing may merge
     * shots.
     */
    only?: GraphicShotKey | PendingGraphicKey
    /** The owner's note for the designer, used once and not kept. */
    guidance?: string
    /** The point's own chapters, which a graphic made for the Short draws its claims from. */
    sourceChapters: readonly number[]
  },
): Promise<ShortGraphicsResult> {
  const prefix = input.prefix ?? 'short-graphic'
  const clock = shortClock(input.script, input.voice, input.plan)
  const scriptText = input.script.paragraphs.map((paragraph) => paragraph.text).join('\n\n')
  const shots: PointPlanShot[] = []
  const tried: PointPlanShot[] = []
  // Only a Graphics only Short offers to draw a failed graphic again, so only it keeps the brief.
  const keepBrief = input.plan.pictures === 'graphics'
  let n = 0

  for (const [at, shot] of clock.shots.entries()) {
    const payload = shot.slot?.payload
    const wanted = input.only === undefined ? wantsShortDesign(shot) : isShot(shot, input.only)
    // A graphic made for the Short: still pending, or designed so and drawn again.
    const pendingGraphic = shot.pending?.kind === 'graphic' ? shot.pending : null
    const ownBrief: GraphicBrief | null = pendingGraphic
      ? pendingGraphicBrief(pendingGraphic)
      : (shot.graphicBrief ?? null)
    if (!wanted || (payload?.kind !== 'graphic-code' && !pendingGraphic)) {
      shots.push(shot)
      continue
    }
    const filmPayload = payload?.kind === 'graphic-code' ? payload : null
    const id = `${prefix}-${n}`
    n += 1

    const design =
      (options: { firstOnly: true } | { resume: AnswerRetry }, scope: string) =>
      async (): Promise<DesignOutcome> => {
        let context: GraphicDesignContext
        let slot: GraphicSlotTiming & { brief: DesignableBrief }
        let filmDesign: GraphicCode | undefined
        if (ownBrief) {
          ;({ context, slot } = await newGraphicSlot(
            input.projectId,
            input.sourceChapters,
            ownBrief,
            clock,
            at,
            scriptText,
          ))
        } else {
          const film = await filmBrief(input.projectId, filmPayload!.compiled, shot.slot?.startMs)
          if (!film) return { ok: true, issue: NO_FILM_BRIEF_ISSUE }
          ;({ context, slot } = await shortDesignSlot(input.projectId, film, clock, at, scriptText))
          filmDesign = film.brief.code
        }
        try {
          const result = await designGraphic(context, slot, {
            ...options,
            ...(input.guidance ? { guidance: input.guidance } : {}),
            frame: 'short',
            ...(filmDesign ? { filmDesign } : {}),
            ...(input.runId ? { bridgeJobScope: `${input.runId}/${scope}` } : {}),
          })
          // Still being written on the bridge: nothing to keep yet (decision 472).
          if (!result.ok && result.pending) return { ok: true, pending: true }
          if (result.ok) return { ok: true, code: result.code }
          return { ok: true, issue: result.issue, ...(result.retry ? { retry: result.retry } : {}) }
        } catch (error) {
          if (error instanceof BudgetExceededError) {
            return { ok: false, gate: budgetGateData(error) }
          }
          throw error
        }
      }

    // A graphic made for the Short falls back to its still on any failure, a design step
    // that failed after its retries included; the film's graphic keeps the film's design.
    let first
    let second
    try {
      first = await untilAnswered(run, id, design({ firstOnly: true }, id))
      second = await withDesignRetries(run, first, `${id}-retry`, (resume, scope) =>
        design({ resume }, scope),
      )
    } catch (error) {
      if (!pendingGraphic || !(error instanceof StepError)) throw error
      second = {
        ok: true as const,
        issue: `the designer failed (${error.message.trim() || 'no reason given'})`,
      }
    }
    if (!second.ok) return { ok: false, gate: second.gate }

    if (!('code' in second)) {
      const issue = designIssueText('pending' in second ? SHORT_GAVE_UP_ISSUE : second.issue)
      shots.push(fellBack(shot, pendingGraphic, issue, keepBrief ? ownBrief : null))
    } else {
      // The review, in a step of its own with its whole time (decision 389).
      // A skipped review keeps the design as it was.
      const designed = second.code
      // A bridge job collected over further steps with a run (decision 514);
      // a review never answered leaves the design as it is.
      const reviewing = async (bridgeJob?: StepBridgeJob) => {
        let context: GraphicDesignContext
        let slot: GraphicSlotTiming & { brief: DesignableBrief }
        let filmDesign: GraphicCode | undefined
        if (ownBrief) {
          ;({ context, slot } = await newGraphicSlot(
            input.projectId,
            input.sourceChapters,
            ownBrief,
            clock,
            at,
            scriptText,
          ))
        } else {
          const film = await filmBrief(input.projectId, filmPayload!.compiled, shot.slot?.startMs)
          if (!film) return null
          ;({ context, slot } = await shortDesignSlot(input.projectId, film, clock, at, scriptText))
          filmDesign = film.brief.code
        }
        const result = await reviewGraphic(
          context,
          { ...slot, brief: { ...slot.brief, code: designed } },
          {
            frame: 'short',
            ...(filmDesign ? { filmDesign } : {}),
            ...(input.guidance ? { guidance: input.guidance } : {}),
            ...(bridgeJob ? { bridgeJob } : {}),
          },
        )
        return result.outcome === 'skipped' ? null : result.code
      }
      let reviewed: GraphicCode | null = null
      let reviewFailure: string | null = null
      try {
        reviewed = input.runId
          ? await optionalAnsweredSteps(run, input.runId)(`${id}-review`, reviewing)
          : await run(`${id}-review`, () => reviewing())
      } catch (error) {
        // The film's design stands unreviewed; a graphic made for the Short that
        // could not be reviewed falls back to its still.
        if (!pendingGraphic || !(error instanceof StepError)) throw error
        reviewFailure = `its review failed (${error.message.trim() || 'no reason given'})`
      }
      if (reviewFailure !== null) {
        shots.push(fellBack(shot, pendingGraphic, reviewFailure, keepBrief ? ownBrief : null))
      } else if (pendingGraphic) {
        const window = pointGraphicWindow(
          clock.shots,
          at,
          clock.narration.words,
          clock.narration.narrationEndMs,
        )
        const code = reviewed ?? designed
        // A database read, so a step of its own: a replay reuses what it read. A Map does not
        // survive a step's result, so it travels as entries.
        const logoEntries = await run(`${id}-logos`, async () => [
          ...(await codeLogoLibraryFor(input.projectId)),
        ])
        const logoLibrary = new Map(logoEntries)
        const covers = clock.narration.words
          .slice(window.firstWord, window.cueEndWord + 1)
          .map((word) => word.text)
          .join(' ')
        shots.push({
          ...shot,
          pending: null,
          slot: {
            type: 'graphic',
            startMs: window.startMs,
            durationMs: window.plannedMs,
            transition: 'cut',
            motion: { kind: 'static' },
            payload: {
              kind: 'graphic-code',
              ...codePayload(code, logoLibrary),
              claimIds: [
                ...new Set([...code.facts.map((fact) => fact.claimId), ...pendingGraphic.claimIds]),
              ],
            },
          },
          graphicBrief: { ...ownBrief!, coversText: covers || ownBrief!.coversText },
          shortDesign: { outcome: 'designed' },
        })
      } else {
        shots.push({
          ...shot,
          slot: { ...shot.slot!, payload: shortPayload(filmPayload!, reviewed ?? designed) },
          ...(ownBrief ? { graphicBrief: ownBrief } : {}),
          shortDesign: { outcome: 'designed' },
        })
      }
    }

    tried.push(shots.at(-1)!)

    // What is designed so far, stored before the next graphic is asked for.
    const save = input.save
    if (save) {
      const sofar: PointPlanRecord = {
        ...input.plan,
        shots: [...shots, ...clock.shots.slice(at + 1)],
      }
      await run(`${id}-save`, () => save(sofar))
    }
  }

  // Every graphic that plays the film's, including those an earlier run tried.
  return {
    ok: true,
    plan: { ...input.plan, shots },
    changed: n > 0,
    kept: keptNotices(shots),
    tried,
  }
}

/** A card line saying a still stands in for a graphic, which stops being true once one is drawn. */
const STILL_LINE = /^Shot \d+ is a still: its graphic could not be made/

/** Whether a line on the Short's card is one these shots no longer bear out. */
export function isStaleStillLine(message: string, shots: readonly PointPlanShot[]): boolean {
  return STILL_LINE.test(message) && !keptNotices(shots).includes(message)
}

/** What identifies a still across pacing: its stored file. A graphic has no such key. */
function pictureKey(shot: PointPlanShot): string | null {
  const payload = shot.slot?.payload
  return payload?.kind === 'image' && payload.src.r2Key ? payload.src.r2Key : null
}

/**
 * One line per graphic that kept the film's design or fell back to a still, for the Short's
 * card. Given the plan as finally paced, a shot that pacing then dropped says it was dropped
 * and the others are numbered by their place in the cut the render makes.
 */
export function keptNotices(
  designed: readonly PointPlanShot[],
  finalShots?: readonly PointPlanShot[],
): string[] {
  const finalKeys = finalShots?.map(pictureKey)
  return designed.flatMap((shot, designedIndex) => {
    if (shot.shortDesign?.outcome !== 'kept') return []
    const issue = shot.shortDesign.issue
    let index = designedIndex
    if (finalKeys) {
      const key = pictureKey(shot)
      if (key !== null) {
        const found = finalKeys.indexOf(key)
        if (found < 0) {
          return [
            `A shot whose graphic could not be made was dropped when the Short was paced: ${issue}`,
          ]
        }
        index = found
      }
    }
    if (shot.slot?.payload.kind !== 'graphic-code') {
      return [`Shot ${index + 1} is a still: its graphic could not be made: ${issue}`]
    }
    return shot.graphicBrief
      ? [`Shot ${index + 1} keeps its graphic: a new one could not be made: ${issue}`]
      : [`Shot ${index + 1} plays the film's graphic: the Short's own could not be made: ${issue}`]
  })
}

/**
 * A shot whose design could not be made. A graphic made for the Short becomes
 * the still it named to fall back on; the film's graphic keeps the film's
 * design, and a redesign keeps the one it has, saying why. `brief`, when given,
 * stays on the still, so the graphic can be drawn again from it. A still that opens
 * the Short gets the hook's zoom, which its graphic was planned without (decision 588).
 */
function fellBack(
  shot: PointPlanShot,
  pendingGraphic: { fallback: string } | null,
  issue: string,
  brief: GraphicBrief | null,
): PointPlanShot {
  return pendingGraphic
    ? {
        ...shot,
        pending: { kind: 'still', prompt: pendingGraphic.fallback },
        ...(shot.startWord === 0 ? { motion: 'punch' as const } : {}),
        ...(brief ? { graphicBrief: brief } : {}),
        shortDesign: { outcome: 'kept', issue },
      }
    : { ...shot, shortDesign: { outcome: 'kept', issue } }
}
