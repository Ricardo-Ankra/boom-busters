// @vitest-environment node

import {
  addTitleCandidate,
  addVariant,
  setTitleScores,
  channelForProject,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  deleteCastMember,
  deleteProject,
  dismissCastMember,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  insertCastMember,
  insertShort,
  setCastPhotos,
  moveProjectBible,
  saveBibleVersion,
  withTemporaryBible,
  currentBible,
  insertTalkingPointSet,
  approveTalkingPointSet,
  cases,
  projects,
  saveChapter,
  scripts,
  publishRecords,
  requireTestDatabase,
  seed,
  shorts,
  talkingPointSets,
  thumbnails,
  updatePublishRecord,
  updateChannelSettings,
} from '@boom-busters/db'
import {
  DEFAULT_SETTINGS,
  defaultFormat,
  EMPTY_BIBLE,
  FIRST_CHANNEL_ID,
  THUMBNAILS_MAX,
  PUBLISH_DISCLAIMER,
} from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { nextQuotaDay } from './quota-day'
import { descriptionIngredients, publishModel, spokenIntro } from './publish-review'

/**
 * The Publish screen's "x of N upload starts" must use the budget of the
 * project's own channel, the one the publish runner enforces.
 */

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('publishModel budget', () => {
  it("reports the project's channel's daily upload budget, not the first channel's", async () => {
    await seed(db)
    await updateChannelSettings(db, FIRST_CHANNEL_ID, { publish: { dailyUploadBudget: 6 } })

    const other = await createChannel(db, {
      name: 'Budget channel',
      handle: null,
      slug: `budget-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    await updateChannelSettings(db, other.id, { publish: { dailyUploadBudget: 2 } })
    const otherCase = await createCase(db, { channelId: other.id, title: 'B', category: 'con' })
    const otherProject = await createProjectFromCase(db, { caseId: otherCase.id, title: 'On B' })

    expect((await publishModel(db, otherProject.id, { presign: null })).dailyUploadBudget).toBe(2)
    expect((await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })).dailyUploadBudget).toBe(
      6,
    )
  })

  it("carries the project's frozen bible's disclaimer for the description", async () => {
    await seed(db)
    const other = await createChannel(db, {
      name: 'Disclaimer channel',
      handle: null,
      slug: `disclaimer-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, disclaimer: 'This is education, not advice.' },
    })
    const otherCase = await createCase(db, { channelId: other.id, title: 'D', category: 'con' })
    const otherProject = await createProjectFromCase(db, { caseId: otherCase.id, title: 'On D' })

    expect((await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })).disclaimer).toBe(
      PUBLISH_DISCLAIMER,
    )
    expect((await publishModel(db, otherProject.id, { presign: null })).disclaimer).toBe(
      'This is education, not advice.',
    )
    expect((await descriptionIngredients(db, otherProject.id)).disclaimer).toBe(
      'This is education, not advice.',
    )
  })
})

