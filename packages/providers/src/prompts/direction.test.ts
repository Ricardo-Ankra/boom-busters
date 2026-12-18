import {
  BOOK_CHARACTERS_MAX,
  BOOK_CHARACTERS_WITH_PROTAGONIST_MAX,
  BOOK_OCCUPANTS_MAX,
  BOOK_TEXT_MAX,
  EXAMPLE_SLOT_IDS,
  FIRST_CHANNEL_IN_USE,
} from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import {
  CASTING_RULE,
  buildDirectorsBookRequest,
  mockDirectorsBook,
  parseDirectorsBook,
  repairDirectorsBook,
} from './direction'
import { registerBullet } from './direction-craft-text'
import { PSYCHOLOGY_TEST_BIBLE } from './lift/psychology-bible'
import { describeRepairs } from './repair'
import type { Note, Repair } from './repair'
import type { ScriptClaim } from './script'

const CLAIMS: ScriptClaim[] = [
  {
    id: '01HQ00000000000000000000AA',
    text: 'Markus Braun was chief executive of Wirecard from 2002 to June 2020.',
    sourceUrl: 'https://example.com/braun',
    confidence: 'sourced',
  },
]

const CHAPTERS = [
  {
    title: 'The glass box',
    paragraphs: ['A company that looked solid.'],
    question: 'Where was the cash?',
    withhold: 'The Manila trustee',
  },
  {
    title: 'The missing billions',
    paragraphs: ['By June, the auditors could not find the money.'],
  },
]

describe('buildDirectorsBookRequest', () => {
  const request = buildDirectorsBookRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    centralQuestion: 'How did two billion euros never exist?',
    chapters: CHAPTERS,
    claims: CLAIMS,
  })

  it('routes to the direction task', () => {
    expect(request.task).toBe('direction')
  })

  it('carries the bible in the system prompt', () => {
    expect(request.system).toContain('# Direction craft')
    expect(request.system).toContain('exactly three recurring visual motifs')
  })

  it('says how to choose motifs: this story, never the house furniture (decision 260)', () => {
    expect(request.system).toContain('Motifs are this story')
    expect(request.system).toContain('never the house look')
    expect(request.system).toContain('could belong to any corporate collapse')
  })

  it('shows the outline tension fields and numbers the chapters from 1', () => {
    const body = request.messages.map((message) => message.content).join('\n')
    expect(body).toContain('Central question: How did two billion euros never exist?')
    expect(body).toContain('Chapter 1: The glass box')
    expect(body).toContain('Withholds: The Manila trustee')
    expect(body).toContain('Chapter 2: The missing billions')
  })

  it('makes the claim list the cacheable prefix', () => {
    expect(request.cacheablePrefixMessages).toBe(1)
    expect(request.messages[0]?.content).toContain('Markus Braun was chief executive')
  })

  it('makes likeness the default and keeps guardrails to defamation and mockery', () => {
    expect(request.system).toContain('every one of them is\n  "likeness"')
    expect(request.system).toContain('Never choose "archival-only" yourself')
    expect(request.system).toContain('never keeps them away from desks')
    expect(request.system).toContain('begins with the full name and role')
  })

  it('asks for a face in the identity string, not a job title', () => {
    expect(request.system).toContain('face shape, hair, beard or none')
    expect(request.system).toContain('a job title and a jacket')
  })

  it("gives the palette temperature as the film's light, never a grade or hex code", () => {
    expect(request.system).toContain("The palette's temperature is the film's light")
    expect(request.system).not.toContain('Brand Kit grade')
  })

  it('gives a longer film a bigger answer budget: one chapter entry per chapter', () => {
    const eight = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      chapters: Array.from({ length: 8 }, (_, index) => ({
        title: `Chapter ${index + 1}`,
        paragraphs: ['Words.'],
      })),
      claims: CLAIMS,
    })
    expect(eight.maxTokens).toBeGreaterThan(request.maxTokens)
  })
})

describe('buildDirectorsBookRequest with a cast (decision 253)', () => {
  const cast = [
    {
      name: 'Emad Mostaque',
      role: 'Founder and former CEO, Stability AI',
      identityString: 'Emad Mostaque, founder: oval face, short dark hair, close-cropped beard',
      kind: 'real' as const,
    },
  ]
  const request = buildDirectorsBookRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Stability AI',
    chapters: CHAPTERS,
    claims: CLAIMS,
    cast,
  })

  it('lists the cast ahead of the chapters and requires each as a likeness principal', () => {
    const body = request.messages[1]?.content ?? ''
    expect(body.startsWith('Cast, already photographed')).toBe(true)
    expect(body).toContain('- Emad Mostaque, Founder and former CEO, Stability AI. Identity: Emad')
    expect(request.system).toContain('never drop a cast member')
  })

  it('says nothing about a cast when there is none', () => {
    const bare = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
    })
    expect(bare.messages[1]?.content).not.toContain('Cast, already photographed')
  })

  it('mocks the cast as likeness principals with the exact names', () => {
    const book = mockDirectorsBook({ caseTitle: 'x', chapterCount: 2, cast })
    expect(book.principals[0]).toMatchObject({
      name: 'Emad Mostaque',
      depiction: 'likeness',
      identityString: cast[0]!.identityString,
    })
  })
})

