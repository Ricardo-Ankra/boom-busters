// @vitest-environment node

import {
  castMembers,
  channelCharacters,
  channelForProject,
  createCase,
  createChannel,
  createChannelCharacter,
  dismissChannelCharacter,
  createProjectFromCase,
  createScriptVersion,
  deleteCastMember,
  deleteProjectSet,
  dismissCastMember,
  dismissProjectSet,
  FIXTURE_PROJECT_ID,
  getProject,
  insertCastMember,
  insertProjectSet,
  listCastMembers,
  listProjectSets,
  projectSets,
  requireTestDatabase,
  restorableCastNames,
  saveChapter,
  seed,
  setCastPhotos,
  setChannelCharacterPhotos,
  setProjectDirection,
  setScriptOutline,
} from '@boom-busters/db'
import {
  BridgeAnswerPending,
  DEFAULT_SETTINGS,
  DirectorsBookSchema,
  EMPTY_BIBLE,
} from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { NonRetriableError } from 'inngest'
import { MAX_OUTPUT_TOKENS, mockDirectorsBook } from '@boom-busters/providers'
import type * as Db from '@boom-busters/db'
import type * as Storage from '@/lib/storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FROZEN_BIBLE_INCOMPLETE_MESSAGE } from '@/lib/bible-gate'
import { db } from '@/lib/db'
import { portraitsDue } from './cast-portraits'
import {
  draftDirectorsBook,
  jobLabels,
  loadDirectionInputs,
  loadOrDraftDirectorsBook,
  planChapterSlots,
  planFindings,
} from './direction'
import type { TimedParagraph } from './shot-list'

const callLlm = vi.hoisted(() => vi.fn())
vi.mock('@/lib/llm', () => ({ callLlm }))

// The frozen bible's castMode, set per test; every other read is the real one.
const frozenCastMode = vi.hoisted(() => ({ value: undefined as 'real' | 'invented' | undefined }))
vi.mock('@boom-busters/db', async (importOriginal) => {
  const actual = await importOriginal<typeof Db>()
  return {
    ...actual,
    channelForProject: async (...args: Parameters<typeof actual.channelForProject>) => {
      const frozen = await actual.channelForProject(...args)
      return frozenCastMode.value
        ? { ...frozen, bible: { ...frozen.bible, castMode: frozenCastMode.value } }
        : frozen
    },
  }
})

// Storage is R2, which tests never reach: a copy is a spy, and the key helper is the real one.
const storage = vi.hoisted(() => ({ configured: true, copyObject: vi.fn() }))
vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof Storage>()
  return {
    ...actual,
    storageConfigured: () => storage.configured,
    copyObject: storage.copyObject,
  }
})

// The notice store has its own tests (decision 293); here only what the
// draft hands it matters.
const recordRepairs = vi.hoisted(() => vi.fn())
vi.mock('@/lib/notices', () => ({ recordRepairs, recordStop: vi.fn() }))

