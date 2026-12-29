import {
  FIRST_CHANNEL_IN_USE,
  POINT_GRAPHIC_IDEA_MAX,
  SHORT_RULES,
  ValidationError,
} from '@boom-busters/schemas'
import type { PointScript } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { outputBudget } from '../llm/types'
import { buildPointPlanRequest, mockPointPlan, parsePointPlan } from './point-plan'
import { WHOLE_MEMORY_RULE } from './medium-swaps'
import type { PlanLibraryEntry } from './point-plan'
import type { Note, Repair } from './repair'

const script: PointScript = {
  title: 'The missing billion',
  paragraphs: [
    { phase: 'hook', text: 'A billion euros, and no trace of it.', chapterIndex: 0 },
    { phase: 'stakes', text: 'The auditors could not find the money.', chapterIndex: 0 },
    { phase: 'delivery', text: 'The shares collapsed in nine days.', chapterIndex: 1 },
    { phase: 'resolution', text: 'It never existed in the first place.', chapterIndex: 1 },
    { phase: 'bridge', text: 'Tap the linked video below.', chapterIndex: 2 },
  ],
}
const words = Array.from({ length: 30 }, (_, i) => ({
  index: i,
  text: `w${i}`,
  startMs: i * 400,
}))
const library: PlanLibraryEntry[] = [
  {
    ref: 0,
    type: 'headline',
    payloadKind: 'headline',
    covered: 'The auditors found nothing.',
    brief: 'A bold headline about the missing cash',
    chapterIndex: 0,
  },
  {
    ref: 1,
    type: 'archival',
    payloadKind: 'archival',
    covered: 'The shares collapsed.',
    brief: 'A trading floor in panic',
    chapterIndex: 1,
  },
]
const collect = () => {
  const notes: Repair[] = []
  const note: Note = (repair) => {
    notes.push(repair)
  }
  return { notes, note }
}
const limits = { wordCount: 30, libraryCount: 2 }
const lib = (startWord: number, ref = 0, extra: Record<string, unknown> = {}) => ({
  startWord,
  crop: 'centre',
  motion: 'kenburns-in',
  source: { kind: 'library', ref },
  ...extra,
})
const stock = (startWord: number) => ({
  startWord,
  crop: 'left',
  motion: 'static',
  source: { kind: 'stock', query: 'trading floor' },
})
const still = (startWord: number) => ({
  startWord,
  crop: 'right',
  motion: 'punch',
  source: { kind: 'still', prompt: 'Vertical 9:16 frame, a vault door ajar' },
})
const plan = (shots: unknown[]) => JSON.stringify({ shots })

