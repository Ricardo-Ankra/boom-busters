// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { DESIGNER_SIDE_JOBS_CONCURRENCY } from '../lib/graphic-steps'
import { functions } from './index'

/**
 * The singleton map (decision 233): which functions refuse to run twice at
 * once, and on what key. A duplicate trigger cancels the run it duplicates
 * rather than stacking beside it; stacked duplicates are how a double-fired
 * approve once started two script runs and re-opened a gate the human had
 * just closed.
 *
 * Every mode is `cancel` rather than `skip` (amended 2026-09-16). `skip`
 * silently drops the new trigger, and a lock left behind by a cancelled run
 * is never released, so the project can never run that function again: the
 * production visuals stage took five `gate/voice.approved` events with the
 * function matched, no run created, and nothing running to explain it.
 * `cancel` keeps the same guarantee — never two live runs for one key — and
 * makes a trigger always produce a run.
 *
 * This test is the drift guard. A new runner added without a deliberate
 * decision here fails the suite, because "no singleton" must be a choice, not
 * an omission.
 */
const SINGLETONS: Record<string, { key: string; mode: 'cancel' } | null> = {
  // Per project: one live run each. Their trigger events double as gate
  // resolutions, so duplicates are cheap to fire and expensive to run.
  'dossier-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'dossier-reviser': { key: 'event.data.projectId', mode: 'cancel' },
  'script-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'voice-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'voice-respeeder': { key: 'event.data.projectId', mode: 'cancel' },
  'visuals-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'assembly-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'draft-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'render-runner': { key: 'event.data.projectId', mode: 'cancel' },
  'shorts-runner': { key: 'event.data.projectId', mode: 'cancel' },
  // Script Studio's Recheck and fix (spec 3.4): one review per project at a time.
  'script-review': { key: 'event.data.projectId', mode: 'cancel' },

  // Finer keys: parallel work on different rows stays legal, only the same
  // row is protected from itself.
  'voice-retaker': { key: 'event.data.takeId', mode: 'cancel' },
  'slot-refetcher': { key: 'event.data.slotId', mode: 'cancel' },
  'slot-retyper': { key: 'event.data.slotId', mode: 'cancel' },
  'slot-rebriefer': { key: 'event.data.slotId', mode: 'cancel' },
  // One read per reference; a re-mark or a second Read cancels the older run (spec 2026-11-04, 7.3).
  'motion-reference-reader': { key: 'event.data.referenceId', mode: 'cancel' },
  // A derivation runs one per channel at a time (spec 9.1); the launch action refuses while one runs.
  'motion-exemplar-deriver': { key: 'event.data.channelId', mode: 'cancel' },
  'motion-exemplar-refiner': { key: 'event.data.parentId', mode: 'cancel' },
  'motion-derivation-cancelled': null,
  'slot-redirector': { key: 'event.data.slotId', mode: 'cancel' },
  'visuals-replanner': { key: 'event.data.projectId', mode: 'cancel' },
  'short-render-runner': { key: 'event.data.shortId', mode: 'cancel' },
  'teaser-rebuild-runner': { key: 'event.data.shortId', mode: 'cancel' },
  'publish-runner': { key: 'event.data.targetId', mode: 'cancel' },

  // Deliberately none:
  // - analytics-runner runs on a cron with no event data to key on; its
  //   `concurrency: [{ limit: 1 }]` queues the manual refresh instead.
  // - cancel-reconciler is idempotent, and losing a sweep to a duplicate
  //   could miss runs that started between the two cancels.
  // - cancellation-mirror is idempotent for the same reason, and every
  //   cancellation deserves its own pass. failure-mirror likewise for every
  //   failed run.
  // - teaser-shot-fetcher works per beat, and two beats of the same Short
  //   fetching at once is a feature; the action refuses per-beat duplicates
  //   against the stored fetch state instead.
  // - bible-researcher is queued per channel (`concurrency` keyed on the channel):
  //   the start action refuses while a job runs, and a second run must wait its
  //   turn, never cancel the one that is paying for VidIQ calls.
  // - case-researcher is queued per case (`concurrency` keyed on the case) for
  //   the same reason: the action refuses while a job runs, and a second run
  //   waits its turn, never cancelling the one paying for VidIQ calls.
  // - keyword-measurer is queued per channel (`concurrency` keyed on the channel):
  //   a second press waits its turn and skips keywords the first already read,
  //   and a cancel would drop paid readings.
  // - search-space-analyser is queued per channel the same way: a second press
  //   skips keywords the first already analysed, and a cancel would drop paid work.
  // - bible-drafter is queued per channel the same way: a redraft waits for the
  //   run before it, never cancels a run that is mid-answer.
  // - stretch-replanner queues one chapter's stretches behind each other
  //   (`concurrency` keyed on the chapter, the stretch re-plan design 3.3):
  //   a second stretch is another selection, never a duplicate to cancel.
  // - talking-points-runner queues a project's requests behind each other
  //   (`concurrency` keyed on the project): a duplicate must never cancel a
  //   paid proposal, and `skip` is banned below.
  // - point-short-runner builds one Short per approved talking point, two at a
  //   time and one per point (`concurrency` keyed on the point): a duplicate
  //   must never cancel paid work, and one that queues behind a finished
  //   build finds its row and does nothing.
  // - point-script-runner writes one point's script, keyed and limited the same
  //   way for the same reasons.
  // - point-studio-runner redoes one Short's voice or plan, two at a time and
  //   one per Short (`concurrency` keyed on the Short): the action wins an
  //   atomic claim on the Short's slot of work before it sends, and a cancel
  //   would throw away paid work.
  // - thumbnail-set-runner queues one master's requests behind each other
  //   (`concurrency` keyed on the target): a duplicate must never cancel a run
  //   that is paying for pictures.
  // - script-review-cancelled clears the busy mark of every cancelled review;
  //   each cancellation deserves its own pass, as cancellation-mirror's does.
  'thumbnail-set-runner': null,
  // - publish-text-runner queues one video's requests behind each other
  //   (`concurrency` keyed on the target): the action takes the record before it
  //   sends, and a cancel would drop titles already paid for.
  'publish-text-runner': null,
  'script-review-cancelled': null,
  // - link-comment-runner (decision 538) runs on a cron and an event keyed by a
  //   record; its `concurrency: [{ limit: 1 }]` queues a manual request behind a
  //   sweep, and a post is idempotent: a posted record is no longer due.
  'link-comment-runner': null,
  // - still-batch-checker is a cron with no event data; `concurrency: [{ limit: 1 }]`
  //   stops overlapping ticks, and every step is idempotent per row.
  'still-batch-checker': null,
  'analytics-runner': null,
  'bible-drafter': null,
  'bible-researcher': null,
  'case-researcher': null,
  'keyword-measurer': null,
  'search-space-analyser': null,
  'cancel-reconciler': null,
  'cancellation-mirror': null,
  'failure-mirror': null,
  'teaser-shot-fetcher': null,
  'stretch-replanner': null,
  'talking-points-runner': null,
  'point-short-runner': null,
  'point-script-runner': null,
  'point-studio-runner': null,
}