/**
 * The direction helpers against the real database, in mock-provider mode
 * (decision 252): the outline's tension fields reach the prompt inputs, a
 * book is drafted once, and an owner-edited book is reused rather than
 * overwritten.
 */

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('direction helpers (mock mode)', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    recordRepairs.mockReset()
    await seed(db)
    await setProjectDirection(db, FIXTURE_PROJECT_ID, null)
    // Sets from an earlier test are not this test's business.
    for (const set of await listProjectSets(db, FIXTURE_PROJECT_ID)) {
      await deleteProjectSet(db, set.id)
    }
    // A dismissed row still occupies the (project, name) unique index, and
    // `seedSetsFromLocations` checks the name against EVERY row for the
    // project, live or dismissed (the producer's removals stick), so a
    // leftover dismissed "[mock] Headquarters" from an earlier run of this
    // suite would silently block reseeding. Revive, then hard-delete.
    const revived = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: '[mock] Headquarters',
    })
    await deleteProjectSet(db, revived.id)
    const script = await createScriptVersion(db, FIXTURE_PROJECT_ID)
    await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'The audit',
      contentMd: 'First paragraph.\n\n[long pause]\n\nSecond paragraph.',
      estRuntimeSec: 30,
    })
    await setScriptOutline(db, script.id, {
      centralQuestion: 'Where was the money?',
      chapters: [
        { title: 'The audit', beat: 'x'.repeat(30), withhold: 'The trustee', targetWords: 300 },
      ],
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    frozenCastMode.value = undefined
    storage.configured = true
    storage.copyObject.mockReset()
  })

  describe('seeding by the frozen bible castMode (invented cast)', () => {
    async function castNames(): Promise<{ name: string; kind: string }[]> {
      return (await listCastMembers(db, FIXTURE_PROJECT_ID)).map(({ name, kind }) => ({
        name,
        kind,
      }))
    }
    async function emptyCast(): Promise<void> {
      for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
        await deleteCastMember(db, member.id)
      }
    }

    it('seeds characters and no principals when the frozen bible is invented', async () => {
      await emptyCast()
      frozenCastMode.value = 'invented'
      try {
        const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
        expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya'])
        expect(await castNames()).toEqual([{ name: '[mock] Maya', kind: 'invented' }])
      } finally {
        await emptyCast()
      }
    })

    it('tells a redraft the removed characters, so it names them exactly (decision 536)', async () => {
      // Removed members other suites left on the fixture would be listed too:
      // start from a cast with no rows at all.
      await db.delete(castMembers).where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
      frozenCastMode.value = 'invented'
      try {
        await insertCastMember(db, {
          projectId: FIXTURE_PROJECT_ID,
          name: 'Daniel',
          role: 'friend',
        })
        const helen = await insertCastMember(db, {
          projectId: FIXTURE_PROJECT_ID,
          name: 'Helen',
          role: 'the viewer',
        })
        await db
          .update(castMembers)
          .set({ kind: 'invented' })
          .where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
        await dismissCastMember(db, helen.id)

        const inputs = await loadDirectionInputs(FIXTURE_PROJECT_ID)
        expect(inputs.removedCast).toEqual([
          { name: 'Helen', role: 'the viewer', kind: 'invented' },
        ])

        // The live route: Helen is listed by name and role, after the live cast.
        vi.stubEnv('MOCK_PROVIDERS', '')
        callLlm.mockReset()
        callLlm.mockResolvedValueOnce({
          text: JSON.stringify(
            mockDirectorsBook({ caseTitle: 'x', chapterCount: 1, castMode: 'invented' }),
          ),
        })
        await draftDirectorsBook(FIXTURE_PROJECT_ID)
        const request = callLlm.mock.calls[0]?.[0] as { messages: { content: string }[] }
        expect(request.messages[1]?.content).toContain(
          '- Daniel, friend\n\nRemoved from the cast (reuse the exact name if the film still needs this person):\n- Helen, the viewer\n\n',
        )

        // The mock route names her again: she stays removed, nobody new is
        // cast in her place, and Restore from the book can bring her back.
        vi.stubEnv('MOCK_PROVIDERS', '1')
        const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
        expect(book.characters.map((c) => c.name)).toContain('Helen')
        expect(await castNames()).toEqual([
          { name: 'Daniel', kind: 'invented' },
          { name: '[mock] Maya', kind: 'invented' },
        ])
        expect(await restorableCastNames(db, FIXTURE_PROJECT_ID, book.characters)).toEqual([
          'Helen',
        ])
      } finally {
        await db.delete(castMembers).where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
      }
    })

    it('seeds characters again from a stored invented book', async () => {
      await emptyCast()
      frozenCastMode.value = 'invented'
      try {
        await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
        await emptyCast()
        await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
        expect(await castNames()).toEqual([{ name: '[mock] Maya', kind: 'invented' }])
      } finally {
        await emptyCast()
      }
    })

    it('redrafts a real-cast book once the project is on an invented bible', async () => {
      await emptyCast()
      const realBook = mockDirectorsBook({
        caseTitle: 'T',
        chapterCount: 1,
        cast: [{ name: 'Thomas Gilovich', role: 'Psychologist', identityString: '', kind: 'real' }],
      })
      await setProjectDirection(db, FIXTURE_PROJECT_ID, realBook)
      frozenCastMode.value = 'invented'
      try {
        const book = await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
        expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya'])
        expect(book.principals.some((p) => p.depiction === 'likeness')).toBe(false)
        expect(
          DirectorsBookSchema.parse((await getProject(db, FIXTURE_PROJECT_ID))?.direction),
        ).toEqual(book)
        expect(await castNames()).toEqual([{ name: '[mock] Maya', kind: 'invented' }])
      } finally {
        await emptyCast()
      }
    })

    it('reuses an invented book the producer emptied of characters', async () => {
      await emptyCast()
      frozenCastMode.value = 'invented'
      try {
        const drafted = await draftDirectorsBook(FIXTURE_PROJECT_ID)
        const emptied = { ...drafted, characters: [] }
        await setProjectDirection(db, FIXTURE_PROJECT_ID, emptied)
        await emptyCast()
        expect(await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)).toEqual(emptied)
        expect(await castNames()).toEqual([])
      } finally {
        await emptyCast()
      }
    })

    it('reuses a stored book and seeds its principals under an incomplete frozen bible', async () => {
      const channel = await createChannel(db, {
        name: 'Blank channel',
        handle: null,
        slug: `blank-${Math.random().toString(36).slice(2, 8)}`,
        settings: DEFAULT_SETTINGS,
        bible: EMPTY_BIBLE,
      })
      const kase = await createCase(db, { channelId: channel.id, title: 'T', category: 'collapse' })
      const blank = await createProjectFromCase(db, { caseId: kase.id, title: 'T' })
      callLlm.mockClear()
      const stored = mockDirectorsBook({
        caseTitle: 'T',
        chapterCount: 1,
        cast: [{ name: 'Emad Mostaque', role: 'Founder', identityString: '', kind: 'real' }],
      })
      await setProjectDirection(db, blank.id, stored)

      const book = await loadOrDraftDirectorsBook(blank.id)

      expect(book).toEqual(stored)
      expect((await listCastMembers(db, blank.id)).map((m) => m.name)).toEqual(['Emad Mostaque'])
      expect(callLlm).not.toHaveBeenCalled()
    })

    describe("the channel's recurring character", () => {
      const front = (hash: string, view: 'front' | 'three-quarter' = 'front') => ({
        r2Key: `boom-busters/channels/c/characters/k/${hash}.png`,
        contentHash: hash,
        mimeType: 'image/png' as const,
        width: 1024,
        height: 1024,
        view,
        origin: 'generated' as const,
      })

      async function withCharacter(
        photos: ReturnType<typeof front>[],
        run: (character: { id: string; name: string }) => Promise<void>,
      ): Promise<void> {
        const { channelId } = await channelForProject(db, FIXTURE_PROJECT_ID)
        const created = await createChannelCharacter(db, {
          channelId,
          name: 'Mara',
          role: 'the viewer, painted',
          identityString: 'a quiet figure in a grey coat',
          guardrail: 'never mocked',
        })
        if (photos.length > 0) await setChannelCharacterPhotos(db, created.id, photos)
        try {
          await run(created)
        } finally {
          await emptyCast()
          await db.delete(channelCharacters).where(eq(channelCharacters.id, created.id))
        }
      }

      it('seeds the character first, with copied photos, and owes it no portrait', async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        await withCharacter([front('f1'), front('t1', 'three-quarter')], async (character) => {
          const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
          const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
          expect(member).toMatchObject({
            name: 'Mara',
            kind: 'invented',
            channelCharacterId: character.id,
          })
          expect(member!.photos.map((photo) => photo.r2Key)).toEqual([
            `boom-busters/cast/${FIXTURE_PROJECT_ID}/f1.png`,
            `boom-busters/cast/${FIXTURE_PROJECT_ID}/t1.png`,
          ])
          expect(storage.copyObject).toHaveBeenCalledTimes(2)
          expect(storage.copyObject).toHaveBeenCalledWith(
            'boom-busters/channels/c/characters/k/f1.png',
            `boom-busters/cast/${FIXTURE_PROJECT_ID}/f1.png`,
          )
          // The mock book keeps the channel's protagonist, with no invented stand-in beside it.
          expect(book.characters.map((c) => c.name)).toEqual(['Mara'])
          expect(await portraitsDue(FIXTURE_PROJECT_ID)).toEqual([])
        })
      })

      it('never seeds the character on a real-mode project', async () => {
        await emptyCast()
        frozenCastMode.value = 'real'
        await withCharacter([front('f1')], async () => {
          await draftDirectorsBook(FIXTURE_PROJECT_ID)
          const members = await listCastMembers(db, FIXTURE_PROJECT_ID)
          expect(members.filter((m) => m.channelCharacterId)).toEqual([])
          expect(storage.copyObject).not.toHaveBeenCalled()
        })
      })

      it('a second draft neither duplicates the member nor copies again', async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        await withCharacter([front('f1')], async () => {
          await draftDirectorsBook(FIXTURE_PROJECT_ID)
          await draftDirectorsBook(FIXTURE_PROJECT_ID)
          const members = await listCastMembers(db, FIXTURE_PROJECT_ID)
          expect(members.filter((m) => m.name === 'Mara')).toHaveLength(1)
          expect(storage.copyObject).toHaveBeenCalledTimes(1)
        })
      })

      it("dismissing the channel character leaves the film's copied photos", async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        await withCharacter([front('f1')], async (character) => {
          await draftDirectorsBook(FIXTURE_PROJECT_ID)
          await dismissChannelCharacter(db, character.id)
          const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
          expect(member!.name).toBe('Mara')
          expect(member!.photos.map((photo) => photo.r2Key)).toEqual([
            `boom-busters/cast/${FIXTURE_PROJECT_ID}/f1.png`,
          ])
        })
      })

      it('skips the character, and still drafts the book, when storage is not configured', async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        storage.configured = false
        await withCharacter([front('f1')], async () => {
          const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
          expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya'])
          expect(storage.copyObject).not.toHaveBeenCalled()
        })
      })

      it('skips a character with no front photo', async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        await withCharacter([front('t1', 'three-quarter')], async () => {
          await draftDirectorsBook(FIXTURE_PROJECT_ID)
          const members = await listCastMembers(db, FIXTURE_PROJECT_ID)
          expect(members.filter((m) => m.channelCharacterId)).toEqual([])
          expect(storage.copyObject).not.toHaveBeenCalled()
        })
      })

      it('tells the live book the protagonist is already cast', async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        vi.stubEnv('MOCK_PROVIDERS', '')
        callLlm.mockReset()
        await withCharacter([front('f1')], async () => {
          callLlm.mockResolvedValue({
            text: JSON.stringify(mockDirectorsBook({ caseTitle: 'T', chapterCount: 1 })),
          })
          await draftDirectorsBook(FIXTURE_PROJECT_ID).catch(() => undefined)
          const request = callLlm.mock.calls[0]?.[0] as { system: string } | undefined
          expect(request?.system).toContain('The protagonist is already cast: Mara')
        })
      })

      it('a redraft over an older protagonist puts the character first and re-roles the old one (decision 544)', async () => {
        await emptyCast()
        frozenCastMode.value = 'invented'
        vi.stubEnv('MOCK_PROVIDERS', '')
        callLlm.mockReset()
        // The embarrassing-moments film: a book drafted before the channel
        // character existed made Helen the viewer and filled the three places.
        for (const [name, role] of [
          ['Helen', "The protagonist, the 'you' of the narration"],
          ['Daniel', "Helen's husband, across the table"],
          ['Priya', 'A colleague at the board meeting'],
        ] as const) {
          await insertCastMember(db, {
            projectId: FIXTURE_PROJECT_ID,
            name,
            role,
            kind: 'invented',
          })
        }
        const person = (name: string, role: string) => ({
          name,
          role,
          identityString: `${name}'s look`,
          guardrail: 'never mocked',
        })
        const answer = (helenRole: string) => ({
          text: JSON.stringify({
            ...mockDirectorsBook({ caseTitle: 'T', chapterCount: 1 }),
            characters: [
              person('Helen', helenRole),
              person('Daniel', "Helen's husband, across the table"),
              person('Priya', 'A colleague at the board meeting'),
            ],
          }),
        })
        callLlm
          .mockResolvedValueOnce(answer("The protagonist, the 'you' of the narration"))
          .mockResolvedValueOnce(answer("Mara's sister, at the dinner table"))
        await withCharacter([front('f1')], async () => {
          const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
          expect(callLlm).toHaveBeenCalledTimes(2)
          const retry = callLlm.mock.calls[1]?.[0] as { messages: { content: string }[] }
          expect(JSON.stringify(retry.messages)).toContain('claims the viewer')
          expect(book.characters.map((c) => c.name)).toEqual(['Mara', 'Helen', 'Daniel', 'Priya'])
          expect(book.characters[0]!.identityString).toBe('a quiet figure in a grey coat')
          const helen = (await listCastMembers(db, FIXTURE_PROJECT_ID)).find(
            (m) => m.name === 'Helen',
          )
          expect(helen!.role).toBe("Mara's sister, at the dinner table")
        })
      })
    })

    it('seeds principals as today when the frozen bible is real', async () => {
      await emptyCast()
      await insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'Emad Mostaque',
        role: 'Founder',
      })
      const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
      expect(book.characters).toEqual([])
      expect((await castNames()).map((m) => m.kind)).toEqual(['real'])
      await emptyCast()
    })
  })

  it('drafts the cast into the book as likeness principals (decision 253)', async () => {
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, member.id)
    }
    await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    const inputs = await loadDirectionInputs(FIXTURE_PROJECT_ID)
    expect(inputs.cast).toEqual([
      { name: 'Emad Mostaque', role: 'Founder', identityString: '', kind: 'real' },
    ])
    // No photograph yet, so nothing for the shot list to treat as photographed.
    expect(inputs.photographed).toEqual([])
    const book = await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
    expect(book.principals[0]).toMatchObject({ name: 'Emad Mostaque', depiction: 'likeness' })
  })

  it('seeds the cast from the principals a live draft names (decision 253 (j))', async () => {
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, member.id)
    }
    // The mock book carries only an anonymous principal, so this test plays
    // the live route: the model's answer is a book that names two people.
    vi.stubEnv('MOCK_PROVIDERS', '')
    const answer = mockDirectorsBook({
      caseTitle: 'Stability AI',
      chapterCount: 1,
      cast: [
        {
          name: 'Emad Mostaque',
          role: 'Founder',
          identityString: 'oval face, short dark hair',
          kind: 'real',
        },
        { name: 'Prem Akkaraju', role: 'CEO from 2024', identityString: '', kind: 'real' },
      ],
    })
    callLlm.mockResolvedValueOnce({ text: JSON.stringify(answer) })

    const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
    expect(book.principals.map((p) => p.name)).toContain('[mock] The chief executive')

    const cast = await listCastMembers(db, FIXTURE_PROJECT_ID)
    expect(cast.map((m) => m.name)).toEqual(['Emad Mostaque', 'Prem Akkaraju'])
    expect(cast[0]).toMatchObject({
      role: 'Founder',
      identityString: 'oval face, short dark hair',
      guardrail: '[mock] never handling cash; never in handcuffs; never mocked',
      photos: [],
    })
    // The anonymous principal is not a person the producer can photograph.
    expect(cast.map((m) => m.name)).not.toContain('[mock] The chief executive')

    // Drafting again adds nobody twice.
    callLlm.mockResolvedValueOnce({ text: JSON.stringify(answer) })
    await draftDirectorsBook(FIXTURE_PROJECT_ID)
    expect(await listCastMembers(db, FIXTURE_PROJECT_ID)).toHaveLength(2)
  })

  it('drafting the book seeds a set for each of its locations (decision 264)', async () => {
    await draftDirectorsBook(FIXTURE_PROJECT_ID)
    const sets = await listProjectSets(db, FIXTURE_PROJECT_ID)
    expect(sets.map((set) => set.name)).toEqual(['[mock] Headquarters'])
    expect(sets[0]?.look).toBe('[mock] glass box on a business park, grey sky')
  })

  it('a second draft does not duplicate the sets', async () => {
    await draftDirectorsBook(FIXTURE_PROJECT_ID)
    await draftDirectorsBook(FIXTURE_PROJECT_ID)
    const sets = await listProjectSets(db, FIXTURE_PROJECT_ID)
    expect(sets).toHaveLength(1)
  })

  it('tells a redraft every set, live then removed, so it reuses their names (decision 535)', async () => {
    // Removed sets other suites left on the fixture are listed too; this test
    // needs a project with none, so it clears every row, removed ones included.
    await db.delete(projectSets).where(eq(projectSets.projectId, FIXTURE_PROJECT_ID))
    const table = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'The dinner table',
      look: 'a long oak table',
    })
    const kitchen = await insertProjectSet(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: "Helen's kitchen",
      look: 'a narrow galley kitchen',
    })
    await dismissProjectSet(db, kitchen.id)
    try {
      const inputs = await loadDirectionInputs(FIXTURE_PROJECT_ID)
      expect(inputs.sets).toEqual([
        { name: 'The dinner table', look: 'a long oak table' },
        { name: "Helen's kitchen", look: 'a narrow galley kitchen' },
      ])

      // The live route: the request names both rooms ahead of the chapters.
      vi.stubEnv('MOCK_PROVIDERS', '')
      callLlm.mockReset()
      callLlm.mockResolvedValueOnce({
        text: JSON.stringify(mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 })),
      })
      await draftDirectorsBook(FIXTURE_PROJECT_ID)
      const request = callLlm.mock.calls[0]?.[0] as { messages: { content: string }[] }
      expect(request.messages[1]?.content).toContain(
        "Sets, already built (reuse the exact name for the same place):\n- The dinner table. Look: a long oak table\n- Helen's kitchen. Look: a narrow galley kitchen\n\n",
      )

      // The mock route reuses the names as the prompt asks: no second dinner
      // table, and the removed kitchen stays removed. The live draft above
      // seeded the headquarters, so it is live and listed before the kitchen.
      vi.stubEnv('MOCK_PROVIDERS', '1')
      const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
      expect(book.locations.map((location) => location.name)).toEqual([
        'The dinner table',
        '[mock] Headquarters',
        "Helen's kitchen",
      ])
      expect((await listProjectSets(db, FIXTURE_PROJECT_ID)).map((set) => set.name)).toEqual([
        'The dinner table',
        '[mock] Headquarters',
      ])
    } finally {
      await deleteProjectSet(db, table.id)
      await deleteProjectSet(db, kitchen.id)
    }
  })

  describe('a redraft that starts the cast and the sets over (decision 550)', () => {
    const person = (name: string, role: string) => ({
      name,
      role,
      identityString: `${name}'s new look`,
      guardrail: 'never mocked',
    })

    /** No cast and no set rows at all, removed ones included. */
    async function emptyFilm(): Promise<void> {
      await db.delete(castMembers).where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
      await db.delete(projectSets).where(eq(projectSets.projectId, FIXTURE_PROJECT_ID))
    }

    /** Daniel live and Helen removed; the dinner table built and the kitchen removed. */
    async function removedHelenAndKitchen(): Promise<{ helenId: string; kitchenId: string }> {
      await insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'Daniel',
        role: 'friend',
        kind: 'invented',
      })
      const helen = await insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'Helen',
        role: 'the viewer',
        kind: 'invented',
      })
      await dismissCastMember(db, helen.id)
      await insertProjectSet(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'The dinner table',
        look: 'a long oak table',
      })
      const kitchen = await insertProjectSet(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: "Helen's kitchen",
        look: 'a narrow galley kitchen',
      })
      await dismissProjectSet(db, kitchen.id)
      return { helenId: helen.id, kitchenId: kitchen.id }
    }

    const removedCastNames = async () =>
      (
        await db
          .select({ name: castMembers.name, dismissedAt: castMembers.dismissedAt })
          .from(castMembers)
          .where(eq(castMembers.projectId, FIXTURE_PROJECT_ID))
      )
        .filter((row) => row.dismissedAt !== null)
        .map((row) => row.name)
    const removedSetNames = async () =>
      (
        await db
          .select({ name: projectSets.name, dismissedAt: projectSets.dismissedAt })
          .from(projectSets)
          .where(eq(projectSets.projectId, FIXTURE_PROJECT_ID))
      )
        .filter((row) => row.dismissedAt !== null)
        .map((row) => row.name)

    it('keeps the removed names from the book, and casts and builds what it writes as new', async () => {
      await emptyFilm()
      frozenCastMode.value = 'invented'
      try {
        const { helenId, kitchenId } = await removedHelenAndKitchen()

        const inputs = await loadDirectionInputs(FIXTURE_PROJECT_ID, { fresh: true })
        expect(inputs.removedCast).toEqual([])
        expect(inputs.sets).toEqual([{ name: 'The dinner table', look: 'a long oak table' }])

        // The live route. The book happens to write a Helen and a kitchen of its
        // own: with the removals forgotten they are new, not offered for restore.
        vi.stubEnv('MOCK_PROVIDERS', '')
        callLlm.mockReset()
        callLlm.mockResolvedValueOnce({
          text: JSON.stringify({
            ...mockDirectorsBook({ caseTitle: 'x', chapterCount: 1, castMode: 'invented' }),
            characters: [person('Helen', 'the viewer'), person('Daniel', 'friend')],
            locations: [
              { name: 'The dinner table', look: 'a long oak table' },
              { name: "Helen's kitchen", look: 'a bright kitchen, new' },
            ],
          }),
        })
        const book = await draftDirectorsBook(FIXTURE_PROJECT_ID, undefined, { fresh: true })

        const request = callLlm.mock.calls[0]?.[0] as {
          system: string
          messages: { content: string }[]
        }
        const sent = request.system + request.messages.map((message) => message.content).join('\n')
        expect(sent).not.toContain('Removed from the cast')
        expect(sent).not.toContain("Helen's kitchen")
        expect(sent).toContain('- The dinner table. Look: a long oak table')

        const cast = await listCastMembers(db, FIXTURE_PROJECT_ID)
        expect(cast.map((member) => member.name)).toEqual(['Daniel', 'Helen'])
        const helen = cast.find((member) => member.name === 'Helen')!
        expect(helen.id).not.toBe(helenId)
        expect(helen).toMatchObject({ identityString: "Helen's new look", photos: [] })
        const sets = await listProjectSets(db, FIXTURE_PROJECT_ID)
        expect(sets.map((set) => set.name)).toEqual(['The dinner table', "Helen's kitchen"])
        const kitchen = sets.find((set) => set.name === "Helen's kitchen")!
        expect(kitchen.id).not.toBe(kitchenId)
        expect(kitchen.look).toBe('a bright kitchen, new')

        expect(await removedCastNames()).toEqual([])
        expect(await removedSetNames()).toEqual([])
        expect(await restorableCastNames(db, FIXTURE_PROJECT_ID, book.characters)).toEqual([])
      } finally {
        await emptyFilm()
      }
    })

    it('forgets nothing when the redraft stops, so the book that is kept still matches', async () => {
      await emptyFilm()
      frozenCastMode.value = 'invented'
      try {
        await removedHelenAndKitchen()
        vi.stubEnv('MOCK_PROVIDERS', '')
        callLlm.mockReset()
        callLlm.mockResolvedValue({ text: 'This is not a book.' })

        await expect(
          draftDirectorsBook(FIXTURE_PROJECT_ID, undefined, { fresh: true }),
        ).rejects.toThrow(NonRetriableError)

        expect(await removedCastNames()).toEqual(['Helen'])
        expect(await removedSetNames()).toEqual(["Helen's kitchen"])
      } finally {
        await emptyFilm()
      }
    })

    it('an ordinary redraft still remembers them', async () => {
      await emptyFilm()
      frozenCastMode.value = 'invented'
      try {
        await removedHelenAndKitchen()
        await draftDirectorsBook(FIXTURE_PROJECT_ID)
        expect(await removedCastNames()).toEqual(['Helen'])
        expect(await removedSetNames()).toEqual(["Helen's kitchen"])
      } finally {
        await emptyFilm()
      }
    })

    it("casts the channel's character again when the producer had removed it", async () => {
      await emptyFilm()
      frozenCastMode.value = 'invented'
      const { channelId } = await channelForProject(db, FIXTURE_PROJECT_ID)
      const character = await createChannelCharacter(db, {
        channelId,
        name: 'Mara',
        role: 'the viewer, painted',
        identityString: 'a quiet figure in a grey coat',
        guardrail: 'never mocked',
      })
      await setChannelCharacterPhotos(db, character.id, [
        {
          r2Key: 'boom-busters/channels/c/characters/k/f1.png',
          contentHash: 'f1',
          mimeType: 'image/png' as const,
          width: 1024,
          height: 1024,
          view: 'front' as const,
          origin: 'generated' as const,
        },
      ])
      try {
        await draftDirectorsBook(FIXTURE_PROJECT_ID)
        const [first] = await listCastMembers(db, FIXTURE_PROJECT_ID)
        expect(first!.name).toBe('Mara')
        await dismissCastMember(db, first!.id)

        // An ordinary redraft leaves the film without its viewer.
        await draftDirectorsBook(FIXTURE_PROJECT_ID)
        expect(
          (await listCastMembers(db, FIXTURE_PROJECT_ID)).filter((m) => m.channelCharacterId),
        ).toEqual([])

        const book = await draftDirectorsBook(FIXTURE_PROJECT_ID, undefined, { fresh: true })
        const mara = (await listCastMembers(db, FIXTURE_PROJECT_ID)).find(
          (member) => member.channelCharacterId === character.id,
        )
        expect(mara).toMatchObject({ name: 'Mara', kind: 'invented' })
        expect(mara!.id).not.toBe(first!.id)
        expect(mara!.photos.map((photo) => photo.r2Key)).toEqual([
          `boom-busters/cast/${FIXTURE_PROJECT_ID}/f1.png`,
        ])
        // The book was told she is cast (the mock lists the cast in its order).
        expect(book.characters.map((c) => c.name)).toContain('Mara')
      } finally {
        await emptyFilm()
        await db.delete(channelCharacters).where(eq(channelCharacters.id, character.id))
      }
    })
  })

  it('names the photographed cast for the shot list, and only them', async () => {
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await deleteCastMember(db, member.id)
    }
    const emad = await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    await insertCastMember(db, {
      projectId: FIXTURE_PROJECT_ID,
      name: 'Prem Akkaraju',
      role: 'CEO',
    })
    await setCastPhotos(db, emad.id, [
      {
        r2Key: `boom-busters/cast/${FIXTURE_PROJECT_ID}/aaa.jpg`,
        contentHash: 'aaa',
        mimeType: 'image/jpeg',
        width: 1000,
        height: 1200,
        view: 'front',
        origin: 'uploaded',
      },
    ])

    const inputs = await loadDirectionInputs(FIXTURE_PROJECT_ID)
    // Both are cast; only the one with a photograph may have his written
    // description withheld from the prompt (decision 253, amended).
    expect(inputs.cast.map((member) => member.name)).toEqual(['Emad Mostaque', 'Prem Akkaraju'])
    expect(inputs.photographed).toEqual(['Emad Mostaque'])
  })

  it('reads the outline tension fields and splits paragraphs, skipping bare tags', async () => {
    const inputs = await loadDirectionInputs(FIXTURE_PROJECT_ID)
    expect(inputs.centralQuestion).toBe('Where was the money?')
    expect(inputs.chapters[0]?.withhold).toBe('The trustee')
    expect(inputs.chapters[0]?.paragraphs).toEqual(['First paragraph.', 'Second paragraph.'])
  })

  it('reusing a stored book still seeds its locations as sets (decision 265)', async () => {
    // The live project's book was drafted before sets existed. A re-run of
    // the stage reuses that book, so the seeding must happen on this path
    // as well, or the film never gets its rooms without a re-plan.
    const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
    for (const set of await listProjectSets(db, FIXTURE_PROJECT_ID)) {
      await deleteProjectSet(db, set.id)
    }
    await setProjectDirection(db, FIXTURE_PROJECT_ID, {
      ...book,
      locations: [
        {
          name: 'Stability AI London Headquarters',
          look: 'An open-plan office at night.',
          occupants: [],
        },
        { name: 'The Server Hall', look: 'Rows of black racks under strip lights.', occupants: [] },
      ],
    })

    await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)

    const sets = await listProjectSets(db, FIXTURE_PROJECT_ID)
    expect(sets.map((set) => set.name)).toEqual([
      'Stability AI London Headquarters',
      'The Server Hall',
    ])
    // And again: a second reuse adds nothing twice.
    await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
    expect(await listProjectSets(db, FIXTURE_PROJECT_ID)).toHaveLength(2)
  })

  it('drafts a mock book once and reuses the stored one after', async () => {
    const first = await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
    expect(first.chapters).toHaveLength(1)
    expect((await getProject(db, FIXTURE_PROJECT_ID))?.direction).toMatchObject({
      motifs: first.motifs,
    })

    await setProjectDirection(db, FIXTURE_PROJECT_ID, {
      ...first,
      visualThesis: 'edited by the owner',
    })
    const second = await loadOrDraftDirectorsBook(FIXTURE_PROJECT_ID)
    expect(second.visualThesis).toBe('edited by the owner')
  })

  describe('a refused book (decision 292)', () => {
    const twoMotifs = () => ({
      ...mockDirectorsBook({ caseTitle: 'Case', chapterCount: 1 }),
      motifs: ['the badge', 'the server rack'],
    })

    it('asks once more with the reason, labelled in the ledger, and stores the second answer', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      callLlm.mockReset()
      callLlm.mockResolvedValueOnce({ text: JSON.stringify(twoMotifs()) }).mockResolvedValueOnce({
        text: JSON.stringify(mockDirectorsBook({ caseTitle: 'Case', chapterCount: 1 })),
      })

      const book = await draftDirectorsBook(FIXTURE_PROJECT_ID)
      expect(book.motifs).toHaveLength(3)
      expect(callLlm).toHaveBeenCalledTimes(2)
      expect(callLlm.mock.calls[1]![1]).toMatchObject({ purpose: 'retry: refused' })
      expect(callLlm.mock.calls[1]![0].messages.at(-1).content).toMatch(
        /^Your previous answer was refused: The director's book is malformed/,
      )
    })

    it('stops after two refusals with a stop Inngest will not retry', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      callLlm.mockReset()
      callLlm.mockResolvedValue({ text: JSON.stringify(twoMotifs()) })

      const stopped = draftDirectorsBook(FIXTURE_PROJECT_ID)
      await expect(stopped).rejects.toBeInstanceOf(NonRetriableError)
      await expect(draftDirectorsBook(FIXTURE_PROJECT_ID)).rejects.toThrow(
        /^The director's book could not be drafted: The director's book is malformed/,
      )
      expect(callLlm).toHaveBeenCalledTimes(4)
      // A stop is the side job's to report; the draft itself writes no notice.
      expect(recordRepairs).not.toHaveBeenCalled()
    })
  })

  describe("the book's notice (decision 293)", () => {
    const direction = { projectId: FIXTURE_PROJECT_ID, subject: 'direction', subjectId: null }

    it('hands what the repair trimmed to the Direction card', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      callLlm.mockReset()
      callLlm.mockResolvedValueOnce({
        text: JSON.stringify({
          ...mockDirectorsBook({ caseTitle: 'Case', chapterCount: 1 }),
          eraLocks: [{ span: '1995 to 2008', rules: 'CRT monitors on every desk. '.repeat(30) }],
        }),
      })

      await draftDirectorsBook(FIXTURE_PROJECT_ID)

      expect(recordRepairs).toHaveBeenCalledTimes(1)
      expect(recordRepairs).toHaveBeenCalledWith(direction, [
        { action: 'trimmed', field: 'era rule 1' },
      ])
    })

    it('retires the last notice when a redraft needed no repair', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      callLlm.mockReset()
      callLlm.mockResolvedValueOnce({
        text: JSON.stringify(mockDirectorsBook({ caseTitle: 'Case', chapterCount: 1 })),
      })

      await draftDirectorsBook(FIXTURE_PROJECT_ID)

      expect(recordRepairs).toHaveBeenCalledTimes(1)
      const [target, repairs] = recordRepairs.mock.calls[0]!
      expect(target).toEqual(direction)
      expect(repairs ?? []).toEqual([])
    })
  })
})

