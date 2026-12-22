// @vitest-environment node

import type { CastPhoto, ChannelCharacter, StylePicture } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { styleSourceOf } from './channel-character'

const photo = (view: CastPhoto['view'], key: string): CastPhoto => ({
  r2Key: key,
  contentHash: key.padEnd(64, '0'),
  mimeType: 'image/png',
  width: 10,
  height: 10,
  view,
  origin: 'generated',
})

const picture: StylePicture = {
  r2Key: 'boom-busters/channels/c/style/p.png',
  contentHash: 'p'.repeat(64),
  mimeType: 'image/png',
  width: 20,
  height: 20,
}

function character(over: Partial<ChannelCharacter>): ChannelCharacter {
  return { photos: [], reference: null, ...over } as ChannelCharacter
}

describe('styleSourceOf', () => {
  it("returns the bible's style picture first, when given one", () => {
    const own = character({ reference: photo('front', 'ref') })
    expect(styleSourceOf(own, picture)).toBe(picture)
    expect(styleSourceOf(null, picture)).toBe(picture)
  })

  it("returns the character's own picture when there is no style picture", () => {
    const ref = photo('front', 'ref')
    const own = character({ reference: ref, photos: [photo('front', 'front')] })
    expect(styleSourceOf(own)).toBe(ref)
    expect(styleSourceOf(own, null)).toBe(ref)
  })

  it('returns the kept front when there is no picture, and null when there is nothing', () => {
    const front = photo('front', 'front')
    expect(styleSourceOf(character({ photos: [photo('three-quarter', 'tq'), front] }))).toBe(front)
    expect(styleSourceOf(character({}))).toBeNull()
    expect(styleSourceOf(null)).toBeNull()
  })
})
