import { createHash } from 'node:crypto'
import { and, asc, eq, gte, inArray, isNotNull, notInArray, sql } from 'drizzle-orm'
import { rightsGaps, uploadLacksRights } from '@boom-busters/schemas'
import type {
  ClipSound,
  FootageRights,
  ShotBrief,
  ShotSlotStatus,
  ShotSlotType,
  SlotCandidate,
  SlotJob,
  SlotRefusal,
  SlotDraftState,
  StillRoute,
} from '@boom-busters/schemas'
import type { Database } from './client'
import { assets, chapters, projects, shotSlots } from './schema'
import type { AssetRow, ShotSlotRow } from './schema'

/**
 * Shot-slot and asset queries (build spec sections 5 and 7.4).
 *
 * Two rules this module holds:
 *
 * **The board is replaced, never patched, by a re-run.** A shot list is one
 * coherent plan over one script; `replaceShotList` swaps the whole board in a
 * transaction so a failed re-run can never leave half of yesterday's plan
 * interleaved with half of today's.
 *
 * **Which candidate is chosen lives in the candidates jsonb.** A chosen stock
 * candidate has no bytes in our storage yet — media never streams through the
 * app layer, so stock is materialised by the render side in M6 — and
 * `chosenAssetId` therefore points at an `assets` row only when the choice
 * already holds bytes (generated stills, uploads). One writer,
 * `chooseSlotCandidate`, keeps the flag, the status and the asset pointer in
 * step.
 */

/**
 * The no-waste guard's fingerprint (staged-visuals design 2026-08-26), over
 * the brief AND the route it generates on (decision 264).
 *
 * The route is in here because changing the model is a reason to re-buy a
 * shot, and it is the only such reason that does not touch the brief. Left
 * out, the owner picks a different model on the board, presses Fetch
 * visuals, and the pass skips the slot as already resolved.
 *
 * A slot with no route hashes exactly as it did before this existed, so
 * every stamp already in the database stays valid and no live board
 * suddenly owes work for every slot it holds.
 *
 * Key order does not count (decision 323). Postgres jsonb stores keys in its
 * own order, and Inngest hands step data back with them sorted, so the
 * visuals runner stamped every slot it fetched from a sorted copy of the
 * brief that never matched the stored row. Every one of those slots looked
 * owed forever, and the next fetch pass bought it again. Hashing the
 * key-sorted form makes those stamps valid as they stand.
 */
export function shotBriefHash(brief: unknown, route?: unknown): string {
  return digest(sortKeys(route ? { brief, route } : brief))
}

/**
 * The order-sensitive stamp every row written before decision 323 holds,
 * still honoured so that no slot stamped in the row's own order is owed.
 */
function legacyShotBriefHash(brief: unknown, route?: unknown): string {
  return digest(route ? { brief, route } : brief)
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, sortKeys(record[key])]),
    )
  }
  return value
}

/**
 * Whether a fetch pass owes this slot work: not resolved, or resolved for an
 * older brief or route. A linked slot (decision 261) shows another slot's
 * shot and is never owed one, whatever its status or hash say.
 */
export function slotNeedsResolution(slot: {
  status: ShotSlotStatus
  brief: unknown
  resolvedBriefHash: string | null
  reuseOfSlotId?: string | null | undefined
  route?: unknown
}): boolean {
  if (slot.reuseOfSlotId) return false
  if (slot.status !== 'resolved' || slot.resolvedBriefHash === null) return true
  return (
    slot.resolvedBriefHash !== shotBriefHash(slot.brief, slot.route) &&
    slot.resolvedBriefHash !== legacyShotBriefHash(slot.brief, slot.route)
  )
}

export interface NewShotSlot {
  chapterId: string
  index: number
  type: ShotSlotType
  brief: ShotBrief
  startMs: number
  durationMs: number
}

/** A slot with the chapter facts every screen needs alongside it. */
export interface ShotSlotWithChapter extends ShotSlotRow {
  chapterIndex: number
  chapterTitle: string
}