describeDb('publishModel after Use the latest bible', () => {
  it("reads the newer version's disclaimer once the project is moved onto it", async () => {
    await seed(db)
    const other = await createChannel(db, {
      name: 'Moved channel',
      handle: null,
      slug: `moved-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, disclaimer: 'The first disclaimer.' },
    })
    const kase = await createCase(db, { channelId: other.id, title: 'M', category: 'con' })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'On M' })
    expect((await descriptionIngredients(db, project.id)).disclaimer).toBe('The first disclaimer.')

    const v2 = await saveBibleVersion(
      db,
      other.id,
      { ...EMPTY_BIBLE, disclaimer: 'The second disclaimer.' },
      'New disclaimer',
    )
    // Frozen until the owner moves it.
    expect((await descriptionIngredients(db, project.id)).disclaimer).toBe('The first disclaimer.')

    await moveProjectBible(db, project.id, (await currentBible(db, other.id)).id)
    expect(v2.id).toBe((await currentBible(db, other.id)).id)
    expect((await descriptionIngredients(db, project.id)).disclaimer).toBe('The second disclaimer.')
  })
})

describeDb('publishModel point Short pre-fill (design section 8)', () => {
  const day = 86_400_000
  const byTarget = async () => {
    const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
    return new Map(model.items.map((item) => [item.label, item]))
  }

  async function setUp(masterAt: Date | null) {
    await seed(db)
    await db.delete(publishRecords)
    await db.delete(shorts)
    await db.delete(talkingPointSets)
    const points = [
      { id: 'point-a', order: 1 },
      { id: 'point-b', order: 2 },
    ] as unknown as TalkingPoint[]
    await insertTalkingPointSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      scriptVersion: 1,
      points,
      note: null,
    })
    await approveTalkingPointSet(db, FIXTURE_PROJECT_ID, 1)
    const base = {
      projectId: FIXTURE_PROJECT_ID,
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      kind: 'point' as const,
      sourceTimeline: {},
    }
    // Built in the reverse of their order: the pre-fill follows `order`.
    await insertShort(db, { ...base, title: 'Second point', pointId: 'point-b' })
    await insertShort(db, { ...base, title: 'First point', pointId: 'point-a' })
    await insertShort(db, {
      ...base,
      title: 'Old excerpt',
      kind: 'excerpt',
      sourceTimeline: undefined,
    })
    if (masterAt) {
      const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      await updatePublishRecord(db, record.id, { status: 'scheduled', publishAt: masterAt })
    }
  }

  it('suggests the next Short slots after the long form, in point order', async () => {
    const master = new Date(Date.now() + 10 * day)
    await setUp(master)
    const items = await byTarget()

    const first = items.get('First point')?.suggestedPublishAtIso
    const second = items.get('Second point')?.suggestedPublishAtIso
    expect(first).toBeTruthy()
    expect(second).toBeTruthy()
    expect(new Date(first!).getTime()).toBeGreaterThan(master.getTime())
    expect(new Date(second!).getTime()).toBeGreaterThan(new Date(first!).getTime())
    // Each lands on one of the default Short slots (Sat, Mon, Wed 16:00 UTC).
    for (const iso of [first!, second!]) {
      const at = new Date(iso)
      expect([6, 1, 3]).toContain(at.getUTCDay())
      expect(at.getUTCHours()).toBe(16)
    }
    // Nothing is scheduled by the suggestion, and legacy Shorts carry none.
    expect(items.get('First point')?.record).toBeNull()
    expect(items.get('Old excerpt')?.suggestedPublishAtIso ?? null).toBeNull()
  })

  it('skips a Short slot another project on the channel holds (decision 568)', async () => {
    const master = new Date(Date.now() + 10 * day)
    await setUp(master)
    const before = await byTarget()
    const firstSlot = before.get('First point')!.suggestedPublishAtIso!
    const secondSlot = before.get('Second point')!.suggestedPublishAtIso!

    // Another project on the fixture's channel takes the first of those slots.
    const kase = await createCase(db, {
      channelId: FIRST_CHANNEL_ID,
      title: 'Slot holder',
      category: 'con',
    })
    const other = await createProjectFromCase(db, { caseId: kase.id, title: 'Slot holder' })
    try {
      const record = await ensurePublishRecord(db, 'master', other.id)
      await updatePublishRecord(db, record.id, {
        status: 'scheduled',
        publishAt: new Date(firstSlot),
      })

      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const items = new Map(model.items.map((item) => [item.label, item]))
      expect(items.get('First point')?.suggestedPublishAtIso).toBe(secondSlot)
      expect(items.get('Second point')?.suggestedPublishAtIso).not.toBe(firstSlot)
      expect(model.channelTaken).toEqual([
        {
          iso: new Date(firstSlot).toISOString(),
          targetType: 'master',
          projectTitle: 'Slot holder',
          label: 'Slot holder',
        },
      ])
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.targetId, other.id))
      await deleteProject(db, other.id)
      await db.delete(cases).where(eq(cases.id, kase.id))
    }
  })

  it('suggests nothing before the long form has a time, or once the Short has one', async () => {
    await setUp(null)
    expect((await byTarget()).get('First point')?.suggestedPublishAtIso ?? null).toBeNull()

    await setUp(new Date(Date.now() + 10 * day))
    const record = await ensurePublishRecord(
      db,
      'short',
      (await byTarget()).get('First point')!.targetId,
    )
    await updatePublishRecord(db, record.id, { publishAt: new Date(Date.now() + 20 * day) })
    const items = await byTarget()
    expect(items.get('First point')?.suggestedPublishAtIso ?? null).toBeNull()
    // The one still unscheduled takes the first slot, not the second.
    expect(items.get('Second point')?.suggestedPublishAtIso).toBeTruthy()
  })
})

describeDb('publishModel search brief fields', () => {
  it('carries the title price, the note, the marked tags and what a full run can cost', async () => {
    await seed(db)
    await db.delete(publishRecords)
    await db.update(projects).set({ searchBrief: null })
    const before = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
    expect(before.titleScoreCredits).toBe(5)
    // No research: the run may have to look two phrases up.
    expect(before.items[0]!.textRunCredits).toBe(70)

    await db.update(projects).set({
      searchBrief: {
        subject: 'Wirecard',
        measuredAt: '2026-11-02T12:00:00.000Z',
        targetKeyword: {
          keyword: 'wirecard scandal',
          volume: 60,
          competition: 40,
          overall: 60,
          estimatedMonthlySearch: 5000,
          growthPct: 0,
        },
        secondaryKeywords: [],
        searchedQuestions: [],
        outliers: [],
        titlePatterns: [],
        toldAlready: [],
        angleOptions: [],
        chosenAngle: null,
        formatKey: null,
        fit: null,
        searchedTitles: [],
        otherLanguages: [],
        recommendedAngle: null,
        recommendationReason: null,
        ownAngle: false,
      },
    })
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, record.id, {
      metadata: {
        titlesLeftOut: [{ text: 'A lie', reason: 'No claim says so.' }],
        titleScoreNote: 'VidIQ scored 2 of 3 titles, then stopped: the cap is reached.',
        searchTags: ['wirecard scandal'],
      },
    })
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      // The research names the phrase, so nothing is looked up.
      expect(model.items[0]!.textRunCredits).toBe(60)
      expect(model.items[0]!.record).toMatchObject({
        titleScoreNote: 'VidIQ scored 2 of 3 titles, then stopped: the cap is reached.',
        searchTags: ['wirecard scandal'],
        text: { titlesLeftOut: [{ text: 'A lie', reason: 'No claim says so.' }], job: null },
      })
    } finally {
      await db.update(projects).set({ searchBrief: null })
    }
  })
})

describeDb('publishModel tag check fields (decision 564)', () => {
  it("carries a Short's spoken words, the tag scores and the note, and the tag price", async () => {
    await seed(db)
    await db.delete(publishRecords)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'The opening.\n\n[pause] EY asked   for the Manila statements.',
      estRuntimeSec: 10,
    })
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      title: 'The statements',
      segmentRef: { chapterId: chapter.id, fromParagraph: 1, toParagraph: 1 },
    })
    const record = await ensurePublishRecord(db, 'short', short.id)
    const score = {
      overall: 61,
      volume: 40,
      competition: 22,
      checkedAt: '2026-12-24T10:00:00.000Z',
    }
    await updatePublishRecord(db, record.id, {
      metadata: {
        tags: ['manila statements'],
        tagScores: { 'manila statements': score },
        tagScoreNote: 'VidIQ scored 1 of 2 tags, then stopped: the cap is reached.',
      },
    })
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      expect(model.tagScoreCredits).toBe(5)
      expect(model.items[0]!.spokenText).toBeNull()
      const item = model.items.find((i) => i.targetId === short.id)!
      // Markup out, spaces folded: the words the screen checks the tags against.
      expect(item.spokenText).toBe('EY asked for the Manila statements.')
      expect(item.record).toMatchObject({
        tagScores: { 'manila statements': score },
        tagScoreNote: 'VidIQ scored 1 of 2 tags, then stopped: the cap is reached.',
      })
    } finally {
      await db.delete(publishRecords)
      await db.delete(shorts).where(eq(shorts.id, short.id))
      await db.delete(scripts)
    }
  })
})

describeDb('publishModel altered-content list', () => {
  it('adds the lined-up thumbnails’ people to the master card and leaves a Short’s list alone', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const rows = await db
      .insert(thumbnails)
      .values([
        {
          publishRecordId: master.id,
          position: 0,
          source: 'generated',
          state: 'ready',
          composedKey: 'boom-busters/thumbs/p/a.jpg',
          depicts: ['Jan Marsalek'],
        },
        {
          publishRecordId: master.id,
          position: 1,
          source: 'generated',
          state: 'ready',
          composedKey: 'boom-busters/thumbs/p/b.jpg',
          depicts: ['Jan Marsalek'],
        },
        {
          publishRecordId: master.id,
          position: 2,
          source: 'generated',
          state: 'ready',
          composedKey: 'boom-busters/thumbs/p/c.jpg',
          depicts: ['Not Lined Up'],
        },
      ])
      .returning()
    for (const [at, row] of rows.slice(0, 2).entries()) {
      const title = await addTitleCandidate(db, master.id, {
        text: `Lined up ${at}`,
        origin: 'owner',
      })
      if (!title.ok) throw new Error('the title was not added')
      const lined = await addVariant(db, master.id, { thumbnailId: row.id, titleId: title.row.id })
      expect(lined.ok).toBe(true)
    }
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const masterItem = model.items.find((item) => item.targetType === 'master')!
      expect(masterItem.syntheticLikenesses).toContain('Jan Marsalek')
      expect(masterItem.syntheticLikenesses).not.toContain('Not Lined Up')
      expect(masterItem.syntheticLikenesses.filter((name) => name === 'Jan Marsalek')).toHaveLength(
        1,
      )
      for (const item of model.items.filter((i) => i.targetType === 'short')) {
        expect(item.syntheticLikenesses).not.toContain('Jan Marsalek')
      }
    } finally {
      await db.delete(publishRecords)
    }
  })
})

describeDb('publishModel thumbnail packages', () => {
  it('planning is true while a claim is fresh', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    try {
      const planning = async (): Promise<boolean | undefined> =>
        (await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })).items.find(
          (item) => item.targetType === 'master',
        )?.record?.planning

      expect(await planning()).toBe(false)

      await updatePublishRecord(db, master.id, {
        metadata: { thumbnailSetRequestedAt: new Date().toISOString() },
      })
      expect(await planning()).toBe(true)

      await updatePublishRecord(db, master.id, {
        metadata: { thumbnailSetRequestedAt: new Date(Date.now() - 16 * 60_000).toISOString() },
      })
      expect(await planning()).toBe(false)
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('lists a master’s thumbnails, leaves a stored key without a row alone, and gives a Short none', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await updatePublishRecord(db, master.id, {
      youtubeVideoId: 'abc123',
      metadata: { thumbnailSetNote: 'Planned 1 of 3. Figure: no claim.' },
    })
    await db.insert(thumbnails).values({
      publishRecordId: master.id,
      position: 0,
      source: 'uploaded',
      state: 'ready',
      composedKey: 'boom-busters/thumbs/p/legacy.png',
    })
    const shortRow = (await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })).items.find(
      (item) => item.targetType === 'short',
    )
    if (shortRow) await ensurePublishRecord(db, 'short', shortRow.targetId)
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, {
        presign: async (key) => `https://signed.example/${key}`,
      })
      const masterItem = model.items.find((item) => item.targetType === 'master')!
      expect(masterItem.record?.thumbnails).toMatchObject([
        {
          source: 'uploaded',
          state: 'ready',
          inFlight: false,
          hasImage: true,
          hasPicture: false,
          hasPrevious: false,
          url: 'https://signed.example/boom-busters/thumbs/p/legacy.png',
        },
      ])
      expect(masterItem.record?.thumbnailSetNote).toBe('Planned 1 of 3. Figure: no claim.')
      expect(masterItem.studioUrl).toBe('https://studio.youtube.com/video/abc123/edit')
      for (const item of model.items.filter((i) => i.targetType === 'short')) {
        expect(item.record?.thumbnails ?? []).toEqual([])
        expect(item.thumbnailSetCostUsd).toBeNull()
        expect(item.studioUrl).toBeNull()
        expect(item.styleReferencesLeftOut).toBeNull()
      }
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('the model carries a master’s titles and line-up', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const [uploaded] = await db
      .insert(thumbnails)
      .values({
        publishRecordId: master.id,
        position: 0,
        source: 'uploaded',
        state: 'ready',
        composedKey: 'boom-busters/thumbs/p/legacy.png',
      })
      .returning()
    try {
      const thumbId = uploaded!.id
      const added = await addTitleCandidate(db, master.id, { text: 'One Title', origin: 'owner' })
      const other = await addTitleCandidate(db, master.id, { text: 'Two Title', origin: 'search' })
      if (!added.ok || !other.ok) throw new Error('the titles were not added')
      await setTitleScores(db, [{ id: other.row.id, text: other.row.text, score: 64 }], new Date())
      const lined = await addVariant(db, master.id, { thumbnailId: thumbId, titleId: added.row.id })
      expect(lined.ok).toBe(true)

      const model = await publishModel(db, FIXTURE_PROJECT_ID, {
        presign: async (key) => `https://signed.example/${key}`,
      })
      const record = model.items.find((i) => i.targetType === 'master')!.record!
      expect(record.titles.find((t) => t.text === 'One Title')).toMatchObject({
        origin: 'owner',
        scored: false,
        inLineUp: true,
        locked: false,
      })
      expect(record.titles.find((t) => t.text === 'Two Title')).toMatchObject({
        score: 64,
        scored: true,
        inLineUp: false,
      })
      expect(record.lineUp).toMatchObject({ phase: 'open', testType: null })
      expect(record.lineUp?.variants).toMatchObject([
        {
          title: 'One Title',
          thumbnailId: thumbId,
          thumbnailNumber: 1,
          onVideo: true,
          thumbnailUrl: 'https://signed.example/boom-busters/thumbs/p/legacy.png',
        },
      ])
      expect(record.thumbnails[0]).toMatchObject({ inLineUp: true, locked: false })
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('a Short’s record carries its titles and no line-up', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const shortRow = (await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })).items.find(
      (item) => item.targetType === 'short',
    )
    if (!shortRow) throw new Error('the fixture has no Short')
    const record = await ensurePublishRecord(db, 'short', shortRow.targetId)
    try {
      const added = await addTitleCandidate(db, record.id, {
        text: 'A Short Title',
        origin: 'owner',
      })
      if (!added.ok) throw new Error('the title was not added')
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const item = model.items.find((i) => i.targetId === shortRow.targetId)!
      expect(item.record?.lineUp).toBeNull()
      expect(item.record?.titles).toMatchObject([
        { text: 'A Short Title', score: null, scored: false, pairedWith: null, inLineUp: false },
      ])
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('a package carries its brief, and the master record the cast', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await db.insert(thumbnails).values([
      {
        publishRecordId: master.id,
        position: 0,
        source: 'generated',
        picture: {
          subject: 'A tired auditor over a ledger',
          framing: 'Close, eye level',
          textSide: 'left',
          stillSlotIds: [],
          depicts: [],
        },
      },
      { publishRecordId: master.id, position: 1, source: 'uploaded' },
    ])
    const made: string[] = []
    try {
      for (const name of ['Brief Person One', 'Brief Person Two', 'Brief Person Gone']) {
        made.push(
          (await insertCastMember(db, { projectId: FIXTURE_PROJECT_ID, name, role: 'a test' })).id,
        )
      }
      await setCastPhotos(db, made[0]!, [
        {
          r2Key: 'boom-busters/cast/p/one.jpg',
          contentHash: 'one',
          mimeType: 'image/jpeg',
          width: 100,
          height: 100,
          view: 'front',
          origin: 'uploaded',
        },
      ])
      await dismissCastMember(db, made[2]!)

      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const record = model.items.find((item) => item.targetType === 'master')!.record!
      expect(record.thumbnails).toMatchObject([
        { position: 0, subject: 'A tired auditor over a ledger', framing: 'Close, eye level' },
        { position: 1, subject: '', framing: '' },
      ])
      expect(record.thumbnailCast).toEqual(
        expect.arrayContaining([
          { name: 'Brief Person One', hasPortrait: true },
          { name: 'Brief Person Two', hasPortrait: false },
        ]),
      )
      expect(record.thumbnailCast.map((member) => member.name)).not.toContain('Brief Person Gone')
      expect(record.thumbnailDismissed).toContain('Brief Person Gone')
      for (const item of model.items.filter((i) => i.targetType === 'short')) {
        expect(item.record?.thumbnailCast ?? []).toEqual([])
        expect(item.record?.thumbnailDismissed ?? []).toEqual([])
      }
    } finally {
      for (const id of made) await deleteCastMember(db, id)
      await db.delete(publishRecords)
    }
  })

  it('a package with a previous picture maps to hasPrevious', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await db.insert(thumbnails).values([
      {
        publishRecordId: master.id,
        position: 0,
        source: 'generated',
        pictureKey: 'boom-busters/thumbs/p/art-new.png',
        previousPictureKey: 'boom-busters/thumbs/p/art-old.png',
      },
      {
        publishRecordId: master.id,
        position: 1,
        source: 'generated',
        pictureKey: 'boom-busters/thumbs/p/art-only.png',
      },
    ])
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const masterItem = model.items.find((item) => item.targetType === 'master')!
      expect(masterItem.record?.thumbnails).toMatchObject([
        { position: 0, hasPicture: true, hasPrevious: true },
        { position: 1, hasPicture: true, hasPrevious: false },
      ])
    } finally {
      await db.delete(publishRecords)
    }
  })

  it("a package's highlight reaches the card", async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await db.insert(thumbnails).values({
      publishRecordId: master.id,
      position: 0,
      source: 'generated',
      headline: 'THE CRASH',
      highlight: 'crash',
    })
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const masterItem = model.items.find((item) => item.targetType === 'master')!
      expect(masterItem.record?.thumbnails).toMatchObject([{ highlight: 'crash' }])
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('prices three places for a master with no record', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const { thumbnailSetEstimateUsd } = await import('./thumbnail-set')
    const channel = await channelForProject(db, FIXTURE_PROJECT_ID)
    const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
    const masterItem = model.items.find((item) => item.targetType === 'master')!
    expect(masterItem.record).toBeNull()
    expect(masterItem.thumbnailSetCostUsd).toBe(
      await thumbnailSetEstimateUsd(channel.channelId, THUMBNAILS_MAX),
    )
    expect(masterItem.thumbnailSetCostUsd).toBeGreaterThan(0)
  })

  it('a film with no record can still have one picture priced, and three made', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const { thumbnailSetEstimateUsd } = await import('./thumbnail-set')
    const channel = await channelForProject(db, FIXTURE_PROJECT_ID)
    const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
    const film = model.items.find((item) => item.targetType === 'master')!
    expect(film.freePictures).toBe(THUMBNAILS_MAX)
    expect(film.pictureCostUsd).toBe(await thumbnailSetEstimateUsd(channel.channelId, 1))
    expect(film.pictureCostUsd).toBeGreaterThan(0)
    const short = model.items.find((item) => item.targetType === 'short')
    if (short) expect(short).toMatchObject({ freePictures: 0, pictureCostUsd: null })
  })

  it('one picture is still priced when no place is free', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const master = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    await db.insert(thumbnails).values(
      [0, 1, 2].map((position) => ({
        publishRecordId: master.id,
        position,
        source: 'uploaded' as const,
        state: 'ready' as const,
        composedKey: `boom-busters/thumbs/p/${position}.png`,
      })),
    )
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const film = model.items.find((item) => item.targetType === 'master')!
      expect(film).toMatchObject({ freePictures: 0, thumbnailSetCostUsd: null })
      expect(film.pictureCostUsd).toBeGreaterThan(0)
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('a failed price read logs and leaves the cost empty', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const thumbnailSet = await import('./thumbnail-set')
    const failure = new Error('price table unreadable')
    const read = vi.spyOn(thumbnailSet, 'thumbnailRouteFacts').mockRejectedValue(failure)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const masterItem = model.items.find((item) => item.targetType === 'master')!
      expect(masterItem.thumbnailSetCostUsd).toBeNull()
      expect(logged).toHaveBeenCalledTimes(1)
      expect(logged).toHaveBeenCalledWith('[thumbnails] could not read the route', failure)
    } finally {
      read.mockRestore()
      logged.mockRestore()
    }
  })
})