describe('planChapterSlots against a live model', () => {
  /**
   * A shot list cut off at max_tokens is deterministic for a given budget, so
   * an Inngest retry that replays the same request buys the same failure. The
   * one retry worth making is a bigger one (decision 252, first live run).
   */
  const PARAGRAPHS: TimedParagraph[] = [
    {
      chapterId: 'ch-1',
      index: 0,
      text: 'By June, the auditors could not find it.',
      startMs: 0,
      durationMs: 9000,
      // No stored timings for this take, so slots keep the planner's seconds.
      words: [],
    },
  ]
  const PLAN = JSON.stringify({
    slots: [
      {
        paragraphIndex: 0,
        seconds: 9,
        brief: {
          type: 'stock',
          coversText: 'By June, the auditors could not find it.',
          description: 'An empty audit office at dusk.',
          shotSize: 'wide',
          query: 'empty office dusk',
          rejectionCriteria: [],
          motion: { kind: 'static' },
          transition: 'cut',
        },
      },
    ],
  })

  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('retries a cut-off shot list once with double the budget, then plans from the answer', async () => {
    callLlm
      .mockResolvedValueOnce({
        text: '```json\n{ "slots": [ { "paragraphIndex": 0, "seconds": 9, "brief": {',
      })
      .mockResolvedValueOnce({ text: PLAN })

    const result = await planChapterSlots({
      projectId: FIXTURE_PROJECT_ID,
      caseTitle: 'Wirecard',
      chapter: { id: 'ch-1', title: 'The audit', number: 1 },
      paragraphs: PARAGRAPHS,
      claims: [],
      direction: null,
    })

    expect(result.rows).toHaveLength(1)
    expect(callLlm).toHaveBeenCalledTimes(2)
    const first = callLlm.mock.calls[0]?.[0]?.maxTokens ?? 0
    const second = callLlm.mock.calls[1]?.[0]?.maxTokens ?? 0
    expect(second).toBe(Math.min(MAX_OUTPUT_TOKENS, first * 2))
    // The ledger names the retry's kind; the first call carries no label.
    expect(callLlm.mock.calls[0]![1]).not.toHaveProperty('purpose')
    expect(callLlm.mock.calls[1]![1]).toMatchObject({ purpose: 'retry: cut off' })
  })

  it("the shot-list request carries the project's sets", async () => {
    callLlm.mockResolvedValueOnce({ text: PLAN })

    await planChapterSlots({
      projectId: FIXTURE_PROJECT_ID,
      caseTitle: 'Wirecard',
      chapter: { id: 'ch-1', title: 'The audit', number: 1 },
      paragraphs: PARAGRAPHS,
      claims: [],
      direction: null,
      sets: [{ name: 'Boardroom', look: 'dark wood panelling, one window' }],
    })

    const prefix = callLlm.mock.calls[0]?.[0]?.messages?.[0]?.content ?? ''
    expect(prefix).toContain('Boardroom: dark wood panelling, one window')
  })

  it.each(['', '1'])(
    'refuses a project frozen to an incomplete bible, sending nothing (MOCK_PROVIDERS=%j)',
    async (mock) => {
      vi.stubEnv('MOCK_PROVIDERS', mock)
      const channel = await createChannel(db, {
        name: 'Blank channel',
        handle: null,
        slug: `blank-${Math.random().toString(36).slice(2, 8)}`,
        settings: DEFAULT_SETTINGS,
        bible: EMPTY_BIBLE,
      })
      const kase = await createCase(db, { channelId: channel.id, title: 'T', category: 'collapse' })
      const blank = await createProjectFromCase(db, { caseId: kase.id, title: 'T' })

      await expect(
        planChapterSlots({
          projectId: blank.id,
          caseTitle: 'Wirecard',
          chapter: { id: 'ch-1', title: 'The audit', number: 1 },
          paragraphs: PARAGRAPHS,
          claims: [],
          direction: null,
        }),
      ).rejects.toThrow(FROZEN_BIBLE_INCOMPLETE_MESSAGE)
      expect(callLlm).not.toHaveBeenCalled()
    },
  )

  it('gives up after the bigger retry is cut off too, with the truncation error', async () => {
    callLlm.mockResolvedValue({ text: '{ "slots": [ {' })

    await expect(
      planChapterSlots({
        projectId: FIXTURE_PROJECT_ID,
        caseTitle: 'Wirecard',
        chapter: { id: 'ch-1', title: 'The audit', number: 1 },
        paragraphs: PARAGRAPHS,
        claims: [],
        direction: null,
      }),
    ).rejects.toThrow(/^Chapter 1 could not be planned: the answer was cut off/)
    expect(callLlm).toHaveBeenCalledTimes(2)
  })
})

