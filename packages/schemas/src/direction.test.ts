import { describe, expect, it } from 'vitest'
import {
  BOOK_CHARACTERS_MAX,
  bookPredatesInventedCast,
  castRealPeople,
  castWarnings,
  containsPhrase,
  craftFindings,
  DirectorsBookSchema,
  findingContext,
  mayBecomeStill,
  motifPattern,
  occupantWarnings,
  referenceWarnings,
  renderDirectorsBook,
  repairSummary,
  repairTargets,
  setKeyNoun,
  ownerCastNames,
  paintedPersonBrief,
  PAINTING_BANNED_WORDS,
  realPersonIssue,
  realPersonLook,
  soloPerson,
  withheldPeople,
  withheldPersonIn,
} from './direction'
import type { FindingBrief, FindingContext, FindingSlot, WarnableSlot } from './direction'
import type { ShotBrief, StillBrief } from './visuals'

const book = {
  visualThesis: 'A company that looked solid from the street and hollow from inside.',
  eraLocks: [{ span: '2011 to 2020', rules: 'flat screens, glass offices, smartphones' }],
  palette: { accent: '#c9a227', temperature: 'cold', note: 'gold only on money and signatures' },
  motifs: ['reflections in dark glass', 'empty chairs', 'printed pages under lamplight'],
  anchorObject: 'a bound annual report',
  neverShow: ['cash in bags', 'handcuffs'],
  principals: [
    {
      name: 'Markus Braun',
      role: 'chief executive',
      depiction: 'likeness',
      identityString:
        'Markus Braun, man in his late forties, shaved head, rimless glasses, black turtleneck',
      guardrail: 'shown at podiums and in corridors; never at a desk with documents',
    },
  ],
  locations: [{ name: 'Aschheim headquarters', look: 'glass box on a business park, grey sky' }],
  chapters: [
    {
      chapter: 1,
      dominantShotFamily: 'environment',
      moodShift: 'confident to uneasy',
      keyImage: 'the empty stage after the results presentation',
    },
    {
      chapter: 2,
      dominantShotFamily: 'document',
      moodShift: 'uneasy to exposed',
      keyImage: 'a ledger page with a missing column',
    },
  ],
  finalImage: 'the headquarters at night, one floor lit',
}

describe('DirectorsBookSchema', () => {
  it('accepts a complete book', () => {
    expect(DirectorsBookSchema.safeParse(book).success).toBe(true)
  })

  it('requires exactly three motifs', () => {
    const result = DirectorsBookSchema.safeParse({ ...book, motifs: book.motifs.slice(0, 2) })
    expect(result.success).toBe(false)
  })

  it('requires a guardrail on every principal', () => {
    const principals = [{ ...book.principals[0], guardrail: '' }]
    expect(DirectorsBookSchema.safeParse({ ...book, principals }).success).toBe(false)
  })
})