export async function replaceShotList(
  db: Database,
  projectId: string,
  slots: readonly NewShotSlot[],
  /**
   * Chapters whose stored slots stay exactly as they are (2026-12-17): a
   * re-plan that left a chapter's narration uncovered keeps that chapter's
   * old shots. The caller leaves those chapters out of `slots`.
   */
  options: { keepChapterIds?: readonly string[] } = {},
): Promise<void> {
  const keep = options.keepChapterIds ?? []
  await db.transaction(async (tx) => {
    // Two writers of one board queue on the project row rather than both
    // deleting before either inserts, which ends in a duplicate (chapter,
    // index) for the second. The delete after the lock reads what the first
    // writer committed.
    await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .for('update')
    await tx
      .delete(shotSlots)
      .where(
        keep.length === 0
          ? eq(shotSlots.projectId, projectId)
          : and(eq(shotSlots.projectId, projectId), notInArray(shotSlots.chapterId, [...keep])),
      )
    if (slots.length === 0) return
    await tx.insert(shotSlots).values(
      slots.map((slot) => ({
        projectId,
        chapterId: slot.chapterId,
        index: slot.index,
        type: slot.type,
        brief: slot.brief as unknown as Record<string, unknown>,
        startMs: slot.startMs,
        durationMs: slot.durationMs,
      })),
    )
  })
}

/**
 * The graphics sweep's write (decision 510): each designed brief onto the
 * slot the saved plan holds at its chapter and index, only while that slot
 * still holds exactly the brief that was planned there (jsonb equality, so
 * key order does not matter). `planned` and `designed` are the same rows in
 * the same order, before and after the designer. So a run parked on the plan
 * before the sweep existed, which replays this write over a plan it stored
 * already designed, changes nothing; nor does a slot the producer has since
 * redesigned, retyped or moved with a stretch re-plan; and a retried step
 * never writes twice. Rows with no design outcome are skipped. Returns how
 * many slots it wrote.
 */
export async function fillPlannedDesigns(
  db: Database,
  projectId: string,
  planned: readonly Pick<NewShotSlot, 'chapterId' | 'index' | 'type' | 'brief'>[],
  designed: readonly Pick<NewShotSlot, 'brief'>[],
): Promise<number> {
  if (planned.length !== designed.length) {
    throw new Error(
      `fillPlannedDesigns: ${planned.length} planned rows, ${designed.length} designed`,
    )
  }
  const writes = planned.flatMap((row, position) => {
    const brief = designed[position]!.brief as unknown as Record<string, unknown>
    const outcome = brief['code'] !== undefined || brief['designIssue'] !== undefined
    return outcome ? [{ row, brief }] : []
  })
  if (writes.length === 0) return 0
  return db.transaction(async (tx) => {
    let written = 0
    for (const { row, brief } of writes) {
      const updated = await tx
        .update(shotSlots)
        .set({ brief, updatedAt: sql`now()` })
        .where(
          and(
            eq(shotSlots.projectId, projectId),
            eq(shotSlots.chapterId, row.chapterId),
            eq(shotSlots.index, row.index),
            eq(shotSlots.type, row.type),
            sql`${shotSlots.brief} = ${JSON.stringify(row.brief)}::jsonb`,
          ),
        )
        .returning({ id: shotSlots.id })
      written += updated.length
    }
    return written
  })
}

/**
 * Whether a slot still holds the brief the plan wrote for it (decision 517):
 * the same jsonb equality `fillPlannedDesigns` writes under. False when the
 * brief was designed, stopped or edited since, or the slot is gone.
 */
export async function slotHoldsPlannedBrief(
  db: Database,
  projectId: string,
  row: Pick<NewShotSlot, 'chapterId' | 'index' | 'type' | 'brief'>,
): Promise<boolean> {
  const found = await db
    .select({ id: shotSlots.id })
    .from(shotSlots)
    .where(
      and(
        eq(shotSlots.projectId, projectId),
        eq(shotSlots.chapterId, row.chapterId),
        eq(shotSlots.index, row.index),
        eq(shotSlots.type, row.type),
        sql`${shotSlots.brief} = ${JSON.stringify(row.brief)}::jsonb`,
      ),
    )
    .limit(1)
  return found.length > 0
}

/**
 * Give every graphic and chart that no run will now design its reason
 * (decision 510): one with no `code`, no `designIssue` and no pre-289 `scene`.
 * The visuals run calls it when it fails and again as its fetch pass starts,
 * so a sweep that died part-way never leaves a card saying "Being designed"
 * with nothing designing it. Returns how many it marked.
 *
 * `createdSince` limits it to slots created at or after that time (decision
 * 529): a failed re-plan marks only the plan it saved itself, never an older
 * plan's slot that another job is still designing.
 */
