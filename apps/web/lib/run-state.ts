import type { ProjectStage, ShortsPhase, StageStatus } from '@boom-busters/db'

/**
 * Is anything expected to change on this screen without the user doing
 * something?
 *
 * Two sources, because neither alone is right. `liveRun` comes from the run
 * mirror and is the truth once Inngest has picked the work up — but there is a
 * window after Start where the event has been sent and no run row exists yet,
 * and a screen that waited for `liveRun` would sit frozen on "Queued" through
 * it. `stageStatus` covers that window.
 */
export function isMoving(project: { stageStatus: StageStatus }, liveRun: boolean): boolean {
  // `queued` and nothing else, because that is the one window the mirror
  // genuinely cannot see: the event has been sent and Inngest has not picked it
  // up. Once a runner is executing it has a mirror row — `ensureRun` happens on
  // run start, before any step — so `stageStatus === 'running'` with no live run
  // does not mean "starting", it means a runner set that column and then
  // stopped existing. Polling on it forever told the user something was
  // happening when nothing was.
  return liveRun || project.stageStatus === 'queued'
}

/**
 * Whether the gate action bar should be offered.
 *
 * A gate needs both halves: the project parked at a review, and a run actually
 * waiting on it. Offering Approve without the second is offering to send an
 * event nothing is listening for.
 */
export function isGateOpen(project: { stageStatus: StageStatus }, liveRun: boolean): boolean {
  return project.stageStatus === 'awaiting_review' && liveRun
}

/**
 * Why changes to the dossier cannot be asked for now, or null when they can
 * (design decision 7).
 *
 * The note box used to exist only at the open dossier gate, so after approval
 * the one way back was a re-run that could not say what was wrong. Now it is
 * offered whenever a dossier exists and no run is working from it: at the
 * open gate, and at any later stage that is not running. A dossier stage that
 * failed or was stopped has no review to return to, and is run again instead.
 */
export function dossierChangesRefusal(
  project: { stage: ProjectStage; stageStatus: StageStatus },
  hasDossier: boolean,
): string | null {
  if (!hasDossier) return 'There is no dossier yet to change.'
  const active = project.stageStatus === 'running' || project.stageStatus === 'queued'
  if (project.stage === 'dossier') {
    if (active) {
      return 'The dossier is being researched now. Ask for changes once it is ready to review.'
    }
    return project.stageStatus === 'awaiting_review'
      ? null
      : 'The dossier stage stopped before its review. Run it again from the top of the screen.'
  }
  return active
    ? `The ${project.stage} stage is running from this dossier. Ask for changes once it stops.`
    : null
}

/** Whether the dossier's note box is offered: `dossierChangesRefusal`'s yes. */
export function dossierChangesAllowed(
  project: { stage: ProjectStage; stageStatus: StageStatus },
  hasDossier: boolean,
): boolean {
  return dossierChangesRefusal(project, hasDossier) === null
}

// ---------------------------------------------------------------------------
// What the project header should offer
// ---------------------------------------------------------------------------

/**
 * How long a project may sit at `queued` before we stop calling it "starting".
 *
 * `project/created` is sent by the server action and picked up by Inngest in
 * about a second. Three minutes is far beyond that, so a project still queued
 * at three minutes is a project whose event never arrived — the send failed,
 * the app is not synced with Inngest, or the keys are wrong. At that point the
 * honest thing is to stop showing a soothing "starting shortly" and offer the
 * button that re-sends it.
 */
export const QUEUED_STUCK_AFTER_MS = 3 * 60_000

/**
 * The stages whose runner exists and can be re-entered from a single event.
 *
 * `dossier` re-enters on `project/created`, `script` on `gate/dossier.approved`,
 * `voice` on `voice/generate.requested` (decision 558), `visuals` on `gate/voice.approved`,
 * `assembly` on `gate/visuals.approved` (M6.7), `shorts` on
 * `project/master.ready` (decision 223) — the events those runners trigger
 * on. Nothing else is listed because nothing else has a runner that a single
 * event re-enters, and a Restart button that sends an event no function is
 * subscribed to is a button that reports success and does nothing.
 */
