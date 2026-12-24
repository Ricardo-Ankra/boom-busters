import {
  CRAFT_FINDINGS_MAX,
  EXAMPLE_SLOT_IDS,
  FIRST_CHANNEL_IN_USE,
  OutlineSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { ScriptCraftFinding } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { outputBudget } from '../llm/types'
import { FINANCE_WORDS, PSYCHOLOGY_TEST_BIBLE } from './lift/psychology-bible'
import type { Repair } from './repair'
import { buildChapterRequest } from './script'
import { SCRIPT_CRAFT, SCRIPT_CRAFT_CALM, SCRIPT_CRAFT_SCIENCE } from './script-craft'
import {
  CRAFT_OUTPUT_TOKENS,
  CRAFT_THINKING_TOKENS,
  buildChapterRevisionRequest,
  buildCraftCheckRequest,
  mockCraftCheck,
  parseCraftCheck,
} from './script-craft-check'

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

const firstLine = (text: string) => text.split('\n').find((l) => l.trim().length > 20)!

const checkInput = {
  bible: FIRST_CHANNEL_IN_USE,
  outline,
  chapterIndex: 1,
  claimCount: 2,
  previousChapters: [{ title: 'The setup', contentMd: 'Money vanished. Nobody asked.' }],
  contentMd: 'The accounts were empty. And that was the lesson.',
}

describe('buildCraftCheckRequest', () => {
  it('judges by the craft file the drafter saw', () => {
    const tension = buildCraftCheckRequest(checkInput)
    expect(tension.system).toContain(firstLine(SCRIPT_CRAFT))
    expect(tension.system).toContain('You are the script editor, not the writer')
    expect(tension.system).toContain('planted question')
    const calm = buildCraftCheckRequest({ ...checkInput, intent: 'calm' })
    expect(calm.system).toContain(firstLine(SCRIPT_CRAFT_CALM))
    // The calm craft file itself says there is no planted question, so the checklist lines are the tell.
    expect(calm.system).not.toContain('planted question answered')
    expect(calm.system).not.toContain('a withheld fact leaked')
    expect(tension.system).toContain('planted question answered')
    expect(tension.system).toContain('a withheld fact leaked')
  })

  it('holds a chapter to the hand-off, and replaces a withheld-answer announcement instead of deleting it', () => {
    const tension = buildCraftCheckRequest(checkInput)
    expect(tension.system).toContain(
      'a chapter that does not end on the hand-off its outline question needs',
    )
    expect(tension.system).toContain(
      'replaced with a statement that makes the next question inevitable, never deleted bare',
    )
    const calm = buildCraftCheckRequest({ ...checkInput, intent: 'calm' })
    expect(calm.system).not.toContain('the hand-off its outline question needs')
    expect(calm.system).not.toContain('never deleted bare')
  })

  it("checks the format's reading level when it has one", () => {
    const leveled = buildCraftCheckRequest({ ...checkInput, readingLevel: 'grade-6-7' })
    expect(leveled.system).toContain('## Reading level')
    expect(leveled.system).toContain(
      '- a sentence over 25 words, or one that carries two ideas, where this format reads at 6th to 7th grade',
    )
    expect(buildCraftCheckRequest({ ...checkInput, readingLevel: 'off' })).toEqual(
      buildCraftCheckRequest(checkInput),
    )
  })

  it("judges a science channel's chapter by the science craft and its own checklist", () => {
    const science = buildCraftCheckRequest({
      ...checkInput,
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      },
    })
    expect(science.system).toContain(firstLine(SCRIPT_CRAFT_SCIENCE))
    expect(science.system).toContain('planted question answered')
    expect(science.system).toContain('a study narrated for its own sake')
    expect(science.system).toContain('a note about the research itself')
    const tension = buildCraftCheckRequest(checkInput)
    expect(tension.system).not.toContain('a study narrated for its own sake')
  })

  /**
   * Decision 555: the first-impressions script returned to the viewer in a
   * dozen words that named no verdict ("By the second course you've decided"),
   * went "back to" a scene it had never shown, read correlations out bare and
   * narrated a gap in the research chapter after chapter.
   */
  it("holds a science film's returns to the viewer, its statistics and its gaps", () => {
    const science = buildCraftCheckRequest({
      ...checkInput,
      readingLevel: 'grade-6-7',
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      },
    })
    for (const phrase of [
      "a return to the viewer's scene that does not say what the viewer concluded or did there",
      '"back to" an everyday scene the script so far has not shown',
      'a statistic the viewer cannot picture',
      'a gap in the research narrated',
      "a return to the viewer's scene is never a recap",
      'a row of short clipped sentences where a cause and its effect belong in one sentence',
      "A fix to a return to the viewer's scene may add a sentence about that scene",
      'two unrelated ideas (a cause and its effect are one idea)',
    ]) {
      expect(science.system).toContain(phrase)
    }
    const plot = buildCraftCheckRequest({ ...checkInput, readingLevel: 'grade-6-7' })
    const calm = buildCraftCheckRequest({
      ...checkInput,
      intent: 'calm',
      readingLevel: 'grade-6-7',
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      },
    })
    for (const other of [plot, calm]) {
      expect(other.system).not.toContain("a return to the viewer's scene")
      expect(other.system).not.toContain('a statistic the viewer cannot picture')
      expect(other.system).toContain('or one that carries two ideas, where this format reads')
    }
  })

  /**
   * Decision 561: the next first-impressions draft opened seven returns on
   * "Think of / Go back to / Now back to that Monday meeting", each restating
   * "you'd decided he was arrogant"; it read "point two zero" and "point four
   * one" with no scale, and set up eight results with "you'd expect".
   */
  it('flags repeated return openers, an unscaled correlation and a worn set-up in a science film only', () => {
    const science = buildCraftCheckRequest({
      ...checkInput,
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      },
    })
    const items = [
      'a return that announces itself ("back to", "go back to", "think of", "picture", "remember" before the scene), or opens with the same first words as a return in the script so far',
      'a return that says the scene or the verdict again in the long form an earlier return already used',
      'a correlation figure said aloud when the script so far has not given the scale in plain words (one a perfect match, zero no match at all)',
      'a later correlation given as a bare decimal, or as a label such as "strongly" or "low correlation"',
      'a result set up with "you\'d expect", "you\'d think" or "you\'d guess" when the script so far and this chapter have already used that set-up twice',
    ]
    for (const item of items) expect(science.system).toContain(`- ${item}`)
    // A short verdict after the first return is not a fault.
    expect(science.system).toContain('a short form of the verdict that keeps its object')
    // The fix may say the scale: it adds no fact.
    expect(science.system).toContain(
      'A fix to a correlation may add the plain sentence of its scale (one would be a perfect match, zero no match at all)',
    )
    const plot = buildCraftCheckRequest(checkInput)
    for (const item of items) expect(plot.system).not.toContain(`- ${item}`)
    expect(plot.system).not.toContain('A fix to a correlation may add')
  })

  it('runs on the scripting route with thinking room', () => {
    const request = buildCraftCheckRequest(checkInput)
    expect(request.task).toBe('scripting')
    expect(request.maxTokens).toBe(outputBudget(CRAFT_OUTPUT_TOKENS, CRAFT_THINKING_TOKENS))
  })

  it('sends the script so far, the contract and the chapter, last', () => {
    const request = buildCraftCheckRequest(checkInput)
    const last = request.messages.at(-1)!
    expect(last.content.startsWith('Chapter "')).toBe(true)
    expect(last.content.endsWith(checkInput.contentMd)).toBe(true)
    expect(request.messages[0]!.content).toContain('## 1. The setup\n\nMoney vanished.')
    const opening = buildCraftCheckRequest({ ...checkInput, chapterIndex: 0, previousChapters: [] })
    expect(opening.messages[0]!.content).toBe('This is the opening chapter.')
  })

  it('lets the question that ends the opening through the tension checklist, and only there', () => {
    const line = '- a rhetorical question, other than the one that ends the opening'
    expect(buildCraftCheckRequest(checkInput).system).toContain(line)
    const science = buildCraftCheckRequest({
      ...checkInput,
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      },
    })
    // A science film also lets a chapter ask one real question at its turn (decision 555).
    expect(science.system).not.toContain(line)
    expect(science.system).toContain(
      'one real question the chapter asks and then answers is allowed',
    )
    expect(science.system).toContain("a question as the chapter's last sentence")
    expect(science.system).toContain("the chapter's own open question asked aloud")
    // Its opening chapter has only the question that ends the opening.
    const opening = buildCraftCheckRequest({
      ...checkInput,
      chapterIndex: 0,
      previousChapters: [],
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' },
      },
    })
    expect(opening.system).toContain(line)
    expect(opening.system).not.toContain('asks and then answers is allowed')
    expect(buildCraftCheckRequest({ ...checkInput, intent: 'calm' }).system).not.toContain(
      'other than the one that ends the opening',
    )
  })

  it("names the close as the final chapter's one exception", () => {
    expect(buildCraftCheckRequest(checkInput).system).toContain("the final chapter's close")
  })
})

