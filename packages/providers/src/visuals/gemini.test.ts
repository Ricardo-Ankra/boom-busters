import { ContentPolicyError, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it, vi } from 'vitest'
import { falImageGen } from './fal'
import {
  GEMINI_IMAGE_MODELS,
  createGeminiImageGen,
  geminiImageGen,
  geminiStillBody,
  readGeminiStill,
  referenceLabel,
} from './gemini'
import { GEMINI_BATCH_PRICE_FACTOR } from './gemini-batch-models'
import { imageGenPrice, stillBatchPrice } from './types'

/**
 * Against a recorded response shape, like every adapter test: the JSON is
 * the REST `generateContent` reply for an image request, trimmed. Gemini
 * hands bytes back inline, so the adapter's contract is data: URLs — nothing
 * to download, nothing that can expire.
 */

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUg=='

const IMAGE_REPLY = {
  candidates: [
    {
      content: {
        parts: [
          { text: 'Here is the image.' },
          { inlineData: { mimeType: 'image/png', data: PNG_BASE64 } },
        ],
      },
    },
  ],
}

function fetchRecording(calls: { url: string; body: unknown }[], reply: unknown): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? 'null')) })
    return new Response(JSON.stringify(reply), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
}

describe('geminiImageGen', () => {
  it('generates N variants as N calls and returns inline bytes as data: URLs', async () => {
    const calls: { url: string; body: unknown }[] = []
    const result = await geminiImageGen.generate(
      { prompt: 'A deserted trading floor at dawn', count: 2 },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )

    expect(calls).toHaveLength(2)
    expect(calls[0]?.url).toContain('gemini-2.5-flash-image:generateContent')
    expect(result.images).toHaveLength(2)
    expect(result.images[0]?.url).toBe(`data:image/png;base64,${PNG_BASE64}`)
    expect(result.estimatedCostUsd).toBeCloseTo(geminiImageGen.models[0]!.pricePerImage * 2)
  })

  it('calls the routed model, at its own price (decision 208)', async () => {
    const calls: { url: string; body: unknown }[] = []
    const result = await geminiImageGen.generate(
      { prompt: 'A deserted trading floor at dawn', count: 1, model: 'gemini-3-pro-image' },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )

    expect(calls[0]?.url).toContain('gemini-3-pro-image:generateContent')
    expect(result.estimatedCostUsd).toBeCloseTo(
      geminiImageGen.models.find((model) => model.id === 'gemini-3-pro-image')!.pricePerImage,
    )
  })

  it('offers only Gemini-family ids the key actually serves (decision 211)', () => {
    // ListModels for this API serves NO imagen-* model — the ids 404 on
    // :predict. Pinned so an id cannot join without that check being redone.
    expect(geminiImageGen.models.map((model) => model.id)).toEqual([
      'gemini-2.5-flash-image',
      'gemini-3.1-flash-image',
      'gemini-3-pro-image',
      'gemini-nano-banana-3',
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-lite-image',
    ])
  })

  it('refuses a model it does not list before any call is made', async () => {
    const calls: { url: string; body: unknown }[] = []
    await expect(
      geminiImageGen.generate(
        { prompt: 'A deserted trading floor at dawn', count: 1, model: 'imagen-nope' },
        { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
      ),
    ).rejects.toThrow(/modelRouting\.stills/)
    // Refused before the purchase, not after it.
    expect(calls).toHaveLength(0)
  })

  it('asks for 16:9 and folds the negative prompt in, since the API has none', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'An empty office', negativePrompt: 'text, watermarks', count: 1 },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )

    const body = calls[0]?.body as {
      contents: { parts: { text: string }[] }[]
      generationConfig: { imageConfig: { aspectRatio: string } }
    }
    expect(body.contents[0]?.parts[0]?.text).toBe('An empty office. Avoid: text, watermarks.')
    expect(body.generationConfig.imageConfig.aspectRatio).toBe('16:9')
  })

  it('asks for a square frame when the request is a portrait', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'A character sheet', count: 1, aspect: '1:1' },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const body = calls[0]?.body as { generationConfig: { imageConfig: { aspectRatio: string } } }
    expect(body.generationConfig.imageConfig.aspectRatio).toBe('1:1')
  })

  it('folds the avoid list into one clean sentence (decision 287)', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'A desk.', negativePrompt: 'no fax machine.', count: 1 },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )

    const body = calls[0]?.body as { contents: { parts: { text: string }[] }[] }
    expect(body.contents[0]?.parts[0]?.text).toBe('A desk. Avoid: no fax machine.')
  })

  it('sends each reference photo after a line naming its role, ahead of the prompt (decisions 253, 273)', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      {
        prompt: 'Emad Mostaque, the person in the reference photo, at a desk',
        count: 1,
        references: [
          {
            name: 'Emad Mostaque',
            kind: 'character',
            mimeType: 'image/jpeg' as const,
            data: 'QUJD',
          },
        ],
      },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const parts = (calls[0]?.body as { contents: { parts: Record<string, unknown>[] }[] })
      .contents[0]!.parts
    expect(parts[0]).toEqual({
      text:
        'Reference image 1 of 1: Emad Mostaque. Use it for the likeness only; ' +
        'pose, clothing and framing come from the text.',
    })
    expect(parts[1]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } })
    expect(parts[2]).toEqual({
      text: 'Emad Mostaque, the person in the reference photo, at a desk',
    })
  })

  it("labels a set plate for the room's furniture, materials and light (decisions 273, 275)", async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      {
        prompt: 'x',
        count: 1,
        model: 'gemini-3.1-flash-image',
        references: [
          { name: 'The boardroom', kind: 'object', mimeType: 'image/png', data: 'UExU' },
          {
            name: 'Emad Mostaque',
            kind: 'character',
            mimeType: 'image/jpeg' as const,
            data: 'QUJD',
          },
        ],
      },
      { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const parts = (calls[0]?.body as { contents: { parts: Record<string, unknown>[] }[] })
      .contents[0]!.parts
    // People first whatever order they arrived in, each image after its label.
    expect(parts[0]).toEqual({
      text:
        'Reference image 1 of 2: Emad Mostaque. Use it for the likeness only; ' +
        'pose, clothing and framing come from the text.',
    })
    expect(parts[2]).toEqual({
      text: "Reference image 2 of 2: The boardroom. Use it for the room's furniture, materials and light.",
    })
    expect(parts[3]).toEqual({ inlineData: { mimeType: 'image/png', data: 'UExU' } })
  })

  it('refuses more than three references before spending anything', async () => {
    const calls: { url: string; body: unknown }[] = []
    const four = Array.from(
      { length: geminiImageGen.referenceLimits().characters + 1 },
      (_, i) => ({
        name: `Person ${i}`,
        kind: 'character' as const,
        mimeType: 'image/jpeg' as const,
        data: 'QUJD',
      }),
    )
    await expect(
      geminiImageGen.generate(
        { prompt: 'a boardroom', count: 1, references: four },
        { apiKey: 'key', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
      ),
    ).rejects.toThrow(ValidationError)
    expect(calls).toHaveLength(0)
  })

  it('reports a 200 with prose but no image as a policy refusal (decision 252)', async () => {
    const refusal = { candidates: [{ content: { parts: [{ text: 'I cannot draw that.' }] } }] }
    const attempt = geminiImageGen.generate(
      { prompt: 'x', count: 1 },
      { apiKey: 'key', fetchImpl: fetchRecording([], refusal) },
    )
    await expect(attempt).rejects.toBeInstanceOf(ContentPolicyError)
    await expect(attempt).rejects.toThrow(/no image/)
  })

  it('reports a blocked prompt with no candidates as a policy refusal, naming the reason', async () => {
    const blocked = { promptFeedback: { blockReason: 'SAFETY' }, candidates: [] }
    const attempt = geminiImageGen.generate(
      { prompt: 'x', count: 1 },
      { apiKey: 'key', fetchImpl: fetchRecording([], blocked) },
    )
    await expect(attempt).rejects.toBeInstanceOf(ContentPolicyError)
    await expect(attempt).rejects.toThrow(/SAFETY/)
  })

  it('verifies the key against the model card without buying anything', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.verifyKey('key', {
      fetchImpl: fetchRecording(calls, { name: 'models/gemini-2.5-flash-image' }),
    })
    expect(calls[0]?.url).toMatch(/models\/gemini-2\.5-flash-image$/)

    const rejecting = (async () => new Response('{}', { status: 400 })) as typeof fetch
    await expect(geminiImageGen.verifyKey('bad', { fetchImpl: rejecting })).rejects.toThrow()
  })
})