export const RESTARTABLE_STAGES: readonly ProjectStage[] = [
  'dossier',
  'script',
  'voice',
  'visuals',
  'assembly',
  'shorts',
]

export type ProjectControl =
  /** A run is live: the only useful control is to stop it. */
  | { kind: 'stop' }
  /** Something is under way and no button belongs here. `message` says what. */
  | { kind: 'working'; message: string }
  /**
   * Nothing is running and a human has to start it. `stage` is the stage the
   * button runs, when it is not the one the project is on: an approved script
   * offers Generate voice (decision 558). `rerunLabel`, when set, is a second
   * button that runs the project's current stage again instead: an approved
   * script can still be re-drafted before any voice is bought (decision 567).
   */
  | {
      kind: 'restart'
      label: string
      message: string
      stage?: ProjectStage
      rerunLabel?: string
    }
  /**
   * Nothing is running and this stage cannot be restarted. When the block is
   * a missing upstream artefact, `prerequisite` names the stage whose re-run
   * would produce it, so the screen can offer that button instead of leaving
   * Delete as the only control (decision 243).
   */
  | { kind: 'blocked'; message: string; prerequisite?: ProjectStage }

/**
 * The single answer to "what does this project's header offer, and why".
 *
 * This exists as one pure function rather than a chain of ternaries in the page
 * because the bug it replaces was invisible in the page and would have been
 * obvious here: a fresh project — the state *every* real project starts in —
 * fell through to the same branch as a finished one and was offered the M2 demo
 * pipeline, a no-op that resets the stage and starts a competing run. The
 * project screen's E2E only ever drove the seeded fixture, which is parked at a
 * gate with a live run, so no test ever loaded a project in the state a human
 * actually meets first.
 *
 * The rule underneath: **the console never offers a start button for work that
 * starts itself.** Research begins when the project is created. Anything the
 * human can press before that is a way to interfere with it.
 */
export interface ControlInputs {
  /**
   * Whether a dossier exists.
   *
   * Required rather than defaulted, because defaulting it to `true` is exactly
   * the assumption that shipped the bug: the script stage's first step loads
   * the dossier and gives up without one, so a `script`/`failed` project with
   * no dossier was offered a re-run button that could only ever fail. It did,
   * in production, on `load-dossier`.
   */
  hasDossier: boolean
  /**
   * Whether a script exists. Required for the same reason as `hasDossier`: the
   * voice runner's first step loads the script and gives up without one, so a
   * `voice`/`failed` project with no script would be offered a button that can
   * only fail.
   */
  hasScript: boolean
  /**
   * Whether a finished master render exists. Shorts are cut from the rendered
   * master, so a `shorts` stage with no `done` master cannot be re-entered —
   * the restart action refuses it server-side with the same reason.
   */
  hasMaster: boolean
  /**
   * Whether any Shorts rows exist. Distinguishes the shorts stage's designed
   * `awaiting_review` (cards below, human curating) from a stranding — zero
   * rows and "awaiting review" is a screen with nothing on it and, without
   * this flag, no button that changes it (production, 2026-09-07).
   */
  hasShorts: boolean
  /**
   * Whether any excerpt the master can still serve exists (decision 300).
   * Rows cut from an earlier script against a rebuilt master are a screen
   * of cards that can never render; the stage is run again to cut fresh
   * ones. Absent means every row counts as live (callers before 300).
   */
  hasLiveShorts?: boolean
  /**
   * The Shorts stage's checkpoint. At `points` the owner is reviewing talking
   * points, and at `scripts` the scripts written from them. Nothing is built at
   * either, so neither "Continue to Publish" nor the empty-review rescue
   * applies.
   */
  shortsPhase?: ShortsPhase | null
  now?: Date
}

