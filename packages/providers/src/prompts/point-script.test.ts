import {
  FIRST_CHANNEL_IN_USE,
  SHORT_PHASES,
  SHORT_RULES,
  ValidationError,
  countWords,
  hookIssues,
  lastLineIssue,
  pointScriptIssues,
  pointScriptLengthIssue,
  shortOpeningIssues,
} from '@boom-busters/schemas'
import type { TalkingPoint } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { PSYCHOLOGY_TEST_BIBLE } from './bible-mocks'
import {
  buildPointScriptRequest,
  fullVideoSentences,
  mockPointScript,
  parsePointScript,
} from './point-script'
import { STUDY_MODEL_SCRIPT, STUDY_OPENING_RULES } from './point-script-formats'
import type { Note, Repair } from './repair'
import type { ScriptClaim } from './script'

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
  hookFormula: '',
  order: 1,
}
const paragraphs = (over: Record<string, unknown> = {}) =>
  SHORT_PHASES.map((phase, i) => ({
    phase,
    text:
      phase === 'hook'
        ? 'A billion euros vanished. Nobody could say where.'
        : `This is the ${phase} paragraph of the Short, said plainly.`,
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
const flat = () => {
  const r = buildPointScriptRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    point,
    chapters,
  })
  return [r.system, ...r.messages.map((m) => m.content)].join('\n').replace(/\s+/g, ' ')
}

describe('the point script request', () => {
  it('states the phases, the limits and the rules', () => {
    const text = flat()
    for (const phase of SHORT_PHASES) {
      expect(text).toContain(phase === 'bridge' ? 'LOOP' : phase.toUpperCase())
    }
    expect(text).toContain(`${SHORT_RULES.wordsMin} to ${SHORT_RULES.wordsMax} words`)
    expect(text).toContain('Every fact')
    expect(text).toContain('never ask')
    expect(text).toContain('never ask for a subscribe')
  })

  it('aims at a 45 s Short with the phase windows the checks use (decision 500)', () => {
    const text = flat()
    expect(text).toContain('vertical Short of about 45 seconds')
    expect(text).toContain('leave a beat out of the delivery')
    expect(text).toContain('HOOK (0 to 3.6 s)')
    expect(text).toContain('STAKES (3.6 to 10 s)')
    expect(text).toContain('DELIVERY (10 to 32 s)')
    expect(text).toContain('RESOLUTION (32 to 41 s)')
    expect(text).toContain('LOOP (41 to 45 s): one sentence, the last thing heard.')
    expect(text).not.toContain('60 second')
  })

  it('carries the point and its chapters', () => {
    const text = flat()
    expect(text).toContain('Where did the billion go?')
    expect(text).toContain('It never existed in the first place.')
    expect(text).toContain('The court heard the accounts were falsified.')
  })

  it('carries the hook rules and the six default formulas when the channel has none (decision 537)', () => {
    const text = flat()
    expect(text).toContain('The first sentence alone has to stop a viewer who is scrolling past.')
    expect(text).toContain('The first sentence is 4 to 9 words')
    expect(text).toContain('The first sentence is a statement, never a question.')
    expect(text).toContain('Three-beat contradiction')
    expect(text).toContain('A hedge moves out of the first sentence, never out of the Short.')
    expect(text).not.toContain('hedging rules')
    expect(text).toContain('loops back into the hook')
    expect(text).toContain(
      'What the full video adds (background only; the Short never mentions it)',
    )
    expect(text).not.toContain('only the full video has')
    expect(text).toContain('Their own words')
    expect(text).toContain("open on the point's hook draft below unless it breaks a hook rule")
    expect(text).toContain("one sentence, the hook formula's first beat only")
    expect(text).toContain("opens with the hook formula's later beats")
  })

  it("lists the channel's own Short hook formulas instead of the defaults", () => {
    const r = buildPointScriptRequest({
      bible: {
        ...FIRST_CHANNEL_IN_USE,
        bible: {
          ...FIRST_CHANNEL_IN_USE.bible,
          shortHooks: [
            { text: 'The pay gap: "Staff got X. He got Y."', note: 'who profited', drawnFrom: [] },
          ],
        },
      },
      caseTitle: 'Wirecard',
      point,
      chapters,
    })
    expect(r.system).toContain('The pay gap')
    expect(r.system).not.toContain('Three-beat contradiction')
  })

  it('states the loop rule, with no call to action or link (decision 537)', () => {
    const text = flat()
    expect(text).toContain('its last words lead straight into the hook')
    expect(text).toContain(
      'It never names the full video, the channel, a link, a comment or the description, and asks for nothing.',
    )
    expect(text).toContain('carries the same chapterIndex as the hook paragraph')
    expect(text).not.toContain('The channel call to action')
    expect(text).not.toContain('linked video below')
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

  it('refuses a loop that names the full video, a link or a comment (decision 537)', () => {
    const loopWith = (text: string) =>
      script(paragraphs().map((p) => (p.phase === 'bridge' ? { ...p, text } : p)))
    for (const text of [
      'The full story is on the channel, so tap the linked video below.',
      'Why the losses never stopped is in the longer version.',
      'Tell us in the comments where the money went.',
      'The details are in the description.',
      'See the link in the comments.',
      'Subscribe to see how it ended.',
      'The answer is in the pinned comment.',
      'It is in the pinned comments.',
      'Check the comments for what happened next.',
    ]) {
      expect(() => parsePointScript(loopWith(text), 3)).toThrow(
        /the loop points away from the Short/,
      )
    }
    for (const text of [
      'The link between the two firms was never explained.',
      'His comment was the last thing anyone heard.',
    ]) {
      expect(parsePointScript(loopWith(text), 3).paragraphs.at(-1)!.text).toBe(text)
    }
    expect(
      parsePointScript(loopWith('And a billion euros vanished.'), 3).paragraphs.at(-1)!.text,
    ).toBe('And a billion euros vanished.')
  })

  // A formatted Short is told to speak plainly of a whole story or a whole film
  // it studied; only the channel's own film being pointed at is refused.
  it('refuses the film being pointed at in a formatted Short, not the words', () => {
    const lastLine = (text: string, format?: 'study' | 'story') => () =>
      parsePointScript(
        script(paragraphs().map((p) => (p.phase === 'bridge' ? { ...p, text } : p))),
        3,
        undefined,
        format ? { format } : {},
      )
    const ordinary = [
      "But it isn't the whole story.",
      'The others were people who had seen the whole film.',
      'Your description of a new colleague may be closer than you think.',
    ]
    const pointing = [
      'The full video shows how.',
      'The full story is on the channel.',
      'The link is in the description.',
      'We cover that in the whole video.',
      'The long video has the rest.',
      'Why it happened is in the longer version.',
      'The complete version says more.',
      'The full version is on our page.',
      'Watch the full documentary for the rest.',
      'There is more on this channel.',
      'Subscribe for the next one.',
      'Tell us in the comments.',
      'The study is in the description below.',
    ]
    for (const format of ['study', 'story'] as const) {
      for (const text of ordinary) expect(lastLine(text, format)).not.toThrow()
      for (const text of pointing) expect(lastLine(text, format)).toThrow(/points away/)
    }
    // With no format the patterns are the ones these Shorts were made under.
    for (const text of [...ordinary, ...pointing]) expect(lastLine(text)).toThrow(/points away/)
  })

  it('counts the sentences that name the full video', () => {
    expect(fullVideoSentences('The full story is on the channel. Then a second line.')).toBe(1)
    expect(fullVideoSentences('And a billion euros vanished.')).toBe(0)
  })

  it('refuses a hook that breaks the first-sentence rules, and not when told not to check it', () => {
    const hookWith = (text: string) =>
      script(paragraphs().map((p) => (p.phase === 'hook' ? { ...p, text } : p)))
    expect(() =>
      parsePointScript(
        hookWith('In June 2023 the auditors found no money at all in the accounts.'),
        3,
      ),
    ).toThrow(/the hook opens on a date/)
    expect(() => parsePointScript(hookWith('Where did the billion go? Nobody knew.'), 3)).toThrow(
      /is a question/,
    )
    expect(
      parsePointScript(hookWith('Where did the billion go? Nobody knew.'), 3, undefined, {
        checkHook: false,
      }).paragraphs,
    ).toHaveLength(5)
  })

  it('refuses a script too long to voice in 55 s, unless told not to measure it (decision 500)', () => {
    // 5 phases of 29 words: 145 in all, over the 140-word ceiling.
    const long = paragraphs().map((p) => ({
      ...p,
      text: `${p.phase === 'hook' ? 'Words came first. ' : ''}${Array(
        p.phase === 'hook' ? 29 - 3 : 29,
      )
        .fill('word')
        .join(' ')}`,
    }))
    expect(() => parsePointScript(script(long), 3)).toThrow(
      /the script is 145 words, too long for a Short of about 45 s/,
    )
    expect(
      parsePointScript(script(long), 3, undefined, { checkLength: false }).paragraphs,
    ).toHaveLength(5)
    // 28 a phase is 140: on the ceiling, so kept.
    const edge = paragraphs().map((p) => ({
      ...p,
      text: `${p.phase === 'hook' ? 'Words came first. ' : ''}${Array(
        p.phase === 'hook' ? 28 - 3 : 28,
      )
        .fill('word')
        .join(' ')}`,
    }))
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

describe('hookIssues (decision 537)', () => {
  it('passes the 1,331-view opener', () => {
    expect(
      hookIssues(
        'Investors put $1.5 billion into Inflection AI. The staff left for Microsoft. The investors still got paid.',
      ),
    ).toEqual([])
  })

  it('fails a long, dated opener on both counts', () => {
    expect(
      hookIssues(
        'June 2023 Inflection CEO Mustafa Suleyman said his company was entirely independent.',
      ),
    ).toEqual([
      "the hook's first sentence runs 12 words; keep it to 9 or fewer",
      'the hook opens on a date; open on the strangest fact',
    ])
  })

  it('does not read a plain number as a date, and passes a quotation opener', () => {
    expect(hookIssues('2500 staff lost their jobs.')).toEqual([])
    expect(hookIssues('2023 was the year it fell apart.')).toEqual([
      'the hook opens on a date; open on the strangest fact',
    ])
    expect(
      hookIssues(
        "'Entirely independent,' he said. Nine months later, his biggest investor hired him.",
      ),
    ).toEqual([])
  })

  it('fails a hedge, naming the word', () => {
    expect(hookIssues('Staff reportedly left for Microsoft.')).toEqual([
      `the hook's first sentence hedges ("reportedly"); move the source to the subject or the next sentence`,
    ])
  })

  it('fails a question, and reads only the first sentence', () => {
    expect(hookIssues('Who got paid? The investors did.')).toEqual([
      "the hook's first sentence is a question; make it a statement",
    ])
    expect(
      hookIssues('Staff got nothing. Roughly nine hundred people, according to filings.'),
    ).toEqual([])
  })
})

const CURIOSITY_RULE = `- It makes a stranger want to hear the rest. Lead with whichever is strangest in this study: the test itself, what the researchers needed to find out and why, or the most shocking thing that happened. An opening that only describes the set-up is not enough: "Students watched thirteen teachers and said how warm they seemed" gives nobody a reason to stay.`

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

  it("puts the loop paragraph on the hook's chapter", () => {
    expect(mockPointScript(point).paragraphs[4]!.chapterIndex).toBe(0)
  })
})

// A Short with no format was made before there were two, and keeps today's
// prompt to the character. These snapshots were taken before the formats.
describe('the prompts of a Short with no format', () => {
  it('keeps the writer request', () => {
    expect(
      buildPointScriptRequest({
        bible: FIRST_CHANNEL_IN_USE,
        caseTitle: 'Wirecard',
        point,
        chapters,
      }),
    ).toMatchSnapshot()
  })
})

const spoken = (bible: typeof FIRST_CHANNEL_IN_USE.bible) => ({
  ...FIRST_CHANNEL_IN_USE,
  bible: {
    ...bible,
    passages: [{ text: 'A PASSAGE ABOUT A T-SHIRT.', note: '', drawnFrom: [] }],
  },
})
const science = spoken({ ...PSYCHOLOGY_TEST_BIBLE, researchProfile: 'science' })
const money = spoken(FIRST_CHANNEL_IN_USE.bible)
const claims: ScriptClaim[] = [
  {
    id: '01ABCDEFGHJKMNPQRSTVWXYZ02',
    text: 'Thirteen teachers were filmed.',
    sourceUrl: null,
    confidence: 'high',
  },
  {
    id: '01ABCDEFGHJKMNPQRSTVWXYZ03',
    text: 'The firm hid the losses.',
    sourceUrl: null,
    confidence: 'high',
    legal: 'alleged',
  },
]
const formatted = (format: 'study' | 'story') =>
  buildPointScriptRequest({
    bible: format === 'study' ? science : money,
    caseTitle: 'First impressions',
    point: { ...point, format, study: 'Two psychologists tested first glances at teachers.' },
    chapters,
    format,
    claims,
    readingLevel: 'grade-8-9',
  })

/** A script that passes every check of either format, with any phase reworded. */
const worded = (over: Partial<Record<(typeof SHORT_PHASES)[number], string>>) =>
  script(paragraphs().map((p) => ({ ...p, text: over[p.phase] ?? p.text })))

describe('the point script request of a format', () => {
  for (const format of ['study', 'story'] as const) {
    it(`gives the ${format} writer the telling rules and the claims`, () => {
      const request = formatted(format)
      const user = request.messages.map((m) => m.content).join('\n')
      const system = request.system!
      expect(system).toContain(
        (format === 'study' ? science : money).bible.hedgingRules.split('\n')[1]!,
      )
      expect(system).toContain('Spell it out for the listener')
      expect(system).toContain('Write for a 8th to 9th grade reader')
      expect(system).toContain('A PASSAGE ABOUT A T-SHIRT.')
      expect(system).toContain('When a source is named aloud')
      expect(system).toContain(
        "Where these disagree with the Short's own rules, the Short's own rules win",
      )
      expect(system).toContain('write nothing in square brackets')
      expect(system).toContain('Nothing is mentioned before it is introduced')
      expect(system).not.toContain('loops back')
      expect(system).not.toContain('LOOP')
      expect(system).not.toContain("the hook formula's first beat only")
      expect(system).not.toContain('[[')
      expect(user).not.toContain('full video')
      expect(user).toContain('[1] (id: 01ABCDEFGHJKMNPQRSTVWXYZ02) Thirteen teachers were filmed.')
      expect(user).toContain('The firm hid the losses. — ALLEGED, not ruled')
    })
  }

  it('asks a study for the five parts, its opening and the model telling', () => {
    const { system, messages } = formatted('study')
    expect(system).toContain("## In the viewer's words")
    expect(system).not.toContain('## Withholding')
    expect(system).toContain('135 to 160 words')
    expect(system).toContain('about 55 seconds')
    for (const part of ['Why they asked (10 to 24 s)', 'What it means (50 to 60 s)']) {
      expect(system).toContain(part)
    }
    expect(system).toContain(STUDY_OPENING_RULES)
    // The owner's main request: the opening has to make a stranger curious, and
    // that rule is read before the ones about what the opening may not do.
    expect(STUDY_OPENING_RULES.split('\n')[0]).toBe(CURIOSITY_RULE)
    expect(system).toContain(
      'phase "hook": the shocking claim, the test or the question that makes a stranger want the answer, clear on its own, by the opening rules below.',
    )
    expect(system).toContain(STUDY_MODEL_SCRIPT)
    expect(system).toContain('Strangers watched a teacher for thirty seconds')
    expect(system).toContain('never copy its subject or its wording')
    expect(messages[0]!.content).toContain(
      'Study: Two psychologists tested first glances at teachers.',
    )
  })

  it('asks a story for its new length, a two-sentence hook and a whole last line', () => {
    const { system } = formatted('story')
    expect(system).toContain('110 to 140 words')
    expect(system).toContain('about 50 seconds')
    expect(system).toContain('The first sentence is 4 to 9 words')
    expect(system).toContain('may take a second sentence')
    expect(system).toContain('Three-beat contradiction')
    expect(system).toContain('LAST LINE (48 to 55 s)')
    expect(system).not.toContain('Strangers watched a teacher')
    expect(system).not.toContain("## In the viewer's words")
  })

  it('leaves the claims out when there are none', () => {
    const request = buildPointScriptRequest({
      bible: money,
      caseTitle: 'Wirecard',
      point,
      chapters,
      format: 'story',
    })
    expect(request.messages[0]!.content).not.toContain('## Claims')
  })

  it('shows a model script whose own opening and last line pass the study checks', () => {
    const lines = STUDY_MODEL_SCRIPT.split('\n\n')
    expect(lines).toHaveLength(5)
    expect(shortOpeningIssues(lines[0]!, 'study')).toEqual([])
    expect(lastLineIssue(lines[4]!)).toBeNull()
    expect(
      pointScriptLengthIssue(
        lines.map((text) => ({ text })),
        'study',
      ),
    ).toBeNull()
  })
})

describe('parsePointScript with a format', () => {
  it('judges a study by its opening and its last line', () => {
    expect(() =>
      parsePointScript(worded({ bridge: 'so the next time you' }), 3, undefined, {
        format: 'study',
      }),
    ).toThrow(/complete sentence/)
    expect(() =>
      parsePointScript(worded({ hook: 'Their scores matched.' }), 3, undefined, {
        format: 'study',
      }),
    ).toThrow(/what was judged/)
    // A question the Short answers is a study's opening, and no story's.
    const question = worded({ hook: 'Can a stranger judge a teacher in thirty seconds?' })
    expect(parsePointScript(question, 3, undefined, { format: 'study' }).paragraphs).toHaveLength(5)
    expect(() => parsePointScript(question, 3, undefined, { format: 'story' })).toThrow(
      /is a question/,
    )
  })

  it('refuses a last line that points away, without asking it to run into the hook', () => {
    for (const format of ['study', 'story'] as const) {
      const given = worded({ bridge: 'The full story is on the channel.' })
      expect(() => parsePointScript(given, 3, undefined, { format })).toThrow(
        /the last line points away from the Short/,
      )
      expect(() => parsePointScript(given, 3, undefined, { format })).not.toThrow(/hook|loop/)
    }
  })

  it("measures the script by its format's length", () => {
    // 5 x 32 = 160 words: over the story's 155, inside the study's 165.
    const long = script(
      paragraphs().map((p) => ({
        ...p,
        text:
          p.phase === 'hook'
            ? `Words came first. ${Array(29).fill('word').join(' ')}.`
            : `${Array(32).fill('word').join(' ')}.`,
      })),
    )
    expect(() => parsePointScript(long, 3, undefined, { format: 'story' })).toThrow(
      /110 to 140 words/,
    )
    expect(() =>
      parsePointScript(long, 3, undefined, { format: 'study', checkHook: false }),
    ).not.toThrow()
  })
})

describe('mockPointScript with a format', () => {
  for (const [format, words] of [
    ['story', 125],
    ['study', 137],
  ] as const) {
    it(`gives a ${format} a ${words}-word script its own parser accepts`, () => {
      const mock = mockPointScript({ ...point, format })
      expect(mock.paragraphs.reduce((n, p) => n + countWords(p.text), 0)).toBe(words)
      expect(parsePointScript(JSON.stringify(mock), 3, undefined, { format })).toEqual(mock)
    })
  }
})

describe("the Short's own rules where the film's rules clash", () => {
  const STANDING = 'A finding keeps its standing'

  it('settles standing against attribution for a study only', () => {
    const study = formatted('study').system!
    expect(study).toContain(STANDING)
    expect(study).toContain('Saying who ran the study is always allowed')
    expect(study.indexOf(STANDING)).toBeGreaterThan(study.indexOf('## The Short you are writing'))
    expect(formatted('story').system).not.toContain(STANDING)
  })

  it("calls only the rules before the Short's own section the film's", () => {
    for (const format of ['study', 'story'] as const) {
      const { system } = formatted(format)
      expect(system).toContain('The rules before "The Short you are writing" were written for')
      expect(system).not.toContain('The rules above were written for the films')
    }
  })

  it('keeps the sentence rules over the model script', () => {
    const { system } = formatted('study')
    expect(system).toContain('Copy its order and how much it explains')
    expect(system).toContain('sentence rules above still apply to your own words')
  })

  it('keeps the reading level and drops its chapter measuring, when there is one', () => {
    for (const format of ['study', 'story'] as const) {
      expect(formatted(format).system).toContain("The reading level's sentence limits still apply")
    }
    const without = buildPointScriptRequest({
      bible: money,
      caseTitle: 'Wirecard',
      point,
      chapters,
      format: 'story',
    })
    expect(without.system).not.toContain("The reading level's sentence limits")
  })
})
