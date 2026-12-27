import { FIRST_CHANNEL_IN_USE, SHORT_PHASES, ValidationError } from '@boom-busters/schemas'
import type { PointScript, TalkingPoint } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { buildPointScriptRequest } from './point-script'
import {
  buildColdReadRequest,
  buildColdReadRewriteRequest,
  mockColdRead,
  parseColdRead,
  parseColdReadRewrite,
} from './short-cold-read'

const chapters = [
  { index: 0, title: 'The audit', contentMd: 'By June, the auditors could not find the money.' },
]
const point: TalkingPoint = {
  id: '01ABCDEFGHJKMNPQRSTVWXYZ01',
  type: 'forensic-breakdown',
  title: 'The missing billion',
  question: 'Where did the billion go?',
  payoff: 'It never existed in the first place.',
  bridge: 'The trial shows how the accounts were built.',
  bridgeChapters: [0],
  sourceChapters: [0],
  hook: 'A billion euros, and no trace of it.',
  hookFormula: '',
  order: 1,
  format: 'story',
}

const paragraphs = (word: string): PointScript['paragraphs'] =>
  SHORT_PHASES.map((phase) => ({
    phase,
    text:
      phase === 'hook'
        ? `A ${word} billion vanished. Nobody could say where.`
        : `This is the ${word} ${phase} paragraph of the Short, said plainly.`,
    chapterIndex: 0,
  }))

const base = buildPointScriptRequest({
  bible: FIRST_CHANNEL_IN_USE,
  caseTitle: 'The case',
  point,
  chapters,
  format: 'story',
})

describe('buildColdReadRequest', () => {
  it('sends the spoken words and nothing else about them', () => {
    const request = buildColdReadRequest(paragraphs('old'))
    expect(request.task).toBe('scripting')
    expect(request.messages).toEqual([
      {
        role: 'user',
        content: paragraphs('old')
          .map((p) => p.text)
          .join('\n\n'),
      },
    ])
    // The instructions are the same whatever the Short is about.
    expect(request.system).toBe(buildColdReadRequest([{ text: 'Other words.' }]).system)
    expect(request.system).toContain('{"unclear": [string]}')
    expect(request.system).toContain('An empty list is a good answer')
    expect(request.system).not.toMatch(/[\u2013\u2014]/)
  })

  it("leaves the opening's own question alone, but not a thing named too soon", () => {
    const { system } = buildColdReadRequest(paragraphs('old'))
    expect(system).toContain(
      'A question or surprise that the opening raises and a later sentence answers is not listed',
    )
    expect(system).toContain(
      'A person, group, company, clip or number named before it is explained is still listed',
    )
  })
})

describe('parseColdRead', () => {
  it('reads the list, keeping eight items of 300 characters on one line each', () => {
    const long = `Who is\nthis? ${'very '.repeat(90)}`
    const items = parseColdRead(
      JSON.stringify({ unclear: [long, ' ', ...Array.from({ length: 10 }, (_, i) => `n${i}`)] }),
    )
    expect(items).toHaveLength(8)
    expect(items[0]!.length).toBeLessThanOrEqual(300)
    expect(items[0]).toMatch(/^Who is this\? very/)
    expect(items[1]).toBe('n0')
  })

  it('takes an empty list as nothing unclear', () => {
    expect(parseColdRead('{"unclear": []}')).toEqual([])
    expect(mockColdRead()).toEqual([])
  })

  it.each(['{}', '{"unclear": "none"}', '{"unclear": [1]}', 'All clear.'])(
    'refuses %s, so silence never reads as clear',
    (text) => {
      expect(() => parseColdRead(text)).toThrow(ValidationError)
    },
  )
})

describe('buildColdReadRewriteRequest', () => {
  const request = buildColdReadRewriteRequest({
    base,
    current: { title: 'Old title', paragraphs: paragraphs('old') },
    unclear: ['Which billion?', 'Who is nobody?'],
    format: 'story',
  })

  it("keeps the writer's request and adds the script and the numbered items last", () => {
    expect(request.system).toBe(base.system)
    expect(request.maxTokens).toBe(base.maxTokens)
    expect(request.messages.slice(0, base.messages.length)).toEqual(base.messages)
    const added = request.messages.at(-1)!.content
    expect(added).toContain('Old title')
    expect(added).toContain('1. Which billion?\n2. Who is nobody?')
    expect(added).toContain('between 110 and 140 words')
    expect(added).toContain('from the chapters and claims')
    expect(added).toContain('"unresolved"')
    expect(added).not.toMatch(/[\u2013\u2014]/)
  })

  it('says how to make room, and what to do with a point that will not fit', () => {
    const added = request.messages.at(-1)!.content
    expect(added).toContain('the paragraph before or after')
    expect(added).toContain('trim any paragraph, whether a point touches it or not')
    expect(added).toContain('or its explanation still does not fit inside the limit')
    expect(added).toContain('the points you left unexplained, for either reason')
    // Nothing left that forbids the trimming asked for above.
    expect(added).not.toContain('that no point touches')
    expect(added).not.toContain('could not answer,')
  })
})

describe('parseColdReadRewrite', () => {
  const input = { current: paragraphs('old'), chapterCount: 1, format: 'story' as const, count: 2 }
  const answer = (unresolved: unknown, words = paragraphs('new')) =>
    JSON.stringify({ title: 'The billion', paragraphs: words, unresolved })

  it('returns the new words and the items left open', () => {
    expect(parseColdReadRewrite(answer([2]), input)).toEqual({
      paragraphs: paragraphs('new'),
      unresolved: [2],
    })
    expect(parseColdReadRewrite(answer([]), input).unresolved).toEqual([])
  })

  it.each([
    ['a missing list', undefined],
    ['a number outside the list', [3]],
    ['zero', [0]],
    ['a number twice', [1, 1]],
    ['a part of a number', [1.5]],
    ['words', ['1']],
  ])('refuses %s', (_name, unresolved) => {
    expect(() => parseColdReadRewrite(answer(unresolved), input)).toThrow(/could not answer/)
  })

  it("holds the new words to the format's checks", () => {
    const openEnded = paragraphs('new').map((p) =>
      p.phase === 'bridge' ? { ...p, text: 'And that is exactly why the' } : p,
    )
    expect(() => parseColdReadRewrite(answer([], openEnded), input)).toThrow(/point script/)
    const long = paragraphs('new').map((p) =>
      p.phase === 'delivery' ? { ...p, text: `${'word '.repeat(70)}end.` } : p,
    )
    const longer = long.map((p) =>
      p.phase === 'stakes' ? { ...p, text: `${'word '.repeat(70)}end.` } : p,
    )
    expect(() => parseColdReadRewrite(answer([], longer), input)).toThrow(/words/)
  })
})
