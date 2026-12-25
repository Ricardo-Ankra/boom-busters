import { describe, expect, it } from 'vitest'
import {
  MAX_CHAPTER_WORDS,
  MIN_CHAPTER_WORDS,
  OUTLINE_BEAT_MAX,
  OutlineSchema,
  SelfCheckSchema,
  craftWarning,
  WARNING_KINDS,
  countBySeverity,
  countWords,
  endsOnQuestion,
  estimateRuntimeSec,
  filmExplains,
  filmIsDocumentary,
  openingShapeOf,
  withoutViewerPlan,
  openingBudget,
  narrationTags,
  CLOSE_WORDS,
  chapterTargetWords,
  scriptTargetWords,
  sentenceHash,
  replaceParagraph,
  resolveCandidateSegment,
  severityOf,
  stripNarrationMarkup,
  splitParagraphs,
  splitSentences,
  type WarningKind,
  type WarningSeverity,
} from './script'

describe('splitSentences', () => {
  it('splits on sentence endings', () => {
    expect(splitSentences('One thing happened. Then another. And a third!')).toEqual([
      'One thing happened.',
      'Then another.',
      'And a third!',
    ])
  })

  it('does not split on the abbreviations this subject matter is full of', () => {
    // "Enron Corp. filed" splitting in two puts the gutter marker on half a
    // sentence and pins the claim to the wrong text.
    expect(splitSentences('Enron Corp. filed for bankruptcy. It was 2001.')).toEqual([
      'Enron Corp. filed for bankruptcy.',
      'It was 2001.',
    ])
    expect(splitSentences('Wirecard Inc. collapsed.')).toHaveLength(1)
    expect(splitSentences('The U.S. regulator acted.')).toHaveLength(1)
  })

  it('keeps a closing quote or bracket with its sentence', () => {
    expect(splitSentences('He said "it is fine." Nobody believed him.')).toEqual([
      'He said "it is fine."',
      'Nobody believed him.',
    ])
  })

  it('keeps a trailing fragment with no terminator', () => {
    expect(splitSentences('A complete one. An unfinished one')).toEqual([
      'A complete one.',
      'An unfinished one',
    ])
  })

  it('is empty for empty input', () => {
    expect(splitSentences('')).toEqual([])
    expect(splitSentences('   \n  ')).toEqual([])
  })

  it('survives a paragraph break mid-chapter', () => {
    expect(splitSentences('First para.\n\nSecond para.')).toHaveLength(2)
  })
})

describe('sentenceHash', () => {
  it('is stable for the same sentence', () => {
    expect(sentenceHash('Enron filed for bankruptcy.')).toBe(
      sentenceHash('Enron filed for bankruptcy.'),
    )
  })

  it('survives a whitespace or punctuation fix', () => {
    // A human fixing a typo must not orphan every claim ref in the chapter.
    expect(sentenceHash('Enron filed  for bankruptcy.')).toBe(
      sentenceHash('Enron filed for bankruptcy'),
    )
  })

  it('survives a smart-quote substitution', () => {
    expect(sentenceHash('He said “stop”.')).toBe(sentenceHash('He said "stop".'))
  })

  it('is case-insensitive', () => {
    expect(sentenceHash('Enron Filed.')).toBe(sentenceHash('enron filed.'))
  })

  it('changes when the words change', () => {
    // A real rewording is exactly when the claim behind it should be
    // re-checked, so the link is meant to break here.
    expect(sentenceHash('Enron filed for bankruptcy.')).not.toBe(
      sentenceHash('Enron nearly filed for bankruptcy.'),
    )
  })

  it('is short enough to index', () => {
    expect(sentenceHash('anything')).toHaveLength(32)
  })
})

describe('runtime estimates', () => {
  it('counts words', () => {
    expect(countWords('one two three')).toBe(3)
    expect(countWords('  ')).toBe(0)
  })

  it('estimates narration time at the configured rate', () => {
    expect(estimateRuntimeSec(Array(150).fill('word').join(' '))).toBe(60)
  })

  it('estimates at the pace it is given', () => {
    const words = Array(240).fill('word').join(' ')
    expect(estimateRuntimeSec(words)).toBe(96)
    expect(estimateRuntimeSec(words, 150)).toBe(96)
    expect(estimateRuntimeSec(words, 120)).toBe(120)
  })

  it('is zero for nothing', () => {
    expect(estimateRuntimeSec('')).toBe(0)
  })
})