describe('the book keeps the sets the project holds (decision 535)', () => {
  const sets = [
    { name: 'The dinner table', look: 'a long oak table, six chairs, one pendant lamp' },
    { name: "Helen's kitchen", look: '' },
  ]
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }

  it('lists the sets ahead of the cast and asks for the exact names', () => {
    const request = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
      cast: [{ name: 'Ann', role: 'founder', identityString: '', kind: 'real' }],
      sets,
    })
    const body = request.messages[1]?.content ?? ''
    expect(
      body.startsWith('Sets, already built (reuse the exact name for the same place):\n'),
    ).toBe(true)
    expect(body).toContain(
      "- The dinner table. Look: a long oak table, six chairs, one pendant lamp\n- Helen's kitchen\n\nCast, already photographed",
    )
    expect(request.system).toContain('never drop a cast member.\n- A place listed under')
    expect(request.system).toContain('never the same place\n  again under another name.')
  })

  it('gives the rule on its own line in invented mode, with or without a protagonist', () => {
    for (const protagonist of [
      undefined,
      { name: 'Mara', role: 'the viewer', identityString: '' },
    ]) {
      const { system } = buildDirectorsBookRequest({
        bible: invented,
        caseTitle: 'x',
        chapters: CHAPTERS,
        claims: CLAIMS,
        sets,
        ...(protagonist ? { protagonist } : {}),
      })
      expect(system).toMatch(/[^\n]\n- A place listed under "Sets, already built"/)
    }
  })

  it('says nothing about sets when the project has none', () => {
    const request = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
    })
    expect(request.messages[1]?.content).not.toContain('Sets, already built')
    expect(request.system).not.toContain('Sets, already built')
  })

  it('mocks the sets as locations with the exact names, the headquarters after them', () => {
    const book = mockDirectorsBook({ caseTitle: 'x', chapterCount: 1, sets })
    expect(book.locations.map((location) => location.name)).toEqual([
      'The dinner table',
      "Helen's kitchen",
      '[mock] Headquarters',
    ])
    expect(book.locations[1]?.look).toBe("[mock] Helen's kitchen")
    const same = mockDirectorsBook({
      caseTitle: 'x',
      chapterCount: 1,
      sets: [{ name: '[mock] headquarters', look: 'kept' }],
    })
    expect(same.locations).toEqual([{ name: '[mock] headquarters', look: 'kept', occupants: [] }])
  })
})

describe('the book names removed people exactly (decision 536)', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const removedCast = [
    { name: 'Helen', role: 'the viewer', kind: 'invented' as const },
    { name: 'Thomas Gilovich', role: 'psychologist', kind: 'real' as const },
  ]

  it('lists the removed characters after the cast in invented mode, and only them', () => {
    const request = buildDirectorsBookRequest({
      bible: invented,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
      cast: [{ name: 'Daniel', role: 'friend', identityString: '', kind: 'invented' }],
      removedCast,
    })
    const body = request.messages[1]?.content ?? ''
    expect(body).toContain(
      '- Daniel, friend\n\nRemoved from the cast (reuse the exact name if the film still needs this person):\n- Helen, the viewer\n\nChapter 1',
    )
    expect(body).not.toContain('Thomas Gilovich')
    expect(request.system).toMatch(/[^\n]\n- A person listed under "Removed from the cast"/)
    expect(request.system).toContain('Nobody is brought back only because they\n  are listed.')
  })

  it('lists the removed real people in real mode, after the photographed cast', () => {
    const request = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
      removedCast,
      sets: [{ name: 'The lab', look: '' }],
    })
    const body = request.messages[1]?.content ?? ''
    expect(body).toContain(
      'Sets, already built (reuse the exact name for the same place):\n- The lab\n\nRemoved from the cast (reuse the exact name if the film still needs this person):\n- Thomas Gilovich, psychologist\n\nChapter 1',
    )
    expect(body).not.toContain('Helen')
    // One rule per line: the cast rule, the removed rule, the sets rule.
    expect(request.system).toContain(
      'never drop a cast member.\n- A person listed under "Removed from the cast"',
    )
    expect(request.system).toContain('are listed.\n- A place listed under "Sets, already built"')
  })

  it('says nothing about removed people when there is no one of this mode', () => {
    const request = buildDirectorsBookRequest({
      bible: invented,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
      removedCast: [removedCast[1]!],
    })
    expect(request.messages[1]?.content).not.toContain('Removed from the cast')
    expect(request.system).not.toContain('Removed from the cast')
  })

  it('keeps the invented book prompt as it was when nothing is listed', () => {
    const base = { bible: invented, caseTitle: 'x', chapters: CHAPTERS, claims: CLAIMS }
    for (const protagonist of [
      undefined,
      { name: 'Mara', role: 'the viewer', identityString: '' },
    ]) {
      const before = buildDirectorsBookRequest({ ...base, ...(protagonist ? { protagonist } : {}) })
      const after = buildDirectorsBookRequest({
        ...base,
        ...(protagonist ? { protagonist } : {}),
        removedCast: [],
        sets: [],
      })
      expect(after.system).toBe(before.system)
      expect(before.system.endsWith('\n')).toBe(true)
    }
  })

  it('mocks the removed people back under their exact names, with a new look', () => {
    const characters = mockDirectorsBook({
      caseTitle: 'x',
      chapterCount: 1,
      castMode: 'invented',
      removedCast,
    }).characters
    expect(characters.map((c) => c.name)).toEqual(['[mock] Maya', 'Helen'])
    expect(characters[1]?.identityString).toBe('[mock] Helen, the viewer')
    const principals = mockDirectorsBook({
      caseTitle: 'x',
      chapterCount: 1,
      removedCast,
    }).principals
    expect(principals.map((p) => p.name)).toEqual(['Thomas Gilovich', '[mock] The chief executive'])
  })
})

