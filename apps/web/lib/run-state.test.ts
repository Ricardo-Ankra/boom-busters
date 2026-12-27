import type { ProjectStage, StageStatus } from '@boom-busters/db'
import { describe, expect, it } from 'vitest'
import {
  QUEUED_STUCK_AFTER_MS,
  dossierChangesAllowed,
  isGateOpen,
  isMoving,
  projectControl,
} from './run-state'

describe('isMoving', () => {
  it('is true while a run is executing', () => {
    expect(isMoving({ stageStatus: 'running' }, true)).toBe(true)
  })

  it('is true in the window after Start, before Inngest creates the run', () => {
    // The gap that made a freshly started project sit frozen on "Queued".
    expect(isMoving({ stageStatus: 'queued' }, false)).toBe(true)
  })

  it('is true at a gate, because the approval lands seconds later elsewhere', () => {
    expect(isMoving({ stageStatus: 'awaiting_review' }, true)).toBe(true)
  })

  it('stops once nothing is in flight', () => {
    expect(isMoving({ stageStatus: 'approved' }, false)).toBe(false)
    expect(isMoving({ stageStatus: 'failed' }, false)).toBe(false)
    expect(isMoving({ stageStatus: 'cancelled' }, false)).toBe(false)
  })

  it('does not poll forever on a project stranded at a review', () => {
    expect(isMoving({ stageStatus: 'awaiting_review' }, false)).toBe(false)
  })

  it('does not believe a `running` column with no run behind it', () => {
    // `ensureRun` fires on run start, before any step, so a genuinely running
    // runner always has a mirror row. `running` without one means a runner set
    // that column and then stopped existing — and polling on it told the user
    // something was happening for as long as they were willing to watch.
    expect(isMoving({ stageStatus: 'running' }, false)).toBe(false)
  })
})

describe('isGateOpen', () => {
  it('needs both the parked project and a run waiting on it', () => {
    expect(isGateOpen({ stageStatus: 'awaiting_review' }, true)).toBe(true)
    expect(isGateOpen({ stageStatus: 'awaiting_review' }, false)).toBe(false)
    expect(isGateOpen({ stageStatus: 'running' }, true)).toBe(false)
  })
})

describe('the gate bar and the restart button are mutually exclusive', () => {
  it('never offers both an approval and a way to re-run the same stage', () => {
    // Both at once would be a screen asking you to approve a gate and telling
    // you nothing is waiting at it. `projectControl` covers the stranded case
    // that `isGateOpen` refuses; nothing may cover both.
    for (const liveRun of [true, false]) {
      const project = {
        stage: 'dossier',
        stageStatus: 'awaiting_review',
        updatedAt: new Date(),
      } as const
      const control = projectControl(project, liveRun, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
      })
      expect(isGateOpen(project, liveRun) && control.kind === 'restart').toBe(false)
    }
  })
})

