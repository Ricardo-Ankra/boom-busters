import { DEFAULT_SETTINGS } from '@boom-busters/schemas'
import type { CastPhoto } from '@boom-busters/schemas'
import { eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import {
  createChannelCharacter,
  dismissChannelCharacter,
  getActiveChannelCharacter,
  setChannelCharacterPhotos,
  updateChannelCharacter,
} from './channel-characters'
import { createDb } from './client'
import { channelCharacters, channels } from './schema'
import { requireTestDatabase } from './test-database'

/**
 * The channel's recurring painted character against the test database. Each
 * test makes its own channel row and removes it in `finally`, so the shared
 * fixture is never touched.
 */
const url = requireTestDatabase()
const suite = url ? describe : describe.skip

function photo(hash: string): CastPhoto {
  return {
    r2Key: `boom-busters/channels/c/characters/k/${hash}.png`,
    contentHash: hash,
    mimeType: 'image/png',
    width: 1024,
    height: 1024,
    view: 'front',
    origin: 'generated',
  }
}

const input = (channelId: string) => ({
  channelId,
  name: 'You',
  role: 'the viewer, painted',
  identityString: 'a quiet figure in a grey coat',
  guardrail: 'never mocked',
})

suite('channel characters', () => {
  const { sql, db } = createDb(url ?? 'postgres://unused', { max: 2 })

  afterAll(async () => {
    await sql.end({ timeout: 5 })
  })

  async function withChannel(run: (channelId: string) => Promise<void>): Promise<void> {
    const slug = `cc-test-${Math.random().toString(36).slice(2, 10)}`
    const [row] = await db
      .insert(channels)
      .values({ name: 'Character test', slug, settings: DEFAULT_SETTINGS })
      .returning({ id: channels.id })
    const channelId = row!.id
    try {
      await run(channelId)
    } finally {
      await db.delete(channelCharacters).where(eq(channelCharacters.channelId, channelId))
      await db.delete(channels).where(eq(channels.id, channelId))
    }
  }

  it('has no active character before one is drawn', async () => {
    await withChannel(async (channelId) => {
      expect(await getActiveChannelCharacter(db, channelId)).toBeNull()
    })
  })

  it('creates a character with no photos and reads it back as the active one', async () => {
    await withChannel(async (channelId) => {
      const created = await createChannelCharacter(db, input(channelId))
      expect(created).toMatchObject({ channelId, name: 'You', photos: [] })
      expect(created.id).toBeTruthy()
      expect(await getActiveChannelCharacter(db, channelId)).toEqual(created)
    })
  })

  it('updates the text fields and trims them', async () => {
    await withChannel(async (channelId) => {
      const created = await createChannelCharacter(db, input(channelId))
      const updated = await updateChannelCharacter(db, created.id, {
        name: '  Viewer ',
        identityString: 'a figure in a green coat',
      })
      expect(updated).toMatchObject({
        name: 'Viewer',
        role: 'the viewer, painted',
        identityString: 'a figure in a green coat',
      })
    })
  })

  it('replaces the photo list', async () => {
    await withChannel(async (channelId) => {
      const created = await createChannelCharacter(db, input(channelId))
      const set = await setChannelCharacterPhotos(db, created.id, [photo('a'), photo('b')])
      expect(set.photos.map((p) => p.contentHash)).toEqual(['a', 'b'])
      const reread = await getActiveChannelCharacter(db, channelId)
      expect(reread?.photos).toHaveLength(2)
    })
  })

  it('never returns a dismissed character, and the newest live one wins', async () => {
    await withChannel(async (channelId) => {
      const first = await createChannelCharacter(db, input(channelId))
      await dismissChannelCharacter(db, first.id)
      expect(await getActiveChannelCharacter(db, channelId)).toBeNull()

      const second = await createChannelCharacter(db, { ...input(channelId), name: 'You again' })
      expect((await getActiveChannelCharacter(db, channelId))?.id).toBe(second.id)

      await dismissChannelCharacter(db, second.id)
      expect(await getActiveChannelCharacter(db, channelId)).toBeNull()
    })
  })

  it('reads only its own channel', async () => {
    await withChannel(async (channelId) => {
      await withChannel(async (otherId) => {
        await createChannelCharacter(db, input(channelId))
        expect(await getActiveChannelCharacter(db, otherId)).toBeNull()
      })
    })
  })
})