describe('OutlineSchema', () => {
  const chapter = { title: 'The setup', beat: 'x'.repeat(30), targetWords: 900 }

  it('accepts a real outline', () => {
    expect(OutlineSchema.safeParse({ chapters: [chapter, chapter] }).success).toBe(true)
  })

  it('rejects a one-chapter script', () => {
    expect(OutlineSchema.safeParse({ chapters: [chapter] }).success).toBe(false)
  })

  /**
   * `targetWords` is a hint that sizes a prompt and a token budget, not a
   * contract — so it is clamped into range rather than used to reject the
   * batch. Production has three consecutive outline retries, each a full Opus
   * call, all thrown away over `chapters.N.targetWords: Too small`.
   */
  it('clamps an absurd chapter length instead of rejecting the outline', () => {
    const parsed = OutlineSchema.safeParse({
      chapters: [chapter, { ...chapter, targetWords: 40_000 }],
    })

    expect(parsed.success).toBe(true)
    expect(parsed.data?.chapters[1]?.targetWords).toBe(MAX_CHAPTER_WORDS)
  })

  it('accepts the short closing chapter that used to bin the whole outline', () => {
    // The shape from production: Opus planning a brief closing chapter under
    // the old `min(200)` floor. Three consecutive outline calls were thrown
    // away over it. 150 words is a reasonable plan and is now taken as written.
    const parsed = OutlineSchema.safeParse({
      chapters: [chapter, { ...chapter, targetWords: 150 }],
    })

    expect(parsed.success).toBe(true)
    expect(parsed.data?.chapters[1]?.targetWords).toBe(150)
  })

  it('clamps a chapter too short to be a chapter, rather than rejecting', () => {
    const parsed = OutlineSchema.safeParse({
      chapters: [chapter, { ...chapter, targetWords: 5 }],
    })

    expect(parsed.success).toBe(true)
    expect(parsed.data?.chapters[1]?.targetWords).toBe(MIN_CHAPTER_WORDS)
  })

  it('leaves a sensible length exactly as planned', () => {
    const parsed = OutlineSchema.safeParse({ chapters: [chapter, chapter] })
    expect(parsed.data?.chapters[0]?.targetWords).toBe(900)
  })

  /**
   * Decision 216: the tension-contract fields are hints like targetWords —
   * folded and clamped, never grounds to reject a whole outline the model
   * already wrote.
   */
  it('carries the tension fields through, and treats them as optional', () => {
    const parsed = OutlineSchema.parse({
      centralQuestion: '  How did the money vanish?  ',
      chapters: [
        { ...chapter, question: 'Who signed?', withhold: 'The vault was empty.', stakes: 'Jobs' },
        chapter,
      ],
    })
    expect(parsed.centralQuestion).toBe('How did the money vanish?')
    expect(parsed.chapters[0]?.question).toBe('Who signed?')
    expect(parsed.chapters[1]?.question).toBeUndefined()
  })

  it('folds an empty tension field to absent and clamps an over-long one', () => {
    const parsed = OutlineSchema.parse({
      centralQuestion: '   ',
      chapters: [{ ...chapter, question: 'q'.repeat(900) }, chapter],
    })
    expect(parsed.centralQuestion).toBeUndefined()
    expect(parsed.chapters[0]?.question).toHaveLength(500)
  })

  /**
   * Decision 296: the outline is a plan. Storylines, claim ownership, the
   * reveal and the wording limits are hints like the tension fields: folded
   * and clamped, never a refused outline.
   */
  describe('the plan fields (decision 296)', () => {
    const planned = {
      storylines: ['the money', 'the courts'],
      chapters: [
        {
          ...chapter,
          storyline: 'the money',
          claims: [3, 1, 3],
          reveals: '  who Rombach is  ',
          constraints: 'Attribute every figure to The Information.',
        },
        { ...chapter, claims: [2] },
      ],
    }

    it('reads storylines, ownership, the reveal and the constraints', () => {
      const parsed = OutlineSchema.parse(planned)
      expect(parsed.storylines).toEqual(['the money', 'the courts'])
      expect(parsed.chapters[0]).toMatchObject({
        storyline: 'the money',
        reveals: 'who Rombach is',
        constraints: 'Attribute every figure to The Information.',
      })
      expect(parsed.chapters[1]!.claims).toEqual([2])
    })

    it('keeps one of a claim number listed twice in the same chapter', () => {
      expect(OutlineSchema.parse(planned).chapters[0]!.claims).toEqual([3, 1])
    })

    it('folds a claims list it cannot read to absent rather than refusing', () => {
      const parsed = OutlineSchema.parse({
        chapters: [{ ...chapter, claims: 'three and one' }, chapter],
      })
      expect(parsed.chapters[0]!.claims).toBeUndefined()
    })

    it('folds an empty reveal or constraint to absent', () => {
      const parsed = OutlineSchema.parse({
        chapters: [{ ...chapter, reveals: '   ', constraints: '' }, chapter],
      })
      expect(parsed.chapters[0]!.reveals).toBeUndefined()
      expect(parsed.chapters[0]!.constraints).toBeUndefined()
    })

    it('keeps at most six storylines and folds a bad list to absent', () => {
      const seven = OutlineSchema.parse({
        storylines: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
        chapters: [chapter, chapter],
      })
      expect(seven.storylines).toBeUndefined()
      const bad = OutlineSchema.parse({ storylines: 'the money', chapters: [chapter, chapter] })
      expect(bad.storylines).toBeUndefined()
    })

    /**
     * Decision 299: the film's close, planned on the outline root. A hint
     * like the rest: trimmed, an empty beat folded, a bad shape folded whole.
     */
    it('reads the close and folds what it cannot', () => {
      const parsed = OutlineSchema.parse({
        close: {
          answer: '  It gave away the file and kept the terms.  ',
          echo: '',
          openThread: 'Getty in the High Court.',
        },
        chapters: [chapter, chapter],
      })
      expect(parsed.close).toEqual({
        answer: 'It gave away the file and kept the terms.',
        openThread: 'Getty in the High Court.',
      })
      expect(OutlineSchema.parse({ close: 'the end', chapters: [chapter, chapter] }).close).toBe(
        undefined,
      )
    })

    it('still reads an outline stored before the plan fields existed', () => {
      const parsed = OutlineSchema.parse({ chapters: [chapter, chapter] })
      expect(parsed.storylines).toBeUndefined()
      expect(parsed.chapters[0]!.claims).toBeUndefined()
    })

    it('names the beat limit the outline parser trims at', () => {
      expect(OUTLINE_BEAT_MAX).toBe(600)
    })
  })

  describe('the opening plan', () => {
    it('reads an outline without one', () => {
      expect(OutlineSchema.parse({ chapters: [chapter, chapter] }).opening).toBeUndefined()
    })

    it('reads a planned opening with its claims', () => {
      const opening = {
        hook: 'A $47 billion bet.',
        contradiction: 'It was a loss.',
        claims: [2, 5],
      }
      expect(OutlineSchema.parse({ opening, chapters: [chapter, chapter] }).opening).toEqual(
        opening,
      )
    })

    it('folds a malformed opening to absent instead of failing', () => {
      const parsed = OutlineSchema.safeParse({ opening: { hook: 3 }, chapters: [chapter, chapter] })
      expect(parsed.success).toBe(true)
      expect(parsed.success && parsed.data.opening).toBeUndefined()
    })
  })

  /**
   * Decision 555: a film that explains plans the viewer's anchor scene, the
   * opening's promise, what each chapter tells the viewer about that scene, and
   * the part of the title the research cannot answer. Hints like the rest.
   */
  describe('the viewer plan (decision 555)', () => {
    const planned = {
      anchorScene:
        "  Sunday lunch: your sister's new partner sits down and you decide he can't be trusted.  ",
      unmetPromise: 'No study here covers why you click with some people.',
      opening: {
        hook: 'Strangers who saw six silent seconds agreed with a term of students.',
        contradiction: 'It feels like insight; it is a glance.',
        promise: 'Why your first read of a stranger feels like knowledge.',
        claims: [1],
      },
      chapters: [
        chapter,
        { ...chapter, bringsHome: 'You had decided before he finished his first sentence.' },
      ],
    }

    it('reads the anchor scene, the promise, the return and the unmet promise', () => {
      const parsed = OutlineSchema.parse(planned)
      expect(parsed.anchorScene).toBe(
        "Sunday lunch: your sister's new partner sits down and you decide he can't be trusted.",
      )
      expect(parsed.unmetPromise).toBe('No study here covers why you click with some people.')
      expect(parsed.opening?.promise).toBe(
        'Why your first read of a stranger feels like knowledge.',
      )
      expect(parsed.chapters[1]!.bringsHome).toBe(
        'You had decided before he finished his first sentence.',
      )
      expect(parsed.chapters[0]!.bringsHome).toBeUndefined()
    })

    it('folds an empty one to absent and still reads an outline stored without them', () => {
      const empty = OutlineSchema.parse({
        anchorScene: '  ',
        unmetPromise: '',
        chapters: [{ ...chapter, bringsHome: '' }, chapter],
      })
      expect(empty.anchorScene).toBeUndefined()
      expect(empty.unmetPromise).toBeUndefined()
      expect(empty.chapters[0]!.bringsHome).toBeUndefined()
      const old = OutlineSchema.parse({
        opening: { hook: 'A $47 billion bet.', contradiction: 'It was a loss.', claims: [2] },
        chapters: [chapter, chapter],
      })
      expect(old.anchorScene).toBeUndefined()
      expect(old.opening).toEqual({
        hook: 'A $47 billion bet.',
        contradiction: 'It was a loss.',
        claims: [2],
      })
    })
  })
})