describe('planChapterSlots plans a graphic and threads the logo library (decision 268, Plan B)', () => {
  const PARAGRAPHS: TimedParagraph[] = [
    {
      chapterId: 'ch-1',
      index: 0,
      text: 'The company raised four billion dollars. It did so in one round. Investors queued to join it. The round closed in a week. Rivals could only watch. Nobody asked how. The books looked clean. The money was real.',
      startMs: 0,
      durationMs: 20000,
      words: [],
    },
  ]
  const CLAIMS = [
    {
      id: 'claim-1',
      text: 'The company raised $4 billion.',
      sourceUrl: null,
      confidence: 'sourced',
    },
    { id: 'claim-2', text: 'x', sourceUrl: null, confidence: 'sourced' },
  ]

  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('stores the mock graphic as an intent citing the first claim, with no scene (decision 289)', async () => {
    const result = await planChapterSlots({
      projectId: FIXTURE_PROJECT_ID,
      caseTitle: 'Wirecard',
      chapter: { id: 'ch-1', title: 'The audit', number: 1 },
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: null,
      logos: [{ id: 'logo-1', title: 'Wirecard AG', width: 1200, height: 400 }],
    })

    const graphic = result.rows.find((row) => row.type === 'graphic')
    expect(graphic).toBeDefined()
    expect(graphic?.brief).toMatchObject({
      type: 'graphic',
      intent: '[mock] The figure, large, with the mark beside it.',
      intentClaimIds: ['claim-1'],
    })
    expect(graphic?.brief).not.toHaveProperty('scene')
  })

  it('plans the same intent when the library holds no marks', async () => {
    const result = await planChapterSlots({
      projectId: FIXTURE_PROJECT_ID,
      caseTitle: 'Wirecard',
      chapter: { id: 'ch-1', title: 'The audit', number: 1 },
      paragraphs: PARAGRAPHS,
      claims: CLAIMS,
      direction: null,
      logos: [],
    })

    const graphic = result.rows.find((row) => row.type === 'graphic')
    expect(graphic?.brief).toMatchObject({ type: 'graphic', intentClaimIds: ['claim-1'] })
    expect(graphic?.brief).not.toHaveProperty('scene')
  })
})

