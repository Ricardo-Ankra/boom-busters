import { describe, expect, it } from 'vitest'
import {
  BANNED_WORDS,
  CHAPTER_LENGTH_CEILING,
  CHAPTER_LENGTH_FLOOR,
  OPENING_RUNS_ON,
  NAMELESS_SOURCE,
  RECORD_WORD,
  SCRIPT_LENGTH_CEILING,
  SCRIPT_LENGTH_FLOOR,
  TAG_WORDS,
  scriptLint,
} from './script-lint'
import { countWords, sentenceHash, splitSentences } from './script'

/**
 * The deterministic style and length checks (decision 458). Free, so they run
 * in the script's self-check beside the model's warnings; every warning is
 * advisory (the kind's default) and anchored to a sentence the gutter can find.
 */

/** n distinct plain words, no punctuation, to pad a chapter to a length. */
const filler = (n: number, seed = 'w') =>
  Array.from(
    { length: n },
    (_, i) =>
      `${seed}${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`,
  ).join(' ')

/** A sentence of exactly n words, ending in a full stop. */
const sentence = (n: number, seed = 'w') => `${filler(n, seed)}.`

const noTarget = { chapters: [] }

describe('the lint thresholds', () => {
  it('are the spec numbers', () => {
    expect(TAG_WORDS).toBe(120)
    expect(CHAPTER_LENGTH_FLOOR).toBe(0.75)
    expect(CHAPTER_LENGTH_CEILING).toBe(1.35)
    expect(SCRIPT_LENGTH_FLOOR).toBe(0.85)
    expect(SCRIPT_LENGTH_CEILING).toBe(1.25)
  })

  it('carry the house style banned list verbatim', () => {
    expect(BANNED_WORDS).toEqual([
      'delve',
      'leverage',
      'robust',
      'comprehensive',
      'streamline',
      'foster',
      'facilitate',
      'pivotal',
      'nuanced',
      'multifaceted',
      'tapestry',
      'testament',
      'intricate',
      'landscape',
      'showcase',
      'underscore',
      'crucial',
      'vibrant',
      'furthermore',
      'moreover',
      'notably',
      'it is important to note',
      'in conclusion',
      'at the end of the day',
      'little did they know',
    ])
  })
})

