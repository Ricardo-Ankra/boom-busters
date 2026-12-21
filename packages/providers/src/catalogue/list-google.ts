import { z } from 'zod'
import { getJson, MAX_PAGES, type ListOptions } from './http'
import type { ListedModel } from './types'

const PageSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string(),
        displayName: z.string().optional(),
        inputTokenLimit: z.number().optional(),
        outputTokenLimit: z.number().optional(),
        supportedGenerationMethods: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
})

const EXCLUDED = ['embedding', 'tts', 'audio', 'live', 'aqa']

/**
 * Image models were all `-image` ids until Google named its newer ones after
 * the product (`gemini-nano-banana-3`, `nano-banana-pro-preview`), which then
 * landed in the LLM rows and never in Stills (decision 551).
 */
const isImageModel = (id: string) => id.includes('-image') || id.includes('banana')

export async function listGoogleModels(
  apiKey: string,
  options: ListOptions,
): Promise<ListedModel[]> {
  const models: ListedModel[] = []
  let token: string | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000' +
      (token ? `&pageToken=${encodeURIComponent(token)}` : '')
    const parsed = PageSchema.parse(
      await getJson('google', url, { 'x-goog-api-key': apiKey }, options),
    )
    for (const model of parsed.models) {
      const id = model.name.replace(/^models\//, '')
      if (!model.supportedGenerationMethods.includes('generateContent')) continue
      if (EXCLUDED.some((word) => id.includes(word))) continue
      models.push({
        provider: 'google',
        id,
        label: model.displayName ?? id,
        kind: isImageModel(id) ? 'image' : 'llm',
        preview: /-preview|-exp/.test(id),
        contextTokens: model.inputTokenLimit ?? null,
        maxOutputTokens: model.outputTokenLimit ?? null,
        dialect: null,
        pricePerImage: null,
      })
    }
    if (!parsed.nextPageToken) break
    token = parsed.nextPageToken
  }
  return models
}
