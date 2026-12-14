import { CAST_IDENTITY_MAX, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  buildCharacterLookRequest,
  LOOK_LABEL,
  MOCK_CHARACTER_LOOK,
  parseCharacterLook,
} from './character-look'
import type { Repair } from './repair'

const picture = { mimeType: 'image/png' as const, data: 'QUJD' }

describe('buildCharacterLookRequest', () => {
  const request = buildCharacterLookRequest({ picture })
  const system = request.system.replace(/\s+/g, ' ')

  it('routes to the direction task, the vision-capable tier cast identity uses', () => {
    expect(request.task).toBe('direction')
  })

  it('sends the one picture on the user message', () => {
    expect(request.messages).toHaveLength(1)
    expect(request.messages[0]?.images).toEqual([picture])
  })

  it('asks for the features in order and only what is visible', () => {
    expect(system).toContain('apparent age range; face shape; hair')
    expect(system).toContain('Only what is visible')
  })

  it('never names a person the picture resembles, nor its style', () => {
    expect(system).toContain('Never name a real or public person the picture resembles')
    expect(system).toContain("Never describe the picture's own style or medium")
  })

  it('does not lead with a name, unlike cast identity', () => {
    expect(system).toContain('Do not begin with a name')
  })

  it('states the limit in characters and bans the full word list', () => {
    expect(system).toContain(`"look" at most ${CAST_IDENTITY_MAX} characters`)
    expect(system).toContain('photorealistic')
  })
})

describe('parseCharacterLook', () => {
  it('returns the look trimmed of surrounding space', () => {
    expect(parseCharacterLook('{"look": "  forties, round face, bald  "}')).toBe(
      'forties, round face, bald',
    )
  })

  it('trims an over-long look at its end and says so', () => {
    const notes: Repair[] = []
    const look = parseCharacterLook(
      JSON.stringify({ look: 'a'.repeat(CAST_IDENTITY_MAX + 50) }),
      (n) => notes.push(n),
    )
    expect(look.length).toBeLessThanOrEqual(CAST_IDENTITY_MAX)
    expect(notes).toEqual([{ action: 'trimmed', field: LOOK_LABEL }])
  })

  it('refuses an empty or missing look', () => {
    expect(() => parseCharacterLook('{"look": "  "}')).toThrow(ValidationError)
    expect(() => parseCharacterLook('{}')).toThrow(ValidationError)
  })
})

it('the mock look is fixed and marked', () => {
  expect(MOCK_CHARACTER_LOOK.startsWith('[mock]')).toBe(true)
})