describe('scriptLint', () => {
  it('flags a rhetorical question', () => {
    const lint = scriptLint(
      [{ index: 1, contentMd: 'The auditors signed. Why did they sign? Nobody asked.' }],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 1,
        warning: {
          kind: 'style',
          sentence: 'Why did they sign?',
          message: 'A rhetorical question. The house style bans them: say the thing.',
        },
      },
    ])
  })

  it('flags a question that a tag trails', () => {
    const lint = scriptLint(
      [{ index: 2, contentMd: 'The auditors signed. Why did [pause] they sign? Nobody asked.' }],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 2,
        warning: {
          kind: 'style',
          sentence: 'Why did [pause] they sign?',
          message: 'A rhetorical question. The house style bans them: say the thing.',
        },
      },
    ])
  })

  it("flags an answer framed as the channel's view, in any apostrophe", () => {
    const lint = scriptLint(
      [
        {
          index: 3,
          contentMd:
            "On this channel's reading of the record, the board knew. In our view the fraud was planned. On this channel’s reading, nothing changed. The court found the same.",
        },
      ],
      noTarget,
      0,
    )
    const message =
      "The answer is framed as the channel's view. Say what the record shows and hedge only the claim that needs it."
    expect(lint).toEqual([
      {
        chapterIndex: 3,
        warning: {
          kind: 'style',
          sentence: "On this channel's reading of the record, the board knew.",
          message,
        },
      },
      {
        chapterIndex: 3,
        warning: { kind: 'style', sentence: 'In our view the fraud was planned.', message },
      },
      {
        chapterIndex: 3,
        warning: {
          kind: 'style',
          sentence: 'On this channel’s reading, nothing changed.',
          message,
        },
      },
    ])
  })

  it('flags a banned word as a whole word, case-insensitively, once per sentence', () => {
    const lint = scriptLint(
      [{ index: 0, contentMd: 'The firm tried to Leverage its robust name. Nothing else here.' }],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: 'The firm tried to Leverage its robust name.',
          message: 'Banned word: "leverage".',
        },
      },
    ])
  })

  it('flags a banned phrase and ignores a word that merely contains one', () => {
    const lint = scriptLint(
      [
        {
          index: 0,
          contentMd:
            'Little did they know the end was near. The landscaper worked on the lawn. A fostering order followed.',
        },
      ],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: 'Little did they know the end was near.',
          message: 'Banned word: "little did they know".',
        },
      },
    ])
  })

  it('flags three sentences of near-equal length, anchored to the third', () => {
    const a = sentence(10, 'a')
    const b = sentence(11, 'b')
    const c = sentence(12, 'c')
    const lint = scriptLint([{ index: 1, contentMd: `${a} ${b} ${c} Short one.` }], noTarget, 0)
    expect(lint).toEqual([
      {
        chapterIndex: 1,
        warning: {
          kind: 'style',
          sentence: c,
          message: 'Three sentences of 10, 11 and 12 words in a row. Vary the length.',
        },
      },
    ])
  })

  it('leaves three sentences more than two words apart, or of eight words or fewer', () => {
    const apart = `${sentence(10, 'a')} ${sentence(11, 'b')} ${sentence(13, 'c')}`
    const short = `${sentence(8, 'a')} ${sentence(8, 'b')} ${sentence(8, 'c')}`
    expect(scriptLint([{ index: 0, contentMd: apart }], noTarget, 0)).toEqual([])
    expect(scriptLint([{ index: 0, contentMd: short }], noTarget, 0)).toEqual([])
  })

  it('flags a tag as its own paragraph, anchored to the paragraph as written', () => {
    const lint = scriptLint(
      [{ index: 0, contentMd: 'The auditors signed.\n\n[long pause]\n\nThe money was gone.' }],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: '[long pause]',
          message:
            'A tag as its own paragraph. A paragraph is one voice take and must contain spoken words.',
        },
      },
    ])
  })

  it('flags more tags than one per 120 words, anchored to the tag that crossed the limit', () => {
    const first = `${filler(30, 'p')} [pause] ${filler(20, 'q')}.`
    const second = `${filler(30, 'r')} [whispers] ${filler(20, 's')}.`
    const lint = scriptLint([{ index: 0, contentMd: `${first} ${second}` }], noTarget, 0)
    // 100 words, one allowed: the second tag crosses it.
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: second,
          message: '2 narration tags in 100 words. At most one every 120 words.',
        },
      },
    ])
  })

  it('counts tags against the stripped word count and anchors the one over the limit', () => {
    const one = `${filler(40, 'a')} [pause] ${filler(10, 'b')}.`
    const two = `${filler(40, 'c')} [sighs] ${filler(10, 'd')}.`
    const three = `${filler(20, 'e')} [whispers] ${filler(10, 'f')}.`
    const lint = scriptLint([{ index: 0, contentMd: `${one} ${two} ${three}` }], noTarget, 0)
    const chapter = `${one} ${two} ${three}`
    expect(countWords(chapter)).toBe(130)
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: three,
          message: '3 narration tags in 130 words. At most one every 120 words.',
        },
      },
    ])
  })

  it('flags [long pause] used twice, anchored to the second', () => {
    const lint = scriptLint(
      [
        {
          index: 0,
          contentMd: `The books were closed [long pause] by March. ${sentence(120, 'x')} The sums were wrong [long pause] again.`,
        },
      ],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: 'The sums were wrong [long pause] again.',
          message: '[long pause] more than once in a chapter. Keep one.',
        },
      },
    ])
  })

  it('flags a number written in digits, the first per sentence', () => {
    const lint = scriptLint(
      [{ index: 0, contentMd: 'The firm lost 450 million in a year. Nobody blinked.' }],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: 'The firm lost 450 million in a year.',
          message: 'Spell it out: "450".',
        },
      },
    ])
  })

  it('leaves a four-digit year alone and flags 1,900 and 101', () => {
    const lint = scriptLint(
      [
        {
          index: 0,
          contentMd:
            'It began in 2019 with a memo. The bill came to 1,900 dollars. Room 101 stayed shut.',
        },
      ],
      noTarget,
      0,
    )
    expect(lint).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: 'The bill came to 1,900 dollars.',
          message: 'Spell it out: "1,900".',
        },
      },
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: 'Room 101 stayed shut.',
          message: 'Spell it out: "101".',
        },
      },
    ])
  })

  it('flags a chapter under its floor or over its ceiling, anchored to its last sentence', () => {
    const body = `${filler(40, 'a')}. ${filler(39, 'b')}. Last word here.`
    // 40 + 39 + 3 = 82 words against 100 is 82%, over the 75% floor: nothing.
    expect(
      scriptLint(
        [{ index: 0, contentMd: body }],
        { chapters: [{ targetWords: 100 }, { targetWords: 100 }] },
        0,
      ),
    ).toEqual([])
    // 82 words against 117 is 70%, under the 75% floor.
    expect(
      scriptLint(
        [{ index: 0, contentMd: body }],
        { chapters: [{ targetWords: 117 }, { targetWords: 100 }] },
        0,
      ),
    ).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'off-target-length',
          sentence: 'Last word here.',
          message: '82 words against a target of 117 (70%).',
        },
      },
    ])
    // 82 words against 63 is 130%, inside the 135% ceiling: nothing.
    expect(
      scriptLint(
        [{ index: 0, contentMd: body }],
        { chapters: [{ targetWords: 63 }, { targetWords: 100 }] },
        0,
      ),
    ).toEqual([])
    // 82 words against 58 is 141%, over the ceiling.
    expect(
      scriptLint(
        [{ index: 0, contentMd: body }],
        { chapters: [{ targetWords: 58 }, { targetWords: 100 }] },
        0,
      ),
    ).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'off-target-length',
          sentence: 'Last word here.',
          message: '82 words against a target of 58 (141%).',
        },
      },
    ])
  })

  it('measures the last chapter against its target plus the close allowance', () => {
    const body = `${filler(40, 'a')}. ${filler(39, 'b')}. Last word here.`
    // 82 words against 100 + 110 is 39%: short.
    expect(
      scriptLint([{ index: 0, contentMd: body }], { chapters: [{ targetWords: 100 }] }, 0),
    ).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'off-target-length',
          sentence: 'Last word here.',
          message: '82 words against a target of 210 (39%).',
        },
      },
    ])
    // A 110-word body sits on a target of 0 + 110.
    const full = `${filler(107, 'c')}. Last word here.`
    expect(
      scriptLint([{ index: 0, contentMd: full }], { chapters: [{ targetWords: 0 }] }, 0),
    ).toEqual([])
  })

  it('flags a script over its ceiling on the last sentence, and nothing near the target', () => {
    const first = `${filler(30, 'a')}. Then stop.`
    const last = `${filler(117, 'b')}. The end.`
    const outline = { chapters: [{ targetWords: 32 }, { targetWords: 10 }] }
    const chapters = [
      { index: 0, contentMd: first },
      { index: 1, contentMd: last },
    ]
    // 32 + 119 = 151 words against 120 is 126%, over the 125% ceiling.
    expect(scriptLint(chapters, outline, 120)).toEqual([
      {
        chapterIndex: 1,
        warning: {
          kind: 'off-target-length',
          sentence: 'The end.',
          message: 'The script is 151 words against a target of 120 (126%).',
        },
      },
    ])
    // 151 words against 130 is 116%, and against 177 is 85.3%: nothing either way.
    expect(scriptLint(chapters, outline, 130)).toEqual([])
    expect(scriptLint(chapters, outline, 177)).toEqual([])
  })

  it('flags a whole script under 85% of its target, anchored to the last chapter', () => {
    const first = `${filler(30, 'a')}. Then stop.`
    const last = `${filler(117, 'b')}. The end.`
    const lint = scriptLint(
      [
        { index: 0, contentMd: first },
        { index: 1, contentMd: last },
      ],
      { chapters: [{ targetWords: 32 }, { targetWords: 10 }] },
      250,
    )
    // 32 + 119 = 151 words against 250.
    expect(lint).toEqual([
      {
        chapterIndex: 1,
        warning: {
          kind: 'off-target-length',
          sentence: 'The end.',
          message: 'The script is 151 words against a target of 250 (60%).',
        },
      },
    ])
  })

  it('flags nothing in a clean chapter', () => {
    const contentMd =
      'The audit closed in 2019. Nobody called it a failure [pause] then. ' +
      'Three partners, all of them tired, signed the accounts before dinner. ' +
      'It was a Tuesday. ' +
      'The money, as the later report found, had never been in the bank at all.'
    const target = countWords(contentMd)
    expect(splitSentences(contentMd)).toHaveLength(5)
    expect(
      scriptLint(
        [{ index: 0, contentMd }],
        { chapters: [{ targetWords: target }, { targetWords: 100 }] },
        target,
      ),
    ).toEqual([])
  })

  it('gives an empty chapter and a tag-only chapter no length or question warning', () => {
    expect(
      scriptLint([{ index: 0, contentMd: '' }], { chapters: [{ targetWords: 300 }] }, 300),
    ).toEqual([])
    expect(
      scriptLint([{ index: 0, contentMd: '[pause]' }], { chapters: [{ targetWords: 300 }] }, 0),
    ).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: '[pause]',
          message:
            'A tag as its own paragraph. A paragraph is one voice take and must contain spoken words.',
        },
      },
    ])
  })

  it('skips a chapter the outline does not cover', () => {
    const contentMd = `${filler(40, 'a')}. ${filler(39, 'b')}. Last word here.`
    expect(scriptLint([{ index: 3, contentMd }], { chapters: [{ targetWords: 100 }] }, 0)).toEqual(
      [],
    )
  })

  it('never writes a severity, so the kind default applies', () => {
    const lint = scriptLint([{ index: 1, contentMd: 'Why did they sign?' }], noTarget, 0)
    expect(lint).toHaveLength(1)
    expect(Object.keys(lint[0]!.warning).sort()).toEqual(['kind', 'message', 'sentence'])
  })
})

