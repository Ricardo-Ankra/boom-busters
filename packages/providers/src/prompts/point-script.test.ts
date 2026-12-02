import {
  FIRST_CHANNEL_IN_USE,
  SHORT_PHASES,
  SHORT_RULES,
  ValidationError,
  countWords,
  pointScriptIssues,
} from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  buildPointScriptRequest,
  fullVideoSentences,
  mockPointScript,
  parsePointScript,
} from './point-script'
import type { Note, Repair } from './repair'

const chapters = [
  { index: 0, title: 'The audit', contentMd: 'By June, the auditors could not find the money.' },
  { index: 1, title: 'The collapse', contentMd: 'The shares collapsed in nine days.' },
  { index: 2, title: 'The trial', contentMd: 'The court heard the accounts were falsified.' },
]
const point: TalkingPoint = {
  id: '01ABCDEFGHJKMNPQRSTVWXYZ01',
  type: 'forensic-breakdown',
  title: 'The missing billion',
  question: 'Where did the billion go?',
  payoff: 'It never existed in the first place.',
  bridge: 'The trial shows how the accounts were built.',
  bridgeChapters: [2],
  sourceChapters: [0, 1],
  hook: 'A billion euros, and no trace of it.',
  order: 1,
}
const paragraphs = (over: Record<string, unknown> = {}) =>
  SHORT_PHASES.map((phase, i) => ({
    phase,
    text: `This is the ${phase} paragraph of the Short, said plainly.`,
    chapterIndex: i % 3,
    ...over,
  }))
const script = (ps: unknown[] = paragraphs()) =>
  JSON.stringify({ title: 'The missing billion', paragraphs: ps })
const collect = () => {
  const notes: Repair[] = []
  const note: Note = (repair) => {
    notes.push(repair)
  }
  return { notes, note }
}
const flat = (ctaLine: string | null) => {
  const r = buildPointScriptRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    point,
    chapters,
    ctaLine,
  })
  return [r.system, ...r.messages.map((m) => m.content)].join('\n').replace(/\s+/g, ' ')
}

describe('the point script request', () => {
  it('states the phases, the limits and the rules', () => {
    const text = flat(null)
    for (const phase of SHORT_PHASES) expect(text).toContain(phase.toUpperCase())
    expect(text).toContain(`${SHORT_RULES.wordsMin} to ${SHORT_RULES.wordsMax} words`)
    expect(text).toContain('Every fact')
    expect(text).toContain('only what')
    expect(text).toContain('never ask')
    expect(text).toContain('is in the linked video below')
  })

  it('aims at a 45 s Short with the phase windows the checks use (decision 499)', () => {
    const text = flat(null)
    expect(text).toContain('vertical Short of about 45 seconds')
    expect(text).toContain('leave a beat out of the delivery')
    expect(text).toContain('HOOK (0 to 3 s)')
    expect(text).toContain('STAKES (3 to 10 s)')
    expect(text).toContain('DELIVERY (10 to 32 s)')
    expect(text).toContain('RESOLUTION (32 to 41 s)')
    expect(text).toContain('BRIDGE (41 to 45 s): one sentence, the only ask')
    expect(text).not.toContain('60 second')
  })

  it('carries the point and its chapters', () => {
    const text = flat(null)
    expect(text).toContain('Where did the billion go?')
    expect(text).toContain('It never existed in the first place.')
    expect(text).toContain('The court heard the accounts were falsified.')
  })

  it('carries the CTA line when given and no CTA sentence when null', () => {
    expect(flat('Watch the full case below')).toContain('Watch the full case below')
    expect(flat(null)).not.toContain('The channel call to action')
    expect(flat('Watch the full case below')).toContain('The channel call to action')
  })

  it('asks the bridge to point at the full video once only (decision 475)', () => {
    const text = flat('The full story is on the channel')
    expect(text).toContain('it is the only sentence that names the full video')
    expect(text).toContain('Never "the full video shows"')
    expect(text).toContain(
      'no other sentence in the bridge points at the full video or the channel',
    )
  })
})

