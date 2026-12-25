import { FIRST_CHANNEL_IN_USE, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import type { ScriptClaim } from './script'
import { buildSearchPhraseRequest, mockSearchPhrases, parseSearchPhrases } from './search-phrase'

const CLAIM: ScriptClaim = {
  id: '01HQ00000000000000000000AA',
  text: 'Mustafa Suleyman left Inflection AI for Microsoft.',
  sourceUrl: 'https://example.com',
  confidence: 'sourced',
}

const base = {
  bible: FIRST_CHANNEL_IN_USE,
  channelName: 'Boom & Busters',
  caseTitle: 'Inflection AI',
  claims: [CLAIM],
}

describe('buildSearchPhraseRequest (decision 579)', () => {
  it('asks a film for the company and the person', () => {
    const request = buildSearchPhraseRequest({ ...base, target: 'master' })
    expect(request.task).toBe('metadata')
    expect(request.system).toContain('one or two phrases')
    expect(request.system).not.toContain('[[')
    expect(JSON.stringify(request.messages)).toContain(CLAIM.text)
  })

  it("asks a Short for one phrase in the Short's own words, and shows them", () => {
    const request = buildSearchPhraseRequest({
      ...base,
      target: 'short',
      shortText: '[pause] Suleyman took the whole team.',
    })
    expect(request.system).toContain('exactly one phrase')
    expect(request.messages[0]!.content).toContain('Suleyman took the whole team.')
    expect(request.messages[0]!.content).not.toContain('[pause]')
  })
})

describe('parseSearchPhrases', () => {
  it('cleans, dedupes and caps', () => {
    const text = JSON.stringify({
      phrases: [
        '"mustafa  suleyman"',
        'Mustafa Suleyman',
        '',
        'x'.repeat(61),
        'inflection ai',
        'c',
      ],
    })
    expect(parseSearchPhrases(text, 2)).toEqual(['mustafa suleyman', 'inflection ai'])
  })

  it('refuses an answer that names none', () => {
    expect(() => parseSearchPhrases('{"phrases": [" "]}', 2)).toThrow(ValidationError)
  })
})

describe('mockSearchPhrases', () => {
  it('uses the case, or a name the Short says', () => {
    expect(mockSearchPhrases({ caseTitle: 'Wirecard' })).toEqual(['Wirecard'])
    expect(mockSearchPhrases({ caseTitle: 'Wirecard', shortText: 'then Markus left' })).toEqual([
      'Markus',
    ])
  })
})
