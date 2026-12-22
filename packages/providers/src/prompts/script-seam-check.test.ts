import {
  FIRST_CHANNEL_IN_USE,
  GutterWarningSchema,
  OutlineSchema,
  SEAM_BLOCKING_KINDS,
  SEAM_FINDING_KINDS,
  ValidationError,
} from '@boom-busters/schemas'
import type { SeamCheckFinding } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { outputBudget } from '../llm/types'
import type { Repair } from './repair'
import { HAND_OFF_RULE } from './script-craft'
import { FIX_ADDS_NOTHING } from './script-craft-check'
import {
  buildSeamCheckRequest,
  mockSeamCheck,
  parseSeamCheck,
  seamWarning,
} from './script-seam-check'

const outline = OutlineSchema.parse({
  centralQuestion: 'How did 1.9 billion euros never exist?',
  storylines: ['the money', 'the auditors'],
  close: {
    answer: 'The money never existed; the signatures did.',
    echo: 'The auditors signed.',
    openThread: 'The trial of the chief operating officer has no date.',
  },
  chapters: [
    {
      title: 'The setup',
      beat: 'x'.repeat(30),
      storyline: 'the money',
      claims: [1],
      question: 'Why did the auditors keep signing?',
      withhold: 'The accounts in Manila were empty all along.',
      stakes: 'Thirty thousand pensions',
      constraints: 'Never state that the CEO knew; the claim is single-source.',
      targetWords: 800,
    },
    {
      title: 'The turn',
      beat: 'y'.repeat(30),
      claims: [2],
      reveals: 'The accounts in Manila were empty all along.',
      targetWords: 900,
    },
  ],
})

const chapters = [
  { index: 0, title: 'The setup', contentMd: 'Money vanished. Nobody asked. FIRST-BODY-MARKER' },
  { index: 1, title: 'The turn', contentMd: 'The accounts were empty. SECOND-BODY-MARKER' },
]

const input = { bible: FIRST_CHANNEL_IN_USE, outline, chapters }

const finding = (over: Partial<SeamCheckFinding> = {}): SeamCheckFinding => ({
  chapterIndex: 0,
  kind: 'hand-off',
  sentence: 'Nobody asked.',
  problem: 'The chapter ends on a caveat.',
  fix: 'End on the contrast that raises the next question.',
  ...over,
})

const answer = (findings: unknown[]) => JSON.stringify({ findings })

describe('buildSeamCheckRequest', () => {
  it('prints every chapter in full with its outline fields, the central question and the close', () => {
    const request = buildSeamCheckRequest(input)
    const text = request.messages.map((m) => m.content).join('\n')
    expect(text).toContain('FIRST-BODY-MARKER')
    expect(text).toContain('SECOND-BODY-MARKER')
    expect(text).toContain('Why did the auditors keep signing?')
    expect(text).toContain('The accounts in Manila were empty all along.')
    expect(text).toContain('Never state that the CEO knew; the claim is single-source.')
    expect(text).toContain('How did 1.9 billion euros never exist?')
    expect(text).toContain('The money never existed; the signatures did.')
    expect(request.task).toBe('scripting')
    expect(request.maxTokens).toBeGreaterThanOrEqual(outputBudget(1, 0))
  })

  it('carries the hand-off rule and the no-new-facts line, and names every kind', () => {
    const request = buildSeamCheckRequest(input)
    expect(request.system).toContain(HAND_OFF_RULE)
    expect(request.system).toContain(FIX_ADDS_NOTHING)
    for (const kind of SEAM_FINDING_KINDS) expect(request.system).toContain(`"${kind}"`)
  })

  it('lets a tension opening end on its central question, in the house style and the hand-off kind', () => {
    const request = buildSeamCheckRequest({ ...input, intent: 'tension' })
    expect(request.system).toContain(
      "No rhetorical questions, except the one that ends a documentary's opening and asks its central question;",
    )
    expect(request.system).not.toContain('No rhetorical questions, no "buckle up"')
    expect(request.system).toContain(
      "except the opening chapter, which ends its first minute on the film's central question",
    )
    expect(buildSeamCheckRequest(input).system).toContain(
      "except the opening chapter, which ends its first minute on the film's central question",
    )
  })

  it('keeps the bare no-questions rule for a calm request', () => {
    const request = buildSeamCheckRequest({ ...input, intent: 'calm' })
    expect(request.system).toContain('No rhetorical questions, no "buckle up"')
  })

  it('names the sentence to quote for a missing reveal', () => {
    expect(buildSeamCheckRequest(input).system).toContain(
      'For a missing reveal, quote the last sentence of the chapter that should have revealed it.',
    )
  })

  it('judges seams and never facts against sources', () => {
    expect(buildSeamCheckRequest(input).system).toContain('you never judge facts against sources.')
  })

  it('leaves the hand-off and leak kinds out of a calm request', () => {
    const request = buildSeamCheckRequest({ ...input, intent: 'calm' })
    expect(request.system).not.toContain('"hand-off"')
    expect(request.system).not.toContain('"leak"')
    expect(request.system).not.toContain(HAND_OFF_RULE)
    expect(request.system).toContain('"no-antecedent"')
    expect(request.system).toContain('"repeat-caveat"')
    expect(request.system).toContain('"contradiction"')
  })

  /**
   * Decision 555: the first-impressions film went "back to your own table" in
   * chapter five for a table no earlier chapter had set. A science film's seam
   * check reads the planned anchor scene and each chapter's planned return.
   */
  it("shows a science film's anchor scene and planned returns, and no other film's", () => {
    const science = {
      ...FIRST_CHANNEL_IN_USE,
      bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' as const },
    }
    const planned = OutlineSchema.parse({
      ...outline,
      anchorScene: "Sunday lunch: you decide your sister's new partner can't be trusted.",
      chapters: [
        outline.chapters[0],
        { ...outline.chapters[1], bringsHome: 'You had decided before he spoke.' },
      ],
    })
    const request = buildSeamCheckRequest({ ...input, bible: science, outline: planned })
    const text = request.messages.map((m) => m.content).join('\n')
    expect(text).toContain(
      "The viewer's anchor scene, set in the opening: Sunday lunch: you decide your sister's new partner can't be trusted.",
    )
    expect(text).toContain(
      'A "back to" for any other everyday scene the script has not shown is a "no-antecedent" seam.',
    )
    expect(text).toContain('Brings home to the viewer: You had decided before he spoke.')
    expect(request.system).toContain('one real question a chapter may ask aloud and then answer; ')
    // The film ends on the echo, so the plan shows the open thread before it.
    expect(text.indexOf('Open thread: ')).toBeLessThan(text.indexOf('Echo: '))

    // A stored viewer plan never reaches a film that does not explain: it reads as the plain outline does.
    const documentary = buildSeamCheckRequest({ ...input, outline: planned })
    expect(documentary).toEqual(buildSeamCheckRequest(input))
    const calm = buildSeamCheckRequest({
      ...input,
      bible: science,
      outline: planned,
      intent: 'calm',
    })
    expect(calm).toEqual(buildSeamCheckRequest({ ...input, intent: 'calm' }))
    const calmText = calm.messages.map((m) => m.content).join('\n')
    expect(calmText).not.toContain('Brings home')
    expect(calmText.indexOf('Echo: ')).toBeLessThan(calmText.indexOf('Open thread: '))
  })
})

