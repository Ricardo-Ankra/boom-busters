import { shortForPoint } from '@boom-busters/db'
import {
  buildColdReadRequest,
  buildColdReadRewriteRequest,
  buildPointScriptRequest,
  mockColdRead,
  mockProvidersEnabled,
  parseColdRead,
  parseColdReadRewrite,
} from '@boom-busters/providers'
import { BridgeAnswerPending, PointScriptRecordSchema } from '@boom-busters/schemas'
import type { ColdRead, PointScript, PointScriptRecord, TalkingPoint } from '@boom-busters/schemas'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import { db } from '@/lib/db'
import { asBridgeStep, isPending, untilAnswered } from './bridge-jobs'
import type { StepBridgeJob, StepRunner } from './bridge-jobs'
import { savePointProgress } from './point-build'
import type { PointWriteResult } from './point-build'
import { pointWriterInput } from './point-writer-input'

/**
 * The cold read of a written Short, before its voice is bought: step
 * `cold-read` asks what a first-time listener could not follow, and step
 * `cold-rewrite` gives the writer one chance to explain it. It is a second
 * opinion, so it never stops a Short: anything that goes wrong leaves the
 * script as it was, with no budget gate and no failed run.
 *
 * Each step reads the stored script itself and saves its own result, so a
 * replayed or resumed run pays nothing twice, and words the owner saved while
 * a call was out are never overwritten.
 *
 * Any function may call it with its own `step.run`; it knows nothing of the
 * build.
 */

export type WrittenPoint = Extract<PointWriteResult, { ok: true }>

/** What `cold-read` hands on: the script as it now stands, and what is left to rewrite. */
type ColdReadOutcome = { written: WrittenPoint; unclear: string[] }

const SKIPPED: ColdRead = { state: 'skipped', open: [] }

const readAs = (open: string[]): ColdRead => ({ state: open.length > 0 ? 'open' : 'clear', open })

async function storedScript(
  projectId: string,
  pointId: string,
): Promise<PointScriptRecord | undefined> {
  const row = await shortForPoint(db, projectId, pointId)
  const script = PointScriptRecordSchema.safeParse(row?.pointScript)
  return script.success && script.data.pointId === pointId ? script.data : undefined
}

/** The stored script as the steps after this one use it. */
const asStored = (written: WrittenPoint, stored: PointScriptRecord): WrittenPoint => ({
  ...written,
  script: { title: stored.title, paragraphs: stored.paragraphs },
  scriptVersion: stored.scriptVersion,
  ...(stored.coldRead ? { coldRead: stored.coldRead } : {}),
})

/** Field by field: step data comes back with its keys in another order. */
function sameWords(a: PointScript['paragraphs'], b: PointScript['paragraphs']): boolean {
  return (
    a.length === b.length &&
    a.every(
      (paragraph, i) =>
        paragraph.text === b[i]!.text &&
        paragraph.phase === b[i]!.phase &&
        paragraph.chapterIndex === b[i]!.chapterIndex,
    )
  )
}

/** Saves what was made of the script, and hands it on. */
async function keep(
  projectId: string,
  written: WrittenPoint,
  record: PointScriptRecord,
): Promise<WrittenPoint> {
  await savePointProgress({ projectId, pointId: record.pointId, script: record })
  return asStored(written, record)
}

async function readCold(
  projectId: string,
  paragraphs: PointScript['paragraphs'],
  job: StepBridgeJob,
): Promise<string[] | null> {
  if (mockProvidersEnabled()) return mockColdRead()
  const answer = await callForAnswer({
    request: buildColdReadRequest(paragraphs),
    parse: (text) => parseColdRead(text),
    complete: completeForProject(projectId, {}, job),
  })
  return answer.ok ? answer.value : null
}

