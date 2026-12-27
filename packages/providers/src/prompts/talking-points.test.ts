import {
  FIRST_CHANNEL_IN_USE,
  SHORT_TYPES,
  ValidationError,
  talkingPointSetIssues,
} from '@boom-busters/schemas'
import type { ShortFormat, TalkingPoint } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { STUDY_OPENING_RULES } from './point-script-formats'
import { shortHookFormulas } from './short-hooks'
import { buildTalkingPointsRequest, mockTalkingPoints, parseTalkingPoints } from './talking-points'
import type { Note, Repair } from './repair'

const chapters = [
  { index: 0, title: 'The audit', contentMd: 'By June, the auditors could not find the money.' },
  { index: 1, title: 'The collapse', contentMd: 'The shares collapsed in nine days.' },
  { index: 2, title: 'The trial', contentMd: 'The court heard the accounts were falsified.' },
]
const claims = ['The auditors could not confirm the balances.', 'The shares fell in nine days.']

const point = (n: number, over: Record<string, unknown> = {}) => ({
  type: SHORT_TYPES[n % 2],
  title: `Point ${n} title`,
  question: `What was the question number ${n} about?`,
  payoff: `The script states the answer to question ${n}.`,
  bridge: `The long form shows what happened next in point ${n}.`,
  bridgeChapters: [2],
  sourceChapters: [n % 3],
  hook: `Hook line for point ${n}`,
  hookFormula: '',
  order: n,
  ...over,
})
const answer = (count: number) =>
  JSON.stringify({ points: Array.from({ length: count }, (_, i) => point(i + 1)) })
const collect = () => {
  const notes: Repair[] = []
  const note: Note = (repair) => {
    notes.push(repair)
  }
  return { notes, note }
}
const current = [
  { id: '01ABCDEFGHJKMNPQRSTVWXYZ01', ...point(1) },
  { id: '01ABCDEFGHJKMNPQRSTVWXYZ02', ...point(2) },
] as TalkingPoint[]
const build = (redo?: Parameters<typeof buildTalkingPointsRequest>[0]['redo']) =>
  buildTalkingPointsRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    chapters,
    claims,
    ...(redo ? { redo } : {}),
  })
const flat = (r: ReturnType<typeof build>) =>
  [r.system, ...r.messages.map((m) => m.content)].join('\n').replace(/\s+/g, ' ')

describe('the talking-points request', () => {
  it('names every type and states the rules', () => {
    const text = flat(build())
    for (const type of SHORT_TYPES) expect(text).toContain(type)
    expect(text).toContain('Every fact')
    expect(text).toContain('only what')
    expect(text).toContain('the payoff must be something the script states')
    expect(text).toContain('The shares collapsed in nine days.')
    expect(text).toContain('The auditors could not confirm the balances.')
  })

  it('carries the hook rules, the formulas and the hookFormula field (decision 537)', () => {
    const text = flat(build())
    expect(text).toContain('The first sentence alone has to stop a viewer who is scrolling past.')
    expect(text).toContain('At most one number in the first sentence, said round.')
    expect(text).toContain('"hookFormula": string')
    expect(text).toContain('draft three hooks from three different formulas')
    expect(text).toContain('Who got paid')
  })

  it('asks for a first sentence only and a question the hook answers with a fact', () => {
    const text = flat(build())
    expect(text).not.toContain('funnels')
    expect(text).toContain('the one question the Short answers; its hook states a fact.')
    expect(text).toContain("a draft of the Short's first sentence only: the formula's first beat")
  })

  it("lists the channel's own Short hook formulas instead of the defaults", () => {
    const r = buildTalkingPointsRequest({
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: {
          ...FIRST_CHANNEL_IN_USE.bible,
          shortHooks: [{ text: 'The pay gap: "Staff got X. He got Y."', note: '', drawnFrom: [] }],
        },
      },
      caseTitle: 'Wirecard',
      chapters,
      claims,
    })
    expect(r.system).toContain('The pay gap')
    expect(r.system).not.toContain('Three-beat contradiction')
  })

  it('carries the note and the current points in all mode', () => {
    const text = flat(build({ mode: 'all', note: 'Lead with the audit', current }))
    expect(text).toContain('Lead with the audit')
    expect(text).toContain('Point 1 title')
    expect(text).toContain('Point 2 title')
  })

  it('names the point to replace in one mode', () => {
    const text = flat(
      build({ mode: 'one', pointId: '01ABCDEFGHJKMNPQRSTVWXYZ02', note: 'Sharper', current }),
    )
    expect(text).toContain('Replace only the point with id 01ABCDEFGHJKMNPQRSTVWXYZ02')
    expect(text).toContain('Sharper')
    expect(text).toContain('Point 1 title')
  })

  it('asks for one new point in add mode', () => {
    const text = flat(build({ mode: 'add', note: null, current }))
    expect(text).toContain('Add one new point')
    expect(text).toContain('Point 2 title')
  })
})