describe('the point plan request', () => {
  const r = buildPointPlanRequest({
    bible: FIRST_CHANNEL_IN_USE,
    script,
    words,
    library,
    sourceChapters: [0, 1],
    note: 'Keep the cuts tight on the hook',
  })
  const text = [r.system, ...r.messages.map((m) => m.content)].join('\n').replace(/\s+/g, ' ')

  it('budgets 3 000 answer tokens for a long plan, on top of thinking headroom', () => {
    expect(r.maxTokens).toBe(outputBudget(3000))
  })

  it('carries the library numbers, the word times and the note', () => {
    expect(text).toContain('The auditors found nothing.')
    expect(text).toContain('A trading floor in panic')
    expect(text).toContain(
      '0. headline (headline), chapter 0. Covered: The auditors found nothing.',
    )
    expect(text).toContain('1. archival (archival), chapter 1. Covered: The shares collapsed.')
    expect(text).toContain('w29')
    expect(text).toContain('11.6')
    expect(text).toContain('Keep the cuts tight on the hook')
    expect(text).toContain('0, 1')
  })

  it('states the pacing numbers from the rule book in seconds', () => {
    expect(text).toContain('2.5 to 4 seconds')
    expect(text).toContain('none longer than 5')
    expect(text).toContain('up to 6 so it can be read')
    expect(text).toContain('1.2')
    expect(text).toContain(String(SHORT_RULES.newImagesMax))
    expect(text).toContain('9:16')
    expect(text).toContain('opening words')
  })

  it('paces designed graphics by their words: one shot each, held, never replayed', () => {
    expect(text).toContain('Designed graphics, the library entries marked (graphic-code)')
    expect(text).toContain('each figure lands as the narration says it')
    expect(text).toContain('every sentence that speaks its figures, as one shot')
    // The settle and the hold, in seconds.
    expect(text).toContain('2.2 seconds longer so it can be read')
    expect(text).toContain('Show each graphic once')
    expect(text).toContain('A graphic shot has no longest time')
    expect(text).not.toContain('up to 9 seconds')
  })

  it('cuts pictures where a phrase starts (decision 475)', () => {
    expect(text).toContain('Cut where a phrase starts')
    expect(text).toContain('folds a picture left under 2.5 seconds')
  })

  it('offers a painted channel no stock footage, and a photograph channel exactly as before', () => {
    const paintedBible = {
      ...FIRST_CHANNEL_IN_USE,
      bible: { ...FIRST_CHANNEL_IN_USE.bible, medium: 'painting' as const },
    }
    const painted = buildPointPlanRequest({
      bible: paintedBible,
      script,
      words,
      library,
      sourceChapters: [0, 1],
      note: null,
    })
    expect(painted.system).not.toContain('stock')
    expect(painted.system).toContain('{"kind": "still"}')
    expect(painted.system).toContain('"kind": "library", "ref": number} | {"kind": "still"')
    // A Short's own stills follow the film's rule for memories, in both picture modes (decision 573).
    expect(painted.system).toContain(`\n- ${WHOLE_MEMORY_RULE}\n`)
    const fresh = {
      script,
      words,
      library,
      sourceChapters: [0, 1],
      note: null,
      pictures: 'new' as const,
    }
    expect(buildPointPlanRequest({ ...fresh, bible: paintedBible }).system).toContain(
      `\n- ${WHOLE_MEMORY_RULE}\n`,
    )
    expect(buildPointPlanRequest({ ...fresh, bible: FIRST_CHANNEL_IN_USE }).system).not.toContain(
      WHOLE_MEMORY_RULE,
    )
    expect(r.system).not.toContain(WHOLE_MEMORY_RULE)
    expect(r.system).toContain('{"kind": "stock"} is a search query')
    expect(r.system).toContain('stock and still together')
    expect(r.system).toContain('{"kind": "stock", "query": string}')
  })

  it('keeps the film-mode request byte for byte', async () => {
    const input = {
      bible: FIRST_CHANNEL_IN_USE,
      script,
      words,
      library,
      sourceChapters: [0, 1],
      note: 'Keep the cuts tight on the hook',
    }
    const render = (q: ReturnType<typeof buildPointPlanRequest>) =>
      `${q.system}\n=====USER=====\n${q.messages.map((m) => m.content).join('\n=====\n')}\n=====MAX=====\n${q.maxTokens}\n`
    await expect(render(buildPointPlanRequest(input))).toMatchFileSnapshot(
      './__fixtures__/point-plan-film.txt',
    )
    const extras = {
      cast: [{ name: 'Helen', role: 'auditor', look: 'tall', photographed: false }],
      sets: [{ name: 'The vault', look: 'a steel room' }],
      claims: [{ n: 1, text: 'Shares fell 20%.' }],
    }
    expect(render(buildPointPlanRequest({ ...input, pictures: 'film', ...extras }))).toBe(
      render(buildPointPlanRequest(input)),
    )
  })

  it('may show a real person the owner cast, once photographed (decision 589)', () => {
    const system = (photographed: boolean) =>
      buildPointPlanRequest({
        bible: {
          ...FIRST_CHANNEL_IN_USE,
          bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' },
        },
        script,
        words,
        library,
        sourceChapters: [0],
        note: null,
        pictures: 'new',
        cast: [
          { name: 'Thomas Gilovich', role: 'psychologist', look: '', photographed, real: true },
          { name: 'Helen', role: 'the viewer', look: 'tall', photographed: true },
        ],
      }).system
    expect(system(true)).toContain('for these names only: Thomas Gilovich.')
    expect(system(false)).not.toContain('for these names only')
  })

  it('leaves the note out when there is none', () => {
    const none = buildPointPlanRequest({
      bible: FIRST_CHANNEL_IN_USE,
      script,
      words,
      library,
      sourceChapters: [0],
      note: null,
    })
    expect(none.messages.map((m) => m.content).join('\n')).not.toContain('Keep the cuts')
  })
})

