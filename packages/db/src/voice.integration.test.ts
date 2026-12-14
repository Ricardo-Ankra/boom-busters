import { takeIdempotencyKey } from '@boom-busters/schemas'
import { ensureFirstChannel } from './channels'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createCase, truncateCases } from './cases'
import { eq } from 'drizzle-orm'
import { createDb } from './client'
import { projects, voiceTakes } from './schema'
import {
  clearVoiceResped,
  createProjectFromCase,
  getProject,
  setProjectVoiceSpeed,
} from './projects'
import { createScriptVersion, saveChapter } from './scripts'
import { requireTestDatabase } from './test-database'
import {
  approveCurrentTakes,
  AUDITION_CACHE_LIMIT,
  claimTake,
  currentVoiceTakes,
  findAudition,
  flagTake,
  latestScriptParagraphSources,
  listAuditions,
  listVoiceTakes,
  saveAudition,
  storeDerivedTakeAudio,
  storeTakeAudio,
  unflagTake,
} from './voice'

const url = requireTestDatabase()
const suite = url ? describe : describe.skip

suite('voice takes', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  let projectId = ''
  let chapterId = ''

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  beforeEach(async () => {
    await truncateCases(db)
    const source = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Wirecard',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: source.id, title: 'Wirecard' })
    projectId = project.id
    const script = await createScriptVersion(db, projectId)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'One paragraph.\n\nAnd a second.',
      estRuntimeSec: 30,
    })
    chapterId = chapter.id
  })

  function key(paragraphIndex = 0, text = 'One paragraph.'): string {
    return takeIdempotencyKey({
      projectId,
      chapterId,
      paragraphIndex,
      text,
      voiceId: 'v-narrator',
    })
  }

  function claim(paragraphIndex = 0, text = 'One paragraph.', takeNumber?: number) {
    return claimTake(db, {
      projectId,
      chapterId,
      paragraphIndex,
      idempotencyKey: key(paragraphIndex, text),
      provider: 'elevenlabs',
      voiceId: 'v-narrator',
      builtFromScriptVersion: 1,
      ...(takeNumber === undefined ? {} : { takeNumber }),
    })
  }

  const audio = {
    r2Key: 'boom-busters/voice/x.wav',
    durationMs: 4200,
    costUsd: 0.0021,
    waveform: [0, 50, 100],
    speed: 1,
    source: { r2Key: 'boom-busters/voice/x.wav', durationMs: 4200, timings: null },
  }

  it('claims a pending row before anything is bought', async () => {
    const result = await claim()

    expect(result.kind).toBe('claimed')
    expect(result.take.status).toBe('pending')
    expect(result.take.r2Key).toBeNull()
    expect(result.take.takeNumber).toBe(1)
  })

  describe('take sources and speeds', () => {
    const timings = [
      { text: 'One', startMs: 0, endMs: 400 },
      { text: 'paragraph', startMs: 400, endMs: 1000 },
    ]

    it('storeTakeAudio writes the speed and the vendor source', async () => {
      const claimed = await claim()
      const stored = await storeTakeAudio(db, claimed.take.id, {
        r2Key: 'voice/derived.wav',
        durationMs: 3600,
        costUsd: 0.002,
        waveform: [1, 2],
        timings,
        speed: 1.15,
        source: { r2Key: 'voice/source.wav', durationMs: 4200, timings: null },
      })
      expect(stored.speed).toBe(1.15)
      expect(stored.r2Key).toBe('voice/derived.wav')
      expect(stored.sourceR2Key).toBe('voice/source.wav')
      expect(stored.sourceDurationMs).toBe(4200)
      expect(stored.sourceTimings).toBeNull()
    })

    it('storeDerivedTakeAudio swaps the stored version and keeps cost, status and source', async () => {
      const claimed = await claim()
      const original = await storeTakeAudio(db, claimed.take.id, {
        ...audio,
        timings,
        source: { r2Key: 'voice/source.wav', durationMs: 4200, timings },
      })
      const derived = await storeDerivedTakeAudio(db, claimed.take.id, {
        r2Key: 'voice/derived.wav',
        durationMs: 3000,
        waveform: [9, 9, 9],
        timings: [{ text: 'One', startMs: 0, endMs: 300 }],
        speed: 1.4,
      })
      expect(derived.r2Key).toBe('voice/derived.wav')
      expect(derived.durationMs).toBe(3000)
      expect(derived.waveform).toEqual([9, 9, 9])
      expect(derived.timings).toEqual([{ text: 'One', startMs: 0, endMs: 300 }])
      expect(derived.speed).toBe(1.4)
      expect(derived.costUsd).toBe(original.costUsd)
      expect(derived.status).toBe(original.status)
      expect(derived.sourceR2Key).toBe('voice/source.wav')
      expect(derived.sourceDurationMs).toBe(4200)
      expect(derived.sourceTimings).toEqual(timings)
    })

    it('storeDerivedTakeAudio fills the source columns when given a source', async () => {
      const claimed = await claim()
      await storeTakeAudio(db, claimed.take.id, {
        ...audio,
        speed: 1,
        timings,
        source: {
          r2Key: audio.r2Key,
          durationMs: audio.durationMs,
          timings,
        },
      })
      // What the old code left: audio, but no source columns.
      await db
        .update(voiceTakes)
        .set({ sourceR2Key: null, sourceDurationMs: null, sourceTimings: null })
        .where(eq(voiceTakes.id, claimed.take.id))

      const derived = await storeDerivedTakeAudio(db, claimed.take.id, {
        r2Key: 'voice/derived@1.15.wav',
        durationMs: 3000,
        waveform: [9],
        timings: null,
        speed: 1.15,
        source: { r2Key: audio.r2Key, durationMs: audio.durationMs, timings },
      })
      expect(derived.sourceR2Key).toBe(audio.r2Key)
      expect(derived.sourceDurationMs).toBe(audio.durationMs)
      expect(derived.sourceTimings).toEqual(timings)
      expect(derived.speed).toBe(1.15)
    })

    async function projectRow() {
      const [row] = await db.select().from(projects).where(eq(projects.id, projectId))
      return row
    }

    it('currentVoiceTakes returns the highest take of each paragraph that holds audio', async () => {
      const first = await claim(0, 'One paragraph.')
      await storeTakeAudio(db, first.take.id, audio)
      const retake = await claim(0, 'One paragraph.', 2)
      await storeTakeAudio(db, retake.take.id, { ...audio, r2Key: 'voice/retake.wav' })
      const second = await claim(1, 'And a second.')
      await storeTakeAudio(db, second.take.id, audio)

      const current = await currentVoiceTakes(db, projectId)
      expect(current.map((row) => [row.paragraphIndex, row.takeNumber]).sort()).toEqual([
        [0, 2],
        [1, 1],
      ])

      // A retake claimed but not yet filled is the paragraph's current take, and holds no audio.
      await claim(1, 'And a second.', 2)
      const pending = await currentVoiceTakes(db, projectId)
      expect(pending.map((row) => row.paragraphIndex)).toEqual([0])
    })

    it('setProjectVoiceSpeed stamps voiceRespedAt only when resped, and clearVoiceResped nulls it', async () => {
      await setProjectVoiceSpeed(db, projectId, 1.1, { resped: false })
      let project = await projectRow()
      expect(project?.voiceSpeed).toBe(1.1)
      expect(project?.voiceRespedAt).toBeNull()

      await setProjectVoiceSpeed(db, projectId, 1.2, { resped: true })
      project = await projectRow()
      expect(project?.voiceSpeed).toBe(1.2)
      expect(project?.voiceRespedAt).toBeInstanceOf(Date)

      await clearVoiceResped(db, projectId)
      project = await projectRow()
      expect(project?.voiceSpeed).toBe(1.2)
      expect(project?.voiceRespedAt).toBeNull()
    })
  })

  /**
   * Decision 218: the summary's staleness version is min() over the takes
   * that are IN PLAY — takes pointing at a replaced script's chapters are
   * ignored by review and assembly, and letting them into the aggregate
   * pinned the "read from an older script" banner forever after a full
   * re-narration (found live on a project with 45 orphaned takes).
   */
  describe('voiceBuiltFromScriptVersion', () => {
    it('ignores orphaned takes from a replaced script once the voice re-ran', async () => {
      // Narrate v1.
      const v1 = await claim()
      if (v1.kind === 'claimed') await storeTakeAudio(db, v1.take.id, audio)

      // Re-run the script (v2 gets its own chapter rows), narrate v2.
      const scriptV2 = await createScriptVersion(db, projectId)
      const chapterV2 = await saveChapter(db, {
        scriptId: scriptV2.id,
        index: 0,
        title: 'The audit, rewritten',
        contentMd: 'New words entirely.',
        estRuntimeSec: 30,
      })
      const v2 = await claimTake(db, {
        projectId,
        chapterId: chapterV2.id,
        paragraphIndex: 0,
        idempotencyKey: takeIdempotencyKey({
          projectId,
          chapterId: chapterV2.id,
          paragraphIndex: 0,
          text: 'New words entirely.',
          voiceId: 'v-narrator',
        }),
        provider: 'elevenlabs',
        voiceId: 'v-narrator',
        builtFromScriptVersion: 2,
      })
      if (v2.kind === 'claimed') await storeTakeAudio(db, v2.take.id, audio)

      const project = await getProject(db, projectId)
      // The v1 orphan still exists but no longer drags the verdict down.
      expect(project?.voiceTakes).toBe(2)
      expect(project?.voiceBuiltFromScriptVersion).toBe(2)
    })

    it('still reads as the old version while nothing has been re-narrated', async () => {
      const v1 = await claim()
      if (v1.kind === 'claimed') await storeTakeAudio(db, v1.take.id, audio)

      // Script re-run, voice not: every take is an orphan, and the honest
      // verdict is the old version (stale), not unknown provenance.
      await createScriptVersion(db, projectId)

      const project = await getProject(db, projectId)
      expect(project?.voiceBuiltFromScriptVersion).toBe(1)
    })
  })

  /**
   * Stored under the account the spend lands on (`TTS_CREDENTIAL_PROVIDER`).
   * With one narrator the mapping is the identity, but the column keeps
   * meaning "the bill", not "the model line" — that distinction is why the
   * mapping survived the Gemini era.
   */
  it('stores narration against the account it spends from', async () => {
    expect((await claim()).take.provider).toBe('elevenlabs')
  })

  it('hands back existing audio instead of buying it twice', async () => {
    const first = await claim()
    await storeTakeAudio(db, first.take.id, audio)

    const again = await claim()
    expect(again.kind).toBe('existing')
    expect(again.take.id).toBe(first.take.id)
    expect(again.take.r2Key).toBe(audio.r2Key)
  })

  /**
   * A run that died between claiming and storing has to be resumable. Treating
   * an unfilled row as "already bought" would leave the paragraph silent
   * forever with a row insisting otherwise.
   */
  it('re-claims an unfilled row rather than treating it as bought', async () => {
    const first = await claim()
    const again = await claim()

    expect(again.kind).toBe('claimed')
    expect(again.take.id).toBe(first.take.id)
    expect(await listVoiceTakes(db, projectId)).toHaveLength(1)
  })

  it('treats edited text as a different paragraph to narrate', async () => {
    await storeTakeAudio(db, (await claim()).take.id, audio)
    const edited = await claim(0, 'One paragraph, revised.')

    expect(edited.kind).toBe('claimed')
    expect(await listVoiceTakes(db, projectId)).toHaveLength(2)
  })

  it('stamps the script version it was read from', async () => {
    expect((await claim()).take.builtFromScriptVersion).toBe(1)
  })

  it('fills a claimed take with audio, its duration and its waveform', async () => {
    const stored = await storeTakeAudio(db, (await claim()).take.id, audio)

    expect(stored.status).toBe('generated')
    expect(stored.durationMs).toBe(4200)
    expect(stored.waveform).toEqual([0, 50, 100])
    expect(Number(stored.costUsd)).toBeCloseTo(0.0021, 6)
  })

  describe('retakes', () => {
    it('keeps the take it replaces, so the A/B toggle has something to compare', async () => {
      const first = await claim()
      await storeTakeAudio(db, first.take.id, audio)
      await flagTake(db, first.take.id, 'Swallowed the word "insolvency".')

      const retake = await claim(0, 'One paragraph.', 2)
      await storeTakeAudio(db, retake.take.id, { ...audio, r2Key: 'take-2.wav' })

      const all = await listVoiceTakes(db, projectId)
      expect(all).toHaveLength(2)
      expect(all.map((take) => take.takeNumber)).toEqual([1, 2])
    })

    it('carries the note on the take it belongs to', async () => {
      const first = await claim()
      const flagged = await flagTake(db, first.take.id, 'Mispronounced Wirecard.')

      expect(flagged.status).toBe('flagged')
      expect(flagged.note).toBe('Mispronounced Wirecard.')
    })

    it('clears a flag without buying a replacement', async () => {
      const first = await claim()
      await storeTakeAudio(db, first.take.id, audio)
      await flagTake(db, first.take.id, 'Second thoughts.')

      const cleared = await unflagTake(db, first.take.id)
      expect(cleared.status).toBe('generated')
      expect(cleared.note).toBeNull()
    })

    it('refuses to unflag a take that is not flagged', async () => {
      const first = await claim()
      await expect(unflagTake(db, first.take.id)).rejects.toThrow('not flagged')
    })

    /**
     * The double-spend that made re-reading a paragraph unsafe to offer.
     *
     * Fix the words of paragraph 0 and re-read them, and the good audio is at
     * take 2 under a key derived from the new text. The next stage re-run
     * computes that same key from that same text — and used to ask for *take 1*
     * of it, find nothing, and buy words it was already holding. Every stage
     * re-run after any retake paid for the retaken paragraph again.
     */
    it('recognises the current take by its words, not by its take number', async () => {
      await storeTakeAudio(db, (await claim()).take.id, audio)

      const reread = await claim(0, 'One paragraph, with a pause.')
      expect(reread.take.takeNumber).toBe(2)
      await storeTakeAudio(db, reread.take.id, { ...audio, r2Key: 'take-2.wav' })

      // What the runner does on the next pass over an unchanged script.
      const rerun = await claim(0, 'One paragraph, with a pause.')

      expect(rerun.kind).toBe('existing')
      expect(rerun.take.id).toBe(reread.take.id)
      expect(await listVoiceTakes(db, projectId)).toHaveLength(2)
    })

    it('takes the next number without being told which, so callers cannot collide', async () => {
      await storeTakeAudio(db, (await claim()).take.id, audio)
      await storeTakeAudio(db, (await claim(0, 'Second wording.')).take.id, audio)

      expect((await claim(0, 'Third wording.')).take.takeNumber).toBe(3)
    })

    /**
     * Superseded text is not this paragraph's narration however recently it was
     * read, so the newest take being the wrong words must not read as "bought".
     */
    it('does not hand back the current take when the words have moved on', async () => {
      await storeTakeAudio(db, (await claim()).take.id, audio)
      await storeTakeAudio(db, (await claim(0, 'Edited once.')).take.id, audio)

      expect((await claim(0, 'One paragraph.')).kind).toBe('claimed')
    })

    it('does not hand back a take read in a different voice', async () => {
      await storeTakeAudio(db, (await claim()).take.id, audio)

      const other = await claimTake(db, {
        projectId,
        chapterId,
        paragraphIndex: 0,
        idempotencyKey: key(),
        provider: 'elevenlabs',
        voiceId: 'v-other',
        builtFromScriptVersion: 1,
      })

      expect(other.kind).toBe('claimed')
      expect(other.take.takeNumber).toBe(2)
    })
  })

  describe('approving at the gate', () => {
    it('approves the current take of each paragraph and leaves the superseded ones', async () => {
      const first = await claim(0)
      await storeTakeAudio(db, first.take.id, audio)
      const retake = await claim(0, 'One paragraph.', 2)
      await storeTakeAudio(db, retake.take.id, audio)
      const second = await claim(1, 'And a second.')
      await storeTakeAudio(db, second.take.id, audio)

      expect(await approveCurrentTakes(db, projectId)).toBe(2)

      const byId = new Map((await listVoiceTakes(db, projectId)).map((t) => [t.id, t.status]))
      expect(byId.get(retake.take.id)).toBe('approved')
      expect(byId.get(second.take.id)).toBe('approved')
      // The take that lost the comparison is not what will be assembled.
      expect(byId.get(first.take.id)).toBe('generated')
    })
  })

  describe('latestScriptParagraphSources', () => {
    it('returns the chapters of the newest script version, in order', async () => {
      const sources = await latestScriptParagraphSources(db, projectId)

      expect(sources.scriptVersion).toBe(1)
      expect(sources.chapters.map((c) => c.title)).toEqual(['The audit'])
    })

    it('is empty rather than throwing when there is no script at all', async () => {
      const source = await createCase(db, {
        channelId: (await ensureFirstChannel(db)).id,
        title: 'Nothing',
        category: 'collapse',
      })
      const bare = await createProjectFromCase(db, { caseId: source.id, title: 'Nothing' })

      expect(await latestScriptParagraphSources(db, bare.id)).toEqual({
        scriptVersion: 0,
        chapters: [],
      })
    })
  })

  it('cascades takes away with the project', async () => {
    await claim()
    await sql`delete from projects where id = ${projectId}`
    expect(await listVoiceTakes(db, projectId)).toHaveLength(0)
  })
})