describe('renderDirectorsBook', () => {
  it('writes the book as prose sections a prompt can carry', () => {
    const text = renderDirectorsBook(DirectorsBookSchema.parse(book))
    expect(text).toContain('Visual thesis:')
    expect(text).toContain(
      'Motifs: reflections in dark glass; empty chairs; printed pages under lamplight',
    )
    expect(text).toContain('Markus Braun (likeness)')
    expect(text).toContain('Chapter 1:')
  })

  it('reads a chapter family as a lean, not a rule (decision 260)', () => {
    expect(renderDirectorsBook(DirectorsBookSchema.parse(book))).toContain(
      'Chapter 1: leans towards environment shots;',
    )
  })

  it('renders the palette as light and skips locations that are sets (decision 287)', () => {
    const withSet = {
      ...book,
      locations: [...book.locations, { name: 'The Stability AI Boardroom', look: 'x' }],
    }
    const text = renderDirectorsBook(DirectorsBookSchema.parse(withSet), {
      sets: ['The Stability AI Boardroom'],
    })
    expect(text).toContain("Light: this film's light runs cold.")
    expect(text).not.toMatch(/#[0-9a-f]{6}/i)
    expect(text).not.toContain('- The Stability AI Boardroom:')
  })
})

const still = (shotSize: 'wide' | 'close', prompt: string): ShotBrief => ({
  type: 'still',
  coversText: 'x',
  description: 'x',
  motion: { kind: 'static' },
  transition: 'cut',
  prompt,
  shotSize,
})

describe('castWarnings', () => {
  it('names each cast member the book left out, case-insensitively, and nothing else', () => {
    expect(castWarnings(book, ['markus braun', 'Jan Marsalek'])).toEqual([
      'the book has no principal for Jan Marsalek; redraft the direction or add them by hand',
    ])
    expect(castWarnings(null, ['Jan Marsalek'])).toEqual([])
    expect(castWarnings(book, [])).toEqual([])
  })
})

describe('bookPredatesInventedCast', () => {
  const realBook = {
    principals: [{ depiction: 'likeness' }, { depiction: 'anonymous' }],
    characters: [],
  }

  it('flags a real-cast book read under an invented bible', () => {
    expect(bookPredatesInventedCast('invented', realBook)).toBe(true)
    // A book stored before books had characters at all reads the same way.
    expect(bookPredatesInventedCast('invented', { principals: realBook.principals })).toBe(true)
  })

  it('leaves the same book alone under a real bible or no mode', () => {
    expect(bookPredatesInventedCast('real', realBook)).toBe(false)
    expect(bookPredatesInventedCast(undefined, realBook)).toBe(false)
  })

  it('leaves an invented book alone, and one the producer emptied of characters', () => {
    expect(
      bookPredatesInventedCast('invented', {
        principals: [{ depiction: 'archival-only' }],
        characters: [{ name: 'Maya' }],
      }),
    ).toBe(false)
    expect(
      bookPredatesInventedCast('invented', {
        principals: [{ depiction: 'archival-only' }, { depiction: 'anonymous' }],
        characters: [],
      }),
    ).toBe(false)
    expect(bookPredatesInventedCast('invented', null)).toBe(false)
  })
})

describe('referenceWarnings: held references nothing names', () => {
  const depicting = (depicts: string[], set?: string): ShotBrief => ({
    type: 'still',
    coversText: 'x',
    description: 'x',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'x',
    shotSize: 'wide',
    depicts,
    ...(set ? { set } : {}),
  })

  it('says so once when no picture brief names any reference', () => {
    const warnings = referenceWarnings(
      [{ brief: still('wide', 'a') }, { brief: still('close', 'b') }],
      ['Markus Braun'],
      ['Aschheim headquarters'],
    )
    expect(warnings[0]).toBe(
      'none of the 2 picture briefs names a reference, so every one is generated without ' +
        'your 1 photographed cast member or 1 photographed set',
    )
    expect(warnings).toContain('no brief depicts Markus Braun, so their photographs are never sent')
    expect(warnings).toContain(
      'no brief names the set "Aschheim headquarters", so its plates are never sent',
    )
  })

  it('drops the headline once anything is used, and names only what is not', () => {
    const warnings = referenceWarnings(
      [{ brief: depicting(['Markus Braun']) }],
      ['Markus Braun', 'Jan Marsalek'],
      [],
    )
    expect(warnings).toEqual(['no brief depicts Jan Marsalek, so their photographs are never sent'])
  })

  // The join that decision 262 exists for: the planner writes the role after
  // the name, and an exact-string check would call a used reference unused.
  it('counts a role-suffixed depicts entry as naming the person', () => {
    expect(
      referenceWarnings(
        [{ brief: depicting(['Markus Braun, chief executive']) }],
        ['Markus Braun'],
        [],
      ),
    ).toEqual([])
  })

  it('counts a named set as used', () => {
    expect(
      referenceWarnings(
        [{ brief: depicting([], 'Aschheim headquarters') }],
        [],
        ['Aschheim headquarters'],
      ),
    ).toEqual([])
  })

  it('is silent when the producer holds no references at all', () => {
    expect(referenceWarnings([{ brief: still('wide', 'a') }], [], [])).toEqual([])
  })

  // A chapter of charts and maps names nobody and is not a miss.
  it('is silent when there are no picture briefs to name anything', () => {
    expect(referenceWarnings([], ['Markus Braun'], [])).toEqual([])
  })
})

describe('containsPhrase and setKeyNoun (decision 271)', () => {
  it('matches whole words, ignoring case and spacing', () => {
    expect(containsPhrase("Parker's money arrived.", 'Parker')).toBe(true)
    expect(containsPhrase('They met on Parkerton Road.', 'Parker')).toBe(false)
    expect(containsPhrase('The Data  Center ran hot.', 'data center')).toBe(true)
    expect(containsPhrase('anything', '   ')).toBe(false)
  })

  it('reads a set by its last word, or its last two when the last is generic', () => {
    expect(setKeyNoun('Venture Capital Boardroom')).toBe('boardroom')
    expect(setKeyNoun('Cloud Computing Data Center')).toBe('data center')
    expect(setKeyNoun('Lobby')).toBe('lobby')
    expect(setKeyNoun('Office')).toBe('office')
    expect(setKeyNoun('')).toBeNull()
  })
})

const at = (
  brief: Partial<FindingBrief> & { type: string },
  chapter = 'chapter 1',
): FindingSlot => ({ chapter, brief: { coversText: 'x', description: 'x', ...brief } })

const ctx = (over: Partial<FindingContext> = {}): FindingContext => ({
  motifs: [],
  eraLocks: [],
  cast: [],
  sets: [],
  occupants: [],
  bannedWords: [],
  ...over,
})

describe('ghosts in a painted film (decision 573)', () => {
  const still = (prompt: string, coversText = 'Your liking arrived just as bare.') =>
    at({ type: 'still', prompt, coversText })
  const ghosts = (slot: FindingSlot, painted = true) =>
    craftFindings([slot], ctx({ painted })).filter((finding) => finding.kind === 'ghost')

  it.each([
    'In that chair a memory of Leila shows as a faint, see-through figure the colour of lamplight.',
    'She sits upright, the back of the chair visible through her.',
    'Held in the black glass is his memory of Leila as she looked that morning.',
    'The window glass holds one imagined scene, softly glowing: Martin sits at a table.',
    'In the window glass beside Ricardo his reflection shows the weekend instead.',
    'In the dark glass of the wall display hangs the faint reflection of Ricardo, the viewer.',
    'Over the picture lie the faint reflections of two seated undergraduates.',
    "Ricardo's own tired reflection hangs in the switched-off display.",
    'A translucent woman stands beside the desk.',
  ])('flags: %s', (prompt) => {
    const found = ghosts(still(prompt))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ slotIndex: 0, repair: 'auto' })
    expect(found[0]!.message).toContain('fills the whole frame')
  })

  it.each([
    "A softer light reflected off the table reaches Ricardo's cheek.",
    'The reflections of the street lamps lie along the wet road.',
    "The lamp's reflection sits on the polished tabletop.",
    'A participant fills in a memory test at a bare desk.',
    'Light comes through a translucent blind, and the lamp casts a warm, even glow.',
    'Ricardo gives Martin a brief handshake across the corner of the meeting table.',
  ])('leaves alone: %s', (prompt) => {
    expect(ghosts(still(prompt))).toEqual([])
  })

  it('lets a sentence about a mirror show a reflection, but never a see-through person', () => {
    const mirror = 'You check the mirror before you leave.'
    expect(ghosts(still('She studies her reflection above the basin.', mirror))).toEqual([])
    expect(ghosts(still('A see-through figure stands behind her.', mirror))).toHaveLength(1)
  })

  it('says nothing on a photograph channel or a slot with no picture prompt', () => {
    expect(ghosts(still('His reflection shows in the glass.'), false)).toEqual([])
    expect(ghosts(at({ type: 'graphic', prompt: 'a memory' }))).toEqual([])
  })
})

describe('motifPattern', () => {
  it('matches the head noun and its plural, never the modifier', () => {
    expect(motifPattern('reflections in dark glass')?.test('her glasses on the desk')).toBe(true)
    expect(motifPattern('server racks')?.test('a rack of servers')).toBe(true)
    expect(motifPattern('[mock] empty chairs')?.test('empty desks')).toBe(false)
    expect(motifPattern('')).toBeNull()
  })
})

