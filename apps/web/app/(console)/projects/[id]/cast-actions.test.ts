// @vitest-environment node

import {
  castMembers,
  cases,
  channelBibles,
  channelCharacters,
  channels,
  costLedger,
  createCase,
  createChannel,
  createChannelCharacter,
  createProjectFromCase,
  deleteCastMember,
  deleteProject,
  FIXTURE_PROJECT_ID,
  getCastMember,
  insertCastMember,
  listCastMembers,
  setCastPhotos,
  listProjectNotices,
  notices,
  requireTestDatabase,
  seed,
  seedCastFromPrincipals,
  setProjectDirection,
} from '@boom-busters/db'
import { mockDirectorsBook, mockImageGen } from '@boom-busters/providers'
import {
  CAST_IDENTITY_MAX,
  ChannelBibleSchema,
  DEFAULT_SETTINGS,
  FIRST_CHANNEL_ID,
  MAX_CAST_PHOTOS,
  noticesFor,
  styleKeyOf,
  ValidationError,
} from '@boom-busters/schemas'
import type { ChannelBible } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Db from '@boom-busters/db'
import type * as CastPortraits from '@/lib/cast-portraits'
import { db } from '@/lib/db'
import {
  addCastMemberAction,
  addCharacterAction,
  chooseCastPortraitAction,
  generateCastPortraitAction,
  addCastPhotoFromUrlAction,
  createCastPhotoUploadAction,
  describeCastMemberAction,
  finaliseCastPhotoAction,
  keepRedrawnPortraitAction,
  paintCastMemberAction,
  redrawPortraitsAction,
  removeCastMemberAction,
  removeCastPhotoAction,
  restoreCastFromBookAction,
  updateCastMemberAction,
} from './cast-actions'