describe('parsePointPlan', () => {
  it('reads a valid plan', () => {
    const shots = parsePointPlan(plan([lib(0), stock(5), still(10), lib(15, 1)]), limits)
    expect(shots).toHaveLength(4)
    expect(shots[0]).toEqual({
      startWord: 0,
      crop: 'centre',
      motion: 'kenburns-in',
      source: { kind: 'library', ref: 0 },
    })
    expect(shots[1]!.source).toEqual({ kind: 'stock', query: 'trading floor' })
  })

  it('refuses a library number outside the list, never clamping it', () => {
    expect(() => parsePointPlan(plan([lib(0), lib(5, 2)]), limits)).toThrow(ValidationError)
    expect(() => parsePointPlan(plan([lib(0), lib(5, -1)]), limits)).toThrow(ValidationError)
  })

  it('refuses a startWord beyond the words, never clamping it', () => {
    expect(() => parsePointPlan(plan([lib(0), lib(30)]), limits)).toThrow(ValidationError)
    expect(() => parsePointPlan(plan([lib(0), lib(99)]), limits)).toThrow(ValidationError)
  })

  it('refuses start words that do not increase', () => {
    expect(() => parsePointPlan(plan([lib(0), lib(8), lib(8)]), limits)).toThrow(ValidationError)
    expect(() => parsePointPlan(plan([lib(0), lib(8), lib(4)]), limits)).toThrow(ValidationError)
  })

  it('refuses a first shot that is not at word 0', () => {
    expect(() => parsePointPlan(plan([lib(2), lib(8)]), limits)).toThrow(ValidationError)
  })

  it('refuses an empty plan, a bad crop and a malformed answer', () => {
    expect(() => parsePointPlan(plan([]), limits)).toThrow(ValidationError)
    expect(() => parsePointPlan(plan([lib(0, 1, { crop: 'top' })]), limits)).toThrow(
      ValidationError,
    )
    expect(() => parsePointPlan('no json here', limits)).toThrow(ValidationError)
  })

  it('drops new shots over the cap, latest first, with a note', () => {
    const { notes, note } = collect()
    const shots = parsePointPlan(
      plan([lib(0), stock(3), still(6), stock(9), still(12), lib(15, 1), stock(18), stock(21)]),
      limits,
      note,
    )
    expect(shots.map((s) => s.startWord)).toEqual([0, 3, 6, 9, 12, 15])
    expect(shots.filter((s) => s.source.kind !== 'library')).toHaveLength(SHORT_RULES.newImagesMax)
    expect(notes).toHaveLength(2)
    expect(notes.every((n) => n.action === 'dropped')).toBe(true)
  })

  it('does not drop when the cap is met exactly', () => {
    const { notes, note } = collect()
    const shots = parsePointPlan(
      plan([lib(0), stock(3), still(6), stock(9), still(12)]),
      limits,
      note,
    )
    expect(shots).toHaveLength(5)
    expect(notes).toHaveLength(0)
  })
})

describe('mockPointPlan', () => {
  const check = (
    shots: ReturnType<typeof mockPointPlan>,
    wordCount: number,
    libraryCount: number,
  ) => parsePointPlan(JSON.stringify({ shots }), { wordCount, libraryCount })

  it('plans a shot every 8 words, round-robin, punching first, with one still', () => {
    const shots = mockPointPlan(words, library)
    expect(shots.map((s) => s.startWord)).toEqual([0, 8, 16, 24])
    expect(shots[0]!.motion).toBe('punch')
    expect(shots.filter((s) => s.source.kind === 'still')).toHaveLength(1)
    // the still takes the second shot's turn in the round-robin
    expect(shots.map((s) => (s.source.kind === 'library' ? s.source.ref : -1))).toEqual([
      0, -1, 0, 1,
    ])
    expect(check(shots, 30, 2)).toEqual(shots)
    expect(mockPointPlan(words, library)).toEqual(shots)
  })

  it('copes with a library of one entry', () => {
    const shots = mockPointPlan(words, [library[0]!])
    expect(check(shots, 30, 1)).toEqual(shots)
  })

  it('copes with fewer than 8 words', () => {
    const shots = mockPointPlan(words.slice(0, 3), library)
    expect(shots).toHaveLength(1)
    expect(shots[0]!.startWord).toBe(0)
    expect(check(shots, 3, 2)).toEqual(shots)
  })
})

