// @vitest-environment node

import { createHash } from 'node:crypto'
import { truncateLedger } from '@boom-busters/cost'
import {
  createChannel,
  createChannelCharacter,
  getBibleDraft,
  openBibleDraft,
  requireTestDatabase,
  seed,
  setChannelCharacterReference,
  updateWorkspace,
  writeBibleDraft,
} from '@boom-busters/db'
import { mockImageGen } from '@boom-busters/providers'
import { ChannelBibleSchema, DEFAULT_SETTINGS } from '@boom-busters/schemas'
import type { ChannelBible, StylePicture } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import type * as StorageModule from '@/lib/storage'
import type * as VisualAssetsModule from '@/lib/visual-assets'
import { generateStillsInScope } from '@/lib/visual-assets'
import {
  chooseStyleSceneAction,
  createStylePictureUploadAction,
  drawStyleScenesAction,
  finaliseStylePictureAction,
  removeStylePictureAction,
} from './style-picture-actions'

/**
 * The style picture actions against the test database, with the session, the
 * cache and R2 replaced. Each test makes its own channel, so the shared
 * fixture channel is never written to.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const storage = vi.hoisted(() => ({
  configured: true,
  heads: new Map<string, number>(),
  objects: new Map<string, Uint8Array>(),
  copies: [] as { from: string; to: string }[],
  puts: [] as { key: string; contentType: string }[],
  deletes: [] as string[],
}))
vi.mock('@/lib/storage', async (original) => {
  const actual = await original<typeof StorageModule>()
  return {
    ...actual,
    storageConfigured: () => storage.configured,
    presignPut: async (key: string) => `https://r2.example/${key}?put`,
    presignGet: async (key: string) => `https://r2.example/${key}?get`,
    headObject: async (key: string) => {
      const size = storage.heads.get(key)
      return size === undefined ? undefined : { size, contentType: undefined }
    },
    putObject: async (key: string, bytes: Buffer, contentType: string) => {
      storage.puts.push({ key, contentType })
      storage.objects.set(key, new Uint8Array(bytes))
      return { key }
    },
    getObjectBytes: async (key: string) => {
      const bytes = storage.objects.get(key)
      if (!bytes) throw new Error('missing')
      return { bytes, contentType: 'image/png' }
    },
    copyObject: async (from: string, to: string) => {
      storage.copies.push({ from, to })
    },
    deleteObject: async (key: string) => {
      storage.deletes.push(key)
    },
  }
})

// The real generator, wrapped so a test can read the scope and route it was given.
vi.mock('@/lib/visual-assets', async (original) => {
  const actual = await original<typeof VisualAssetsModule>()
  return { ...actual, generateStillsInScope: vi.fn(actual.generateStillsInScope) }
})

const describeDb = requireTestDatabase() ? describe : describe.skip
const generate = vi.spyOn(mockImageGen, 'generate')
const made: string[] = []

const HASH = 'a'.repeat(64)
const PNG = { mimeType: 'image/png', contentHash: HASH, width: 800, height: 600 }
const picture = (channelId: string): StylePicture => ({
  r2Key: `boom-busters/channels/${channelId}/style/${'c'.repeat(64)}.png`,
  contentHash: 'c'.repeat(64),
  mimeType: 'image/png',
  width: 640,
  height: 480,
})

async function makeChannel(over: Partial<ChannelBible> = {}) {
  const channel = await createChannel(db, {
    name: 'Style test',
    handle: null,
    slug: `style-${Date.now()}-${made.length}`,
    settings: DEFAULT_SETTINGS,
    bible: ChannelBibleSchema.parse({ medium: 'painting', ...over }),
  })
  made.push(channel.id)
  return channel
}

describeDb('the style picture actions (mock mode)', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    storage.configured = true
    storage.heads = new Map()
    storage.objects = new Map()
    storage.copies = []
    storage.puts = []
    storage.deletes = []
    generate.mockClear()
    vi.mocked(generateStillsInScope).mockClear()
    await seed(db)
    await truncateLedger(db)
    await updateWorkspace(db, { budgets: { monthlyCeilingUsd: 100, approvedOverage: null } })
  })

  describe('uploading', () => {
    it('issues a presigned PUT at the key finalise will recompute, within the limits', async () => {
      const channel = await makeChannel()
      const result = await createStylePictureUploadAction(channel.id, {
        mimeType: 'image/png',
        fileSize: 1000,
        contentHash: HASH,
      })
      expect(result).toEqual({
        ok: true,
        url: `https://r2.example/boom-busters/channels/${channel.id}/style/${HASH}.png?put`,
      })
      const base = { mimeType: 'image/png', fileSize: 1000, contentHash: HASH }
      expect(
        await createStylePictureUploadAction(channel.id, { ...base, mimeType: 'image/gif' }),
      ).toMatchObject({ ok: false })
      expect(await createStylePictureUploadAction(channel.id, { ...base, fileSize: 0 })).toEqual({
        ok: false,
        error: 'That file looks empty.',
      })
      expect(
        await createStylePictureUploadAction(channel.id, { ...base, fileSize: 16 * 1024 * 1024 }),
      ).toEqual({ ok: false, error: 'That picture is over the 15 MB limit.' })
      expect(
        await createStylePictureUploadAction(channel.id, { ...base, contentHash: 'nope' }),
      ).toMatchObject({ ok: false })
    })

    it('refuses to finalise an upload that never arrived, and opens no draft', async () => {
      const channel = await makeChannel()
      expect(await finaliseStylePictureAction(channel.id, PNG)).toEqual({
        ok: false,
        error: 'The upload never arrived in storage. Try again.',
      })
      expect(await getBibleDraft(db, channel.id)).toBeNull()
    })

    it('writes the picture into the draft at the recomputed key and approves the look', async () => {
      const channel = await makeChannel()
      const key = `boom-busters/channels/${channel.id}/style/${HASH}.png`
      storage.heads.set(key, 1234)
      const result = await finaliseStylePictureAction(channel.id, PNG)
      expect(result.ok).toBe(true)
      const draft = await getBibleDraft(db, channel.id)
      expect(draft!.bible.stylePicture).toEqual({
        r2Key: key,
        contentHash: HASH,
        mimeType: 'image/png',
        width: 800,
        height: 600,
      })
      expect(draft!.statuses.look).toBe('approved')
    })

    it('refuses an upload over the size limit and deletes it', async () => {
      const channel = await makeChannel()
      const key = `boom-busters/channels/${channel.id}/style/${HASH}.png`
      storage.heads.set(key, 16 * 1024 * 1024)
      expect(await finaliseStylePictureAction(channel.id, PNG)).toEqual({
        ok: false,
        error: 'That picture is over the 15 MB limit.',
      })
      expect(storage.deletes).toEqual([key])
    })
  })

  describe('drawing style scenes', () => {
    async function withReference(channelId: string) {
      const character = await createChannelCharacter(db, {
        channelId,
        name: 'Alex',
        role: 'the viewer',
        identityString: 'tired eyes',
        guardrail: '',
      })
      const reference = {
        r2Key: `boom-busters/channels/${channelId}/characters/${character.id}/reference/${HASH}.png`,
        contentHash: HASH,
        mimeType: 'image/png' as const,
        width: 512,
        height: 512,
        view: 'front' as const,
        origin: 'uploaded' as const,
      }
      await setChannelCharacterReference(db, character.id, reference)
      return reference
    }

    it("draws three candidates from the character's picture, as the style picture, on Gemini 3 Pro", async () => {
      const channel = await makeChannel()
      const reference = await withReference(channel.id)
      storage.objects.set(reference.r2Key, new Uint8Array([1, 2, 3]))
      const result = await drawStyleScenesAction(channel.id)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.candidates).toHaveLength(3)
      const [brief, scope, options] = vi.mocked(generateStillsInScope).mock.calls[0]!
      expect(options).toMatchObject({
        stored: { provider: 'google', model: 'gemini-3-pro-image' },
        count: 3,
        kind: 'still',
      })
      expect(scope.projectId).toBeNull()
      expect(scope.channelId).toBe(channel.id)
      expect(scope.imageLook).toMatchObject({
        medium: 'painting',
        stylePicture: {
          r2Key: reference.r2Key,
          contentHash: HASH,
          mimeType: 'image/png',
          width: 512,
          height: 512,
        },
      })
      expect(scope.storeKey('f'.repeat(64))).toBe(
        `boom-busters/channels/${channel.id}/style-candidates/${'f'.repeat(64)}.png`,
      )
      const kinds = generate.mock.calls[0]![0].references?.map((entry) => entry.kind)
      expect(kinds?.[kinds.length - 1]).toBe('style')
      expect(brief.prompt).toContain('No people anywhere in the picture.')
      expect(await getBibleDraft(db, channel.id)).toBeNull()
    })

    it("prefers the draft's own style picture over the character's", async () => {
      const channel = await makeChannel()
      await withReference(channel.id)
      const own = picture(channel.id)
      storage.objects.set(own.r2Key, new Uint8Array([4, 5, 6]))
      await openBibleDraft(db, channel.id)
      await writeBibleDraft(db, channel.id, (draft) => ({
        ...draft,
        bible: { ...draft.bible, stylePicture: own },
      }))
      const result = await drawStyleScenesAction(channel.id)
      expect(result.ok).toBe(true)
      const refs = generate.mock.calls[0]![0].references!
      expect(refs[refs.length - 1]).toMatchObject({ kind: 'style' })
      expect(storage.objects.has(own.r2Key)).toBe(true)
    })

    it('refuses a photograph channel with the exact words', async () => {
      const channel = await makeChannel({ medium: 'photograph' })
      await withReference(channel.id)
      expect(await drawStyleScenesAction(channel.id)).toEqual({
        ok: false,
        error: 'Style scenes are for a painted channel.',
      })
      expect(generate).not.toHaveBeenCalled()
    })

    it('refuses without any picture, and without a character', async () => {
      const channel = await makeChannel()
      expect(await drawStyleScenesAction(channel.id)).toEqual({
        ok: false,
        error: 'Upload a style picture or a picture of the recurring character first.',
      })
      expect(generate).not.toHaveBeenCalled()
    })
  })

  describe('choosing a scene', () => {
    function candidateKey(channelId: string, hash = 'd'.repeat(64)) {
      return `boom-busters/channels/${channelId}/style-candidates/${hash}.png`
    }

    it('copies a candidate to the style key by content hash and writes it into the draft', async () => {
      const channel = await makeChannel()
      const key = candidateKey(channel.id)
      const bytes = new Uint8Array([7, 7, 7, 1])
      storage.objects.set(key, bytes)
      const result = await chooseStyleSceneAction(channel.id, {
        r2Key: key,
        width: 1024,
        height: 768,
      })
      expect(result.ok).toBe(true)
      const hash = createHash('sha256').update(bytes).digest('hex')
      const target = `boom-busters/channels/${channel.id}/style/${hash}.png`
      expect(storage.copies).toEqual([{ from: key, to: target }])
      const draft = await getBibleDraft(db, channel.id)
      expect(draft!.bible.stylePicture).toEqual({
        r2Key: target,
        contentHash: hash,
        mimeType: 'image/png',
        width: 1024,
        height: 768,
      })
      expect(draft!.statuses.look).toBe('approved')
    })

    it("refuses another channel's candidate key and a traversal, leaving the draft alone", async () => {
      const mine = await makeChannel()
      const other = await makeChannel()
      await openBibleDraft(db, mine.id)
      const before = await getBibleDraft(db, mine.id)
      const foreign = candidateKey(other.id)
      storage.objects.set(foreign, new Uint8Array([1]))
      const sneaky = `boom-busters/channels/${mine.id}/style-candidates/../../${other.id}/style-candidates/${'d'.repeat(64)}.png`
      const anywhere = `boom-busters/channels/${mine.id}/style/${HASH}.png`
      for (const r2Key of [foreign, sneaky, anywhere, '']) {
        const result = await chooseStyleSceneAction(mine.id, { r2Key, width: 10, height: 10 })
        expect(result).toMatchObject({ ok: false })
      }
      expect(storage.copies).toEqual([])
      expect((await getBibleDraft(db, mine.id))!.bible.stylePicture).toEqual(
        before!.bible.stylePicture,
      )
    })

    describe('a mock candidate, kept from its data URL', () => {
      const BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
      const dataUrl = `data:image/svg+xml;base64,${BYTES.toString('base64')}`

      it('stores the decoded bytes at the style key and writes the draft', async () => {
        const channel = await makeChannel()
        const result = await chooseStyleSceneAction(channel.id, {
          r2Key: undefined,
          sourceUrl: dataUrl,
          width: 400,
          height: 300,
        })
        expect(result.ok).toBe(true)
        const hash = createHash('sha256').update(BYTES).digest('hex')
        const target = `boom-busters/channels/${channel.id}/style/${hash}.png`
        expect(storage.puts.map((put) => put.key)).toEqual([target])
        expect(Buffer.from(storage.objects.get(target)!).equals(BYTES)).toBe(true)
        expect(storage.copies).toEqual([])
        expect((await getBibleDraft(db, channel.id))!.bible.stylePicture).toMatchObject({
          r2Key: target,
          contentHash: hash,
          width: 400,
          height: 300,
        })
      })

      it('is refused when mock mode is off', async () => {
        vi.stubEnv('MOCK_PROVIDERS', '')
        const channel = await makeChannel()
        await openBibleDraft(db, channel.id)
        const result = await chooseStyleSceneAction(channel.id, {
          sourceUrl: dataUrl,
          width: 400,
          height: 300,
        })
        expect(result).toMatchObject({ ok: false })
        expect(storage.puts).toEqual([])
        expect((await getBibleDraft(db, channel.id))!.bible.stylePicture).toBeNull()
      })

      it('is refused when an r2Key outside this channel sits beside it', async () => {
        const mine = await makeChannel()
        const other = await makeChannel()
        await openBibleDraft(db, mine.id)
        const result = await chooseStyleSceneAction(mine.id, {
          r2Key: `boom-busters/channels/${other.id}/style-candidates/${'d'.repeat(64)}.png`,
          sourceUrl: dataUrl,
          width: 400,
          height: 300,
        })
        expect(result).toMatchObject({ ok: false })
        expect(storage.puts).toEqual([])
        expect((await getBibleDraft(db, mine.id))!.bible.stylePicture).toBeNull()
      })
    })

    it('says when the candidate is gone', async () => {
      const channel = await makeChannel()
      expect(
        await chooseStyleSceneAction(channel.id, {
          r2Key: candidateKey(channel.id),
          width: 10,
          height: 10,
        }),
      ).toEqual({
        ok: false,
        error: 'That style scene is no longer available; draw them again.',
      })
    })
  })

  describe('removing', () => {
    it('writes null and never deletes the object', async () => {
      const channel = await makeChannel()
      const own = picture(channel.id)
      await openBibleDraft(db, channel.id)
      await writeBibleDraft(db, channel.id, (draft) => ({
        ...draft,
        bible: { ...draft.bible, stylePicture: own },
      }))
      const result = await removeStylePictureAction(channel.id)
      expect(result.ok).toBe(true)
      expect((await getBibleDraft(db, channel.id))!.bible.stylePicture).toBeNull()
      expect(storage.deletes).toEqual([])
    })

    it('refuses an unknown channel', async () => {
      expect(await removeStylePictureAction('nope')).toEqual({
        ok: false,
        error: 'Unknown channel',
      })
    })
  })
})