// Decision 277: the notes the plan screen used to raise on its own are
// findings now, so the Fix button acts on every one of them.
describe('craftFindings: the notes Fix could not act on', () => {
  const room = (coversText: string, chapter = 'chapter 1', set = 'Venture Capital Boardroom') =>
    at({ type: 'still', coversText, prompt: 'a room', set }, chapter)
  const plain = (chapter = 'chapter 1') => at({ type: 'still', prompt: 'a street' }, chapter)
  const sets = ['Venture Capital Boardroom']

  it('flags the latest shots that keep a set above half a chapter, only as many as needed', () => {
    const slots = [
      room('The money moved.'),
      plain(),
      room('Nobody asked.'),
      plain(),
      room('It kept going.'),
    ]
    const found = craftFindings(slots, ctx({ sets })).filter((f) => f.kind === 'set-heavy')
    expect(found.map((f) => [f.slotIndex, f.repair])).toEqual([[4, 'auto']])
    expect(found[0]!.message).toContain('carries 3 of 5 picture briefs in chapter 1')
  })

  it('says nothing at exactly half a chapter, which is not a majority', () => {
    const slots = [room('a'), plain(), room('b'), plain()]
    expect(craftFindings(slots, ctx({ sets })).some((f) => f.kind === 'set-heavy')).toBe(false)
  })

  it('never flags a shot whose own sentence puts it in the room', () => {
    const slots = [
      room('Inside the boardroom.'),
      room('The boardroom went quiet.'),
      room('Back in the boardroom, they voted.'),
      plain(),
    ]
    expect(craftFindings(slots, ctx({ sets })).some((f) => f.kind === 'set-heavy')).toBe(false)
  })

  it('flags a set the film does not hold, naming the ones it does', () => {
    const found = craftFindings([room('x', 'chapter 1', 'A car park')], ctx({ sets }))
    expect(found.map((f) => [f.kind, f.repair])).toEqual([['unknown-set', 'auto']])
    expect(found[0]!.message).toContain('"Venture Capital Boardroom"')
  })

  it('flags a set even when the film holds no sets at all', () => {
    const found = craftFindings([room('x', 'chapter 1', 'A car park')], ctx())
    expect(found[0]).toMatchObject({ kind: 'unknown-set' })
    expect(found[0]!.message).toContain('the film has no sets')
  })

  it('flags each still whose prompt carries a banned word, naming every word once', () => {
    const slots = [
      at({ type: 'still', prompt: 'A cinematic, stunning, cinematic corridor' }),
      at({ type: 'still', prompt: 'A plain corridor' }),
    ]
    const found = craftFindings(slots, ctx({ bannedWords: ['cinematic', 'stunning'] }))
    expect(found.map((f) => [f.kind, f.slotIndex])).toEqual([['banned-word', 0]])
    expect(found[0]!.message).toContain('"cinematic" or "stunning"')
  })

  it('matches the painting words as whole words, and "mm" as a lens figure', () => {
    const painting = [...PAINTING_BANNED_WORDS]
    const clean = at({
      type: 'still',
      prompt:
        'Summer light, dimmed, shimmering over a community hall, a telephoto shot, a photocopier, immediately',
    })
    expect(craftFindings([clean], ctx({ bannedWords: painting }))).toEqual([])
    const hit = at({ type: 'still', prompt: 'A 35mm photograph of a hall, shallow depth of field' })
    const found = craftFindings([hit], ctx({ bannedWords: painting }))
    expect(found).toHaveLength(1)
    expect(found[0]!.message).toContain('"photograph"')
    expect(found[0]!.message).toContain('"mm"')
    expect(found[0]!.message).toContain('"depth of field"')
  })

  it('keeps the house list as a plain substring match', () => {
    const slot = at({ type: 'still', prompt: 'An unprofessional corridor' })
    expect(craftFindings([slot], ctx({ bannedWords: ['professional'] }))).toHaveLength(1)
  })
})