describe('New for the Short', () => {
  const newLibrary: PlanLibraryEntry[] = [
    ...library,
    {
      ref: 2,
      type: 'chart',
      payloadKind: 'graphic-code',
      covered: 'Shares fell 20 per cent.',
      brief: 'A falling share price chart',
      chapterIndex: 1,
    },
    {
      ref: 3,
      type: 'chart',
      payloadKind: 'chart',
      covered: 'Nine days.',
      brief: 'A nine day counter',
      chapterIndex: 1,
    },
  ]
  const cast = [
    { name: 'Ricardo', role: 'auditor', look: 'grey suit', photographed: true },
    { name: 'Priya', role: 'banker', look: 'blue coat', photographed: false },
  ]
  const sets = [{ name: 'The vault', look: 'a steel room' }]
  const claims = [
    { n: 1, text: 'Shares fell 20 per cent in nine days.' },
    { n: 2, text: 'The fund held 1.2 billion euros.' },
  ]
  const r = buildPointPlanRequest({
    bible: FIRST_CHANNEL_IN_USE,
    script,
    words,
    library: newLibrary,
    sourceChapters: [0, 1],
    note: null,
    pictures: 'new',
    cast,
    sets,
    claims,
  })
  const userText = r.messages.map((m) => m.content).join('\n')
  const flat = [r.system, userText].join('\n').replace(/\s+/g, ' ')

  it('gives New for the Short its own pacing and does not offer a still twice', () => {
    expect(flat).not.toContain('wide, then a punch-in')
    expect(flat).not.toContain('may be shown twice')
    expect(flat).not.toContain('the same library photo, still or archival picture')
    expect(flat).toContain('Every still is new and shown once')
    // Decision 588: only a picture is zoomed; a drawn hook moves by itself.
    expect(flat).toContain('A drawn card or graphic there is "static"')
    expect(flat).toContain(
      'Designed graphics, new ones and the library entries marked (graphic-code)',
    )
  })

  it('offers only library graphics and lists claims in New for the Short', () => {
    expect(flat).toContain('every still is new')
    expect(flat).not.toContain('Prefer the library')
    expect(userText).toContain('Claims (number, text):')
    expect(userText).toContain('1. Shares fell 20 per cent in nine days.')
    expect(userText).not.toContain('trading floor in panic')
    expect(userText).not.toContain('The auditors found nothing.')
    expect(userText).toContain('2. chart (graphic-code), chapter 1.')
    expect(userText).toContain('3. chart (chart), chapter 1.')
    expect(flat).toContain('"figures": [string]')
    expect(flat).toContain(String(SHORT_RULES.newStillsMax))
    expect(flat).toContain(String(SHORT_RULES.newGraphicsMax))
    expect(r.system).toContain('Ricardo')
    expect(r.system).toContain('The vault')
    expect(r.system).not.toContain('"kind": "stock"')
  })

  const nl = {
    wordCount: 30,
    libraryCount: 4,
    library: newLibrary,
    pictures: 'new' as const,
    castNames: ['Ricardo', 'Priya'],
    setNames: ['The vault'],
    claimCount: 2,
    words: Array.from({ length: 30 }, (_, i) => `w${i}`),
  }
  const ns = (startWord: number, extra: Record<string, unknown> = {}) => ({
    startWord,
    crop: 'centre',
    motion: 'kenburns-in',
    source: {
      kind: 'still',
      prompt: 'Vertical 9:16 close-up of a vault',
      depicts: [],
      set: null,
      ...extra,
    },
  })
  const ng = (startWord: number, claimsOf: number[] = [1]) => ({
    startWord,
    crop: 'centre',
    motion: 'static',
    source: {
      kind: 'graphic',
      idea: 'The fall',
      claims: claimsOf,
      fallback: 'Vertical 9:16 chart',
    },
  })
  const answer = (shots: unknown[], figures: string[] = []) => JSON.stringify({ shots, figures })

  it('reads stills with depicts and set, and graphics', () => {
    const shots = parsePointPlan(
      answer([ns(0, { depicts: [' ricardo '], set: 'the vault' }), ng(8), lib(16, 2)]),
      nl,
    )
    expect(shots[0]!.source).toEqual({
      kind: 'still',
      prompt: 'Vertical 9:16 close-up of a vault',
      depicts: [' ricardo '],
      set: 'the vault',
    })
    expect(shots[1]!.source).toEqual({
      kind: 'graphic',
      idea: 'The fall',
      claims: [1],
      fallback: 'Vertical 9:16 chart',
    })
  })

  it('refuses a film picture, an unknown cast name and an unknown set', () => {
    const bad = answer([lib(0, 1), ns(8, { depicts: ['Helen'] }), ns(16, { set: 'The attic' })])
    expect(() => parsePointPlan(bad, nl)).toThrow(
      /depicts Helen, who is not in the cast: Ricardo, Priya/,
    )
    expect(() => parsePointPlan(bad, nl)).toThrow(
      /uses a film picture; New for the Short uses only graphics/,
    )
    expect(() => parsePointPlan(bad, nl)).toThrow(
      /The attic, which is not one of the sets: The vault/,
    )
  })

  it('refuses a graphic with no claims or a claim number out of range', () => {
    expect(() => parsePointPlan(answer([ns(0), ng(8, [])]), nl)).toThrow(/at least one claim/)
    expect(() => parsePointPlan(answer([ns(0), ng(8, [3])]), nl)).toThrow(/claim 3/)
  })

  it('collapses repeated claim numbers and refuses a graphic citing more than eight', () => {
    const many = { ...nl, claimCount: 12 }
    const shots = parsePointPlan(answer([ns(0), ng(8, [1, 1, 2, 1])]), many)
    expect(shots[1]!.source).toMatchObject({ kind: 'graphic', claims: [1, 2] })
    const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9]
    expect(() => parsePointPlan(answer([ns(0), ng(8, nine)]), many)).toThrow(
      /shot 2 cites more than 8 claims/,
    )
    expect(
      parsePointPlan(answer([ns(0), ng(8, [...nine.slice(0, 8), 8, 8])]), many)[1]!.source,
    ).toMatchObject({ claims: nine.slice(0, 8) })
  })

  it('asks again when the answer leaves out "figures", and accepts an empty list', () => {
    const noFigures = JSON.stringify({ shots: [ns(0), ng(8)] })
    expect(() => parsePointPlan(noFigures, nl)).toThrow(/figures/)
    expect(() => parsePointPlan(answer([ns(0), ng(8)], []), nl)).not.toThrow()
  })

  it('refuses over eight stills or three graphics', () => {
    const stills = Array.from({ length: 9 }, (_, i) => ns(i * 3))
    expect(() => parsePointPlan(answer(stills), nl)).toThrow(/9 new stills/)
    const graphics = [ns(0), ng(3), ng(6), ng(9), lib(12, 2)]
    expect(() => parsePointPlan(answer(graphics), nl)).toThrow(/4 graphics/)
  })

  const figureWords = [
    'a',
    'fall',
    'of',
    '20%',
    'in',
    'nine',
    'days',
    'then',
    'nothing',
    'more',
  ].map((text, index) => ({ index, text, startMs: index * 400 }))
  const fl = { ...nl, wordCount: 10, words: figureWords.map((w) => w.text) }

  it('matches a figure across % and per cent and refuses one with no graphic', () => {
    expect(() =>
      parsePointPlan(answer([ns(0), ng(3, [1]), ns(6)], ['20 per cent']), fl),
    ).not.toThrow()
    expect(() => parsePointPlan(answer([ns(0), ng(3, [1]), ns(6)], ['20%']), fl)).not.toThrow()
    // digits and spelled-out numbers do not match each other
    const spelled = {
      ...fl,
      words: ['twenty', 'per', 'cent', 'fell', 'a', 'b', 'c', 'd', 'e', 'f'],
    }
    expect(() => parsePointPlan(answer([ns(0), ng(3)], ['20%']), spelled)).toThrow(
      /figure '20%' is not in the voiced words/,
    )
    // matched, but outside every graphic span
    expect(() => parsePointPlan(answer([ns(0), ng(5)], ['20 per cent']), fl)).toThrow(
      /figure '20 per cent' has no graphic/,
    )
    expect(() => parsePointPlan(answer([ns(0), ns(3)], ['20 per cent']), fl)).toThrow(
      /has no graphic/,
    )
  })

  it('lets a fourth figure go without a graphic once three are planned', () => {
    const words4 = ['a', '1%', 'b', '2%', 'c', '3%', 'd', '4%', 'e', 'f']
    const cfg = { ...nl, wordCount: 10, words: words4 }
    const shots = [ns(0), ng(1), ng(3), ng(5), ns(7)]
    expect(() => parsePointPlan(answer(shots, ['1%', '2%', '3%', '4%']), cfg)).not.toThrow()
    expect(() =>
      parsePointPlan(answer([ns(0), ng(1), ng(3), ns(5), ns(7)], ['1%', '2%', '4%']), cfg),
    ).toThrow(/figure '4%' has no graphic/)
  })

  it('film mode still drops new pictures over four without a throw', () => {
    const { notes, note } = collect()
    const shots = parsePointPlan(
      plan([lib(0), still(3), still(6), still(9), still(12), still(15)]),
      { wordCount: 30, libraryCount: 2, pictures: 'film' },
      note,
    )
    expect(shots).toHaveLength(5)
    expect(notes).toHaveLength(1)
  })

  it('mocks a new-mode plan the parser accepts', () => {
    const w = Array.from({ length: 40 }, (_, i) => ({ index: i, text: `w${i}`, startMs: i * 400 }))
    const shots = mockPointPlan(w, newLibrary, 'new', 2)
    expect(shots.map((s) => s.source.kind)).toEqual(['still', 'still', 'graphic', 'still', 'still'])
    expect(shots[2]!.source).toMatchObject({ kind: 'graphic', claims: [1] })
    expect(shots[0]!.source).toMatchObject({ depicts: [], set: null })
    expect(parsePointPlan(answer(shots), { ...nl, wordCount: 40 })).toEqual(shots)
    expect(mockPointPlan(w, newLibrary, 'new', 0).every((s) => s.source.kind === 'still')).toBe(
      true,
    )
    expect(mockPointPlan(w, newLibrary, 'film')).toEqual(mockPointPlan(w, newLibrary))
  })

  it('never mocks more new stills than the rule book allows, whatever the length', () => {
    const w = Array.from({ length: 200 }, (_, i) => ({ index: i, text: `w${i}`, startMs: i * 400 }))
    const shots = mockPointPlan(w, newLibrary, 'new', 2)
    expect(shots.filter((s) => s.source.kind === 'still').length).toBeLessThanOrEqual(
      SHORT_RULES.newStillsMax,
    )
    expect(shots[0]!.startWord).toBe(0)
    expect(parsePointPlan(answer(shots), { ...nl, wordCount: 200 })).toEqual(shots)
  })
})

