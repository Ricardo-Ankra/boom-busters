import { desc, eq } from 'drizzle-orm'
import { ensureFirstChannel } from './channels'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createCase, truncateCases } from './cases'
import { createDb } from './client'
import { listProjectNotices } from './notices'
import { createProjectFromCase } from './projects'
import { scriptEdits, scripts } from './schema'
import {
  clearReviewStarted,
  countWarnings,
  createScriptVersion,
  editChapter,
  finishReview,
  getLatestScript,
  listScriptEdits,
  projectIdForChapter,
  reorderChapters,
  reviewRunning,
  saveChapter,
  setChapterWarnings,
  setReviewStarted,
  setScriptStatus,
  setShortsCandidates,
  touchReviewStarted,
} from './scripts'
import { requireTestDatabase } from './test-database'

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('scripts and the edit trail', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  let projectId = ''
  let scriptId = ''

  const editsFor = (chapterId: string) =>
    db
      .select()
      .from(scriptEdits)
      .where(eq(scriptEdits.chapterId, chapterId))
      .orderBy(desc(scriptEdits.createdAt))

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  beforeEach(async () => {
    await truncateCases(db)
    const source = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Enron',
      category: 'collapse',
    })
    const project = await createProjectFromCase(db, { caseId: source.id, title: 'Enron' })
    projectId = project.id
    scriptId = (await createScriptVersion(db, projectId)).id
  })

  it('numbers versions from one', async () => {
    expect((await getLatestScript(db, projectId))?.script.version).toBe(1)
  })

  it('starts a new version rather than overwriting the last', async () => {
    // The previous version holds edits a human made; destroying it destroys
    // the evidence trail.
    const second = await createScriptVersion(db, projectId)

    expect(second.version).toBe(2)
    expect((await getLatestScript(db, projectId))?.script.id).toBe(second.id)
  })

  it('keeps chapters in outline order', async () => {
    await saveChapter(db, { scriptId, index: 1, title: 'Two', contentMd: 'b', estRuntimeSec: 1 })
    await saveChapter(db, { scriptId, index: 0, title: 'One', contentMd: 'a', estRuntimeSec: 1 })

    expect((await getLatestScript(db, projectId))?.chapters.map((c) => c.title)).toEqual([
      'One',
      'Two',
    ])
  })

  it('re-drafting a chapter replaces it rather than duplicating the index', async () => {
    await saveChapter(db, { scriptId, index: 0, title: 'One', contentMd: 'a', estRuntimeSec: 1 })
    await saveChapter(db, { scriptId, index: 0, title: 'One', contentMd: 'b', estRuntimeSec: 2 })

    const script = await getLatestScript(db, projectId)
    expect(script?.chapters).toHaveLength(1)
    expect(script?.chapters[0]?.contentMd).toBe('b')
  })

  describe('editChapter', () => {
    let chapterId = ''

    beforeEach(async () => {
      const row = await saveChapter(db, {
        scriptId,
        index: 0,
        title: 'One',
        contentMd: 'The original text.',
        estRuntimeSec: 1,
      })
      chapterId = row.id
    })

    it('records what the edit replaced', async () => {
      await editChapter(db, {
        chapterId,
        afterText: 'The edited text.',
        editType: 'human',
        estRuntimeSec: 1,
      })

      const [edit] = await editsFor(chapterId)
      expect(edit?.beforeText).toBe('The original text.')
      expect(edit?.afterText).toBe('The edited text.')
      expect(edit?.editType).toBe('human')
    })

    it('keeps the note from a regenerate', async () => {
      await editChapter(db, {
        chapterId,
        afterText: 'Regenerated.',
        editType: 'regenerate',
        note: 'Too breathless',
        estRuntimeSec: 1,
      })

      expect((await editsFor(chapterId))[0]?.note).toBe('Too breathless')
    })

    it('records an automatic edit with the text it replaced and its note', async () => {
      await editChapter(db, {
        chapterId,
        afterText: 'The revised text.',
        editType: 'automatic',
        note: 'craft revision: a flat statement',
        estRuntimeSec: 1,
      })

      const [edit] = await editsFor(chapterId)
      expect(edit?.editType).toBe('automatic')
      expect(edit?.beforeText).toBe('The original text.')
      expect(edit?.note).toBe('craft revision: a flat statement')
    })

    it("lists a script's edits oldest first and leaves other scripts out", async () => {
      const other = await createScriptVersion(db, projectId)
      const otherChapter = await saveChapter(db, {
        scriptId: other.id,
        index: 0,
        title: 'Other',
        contentMd: 'Other original.',
        estRuntimeSec: 1,
      })
      await editChapter(db, { chapterId, afterText: 'v2', editType: 'automatic', estRuntimeSec: 1 })
      await editChapter(db, {
        chapterId: otherChapter.id,
        afterText: 'Other edited.',
        editType: 'human',
        estRuntimeSec: 1,
      })
      await editChapter(db, { chapterId, afterText: 'v3', editType: 'human', estRuntimeSec: 1 })

      const trail = await listScriptEdits(db, scriptId)
      expect(trail.map((e) => [e.editType, e.beforeText, e.afterText])).toEqual([
        ['automatic', 'The original text.', 'v2'],
        ['human', 'v2', 'v3'],
      ])
      expect(trail.every((e) => e.chapterId === chapterId)).toBe(true)
      expect(trail[0]?.createdAt).toBeInstanceOf(Date)
    })

    it('does not record an edit that changed nothing', async () => {
      // Autosave fires on a debounce; recording no-ops would bury the real
      // edits under noise.
      await editChapter(db, {
        chapterId,
        afterText: 'The original text.',
        editType: 'human',
        estRuntimeSec: 1,
      })

      expect(await editsFor(chapterId)).toHaveLength(0)
    })

    it('saves over the text it expected and refuses, recording nothing, when the chapter changed', async () => {
      // Script Studio's recheck revised the text it loaded; the owner typed since.
      await editChapter(db, {
        chapterId,
        afterText: 'The owner typed this.',
        editType: 'human',
        estRuntimeSec: 1,
      })

      const refused = await editChapter(db, {
        chapterId,
        afterText: 'The recheck revised this.',
        editType: 'automatic',
        estRuntimeSec: 1,
        expectBefore: 'The original text.',
      })
      expect(refused).toBeUndefined()
      expect((await getLatestScript(db, projectId))?.chapters[0]?.contentMd).toBe(
        'The owner typed this.',
      )
      expect((await editsFor(chapterId)).map((edit) => edit.editType)).toEqual(['human'])

      const saved = await editChapter(db, {
        chapterId,
        afterText: 'The recheck revised this.',
        editType: 'automatic',
        estRuntimeSec: 1,
        expectBefore: 'The owner typed this.',
      })
      expect(saved?.contentMd).toBe('The recheck revised this.')
      expect((await editsFor(chapterId))[0]?.editType).toBe('automatic')
    })

    it('returns the row for a retried studio save that already landed, recording it once', async () => {
      // A revise step that committed and then failed to report retries with the
      // same expected text: the stored text is already its revision.
      const save = () =>
        editChapter(db, {
          chapterId,
          afterText: 'The recheck revised this.',
          editType: 'automatic',
          estRuntimeSec: 1,
          expectBefore: 'The original text.',
        })
      expect((await save())?.contentMd).toBe('The recheck revised this.')

      const retried = await save()
      expect(retried?.id).toBe(chapterId)
      expect(retried?.contentMd).toBe('The recheck revised this.')
      expect(await editsFor(chapterId)).toHaveLength(1)
    })

    it('builds a trail in newest-first order', async () => {
      await editChapter(db, { chapterId, afterText: 'v2', editType: 'human', estRuntimeSec: 1 })
      await editChapter(db, { chapterId, afterText: 'v3', editType: 'human', estRuntimeSec: 1 })

      const trail = await editsFor(chapterId)
      expect(trail).toHaveLength(2)
      expect(trail[0]?.afterText).toBe('v3')
    })

    it('returns undefined for a chapter that no longer exists', async () => {
      expect(
        await editChapter(db, {
          chapterId: '01ABCDEFGHJKMNPQRSTVWXYZ99',
          afterText: 'x',
          editType: 'human',
          estRuntimeSec: 1,
        }),
      ).toBeUndefined()
    })
  })

  it('stores and counts gutter warnings', async () => {
    const row = await saveChapter(db, {
      scriptId,
      index: 0,
      title: 'One',
      contentMd: 'Text.',
      estRuntimeSec: 1,
    })

    await setChapterWarnings(db, row.id, [
      { kind: 'unsourced-claim', sentence: 'Text.', message: 'No claim supports this.' },
    ])

    const script = await getLatestScript(db, projectId)
    expect(countWarnings(script!.chapters)).toBe(1)
    expect(script!.chapters[0]?.warnings[0]?.kind).toBe('unsourced-claim')
  })

  it('defaults warnings to an empty list, never null', async () => {
    await saveChapter(db, { scriptId, index: 0, title: 'One', contentMd: 'x', estRuntimeSec: 1 })

    const script = await getLatestScript(db, projectId)
    expect(script?.chapters[0]?.warnings).toEqual([])
  })

  it('resolves the project a chapter belongs to, for authorising edits', async () => {
    const row = await saveChapter(db, {
      scriptId,
      index: 0,
      title: 'One',
      contentMd: 'x',
      estRuntimeSec: 1,
    })

    expect(await projectIdForChapter(db, row.id)).toBe(projectId)
  })
  describe('reorderChapters', () => {
    let ids: string[] = []

    beforeEach(async () => {
      ids = []
      for (const [index, title] of ['One', 'Two', 'Three'].entries()) {
        const row = await saveChapter(db, {
          scriptId,
          index,
          title,
          contentMd: title,
          estRuntimeSec: 1,
        })
        ids.push(row.id)
      }
    })

    const titles = async () =>
      (await getLatestScript(db, projectId))!.chapters.map((chapter) => chapter.title)

    it('swaps two chapters without tripping the unique index', async () => {
      // Writing final indexes directly collides: the first update lands on an
      // index the second still holds. The two-phase parking is what avoids it.
      const result = await reorderChapters(db, scriptId, [ids[1]!, ids[0]!, ids[2]!])

      expect(result.ok).toBe(true)
      expect(await titles()).toEqual(['Two', 'One', 'Three'])
    })

    it('moves a chapter from the end to the front', async () => {
      await reorderChapters(db, scriptId, [ids[2]!, ids[0]!, ids[1]!])
      expect(await titles()).toEqual(['Three', 'One', 'Two'])
    })

    it('reverses the whole script', async () => {
      await reorderChapters(db, scriptId, [ids[2]!, ids[1]!, ids[0]!])
      expect(await titles()).toEqual(['Three', 'Two', 'One'])
    })

    it('leaves indexes contiguous from zero', async () => {
      await reorderChapters(db, scriptId, [ids[2]!, ids[0]!, ids[1]!])

      const indexes = (await getLatestScript(db, projectId))!.chapters.map((c) => c.index)
      expect(indexes).toEqual([0, 1, 2])
    })

    it('refuses an order that drops a chapter', async () => {
      const result = await reorderChapters(db, scriptId, [ids[0]!, ids[1]!])

      expect(result).toEqual({ ok: false, error: expect.stringContaining('Expected 3 chapters') })
      expect(await titles()).toEqual(['One', 'Two', 'Three'])
    })

    it('refuses an order listing the same chapter twice', async () => {
      const result = await reorderChapters(db, scriptId, [ids[0]!, ids[0]!, ids[1]!])

      expect(result.ok).toBe(false)
      expect(await titles()).toEqual(['One', 'Two', 'Three'])
    })

    it('refuses a chapter from another script', async () => {
      const other = await createScriptVersion(db, projectId)
      const stranger = await saveChapter(db, {
        scriptId: other.id,
        index: 0,
        title: 'Stranger',
        contentMd: 'x',
        estRuntimeSec: 1,
      })

      const result = await reorderChapters(db, scriptId, [ids[0]!, ids[1]!, stranger.id])
      expect(result.ok).toBe(false)
    })
  })

  it('stores Shorts candidates on the script', async () => {
    // They used to be generated, counted at the gate, and thrown away.
    await setShortsCandidates(db, scriptId, [
      {
        chapterIndex: 0,
        startSentence: 'A.',
        endSentence: 'B.',
        hookRationale: 'It is surprising.',
      },
    ])

    const script = await getLatestScript(db, projectId)
    expect(script?.script.shortsCandidates).toHaveLength(1)
    expect(script?.script.shortsCandidates[0]?.hookRationale).toBe('It is surprising.')
  })

  it('defaults Shorts candidates to an empty list, never null', async () => {
    expect((await getLatestScript(db, projectId))?.script.shortsCandidates).toEqual([])
  })

  describe('the studio review mark (spec 3.4)', () => {
    it('starts with no review running', async () => {
      expect((await getLatestScript(db, projectId))?.script.reviewStartedAt).toBeNull()
    })

    it('sets the mark when a review starts and clears it when it ends, leaving the status alone', async () => {
      await setScriptStatus(db, scriptId, 'self_checked')

      await setReviewStarted(db, scriptId)
      const started = (await getLatestScript(db, projectId))!.script
      expect(started.reviewStartedAt).toBeInstanceOf(Date)
      expect(reviewRunning(started)).toBe(true)
      expect(started.status).toBe('self_checked')

      await clearReviewStarted(db, scriptId)
      const cleared = (await getLatestScript(db, projectId))!.script
      expect(cleared.reviewStartedAt).toBeNull()
      expect(reviewRunning(cleared)).toBe(false)
      expect(cleared.status).toBe('self_checked')
    })

    it('marks only the script it names', async () => {
      const other = await createScriptVersion(db, projectId)
      await setReviewStarted(db, scriptId)
      const rows = await db.select().from(scripts).where(eq(scripts.projectId, projectId))
      expect(rows.find((row) => row.id === scriptId)?.reviewStartedAt).toBeInstanceOf(Date)
      expect(rows.find((row) => row.id === other.id)?.reviewStartedAt).toBeNull()
    })

    it('finishes a review by writing its notices and clearing the mark together', async () => {
      // A poll that reads "not running" must find the notices already there.
      await setReviewStarted(db, scriptId)
      const strip = { projectId, subject: 'script' as const, subjectId: null }
      await finishReview(db, scriptId, strip, [{ kind: 'trimmed', message: 'Chapter 2 revised.' }])

      expect((await getLatestScript(db, projectId))?.script.reviewStartedAt).toBeNull()
      expect((await listProjectNotices(db, projectId)).map((n) => n.message)).toEqual([
        'Chapter 2 revised.',
      ])
    })

    it('leaves the mark set when the notices cannot be written, so a retry writes them once', async () => {
      await setReviewStarted(db, scriptId)
      // A project that does not exist: the notice insert fails, and the clear with it.
      const strip = {
        projectId: '01ABCDEFGHJKMNPQRSTVWXYZ99',
        subject: 'script' as const,
        subjectId: null,
      }
      await expect(
        finishReview(db, scriptId, strip, [{ kind: 'trimmed', message: 'Lost.' }]),
      ).rejects.toThrow()
      expect((await getLatestScript(db, projectId))?.script.reviewStartedAt).toBeInstanceOf(Date)
    })

    it('a heartbeat after the mark was cleared leaves it cleared', async () => {
      // A step in flight when the review was cancelled must not lock the editor again.
      await setReviewStarted(db, scriptId)
      await clearReviewStarted(db, scriptId)
      await touchReviewStarted(db, scriptId)
      expect((await getLatestScript(db, projectId))?.script.reviewStartedAt).toBeNull()
    })

    it('a heartbeat on a set mark moves it forward', async () => {
      const old = new Date(Date.now() - 10 * 60_000)
      await db.update(scripts).set({ reviewStartedAt: old }).where(eq(scripts.id, scriptId))
      await touchReviewStarted(db, scriptId)
      const touched = (await getLatestScript(db, projectId))!.script.reviewStartedAt
      expect(touched).toBeInstanceOf(Date)
      expect(touched!.getTime()).toBeGreaterThan(old.getTime())
    })
  })
})

/** Pure: runs without the test database. */
describe('reviewRunning (spec 3.4)', () => {
  const now = new Date('2026-12-04T12:00:00Z')
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

  it('is false when no review has started', () => {
    expect(reviewRunning({ reviewStartedAt: null }, now)).toBe(false)
  })

  it('is true for a review started five minutes ago', () => {
    expect(reviewRunning({ reviewStartedAt: minutesAgo(5) }, now)).toBe(true)
  })

  it('is false for a mark older than twenty minutes, so a lost run never locks the editor', () => {
    expect(reviewRunning({ reviewStartedAt: minutesAgo(21) }, now)).toBe(false)
  })
})