describe('craftFindings (decision 271)', () => {
  it('flags the third shot of one size in a row, then counts again from there', () => {
    const slots = Array.from({ length: 6 }, () => at({ type: 'still', shotSize: 'wide' }))
    expect(craftFindings(slots, ctx()).map((f) => [f.kind, f.slotIndex, f.repair])).toEqual([
      ['size-run', 2, 'auto'],
      ['size-run', 5, 'auto'],
    ])
  })

  it('lets a chart break a run of photographs, whatever size it is tagged', () => {
    const slots = [
      at({ type: 'still', shotSize: 'wide' }),
      at({ type: 'chart', shotSize: 'wide' }),
      at({ type: 'still', shotSize: 'wide' }),
      at({ type: 'still', shotSize: 'wide' }),
    ]
    expect(craftFindings(slots, ctx())).toEqual([])
  })

  it('flags the third photograph of a run that starts after a chart', () => {
    const wide = (type: string) => at({ type, shotSize: 'wide' })
    const slots = ['still', 'still', 'chart', 'still', 'still', 'still'].map(wide)
    expect(craftFindings(slots, ctx()).map((f) => f.slotIndex)).toEqual([5])
  })

  it('never flags a chart, whose brief carries claim references', () => {
    const charts = Array.from({ length: 3 }, () =>
      at({ type: 'chart', shotSize: 'graphic', coversText: 'Mostaque inside the boardroom.' }),
    )
    expect(
      craftFindings(
        charts,
        ctx({
          cast: [{ name: 'Emad Mostaque', photographed: true }],
          sets: ['Venture Capital Boardroom'],
        }),
      ),
    ).toEqual([])
  })

  it('flags a motif after its first use in a chapter, and an adjacent repeat across chapters', () => {
    const motifs = ['server racks']
    const hit = (chapter: string) =>
      at({ type: 'still', shotSize: 'wide', prompt: 'rows of racks' }, chapter)
    const miss = (chapter: string) =>
      at({ type: 'still', shotSize: 'close', prompt: 'a desk' }, chapter)
    const indexes = (slots: FindingSlot[]) =>
      craftFindings(slots, ctx({ motifs })).map((f) => f.slotIndex)
    expect(indexes([hit('chapter 1'), miss('chapter 1'), hit('chapter 1')])).toEqual([2])
    expect(indexes([hit('chapter 1'), hit('chapter 2')])).toEqual([1])
    expect(indexes([hit('chapter 1'), miss('chapter 2'), hit('chapter 2')])).toEqual([])
  })

  it('does not count a motif noun that is only inside the pasted era lock', () => {
    const eraLocks = ['flat-panel LCD monitors, rack-mounted blade servers']
    const motifs = ['a glowing blue server blade in a darkened rack']
    const pasted = (shotSize: string) =>
      at({
        type: 'still',
        shotSize,
        prompt: 'A desk at dusk. 2019 to 2024: flat-panel LCD monitors, rack-mounted blade servers',
      })
    const slots = [pasted('wide'), pasted('close')]
    expect(craftFindings(slots, ctx({ motifs, eraLocks }))).toEqual([])
    // Without the era lock to take out, the old overcount comes back.
    expect(craftFindings(slots, ctx({ motifs })).map((f) => f.kind)).toEqual(['motif-repeat'])
  })

  it('flags a set run only when the sentence does not put the shot there', () => {
    const sets = ['Venture Capital Boardroom']
    const inRoom = (coversText: string, shotSize: string) =>
      at({ type: 'still', shotSize, coversText, set: 'Venture Capital Boardroom' })
    expect(
      craftFindings(
        [inRoom('Inside the boardroom.', 'wide'), inRoom('The money was gone.', 'close')],
        ctx({ sets }),
      ).map((f) => [f.kind, f.slotIndex]),
    ).toEqual([['set-run', 1]])
    expect(
      craftFindings(
        [
          inRoom('Inside the boardroom.', 'wide'),
          inRoom('Back in the boardroom, they argued.', 'close'),
        ],
        ctx({ sets }),
      ),
    ).toEqual([])
  })

  describe('ignored-person, graded by what the fix would cost', () => {
    const cast = [
      { name: 'Emad Mostaque', photographed: true },
      { name: 'Sean Parker', photographed: false },
    ]
    const one = (brief: Partial<FindingBrief> & { type: string }) =>
      craftFindings([at({ shotSize: 'wide', ...brief })], ctx({ cast }))

    it('is auto for a photographed member left off a still', () => {
      expect(one({ type: 'still', coversText: 'Mostaque told the investors.' })).toEqual([
        {
          kind: 'ignored-person',
          slotIndex: 0,
          repair: 'auto',
          message:
            'Emad Mostaque is named here and photographed, but the shot does not show ' +
            'Emad Mostaque; show Emad Mostaque and list the name in "depicts"',
        },
      ])
    })

    it('is manual for an unphotographed member, saying the likeness would come from a description', () => {
      const [finding] = one({ type: 'still', coversText: "Parker's money arrived." })
      expect(finding).toMatchObject({ repair: 'manual' })
      expect(finding?.message).toContain('from a description, with no photograph')
    })

    it('is manual for anyone on a stock slot, saying it would become a generated still', () => {
      expect(one({ type: 'stock', coversText: 'Mostaque told the investors.' })).toEqual([
        {
          kind: 'ignored-person',
          slotIndex: 0,
          repair: 'manual',
          message:
            'Emad Mostaque is named here but the shot is stock; fixing makes it a ' +
            'generated still of Emad Mostaque',
        },
      ])
    })

    it('never flags archival, which the producer sources by hand', () => {
      expect(one({ type: 'archival', coversText: 'Mostaque told the investors.' })).toEqual([])
    })

    it('is silent when depicts names the member, role suffix and all', () => {
      expect(
        one({
          type: 'still',
          coversText: 'Mostaque told the investors.',
          depicts: ['Emad Mostaque, founder'],
        }),
      ).toEqual([])
    })

    it('matches the surname as a whole word only', () => {
      expect(one({ type: 'still', coversText: 'They met on Parkerton Road.' })).toEqual([])
    })

    it('matches a surname only as the cast spells it, so a common word is not a person', () => {
      const cast = [{ name: 'Kenneth Lay', photographed: true }]
      const still = (coversText: string) =>
        craftFindings([at({ type: 'still', shotSize: 'wide', coversText })], ctx({ cast }))
      expect(still('The problem lay in the accounts.')).toEqual([])
      expect(still('Lay told the board nothing.')).toHaveLength(1)
    })

    it('reads the surname before a suffix', () => {
      const cast = [{ name: 'Martin Luther King Jr.', photographed: true }]
      expect(
        craftFindings(
          [at({ type: 'still', shotSize: 'wide', coversText: 'King spoke first.' })],
          ctx({ cast }),
        ),
      ).toHaveLength(1)
    })

    it('names people and never refers back with a pronoun', () => {
      const messages = [
        ...one({ type: 'still', coversText: 'Mostaque and Parker met.' }),
        ...one({ type: 'stock', coversText: 'Mostaque and Parker met.' }),
      ].map((f) => f.message)
      expect(messages).toHaveLength(4)
      for (const message of messages) expect(message).not.toMatch(/\b(he|him|his|she|her|hers)\b/i)
    })
  })

  describe('ignored-set', () => {
    const sets = ['Venture Capital Boardroom', 'Cloud Computing Data Center']
    const one = (brief: Partial<FindingBrief> & { type: string }) =>
      craftFindings([at({ shotSize: 'wide', ...brief })], ctx({ sets }))

    // The owner's own example (decision 271).
    it('is auto for a still set in the wrong room', () => {
      expect(
        one({
          type: 'still',
          coversText:
            'Reporting at the time pointed to financial pressure on the business and ' +
            'disagreements inside the boardroom over where it was headed.',
          prompt: 'A high-end, aluminum-chassis rack-mounted AI server unit',
          set: 'Cloud Computing Data Center',
        }),
      ).toEqual([
        {
          kind: 'ignored-set',
          slotIndex: 0,
          repair: 'auto',
          message:
            'the sentence is in Venture Capital Boardroom, but the shot is set in ' +
            '"Cloud Computing Data Center"; set it in "Venture Capital Boardroom"',
        },
      ])
    })

    it('is silent for a still already in that room', () => {
      expect(
        one({
          type: 'still',
          coversText: 'Inside the boardroom.',
          set: 'Venture Capital Boardroom',
        }),
      ).toEqual([])
    })

    it('is manual on stock', () => {
      expect(one({ type: 'stock', coversText: 'Inside the boardroom.' })).toMatchObject([
        { kind: 'ignored-set', repair: 'manual' },
      ])
    })

    it('reads a generic last word together with the word before it', () => {
      expect(one({ type: 'still', coversText: 'The data center ran hot.' })).toMatchObject([
        { kind: 'ignored-set', message: expect.stringContaining('names no set') },
      ])
      expect(one({ type: 'still', coversText: 'At the center of it all was one man.' })).toEqual([])
    })

    it('passes a still already in one of two rooms that share a word', () => {
      const shared = ['Stability AI Boardroom', 'Coatue Boardroom']
      expect(
        craftFindings(
          [
            at({
              type: 'still',
              shotSize: 'wide',
              coversText: 'Inside the boardroom.',
              set: 'Coatue Boardroom',
            }),
          ],
          ctx({ sets: shared }),
        ),
      ).toEqual([])
      expect(
        craftFindings(
          [at({ type: 'still', shotSize: 'wide', coversText: 'Inside the boardroom.' })],
          ctx({ sets: shared }),
        ),
      ).toMatchObject([
        { kind: 'ignored-set', message: expect.stringContaining('or Coatue Boardroom') },
      ])
    })

    it('raises one finding naming every room the sentence could mean', () => {
      const shared = ['Stability AI Boardroom', 'Coatue Boardroom']
      expect(
        craftFindings(
          [at({ type: 'still', shotSize: 'wide', coversText: 'Inside the boardroom.' })],
          ctx({ sets: shared }),
        ).map((f) => [f.repair, f.message]),
      ).toEqual([
        [
          'auto',
          'the sentence is in Stability AI Boardroom or Coatue Boardroom, but the shot names no set; set it in one of them',
        ],
      ])
      expect(
        craftFindings(
          [at({ type: 'stock', shotSize: 'wide', coversText: 'Inside the boardroom.' })],
          ctx({ sets: shared }),
        ).map((f) => [f.repair, f.message]),
      ).toEqual([
        [
          'manual',
          'the sentence is in Stability AI Boardroom or Coatue Boardroom but the shot is stock; fixing makes it a generated still set in one of them',
        ],
      ])
    })
  })

  describe('reuse-linked slots', () => {
    it('raises nothing on a slot that reuses another shot', () => {
      const cast = [{ name: 'Emad Mostaque', photographed: true }]
      const slots: FindingSlot[] = [
        {
          chapter: 'chapter 1',
          linked: true,
          brief: { type: 'still', shotSize: 'wide', coversText: 'Mostaque spoke.' },
        },
      ]
      expect(craftFindings(slots, ctx({ cast }))).toEqual([])
    })

    it('still counts a linked slot in a size run, and flags the next slot it can repair', () => {
      const wide = (linked: boolean): FindingSlot => ({
        ...at({ type: 'still', shotSize: 'wide' }),
        linked,
      })
      expect(
        craftFindings([wide(false), wide(false), wide(true), wide(false)], ctx()).map(
          (f) => f.slotIndex,
        ),
      ).toEqual([3])
    })
  })

  describe('shared camera (decision 275)', () => {
    const brief = (position: string, facing = 'north', set = 'The boardroom') => ({
      type: 'still',
      coversText: `They met at ${position.trim()}.`,
      set,
      camera: { facing, position },
    })
    const context = { motifs: [], eraLocks: [], cast: [], sets: ['The boardroom'], occupants: [] }

    it('flags the second still in a set with the same facing and position', () => {
      const findings = craftFindings(
        [
          { brief: brief('The South doorway ') },
          // The set's name in another case is the same room.
          { brief: brief('the south doorway', 'north', 'the Boardroom') },
          { brief: brief('the window') },
        ],
        context,
      ).filter((finding) => finding.kind === 'shared-camera')
      expect(findings).toEqual([
        {
          kind: 'shared-camera',
          slotIndex: 1,
          repair: 'auto',
          message:
            'the still covering "They met at The South doorway." in "the Boardroom" already stands at "the south doorway" facing north; move the camera',
        },
      ])
    })

    it('does not flag a different facing from the same place, or a linked slot', () => {
      const findings = craftFindings(
        [
          { brief: brief('the doorway') },
          { brief: brief('the doorway', 'east') },
          { brief: brief('the doorway'), linked: true },
        ],
        context,
      ).filter((finding) => finding.kind === 'shared-camera')
      expect(findings).toEqual([])
    })
  })
})