async function coldRead(
  projectId: string,
  point: TalkingPoint,
  written: WrittenPoint,
  job: StepBridgeJob,
): Promise<ColdReadOutcome> {
  const stored = await storedScript(projectId, point.id)
  if (!stored) return { written, unclear: [] }
  // Read already, or edited by the owner since: no call either way.
  if (stored.coldRead) return { written: asStored(written, stored), unclear: [] }

  let unclear: string[] | null
  try {
    unclear = await readCold(projectId, stored.paragraphs, job)
  } catch (error) {
    // The one error the step must see: it comes back for the answer.
    if (error instanceof BridgeAnswerPending) throw error
    unclear = null
  }

  const now = await storedScript(projectId, point.id)
  if (!now) return { written, unclear: [] }
  if (now.coldRead || !sameWords(now.paragraphs, stored.paragraphs)) {
    return { written: asStored(written, now), unclear: [] }
  }
  return {
    written: await keep(projectId, written, {
      ...now,
      coldRead: unclear === null ? SKIPPED : readAs(unclear),
    }),
    unclear: unclear ?? [],
  }
}

async function coldRewrite(
  projectId: string,
  point: TalkingPoint,
  { written, unclear }: ColdReadOutcome,
  job: StepBridgeJob,
): Promise<WrittenPoint> {
  const format = written.format!
  /** Still the words that were read, still waiting for their rewrite. */
  const waiting = (record: PointScriptRecord) =>
    record.coldRead?.state === 'open' && sameWords(record.paragraphs, written.script.paragraphs)

  const stored = await storedScript(projectId, point.id)
  if (!stored) return written
  if (!waiting(stored)) return asStored(written, stored)

  let answer
  try {
    const input = await pointWriterInput(projectId, { ...point, format })
    answer = await callForAnswer({
      request: buildColdReadRewriteRequest({
        base: buildPointScriptRequest(input),
        current: { title: stored.title, paragraphs: stored.paragraphs },
        unclear,
        format,
      }),
      parse: (text, note) =>
        parseColdReadRewrite(
          text,
          {
            current: stored.paragraphs,
            chapterCount: input.chapters.length,
            format,
            count: unclear.length,
          },
          note,
        ),
      complete: completeForProject(projectId, {}, job),
    })
  } catch (error) {
    if (error instanceof BridgeAnswerPending) throw error
    return written
  }
  // Refused twice: the first script stays, every item still open.
  if (!answer.ok) return written

  const now = await storedScript(projectId, point.id)
  if (!now) return written
  if (!waiting(now)) return asStored(written, now)
  const { paragraphs, unresolved } = answer.value
  const saved = await keep(projectId, written, {
    ...now,
    paragraphs,
    coldRead: readAs(unclear.filter((_, i) => unresolved.includes(i + 1))),
  })
  return { ...saved, repairs: [...written.repairs, ...(answer.repairs ?? [])] }
}

/**
 * Runs the cold read over a script just written, and returns the script the
 * later steps should use. A script with no format, or one already read, runs
 * no step, so a run parked before the cold read existed goes on as it did.
 */
export async function settleColdRead(
  run: StepRunner,
  runId: string,
  input: { projectId: string; point: TalkingPoint; written: WrittenPoint },
): Promise<WrittenPoint> {
  const { projectId, point, written } = input
  if (!written.format || written.coldRead) return written

  const read = await untilAnswered(run, 'cold-read', () =>
    asBridgeStep(`${runId}/cold-read`, (job) => coldRead(projectId, point, written, job)),
  )
  // Never answered: said on the script, so no later run asks again.
  if (isPending(read)) {
    return run('cold-read-skipped', async () => {
      const stored = await storedScript(projectId, point.id)
      if (!stored) return written
      if (stored.coldRead) return asStored(written, stored)
      return keep(projectId, written, { ...stored, coldRead: SKIPPED })
    })
  }
  const outcome = read as ColdReadOutcome
  if (outcome.unclear.length === 0) return outcome.written

  const rewritten = await untilAnswered(run, 'cold-rewrite', () =>
    asBridgeStep(`${runId}/cold-rewrite`, (job) => coldRewrite(projectId, point, outcome, job)),
  )
  // Never answered: the script as read, with its items open.
  return isPending(rewritten) ? outcome.written : (rewritten as WrittenPoint)
}
