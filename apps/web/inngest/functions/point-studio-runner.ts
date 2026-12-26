import {
  approvedTalkingPointSet,
  getShort,
  latestTimeline,
  settlePointWork,
  touchPointWork,
  updateShort,
} from '@boom-busters/db'
import {
  parseEventData,
  PointFetchesRecordSchema,
  PointPlanRecordSchema,
  PointScriptRecordSchema,
  PointVoiceRecordSchema,
  serialiseError,
  TimelineSchema,
} from '@boom-busters/schemas'
import type {
  PointFetchesRecord,
  PointPlanRecord,
  PointPlanShot,
  PointScriptRecord,
  PointVoiceRecord,
  PointWork,
  SlotCandidate,
} from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { notify } from '@/lib/notify'
import { recordRepairs, retireNotices } from '@/lib/notices'
import { inngest } from '../client'
import { events } from '../events'
import {
  fetchPendingShots,
  isFallbackStill,
  planPointShots,
  voiceOrReusePointParagraph,
  voicedParagraph,
} from '../lib/point-build'
import type { PendingOutcome } from '../lib/point-build'
import { designShortGraphics, isShot, isStaleStillLine } from '../lib/point-design'
import type { GraphicShotKey, PendingGraphicKey } from '../lib/point-design'

/**
 * point-studio-runner (playbook Shorts design 6): the point Short studio's
 * Re-voice and Re-plan buttons, `shorts/point.studio.requested`.
 *
 * `op: 'voice'` re-voices the stored (possibly edited) script one paragraph a
 * step through the build's own reuse-or-voice function, so unchanged
 * paragraphs are re-served and only changed text is bought, then stores
 * `pointVoice`. `op: 'plan'` plans the shots again over the stored voice with
 * the owner's note, fetches the new pictures (each its own step), and stores
 * `pointPlan` with the pool, keeping the voice. Neither cuts: the cut is a
 * separate act (`assemblePoint`, free and synchronous), so the owner can hear
 * the narration and look at the shots first, as the teaser rebuild runner
 * leaves it.
 *
 * Not a stage runner: the project may sit at shorts or publish while a Short
 * is reworked, so failures never touch the stage. The action wins the Short's
 * slot of work (`claimPointWork`) before it sends; this runner gives the slot
 * back, as `null` when the work landed or as words the studio shows when it
 * stopped, with a notification for a studio that was closed meanwhile. One run
 * per Short at a time and two at once (`concurrency`: `skip` is banned and a
 * cancel would throw away paid work).
 */

const FUNCTION_ID = 'point-studio-runner'

const TITLES: Record<'voice' | 'plan' | 'graphic', string> = {
  voice: 'The re-voice stopped',
  plan: 'The re-plan stopped',
  graphic: 'The graphic redesign stopped',
}

/** What identifies a stored picture: its file, or its address when it has none of ours. */
function pictureOf(shot: PointPlanShot | undefined): string | null {
  const payload = shot?.slot?.payload
  if (payload?.kind !== 'image') return null
  return payload.src.r2Key ?? payload.src.externalUrl ?? null
}

/**
 * The plan with the still at `at` turned back into the graphic it stands in for, waiting to be
 * designed from the brief it kept (decision 581). Never stored: only the finished graphic is.
 */
function withGraphicPending(plan: PointPlanRecord, at: number): PointPlanRecord {
  return {
    ...plan,
    shots: plan.shots.map((shot, index) => {
      if (index !== at || !shot.graphicBrief) return shot
      const { shortDesign: _tried, graphicBrief, ...rest } = shot
      const idea = graphicBrief.intent ?? graphicBrief.coversText
      return {
        ...rest,
        slot: null,
        pending: {
          kind: 'graphic' as const,
          idea,
          claimIds: graphicBrief.intentClaimIds ?? [],
          fallback: idea,
        },
      }
    }),
  }
}