describe('repairTargets, repairSummary and findingContext', () => {
  const cast = [{ name: 'Emad Mostaque', photographed: true }]
  const slots = [
    at({ type: 'still', shotSize: 'wide' }),
    at({ type: 'still', shotSize: 'wide' }),
    // A third wide still AND a photographed name left out: two auto findings on one slot.
    at({ type: 'still', shotSize: 'wide', coversText: 'Mostaque spoke.' }),
    at({ type: 'stock', shotSize: 'close', coversText: 'Mostaque spoke.' }, 'chapter 2'),
  ]
  const findings = craftFindings(slots, ctx({ cast }))

  it('sends a slot once, carrying every finding it has', () => {
    const targets = repairTargets(findings, ['auto'])
    expect(targets.map((t) => t.slotIndex)).toEqual([2])
    expect(targets[0]?.findings.map((f) => f.kind).sort()).toEqual(['ignored-person', 'size-run'])
  })

  it('includes manual findings only when asked', () => {
    expect(repairTargets(findings, ['auto', 'manual']).map((t) => t.slotIndex)).toEqual([2, 3])
  })

  it('counts slots, stills-to-be and chapters for the button', () => {
    expect(repairSummary(slots, findings)).toEqual({ slots: 2, becomeStills: 1, chapters: 2 })
  })

  it('clears only a stock slot with a person or set finding to become a still', () => {
    const person = [{ kind: 'ignored-person' as const }]
    const set = [{ kind: 'ignored-set' as const }]
    const size = [{ kind: 'size-run' as const }]
    expect(mayBecomeStill({ type: 'stock' }, person)).toBe(true)
    expect(mayBecomeStill({ type: 'stock' }, set)).toBe(true)
    expect(mayBecomeStill({ type: 'stock' }, size)).toBe(false)
    expect(mayBecomeStill({ type: 'still' }, person)).toBe(false)
  })

  it('leaves out a cast member the book shows only by archival footage', () => {
    expect(
      findingContext({
        direction: {
          motifs: [],
          eraLocks: [],
          principals: [
            { name: 'Emad Mostaque', depiction: 'archival-only' },
            { name: 'Sean Parker', depiction: 'likeness' },
          ],
        },
        cast: [
          { name: 'Emad Mostaque', photographed: true },
          { name: 'Sean Parker', photographed: true },
          { name: 'Prem Akkaraju', photographed: false },
        ],
        sets: [],
      }).cast.map((member) => member.name),
    ).toEqual(['Sean Parker', 'Prem Akkaraju'])
  })

  it('reads motifs and era-lock rules from the book', () => {
    expect(
      findingContext({
        direction: { motifs: ['m'], eraLocks: [{ span: 's', rules: 'r' }] },
        cast: [],
        sets: [{ name: 'Lobby' }],
      }),
    ).toEqual({
      motifs: ['m'],
      eraLocks: ['r'],
      cast: [],
      sets: ['Lobby'],
      occupants: [],
      bannedWords: [],
      painted: false,
      withheld: [],
      ownerCast: [],
    })
    expect(findingContext({ direction: null, cast: [], sets: [] })).toEqual({
      motifs: [],
      eraLocks: [],
      cast: [],
      sets: [],
      occupants: [],
      bannedWords: [],
      painted: false,
      withheld: [],
      ownerCast: [],
    })
    expect(findingContext({ direction: null, cast: [], sets: [], painted: true }).painted).toBe(
      true,
    )
  })

  it("reads each set's occupant labels, leaving out a set with none", () => {
    expect(
      findingContext({
        direction: null,
        cast: [],
        sets: [
          { name: 'Kitchen', occupants: 'the father: 50s, grey beard\nthe mother: 40s' },
          { name: 'Lobby', occupants: '' },
          { name: 'Hall' },
        ],
      }).occupants,
    ).toEqual([{ set: 'Kitchen', labels: ['the father', 'the mother'] }])
  })
})