describe('parseDirectorsBook', () => {
  it('parses a fenced completion and checks chapter numbers', () => {
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 })
    const parsed = parseDirectorsBook('```json\n' + JSON.stringify(book) + '\n```', 2)
    expect(parsed.motifs).toHaveLength(3)
  })

  it('refuses a book whose chapters do not match the script', () => {
    const book = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 })
    expect(() => parseDirectorsBook(JSON.stringify(book), 3)).toThrow(/chapter/)
  })

  it('refuses a malformed book with the field named', () => {
    const book = {
      ...mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1 }),
      motifs: ['one'],
    }
    expect(() => parseDirectorsBook(JSON.stringify(book), 1)).toThrow(/motifs/)
  })
})

describe('mockDirectorsBook', () => {
  it('is deterministic, valid, and one chapter entry per chapter', () => {
    const a = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 3 })
    const b = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 3 })
    expect(a).toEqual(b)
    expect(a.chapters.map((chapter) => chapter.chapter)).toEqual([1, 2, 3])
    expect(a.principals[0]?.depiction).toBe('anonymous')
  })
})

describe('the book cannot converge on one symbol (decision 271)', () => {
  const request = buildDirectorsBookRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Stability AI',
    chapters: [{ title: 'The exit', paragraphs: ['He is gone.'] }],
    claims: [],
  })

  it('keeps the anchor object out of the motifs, and the motifs apart', () => {
    expect(request.system).toContain('The anchor object is one object the film returns to')
    expect(request.system).toContain('sharing no head noun with each other or with the')
  })

  it('puts people in the thesis and in the key images', () => {
    expect(request.system).toContain('including its people')
    expect(request.system).toContain('describes how the film looks with its people in it')
    expect(request.system).toContain('led by the people and place the claims name for it')
  })

  it('keeps an era lock off the subject of a frame', () => {
    expect(request.system).toContain('Era locks constrain what a frame may contain')
  })
})

describe("the book's limits (decision 292)", () => {
  const book = () =>
    JSON.parse(JSON.stringify(mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 })))

  it('states every limit in the prompt', () => {
    const rules = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: [{ title: 'The audit', paragraphs: ['A paragraph.'] }],
      claims: [],
    }).system.replace(/\s+/g, ' ')
    expect(rules).toContain(
      'every text value at most 600 characters; 1 to 6 era locks; exactly 3 motifs; at most 12 never-shows, 12 principals and 12 locations (each with at most 4 occupants); one chapter entry per chapter, numbered as given',
    )
  })

  it('trims an era rule over the limit at a sentence instead of refusing the book', () => {
    // The owner's failed redraft (2026-10-08): era rules past 600 characters.
    const answer = book()
    answer.eraLocks[0].rules = 'CRT monitors on every desk. '.repeat(30)
    const parsed = parseDirectorsBook(JSON.stringify(answer), 1)
    expect(parsed.eraLocks[0]!.rules.length).toBeLessThanOrEqual(BOOK_TEXT_MAX)
    expect(parsed.eraLocks[0]!.rules.endsWith('CRT monitors on every desk.')).toBe(true)
  })

  it('keeps the first items of a list over its cap, and the first three of four motifs', () => {
    const answer = book()
    answer.neverShow = Array.from({ length: 14 }, (_, at) => `exclusion ${at}`)
    answer.motifs = ['the badge', 'the server rack', 'the term sheet', 'the logo']
    const parsed = parseDirectorsBook(JSON.stringify(answer), 1)
    expect(parsed.neverShow).toHaveLength(12)
    expect(parsed.neverShow[11]).toBe('exclusion 11')
    expect(parsed.motifs).toEqual(['the badge', 'the server rack', 'the term sheet'])
  })

  it('never trims a name, and still refuses two motifs and wrong chapter numbering', () => {
    const named = book()
    named.principals[0].name = 'N'.repeat(BOOK_TEXT_MAX + 1)
    expect(() => parseDirectorsBook(JSON.stringify(named), 1)).toThrow(/malformed/)

    const twoMotifs = book()
    twoMotifs.motifs = ['the badge', 'the server rack']
    expect(() => parseDirectorsBook(JSON.stringify(twoMotifs), 1)).toThrow(/malformed/)

    const renumbered = book()
    renumbered.chapters[0].chapter = 2
    expect(() => parseDirectorsBook(JSON.stringify(renumbered), 1)).toThrow(/covers chapters/)
  })
})