describe('the opening checks', () => {
  const first = { ...checkInput, chapterIndex: 0, previousChapters: [] }
  const science = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' as const },
  }
  const KEY_PHRASES = [
    'what is at stake in front of the viewer',
    'a date, a mechanism or background before the stakes',
    'inside the first 75 words',
    'end on the central question inside the first 150 words',
    'announces the rewind or restates the hook',
    '"in this video"',
  ]
  const INTRO_ITEM = "repeats or paraphrases the format's fixed opening line"

  it("holds the six opening items on a tension film's first chapter, with the budget in words", () => {
    const { system } = buildCraftCheckRequest(first)
    for (const phrase of KEY_PHRASES) expect(system).toContain(phrase)
    expect(system).toContain('Report the opening findings first')
    expect(system).toContain('The first minute is 150 words, its first half 75.')
  })

  it("sizes the budget to the format's speaking rate", () => {
    const { system } = buildCraftCheckRequest({ ...first, wordsPerMinute: 160 })
    expect(system).toContain('inside the first 80 words')
    expect(system).toContain('end on the central question inside the first 160 words')
    expect(system).toContain('The first minute is 160 words, its first half 80.')
    expect(system).not.toContain('inside the first 75 words')
  })

  it('adds the fixed-line item only for a format that has one', () => {
    expect(buildCraftCheckRequest({ ...first, hasIntroLine: true }).system).toContain(INTRO_ITEM)
    expect(buildCraftCheckRequest(first).system).not.toContain(INTRO_ITEM)
  })

  it('with a fixed line, flags anything after the question and never asks for a hand-off there', () => {
    const closed = buildCraftCheckRequest({ ...first, hasIntroLine: true })
    const all = closed.system + closed.messages.map((m) => m.content).join('\n')
    expect(closed.system).toContain(
      "any sentence after the question: the format's fixed opening line follows it and closes this chapter",
    )
    expect(closed.system).not.toContain('the sentence after the question announces the rewind')
    expect(all).toContain('never ask for a sentence after the question')
    const planned = {
      ...first,
      outline: { ...outline, opening: { hook: 'H', contradiction: 'C', claims: [] } },
    }
    const contract = (hasIntroLine: boolean) =>
      buildCraftCheckRequest({ ...planned, hasIntroLine })
        .messages.map((m) => m.content)
        .join('\n')
    expect(contract(true)).toContain(
      "the channel's fixed opening line follows it and closes this chapter",
    )
    expect(contract(false)).toContain('the next sentence starts the story without announcing it.')
    const open = buildCraftCheckRequest(first)
    expect(open.system).toContain('the sentence after the question announces the rewind')
    expect(open.system + open.messages.map((m) => m.content).join('\n')).not.toContain(
      'never ask for a sentence after the question',
    )
  })

  /** Decision 555: a science film opens on the viewer's moment, then a result, never on the stakes. */
  it("holds a science film's opening to the viewer's moment, a result and a promise", () => {
    const { system } = buildCraftCheckRequest({ ...first, bible: science })
    expect(system).toContain('a study narrated for its own sake')
    for (const phrase of [
      "the opening does not start on the viewer's own moment in the second person",
      'no result from the claims inside the first 75 words',
      'a detail of how a study was run standing in for what it found',
      'what the viewer believes about themselves set against what the result shows',
      'no sentence saying who the film is about and what the viewer will understand by its end',
      'end on the central question inside the first 150 words',
      'announces the rewind or restates the hook',
      '"in this video"',
    ]) {
      expect(system).toContain(phrase)
    }
    expect(system).not.toContain('what is at stake in front of the viewer')
    expect(system).not.toContain('a date, a mechanism or background before the stakes')
    // A calm format on the same channel has no opening items at all.
    expect(
      buildCraftCheckRequest({ ...first, bible: science, intent: 'calm' }).system,
    ).not.toContain("the viewer's own moment")
  })

  it("shows the editor the format's opening rule and keeps the items", () => {
    const request = buildCraftCheckRequest({ ...first, introRule: 'Opens in the second person.' })
    const brief = request.messages.map((m) => m.content).join('\n')
    expect(brief).toContain("This format's opening rule")
    expect(brief).toContain('Opens in the second person.')
    expect(request.system).toContain('inside the first 75 words')
    expect(brief).toContain('flag nothing the rule asks for')
    expect(
      buildCraftCheckRequest(first)
        .messages.map((m) => m.content)
        .join('\n'),
    ).not.toContain("This format's opening rule")
  })

  it('gives chapter 1 only the rewind item, and only when chapter 0 ended on the question', () => {
    const rewind = buildCraftCheckRequest({ ...checkInput, openingEndsChapter: true }).system
    expect(rewind).toContain('announces the rewind or restates the hook')
    expect(rewind).not.toContain('inside the first 75 words')
    expect(rewind).not.toContain('a welcome, or a summary of what the film will cover')
    expect(buildCraftCheckRequest({ ...checkInput, openingEndsChapter: false })).toEqual(
      buildCraftCheckRequest(checkInput),
    )
    expect(buildCraftCheckRequest(checkInput).system).not.toContain(
      'announces the rewind or restates',
    )
  })

  it('leaves chapter 2 and every calm chapter on exactly the usual checklist', () => {
    const extra = {
      wordsPerMinute: 160,
      introRule: 'Opens in the second person.',
      hasIntroLine: true,
      openingEndsChapter: true,
    }
    const third = { ...checkInput, chapterIndex: 2 }
    const bigOutline = OutlineSchema.parse({
      ...outline,
      chapters: [...outline.chapters, { title: 'The end', beat: 'z'.repeat(30), targetWords: 700 }],
    })
    const chapterTwo = { ...third, outline: bigOutline }
    expect(buildCraftCheckRequest({ ...chapterTwo, ...extra })).toEqual(
      buildCraftCheckRequest(chapterTwo),
    )
    for (const chapterIndex of [0, 1]) {
      const calm = { ...checkInput, chapterIndex, intent: 'calm' as const }
      expect(buildCraftCheckRequest({ ...calm, ...extra })).toEqual(buildCraftCheckRequest(calm))
    }
  })

  it("passes the speaking rate to the revision, as the writer's own request", () => {
    const chapterInput = {
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      outline,
      chapterIndex: 0,
      previousChapters: [],
      claims: [],
      wordsPerMinute: 160,
    }
    const revised = buildChapterRevisionRequest({ ...chapterInput, draft: 'D.', findings: [] })
    expect(revised.system).toBe(buildChapterRequest(chapterInput).system)
    expect(revised.messages.slice(0, -1)).toEqual(buildChapterRequest(chapterInput).messages)
  })
})

