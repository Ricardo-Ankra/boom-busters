import { falImageGen, geminiImageGen } from '@boom-busters/providers'
import type { ImageLook, StylePicture } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { routeStyleWarnings } from './style-routes'

const catalogue = { google: geminiImageGen, fal: falImageGen }
const picture: StylePicture = {
  r2Key: 'boom-busters/style/c/h.png',
  contentHash: 'h',
  mimeType: 'image/png',
  width: 800,
  height: 450,
}
const painted: ImageLook = { medium: 'painting', styleLine: 'Oil.', stylePicture: picture }
const pro = { provider: 'google', model: 'gemini-3-pro-image' } as const
const flash = { provider: 'google', model: 'gemini-3.1-flash-image' } as const
const old = { provider: 'google', model: 'gemini-2.5-flash-image' } as const
const fal = { provider: 'fal', model: 'fal-ai/flux/dev' } as const

const LIKENESS =
  "Stills of the cast on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image."
const STILLS =
  "Other stills on this route are drawn without the channel's style picture. Route them at Gemini 3 Pro Image, Gemini 3.1 Flash Image or Nano Banana 3."

describe('routeStyleWarnings', () => {
  it('warns about a likeness route on fal', () => {
    expect(routeStyleWarnings({ stills: pro, stillsLikeness: fal }, catalogue, painted)).toEqual([
      LIKENESS,
    ])
  })

  it('warns about a plain stills route on Gemini 2.5 Flash', () => {
    expect(routeStyleWarnings({ stills: old, stillsLikeness: null }, catalogue, painted)).toEqual([
      STILLS,
    ])
  })

  it('says both when both routes cannot carry the picture', () => {
    expect(routeStyleWarnings({ stills: old, stillsLikeness: fal }, catalogue, painted)).toEqual([
      STILLS,
      LIKENESS,
    ])
  })

  it('says nothing for stills routed at Nano Banana 3, which takes the picture (decision 556)', () => {
    const banana = { provider: 'google', model: 'gemini-nano-banana-3' } as const
    expect(
      routeStyleWarnings({ stills: banana, stillsLikeness: null }, catalogue, painted),
    ).toEqual([])
  })

  it('says nothing when both routes take it', () => {
    expect(routeStyleWarnings({ stills: flash, stillsLikeness: pro }, catalogue, painted)).toEqual(
      [],
    )
  })

  it('says nothing for a photograph or a painting with no picture', () => {
    const routing = { stills: old, stillsLikeness: fal }
    expect(routeStyleWarnings(routing, catalogue, { medium: 'photograph' })).toEqual([])
    expect(
      routeStyleWarnings(routing, catalogue, { medium: 'painting', styleLine: 'Oil.' }),
    ).toEqual([])
  })
})
