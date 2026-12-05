import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm'
import type { GutterWarning, NewNotice, NoticeTarget, ShortsCandidate } from '@boom-busters/schemas'
import type { Database } from './client'
import { addNotices } from './notices'
import { chapters, dossiers, projects, scriptEdits, scripts } from './schema'
import type { ChapterRow, EditType, ScriptRow, ScriptStatus } from './schema'

/**
 * Script, chapter and edit-trail queries (build spec sections 5, 7.2, 11.3).
 *
 * `script_edits` is the part that is not merely convenient: spec section 5
 * calls it "the human-curation evidence trail". Every human edit and every
 * regenerate is recorded with what it replaced, so the channel can show that a
 * person shaped the script rather than publishing a model's first draft
 * unread. Nothing writes a chapter without going through a function here that
 * records the change.
 */

export interface ChapterWithWarnings extends ChapterRow {
  warnings: GutterWarning[]
}

export interface ScriptWithChapters {
  script: ScriptRow
  chapters: ChapterWithWarnings[]
}

/**
 * Start a new script version for a project.
 *
 * Versions rather than overwrites: a re-run after a change request must not
 * destroy the script a human already edited, because those edits are the
 * evidence trail.
 */
/**
 * Start a new script version, stamped with the dossier it is about to be
 * written from.
 *
 * The stamp is what makes staleness derivable: re-researching the dossier bumps
 * `dossiers.version`, and every script whose `builtFromDossierVersion` is
 * behind it is, by definition, narration written from research that has since
 * been replaced. Recording it at creation rather than at completion is
 * deliberate — a run that dies halfway still leaves chapters behind, and those
 * chapters came from a knowable dossier.
 */
export async function createScriptVersion(db: Database, projectId: string): Promise<ScriptRow> {
  const [latest] = await db
    .select({ version: scripts.version })
    .from(scripts)
    .where(eq(scripts.projectId, projectId))
    .orderBy(desc(scripts.version))
    .limit(1)

  const [dossier] = await db
    .select({ version: dossiers.version })
    .from(dossiers)
    .where(eq(dossiers.projectId, projectId))
    .limit(1)

  const [row] = await db
    .insert(scripts)
    .values({
      projectId,
      version: (latest?.version ?? 0) + 1,
      status: 'draft',
      ...(dossier ? { builtFromDossierVersion: dossier.version } : {}),
    })
    .returning()

  return row!
}

export async function getLatestScript(
  db: Database,
  projectId: string,
): Promise<ScriptWithChapters | undefined> {
  const [script] = await db
    .select()
    .from(scripts)
    .where(eq(scripts.projectId, projectId))
    .orderBy(desc(scripts.version))
    .limit(1)

  if (!script) return undefined

  const rows = await db
    .select()
    .from(chapters)
    .where(eq(chapters.scriptId, script.id))
    .orderBy(asc(chapters.index))

  return { script, chapters: rows as ChapterWithWarnings[] }
}

export async function saveChapter(
  db: Database,
  input: {
    scriptId: string
    index: number
    title: string
    contentMd: string
    estRuntimeSec: number
  },
): Promise<ChapterRow> {
  const [row] = await db
    .insert(chapters)
    .values(input)
    .onConflictDoUpdate({
      target: [chapters.scriptId, chapters.index],
      set: {
        title: input.title,
        contentMd: input.contentMd,
        estRuntimeSec: input.estRuntimeSec,
        updatedAt: new Date(),
      },
    })
    .returning()

  return row!
}

/**
 * Replace a chapter's text, recording what it replaced.
 *
 * The edit row is written in the same transaction as the change. A trail that
 * can be missing entries for the edits that mattered is not a trail.
 *
 * Undefined when the chapter no longer exists, or, with `expectBefore`, when
 * its stored text is no longer the text expected.
 */
export async function editChapter(
  db: Database,
  input: {
    chapterId: string
    afterText: string
    editType: EditType
    note?: string | null
    estRuntimeSec: number
    /**
     * Save only over this text (Script Studio's recheck, spec 3.4): when the
     * stored text differs, the owner changed the chapter while the review
     * worked on an older copy, so nothing is saved and nothing is recorded.
     */
    expectBefore?: string
  },
): Promise<ChapterRow | undefined> {
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select({ contentMd: chapters.contentMd })
      .from(chapters)
      .where(eq(chapters.id, input.chapterId))
      .limit(1)
      // Held until the save, so no other write lands between the comparison and it.
      .for('update')

    if (!before) return undefined
    // A save that changed nothing is not an edit. Recording it would bury the
    // real edits under autosave noise. Checked before `expectBefore`: a studio
    // save retried after it committed finds its own text stored, and that is
    // a save that landed, not an owner's change.
    if (before.contentMd === input.afterText) {
      const [unchanged] = await tx
        .select()
        .from(chapters)
        .where(eq(chapters.id, input.chapterId))
        .limit(1)
      return unchanged
    }
    if (input.expectBefore !== undefined && before.contentMd !== input.expectBefore) {
      return undefined
    }

    await tx.insert(scriptEdits).values({
      chapterId: input.chapterId,
      beforeText: before.contentMd,
      afterText: input.afterText,
      editType: input.editType,
      note: input.note ?? null,
    })

    const [row] = await tx
      .update(chapters)
      .set({
        contentMd: input.afterText,
        estRuntimeSec: input.estRuntimeSec,
        updatedAt: new Date(),
      })
      .where(eq(chapters.id, input.chapterId))
      .returning()

    return row
  })
}