describe('openingShapeOf', () => {
  const format = { intent: 'tension' as const, wordsPerMinute: 193, introLine: ' Settle in. ' }

  it('reads the intent, the rate, the fixed line and whether the film explains', () => {
    expect(openingShapeOf(format, { researchProfile: 'science' })).toEqual({
      intent: 'tension',
      wordsPerMinute: 193,
      hasIntroLine: true,
      explains: true,
    })
    expect(openingShapeOf({ ...format, introLine: '  ' }, {})).toMatchObject({
      hasIntroLine: false,
      explains: false,
    })
    expect(
      openingShapeOf({ ...format, intent: 'calm' }, { researchProfile: 'science' }).explains,
    ).toBe(false)
  })
})

describe('withoutViewerPlan', () => {
  it('drops the anchor scene, the unmet promise, the promise and every return, and nothing else', () => {
    const chapter = { title: 'The setup', beat: 'x'.repeat(30), targetWords: 900 }
    const outline = OutlineSchema.parse({
      centralQuestion: 'Why?',
      anchorScene: 'Sunday lunch.',
      unmetPromise: 'Nothing covers the click.',
      opening: {
        hook: 'A result.',
        contradiction: 'A tension.',
        promise: 'A promise.',
        claims: [1],
      },
      chapters: [chapter, { ...chapter, question: 'Who?', bringsHome: 'You had decided.' }],
    })
    expect(withoutViewerPlan(outline)).toEqual({
      centralQuestion: 'Why?',
      opening: { hook: 'A result.', contradiction: 'A tension.', claims: [1] },
      chapters: [chapter, { ...chapter, question: 'Who?' }],
    })
    const plain = OutlineSchema.parse({ chapters: [chapter, chapter] })
    expect(withoutViewerPlan(plain)).toEqual(plain)
  })
})