describe('planChapterSlots repairs a chapter once, on auto findings only (decision 271)', () => {
  const SENTENCE = 'Mostaque told the investors the money was there.'
  const PARAGRAPHS: TimedParagraph[] = [
    { chapterId: 'ch-1', index: 0, text: SENTENCE, startMs: 0, durationMs: 9000, words: [] },
  ]
  const still = (extra: Record<string, unknown> = {}) => ({
    type: 'still',
    coversText: SENTENCE,
    description: 'A server rack in the dark.',
    shotSize: 'close',
    prompt: 'A server rack in the dark, 50mm lens.',
    motion: { kind: 'static' },
    transition: 'cut',
    ...extra,
  })
  const stock = {
    type: 'stock',
    coversText: SENTENCE,
    description: 'An office.',
    shotSize: 'wide',
    query: 'office',
    rejectionCriteria: [],
    motion: { kind: 'static' },
    transition: 'cut',
  }
  const plan = (brief: Record<string, unknown>) =>
    JSON.stringify({ slots: [{ paragraphIndex: 0, seconds: 9, brief }] })
  const planInput = {
    projectId: FIXTURE_PROJECT_ID,
    caseTitle: 'Stability AI',
    chapter: { id: 'ch-1', title: 'The exit', number: 1 },
    paragraphs: PARAGRAPHS,
    claims: [],
    direction: null,
    photographed: ['Emad Mostaque'],
  }

  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('makes no repair call for a clean chapter', async () => {
    callLlm.mockResolvedValueOnce({ text: plan(still({ depicts: ['Emad Mostaque'] })) })
    await planChapterSlots(planInput)
    expect(callLlm).toHaveBeenCalledTimes(1)
  })

  it('repairs a still that leaves out the photographed person its sentence names', async () => {
    callLlm.mockResolvedValueOnce({ text: plan(still()) }).mockResolvedValueOnce({
      text: JSON.stringify({
        briefs: [
          still({
            prompt: 'Emad Mostaque at the boardroom table, 35mm lens.',
            depicts: ['Emad Mostaque'],
          }),
        ],
      }),
    })

    const result = await planChapterSlots(planInput)

    expect(callLlm).toHaveBeenCalledTimes(2)
    const ask = callLlm.mock.calls[1]?.[0]?.messages?.at(-1)?.content ?? ''
    expect(ask).toContain('Emad Mostaque is named here and photographed')
    expect(result.rows[0]?.brief).toMatchObject({ depicts: ['Emad Mostaque'] })
  })

  it('leaves a stock slot naming the person to the producer: no automatic call', async () => {
    callLlm.mockResolvedValueOnce({ text: plan(stock) })
    await planChapterSlots(planInput)
    expect(callLlm).toHaveBeenCalledTimes(1)
  })

  it('keeps the original when the repair changes the slot type', async () => {
    callLlm
      .mockResolvedValueOnce({ text: plan(still()) })
      .mockResolvedValueOnce({ text: JSON.stringify({ briefs: [stock] }) })
    const result = await planChapterSlots(planInput)
    expect(result.rows[0]?.type).toBe('still')
    expect(result.rows[0]?.brief).not.toHaveProperty('depicts')
  })

  // The catch is unconditional by design: a budget refusal, a malformed answer
  // and a network error all keep the plan as planned.
  it('keeps the plan as planned when the repair call fails', async () => {
    callLlm
      .mockResolvedValueOnce({ text: plan(still()) })
      .mockRejectedValueOnce(new Error('over budget'))
    const result = await planChapterSlots(planInput)
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]?.brief).toMatchObject({ prompt: 'A server rack in the dark, 50mm lens.' })
  })

  it('stores no banned word', async () => {
    callLlm.mockResolvedValueOnce({
      text: plan(
        still({ prompt: 'A cinematic boardroom, 35mm lens.', depicts: ['Emad Mostaque'] }),
      ),
    })
    const result = await planChapterSlots(planInput)
    expect(result.rows[0]?.brief).toMatchObject({ prompt: 'A boardroom, 35mm lens.' })
  })
})

