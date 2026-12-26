import { describe, expect, it } from 'vitest'
import {
  POINT_GRAPHIC_IDEA_MAX,
  PointPendingSchema,
  PointPlanRecordSchema,
  PointPlanShotSchema,
  PointVoiceParagraphSchema,
  hookIssues,
  planPictures,
  pointScriptIssues,
  pointScriptLengthIssue,
  pointScriptWords,
  talkingPointSetIssues,
  type TalkingPointDraft,
} from './talking-points'
import { SHORT_RULES } from './short-rules'

function point(over: Partial<TalkingPointDraft> = {}): TalkingPointDraft {
  return {
    type: 'forensic-breakdown',
    title: 'The signature',
    question: 'Who signed the order?',
    payoff: 'The order was signed by the deputy, not the chief.',
    bridge: 'The full film shows how the deputy came to hold the pen.',
    bridgeChapters: [1],
    sourceChapters: [0],
    hook: 'One signature changed everything.',
    hookFormula: '',
    order: 1,
    ...over,
  }
}

function validSet(): TalkingPointDraft[] {
  return [
    point({ order: 1, sourceChapters: [0] }),
    point({
      order: 2,
      type: 'result-first',
      question: 'Where did the money go?',
      sourceChapters: [1],
    }),
    point({
      order: 3,
      type: 'result-first',
      question: 'Why was nobody charged?',
      sourceChapters: [2],
    }),
  ]
}

describe('talkingPointSetIssues', () => {
  it('is empty for a valid three-point set with two types', () => {
    expect(talkingPointSetIssues(validSet(), 7)).toEqual([])
  })

  it('flags two points', () => {
    expect(talkingPointSetIssues(validSet().slice(0, 2), 7)).toHaveLength(1)
  })

  it('flags six points', () => {
    const six = Array.from({ length: 6 }, (_, i) =>
      point({
        order: i + 1,
        type: i % 2 ? 'result-first' : 'forensic-breakdown',
        question: `Question number ${i} here?`,
        sourceChapters: [i],
      }),
    )
    expect(talkingPointSetIssues(six, 7)).toHaveLength(1)
  })

  it('flags a chapter past the end', () => {
    const set = validSet()
    set[0] = point({ order: 1, sourceChapters: [7] })
    expect(talkingPointSetIssues(set, 7)).toHaveLength(1)
    const set2 = validSet()
    set2[0] = point({ order: 1, bridgeChapters: [7] })
    expect(talkingPointSetIssues(set2, 7)).toHaveLength(1)
  })

  it('flags one type only', () => {
    const set = validSet().map((p) => ({ ...p, type: 'forensic-breakdown' as const }))
    expect(talkingPointSetIssues(set, 7)).toHaveLength(1)
  })

  it('flags a duplicate question ignoring case and punctuation', () => {
    const set = validSet()
    set[0] = point({ order: 1, question: 'Who signed?', sourceChapters: [0] })
    set[1] = { ...set[1]!, question: 'who signed' }
    expect(talkingPointSetIssues(set, 7)).toHaveLength(1)
  })

  it('flags a chapter that leads three points', () => {
    const set = validSet().map((p) => ({ ...p, sourceChapters: [2] }))
    expect(talkingPointSetIssues(set, 7)).toHaveLength(1)
  })

  it('flags orders that are not 1..n', () => {
    const set = validSet()
    set[1] = { ...set[1]!, order: 1 }
    expect(talkingPointSetIssues(set, 7)).toHaveLength(1)
  })
})

describe('pointScriptIssues', () => {
  const para = (phase: string, chapterIndex = 0) => ({
    phase: phase as 'hook',
    text: 'A sentence long enough to pass.',
    chapterIndex,
  })
  const full = () => [
    para('hook'),
    para('stakes'),
    para('delivery'),
    para('resolution'),
    para('bridge'),
  ]

  it('is empty for a complete script', () => {
    expect(pointScriptIssues({ title: 'Title', paragraphs: full() }, 3)).toEqual([])
  })

  it('flags a missing bridge', () => {
    const paragraphs = [...full().slice(0, 4), para('resolution')]
    const issues = pointScriptIssues({ title: 'Title', paragraphs }, 3)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain('bridge')
  })

  it('flags resolution before delivery', () => {
    const p = full()
    ;[p[2], p[3]] = [p[3]!, p[2]!]
    expect(pointScriptIssues({ title: 'Title', paragraphs: p }, 3).length).toBeGreaterThan(0)
  })

  it('flags a chapter out of range', () => {
    const p = full()
    p[2] = para('delivery', 3)
    expect(pointScriptIssues({ title: 'Title', paragraphs: p }, 3)).toHaveLength(1)
  })
})

