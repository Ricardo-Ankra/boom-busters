import { ValidationError } from '@boom-busters/schemas'
import { ensureFirstChannel } from './channels'
import type { CastPhoto, Character } from '@boom-busters/schemas'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createCase, truncateCases } from './cases'
import {
  castHasChannelCharacter,
  castMemberByXHandle,
  deleteCastMember,
  dismissCastMember,
  forgetRemovedCast,
  getCastMember,
  insertCastMember,
  listCastMembers,
  listDismissedCastNames,
  restorableCastNames,
  restoreCastFromPrincipals,
  seedCastFromChannelCharacter,
  seedCastFromCharacters,
  seedCastFromPrincipals,
  setCastPhotos,
  setCastXHandle,
  updateCastMember,
} from './cast'
import { createChannelCharacter, dismissChannelCharacter } from './channel-characters'
import { createDb } from './client'
import { channelCharacters } from './schema'
import { eq } from 'drizzle-orm'
import { createProjectFromCase, deleteProjectsExcept } from './projects'
import { requireTestDatabase } from './test-database'

/**
 * The cast table (decision 253) against the test container: one name per
 * project, four photos at most, gone with the project.
 */
const url = requireTestDatabase()
const suite = url ? describe : describe.skip

function photo(hash: string, view: CastPhoto['view'] = 'front'): CastPhoto {
  return {
    r2Key: `boom-busters/cast/p/${hash}.jpg`,
    contentHash: hash,
    mimeType: 'image/jpeg',
    width: 800,
    height: 1000,
    view,
    origin: 'uploaded',
  }
}

