import { release, reserve, settle } from '@boom-busters/cost'
import {
  createStillBatch,
  getShotSlot,
  getStillBatch,
  getWorkspace,
  listProjectOpenStillBatches,
  markStillBatchCollected,
  markStillBatchSent,
  setSlotRefusal,
  setSlotResolution,
  setStillBatchState,
  shotBriefHash,
  visualCredentials,
} from '@boom-busters/db'
import type { StillBatchItem, StillBatchRow } from '@boom-busters/db'
import {
  geminiStillBatch,
  mockProvidersEnabled,
  mockStillBatch,
  StillBatchGoneError,
  StillBatchRejectedError,
  stillBatchPrice,
  supportsStillBatch,
} from '@boom-busters/providers'
import type { StillBatchApi, StillBatchLine, StockCallOptions } from '@boom-busters/providers'
import {
  BudgetExceededError,
  ShotBriefSchema,
  StillRouteSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { StillBrief, StillRoute } from '@boom-busters/schemas'
import { db } from '@/lib/db'
import { env } from '@/lib/env'
import { stillCatalogue } from '@/lib/model-catalogue'
import {
  prepareStill,
  stillBatchLine,
  stillRouteResolver,
  stillScopeForProject,
  storeGeneratedStills,
  withChoice,
} from '@/lib/visual-assets'
import type { StillScope } from '@/lib/visual-assets'
import { budgetGateData } from './gates'
import { chunk } from './narration'
import { rowAnswers, STILL_BATCH_SIZE } from './slot-steps'

export { STILL_BATCH_SIZE }

/**
 * Sending and collecting one Gemini still batch (batched stills design). Every
 * value these functions return is plain JSON: ids, counts and `OwedSlot`s. No
 * `PreparedStill` (it holds reference bytes), no image bytes and no API key
 * ever leaves this file, because Inngest persists step output in run history.
 */

// STILL_BATCH_SIZE (25 stills a Gemini job) keeps the output file near 50 MB, which one
// step can stream. It is defined in `slot-steps.ts` so the step count can use it.

/** The size the Gemini adapter reports for a 16:9 still at 1K. */
const STILL_1K = { width: 1344, height: 768 } as const

export interface OwedSlot {
  id: string
  brief: unknown
  route: unknown
}

export interface StillBatchPlan {
  batches: { model: string; slotIds: string[] }[]
  instant: string[]
}

function stillBriefOf(slot: OwedSlot): StillBrief | null {
  const parsed = ShotBriefSchema.safeParse(slot.brief)
  return parsed.success && parsed.data.type === 'still' ? parsed.data : null
}

function storedRouteOf(slot: OwedSlot): StillRoute | null {
  const parsed = StillRouteSchema.nullable().safeParse(slot.route)
  return parsed.success ? parsed.data : null
}

/**
 * The stamp `setSlotResolution` writes and `slotNeedsResolution` checks: the
 * slot's own brief and stored route (null when it has none), key order aside.
 * Taken from the raw values, never a parsed copy, which can differ from what
 * the row holds.
 */
function stampOf(slot: { brief: unknown; route: unknown }): string {
  return shotBriefHash(slot.brief, slot.route)
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

/**
 * Route decided as `generateStillsInScope` decides it (the stored route when
 * the catalogue offers it, else `routeForBrief`), with no reference bytes
 * loaded. Google-routed, batch-supported still slots grouped by model then
 * board order, at most `STILL_BATCH_SIZE` a group; everything else instant.
 * Slots an open row already covers with the same stamp are left out of both
 * and returned as adoptable, per row. A row Stop cancelled is adopted only when
 * its job finished first; otherwise it is closed here and its slots are routed
 * afresh, so they join the new batches at the batch price.
 */
export async function planStillBatches(
  projectId: string,
  owed: readonly OwedSlot[],
): Promise<StillBatchPlan & { adopt: { batchId: string; slotIds: string[] }[] }> {
  const entries = owed.map((slot) => ({
    slot,
    brief: stillBriefOf(slot),
    stored: storedRouteOf(slot),
  }))
  if (!entries.some((entry) => entry.brief)) {
    return { batches: [], instant: owed.map((slot) => slot.id), adopt: [] }
  }

  const stamps = new Map(
    entries.filter((entry) => entry.brief).map(({ slot }) => [slot.id, stampOf(slot)]),
  )

  // Rows that went out and still cover slots, the latest row winning a slot.
  const covered = new Map<string, { batchId: string; briefHash: string }>()
  for (const row of await listProjectOpenStillBatches(db, projectId)) {
    if (row.batchName === null || row.state === 'sending') continue
    const owedHere = row.items.some((item) => stamps.get(item.slotId) === item.briefHash)
    if (row.state === 'cancelled' && owedHere && (await closeStoppedBatch(row))) continue
    for (const item of row.items) {
      covered.set(item.slotId, { batchId: row.id, briefHash: item.briefHash })
    }
  }

  const adopt = new Map<string, string[]>()
  const toRoute: typeof entries = []
  for (const entry of entries) {
    const cover = covered.get(entry.slot.id)
    if (cover && cover.briefHash === stamps.get(entry.slot.id)) {
      adopt.set(cover.batchId, [...(adopt.get(cover.batchId) ?? []), entry.slot.id])
    } else {
      toRoute.push(entry)
    }
  }

  const scope = await stillScopeForProject(projectId)
  const resolve = await stillRouteResolver(
    scope,
    toRoute.map((entry) => entry.stored),
  )
  const byModel = new Map<string, string[]>()
  const instant: string[] = []
  for (const { slot, brief, stored } of toRoute) {
    const route = brief ? resolve(brief, stored) : null
    if (route && route.provider === 'google' && supportsStillBatch(route.model)) {
      byModel.set(route.model, [...(byModel.get(route.model) ?? []), slot.id])
    } else {
      instant.push(slot.id)
    }
  }

  return {
    batches: [...byModel].flatMap(([model, slotIds]) =>
      chunk(slotIds, STILL_BATCH_SIZE).map((group) => ({ model, slotIds: group })),
    ),
    instant,
    adopt: [...adopt].map(([batchId, slotIds]) => ({ batchId, slotIds })),
  }
}

/**
 * Closes a row Stop cancelled when its job has nothing to hand over: true when
 * closed. Adopting such a row would draw every one of its stills at full price
 * as a leftover (decision 592). `collectStillBatch` does the closing, so a job
 * that still runs is cancelled again first (a cancel that fails throws, and the
 * step retries rather than planning over a live job) and the reservation is
 * released. A job that finished before the cancel landed has images that are
 * paid for: false, and the row is adopted and collected as usual. Safe to retry:
 * a closed row is no longer listed.
 */
async function closeStoppedBatch(row: StillBatchRow): Promise<boolean> {
  const { api, options } = await batchService()
  try {
    if ((await api.status(row.batchName!, options)).outputFile !== null) return false
  } catch (error) {
    // A job Google no longer knows has no images either. Anything else is for the retry.
    if (!(error instanceof StillBatchGoneError)) throw error
  }
  await collectStillBatch(row.id)
  return true
}

// ---------------------------------------------------------------------------
// The batch service
// ---------------------------------------------------------------------------

export async function batchService(): Promise<{ api: StillBatchApi; options: StockCallOptions }> {
  if (mockProvidersEnabled()) return { api: mockStillBatch, options: {} }
  const { google } = await visualCredentials(db, env.SECRETS_ENCRYPTION_KEY)
  if (!google) {
    throw new ValidationError(
      'Stills are routed to google (Settings → Models), but no Google key is stored in ' +
        'Settings → Connections. Add the key, or route stills at the other generator.',
      { field: 'modelRouting.stills.provider' },
    )
  }
  return { api: geminiStillBatch, options: { apiKey: google } }
}

/** The live Google adapter over the catalogue, for batch prices. */
async function googleAdapter(scope: StillScope, routes: readonly StillRoute[]) {
  const prices = (await getWorkspace(db)).settings.modelPrices
  const catalogue = await stillCatalogue({ routing: scope.settings.modelRouting, prices }, routes)
  return catalogue.google
}

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------

export type SendOutcome =
  /** `instant`: slots that could not be prepared for the job, to draw now (absent when none). */
  | { ok: true; batchId: string; instant?: OwedSlot[] }
  | { ok: false; gate: Record<string, unknown> }
  | { ok: false; rejected: string; slots: OwedSlot[] }
/**
 * Idempotent on (runId, slots): a row already sent for them is returned, not
 * sent again. Reserves the batch price; a cap hit returns the gate and sends
 * nothing.
 *
 * Google's create is not idempotent, so once a row exists nothing releases its
 * reservation or fails it except Google's own refusal of the input file. The
 * job is submitted under the row's id as its display name. Any other submit
 * error, or a failure to record a job Google accepted, leaves the row
 * `sending` with the reservation held and rethrows; the retry reuses the row,
 * looks the job up by that name, and only submits again when Google has none.
 * A refused input file created and billed nothing: the row is `abandoned`, the
 * reservation released, and the slots are handed back to be drawn instantly.
 */
export async function sendStillBatch(input: {
  projectId: string
  runId: string
  n: number
  model: string
  slots: readonly OwedSlot[]
}): Promise<SendOutcome> {
  const { projectId, runId, model, slots } = input
  const slotIds = slots.map((slot) => slot.id)

  let existing: StillBatchRow | null = null
  for (const row of await listProjectOpenStillBatches(db, projectId)) {
    if (row.runId !== runId || !coveredBy(row.items, slotIds)) continue
    if (row.batchName !== null && row.state !== 'failed') {
      return { ok: true, batchId: row.id, ...handedBack(slots, row.items) }
    }
    if (row.state === 'sending') existing = row
  }
  const { api, options } = await batchService()

  // A dead attempt may have got as far as Google: ask before buying again.
  if (existing) {
    const found = await api.findByDisplayName(existing.id, options)
    if (found) {
      await recordSent(existing.id, found.batchName)
      return { ok: true, batchId: existing.id, ...handedBack(slots, existing.items) }
    }
  }

  // Everything that can fail for free fails before money is reserved.
  const scope = await stillScopeForProject(projectId)
  const items: StillBatchItem[] = []
  const lines: StillBatchLine[] = []
  let images = 0
  let live: Awaited<ReturnType<typeof googleAdapter>> | null = null
  // A slot that cannot be prepared (a reference over its limit, a photograph gone from
  // storage) must not fail the whole fetch: it is handed back to be drawn instantly,
  // where the instant path makes its usual placeholder. A row that already exists keeps
  // the slots it was made for, so a retry never changes what the job holds.
  const unprepared: OwedSlot[] = []
  let why = ''
  for (const slot of slots) {
    if (existing && !existing.items.some((item) => item.slotId === slot.id)) {
      unprepared.push(slot)
      continue
    }
    const brief = stillBriefOf(slot)
    if (!brief) throw new Error(`Slot ${slot.id} is not a still and cannot join a still batch`)
    let line: StillBatchLine
    let prepared: Awaited<ReturnType<typeof prepareStill>>
    try {
      prepared = await prepareStill(brief, scope, { stored: storedRouteOf(slot) })
      if (prepared.provider !== 'google' || prepared.route.model !== model) {
        throw new Error(`Slot ${slot.id} is routed to ${prepared.route.model}, not ${model}`)
      }
      line = stillBatchLine(prepared, slot.id)
    } catch (error) {
      unprepared.push(slot)
      why ||= error instanceof Error ? error.message : String(error)
      continue
    }
    items.push({
      slotId: slot.id,
      key: slot.id,
      briefHash: stampOf(slot),
      route: prepared.route,
    })
    lines.push(line)
    images += prepared.count
    live ??= prepared.live
  }
  if (lines.length === 0) {
    // Nothing to send. A row left by a dead attempt holds a reservation for slots that
    // cannot be sent now: it is closed, since no job exists for it.
    if (existing) {
      if (existing.ledgerId) await release(db, existing.ledgerId)
      await setStillBatchState(db, existing.id, 'abandoned')
    }
    return {
      ok: false,
      rejected: why || 'No slot could be prepared for the batch',
      slots: slots.map((slot) => ({ ...slot })),
    }
  }
  const instant = unprepared.length > 0 ? { instant: unprepared } : {}

  let row = existing
  if (!row) {
    const estimate = live ? stillBatchPrice(live, images, model) : null
    if (estimate === null) throw new Error(`${model} cannot be sent as a still batch`)
    const budgets = (await getWorkspace(db)).settings.budgets
    let ledgerId: string
    try {
      ledgerId = await reserve(
        db,
        {
          provider: 'google',
          operation: 'image.generate.batch',
          projectId,
          estimateUsd: estimate,
          meta: { model, batch: true, stills: slots.length },
        },
        budgets,
      )
    } catch (error) {
      if (error instanceof BudgetExceededError) return { ok: false, gate: budgetGateData(error) }
      throw error
    }
    // The row exists before the job is submitted: a crash between the spend
    // and the record cannot lose it.
    try {
      row = await createStillBatch(db, {
        projectId,
        runId,
        model,
        items,
        ledgerId,
        reservedUsd: estimate.toFixed(4),
      })
    } catch (error) {
      await release(db, ledgerId)
      throw error
    }
  }

  let batchName: string
  try {
    ;({ batchName } = await api.submit({ model, displayName: row.id, lines }, options))
  } catch (error) {
    if (error instanceof StillBatchRejectedError) {
      // Nothing was created or billed.
      if (row.ledgerId) await release(db, row.ledgerId)
      await setStillBatchState(db, row.id, 'abandoned')
      return { ok: false, rejected: error.message, slots: slots.map((slot) => ({ ...slot })) }
    }
    // Maybe created, maybe not: the row and its reservation stay for the retry.
    throw error
  }
  await recordSent(row.id, batchName)
  return { ok: true, batchId: row.id, ...instant }
}

/** Google holds the job: record it, retrying, and never undo the spend on a failure here. */
async function recordSent(rowId: string, batchName: string): Promise<void> {
  const attempts = 3
  for (let attempt = 1; ; attempt += 1) {
    try {
      await markStillBatchSent(db, rowId, batchName)
      return
    } catch (error) {
      if (attempt === attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt))
    }
  }
}

/**
 * A row is this send's when every slot it holds is one of the send's slots. Not
 * equal: a slot that could not be prepared is left out of the row, and the retry of
 * that same send must still find it.
 */
function coveredBy(items: readonly StillBatchItem[], ids: readonly string[]): boolean {
  return items.length > 0 && items.every((item) => ids.includes(item.slotId))
}

/** The slots a row does not hold, for the caller to draw instantly (absent when none). */
function handedBack(
  slots: readonly OwedSlot[],
  items: readonly StillBatchItem[],
): { instant?: OwedSlot[] } {
  const left = slots.filter((slot) => !items.some((item) => item.slotId === slot.id))
  return left.length > 0 ? { instant: left } : {}
}

// ---------------------------------------------------------------------------
// Collect
// ---------------------------------------------------------------------------

/** What Google charges for `returned` images of this row: the per-image batch price times the count. */
async function returnedCostUsd(
  row: StillBatchRow,
  scope: StillScope,
  returned: number,
): Promise<number> {
  const live = await googleAdapter(
    scope,
    row.items.map((item) => item.route),
  )
  return (stillBatchPrice(live, 1, row.model) ?? 0) * returned
}

/** What to do with a reservation: release it, or settle it for an amount. */
export type LedgerPlan =
  { kind: 'release' } | { kind: 'settle'; usd: number; meta: Record<string, unknown> }

/**
 * The money of a row nobody will collect. A `done` job was billed by Google:
 * the image lines of its output file are counted (streamed one line at a time,
 * nothing stored) and the plan settles for the per-image batch price times that
 * count, as collecting does; with none returned it releases. When the file is
 * gone or unreadable the whole reservation is settled and flagged
 * `unreconciled`, so spend is never under-counted against the cap. Every other
 * state has no output and releases in full. Makes no ledger change itself: the
 * caller applies the plan in the same transaction that closes the row.
 */
export async function planAbandonedLedger(
  row: StillBatchRow,
  api: StillBatchApi,
  options: StockCallOptions,
): Promise<LedgerPlan> {
  if (row.state !== 'done' || row.batchName === null) return { kind: 'release' }
  let returned = 0
  try {
    const { outputFile } = await api.status(row.batchName, options)
    if (outputFile === null) throw new Error('no output file')
    for await (const outcome of api.outcomes(outputFile, options)) {
      if (outcome.kind === 'image') returned += 1
    }
  } catch {
    return { kind: 'settle', usd: Number(row.reservedUsd), meta: { unreconciled: true } }
  }
  if (returned === 0) return { kind: 'release' }
  const scope = await stillScopeForProject(row.projectId)
  const usd = await returnedCostUsd(row, scope, returned)
  return { kind: 'settle', usd, meta: { images: returned, refused: 0 } }
}

export interface CollectOutcome {
  resolved: number
  refused: number
  leftovers: OwedSlot[]
}

/** The download of an output file that Google no longer holds. */
function isFileGone(error: unknown): boolean {
  return error instanceof ValidationError && /\(404\)/.test(error.message)
}

/**
 * Skips a collected row (returns zeros). Asks `status` first: a job still
 * pending or running is cancelled, whatever the row's state (a Finish now that
 * marked the row before its cancel went through must not leave a live job
 * billing), and a failed cancel throws so the step retries instead of drawing at
 * full price over it. A job Google no longer knows (404 or 403) is an expired one
 * whose cost cannot be told: its whole reservation is settled, flagged
 * `unreconciled`. Streams outcomes one line at a time, storing each image before the
 * next is read, and writes the stamped resolution. A result whose slot no
 * longer matches its stamp is discarded (the brief was edited; the slot is
 * owed again by itself). Refusals become placeholders with the refusal;
 * errors, missing lines and the unreturned slots of an expired, failed,
 * cancelled or finish-now job are leftovers. Settles the ledger for the
 * images returned, releases the rest, and marks the row collected, both in one
 * transaction.
 */
export async function collectStillBatch(batchId: string): Promise<CollectOutcome> {
  const row = await getStillBatch(db, batchId)
  if (!row || row.state === 'collected' || row.state === 'abandoned') {
    return { resolved: 0, refused: 0, leftovers: [] }
  }

  const { api, options } = await batchService()
  let outputFile: string | null = null
  let gone = false
  if (row.batchName !== null && row.state !== 'sending') {
    let status: Awaited<ReturnType<StillBatchApi['status']>> | null = null
    try {
      status = await api.status(row.batchName, options)
    } catch (error) {
      // Any other failure is for the step to retry.
      if (!(error instanceof StillBatchGoneError)) throw error
      gone = true
    }
    if (status === null) {
      if (row.state === 'sent') await setStillBatchState(db, row.id, 'expired')
    } else if (status.state === 'pending' || status.state === 'running') {
      // Still going (the wait timed out, or a Finish now's cancel did not land): stop paying
      // for it. A cancel that fails throws, so nothing is drawn over a live job.
      await api.cancel(row.batchName, options)
      if (row.state === 'sent') await setStillBatchState(db, row.id, 'expired')
    } else {
      outputFile = status.outputFile
      if (row.state === 'sent') {
        await setStillBatchState(db, row.id, status.state === 'succeeded' ? 'done' : status.state)
      }
    }
  }

  const scope = await stillScopeForProject(row.projectId)
  const byKey = new Map(row.items.map((item) => [item.key, item]))
  const seen = new Set<string>()
  let resolved = 0
  let refused = 0
  let returned = 0
  const leftovers: OwedSlot[] = []

  /** The slot as it stands now, when it still holds what the item was sent for. */
  const liveSlot = async (item: StillBatchItem) => {
    const slot = await getShotSlot(db, item.slotId)
    return slot && stampOf(slot) === item.briefHash ? slot : null
  }

  if (outputFile !== null) {
    try {
      for await (const outcome of api.outcomes(outputFile, options)) {
        const item = byKey.get(outcome.key)
        if (!item || seen.has(item.key)) continue
        seen.add(item.key)
        // Google charges for an image it returned, whatever became of the slot.
        if (outcome.kind === 'image') returned += 1

        const slot = await liveSlot(item)
        if (!slot) continue
        if (rowAnswers(slot, slot)) {
          // A retried collect: this one was stored by the attempt that died.
          resolved += 1
          continue
        }

        if (outcome.kind === 'refused') {
          await setSlotResolution(db, slot.id, { candidates: [], status: 'placeholder' })
          await setSlotRefusal(db, slot.id, {
            reason: outcome.reason,
            at: new Date().toISOString(),
          })
          refused += 1
        } else if (outcome.kind === 'error') {
          leftovers.push({ id: slot.id, brief: slot.brief, route: slot.route })
        } else {
          const brief = stillBriefOf(slot)
          if (!brief) {
            leftovers.push({ id: slot.id, brief: slot.brief, route: slot.route })
            continue
          }
          // The photographs are not needed to name the candidate: names only.
          let prepared: Awaited<ReturnType<typeof prepareStill>>
          try {
            prepared = await prepareStill(brief, scope, { stored: item.route, namesOnly: true })
          } catch (error) {
            // One image that cannot be named is that slot's instant draw, not a failed step.
            if (!(error instanceof ValidationError)) throw error
            leftovers.push({ id: slot.id, brief: slot.brief, route: slot.route })
            continue
          }
          const candidates = await storeGeneratedStills(
            prepared,
            [
              {
                url: `data:${outcome.mimeType};base64,${outcome.data}`,
                ...STILL_1K,
              },
            ],
            scope,
          )
          const resolution = withChoice(candidates)
          await setSlotResolution(
            db,
            slot.id,
            resolution.status === 'resolved'
              ? { ...resolution, answered: { brief: slot.brief, route: slot.route } }
              : resolution,
          )
          resolved += 1
        }
      }
    } catch (error) {
      // The file is gone: an expired job. Anything else is for the step to retry.
      if (!isFileGone(error)) throw error
    }
  }

  // A slot with no line (dropped, or the job never produced one) has no answer.
  for (const item of row.items) {
    if (seen.has(item.key)) continue
    const slot = await liveSlot(item)
    if (!slot || rowAnswers(slot, slot)) continue
    leftovers.push({ id: slot.id, brief: slot.brief, route: slot.route })
  }

  // What Google charged is worked out before the transaction, which only writes.
  const settled = row.ledgerId !== null && !gone && returned > 0
  const usd = settled ? await returnedCostUsd(row, scope, returned) : 0

  // Exactly one caller owns the outcome; a second one finds it collected. The mark and
  // the ledger move together, so a retry never settles or releases a row twice.
  const owned = await db.transaction(async (tx) => {
    if (!(await markStillBatchCollected(tx, row.id))) return false
    if (!row.ledgerId) return true
    if (gone) {
      await settle(tx, row.ledgerId, Number(row.reservedUsd), { unreconciled: true })
    } else if (returned > 0) {
      await settle(tx, row.ledgerId, usd, { images: returned, refused })
    } else {
      await release(tx, row.ledgerId)
    }
    return true
  })
  if (!owned) return { resolved: 0, refused: 0, leftovers: [] }
  const order = new Map(row.items.map((item, at) => [item.slotId, at]))
  leftovers.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  return { resolved, refused, leftovers }
}