describe('projectControl', () => {
  const NOW = new Date('2026-08-11T12:00:00Z')
  const agedBy = (ms: number) => new Date(NOW.getTime() - ms)

  const project = (
    stage: ProjectStage,
    stageStatus: StageStatus,
    ageMs = 0,
  ): { stage: ProjectStage; stageStatus: StageStatus; updatedAt: Date } => ({
    stage,
    stageStatus,
    updatedAt: agedBy(ageMs),
  })

  const ALL_STATUSES: readonly StageStatus[] = [
    'queued',
    'running',
    'awaiting_review',
    'approved',
    'failed',
    'cancelled',
  ]

  /**
   * The regression this whole function exists for.
   *
   * A project created from a case is `dossier`/`queued` with no run mirrored
   * yet, and its research is already on its way. Every start-shaped control the
   * console could show here is a way to interfere with it.
   */
  it('offers no button on a project whose research is already on its way', () => {
    const control = projectControl(project('dossier', 'queued'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: true,
      hasShorts: true,
      now: NOW,
    })

    expect(control.kind).toBe('working')
    expect(control).toMatchObject({ message: expect.stringContaining('nothing to press') })
  })

  it('never offers a start control while a run is in flight', () => {
    // Whatever the project row claims, a live run means the only honest
    // control is Stop — including at a gate, where Stop must stay reachable.
    for (const status of ALL_STATUSES) {
      expect(
        projectControl(project('dossier', status), true, {
          hasDossier: true,
          hasScript: true,
          hasMaster: true,
          hasShorts: true,
          now: NOW,
        }),
      ).toEqual({ kind: 'stop' })
    }
  })

  it('stops calling it "starting" once the event has plainly never arrived', () => {
    const stalled = projectControl(
      project('dossier', 'queued', QUEUED_STUCK_AFTER_MS + 1_000),
      false,
      { hasDossier: true, hasScript: true, hasMaster: true, hasShorts: true, now: NOW },
    )

    expect(stalled.kind).toBe('restart')
    expect(stalled).toMatchObject({ message: expect.stringContaining('Inngest') })
  })

  it('holds the soothing message right up to the threshold', () => {
    // A boundary rather than a vibe: at exactly the cutoff it is still
    // starting, so a slow-but-fine pickup does not flash a scary button.
    expect(
      projectControl(project('dossier', 'queued', QUEUED_STUCK_AFTER_MS), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      }).kind,
    ).toBe('working')
  })

  it('treats the shorts and publish reviews as curation, not stranding', () => {
    // No runner ever waits on those screens — their runners end before the
    // human starts — so "awaiting review with no run" is their designed
    // state, and a restart-shaped warning there would be a false alarm.
    for (const stage of ['shorts', 'publish'] as const) {
      const control = projectControl(project(stage, 'awaiting_review'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      })
      expect(control.kind).toBe('working')
      expect(control).toMatchObject({ message: expect.stringContaining('below') })
    }
    // The Publish screen is a list of videos with steps, not a slot per item.
    expect(
      projectControl(project('publish', 'awaiting_review'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      }),
    ).toMatchObject({
      message: 'Open a video below and follow its steps. Each upload starts when you schedule it.',
    })
  })

  it('does not offer Continue to Publish while the Shorts stage waits at the talking points', () => {
    // Nothing is built yet, so there is nothing to publish; and with no Shorts
    // rows the empty-review rescue would otherwise offer a pointless restart.
    for (const hasShorts of [false, true]) {
      const control = projectControl(project('shorts', 'awaiting_review'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts,
        shortsPhase: 'points',
        now: NOW,
      })
      expect(control.kind).toBe('working')
      expect(control).toMatchObject({ message: expect.stringContaining('talking points') })
      expect(JSON.stringify(control)).not.toContain('Publish')
    }
  })

  it('says the scripts are ready to read, and that nothing is bought yet', () => {
    // Drafts are not Shorts, so without this the empty-review rescue would offer a restart.
    for (const hasShorts of [false, true]) {
      const control = projectControl(project('shorts', 'awaiting_review'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts,
        shortsPhase: 'scripts',
        now: NOW,
      })
      expect(control).toEqual({
        kind: 'working',
        message:
          'The scripts are ready to read below. Voice and pictures are bought once you approve them.',
      })
    }
  })

  /**
   * The production dead end of 2026-09-07: the script's Shorts marking had
   * silently failed, the old runner parked `awaiting_review` over zero rows,
   * and the screen said "no Shorts yet" with no button that changed it.
   * Curation is only the designed state while there is something to curate.
   */
  it('rescues a shorts review that has nothing on it', () => {
    const control = projectControl(project('shorts', 'awaiting_review'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: true,
      hasShorts: false,
      now: NOW,
    })
    expect(control.kind).toBe('restart')
    expect(control).toMatchObject({
      label: 'Run the shorts stage again',
      message: expect.stringContaining('no Shorts to curate'),
    })
  })

  /**
   * Decision 300: Shorts cut from an earlier script against a master that has
   * since been rebuilt cannot render; the stage is run again to cut fresh ones.
   */
  it('rescues a shorts review whose every excerpt was cut from an earlier script', () => {
    const control = projectControl(project('shorts', 'awaiting_review'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: true,
      hasShorts: true,
      hasLiveShorts: false,
      now: NOW,
    })
    expect(control.kind).toBe('restart')
    expect(control).toMatchObject({
      label: 'Run the shorts stage again',
      message: expect.stringContaining('earlier script'),
    })
  })

  it('blocks the empty-shorts rescue when no finished master exists', () => {
    const control = projectControl(project('shorts', 'awaiting_review'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: false,
      hasShorts: false,
      now: NOW,
    })
    expect(control.kind).toBe('blocked')
    expect(control).toMatchObject({
      message: expect.stringContaining('no finished master render'),
    })
  })

  it('offers a way out of every dead end a human can reach', () => {
    // Stop, a failure, and the stranded state all used to leave the project
    // screen offering the demo pipeline as its only button — which reset the
    // stage and started a no-op run.
    for (const status of ['failed', 'cancelled', 'awaiting_review'] as const) {
      const control = projectControl(project('dossier', status), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      })
      expect(control.kind).toBe('restart')
      expect(control).toMatchObject({ label: expect.stringContaining('dossier') })
    }
  })

  /**
   * Taken straight from the production database, again.
   *
   * A voice gate approved on a deployment whose visuals runner did not exist
   * yet left the project at `visuals`/`running` with no run behind it — and the
   * header answered that state with "This screen updates itself", which is a
   * promise nothing was going to keep. `running` with no mirror row is a dead
   * end like any other once the handoff window has passed.
   */
  it('offers a way out of `running` once nothing has picked the stage up', () => {
    const control = projectControl(
      project('visuals', 'running', QUEUED_STUCK_AFTER_MS + 1_000),
      false,
      { hasDossier: true, hasScript: true, hasMaster: true, hasShorts: true, now: NOW },
    )

    expect(control.kind).toBe('restart')
    expect(control).toMatchObject({
      label: 'Run the visuals stage again',
      message: expect.stringContaining('nothing picked it up'),
    })
  })

  it('holds the running message through the gate handoff window', () => {
    // Closing a gate stamps the next stage `running` a beat before that
    // stage's runner mirrors itself. A restart button in that beat would be an
    // invitation to start a second run against the one about to appear.
    expect(
      projectControl(project('visuals', 'running'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      }),
    ).toMatchObject({ kind: 'working', message: expect.stringContaining('updates itself') })
  })

  it('explains a stalled `running` stage that has no runner instead of offering one', () => {
    const control = projectControl(
      project('publish', 'running', QUEUED_STUCK_AFTER_MS + 1_000),
      false,
      { hasDossier: true, hasScript: true, hasMaster: true, hasShorts: true, now: NOW },
    )

    expect(control.kind).toBe('blocked')
    expect(control).toMatchObject({ message: expect.stringContaining('arrives with its runner') })
  })

  it('restarts the script stage too, since its runner also re-enters on one event', () => {
    expect(
      projectControl(project('script', 'failed'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      }),
    ).toMatchObject({
      kind: 'restart',
    })
  })

  it('refuses to offer a restart for a stage that has no runner yet', () => {
    // A button that sends an event nothing subscribes to would report success
    // and do nothing, which is worse than saying so.
    const control = projectControl(project('publish', 'failed'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: true,
      hasShorts: true,
      now: NOW,
    })
    expect(control.kind).toBe('blocked')
    expect(control).toMatchObject({ message: expect.stringContaining('arrives with its runner') })
  })

  it('restarts a failed shorts stage from the rendered master (decision 223)', () => {
    expect(
      projectControl(project('shorts', 'failed'), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: false,
        now: NOW,
      }),
    ).toMatchObject({ kind: 'restart', label: 'Run the shorts stage again' })
  })

  it('offers a restart for the voice, visuals and assembly stages, whose runners exist', () => {
    for (const stage of ['voice', 'visuals', 'assembly'] as const) {
      expect(
        projectControl(project(stage, 'failed'), false, {
          hasDossier: true,
          hasScript: true,
          hasMaster: true,
          hasShorts: true,
          now: NOW,
        }),
      ).toMatchObject({ kind: 'restart' })
    }
  })

  /**
   * The exact shape production project 01KZYGHGF4264Q34ZT6C96B7YT was left in
   * (2026-08-17): its visuals gate was approved on a deployment whose
   * assembly-runner did not exist yet, so the handover stamped `assembly`
   * `running` and nothing ever picked it up. Once the runner exists, this
   * state must offer the way out, not the pre-M6.7 "arrives with its runner".
   */
  it('rescues a project stranded at assembly by a pre-M6 gate approval', () => {
    expect(
      projectControl(project('assembly', 'running', QUEUED_STUCK_AFTER_MS + 1_000), false, {
        hasDossier: true,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      }),
    ).toMatchObject({ kind: 'restart', label: 'Run the assembly stage again' })
  })

  it('offers Generate voice on an approved script rather than starting it (decision 558)', () => {
    const control = projectControl(project('script', 'approved'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: false,
      hasShorts: false,
      now: NOW,
    })
    expect(control).toMatchObject({ kind: 'restart', label: 'Generate voice', stage: 'voice' })
    expect(control).not.toMatchObject({
      message: expect.stringContaining('next stage starts on its own'),
    })
  })

  it('offers a script re-draft beside Generate voice on an approved script (decision 567)', () => {
    const control = projectControl(project('script', 'approved'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: false,
      hasShorts: false,
      now: NOW,
    })
    expect(control).toMatchObject({
      kind: 'restart',
      stage: 'voice',
      rerunLabel: 'Run the script stage again',
    })
    expect(control).toMatchObject({
      message: expect.stringContaining('Run the script stage again'),
    })
  })

  it('offers no script re-draft on an approved script without a dossier', () => {
    const control = projectControl(project('script', 'approved'), false, {
      hasDossier: false,
      hasScript: true,
      hasMaster: false,
      hasShorts: false,
      now: NOW,
    })
    expect(control).toMatchObject({ kind: 'restart', stage: 'voice' })
    expect(control).not.toHaveProperty('rerunLabel')
  })

  it('offers Generate voice only while no run is live', () => {
    expect(
      projectControl(project('script', 'approved'), true, {
        hasDossier: true,
        hasScript: true,
        hasMaster: false,
        hasShorts: false,
        now: NOW,
      }),
    ).toEqual({ kind: 'stop' })
  })

  it('a done project promises no further motion — only that its screens remain', () => {
    // "The next stage starts on its own" would be a lie on the last stage
    // (decision 226): nothing starts after done.
    const control = projectControl(project('done', 'approved'), false, {
      hasDossier: true,
      hasScript: true,
      hasMaster: true,
      hasShorts: true,
      now: NOW,
    })
    expect(control.kind).toBe('working')
    expect(control).toMatchObject({ message: expect.stringContaining('Done.') })
    expect(control).not.toMatchObject({
      message: expect.stringContaining('next stage starts on its own'),
    })
  })

  it('blocks an assembly restart with no script, and says that, not "no runner"', () => {
    const control = projectControl(project('assembly', 'failed'), false, {
      hasDossier: true,
      hasScript: false,
      hasMaster: true,
      hasShorts: true,
      now: NOW,
    })
    expect(control.kind).toBe('blocked')
    expect(control).toMatchObject({
      message: expect.stringContaining('no script to assemble'),
    })
  })

  it('blocks a visuals restart when there is no script to plan against', () => {
    const control = projectControl(project('visuals', 'failed'), false, {
      hasDossier: true,
      hasScript: false,
      hasMaster: true,
      hasShorts: true,
      now: NOW,
    })
    expect(control.kind).toBe('blocked')
    expect(control).toMatchObject({
      message: expect.stringContaining('no script to plan visuals for'),
    })
  })

  /**
   * The `hasDossier` lesson, applied one stage down before it can happen again.
   * The voice runner's first step loads the script and gives up without one, so
   * a `voice`/`failed` project with no script would be offered a button that
   * could only ever fail.
   */
  it('refuses to re-run the voice stage with no script to narrate', () => {
    const control = projectControl(project('voice', 'failed'), false, {
      hasDossier: true,
      hasScript: false,
      hasMaster: true,
      hasShorts: true,
      now: NOW,
    })

    expect(control.kind).toBe('blocked')
    expect(control).toMatchObject({
      message: expect.stringContaining('no script to narrate'),
    })
  })

  /**
   * Taken straight from the production run mirror.
   *
   * A `script`/`failed` project with no dossier row was offered "Run the script
   * stage again". The script runner's first step loads the dossier and gives
   * up without one, so the button could only ever fail — and did, on
   * `load-dossier`: "The dossier is gone, so there is nothing to script from."
   */
  it('does not offer to re-run a script that has no dossier to be written from', () => {
    for (const status of ['failed', 'cancelled', 'awaiting_review'] as const) {
      const control = projectControl(project('script', status), false, {
        hasDossier: false,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      })

      expect(control.kind).toBe('blocked')
      expect(control).toMatchObject({
        message: expect.stringContaining('run the dossier stage first'),
        // Named, so the screen can offer that button rather than leaving
        // Delete as the only control on a project that is plainly not
        // finished (decision 243).
        prerequisite: 'dossier',
      })
    }
  })

  it('names the prerequisite stage for every missing-artefact block', () => {
    const base = { hasDossier: true, hasScript: true, hasMaster: true, hasShorts: true, now: NOW }
    expect(
      projectControl(project('voice', 'failed'), false, { ...base, hasScript: false }),
    ).toMatchObject({ kind: 'blocked', prerequisite: 'script' })
    expect(
      projectControl(project('visuals', 'failed'), false, { ...base, hasScript: false }),
    ).toMatchObject({ kind: 'blocked', prerequisite: 'script' })
    expect(
      projectControl(project('assembly', 'failed'), false, { ...base, hasScript: false }),
    ).toMatchObject({ kind: 'blocked', prerequisite: 'script' })
    expect(
      projectControl(project('shorts', 'failed'), false, {
        ...base,
        hasMaster: false,
        hasShorts: false,
      }),
    ).toMatchObject({ kind: 'blocked', prerequisite: 'assembly' })
    // A stage with no runner has nothing to offer, and says so without a
    // prerequisite.
    expect(projectControl(project('publish', 'failed'), false, base)).toMatchObject({
      kind: 'blocked',
    })
    expect(
      (projectControl(project('publish', 'failed'), false, base) as { prerequisite?: string })
        .prerequisite,
    ).toBeUndefined()
  })

  it('still offers the dossier stage when there is no dossier — that is the point of it', () => {
    expect(
      projectControl(project('dossier', 'failed'), false, {
        hasDossier: false,
        hasScript: true,
        hasMaster: true,
        hasShorts: true,
        now: NOW,
      }),
    ).toMatchObject({ kind: 'restart' })
  })

  it('always says something, whatever combination it is handed', () => {
    const STAGES: readonly ProjectStage[] = [
      'dossier',
      'script',
      'voice',
      'visuals',
      'assembly',
      'shorts',
      'publish',
    ]

    for (const stage of STAGES) {
      for (const status of ALL_STATUSES) {
        for (const liveRun of [true, false]) {
          for (const hasDossier of [true, false]) {
            for (const hasScript of [true, false]) {
              for (const hasMaster of [true, false]) {
                for (const hasShorts of [true, false]) {
                  const control = projectControl(project(stage, status), liveRun, {
                    hasDossier,
                    hasScript,
                    hasMaster,
                    hasShorts,
                    now: NOW,
                  })
                  if (control.kind !== 'stop') expect(control.message.length).toBeGreaterThan(10)
                }
              }
            }
          }
        }
      }
    }
  })
})