export function projectControl(
  project: { stage: ProjectStage; stageStatus: StageStatus; updatedAt: Date },
  liveRun: boolean,
  inputs: ControlInputs,
): ProjectControl {
  if (liveRun) return { kind: 'stop' }

  const now = inputs.now ?? new Date()
  // A stage is only restartable if its runner exists *and* the thing it runs
  // from exists. The script is written from the dossier's claims.
  const restartable =
    RESTARTABLE_STAGES.includes(project.stage) &&
    (project.stage !== 'script' || inputs.hasDossier) &&
    // Narration is read from the script, the board is planned against it,
    // and assembly compiles takes cut to its paragraphs.
    ((project.stage !== 'voice' && project.stage !== 'visuals' && project.stage !== 'assembly') ||
      inputs.hasScript) &&
    // Shorts are cut from the rendered master.
    (project.stage !== 'shorts' || inputs.hasMaster)
  const stalled = now.getTime() - project.updatedAt.getTime() > QUEUED_STUCK_AFTER_MS

  const cannotRestart = (why: string): ProjectControl => {
    const missing: { message: string; prerequisite: ProjectStage } | null =
      project.stage === 'script' && !inputs.hasDossier
        ? {
            message: `There is no dossier to write this script from — run the dossier stage first.`,
            prerequisite: 'dossier',
          }
        : project.stage === 'voice' && !inputs.hasScript
          ? {
              message: 'There is no script to narrate — run the script stage first.',
              prerequisite: 'script',
            }
          : project.stage === 'visuals' && !inputs.hasScript
            ? {
                message: 'There is no script to plan visuals for — run the script stage first.',
                prerequisite: 'script',
              }
            : project.stage === 'assembly' && !inputs.hasScript
              ? {
                  message: 'There is no script to assemble — run the script stage first.',
                  prerequisite: 'script',
                }
              : project.stage === 'shorts' && !inputs.hasMaster
                ? {
                    message:
                      'There is no finished master render to cut Shorts from — run the ' +
                      'assembly stage first.',
                    prerequisite: 'assembly',
                  }
                : null
    if (!missing) {
      return {
        kind: 'blocked',
        message: `${why} Restarting the ${project.stage} stage arrives with its runner.`,
      }
    }
    return {
      kind: 'blocked',
      message: `${why} ${missing.message}`,
      prerequisite: missing.prerequisite,
    }
  }

  switch (project.stageStatus) {
    case 'queued':
      // Queued and young is the normal first second of a project's life, and
      // it is not a state to put a button in front of.
      if (!stalled) {
        return {
          kind: 'working',
          message: 'Queued. The pipeline picks this up within a few seconds — nothing to press.',
        }
      }
      return restartable
        ? {
            kind: 'restart',
            label: 'Send it to the pipeline again',
            message:
              'Queued for several minutes with no run behind it, so the pipeline never received ' +
              'it. Check that the app is synced with Inngest, then send it again.',
          }
        : cannotRestart('Queued for several minutes with no run behind it.')

    case 'running':
      // Reaching this line already means no live run — a live one returned
      // `stop` above — and a genuinely running runner always has a mirror row,
      // because `ensureRun` fires before any step. So `running` with nothing
      // behind it is a runner that set the column and stopped existing. The one
      // honest window is the handoff: closing a gate stamps the *next* stage
      // `running` a beat before that stage's runner has mirrored itself. Past
      // the same threshold `queued` uses, the handoff plainly never happened —
      // production's case was a voice gate approved on a deployment whose
      // visuals runner did not exist yet, leaving the project "running" a stage
      // nothing had picked up, with the screen promising it would update
      // itself.
      if (!stalled) {
        return {
          kind: 'working',
          message: `Running the ${project.stage} stage. This screen updates itself.`,
        }
      }
      return restartable
        ? {
            kind: 'restart',
            label: `Run the ${project.stage} stage again`,
            message:
              'Marked running, but no run is behind it — the stage was handed over and nothing ' +
              'picked it up. Running the stage again is the way out.',
          }
        : cannotRestart('Marked running, but no run is behind it.')

    case 'approved':
      // The done stage is the end of the pipeline, not a handover — saying
      // "the next stage starts on its own" there would promise motion that
      // is never coming (decision 226).
      if (project.stage === 'done') {
        return {
          kind: 'working',
          message: 'Done. Every screen stays reachable from the rail.',
        }
      }
      // An approved script waits for the owner (decision 558): narration is the
      // first stage that spends per paragraph, and a re-drafted script used to
      // buy a fresh voiceover every time it was approved.
      // Re-drafting stays open until then (decision 567): the message used to
      // say "re-draft it first" with no button that did it.
      if (project.stage === 'script' && inputs.hasScript) {
        return restartable
          ? {
              kind: 'restart',
              label: 'Generate voice',
              stage: 'voice',
              rerunLabel: 'Run the script stage again',
              message:
                'Script approved. The voiceover is not made until you press Generate voice, so ' +
                'read it through first. To re-draft it, press Run the script stage again.',
            }
          : {
              kind: 'restart',
              label: 'Generate voice',
              stage: 'voice',
              message:
                'Script approved. The voiceover is not made until you press Generate voice, so ' +
                'read it through first.',
            }
      }
      return { kind: 'working', message: 'Approved. The next stage starts on its own.' }

    case 'awaiting_review':
      // Shorts and publish are curation screens, not gates: their runners
      // end before the human starts, so "no run is waiting" is the DESIGNED
      // state, not a stranding. The screens below carry their own buttons.
      // But that only holds while there is something ON the screen: shorts
      // at awaiting_review with zero rows is a stranding (an old runner
      // parked a review over nothing, production 2026-09-07), and the only
      // way out is running the stage again.
      if (project.stage === 'shorts') {
        if (inputs.shortsPhase === 'points') {
          return {
            kind: 'working',
            message:
              'The talking points are ready for your review below. Nothing is built until ' +
              'you approve them.',
          }
        }
        if (inputs.shortsPhase === 'scripts') {
          return {
            kind: 'working',
            message:
              'The scripts are ready to read below. Voice and pictures are bought once you ' +
              'approve them.',
          }
        }
        if (!inputs.hasShorts) {
          return restartable
            ? {
                kind: 'restart',
                label: 'Run the shorts stage again',
                message:
                  'Marked awaiting review, but there are no Shorts to curate. Running the ' +
                  'stage again picks segments from the script and cuts them fresh.',
              }
            : cannotRestart('Marked awaiting review, but there are no Shorts to curate.')
        }
        if (inputs.hasLiveShorts === false) {
          const message =
            'Every excerpt here was cut from an earlier script, and the master no longer ' +
            'has its narration. Running the stage again cuts fresh ones from the current script.'
          return restartable
            ? { kind: 'restart', label: 'Run the shorts stage again', message }
            : cannotRestart(message)
        }
        return {
          kind: 'working',
          message:
            'The Shorts are cut and ready to curate below. Continue to Publish when you are done.',
        }
      }
      if (project.stage === 'publish') {
        return {
          kind: 'working',
          message:
            'Open a video below and follow its steps. Each upload starts when you schedule it.',
        }
      }
      // Stranded: `isGateOpen` refused the gate bar because no run is waiting,
      // so this is the only branch that can offer a way out.
      return restartable
        ? {
            kind: 'restart',
            label: `Run the ${project.stage} stage again`,
            message:
              'Marked awaiting review, but no run is waiting on it — an approval would reach ' +
              'nothing. Running the stage again is the way out.',
          }
        : cannotRestart('Marked awaiting review, but no run is waiting on it.')

    case 'failed':
      return restartable
        ? {
            kind: 'restart',
            label: `Run the ${project.stage} stage again`,
            message: 'This stage failed. Fix the cause, then run it again.',
          }
        : cannotRestart('This stage failed.')

    case 'cancelled':
      return restartable
        ? {
            kind: 'restart',
            label: `Run the ${project.stage} stage again`,
            message: 'Stopped. Work already done is kept; running it again replaces it.',
          }
        : cannotRestart('Stopped.')
  }
}