describe('parseTalkingPoints', () => {
  it('reads a valid set as written, noting nothing', () => {
    const { notes, note } = collect()
    const points = parseTalkingPoints(answer(4), 3, 'set', note)
    expect(points).toHaveLength(4)
    expect(notes).toEqual([])
  })

  it('caps six points at five with a repair note', () => {
    const { notes, note } = collect()
    const points = parseTalkingPoints(answer(6), 3, 'set', note)
    expect(points).toHaveLength(5)
    expect(notes).toContainEqual({ action: 'capped', field: 'talking points', kept: 5 })
  })

  it('trims an over-long field at a sentence', () => {
    const { notes, note } = collect()
    const long = JSON.stringify({
      points: [
        point(1, { payoff: 'The answer is stated plainly. '.repeat(30) }),
        point(2),
        point(3),
      ],
    })
    const points = parseTalkingPoints(long, 3, 'set', note)
    expect(points[0]!.payoff.length).toBeLessThanOrEqual(400)
    expect(notes).toContainEqual({ action: 'trimmed', field: 'point 1 payoff' })
  })

  it('refuses a set of one type, naming the issue', () => {
    const same = JSON.stringify({
      points: [1, 2, 3].map((n) => point(n, { type: 'result-first' })),
    })
    expect(() => parseTalkingPoints(same, 3, 'set')).toThrow(/at least two different types/)
    expect(() => parseTalkingPoints(same, 3, 'set')).toThrow(ValidationError)
  })

  it('refuses a chapter the film does not have', () => {
    expect(() => parseTalkingPoints(answer(3), 2, 'set')).toThrow(/past the last chapter/)
  })

  it('returns one point in single mode and skips set issues', () => {
    const one = JSON.stringify({ points: [point(1)] })
    expect(parseTalkingPoints(one, 3, 'single')).toHaveLength(1)
    expect(() => parseTalkingPoints(one, 3, 'set')).toThrow(/talking points; the set needs/)
  })

  it('still refuses a chapter past the end in single mode', () => {
    const one = JSON.stringify({ points: [point(1, { sourceChapters: [9] })] })
    expect(() => parseTalkingPoints(one, 3, 'single')).toThrow(/past the last chapter/)
  })
})

describe('hookFormula', () => {
  it('is kept when the model names it and defaults to empty when it does not', () => {
    const named = JSON.stringify({
      points: [point(1, { hookFormula: 'Who got paid' }), point(2), point(3)],
    })
    expect(parseTalkingPoints(named, 3, 'set')[0]!.hookFormula).toBe('Who got paid')
    const { hookFormula: _omit, ...bare } = point(1)
    const missing = JSON.stringify({ points: [bare, point(2), point(3)] })
    expect(parseTalkingPoints(missing, 3, 'set')[0]!.hookFormula).toBe('')
  })
})