describe('referenceLimits', () => {
  it('reads the documented budget for each model', () => {
    expect(geminiImageGen.referenceLimits('gemini-3.1-flash-image')).toEqual({
      characters: 4,
      objects: 10,
      styles: 1,
    })
    expect(geminiImageGen.referenceLimits('gemini-3-pro-image')).toEqual({
      characters: 5,
      objects: 6,
      styles: 3,
    })
    expect(geminiImageGen.referenceLimits('gemini-nano-banana-3')).toEqual({
      characters: 4,
      objects: 10,
      styles: 1,
    })
    expect(geminiImageGen.referenceLimits('gemini-nano-banana-2.1')).toEqual({
      characters: 4,
      objects: 10,
      styles: 1,
    })
  })

  // An undocumented model gets the app's own policy, never a zero. A zero
  // refused nothing (every reference is a flat inline part, so there is no
  // object channel to close) and instead silently dropped every set plate.
  it("gives the model Google does not document the app's own policy budget", () => {
    expect(geminiImageGen.referenceLimits('gemini-2.5-flash-image')).toEqual({
      characters: 3,
      objects: 2,
      styles: 0,
    })
  })

  // The same answer fal gives for the same question, so a project's sets do
  // not depend on which generator it happens to be routed at.
  it('matches fal, which publishes no per-model figures either', () => {
    expect(geminiImageGen.referenceLimits('gemini-2.5-flash-image')).toEqual(
      falImageGen.referenceLimits(),
    )
  })

  it('defaults to the first model when none is named', () => {
    expect(geminiImageGen.referenceLimits()).toEqual(
      geminiImageGen.referenceLimits(geminiImageGen.models[0]!.id),
    )
  })
})

