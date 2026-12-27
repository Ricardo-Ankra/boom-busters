import { describe, expect, it } from 'vitest'
import { fixtureId, newId } from './ids'
import {
  EVENT_NAMES,
  EVENT_SCHEMAS,
  GATE_STAGES,
  MediaJobCompletedSchema,
  parseEventData,
  VisualsRedirectRequestedSchema,
  VisualsRefetchRequestedSchema,
  VisualsReplanRequestedSchema,
  VisualsStretchRequestedSchema,
} from './events'

const projectId = fixtureId('project', 1)
const caseId = fixtureId('case', 1)

describe('event registry', () => {
  it('names every event `<domain>/<subject>[.<verb>]`, per spec section 7', () => {
    // Shipped before this rule caught it (decision 553). Renaming it would
    // strand every visuals run parked on the old name until its 25 h
    // timeout, so it keeps its hyphen; a new event may not add one.
    const shippedWithAHyphen = ['visuals/still-batch.settled']
    for (const name of EVENT_NAMES) {
      if (shippedWithAHyphen.includes(name)) continue
      expect(name).toMatch(/^[a-z]+\/[a-z_]+(\.[a-z_]+){0,2}$/)
    }
    for (const name of shippedWithAHyphen) expect(EVENT_NAMES).toContain(name)
  })

  it('defines an approved and a changes_requested event for all five gates', () => {
    for (const stage of GATE_STAGES) {
      expect(EVENT_NAMES).toContain(`gate/${stage}.approved`)
      expect(EVENT_NAMES).toContain(`gate/${stage}.changes_requested`)
    }
  })

  it('uses no defaults — Inngest rejects a schema whose input and output differ', () => {
    // A `.default()` makes a field optional on the way in and required on the
    // way out, which Standard Schema treats as a transform. Asserted here
    // rather than discovered at the client, where the error is a wall of
    // conditional-type text.
    for (const [name, schema] of Object.entries(EVENT_SCHEMAS)) {
      // A discriminated union event (teaser/shots.requested) is checked
      // branch by branch; a plain object is its own single branch.
      const branches: { shape: Record<string, { def: { type: string } }> }[] =
        'options' in schema
          ? (schema.options as unknown as { shape: Record<string, { def: { type: string } }> }[])
          : [schema as unknown as { shape: Record<string, { def: { type: string } }> }]
      for (const branch of branches) {
        for (const [field, shape] of Object.entries(branch.shape)) {
          expect(shape.def.type, `${name}.${field} must not carry a default`).not.toBe('default')
        }
      }
    }
  })
})

describe('voice re-speed event', () => {
  it('carries a project id', () => {
    expect(EVENT_SCHEMAS['voice/respeed.requested'].safeParse({ projectId }).success).toBe(true)
    expect(EVENT_SCHEMAS['voice/respeed.requested'].safeParse({ projectId: 'nope' }).success).toBe(
      false,
    )
  })
})