/** Decision 498: a format's reading level, measured. */
describe('scriptLint the opening question', () => {
  const MESSAGE = 'A rhetorical question. The house style bans them: say the thing.'
  /** A chapter whose question sentence ends at word `endsAt`. */
  const askedAt = (endsAt: number, tail = '') => `${sentence(endsAt - 5)} ${filler(5, 'q')}?${tail}`
  const flagged = (
    chapters: Parameters<typeof scriptLint>[0],
    opening?: Parameters<typeof scriptLint>[4],
  ) =>
    scriptLint(chapters, noTarget, 0, undefined, opening)
      .filter((f) => f.warning.message === MESSAGE)
      .map((f) => f.chapterIndex)

  it('lets the first question ending within the opening pass, at the default rate', () => {
    expect(flagged([{ index: 0, contentMd: askedAt(140) }])).toEqual([])
    expect(flagged([{ index: 0, contentMd: askedAt(140) }], { intent: 'tension' })).toEqual([])
    expect(flagged([{ index: 0, contentMd: askedAt(155) }])).toEqual([0])
  })

  it('reads the opening length from the format rate', () => {
    const rate = { wordsPerMinute: 160 }
    expect(flagged([{ index: 0, contentMd: askedAt(155) }], rate)).toEqual([])
    expect(flagged([{ index: 0, contentMd: askedAt(161) }], rate)).toEqual([0])
  })

  it('flags a second question in the opening', () => {
    const second = ` ${filler(4, 'z')}?`
    expect(flagged([{ index: 0, contentMd: askedAt(100) + second }])).toEqual([0])
  })

  it('flags a question in a later chapter', () => {
    expect(flagged([{ index: 1, contentMd: askedAt(40) }])).toEqual([1])
  })

  it('keys off the chapter index, not the position in the list', () => {
    expect(flagged([{ index: 2, contentMd: askedAt(40) }])).toEqual([2])
  })

  it('flags every question under calm', () => {
    expect(flagged([{ index: 0, contentMd: askedAt(40) }], { intent: 'calm' })).toEqual([0])
  })

  /**
   * Decision 555: a film that explains may ask the viewer's own question once
   * at a chapter's turn, with the answer starting in the next sentence.
   */
  describe('in an explaining film', () => {
    const explains = { explains: true }
    const turn =
      'The strangers agreed. So why does it feel like insight? Because the face came first.'

    it("lets a later chapter's first question pass when the chapter goes on after it", () => {
      expect(flagged([{ index: 1, contentMd: turn }], explains)).toEqual([])
      expect(flagged([{ index: 1, contentMd: turn }])).toEqual([1])
    })

    it("flags a question that is the chapter's last sentence, a tag after it or not", () => {
      const last = 'The strangers agreed. So why does it feel like insight?'
      expect(flagged([{ index: 1, contentMd: last }], explains)).toEqual([1])
      expect(flagged([{ index: 1, contentMd: `${last} [pause]` }], explains)).toEqual([1])
    })

    it('flags the second question of a chapter, once', () => {
      const two = `${turn} And who decides? Nobody does.`
      expect(flagged([{ index: 1, contentMd: two }], explains)).toEqual([1])
    })

    it('gives the opening chapter only the question that ends the opening', () => {
      const second = ` ${filler(4, 'z')}? ${filler(4, 'y')}.`
      expect(flagged([{ index: 0, contentMd: askedAt(100) + second }], explains)).toEqual([0])
      expect(flagged([{ index: 0, contentMd: askedAt(100) }], explains)).toEqual([])
    })

    it('still flags every question of a calm format', () => {
      expect(flagged([{ index: 1, contentMd: turn }], { explains: true, intent: 'calm' })).toEqual([
        1,
      ])
    })
  })
})

