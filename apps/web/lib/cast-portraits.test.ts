// @vitest-environment node

import { createHash } from 'node:crypto'
import type { CastMember, CastPhoto } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const dbMock = vi.hoisted(() => ({
  setCastPhotos: vi.fn(async (_db: unknown, id: string, photos: CastPhoto[]) => ({
    id,
    photos,
  })),
  getProject: vi.fn(),
}))
vi.mock('@boom-busters/db', () => dbMock)
vi.mock('@/lib/db', () => ({ db: {} }))

const storage = vi.hoisted(() => ({
  configured: true,
  puts: [] as { key: string; contentType: string }[],
  deletes: [] as string[],
  failDelete: false,
}))
vi.mock('@/lib/storage', () => ({
  storageConfigured: () => storage.configured,
  castPhotoKey: (input: { projectId: string; contentHash: string; ext: string }) =>
    `boom-busters/cast/${input.projectId}/${input.contentHash}.${input.ext}`,
  stillKey: (input: { projectId: string; contentHash: string }) =>
    `boom-busters/stills/${input.projectId}/${input.contentHash}.png`,
  putObject: async (key: string, _bytes: unknown, contentType: string) => {
    storage.puts.push({ key, contentType })
    return { key }
  },
  deleteObject: async (key: string) => {
    storage.deletes.push(key)
    if (storage.failDelete) throw new Error('delete refused')
  },
  getObjectBytes: async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' }),
}))

const visuals = vi.hoisted(() => ({ generateStillCandidates: vi.fn(async () => []) }))
vi.mock('@/lib/visual-assets', () => visuals)

import {
  generatePortraitCandidates,
  portraitBrief,
  portraitEraRules,
  storeCastPortrait,
} from './cast-portraits'

const photo = (hash: string, view: CastPhoto['view'], origin: CastPhoto['origin']): CastPhoto => ({
  r2Key: `k/${hash}`,
  contentHash: hash,
  mimeType: origin === 'generated' ? 'image/png' : 'image/jpeg',
  width: 800,
  height: 800,
  view,
  origin,
})
const member = (photos: CastPhoto[]): CastMember =>
  ({
    id: 'm1',
    projectId: 'p1',
    name: 'Maya',
    role: 'Lead',
    kind: 'invented',
    identityString: 'late twenties, grey hoodie',
    guardrail: '',
    photos,
  }) as unknown as CastMember

const bytes = Buffer.from('portrait-one')
const candidateOf = (b: Buffer) => ({
  r2Key: null,
  sourceUrl: `data:image/png;base64,${b.toString('base64')}`,
  width: 1024,
  height: 1024,
})
const hashOf = (b: Buffer) => createHash('sha256').update(b).digest('hex')

beforeEach(() => {
  storage.configured = true
  storage.puts = []
  storage.deletes = []
  storage.failDelete = false
  dbMock.setCastPhotos.mockClear()
  dbMock.getProject.mockReset()
  visuals.generateStillCandidates.mockClear()
})

