import { ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  buildCraftVerifyRequest,
  mockCraftVerify,
  parseCraftVerify,
  type CraftVerifyFinding,
} from './script-craft-verify'

const contentMd =
  'Think about that room again. The vault filled faster than the books. Nobody asked why.'
const findings: CraftVerifyFinding[] = [
  {
    sentence: 'Nobody asked why.',
    kind: 'craft',
    message: 'It ends on a moral. Instead: end on the next question.',
  },
  {
    sentence: 'The vault filled faster than the books.',
    kind: 'craft',
    message: 'Metronomic. Instead: vary the length.',
  },
]
const input = { contentMd, findings }

describe('buildCraftVerifyRequest', () => {
  const request = buildCraftVerifyRequest(input)
  const user = String(request.messages.at(-1)!.content)

  it('carries the revised chapter and every note, numbered', () => {
    expect(user).toContain(contentMd)
    expect(user).toContain('1. "Nobody asked why." (craft): It ends on a moral.')
    expect(user).toContain('2. "The vault filled faster than the books." (craft)')
  })

  it('verifies any sent note, grounding and seam notes included, not only craft', () => {
    const mixed = buildCraftVerifyRequest({
      contentMd,
      findings: [
        { sentence: 'Nobody asked why.', kind: 'one-study', message: 'ONE STUDY: hedge it.' },
        { sentence: contentMd, kind: 'leak', message: 'Reveals too early.' },
      ],
    })
    const mixedUser = String(mixed.messages.at(-1)!.content)
    expect(mixedUser).toContain('1. "Nobody asked why." (one-study): ONE STUDY: hedge it.')
    expect(mixedUser).toContain('(leak): Reveals too early.')
    expect(mixed.system).toContain('craft, about a claim')
    expect(mixed.system).toContain('seam')
    expect(mixed.system).not.toContain("A script editor's notes")
  })

  it('forbids raising a new problem and asks for an exact sentence', () => {
    expect(request.system).toContain('Never raise a new problem')
    expect(request.system).toContain('EXACTLY')
  })
})

describe('parseCraftVerify', () => {
  it('keeps a remaining note with the sentence it now sits in, kind carried over', () => {
    const text = JSON.stringify({
      results: [
        { note: 1, remains: true, sentence: 'Nobody asked why.', message: 'Still a moral.' },
        { note: 2, remains: false, sentence: '', message: '' },
      ],
    })
    expect(parseCraftVerify(text, input)).toEqual({
      remaining: [
        { note: 1, sentence: 'Nobody asked why.', kind: 'craft', message: 'Still a moral.' },
      ],
    })
  })

  it('keeps the original message when none comes back', () => {
    const text = JSON.stringify({
      results: [{ note: 2, remains: true, sentence: 'Nobody asked why.' }],
    })
    expect(parseCraftVerify(text, input).remaining[0]!.message).toBe(findings[1]!.message)
  })

  it('drops a result tied to no note and raises no new finding', () => {
    const text = JSON.stringify({
      results: [
        { note: 7, remains: true, sentence: 'Nobody asked why.', message: 'New.' },
        { note: 0, remains: true, sentence: 'Nobody asked why.', message: 'New.' },
      ],
    })
    expect(parseCraftVerify(text, input)).toEqual({ remaining: [] })
  })

  it('refuses a remaining note whose sentence is not in the revised chapter', () => {
    const text = JSON.stringify({ results: [{ note: 1, remains: true, sentence: 'Made up.' }] })
    expect(() => parseCraftVerify(text, input)).toThrow(ValidationError)
  })

  it('refuses an answer with no results list', () => {
    expect(() => parseCraftVerify('{"findings": []}', input)).toThrow(ValidationError)
  })
})

describe('mockCraftVerify', () => {
  it('leaves no remaining findings', () => {
    expect(mockCraftVerify()).toEqual({ remaining: [] })
  })
})