describe('filmExplains', () => {
  it('is a tension format on a science channel, and nothing else', () => {
    expect(filmExplains(undefined, { researchProfile: 'science' })).toBe(true)
    expect(filmExplains('tension', { researchProfile: 'science' })).toBe(true)
    expect(filmExplains('calm', { researchProfile: 'science' })).toBe(false)
    expect(filmExplains('tension', { researchProfile: 'investigation' })).toBe(false)
    expect(filmExplains('tension', {})).toBe(false)
    expect(filmExplains(undefined, undefined)).toBe(false)
  })
})

describe('openingBudget', () => {
  it('is half a minute for the hook and a minute for the opening', () => {
    expect(openingBudget()).toEqual({ hookWords: 75, openingWords: 150 })
    expect(openingBudget(160)).toEqual({ hookWords: 80, openingWords: 160 })
  })
})

describe('endsOnQuestion', () => {
  it('sees a question through trailing narration markup', () => {
    expect(endsOnQuestion('A $47 billion bet? [pause]')).toBe(true)
  })

  it('is false for a statement', () => {
    expect(endsOnQuestion('It failed.')).toBe(false)
  })
})

describe('SelfCheckSchema', () => {
  it('accepts an empty check — a clean chapter is a valid result', () => {
    expect(SelfCheckSchema.safeParse({ warnings: [] }).success).toBe(true)
  })

  it('accepts the repeat warning the whole-script check writes (decision 296)', () => {
    expect(WARNING_KINDS).toContain('repeats-earlier')
    const parsed = SelfCheckSchema.safeParse({
      warnings: [
        {
          kind: 'repeats-earlier',
          sentence: 'Coatue had co-led the round.',
          message: 'Repeats chapter 3: "Coatue had co-led the round."',
        },
      ],
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects a warning kind the gutter cannot render', () => {
    expect(
      SelfCheckSchema.safeParse({
        warnings: [{ kind: 'vibes', sentence: 'x', message: 'hello' }],
      }).success,
    ).toBe(false)
  })
})

describe('warning severity', () => {
  it('counts a stored kind the defaults lack as blocking, never dropping it', () => {
    const unknown = { kind: 'retired-kind' as never }
    expect(severityOf(unknown)).toBe('blocking')
    expect(
      countBySeverity([{ warnings: [{ ...unknown, sentence: 'x', message: 'an old warning' }] }]),
    ).toEqual({ blocking: 1, advisory: 0 })
  })

  it('defaults every kind that existed before severity to blocking', () => {
    for (const kind of [
      'unsourced-claim',
      'missing-alleged',
      'unsupported-attribution',
      'repeats-earlier',
    ] as const) {
      expect(severityOf({ kind })).toBe('blocking')
    }
  })

  it('defaults craft, style and off-target-length to advisory', () => {
    for (const kind of ['craft', 'style', 'off-target-length'] as const) {
      expect(severityOf({ kind })).toBe('advisory')
    }
  })

  it('reads a stored severity over the default', () => {
    expect(severityOf({ kind: 'overstated-standing', severity: 'advisory' })).toBe('advisory')
    expect(severityOf({ kind: 'overstated-standing' })).toBe('blocking')
  })

  it('counts blocking and advisory across chapters', () => {
    const w = (kind: WarningKind, severity?: WarningSeverity) => ({
      kind,
      severity,
      sentence: 'A sentence.',
      message: 'A message.',
    })
    expect(
      countBySeverity([
        {
          warnings: [w('unsourced-claim'), w('style'), w('overstated-standing', 'advisory')],
        },
        { warnings: [w('repeats-earlier')] },
      ]),
    ).toEqual({ blocking: 2, advisory: 2 })
  })

  it('parses a self-check without refs and rejects one with an unknown kind', () => {
    expect(SelfCheckSchema.parse({ warnings: [] })).toEqual({ warnings: [] })
    const parsed = SelfCheckSchema.parse({ warnings: [], refs: [] })
    expect('refs' in parsed).toBe(false)
    expect(
      SelfCheckSchema.safeParse({
        warnings: [{ kind: 'vibes', sentence: 'x', message: 'hello' }],
      }).success,
    ).toBe(false)
  })
})

describe('splitParagraphs and replaceParagraph', () => {
  // A chapter with the two things that break naive rejoining: a soft wrap
  // inside a paragraph, and an irregular blank-line separator.
  const chapter =
    'The auditors signed it off\nfor eighteen years.\n\n  Nobody asked where the cash was.\n\nThen June came.'

  it('folds soft wraps into the paragraph, so narration does not pause at them', () => {
    expect(splitParagraphs(chapter)).toEqual([
      'The auditors signed it off for eighteen years.',
      'Nobody asked where the cash was.',
      'Then June came.',
    ])
  })

  it('changes only the paragraph asked for, byte for byte elsewhere', () => {
    const edited = replaceParagraph(chapter, 2, 'Then, in June, it came.')

    expect(edited).toBe(
      'The auditors signed it off\nfor eighteen years.\n\n  Nobody asked where the cash was.\n\nThen, in June, it came.',
    )
    // The point of the exercise: the untouched paragraphs still hold their own
    // line breaks, so the edit trail shows a one-line diff and not a rewrite.
    expect(edited).toContain('signed it off\nfor eighteen years.')
  })

  it('keeps a block indentation that was never what the edit was about', () => {
    expect(replaceParagraph(chapter, 1, 'Nobody asked.')).toContain('\n\n  Nobody asked.\n\n')
  })

  it('counts paragraphs the way splitParagraphs does, ignoring blank blocks', () => {
    const padded = 'One.\n\n\n\nTwo.\n\n   \n\nThree.'
    expect(splitParagraphs(padded)).toEqual(['One.', 'Two.', 'Three.'])
    expect(replaceParagraph(padded, 2, 'Third.')).toContain('Third.')
  })

  it('refuses a replacement that would split one paragraph into two', () => {
    // It would shift every index after it and orphan the takes addressed by
    // them (spec section 7: paragraph indexes are stable thereafter).
    expect(replaceParagraph(chapter, 0, 'First half.\n\nSecond half.')).toBeUndefined()
  })

  it('refuses an index that is not there, rather than returning the original', () => {
    // The caller is about to pay to narrate whatever comes back, so "nothing
    // changed" and "I could not find it" must not look alike.
    expect(replaceParagraph(chapter, 9, 'Nope.')).toBeUndefined()
    expect(replaceParagraph(chapter, -1, 'Nope.')).toBeUndefined()
  })

  it('refuses an empty replacement', () => {
    expect(replaceParagraph(chapter, 0, '   ')).toBeUndefined()
  })

  it('drops a block that is only narration tags — a take with no words is a synthesis failure', () => {
    // The drafter (or a human) wrote `[long pause]` between two paragraphs.
    // It is direction with nothing to direct: each paragraph is its own TTS
    // request, so a words-less request can only fail, and the silence between
    // paragraphs is assembly's job anyway.
    const tagged = 'The board signed it off.\n\n[long pause]\n\nThe money never existed.'
    expect(splitParagraphs(tagged)).toEqual([
      'The board signed it off.',
      'The money never existed.',
    ])
  })

  it('numbers paragraphs identically in replaceParagraph when a tag-only block sits between them', () => {
    const tagged = 'The board signed it off.\n\n[long pause]\n\nThe money never existed.'
    // Paragraph 1 is the paragraph splitParagraphs calls 1 — the words after
    // the tag block, not the tag block itself.
    expect(replaceParagraph(tagged, 1, 'The money was never there.')).toBe(
      'The board signed it off.\n\n[long pause]\n\nThe money was never there.',
    )
    expect(replaceParagraph(tagged, 2, 'Nope.')).toBeUndefined()
  })

  it('keeps a paragraph that carries tags alongside its words', () => {
    const inline = 'Wait. [long pause] Then it fell.'
    expect(splitParagraphs(inline)).toEqual([inline])
  })

  it('refuses a replacement that is only tags — the paragraph would vanish and shift every later index', () => {
    expect(replaceParagraph(chapter, 0, '[sighs] [long pause]')).toBeUndefined()
  })
})

describe('narration markup', () => {
  it('still strips the old Chirp-era spelling, which scripts may carry', () => {
    // `[pause long]` predates the ElevenLabs move. It must still strip from
    // captions, and Eleven v3 reads any bracketed run as direction anyway.
    expect(stripNarrationMarkup('Wait. [pause long] Then.')).toBe('Wait. Then.')
  })

  it('gives the words alone to everything that is not the synthesiser', () => {
    // A caption reading "[long pause]" is this decision's failure mode.
    expect(stripNarrationMarkup('Let me look, [long pause] yes, I see it.')).toBe(
      'Let me look, yes, I see it.',
    )
    expect(stripNarrationMarkup('[whispers] Two billion euros. [sighs] Gone.')).toBe(
      'Two billion euros. Gone.',
    )
  })

  it('does not leave a space stranded before punctuation', () => {
    expect(stripNarrationMarkup('It fell [pause] , hard.')).toBe('It fell, hard.')
  })

  it('leaves paragraph structure alone, so stripping does not merge paragraphs', () => {
    expect(stripNarrationMarkup('One. [pause]\n\nTwo.')).toBe('One.\n\nTwo.')
  })

  it('leaves text with no markup exactly as it was', () => {
    expect(stripNarrationMarkup('The auditors signed it off.')).toBe('The auditors signed it off.')
  })
})

describe('markup is not words', () => {
  it('does not inflate a word count, and so does not inflate a runtime', () => {
    // Every chapter-length warning and runtime estimate is built on this.
    expect(countWords('One two three. [long pause] Four five.')).toBe(5)
    expect(estimateRuntimeSec('One two three. [sighs] Four five.')).toBe(
      estimateRuntimeSec('One two three. Four five.'),
    )
  })

  it('does not orphan a claim when a pause is added to its sentence', () => {
    // `claim_refs.sentenceHash` pins a claim to a sentence. Inserting a pause
    // changes how it is *read*, not what it asserts, so the claim must survive.
    expect(sentenceHash('The auditors signed it off. [pause] Nobody asked.')).toBe(
      sentenceHash('The auditors signed it off. Nobody asked.'),
    )
  })
})

describe('resolveCandidateSegment', () => {
  const CHAPTER_ONE = '01HQ0000000000000000000CH1'
  const CHAPTER_TWO = '01HQ0000000000000000000CH2'
  const chapters = [
    {
      id: CHAPTER_ONE,
      contentMd:
        'By June, the auditors could not find the money. They looked in Manila.\n\n' +
        '[grave] EY refused to sign the accounts — €1.9bn was "missing".\n\n' +
        'The shares collapsed in nine days.',
    },
    { id: CHAPTER_TWO, contentMd: 'A single closing paragraph.' },
  ]

  it('places anchors across paragraphs and returns the range', () => {
    expect(
      resolveCandidateSegment(
        {
          chapterIndex: 0,
          startSentence: 'They looked in Manila.',
          endSentence: 'The shares collapsed in nine days.',
        },
        chapters,
      ),
    ).toEqual({ chapterId: CHAPTER_ONE, fromParagraph: 0, toParagraph: 2 })
  })

  it('matches through markup, curly quotes, case and punctuation drift', () => {
    // The model quoted the sentence without the narration tag, with straight
    // quotes and a plain hyphen — none of that may orphan the segment.
    expect(
      resolveCandidateSegment(
        {
          chapterIndex: 0,
          startSentence: "EY refused to sign the accounts - EUR... no: €1.9bn was 'missing'",
          endSentence: 'ey refused to sign the accounts — €1.9bn was “missing”.',
        },
        chapters,
      ),
    ).toBeNull()
    // (the drifted START above also drifted in WORDS — that must fail) —
    // whereas pure punctuation/markup drift resolves:
    expect(
      resolveCandidateSegment(
        {
          chapterIndex: 0,
          startSentence: "ey refused to sign the accounts €1.9bn was 'missing'",
          endSentence: 'EY refused to sign the accounts — €1.9bn was “missing”.',
        },
        chapters,
      ),
    ).toEqual({ chapterId: CHAPTER_ONE, fromParagraph: 1, toParagraph: 1 })
  })

  describe("with the format's fixed lines", () => {
    // Under tension the intro line sits mid chapter 0, straight after the opening's question.
    const INTRO = 'Welcome to the channel.'
    const opening = [
      {
        id: CHAPTER_ONE,
        contentMd:
          'Forty billion vanished in a week.\n\n' +
          'How does a fund lose that much?\n\n' +
          `${INTRO}\n\n` +
          'It started in a small office in Manila.',
      },
    ]
    const isFixed = (paragraph: string) => paragraph.trim() === INTRO

    it('ends the Short before the fixed line a segment would cross', () => {
      const candidate = {
        chapterIndex: 0,
        startSentence: 'Forty billion vanished in a week.',
        endSentence: 'It started in a small office in Manila.',
      }
      expect(resolveCandidateSegment(candidate, opening)).toEqual({
        chapterId: CHAPTER_ONE,
        fromParagraph: 0,
        toParagraph: 3,
      })
      expect(resolveCandidateSegment(candidate, opening, isFixed)).toEqual({
        chapterId: CHAPTER_ONE,
        fromParagraph: 0,
        toParagraph: 1,
      })
    })

    it('never places a segment on the fixed line itself', () => {
      expect(
        resolveCandidateSegment(
          { chapterIndex: 0, startSentence: INTRO, endSentence: INTRO },
          opening,
          isFixed,
        ),
      ).toBeNull()
    })

    it('still places a segment that starts after the fixed line', () => {
      expect(
        resolveCandidateSegment(
          {
            chapterIndex: 0,
            startSentence: 'It started in a small office in Manila.',
            endSentence: 'It started in a small office in Manila.',
          },
          opening,
          isFixed,
        ),
      ).toEqual({ chapterId: CHAPTER_ONE, fromParagraph: 3, toParagraph: 3 })
    })
  })

  it('returns null for an unknown chapter or unplaceable sentences', () => {
    expect(
      resolveCandidateSegment(
        { chapterIndex: 9, startSentence: 'x.', endSentence: 'y.' },
        chapters,
      ),
    ).toBeNull()
    expect(
      resolveCandidateSegment(
        {
          chapterIndex: 0,
          startSentence: 'This sentence is not in the chapter.',
          endSentence: 'x',
        },
        chapters,
      ),
    ).toBeNull()
  })

  it('refuses a backwards segment: the end must sit at or after the start', () => {
    expect(
      resolveCandidateSegment(
        {
          chapterIndex: 0,
          startSentence: 'The shares collapsed in nine days.',
          endSentence: 'They looked in Manila.',
        },
        chapters,
      ),
    ).toBeNull()
  })
})

describe('TeaserFetchesRecordSchema (decision 231)', () => {
  const candidate = {
    id: 'pexels-123',
    provider: 'pexels',
    kind: 'image',
    sourceUrl: 'https://example.com/x.jpg',
    licence: 'Pexels License',
  }

  it('parses a beat with a fetching state and candidates', async () => {
    const { TeaserFetchesRecordSchema } = await import('./script')
    const record = TeaserFetchesRecordSchema.parse({
      beats: [null, { state: { state: 'fetching', what: 'stock' }, candidates: [candidate] }],
    })
    expect(record.beats[0]).toBeNull()
    expect(record.beats[1]?.candidates).toHaveLength(1)
  })

  it('a failure must say why: words on screen, never a dead spinner', async () => {
    const { TeaserFetchesRecordSchema } = await import('./script')
    expect(() =>
      TeaserFetchesRecordSchema.parse({
        beats: [{ state: { state: 'failed', what: 'still', reason: '' }, candidates: [] }],
      }),
    ).toThrow()
    expect(
      TeaserFetchesRecordSchema.parse({
        beats: [
          {
            state: { state: 'failed', what: 'still', reason: 'the budget refused it' },
            candidates: [],
          },
        ],
      }).beats[0]?.state,
    ).toMatchObject({ state: 'failed' })
  })

  it('refuses a sixth beat, because the record aligns with the script', async () => {
    const { TeaserFetchesRecordSchema } = await import('./script')
    expect(() =>
      TeaserFetchesRecordSchema.parse({ beats: [null, null, null, null, null, null] }),
    ).toThrow()
  })
})

describe('scriptTargetWords', () => {
  it('computes the target words from the pace and the fixed lines', () => {
    expect(
      scriptTargetWords(15, { wordsPerMinute: 150, introLine: 'one two', outroLine: 'three' }),
    ).toBe(2135)
    expect(scriptTargetWords(10, {})).toBe(1425)
    expect(scriptTargetWords(1, { introLine: 'a '.repeat(500) })).toBe(0)
  })
})

describe('chapterTargetWords', () => {
  const outline = { chapters: [{ targetWords: 300 }, { targetWords: 280 }, { targetWords: 300 }] }

  it('is the outline target for every chapter but the last', () => {
    expect(chapterTargetWords(outline, 0)).toBe(300)
    expect(chapterTargetWords(outline, 1)).toBe(280)
  })

  it('adds the close allowance to the last chapter', () => {
    expect(CLOSE_WORDS).toBe(110)
    expect(chapterTargetWords(outline, 2)).toBe(410)
  })

  it('caps the opening chapter at the opening when a fixed line closes it, under tension only', () => {
    const closes = { hasIntroLine: true }
    expect(chapterTargetWords(outline, 0, closes)).toBe(150)
    expect(chapterTargetWords(outline, 0, { ...closes, intent: 'tension' })).toBe(150)
    expect(chapterTargetWords(outline, 0, { ...closes, wordsPerMinute: 160 })).toBe(160)
    expect(chapterTargetWords(outline, 1, closes)).toBe(280)
    expect(chapterTargetWords(outline, 0, { ...closes, intent: 'calm' })).toBe(300)
    expect(chapterTargetWords(outline, 0, { hasIntroLine: false })).toBe(300)
    expect(chapterTargetWords(outline, 0, {})).toBe(300)
  })

  it('keeps a smaller opening target as planned', () => {
    const small = { chapters: [{ targetWords: 120 }, { targetWords: 280 }] }
    expect(chapterTargetWords(small, 0, { hasIntroLine: true })).toBe(120)
  })
})

describe('narrationTags', () => {
  it('lists every bracketed tag as written', () => {
    expect(
      narrationTags('It stopped [pause] and then [Long Pause] [grave, measured] ended.'),
    ).toEqual(['[pause]', '[Long Pause]', '[grave, measured]'])
    expect(narrationTags('No tags here.')).toEqual([])
  })
})

describe('craftWarning', () => {
  it("makes an advisory craft warning from a finding, cut to the gutter's limit", () => {
    const warning = craftWarning({
      sentence: 'And that, in the end, was the lesson.',
      problem: 'p'.repeat(400),
      fix: 'f'.repeat(200),
    })
    expect(warning.kind).toBe('craft')
    expect(warning.sentence).toBe('And that, in the end, was the lesson.')
    expect('severity' in warning).toBe(false)
    expect(warning.message).toHaveLength(500)
    expect(warning.message.endsWith('…')).toBe(true)
    expect(severityOf(warning)).toBe('advisory')
  })

  it('keeps a short message whole', () => {
    const warning = craftWarning({ sentence: 'S.', problem: 'It recaps.', fix: 'Cut it.' })
    expect(warning.message).toBe('It recaps. Instead: Cut it.')
  })
})

describe('filmIsDocumentary (decision 574)', () => {
  it('is a tension film that tells a plot, never a calm one or one that explains', () => {
    expect(filmIsDocumentary('tension', { researchProfile: 'investigation' })).toBe(true)
    expect(filmIsDocumentary(undefined, undefined)).toBe(true)
    expect(filmIsDocumentary('calm', { researchProfile: 'investigation' })).toBe(false)
    expect(filmIsDocumentary('tension', { researchProfile: 'science' })).toBe(false)
  })
})