describe("the book's repairs, in the owner's words (decision 293)", () => {
  const book = () =>
    JSON.parse(JSON.stringify(mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 })))
  const long = 'A sentence about the period that runs on. '.repeat(20)
  const collect = () => {
    const notes: Repair[] = []
    const note: Note = (repair) => {
      notes.push(repair)
    }
    return { notes, note }
  }

  it('names each trimmed text the way the Direction card does', () => {
    const answer = book()
    answer.visualThesis = long
    answer.eraLocks = [
      { span: '1995 to 2008', rules: 'CRT monitors on every desk.' },
      { span: '2008 to 2020', rules: long },
    ]
    answer.palette.note = long
    answer.anchorObject = long
    answer.finalImage = long
    const { notes, note } = collect()
    repairDirectorsBook(answer, note)
    expect(notes).toEqual([
      { action: 'trimmed', field: 'the visual thesis' },
      { action: 'trimmed', field: 'era rule 2' },
      { action: 'trimmed', field: 'the palette note' },
      { action: 'trimmed', field: 'the anchor object' },
      { action: 'trimmed', field: 'the final image' },
    ])
  })

  it('reports each cap, and numbers what it trims as the model wrote the list', () => {
    const answer = book()
    answer.eraLocks = Array.from({ length: 7 }, (_, at) => ({
      span: `${1990 + at}`,
      rules: 'Pagers on every belt.',
    }))
    answer.motifs = ['the badge', long, 'the term sheet', 'the logo']
    answer.neverShow = [long, ...Array.from({ length: 12 }, (_, at) => `exclusion ${at}`)]
    const { notes, note } = collect()
    repairDirectorsBook(answer, note)
    expect(notes).toEqual([
      { action: 'capped', field: 'era locks', kept: 6 },
      { action: 'capped', field: 'motifs', kept: 3 },
      { action: 'trimmed', field: 'motif 2' },
      { action: 'capped', field: 'never-shows', kept: 12 },
      { action: 'trimmed', field: 'never-show 1' },
    ])
  })

  it("names a person's and a place's fields by name, and a chapter's by its number", () => {
    const answer = book()
    answer.principals = [
      {
        name: 'Emad Mostaque',
        role: long,
        depiction: 'likeness',
        identityString: long,
        guardrail: long,
      },
      ...Array.from({ length: 12 }, (_, at) => ({
        name: `Person ${at}`,
        role: 'Director',
        depiction: 'anonymous',
        identityString: 'A face.',
        guardrail: 'Never mocked.',
      })),
    ]
    answer.locations = [
      { name: 'The Server Hall', look: long },
      ...Array.from({ length: 12 }, (_, at) => ({ name: `Room ${at}`, look: 'A room.' })),
    ]
    answer.chapters[0].moodShift = long
    answer.chapters[0].keyImage = long
    const { notes, note } = collect()
    repairDirectorsBook(answer, note)
    expect(notes).toEqual([
      { action: 'capped', field: 'principals', kept: 12 },
      { action: 'trimmed', field: "Emad Mostaque's role" },
      { action: 'trimmed', field: "Emad Mostaque's identity" },
      { action: 'trimmed', field: "Emad Mostaque's guardrail" },
      { action: 'capped', field: 'locations', kept: 12 },
      { action: 'trimmed', field: "The Server Hall's look" },
      { action: 'trimmed', field: "chapter 1's mood shift" },
      { action: 'trimmed', field: "chapter 1's key image" },
    ])
  })

  it('notes nothing for a book within its limits', () => {
    const { notes, note } = collect()
    parseDirectorsBook(JSON.stringify(book()), 1, note)
    expect(notes).toEqual([])
  })

  it('reads as one line for the card, and leaves every fact as the model wrote it', () => {
    const answer = book()
    answer.eraLocks[0].rules = long
    answer.principals = [
      {
        name: 'Emad Mostaque',
        role: 'Founder',
        depiction: 'likeness',
        identityString: long,
        guardrail: 'Never mocked.',
      },
    ]
    answer.neverShow = Array.from({ length: 14 }, (_, at) => `exclusion ${at}`)
    const { notes, note } = collect()
    const parsed = parseDirectorsBook(JSON.stringify(answer), 1, note)
    expect(describeRepairs(notes)).toBe(
      "Trimmed to fit: era rule 1; Emad Mostaque's identity. Kept the first 12 never-shows.",
    )
    expect(parsed.principals[0]).toMatchObject({
      name: 'Emad Mostaque',
      role: 'Founder',
      depiction: 'likeness',
    })
    expect(parsed.eraLocks[0]!.span).toBe(answer.eraLocks[0].span)
    expect(parsed.palette).toMatchObject({
      accent: answer.palette.accent,
      temperature: answer.palette.temperature,
    })
  })
})