describe('portraitBrief', () => {
  it('briefs a front portrait from the look alone', () => {
    const brief = portraitBrief(
      { name: 'Maya', identityString: 'late twenties, grey hoodie', photos: [] },
      'front',
    )
    expect(brief.depicts ?? []).toEqual([])
    expect(brief.prompt).toContain('late twenties, grey hoodie')
    expect(brief.type).toBe('still')
    expect(brief.coversText).toBe('Maya')
    expect(brief.shotSize).toBe('close')
  })
  it('dresses the portrait for the film period', () => {
    const brief = portraitBrief({ name: 'Maya', identityString: 'x', photos: [] }, 'front', [
      'wired earphones, no smartphones',
    ])
    expect(brief.prompt).toContain(
      'Clothing and hair fit the period: wired earphones, no smartphones.',
    )
  })
  it('asks for one single portrait, before the period sentence', () => {
    const brief = portraitBrief({ name: 'Maya', identityString: 'x', photos: [] }, 'front', [
      '1940s rules',
    ])
    const single = 'One single portrait: no panels, captions, dates or timelines.'
    expect(brief.prompt).toContain(single)
    expect(brief.prompt.indexOf(single)).toBeLessThan(brief.prompt.indexOf('Clothing and hair fit'))
  })
  it('leaves the period out when there are no rules', () => {
    const brief = portraitBrief({ name: 'Maya', identityString: 'x', photos: [] }, 'front')
    expect(brief.prompt).not.toContain('Clothing and hair fit the period')
  })
  it('briefs a three-quarter view against the front portrait', () => {
    const brief = portraitBrief(
      { name: 'Maya', identityString: 'x', photos: [photo('f', 'front', 'generated')] },
      'three-quarter',
    )
    expect(brief.depicts).toEqual(['Maya'])
    expect(brief.prompt).toContain('three-quarter')
  })
  it('briefs a front view from a reference picture, the channel look leading (decision 533)', () => {
    const brief = portraitBrief(
      { name: 'Maya', identityString: 'grey hoodie', photos: [photo('r', 'front', 'uploaded')] },
      'front-from-reference',
    )
    expect(brief.depicts).toEqual(['Maya'])
    expect(brief.prompt).toBe(
      "grey hoodie. A front view of the same character as the reference image, head and shoulders, in this channel's look rather than the reference image's own style. One single portrait: no panels, captions, dates or timelines.",
    )
  })
  it('briefs from the picture alone when no look is written yet', () => {
    const brief = portraitBrief(
      { name: 'Maya', identityString: '  ', photos: [photo('r', 'front', 'uploaded')] },
      'front-from-reference',
    )
    expect(brief.prompt.startsWith('A front view of the same character')).toBe(true)
  })
})

describe('portraitEraRules', () => {
  it('reads the era locks of the stored book', async () => {
    dbMock.getProject.mockResolvedValue({
      direction: {
        eraLocks: [
          { span: '2011 to 2020', rules: 'smartphones' },
          { span: '2021 to 2024', rules: 'face masks' },
        ],
      },
    })
    const book = await import('@boom-busters/schemas')
    const spy = vi.spyOn(book.DirectorsBookSchema, 'safeParse').mockReturnValue({
      success: true,
      data: {
        eraLocks: [
          { span: 'a', rules: 'smartphones' },
          { span: 'b', rules: 'face masks' },
        ],
      },
    } as never)
    expect(await portraitEraRules('p1')).toEqual(['smartphones', 'face masks'])
    spy.mockRestore()
  })
  it('is empty when the project has no parseable book', async () => {
    dbMock.getProject.mockResolvedValue({ direction: null })
    expect(await portraitEraRules('p1')).toEqual([])
    dbMock.getProject.mockResolvedValue(null)
    expect(await portraitEraRules('p1')).toEqual([])
  })
})

describe('generatePortraitCandidates', () => {
  it('buys a portrait still with the era rules', async () => {
    dbMock.getProject.mockResolvedValue({ direction: null })
    await generatePortraitCandidates(member([]), 'front')
    expect(visuals.generateStillCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ coversText: 'Maya' }),
      'p1',
      undefined,
      'portrait',
    )
  })
})

