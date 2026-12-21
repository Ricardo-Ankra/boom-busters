import { RateLimitError, TransientProviderError, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { FAL_MODELS, FAL_REFERENCE_MODELS, createFalImageGen, falImageGen } from './fal'
import { imageGenPrice } from './types'
import { mockImageGen } from './mock'
import { pexelsStock } from './pexels'
import { pixabayStock } from './pixabay'
import { wikimediaStock } from './wikimedia'
import type { StockQuery } from './types'

/**
 * Adapters against recorded fixtures (spec section 13): the JSON below is
 * trimmed from real API responses, so a vendor changing shape breaks here
 * rather than mid-pipeline.
 */

const QUERY: StockQuery = {
  query: 'empty office dusk',
  brief: 'Deserted open-plan office at dusk.',
  rejectionCriteria: ['no watermarks'],
  count: 4,
}

function fetchReturning(bodyByUrl: (url: string) => unknown): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input)
    return new Response(JSON.stringify(bodyByUrl(url)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
}

function fetchFailing(status: number, body = ''): typeof fetch {
  return (async () => new Response(body, { status })) as typeof fetch
}

// ---------------------------------------------------------------------------
// Pexels
// ---------------------------------------------------------------------------

const PEXELS_PHOTOS = {
  photos: [
    {
      id: 1181605,
      width: 5184,
      height: 3456,
      url: 'https://www.pexels.com/photo/office-1181605/',
      alt: 'Empty office with rows of desks at dusk',
      photographer: 'Christina Morillo',
      src: {
        large2x: 'https://images.pexels.com/photos/1181605/office.jpeg?w=1920',
        medium: 'https://images.pexels.com/photos/1181605/office.jpeg?w=350',
      },
    },
  ],
}

const PEXELS_VIDEOS = {
  videos: [
    {
      id: 3129957,
      width: 3840,
      height: 2160,
      url: 'https://www.pexels.com/video/office-3129957/',
      duration: 12,
      image: 'https://images.pexels.com/videos/3129957/office.jpeg',
      user: { name: 'Pressmaster' },
      video_files: [
        { link: 'https://player.pexels.com/4k.mp4', quality: 'uhd', width: 3840, height: 2160 },
        { link: 'https://player.pexels.com/hd.mp4', quality: 'hd', width: 1920, height: 1080 },
        { link: 'https://player.pexels.com/sd.mp4', quality: 'sd', width: 960, height: 540 },
      ],
    },
  ],
}

describe('pexelsStock', () => {
  it('maps photos and videos into candidates, HD file preferred over 4K', async () => {
    const candidates = await pexelsStock.search(QUERY, {
      apiKey: 'key',
      fetchImpl: fetchReturning((url) =>
        url.includes('/videos/') ? PEXELS_VIDEOS : PEXELS_PHOTOS,
      ),
    })

    expect(candidates).toHaveLength(2)

    const video = candidates.find((candidate) => candidate.kind === 'video')
    expect(video?.sourceUrl).toBe('https://player.pexels.com/hd.mp4')
    // The smallest variant ≥426px wide rides along as the preview proxy.
    expect(video?.previewSourceUrl).toBe('https://player.pexels.com/sd.mp4')
    expect(video?.durationMs).toBe(12000)
    expect(video?.licence).toBe('Pexels License')

    const photo = candidates.find((candidate) => candidate.kind === 'image')
    expect(photo?.summary).toContain('Empty office')
    expect(photo?.attributionText).toContain('Christina Morillo')
  })

  it('maps a 429 to RateLimitError and a 500 to TransientProviderError', async () => {
    await expect(
      pexelsStock.search(QUERY, { apiKey: 'key', fetchImpl: fetchFailing(429) }),
    ).rejects.toBeInstanceOf(RateLimitError)
    await expect(
      pexelsStock.search(QUERY, { apiKey: 'key', fetchImpl: fetchFailing(500) }),
    ).rejects.toBeInstanceOf(TransientProviderError)
  })

  it('names Settings → Connections on a rejected key', async () => {
    await expect(
      pexelsStock.search(QUERY, { apiKey: 'bad', fetchImpl: fetchFailing(401) }),
    ).rejects.toBeInstanceOf(ValidationError)
  })

  it('refetches a photo and a video by id, and answers null when gone', async () => {
    const photo = await pexelsStock.refetch!(
      { id: '1181605', kind: 'image' },
      {
        apiKey: 'key',
        fetchImpl: fetchReturning((url) => {
          expect(url).toContain('/v1/photos/1181605')
          return PEXELS_PHOTOS.photos[0]!
        }),
      },
    )
    expect(photo?.sourceUrl).toBe('https://images.pexels.com/photos/1181605/office.jpeg?w=1920')

    const video = await pexelsStock.refetch!(
      { id: '3129957', kind: 'video' },
      {
        apiKey: 'key',
        fetchImpl: fetchReturning((url) => {
          expect(url).toContain('/videos/videos/3129957')
          return PEXELS_VIDEOS.videos[0]!
        }),
      },
    )
    expect(video?.sourceUrl).toBe('https://player.pexels.com/hd.mp4')
    expect(video?.durationMs).toBe(12000)

    await expect(
      pexelsStock.refetch!(
        { id: '404404', kind: 'image' },
        { apiKey: 'key', fetchImpl: fetchFailing(404) },
      ),
    ).resolves.toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Pixabay
// ---------------------------------------------------------------------------

const PIXABAY_IMAGES = {
  hits: [
    {
      id: 2557396,
      pageURL: 'https://pixabay.com/photos/office-2557396/',
      tags: 'office, empty, dusk',
      previewURL: 'https://cdn.pixabay.com/photo/office_150.jpg',
      webformatURL: 'https://cdn.pixabay.com/photo/office_640.jpg',
      largeImageURL: 'https://pixabay.com/get/office_1280.jpg',
      imageWidth: 4752,
      imageHeight: 3168,
    },
  ],
}

const PIXABAY_VIDEOS = {
  hits: [
    {
      id: 31377,
      pageURL: 'https://pixabay.com/videos/office-31377/',
      tags: 'office, timelapse',
      duration: 16,
      videos: {
        large: {
          url: 'https://cdn.pixabay.com/video/large.mp4',
          width: 1920,
          height: 1080,
          thumbnail: 'https://cdn.pixabay.com/video/large.jpg',
        },
        medium: {
          url: 'https://cdn.pixabay.com/video/medium.mp4',
          width: 1280,
          height: 720,
          thumbnail: 'https://cdn.pixabay.com/video/medium.jpg',
        },
        small: null,
      },
    },
  ],
}

describe('pixabayStock', () => {
  it('maps hits into candidates with the Pixabay licence', async () => {
    const candidates = await pixabayStock.search(QUERY, {
      apiKey: 'key',
      fetchImpl: fetchReturning((url) =>
        url.includes('/videos/') ? PIXABAY_VIDEOS : PIXABAY_IMAGES,
      ),
    })

    expect(candidates).toHaveLength(2)
    expect(candidates.every((candidate) => candidate.licence === 'Pixabay Content License')).toBe(
      true,
    )

    const video = candidates.find((candidate) => candidate.kind === 'video')
    expect(video?.sourceUrl).toBe('https://cdn.pixabay.com/video/large.mp4')
    expect(video?.previewSourceUrl).toBe('https://cdn.pixabay.com/video/medium.mp4')
    expect(video?.durationMs).toBe(16000)
  })

  it('keeps per_page at Pixabay’s floor of 3', async () => {
    const urls: string[] = []
    await pixabayStock.search(
      { ...QUERY, count: 2 },
      {
        apiKey: 'key',
        fetchImpl: fetchReturning((url) => {
          urls.push(url)
          return url.includes('/videos/') ? PIXABAY_VIDEOS : PIXABAY_IMAGES
        }),
      },
    )
    expect(urls.every((url) => /per_page=3/.test(url))).toBe(true)
  })

  it('refetches by id — the fresh signed URL Pixabay mints for a permanent id', async () => {
    const image = await pixabayStock.refetch!(
      { id: '2557396', kind: 'image' },
      {
        apiKey: 'key',
        fetchImpl: fetchReturning((url) => {
          expect(url).toContain('id=2557396')
          return PIXABAY_IMAGES
        }),
      },
    )
    expect(image?.sourceUrl).toBe('https://pixabay.com/get/office_1280.jpg')

    const video = await pixabayStock.refetch!(
      { id: '31377', kind: 'video' },
      { apiKey: 'key', fetchImpl: fetchReturning(() => PIXABAY_VIDEOS) },
    )
    expect(video?.sourceUrl).toBe('https://cdn.pixabay.com/video/large.mp4')
  })

  it('treats an id-lookup 400 as "gone" — Pixabay has no 404 for unknown ids', async () => {
    await expect(
      pixabayStock.refetch!(
        { id: '999999999', kind: 'image' },
        { apiKey: 'key', fetchImpl: fetchFailing(400, '[ERROR 400] "id" is invalid.') },
      ),
    ).resolves.toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Wikimedia Commons
// ---------------------------------------------------------------------------

const COMMONS_RESPONSE = {
  query: {
    pages: [
      {
        pageid: 82814494,
        title: 'File:Wirecard headquarters Aschheim 2019.jpg',
        imageinfo: [
          {
            url: 'https://upload.wikimedia.org/wikipedia/commons/wirecard-hq.jpg',
            descriptionurl: 'https://commons.wikimedia.org/wiki/File:Wirecard_hq.jpg',
            thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/wirecard-hq-640.jpg',
            width: 5472,
            height: 3648,
            extmetadata: {
              LicenseShortName: { value: 'CC BY-SA 4.0' },
              Artist: { value: '<a href="https://example.com">Leo Molatore</a>' },
              ImageDescription: { value: 'Wirecard <b>headquarters</b> in Aschheim' },
            },
          },
        ],
      },
      {
        pageid: 99,
        title: 'File:No imageinfo.jpg',
        imageinfo: null,
      },
    ],
  },
}

describe('wikimediaStock', () => {
  it('reports exactly the licence Commons states, with HTML stripped from credits', async () => {
    const candidates = await wikimediaStock.search(QUERY, {
      fetchImpl: fetchReturning(() => COMMONS_RESPONSE),
    })

    expect(candidates).toHaveLength(1)
    const [candidate] = candidates
    expect(candidate?.licence).toBe('CC BY-SA 4.0')
    expect(candidate?.attributionText).toBe('Leo Molatore')
    expect(candidate?.summary).toContain('Wirecard headquarters in Aschheim')
    expect(candidate?.summary).not.toContain('<b>')
  })

  it('says "verify at source" rather than guessing a missing licence', async () => {
    const stripped = {
      query: {
        pages: [
          {
            pageid: 1,
            title: 'File:Mystery.jpg',
            imageinfo: [{ url: 'https://upload.wikimedia.org/mystery.jpg' }],
          },
        ],
      },
    }
    const candidates = await wikimediaStock.search(QUERY, {
      fetchImpl: fetchReturning(() => stripped),
    })
    expect(candidates[0]?.licence).toBe('Unknown — verify at source')
  })
})

// ---------------------------------------------------------------------------
// fal FLUX
// ---------------------------------------------------------------------------

describe('falImageGen', () => {
  it('has no style channel, and the mock takes three', () => {
    expect(falImageGen.referenceLimits().styles).toBe(0)
    expect(mockImageGen.referenceLimits().styles).toBe(3)
  })

  it('folds the negative prompt into the prompt — FLUX has no negative input', async () => {
    let sentBody: Record<string, unknown> = {}
    const result = await falImageGen.generate(
      { prompt: '1995 trading floor', negativePrompt: 'modern screens', count: 2 },
      {
        apiKey: 'key',
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(
            JSON.stringify({
              images: [
                { url: 'https://fal.media/files/a.png', width: 1344, height: 768 },
                { url: 'https://fal.media/files/b.png', width: 1344, height: 768 },
              ],
            }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )

    expect(sentBody['prompt']).toBe('1995 trading floor. Avoid: modern screens.')
    expect(sentBody['num_images']).toBe(2)
    expect(result.images).toHaveLength(2)
    expect(result.estimatedCostUsd).toBeCloseTo(falImageGen.models[0]!.pricePerImage * 2)
  })

  it('folds the avoid list into one clean sentence (decision 287)', async () => {
    let sentPrompt = ''
    await falImageGen.generate(
      { prompt: 'A desk.', negativePrompt: 'no fax machine.', count: 1 },
      {
        apiKey: 'key',
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          sentPrompt = (JSON.parse(String(init?.body)) as { prompt: string }).prompt
          return new Response(
            JSON.stringify({
              images: [{ url: 'https://fal.media/files/a.png', width: 1344, height: 768 }],
            }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )

    expect(sentPrompt).toBe('A desk. Avoid: no fax machine.')
  })

  it('runs the routed FLUX variant at its own endpoint and price (decision 208)', async () => {
    let calledUrl = ''
    const result = await falImageGen.generate(
      { prompt: '1995 trading floor', count: 1, model: 'fal-ai/flux/schnell' },
      {
        apiKey: 'key',
        fetchImpl: (async (url: string | URL | Request) => {
          calledUrl = String(url)
          return new Response(
            JSON.stringify({ images: [{ url: 'https://fal.media/files/a.png' }] }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )

    expect(calledUrl).toBe('https://fal.run/fal-ai/flux/schnell')
    expect(result.estimatedCostUsd).toBeCloseTo(
      falImageGen.models.find((model) => model.id === 'fal-ai/flux/schnell')!.pricePerImage,
    )
  })

  it('routes a still with one reference photo to Kontext with image_url (decision 253)', async () => {
    let calledUrl = ''
    let sentBody: Record<string, unknown> = {}
    const result = await falImageGen.generate(
      {
        prompt: 'Emad Mostaque, the person in the reference photo, at a desk',
        count: 2,
        model: 'fal-ai/flux/dev',
        references: [
          { name: 'Emad Mostaque', kind: 'character', mimeType: 'image/jpeg', data: 'QUJD' },
        ],
        referenceUrls: ['https://r2.example/cast/emad.jpg?signed'],
      },
      {
        apiKey: 'key',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          calledUrl = String(url)
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(
            JSON.stringify({
              images: [
                { url: 'https://fal.media/files/a.png', width: 1344, height: 768 },
                { url: 'https://fal.media/files/b.png', width: 1344, height: 768 },
              ],
            }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )
    expect(calledUrl).toBe(`https://fal.run/${FAL_REFERENCE_MODELS.single.id}`)
    expect(sentBody['image_url']).toBe('https://r2.example/cast/emad.jpg?signed')
    expect(sentBody['image_urls']).toBeUndefined()
    expect(sentBody['num_images']).toBe(2)
    expect(result.estimatedCostUsd).toBeCloseTo(FAL_REFERENCE_MODELS.single.pricePerImage * 2)
  })

  it('routes two reference photos to the multi-reference Kontext endpoint', async () => {
    let calledUrl = ''
    let sentBody: Record<string, unknown> = {}
    await falImageGen.generate(
      {
        prompt: 'two founders in a corridor',
        count: 1,
        referenceUrls: ['https://r2.example/a.jpg', 'https://r2.example/b.jpg'],
      },
      {
        apiKey: 'key',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          calledUrl = String(url)
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(
            JSON.stringify({ images: [{ url: 'https://fal.media/files/a.png' }] }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )
    expect(calledUrl).toBe(`https://fal.run/${FAL_REFERENCE_MODELS.multi.id}`)
    expect(sentBody['image_urls']).toEqual(['https://r2.example/a.jpg', 'https://r2.example/b.jpg'])
  })

  it("fal sends its images in the caller's order", async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({
        url: String(url),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      })
      return new Response(JSON.stringify({ images: [{ url: 'https://fal.media/files/a.png' }] }), {
        status: 200,
      })
    }) as typeof fetch
    await falImageGen.generate(
      {
        prompt: 'edit it',
        count: 1,
        model: 'fal-ai/flux/dev',
        referenceUrls: ['https://x/base', 'https://x/face'],
      },
      { apiKey: 'key', fetchImpl },
    )
    expect(seen[0]!.url).toBe(`https://fal.run/${FAL_REFERENCE_MODELS.multi.id}`)
    expect(seen[0]!.body['image_urls']).toEqual(['https://x/base', 'https://x/face'])

    await falImageGen.generate(
      {
        prompt: 'edit it',
        count: 1,
        model: 'fal-ai/flux/dev',
        referenceUrls: ['https://x/base'],
      },
      { apiKey: 'key', fetchImpl },
    )
    expect(seen[1]!.url).toBe(`https://fal.run/${FAL_REFERENCE_MODELS.single.id}`)
    expect(seen[1]!.body['image_url']).toBe('https://x/base')
  })

  it('asks every fal dialect for a square frame when the request is a portrait', async () => {
    const seen: Record<string, unknown>[] = []
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(JSON.stringify({ images: [{ url: 'https://fal.media/a.png' }] }), {
        status: 200,
      })
    }) as typeof fetch
    const square = { prompt: 'A character sheet', count: 1, aspect: '1:1' as const }
    const plain = await falImageGen.generate(
      { ...square, model: 'fal-ai/flux/dev' },
      { apiKey: 'key', fetchImpl },
    )
    await falImageGen.generate(
      { ...square, model: 'fal-ai/flux-2', referenceUrls: ['https://x/face'] },
      { apiKey: 'key', fetchImpl },
    )
    await falImageGen.generate(
      { ...square, model: 'fal-ai/flux/dev', referenceUrls: ['https://x/face'] },
      { apiKey: 'key', fetchImpl },
    )
    expect(seen[0]!['image_size']).toBe('square_hd')
    expect(seen[1]!['image_size']).toBe('square_hd')
    expect(seen[2]!['aspect_ratio']).toBe('1:1')
    // No size in the reply: the fallback is square too.
    expect(plain.images[0]).toMatchObject({ width: 1024, height: 1024 })
  })

  it('keeps FLUX.2 in its own family: references go to flux-2/edit, not Kontext', async () => {
    let calledUrl = ''
    let sentBody: Record<string, unknown> = {}
    const result = await falImageGen.generate(
      {
        prompt: 'Emad Mostaque, the person in the reference photo, at a desk',
        count: 2,
        model: 'fal-ai/flux-2',
        referenceUrls: ['https://r2.example/cast/emad.jpg?signed'],
      },
      {
        apiKey: 'key',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          calledUrl = String(url)
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(
            JSON.stringify({
              images: [
                { url: 'https://fal.media/files/a.png' },
                { url: 'https://fal.media/b.png' },
              ],
            }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )
    expect(calledUrl).toBe('https://fal.run/fal-ai/flux-2/edit')
    // One array field whether there is one reference or several, and the FLUX
    // dialect: image_size, never Kontext's aspect_ratio.
    expect(sentBody['image_urls']).toEqual(['https://r2.example/cast/emad.jpg?signed'])
    expect(sentBody['image_url']).toBeUndefined()
    expect(sentBody['image_size']).toBe('landscape_16_9')
    expect(sentBody['aspect_ratio']).toBeUndefined()
    expect(result.estimatedCostUsd).toBeCloseTo(FAL_REFERENCE_MODELS.flux2.pricePerImage * 2)
  })

  /**
   * A set sheet (decision 297) asks for '4K' so its four panels cut large.
   * fal's image_size endpoints take a width and height up to 2048 (checked
   * against the flux-2/edit and flux/dev OpenAPI schemas, 2026-10-13), so a
   * 2K or 4K request becomes the largest 16:9 frame they allow; Kontext takes
   * only an aspect ratio and keeps its own size.
   */
  it('sends the largest 16:9 frame an image_size endpoint allows for a 2K or 4K request', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return new Response(
        JSON.stringify({
          images: [{ url: 'https://fal.media/files/a.png', width: 2048, height: 1152 }],
        }),
        { status: 200 },
      )
    }) as typeof fetch
    const sheet = { prompt: 'a room from four sides', count: 1, size: '4K' as const }

    await falImageGen.generate(
      { ...sheet, model: 'fal-ai/flux-2', referenceUrls: ['https://r2.example/plate.png'] },
      { apiKey: 'key', fetchImpl },
    )
    expect(bodies[0]!['image_size']).toEqual({ width: 2048, height: 1152 })

    await falImageGen.generate({ ...sheet, model: 'fal-ai/flux/dev' }, { apiKey: 'key', fetchImpl })
    expect(bodies[1]!['image_size']).toEqual({ width: 2048, height: 1152 })

    await falImageGen.generate(
      { ...sheet, model: 'fal-ai/flux/dev', referenceUrls: ['https://r2.example/plate.png'] },
      { apiKey: 'key', fetchImpl },
    )
    expect(bodies[2]!['aspect_ratio']).toBe('16:9')
    expect(bodies[2]!['image_size']).toBeUndefined()

    // A 1K still keeps the preset the render pipeline scales from.
    await falImageGen.generate(
      { ...sheet, size: '1K', model: 'fal-ai/flux/dev' },
      { apiKey: 'key', fetchImpl },
    )
    expect(bodies[3]!['image_size']).toBe('landscape_16_9')
  })

  it('sends several FLUX.2 references to the same endpoint, in one array', async () => {
    let calledUrl = ''
    let sentBody: Record<string, unknown> = {}
    await falImageGen.generate(
      {
        prompt: 'two founders in a corridor',
        count: 1,
        model: 'fal-ai/flux-2',
        referenceUrls: ['https://r2.example/a.jpg', 'https://r2.example/b.jpg'],
      },
      {
        apiKey: 'key',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          calledUrl = String(url)
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(
            JSON.stringify({ images: [{ url: 'https://fal.media/files/a.png' }] }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )
    expect(calledUrl).toBe('https://fal.run/fal-ai/flux-2/edit')
    expect(sentBody['image_urls']).toEqual(['https://r2.example/a.jpg', 'https://r2.example/b.jpg'])
  })

  /**
   * The ledger reserves before the call, so the estimate has to name the
   * endpoint that will be billed. Quoting the routed model under-reserved by
   * two to four times every time a still showed a cast member.
   */
  it('declares the endpoint a reference call will be billed at, before calling', () => {
    expect(falImageGen.referenceRoute?.('fal-ai/flux-2', 0)).toBeNull()
    expect(falImageGen.referenceRoute?.('fal-ai/flux-2', 1)).toMatchObject({
      id: 'fal-ai/flux-2/edit',
      pricePerImage: FAL_REFERENCE_MODELS.flux2.pricePerImage,
    })
    expect(falImageGen.referenceRoute?.('fal-ai/flux/dev', 1)).toMatchObject({
      id: FAL_REFERENCE_MODELS.single.id,
    })
    expect(falImageGen.referenceRoute?.('fal-ai/flux/dev', 3)).toMatchObject({
      id: FAL_REFERENCE_MODELS.multi.id,
    })
    // What it declares is what it calls.
    expect(falImageGen.referenceRoute?.('fal-ai/flux-2', 2)?.id).toBe('fal-ai/flux-2/edit')
  })

  /**
   * fal bills FLUX per megapixel, rounded up to whole ones of 1024 by 1024
   * (decision 552): the 1K frames are one, the 2K/4K frames up to four.
   */
  it.each([
    ['fal-ai/flux/dev', 0.03, 0.1],
    ['fal-ai/flux/krea', 0.03, 0.1],
    ['fal-ai/flux/schnell', 0.01, 0.02],
    ['fal-ai/flux-pro/v1.1', 0.04, 0.16],
    ['fal-ai/flux-2', 0.02, 0.05],
  ] as const)('prices %s at %s for 1K and %s for 2K or 4K', (id, small, large) => {
    expect(imageGenPrice(falImageGen, 1, id, '1K')).toBeCloseTo(small)
    expect(imageGenPrice(falImageGen, 1, id, '2K')).toBeCloseTo(large)
    expect(imageGenPrice(falImageGen, 1, id, '4K')).toBeCloseTo(large)
    expect(imageGenPrice(falImageGen, 1, id)).toBeCloseTo(small)
  })

  it('prices FLUX.2 edit by its references and its size: $0.012 a megapixel in and out', () => {
    const price = (refs: number, size?: '1K' | '4K') =>
      falImageGen.referenceRoute?.('fal-ai/flux-2', refs, size)?.pricePerImage
    expect(price(1)).toBeCloseTo(0.03) // 2 MP, $0.024
    expect(price(5)).toBeCloseTo(0.08) // 6 MP, $0.072
    expect(price(1, '4K')).toBeCloseTo(0.06) // 5 MP, $0.06
    expect(price(5, '4K')).toBeCloseTo(0.11) // 9 MP, $0.108
    // Kontext is a flat price per image whatever is asked.
    expect(falImageGen.referenceRoute?.('fal-ai/flux/dev', 1, '4K')?.pricePerImage).toBe(0.04)
  })

  it('records a 4K call at the 4K price, not the 1K one', async () => {
    const result = await falImageGen.generate(
      { prompt: 'x', count: 1, model: 'fal-ai/flux/dev', size: '4K' },
      {
        apiKey: 'k',
        fetchImpl: (async () =>
          new Response(JSON.stringify({ images: [{ url: 'https://x/1.png' }] }), {
            status: 200,
          })) as typeof fetch,
      },
    )
    expect(result.estimatedCostUsd).toBeCloseTo(0.1)
  })

  it('offers exactly the schema-checked FLUX variants — the list is a promise', () => {
    // Every id here was verified against fal's OpenAPI schema for this
    // adapter's contract (prompt + image_size + num_images → images[]).
    // Pinned so an id cannot drift in without that check being redone.
    expect(falImageGen.models.map((model) => model.id)).toEqual([
      'fal-ai/flux/dev',
      'fal-ai/flux/schnell',
      'fal-ai/flux-pro/v1.1',
      'fal-ai/flux-2',
      'fal-ai/flux/krea',
      'fal-ai/imagen3',
    ])
  })

  it('speaks the Imagen dialect on fal: aspect_ratio and a REAL negative_prompt (decision 212)', async () => {
    let calledUrl = ''
    let sentBody: Record<string, unknown> = {}
    const result = await falImageGen.generate(
      {
        prompt: '1995 trading floor',
        negativePrompt: 'modern screens',
        count: 2,
        model: 'fal-ai/imagen3',
      },
      {
        apiKey: 'key',
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          calledUrl = String(url)
          sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>
          return new Response(
            JSON.stringify({
              images: [
                { url: 'https://fal.media/files/a.png' },
                { url: 'https://fal.media/b.png' },
              ],
            }),
            { status: 200 },
          )
        }) as typeof fetch,
      },
    )

    expect(calledUrl).toBe('https://fal.run/fal-ai/imagen3')
    // The negative prompt travels as itself — not folded into the prompt.
    expect(sentBody['prompt']).toBe('1995 trading floor')
    expect(sentBody['negative_prompt']).toBe('modern screens')
    expect(sentBody['aspect_ratio']).toBe('16:9')
    expect(sentBody['num_images']).toBe(2)
    expect(sentBody['image_size']).toBeUndefined()
    // Imagen's 16:9 dimensions fill in where fal omits them.
    expect(result.images[0]).toEqual({
      url: 'https://fal.media/files/a.png',
      width: 1408,
      height: 768,
    })
    expect(result.estimatedCostUsd).toBeCloseTo(
      falImageGen.models.find((model) => model.id === 'fal-ai/imagen3')!.pricePerImage * 2,
    )
  })

  it('refuses a model it does not list before any call is made', async () => {
    await expect(
      falImageGen.generate(
        { prompt: '1995 trading floor', count: 1, model: 'fal-ai/some-other-thing' },
        {
          apiKey: 'key',
          fetchImpl: (async () => {
            throw new Error('must not be called')
          }) as typeof fetch,
        },
      ),
    ).rejects.toThrow(/modelRouting\.stills/)
  })

  it('verifyKey accepts a 405 (wrong method, valid key) and rejects a 401', async () => {
    await expect(
      falImageGen.verifyKey('good', { fetchImpl: fetchFailing(405) }),
    ).resolves.toBeUndefined()
    await expect(
      falImageGen.verifyKey('bad', { fetchImpl: fetchFailing(401) }),
    ).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('fal dialects (decision 288)', () => {
  function captureFal() {
    const calls: { url: string; body: Record<string, unknown> }[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> })
      return new Response(JSON.stringify({ images: [{ url: 'https://fal.media/x.png' }] }), {
        status: 200,
      })
    }) as typeof fetch
    return { calls, fetchImpl }
  }

  it('speaks aspect to a live aspect endpoint, folding the negative prompt in', async () => {
    const { calls, fetchImpl } = captureFal()
    const adapter = createFalImageGen([
      ...FAL_MODELS,
      { id: 'fal-ai/new-model', label: 'New', pricePerImage: 0.05, dialect: 'aspect' },
    ])
    await adapter.generate(
      { prompt: 'a vault', negativePrompt: 'text', count: 2, model: 'fal-ai/new-model' },
      { apiKey: 'k', fetchImpl },
    )
    expect(calls[0]!.url).toBe('https://fal.run/fal-ai/new-model')
    expect(calls[0]!.body).toEqual({
      prompt: 'a vault. Avoid: text.',
      aspect_ratio: '16:9',
      num_images: 2,
    })
  })

  it('keeps Imagen 3 on its real negative prompt field', async () => {
    const { calls, fetchImpl } = captureFal()
    await falImageGen.generate(
      { prompt: 'a vault', negativePrompt: 'text', count: 1, model: 'fal-ai/imagen3' },
      { apiKey: 'k', fetchImpl },
    )
    expect(calls[0]!.body).toEqual({
      prompt: 'a vault',
      negative_prompt: 'text',
      aspect_ratio: '16:9',
      num_images: 1,
    })
  })

  it('keeps FLUX on image_size', async () => {
    const { calls, fetchImpl } = captureFal()
    await falImageGen.generate(
      { prompt: 'a vault', count: 1, model: 'fal-ai/flux/dev' },
      { apiKey: 'k', fetchImpl },
    )
    expect(calls[0]!.body.image_size).toBe('landscape_16_9')
  })
})