/** Decision 555: the first-impressions film said "the record" six times to a viewer who has never seen one. */
describe('scriptLint spoken sources', () => {
  const lint = (contentMd: string, opening?: Parameters<typeof scriptLint>[4]) =>
    scriptLint([{ index: 1, contentMd }], noTarget, 0, undefined, opening)
  const nameless = (contentMd: string, opening?: Parameters<typeof scriptLint>[4]) =>
    lint(contentMd, opening)
      .filter((f) => f.warning.message === NAMELESS_SOURCE)
      .map((f) => f.warning.sentence)

  it('flags a source that names nobody', () => {
    const flagged = [
      'A month after founding, it closed a seed round, according to news reports.',
      'News reports put it at six hundred million euros.',
      'The deal was dead, according to multiple reports.',
      'Sources say the board was split.',
      'It was sold for less, according to press coverage.',
    ]
    const text = `The office was quiet. ${flagged.join(' ')}`
    expect(nameless(text)).toEqual(flagged)
    // Those writers are given another rule, so nothing is held against them.
    expect(nameless(text, { explains: true })).toEqual([])
    expect(nameless(text, { intent: 'calm' })).toEqual([])
  })

  it('leaves a named source, and a report that is a thing, alone', () => {
    expect(
      nameless(
        [
          'Those copies were pirated, according to the publisher.',
          'The figure was lower, according to Fortune.',
          'It was lower still, according to reports from the regulator.',
          'Its annual reports show the loss.',
          'She reports to the board.',
          'He filed three reports before lunch.',
          'Nobody read the news reports.',
        ].join(' '),
      ),
    ).toEqual([])
  })

  it('says when a chapter leans on "according to", and only in a documentary', () => {
    const text = `It fell, according to Kong. ${filler(60)}. It rose, according to Fortune. ${filler(60)}.`
    const over = (opening?: Parameters<typeof scriptLint>[4]) =>
      lint(text, opening).filter((f) => f.warning.message.includes('Keep it for accusations'))
    expect(over().map((f) => f.warning.sentence)).toEqual(['It rose, according to Fortune.'])
    expect(over({ explains: true })).toEqual([])
    expect(over({ intent: 'calm' })).toEqual([])
    expect(
      lint(`It fell, according to Kong. ${filler(60)}.`).some((f) =>
        f.warning.message.includes('Keep it for accusations'),
      ),
    ).toBe(false)
  })
})