describe('payload validation', () => {
  it('accepts a well-formed project/created', () => {
    expect(parseEventData('project/created', { projectId, caseId })).toEqual({ projectId, caseId })
  })

  it('rejects a non-ULID id, so a bad event never reaches a runner', () => {
    expect(() => parseEventData('project/created', { projectId: 'nope', caseId })).toThrow()
  })

  it('makes a cancellation state its reason — a run that vanished silently is a support case', () => {
    expect(() => parseEventData('project/cancelled', { projectId })).toThrow()
    expect(parseEventData('project/cancelled', { projectId, reason: 'stopped by user' })).toEqual({
      projectId,
      reason: 'stopped by user',
    })
  })

  it('requires a change request to say what to change', () => {
    expect(() => parseEventData('gate/script.changes_requested', { projectId, note: '' })).toThrow()
    expect(
      parseEventData('gate/script.changes_requested', { projectId, note: 'cut chapter 3' }),
    ).toEqual({ projectId, note: 'cut chapter 3' })
  })

  it('lets a gate approval carry the approver, but does not demand one', () => {
    expect(parseEventData('gate/dossier.approved', { projectId })).toEqual({ projectId })
    expect(
      parseEventData('gate/dossier.approved', { projectId, approvedBy: 'owner@example.com' }),
    ).toEqual({ projectId, approvedBy: 'owner@example.com' })
    expect(() =>
      parseEventData('gate/dossier.approved', { projectId, approvedBy: 'nope' }),
    ).toThrow()
  })

  it('requires the overage amount on a budget approval — approving must be a number, not a nod', () => {
    expect(() => parseEventData('budget/approved', { projectId, provider: 'anthropic' })).toThrow()
    expect(
      parseEventData('budget/approved', { projectId, provider: 'anthropic', additionalUsd: 5 }),
    ).toEqual({ projectId, provider: 'anthropic', additionalUsd: 5 })
  })

  it('render/settled carries both outcomes in one event — the runner waits once', () => {
    const renderId = fixtureId('render', 1)
    expect(
      parseEventData('render/settled', {
        projectId,
        renderId,
        result: 'completed',
        outputS3Key: 'renders/abc/out.mp4',
        costUsd: 0.26,
      }),
    ).toMatchObject({ result: 'completed', outputS3Key: 'renders/abc/out.mp4' })
    expect(
      parseEventData('render/settled', {
        projectId,
        renderId,
        result: 'failed',
        reason: 'timeout',
      }),
    ).toMatchObject({ result: 'failed', reason: 'timeout' })
    // Failure reasons stay constrained to the two the broker can report.
    expect(() =>
      parseEventData('render/settled', {
        projectId,
        renderId,
        result: 'failed',
        reason: 'cancelled',
      }),
    ).toThrow()
  })

  it('the plan approval carries only the project — the plan itself is in the rows', () => {
    expect(parseEventData('visuals/plan.approved', { projectId })).toEqual({ projectId })
  })

  it('a retype names its slot and a type the schema knows', () => {
    const slotId = fixtureId('case', 7)
    expect(
      parseEventData('visuals/retype.requested', { projectId, slotId, targetType: 'map' }),
    ).toEqual({ projectId, slotId, targetType: 'map' })
    expect(() =>
      parseEventData('visuals/retype.requested', { projectId, slotId, targetType: 'gif' }),
    ).toThrow()
  })

  it('a teaser shot request is one of three ops, each carrying its own payload', () => {
    const shortId = fixtureId('case', 3)
    expect(
      parseEventData('teaser/shots.requested', {
        projectId,
        shortId,
        beatIndex: 1,
        op: 'stock',
        query: 'auditors office at dusk',
      }),
    ).toMatchObject({ op: 'stock', query: 'auditors office at dusk' })
    expect(
      parseEventData('teaser/shots.requested', {
        projectId,
        shortId,
        beatIndex: 0,
        op: 'ingest',
        candidateId: 'pexels-42',
      }),
    ).toMatchObject({ op: 'ingest', candidateId: 'pexels-42' })
    // A still without a prompt, a stock without a query, a sixth beat: refused.
    expect(() =>
      parseEventData('teaser/shots.requested', { projectId, shortId, beatIndex: 0, op: 'still' }),
    ).toThrow()
    expect(() =>
      parseEventData('teaser/shots.requested', {
        projectId,
        shortId,
        beatIndex: 5,
        op: 'stock',
        query: 'x y',
      }),
    ).toThrow()
  })

  it('an analytics refresh carries nothing — the pass reads the database', () => {
    expect(parseEventData('analytics/refresh.requested', {})).toEqual({})
    expect(parseEventData('analytics/refresh.requested', { requestedBy: 'owner' })).toEqual({
      requestedBy: 'owner',
    })
  })

  it('lets the demo pipeline run without opting into the budget gate', () => {
    expect(parseEventData('demo/pipeline.requested', { projectId })).toEqual({ projectId })
    expect(parseEventData('demo/pipeline.requested', { projectId, forceBudgetGate: true })).toEqual(
      { projectId, forceBudgetGate: true },
    )
  })
})

describe('job ids on the side-job events (decision 286)', () => {
  const slotId = newId()

  it('carries a job id when the action sends one, and parses an older event without', () => {
    const jobId = newId()
    expect(
      VisualsRefetchRequestedSchema.parse({ projectId, slotId, note: 'Regenerate', jobId }).jobId,
    ).toBe(jobId)
    expect(
      VisualsRefetchRequestedSchema.parse({ projectId, slotId, note: 'Regenerate' }).jobId,
    ).toBeUndefined()
    expect(VisualsRedirectRequestedSchema.parse({ projectId, slotId, jobId }).jobId).toBe(jobId)
    expect(VisualsReplanRequestedSchema.parse({ projectId, op: 'shots', jobId }).jobId).toBe(jobId)
    expect(VisualsReplanRequestedSchema.parse({ projectId, op: 'repair' }).jobId).toBeUndefined()
  })

  it('carries whether a redraft starts the cast and the sets over (decision 550)', () => {
    expect(
      VisualsReplanRequestedSchema.parse({ projectId, op: 'direction', fresh: true }).fresh,
    ).toBe(true)
    expect(VisualsReplanRequestedSchema.parse({ projectId, op: 'direction' }).fresh).toBeUndefined()
    expect(
      VisualsReplanRequestedSchema.safeParse({ projectId, op: 'direction', fresh: 'yes' }).success,
    ).toBe(false)
  })

  it('refuses a job id that is not an id', () => {
    expect(
      VisualsRedirectRequestedSchema.safeParse({ projectId, slotId, jobId: 'not-an-id' }).success,
    ).toBe(false)
  })
})