describe('parsePointScript', () => {
  it('reads a valid five-phase script, noting nothing', () => {
    const { notes, note } = collect()
    const parsed = parsePointScript(script(), 3, note)
    expect(parsed.paragraphs).toHaveLength(5)
    expect(notes).toEqual([])
  })

  it('refuses a script with no bridge', () => {
    const noBridge = [...paragraphs().slice(0, 4), paragraphs()[3]!]
    expect(() => parsePointScript(script(noBridge), 3)).toThrow(/no bridge paragraph/)
    expect(() => parsePointScript(script(noBridge), 3)).toThrow(ValidationError)
  })

  it('refuses a bridge that points at the full video twice (decision 475)', () => {
    // The WeWork bridges as the model wrote them.
    const twice = paragraphs().map((p) =>
      p.phase === 'bridge'
        ? {
            ...p,
            text: 'The full video shows why the losses never stopped: decades of fixed rent, paid for with month-to-month desk fees. The full story is on the channel, so tap the linked video below.',
          }
        : p,
    )
    expect(() => parsePointScript(script(twice), 3)).toThrow(
      /points at the full video in 2 sentences/,
    )
    const longVersion = paragraphs().map((p) =>
      p.phase === 'bridge'
        ? {
            ...p,
            text: 'The long version shows the plan that died before Christmas. The full story is on the channel. Tap the linked video below.',
          }
        : p,
    )
    expect(() => parsePointScript(script(longVersion), 3)).toThrow(ValidationError)
  })

  it('accepts a bridge that names the full video once, in its ask', () => {
    const once = paragraphs().map((p) =>
      p.phase === 'bridge'
        ? {
            ...p,
            text: 'Why the losses never stopped comes down to decades of fixed rent, paid for with month-to-month desk fees. The full story is on the channel, so tap the linked video below.',
          }
        : p,
    )
    expect(parsePointScript(script(once), 3).paragraphs.at(-1)!.text).toContain('fixed rent')
    expect(
      fullVideoSentences('The full story is on the channel. Tap the linked video below.'),
    ).toBe(1)
    expect(fullVideoSentences('Tap the linked video below.')).toBe(0)
  })

  it('refuses a script too long to voice in 55 s, unless told not to measure it (decision 499)', () => {
    // 5 phases of 29 words: 145 in all, over the 140-word ceiling.
    const long = paragraphs().map((p) => ({ ...p, text: Array(29).fill('word').join(' ') }))
    expect(() => parsePointScript(script(long), 3)).toThrow(
      /the script is 145 words, too long for a Short of about 45 s/,
    )
    expect(
      parsePointScript(script(long), 3, undefined, { checkLength: false }).paragraphs,
    ).toHaveLength(5)
    // 28 a phase is 140: on the ceiling, so kept.
    const edge = paragraphs().map((p) => ({ ...p, text: Array(28).fill('word').join(' ') }))
    expect(parsePointScript(script(edge), 3).paragraphs).toHaveLength(5)
  })

  it('refuses a chapter the film does not have', () => {
    expect(() => parsePointScript(script(paragraphs({ chapterIndex: 5 })), 3)).toThrow(
      /past the last chapter/,
    )
  })

  it('trims an over-long paragraph at a sentence, keeping its phase', () => {
    const { notes, note } = collect()
    const long = paragraphs()
    long[2] = { ...long[2]!, text: 'The money moved in small steps. '.repeat(20) }
    const parsed = parsePointScript(script(long), 3, note)
    expect(parsed.paragraphs[2]!.text.length).toBeLessThanOrEqual(400)
    expect(parsed.paragraphs[2]!.phase).toBe('delivery')
    expect(notes).toContainEqual({ action: 'trimmed', field: 'the delivery paragraph' })
  })
})

describe('mockPointScript', () => {
  it('has one paragraph per phase, 110 words, starting MOCK SHORT', () => {
    const mock = mockPointScript(point)
    expect(mock).toEqual(mockPointScript(point))
    expect(mock.paragraphs.map((p) => p.phase)).toEqual([...SHORT_PHASES])
    expect(mock.paragraphs[0]!.text.startsWith('MOCK SHORT')).toBe(true)
    expect(mock.paragraphs.map((p) => countWords(p.text))).toEqual([7, 18, 52, 23, 10])
    const words = mock.paragraphs.reduce((n, p) => n + countWords(p.text), 0)
    expect(words).toBe(110)
    expect(words).toBeGreaterThanOrEqual(SHORT_RULES.wordsMin)
    expect(words).toBeLessThanOrEqual(SHORT_RULES.wordsMax)
    expect(pointScriptIssues(mock, 3)).toEqual([])
    expect(parsePointScript(JSON.stringify(mock), 3)).toEqual(mock)
  })

  it('cites the bridge chapter on the bridge paragraph', () => {
    expect(mockPointScript(point).paragraphs[4]!.chapterIndex).toBe(2)
  })
})