describe('book characters', () => {
  const maya = {
    name: 'Maya',
    role: 'the viewer',
    identityString: 'late twenties, grey hoodie',
    guardrail: 'never mocked',
  }
  it('parses a stored book without characters', () => {
    expect(DirectorsBookSchema.parse(book).characters).toEqual([])
  })
  it('keeps a ninth character, the channel protagonist beside eight (decisions 544, 549), and refuses a tenth', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...maya, name: `C${i}` }))
    expect(BOOK_CHARACTERS_MAX).toBe(8)
    expect(DirectorsBookSchema.safeParse({ ...book, characters: many(9) }).success).toBe(true)
    expect(DirectorsBookSchema.safeParse({ ...book, characters: many(10) }).success).toBe(false)
  })
  it('allows four occupants per location and refuses a fifth', () => {
    const occ = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `o${i}`, look: 'x' }))
    const at = (n: number) => ({
      ...book,
      locations: [{ name: 'Kitchen', look: 'x', occupants: occ(n) }],
    })
    expect(DirectorsBookSchema.safeParse(at(4)).success).toBe(true)
    expect(DirectorsBookSchema.safeParse(at(5)).success).toBe(false)
  })
  it('defaults a stored book location to no occupants', () => {
    const parsed = DirectorsBookSchema.parse({
      ...book,
      locations: [{ name: 'Kitchen', look: 'x' }],
    })
    expect(parsed.locations[0]!.occupants).toEqual([])
  })
  it('renders a Characters block after the principals', () => {
    const text = renderDirectorsBook(DirectorsBookSchema.parse({ ...book, characters: [maya] }))
    expect(text).toContain(
      'Characters:\n- Maya, the viewer. Look: late twenties, grey hoodie. Guardrail: never mocked',
    )
    expect(text.indexOf('Principals:')).toBeLessThan(text.indexOf('Characters:'))
  })
  it('renders no Characters block for a book without characters', () => {
    expect(renderDirectorsBook(DirectorsBookSchema.parse(book))).not.toContain('Characters:')
  })
  it('does not warn about a cast member the book carries as a character', () => {
    expect(castWarnings({ principals: [], characters: [{ name: 'Maya' }] }, ['Maya'])).toEqual([])
  })
})

describe('set occupants on the plan screen', () => {
  const kitchen = [{ set: 'Kitchen', labels: ['the father', 'the mother'] }]
  const inKitchen = (prompt: string, extra: Partial<FindingBrief> = {}) =>
    at({ type: 'still', prompt, set: 'Kitchen', ...extra })

  it('flags a still that names an occupant without the flag', () => {
    const findings = craftFindings(
      [inKitchen('Father reaches for the bread.')],
      ctx({ sets: ['Kitchen'], occupants: kitchen }),
    )
    expect(findings.map((f) => f.kind)).toContain('occupants-unflagged')
    expect(findings.find((f) => f.kind === 'occupants-unflagged')?.repair).toBe('auto')
  })

  it('does not flag "fatherly", a flagged shot, or another room', () => {
    const context = ctx({ sets: ['Kitchen', 'Garden'], occupants: kitchen })
    const kinds = (slot: FindingSlot) => craftFindings([slot], context).map((f) => f.kind)
    expect(kinds(inKitchen('A fatherly hand on a shoulder.'))).not.toContain('occupants-unflagged')
    expect(kinds(inKitchen('Father reaches for the bread.', { occupants: true }))).not.toContain(
      'occupants-unflagged',
    )
    expect(
      kinds(at({ type: 'still', prompt: 'Father digs the bed.', set: 'Garden' })),
    ).not.toContain('occupants-unflagged')
  })

  it('does not flag a possessive, and the message covers presence and absence', () => {
    const context = ctx({ sets: ['Kitchen'], occupants: kitchen })
    expect(
      craftFindings([inKitchen("The father's empty chair at the table.")], context).map(
        (f) => f.kind,
      ),
    ).not.toContain('occupants-unflagged')
    expect(
      craftFindings([inKitchen('The father\u2019s coat on a hook.')], context).map((f) => f.kind),
    ).not.toContain('occupants-unflagged')
    const message = craftFindings([inKitchen('Father reaches for the bread.')], context).find(
      (f) => f.kind === 'occupants-unflagged',
    )?.message
    expect(message).toContain('If they are in the frame, set "occupants": true')
    expect(message).toContain('only their absence or belongings, leave the flag out')
  })

  it('does not check a hero brief for the flag', () => {
    const context = ctx({ sets: ['Kitchen'], occupants: kitchen })
    expect(
      craftFindings(
        [at({ type: 'hero', prompt: 'Father reaches for the bread.', set: 'Kitchen' })],
        context,
      ).map((f) => f.kind),
    ).not.toContain('occupants-unflagged')
  })

  const flagged = (set: string): WarnableSlot => ({
    brief: { ...still('wide', 'x'), set, occupants: true } as ShotBrief,
  })

  it('notes an occupants shot whose set has no occupied view', () => {
    expect(
      occupantWarnings(
        [flagged('Kitchen'), flagged('Kitchen')],
        [{ name: 'Kitchen', occupiedView: false }],
      ),
    ).toEqual(['Kitchen has no occupied view yet, so 2 shots show its occupants from words alone'])
  })

  it('is silent when the view exists, no shot is flagged, or the flag is on another set', () => {
    expect(
      occupantWarnings([flagged('Kitchen')], [{ name: 'Kitchen', occupiedView: true }]),
    ).toEqual([])
    expect(
      occupantWarnings([{ brief: still('wide', 'x') }], [{ name: 'Kitchen', occupiedView: false }]),
    ).toEqual([])
    expect(
      occupantWarnings([flagged('Garden')], [{ name: 'Kitchen', occupiedView: false }]),
    ).toEqual([])
  })
})

