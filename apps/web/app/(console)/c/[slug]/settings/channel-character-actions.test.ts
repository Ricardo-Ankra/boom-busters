// @vitest-environment node

import { createHash } from 'node:crypto'
import { listLedger, truncateLedger } from '@boom-busters/cost'
import {
  channelCharacters,
  createChannel,
  createChannelCharacter,
  getActiveChannelCharacter,
  requireTestDatabase,
  seed,
  setChannelCharacterPhotos,
  setChannelCharacterReference,
  updateWorkspace,
} from '@boom-busters/db'
import { MOCK_CHARACTER_STYLE, mockImageGen } from '@boom-busters/providers'
import {
  BudgetExceededError,
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  FIRST_CHANNEL_ID,
  imageLookOf,
  newId,
  styleKeyOf,
  ValidationError,
} from '@boom-busters/schemas'
import type { CastPhoto } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { describeCharacterLook } from '@/lib/channel-character'
import type * as ChannelCharacterModule from '@/lib/channel-character'
import { db } from '@/lib/db'
import {
  chooseCharacterCandidateAction,
  drawCharacterCandidatesAction,
  createCharacterReferenceUploadAction,
  describeCharacterAction,
  drawThreeQuarterAction,
  removeThreeQuarterAction,
  finaliseCharacterReferenceAction,
  removeChannelCharacterAction,
  removeCharacterReferenceAction,
  saveChannelCharacterAction,
  styleFromCharacterAction,
  useReferenceAsFrontAction,
} from './channel-character-actions'

/**
 * The Recurring character card's actions against the test database, with the
 * seams a server action cannot bring to a unit test replaced: session, cache
 * revalidation and R2. The fixture channel is only read; each test makes its
 * own character row and removes every row this suite made when it is done.
 */