describe('planFindings and the painted medium', () => {
  const brief = {
    type: 'still',
    coversText: 'x',
    description: 'x',
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'A painted room, a photograph on the wall.',
  }
  const run = (medium?: 'photograph' | 'painting') =>
    planFindings({
      rows: [{ brief, chapterId: 'c1' }],
      chapters: [{ id: 'c1' }],
      direction: null,
      sets: [],
      ...(medium ? { medium } : {}),
    }).findings.map((finding) => finding.kind)

  it('flags a photography word in a painting, and not in a photograph or an old setup', () => {
    expect(run('painting')).toContain('banned-word')
    expect(run('photograph')).not.toContain('banned-word')
    expect(run()).not.toContain('banned-word')
  })
})

// Decision 279: a visuals run parked for days replays the setup it saved then.
// One saved before decision 277 has no cast list, and reading it crashed the
// fetch the producer asked for.
describe('planFindings on a setup saved before it carried the cast', () => {
  it('still checks the plan, looking for no person', () => {
    const wide = {
      type: 'still',
      coversText: 'x',
      description: 'x',
      shotSize: 'wide',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt: 'a room',
    }
    const rows = [0, 1, 2].map(() => ({ brief: wide, chapterId: 'c1' }))
    const { findings } = planFindings({
      rows,
      chapters: [{ id: 'c1' }],
      direction: null,
      sets: [],
    })
    expect(findings.map((finding) => finding.kind)).toEqual(['size-run'])
  })
})