suite('cast members', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })
  let projectId = ''

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  beforeEach(async () => {
    await deleteProjectsExcept(db, [])
    await truncateCases(db)
    const kase = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Stability AI',
      category: 'collapse',
    })
    projectId = (await createProjectFromCase(db, { caseId: kase.id, title: 'Stability AI' })).id
  })

  describe('the channel character', () => {
    async function withCharacter(
      run: (character: Awaited<ReturnType<typeof createChannelCharacter>>) => Promise<void>,
    ): Promise<void> {
      const channel = await ensureFirstChannel(db)
      const character = await createChannelCharacter(db, {
        channelId: channel.id,
        name: 'Mara',
        role: 'the viewer, painted',
        identityString: 'a quiet figure in a grey coat',
        guardrail: 'never mocked',
      })
      try {
        await run(character)
      } finally {
        await db.delete(channelCharacters).where(eq(channelCharacters.id, character.id))
      }
    }

    it('seeds an invented member linked to the character, with its copied photos', async () => {
      await withCharacter(async (character) => {
        const copied = { ...photo('mara1'), origin: 'uploaded' as const }
        const member = await seedCastFromChannelCharacter(db, projectId, character, [copied])
        expect(member).toMatchObject({
          name: 'Mara',
          kind: 'invented',
          channelCharacterId: character.id,
        })
        expect(member!.photos.map((p) => [p.r2Key, p.origin])).toEqual([
          [copied.r2Key, 'generated'],
        ])
        // Owed no portrait: the invented-without-photos filter skips it.
        expect((await listCastMembers(db, projectId)).filter((m) => m.photos.length === 0)).toEqual(
          [],
        )
      })
    })

    it('a second seed neither duplicates nor replaces the member', async () => {
      await withCharacter(async (character) => {
        await seedCastFromChannelCharacter(db, projectId, character, [photo('mara1')])
        expect(
          await seedCastFromChannelCharacter(db, projectId, character, [photo('mara2')]),
        ).toBeNull()
        const members = await listCastMembers(db, projectId)
        expect(members).toHaveLength(1)
        expect(members[0]!.photos.map((p) => p.contentHash)).toEqual(['mara1'])
      })
    })

    it('does not seed again over a member with its name, live or dismissed', async () => {
      await withCharacter(async (character) => {
        const own = await insertCastMember(db, { projectId, name: 'mara', role: 'someone' })
        expect(
          await seedCastFromChannelCharacter(db, projectId, character, [photo('m')]),
        ).toBeNull()
        await dismissCastMember(db, own.id)
        expect(
          await seedCastFromChannelCharacter(db, projectId, character, [photo('m')]),
        ).toBeNull()
      })
    })

    it('dismissing the channel character leaves the film its copied photos', async () => {
      await withCharacter(async (character) => {
        await seedCastFromChannelCharacter(db, projectId, character, [photo('mara1')])
        await dismissChannelCharacter(db, character.id)
        const [member] = await listCastMembers(db, projectId)
        expect(member!.name).toBe('Mara')
        expect(member!.photos.map((p) => p.r2Key)).toEqual([photo('mara1').r2Key])
      })
    })
  })

  describe('invented characters', () => {
    const maya: Character = {
      name: 'Maya',
      role: 'a nurse',
      identityString: 'a tired nurse in her thirties',
      guardrail: 'never smiling',
    }
    const sam: Character = {
      name: 'Sam',
      role: 'her brother',
      identityString: 'a lanky man in a grey coat',
      guardrail: 'never in uniform',
    }

    it('seeds each character once as an invented member', async () => {
      const added = await seedCastFromCharacters(db, projectId, [maya, sam])
      expect(added.map((m) => [m.name, m.kind])).toEqual([
        ['Maya', 'invented'],
        ['Sam', 'invented'],
      ])
      expect(await seedCastFromCharacters(db, projectId, [maya])).toEqual([])
    })

    it('does not reseed a character the producer removed', async () => {
      const [member] = await seedCastFromCharacters(db, projectId, [maya])
      await dismissCastMember(db, member!.id)
      expect(await seedCastFromCharacters(db, projectId, [maya])).toEqual([])
    })

    it('restores a removed character from the book', async () => {
      const [member] = await seedCastFromCharacters(db, projectId, [maya])
      await dismissCastMember(db, member!.id)
      expect(await restorableCastNames(db, projectId, [maya])).toEqual(['Maya'])
      const [restored] = await restoreCastFromPrincipals(db, projectId, [maya])
      expect(restored!.kind).toBe('invented')
    })

    it('inserts an invented member with its look', async () => {
      const member = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'a nurse',
        kind: 'invented',
        identityString: ' late twenties, grey hoodie ',
      })
      expect(member).toMatchObject({
        kind: 'invented',
        identityString: 'late twenties, grey hoodie',
      })
    })

    it('takes the new look when a dismissed member is re-added with one', async () => {
      const member = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'a nurse',
        kind: 'invented',
        identityString: 'old look',
      })
      await dismissCastMember(db, member.id)
      const back = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'a nurse',
        kind: 'invented',
        identityString: 'late twenties, grey hoodie',
      })
      expect(back.id).toBe(member.id)
      expect(back.identityString).toBe('late twenties, grey hoodie')
    })

    it('revives a dismissed invented member as real when no kind is given', async () => {
      const member = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'a nurse',
        kind: 'invented',
      })
      await dismissCastMember(db, member.id)
      const back = await insertCastMember(db, { projectId, name: 'Maya', role: 'a nurse' })
      expect(back.kind).toBe('real')
    })

    it('reads an existing row as real', async () => {
      const member = await insertCastMember(db, {
        projectId,
        name: 'Emad Mostaque',
        role: 'founder',
      })
      expect(member.kind).toBe('real')
    })
  })

  it('inserts, lists in creation order, and reads back parsed', async () => {
    await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await insertCastMember(db, { projectId, name: 'Prem Akkaraju', role: 'CEO' })
    const members = await listCastMembers(db, projectId)
    expect(members.map((m) => m.name)).toEqual(['Emad Mostaque', 'Prem Akkaraju'])
    expect(members[0]).toMatchObject({ identityString: '', guardrail: '', photos: [] })
  })

  it('keeps one entry per name per project, and says so in words', async () => {
    await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await expect(
      insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Again' }),
    ).rejects.toThrow(/already in the cast/)
  })

  it('dismisses a person: hidden everywhere, photos gone, name remembered', async () => {
    const member = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await setCastPhotos(db, member.id, [photo('a')])
    await dismissCastMember(db, member.id)
    expect(await listCastMembers(db, projectId)).toEqual([])
    expect(await getCastMember(db, member.id)).toBeNull()
    await expect(updateCastMember(db, member.id, { role: 'x' })).rejects.toThrow(ValidationError)

    // Re-adding by hand revives the same row, with no photos and the new role.
    const back = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'CEO' })
    expect(back.id).toBe(member.id)
    expect(back).toMatchObject({ role: 'CEO', photos: [] })
    expect((await listCastMembers(db, projectId)).map((m) => m.name)).toEqual(['Emad Mostaque'])
  })

  it('lists the names of the dismissed of this project only', async () => {
    const gone = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await insertCastMember(db, { projectId, name: 'Prem Akkaraju', role: 'CEO' })
    await dismissCastMember(db, gone.id)
    const other = await createProjectFromCase(db, {
      caseId: (
        await createCase(db, {
          channelId: (await ensureFirstChannel(db)).id,
          title: 'Another',
          category: 'collapse',
        })
      ).id,
      title: 'Another',
    })
    const stranger = await insertCastMember(db, {
      projectId: other.id,
      name: 'Someone Else',
      role: 'x',
    })
    await dismissCastMember(db, stranger.id)

    expect(await listDismissedCastNames(db, projectId)).toEqual(['Emad Mostaque'])
  })

  it('puts a revived person where a new one goes, not back in their old place', async () => {
    // Re-adding someone is adding them now (decision 267). The row is
    // reused, so without a fresh timestamp they would reappear wherever the
    // book first put them, and the list order decides which face leads the
    // references sent to the image model.
    const first = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await insertCastMember(db, { projectId, name: 'Prem Akkaraju', role: 'CEO' })
    await dismissCastMember(db, first.id)
    await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Back' })

    expect((await listCastMembers(db, projectId)).map((member) => member.name)).toEqual([
      'Prem Akkaraju',
      'Emad Mostaque',
    ])
  })

  describe('seedCastFromPrincipals', () => {
    const principals = [
      {
        name: 'Emad Mostaque',
        role: 'Founder and former CEO',
        depiction: 'likeness' as const,
        identityString: 'Emad Mostaque, founder: oval face, short dark hair, close-cropped beard',
        guardrail: 'never handling cash; never in handcuffs; never mocked',
      },
      {
        name: 'The chief financial officer',
        role: 'CFO',
        depiction: 'anonymous' as const,
        identityString: 'man in his forties, face turned from camera',
        guardrail: 'never at a desk with documents',
      },
      {
        name: 'Prem Akkaraju',
        role: 'CEO from 2024',
        depiction: 'archival-only' as const,
        identityString: 'Prem Akkaraju, chief executive: dark hair, clean shaven',
        guardrail: 'never mocked',
      },
    ]

    it('adds every named principal with the book text, and skips anonymous ones', async () => {
      const added = await seedCastFromPrincipals(db, projectId, principals)
      expect(added.map((m) => m.name)).toEqual(['Emad Mostaque', 'Prem Akkaraju'])
      const [emad] = await listCastMembers(db, projectId)
      expect(emad).toMatchObject({
        role: 'Founder and former CEO',
        identityString: principals[0]!.identityString,
        guardrail: principals[0]!.guardrail,
        photos: [],
      })
    })

    it('leaves existing members alone, whatever their case, and does not revive the dismissed', async () => {
      const edited = await insertCastMember(db, {
        projectId,
        name: 'emad mostaque',
        role: 'Founder',
      })
      await updateCastMember(db, edited.id, { identityString: 'written by the producer' })
      const gone = await insertCastMember(db, { projectId, name: 'Prem Akkaraju', role: 'CEO' })
      await dismissCastMember(db, gone.id)

      const added = await seedCastFromPrincipals(db, projectId, principals)
      expect(added).toEqual([])
      const members = await listCastMembers(db, projectId)
      expect(members.map((m) => m.name)).toEqual(['emad mostaque'])
      expect(members[0]?.identityString).toBe('written by the producer')

      // A second draft adds nothing either.
      expect(await seedCastFromPrincipals(db, projectId, principals)).toEqual([])
    })
  })

  describe('restoring removed people from the book (decision 291)', () => {
    const book = [
      {
        name: 'Emad Mostaque',
        role: 'Founder and former CEO',
        depiction: 'likeness' as const,
        identityString: 'Emad Mostaque, founder: oval face, short dark hair, close-cropped beard',
        guardrail: 'never handling cash; never in handcuffs; never mocked',
      },
      {
        name: 'The chief financial officer',
        role: 'CFO',
        depiction: 'anonymous' as const,
        identityString: 'man in his forties, face turned from camera',
        guardrail: 'never at a desk with documents',
      },
      {
        name: 'Prem Akkaraju',
        role: 'CEO from 2024',
        depiction: 'archival-only' as const,
        identityString: 'Prem Akkaraju, chief executive: dark hair, clean shaven',
        guardrail: 'never mocked',
      },
    ]

    it('names the removed people the book still carries, and no one else', async () => {
      await seedCastFromPrincipals(db, projectId, book)
      const [emad] = await listCastMembers(db, projectId)
      await dismissCastMember(db, emad!.id)
      const other = await insertCastMember(db, { projectId, name: 'Someone Else', role: 'Aide' })
      await dismissCastMember(db, other.id)

      expect(await restorableCastNames(db, projectId, book)).toEqual(['Emad Mostaque'])
    })

    it("revives them with the book's text, after the live members, with no photos", async () => {
      await seedCastFromPrincipals(db, projectId, book)
      const [emad] = await listCastMembers(db, projectId)
      await setCastPhotos(db, emad!.id, [photo('a')])
      await updateCastMember(db, emad!.id, { identityString: 'an older description' })
      await dismissCastMember(db, emad!.id)

      const restored = await restoreCastFromPrincipals(db, projectId, book)
      expect(restored.map((member) => member.name)).toEqual(['Emad Mostaque'])
      const members = await listCastMembers(db, projectId)
      expect(members.map((member) => member.name)).toEqual(['Prem Akkaraju', 'Emad Mostaque'])
      expect(members[1]).toMatchObject({
        id: emad!.id,
        role: 'Founder and former CEO',
        identityString: book[0]!.identityString,
        guardrail: book[0]!.guardrail,
        photos: [],
      })
      expect(await restorableCastNames(db, projectId, book)).toEqual([])
    })

    it('never restores a name someone live already carries, whatever its case', async () => {
      const gone = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'x' })
      await dismissCastMember(db, gone.id)
      // Re-added by hand in another case: the exact-name revival misses the old row.
      await insertCastMember(db, { projectId, name: 'emad mostaque', role: 'Founder' })

      expect(await restorableCastNames(db, projectId, book)).toEqual([])
      expect(await restoreCastFromPrincipals(db, projectId, book)).toEqual([])
      expect((await listCastMembers(db, projectId)).map((member) => member.name)).toEqual([
        'emad mostaque',
      ])
    })

    it('matches a name whatever its case, and leaves anyone the book does not name removed', async () => {
      const gone = await insertCastMember(db, { projectId, name: 'EMAD MOSTAQUE', role: 'x' })
      await dismissCastMember(db, gone.id)
      const other = await insertCastMember(db, { projectId, name: 'Someone Else', role: 'x' })
      await dismissCastMember(db, other.id)

      const restored = await restoreCastFromPrincipals(db, projectId, book)
      expect(restored.map((member) => member.name)).toEqual(['EMAD MOSTAQUE'])
      expect((await listCastMembers(db, projectId)).map((member) => member.name)).toEqual([
        'EMAD MOSTAQUE',
      ])
      expect(await restoreCastFromPrincipals(db, projectId, book)).toEqual([])
    })
  })

  it('refuses a blank name', async () => {
    await expect(insertCastMember(db, { projectId, name: '  ', role: 'x' })).rejects.toThrow(
      ValidationError,
    )
  })

  it('updates text fields and trims them', async () => {
    const member = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    const updated = await updateCastMember(db, member.id, {
      identityString: '  oval face, short dark hair  ',
      guardrail: 'never in handcuffs',
    })
    expect(updated.identityString).toBe('oval face, short dark hair')
    expect((await getCastMember(db, member.id))?.guardrail).toBe('never in handcuffs')
  })

  it('caps photos at four', async () => {
    const member = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    const four = ['a', 'b', 'c', 'd'].map((h) => photo(h, 'other'))
    expect((await setCastPhotos(db, member.id, four)).photos).toHaveLength(4)
    await expect(setCastPhotos(db, member.id, [...four, photo('e')])).rejects.toThrow(
      ValidationError,
    )
  })

  it('stores an X handle lower case without the @, and clears it with null', async () => {
    const member = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await setCastXHandle(db, member.id, '@EMostaque')
    expect((await getCastMember(db, member.id))?.xHandle).toBe('emostaque')

    await setCastXHandle(db, member.id, null)
    expect((await getCastMember(db, member.id))?.xHandle).toBeNull()
  })

  it('finds a cast member by handle, case-insensitively, within one project only', async () => {
    const member = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
    await setCastXHandle(db, member.id, '@EMostaque')

    const found = await castMemberByXHandle(db, projectId, 'EMostaque')
    expect(found?.id).toBe(member.id)

    const otherKase = await createCase(db, {
      channelId: (await ensureFirstChannel(db)).id,
      title: 'Another film',
      category: 'collapse',
    })
    const otherProjectId = (
      await createProjectFromCase(db, { caseId: otherKase.id, title: 'Another film' })
    ).id
    expect(await castMemberByXHandle(db, otherProjectId, 'EMostaque')).toBeNull()
  })

  describe('forgetting removed people (decision 550)', () => {
    const maya: Character = {
      name: 'Maya',
      role: 'the viewer',
      identityString: 'a woman in a green coat',
      guardrail: '',
    }

    it('deletes every removed member of this project, and no live one', async () => {
      await insertCastMember(db, { projectId, name: 'Prem Akkaraju', role: 'CEO' })
      const emad = await insertCastMember(db, { projectId, name: 'Emad Mostaque', role: 'Founder' })
      const helen = await insertCastMember(db, { projectId, name: 'Helen', role: 'the viewer' })
      await dismissCastMember(db, emad.id)
      await dismissCastMember(db, helen.id)
      const other = await createProjectFromCase(db, {
        caseId: (
          await createCase(db, {
            channelId: (await ensureFirstChannel(db)).id,
            title: 'Another',
            category: 'collapse',
          })
        ).id,
        title: 'Another',
      })
      const stranger = await insertCastMember(db, { projectId: other.id, name: 'Helen', role: 'x' })
      await dismissCastMember(db, stranger.id)

      expect(await forgetRemovedCast(db, projectId)).toEqual(['Emad Mostaque', 'Helen'])

      expect((await listCastMembers(db, projectId)).map((m) => m.name)).toEqual(['Prem Akkaraju'])
      expect(await listDismissedCastNames(db, projectId)).toEqual([])
      expect(await listDismissedCastNames(db, other.id)).toEqual(['Helen'])
      expect(await forgetRemovedCast(db, projectId)).toEqual([])
    })

    it('lets the book cast a forgotten name as someone new', async () => {
      await seedCastFromCharacters(db, projectId, [maya])
      const [first] = await listCastMembers(db, projectId)
      await dismissCastMember(db, first!.id)
      expect(await seedCastFromCharacters(db, projectId, [maya])).toEqual([])

      await forgetRemovedCast(db, projectId)

      const [again] = await seedCastFromCharacters(db, projectId, [maya])
      expect(again).toMatchObject({ name: 'Maya', kind: 'invented', photos: [] })
      expect(again!.id).not.toBe(first!.id)
    })

    it("forgets only the channel's character when asked for it alone", async () => {
      const channel = await ensureFirstChannel(db)
      const character = await createChannelCharacter(db, {
        channelId: channel.id,
        name: 'Mara',
        role: 'the viewer',
        identityString: 'a quiet figure in a grey coat',
        guardrail: '',
      })
      try {
        const mara = await seedCastFromChannelCharacter(db, projectId, character, [])
        const helen = await insertCastMember(db, { projectId, name: 'Helen', role: 'a friend' })
        await dismissCastMember(db, mara!.id)
        await dismissCastMember(db, helen.id)

        expect(await forgetRemovedCast(db, projectId, 'channel-character')).toEqual(['Mara'])

        expect(await listDismissedCastNames(db, projectId)).toEqual(['Helen'])
        expect(await castHasChannelCharacter(db, projectId, character)).toBe(false)
      } finally {
        await db.delete(channelCharacters).where(eq(channelCharacters.id, character.id))
      }
    })

    it("leaves the channel's character alone while it is live", async () => {
      const channel = await ensureFirstChannel(db)
      const character = await createChannelCharacter(db, {
        channelId: channel.id,
        name: 'Mara',
        role: 'the viewer',
        identityString: 'a quiet figure in a grey coat',
        guardrail: '',
      })
      try {
        await seedCastFromChannelCharacter(db, projectId, character, [])
        expect(await forgetRemovedCast(db, projectId, 'channel-character')).toEqual([])
        expect(await castHasChannelCharacter(db, projectId, character)).toBe(true)
      } finally {
        await db.delete(channelCharacters).where(eq(channelCharacters.id, character.id))
      }
    })
  })

  it('deletes a member, and the project deletion cascades the rest', async () => {
    const a = await insertCastMember(db, { projectId, name: 'A', role: 'x' })
    await insertCastMember(db, { projectId, name: 'B', role: 'y' })
    await deleteCastMember(db, a.id)
    expect((await listCastMembers(db, projectId)).map((m) => m.name)).toEqual(['B'])
    await deleteProjectsExcept(db, [])
    expect(await listCastMembers(db, projectId)).toEqual([])
  })
})