describe('PointPlanShotSchema', () => {
  const slot = {
    type: 'still',
    startMs: 0,
    durationMs: 2000,
    transition: 'cut',
    motion: { kind: 'static' },
    payload: { kind: 'image', src: { r2Key: 'stills/a.png' } },
  }
  const base = { startWord: 0, crop: 'centre', motion: 'static' }
  const pending = { kind: 'stock', query: 'courtroom' }

  it('accepts a slot shot', () => {
    expect(PointPlanShotSchema.safeParse({ ...base, slot, pending: null }).success).toBe(true)
  })

  it('accepts a pending shot', () => {
    expect(PointPlanShotSchema.safeParse({ ...base, slot: null, pending }).success).toBe(true)
  })

  it('refuses both slot and pending', () => {
    expect(PointPlanShotSchema.safeParse({ ...base, slot, pending }).success).toBe(false)
  })

  it('refuses neither', () => {
    expect(PointPlanShotSchema.safeParse({ ...base, slot: null, pending: null }).success).toBe(
      false,
    )
  })

  it("records the Short's own design, or the film's kept with why (decision 476)", () => {
    const shot = (shortDesign: unknown) =>
      PointPlanShotSchema.safeParse({ ...base, slot, pending: null, shortDesign })
    expect(shot({ outcome: 'designed' }).success).toBe(true)
    expect(shot({ outcome: 'kept', issue: 'the designer took too long' }).success).toBe(true)
    expect(shot({ outcome: 'kept' }).success).toBe(false)
    expect(shot({ outcome: 'kept', issue: 'x'.repeat(501) }).success).toBe(false)
    expect(shot({ outcome: 'redesigned' }).success).toBe(false)
    // A shot stored before decision 476 has none.
    expect(PointPlanShotSchema.parse({ ...base, slot, pending: null }).shortDesign).toBeUndefined()
  })
})

describe('new pictures for a Short (decision 548)', () => {
  const ULID_A = '01JABCDEFGHJKMNPQRSTVWXYZ0'
  const base = { startWord: 0, crop: 'centre', motion: 'static' }
  const oldParagraph = {
    textHash: 'abcdef012345',
    r2Key: 'voice/a.mp3',
    durationMs: 1000,
    wordTimings: null,
  }

  it('parses a stored plan shot and voice paragraph from before decision 548', () => {
    expect(
      PointPlanShotSchema.safeParse({
        ...base,
        slot: null,
        pending: { kind: 'still', prompt: 'a room at night' },
      }).success,
    ).toBe(true)
    expect(PointVoiceParagraphSchema.parse(oldParagraph).speed).toBeUndefined()
  })

  it('takes a still with depicts and set, and a graphic with claims and a fallback', () => {
    expect(
      PointPendingSchema.parse({
        kind: 'still',
        prompt: 'Vertical 9:16 close-up of Ricardo',
        depicts: ['Ricardo'],
        set: 'Kitchen',
      }).kind,
    ).toBe('still')
    expect(
      PointPendingSchema.parse({
        kind: 'graphic',
        idea: 'half guessed, a fifth noticed',
        claimIds: [ULID_A],
        fallback: 'Vertical 9:16 wide of a lecture room',
      }).kind,
    ).toBe('graphic')
    // A Graphics only Short may draw a line that states no figure (decision
    // 581); New for the Short's own rule sits in the plan parser.
    expect(
      PointPendingSchema.safeParse({
        kind: 'graphic',
        idea: 'x x x x',
        claimIds: [],
        fallback: 'room at dusk',
      }).success,
    ).toBe(true)
  })

  it('caps depicts at four names and claims at eight', () => {
    const still = { kind: 'still', prompt: 'a room at night' }
    expect(PointPendingSchema.safeParse({ ...still, depicts: ['a', 'b', 'c', 'd'] }).success).toBe(
      true,
    )
    expect(
      PointPendingSchema.safeParse({ ...still, depicts: ['a', 'b', 'c', 'd', 'e'] }).success,
    ).toBe(false)
    const graphic = { kind: 'graphic', idea: 'half guessed', fallback: 'room at dusk' }
    const claimIds = Array.from({ length: 9 }, () => ULID_A)
    expect(PointPendingSchema.safeParse({ ...graphic, claimIds }).success).toBe(false)
    expect(PointPendingSchema.safeParse({ ...graphic, claimIds: claimIds.slice(1) }).success).toBe(
      true,
    )
  })

  it('keeps a designed graphic whose brief carries the whole idea it was asked for (decision 559)', () => {
    const designed = (idea: string) =>
      PointPlanShotSchema.safeParse({
        ...base,
        slot: {
          type: 'still',
          startMs: 0,
          durationMs: 3000,
          transition: 'cut',
          motion: { kind: 'static' },
          payload: { kind: 'image', src: { r2Key: 'stills/a.png' } },
        },
        pending: null,
        graphicBrief: {
          type: 'graphic',
          coversText: idea,
          description: idea,
          intent: idea,
          intentClaimIds: [ULID_A],
          motion: { kind: 'static' },
          transition: 'cut',
        },
        shortDesign: { outcome: 'designed' },
      }).success
    const idea = (n: number) => 'x'.repeat(n)
    expect(
      PointPendingSchema.safeParse({
        kind: 'graphic',
        idea: idea(POINT_GRAPHIC_IDEA_MAX),
        claimIds: [ULID_A],
        fallback: 'room at dusk',
      }).success,
    ).toBe(true)
    expect(designed(idea(562))).toBe(true)
    expect(designed(idea(POINT_GRAPHIC_IDEA_MAX))).toBe(true)
    expect(designed(idea(POINT_GRAPHIC_IDEA_MAX + 1))).toBe(false)
  })

  it('takes the source audio and a voice speed on a paragraph', () => {
    const p = PointVoiceParagraphSchema.parse({
      ...oldParagraph,
      speed: 1.15,
      sourceR2Key: 'voice/a-source.mp3',
      sourceDurationMs: 1200,
      sourceWordTimings: null,
    })
    expect(p.speed).toBe(1.15)
    expect(PointVoiceParagraphSchema.safeParse({ ...oldParagraph, speed: 1.3 }).success).toBe(false)
  })

  it('caps new pictures per Short', () => {
    expect(SHORT_RULES.newStillsMax).toBe(8)
    expect(SHORT_RULES.newGraphicsMax).toBe(3)
  })
})