describe('the stretch re-plan event (the stretch re-plan design, 3.3)', () => {
  const chapterId = newId()
  const jobId = newId()

  it('carries the chapter, the selected slots, an optional note and the job id', () => {
    const slotIds = [newId(), newId()]
    expect(
      parseEventData('visuals/stretch.requested', { projectId, chapterId, slotIds, jobId }),
    ).toEqual({ projectId, chapterId, slotIds, jobId })
    expect(
      parseEventData('visuals/stretch.requested', {
        projectId,
        chapterId,
        slotIds,
        note: 'keep the headline up',
        jobId,
      }).note,
    ).toBe('keep the headline up')
  })

  it('refuses an empty selection, a missing job id and a note over 500 characters', () => {
    const slotIds = [newId()]
    expect(
      VisualsStretchRequestedSchema.safeParse({ projectId, chapterId, slotIds: [], jobId }).success,
    ).toBe(false)
    expect(VisualsStretchRequestedSchema.safeParse({ projectId, chapterId, slotIds }).success).toBe(
      false,
    )
    expect(
      VisualsStretchRequestedSchema.safeParse({
        projectId,
        chapterId,
        slotIds,
        note: 'x'.repeat(501),
        jobId,
      }).success,
    ).toBe(false)
  })
})

describe('playbook Shorts events', () => {
  const pointId = fixtureId('point', 1)
  const shortId = fixtureId('short', 1)

  it('asks for all, one or an added talking point, and one needs its pointId', () => {
    expect(
      parseEventData('shorts/points.requested', { projectId, mode: 'all', note: null }),
    ).toEqual({
      projectId,
      mode: 'all',
      note: null,
    })
    expect(
      parseEventData('shorts/points.requested', { projectId, mode: 'add', note: 'the auditors' }),
    ).toMatchObject({ mode: 'add', note: 'the auditors' })
    expect(
      parseEventData('shorts/points.requested', { projectId, mode: 'one', pointId, note: null }),
    ).toMatchObject({ mode: 'one', pointId })
    expect(() =>
      parseEventData('shorts/points.requested', { projectId, mode: 'one', note: null }),
    ).toThrow()
    expect(() =>
      parseEventData('shorts/points.requested', { projectId, mode: 'some', note: null }),
    ).toThrow()
  })

  it('builds one point by its id', () => {
    expect(parseEventData('shorts/point.build.requested', { projectId, pointId })).toEqual({
      projectId,
      pointId,
    })
    expect(() =>
      parseEventData('shorts/point.build.requested', { projectId, pointId: 'nope' }),
    ).toThrow()
  })

  it('writes the script of one point by its id', () => {
    expect(parseEventData('shorts/point.script.requested', { projectId, pointId })).toEqual({
      projectId,
      pointId,
    })
    expect(() =>
      parseEventData('shorts/point.script.requested', { projectId, pointId: 'nope' }),
    ).toThrow()
  })

  it('re-voices or re-plans one Short from the studio, and refuses any other op', () => {
    for (const op of ['voice', 'plan'] as const) {
      expect(
        parseEventData('shorts/point.studio.requested', { projectId, shortId, op, note: null }),
      ).toEqual({ projectId, shortId, op, note: null })
    }
    expect(() =>
      parseEventData('shorts/point.studio.requested', { projectId, shortId, op: 'x', note: null }),
    ).toThrow()
  })
})

describe('motion/reference.ingested (spec 2026-11-04, section 7.2)', () => {
  it('registers the reference ingest event', () => {
    const data = { channelId: fixtureId('channel', 1), referenceId: newId() }
    expect(EVENT_SCHEMAS['motion/reference.ingested'].parse(data)).toEqual(data)
    expect(EVENT_NAMES).toContain('motion/reference.ingested')
  })
})

describe('motion/exemplars.derive and motion/exemplar.refine (spec 2026-11-04, section 9)', () => {
  it('a derivation names the channel and its derivation row', () => {
    const data = { channelId: fixtureId('channel', 1), derivationId: newId() }
    expect(parseEventData('motion/exemplars.derive', data)).toEqual(data)
    expect(() =>
      parseEventData('motion/exemplars.derive', { channelId: fixtureId('channel', 1) }),
    ).toThrow()
  })

  it('a refine names the parent version and holds the steer to 500 characters', () => {
    const data = { channelId: fixtureId('channel', 1), parentId: newId(), steer: 'slower' }
    expect(parseEventData('motion/exemplar.refine', data)).toEqual(data)
    expect(() =>
      parseEventData('motion/exemplar.refine', { ...data, steer: 'a'.repeat(501) }),
    ).toThrow()
  })
})

describe('media/job.completed', () => {
  it('media/job.completed accepts the join kind', () => {
    const parsed = MediaJobCompletedSchema.parse({
      projectId,
      jobId: newId(),
      kind: 'join',
      ok: true,
    })
    expect(parsed.kind).toBe('join')
  })
})