describe('Graphics only (decision 581)', () => {
  const gLibrary: PlanLibraryEntry[] = [
    ...library,
    {
      ref: 2,
      type: 'chart',
      payloadKind: 'graphic-code',
      covered: 'Shares fell 20 per cent.',
      brief: 'A falling share price chart',
      chapterIndex: 1,
    },
    {
      ref: 3,
      type: 'chart',
      payloadKind: 'chart',
      covered: 'Nine days.',
      brief: 'A nine day counter',
      chapterIndex: 1,
    },
  ]
  const claims = [
    { n: 1, text: 'Shares fell 20 per cent in nine days.' },
    { n: 2, text: 'The fund held 1.2 billion euros.' },
  ]
  const input = {
    bible: FIRST_CHANNEL_IN_USE,
    script,
    words,
    library: gLibrary,
    sourceChapters: [0, 1],
    note: 'Open on the billion',
    pictures: 'graphics' as const,
    claims,
  }
  const r = buildPointPlanRequest(input)
  const userText = r.messages.map((m) => m.content).join('\n')
  const flat = [r.system, userText].join('\n').replace(/\s+/g, ' ')

  const gl = {
    wordCount: 30,
    libraryCount: 4,
    library: gLibrary,
    pictures: 'graphics' as const,
    claimCount: 2,
    words: Array.from({ length: 30 }, (_, i) => `w${i}`),
  }
  const g = (startWord: number, claimsOf: number[] = [1]) => ({
    startWord,
    crop: 'centre',
    motion: 'static',
    source: {
      kind: 'graphic',
      idea: 'The fall',
      claims: claimsOf,
      fallback: 'Vertical 9:16 wide of an empty vault',
    },
  })
  const answer = (shots: unknown[], figures: string[] = []) => JSON.stringify({ shots, figures })

  it('asks for a graphic in every shot, and offers no other kind of picture', () => {
    expect(flat).toContain('Every shot is a designed graphic')
    expect(r.system).not.toContain('"kind": "still"')
    expect(r.system).not.toContain('"kind": "stock"')
    expect(r.system).not.toContain('"depicts"')
    expect(flat).toContain('At most 8 graphics')
    expect(flat).toContain('"figures": [string]')
    expect(userText).toContain('Open on the billion')
  })

  it('offers only graphics drawn in code from the film, with their own numbers', () => {
    expect(userText).toContain('2. chart (graphic-code), chapter 1.')
    expect(userText).not.toContain('chart (chart)')
    expect(userText).not.toContain('trading floor in panic')
    expect(userText).toContain('1. Shares fell 20 per cent in nine days.')
  })

  it("opens on the Short's biggest number, or its main claim", () => {
    expect(flat).toContain('biggest number')
    expect(flat).toContain('main claim')
    expect(flat).toContain('starts at word 0')
  })

  // Decision 588: a drawing moves by itself and is never zoomed.
  it('never asks for a zoom, in the request or the mock plan', () => {
    expect(r.system.toLowerCase()).not.toContain('punch')
    expect(flat).toContain('"motion": "static"')
    const planned = mockPointPlan(words, gLibrary, 'graphics', 2)
    expect(planned.map((shot) => shot.motion)).toEqual(planned.map(() => 'static'))
  })

  it('asks for the short settle and not the long hold', () => {
    expect(flat).toContain('0.7 seconds')
    expect(flat).not.toContain('2.2 seconds')
  })

  // A point Short has no end card (decision 537), so its last paragraph gets pictures too.
  it('asks for graphics up to the last word, with no part held back', () => {
    expect(flat).toContain('from the first frame to the last.')
    expect(flat.toLowerCase()).not.toContain('sign-off')
    expect(flat.toLowerCase()).not.toContain('end card')
    expect(flat).not.toContain('or later')
  })

  it('keeps memories whole on a painted channel only', () => {
    expect(r.system).not.toContain(WHOLE_MEMORY_RULE)
    const painted = {
      ...FIRST_CHANNEL_IN_USE,
      bible: { ...FIRST_CHANNEL_IN_USE.bible, medium: 'painting' as const },
    }
    expect(buildPointPlanRequest({ ...input, bible: painted }).system).toContain(WHOLE_MEMORY_RULE)
  })

  it('says so when the film has no graphics or the script no claims', () => {
    const bare = buildPointPlanRequest({ ...input, library, claims: [] })
    const text = bare.messages.map((m) => m.content).join('\n')
    expect(text).toContain('(no graphics: every graphic is new)')
    expect(text).toContain('(none)')
  })

  it('takes new graphics and film graphics, and a line that states no figure', () => {
    const shots = parsePointPlan(answer([g(0), lib(8, 2), g(16, [])]), gl)
    expect(shots.map((s) => s.source.kind)).toEqual(['graphic', 'library', 'graphic'])
    expect(shots[2]!.source).toMatchObject({ claims: [] })
  })

  it('refuses a still, a film picture and a film chart card', () => {
    expect(() => parsePointPlan(answer([g(0), still(8)]), gl)).toThrow(/shot 2 is a still/)
    expect(() => parsePointPlan(answer([g(0), lib(8, 1)]), gl)).toThrow(/shot 2 uses/)
    expect(() => parsePointPlan(answer([g(0), lib(8, 3)]), gl)).toThrow(/shot 2 uses/)
    expect(() => parsePointPlan(answer([g(0), lib(8, 9)]), gl)).toThrow(/library runs 0 to 3/)
    expect(() => parsePointPlan(answer([g(0), stock(8)]), gl)).toThrow(ValidationError)
  })

  it('refuses the same film graphic twice', () => {
    expect(() => parsePointPlan(answer([lib(0, 2), lib(8, 2)]), gl)).toThrow(
      /shot 2 shows library graphic 2 again/,
    )
  })

  it('refuses starts that do not open at word 0, move forward or fit the words', () => {
    expect(() => parsePointPlan(answer([g(2)]), gl)).toThrow(/start at word 0/)
    expect(() => parsePointPlan(answer([g(0), g(8), g(8)]), gl)).toThrow(/after the shot before/)
    expect(() => parsePointPlan(answer([g(0), g(30)]), gl)).toThrow(/the Short has 30/)
  })

  it('refuses over eight graphics, a claim it was not given and more than six claims', () => {
    const nine = Array.from({ length: 9 }, (_, i) => g(i * 3))
    expect(() => parsePointPlan(answer(nine), gl)).toThrow(/9 graphics, over the limit of 8/)
    expect(() => parsePointPlan(answer(nine.slice(0, 8)), gl)).not.toThrow()
    expect(() => parsePointPlan(answer([g(0, [3])]), gl)).toThrow(/claim 3/)
    expect(() =>
      parsePointPlan(answer([g(0, [1, 2, 3, 4, 5, 6, 7])]), { ...gl, claimCount: 9 }),
    ).toThrow(/more than 6 claims/)
  })

  it('makes a graphic drawn over a figure cite the claim the figure comes from', () => {
    const said = [...gl.words]
    said[9] = '20%'
    const limits = { ...gl, words: said }
    expect(() => parsePointPlan(answer([g(0), g(8, [])], ['20 per cent']), limits)).toThrow(
      /shot 2 draws '20 per cent' but cites no claim/,
    )
    expect(() => parsePointPlan(answer([g(0), g(8)], ['20 per cent']), limits)).not.toThrow()
    expect(() => parsePointPlan(answer([g(0), lib(8, 2)], ['20%']), limits)).not.toThrow()
    expect(() => parsePointPlan(answer([g(0)], ['70%']), limits)).toThrow(
      /figure '70%' is not in the voiced words/,
    )
  })

  it('asks no citation for a figure drawn once already', () => {
    const said = [...gl.words]
    said[2] = '40'
    said[14] = '40'
    const limits = { ...gl, words: said }
    // Drawn with its claim in the first; the second mention shows no number.
    expect(() => parsePointPlan(answer([g(0), g(12, [])], ['40']), limits)).not.toThrow()
    expect(() => parsePointPlan(answer([g(0, []), g(12, [])], ['40']), limits)).toThrow(
      /shot 1 draws '40' but cites no claim/,
    )
  })

  it('counts a figure spoken in the last words as spoken and drawn', () => {
    const said = [...gl.words]
    said[27] = '40'
    const limits = { ...gl, words: said }
    expect(() => parsePointPlan(answer([g(0), g(26)], ['40']), limits)).not.toThrow()
    expect(() => parsePointPlan(answer([g(0), g(26, [])], ['40']), limits)).toThrow(
      /shot 2 draws '40' but cites no claim/,
    )
  })

  it('trims an idea to the length the stored plan holds, and says so', () => {
    const long = `${'The pile of cash grows. '.repeat(40)}`.trim()
    expect(long.length).toBeGreaterThan(POINT_GRAPHIC_IDEA_MAX)
    const shot = g(0)
    const { notes, note } = collect()
    const shots = parsePointPlan(
      answer([{ ...shot, source: { ...shot.source, idea: long } }]),
      gl,
      note,
    )
    const { source } = shots[0]!
    if (source.kind !== 'graphic') throw new Error('unreachable')
    expect(source.idea.length).toBeLessThanOrEqual(POINT_GRAPHIC_IDEA_MAX)
    expect(source.idea.endsWith('.')).toBe(true)
    expect(notes).toEqual([{ action: 'trimmed', field: "shot 1's idea" }])
    expect(flat).toContain(`at most ${POINT_GRAPHIC_IDEA_MAX} characters`)
  })

  it('gives a graphic a least length, and exempts the opening from waiting for its figure', () => {
    expect(flat).toContain('never under 4')
    expect(flat).toContain('The opening graphic is the exception')
  })

  it('plans a script with no checked claims at all', () => {
    const said = [...gl.words]
    said[1] = '20%'
    expect(() =>
      parsePointPlan(answer([g(0, []), g(8, [])], ['20%']), { ...gl, claimCount: 0, words: said }),
    ).not.toThrow()
  })

  it('keeps a graphic that starts in the last words', () => {
    const { notes, note } = collect()
    const shots = parsePointPlan(answer([g(0), g(8), g(26)]), gl, note)
    expect(shots.map((s) => s.startWord)).toEqual([0, 8, 26])
    expect(notes).toEqual([])
  })

  it('mocks a plan of graphics alone that its own checks accept, whatever the length', () => {
    for (const length of [3, 30, 40, 200]) {
      const w = Array.from({ length }, (_, i) => ({ index: i, text: `w${i}`, startMs: i * 400 }))
      const limits = { ...gl, wordCount: length, words: w.map((x) => x.text) }
      const shots = mockPointPlan(w, gLibrary, 'graphics', 2)
      expect(shots.length).toBeLessThanOrEqual(SHORT_RULES.graphicsOnlyMax)
      expect(shots.every((s) => s.source.kind !== 'still')).toBe(true)
      expect(parsePointPlan(answer(shots), limits)).toEqual(shots)
      const none = mockPointPlan(w, library, 'graphics', 0)
      expect(
        parsePointPlan(answer(none), { ...limits, library, libraryCount: 2, claimCount: 0 }),
      ).toEqual(none)
    }
  })
})