describe('mockTalkingPoints', () => {
  it('is deterministic and passes its own parser', () => {
    const points = mockTalkingPoints(chapters)
    expect(points).toEqual(mockTalkingPoints(chapters))
    expect(points.map((p) => p.type)).toEqual([
      'forensic-breakdown',
      'contrarian-thesis',
      'result-first',
    ])
    expect(points.map((p) => p.order)).toEqual([1, 2, 3])
    for (const p of points) expect(p.title.startsWith('MOCK POINT')).toBe(true)
    expect(talkingPointSetIssues(points, chapters.length)).toEqual([])
    expect(parseTalkingPoints(JSON.stringify({ points }), chapters.length, 'set')).toEqual(points)
  })

  it('keeps every chapter index inside a two-chapter film', () => {
    const two = chapters.slice(0, 2)
    for (const p of mockTalkingPoints(two)) {
      expect([...p.sourceChapters, ...p.bridgeChapters].every((c) => c < 2)).toBe(true)
    }
  })
})

describe('the talking-points request with no format', () => {
  const tension = {
    centralQuestion: 'Where did the money go?',
    chapters: [{ index: 0, question: 'Who checked it?' }],
  }

  it('keeps the request for a first proposal', () => {
    expect(
      buildTalkingPointsRequest({
        bible: FIRST_CHANNEL_IN_USE,
        caseTitle: 'Wirecard',
        chapters,
        claims,
        tension,
      }),
    ).toMatchSnapshot()
  })

  it('keeps the request for each kind of redo', () => {
    expect(build({ mode: 'all', note: 'Lead with the audit', current })).toMatchSnapshot()
    expect(
      build({ mode: 'one', pointId: '01ABCDEFGHJKMNPQRSTVWXYZ02', note: null, current }),
    ).toMatchSnapshot()
    expect(build({ mode: 'add', note: null, current })).toMatchSnapshot()
  })
})

const formatted = (format?: ShortFormat, redo?: Parameters<typeof build>[0]) =>
  buildTalkingPointsRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'First impressions',
    chapters,
    claims,
    ...(format ? { format } : {}),
    ...(redo ? { redo } : {}),
  })

const studyPoint = (n: number, over: Record<string, unknown> = {}) => {
  const { type: _type, ...rest } = point(n)
  return { ...rest, study: `Researchers ${n} tested thing number ${n}.`, ...over }
}
const studies = (...items: unknown[]) => JSON.stringify({ points: items })
const studyCurrent = [1, 2].map((n) => ({
  id: `01ABCDEFGHJKMNPQRSTVWXYZ0${n}`,
  ...studyPoint(n),
  type: 'result-first',
  format: 'study',
})) as TalkingPoint[]

describe('the talking-points request for a study film', () => {
  it('asks for one study per point, one to five of them, most surprising first', () => {
    const text = flat(formatted('study'))
    expect(text).toContain('who ran it and what it tested')
    expect(text).toContain('Return 1 to 5 points')
    expect(text).toContain('most surprising result')
    expect(text).toContain('who took part, what they saw or did, and what happened')
    expect(text).toContain('No two points use the same study')
    expect(text).toContain('about 55 seconds')
    expect(text).toContain('"study": string')
    expect(text).not.toContain('at least two different types')
    expect(text).not.toContain('"type"')
    expect(text).not.toContain('forensic-breakdown')
  })

  it("carries the opening rules and the bible's formulas as ideas", () => {
    const { system } = formatted('study')
    expect(system).toContain(STUDY_OPENING_RULES)
    expect(system).toContain('It makes a stranger want to hear the rest.')
    // The channel's script rules come after these, so the prompt says which win.
    expect(system).toContain(
      `${STUDY_OPENING_RULES}\nWhere a rule of the channel's sets the scene before the result, these rules win.`,
    )
    expect(system).toContain(shortHookFormulas(FIRST_CHANNEL_IN_USE))
    expect(system.replace(/\s+/g, ' ')).toContain('as ideas')
    expect(system).not.toContain('draft three hooks')
  })

  it('redoes without types or formats, and adds on another study', () => {
    const text = flat(formatted('study', { mode: 'add', note: null, current: studyCurrent }))
    expect(text).toContain('a study no current point uses')
    expect(text).toContain('Researchers 2 tested thing number 2.')
    expect(text).not.toContain('"type"')
    expect(text).not.toContain('"format"')
    expect(text).not.toContain('different type')
    const one = flat(
      formatted('study', {
        mode: 'one',
        pointId: studyCurrent[0]!.id,
        note: null,
        current: studyCurrent,
      }),
    )
    expect(one).toContain('a study none of the others uses')
  })

  it('changes only the seconds for a story film', () => {
    const redo = { mode: 'add' as const, note: null, current }
    for (const args of [undefined, redo]) {
      const legacy = formatted(undefined, args)
      const story = formatted(
        'story',
        args && {
          ...args,
          current: args.current.map((p) => ({ ...p, format: 'story' as const })),
        },
      )
      expect(story).toEqual({
        ...legacy,
        system: legacy.system.replace('about\n45 seconds', 'about\n50 seconds'),
      })
      expect(story.system).not.toEqual(legacy.system)
    }
  })
})

