import { FIRST_CHANNEL_IN_USE, ValidationError } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { buildCopyCheckRequest, mockCopyCheck, parseCopyCheck } from './copy-check'
import type { ScriptClaim } from './script'

const claim = (text: string, legal?: ScriptClaim['legal']): ScriptClaim => ({
  id: '01HQ00000000000000000000AA',
  text,
  sourceUrl: 'https://example.com',
  confidence: 'sourced',
  ...(legal ? { legal } : {}),
})

const base = {
  bible: FIRST_CHANNEL_IN_USE,
  claims: [
    claim('Microsoft paid about 650 million dollars.'),
    claim('It misled staff.', 'alleged'),
  ],
}
const words = (request: ReturnType<typeof buildCopyCheckRequest>): string =>
  request.messages.map((message) => message.content).join('\n')

describe('buildCopyCheckRequest (decision 579)', () => {
  const titles = buildCopyCheckRequest({ ...base, kind: 'title', texts: ['One', 'Two'] })

  it('numbers every text and shows the claims with their legal marks', () => {
    expect(titles.task).toBe('metadata')
    expect(titles.system).toContain('exactly 2 verdicts')
    expect(words(titles)).toContain('1. "One"')
    expect(words(titles)).toContain('2. "Two"')
    expect(words(titles)).toContain('ALLEGED')
    expect(titles.system).not.toContain('[[')
  })

  it('judges what a title says, and a question by what it hints', () => {
    expect(titles.system).toContain('come away believing')
    expect(titles.system).toContain('question')
  })

  it('never says how a title scored', () => {
    expect(`${titles.system}${words(titles)}`.toLowerCase()).not.toContain('score')
  })

  it('reads a Short for what the Short says', () => {
    const short = buildCopyCheckRequest({
      ...base,
      kind: 'title',
      texts: ['One'],
      shortText: 'The regulator cleared the deal.',
    })
    expect(words(short)).toContain('The regulator cleared the deal.')
    expect(short.system).toContain('this Short')
    expect(titles.system).not.toContain('this Short')
  })

  it("says which words are the format's own", () => {
    const request = buildCopyCheckRequest({
      ...base,
      kind: 'title',
      texts: ['One'],
      formatWords: ['20 Minutes'],
    })
    expect(words(request)).toContain('not claims about the subject, so they pass: "20 Minutes".')
    expect(words(titles)).not.toContain('not claims about the subject')
  })

  it('asks for the unsupported sentence of a description', () => {
    const request = buildCopyCheckRequest({ ...base, kind: 'description', texts: ['Body.'] })
    expect(request.system).toContain('description')
    expect(request.system).toContain('exactly 1 verdict,')
  })
})

describe('parseCopyCheck', () => {
  const answer = (verdicts: unknown) => JSON.stringify({ verdicts })

  it('reads a verdict per text, whatever their order', () => {
    expect(
      parseCopyCheck(
        answer([
          { n: 2, ok: false, reason: ' Microsoft did not  buy it. ' },
          { n: 1, ok: true, reason: '' },
        ]),
        2,
      ),
    ).toEqual([
      { ok: true, reason: '' },
      { ok: false, reason: 'Microsoft did not buy it.' },
    ])
  })

  it('refuses an answer that leaves a text without a verdict', () => {
    expect(() => parseCopyCheck(answer([{ n: 1, ok: true, reason: '' }]), 2)).toThrow(
      ValidationError,
    )
  })

  it('takes the stricter of two verdicts on one text', () => {
    expect(
      parseCopyCheck(
        answer([
          { n: 1, ok: false, reason: 'False.' },
          { n: 1, ok: true, reason: '' },
        ]),
        1,
      ),
    ).toEqual([{ ok: false, reason: 'False.' }])
  })

  it('gives a refusal without a reason one of its own', () => {
    expect(parseCopyCheck(answer([{ n: 1, ok: false }]), 1)[0]!.reason).not.toBe('')
  })
})

describe('mockCopyCheck', () => {
  it('passes everything', () => {
    expect(mockCopyCheck(2)).toEqual([
      { ok: true, reason: '' },
      { ok: true, reason: '' },
    ])
  })
})