/** Every edit to a script's chapters, oldest first. */
export async function listScriptEdits(
  db: Database,
  scriptId: string,
): Promise<
  {
    chapterId: string
    editType: EditType
    beforeText: string
    afterText: string
    createdAt: Date
  }[]
> {
  return db
    .select({
      chapterId: scriptEdits.chapterId,
      editType: scriptEdits.editType,
      beforeText: scriptEdits.beforeText,
      afterText: scriptEdits.afterText,
      createdAt: scriptEdits.createdAt,
    })
    .from(scriptEdits)
    .innerJoin(chapters, eq(chapters.id, scriptEdits.chapterId))
    .where(eq(chapters.scriptId, scriptId))
    .orderBy(asc(scriptEdits.createdAt), asc(scriptEdits.id))
}

export async function setChapterWarnings(
  db: Database,
  chapterId: string,
  warnings: readonly GutterWarning[],
): Promise<void> {
  await db
    .update(chapters)
    .set({ warnings: [...warnings], updatedAt: new Date() })
    .where(eq(chapters.id, chapterId))
}

export async function setScriptStatus(
  db: Database,
  scriptId: string,
  status: ScriptStatus,
): Promise<void> {
  await db.update(scripts).set({ status, updatedAt: new Date() }).where(eq(scripts.id, scriptId))
}

/** How long a studio review's mark holds before it reads as a lost run (spec 3.4). */
export const REVIEW_RUNNING_MS = 20 * 60_000

/** Script Studio's review has started on this script (spec 3.4): the editor is busy. */
export async function setReviewStarted(db: Database, scriptId: string): Promise<void> {
  await db.update(scripts).set({ reviewStartedAt: new Date() }).where(eq(scripts.id, scriptId))
}

/**
 * The review is still working (its heartbeat): move the mark forward, but only
 * while it is set. A step in flight when the review was cancelled must not put
 * back a mark the cancel cleared, which would lock the editor and Approve for
 * twenty minutes with nothing running.
 */
export async function touchReviewStarted(db: Database, scriptId: string): Promise<void> {
  await db
    .update(scripts)
    .set({ reviewStartedAt: new Date() })
    .where(and(eq(scripts.id, scriptId), isNotNull(scripts.reviewStartedAt)))
}

/**
 * A studio review finished: its notices are added beside the strip's and the
 * mark is cleared in one transaction. A poll that reads "not running" then
 * refreshes onto the notices, and a retry after a failed write finds neither
 * half done, so it never adds them twice.
 */
export async function finishReview(
  db: Database,
  scriptId: string,
  target: NoticeTarget,
  list: readonly NewNotice[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await addNotices(tx, target, list)
    await tx.update(scripts).set({ reviewStartedAt: null }).where(eq(scripts.id, scriptId))
  })
}

/** The review ended, failed or was cancelled: the editor is free again. */
export async function clearReviewStarted(db: Database, scriptId: string): Promise<void> {
  await db.update(scripts).set({ reviewStartedAt: null }).where(eq(scripts.id, scriptId))
}

/**
 * True while a studio review holds the script: a mark set less than 20
 * minutes ago. An older one is a run that never cleared it (a lost run, a
 * cancel nobody cleaned up after), so it can never lock the editor for good.
 */
