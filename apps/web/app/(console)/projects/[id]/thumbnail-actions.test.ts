// @vitest-environment node

import {
  deleteCastMember,
  dismissCastMember,
  ensurePublishRecord,
  FIXTURE_PROJECT_ID,
  getPublishRecord,
  getThumbnail,
  insertCastMember,
  listThumbnails,
  mergePublishMetadata,
  publishRecords,
  publishVariants,
  requireTestDatabase,
  seed,
  setCastPhotos,
  thumbnails,
  titleCandidates,
  resyncOnVideo,
  updatePublishRecord,
} from '@boom-busters/db'
import { thumbnailInFlight } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import type * as StorageLib from '@/lib/storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/db'
import { publishNow, schedulePublish } from './publish-actions'
import {
  changeThumbnailPicture,
  generateThumbnailSet,
  recomposeThumbnail,
  regenerateThumbnailPicture,
  removeThumbnailAction,
  saveThumbnail,
  switchThumbnailPicture,
  uploadThumbnailPicture,
} from './thumbnail-actions'

/**
 * The Publish card's thumbnail actions against the test database, on the
 * seeded fixture project. The Inngest client's `send` is a mock: the actions
 * only validate, write rows and send an event, and the event is what is
 * asserted. Every test starts and ends with no publish record (and so no
 * package) on the fixture, as the other Publish suites do.
 */

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { email: 'owner@example.com' } })),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const inngestSeam = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({ inngest: { send: inngestSeam.send } }))
const storageSeam = vi.hoisted(() => ({
  putObject: vi.fn(),
  deleteObject: vi.fn(),
}))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof StorageLib>()),
  putObject: storageSeam.putObject,
  deleteObject: storageSeam.deleteObject,
  storageConfigured: () => true,
}))

const describeDb = requireTestDatabase() ? describe : describe.skip

const MISSING_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
const IN_FLIGHT = 'A set is being made. Wait for it to finish.'

async function recordId(): Promise<string> {
  return (await ensurePublishRecord(db, 'master', FIXTURE_PROJECT_ID)).id
}

/** One package row on the fixture's record; ready, generated and composed unless said otherwise. */
async function addPackage(
  publishRecordId: string,
  position: number,
  values: Partial<typeof thumbnails.$inferInsert> = {},
) {
  const [row] = await db
    .insert(thumbnails)
    .values({
      publishRecordId,
      position,
      source: 'generated',
      state: 'ready',
      pictureKey: `picture-${position}.png`,
      composedKey: `composed-${position}.jpg`,
      ...values,
    })
    .returning()
  return row!
}

/** Lines a ready thumbnail up as the next variant, with a title of its own. */
async function lineUp(publishRecordId: string, thumbnailId: string, text: string): Promise<void> {
  const [title] = await db
    .insert(titleCandidates)
    .values({ publishRecordId, text, origin: 'owner' })
    .returning()
  const existing = await db
    .select()
    .from(publishVariants)
    .where(eq(publishVariants.publishRecordId, publishRecordId))
  await db.insert(publishVariants).values({
    publishRecordId,
    position: existing.length,
    thumbnailId,
    titleId: title!.id,
  })
  await resyncOnVideo(db, publishRecordId)
}

const BENCH_LOCKED = 'The video is uploading. Wait for it to finish.'
const THUMBNAIL_LOCKED = 'This is on YouTube or in a test. It can no longer change here.'
const ALL_HELD =
  'All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.'

/** A JPEG start, one APP0 segment, then the frame header with the given size. */
function jpegBytes(width: number, height: number, fill = 0): Buffer {
  const bytes = Buffer.alloc(48, 0)
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(bytes, 0)
  bytes.writeUInt16BE(16, 4)
  bytes.write('JFIF', 6, 'ascii')
  Buffer.from([0xff, 0xc0]).copy(bytes, 20)
  bytes.writeUInt16BE(17, 22)
  bytes[24] = 8
  bytes.writeUInt16BE(height, 25)
  bytes.writeUInt16BE(width, 27)
  // Bytes after the frame header, so two pictures can differ.
  bytes[40] = fill
  return bytes
}

function pictureForm(thumbnailId: string, bytes: Buffer = jpegBytes(1920, 1080)): FormData {
  const form = new FormData()
  form.set('thumbnailId', thumbnailId)
  form.set('file', new File([new Uint8Array(bytes)], 'mine.jpg'))
  return form
}

async function storedRecord() {
  const record = await getPublishRecord(db, 'master', FIXTURE_PROJECT_ID)
  return record!
}

