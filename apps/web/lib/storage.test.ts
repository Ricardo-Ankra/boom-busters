import { CopyObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  castPhotoKey,
  channelCharacterPhotoKey,
  copyObject,
  getObjectBytes,
  logoKey,
  presignGet,
  storageConfigured,
  takeStorage,
  thumbnailComposedKey,
  thumbnailPictureKey,
  thumbnailReferenceKey,
  voiceTakeKey,
} from './storage'

/**
 * The four combinations of "is there a bucket" and "is the provider real".
 *
 * Three of them were already handled. The fourth — a live vendor with no bucket
 * — used to be treated as the mock case, which meant the voice stage bought
 * narration from Google at $0.03 per thousand characters, discarded every byte,
 * and then played the mock's tone bursts back under a waveform drawn from the
 * audio it had thrown away. It was found by listening, not by any test, because
 * every screen involved looked correct.
 */

const R2 = {
  R2_ACCOUNT_ID: 'account',
  R2_ACCESS_KEY_ID: 'key',
  R2_SECRET_ACCESS_KEY: 'secret',
  R2_BUCKET: 'bucket',
}

const original = { ...process.env }

function setEnv(values: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

beforeEach(() => {
  setEnv({ ...Object.fromEntries(Object.keys(R2).map((k) => [k, undefined])) })
  delete process.env['MOCK_PROVIDERS']
})

afterEach(() => {
  process.env = { ...original }
})

describe('takeStorage', () => {
  it('uploads to R2 when the bucket is configured', () => {
    setEnv(R2)
    expect(storageConfigured()).toBe(true)
    expect(takeStorage()).toBe('r2')
  })

  it('regenerates when the mock made the audio and there is no bucket', () => {
    setEnv({ MOCK_PROVIDERS: '1' })
    expect(takeStorage()).toBe('regenerated')
  })

  it('prefers R2 even in mock mode, so a configured bucket is always used', () => {
    setEnv({ ...R2, MOCK_PROVIDERS: '1' })
    expect(takeStorage()).toBe('r2')
  })

  it('refuses to buy narration it cannot store', () => {
    // The combination that cost money and produced beeps.
    expect(() => takeStorage()).toThrow(/nowhere to be stored/i)
  })

  it('names both ways out of the refusal, not just the bucket', () => {
    // A single-user console needs the cheap escape hatch spelled out: someone
    // trying the stage out should not have to set up object storage first.
    expect(() => takeStorage()).toThrow(/R2_BUCKET/)
    expect(() => takeStorage()).toThrow(/MOCK_PROVIDERS=1/)
  })
})

describe('presignGet', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('presigns the same key to the SAME url within a signing bucket (decision 237)', async () => {
    setEnv(R2)
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-10T12:00:30Z'))
    const first = await presignGet('boom-busters/thumbs/a.png')

    // Ninety seconds and a handful of live-refresh re-renders later, the url
    // must not have changed, or the browser cache never hits.
    vi.setSystemTime(new Date('2026-09-10T12:02:00Z'))
    const second = await presignGet('boom-busters/thumbs/a.png')
    expect(second).toBe(first)

    // A different bucket of time mints a different signature.
    vi.setSystemTime(new Date('2026-09-10T12:16:00Z'))
    const third = await presignGet('boom-busters/thumbs/a.png')
    expect(third).not.toBe(first)
  })
})

describe('cast photos (decision 253)', () => {
  beforeEach(() => {
    setEnv({ ...original })
  })

  afterEach(() => {
    setEnv({ ...original })
  })

  it('keys a photo under the project by content hash', () => {
    expect(castPhotoKey({ projectId: 'p1', contentHash: 'abc', ext: 'jpg' })).toBe(
      'boom-busters/cast/p1/abc.jpg',
    )
  })

  it('refuses to read bytes without a bucket, so generation falls back to text', async () => {
    setEnv({
      R2_ACCOUNT_ID: undefined,
      R2_ACCESS_KEY_ID: undefined,
      R2_SECRET_ACCESS_KEY: undefined,
      R2_BUCKET: undefined,
    })
    await expect(getObjectBytes('boom-busters/cast/p1/abc.jpg')).rejects.toThrow(
      /Storage is not configured/,
    )
  })
})

describe('channel characters', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keys a character photo under its channel, then the character, by hash', () => {
    expect(
      channelCharacterPhotoKey({ channelId: 'ch1', characterId: 'k1', hash: 'abc', ext: 'png' }),
    ).toBe('boom-busters/channels/ch1/characters/k1/abc.png')
  })

  it('copies an object inside the bucket', async () => {
    setEnv(R2)
    const send = vi.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never)
    await copyObject(
      'boom-busters/channels/ch1/characters/k1/abc.png',
      'boom-busters/cast/p1/abc.png',
    )
    expect(send).toHaveBeenCalledTimes(1)
    const command = send.mock.calls[0]![0] as CopyObjectCommand
    expect(command).toBeInstanceOf(CopyObjectCommand)
    expect(command.input).toMatchObject({
      Bucket: 'bucket',
      CopySource: 'bucket/boom-busters/channels/ch1/characters/k1/abc.png',
      Key: 'boom-busters/cast/p1/abc.png',
    })
  })
})

describe('logo marks (decision 268)', () => {
  it('names a mark by its hash under the logos prefix', () => {
    expect(logoKey({ contentHash: 'abc', ext: 'png' })).toBe('boom-busters/logos/abc.png')
  })
})

describe('thumbnail keys', () => {
  it('names the picture, the composed image and a reference', () => {
    expect(thumbnailPictureKey({ targetId: 't1', contentHash: 'abc', ext: 'png' })).toBe(
      'boom-busters/thumbs/t1/art-abc.png',
    )
    expect(thumbnailComposedKey({ targetId: 't1', contentHash: 'abc' })).toBe(
      'boom-busters/thumbs/t1/abc.jpg',
    )
    expect(thumbnailReferenceKey({ channelId: 'c1', contentHash: 'abc', ext: 'webp' })).toBe(
      'boom-busters/thumb-refs/c1/abc.webp',
    )
  })
})

describe('voiceTakeKey', () => {
  const base = { projectId: 'p', chapterId: 'c', paragraphIndex: 4, takeId: 't' }

  it('is unchanged without a speed or at speed 1', () => {
    const plain = voiceTakeKey(base)
    expect(plain.endsWith('/p/c/004-t.wav')).toBe(true)
    expect(voiceTakeKey({ ...base, speed: 1 })).toBe(plain)
  })

  it('names the speed after the take id otherwise', () => {
    expect(voiceTakeKey({ ...base, speed: 1.15 }).endsWith('/p/c/004-t@1.15.wav')).toBe(true)
    expect(voiceTakeKey({ ...base, speed: 0.9 }).endsWith('/p/c/004-t@0.90.wav')).toBe(true)
  })
})