describe('parseCraftCheck', () => {
  const finding = (n: number) => ({
    sentence: `Sentence ${n}.`,
    problem: n === 0 ? 'It recaps what was said. '.repeat(20) : 'It recaps what was said.',
    fix: 'Cut it.',
  })

  it('reads findings back, capping at eight and trimming long fields', () => {
    const repairs: Repair[] = []
    const answer = JSON.stringify({ findings: Array.from({ length: 10 }, (_, n) => finding(n)) })
    const result = parseCraftCheck(answer, (r) => repairs.push(r))
    expect(result.findings).toHaveLength(CRAFT_FINDINGS_MAX)
    expect(result.findings[0]!.problem.length).toBeLessThanOrEqual(300)
    expect(repairs).toContainEqual({ action: 'capped', field: 'craft findings', kept: 8 })
  })

  it('refuses an answer with no findings list', () => {
    expect(() => parseCraftCheck('{}')).toThrow(ValidationError)
  })

  it('the mock finds nothing', () => {
    expect(mockCraftCheck('Any chapter.')).toEqual({ findings: [] })
  })
})

describe('buildChapterRevisionRequest', () => {
  const chapterInput = {
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    outline,
    chapterIndex: 1,
    previousChapters: [{ title: 'The setup', contentMd: 'Money vanished.' }],
    claims: [],
  }
  const f: ScriptCraftFinding = {
    sentence: 'And that was the lesson.',
    problem: 'It ends on a moral.',
    fix: 'Stop on the empty accounts.',
  }

  it('revises with the chapter request plus the draft and the notes', () => {
    const base = buildChapterRequest(chapterInput)
    const revised = buildChapterRevisionRequest({ ...chapterInput, draft: 'D.', findings: [f] })
    expect({ ...revised, messages: revised.messages.slice(0, -1) }).toEqual(base)
    expect(revised.messages).toHaveLength(base.messages.length + 1)
    const last = revised.messages.at(-1)!
    expect(last.role).toBe('user')
    expect(last.content.startsWith('Revise this draft. Fix these and change nothing else.')).toBe(
      true,
    )
    expect(last.content).toContain(`1. "${f.sentence}": ${f.problem} Instead: ${f.fix}`)
    expect(last.content).toContain('The draft:\n\nD.')
  })
})