export async function markUndesignedGraphics(
  db: Database,
  projectId: string,
  issue: string,
  options: { createdSince?: Date } = {},
): Promise<number> {
  const marked = await db
    .update(shotSlots)
    .set({
      brief: sql`${shotSlots.brief} || jsonb_build_object('designIssue', ${issue}::text)`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(shotSlots.projectId, projectId),
        inArray(shotSlots.type, ['graphic', 'chart']),
        sql`${shotSlots.brief} -> 'code' IS NULL`,
        sql`${shotSlots.brief} -> 'designIssue' IS NULL`,
        sql`${shotSlots.brief} -> 'scene' IS NULL`,
        options.createdSince ? gte(shotSlots.createdAt, options.createdSince) : undefined,
      ),
    )
    .returning({ id: shotSlots.id })
  return marked.length
}

/**
 * Write a stretch over the old rows (the stretch re-plan design): delete
 * `removeIds`, insert `rows` in their place and renumber the chapter by
 * position, in one transaction, so a Stop or a failed write never leaves half
 * a stretch on the board.
 *
 * Throws, writing nothing, when a removed row is missing, belongs to another
 * project or chapter, or no longer carries this job's stamp (a Stop or another
 * job got there first). A row that borrowed from a removed one loses its link
 * to the `ON DELETE SET NULL` and keeps its candidates. Returns the new rows'
 * ids in input order.
 *
 * The order is by position, never by stored `startMs`: a voice retake moves
 * the clock without re-anchoring stored times, so survivors (old clock) and
 * new rows (current clock) could interleave and reorder shots outside the
 * selection. Survivors before the first removed row keep their old order,
 * then the new rows in input order, then the remaining survivors. With
 * nothing removed the new rows go last. Renumbering goes through negative
 * indexes so `shot_slots_chapter_index_key` never sees two rows on one index
 * mid-write.
 */
export async function replaceStretch(
  db: Database,
  input: {
    projectId: string
    chapterId: string
    removeIds: readonly string[]
    rows: readonly NewShotSlot[]
    jobId: string
  },
): Promise<string[]> {
  const { projectId, chapterId, removeIds, rows, jobId } = input
  const ids = await db.transaction(async (tx) => {
    // Where the new rows go: the old index of the first removed row.
    let insertAt = Number.POSITIVE_INFINITY
    if (removeIds.length > 0) {
      const held = await tx
        .select({
          id: shotSlots.id,
          projectId: shotSlots.projectId,
          chapterId: shotSlots.chapterId,
          index: shotSlots.index,
          stamped: sql<boolean>`${shotSlots.pendingJob}->>'jobId' = ${jobId}`,
        })
        .from(shotSlots)
        .where(inArray(shotSlots.id, [...removeIds]))
        .for('update')
      const byId = new Map(held.map((row) => [row.id, row]))
      for (const id of removeIds) {
        const row = byId.get(id)
        if (!row) throw new Error(`replaceStretch: slot ${id} no longer exists`)
        if (row.projectId !== projectId || row.chapterId !== chapterId) {
          throw new Error(`replaceStretch: slot ${id} is not in this project and chapter`)
        }
        if (!row.stamped) {
          throw new Error(`replaceStretch: slot ${id} no longer carries this stretch stamp`)
        }
        insertAt = Math.min(insertAt, row.index)
      }
      await tx.delete(shotSlots).where(inArray(shotSlots.id, [...removeIds]))
    }

    // Park the new rows on distinct negative indexes below any the renumber uses.
    const inserted =
      rows.length === 0
        ? []
        : await tx
            .insert(shotSlots)
            .values(
              rows.map((slot, at) => ({
                projectId,
                chapterId,
                index: -1_000_000 + at,
                type: slot.type,
                brief: slot.brief as unknown as Record<string, unknown>,
                startMs: slot.startMs,
                durationMs: slot.durationMs,
              })),
            )
            .returning({ id: shotSlots.id, index: shotSlots.index })
    const newIds = inserted
      .slice()
      .sort((x, y) => x.index - y.index)
      .map((row) => row.id)
    const fresh = new Set(newIds)

    const survivors = (
      await tx
        .select({ id: shotSlots.id, index: shotSlots.index })
        .from(shotSlots)
        .where(eq(shotSlots.chapterId, chapterId))
    )
      .filter((row) => !fresh.has(row.id))
      .sort((x, y) => x.index - y.index)
    const order = [
      ...survivors.filter((row) => row.index < insertAt),
      ...newIds.map((id) => ({ id })),
      ...survivors.filter((row) => row.index >= insertAt),
    ]
    for (const [at, row] of order.entries()) {
      await tx
        .update(shotSlots)
        .set({ index: -(at + 1) })
        .where(eq(shotSlots.id, row.id))
    }
    for (const [at, row] of order.entries()) {
      await tx.update(shotSlots).set({ index: at }).where(eq(shotSlots.id, row.id))
    }
    return newIds
  })
  await touchProject(db, projectId)
  return ids
}