async function giveUp(
  projectId: string,
  shortId: string,
  what: PointWork,
  reason: string,
): Promise<void> {
  await settlePointWork(db, shortId, { state: 'failed', what, reason })
  await notify({
    kind: 'run-failed',
    title:
      what === 'voice' || what === 'plan' || what === 'graphic'
        ? TITLES[what]
        : 'The Short studio stopped',
    body: reason,
    href: `/projects/${projectId}?stage=shorts`,
  })
}

export const pointStudioRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Point Short studio',
    retries: 2,
    concurrency: [{ limit: 2 }, { key: 'event.data.shortId', limit: 1 }],
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      // A crash past the retries must say so, or the studio just spins until
      // its cooldown runs out.
      const data = event.data.event.data
      const projectId = data['projectId']
      const shortId = data['shortId']
      if (typeof projectId !== 'string' || typeof shortId !== 'string') return
      const what: PointWork =
        data['op'] === 'plan' ? 'plan' : data['op'] === 'graphic' ? 'graphic' : 'voice'
      const message = String(serialiseError(event.data.error).message ?? 'Unknown error')
      await giveUp(projectId, shortId, what, `It stopped unexpectedly: ${message}`).catch(
        () => undefined,
      )
    },
    triggers: [events.shortsPointStudioRequested],
  },
  async ({ event, step, runId }) => {
    const { projectId, shortId, op, note, shotIndex } = parseEventData(
      'shorts/point.studio.requested',
      event.data,
    )

    const loaded = await step.run('load-short', async () => {
      const short = await getShort(db, shortId)
      if (!short) throw new NonRetriableError(`Short ${shortId} no longer exists`)
      if (short.kind !== 'point' || !short.pointId) {
        throw new NonRetriableError('Only a point Short has this studio.')
      }
      const script = PointScriptRecordSchema.safeParse(short.pointScript)
      if (!script.success) throw new NonRetriableError('This Short has no stored script.')
      const voice = PointVoiceRecordSchema.safeParse(short.pointVoice)
      const plan = PointPlanRecordSchema.safeParse(short.pointPlan)
      // The point's own chapters, for the planner to prefer; none if it was removed.
      const point = (await approvedTalkingPointSet(db, projectId))?.points.find(
        (candidate) => candidate.id === short.pointId,
      )
      return {
        pointId: short.pointId,
        script: script.data,
        voice: voice.success ? voice.data : null,
        plan: plan.success ? plan.data : null,
        sourceChapters: point?.sourceChapters ?? script.data.paragraphs.map((p) => p.chapterIndex),
      }
    })
    const script: PointScriptRecord = loaded.script

    const fail = async (stepName: string, what: PointWork, reason: string) => {
      await step.run(stepName, () => giveUp(projectId, shortId, what, reason))
    }
    const gateWords = (gate: Record<string, unknown>) =>
      `it hit the budget ceiling: ${String(gate['message'] ?? 'over budget')}`

    // -----------------------------------------------------------------------
    // Voice: one paragraph a step, so a retry re-serves what was already bought
    // -----------------------------------------------------------------------
    if (op === 'voice') {
      const voiced: PointVoiceRecord = { scriptVersion: script.scriptVersion, paragraphs: [] }
      for (const [index, paragraph] of script.paragraphs.entries()) {
        const spoken = await step.run(`tts-${index}`, () =>
          voiceOrReusePointParagraph({
            projectId,
            pointId: loaded.pointId,
            scriptVersion: script.scriptVersion,
            index,
            text: paragraph.text,
          }),
        )
        if (!spoken.ok && 'gate' in spoken) {
          await fail(
            'tts-over-budget',
            'voice',
            `Voicing paragraph ${index + 1}: ${gateWords(spoken.gate)}`,
          )
          return { projectId, shortId, outcome: 'over-budget' as const }
        }
        if (!spoken.ok) {
          await fail('tts-skipped', 'voice', `Voicing stopped mid-way: ${spoken.skipped}`)
          return { projectId, shortId, outcome: 'skipped' as const, reason: spoken.skipped }
        }
        voiced.paragraphs.push(voicedParagraph(paragraph.text, spoken))
      }

      // Stored, not cut: the cut is a separate act.
      await step.run('store-voice', async () => {
        await updateShort(db, shortId, { pointVoice: voiced })
        await settlePointWork(db, shortId, null)
        await notify({
          kind: 'heads-up',
          title: 'The Short is voiced',
          body: `${voiced.paragraphs.length} paragraphs are ready. Re-plan the shots if the words changed, then Assemble and render.`,
          href: `/projects/${projectId}?stage=shorts`,
        })
      })
      return {
        projectId,
        shortId,
        outcome: 'voiced' as const,
        paragraphs: voiced.paragraphs.length,
      }
    }

    // -----------------------------------------------------------------------
    // Plan: new shots over the stored voice, new pictures, the voice kept
    // -----------------------------------------------------------------------
    const voice = loaded.voice
    if (!voice) {
      const what = op === 'graphic' ? 'graphic' : 'plan'
      await fail(`${what}-no-voice`, what, 'The script is not voiced yet. Re-voice it first.')
      return { projectId, shortId, outcome: 'skipped' as const, reason: 'no voice' }
    }

    // -----------------------------------------------------------------------
    // Graphic: one graphic shot designed again for the Short (decision 546)
    // -----------------------------------------------------------------------
    if (op === 'graphic') {
      const plan = loaded.plan
      const target = shotIndex === undefined ? undefined : plan?.shots[shotIndex]
      const targetPayload = target?.slot?.payload
      // Graphics only: a still standing in for a graphic is drawn from the brief it kept.
      const fallback = target !== undefined && isFallbackStill(target)
      if (
        !plan ||
        !target ||
        shotIndex === undefined ||
        (targetPayload?.kind !== 'graphic-code' && !fallback)
      ) {
        await fail('graphic-no-shot', 'graphic', 'That shot no longer plays a designed graphic.')
        return { projectId, shortId, outcome: 'skipped' as const, reason: 'no graphic' }
      }
      const planned = fallback ? withGraphicPending(plan, shotIndex) : plan
      const key: GraphicShotKey | PendingGraphicKey =
        targetPayload?.kind === 'graphic-code'
          ? { startMs: target.slot!.startMs, compiled: targetPayload.compiled }
          : { pending: planned.shots[shotIndex]!.pending }
      const designed = await designShortGraphics(
        (id, fn) =>
          step.run(id, async () => {
            await touchPointWork(db, shortId, 'graphic')
            return fn()
          }) as never,
        {
          projectId,
          script,
          voice,
          plan: planned,
          runId,
          sourceChapters: loaded.sourceChapters,
          prefix: 'redesign-graphic',
          only: key,
          ...(note ? { guidance: note } : {}),
        },
      )
      if (!designed.ok) {
        await fail('graphic-over-budget', 'graphic', `The redesign: ${gateWords(designed.gate)}`)
        return { projectId, shortId, outcome: 'over-budget' as const }
      }
      // The redesigned shot plays new code by now: found by its slot's start. One drawn in
      // place of a still had no slot to be found by, so it is the shot the designer tried.
      const shot =
        'startMs' in key
          ? designed.plan.shots.find(
              (candidate) =>
                candidate.slot?.startMs === key.startMs &&
                candidate.slot.payload.kind === 'graphic-code' &&
                candidate.shortDesign !== undefined,
            )
          : designed.tried[0]
      if (shot?.shortDesign?.outcome !== 'designed') {
        // The design it has stays: a failed redesign never puts the film's back.
        const why =
          shot?.shortDesign?.outcome === 'kept' ? shot.shortDesign.issue : 'no design came back'
        await fail(
          'graphic-not-designed',
          'graphic',
          fallback
            ? `Shot ${shotIndex + 1} keeps its still: ${why}`
            : `Shot ${shotIndex + 1} kept its graphic: ${why}`,
        )
        return { projectId, shortId, outcome: 'skipped' as const, reason: why }
      }

      // Only this shot is written, and only if it still plays the code the
      // redesign started from, or shows the same still: the owner may have swapped it meanwhile.
      const stored = await step.run('store-graphic', async () => {
        const current = PointPlanRecordSchema.safeParse((await getShort(db, shortId))?.pointPlan)
        const now = current.success ? current.data.shots[shotIndex] : undefined
        if (!current.success || !now) return false
        const unchanged = fallback
          ? isFallbackStill(now) && pictureOf(now) === pictureOf(target)
          : isShot(now, key)
        if (!unchanged) return false
        const shots = current.data.shots.map((candidate, index) =>
          index === shotIndex
            ? {
                ...candidate,
                slot: shot.slot,
                shortDesign: shot.shortDesign,
                ...(shot.graphicBrief ? { graphicBrief: shot.graphicBrief } : {}),
                // The still had no words to time; the graphic drawn for them does.
                ...(fallback && shot.cueEndWord !== undefined
                  ? { cueEndWord: shot.cueEndWord }
                  : {}),
              }
            : candidate,
        )
        await updateShort(db, shortId, { pointPlan: { ...current.data, shots } })
        if (fallback) {
          await retireNotices({ projectId, subject: 'short', subjectId: shortId }, (message) =>
            isStaleStillLine(message, shots),
          )
        }
        await settlePointWork(db, shortId, null)
        await notify({
          kind: 'heads-up',
          title: 'The graphic is redesigned',
          body: `Shot ${shotIndex + 1} has a new graphic. Assemble and render to see it in the Short.`,
          href: `/projects/${projectId}?stage=shorts`,
        })
        return true
      })
      if (!stored) {
        await fail(
          'graphic-shot-changed',
          'graphic',
          `Shot ${shotIndex + 1} changed while its graphic was being redesigned, so the new design was not kept.`,
        )
        return { projectId, shortId, outcome: 'skipped' as const, reason: 'shot changed' }
      }
      return { projectId, shortId, outcome: 'redesigned' as const, shot: shotIndex }
    }

    const planned = await step.run('plan-shots', async () => {
      const row = await latestTimeline(db, projectId)
      if (!row) throw new NonRetriableError('There is no compiled master timeline to plan from.')
      return planPointShots(projectId, {
        script,
        voice,
        master: TimelineSchema.parse(row.json),
        sourceChapters: loaded.sourceChapters,
        note,
      })
    })
    if (!planned.ok && 'gate' in planned) {
      await fail('plan-over-budget', 'plan', `Planning: ${gateWords(planned.gate)}`)
      return { projectId, shortId, outcome: 'over-budget' as const }
    }
    if (!planned.ok) {
      await fail('plan-skipped', 'plan', `Planning stopped: ${planned.skipped}`)
      return { projectId, shortId, outcome: 'skipped' as const, reason: planned.skipped }
    }

    const fetched = await fetchPendingShots(
      projectId,
      planned.plan,
      (name, fn) => step.run(name, fn) as Promise<PendingOutcome>,
    )
    if (!fetched.ok && 'gate' in fetched) {
      await fail('fetch-over-budget', 'plan', `New pictures: ${gateWords(fetched.gate)}`)
      return { projectId, shortId, outcome: 'over-budget' as const }
    }
    if (!fetched.ok) {
      await fail('fetch-skipped', 'plan', `New pictures stopped: ${fetched.skipped}`)
      return { projectId, shortId, outcome: 'skipped' as const, reason: fetched.skipped }
    }

    /**
     * The pool with this plan's fetched pictures added: what the owner already
     * bought stays beside them, so paid pixels are never silently discarded.
     */
    let fallbackCandidates: SlotCandidate[] = []
    const poolWithFetched = async (state: PointFetchesRecord['state']) => {
      const current = PointFetchesRecordSchema.safeParse(
        (await getShort(db, shortId))?.pointFetches,
      )
      const seen = new Set<string>()
      const candidates = [
        ...(current.success ? current.data.candidates : []),
        ...fetched.fetches.candidates,
        ...fallbackCandidates,
      ].filter((candidate) => !seen.has(candidate.id) && seen.add(candidate.id))
      return { candidates: candidates.slice(-60), state } satisfies PointFetchesRecord
    }

    // The Short's own graphics (decision 476), as the first build makes them.
    // Each graphic's steps first refresh the re-plan's hold on the studio, so
    // a long run is never shown as idle while it still designs.
    const designed = await designShortGraphics(
      (id, fn) =>
        step.run(id, async () => {
          await touchPointWork(db, shortId, 'plan')
          return fn()
        }) as never,
      {
        projectId,
        script,
        voice,
        plan: fetched.plan,
        runId,
        sourceChapters: loaded.sourceChapters,
      },
    )
    if (!designed.ok) {
      // The pictures this re-plan bought are kept in the pool, though its
      // plan is not stored: the budget stopped it after they were paid for.
      await step.run('store-fetched-pool', async () => {
        const current = PointFetchesRecordSchema.safeParse(
          (await getShort(db, shortId))?.pointFetches,
        )
        const state = current.success ? current.data.state : null
        await updateShort(db, shortId, { pointFetches: await poolWithFetched(state) })
      })
      await fail('design-over-budget', 'plan', `Graphics: ${gateWords(designed.gate)}`)
      return { projectId, shortId, outcome: 'over-budget' as const }
    }

    // A graphic that could not be made is now the still it named: each fetched in a step of
    // its own, after the design steps. A plan with no such still runs no step here.
    const fallback = await fetchPendingShots(
      projectId,
      designed.plan,
      (name, fn) => step.run(name, fn) as Promise<PendingOutcome>,
      { prefix: 'fetch-fallback' },
    )
    fallbackCandidates = fallback.ok ? fallback.fetches.candidates : []
    if (!fallback.ok) {
      // What the re-plan bought is kept in the pool, as when the design is stopped.
      await step.run('store-fallback-pool', async () => {
        const current = PointFetchesRecordSchema.safeParse(
          (await getShort(db, shortId))?.pointFetches,
        )
        const state = current.success ? current.data.state : null
        await updateShort(db, shortId, { pointFetches: await poolWithFetched(state) })
      })
      if ('gate' in fallback) {
        await fail('fallback-over-budget', 'plan', `Graphics: ${gateWords(fallback.gate)}`)
        return { projectId, shortId, outcome: 'over-budget' as const }
      }
      await fail('fallback-skipped', 'plan', `New pictures stopped: ${fallback.skipped}`)
      return { projectId, shortId, outcome: 'skipped' as const, reason: fallback.skipped }
    }

    await step.run('store-plan', async () => {
      const fetches = await poolWithFetched(null)
      await updateShort(db, shortId, { pointPlan: fallback.plan, pointFetches: fetches })
      await recordRepairs(
        { projectId, subject: 'short', subjectId: shortId },
        [...planned.repairs, ...fetched.repairs, ...fallback.repairs],
        designed.kept.map((message) => ({ kind: 'stopped' as const, message })),
      )
      await notify({
        kind: 'heads-up',
        title: 'The shots are re-planned',
        body: `${fallback.plan.shots.length} shots are ready in the studio. Look them over, then Assemble and render.`,
        href: `/projects/${projectId}?stage=shorts`,
      })
    })

    return {
      projectId,
      shortId,
      outcome: 'planned' as const,
      shots: fallback.plan.shots.length,
      fetched: fetched.fetched + fallback.fetched,
      keptFilmGraphics: designed.kept.length,
    }
  },
)