describe('function singletons (decision 233)', () => {
  it('covers every registered function, and only registered functions', () => {
    const registered = functions.map((fn) => fn.id()).sort()
    expect(registered).toEqual(Object.keys(SINGLETONS).sort())
  })

  it.each(functions.map((fn) => [fn.id(), fn] as const))(
    '%s carries its decided singleton config',
    (id, fn) => {
      const opts = (fn as unknown as { opts: { singleton?: unknown } }).opts
      expect(opts.singleton ?? null).toEqual(SINGLETONS[id])
    },
  )

  /**
   * The regression that cost a production evening: `skip` drops the new
   * trigger, so a singleton left locked by a cancelled run wedges the key for
   * good. No singleton may go back to `skip`.
   */
  it('never skips a trigger: a stale lock must not be able to swallow a restart', () => {
    const modes = functions
      .map((fn) => (fn as unknown as { opts: { singleton?: { mode?: string } } }).opts.singleton)
      .filter((singleton): singleton is { mode?: string } => singleton != null)
      .map((singleton) => singleton.mode)
    expect(modes.length).toBeGreaterThan(0)
    expect([...new Set(modes)]).toEqual(['cancel'])
  })
})

describe("the designer's side jobs share one limit (decision 471)", () => {
  const concurrencyOf = (fn: (typeof functions)[number]) =>
    (fn as unknown as { opts: { concurrency?: unknown } }).opts.concurrency

  it('holds a burst of Redesigns and retypes in Inngest, not at the bridge', () => {
    const sharing = functions
      .filter((fn) => {
        const concurrency = concurrencyOf(fn)
        return (
          Array.isArray(concurrency) &&
          concurrency.some(
            (option: { key?: string }) => option.key === DESIGNER_SIDE_JOBS_CONCURRENCY.key,
          )
        )
      })
      .map((fn) => fn.id())
      .sort()
    expect(sharing).toEqual(['slot-rebriefer', 'slot-retyper'])
    // Inngest asks every function on a shared key to pass the same scope and limit.
    for (const fn of functions.filter((f) => sharing.includes(f.id()))) {
      expect(concurrencyOf(fn)).toContainEqual(DESIGNER_SIDE_JOBS_CONCURRENCY)
    }
    expect(DESIGNER_SIDE_JOBS_CONCURRENCY).toEqual({
      scope: 'env',
      key: '"graphics-designer-side-jobs"',
      limit: 5,
    })
  })
})