describe('dossierChangesAllowed', () => {
  const at = (stage: ProjectStage, stageStatus: StageStatus) => ({ stage, stageStatus })

  it('is offered at the open dossier gate', () => {
    expect(dossierChangesAllowed(at('dossier', 'awaiting_review'), true)).toBe(true)
  })

  it('is offered after approval, wherever the project has got to (decision 7)', () => {
    expect(dossierChangesAllowed(at('script', 'awaiting_review'), true)).toBe(true)
    expect(dossierChangesAllowed(at('script', 'approved'), true)).toBe(true)
    expect(dossierChangesAllowed(at('voice', 'failed'), true)).toBe(true)
    expect(dossierChangesAllowed(at('done', 'approved'), true)).toBe(true)
  })

  it('is refused while a dossier run is under way', () => {
    expect(dossierChangesAllowed(at('dossier', 'running'), true)).toBe(false)
    expect(dossierChangesAllowed(at('dossier', 'queued'), true)).toBe(false)
  })

  it('is refused while a later stage is being written from the dossier', () => {
    expect(dossierChangesAllowed(at('script', 'running'), true)).toBe(false)
    expect(dossierChangesAllowed(at('script', 'queued'), true)).toBe(false)
  })

  it('is refused with no dossier to revise', () => {
    expect(dossierChangesAllowed(at('dossier', 'awaiting_review'), false)).toBe(false)
    expect(dossierChangesAllowed(at('script', 'approved'), false)).toBe(false)
  })

  it('is refused at a dossier stage that failed or was stopped: that one is run again', () => {
    expect(dossierChangesAllowed(at('dossier', 'failed'), true)).toBe(false)
    expect(dossierChangesAllowed(at('dossier', 'cancelled'), true)).toBe(false)
  })
})