const authMock = vi.hoisted(() => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('@/auth', () => authMock)
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const storage = vi.hoisted(() => ({
  configured: true,
  puts: [] as { key: string; contentType: string }[],
  reads: [] as string[],
  objects: new Map<string, Uint8Array>(),
  heads: new Map<string, number>(),
  deletes: [] as string[],
}))
vi.mock('@/lib/storage', () => ({
  storageConfigured: () => storage.configured,
  channelCharacterPhotoKey: (input: {
    channelId: string
    characterId: string
    hash: string
    ext: string
  }) =>
    `boom-busters/channels/${input.channelId}/characters/${input.characterId}/${input.hash}.${input.ext}`,
  channelCharacterReferenceKey: (input: {
    channelId: string
    characterId: string
    hash: string
    ext: string
  }) =>
    `boom-busters/channels/${input.channelId}/characters/${input.characterId}/reference/${input.hash}.${input.ext}`,
  presignPut: async (key: string) => `https://r2.example/${key}?put`,
  headObject: async (key: string) => {
    const size = storage.heads.get(key)
    return size === undefined ? null : { size }
  },
  deleteObject: async (key: string) => {
    storage.deletes.push(key)
  },
  channelCharacterCandidateKey: (input: { channelId: string; characterId: string; hash: string }) =>
    `boom-busters/channels/${input.channelId}/characters/${input.characterId}/candidates/${input.hash}.png`,
  stillKey: (input: { projectId: string; contentHash: string }) =>
    `boom-busters/stills/${input.projectId}/${input.contentHash}.png`,
  putObject: async (key: string, _bytes: unknown, contentType: string) => {
    storage.puts.push({ key, contentType })
    return { key }
  },
  getObjectBytes: async (key: string) => {
    storage.reads.push(key)
    return { bytes: storage.objects.get(key) ?? new Uint8Array([9, 9]), contentType: 'image/png' }
  },
  presignGet: async (key: string) => `https://r2.example/${key}?get`,
}))

// The real describe call, wrapped so one test can make it fail.
vi.mock('@/lib/channel-character', async (original) => {
  const actual = await original<typeof ChannelCharacterModule>()
  return { ...actual, describeCharacterLook: vi.fn(actual.describeCharacterLook) }
})

const describeDb = requireTestDatabase() ? describe : describe.skip

const CHANNEL = FIRST_CHANNEL_ID
const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

const photo = (view: CastPhoto['view'], hash: string): CastPhoto => ({
  r2Key: `boom-busters/channels/${CHANNEL}/characters/x/${hash}.png`,
  contentHash: hash,
  mimeType: 'image/png',
  width: 1024,
  height: 1024,
  view,
  origin: 'generated',
})

const INPUT = {
  name: 'Alex',
  identityString: 'late twenties, soft grey jumper, tired eyes',
  guardrail: '',
}

async function makeCharacter(over: Partial<typeof INPUT> = {}) {
  return createChannelCharacter(db, { channelId: CHANNEL, role: 'the viewer', ...INPUT, ...over })
}

describeDb('channel character actions (mock mode)', () => {
  const generate = vi.spyOn(mockImageGen, 'generate')

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    storage.configured = true
    storage.puts = []
    storage.reads = []
    storage.objects = new Map()
    storage.heads = new Map()
    storage.deletes = []
    generate.mockClear()
    await seed(db)
    await truncateLedger(db)
    await updateWorkspace(db, { budgets: { monthlyCeilingUsd: 100, approvedOverage: null } })
    await db.delete(channelCharacters).where(eq(channelCharacters.channelId, CHANNEL))
  })

  afterEach(async () => {
    await db.delete(channelCharacters).where(eq(channelCharacters.channelId, CHANNEL))
  })

  describe('saving', () => {
    it('adds the character, then changes it rather than adding a second', async () => {
      const first = await saveChannelCharacterAction(CHANNEL, INPUT)
      expect(first.ok).toBe(true)
      const second = await saveChannelCharacterAction(CHANNEL, { ...INPUT, name: 'Sam' })
      expect(second).toMatchObject({ ok: true, character: { name: 'Sam' } })
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active).toMatchObject({ name: 'Sam', role: 'the viewer' })
      expect(first.ok && second.ok && first.character.id === second.character.id).toBe(true)
    })

    it('refuses a missing name, and an unknown channel', async () => {
      expect(await saveChannelCharacterAction(CHANNEL, { ...INPUT, name: ' ' })).toMatchObject({
        ok: false,
      })
      expect(await saveChannelCharacterAction(newId(), INPUT)).toEqual({
        ok: false,
        error: 'Unknown channel',
      })
      expect(await saveChannelCharacterAction('nope', INPUT)).toEqual({
        ok: false,
        error: 'Unknown channel',
      })
    })

    it('writes the role itself, the viewer, over a role an older card stored (decision 533)', async () => {
      const older = await makeCharacter()
      await db
        .update(channelCharacters)
        .set({ role: 'You, the viewer.' })
        .where(eq(channelCharacters.id, older.id))
      const result = await saveChannelCharacterAction(CHANNEL, INPUT)
      expect(result).toMatchObject({ ok: true, character: { role: 'the viewer' } })
    })

    it('says in plain words when a field is too long', async () => {
      expect(
        await saveChannelCharacterAction(CHANNEL, { ...INPUT, name: 'n'.repeat(121) }),
      ).toEqual({ ok: false, error: "A character's name can be at most 120 characters." })
      expect(await getActiveChannelCharacter(db, CHANNEL)).toBeNull()
    })

    it('refuses every action for a character the channel does not hold', async () => {
      const mine = await makeCharacter()
      const stranger = newId<string>()
      const candidate = { sourceUrl: 'data:image/png;base64,AAAA', width: 10, height: 10 }
      expect(await drawCharacterCandidatesAction(CHANNEL, stranger)).toMatchObject({ ok: false })
      expect(await chooseCharacterCandidateAction(CHANNEL, stranger, candidate)).toMatchObject({
        ok: false,
      })
      expect(await drawThreeQuarterAction(CHANNEL, stranger)).toMatchObject({ ok: false })
      expect(await removeThreeQuarterAction(CHANNEL, stranger)).toMatchObject({ ok: false })
      expect(await removeChannelCharacterAction(CHANNEL, stranger)).toMatchObject({ ok: false })
      expect(await getActiveChannelCharacter(db, CHANNEL)).toMatchObject({ id: mine.id })
    })
  })

  describe('drawing the front candidates', () => {
    it('returns three candidates, stores nothing, and records the spend with no project and the channel', async () => {
      const character = await makeCharacter()
      const result = await drawCharacterCandidatesAction(CHANNEL, character.id)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.candidates).toHaveLength(3)
      expect(storage.puts).toEqual([])
      expect((await getActiveChannelCharacter(db, CHANNEL))!.photos).toEqual([])

      const rows = await listLedger(db, { channelId: CHANNEL })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ operation: 'image.generate', projectId: null })
      expect(rows[0]!.meta).toMatchObject({ channelId: CHANNEL })
    })

    it('says the budget stopped the drawing, rather than that it failed', async () => {
      const character = await makeCharacter()
      generate.mockRejectedValueOnce(
        new BudgetExceededError({
          provider: 'google',
          operation: 'image.generate',
          budgetUsd: 10,
          monthSpendUsd: 9.99,
          estimateUsd: 0.2,
        }),
      )
      const front = await drawCharacterCandidatesAction(CHANNEL, character.id)
      expect(front).toMatchObject({ ok: false })
      expect(!front.ok && front.error).toContain('The budget stopped the drawing.')
      expect(!front.ok && front.error).not.toContain('could not be drawn')

      generate.mockRejectedValueOnce(
        new BudgetExceededError({
          provider: 'google',
          operation: 'image.generate',
          budgetUsd: 10,
          monthSpendUsd: 9.99,
          estimateUsd: 0.2,
        }),
      )
      const withFront = await makeCharacter()
      await setChannelCharacterPhotos(db, withFront.id, [photo('front', 'a'.repeat(64))])
      const turned = await drawThreeQuarterAction(CHANNEL, withFront.id)
      expect(!turned.ok && turned.error).toContain('The budget stopped the drawing.')
    })

    it('asks the generator for three images from the written description', async () => {
      const character = await makeCharacter()
      await drawCharacterCandidatesAction(CHANNEL, character.id)
      const request = generate.mock.calls[0]![0]
      expect(request.prompt).toContain(INPUT.identityString)
      expect(request.count).toBe(3)
    })

    it('asks for a description before it spends anything', async () => {
      const character = await makeCharacter({ identityString: '' })
      expect(await drawCharacterCandidatesAction(CHANNEL, character.id)).toMatchObject({
        ok: false,
      })
      expect(generate).not.toHaveBeenCalled()
      expect(await listLedger(db, { channelId: CHANNEL })).toHaveLength(0)
    })

    it('says so when R2 is not configured, before spending', async () => {
      storage.configured = false
      const character = await makeCharacter()
      expect(await drawCharacterCandidatesAction(CHANNEL, character.id)).toMatchObject({
        ok: false,
      })
      expect(generate).not.toHaveBeenCalled()
    })
  })

  describe('choosing a candidate', () => {
    const mockBytes = Buffer.from('a-mock-front')
    const mockCandidate = {
      r2Key: null,
      sourceUrl: `data:image/png;base64,${mockBytes.toString('base64')}`,
      width: 1024,
      height: 1024,
    }

    it('keeps a mock candidate as the front photo under the channel character prefix', async () => {
      const character = await makeCharacter()
      const result = await chooseCharacterCandidateAction(CHANNEL, character.id, mockCandidate)
      expect(result.ok).toBe(true)
      const hash = hashOf(mockBytes)
      const key = `boom-busters/channels/${CHANNEL}/characters/${character.id}/${hash}.png`
      expect(storage.puts).toEqual([{ key, contentType: 'image/png' }])
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos).toEqual([
        expect.objectContaining({
          r2Key: key,
          view: 'front',
          origin: 'generated',
          contentHash: hash,
        }),
      ])
      if (result.ok) expect(result.photoUrls[hash]).toBe(`https://r2.example/${key}?get`)
    })

    it('reads back a stored candidate that sits under this character’s candidate prefix', async () => {
      const character = await makeCharacter()
      const key = `boom-busters/channels/${CHANNEL}/characters/${character.id}/candidates/abc.png`
      storage.objects.set(key, new Uint8Array([1, 2, 3]))
      const result = await chooseCharacterCandidateAction(CHANNEL, character.id, {
        r2Key: key,
        sourceUrl: 'generated://google/abc',
        width: 1024,
        height: 1024,
      })
      expect(result.ok).toBe(true)
      expect(storage.reads).toEqual([key])
    })

    it.each([
      ['a project still', 'boom-busters/stills/01J00000000000000000000009/abc.png'],
      ['another channel', 'boom-busters/channels/OTHER/characters/OTHER/candidates/abc.png'],
      ['this character’s saved photo', 'photo'],
      [
        'a character whose id only starts alike',
        'boom-busters/channels/CHANNEL/characters/IDX/candidates/x.png',
      ],
    ])('refuses a candidate key from %s, and never reads it', async (_label, raw) => {
      const character = await makeCharacter()
      const key = raw
        .replace('CHANNEL', CHANNEL)
        .replace('IDX', `${character.id}x`)
        .replace(
          'photo',
          `boom-busters/channels/${CHANNEL}/characters/${character.id}/${'a'.repeat(64)}.png`,
        )
      const result = await chooseCharacterCandidateAction(CHANNEL, character.id, {
        r2Key: key,
        sourceUrl: 'generated://google/abc',
        width: 1024,
        height: 1024,
      })
      expect(result).toMatchObject({ ok: false })
      expect(storage.reads).toEqual([])
      expect(storage.puts).toEqual([])
      expect((await getActiveChannelCharacter(db, CHANNEL))!.photos).toEqual([])
    })

    it('never fetches a client-supplied address', async () => {
      const character = await makeCharacter()
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      const result = await chooseCharacterCandidateAction(CHANNEL, character.id, {
        r2Key: null,
        sourceUrl: 'https://evil.example/x.png',
        width: 1024,
        height: 1024,
      })
      expect(result).toMatchObject({ ok: false })
      expect(fetchSpy).not.toHaveBeenCalled()
      fetchSpy.mockRestore()
    })

    it('replaces an earlier front and drops the old three-quarter view', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [
        photo('front', 'a'.repeat(64)),
        photo('three-quarter', 'b'.repeat(64)),
      ])
      await chooseCharacterCandidateAction(CHANNEL, character.id, mockCandidate)
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos.map((p) => p.view)).toEqual(['front'])
      expect(active!.photos[0]!.contentHash).toBe(hashOf(mockBytes))
    })

    it('stamps the portrait with the style it was drawn under', async () => {
      const channel = await createChannel(db, {
        name: 'Painted',
        handle: null,
        slug: `ch-${Math.random().toString(36).slice(2, 9)}`,
        settings: DEFAULT_SETTINGS,
        bible: {
          ...EMPTY_BIBLE,
          medium: 'painting',
          paintedStyleLine: 'Soft gouache.',
          stylePicture: {
            r2Key: 'boom-busters/style/c1/pic1.png',
            contentHash: 'pic1',
            mimeType: 'image/png',
            width: 800,
            height: 600,
          },
        },
      })
      const character = await createChannelCharacter(db, {
        channelId: channel.id,
        role: 'the viewer',
        ...INPUT,
      })
      try {
        const expected = styleKeyOf(imageLookOf(channel.bible))
        expect(expected).not.toBeNull()
        expect(
          (await chooseCharacterCandidateAction(channel.id, character.id, mockCandidate)).ok,
        ).toBe(true)
        const front = (await getActiveChannelCharacter(db, channel.id))!.photos[0]!
        expect(front.styleKey).toBe(expected)

        expect((await drawThreeQuarterAction(channel.id, character.id)).ok).toBe(true)
        const turned = (await getActiveChannelCharacter(db, channel.id))!.photos.find(
          (p) => p.view === 'three-quarter',
        )
        expect(turned?.styleKey).toBe(expected)
      } finally {
        await db.delete(channelCharacters).where(eq(channelCharacters.channelId, channel.id))
      }
    })

    it('leaves the style key off on a photograph channel', async () => {
      const character = await makeCharacter()
      await chooseCharacterCandidateAction(CHANNEL, character.id, mockCandidate)
      const front = (await getActiveChannelCharacter(db, CHANNEL))!.photos[0]!
      expect('styleKey' in front).toBe(false)
    })

    it('refuses a candidate with no usable size', async () => {
      const character = await makeCharacter()
      expect(
        await chooseCharacterCandidateAction(CHANNEL, character.id, { ...mockCandidate, width: 0 }),
      ).toMatchObject({ ok: false })
    })
  })

  describe('the three-quarter view', () => {
    it('needs a front first, and spends nothing without one', async () => {
      const character = await makeCharacter()
      expect(await drawThreeQuarterAction(CHANNEL, character.id)).toMatchObject({ ok: false })
      expect(generate).not.toHaveBeenCalled()
    })

    it('draws one view conditioned on the front and appends it', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [photo('front', 'a'.repeat(64))])
      const result = await drawThreeQuarterAction(CHANNEL, character.id)
      expect(result.ok).toBe(true)
      const request = generate.mock.calls[0]![0]
      expect(request.count).toBe(1)
      // A character sheet is square, never the stills' 16:9.
      expect(request.aspect).toBe('1:1')
      // The front rides along as the character reference.
      expect(request.references).toHaveLength(1)
      expect(request.references![0]).toMatchObject({ name: 'Alex', kind: 'character' })

      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos.map((p) => p.view)).toEqual(['front', 'three-quarter'])
      const rows = await listLedger(db, { channelId: CHANNEL })
      expect(rows[0]).toMatchObject({ projectId: null })
    })

    it('redraws: replaces the earlier three-quarter view, carrying only the front', async () => {
      const character = await makeCharacter()
      const old = photo('three-quarter', 'b'.repeat(64))
      await setChannelCharacterPhotos(db, character.id, [photo('front', 'a'.repeat(64)), old])
      const result = await drawThreeQuarterAction(CHANNEL, character.id)
      expect(result.ok).toBe(true)
      // The view it replaces never conditions the new one.
      expect(generate.mock.calls[0]![0].references).toHaveLength(1)
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos.map((p) => p.view)).toEqual(['front', 'three-quarter'])
      expect(active!.photos[1]!.contentHash).not.toBe(old.contentHash)
    })

    it('removes the three-quarter view and keeps the front', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [
        photo('front', 'a'.repeat(64)),
        photo('three-quarter', 'b'.repeat(64)),
      ])
      const result = await removeThreeQuarterAction(CHANNEL, character.id)
      expect(result.ok).toBe(true)
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos.map((p) => p.view)).toEqual(['front'])
      expect(generate).not.toHaveBeenCalled()
    })
  })

  describe('the reference picture (decision 533)', () => {
    const HASH = 'e'.repeat(64)
    const refKey = (characterId: string, hash = HASH, ext = 'jpg') =>
      `boom-busters/channels/${CHANNEL}/characters/${characterId}/reference/${hash}.${ext}`
    const upload = { mimeType: 'image/jpeg', fileSize: 2048, contentHash: HASH }
    const landed = { mimeType: 'image/jpeg', contentHash: HASH, width: 800, height: 1000 }

    it('issues an upload address under the character reference folder', async () => {
      const character = await makeCharacter()
      expect(await createCharacterReferenceUploadAction(CHANNEL, character.id, upload)).toEqual({
        ok: true,
        url: `https://r2.example/${refKey(character.id)}?put`,
      })
    })

    it.each([
      ['a type that is not a picture', { mimeType: 'image/gif' }],
      ['an empty file', { fileSize: 0 }],
      ['a file over 15 MB', { fileSize: 15 * 1024 * 1024 + 1 }],
      ['a bad fingerprint', { contentHash: 'abc' }],
    ])('refuses an upload of %s', async (_label, over) => {
      const character = await makeCharacter()
      expect(
        await createCharacterReferenceUploadAction(CHANNEL, character.id, { ...upload, ...over }),
      ).toMatchObject({ ok: false })
    })

    it('refuses to finalise a picture that never arrived', async () => {
      const character = await makeCharacter()
      expect(await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)).toEqual({
        ok: false,
        error: 'The upload never arrived in storage. Try again.',
      })
      expect((await getActiveChannelCharacter(db, CHANNEL))!.reference).toBeNull()
    })

    it('records the picture and writes the look from it over the old look', async () => {
      const character = await makeCharacter()
      storage.heads.set(refKey(character.id), 2048)
      const result = await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      expect(result.ok).toBe(true)
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.reference).toMatchObject({
        r2Key: refKey(character.id),
        contentHash: HASH,
        mimeType: 'image/jpeg',
        width: 800,
        height: 1000,
        origin: 'uploaded',
      })
      expect(active!.identityString.startsWith('[mock]')).toBe(true)
      expect(active!.photos).toEqual([])
      if (result.ok) {
        expect(result.warning).toBeUndefined()
        expect(result.photoUrls[HASH]).toBe(`https://r2.example/${refKey(character.id)}?get`)
      }
    })

    it('replaces an earlier picture and deletes its object', async () => {
      const character = await makeCharacter()
      const first = 'f'.repeat(64)
      storage.heads.set(refKey(character.id, first), 10)
      await finaliseCharacterReferenceAction(CHANNEL, character.id, {
        ...landed,
        contentHash: first,
      })
      storage.heads.set(refKey(character.id), 10)
      await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      expect((await getActiveChannelCharacter(db, CHANNEL))!.reference!.contentHash).toBe(HASH)
      expect(storage.deletes).toEqual([refKey(character.id, first)])
    })

    it('keeps the picture and says so when the look cannot be written', async () => {
      const character = await makeCharacter()
      storage.heads.set(refKey(character.id), 10)
      vi.mocked(describeCharacterLook).mockRejectedValueOnce(
        new ValidationError('the model refused', { field: 'identityString' }),
      )
      const result = await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      expect(result).toMatchObject({
        ok: true,
        warning: 'The look could not be written from the picture: the model refused',
      })
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.reference).not.toBeNull()
      expect(active!.identityString).toBe(INPUT.identityString)
    })

    it('describes again on request, and refuses without a picture', async () => {
      const character = await makeCharacter()
      expect(await describeCharacterAction(CHANNEL, character.id)).toEqual({
        ok: false,
        error: 'Upload a picture of the character first.',
      })
      storage.heads.set(refKey(character.id), 10)
      await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      await saveChannelCharacterAction(CHANNEL, { ...INPUT, identityString: 'my own edit' })
      const again = await describeCharacterAction(CHANNEL, character.id)
      expect(again).toMatchObject({ ok: true })
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.identityString.startsWith('[mock]')).toBe(true)
    })

    it('draws the front candidates from the picture, even before any look is written', async () => {
      const character = await makeCharacter({ identityString: '' })
      storage.heads.set(refKey(character.id), 10)
      await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      await saveChannelCharacterAction(CHANNEL, { ...INPUT, identityString: '' })
      const result = await drawCharacterCandidatesAction(CHANNEL, character.id)
      expect(result.ok).toBe(true)
      const request = generate.mock.calls[0]![0]
      expect(request.count).toBe(3)
      expect(request.references).toHaveLength(1)
      expect(request.references![0]).toMatchObject({ name: 'Alex', kind: 'character' })
      expect(request.prompt).toContain('the same character as the reference image')
    })

    it('uses the picture as is: one uploaded front under the photo keys, replacing the photos', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [
        photo('front', 'a'.repeat(64)),
        photo('three-quarter', 'b'.repeat(64)),
      ])
      expect(await useReferenceAsFrontAction(CHANNEL, character.id)).toMatchObject({ ok: false })
      storage.heads.set(refKey(character.id), 10)
      await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      const result = await useReferenceAsFrontAction(CHANNEL, character.id)
      expect(result.ok).toBe(true)
      const key = `boom-busters/channels/${CHANNEL}/characters/${character.id}/${HASH}.jpg`
      expect(storage.puts).toEqual([{ key, contentType: 'image/jpeg' }])
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos).toEqual([
        expect.objectContaining({
          r2Key: key,
          view: 'front',
          origin: 'uploaded',
          contentHash: HASH,
        }),
      ])
      expect(active!.reference!.r2Key).toBe(refKey(character.id))
    })

    it('removes the picture only, leaving the photos and the look', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [photo('front', 'a'.repeat(64))])
      storage.heads.set(refKey(character.id), 10)
      await finaliseCharacterReferenceAction(CHANNEL, character.id, landed)
      const look = (await getActiveChannelCharacter(db, CHANNEL))!.identityString
      const result = await removeCharacterReferenceAction(CHANNEL, character.id)
      expect(result).toMatchObject({ ok: true, character: { reference: null } })
      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos).toHaveLength(1)
      expect(active!.identityString).toBe(look)
      expect(storage.deletes).toEqual([refKey(character.id)])
    })

    it('refuses every picture action for a character the channel does not hold', async () => {
      await makeCharacter()
      const stranger = newId<string>()
      expect(await createCharacterReferenceUploadAction(CHANNEL, stranger, upload)).toMatchObject({
        ok: false,
      })
      expect(await finaliseCharacterReferenceAction(CHANNEL, stranger, landed)).toMatchObject({
        ok: false,
      })
      expect(await describeCharacterAction(CHANNEL, stranger)).toMatchObject({ ok: false })
      expect(await useReferenceAsFrontAction(CHANNEL, stranger)).toMatchObject({ ok: false })
      expect(await removeCharacterReferenceAction(CHANNEL, stranger)).toMatchObject({ ok: false })
    })
  })

  describe('removing', () => {
    it('dismisses the character, leaves its photos in storage, and lets a new one start', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [photo('front', 'a'.repeat(64))])
      expect(await removeChannelCharacterAction(CHANNEL, character.id)).toEqual({ ok: true })
      expect(await getActiveChannelCharacter(db, CHANNEL)).toBeNull()
      expect(storage.puts).toEqual([])
      expect(await removeChannelCharacterAction(CHANNEL, character.id)).toMatchObject({ ok: false })

      const fresh = await saveChannelCharacterAction(CHANNEL, INPUT)
      expect(fresh.ok && fresh.character.id !== character.id).toBe(true)
    })
  })

  describe("the painted style from the character's picture", () => {
    it('refuses with words when the channel has no character', async () => {
      expect(await styleFromCharacterAction(CHANNEL)).toEqual({
        ok: false,
        error: 'Upload a picture of the recurring character first.',
      })
    })

    it('refuses when the character has neither a picture nor a front', async () => {
      await makeCharacter()
      expect(await styleFromCharacterAction(CHANNEL)).toMatchObject({ ok: false })
    })

    it("writes the line from the owner's picture, saving nothing", async () => {
      const character = await makeCharacter()
      const hash = 'e'.repeat(64)
      await setChannelCharacterReference(db, character.id, {
        r2Key: `boom-busters/channels/${CHANNEL}/characters/${character.id}/reference/${hash}.jpg`,
        contentHash: hash,
        mimeType: 'image/jpeg',
        width: 800,
        height: 800,
        view: 'front',
        origin: 'uploaded',
      })
      expect(await styleFromCharacterAction(CHANNEL)).toEqual({
        ok: true,
        styleLine: MOCK_CHARACTER_STYLE,
      })
      expect(generate).not.toHaveBeenCalled()
    })

    it('reads the kept front when there is no picture of its own', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [photo('front', 'a'.repeat(64))])
      expect(await styleFromCharacterAction(CHANNEL)).toMatchObject({ ok: true })
    })

    it('refuses an unknown channel', async () => {
      expect(await styleFromCharacterAction('nope')).toMatchObject({ ok: false })
    })
  })
})
