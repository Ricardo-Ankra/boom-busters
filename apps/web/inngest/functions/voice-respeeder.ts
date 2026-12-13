import {
  channelForProject,
  currentVoiceTakes,
  getVoiceTake,
  isMockKey,
  latestScriptParagraphSources,
  listShotSlots,
  setProjectVoiceSpeed,
} from '@boom-busters/db'
import { narrationUnits } from '@boom-busters/providers'
import { parseEventData } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { takeUnit } from '@/lib/take-unit'
import { rederiveTake } from '@/lib/voice-speed'
import { inngest } from '../client'
import { events } from '../events'

/**
 * voice-respeeder: bring a project's narration to its format's speed.
 *
 * Every take keeps the vendor's own audio, so a new speed is a time-stretch of
 * what is already stored: no vendor call and no cost. One step per chapter
 * keeps each step short and lets a retry pick up where it stopped; `finish`
 * records the speed only after every take is at it, so a run that dies half
 * way leaves the "Re-speed narration" button on screen.
 *
 * One per project: a second request cancels the first and starts over, never
 * skips (decision 233: a skipped trigger leaves a cancelled run's lock behind
 * and wedges the key). Starting over is safe because every take is re-derived
 * from its stored original, and a take already at the speed is left alone.
 */

const FUNCTION_ID = 'voice-respeeder'

export const voiceRespeeder = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Voice re-speed',
    retries: 2,
    singleton: { key: 'event.data.projectId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    triggers: [events.voiceRespeedRequested],
  },
  async ({ event, step }) => {
    const { projectId } = parseEventData('voice/respeed.requested', event.data)

    const plan = await step.run('load', async () => {
      const { format } = await channelForProject(db, projectId)
      const speed = format.voiceSpeed ?? 1

      // `currentVoiceTakes` is not scoped to the live script, so takes left by a
      // replaced script are dropped here: only a paragraph the script still has
      // is narrated, so only its take is worth re-deriving.
      const sources = await latestScriptParagraphSources(db, projectId)
      const live = new Set<string>()
      for (const chapter of sources.chapters) {
        const units = narrationUnits({
          chapters: [{ id: chapter.id, title: chapter.title, contentMd: chapter.contentMd }],
        })
        for (const unit of units) live.add(`${chapter.id}:${unit.unitIndex}`)
      }

      const byChapter = new Map<string, string[]>()
      for (const take of await currentVoiceTakes(db, projectId)) {
        if (!live.has(`${take.chapterId}:${take.paragraphIndex}`)) continue
        if (take.speed === speed) continue
        byChapter.set(take.chapterId, [...(byChapter.get(take.chapterId) ?? []), take.id])
      }

      return {
        speed,
        chapters: [...byChapter].map(([chapterId, takeIds]) => ({ chapterId, takeIds })),
      }
    })

    for (const chapter of plan.chapters) {
      await step.run(`respeed-${chapter.chapterId}`, async () => {
        const { format } = await channelForProject(db, projectId)
        for (const takeId of chapter.takeIds) {
          // Read again inside the step: a retry must not redo a take already done.
          const take = await getVoiceTake(db, takeId)
          if (!take) throw new NonRetriableError(`Voice take ${takeId} no longer exists`)
          if (take.speed === plan.speed) continue

          const sourceKey = take.sourceR2Key ?? take.r2Key
          let mock: { text: string; wordsPerMinute: number } | null = null
          if (sourceKey !== null && isMockKey(sourceKey)) {
            const unit = await takeUnit(db, take)
            if (!unit) {
              throw new NonRetriableError(
                'The section this take was read from is gone. Re-run the voice stage to narrate the script as it stands.',
              )
            }
            mock = { text: unit.text, wordsPerMinute: format.wordsPerMinute }
          }
          await rederiveTake(db, take, plan.speed, mock)
        }
        return { respeeded: chapter.takeIds.length }
      })
    }

    await step.run('finish', async () => {
      // Stamped only where the stretch moves something the producer has already
      // timed: the shots. Before a shot list exists there is nothing to re-check.
      const slots = await listShotSlots(db, projectId)
      await setProjectVoiceSpeed(db, projectId, plan.speed, { resped: slots.length > 0 })
    })

    return { projectId, speed: plan.speed, chapters: plan.chapters.length }
  },
)
