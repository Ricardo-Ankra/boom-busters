// @vitest-environment node

import { ChannelBibleSchema } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { styleCandidatePrefix, styleSceneBrief } from './style-picture'

describe('styleSceneBrief', () => {
  it('asks for an interior in the register with nobody in it', () => {
    const brief = styleSceneBrief(
      ChannelBibleSchema.parse({ visualRegister: '  warm, dusty, 1970s  ' }),
    )
    expect(brief.type).toBe('still')
    expect(brief.prompt).toBe(
      "A lived-in interior in keeping with this channel's look: warm, dusty, 1970s. No people anywhere in the picture.",
    )
    expect(brief.depicts).toBeUndefined()
    expect(brief.set).toBeUndefined()
  })

  it('leaves out the colon clause when the register is empty', () => {
    const brief = styleSceneBrief(ChannelBibleSchema.parse({ visualRegister: '   ' }))
    expect(brief.prompt).toBe(
      "A lived-in interior in keeping with this channel's look. No people anywhere in the picture.",
    )
  })
})

describe('styleCandidatePrefix', () => {
  it("is the channel's own style-candidates folder", () => {
    expect(styleCandidatePrefix('CH1')).toBe('boom-busters/channels/CH1/style-candidates/')
  })
})