describe('scriptLint "the record" in an explaining film', () => {
  const recordWords = (contentMd: string, opening?: Parameters<typeof scriptLint>[4]) =>
    scriptLint([{ index: 1, contentMd }], noTarget, 0, undefined, opening)
      .filter((f) => f.warning.message === RECORD_WORD)
      .map((f) => f.warning.sentence)

  it("flags the three shapes the app's word takes", () => {
    const flagged = [
      "The record doesn't say why those two habits cost a teacher.",
      'No study in the record tests instant dislike directly.',
      "And in the studies on record, thinking harder didn't help.",
      'Most of the research in this record looked at one person reading another.',
      'The records do not say why.',
      'The scientific record shows the same thing.',
    ]
    expect(
      recordWords(`The researchers measured both. ${flagged.join(' ')}`, { explains: true }),
    ).toEqual(flagged)
  })

  it('leaves ordinary speech alone', () => {
    const text = [
      'She set the record straight.',
      'He holds the record for the longest stare.',
      'They have broken the record.',
      'It went into the record books.',
      'He kept a record of every meal.',
      'For the record, nobody laughed.',
      'It was the hottest summer on record.',
      'She went on record about it.',
      'He said it off the record.',
      'Then she put the record on.',
      'Thirteen teachers were recorded in class.',
    ].join(' ')
    expect(recordWords(text, { explains: true })).toEqual([])
  })

  it('checks no other film: the investigation craft speaks of the record', () => {
    const text = "The record doesn't say why."
    expect(recordWords(text)).toEqual([])
    expect(recordWords(text, { intent: 'tension' })).toEqual([])
    expect(recordWords(text, { explains: true, intent: 'calm' })).toEqual([])
  })
})