/** The whole board, in script order. */
export async function listShotSlots(
  db: Database,
  projectId: string,
): Promise<ShotSlotWithChapter[]> {
  const rows = await db
    .select({
      slot: shotSlots,
      chapterIndex: chapters.index,
      chapterTitle: chapters.title,
    })
    .from(shotSlots)
    .innerJoin(chapters, eq(shotSlots.chapterId, chapters.id))
    .where(eq(shotSlots.projectId, projectId))
    .orderBy(asc(chapters.index), asc(shotSlots.index))

  return rows.map((row) => ({
    ...row.slot,
    chapterIndex: row.chapterIndex,
    chapterTitle: row.chapterTitle,
  }))
}

export async function getShotSlot(db: Database, id: string): Promise<ShotSlotRow | undefined> {
  const [row] = await db.select().from(shotSlots).where(eq(shotSlots.id, id)).limit(1)
  return row
}

/**
 * A brief edit re-opens the slot: whatever was fetched was fetched for the
 * OLD brief, so the status drops back to `unresolved` until a re-fetch
 * resolves it again. The stale candidates stay visible in the meantime (a
 * board that blanks while re-fetching reads as data loss). A linked slot
 * keeps its status (decision 261): the words changed, the picture is another
 * slot's and did not.
 */
export async function updateSlotBrief(
  db: Database,
  slotId: string,
  brief: ShotBrief,
): Promise<void> {
  await db
    .update(shotSlots)
    .set({
      brief: brief as unknown as Record<string, unknown>,
      status: sql`CASE WHEN ${shotSlots.reuseOfSlotId} IS NULL THEN 'unresolved' ELSE ${shotSlots.status} END`,
      // A new brief is a new question; an old refusal no longer applies.
      refusal: null,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
}

/**
 * Set or clear the route one slot generates on (decision 264). It does not
 * touch status: the hash covers the route, so the next pass sees that the
 * slot owes work without anything else being written.
 */
export async function setSlotRoute(
  db: Database,
  slotId: string,
  route: StillRoute | null,
): Promise<void> {
  await db
    .update(shotSlots)
    .set({ route: route as Record<string, unknown> | null, updatedAt: new Date() })
    .where(eq(shotSlots.id, slotId))
}

/**
 * What a resolution pass concluded for one slot — candidates (already scored
 * and ordered), the status that follows, the chosen asset when the top
 * candidate already holds bytes, and, on a resolved outcome, the brief and
 * route those candidates were generated against.
 */
export type SlotResolutionOutcome =
  | {
      status: 'resolved'
      candidates: readonly SlotCandidate[]
      chosenAssetId?: string | null
      /** The slot as the caller read it when it began the work. */
      answered: { brief: unknown; route: unknown }
    }
  | {
      status: Exclude<ShotSlotStatus, 'resolved'>
      candidates: readonly SlotCandidate[]
      chosenAssetId?: string | null
      answered?: never
    }

export async function setSlotResolution(
  db: Database,
  slotId: string,
  outcome: SlotResolutionOutcome,
): Promise<void> {
  /**
   * Every stamp for a generated or fetched slot is computed here (decision
   * 264), so one author writes them and the hash covers the route as well
   * as the brief. The reuse paths (`linkSlotReuse`, `copyReusedShots`)
   * stamp their own rows, from the row, because a reuse row answers
   * another slot's shot rather than a generation of its own.
   *
   * Computing it in one place closed two leaks. `slot-refetcher` and
   * `stock-ingest` passed no hash at all, so the first left a slot it had
   * just paid for still owing work, and the second wiped the stamp the
   * fan-out had written; in both cases the next Fetch pass re-bought what
   * was already bought.
   *
   * `answered` is required rather than re-read from the row because the row
   * may have moved on: a brief or route edited while the candidates were
   * being fetched would be stamped as answered by work that never saw it.
   * A required field on the resolved outcome is the one form of this a
   * caller cannot forget.
   */
  const resolvedBriefHash =
    outcome.status === 'resolved'
      ? shotBriefHash(outcome.answered.brief, outcome.answered.route)
      : null
  await db
    .update(shotSlots)
    .set({
      candidates: outcome.candidates as unknown as Record<string, unknown>[],
      status: outcome.status,
      chosenAssetId: outcome.chosenAssetId ?? null,
      resolvedBriefHash,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
}

/**
 * Re-type a slot (staged-visuals design): the type column and the brief move
 * together, the old type's candidates clear — they were fetched for a
 * different kind of shot — and the slot returns to `unresolved` with no
 * resolution fingerprint, so the next fetch pass owes it work.
 */
export async function retypeShotSlot(
  db: Database,
  slotId: string,
  type: ShotSlotType,
  brief: ShotBrief,
): Promise<void> {
  await db
    .update(shotSlots)
    .set({
      type,
      brief: brief as unknown as Record<string, unknown>,
      candidates: [] as unknown as Record<string, unknown>[],
      status: 'unresolved',
      chosenAssetId: null,
      resolvedBriefHash: null,
      // Whatever re-type was pending, this write is its answer.
      retype: null,
      refusal: null,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
}

/**
 * Stamp or clear an image model's refusal (decision 252). Written by the
 * resolvers when a generator declines the prompt; cleared by any brief write
 * (`updateSlotBrief`, `retypeShotSlot`), because the refusal was of a prompt
 * that no longer exists.
 */
export async function setSlotRefusal(
  db: Database,
  slotId: string,
  refusal: SlotRefusal | null,
): Promise<void> {
  await db
    .update(shotSlots)
    .set({
      refusal: refusal as unknown as Record<string, unknown> | null,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
}

/**
 * Stamp or clear a model-assisted re-type's visible state. `drafting` goes on
 * when the button sends the event; the slot-retyper replaces it with the
 * outcome — cleared by `retypeShotSlot` on success, `refused` (with the
 * model's reason) when the conversion cannot honestly happen.
 */
export async function setSlotRetype(
  db: Database,
  slotId: string,
  state: SlotDraftState | null,
): Promise<void> {
  await db
    .update(shotSlots)
    .set({
      retype: state as unknown as Record<string, unknown> | null,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
}

/**
 * Stamp or clear a slot's background job (decision 286). The action writes it
 * before it sends the event, so the refresh the button triggers already says
 * the job is running; it writes null back if the send fails.
 */
export async function setSlotJob(db: Database, slotId: string, job: SlotJob | null): Promise<void> {
  const [row] = await db
    .update(shotSlots)
    .set({ pendingJob: job as unknown as Record<string, unknown> | null, updatedAt: sql`now()` })
    .where(eq(shotSlots.id, slotId))
    .returning({ projectId: shotSlots.projectId })
  if (row) await touchProject(db, row.projectId)
}

/**
 * Move the project's pulse. The page polls `projects.updated_at` and the run
 * mirror, never the slot rows, so a slot stamp that came or went would
 * otherwise leave an open board saying the old thing (decision 286).
 */
async function touchProject(db: Database, projectId: string): Promise<void> {
  await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, projectId))
}

/**
 * The job's own release: clears the stamp only while it is still this job's,
 * so a run that finishes after a newer press leaves the newer stamp alone.
 * Returns whether it cleared anything.
 */
export async function releaseSlotJob(
  db: Database,
  slotId: string,
  jobId: string,
): Promise<boolean> {
  const cleared = await db
    .update(shotSlots)
    .set({ pendingJob: null, updatedAt: sql`now()` })
    .where(and(eq(shotSlots.id, slotId), sql`${shotSlots.pendingJob}->>'jobId' = ${jobId}`))
    .returning({ projectId: shotSlots.projectId })
  const [row] = cleared
  if (row) await touchProject(db, row.projectId)
  return row !== undefined
}

/**
 * Stop's sweep (decision 286). `project/cancelled` cancels the side jobs
 * without running their `onFailure`, so nothing else would clear what they
 * stamped: every slot job, the project's plan job, and a re-type or re-brief
 * still marked in flight. A refused re-type, a re-brief refusal and a Fix
 * note are answers, not jobs, and stay.
 */
export async function clearProjectJobs(db: Database, projectId: string): Promise<void> {
  await db
    .update(shotSlots)
    .set({ pendingJob: null, updatedAt: sql`now()` })
    .where(and(eq(shotSlots.projectId, projectId), isNotNull(shotSlots.pendingJob)))
  await db
    .update(shotSlots)
    .set({ retype: null, updatedAt: sql`now()` })
    .where(
      and(
        eq(shotSlots.projectId, projectId),
        inArray(sql`${shotSlots.retype}->>'state'`, ['drafting', 'rebriefing']),
      ),
    )
  await db
    .update(projects)
    .set({ visualsJob: null, updatedAt: new Date() })
    .where(eq(projects.id, projectId))
}

/**
 * The human swaps the choice on the board. One statement over the jsonb:
 * the named candidate gains `chosen`, every other loses it, and the slot is
 * resolved. `chosenAssetId` follows the candidate's `assetId` when it has
 * one and clears when it does not.
 */
export async function chooseSlotCandidate(
  db: Database,
  slotId: string,
  candidateId: string,
): Promise<ShotSlotRow | undefined> {
  const slot = await getShotSlot(db, slotId)
  if (!slot) return undefined

  const candidates = slot.candidates as unknown as SlotCandidate[]
  if (!candidates.some((candidate) => candidate.id === candidateId)) return undefined

  const updated = candidates.map((candidate) => {
    const { chosen: _chosen, ...rest } = candidate
    return candidate.id === candidateId ? { ...rest, chosen: true } : rest
  })
  const chosenAssetId =
    candidates.find((candidate) => candidate.id === candidateId)?.assetId ?? null

  const [row] = await db
    .update(shotSlots)
    .set({
      candidates: updated as unknown as Record<string, unknown>[],
      status: 'resolved',
      chosenAssetId,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
    .returning()

  return row
}

/** What an upload's card records: whose it is, and the stretch that is heard. */
export interface UploadDetails {
  rights: FootageRights
  /** Null takes the clip's own sound off again. */
  sound: ClipSound | null
}

/**
 * Record an upload's rights and its sound (decision 573). The rights belong
 * to the file, so every other slot of the film that shows the same upload
 * takes them where it has none of its own, and a copy always follows. The
 * sound belongs to this slot alone.
 */
export async function saveUploadDetails(
  db: Database,
  slotId: string,
  candidateId: string,
  details: UploadDetails,
): Promise<ShotSlotRow | undefined> {
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ projectId: shotSlots.projectId })
      .from(shotSlots)
      .where(eq(shotSlots.id, slotId))
    if (!found) return undefined
    // The film's slots are locked in one go and in one order, so two saves from
    // two tabs queue instead of each holding what the other waits for.
    const slots = await tx
      .select()
      .from(shotSlots)
      .where(eq(shotSlots.projectId, found.projectId))
      .orderBy(asc(shotSlots.id))
      .for('update')
    const slot = slots.find((row) => row.id === slotId)
    if (!slot) return undefined
    const own = slot.candidates as unknown as SlotCandidate[]
    if (!own.some((entry) => entry.id === candidateId && entry.provider === 'upload')) {
      return undefined
    }

    const write = async (id: string, candidates: SlotCandidate[]) => {
      const [row] = await tx
        .update(shotSlots)
        .set({
          candidates: candidates as unknown as Record<string, unknown>[],
          updatedAt: sql`now()`,
        })
        .where(eq(shotSlots.id, id))
        .returning()
      return row
    }

    for (const other of slots) {
      if (other.id === slotId) continue
      const held = other.candidates as unknown as SlotCandidate[]
      const follows = (entry: SlotCandidate) =>
        entry.id === candidateId &&
        entry.provider === 'upload' &&
        (entry.reusedFrom?.slotId === slotId || rightsGaps(entry.rights).length > 0)
      if (!held.some(follows)) continue
      await write(
        other.id,
        held.map((entry) => (follows(entry) ? { ...entry, rights: details.rights } : entry)),
      )
    }

    return write(
      slotId,
      own.map((entry) => {
        if (entry.id !== candidateId) return entry
        const { sound: _sound, ...rest } = entry
        return {
          ...rest,
          rights: details.rights,
          ...(details.sound ? { sound: details.sound } : {}),
        }
      }),
    )
  })
}

// ---------------------------------------------------------------------------
// Reusing a shot (decision 261)
// ---------------------------------------------------------------------------

/**
 * The copy a dependant holds: the source's candidate, chosen, stamped with
 * where it came from and who it depicts. Its id is kept, so the strip and the
 * lightbox treat it like any other candidate; its score is dropped, because
 * it was judged against the source's brief, not this one's.
 */
function reusedCandidate(source: ShotSlotRow, candidate: SlotCandidate): SlotCandidate {
  const brief = source.brief as { type?: string; depicts?: string[] }
  const depicts =
    (brief.type === 'still' || brief.type === 'hero') && brief.depicts && brief.depicts.length > 0
      ? brief.depicts
      : undefined
  // Its sound stays behind as well (decision 573): a clip is heard once.
  const { chosen: _chosen, score: _score, scoreReason: _reason, sound: _sound, ...rest } = candidate
  return {
    ...rest,
    chosen: true,
    reusedFrom: { slotId: source.id, ...(depicts ? { depicts } : {}) },
  }
}

export interface LinkOutcome {
  copied: boolean
}

/**
 * Point a slot at another slot's shot. When `candidateId` names a candidate
 * the source holds, it is copied now and the slot is resolved for its own
 * brief; otherwise the link alone is recorded and `copyReusedShots` fills it
 * after the fetch pass. Callers check the rules (types, chains, same project)
 * first; this only writes. Null when the slot, the source or the named
 * candidate no longer exists.
 */
export async function linkSlotReuse(
  db: Database,
  slotId: string,
  sourceId: string,
  candidateId?: string,
): Promise<LinkOutcome | null> {
  const [slot, source] = await Promise.all([getShotSlot(db, slotId), getShotSlot(db, sourceId)])
  if (!slot || !source) return null
  const held = source.candidates as unknown as SlotCandidate[]
  const picked =
    candidateId === undefined ? undefined : held.find((candidate) => candidate.id === candidateId)
  if (candidateId !== undefined && !picked) return null

  await db
    .update(shotSlots)
    .set({
      reuseOfSlotId: sourceId,
      ...(picked
        ? {
            candidates: [reusedCandidate(source, picked)] as unknown as Record<string, unknown>[],
            status: 'resolved' as const,
            chosenAssetId: picked.assetId ?? null,
            resolvedBriefHash: shotBriefHash(slot.brief, slot.route),
          }
        : {
            candidates: [] as unknown as Record<string, unknown>[],
            status: 'unresolved' as const,
            chosenAssetId: null,
            resolvedBriefHash: null,
          }),
      refusal: null,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))

  return { copied: picked !== undefined }
}

/**
 * After the fetch pass: every linked slot that holds no copy yet takes its
 * source's chosen candidate, or becomes a placeholder when the source has
 * none. Idempotent: a dependant already copied from its source is left
 * alone, so a re-run of the pass never overwrites a choice made since.
 *
 * Passes repeat while a fill makes another possible: the action layer
 * refuses chains, but the write must be right whatever order rows arrive
 * in, so a dependant whose source was itself filled this pass is filled on
 * the next. Only when a pass copies nothing do the unfilled rows become
 * placeholders.
 */
export async function copyReusedShots(
  db: Database,
  projectId: string,
): Promise<{ copied: number; placeholders: number }> {
  let copied = 0
  let placeholders = 0

  for (;;) {
    const rows = await db.select().from(shotSlots).where(eq(shotSlots.projectId, projectId))
    const byId = new Map(rows.map((row) => [row.id, row]))
    const pending = rows.filter((row) => {
      if (!row.reuseOfSlotId) return false
      const held = row.candidates as unknown as SlotCandidate[]
      return !held.some((candidate) => candidate.reusedFrom?.slotId === row.reuseOfSlotId)
    })
    if (pending.length === 0) break

    let filled = 0
    for (const row of pending) {
      const source = byId.get(row.reuseOfSlotId!)
      const chosen = source
        ? (source.candidates as unknown as SlotCandidate[]).find((candidate) => candidate.chosen)
        : undefined
      if (!source || !chosen) continue
      await db
        .update(shotSlots)
        .set({
          candidates: [reusedCandidate(source, chosen)] as unknown as Record<string, unknown>[],
          status: 'resolved',
          chosenAssetId: chosen.assetId ?? null,
          resolvedBriefHash: shotBriefHash(row.brief, row.route),
          updatedAt: sql`now()`,
        })
        .where(eq(shotSlots.id, row.id))
      copied += 1
      filled += 1
    }

    if (filled === 0) {
      for (const row of pending) {
        await db
          .update(shotSlots)
          .set({
            candidates: [] as unknown as Record<string, unknown>[],
            status: 'placeholder',
            chosenAssetId: null,
            resolvedBriefHash: null,
            updatedAt: sql`now()`,
          })
          .where(eq(shotSlots.id, row.id))
        placeholders += 1
      }
      break
    }
  }

  return { copied, placeholders }
}

/** The slots that show this slot's shot (decision 261): its dependants, in any order. */
export async function listSlotDependants(db: Database, slotId: string): Promise<ShotSlotRow[]> {
  return db.select().from(shotSlots).where(eq(shotSlots.reuseOfSlotId, slotId))
}

/**
 * Give a linked slot its own shot again: the link, the copy, the chosen
 * asset and the fingerprint all go, and the next fetch pass owes it work.
 */
export async function unlinkSlotReuse(db: Database, slotId: string): Promise<void> {
  await db
    .update(shotSlots)
    .set({
      reuseOfSlotId: null,
      candidates: [] as unknown as Record<string, unknown>[],
      status: 'unresolved',
      chosenAssetId: null,
      resolvedBriefHash: null,
      updatedAt: sql`now()`,
    })
    .where(eq(shotSlots.id, slotId))
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export interface UpsertAssetInput {
  kind: 'image' | 'video'
  r2Key: string
  sourceUrl?: string
  licence: string
  contentHash: string
  width?: number
  height?: number
  durationMs?: number
  attributionText?: string
}

/**
 * Insert an asset, or hand back the one already holding these bytes.
 * `contentHash` is the dedupe key (spec section 5): the same generated frame
 * stored twice would be two R2 objects claiming to be the source of truth.
 */
export async function upsertAssetByHash(db: Database, input: UpsertAssetInput): Promise<AssetRow> {
  const [row] = await db
    .insert(assets)
    .values({
      kind: input.kind,
      r2Key: input.r2Key,
      sourceUrl: input.sourceUrl ?? null,
      licence: input.licence,
      contentHash: input.contentHash,
      width: input.width ?? null,
      height: input.height ?? null,
      durationMs: input.durationMs ?? null,
      attributionText: input.attributionText ?? null,
    })
    .onConflictDoUpdate({
      target: assets.contentHash,
      // Stills, stock and plates are shared by every channel: the shared-row hash index.
      targetWhere: sql`channel_id is null`,
      // The bytes are identical by definition; the metadata may have improved.
      set: {
        licence: input.licence,
        attributionText: input.attributionText ?? null,
        updatedAt: sql`now()`,
      },
    })
    .returning()

  return row!
}

export async function getAsset(db: Database, id: string): Promise<AssetRow | undefined> {
  const [row] = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  return row
}

/** The counts behind the gate card, without loading every brief. */
export async function shotSlotStatuses(
  db: Database,
  projectId: string,
): Promise<{ status: ShotSlotStatus; rightsMissing: boolean }[]> {
  const rows = await db
    .select({ status: shotSlots.status, candidates: shotSlots.candidates })
    .from(shotSlots)
    .where(eq(shotSlots.projectId, projectId))
  return rows.map((row) => ({
    status: row.status,
    rightsMissing: uploadLacksRights(row.candidates as unknown as SlotCandidate[]),
  }))
}