// Decision 589: the portrait is the permission, and only in an invented film.
describe('planFindings and a real person the owner cast', () => {
  const NAME = 'Thomas Gilovich'
  const direction = DirectorsBookSchema.parse({
    ...mockDirectorsBook({ caseTitle: 'Embarrassing', chapterCount: 1 }),
    characters: [],
    principals: [
      {
        name: `Dr. ${NAME}`,
        role: 'psychologist',
        depiction: 'archival-only',
        identityString: 'Archival photographs only.',
        guardrail: 'None.',
      },
    ],
  })
  const brief = {
    type: 'still',
    coversText: 'x',
    description: 'x',
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: `${NAME} at a desk.`,
    depicts: [NAME],
  }
  const run = (photographed: boolean, castMode?: 'real' | 'invented') =>
    planFindings({
      rows: [{ brief, chapterId: 'c1' }],
      chapters: [{ id: 'c1' }],
      direction,
      cast: [{ name: NAME, photographed }],
      sets: [],
      ...(castMode ? { castMode } : {}),
    }).findings.some((finding) => JSON.stringify(finding).includes('never draws them'))

  it('lifts the hold for a painted member of an invented film, and nowhere else', () => {
    expect(run(true, 'invented')).toBe(false)
    expect(run(false, 'invented')).toBe(true)
    expect(run(true, 'real')).toBe(true)
    // A setup saved before it carried the cast mode.
    expect(run(true)).toBe(true)
  })
})