describeDb('the thumbnail actions', () => {
  beforeEach(async () => {
    vi.stubEnv('MOCK_PROVIDERS', '1')
    inngestSeam.send.mockReset()
    inngestSeam.send.mockResolvedValue({ ids: ['evt'] })
    storageSeam.putObject.mockReset()
    storageSeam.deleteObject.mockReset()
    await seed(db)
    await db.delete(publishRecords)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await db.delete(publishRecords)
  })

  describe('generateThumbnailSet', () => {
    it('refuses a Short', async () => {
      expect(await generateThumbnailSet('short', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: "Generated sets are for the full film. A Short's thumbnail is an upload.",
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('generates for a live video', async () => {
      const id = await recordId()
      await updatePublishRecord(db, id, { status: 'live' })
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
    })

    it('refuses to generate while uploading', async () => {
      const id = await recordId()
      await updatePublishRecord(db, id, { status: 'uploading' })
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: BENCH_LOCKED,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('refuses a second set while one is being made', async () => {
      const id = await recordId()
      await addPackage(id, 0, { state: 'painting' })
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('a second Generate before the plan lands is refused', async () => {
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
      // The plan has not landed: there is no package row yet.
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect((await storedRecord()).metadata['thumbnailSetRequestedAt']).toEqual(expect.any(String))
    })

    it('sends the stamp of its own claim with the request', async () => {
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

      const stamp = (await storedRecord()).metadata['thumbnailSetRequestedAt']
      expect(stamp).toEqual(expect.any(String))
      expect(inngestSeam.send.mock.calls[0]![0].data.requestedAt).toBe(stamp)
    })

    it('a failed send releases the claim', async () => {
      inngestSeam.send.mockRejectedValueOnce(new Error('unreachable'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({
          ok: false,
          error: 'Could not reach Inngest to start the set.',
        })
      } finally {
        logged.mockRestore()
      }
      expect((await storedRecord()).metadata['thumbnailSetRequestedAt']).toBeUndefined()

      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
    })

    it('a set stuck for sixteen minutes no longer blocks a new one', async () => {
      const id = await recordId()
      await addPackage(id, 0, { state: 'planned', updatedAt: new Date(Date.now() - 16 * 60_000) })
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
    })

    it('refuses when three thumbnails are held', async () => {
      const id = await recordId()
      for (const position of [0, 1]) {
        await addPackage(id, position, { source: 'uploaded', pictureKey: null })
      }
      const lined = await addPackage(id, 2)
      await lineUp(id, lined.id, 'Held by a variant')
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: ALL_HELD,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('says so when the routed provider has no stored key, outside mock mode', async () => {
      vi.stubEnv('MOCK_PROVIDERS', '')
      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: 'Thumbnails run on Gemini, but no Gemini key is stored in Settings, Connections.',
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('sends one set request', async () => {
      const id = await recordId()

      expect(await generateThumbnailSet('master', FIXTURE_PROJECT_ID)).toEqual({ ok: true })

      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'thumbnails/set.requested',
          data: {
            projectId: FIXTURE_PROJECT_ID,
            targetId: FIXTURE_PROJECT_ID,
            mode: 'set',
            requestedAt: expect.any(String),
          },
        }),
      )
      // Nothing is written until the plan lands.
      expect(await listThumbnails(db, id)).toEqual([])
    })
  })

  describe('a package id', () => {
    it('refuses a package id that does not exist', async () => {
      for (const bad of [MISSING_ID, 'not-an-id']) {
        expect(await regenerateThumbnailPicture(bad)).toEqual({
          ok: false,
          error: 'Unknown thumbnail',
        })
        expect(await saveThumbnail(bad, { headline: 'x' })).toEqual({
          ok: false,
          error: 'Unknown thumbnail',
        })
        expect(await removeThumbnailAction(bad)).toEqual({
          ok: false,
          error: 'Unknown thumbnail',
        })
      }
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('refuses a thumbnail while the video is uploading', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await updatePublishRecord(db, id, { status: 'uploading' })
      expect(await regenerateThumbnailPicture(row.id)).toEqual({
        ok: false,
        error: BENCH_LOCKED,
      })
    })

    it('refuses to retype the thumbnail a published video is on', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await lineUp(id, row.id, 'On the video')
      await updatePublishRecord(db, id, { status: 'live' })
      expect(await saveThumbnail(row.id, { headline: 'NEW' })).toEqual({
        ok: false,
        error: THUMBNAIL_LOCKED,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect((await getThumbnail(db, row.id))!.headline).toBe(row.headline)
    })

    it('retypes a thumbnail used only by variant 2 on a live video', async () => {
      const id = await recordId()
      const first = await addPackage(id, 0)
      const second = await addPackage(id, 1)
      await lineUp(id, first.id, 'On the video')
      await lineUp(id, second.id, 'Waiting in the kit')
      await updatePublishRecord(db, id, { status: 'live' })
      expect(await saveThumbnail(second.id, { headline: 'NEW' })).toEqual({ ok: true })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect((await getThumbnail(db, second.id))!.headline).toBe('NEW')
    })
  })

  describe('regenerateThumbnailPicture', () => {
    it('sends one paint event for that package and marks it painting', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)

      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: true })

      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'thumbnails/set.requested',
          data: {
            projectId: FIXTURE_PROJECT_ID,
            targetId: FIXTURE_PROJECT_ID,
            mode: 'paint',
            thumbnailId: row.id,
            baseKey: row.pictureKey,
          },
        }),
      )
      expect((await listThumbnails(db, id))[0]!.state).toBe('painting')
      // The second click, before the run starts, is refused.
      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: false, error: IN_FLIGHT })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
    })

    it('puts the package back when Inngest cannot be reached', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      inngestSeam.send.mockRejectedValueOnce(new Error('down'))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)

      expect(await regenerateThumbnailPicture(row.id)).toEqual({
        ok: false,
        error: 'Could not reach Inngest to start the work.',
      })
      expect((await listThumbnails(db, id))[0]!.state).toBe('ready')
    })

    it('refuses an uploaded package', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { source: 'uploaded', pictureKey: null })
      expect((await regenerateThumbnailPicture(row.id)).ok).toBe(false)
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('regenerate sends the picture it replaces', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { pictureKey: 'the-old-one.png' })
      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: true })
      expect(inngestSeam.send.mock.calls[0]![0].data.baseKey).toBe('the-old-one.png')
    })

    it('regenerate is refused on a failed package that has a picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'failed', error: 'Compose failed.' })
      expect(await regenerateThumbnailPicture(row.id)).toEqual({
        ok: false,
        error: 'Compose this thumbnail again first. It is free.',
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect((await listThumbnails(db, id))[0]).toEqual(row)
    })

    it('regenerate still paints a failed package that has no picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { pictureKey: null, composedKey: null, state: 'failed' })
      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: true })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send.mock.calls[0]![0].data).toMatchObject({
        mode: 'paint',
        baseKey: null,
      })
    })

    it('regenerate sends a null base key for a package with no picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { pictureKey: null, composedKey: null, state: 'failed' })
      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: true })
      expect(inngestSeam.send.mock.calls[0]![0].data.baseKey).toBeNull()
    })
  })

  describe("the owner's brief", () => {
    const PLANNED = {
      subject: 'A tired auditor over a ledger',
      framing: 'Close, eye level',
      textSide: 'right' as const,
      stillSlotIds: ['s1'],
      depicts: [] as string[],
    }
    const PHOTO = {
      r2Key: 'boom-busters/cast/p/face.jpg',
      contentHash: 'face',
      mimeType: 'image/jpeg' as const,
      width: 800,
      height: 800,
      view: 'front' as const,
      origin: 'uploaded' as const,
    }

    async function stored(id: string, thumbnailId: string) {
      return (await listThumbnails(db, id)).find((row) => row.id === thumbnailId)!
    }

    /** A ready, painted package holding the planner's brief. */
    async function planned(id: string, values: Parameters<typeof addPackage>[2] = {}) {
      return addPackage(id, 0, {
        pictureKey: 'boom-busters/thumbs/p/a.png',
        picture: PLANNED,
        ...values,
      })
    }

    /** Runs a body with cast members on the fixture project, removing them after. */
    async function withCast(
      people: { name: string; portrait?: boolean; removed?: boolean }[],
      body: () => Promise<void>,
    ): Promise<void> {
      const made: string[] = []
      try {
        for (const person of people) {
          const member = await insertCastMember(db, {
            projectId: FIXTURE_PROJECT_ID,
            name: person.name,
            role: 'a test person',
          })
          made.push(member.id)
          if (person.portrait !== false) await setCastPhotos(db, member.id, [PHOTO])
          if (person.removed) await dismissCastMember(db, member.id)
        }
        await body()
      } finally {
        for (const memberId of made) await deleteCastMember(db, memberId)
      }
    }

    it('an untouched brief repaints as before', async () => {
      const id = await recordId()
      const row = await planned(id)

      expect(
        await regenerateThumbnailPicture(row.id, {
          subject: ' A tired auditor over a ledger ',
          framing: 'Close, eye level',
        }),
      ).toEqual({ ok: true })

      const after = await stored(id, row.id)
      expect(after.picture).toEqual(PLANNED)
      expect(after.depicts).toEqual([])
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send.mock.calls[0]![0].data).toEqual({
        projectId: FIXTURE_PROJECT_ID,
        targetId: FIXTURE_PROJECT_ID,
        mode: 'paint',
        thumbnailId: row.id,
        baseKey: 'boom-busters/thumbs/p/a.png',
      })
    })

    it("the owner's brief is stored with the painting mark", async () => {
      await withCast([{ name: 'Adam Neumann' }], async () => {
        const id = await recordId()
        const row = await planned(id, { state: 'ready', error: null })

        expect(
          await regenerateThumbnailPicture(row.id, {
            subject: ' Adam Neumann barefoot on a glass office floor ',
            framing: '',
          }),
        ).toEqual({ ok: true })

        const after = await stored(id, row.id)
        expect(after.state).toBe('painting')
        expect(after.error).toBeNull()
        // Who the picture on screen shows changes only when the new picture lands.
        expect(after.depicts).toEqual([])
        expect(after.picture).toEqual({
          subject: 'Adam Neumann barefoot on a glass office floor',
          framing: '',
          textSide: 'right',
          stillSlotIds: [],
          depicts: ['Adam Neumann'],
        })
        expect(inngestSeam.send).toHaveBeenCalledTimes(1)
        expect(inngestSeam.send.mock.calls[0]![0].data).toEqual({
          projectId: FIXTURE_PROJECT_ID,
          targetId: FIXTURE_PROJECT_ID,
          mode: 'paint',
          thumbnailId: row.id,
          baseKey: 'boom-busters/thumbs/p/a.png',
        })
      })
    })

    it('a rewritten brief leaves who the picture on screen shows', async () => {
      await withCast([{ name: 'Adam Neumann' }, { name: 'Masayoshi Son' }], async () => {
        const id = await recordId()
        const row = await planned(id, {
          depicts: ['Masayoshi Son'],
          picture: { ...PLANNED, depicts: ['Masayoshi Son'] },
        })

        expect(
          await regenerateThumbnailPicture(row.id, {
            subject: 'Adam Neumann at a desk',
            framing: '',
          }),
        ).toEqual({ ok: true })

        const after = await stored(id, row.id)
        expect(after.depicts).toEqual(['Masayoshi Son'])
        expect(after.picture?.depicts).toEqual(['Adam Neumann'])
      })
    })

    it('a refused brief touches nothing', async () => {
      await withCast(
        [
          { name: 'Adam Neumann' },
          { name: 'Masayoshi Son', portrait: false },
          { name: 'Rebekah Neumann', removed: true },
        ],
        async () => {
          const id = await recordId()
          const row = await planned(id)
          const refusals: [string, string][] = [
            ['   ', 'Write what the picture shows.'],
            ['a'.repeat(401), 'The picture is at most 400 characters.'],
            ['Rebekah Neumann at a desk', 'Rebekah Neumann was removed from the cast.'],
            [
              'Masayoshi Son in a doorway',
              'Masayoshi Son has no portrait. Add one on the Cast card first.',
            ],
          ]
          for (const [subject, error] of refusals) {
            expect(await regenerateThumbnailPicture(row.id, { subject, framing: '' })).toEqual({
              ok: false,
              error,
            })
          }
          expect(
            await regenerateThumbnailPicture(row.id, {
              subject: 'A vault door',
              framing: 'a'.repeat(401),
            }),
          ).toEqual({ ok: false, error: 'The framing is at most 400 characters.' })
          expect(await stored(id, row.id)).toEqual(row)
          expect(inngestSeam.send).not.toHaveBeenCalled()
        },
      )
    })

    it('a brief that is not text is refused', async () => {
      const id = await recordId()
      const row = await planned(id)
      const junk = { subject: 5, framing: null } as unknown as { subject: string; framing: string }
      expect(await regenerateThumbnailPicture(row.id, junk)).toEqual({
        ok: false,
        error: 'Write what the picture shows.',
      })
      expect(
        await regenerateThumbnailPicture(row.id, 'a vault door' as unknown as typeof junk),
      ).toEqual({ ok: false, error: 'Write what the picture shows.' })
      expect(await stored(id, row.id)).toEqual(row)
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('the brief is put back when the send fails', async () => {
      await withCast([{ name: 'Adam Neumann' }], async () => {
        const id = await recordId()
        const row = await planned(id)
        inngestSeam.send.mockRejectedValueOnce(new Error('down'))
        vi.spyOn(console, 'error').mockImplementation(() => undefined)

        expect(
          await regenerateThumbnailPicture(row.id, {
            subject: 'Adam Neumann at a desk',
            framing: '',
          }),
        ).toEqual({ ok: false, error: 'Could not reach Inngest to start the work.' })

        const after = await stored(id, row.id)
        expect(after.state).toBe('ready')
        expect(after.error).toBeNull()
        expect(after.depicts).toEqual([])
        expect(after.picture).toEqual(PLANNED)
      })
    })

    it('the existing guards come first', async () => {
      const brief = { subject: 'A vault door left open', framing: '' }
      const id = await recordId()

      const inFlight = await planned(id, { state: 'painting' })
      expect(await regenerateThumbnailPicture(inFlight.id, brief)).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect((await stored(id, inFlight.id)).picture).toEqual(PLANNED)
      await db.delete(thumbnails).where(eq(thumbnails.id, inFlight.id))

      const failed = await planned(id, { state: 'failed', error: 'Compose failed.' })
      expect(await regenerateThumbnailPicture(failed.id, brief)).toEqual({
        ok: false,
        error: 'Compose this thumbnail again first. It is free.',
      })
      expect((await stored(id, failed.id)).picture).toEqual(PLANNED)

      const uploaded = await addPackage(id, 1, { source: 'uploaded', pictureKey: null })
      expect(await regenerateThumbnailPicture(uploaded.id, brief)).toEqual({
        ok: false,
        error: 'Only a generated thumbnail has a picture to paint again.',
      })
      expect((await stored(id, uploaded.id)).picture).toBeNull()
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('a failed package with no picture takes a new brief', async () => {
      const id = await recordId()
      const row = await planned(id, { state: 'failed', pictureKey: null, composedKey: null })

      expect(
        await regenerateThumbnailPicture(row.id, {
          subject: 'A vault door left open',
          framing: '',
        }),
      ).toEqual({ ok: true })

      expect((await stored(id, row.id)).picture).toMatchObject({
        subject: 'A vault door left open',
        stillSlotIds: [],
      })
      expect(inngestSeam.send.mock.calls[0]![0].data.baseKey).toBeNull()
    })

    it('a package with no brief takes one, on the side its headline is set', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { picture: null, textSide: 'right' })

      expect(
        await regenerateThumbnailPicture(row.id, {
          subject: 'A vault door left open',
          framing: '',
        }),
      ).toEqual({ ok: true })

      expect((await stored(id, row.id)).picture).toEqual({
        subject: 'A vault door left open',
        framing: '',
        textSide: 'right',
        stillSlotIds: [],
        depicts: [],
      })
    })
  })

  describe('changeThumbnailPicture', () => {
    const NO_PICTURE = 'There is no picture to change. Regenerate the picture.'
    const NOT_COMPOSED = 'Compose this thumbnail again first. It is free.'

    /** The row exactly as stored, for "left as it was". */
    async function stored(id: string, thumbnailId: string) {
      return (await listThumbnails(db, id)).find((row) => row.id === thumbnailId)!
    }

    /** Runs a body with cast members of the fixture project, removing them after. */
    async function withCast(
      present: string[],
      removed: string[],
      body: () => Promise<void>,
    ): Promise<void> {
      const made: string[] = []
      try {
        for (const name of [...present, ...removed]) {
          const member = await insertCastMember(db, {
            projectId: FIXTURE_PROJECT_ID,
            name,
            role: 'a test person',
          })
          made.push(member.id)
          if (removed.includes(name)) await dismissCastMember(db, member.id)
        }
        await body()
      } finally {
        for (const memberId of made) await deleteCastMember(db, memberId)
      }
    }

    it('a change marks the package and sends the note with its base key', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)

      expect(await changeThumbnailPicture(row.id, '  darker sky ')).toEqual({ ok: true })

      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'thumbnails/set.requested',
          data: {
            projectId: FIXTURE_PROJECT_ID,
            targetId: FIXTURE_PROJECT_ID,
            mode: 'change',
            thumbnailId: row.id,
            note: 'darker sky',
            baseKey: row.pictureKey,
          },
        }),
      )
      expect((await stored(id, row.id)).state).toBe('painting')
    })

    it('a change is refused without a picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { pictureKey: null, composedKey: null, state: 'failed' })
      expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
        ok: false,
        error: NO_PICTURE,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused while the package is being made', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'painting' })
      expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused while a set is being planned', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await mergePublishMetadata(db, id, { thumbnailSetRequestedAt: new Date().toISOString() })
      expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused for an empty note and for a note past 300 characters', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      expect(await changeThumbnailPicture(row.id, '   ')).toEqual({
        ok: false,
        error: 'Write what to change.',
      })
      expect(await changeThumbnailPicture(row.id, 'x'.repeat(301))).toEqual({
        ok: false,
        error: 'A change is at most 300 characters.',
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused for a cast member the picture does not show', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { depicts: [] })
      await withCast(['Zelda Quillfeather'], [], async () => {
        expect(await changeThumbnailPicture(row.id, 'put Zelda Quillfeather on the left')).toEqual({
          ok: false,
          error: 'Zelda Quillfeather is not shown in this picture. A change cannot add a person.',
        })
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused for someone removed from the cast', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { depicts: [] })
      await withCast([], ['Mortimer Vandersloot'], async () => {
        expect(await changeThumbnailPicture(row.id, 'add Mortimer Vandersloot behind')).toEqual({
          ok: false,
          error: 'Mortimer Vandersloot was removed from the cast.',
        })
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused on a package that was painted but not composed', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        state: 'failed',
        error: 'Compose failed.',
        pictureKey: 'p2.png',
        previousPictureKey: 'p1.png',
      })
      expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
        ok: false,
        error: NOT_COMPOSED,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused on a package whose run died after the picture landed', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        state: 'painting',
        pictureKey: 'p2.png',
        previousPictureKey: 'p1.png',
        updatedAt: new Date(Date.now() - 16 * 60_000),
      })
      expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
        ok: false,
        error: NOT_COMPOSED,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a note that is not text is refused', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      for (const note of [undefined, 42]) {
        expect(await changeThumbnailPicture(row.id, note as unknown as string)).toEqual({
          ok: false,
          error: 'Write what to change.',
        })
      }
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change is refused on a record that is uploading', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await updatePublishRecord(db, id, { status: 'uploading' })
      expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
        ok: false,
        error: BENCH_LOCKED,
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect(await stored(id, row.id)).toEqual(row)
    })

    it('a change that cannot be requested puts the state back', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'ready', error: 'old trouble' })
      inngestSeam.send.mockRejectedValueOnce(new Error('down'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        expect(await changeThumbnailPicture(row.id, 'darker sky')).toEqual({
          ok: false,
          error: 'Could not reach Inngest to start the work.',
        })
      } finally {
        logged.mockRestore()
      }
      const after = await stored(id, row.id)
      expect(after.state).toBe('ready')
      expect(after.error).toBe('old trouble')
    })
  })

  describe('switchThumbnailPicture', () => {
    it('back to previous swaps the pictures and composes', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        pictureKey: 'now.png',
        previousPictureKey: 'before.png',
      })

      expect(await switchThumbnailPicture(row.id)).toEqual({ ok: true })

      const after = (await listThumbnails(db, id))[0]!
      expect(after).toMatchObject({
        pictureKey: 'before.png',
        previousPictureKey: 'now.png',
        state: 'painting',
      })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      const data = inngestSeam.send.mock.calls[0]![0].data
      expect(data).toEqual({
        projectId: FIXTURE_PROJECT_ID,
        targetId: FIXTURE_PROJECT_ID,
        mode: 'compose',
        thumbnailId: row.id,
      })
      expect('note' in data).toBe(false)
      expect('baseKey' in data).toBe(false)
    })

    it('going back brings back the people that picture shows, and a change answers to them', async () => {
      const made: string[] = []
      try {
        for (const name of ['Adam Neumann', 'Masayoshi Son']) {
          const member = await insertCastMember(db, {
            projectId: FIXTURE_PROJECT_ID,
            name,
            role: 'a test person',
          })
          made.push(member.id)
        }
        const id = await recordId()
        // The picture on screen was painted from the owner's brief and shows Adam
        // Neumann; the one before it was the planner's and shows Masayoshi Son.
        const row = await addPackage(id, 0, {
          pictureKey: 'now.png',
          previousPictureKey: 'before.png',
          depicts: ['Adam Neumann'],
          previousDepicts: ['Masayoshi Son'],
        })

        expect(await switchThumbnailPicture(row.id)).toEqual({ ok: true })

        expect((await listThumbnails(db, id))[0]).toMatchObject({
          pictureKey: 'before.png',
          depicts: ['Masayoshi Son'],
          previousDepicts: ['Adam Neumann'],
        })

        // Composed again, the picture of Masayoshi Son is what a change edits.
        await db.update(thumbnails).set({ state: 'ready' }).where(eq(thumbnails.id, row.id))
        expect(await changeThumbnailPicture(row.id, 'make Masayoshi Son smile')).toEqual({
          ok: true,
        })
        expect(await changeThumbnailPicture(row.id, 'x')).toEqual({ ok: false, error: IN_FLIGHT })
        await db.update(thumbnails).set({ state: 'ready' }).where(eq(thumbnails.id, row.id))
        expect(await changeThumbnailPicture(row.id, 'put Adam Neumann beside him')).toEqual({
          ok: false,
          error: 'Adam Neumann is not shown in this picture. A change cannot add a person.',
        })
      } finally {
        for (const memberId of made) await deleteCastMember(db, memberId)
      }
    })

    it('back to previous is refused without a previous picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      expect(await switchThumbnailPicture(row.id)).toEqual({
        ok: false,
        error: 'There is no previous picture.',
      })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect((await listThumbnails(db, id))[0]).toEqual(row)
    })

    it('back to previous is refused while the package is being made', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'painting', previousPictureKey: 'before.png' })
      expect(await switchThumbnailPicture(row.id)).toEqual({ ok: false, error: IN_FLIGHT })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect((await listThumbnails(db, id))[0]).toEqual(row)
    })

    it('back to previous that cannot be requested swaps back', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        state: 'failed',
        error: 'old trouble',
        pictureKey: 'now.png',
        previousPictureKey: 'before.png',
      })
      inngestSeam.send.mockRejectedValueOnce(new Error('down'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        expect(await switchThumbnailPicture(row.id)).toEqual({
          ok: false,
          error: 'Could not reach Inngest to start the work.',
        })
      } finally {
        logged.mockRestore()
      }
      expect((await listThumbnails(db, id))[0]).toMatchObject({
        pictureKey: 'now.png',
        previousPictureKey: 'before.png',
        state: 'failed',
        error: 'old trouble',
      })
    })

    it("back to previous leaves the record's keys alone", async () => {
      const id = await recordId()
      await updatePublishRecord(db, id, { uploadedThumbKeys: ['composed-0.jpg'] })
      const row = await addPackage(id, 0, {
        pictureKey: 'now.png',
        previousPictureKey: 'before.png',
      })
      expect(await switchThumbnailPicture(row.id)).toEqual({ ok: true })
      expect((await storedRecord()).uploadedThumbKeys).toEqual(['composed-0.jpg'])
    })
  })

  describe('uploadThumbnailPicture', () => {
    it('your picture replaces the painted one and the headline is set on it', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        headline: 'Who’s Left?',
        highlight: 'Left',
        pictureKey: 'painted.png',
        depicts: ['Mustafa Suleyman'],
      })

      expect(await uploadThumbnailPicture(pictureForm(row.id))).toEqual({ ok: true })

      const after = (await listThumbnails(db, id))[0]!
      expect(after.pictureKey).toMatch(
        new RegExp(`^boom-busters/thumbs/${FIXTURE_PROJECT_ID}/art-[0-9a-f]+\\.jpg$`),
      )
      expect(storageSeam.putObject).toHaveBeenCalledWith(
        after.pictureKey,
        expect.anything(),
        'image/jpeg',
      )
      expect(after).toMatchObject({
        previousPictureKey: 'painted.png',
        // Nobody knows who the owner's photo shows; the painted one keeps its people.
        depicts: [],
        previousDepicts: ['Mustafa Suleyman'],
        headline: 'Who’s Left?',
        highlight: 'Left',
        state: 'painting',
      })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send.mock.calls[0]![0].data).toEqual({
        projectId: FIXTURE_PROJECT_ID,
        targetId: FIXTURE_PROJECT_ID,
        mode: 'compose',
        thumbnailId: row.id,
      })

      // Back to previous picture puts the painted one back, with its people.
      await db.update(thumbnails).set({ state: 'ready' }).where(eq(thumbnails.id, row.id))
      expect(await switchThumbnailPicture(row.id)).toEqual({ ok: true })
      expect((await listThumbnails(db, id))[0]).toMatchObject({
        pictureKey: 'painted.png',
        depicts: ['Mustafa Suleyman'],
      })
    })

    it('a card whose paint failed takes your picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        state: 'failed',
        error: 'The image model refused.',
        pictureKey: null,
        composedKey: null,
      })

      expect(await uploadThumbnailPicture(pictureForm(row.id))).toEqual({ ok: true })

      expect((await listThumbnails(db, id))[0]).toMatchObject({
        previousPictureKey: null,
        state: 'painting',
        error: null,
      })
    })

    it('refuses a file that is not a picture it can use, storing nothing', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)

      const small = await uploadThumbnailPicture(pictureForm(row.id, jpegBytes(640, 360)))
      expect(small.ok).toBe(false)
      const text = new FormData()
      text.set('thumbnailId', row.id)
      text.set('file', new File(['not an image'], 'notes.txt'))
      expect(await uploadThumbnailPicture(text)).toEqual({
        ok: false,
        error: 'Only PNG or JPEG files can be dropped here. Export one from Canva.',
      })

      expect(storageSeam.putObject).not.toHaveBeenCalled()
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect((await listThumbnails(db, id))[0]).toEqual(row)
    })

    it('refuses an uploaded thumbnail, one being made and one not yet composed', async () => {
      const id = await recordId()
      const uploaded = await addPackage(id, 0, { source: 'uploaded', pictureKey: null })
      const making = await addPackage(id, 1, { state: 'painting' })
      const uncomposed = await addPackage(id, 2, { state: 'failed' })

      expect(await uploadThumbnailPicture(pictureForm(uploaded.id))).toEqual({
        ok: false,
        error: 'Only a generated thumbnail takes a picture of your own.',
      })
      expect(await uploadThumbnailPicture(pictureForm(making.id))).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect(await uploadThumbnailPicture(pictureForm(uncomposed.id))).toEqual({
        ok: false,
        error: 'Compose this thumbnail again first. It is free.',
      })
      expect(storageSeam.putObject).not.toHaveBeenCalled()
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('refuses a thumbnail that is on YouTube or in a test', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await lineUp(id, row.id, 'On the video')
      await updatePublishRecord(db, id, { status: 'live', youtubeVideoId: 'abc123' })

      expect(await uploadThumbnailPicture(pictureForm(row.id))).toEqual({
        ok: false,
        error: THUMBNAIL_LOCKED,
      })
      expect(storageSeam.putObject).not.toHaveBeenCalled()
    })

    it('refuses an unknown id before reading the file', async () => {
      expect(await uploadThumbnailPicture(pictureForm(MISSING_ID))).toEqual({
        ok: false,
        error: 'Unknown thumbnail',
      })
      expect(storageSeam.putObject).not.toHaveBeenCalled()
    })

    it('keeps your picture when the compose cannot be requested', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { pictureKey: 'painted.png' })
      inngestSeam.send.mockRejectedValueOnce(new Error('down'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        expect(await uploadThumbnailPicture(pictureForm(row.id))).toEqual({
          ok: false,
          error: 'Could not reach Inngest to start the work.',
        })
      } finally {
        logged.mockRestore()
      }
      // Failed with the picture in place: the card offers the free compose.
      const after = (await listThumbnails(db, id))[0]!
      expect(after.pictureKey).toMatch(/art-[0-9a-f]+\.jpg$/)
      expect(after).toMatchObject({
        previousPictureKey: 'painted.png',
        state: 'failed',
        error: 'Could not reach Inngest to start the work.',
      })
    })
  })

  describe('saveThumbnail', () => {
    it('a headline edit recomposes and buys nothing', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { headline: 'OLD' })

      expect(await saveThumbnail(row.id, { headline: '  THE FALL  ' })).toEqual({
        ok: true,
      })

      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect(inngestSeam.send).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            projectId: FIXTURE_PROJECT_ID,
            targetId: FIXTURE_PROJECT_ID,
            mode: 'compose',
            thumbnailId: row.id,
          },
        }),
      )
      expect((await listThumbnails(db, id))[0]!.headline).toBe('THE FALL')
    })

    it('a headline edit puts the package in flight', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { headline: 'OLD', error: 'a stale warning' })

      expect(await saveThumbnail(row.id, { headline: 'NEW' })).toEqual({ ok: true })

      const stored = await getThumbnail(db, row.id)
      expect(stored).toMatchObject({ state: 'painting', error: null })
      expect(thumbnailInFlight(stored!, new Date())).toBe(true)
      // Nothing can change it again until the compose lands.
      expect(await saveThumbnail(row.id, { headline: 'NEWER' })).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
    })

    it('a failed compose send restores the package', async () => {
      inngestSeam.send.mockRejectedValueOnce(new Error('unreachable'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const id = await recordId()
      const row = await addPackage(id, 0, { headline: 'OLD', error: 'kept words' })
      try {
        expect(await saveThumbnail(row.id, { headline: 'NEW' })).toEqual({
          ok: false,
          error: 'Could not reach Inngest to start the work.',
        })
      } finally {
        logged.mockRestore()
      }
      expect(await getThumbnail(db, row.id)).toMatchObject({
        state: 'ready',
        error: 'kept words',
      })
    })

    it('a compose that cannot be requested puts the headline and the side back', async () => {
      inngestSeam.send.mockRejectedValueOnce(new Error('unreachable'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const id = await recordId()
      const row = await addPackage(id, 0, {
        headline: 'OLD',
        textSide: 'left',
        error: 'kept words',
      })
      try {
        expect(
          await saveThumbnail(row.id, {
            headline: 'NEW',
            textSide: 'right',
          }),
        ).toEqual({ ok: false, error: 'Could not reach Inngest to start the work.' })
      } finally {
        logged.mockRestore()
      }
      expect(await getThumbnail(db, row.id)).toMatchObject({
        state: 'ready',
        error: 'kept words',
        headline: 'OLD',
        textSide: 'left',
      })
    })

    describe('a highlight', () => {
      const WORDS = 'The highlight must be words from the headline.'

      it('saves and recomposes for free', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, { headline: 'They lost $2 billion' })

        expect(await saveThumbnail(row.id, { highlight: ' Billion ' })).toEqual({ ok: true })

        expect(await getThumbnail(db, row.id)).toMatchObject({
          highlight: 'Billion',
          state: 'painting',
          error: null,
        })
        expect(inngestSeam.send).toHaveBeenCalledTimes(1)
        expect(inngestSeam.send).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              projectId: FIXTURE_PROJECT_ID,
              targetId: FIXTURE_PROJECT_ID,
              mode: 'compose',
              thumbnailId: row.id,
            },
          }),
        )
      })

      it('unchanged sends nothing', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, {
          headline: 'They lost $2 billion',
          highlight: 'billion',
        })
        expect(await saveThumbnail(row.id, { highlight: 'billion' })).toEqual({ ok: true })
        expect(inngestSeam.send).not.toHaveBeenCalled()
        expect((await listThumbnails(db, id))[0]).toEqual(row)
      })

      it('cleared recomposes', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, {
          headline: 'They lost $2 billion',
          highlight: 'billion',
        })
        expect(await saveThumbnail(row.id, { highlight: '' })).toEqual({ ok: true })
        expect(await getThumbnail(db, row.id)).toMatchObject({ highlight: '' })
        expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      })

      it('on a package with no picture is stored without a compose', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, {
          // A fresh planned row is in flight, so this is a package whose painting failed.
          state: 'failed',
          pictureKey: null,
          composedKey: null,
          headline: 'They lost $2 billion',
        })
        expect(await saveThumbnail(row.id, { highlight: 'billion' })).toEqual({ ok: true })
        expect(await getThumbnail(db, row.id)).toMatchObject({ highlight: 'billion' })
        expect(inngestSeam.send).not.toHaveBeenCalled()
      })

      it('that is not in the headline is refused', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, { headline: 'They lost $2 billion' })
        expect(await saveThumbnail(row.id, { highlight: 'bankrupt' })).toEqual({
          ok: false,
          error: WORDS,
        })
        expect(inngestSeam.send).not.toHaveBeenCalled()
        expect((await listThumbnails(db, id))[0]).toEqual(row)
      })

      it('is orphaned by a headline edit, which is refused', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, {
          headline: 'They lost $2 billion',
          highlight: 'billion',
        })
        expect(await saveThumbnail(row.id, { headline: 'They lost it all' })).toEqual({
          ok: false,
          error: WORDS,
        })
        expect(inngestSeam.send).not.toHaveBeenCalled()
        expect((await listThumbnails(db, id))[0]).toEqual(row)
      })

      it('and a headline are checked as a pair', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, {
          headline: 'They lost $2 billion',
          highlight: 'billion',
        })
        expect(
          await saveThumbnail(row.id, { headline: 'Nobody checked', highlight: 'checked' }),
        ).toEqual({ ok: true })
        expect(await getThumbnail(db, row.id)).toMatchObject({
          headline: 'Nobody checked',
          highlight: 'checked',
        })
        expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      })

      it('does not hold up an idea label', async () => {
        const id = await recordId()
        const row = await addPackage(id, 0, {
          source: 'uploaded',
          pictureKey: null,
          headline: 'Gone',
          highlight: 'billion',
        })
        expect(await saveThumbnail(row.id, { idea: 'figure' })).toEqual({ ok: true })
        expect(await getThumbnail(db, row.id)).toMatchObject({ idea: 'figure' })
        expect(inngestSeam.send).not.toHaveBeenCalled()
      })

      it.each([
        [
          'past 60 characters',
          { highlight: 'x'.repeat(61) },
          'A highlight is at most 60 characters.',
          {},
        ],
        ['that is not text', { highlight: 42 as unknown as string }, WORDS, {}],
        [
          'on an uploaded thumbnail',
          { highlight: 'billion' },
          'An uploaded thumbnail has no headline to highlight.',
          { source: 'uploaded' as const, pictureKey: null },
        ],
        [
          'while the package is being made',
          { highlight: 'billion' },
          'A set is being made. Wait for it to finish.',
          { state: 'painting' as const },
        ],
      ])('%s is refused', async (_name, patch, error, values) => {
        const id = await recordId()
        const row = await addPackage(id, 0, { headline: 'They lost $2 billion', ...values })
        expect(await saveThumbnail(row.id, patch)).toEqual({ ok: false, error })
        expect(inngestSeam.send).not.toHaveBeenCalled()
        expect((await listThumbnails(db, id))[0]).toEqual(row)
      })

      it('goes back when a compose cannot be requested', async () => {
        inngestSeam.send.mockRejectedValueOnce(new Error('unreachable'))
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const id = await recordId()
        const row = await addPackage(id, 0, {
          headline: 'They lost $2 billion',
          highlight: 'lost',
          error: 'kept words',
        })
        try {
          expect(await saveThumbnail(row.id, { highlight: 'billion' })).toEqual({
            ok: false,
            error: 'Could not reach Inngest to start the work.',
          })
        } finally {
          logged.mockRestore()
        }
        expect(await getThumbnail(db, row.id)).toMatchObject({
          highlight: 'lost',
          state: 'ready',
          error: 'kept words',
        })
      })
    })

    it('a text-side change recomposes too, and a long headline only warns on the card', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { textSide: 'left' })
      await saveThumbnail(row.id, { textSide: 'right', headline: 'ONE TWO THREE FOUR FIVE' })
      expect(inngestSeam.send).toHaveBeenCalledTimes(1)
      expect((await listThumbnails(db, id))[0]).toMatchObject({
        textSide: 'right',
        headline: 'ONE TWO THREE FOUR FIVE',
      })
    })

    it('saves the words and sends nothing when there is no picture yet', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'failed', pictureKey: null, composedKey: null })
      expect(await saveThumbnail(row.id, { headline: 'NEW' })).toEqual({ ok: true })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      expect((await listThumbnails(db, id))[0]!.headline).toBe('NEW')
    })

    it('refuses a headline change while the package is being painted', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'painting' })
      expect(await saveThumbnail(row.id, { headline: 'NEW' })).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
    })

    it('takes an idea on an uploaded package only', async () => {
      const id = await recordId()
      const uploaded = await addPackage(id, 0, { source: 'uploaded', pictureKey: null })
      const generated = await addPackage(id, 1)
      expect(await saveThumbnail(uploaded.id, { idea: 'figure' })).toEqual({ ok: true })
      expect((await saveThumbnail(generated.id, { idea: 'figure' })).ok).toBe(false)
      expect((await listThumbnails(db, id))[0]!.idea).toBe('figure')
    })
  })

  describe('recomposeThumbnail', () => {
    it('sends a compose for a failed package that kept its picture, and buys nothing', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, {
        state: 'failed',
        error: 'The browser would not start.',
      })

      expect(await recomposeThumbnail(row.id)).toEqual({ ok: true })

      expect(inngestSeam.send).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            projectId: FIXTURE_PROJECT_ID,
            targetId: FIXTURE_PROJECT_ID,
            mode: 'compose',
            thumbnailId: row.id,
          },
        }),
      )
      expect(await getThumbnail(db, row.id)).toMatchObject({
        state: 'painting',
        error: null,
      })
    })

    it('refuses a package with no picture', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { pictureKey: null, state: 'failed' })
      const uploaded = await addPackage(id, 1, { source: 'uploaded', pictureKey: null })

      for (const target of [row, uploaded]) {
        expect(await recomposeThumbnail(target.id)).toEqual({
          ok: false,
          error: 'There is no picture to compose. Regenerate the picture.',
        })
      }
      expect(inngestSeam.send).not.toHaveBeenCalled()
    })

    it('refuses a package in flight, and restores the package when the send fails', async () => {
      const id = await recordId()
      const busy = await addPackage(id, 0, { state: 'painting' })
      expect(await recomposeThumbnail(busy.id)).toEqual({ ok: false, error: IN_FLIGHT })

      inngestSeam.send.mockRejectedValueOnce(new Error('unreachable'))
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const failed = await addPackage(id, 1, { state: 'failed', error: 'kept words' })
      try {
        expect((await recomposeThumbnail(failed.id)).ok).toBe(false)
      } finally {
        logged.mockRestore()
      }
      expect(await getThumbnail(db, failed.id)).toMatchObject({
        state: 'failed',
        error: 'kept words',
      })
    })
  })

  describe('a set being planned (the claim, before any row)', () => {
    const SIXTEEN_MINUTES = 16 * 60_000

    async function claim(ageMs: number): Promise<void> {
      await mergePublishMetadata(db, await recordId(), {
        thumbnailSetRequestedAt: new Date(Date.now() - ageMs).toISOString(),
      })
    }

    it('painting a picture again is refused under a fresh claim, and allowed under a stale one', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await claim(1000)
      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: false, error: IN_FLIGHT })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      await claim(SIXTEEN_MINUTES)
      expect(await regenerateThumbnailPicture(row.id)).toEqual({ ok: true })
    })

    it('setting the type again is refused under a fresh claim, and allowed under a stale one', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await claim(1000)
      expect(await recomposeThumbnail(row.id)).toEqual({ ok: false, error: IN_FLIGHT })
      expect(inngestSeam.send).not.toHaveBeenCalled()
      await claim(SIXTEEN_MINUTES)
      expect(await recomposeThumbnail(row.id)).toEqual({ ok: true })
    })
  })

  describe('scheduling while a set is being made', () => {
    it("refuses to schedule while variant 1's thumbnail is in flight", async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await lineUp(id, row.id, 'On the video')
      await db.update(thumbnails).set({ state: 'painting' }).where(eq(thumbnails.id, row.id))

      const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
      expect(await schedulePublish('master', FIXTURE_PROJECT_ID, later)).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
      expect(await publishNow('master', FIXTURE_PROJECT_ID)).toEqual({
        ok: false,
        error: IN_FLIGHT,
      })
    })
  })

  describe('removeThumbnailAction', () => {
    it('removes a package and deletes its objects after the row', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)

      expect(await removeThumbnailAction(row.id)).toEqual({ ok: true })

      expect(await listThumbnails(db, id)).toEqual([])
      expect(storageSeam.deleteObject.mock.calls.map((call) => call[0]).sort()).toEqual([
        'composed-0.jpg',
        'picture-0.png',
      ])
    })

    it('refuses to remove a thumbnail in the line-up', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0)
      await lineUp(id, row.id, 'In use')
      expect(await removeThumbnailAction(row.id)).toEqual({
        ok: false,
        error: 'That thumbnail is in the line-up. Take it out first.',
      })
      expect(await listThumbnails(db, id)).toHaveLength(1)
      expect(storageSeam.deleteObject).not.toHaveBeenCalled()
    })

    it("labels an uploaded thumbnail's idea on a live video", async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { source: 'uploaded', pictureKey: null })
      await lineUp(id, row.id, 'On the video')
      await updatePublishRecord(db, id, { status: 'live' })
      expect(await saveThumbnail(row.id, { idea: 'figure' })).toEqual({ ok: true })
      expect((await getThumbnail(db, row.id))!.idea).toBe('figure')
      // The label is the only thing that moves: the picture is still locked.
      expect(await saveThumbnail(row.id, { idea: 'figure', headline: 'x' })).toEqual({
        ok: false,
        error: THUMBNAIL_LOCKED,
      })
    })

    it('refuses to remove a package that is being painted', async () => {
      const id = await recordId()
      const row = await addPackage(id, 0, { state: 'painting' })
      expect(await removeThumbnailAction(row.id)).toEqual({ ok: false, error: IN_FLIGHT })
      expect(await listThumbnails(db, id)).toHaveLength(1)
    })
  })
})