/**
 * The Cast card's actions (decision 253) against the test database, with the
 * seams a server action cannot bring to a unit test replaced: session, cache
 * revalidation, and R2, which answers as if every upload landed.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const storage = vi.hoisted(() => ({
  configured: true,
  deleted: [] as string[],
}))
vi.mock('@/lib/storage', () => ({
  storageConfigured: () => storage.configured,
  castPhotoKey: (input: { projectId: string; contentHash: string; ext: string }) =>
    `boom-busters/cast/${input.projectId}/${input.contentHash}.${input.ext}`,
  presignPut: async (key: string) => `https://r2.example/${key}?signed`,
  putObject: async (key: string) => ({ key }),
  headObject: async () => ({ size: 120_000, contentType: 'image/jpeg' }),
  deleteObject: async (key: string) => {
    storage.deleted.push(key)
  },
  stillKey: (input: { projectId: string; contentHash: string }) =>
    `boom-busters/stills/${input.projectId}/${input.contentHash}.png`,
  getObjectBytes: async () => ({ bytes: new Uint8Array([1, 2, 3]), contentType: 'image/jpeg' }),
}))

// The fetcher has its own suite (address rules, magic bytes, dimensions);
// here it only has to hand the action some bytes.
const remote = vi.hoisted(() => ({ fetchRemoteImage: vi.fn() }))
vi.mock('@/lib/remote-image', () => remote)

// The describe call (decision 293). The mock-mode tests never reach it.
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

// The portrait provider is never paid for here; storing is the real code, so
// the key rules of candidateBytes are exercised.
const portraits = vi.hoisted(() => ({ generate: vi.fn() }))
vi.mock('@/lib/cast-portraits', async (importOriginal) => {
  const actual = await importOriginal<typeof CastPortraits>()
  return { ...actual, generatePortraitCandidates: portraits.generate }
})

const dataUrl = (text: string) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`
const candidate = { sourceUrl: dataUrl('a-generated-portrait'), width: 1024, height: 1024 }

const describeDb = requireTestDatabase() ? describe : describe.skip

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

describeDb('cast actions (mock mode)', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    storage.configured = true
    storage.deleted = []
    remote.fetchRemoteImage.mockResolvedValue({
      ok: true,
      image: {
        bytes: Buffer.from('a-real-jpeg'),
        mimeType: 'image/jpeg',
        width: 1200,
        height: 1600,
        resolvedUrl: 'https://example.com/emad.jpg',
      },
    })
    frozenCastMode.value = undefined
    portraits.generate.mockReset()
    portraits.generate.mockResolvedValue([candidate])
    await seed(db)
    for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
      await removeCastMemberAction(member.id)
    }
  })

  describe('Restore from the book (decision 291)', () => {
    // A name no other test here uses: a revived row keeps its text, so
    // restoring the suite's own "Emad Mostaque" leaked an identity string
    // into the photo tests that re-add him.
    const prem = {
      name: 'Prem Akkaraju',
      role: 'Chief executive from 2024',
      depiction: 'likeness' as const,
      identityString: 'Prem Akkaraju, chief executive: dark hair, clean shaven',
      guardrail: 'never mocked',
    }

    it("brings back the removed people the book names, with the book's text", async () => {
      const book = {
        ...mockDirectorsBook({ caseTitle: 'Stability AI', chapterCount: 1, cast: [] }),
        principals: [prem],
      }
      await setProjectDirection(db, FIXTURE_PROJECT_ID, book)
      await seedCastFromPrincipals(db, FIXTURE_PROJECT_ID, book.principals)
      for (const member of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
        await removeCastMemberAction(member.id)
      }

      expect(await restoreCastFromBookAction(FIXTURE_PROJECT_ID)).toEqual({
        ok: true,
        restored: 1,
      })
      const [back] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(back).toMatchObject({
        name: 'Prem Akkaraju',
        identityString: prem.identityString,
        photos: [],
      })
      await deleteCastMember(db, back!.id)
      await setProjectDirection(db, FIXTURE_PROJECT_ID, null)
    })

    it('says the book arrives with the Visuals stage when the film has none yet', async () => {
      await setProjectDirection(db, FIXTURE_PROJECT_ID, null)
      expect(await restoreCastFromBookAction(FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: "This film has no Director's Book yet. It is drafted when the Visuals stage starts.",
      })
    })
  })

  async function addEmad(): Promise<string> {
    const added = await addCastMemberAction(FIXTURE_PROJECT_ID, {
      name: 'Emad Mostaque',
      role: 'Founder and former CEO, Stability AI',
    })
    expect(added.ok).toBe(true)
    return added.id!
  }

  describe('Invented cast portraits', () => {
    const sam = { name: 'Sam', role: 'the partner', look: 'early thirties, denim jacket' }

    async function maya(kind: 'invented' | 'real' = 'invented') {
      return insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'Maya',
        role: 'the sister',
        kind,
        identityString: 'late twenties, green coat',
      })
    }

    it('refuses a portrait for a real cast member', async () => {
      const real = await maya('real')
      expect(await generateCastPortraitAction(real.id, 'front')).toEqual({
        ok: false,
        error: 'Only an invented cast member has a generated portrait.',
      })
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('refuses another angle before the front portrait exists', async () => {
      const member = await maya()
      expect(await generateCastPortraitAction(member.id, 'three-quarter')).toEqual({
        ok: false,
        error: 'Another angle needs the front portrait first.',
      })
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('returns candidates for a front portrait', async () => {
      const member = await maya()
      expect(await generateCastPortraitAction(member.id, 'front')).toEqual({
        ok: true,
        candidates: [candidate],
      })
    })

    const heldPhoto = (
      i: number,
      view: 'front' | 'profile' | 'three-quarter',
      origin: 'uploaded' | 'generated',
    ) => ({
      r2Key: `k${i}`,
      contentHash: String(i).repeat(64),
      mimeType: 'image/png' as const,
      width: 1,
      height: 1,
      view,
      origin,
    })

    it('refuses before spending when the member already holds the most photos', async () => {
      const member = await maya()
      await setCastPhotos(
        db,
        member.id,
        Array.from({ length: MAX_CAST_PHOTOS }, (_, i) => heldPhoto(i, 'profile', 'uploaded')),
      )
      expect(await generateCastPortraitAction(member.id, 'front')).toEqual({
        ok: false,
        error: `Maya already has ${MAX_CAST_PHOTOS} photos. Remove one to add another.`,
      })
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('generates a new front at the photo limit when it replaces the generated front', async () => {
      const member = await maya()
      await setCastPhotos(db, member.id, [
        heldPhoto(0, 'front', 'generated'),
        ...Array.from({ length: MAX_CAST_PHOTOS - 1 }, (_, i) =>
          heldPhoto(i + 1, 'profile', 'uploaded'),
        ),
      ])
      expect((await generateCastPortraitAction(member.id, 'front')).ok).toBe(true)
      // An angle has no photo to replace, so it is still refused.
      expect((await generateCastPortraitAction(member.id, 'three-quarter')).ok).toBe(false)
    })

    it('refuses to generate beside an uploaded front, before spending', async () => {
      const member = await maya()
      await setCastPhotos(db, member.id, [heldPhoto(1, 'front', 'uploaded')])
      expect(await generateCastPortraitAction(member.id, 'front')).toEqual({
        ok: false,
        error: 'Remove the uploaded photo to generate one.',
      })
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('refuses to generate, before spending, when storage is off', async () => {
      const member = await maya()
      storage.configured = false
      expect((await generateCastPortraitAction(member.id, 'front')).ok).toBe(false)
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('refuses to keep a candidate for a real member', async () => {
      const real = await maya('real')
      expect(
        await chooseCastPortraitAction({ memberId: real.id, ...candidate, view: 'front' }),
      ).toEqual({ ok: false, error: 'Only an invented cast member has a generated portrait.' })
      expect((await getCastMember(db, real.id))!.photos).toHaveLength(0)
    })

    it('paints a real member in an invented film, who then has portraits like a character (decision 589)', async () => {
      frozenCastMode.value = 'invented'
      const real = await maya('real')
      expect(await paintCastMemberAction(real.id)).toEqual({ ok: true })
      expect(await getCastMember(db, real.id)).toMatchObject({
        kind: 'real',
        photos: [{ origin: 'generated', view: 'front' }],
      })
      expect(await generateCastPortraitAction(real.id, 'front')).toMatchObject({ ok: true })
    })

    it('writes a look from the role when the member has none', async () => {
      frozenCastMode.value = 'invented'
      const bare = await insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: 'Thomas Gilovich',
        role: 'psychologist',
      })
      await paintCastMemberAction(bare.id)
      expect((await getCastMember(db, bare.id))!.identityString).toBe(
        'psychologist, an adult in everyday professional clothing',
      )
    })

    it('paints nobody real in a real-cast film', async () => {
      frozenCastMode.value = 'real'
      const real = await maya('real')
      expect((await paintCastMemberAction(real.id)).ok).toBe(false)
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('refuses to keep a candidate beside an uploaded front', async () => {
      const member = await maya()
      await setCastPhotos(db, member.id, [heldPhoto(1, 'front', 'uploaded')])
      expect(
        await chooseCastPortraitAction({ memberId: member.id, ...candidate, view: 'front' }),
      ).toEqual({ ok: false, error: 'Remove the uploaded photo to keep a generated one.' })
      expect((await getCastMember(db, member.id))!.photos).toHaveLength(1)
    })

    it('an upload replaces the generated front and deletes its object', async () => {
      const member = await maya()
      await setCastPhotos(db, member.id, [heldPhoto(0, 'front', 'generated')])
      const done = await finaliseCastPhotoAction({
        memberId: member.id,
        mimeType: 'image/jpeg',
        contentHash: HASH_A,
        width: 10,
        height: 10,
        view: 'three-quarter',
      })
      expect(done.ok).toBe(true)
      const after = (await getCastMember(db, member.id))!
      expect(after.photos).toHaveLength(1)
      expect(after.photos[0]).toMatchObject({ origin: 'uploaded', view: 'front' })
      expect(storage.deleted).toContain('k0')
    })

    it('an upload at the photo limit succeeds when it replaces the generated front', async () => {
      const member = await maya()
      await setCastPhotos(db, member.id, [
        heldPhoto(0, 'front', 'generated'),
        ...Array.from({ length: MAX_CAST_PHOTOS - 1 }, (_, i) =>
          heldPhoto(i + 1, 'profile', 'uploaded'),
        ),
      ])
      const done = await finaliseCastPhotoAction({
        memberId: member.id,
        mimeType: 'image/jpeg',
        contentHash: HASH_B,
        width: 10,
        height: 10,
        view: 'front',
      })
      expect(done.ok).toBe(true)
      expect((await getCastMember(db, member.id))!.photos).toHaveLength(MAX_CAST_PHOTOS)
    })

    it('stores a chosen portrait and replaces a generated front on request', async () => {
      const member = await maya()
      expect(
        await chooseCastPortraitAction({ memberId: member.id, ...candidate, view: 'front' }),
      ).toEqual({ ok: true })
      const first = (await getCastMember(db, member.id))!
      expect(first.photos).toHaveLength(1)
      expect(first.photos[0]).toMatchObject({ view: 'front', origin: 'generated' })

      const other = { ...candidate, sourceUrl: dataUrl('second') }
      await chooseCastPortraitAction({ memberId: member.id, ...other, view: 'front' })
      const second = (await getCastMember(db, member.id))!
      expect(second.photos).toHaveLength(1)
      expect(second.photos[0]!.contentHash).not.toBe(first.photos[0]!.contentHash)
    })

    it('refuses a candidate key outside the project stills prefix', async () => {
      const member = await maya()
      const result = await chooseCastPortraitAction({
        memberId: member.id,
        r2Key: 'boom-busters/stills/01HZZZZZZZZZZZZZZZZZZZZZZZ/foreign.png',
        sourceUrl: 'https://example.com/x.png',
        width: 10,
        height: 10,
        view: 'front',
      })
      expect(result.ok).toBe(false)
      expect((await getCastMember(db, member.id))!.photos).toHaveLength(0)
    })

    it('adds a character with its portrait', async () => {
      expect(await addCharacterAction(FIXTURE_PROJECT_ID, sam)).toEqual({ ok: true })
      const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(member).toMatchObject({
        name: 'Sam',
        kind: 'invented',
        identityString: 'early thirties, denim jacket',
      })
      expect(member!.photos).toHaveLength(1)
    })

    it('keeps the new character when its portrait fails, and says why', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      portraits.generate.mockRejectedValueOnce(new Error('refused'))
      expect(await addCharacterAction(FIXTURE_PROJECT_ID, sam)).toEqual({
        ok: true,
        warning: 'refused',
      })
      const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(member).toMatchObject({ name: 'Sam', kind: 'invented' })
      expect(member!.photos).toHaveLength(0)
    })

    it('adds a character without buying a portrait when storage is off', async () => {
      storage.configured = false
      const result = await addCharacterAction(FIXTURE_PROJECT_ID, sam)
      expect(result.ok).toBe(true)
      expect(result.warning).toMatch(/R2/)
      expect(portraits.generate).not.toHaveBeenCalled()
    })

    it('restores characters from the book in invented mode', async () => {
      const book = mockDirectorsBook({
        caseTitle: 'Stability AI',
        chapterCount: 1,
        cast: [],
        castMode: 'invented',
      })
      const character = book.characters[0]!
      await setProjectDirection(db, FIXTURE_PROJECT_ID, book)
      const gone = await insertCastMember(db, {
        projectId: FIXTURE_PROJECT_ID,
        name: character.name,
        role: character.role,
        kind: 'invented',
      })
      await removeCastMemberAction(gone.id)
      frozenCastMode.value = 'invented'
      try {
        expect(await restoreCastFromBookAction(FIXTURE_PROJECT_ID)).toEqual({
          ok: true,
          restored: 1,
        })
      } finally {
        for (const m of await listCastMembers(db, FIXTURE_PROJECT_ID)) {
          await deleteCastMember(db, m.id)
        }
        await setProjectDirection(db, FIXTURE_PROJECT_ID, null)
      }
    })
  })

  it('adds, edits and removes a person; removal deletes the photos and stays removed', async () => {
    const id = await addEmad()
    expect(await updateCastMemberAction(id, { guardrail: 'never in handcuffs' })).toEqual({
      ok: true,
    })
    expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.guardrail).toBe('never in handcuffs')
    await finaliseCastPhotoAction({
      memberId: id,
      mimeType: 'image/jpeg',
      contentHash: HASH_A,
      width: 10,
      height: 10,
      view: 'front',
    })
    expect(await removeCastMemberAction(id)).toEqual({ ok: true })
    expect(storage.deleted).toContain(`boom-busters/cast/${FIXTURE_PROJECT_ID}/${HASH_A}.jpg`)
    expect(await listCastMembers(db, FIXTURE_PROJECT_ID)).toEqual([])
    // The book cannot seed them back; the producer can re-add them by hand.
    expect(
      await seedCastFromPrincipals(db, FIXTURE_PROJECT_ID, [
        {
          name: 'Emad Mostaque',
          role: 'Founder',
          depiction: 'likeness',
          identityString: 'x',
          guardrail: 'y',
        },
      ]),
    ).toEqual([])
    expect(await listCastMembers(db, FIXTURE_PROJECT_ID)).toEqual([])
    const back = await addCastMemberAction(FIXTURE_PROJECT_ID, {
      name: 'Emad Mostaque',
      role: 'Founder',
    })
    expect(back).toMatchObject({ ok: true, id })
  })

  it('refuses a second entry with the same exact name, in words', async () => {
    await addEmad()
    const again = await addCastMemberAction(FIXTURE_PROJECT_ID, {
      name: 'Emad Mostaque',
      role: 'x',
    })
    expect(again.ok).toBe(false)
    expect(again.error).toMatch(/already in the cast/)
  })

  it('issues a presigned PUT for a JPEG and refuses a GIF', async () => {
    const id = await addEmad()
    const ok = await createCastPhotoUploadAction({
      memberId: id,
      mimeType: 'image/jpeg',
      fileSize: 120_000,
      contentHash: HASH_A,
    })
    expect(ok.ok).toBe(true)
    expect(ok.key).toBe(`boom-busters/cast/${FIXTURE_PROJECT_ID}/${HASH_A}.jpg`)
    expect(ok.url).toContain('?signed')

    const gif = await createCastPhotoUploadAction({
      memberId: id,
      mimeType: 'image/gif',
      fileSize: 1000,
      contentHash: HASH_B,
    })
    expect(gif.ok).toBe(false)
    expect(gif.error).toMatch(/JPEG, PNG or WebP/)
  })

  it('records a finalised photo and writes the identity string from the first one', async () => {
    const id = await addEmad()
    const done = await finaliseCastPhotoAction({
      memberId: id,
      mimeType: 'image/jpeg',
      contentHash: HASH_A,
      width: 1200,
      height: 1600,
      view: 'front',
    })
    expect(done).toEqual({ ok: true })
    const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
    expect(member?.photos).toHaveLength(1)
    expect(member?.photos[0]).toMatchObject({ view: 'front', width: 1200, height: 1600 })
    expect(member?.identityString).toContain('[mock] Emad Mostaque')
    expect(member?.guardrail).toContain('never in handcuffs')

    // A second photo does not overwrite an identity string that now exists.
    await updateCastMemberAction(id, { identityString: 'edited by the producer' })
    await finaliseCastPhotoAction({
      memberId: id,
      mimeType: 'image/jpeg',
      contentHash: HASH_B,
      width: 800,
      height: 800,
      view: 'profile',
    })
    const [after] = await listCastMembers(db, FIXTURE_PROJECT_ID)
    expect(after?.photos).toHaveLength(2)
    expect(after?.identityString).toBe('edited by the producer')
  })

  it('refuses a fifth photo', async () => {
    const id = await addEmad()
    for (const letter of ['1', '2', '3', '4']) {
      const done = await finaliseCastPhotoAction({
        memberId: id,
        mimeType: 'image/png',
        contentHash: letter.repeat(64),
        width: 10,
        height: 10,
        view: 'other',
      })
      expect(done.ok).toBe(true)
    }
    const fifth = await createCastPhotoUploadAction({
      memberId: id,
      mimeType: 'image/png',
      fileSize: 10,
      contentHash: '5'.repeat(64),
    })
    expect(fifth.ok).toBe(false)
    expect(fifth.error).toMatch(/already has 4 photos/)
  })

  it('removes a photo from storage and the row, and describe rewrites the text', async () => {
    const id = await addEmad()
    await finaliseCastPhotoAction({
      memberId: id,
      mimeType: 'image/jpeg',
      contentHash: HASH_A,
      width: 10,
      height: 10,
      view: 'front',
    })
    await updateCastMemberAction(id, { identityString: 'stale' })
    expect(await describeCastMemberAction(id)).toEqual({ ok: true })
    expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.identityString).toContain('[mock]')

    expect(await removeCastPhotoAction({ memberId: id, contentHash: HASH_A })).toEqual({ ok: true })
    expect(storage.deleted).toContain(`boom-busters/cast/${FIXTURE_PROJECT_ID}/${HASH_A}.jpg`)
    expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.photos).toEqual([])
    const noPhotos = await describeCastMemberAction(id)
    expect(noPhotos.ok).toBe(false)
  })

  it('adds a photo from a web address, keeping the address as provenance', async () => {
    const id = await addEmad()
    expect(
      await addCastPhotoFromUrlAction({
        memberId: id,
        url: 'https://example.com/emad.jpg',
        view: 'front',
      }),
    ).toEqual({ ok: true })

    const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
    expect(member?.photos).toHaveLength(1)
    expect(member?.photos[0]).toMatchObject({
      view: 'front',
      width: 1200,
      height: 1600,
      mimeType: 'image/jpeg',
      sourceUrl: 'https://example.com/emad.jpg',
    })
    // Stored under the fingerprint of the bytes, exactly like an upload.
    expect(member?.photos[0]?.r2Key).toMatch(
      /^boom-busters\/cast\/[0-9A-Z]{26}\/[0-9a-f]{64}\.jpg$/,
    )
    // The first photo still writes the identity string.
    expect(member?.identityString).toContain('[mock] Emad Mostaque')
  })

  it('passes the fetcher’s refusal through in its own words', async () => {
    const id = await addEmad()
    remote.fetchRemoteImage.mockResolvedValue({
      ok: false,
      error: 'That site refuses downloads from a server. Save the image and use Add photo instead.',
    })
    const result = await addCastPhotoFromUrlAction({
      memberId: id,
      url: 'https://agency.example/x.jpg',
      view: 'front',
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Add photo instead/)
    expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.photos).toEqual([])
  })

  it('refuses the same picture twice, however it arrived', async () => {
    const id = await addEmad()
    await addCastPhotoFromUrlAction({
      memberId: id,
      url: 'https://example.com/emad.jpg',
      view: 'front',
    })
    const again = await addCastPhotoFromUrlAction({
      memberId: id,
      url: 'https://mirror.example/same.jpg',
      view: 'profile',
    })
    expect(again.ok).toBe(false)
    expect(again.error).toMatch(/already has that exact photo/)
    expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.photos).toHaveLength(1)
  })

  it('says so when storage is not configured', async () => {
    const id = await addEmad()
    storage.configured = false
    const result = await createCastPhotoUploadAction({
      memberId: id,
      mimeType: 'image/jpeg',
      fileSize: 10,
      contentHash: HASH_A,
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/R2 configured/)
  })

  describe('the describe call on the answer helper (decision 293)', () => {
    const identity = (identityString: string, guardrail = 'never mocked') => ({
      text: JSON.stringify({ identityString, guardrail }),
    })
    const castNotices = async (memberId: string) =>
      noticesFor(await listProjectNotices(db, FIXTURE_PROJECT_ID), 'cast', memberId)

    /** A photo without the describe call: an identity is already there. */
    async function withPhoto(id: string): Promise<void> {
      await updateCastMemberAction(id, { identityString: 'stale' })
      await finaliseCastPhotoAction({
        memberId: id,
        mimeType: 'image/jpeg',
        contentHash: HASH_A,
        width: 1200,
        height: 1600,
        view: 'front',
      })
    }

    beforeEach(async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      callLlm.mockReset()
      await db.delete(notices)
    })

    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('asks once more with the reason after a refused description, labelled in the ledger', async () => {
      const id = await addEmad()
      await withPhoto(id)
      callLlm
        .mockResolvedValueOnce({ text: 'no json here' })
        .mockResolvedValueOnce(identity('Emad Mostaque, founder: oval face, short dark hair'))

      expect(await describeCastMemberAction(id)).toEqual({ ok: true })
      expect(callLlm).toHaveBeenCalledTimes(2)
      expect(callLlm.mock.calls[0]![1]).toEqual({
        projectId: FIXTURE_PROJECT_ID,
        channelId: FIRST_CHANNEL_ID,
      })
      expect(callLlm.mock.calls[1]![1]).toEqual({
        projectId: FIXTURE_PROJECT_ID,
        channelId: FIRST_CHANNEL_ID,
        purpose: 'retry: refused',
      })
      expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.identityString).toBe(
        'Emad Mostaque, founder: oval face, short dark hair',
      )
    })

    it("puts a trimmed identity's notice on that member, and a clean one retires it", async () => {
      const id = await addEmad()
      await withPhoto(id)
      const long =
        'Emad Mostaque, founder: ' + 'oval face, short dark hair, close-cropped beard, '.repeat(15)
      callLlm.mockResolvedValueOnce(identity(long))

      expect(await describeCastMemberAction(id)).toEqual({ ok: true })
      const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(member!.identityString.length).toBeLessThanOrEqual(CAST_IDENTITY_MAX)
      expect(long.startsWith(member!.identityString)).toBe(true)
      expect((await castNotices(id)).map((notice) => notice.message)).toEqual([
        'Trimmed to fit: the identity.',
      ])

      callLlm.mockResolvedValueOnce(identity('Emad Mostaque, founder: oval face'))
      expect(await describeCastMemberAction(id)).toEqual({ ok: true })
      expect(await castNotices(id)).toEqual([])
    })

    it("reports no trimmed guardrail when the producer's own guardrail is kept", async () => {
      const id = await addEmad()
      await withPhoto(id)
      await updateCastMemberAction(id, { guardrail: 'never in handcuffs' })
      callLlm.mockResolvedValueOnce(
        identity(
          'Emad Mostaque, founder: oval face',
          'never mocked; never in handcuffs; '.repeat(25),
        ),
      )

      expect(await describeCastMemberAction(id)).toEqual({ ok: true })
      expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.guardrail).toBe(
        'never in handcuffs',
      )
      expect(await castNotices(id)).toEqual([])
    })

    it('says why in the toast when the description stops, as before', async () => {
      const id = await addEmad()
      await withPhoto(id)
      callLlm.mockResolvedValue({ text: 'no json here' })

      const result = await describeCastMemberAction(id)
      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/^The model returned no JSON for cast identity/)
      expect(callLlm).toHaveBeenCalledTimes(2)
      expect((await listCastMembers(db, FIXTURE_PROJECT_ID))[0]?.identityString).toBe('stale')
    })

    it('keeps a refusal at the call in its own words, though the helper wraps it for Inngest', async () => {
      const id = await addEmad()
      await withPhoto(id)
      callLlm.mockRejectedValue(
        new ValidationError('The Anthropic key was rejected', { field: 'apiKey' }),
      )

      expect(await describeCastMemberAction(id)).toEqual({
        ok: false,
        error: 'The Anthropic key was rejected',
      })
      expect(callLlm).toHaveBeenCalledTimes(1)
    })

    it('after an upload, says the photo is saved when the description could not be written', async () => {
      const id = await addEmad()
      // A revived row keeps its text; the first photo writes it only when empty.
      await updateCastMemberAction(id, { identityString: '', guardrail: '' })
      callLlm.mockResolvedValue({ text: 'no json here' })

      const uploaded = await finaliseCastPhotoAction({
        memberId: id,
        mimeType: 'image/jpeg',
        contentHash: HASH_A,
        width: 1200,
        height: 1600,
        view: 'front',
      })
      expect(uploaded.ok).toBe(false)
      expect(uploaded.error).toMatch(
        /^The photo is saved, but the description could not be written: The model returned no JSON/,
      )

      const fromUrl = await addCastPhotoFromUrlAction({
        memberId: id,
        url: 'https://example.com/emad.jpg',
        view: 'profile',
      })
      expect(fromUrl.ok).toBe(false)
      expect(fromUrl.error).toMatch(
        /^The photo is saved, but the description could not be written: /,
      )

      const [member] = await listCastMembers(db, FIXTURE_PROJECT_ID)
      expect(member?.photos).toHaveLength(2)
      expect(member?.identityString).toBe('')
    })
  })
  describe('Portraits drawn in an older style', () => {
    const generate = vi.spyOn(mockImageGen, 'generate')
    const picture = {
      r2Key: 'boom-busters/channels/x/style/pic.png',
      contentHash: 's'.repeat(64),
      mimeType: 'image/png' as const,
      width: 640,
      height: 480,
    }
    const heldPhoto = (
      hash: string,
      view: 'front' | 'three-quarter',
      origin: 'uploaded' | 'generated',
      styleKey?: string,
    ) => ({
      r2Key: `boom-busters/cast/x/${hash}.png`,
      contentHash: hash,
      mimeType: 'image/png' as const,
      width: 1,
      height: 1,
      view,
      origin,
      ...(styleKey ? { styleKey } : {}),
    })
    const made: { channelId: string; caseId: string; projectId: string }[] = []

    async function makeFilm(over: Partial<ChannelBible>) {
      const channel = await createChannel(db, {
        name: 'Redraw test',
        handle: null,
        slug: `redraw-${Date.now()}-${made.length}`,
        settings: DEFAULT_SETTINGS,
        bible: ChannelBibleSchema.parse({ castMode: 'invented', ...over }),
      })
      const kase = await createCase(db, {
        channelId: channel.id,
        title: 'Redraw',
        category: 'collapse',
      })
      const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Redraw' })
      made.push({ channelId: channel.id, caseId: kase.id, projectId: project.id })
      return { channelId: channel.id, projectId: project.id }
    }

    afterEach(async () => {
      for (const film of made.splice(0)) {
        await db.delete(costLedger).where(eq(costLedger.channelId, film.channelId))
        await deleteProject(db, film.projectId)
        await db.delete(cases).where(eq(cases.id, film.caseId))
        await db.delete(channelCharacters).where(eq(channelCharacters.channelId, film.channelId))
        await db
          .update(channels)
          .set({ currentBibleId: null })
          .where(eq(channels.id, film.channelId))
        await db.delete(channelBibles).where(eq(channelBibles.channelId, film.channelId))
        await db.delete(channels).where(eq(channels.id, film.channelId))
      }
    })

    beforeEach(() => {
      generate.mockClear()
    })

    const painted = {
      medium: 'painting' as const,
      paintedStyleLine: 'Soft gouache.',
      stylePicture: picture,
    }

    it('redraws a generated front with no style key, from the member, with the style picture', async () => {
      const { projectId, channelId } = await makeFilm(painted)
      const maya = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'the sister',
        kind: 'invented',
        identityString: 'late twenties, green coat',
      })
      await setCastPhotos(db, maya.id, [heldPhoto('1'.repeat(64), 'front', 'generated')])
      // The channel character's uploaded front, copied into the film as generated.
      const character = await createChannelCharacter(db, {
        channelId,
        name: 'Alex',
        role: 'the viewer',
        identityString: 'soft jumper',
        guardrail: '',
      })
      const own = heldPhoto('2'.repeat(64), 'front', 'uploaded')
      await db
        .update(channelCharacters)
        .set({ photos: [own] })
        .where(eq(channelCharacters.id, character.id))
      const alex = await insertCastMember(db, {
        projectId,
        name: 'Alex',
        role: 'the viewer',
        kind: 'invented',
        identityString: 'soft jumper',
      })
      await db
        .update(castMembers)
        .set({
          channelCharacterId: character.id,
          photos: [{ ...own, origin: 'generated' }],
        })
        .where(eq(castMembers.id, alex.id))

      const result = await redrawPortraitsAction(projectId)

      expect(result.ok).toBe(true)
      expect(result.redraws).toHaveLength(1)
      expect(result.redraws![0]).toMatchObject({ memberId: maya.id, view: 'front' })
      expect(result.redraws![0]!.candidate.sourceUrl).toMatch(/^data:/)
      expect(generate).toHaveBeenCalledTimes(1)
      const request = generate.mock.calls[0]![0]
      expect(request.references?.map((reference) => [reference.kind, reference.name])).toEqual([
        ['character', 'Maya'],
        ['style', expect.any(String)],
      ])
    })

    it('asks for one single portrait when it redraws a flagged front', async () => {
      const { projectId } = await makeFilm(painted)
      const maya = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'the sister',
        kind: 'invented',
        identityString: 'late twenties, green coat',
      })
      await setCastPhotos(db, maya.id, [heldPhoto('1'.repeat(64), 'front', 'generated', 'old:1')])

      const result = await redrawPortraitsAction(projectId)

      expect(result.ok).toBe(true)
      expect(generate.mock.calls[0]![0].prompt).toContain(
        'One single portrait: no panels, captions, dates or timelines.',
      )
    })

    it('redraws a three-quarter view from the current front, not from the old three-quarter', async () => {
      const { projectId } = await makeFilm(painted)
      const maya = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'the sister',
        kind: 'invented',
        identityString: 'late twenties, green coat',
      })
      const current = `${styleKeyOf({ medium: 'painting', styleLine: 'Soft gouache.', stylePicture: picture })}`
      await setCastPhotos(db, maya.id, [
        heldPhoto('1'.repeat(64), 'front', 'generated', current),
        heldPhoto('3'.repeat(64), 'three-quarter', 'generated', 'old:1'),
      ])

      const result = await redrawPortraitsAction(projectId)

      expect(result.redraws).toEqual([
        expect.objectContaining({ memberId: maya.id, view: 'three-quarter' }),
      ])
      const request = generate.mock.calls[0]![0]
      expect(
        request.references?.filter((reference) => reference.kind === 'character'),
      ).toHaveLength(1)
    })

    it('refuses on a photograph film with nothing to redraw, before spending', async () => {
      const { projectId } = await makeFilm({ medium: 'photograph' })
      const maya = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'the sister',
        kind: 'invented',
        identityString: 'x',
      })
      await setCastPhotos(db, maya.id, [heldPhoto('1'.repeat(64), 'front', 'generated')])
      expect(await redrawPortraitsAction(projectId)).toEqual({
        ok: false,
        error: 'Every portrait is already in the current style.',
      })
      expect(generate).not.toHaveBeenCalled()
    })

    it('keeping a redraw replaces only that view and records the current style key', async () => {
      const { projectId } = await makeFilm(painted)
      const maya = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'the sister',
        kind: 'invented',
        identityString: 'x',
      })
      await setCastPhotos(db, maya.id, [
        heldPhoto('1'.repeat(64), 'front', 'generated', 'old:1'),
        heldPhoto('3'.repeat(64), 'three-quarter', 'generated', 'old:1'),
      ])

      expect(
        await keepRedrawnPortraitAction({
          memberId: maya.id,
          view: 'front',
          r2Key: null,
          ...candidate,
        }),
      ).toEqual({ ok: true })

      const after = (await getCastMember(db, maya.id))!
      expect(after.photos).toHaveLength(2)
      const front = after.photos.find((photo) => photo.view === 'front')!
      expect(front.contentHash).not.toBe('1'.repeat(64))
      expect(front.styleKey).toBe(
        styleKeyOf({ medium: 'painting', styleLine: 'Soft gouache.', stylePicture: picture }),
      )
      // The three-quarter view is untouched.
      expect(after.photos.find((photo) => photo.view === 'three-quarter')).toMatchObject({
        contentHash: '3'.repeat(64),
        styleKey: 'old:1',
      })
    })

    it('refuses to keep a redraw for a candidate key outside the project stills prefix', async () => {
      const { projectId } = await makeFilm(painted)
      const maya = await insertCastMember(db, {
        projectId,
        name: 'Maya',
        role: 'the sister',
        kind: 'invented',
        identityString: 'x',
      })
      await setCastPhotos(db, maya.id, [heldPhoto('1'.repeat(64), 'front', 'generated', 'old:1')])
      const result = await keepRedrawnPortraitAction({
        memberId: maya.id,
        view: 'front',
        r2Key: 'boom-busters/stills/01HZZZZZZZZZZZZZZZZZZZZZZZ/foreign.png',
        sourceUrl: 'https://example.com/x.png',
        width: 10,
        height: 10,
      })
      expect(result.ok).toBe(false)
      expect((await getCastMember(db, maya.id))!.photos[0]!.contentHash).toBe('1'.repeat(64))
    })
  })
})