describe('a plan made as Graphics only', () => {
  const graphic = {
    kind: 'graphic' as const,
    idea: 'Two promises pull apart',
    fallback: 'Vertical 9:16 frame of an empty office',
  }
  const plan = {
    shots: [
      {
        startWord: 0,
        crop: 'centre' as const,
        motion: 'punch' as const,
        slot: null,
        pending: { ...graphic, claimIds: [] },
      },
    ],
    plannedFor: { scriptVersion: 1, voiceHash: 'h' },
  }

  it('holds a graphic that cites no claim, for words with no figure', () => {
    expect(PointPendingSchema.parse({ ...graphic, claimIds: [] })).toMatchObject({ claimIds: [] })
  })

  it('stores the choice it was made with, and still reads a plan from before it did', () => {
    expect(PointPlanRecordSchema.parse({ ...plan, pictures: 'graphics' }).pictures).toBe('graphics')
    expect(PointPlanRecordSchema.parse(plan).pictures).toBeUndefined()
  })

  it('reads the choice off the plan first, then the setting, never guessing Graphics only', () => {
    expect(planPictures({ pictures: 'graphics' }, 'film')).toBe('graphics')
    expect(planPictures({ pictures: 'film' }, 'new')).toBe('film')
    expect(planPictures({}, 'new')).toBe('new')
    expect(planPictures({}, 'graphics')).toBe('film')
    expect(planPictures({}, 'film')).toBe('film')
    expect(planPictures({}, undefined)).toBe('film')
  })
})

describe('pointScriptLengthIssue (decision 500)', () => {
  const words = (n: number) => [{ text: Array.from({ length: n }, () => 'word').join(' ') }]

  it('lets a script up to the refusal ceiling through', () => {
    expect(pointScriptLengthIssue(words(140))).toBeNull()
  })

  it('refuses a longer one with its count and the range to write to', () => {
    expect(pointScriptLengthIssue(words(141))).toBe(
      'the script is 141 words, too long for a Short of about 45 s: write 95 to 125 words by cutting a beat from the delivery, not by squeezing every sentence',
    )
  })

  it('counts words across paragraphs as the rule book does', () => {
    expect(pointScriptWords([{ text: 'One two three.' }, { text: '  four   five ' }])).toBe(5)
  })
})

describe('hookIssues, date and quote edges (decision 537)', () => {
  it.each(['Mayer', 'Maybe', 'Mayor', 'Marchetti', 'Augustine', 'Junebug'])(
    'does not read %s as a month',
    (word) => {
      expect(hookIssues(`${word} paid the staff nothing at all.`)).toEqual([])
    },
  )

  it('still refuses a month or a year as the opener', () => {
    const date = 'the hook opens on a date; open on the strangest fact'
    expect(hookIssues('May 2023, Uber paid the drivers nothing.')).toEqual([date])
    expect(hookIssues('In March, the founder sold his shares.')).toEqual([date])
    expect(hookIssues('In 2023 the founder sold his shares.')).toEqual([date])
  })

  it('ends the first sentence after a closing quote', () => {
    expect(
      hookIssues(
        "'We are entirely independent.' Nine months later, his biggest investor hired him.",
      ),
    ).toEqual([])
    expect(
      hookIssues(
        '\u201cWe are entirely independent and always have been, said he.\u201d Nine months later it ended.',
      ),
    ).toEqual(["the hook's first sentence runs 10 words; keep it to 9 or fewer"])
  })

  it('refuses a quoted question', () => {
    const question = "the hook's first sentence is a question; make it a statement"
    expect(hookIssues('"Who got paid?" Nobody said.')).toEqual([question])
    expect(hookIssues("'Who paid?' he asked. Nobody answered.")).toEqual([question])
  })
})