describe('parseTalkingPoints for a format', () => {
  it('takes one study, fills the type and stamps the format', () => {
    const points = parseTalkingPoints(studies(studyPoint(1)), 3, 'set', undefined, 'study')
    expect(points).toEqual([
      expect.objectContaining({
        type: 'result-first',
        format: 'study',
        study: 'Researchers 1 tested thing number 1.',
      }),
    ])
  })

  it('replaces whatever format the model wrote with the app value', () => {
    const answered = studies(studyPoint(1, { format: 'documentary', type: 'mystery' }))
    expect(parseTalkingPoints(answered, 3, 'single', undefined, 'study')[0]).toMatchObject({
      format: 'study',
      type: 'result-first',
    })
    const story = studies(...[1, 2, 3].map((n) => point(n, { format: 'study', study: 'no' })))
    const parsed = parseTalkingPoints(story, 3, 'set', undefined, 'story')
    expect(parsed.map((p) => [p.format, p.study])).toEqual(Array(3).fill(['story', undefined]))
    expect(parseTalkingPoints(story, 3, 'set')[0]!.format).toBeUndefined()
  })

  it('refuses a study point with no study line, in a set and on its own', () => {
    const bare = studies(studyPoint(1, { study: undefined }))
    for (const expected of ['set', 'single'] as const) {
      expect(() => parseTalkingPoints(bare, 3, expected, undefined, 'study')).toThrow(
        /does not name its study/,
      )
    }
  })

  it('refuses two points on one study', () => {
    const twice = studies(studyPoint(1), studyPoint(2, { study: studyPoint(1).study }))
    expect(() => parseTalkingPoints(twice, 3, 'set', undefined, 'study')).toThrow(/same study/)
  })

  it('trims an over-long study line and keeps the answer', () => {
    const { notes, note } = collect()
    const long = studies(studyPoint(1, { study: 'Researchers filmed teachers. '.repeat(20) }))
    const [only] = parseTalkingPoints(long, 3, 'set', note, 'study')
    expect(only!.study!.length).toBeLessThanOrEqual(200)
    expect(notes).toContainEqual({ action: 'trimmed', field: 'point 1 study' })
  })
})

describe('mockTalkingPoints for a study film', () => {
  it('names a different study for each point and passes its own parser', () => {
    const points = mockTalkingPoints(chapters, 'study')
    expect(new Set(points.map((p) => p.study)).size).toBe(points.length)
    for (const p of points) expect(p).toMatchObject({ format: 'study', type: 'result-first' })
    expect(talkingPointSetIssues(points, chapters.length, 'study')).toEqual([])
    expect(
      parseTalkingPoints(JSON.stringify({ points }), chapters.length, 'set', undefined, 'study'),
    ).toEqual(points)
  })

  it('leaves the story mock as it was', () => {
    expect(mockTalkingPoints(chapters, 'story')).toEqual(mockTalkingPoints(chapters))
  })
})
