// @vitest-environment node

import { createHash } from 'node:crypto'
import { listLedger, truncateLedger } from '@boom-busters/cost'
import {
  channelCharacters,
  createChannelCharacter,
  getActiveChannelCharacter,
  requireTestDatabase,
  seed,
  setChannelCharacterPhotos,
  updateWorkspace,
} from '@boom-busters/db'
import { mockImageGen } from '@boom-busters/providers'
import { BudgetExceededError, FIRST_CHANNEL_ID, newId } from '@boom-busters/schemas'
import type { CastPhoto } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import {
  chooseCharacterCandidateAction,
  drawCharacterCandidatesAction,
  drawThreeQuarterAction,
  removeChannelCharacterAction,
  saveChannelCharacterAction,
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
  role: 'You, the viewer',
  identityString: 'late twenties, soft grey jumper, tired eyes',
  guardrail: '',
}

async function makeCharacter(over: Partial<typeof INPUT> = {}) {
  return createChannelCharacter(db, { channelId: CHANNEL, ...INPUT, ...over })
}

describeDb('channel character actions (mock mode)', () => {
  const generate = vi.spyOn(mockImageGen, 'generate')

  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    storage.configured = true
    storage.puts = []
    storage.reads = []
    storage.objects = new Map()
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
      expect(active).toMatchObject({ name: 'Sam', role: 'You, the viewer' })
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

    it('says in plain words when a field is too long or the role is empty', async () => {
      expect(
        await saveChannelCharacterAction(CHANNEL, { ...INPUT, role: 'r'.repeat(201) }),
      ).toEqual({ ok: false, error: "A character's role can be at most 200 characters." })
      expect(await saveChannelCharacterAction(CHANNEL, { ...INPUT, role: '  ' })).toEqual({
        ok: false,
        error: 'A character needs a role.',
      })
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
      const withFront = await createChannelCharacter(db, { channelId: CHANNEL, ...INPUT })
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
      // The front rides along as the character reference.
      expect(request.references).toHaveLength(1)
      expect(request.references![0]).toMatchObject({ name: 'Alex', kind: 'character' })

      const active = await getActiveChannelCharacter(db, CHANNEL)
      expect(active!.photos.map((p) => p.view)).toEqual(['front', 'three-quarter'])
      const rows = await listLedger(db, { channelId: CHANNEL })
      expect(rows[0]).toMatchObject({ projectId: null })
    })

    it('stops at four photos before spending', async () => {
      const character = await makeCharacter()
      await setChannelCharacterPhotos(db, character.id, [
        photo('front', 'a'.repeat(64)),
        photo('three-quarter', 'b'.repeat(64)),
        photo('profile', 'c'.repeat(64)),
        photo('full', 'd'.repeat(64)),
      ])
      expect(await drawThreeQuarterAction(CHANNEL, character.id)).toMatchObject({ ok: false })
      expect(generate).not.toHaveBeenCalled()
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
})
