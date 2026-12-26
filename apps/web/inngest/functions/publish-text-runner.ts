import { getPublishRecord, updateTextJob } from '@boom-busters/db'
import { parseEventData } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { writeDescription } from '@/lib/description-writing'
import { titleListReason, textEditableReason } from '@/lib/publish-record-rules'
import { resolveSearchPhrase } from '@/lib/search-phrase'
import { loadTextContext } from '@/lib/text-context'
import type { TextContext } from '@/lib/text-context'
import { TEXT_STEP } from '@/lib/text-steps'
import { chooseBestTitles, scoreTitles, trimTitles, writeTitles } from '@/lib/title-steps'
import { inngest } from '../client'
import { events } from '../events'

/**
 * publish-text-runner (decision 579): `publish/text.requested`, one press of
 * "Write title, description and tags" on a film or a Short.
 *
 * The search phrase, a round of titles and their scores, a second round, the
 * best chosen when the owner has chosen none (decision 583), then the
 * description and tags. Each stage reads the record afresh, so an edit made
 * while it runs is never written over by an old copy. A stage that fails is
 * reported and the next still runs: no VidIQ credits must not mean no text. A
 * run whose record has been given to a newer one stops at its next stage.
 */

type Stage<T> = { state: 'lost' } | { state: 'failed'; error: string } | { state: 'ok'; value: T }

const failed = <T>(stage: Stage<T>): string[] => (stage.state === 'failed' ? [stage.error] : [])

export const publishTextRunner = inngest.createFunction(
  {
    id: 'publish-text-runner',
    name: 'Title, description and tags',
    retries: 1,
    concurrency: [{ key: 'event.data.targetId', limit: 1 }],
    cancelOn: [{ event: 'project/cancelled', if: 'async.data.projectId == event.data.projectId' }],
    onFailure: async ({ event }) => {
      const request = parseEventData('publish/text.requested', event.data.event.data)
      const record = await getPublishRecord(db, request.targetType, request.targetId)
      if (!record) return
      await updateTextJob(db, record.id, request.requestedAt, {
        state: 'failed',
        error: event.data.error.message.slice(0, 500),
      })
    },
    triggers: [events.publishTextRequested],
  },
  async ({ event, step }) => {
    const request = parseEventData('publish/text.requested', event.data)
    const { targetType: type, targetId, requestedAt } = request

    /** One stage: says what it is doing, loads the record, and turns a throw into words. */
    const stage = async <T>(
      id: string,
      says: string,
      work: (context: TextContext) => Promise<T>,
    ): Promise<Stage<T>> =>
      (await step.run(id, async (): Promise<Stage<T>> => {
        const record = await getPublishRecord(db, type, targetId)
        if (!record || !(await updateTextJob(db, record.id, requestedAt, { step: says }))) {
          return { state: 'lost' }
        }
        try {
          const loaded = await loadTextContext(type, targetId)
          if (!loaded.ok) return { state: 'failed', error: loaded.error }
          return { state: 'ok', value: await work(loaded.context) }
        } catch (error) {
          return { state: 'failed', error: error instanceof Error ? error.message : String(error) }
        }
      })) as Stage<T>

    const titleRound = (round: 1 | 2, replace: boolean) =>
      stage(
        `titles-${round}`,
        round === 1 ? TEXT_STEP.titles : TEXT_STEP.moreTitles,
        async (context) => {
          // The video may have gone up while the run waited: its titles are then left alone.
          if (titleListReason(type, context.record)) return { closed: true, ids: [] }
          const written = await writeTitles(context, { round, replace })
          if (!written.ok) throw new Error(written.error)
          return { closed: false, ids: written.ids }
        },
      )
    const scoreRound = (round: 1 | 2, ids: string[]) =>
      stage(`scores-${round}`, TEXT_STEP.scores, (context) => scoreTitles(context, ids))

    const problems: string[] = []
    const phrase = await stage('phrase', TEXT_STEP.phrase, async (context) => {
      await resolveSearchPhrase(context)
      return true
    })
    if (phrase.state === 'lost') return { stopped: 'phrase' }
    problems.push(...failed(phrase))

    const first = await titleRound(1, false)
    if (first.state === 'lost') return { stopped: 'titles' }
    problems.push(...failed(first))
    if (first.state === 'ok' && !first.value.closed) {
      const scored = await scoreRound(1, first.value.ids)
      if (scored.state === 'lost') return { stopped: 'scores' }
      problems.push(...failed(scored))
      // A second round learns from the first one's scores. Without them (no
      // credits, no key) it would be a second guess, so the first stands.
      if (scored.state === 'ok' && scored.value === '') {
        const second = await titleRound(2, first.value.ids.length === 0)
        if (second.state === 'lost') return { stopped: 'more titles' }
        problems.push(...failed(second))
        if (second.state === 'ok' && second.value.ids.length > 0) {
          const again = await scoreRound(2, second.value.ids)
          if (again.state === 'lost') return { stopped: 'more scores' }
          problems.push(...failed(again))
        }
      }
      const kept = await stage('keep-best', TEXT_STEP.scores, async (context) => {
        await trimTitles(context)
        return true
      })
      if (kept.state === 'lost') return { stopped: 'keeping the best' }
      problems.push(...failed(kept))
      const chosen = await stage('choose-best', TEXT_STEP.scores, chooseBestTitles)
      if (chosen.state === 'lost') return { stopped: 'choosing the best' }
      problems.push(...failed(chosen))
    }

    const description = await stage('description', TEXT_STEP.description, async (context) => {
      const closed = textEditableReason(context.record)
      if (closed) throw new Error(closed)
      const written = await writeDescription(context)
      if (!written.ok) throw new Error(written.error)
      return true
    })
    if (description.state === 'lost') return { stopped: 'description' }
    problems.push(...failed(description))

    await step.run('finish', async () => {
      const record = await getPublishRecord(db, type, targetId)
      if (!record) return
      await updateTextJob(db, record.id, requestedAt, {
        state: problems.length > 0 ? 'failed' : 'done',
        step: '',
        error: [...new Set(problems)].join(' ').slice(0, 500),
      })
    })
    return { problems: problems.length }
  },
)