describe('real people the film never draws (decision 574)', () => {
  const book = {
    principals: [
      { name: 'Nalini Ambady', depiction: 'archival-only' },
      { name: 'Kristin Stecher and Scott Counts', depiction: 'archival-only' },
      { name: 'Dr. Heather M. Gray (co-author)', depiction: 'archival-only' },
      { name: 'Krull', depiction: 'archival-only' },
      { name: 'The raters', depiction: 'archival-only' },
      { name: 'Study volunteers', depiction: 'archival-only' },
      { name: 'Ricardo', depiction: 'archival-only' },
      { name: 'Study participants', depiction: 'anonymous' },
      { name: 'Emad Mostaque', depiction: 'likeness' },
    ],
    characters: [{ name: 'Ricardo' }],
  }
  const withheld = withheldPeople(book)

  it("reads one name each from the book's archival-only people, without its own characters", () => {
    expect(withheld).toEqual([
      'Nalini Ambady',
      'Kristin Stecher',
      'Scott Counts',
      'Heather M. Gray',
      'Krull',
    ])
    expect(withheldPeople(null)).toEqual([])
  })

  it.each([
    'A portrait of nalini ambady at her desk.',
    "Ambady's empty office, late afternoon.",
    'Two researchers, Stecher on the left.',
    'A study room where Gray hands out the forms.',
    'Krull beside a chalkboard.',
  ])('holds back a prompt that names one: %s', (prompt) => {
    expect(realPersonIssue({ prompt }, { withheld })).toMatch(/is a real person/)
  })

  it.each([
    'Gray light fills the study room.',
    'The raters and study volunteers watch a silent clip.',
    'He counts the cards. Counts are chalked on the wall.',
    'A gray wall behind the viewing room.',
    'Emad Mostaque at a podium.',
    'Ricardo at the window.',
    'A bound journal on a research desk.',
  ])('lets through: %s', (prompt) => {
    expect(realPersonIssue({ prompt }, { withheld })).toBeNull()
  })

  it('reads the depicts list too', () => {
    expect(
      realPersonIssue({ prompt: 'A desk.', depicts: ['Nalini Ambady'] }, { withheld }),
    ).toMatch(/Nalini Ambady/)
  })

  it('holds back a request for a real photograph in a painted film alone', () => {
    const brief = { prompt: 'A genuine archival photograph of the two researchers.' }
    expect(realPersonIssue(brief, { painted: true })).toBe(
      'the prompt asks for a "genuine archival photograph", which would be made up',
    )
    expect(realPersonIssue(brief, {})).toBeNull()
  })

  it('is a finding on a picture, never on an archival slot', () => {
    const context = findingContext({
      direction: { motifs: [], eraLocks: [], ...book },
      cast: [],
      sets: [],
    })
    const kinds = (type: string) =>
      craftFindings(
        [{ brief: { type, coversText: 'x', prompt: 'Nalini Ambady at a lectern.' } }],
        context,
      ).map((finding) => [finding.kind, finding.repair])
    expect(kinds('still')).toEqual([['real-person', 'auto']])
    expect(kinds('archival')).toEqual([])
  })
})