describe('buildDirectorsBookRequest for a second channel (the channel bible lift)', () => {
  const inUse = { bible: PSYCHOLOGY_TEST_BIBLE, slotIds: EXAMPLE_SLOT_IDS }
  const build = (bible = inUse) =>
    buildDirectorsBookRequest({ bible, caseTitle: 'Stanford', chapters: CHAPTERS, claims: CLAIMS })

  it("reads the channel's premise, register and guardrail wording", () => {
    const { system } = build()
    expect(system).toContain(
      `a documentary about ${PSYCHOLOGY_TEST_BIBLE.examples['direction-premise']}, writing`,
    )
    expect(system).toContain(registerBullet(PSYCHOLOGY_TEST_BIBLE.visualRegister))
    expect(system).toContain(PSYCHOLOGY_TEST_BIBLE.examples['direction-guardrail-book']!)
    expect(system).not.toContain('Netflix')
    expect(system).not.toContain('corporate collapse')
  })

  it('appends no rules block for a channel with no direction rules', () => {
    expect(build().system).not.toContain("This channel's rules")
  })

  it("appends the channel's own direction rules after the craft, exactly as typed", () => {
    const rules = 'Shoot every interview on a plain grey wall. [[example:direction-premise]] stays.'
    const { system } = build({
      ...inUse,
      bible: { ...PSYCHOLOGY_TEST_BIBLE, directionRulesMd: rules },
    })
    const at = system.indexOf("## This channel's rules")
    expect(at).toBeGreaterThan(system.indexOf('Shot rules adapted in part from'))
    expect(system.slice(at)).toContain(`\n\n${rules}`)
    expect(system.indexOf('Limits (the app checks them)')).toBeGreaterThan(at)
  })
})

describe('mock book characters in invented mode', () => {
  const member = (name: string) => ({
    name,
    role: 'Patient',
    identityString: `${name} look`,
    kind: 'invented' as const,
  })

  it('lists the seeded default protagonist once, with the cast look', () => {
    const book = mockDirectorsBook({
      caseTitle: 'x',
      chapterCount: 1,
      castMode: 'invented',
      cast: [member('[mock] Maya')],
    })
    expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya'])
    expect(book.characters[0]!.identityString).toBe('[mock] Maya look')
  })

  it('never exceeds the character limit', () => {
    const book = mockDirectorsBook({
      caseTitle: 'x',
      chapterCount: 1,
      castMode: 'invented',
      cast: Array.from({ length: BOOK_CHARACTERS_MAX + 2 }, (_, at) => member(`P${at}`)),
    })
    expect(book.characters).toHaveLength(BOOK_CHARACTERS_MAX)
    expect(book.characters.map((c) => c.name).slice(0, 3)).toEqual(['[mock] Maya', 'P0', 'P1'])
  })
})

describe('invented cast mode', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const maya = {
    name: 'Maya',
    role: 'the viewer',
    identityString: 'late twenties, grey hoodie',
    guardrail: 'never mocked',
  }
  const validBook = mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 2 })

  it('asks for characters and archival-only real people in invented mode', () => {
    const { system, messages } = buildDirectorsBookRequest({
      bible: invented,
      caseTitle: 'Wirecard',
      chapters: CHAPTERS,
      claims: CLAIMS,
      cast: [{ name: 'Maya', role: 'the viewer', identityString: 'grey hoodie', kind: 'invented' }],
    })
    expect(system).toContain('"characters"')
    expect(system).toContain(
      'Real people the claims name are never generated: depiction "archival-only", and their beats are an archival slot or a redirect.',
    )
    expect(system).not.toContain('Cast, already photographed')
    expect(messages[1]!.content).toContain(
      'Characters, already cast (one character each, exact name):\n- Maya, the viewer. Look: grey hoodie',
    )
  })

  it('lists only invented members in the cast message', () => {
    const { messages } = buildDirectorsBookRequest({
      bible: invented,
      caseTitle: 'Wirecard',
      chapters: CHAPTERS,
      claims: CLAIMS,
      cast: [
        { name: 'Markus Braun', role: 'chief executive', identityString: '', kind: 'real' },
        { name: 'Maya', role: 'the viewer', identityString: 'grey hoodie', kind: 'invented' },
      ],
    })
    expect(messages[1]!.content).not.toContain('Markus Braun')
  })

  it('never mentions characters in real mode', () => {
    const { system } = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      chapters: CHAPTERS,
      claims: CLAIMS,
    })
    expect(system).not.toContain('"characters"')
  })

  it('drops characters a model volunteers in real mode', () => {
    const book = parseDirectorsBook(
      JSON.stringify({ ...validBook, characters: [maya] }),
      validBook.chapters.length,
    )
    expect(book.characters).toEqual([])
  })

  it('keeps characters in invented mode and trims an overlong look', () => {
    const notes: Repair[] = []
    const book = parseDirectorsBook(
      JSON.stringify({ ...validBook, characters: [{ ...maya, identityString: 'x'.repeat(700) }] }),
      validBook.chapters.length,
      (repair) => notes.push(repair),
      'invented',
    )
    expect(book.characters[0]!.identityString.length).toBeLessThanOrEqual(BOOK_TEXT_MAX)
    expect(notes).toContainEqual({ action: 'trimmed', field: "Maya's look" })
  })

  it('keeps the first eight characters and says so', () => {
    const notes: Repair[] = []
    const four = Array.from({ length: BOOK_CHARACTERS_MAX + 1 }, (_, at) => `C${at}`).map(
      (name, at) => (at === 0 ? { ...maya, name } : { ...maya, name, role: 'a friend' }),
    )
    const book = parseDirectorsBook(
      JSON.stringify({ ...validBook, characters: four }),
      validBook.chapters.length,
      (repair) => notes.push(repair),
      'invented',
    )
    expect(book.characters).toHaveLength(BOOK_CHARACTERS_MAX)
    expect(describeRepairs(notes)).toContain(`Kept the first ${BOOK_CHARACTERS_MAX} characters`)
  })

  it('mocks one character and no likeness principal in invented mode', () => {
    const book = mockDirectorsBook({ caseTitle: 't', chapterCount: 2, castMode: 'invented' })
    expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya'])
    expect(book.principals.filter((p) => p.depiction === 'likeness')).toEqual([])
  })

  it('mocks every invented cast input as a character', () => {
    const book = mockDirectorsBook({
      caseTitle: 't',
      chapterCount: 2,
      castMode: 'invented',
      cast: [
        { name: 'Sam', role: 'a friend', identityString: 'tall, green coat', kind: 'invented' },
      ],
    })
    expect(book.characters.map((c) => c.name)).toEqual(['[mock] Maya', 'Sam'])
    expect(book.characters[1]!.identityString).toBe('tall, green coat')
  })
})