describeDb('publishModel cohesion', () => {
  async function projectOn(keywords: string[], title: string) {
    const channel = await createChannel(db, {
      name: 'Cohesion channel',
      handle: null,
      slug: `cohesion-${Math.random().toString(36).slice(2, 8)}`,
      settings: DEFAULT_SETTINGS,
      bible: { ...EMPTY_BIBLE, formats: [{ ...defaultFormat('Main'), keywords }] },
    })
    const kase = await createCase(db, {
      channelId: channel.id,
      title: 'Cleopatra',
      category: 'con',
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Cleopatra' })
    const record = await ensurePublishRecord(db, 'master', project.id)
    await updatePublishRecord(db, record.id, { metadata: { title } })
    return project
  }

  it('reports a miss in the format column when the title lacks the lead keyword', async () => {
    await seed(db)
    const project = await projectOn(['documentary'], 'Cleopatra and the asp')
    const { cohesion } = (await publishModel(db, project.id, { presign: null })).items[0]!
    expect(cohesion?.cells.title.format).toBe('miss')
    expect(cohesion?.cells.title.topic).toBe('hit')
  })

  it('reports the format column as not set, with a gap, on a default format', async () => {
    await seed(db)
    const project = await projectOn([], 'Cleopatra and the asp')
    const { cohesion } = (await publishModel(db, project.id, { presign: null })).items[0]!
    expect(cohesion?.cells.title.format).toBe('none')
    expect(cohesion?.gaps).toContain('No format keywords set')
  })

  it('the keyword panel reads the title the line-up put on the record', async () => {
    await seed(db)
    const project = await projectOn(['documentary'], 'Placeholder')
    const record = await ensurePublishRecord(db, 'master', project.id)
    // The line-up owns the title: take the stand-in off, as a master with no variant reads.
    await updatePublishRecord(db, record.id, { metadata: {} })
    const bare = (await publishModel(db, project.id, { presign: null })).items[0]!
    expect(bare.cohesion?.cells.title.format).toBe('miss')
    expect(bare.cohesion?.cells.title.topic).toBe('miss')

    const [thumb] = await db
      .insert(thumbnails)
      .values({
        publishRecordId: record.id,
        position: 0,
        source: 'uploaded',
        state: 'ready',
        composedKey: 'boom-busters/thumbs/p/cohesion.png',
      })
      .returning()
    const added = await addTitleCandidate(db, record.id, {
      text: 'Cleopatra, a documentary',
      origin: 'owner',
    })
    if (!added.ok) throw new Error('the title was not added')
    const lined = await addVariant(db, record.id, { thumbnailId: thumb!.id, titleId: added.row.id })
    expect(lined.ok).toBe(true)
    const item = (await publishModel(db, project.id, { presign: null })).items[0]!
    expect(item.record?.title).toBe('Cleopatra, a documentary')
    expect(item.cohesion?.cells.title.format).toBe('hit')
    expect(item.cohesion?.cells.title.topic).toBe('hit')
  })

  it('does not credit an unwritten description with the generated hook', async () => {
    await seed(db)
    await db.delete(publishRecords)
    // Its own script version, so the hook is real and starts with a known word.
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The rise',
      contentMd: '# The rise\n\nTelegraph poles ran across the plain.',
      estRuntimeSec: 10,
    })
    const original = await currentBible(db, FIRST_CHANNEL_ID)
    try {
      const { hook } = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      expect(hook).not.toBe('')
      const lead = hook.split(/\s+/)[0]!
      expect(lead).toBe('Telegraph')
      const withLead = {
        ...original.bible,
        formats: [{ ...original.bible.formats[0]!, keywords: [lead] }],
      }
      // The helper puts the channel and the project back, and drops the version.
      await withTemporaryBible(db, FIRST_CHANNEL_ID, withLead, async () => {
        const frozen = await currentBible(db, FIRST_CHANNEL_ID)
        await moveProjectBible(db, FIXTURE_PROJECT_ID, frozen.id)
        const { cohesion } = (await publishModel(db, FIXTURE_PROJECT_ID, { presign: null }))
          .items[0]!
        expect(cohesion?.cells.descriptionOpening.format).toBe('miss')
      })
    } finally {
      await db.delete(scripts)
    }
  })

  it('has no report for a Short', async () => {
    await seed(db)
    const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
    for (const item of model.items.filter((i) => i.targetType === 'short')) {
      expect(item.cohesion).toBeNull()
    }
  })
})