export function reviewRunning(
  row: { reviewStartedAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (row.reviewStartedAt === null) return false
  return now.getTime() - row.reviewStartedAt.getTime() < REVIEW_RUNNING_MS
}

/** The first characters of a script's opening chapter, for the research digest. */
const OPENING_CHARS = 300

/**
 * The opening of the channel's approved scripts, newest first, one per project
 * (its newest approved script) and at most `limit`: the first 300 characters of
 * that script's first chapter. A script with an empty opening is skipped.
 * Bounded in SQL, so no chapter body is read whole.
 */
export async function approvedScriptOpenings(
  db: Database,
  channelId: string,
  limit: number,
): Promise<string[]> {
  const newest = db
    .selectDistinctOn([projects.id], {
      opening: sql<string>`left(trim(${chapters.contentMd}), ${OPENING_CHARS})`.as('opening'),
      updatedAt: scripts.updatedAt,
    })
    .from(scripts)
    .innerJoin(projects, eq(projects.id, scripts.projectId))
    .innerJoin(
      chapters,
      and(
        eq(chapters.scriptId, scripts.id),
        eq(
          chapters.index,
          sql`(select min(c.index) from chapters c where c.script_id = ${scripts.id})`,
        ),
      ),
    )
    .where(and(eq(projects.channelId, channelId), eq(scripts.status, 'approved')))
    .orderBy(projects.id, desc(scripts.updatedAt))
    .as('newest')

  const rows = await db
    .select({ opening: newest.opening })
    .from(newest)
    .where(sql`${newest.opening} <> ''`)
    .orderBy(desc(newest.updatedAt))
    .limit(limit)
  return rows.map((row) => row.opening)
}

/** Every warning across a script — the count the gate card shows. */
export function countWarnings(chapters: readonly ChapterWithWarnings[]): number {
  return chapters.reduce((total, chapter) => total + chapter.warnings.length, 0)
}

export async function getChapter(
  db: Database,
  chapterId: string,
): Promise<ChapterWithWarnings | undefined> {
  const [row] = await db.select().from(chapters).where(eq(chapters.id, chapterId)).limit(1)
  return row as ChapterWithWarnings | undefined
}

/** The project a chapter belongs to, for authorising an edit. */
export async function projectIdForChapter(
  db: Database,
  chapterId: string,
): Promise<string | undefined> {
  const [row] = await db
    .select({ projectId: scripts.projectId })
    .from(chapters)
    .innerJoin(scripts, eq(scripts.id, chapters.scriptId))
    .where(eq(chapters.id, chapterId))
    .limit(1)

  return row?.projectId
}

/**
 * Store the Shorts segments the runner marked.
 *
 * Previously the runner generated these, the gate card counted them, and
 * nothing kept them — so Script Studio was handed an empty list and said
 * "None marked in this chapter" beside a gate claiming five. A paid model call
 * was thrown away on every script run.
 */
export async function setShortsCandidates(
  db: Database,
  scriptId: string,
  candidates: readonly ShortsCandidate[],
): Promise<void> {
  await db
    .update(scripts)
    .set({ shortsCandidates: [...candidates], updatedAt: new Date() })
    .where(eq(scripts.id, scriptId))
}

/**
 * Keep the outline the chapters were drafted from.
 *
 * The chapters carry the words; only the outline carries the tension fields
 * (decision 216) that the Shorts marking and the teaser script select by.
 * Both of those can run long after the script run's memory is gone, so the
 * outline has to survive on the row.
 */
export async function setScriptOutline(
  db: Database,
  scriptId: string,
  outline: Record<string, unknown>,
): Promise<void> {
  await db.update(scripts).set({ outline, updatedAt: new Date() }).where(eq(scripts.id, scriptId))
}

/**
 * Put a script's chapters in a new order.
 *
 * Two phases inside one transaction. `(scriptId, index)` is unique, so writing
 * the final indexes directly collides the moment two chapters swap: the first
 * update lands on an index the second still holds. Parking everything at
 * negative indexes first vacates the range, and negatives can never collide
 * with a real index because the column is only ever written as 0 or greater.
 *
 * `claim_refs` are untouched. They key on `chapterId` and a sentence hash,
 * neither of which reordering changes — an earlier note in PROGRESS.md
 * claimed otherwise and was wrong.
 *
 * What reordering *does* invalidate is the prose. Chapters were drafted
 * sequentially, each seamed onto the tail of the one before, so a moved
 * chapter opens by referring to something the audience has not met yet. That
 * is the caller's problem to surface, not something to silently repair.
 */
export async function reorderChapters(
  db: Database,
  scriptId: string,
  orderedChapterIds: readonly string[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const existing = await db
    .select({ id: chapters.id })
    .from(chapters)
    .where(eq(chapters.scriptId, scriptId))

  const known = new Set(existing.map((row) => row.id))

  if (orderedChapterIds.length !== known.size) {
    return {
      ok: false,
      error: `Expected ${known.size} chapters in the new order, got ${orderedChapterIds.length}.`,
    }
  }
  if (new Set(orderedChapterIds).size !== orderedChapterIds.length) {
    return { ok: false, error: 'The new order lists the same chapter twice.' }
  }
  if (orderedChapterIds.some((id) => !known.has(id))) {
    return { ok: false, error: 'The new order names a chapter from another script.' }
  }

  await db.transaction(async (tx) => {
    for (const [position, id] of orderedChapterIds.entries()) {
      await tx
        .update(chapters)
        .set({ index: -(position + 1) })
        .where(eq(chapters.id, id))
    }
    for (const [position, id] of orderedChapterIds.entries()) {
      await tx
        .update(chapters)
        .set({ index: position, updatedAt: new Date() })
        .where(eq(chapters.id, id))
    }
  })

  return { ok: true }
}
