import { styleKeyOf } from '@boom-busters/schemas'
import type { CastMember, CastPhoto, ChannelCharacter, ImageLook } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { isOutOfStyle, ownPicturesOf } from './portrait-style'

const stylePicture = {
  r2Key: 'boom-busters/channels/c1/style/pic.png',
  contentHash: 'p'.repeat(64),
  mimeType: 'image/png' as const,
  width: 800,
  height: 600,
}
const painted: ImageLook = { medium: 'painting', styleLine: 'Soft gouache.', stylePicture }
const paintedNoPicture: ImageLook = { medium: 'painting', styleLine: 'Soft gouache.' }
const photograph: ImageLook = { medium: 'photograph' }

const photo = (over: Partial<CastPhoto> = {}): CastPhoto => ({
  r2Key: 'k',
  contentHash: 'h'.repeat(64),
  mimeType: 'image/png',
  width: 1,
  height: 1,
  view: 'front',
  origin: 'generated',
  ...over,
})

describe('isOutOfStyle', () => {
  it('is false for a photo the owner uploaded', () => {
    expect(isOutOfStyle(photo({ origin: 'uploaded' }), painted, new Set())).toBe(false)
  })

  it('is false when the photo is one of the owner’s own pictures', () => {
    const copy = photo({ contentHash: 'o'.repeat(64) })
    expect(isOutOfStyle(copy, painted, new Set(['o'.repeat(64)]))).toBe(false)
  })

  it('is false on a photograph look', () => {
    expect(isOutOfStyle(photo({ styleKey: 'old:1' }), photograph, new Set())).toBe(false)
    expect(isOutOfStyle(photo(), photograph, new Set())).toBe(false)
  })

  it('is true when the key is set and differs from the look’s', () => {
    expect(isOutOfStyle(photo({ styleKey: 'old:1' }), painted, new Set())).toBe(true)
  })

  it('is false when the key matches the look’s', () => {
    expect(isOutOfStyle(photo({ styleKey: styleKeyOf(painted)! }), painted, new Set())).toBe(false)
  })

  it('is true when the key is unset and the look has a style picture', () => {
    expect(isOutOfStyle(photo(), painted, new Set())).toBe(true)
  })

  it('is false when the key is unset and the look has no style picture', () => {
    expect(isOutOfStyle(photo(), paintedNoPicture, new Set())).toBe(false)
  })

  it('is false for the seeded copy of the character’s uploaded front, stored as generated', () => {
    const uploaded = photo({ origin: 'uploaded', contentHash: 'u'.repeat(64) })
    const character = {
      id: 'ch1',
      photos: [uploaded],
      reference: null,
    } as unknown as ChannelCharacter
    const member = { channelCharacterId: 'ch1' } as unknown as CastMember
    const seeded = photo({ origin: 'generated', contentHash: uploaded.contentHash })
    expect(isOutOfStyle(seeded, painted, ownPicturesOf(member, character))).toBe(false)
  })
})

describe('ownPicturesOf', () => {
  const uploaded = photo({ origin: 'uploaded', contentHash: 'u'.repeat(64) })
  const drawn = photo({ origin: 'generated', contentHash: 'd'.repeat(64), view: 'three-quarter' })
  const reference = photo({ origin: 'uploaded', contentHash: 'r'.repeat(64) })
  const character = {
    id: 'ch1',
    photos: [uploaded, drawn],
    reference,
  } as unknown as ChannelCharacter

  it('holds the uploaded photos and the reference of the member’s own character', () => {
    const member = { channelCharacterId: 'ch1' } as unknown as CastMember
    expect([...ownPicturesOf(member, character)].sort()).toEqual(
      [uploaded.contentHash, reference.contentHash].sort(),
    )
  })

  it('is empty for a member copied from another character, or none', () => {
    expect(
      ownPicturesOf({ channelCharacterId: 'other' } as unknown as CastMember, character).size,
    ).toBe(0)
    expect(
      ownPicturesOf({ channelCharacterId: null } as unknown as CastMember, character).size,
    ).toBe(0)
    expect(ownPicturesOf({} as unknown as CastMember, character).size).toBe(0)
  })

  it('is empty when the channel has no character', () => {
    expect(ownPicturesOf({ channelCharacterId: 'ch1' } as unknown as CastMember, null).size).toBe(0)
  })
})