describe('the channel protagonist in the book', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const mara = {
    name: 'Mara',
    role: 'the viewer, painted',
    identityString: 'a quiet figure in a grey coat',
  }
  const base = { bible: invented, caseTitle: 'Wirecard', chapters: CHAPTERS, claims: CLAIMS }

  it('tells the book the protagonist is already cast and goes first (decision 544)', () => {
    const { system } = buildDirectorsBookRequest({ ...base, protagonist: mara })
    expect(system).toContain(
      `The protagonist is already cast: Mara, the viewer, painted. Use them for the viewer, the 'you' of the narration, and list them first under "characters" with that exact name and their look copied verbatim. Any other cast member whose role calls them the protagonist or the viewer is an extra now: keep them with a new role that says who they are to Mara. Never a second protagonist.`,
    )
  })

  it('does not double the full stop when the role already ends in one', () => {
    const { system } = buildDirectorsBookRequest({
      ...base,
      protagonist: { ...mara, role: 'the viewer, painted.' },
    })
    expect(system).toContain('Mara, the viewer, painted. Use them for the viewer')
    expect(system).not.toContain('painted.. ')
  })

  it('leaves the request byte for byte unchanged without a protagonist', () => {
    expect(buildDirectorsBookRequest(base)).toEqual(
      buildDirectorsBookRequest({ ...base, protagonist: undefined }),
    )
    expect(buildDirectorsBookRequest(base).system).not.toContain('zero to two')
  })

  it('does not apply to a real-cast book', () => {
    const { system } = buildDirectorsBookRequest({
      ...base,
      bible: FIRST_CHANNEL_IN_USE,
      protagonist: mara,
    })
    expect(system).not.toContain('zero to two')
  })

  it('the mock book lists the protagonist first and no invented default', () => {
    const book = mockDirectorsBook({
      caseTitle: 'x',
      chapterCount: 1,
      castMode: 'invented',
      protagonist: 'Mara',
      cast: [{ name: 'Mara', role: 'the viewer', identityString: 'coat', kind: 'invented' }],
    })
    expect(book.characters.map((c) => c.name)).toEqual(['Mara'])
  })
})

