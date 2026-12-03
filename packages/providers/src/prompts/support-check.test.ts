import { FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { NAME_AS_PRINTED_RULE, REFERENCE_LIST_RULE } from './dossier'
import type { Repair } from './repair'
import { buildSupportCheckRequest, mockSupportCheck, parseSupportCheck } from './support-check'

const CLAIMS = [
  {
    n: 1,
    text: 'Albert Modigliani named the trait that decides who keeps replaying a moment.',
    quotes: [
      {
        text: 'Modigliani, A. (1968). Embarrassment and embarrassability.',
        kind: 'scholarly' as const,
        referenceList: true,
      },
    ],
  },
  {
    n: 2,
    text: 'Participants rated their own embarrassment after the task.',
    quotes: [
      {
        text: 'participants rated how embarrassed they felt',
        kind: 'reporting' as const,
        referenceList: false,
      },
    ],
  },
]

const user = (request: ReturnType<typeof buildSupportCheckRequest>): string =>
  request.messages.map((message) => message.content).join('\n')

describe('buildSupportCheckRequest', () => {
  const request = buildSupportCheckRequest({ bible: FIRST_CHANNEL_IN_USE, claims: CLAIMS })

  it('states the name and reference-list rules in the system text', () => {
    expect(request.system).toContain(NAME_AS_PRINTED_RULE)
    expect(request.system).toContain(REFERENCE_LIST_RULE)
  })

  it('runs as a research task', () => {
    expect(request.task).toBe('research')
  })

  it('numbers the claims as listed and prints each quote with its kind', () => {
    const text = user(request)
    expect(text).toContain('Claim 1:')
    expect(text).toContain('Claim 2:')
    expect(text).toContain('scholarly')
    expect(text).toContain('Modigliani, A. (1968). Embarrassment and embarrassability.')
  })

  it('marks a quote from a reference-list page, and only that quote', () => {
    const lines = user(request).split('\n')
    const marked = lines.filter((line) => line.includes('REFERENCE LIST'))
    expect(marked).toHaveLength(1)
    expect(marked[0]).toContain('Modigliani, A. (1968)')
  })
})

describe('parseSupportCheck', () => {
  const repairs: Repair[] = []
  const note = (repair: Repair) => repairs.push(repair)

  it('reads verdicts and a trimmed text', () => {
    const parsed = parseSupportCheck(
      '{"verdicts":[{"n":1,"verdict":"trimmed","text":"Modigliani published a 1968 paper."},{"n":2,"verdict":"ok"}]}',
      note,
      2,
    )
    expect(parsed.verdicts).toEqual([
      { n: 1, verdict: 'trimmed', text: 'Modigliani published a 1968 paper.' },
      { n: 2, verdict: 'ok' },
    ])
  })

  it('turns a trimmed verdict with no text into ok, with one note', () => {
    repairs.length = 0
    const parsed = parseSupportCheck('{"verdicts":[{"n":1,"verdict":"trimmed"}]}', note, 1)
    expect(parsed.verdicts).toEqual([{ n: 1, verdict: 'ok' }])
    expect(repairs).toHaveLength(1)
    expect(repairs[0]?.field).toContain('1')
  })

  it('drops an n outside the list, with a note', () => {
    repairs.length = 0
    const parsed = parseSupportCheck(
      '{"verdicts":[{"n":1,"verdict":"ok"},{"n":99,"verdict":"unsupported"}]}',
      note,
      1,
    )
    expect(parsed.verdicts).toEqual([{ n: 1, verdict: 'ok' }])
    expect(repairs).toHaveLength(1)
    expect(repairs[0]?.field).toContain('99')
  })

  it('refuses an answer that is not the verdicts shape', () => {
    expect(() => parseSupportCheck('{"verdicts":"fine"}')).toThrow()
  })
})

describe('mockSupportCheck', () => {
  it('passes every claim', () => {
    expect(mockSupportCheck([{ n: 1 }, { n: 2 }])).toEqual({
      verdicts: [
        { n: 1, verdict: 'ok' },
        { n: 2, verdict: 'ok' },
      ],
    })
  })
})