describe('style references', () => {
  const style = (n: number) => ({
    name: `thumb${n}`,
    kind: 'style' as const,
    mimeType: 'image/jpeg' as const,
    data: `S${n}`,
  })
  const LABEL_TAIL =
    'Use it for the look only: palette, light and finish. Never copy its subject or its layout.'

  it('reports three styles for Pro, one for Flash 3.1 and Nano Banana 3, none for 2.5 Flash', () => {
    expect(geminiImageGen.referenceLimits('gemini-3-pro-image').styles).toBe(3)
    expect(geminiImageGen.referenceLimits('gemini-3.1-flash-image').styles).toBe(1)
    expect(geminiImageGen.referenceLimits('gemini-nano-banana-3').styles).toBe(1)
    expect(geminiImageGen.referenceLimits('gemini-2.5-flash-image').styles).toBe(0)
  })

  it('labels a drawing style reference for the drawing style only', () => {
    expect(
      referenceLabel(
        { name: "the channel's style picture", kind: 'style', styleFor: 'drawing' },
        3,
        3,
      ),
    ).toBe(
      "Reference image 3 of 3: the channel's style picture. Use it for the drawing style only: line, colour, shading, texture, light and finish. Never copy its room, objects or layout.",
    )
  })

  it('keeps the thumbnail style label when no styleFor is set', () => {
    expect(referenceLabel({ name: 'thumb1', kind: 'style' }, 1, 2)).toBe(
      `Reference image 1 of 2: thumb1. ${LABEL_TAIL}`,
    )
  })

  it('sends one drawing style reference to Flash, after characters and objects', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      {
        prompt: 'A still',
        count: 1,
        model: 'gemini-3.1-flash-image',
        references: [
          { name: 'Pic', kind: 'style', styleFor: 'drawing', mimeType: 'image/png', data: 'STY' },
          { name: 'Room', kind: 'object', mimeType: 'image/jpeg', data: 'OBJ' },
          { name: 'Emad', kind: 'character', mimeType: 'image/jpeg', data: 'CHR' },
        ],
      },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const parts = (calls[0]?.body as { contents: { parts: Record<string, unknown>[] }[] })
      .contents[0]!.parts
    expect(parts.filter((part) => 'inlineData' in part).map((part) => part.inlineData)).toEqual([
      { mimeType: 'image/jpeg', data: 'CHR' },
      { mimeType: 'image/jpeg', data: 'OBJ' },
      { mimeType: 'image/png', data: 'STY' },
    ])
  })

  it('refuses two style references on Flash 3.1', async () => {
    const fetchImpl = vi.fn()
    await expect(
      geminiImageGen.generate(
        {
          prompt: 'x',
          count: 1,
          model: 'gemini-3.1-flash-image',
          references: [style(1), style(2)],
        },
        { apiKey: 'k', fetchImpl },
      ),
    ).rejects.toThrow(/at most 1 style references/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sends style references last, each with its label', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      {
        prompt: 'A thumbnail',
        count: 1,
        model: 'gemini-3-pro-image',
        references: [
          style(1),
          { name: 'Room', kind: 'object', mimeType: 'image/jpeg', data: 'OBJ' },
          { name: 'Emad', kind: 'character', mimeType: 'image/jpeg', data: 'CHR' },
          style(2),
        ],
      },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const parts = (calls[0]?.body as { contents: { parts: Record<string, unknown>[] }[] })
      .contents[0]!.parts
    expect(parts.map((part) => ('inlineData' in part ? 'image' : 'text'))).toEqual([
      'text',
      'image',
      'text',
      'image',
      'text',
      'image',
      'text',
      'image',
      'text',
    ])
    expect(parts.filter((part) => 'inlineData' in part).map((part) => part.inlineData)).toEqual([
      { mimeType: 'image/jpeg', data: 'CHR' },
      { mimeType: 'image/jpeg', data: 'OBJ' },
      { mimeType: 'image/jpeg', data: 'S1' },
      { mimeType: 'image/jpeg', data: 'S2' },
    ])
    expect(parts[4]).toEqual({ text: `Reference image 3 of 4: thumb1. ${LABEL_TAIL}` })
    expect(parts[6]).toEqual({ text: `Reference image 4 of 4: thumb2. ${LABEL_TAIL}` })
    expect(parts[8]).toEqual({ text: 'A thumbnail' })
  })

  it('refuses a style reference on a model with no style channel', async () => {
    const fetchImpl = vi.fn()
    await expect(
      geminiImageGen.generate(
        {
          prompt: 'x',
          count: 1,
          model: 'gemini-2.5-flash-image',
          references: [style(1)],
        },
        { apiKey: 'k', fetchImpl },
      ),
    ).rejects.toThrow(
      'Gemini 2.5 Flash Image takes no style references. Route thumbnails at Gemini 3 Pro Image, or switch the references off.',
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refuses a fourth style reference on Pro', async () => {
    const fetchImpl = vi.fn()
    await expect(
      geminiImageGen.generate(
        {
          prompt: 'x',
          count: 1,
          model: 'gemini-3-pro-image',
          references: [1, 2, 3, 4].map(style),
        },
        { apiKey: 'k', fetchImpl },
      ),
    ).rejects.toThrow(
      'Gemini 3 Pro Image takes at most 3 style references; this request carries 4.',
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('refusing more references than the model takes', () => {
  const ref = (kind: 'character' | 'object', n: number) => ({
    name: `r${n}`,
    kind,
    mimeType: 'image/jpeg' as const,
    data: 'AAAA',
  })

  it('refuses a fifth person on the model that takes four, before spending', async () => {
    const fetchImpl = vi.fn()
    await expect(
      geminiImageGen.generate(
        {
          prompt: 'x',
          count: 1,
          model: 'gemini-3.1-flash-image',
          references: [1, 2, 3, 4, 5].map((n) => ref('character', n)),
        },
        { apiKey: 'k', fetchImpl },
      ),
    ).rejects.toThrow(/at most 4 reference photographs of people/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  // 2.5 used to refuse every plate, which is what made a set silently inert on
  // it. It now takes the app's policy budget, so the refusal starts one past it.
  it('carries a set plate on the undocumented model, and refuses a third', async () => {
    const ok = vi.fn(fetchRecording([], IMAGE_REPLY))
    await geminiImageGen.generate(
      {
        prompt: 'x',
        count: 1,
        model: 'gemini-2.5-flash-image',
        references: [ref('object', 1), ref('object', 2)],
      },
      { apiKey: 'k', fetchImpl: ok },
    )
    expect(ok).toHaveBeenCalled()

    const tooMany = vi.fn()
    await expect(
      geminiImageGen.generate(
        {
          prompt: 'x',
          count: 1,
          model: 'gemini-2.5-flash-image',
          references: [1, 2, 3].map((n) => ref('object', n)),
        },
        { apiKey: 'k', fetchImpl: tooMany },
      ),
    ).rejects.toThrow(/at most 2 set plates/)
    expect(tooMany).not.toHaveBeenCalled()
  })

  it('accepts people and plates together inside both budgets', async () => {
    const fetchImpl = vi.fn(fetchRecording([], IMAGE_REPLY))
    await geminiImageGen.generate(
      {
        prompt: 'x',
        count: 1,
        model: 'gemini-3.1-flash-image',
        references: [ref('character', 1), ref('character', 2), ref('object', 3)],
      },
      { apiKey: 'k', fetchImpl },
    )
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))
    // Three labelled images and the prompt.
    expect(body.contents[0].parts).toHaveLength(7)
  })
})

describe('Gemini 3 options (decision 275)', () => {
  const bodyOf = (calls: { body: unknown }[]) =>
    calls[0]!.body as { generationConfig: Record<string, unknown> }

  it('asks 3.1 Flash for the size and for high reasoning', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-3.1-flash-image', size: '1K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    expect(bodyOf(calls).generationConfig).toEqual({
      imageConfig: { aspectRatio: '16:9', imageSize: '1K' },
      thinkingConfig: { thinkingLevel: 'HIGH' },
    })
  })

  it('asks 3 Pro for the size and never for reasoning, which it rejects', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-3-pro-image', size: '4K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    expect(bodyOf(calls).generationConfig).toEqual({
      imageConfig: { aspectRatio: '16:9', imageSize: '4K' },
    })
  })

  it('sends 2.5 Flash neither, since it takes neither', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-2.5-flash-image', size: '1K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    expect(bodyOf(calls).generationConfig).toEqual({ imageConfig: { aspectRatio: '16:9' } })
  })

  it('prices a batched still at the batch factor, and only where a batch can run', () => {
    expect(stillBatchPrice(geminiImageGen, 2, 'gemini-3.1-flash-image')).toBeCloseTo(
      0.07 * GEMINI_BATCH_PRICE_FACTOR * 2,
    )
    expect(stillBatchPrice(falImageGen, 1, 'fal-ai/flux/dev')).toBeNull()
    expect(
      stillBatchPrice(
        { ...geminiImageGen, supportsBatch: () => false },
        1,
        'gemini-3.1-flash-image',
      ),
    ).toBeNull()
  })

  // A refused request with imageSize '9K' listed 1K, 2K, 4K, 8K as its sizes
  // (2026-12-21). Its thinking config is unproven without a paid call, so it
  // gets Google's default level (decision 551).
  it('asks Nano Banana 3 for the size and leaves its reasoning at the default', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-nano-banana-3', size: '2K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    expect(calls[0]?.url).toContain('gemini-nano-banana-3:generateContent')
    expect(bodyOf(calls).generationConfig).toEqual({
      imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
    })
  })

  it('asks Nano Banana 2.1 for the size, and Flash Lite Image for none', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-nano-banana-2.1', size: '4K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-3.1-flash-lite-image', size: '4K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    expect(bodyOf(calls).generationConfig).toEqual({
      imageConfig: { aspectRatio: '16:9', imageSize: '4K' },
    })
    expect((calls[1]?.body as { generationConfig: unknown }).generationConfig).toEqual({
      imageConfig: { aspectRatio: '16:9' },
    })
  })

  it('prices each size from the published rates, rounded up', async () => {
    // Nano Banana 3: $0.0336, $0.0504, $0.113 on Google's page (decision 551).
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-nano-banana-3', '1K')).toBeCloseTo(0.04)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-nano-banana-3', '2K')).toBeCloseTo(0.06)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-nano-banana-3', '4K')).toBeCloseTo(0.12)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-3.1-flash-image', '1K')).toBeCloseTo(0.07)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-3.1-flash-image', '4K')).toBeCloseTo(0.16)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-3-pro-image', '4K')).toBeCloseTo(0.24)
    // 3 Pro: $0.134 at 1K and 2K (decision 552), so 0.14, not 0.15.
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-3-pro-image', '1K')).toBeCloseTo(0.14)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-3-pro-image', '2K')).toBeCloseTo(0.14)
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-nano-banana-2.1', '4K')).toBeCloseTo(0.12)
    // Flash Lite Image has a 1K price only, and renders at 1K whatever is asked.
    expect(imageGenPrice(geminiImageGen, 1, 'gemini-3.1-flash-lite-image', '4K')).toBeCloseTo(0.04)
    expect(imageGenPrice(geminiImageGen, 2, 'gemini-2.5-flash-image', '4K')).toBeCloseTo(0.08)
    const result = await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-3-pro-image', size: '4K' },
      { apiKey: 'k', fetchImpl: fetchRecording([], IMAGE_REPLY) },
    )
    expect(result.estimatedCostUsd).toBeCloseTo(0.24)
  })

  it('names the direction a set plate faces in its label', () => {
    expect(referenceLabel({ name: 'The boardroom', kind: 'object', facing: 'south' }, 2, 3)).toBe(
      "Reference image 2 of 3: The boardroom, facing south. Use it for the room's furniture, materials and light.",
    )
    expect(referenceLabel({ name: 'The boardroom', kind: 'object', facing: 'detail' }, 3, 3)).toBe(
      "Reference image 3 of 3: The boardroom, a close detail. Use it for the room's furniture, materials and light.",
    )
  })

  it('takes the answer image and skips a thought image', async () => {
    const reply = {
      candidates: [
        {
          content: {
            parts: [
              { thought: true, inlineData: { mimeType: 'image/png', data: 'VEhPVUdIVA==' } },
              { inlineData: { mimeType: 'image/png', data: 'QU5TV0VS' } },
            ],
          },
        },
      ],
    }
    const result = await geminiImageGen.generate(
      { prompt: 'x', count: 1, model: 'gemini-3.1-flash-image' },
      { apiKey: 'k', fetchImpl: fetchRecording([], reply) },
    )
    expect(result.images[0]!.url).toBe('data:image/png;base64,QU5TV0VS')
  })
})