describe('under the psychology bible', () => {
  it('carries no finance word', () => {
    const inUse = { bible: PSYCHOLOGY_TEST_BIBLE, slotIds: EXAMPLE_SLOT_IDS }
    const systems = [
      buildCraftCheckRequest({ ...checkInput, bible: inUse }).system,
      buildCraftCheckRequest({ ...checkInput, bible: inUse, intent: 'calm' }).system,
      buildChapterRevisionRequest({
        bible: inUse,
        caseTitle: 'A study',
        outline,
        chapterIndex: 0,
        previousChapters: [],
        claims: [],
        draft: 'D.',
        findings: [],
      }).system,
    ]
    for (const system of systems) {
      const lower = system.toLowerCase()
      expect(FINANCE_WORDS.filter((w) => lower.includes(w))).toEqual([])
    }
  })
})

/**
 * Decision 557: the editor flags a sentence that leaves the listener to work
 * out who did what, and a study or event with no scene; a fix may spell a
 * sentence out; and a plain noun said again is no longer a repeat.
 */
describe('the editor checks a chapter is spelt out (decision 557)', () => {
  const science = {
    ...checkInput,
    bible: {
      ...FIRST_CHANNEL_IN_USE,
      bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' as const },
    },
  }
  const unspelled = '"they" where two groups are in play, or a verb with its object left off'
  const noScene = 'a study or event told with no scene'
  const plainNoun =
    'a plain noun such as "the students" said again so the listener knows who is meant is never this'

  it('checks a documentary and a science chapter for who did what, and for a scene', () => {
    for (const system of [
      buildCraftCheckRequest(checkInput).system,
      buildCraftCheckRequest(science).system,
    ]) {
      expect(system).toContain(unspelled)
      expect(system).toContain(noScene)
      expect(system).toContain(plainNoun)
      expect(system).not.toContain('- a figure, name or attribution the listener has already heard')
    }
    expect(buildCraftCheckRequest(checkInput).system).toContain(
      'a row of bare facts, one to a sentence, with the reasons between them cut out',
    )
  })

  it('checks a calm chapter for who did what, without asking it for a scene', () => {
    const calm = buildCraftCheckRequest({ ...checkInput, intent: 'calm' }).system
    expect(calm).toContain(unspelled)
    expect(calm).toContain(plainNoun)
    expect(calm).not.toContain(noScene)
  })

  it('lets a fix spell a sentence out, and still never add a fact', () => {
    const system = buildCraftCheckRequest(checkInput).system
    expect(system).toContain(
      'A fix never adds a fact, a figure, a name or a quote: it cuts, moves or rewords, or spells out who acted and what they acted on in words the chapter already uses.',
    )
  })
})