describe('scriptLint the opening ends on its question when a fixed line follows it', () => {
  const opening = `${sentence(20, 'a')}\n\n${sentence(10, 'b')} ${filler(6, 'q')}?`
  const story = 'A student pulls on a shirt and walks into the room.'
  const runsOn = (
    chapters: Parameters<typeof scriptLint>[0],
    options?: Parameters<typeof scriptLint>[4],
  ) =>
    scriptLint(chapters, noTarget, 0, undefined, options).filter(
      (f) => f.warning.message === OPENING_RUNS_ON,
    )

  it('flags the first sentence spoken after the question paragraph', () => {
    const found = runsOn([{ index: 0, contentMd: `${opening}\n\n${story} ${sentence(9, 'c')}` }], {
      hasIntroLine: true,
    })
    expect(found).toEqual([
      { chapterIndex: 0, warning: { kind: 'style', sentence: story, message: OPENING_RUNS_ON } },
    ])
    const contentMd = `${opening}\n\n${story}`
    expect(splitSentences(contentMd)).toContain(found[0]!.warning.sentence)
  })

  it('passes an opening chapter that ends on its question', () => {
    expect(runsOn([{ index: 0, contentMd: opening }], { hasIntroLine: true })).toEqual([])
    expect(
      runsOn([{ index: 0, contentMd: `${opening}\n\n[pause]` }], { hasIntroLine: true }),
    ).toEqual([])
  })

  it('stays quiet without a fixed line, under calm, after chapter one and with no question', () => {
    const chapter = `${opening}\n\n${story}`
    expect(runsOn([{ index: 0, contentMd: chapter }])).toEqual([])
    expect(runsOn([{ index: 0, contentMd: chapter }], { hasIntroLine: false })).toEqual([])
    expect(
      runsOn([{ index: 0, contentMd: chapter }], { intent: 'calm', hasIntroLine: true }),
    ).toEqual([])
    expect(runsOn([{ index: 1, contentMd: chapter }], { hasIntroLine: true })).toEqual([])
    expect(
      runsOn([{ index: 0, contentMd: `${sentence(20, 'a')}\n\n${story}` }], { hasIntroLine: true }),
    ).toEqual([])
  })

  it('anchors to the story sentence as the chapter splits it when a tag closes the question', () => {
    const contentMd = `${opening} [pause]\n\n${story} ${sentence(9, 'c')} Last one here.`
    const found = runsOn([{ index: 0, contentMd }], { hasIntroLine: true })
    expect(found).toHaveLength(1)
    const anchored = found[0]!.warning.sentence
    expect(splitSentences(contentMd)).toContain(anchored)
    expect(sentenceHash(anchored)).toBe(sentenceHash(story))
  })

  it('measures the opening chapter against the opening, not an older outline target', () => {
    const outline = { chapters: [{ targetWords: 400 }, { targetWords: 300 }] }
    const short = (options?: Parameters<typeof scriptLint>[4]) =>
      scriptLint([{ index: 0, contentMd: opening }], outline, 0, undefined, options).filter(
        (f) => f.warning.kind === 'off-target-length',
      )
    // 38 words: short against 400, and against the opening's 150 as well.
    expect(short()).toHaveLength(1)
    expect(short({ hasIntroLine: true })[0]!.warning.message).toContain('target of 150')
    const full = `${sentence(60, 'a')}\n\n${sentence(50, 'b')} ${filler(9, 'q')}?`
    expect(
      scriptLint([{ index: 0, contentMd: full }], outline, 0, undefined, {
        hasIntroLine: true,
      }).filter((f) => f.warning.kind === 'off-target-length'),
    ).toEqual([])
  })
})