describe('a live Gemini image model the catalogue does not hold (decision 288)', () => {
  const live = (id: string) =>
    createGeminiImageGen([
      ...GEMINI_IMAGE_MODELS,
      { id, label: id, pricePerImage: 0.07, pricesBySize: { '1K': 0.07, '2K': 0.11, '4K': 0.16 } },
    ])

  it('sends a flash image model the 3.1 Flash flags: a size and thinking', async () => {
    const calls: { url: string; body: unknown }[] = []
    await live('gemini-9-flash-image').generate(
      { prompt: 'a vault', count: 1, model: 'gemini-9-flash-image', size: '2K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const body = calls[0]?.body as {
      generationConfig: { imageConfig: { imageSize?: string }; thinkingConfig?: unknown }
    }
    expect(body.generationConfig.imageConfig.imageSize).toBe('2K')
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' })
  })

  it('sends a pro image model a size and no thinking, and the 3 Pro reference limits', async () => {
    const calls: { url: string; body: unknown }[] = []
    const adapter = live('gemini-9-pro-image')
    await adapter.generate(
      { prompt: 'a vault', count: 1, model: 'gemini-9-pro-image', size: '4K' },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const body = calls[0]?.body as {
      generationConfig: { imageConfig: { imageSize?: string }; thinkingConfig?: unknown }
    }
    expect(body.generationConfig.imageConfig.imageSize).toBe('4K')
    expect(body.generationConfig.thinkingConfig).toBeUndefined()
    expect(adapter.referenceLimits('gemini-9-pro-image')).toEqual({
      characters: 5,
      objects: 6,
      styles: 3,
    })
  })

  it('still refuses an id the list it was built over does not hold', async () => {
    await expect(
      geminiImageGen.generate(
        { prompt: 'x', count: 1, model: 'gemini-9-flash-image' },
        { apiKey: 'k' },
      ),
    ).rejects.toThrow(/does not offer the image model "gemini-9-flash-image"/)
  })
})

describe('the picture to edit', () => {
  const base = (n = 1) => ({
    name: 'The picture to edit',
    kind: 'base' as const,
    mimeType: 'image/png' as const,
    data: `BASE${n}`,
  })
  const face = (n: number) => ({
    name: `face${n}`,
    kind: 'character' as const,
    mimeType: 'image/jpeg' as const,
    data: `FACE${n}`,
  })

  it('sends the picture to edit first, under its own label', async () => {
    const calls: { url: string; body: unknown }[] = []
    await geminiImageGen.generate(
      {
        prompt: 'Edit it',
        count: 1,
        model: 'gemini-3-pro-image',
        references: [face(1), base(), face(2)],
      },
      { apiKey: 'k', fetchImpl: fetchRecording(calls, IMAGE_REPLY) },
    )
    const parts = (calls[0]?.body as { contents: { parts: Record<string, unknown>[] }[] })
      .contents[0]!.parts
    expect(parts[0]).toEqual({
      text: 'Reference image 1 of 3: The picture to edit. Keep everything in it except what the text asks to change.',
    })
    expect(parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: 'BASE1' } })
    expect(parts[3]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'FACE1' } })
    expect(parts[5]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'FACE2' } })
  })

  it('the picture to edit spends no reference budget', async () => {
    const limit = geminiImageGen.referenceLimits('gemini-3-pro-image').characters
    const fetchImpl = vi.fn(fetchRecording([], IMAGE_REPLY))
    await geminiImageGen.generate(
      {
        prompt: 'Edit it',
        count: 1,
        model: 'gemini-3-pro-image',
        references: [base(), ...Array.from({ length: limit }, (_, n) => face(n))],
      },
      { apiKey: 'k', fetchImpl },
    )
    expect(fetchImpl).toHaveBeenCalled()
  })

  it('refuses two pictures to edit', async () => {
    const fetchImpl = vi.fn()
    await expect(
      geminiImageGen.generate(
        {
          prompt: 'Edit it',
          count: 1,
          model: 'gemini-3-pro-image',
          references: [base(1), base(2)],
        },
        { apiKey: 'k', fetchImpl },
      ),
    ).rejects.toThrow('A request edits one picture; this one carries 2.')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('one still body for the instant and batch paths', () => {
  it('geminiStillBody is the body generate() sends', async () => {
    const calls: { url: string; body: unknown }[] = []
    const request = {
      prompt: 'A room. ',
      negativePrompt: 'text.',
      count: 1,
      size: '1K' as const,
      model: 'gemini-3.1-flash-image',
      references: [
        { name: 'Maya', kind: 'character' as const, mimeType: 'image/jpeg' as const, data: 'QUJD' },
      ],
    }
    await geminiImageGen.generate(request, {
      apiKey: 'k',
      fetchImpl: fetchRecording(calls, IMAGE_REPLY),
    })
    expect(calls[0]?.body).toEqual(geminiStillBody(request, 'gemini-3.1-flash-image'))
  })

  it('geminiStillBody throws the reference-limit errors', () => {
    const faces = Array.from({ length: 6 }, (_, n) => ({
      name: `p${n}`,
      kind: 'character' as const,
      mimeType: 'image/jpeg' as const,
      data: 'QUJD',
    }))
    expect(() =>
      geminiStillBody(
        { prompt: 'x', count: 1, model: 'gemini-3-pro-image', references: faces },
        'gemini-3-pro-image',
      ),
    ).toThrow(ValidationError)
  })

  it('readGeminiStill returns the last non-thought image', () => {
    expect(readGeminiStill(IMAGE_REPLY, 'm')).toEqual({
      mimeType: 'image/png',
      data: PNG_BASE64,
    })
  })

  it('readGeminiStill throws ContentPolicyError naming the block reason', () => {
    expect(() => readGeminiStill({ promptFeedback: { blockReason: 'SAFETY' } }, 'm')).toThrow(
      /blocked the prompt \(SAFETY\)/,
    )
  })

  it('readGeminiStill throws ContentPolicyError for a prose-only reply', () => {
    const prose = { candidates: [{ content: { parts: [{ text: 'I cannot draw that.' }] } }] }
    expect(() => readGeminiStill(prose, 'm')).toThrow(ContentPolicyError)
    expect(() => readGeminiStill(prose, 'm')).toThrow(
      /returned no image for this prompt \(model m\)/,
    )
  })
})