describe('parseSeamCheck', () => {
  it('reads findings and an empty answer', () => {
    expect(parseSeamCheck(answer([finding()])).findings).toHaveLength(1)
    expect(parseSeamCheck(answer([])).findings).toEqual([])
  })

  it('keeps six findings per chapter and notes the cut', () => {
    const repairs: Repair[] = []
    const many = [
      ...Array.from({ length: 8 }, (_, i) => finding({ sentence: `Chapter zero ${i}.` })),
      finding({ chapterIndex: 1, sentence: 'Chapter one.' }),
    ]
    const parsed = parseSeamCheck(answer(many), (r) => repairs.push(r))
    expect(parsed.findings.filter((f) => f.chapterIndex === 0)).toHaveLength(6)
    expect(parsed.findings.filter((f) => f.chapterIndex === 1)).toHaveLength(1)
    expect(parsed.findings[5]!.sentence).toBe('Chapter zero 5.')
    expect(repairs.some((r) => r.action === 'capped' || r.action === 'dropped')).toBe(true)
  })

  it('drops a finding whose chapter index is past the last chapter, with a note', () => {
    const repairs: Repair[] = []
    const parsed = parseSeamCheck(answer([finding({ chapterIndex: 7 })]), (r) => repairs.push(r), 2)
    expect(parsed.findings).toEqual([])
    expect(repairs).toHaveLength(1)
    expect(repairs[0]!.action).toBe('dropped')
  })

  it('refuses an unknown kind', () => {
    expect(() => parseSeamCheck(answer([finding({ kind: 'vibes' as never })]))).toThrow(
      ValidationError,
    )
  })

  it('trims a long problem or fix at a sentence', () => {
    const long = `${'A short sentence. '.repeat(30)}`
    const parsed = parseSeamCheck(answer([finding({ problem: long, fix: long })]))
    expect(parsed.findings[0]!.problem.length).toBeLessThanOrEqual(300)
    expect(parsed.findings[0]!.fix.length).toBeLessThanOrEqual(300)
  })
})

describe('seamWarning', () => {
  it('is blocking for a leak, a missing reveal and a contradiction', () => {
    expect([...SEAM_BLOCKING_KINDS].sort()).toEqual(['contradiction', 'leak', 'missing-reveal'])
    for (const kind of SEAM_BLOCKING_KINDS) {
      expect(seamWarning(finding({ kind })).severity).toBe('blocking')
    }
  })

  it('is advisory for the other kinds', () => {
    for (const kind of SEAM_FINDING_KINDS.filter((k) => !SEAM_BLOCKING_KINDS.includes(k))) {
      expect(seamWarning(finding({ kind })).severity).toBe('advisory')
    }
  })

  it('writes the message as kind, problem and fix, within the gutter limit', () => {
    const warning = seamWarning(finding())
    expect(warning.kind).toBe('seam')
    expect(warning.sentence).toBe('Nobody asked.')
    expect(warning.message).toBe(
      'hand-off: The chapter ends on a caveat. Instead: End on the contrast that raises the next question.',
    )
    const long = seamWarning(finding({ problem: 'p'.repeat(300), fix: 'f'.repeat(300) }))
    expect(long.message.length).toBeLessThanOrEqual(500)
    expect(GutterWarningSchema.safeParse(long).success).toBe(true)
  })
})

describe('mockSeamCheck', () => {
  it('finds nothing', () => {
    expect(mockSeamCheck()).toEqual({ findings: [] })
  })
})