describe('the protagonist and the people around them (decision 544)', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const ricardo = {
    name: 'Ricardo',
    role: 'the viewer',
    identityString: 'A man aged about 35 to 45, round tortoiseshell glasses, dark green cardigan',
    guardrail: '',
  }
  const helen = {
    name: 'Helen',
    role: "The protagonist, the 'you' of the narration",
    identityString: 'Woman in her mid forties, mustard cardigan over a cream blouse',
    guardrail: 'never mocked',
  }
  const daniel = {
    name: 'Daniel',
    role: "Helen's husband, across the table",
    identityString: 'Man in his late forties, navy button-down shirt',
    guardrail: 'never mocked',
  }
  const priya = {
    name: 'Priya',
    role: 'A colleague at the board meeting',
    identityString: 'Woman in her late thirties, navy blazer',
    guardrail: 'never mocked',
  }
  const base = { bible: invented, caseTitle: 'Embarrassment', chapters: CHAPTERS, claims: CLAIMS }
  const validBook = mockDirectorsBook({ caseTitle: 'Embarrassment', chapterCount: 2 })
  const parse = (characters: unknown[], protagonist?: typeof ricardo) => {
    const notes: Repair[] = []
    const book = parseDirectorsBook(
      JSON.stringify({ ...validBook, characters }),
      validBook.chapters.length,
      (repair) => notes.push(repair),
      'invented',
      protagonist,
    )
    return { book, notes }
  }

  it('tells the book to list the cast protagonist first, by name, beside eight others at most', () => {
    const { system } = buildDirectorsBookRequest({ ...base, protagonist: ricardo })
    expect(system).toContain(
      '"characters" are the film\'s recurring invented people: Ricardo first, the protagonist already cast, who stands for "you" in the narration, then only people who appear in more than one location, as few as the story allows, at most 8 others.',
    )
    expect(system).toContain('at most 9 characters (Ricardo and up to 8 others)')
    expect(system).toContain(
      'Any other cast member whose role calls them the protagonist or the viewer is an extra now',
    )
    expect(system).not.toContain('the first always the protagonist')
  })

  it('asks for a partner the protagonist would realistically have, by the word wife or husband', () => {
    for (const protagonist of [undefined, ricardo]) {
      const { system } = buildDirectorsBookRequest({
        ...base,
        ...(protagonist ? { protagonist } : {}),
      })
      expect(system).toContain("a man's partner is his wife, a woman's partner is her husband")
    }
    const real = buildDirectorsBookRequest({ ...base, bible: FIRST_CHANNEL_IN_USE })
    expect(real.system).not.toContain('his wife')
  })

  it('puts the protagonist first when the book left them out, with the cast look', () => {
    const { book, notes } = parse(
      [helen, daniel, priya].map((c, at) => (at === 0 ? { ...c, role: 'A friend' } : c)),
      ricardo,
    )
    expect(book.characters.map((c) => c.name)).toEqual(['Ricardo', 'Helen', 'Daniel', 'Priya'])
    expect(book.characters[0]!.identityString).toBe(ricardo.identityString)
    expect(describeRepairs(notes)).toContain('Ricardo')
  })

  it('moves the protagonist to the front and keeps the cast look verbatim', () => {
    const { book } = parse(
      [{ ...priya }, { ...ricardo, identityString: 'a man in a coat' }],
      ricardo,
    )
    expect(book.characters.map((c) => c.name)).toEqual(['Ricardo', 'Priya'])
    expect(book.characters[0]!.identityString).toBe(ricardo.identityString)
  })

  it('never cuts the protagonist when the book writes too many', () => {
    const others = Array.from({ length: BOOK_CHARACTERS_MAX + 1 }, (_, at) => ({
      ...priya,
      name: `O${at}`,
    }))
    const { book } = parse([...others, ricardo], ricardo)
    expect(book.characters.map((c) => c.name)).toHaveLength(BOOK_CHARACTERS_WITH_PROTAGONIST_MAX)
    expect(book.characters[0]!.name).toBe('Ricardo')
  })

  it('refuses a second character who claims the viewer, naming both', () => {
    expect(() => parse([ricardo, helen, priya], ricardo)).toThrow(/Helen.*Ricardo/)
  })

  it('reads "the viewer\'s sister" as a relation, not a claim', () => {
    const { book } = parse([ricardo, { ...priya, role: "the viewer's sister" }], ricardo)
    expect(book.characters).toHaveLength(2)
  })

  it("corrects a man's partner to his wife", () => {
    const wife = { ...helen, role: "Ricardo's partner, across the table" }
    const { book, notes } = parse([ricardo, wife], ricardo)
    expect(book.characters[1]!.role).toBe("Ricardo's wife, across the table")
    expect(notes).toContainEqual({
      action: 'corrected',
      field: "Helen's role",
      from: "Ricardo's partner, across the table",
      to: "Ricardo's wife, across the table",
    })
  })

  it("corrects a woman's spouse to her husband when she is the book's own protagonist", () => {
    const { book } = parse([
      { ...helen, role: 'the viewer' },
      { ...daniel, role: "Helen's spouse" },
    ])
    expect(book.characters[1]!.role).toBe("Helen's husband")
  })

  it('refuses a husband for a man, saying what to cast instead', () => {
    const husband = { ...daniel, role: "Ricardo's husband" }
    expect(() => parse([ricardo, husband], ricardo)).toThrow(
      /Daniel is written as Ricardo's husband, but Ricardo is a man: cast his wife, with a woman's look/,
    )
  })

  it("refuses a wife written with a man's look", () => {
    const wife = { ...daniel, role: "Ricardo's wife" }
    expect(() => parse([ricardo, wife], ricardo)).toThrow(
      /Daniel, Ricardo's wife, has a man's look/,
    )
  })

  it('leaves a partner alone when the protagonist look does not say man or woman', () => {
    const vague = { ...ricardo, identityString: 'round glasses, green cardigan' }
    const { book } = parse([vague, { ...daniel, role: "Ricardo's partner" }], vague)
    expect(book.characters[1]!.role).toBe("Ricardo's partner")
  })

  it("leaves another character's partner alone", () => {
    const { book } = parse(
      [ricardo, { ...daniel, role: "Priya's husband" }, { ...priya, role: 'a colleague' }],
      ricardo,
    )
    expect(book.characters[1]!.role).toBe("Priya's husband")
  })
})