describe('a real person the owner cast (decision 589)', () => {
  const held = {
    principals: [
      { name: 'Dr. Thomas Gilovich', depiction: 'archival-only' },
      { name: 'Kenneth Savitsky', depiction: 'archival-only' },
    ],
    characters: [],
  }
  const gilovich = { name: 'Thomas Gilovich', role: 'the psychologist who ran the study' }
  const still = (over: Partial<StillBrief> = {}): StillBrief => ({
    type: 'still',
    coversText: 'Thomas Gilovich ran the experiment.',
    description: 'A real portrait of Thomas Gilovich.',
    shotSize: 'medium',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'A real portrait or lecture picture of Thomas Gilovich.',
    ...over,
  })

  it('is a cast member with a portrait, in an invented film alone', () => {
    const cast = [
      { name: 'Thomas Gilovich', photographed: true },
      { name: 'Kenneth Savitsky', photographed: false },
    ]
    expect(ownerCastNames('invented', cast)).toEqual(['Thomas Gilovich'])
    expect(ownerCastNames('real', cast)).toEqual([])
    expect(ownerCastNames(undefined, cast)).toEqual([])
  })

  it('is no longer held back, and nobody else is let through', () => {
    expect(withheldPeople(held)).toEqual(['Thomas Gilovich', 'Kenneth Savitsky'])
    expect(withheldPeople(held, ['Thomas Gilovich'])).toEqual(['Kenneth Savitsky'])
    expect(withheldPeople(held, ['Dr. Thomas Gilovich'])).toEqual(['Kenneth Savitsky'])
    expect(withheldPeople(held, ['Tom'])).toEqual(['Thomas Gilovich', 'Kenneth Savitsky'])
  })

  it('is one person: a portrait never stands for a group', () => {
    expect(soloPerson('Prof. Thomas Gilovich (Cornell)')).toBe('Thomas Gilovich')
    expect(soloPerson('Thomas Gilovich, psychologist')).toBe('Thomas Gilovich')
    expect(soloPerson('Thomas Gilovich and Kenneth Savitsky')).toBeNull()
    expect(soloPerson('The raters')).toBeNull()
    const group = 'Thomas Gilovich and Kenneth Savitsky'
    expect(ownerCastNames('invented', [{ name: group, photographed: true }])).toEqual([])
    expect(withheldPeople(held, [group])).toHaveLength(2)
  })

  it('may be named only by a shot that lists them as the cast does', () => {
    const film = { withheld: [], ownerCast: ['Dr. Thomas Gilovich'] }
    const prompt = 'Gilovich at a lectern.'
    expect(realPersonIssue({ prompt }, film)).toContain('does not list')
    expect(realPersonIssue({ prompt, depicts: ['Gilovich'] }, film)).toContain('does not list')
    expect(realPersonIssue({ prompt, depicts: ['Dr. Thomas Gilovich'] }, film)).toBeNull()
    expect(realPersonIssue({ prompt: 'An empty desk.' }, film)).toBeNull()
    const painted = paintedPersonBrief(
      still({ prompt, depicts: ['Gilovich', 'Maya'] }),
      { ...gilovich, name: 'Dr. Thomas Gilovich' },
      film,
    )
    expect(painted).toMatchObject({ prompt, depicts: ['Maya', 'Dr. Thomas Gilovich'] })
  })

  it('is told apart from the characters for the planner', () => {
    expect(castRealPeople(held, ['Maya', 'Thomas Gilovich'])).toEqual(['Thomas Gilovich'])
    expect(castRealPeople(null, ['Thomas Gilovich'])).toEqual([])
  })

  it('names the person a held prompt asks for', () => {
    expect(withheldPersonIn(still(), withheldPeople(held))).toBe('Thomas Gilovich')
    expect(withheldPersonIn({ prompt: 'A desk.' }, withheldPeople(held))).toBeNull()
  })

  it('rewrites a prompt that asks for a real picture as a plain portrait', () => {
    const film = { withheld: ['Kenneth Savitsky'], painted: true }
    const painted = paintedPersonBrief(still({ set: 'The lab', occupants: true }), gilovich, film)
    expect(painted).toMatchObject({
      type: 'still',
      coversText: 'Thomas Gilovich ran the experiment.',
      shotSize: 'close',
      depicts: ['Thomas Gilovich'],
    })
    expect(painted.prompt).toContain('Thomas Gilovich, the psychologist who ran the study')
    expect(painted.set).toBeUndefined()
    expect(painted.occupants).toBeUndefined()
    expect(realPersonIssue(painted, film)).toBeNull()
  })

  it('keeps a prompt that only had to name the person, and lists them once', () => {
    const film = { withheld: [], painted: true }
    const prompt = 'Thomas Gilovich hands out forms in a seminar room.'
    expect(paintedPersonBrief(still({ prompt }), gilovich, film)).toMatchObject({
      prompt,
      depicts: ['Thomas Gilovich'],
    })
    const listed = still({ prompt, depicts: ['Thomas Gilovich, psychologist'] })
    expect(paintedPersonBrief(listed, gilovich, film).depicts).toEqual([
      'Thomas Gilovich, psychologist',
    ])
  })

  it('leaves out a second person who is still held back', () => {
    const film = { withheld: ['Kenneth Savitsky'], painted: true }
    const both = still({
      prompt: 'Thomas Gilovich and Kenneth Savitsky at a desk.',
      depicts: ['Thomas Gilovich', 'Kenneth Savitsky'],
    })
    const painted = paintedPersonBrief(both, gilovich, film)
    expect(painted.depicts).toEqual(['Thomas Gilovich'])
    expect(realPersonIssue(painted, film)).toBeNull()
  })

  it('never writes a role that would be held into the portrait', () => {
    const film = { withheld: ['Kenneth Savitsky'], painted: true }
    const role = "Kenneth Savitsky's co-author"
    const painted = paintedPersonBrief(still(), { ...gilovich, role }, film)
    expect(realPersonIssue(painted, film)).toBeNull()
  })

  it("takes the look from the book, or from the role when the book has only 'archival'", () => {
    const role = 'psychologist at Cornell'
    expect(realPersonLook({ role, identityString: 'A man of about 45, grey jacket.' })).toBe(
      'A man of about 45, grey jacket.',
    )
    const fallback = 'psychologist at Cornell, an adult in everyday professional clothing'
    const own = 'A man never without his round glasses.'
    expect(realPersonLook({ role, identityString: own })).toBe(own)
    for (const identityString of ['', 'Archival photographs only.', 'Never shown on screen.']) {
      expect(realPersonLook({ role, identityString })).toBe(fallback)
    }
  })

  it('raises no real-person finding for them, and none for leaving them out', () => {
    const slots = (prompt: string, depicts: string[] = []) => [
      { brief: { type: 'still', coversText: 'Gilovich ran it.', prompt, depicts } },
    ]
    const context = (castMode: 'real' | 'invented') =>
      findingContext({
        direction: { motifs: [], eraLocks: [], ...held },
        cast: [{ name: 'Thomas Gilovich', photographed: true }],
        sets: [],
        castMode,
      })
    const listed = slots('Thomas Gilovich at a desk.', ['Thomas Gilovich'])
    expect(craftFindings(listed, context('invented'))).toEqual([])
    const [unlisted] = craftFindings(slots('Thomas Gilovich at a desk.'), context('invented'))
    expect(unlisted?.message).toContain('list them in "depicts"')
    expect(craftFindings(slots('An empty desk.'), context('invented'))).toEqual([])
    expect(
      craftFindings(slots('Thomas Gilovich at a desk.'), context('real')).map((f) => f.kind),
    ).toContain('real-person')
  })
})