describe('storeCastPortrait', () => {
  it('stores a generated front portrait', async () => {
    const stored = await storeCastPortrait(member([]), candidateOf(bytes), 'front')
    expect(stored.photos).toEqual([
      expect.objectContaining({
        view: 'front',
        origin: 'generated',
        mimeType: 'image/png',
        contentHash: hashOf(bytes),
      }),
    ])
    expect(storage.puts).toEqual([
      { key: `boom-busters/cast/p1/${hashOf(bytes)}.png`, contentType: 'image/png' },
    ])
  })
  it('replaces a generated front but never an uploaded one', async () => {
    const other = Buffer.from('portrait-two')
    const again = await storeCastPortrait(
      member([photo('old', 'front', 'generated')]),
      candidateOf(other),
      'front',
      { replaceGeneratedFront: true },
    )
    expect(again.photos.filter((p) => p.view === 'front')).toHaveLength(1)
    expect(again.photos.some((p) => p.contentHash === 'old')).toBe(false)

    const kept = await storeCastPortrait(
      member([photo('up', 'front', 'uploaded')]),
      candidateOf(other),
      'front',
      { replaceGeneratedFront: true },
    )
    expect(kept.photos.some((p) => p.origin === 'uploaded')).toBe(true)
    expect(kept.photos).toHaveLength(2)
  })
  it('deletes the replaced generated front once the new one is saved', async () => {
    await storeCastPortrait(
      member([photo('old', 'front', 'generated')]),
      candidateOf(Buffer.from('portrait-two')),
      'front',
      { replaceGeneratedFront: true },
    )
    expect(storage.deletes).toEqual(['k/old'])
  })
  it('keeps the save when the replaced object cannot be deleted', async () => {
    storage.failDelete = true
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const again = await storeCastPortrait(
      member([photo('old', 'front', 'generated')]),
      candidateOf(Buffer.from('portrait-two')),
      'front',
      { replaceGeneratedFront: true },
    )
    expect(again.photos).toHaveLength(1)
    expect(console.error).toHaveBeenCalled()
  })
  it('deletes nothing when no portrait is replaced', async () => {
    await storeCastPortrait(member([]), candidateOf(bytes), 'front', {
      replaceGeneratedFront: true,
    })
    expect(storage.deletes).toEqual([])
  })
  it('refuses a fifth photo', async () => {
    const four = ['a', 'b', 'c', 'd'].map((h) => photo(h, 'profile', 'uploaded'))
    await expect(
      storeCastPortrait(member(four), candidateOf(bytes), 'three-quarter'),
    ).rejects.toThrow(/at most 4/)
    expect(storage.puts).toEqual([])
  })
  it('is a no-op for a duplicate content hash', async () => {
    const m = member([photo(hashOf(bytes), 'front', 'generated')])
    const stored = await storeCastPortrait(m, candidateOf(bytes), 'three-quarter')
    expect(stored).toBe(m)
    expect(dbMock.setCastPhotos).not.toHaveBeenCalled()
  })
  it('stores the style a portrait was drawn under', async () => {
    const stored = await storeCastPortrait(member([]), candidateOf(bytes), 'front', {
      styleKey: 'abc:123',
    })
    expect(stored.photos).toEqual([expect.objectContaining({ styleKey: 'abc:123' })])
  })
  it('stores no style key when none is given', async () => {
    const stored = await storeCastPortrait(member([]), candidateOf(bytes), 'front')
    expect('styleKey' in (stored.photos[0] as object)).toBe(false)
  })
  it('replaces only the generated photo of the named view', async () => {
    const m = member([
      photo('up-front', 'front', 'uploaded'),
      photo('gen-front', 'front', 'generated'),
      photo('gen-tq', 'three-quarter', 'generated'),
    ])
    const redrawn = await storeCastPortrait(
      m,
      candidateOf(Buffer.from('portrait-three')),
      'three-quarter',
      { replaceGeneratedView: true, styleKey: 'abc:123' },
    )
    expect(redrawn.photos.map((p) => p.contentHash).sort()).toEqual(
      ['gen-front', 'up-front', hashOf(Buffer.from('portrait-three'))].sort(),
    )
    expect(redrawn.photos.find((p) => p.view === 'three-quarter')?.styleKey).toBe('abc:123')
    expect(storage.deletes).toEqual(['k/gen-tq'])
  })
  it('refuses when storage is not configured', async () => {
    storage.configured = false
    await expect(storeCastPortrait(member([]), candidateOf(bytes), 'front')).rejects.toThrow(/R2/)
  })
  it('refuses a candidate whose bytes are gone', async () => {
    await expect(
      storeCastPortrait(
        member([]),
        { r2Key: null, sourceUrl: 'https://x/y.png', width: 1, height: 1 },
        'front',
      ),
    ).rejects.toThrow(/no longer available/)
  })
})