describe('the casting rule and set occupants', () => {
  const inventedBible = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const requestFor = (mode: 'real' | 'invented') =>
    buildDirectorsBookRequest({
      bible: mode === 'invented' ? inventedBible : FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
    })
  const sixOccupants = Array.from({ length: 6 }, (_, at) => ({
    label: `the person ${at}`,
    look: 'fifties, stocky',
  }))
  const book = () =>
    JSON.parse(JSON.stringify(mockDirectorsBook({ caseTitle: 'x', chapterCount: 1 })))

  it('states the casting rule in both modes', () => {
    for (const mode of ['real', 'invented'] as const) {
      expect(requestFor(mode).system).toContain(CASTING_RULE)
    }
    expect(CASTING_RULE).toContain('more than one location')
    expect(CASTING_RULE).toContain('"occupants"')
  })

  it('keeps every person the claims name a principal in real mode, whatever the locations', () => {
    const line = 'A person the claims name is always a principal, in one location or many.'
    expect(CASTING_RULE).toContain(line)
    expect(requestFor('real').system).toContain(line)
    expect(CASTING_RULE).not.toContain('Cast only people who appear in more than one location')
  })

  it('asks for as few characters as the story allows, never "one to N"', () => {
    const { system } = requestFor('invented')
    expect(system).not.toMatch(/one to \d/)
    expect(system).not.toContain(`one to ${BOOK_CHARACTERS_MAX}`)
    expect(system).toContain('as few as the story allows')
    expect(system).toContain(`at most ${BOOK_CHARACTERS_MAX} characters`)
  })

  it('asks for occupants on each location in the JSON shape', () => {
    expect(requestFor('real').system).toContain(
      '"locations": [{"name", "look", "occupants"?: [{"label", "look"}]}]',
    )
  })

  it('trims a location to four occupants with a repair note', () => {
    const answer = book()
    answer.locations = [{ name: 'Kitchen', look: 'x', occupants: sixOccupants }]
    const notes: Repair[] = []
    const parsed = parseDirectorsBook(JSON.stringify(answer), 1, (repair) => {
      notes.push(repair)
    })
    expect(parsed.locations[0]!.occupants).toHaveLength(BOOK_OCCUPANTS_MAX)
    expect(notes).toContainEqual({
      action: 'capped',
      field: "Kitchen's occupants",
      kept: BOOK_OCCUPANTS_MAX,
    })
    expect(describeRepairs(notes)).toMatch(/occupants/)
  })

  it('reads null occupants as none and drops a blank occupant with a note', () => {
    const answer = book()
    answer.locations = [
      { name: 'Hall', look: 'x', occupants: null },
      {
        name: 'Kitchen',
        look: 'x',
        occupants: [
          { label: 'the father', look: '50s' },
          { label: '  ', look: '40s' },
          { label: 'the son', look: '' },
        ],
      },
    ] as never
    const notes: Repair[] = []
    const parsed = parseDirectorsBook(JSON.stringify(answer), 1, (repair) => {
      notes.push(repair)
    })
    expect(parsed.locations[0]!.occupants).toEqual([])
    expect(parsed.locations[1]!.occupants).toEqual([{ label: 'the father', look: '50s' }])
    expect(notes.filter((n) => n.action === 'dropped').map((n) => n.field)).toEqual([
      "Kitchen's occupant 2",
      "Kitchen's occupant 3",
    ])
  })

  it("trims an occupant's text", () => {
    const answer = book()
    answer.locations = [
      { name: 'Kitchen', look: 'x', occupants: [{ label: 'the father', look: 'x'.repeat(900) }] },
    ]
    const parsed = parseDirectorsBook(JSON.stringify(answer), 1)
    expect(parsed.locations[0]!.occupants[0]!.look.length).toBeLessThanOrEqual(BOOK_TEXT_MAX)
  })

  it('trims ten characters to the ceiling with a repair note', () => {
    const answer = book()
    answer.characters = Array.from({ length: 10 }, (_, at) => ({
      name: `Person${at}`,
      role: 'a friend',
      identityString: 'thirties',
      guardrail: 'never mocked',
    }))
    const notes: Repair[] = []
    const repaired = repairDirectorsBook(
      answer,
      (repair) => {
        notes.push(repair)
      },
      'invented',
    ) as { characters: unknown[] }
    expect(repaired.characters).toHaveLength(BOOK_CHARACTERS_MAX)
    expect(notes).toContainEqual({
      action: 'capped',
      field: 'characters',
      kept: BOOK_CHARACTERS_MAX,
    })
  })

  it('lists a set\'s occupants under "Sets, already built"', () => {
    const { messages } = buildDirectorsBookRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'x',
      chapters: CHAPTERS,
      claims: CLAIMS,
      sets: [{ name: 'Kitchen', look: 'warm', occupants: 'the father: 50s; the mother: 40s' }],
    })
    expect(messages[1]!.content).toContain(
      '- Kitchen. Look: warm. Occupants: the father: 50s; the mother: 40s',
    )
  })
})