describe('planFindings and set occupants', () => {
  const brief = (extra: Record<string, unknown> = {}) => ({
    type: 'still',
    coversText: 'x',
    description: 'x',
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'Father reaches for the bread.',
    set: 'Kitchen',
    ...extra,
  })
  const run = (extra: Record<string, unknown>, occupants?: string) =>
    planFindings({
      rows: [{ brief: brief(extra), chapterId: 'c1' }],
      chapters: [{ id: 'c1' }],
      direction: null,
      sets: [{ name: 'Kitchen', ...(occupants ? { occupants } : {}) }],
    }).findings.map((finding) => finding.kind)

  it('passes set occupants through, so a forgotten flag is found', () => {
    expect(run({}, 'the father: 50s, grey beard')).toContain('occupants-unflagged')
    expect(run({ occupants: true }, 'the father: 50s, grey beard')).not.toContain(
      'occupants-unflagged',
    )
  })

  it('checks a painted film for ghosts, and no other (decision 573)', () => {
    const kinds = (medium?: 'painting' | 'photograph') =>
      planFindings({
        rows: [
          { brief: brief({ prompt: 'A memory of Leila glows in the glass.' }), chapterId: 'c1' },
        ],
        chapters: [{ id: 'c1' }],
        direction: null,
        sets: [{ name: 'Kitchen' }],
        ...(medium ? { medium } : {}),
      }).findings.map((finding) => finding.kind)
    expect(kinds('painting')).toContain('ghost')
    expect(kinds('photograph')).not.toContain('ghost')
    expect(kinds()).not.toContain('ghost')
  })

  it('finds nothing on a set with no occupants or a setup saved before them', () => {
    expect(run({})).not.toContain('occupants-unflagged')
  })
})

/**
 * The shot list as a bridge job (this branch, after decisions 472 and 494): a
 * step's calls each get a job scope of their own, the same on every
 * re-execution of the step, so a collect step reads each earlier answer back
 * from the bridge and waits only on the call still being written.
 */
describe('planChapterSlots as a bridge job', () => {
  const SENTENCE = 'Mostaque told the investors the money was there.'
  const PARAGRAPHS: TimedParagraph[] = [
    { chapterId: 'ch-1', index: 0, text: SENTENCE, startMs: 0, durationMs: 9000, words: [] },
  ]
  const still = (extra: Record<string, unknown> = {}) => ({
    type: 'still',
    coversText: SENTENCE,
    description: 'A server rack in the dark.',
    shotSize: 'close',
    prompt: 'A server rack in the dark, 50mm lens.',
    motion: { kind: 'static' },
    transition: 'cut',
    ...extra,
  })
  const plan = (brief: Record<string, unknown>) =>
    JSON.stringify({ slots: [{ paragraphIndex: 0, seconds: 9, brief }] })
  const input = {
    projectId: FIXTURE_PROJECT_ID,
    caseTitle: 'Stability AI',
    chapter: { id: 'ch-1', title: 'The exit', number: 1 },
    paragraphs: PARAGRAPHS,
    claims: [],
    direction: null,
    photographed: ['Emad Mostaque'],
  }
  const job = { scope: 'run-1/shot-list-0', startedAt: Date.now() }
  const jobOf = (call: number) =>
    (callLlm.mock.calls[call]![1] as { bridgeJob?: { scope: string; holdMs: number } }).bridgeJob

  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', '')
    callLlm.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('asks every call as a job, with a scope of its own per call', async () => {
    callLlm
      .mockResolvedValueOnce({ text: '{ "slots": [ {' })
      .mockResolvedValueOnce({ text: plan(still()) })
      .mockResolvedValueOnce({
        text: JSON.stringify({ briefs: [still({ depicts: ['Emad Mostaque'] })] }),
      })

    await planChapterSlots({ ...input, bridgeJob: job })

    expect(callLlm).toHaveBeenCalledTimes(3)
    const scopes = [0, 1, 2].map((call) => jobOf(call)?.scope)
    expect(scopes).toEqual([
      'run-1/shot-list-0:plan',
      'run-1/shot-list-0:retry-cut-off',
      'run-1/shot-list-0:repair',
    ])
    expect(jobOf(0)?.holdMs).toBeGreaterThan(0)
  })

  it('gives the same scopes again when the step runs again', async () => {
    const answers = [
      { text: '{ "slots": [ {' },
      { text: plan(still()) },
      { text: JSON.stringify({ briefs: [still({ depicts: ['Emad Mostaque'] })] }) },
    ]
    for (const answer of answers) callLlm.mockResolvedValueOnce(answer)
    await planChapterSlots({ ...input, bridgeJob: job })
    for (const answer of answers) callLlm.mockResolvedValueOnce(answer)
    await planChapterSlots({ ...input, bridgeJob: job })
    expect([3, 4, 5].map((call) => jobOf(call)?.scope)).toEqual(
      [0, 1, 2].map((call) => jobOf(call)?.scope),
    )
  })

  it('numbers a purpose that comes up again, so no two calls share a job', () => {
    const scopes = jobLabels()
    expect([
      scopes('stretch'),
      scopes('stretch'),
      scopes('plan'),
      scopes('retry: cut off'),
    ]).toEqual(['stretch', 'stretch-2', 'plan', 'retry-cut-off'])
  })

  it('hands a call the bridge is still writing back to the step, not swallowed by the repair', async () => {
    callLlm
      .mockResolvedValueOnce({ text: plan(still()) })
      .mockRejectedValueOnce(new BridgeAnswerPending('job-repair'))
    await expect(planChapterSlots({ ...input, bridgeJob: job })).rejects.toBeInstanceOf(
      BridgeAnswerPending,
    )
  })

  it('makes no job of a call without a bridge job', async () => {
    callLlm.mockResolvedValueOnce({ text: plan(still({ depicts: ['Emad Mostaque'] })) })
    await planChapterSlots(input)
    expect(callLlm.mock.calls[0]![1]).not.toHaveProperty('bridgeJob')
  })
})