suite('audition cache', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  beforeEach(async () => {
    await sql`delete from voice_auditions`
  })

  const sample = {
    provider: 'elevenlabs' as const,
    voiceId: 'v-achernar',
    sampleHash: 'abc',
  }

  it('is empty before a voice has read the sample', async () => {
    expect(await findAudition(db, sample)).toBeUndefined()
  })

  /**
   * The whole point: leaving Settings and coming back must not cost anything.
   * The panel's in-memory cache dies with the page, which is exactly the moment
   * you want to return and compare two candidates.
   */
  it('hands the same audio back rather than charging for it again', async () => {
    await saveAudition(db, { ...sample, audioBase64: 'UklGRg==', durationMs: 4200, costUsd: 0.002 })

    const found = await findAudition(db, sample)
    expect(found?.audioBase64).toBe('UklGRg==')
    expect(found?.durationMs).toBe(4200)
  })

  it('treats a different sample as a different audition', async () => {
    await saveAudition(db, { ...sample, audioBase64: 'a', durationMs: 1, costUsd: 0 })
    expect(await findAudition(db, { ...sample, sampleHash: 'different' })).toBeUndefined()
  })

  it('treats a different voice as a different audition', async () => {
    await saveAudition(db, { ...sample, audioBase64: 'a', durationMs: 1, costUsd: 0 })
    expect(await findAudition(db, { ...sample, voiceId: 'v-achird' })).toBeUndefined()
  })

  it('replaces rather than duplicating when the same audition is re-bought', async () => {
    await saveAudition(db, { ...sample, audioBase64: 'first', durationMs: 1, costUsd: 0 })
    await saveAudition(db, { ...sample, audioBase64: 'second', durationMs: 2, costUsd: 0 })

    expect((await findAudition(db, sample))?.audioBase64).toBe('second')
    expect(await listAuditions(db, 'abc')).toHaveLength(1)
  })

  it('lists everything bought for one sample, so the panel opens with it', async () => {
    await saveAudition(db, { ...sample, audioBase64: 'a', durationMs: 1, costUsd: 0 })
    await saveAudition(db, {
      ...sample,
      voiceId: 'v-achird',
      audioBase64: 'b',
      durationMs: 1,
      costUsd: 0,
    })

    expect(await listAuditions(db, 'abc')).toHaveLength(2)
  })

  it('stores auditions against the account they spend from, as takes do', async () => {
    await saveAudition(db, {
      provider: 'elevenlabs',
      voiceId: 'v-narrator',
      sampleHash: 'abc',
      audioBase64: 'a',
      durationMs: 1,
      costUsd: 0,
    })

    const [row] = await listAuditions(db, 'abc')
    expect(row?.provider).toBe('elevenlabs')
    // And is found again through the TTS provider it was saved under.
    expect(
      await findAudition(db, { provider: 'elevenlabs', voiceId: 'v-narrator', sampleHash: 'abc' }),
    ).toBeDefined()
  })

  it('prunes the oldest once the cache is full', async () => {
    // A cache that only grows is a cache nobody remembers to empty. The limit
    // is injected so this costs five round trips rather than a hundred and
    // twenty-five; the shipped default is asserted separately below.
    for (let i = 0; i < 5; i += 1) {
      await saveAudition(
        db,
        { ...sample, voiceId: `voice-${i}`, audioBase64: 'a', durationMs: 1, costUsd: 0 },
        3,
      )
    }

    const kept = await listAuditions(db, 'abc')
    expect(kept).toHaveLength(3)
    // The newest survive, which is what makes a comparison you are mid-way
    // through keep working.
    expect(kept.map((row) => row.voiceId).sort()).toEqual(['voice-2', 'voice-3', 'voice-4'])
  })

  it('keeps a whole account catalogue by default', () => {
    // An ElevenLabs account can hold dozens of voices, auditioned repeatedly
    // while choosing a narrator; the cache must outlast that comparison.
    expect(AUDITION_CACHE_LIMIT).toBeGreaterThan(100)
  })
})