describe('spokenIntro', () => {
  const none = { introLine: '', outroLine: '' }
  const md = ['# The rise', 'One two [pause] three four.', 'Five six seven eight nine ten.'].join(
    '\n\n',
  )

  it('takes round(30 x wordsPerMinute / 60) words, skipping headings and markup', () => {
    // 120 wpm: 60 words, so the whole chapter; 8 words at 16 wpm.
    expect(spokenIntro(md, 120, none)).toBe('One two three four. Five six seven eight nine ten.')
    expect(spokenIntro(md, 16, none)).toBe('One two three four. Five six seven eight')
  })

  it('is empty for an empty chapter', () => {
    expect(spokenIntro('', 150, none)).toBe('')
  })

  it("starts after the format's fixed opening line", () => {
    const withLine = ['Settle in.', md].join('\n\n')
    const format = { introLine: 'Settle in.', outroLine: '' }
    expect(spokenIntro(withLine, 16, format)).toBe('One two three four. Five six seven eight')
    expect(spokenIntro(withLine, 16, none)).toBe('Settle in. One two three four. Five six')
  })
})

describeDb('publishModel waits', () => {
  it('uploads resume at the next quota day once the limit is reached, and only then', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const channel = await channelForProject(db, FIXTURE_PROJECT_ID)
    await updateChannelSettings(db, channel.channelId, { publish: { dailyUploadBudget: 1 } })
    try {
      const before = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      expect(before).toMatchObject({ uploadsToday: 0, uploadsResumeAtIso: null })
      const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
      await db
        .update(publishRecords)
        .set({ uploadStartedAt: new Date() })
        .where(eq(publishRecords.id, record.id))
      const after = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      expect(after.uploadsToday).toBe(1)
      expect(after.uploadsResumeAtIso).toBe(nextQuotaDay(new Date()).toISOString())
    } finally {
      await db.delete(publishRecords)
      await updateChannelSettings(db, channel.channelId, { publish: { dailyUploadBudget: 6 } })
    }
  })

  it('carries a wait still ahead and drops one more than 15 minutes past', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const read = async (uploadWaitsUntil: string) => {
      await updatePublishRecord(db, record.id, {
        metadata: { uploadWaitsUntil, youtubeTextPending: true },
      })
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      return model.items.find((item) => item.targetType === 'master')!.record!
    }
    const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString()
    try {
      const ahead = minutes(60)
      expect(await read(ahead)).toMatchObject({
        uploadWaitsUntilIso: ahead,
        youtubeTextPending: true,
      })
      const justPast = minutes(-10)
      expect((await read(justPast)).uploadWaitsUntilIso).toBe(justPast)
      expect((await read(minutes(-16))).uploadWaitsUntilIso).toBeNull()
    } finally {
      await db.delete(publishRecords)
    }
  })

  it('the waiting titles are places on the film', async () => {
    await seed(db)
    await db.delete(publishRecords)
    const record = await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)
    const added = await addTitleCandidate(db, record.id, { text: 'Waiting', origin: 'owner' })
    if (!added.ok) throw new Error('the title was not added')
    await updatePublishRecord(db, record.id, {
      metadata: { waitingTitles: [{ titleId: added.row.id, place: 0 }] },
    })
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      const film = model.items.find((item) => item.targetType === 'master')!.record!
      expect(film.lineUp!.places).toEqual([
        { kind: 'waiting', place: 0, titleId: added.row.id, title: 'Waiting' },
      ])
      expect(film.titles[0]!.place).toBe(0)
    } finally {
      await db.delete(publishRecords)
    }
  })

  it("a Short's Studio page is linked once it has a video", async () => {
    await seed(db)
    await db.delete(publishRecords)
    const short = await insertShort(db, {
      projectId: FIXTURE_PROJECT_ID,
      segmentRef: { chapterId: 'c', fromParagraph: 0, toParagraph: 0 },
      title: 'On YouTube',
      kind: 'excerpt',
    })
    const record = await ensurePublishRecord(db, 'short', short.id)
    await updatePublishRecord(db, record.id, { status: 'live', youtubeVideoId: 'abc123def45' })
    try {
      const model = await publishModel(db, FIXTURE_PROJECT_ID, { presign: null })
      expect(model.items.find((item) => item.targetId === short.id)!.studioUrl).toBe(
        'https://studio.youtube.com/video/abc123def45/edit',
      )
    } finally {
      await db.delete(publishRecords)
      await db.delete(shorts).where(eq(shorts.id, short.id))
    }
  })
})