describe('scriptLint reading level', () => {
  const long =
    'In 2001 three researchers handed students a list of social disasters, from setting off a library alarm on the way out to arriving at a party as the only guest without a gift, and asked them how harshly they expected to be judged.'
  const easy = 'You walk in. Nobody looks up. You sit down.'

  it('flags a sentence over the cap, even in a chapter whose average reads easy', () => {
    const lint = scriptLint([{ index: 0, contentMd: `${easy} ${long}` }], noTarget, 0, 'grade-6-7')
    const reading = lint.filter((l) => l.warning.message.includes('-word limit'))
    expect(reading).toEqual([
      {
        chapterIndex: 0,
        warning: {
          kind: 'style',
          sentence: long,
          message:
            '43 words. Over the 25-word limit for 6th to 7th grade reading: split it, one idea to a sentence.',
        },
      },
    ])
    expect(lint.some((l) => l.warning.message.startsWith('This chapter reads at Flesch'))).toBe(
      false,
    )
  })

  it('says what the chapter scores when it reads harder than its band', () => {
    const hard =
      'Psychologists consistently demonstrate that individuals overestimate observational attention. Researchers subsequently identified considerable variability.'
    const lint = scriptLint([{ index: 0, contentMd: hard }], noTarget, 0, 'grade-6-7')
    const score = lint.find((l) => l.warning.message.startsWith('This chapter reads at Flesch'))
    expect(score?.warning.message).toMatch(
      /^This chapter reads at Flesch -?\d+(\.\d)? \(about grade \d+(\.\d)?\), against 70 to 80 for 6th to 7th grade\. Shorter sentences and everyday words lift it\.$/,
    )
    expect(splitSentences(hard)).toContain(score?.warning.sentence)
  })

  /**
   * Decision 557: the first-impressions draft averaged 8.7 words a sentence
   * against 12 to 15 for its level, a list of facts with the reasons cut out.
   */
  const clipped = [
    'The sample was thirteen graduate students.',
    'They taught undergraduate sections.',
    'Each was filmed in class.',
    'Each class ran about an hour.',
    'Nine untrained undergraduates watched.',
    'The sound was turned all the way down.',
    'The comparison came afterwards.',
    'They counted frowns.',
    'They counted fidgeting too.',
    'The researchers measured both.',
  ].join(' ')
  const spelt = [
    'In one study, psychologists asked students to put on a Barry Manilow T-shirt, a shirt picked because it was embarrassing to wear.',
    'Then each student walked into a room full of strangers.',
    'Afterwards, the researchers asked each student to guess how many of those strangers had noticed the T-shirt.',
    'On average, the students guessed roughly half the room.',
    'But when the researchers checked with the strangers themselves, the real figure was closer to twenty per cent.',
    "That's about one person in five.",
    'So the students expected more than twice as many people to notice the shirt as actually did.',
    "Honestly, I'd have guessed half as well.",
  ].join(' ')
  const listWarning = (contentMd: string) =>
    scriptLint([{ index: 0, contentMd }], noTarget, 0, 'grade-6-7').find((l) =>
      l.warning.message.includes('reads as a list of facts'),
    )

  it('flags a chapter clipped into a list of facts, at its first run of short sentences', () => {
    expect(listWarning(clipped)?.warning).toEqual({
      kind: 'style',
      sentence: 'The sample was thirteen graduate students.',
      message:
        'This chapter averages 4.8 words a sentence, against 12 to 15 for 6th to 7th grade: it reads as a list of facts. Join each fact to its reason or its result with because, so or but, and keep short sentences for the turn.',
    })
  })

  it('leaves a spelt-out chapter, a short chapter and a format with no level alone', () => {
    expect(listWarning(spelt)).toBeUndefined()
    expect(listWarning(clipped.split('. ').slice(0, 7).join('. '))).toBeUndefined()
    expect(
      scriptLint([{ index: 0, contentMd: clipped }], noTarget, 0, 'off').some((l) =>
        l.warning.message.includes('reads as a list of facts'),
      ),
    ).toBe(false)
  })

  it('checks nothing without a level', () => {
    const contentMd = `${easy} ${long}`
    expect(scriptLint([{ index: 0, contentMd }], noTarget, 0, 'off')).toEqual(
      scriptLint([{ index: 0, contentMd }], noTarget, 0),
    )
    expect(
      scriptLint([{ index: 0, contentMd }], noTarget, 0).some((l) =>
        l.warning.message.includes('-word limit'),
      ),
    ).toBe(false)
  })
})
