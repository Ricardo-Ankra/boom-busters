import { seamWarning } from '@boom-busters/providers'
import { scriptLint, severityOf } from '@boom-busters/schemas'
import type { GutterWarning, SeamCheckFinding } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { isFixable, placeSeamFindings, settleChapter } from './script-review-settle'
import type { ReviewFinding } from './script-review-settle'

const noTarget = { chapters: [] }
const words = (n: number, w: string) => Array.from({ length: n }, () => w).join(' ')

const lint = (contentMd: string, readingLevel?: 'grade-5'): ReviewFinding[] =>
  scriptLint([{ index: 1, contentMd }], noTarget, 0, readingLevel).map((l) => ({
    warning: l.warning,
    source: 'lint' as const,
  }))

const grounding = (
  sentence: string,
  kind: GutterWarning['kind'] = 'unsourced-claim',
): ReviewFinding => ({
  warning: { kind, sentence, message: 'No claim says this.' },
  source: 'self-check',
})

describe('isFixable', () => {
  const none = new Set<string>()

  const cases: { part: string; text: string; level?: 'grade-5' }[] = [
    { part: 'A rhetorical question', text: 'Why did nobody look? The books stayed shut.' },
    { part: 'Banned word', text: 'The firm was a robust operation.' },
    { part: 'Spell it out', text: 'The firm lost 450 million in a year.' },
    { part: '-word limit for', text: `${words(40, 'word')}.`, level: 'grade-5' },
    {
      part: 'reads at Flesch',
      text: 'Notwithstanding considerable bureaucratic complications, administrators systematically disregarded fundamental regulatory requirements.',
      level: 'grade-5',
    },
    {
      part: 'narration tags in',
      text: `A [pause] b. ${words(10, 'x')} [pause] c. ${words(10, 'y')} [pause] d.`,
    },
    {
      part: '[long pause] more than once',
      text: `The books were closed [long pause] by March. ${words(120, 'x')} The sums were wrong [long pause] again.`,
    },
  ]

  cases.push(
    {
      part: 'words in a row',
      text: `${words(9, 'a')}. ${words(9, 'b')}. ${words(9, 'c')}. Short one.`,
    },
    {
      part: "The answer is framed as the channel's view",
      text: "On this channel's reading of the record, the firm lied. Nobody looked.",
    },
    {
      part: 'A tag as its own paragraph',
      text: 'The books were closed.\n\n[long pause]\n\nNobody looked.',
    },
  )

  it.each(cases)('the lint message for "$part" is fixable', ({ part, text, level }) => {
    const found = lint(text, level).filter((f) => f.warning.message.includes(part))
    expect(found.length).toBeGreaterThan(0)
    for (const f of found) expect(isFixable(f, none)).toEqual({ fixable: true })
  })

  it('the lint message for an opening chapter that goes on after its question is fixable', () => {
    const found = scriptLint(
      [{ index: 0, contentMd: 'The heat comes back. Why does it stay?\n\nA student walks in.' }],
      noTarget,
      0,
      undefined,
      { hasIntroLine: true },
    ).filter((l) => l.warning.message.includes('The opening chapter goes on after its question'))
    expect(found).toHaveLength(1)
    expect(isFixable({ warning: found[0]!.warning, source: 'lint' }, none)).toEqual({
      fixable: true,
    })
  })

  /** Decision 555: "the record" in a science film is the app's word, and a revision can reword it. */
  it('the lint message for "the record" in an explaining film is fixable', () => {
    const found = scriptLint(
      [{ index: 1, contentMd: "The strangers agreed. The record doesn't say why." }],
      noTarget,
      0,
      undefined,
      { explains: true },
    ).filter((l) => l.warning.message.includes("is the app's word"))
    expect(found).toHaveLength(1)
    expect(isFixable({ warning: found[0]!.warning, source: 'lint' }, none)).toEqual({
      fixable: true,
    })
  })

  it('never fixes a length finding', () => {
    const body = `${words(40, 'a')}. ${words(39, 'b')}. Last word here.`
    const found = scriptLint(
      [{ index: 0, contentMd: body }],
      { chapters: [{ targetWords: 117 }] },
      0,
    )
    expect(found).toHaveLength(1)
    expect(isFixable({ warning: found[0]!.warning, source: 'lint' }, none)).toEqual({
      fixable: false,
      reason: 'length',
    })
  })

  it('leaves a lint style note outside the fixable list to the owner', () => {
    const note: ReviewFinding = {
      warning: { kind: 'style', sentence: 'Nobody looked.', message: 'A matter of taste.' },
      source: 'lint',
    }
    expect(isFixable(note, none)).toEqual({ fixable: false, reason: 'style' })
  })

  it('refuses a finding on a protected sentence', () => {
    const f = grounding('The accounts were empty.')
    expect(isFixable(f, new Set(['The accounts were empty.']))).toEqual({
      fixable: false,
      reason: 'protected',
    })
  })

  it('fixes an unsourced claim and the craft and seam findings', () => {
    expect(isFixable(grounding('Nobody looked.'), none)).toEqual({ fixable: true })
    const craft: ReviewFinding = {
      warning: { kind: 'craft', sentence: 'x.', message: 'Flat. Instead: sharpen.' },
      source: 'craft',
    }
    expect(isFixable(craft, none)).toEqual({ fixable: true })
  })
})

const seam = (chapterIndex: number, sentence: string): SeamCheckFinding => ({
  chapterIndex,
  kind: 'hand-off',
  sentence,
  problem: 'It opens cold.',
  fix: 'Add a hand-off.',
})

describe('placeSeamFindings', () => {
  const chapters = [
    { index: 0, contentMd: 'The auditors signed. Money vanished.' },
    { index: 1, contentMd: 'The accounts were empty. Nobody looked.' },
    { index: 2, contentMd: 'Nobody looked. The trial has no date.' },
  ]

  it('keeps a finding in the chapter it names', () => {
    const f = seam(1, 'The accounts were empty.')
    expect(placeSeamFindings([f], chapters)).toEqual({
      placed: [{ chapterIndex: 1, finding: f }],
      notices: [],
    })
  })

  it('moves a finding to the one other chapter that holds its sentence', () => {
    const f = seam(2, 'The accounts were empty.')
    const { placed, notices } = placeSeamFindings([f], chapters)
    expect(placed).toEqual([{ chapterIndex: 1, finding: f }])
    expect(notices).toEqual([])
  })

  it('drops a finding whose sentence is in no chapter, with a notice', () => {
    const { placed, notices } = placeSeamFindings([seam(0, 'Something paraphrased.')], chapters)
    expect(placed).toEqual([])
    expect(notices).toHaveLength(1)
    expect(notices[0]!.message).toContain('a seam note quoted a sentence that is not in the script')
  })

  it('keeps a sentence found in several chapters where the model put it', () => {
    const f = seam(1, 'Nobody looked.')
    expect(placeSeamFindings([f], chapters).placed).toEqual([{ chapterIndex: 1, finding: f }])
  })

  it('drops a several-chapter sentence the named chapter does not hold', () => {
    const { placed, notices } = placeSeamFindings([seam(0, 'Nobody looked.')], chapters)
    expect(placed).toEqual([])
    expect(notices).toHaveLength(1)
  })

  it('drops a finding aimed at a chapter that does not exist', () => {
    const { placed } = placeSeamFindings([seam(9, 'Nobody looked.')], chapters)
    expect(placed).toEqual([])
  })

  const blocking = (
    chapterIndex: number,
    kind: SeamCheckFinding['kind'],
    sentence: string,
  ): SeamCheckFinding => ({
    chapterIndex,
    kind,
    sentence,
    problem: 'The reveal never lands.',
    fix: 'State it plainly.',
  })

  it('keeps a paraphrased missing reveal blocking on its chapter, on the last sentence', () => {
    const f = blocking(1, 'missing-reveal', 'The chapter never says the accounts were empty.')
    const { placed, notices } = placeSeamFindings([f], chapters)
    expect(notices).toEqual([])
    expect(placed).toHaveLength(1)
    expect(placed[0]!.chapterIndex).toBe(1)
    expect(placed[0]!.finding.kind).toBe('missing-reveal')
    expect(placed[0]!.finding.sentence).toBe('Nobody looked.')
    const warning = seamWarning(placed[0]!.finding)
    expect(warning.severity).toBe('blocking')
    expect(warning.message).toContain("The model's quoted sentence was not found in this chapter")
    expect(warning.message).toContain('The reveal never lands.')
  })

  it('anchors a paraphrased leak to the first sentence of its chapter', () => {
    const f = blocking(2, 'leak', 'It tells us the trial is undated.')
    const { placed } = placeSeamFindings([f], chapters)
    expect(placed[0]!.chapterIndex).toBe(2)
    expect(placed[0]!.finding.sentence).toBe('Nobody looked.')
    expect(seamWarning(placed[0]!.finding).severity).toBe('blocking')
  })

  it('still drops a paraphrased blocking finding on a chapter that does not exist', () => {
    const { placed, notices } = placeSeamFindings(
      [blocking(9, 'contradiction', 'Something paraphrased.')],
      chapters,
    )
    expect(placed).toEqual([])
    expect(notices).toHaveLength(1)
  })

  it('still drops a paraphrased advisory finding, with a notice', () => {
    const f = { ...seam(1, 'Something paraphrased.'), kind: 'no-antecedent' as const }
    const { placed, notices } = placeSeamFindings([f], chapters)
    expect(placed).toEqual([])
    expect(notices).toHaveLength(1)
    expect(notices[0]!.message).toContain('a seam note quoted a sentence that is not in the script')
  })

  describe("the opening's central question", () => {
    const opening = [
      { index: 0, contentMd: 'The money was gone. Where did 1.9 billion euros go?' },
      { index: 1, contentMd: 'The accounts were empty. Nobody looked.' },
    ]
    const handOff = seam(0, 'Where did 1.9 billion euros go?')

    it('drops a hand-off finding on the opening question when the opening asks one', () => {
      const { placed, notices } = placeSeamFindings([handOff], opening, {
        openingAsksQuestion: true,
        openingIndex: 0,
      })
      expect(placed).toEqual([])
      expect(notices).toHaveLength(1)
      expect(notices[0]!.kind).toBe('dropped')
      expect(notices[0]!.message).toContain("the opening's central question")
    })

    it('keeps it for a calm format', () => {
      const { placed } = placeSeamFindings([handOff], opening, {
        openingAsksQuestion: false,
        openingIndex: 0,
      })
      expect(placed).toEqual([{ chapterIndex: 0, finding: handOff }])
    })

    it('keeps a hand-off on a question in a later chapter, and one on a statement', () => {
      const later = [
        opening[0]!,
        { index: 1, contentMd: 'The accounts were empty. Who signed them?' },
      ]
      const onLater = seam(1, 'Who signed them?')
      const onStatement = seam(0, 'The money was gone.')
      const { placed } = placeSeamFindings([onLater, onStatement], later, {
        openingAsksQuestion: true,
        openingIndex: 0,
      })
      expect(placed).toEqual([
        { chapterIndex: 1, finding: onLater },
        { chapterIndex: 0, finding: onStatement },
      ])
    })

    it('keeps a leak on the opening question', () => {
      const leak = { ...handOff, kind: 'leak' as const }
      const { placed } = placeSeamFindings([leak], opening, {
        openingAsksQuestion: true,
        openingIndex: 0,
      })
      expect(placed).toEqual([{ chapterIndex: 0, finding: leak }])
    })
  })
})

describe('settleChapter', () => {
  const before = 'The accounts were empty. Nobody looked. The year was 2019.'
  const none = new Set<string>()
  const base = {
    chapterNumber: 2,
    before,
    refused: null,
    final: false,
    protectedSentences: none,
  }

  it('lists each fixed finding in one trimmed notice', () => {
    const findings = [grounding('Nobody looked.'), grounding('The accounts were empty.', 'craft')]
    const out = settleChapter({
      ...base,
      after: 'The year was 2019.',
      findings,
      recheck: [],
    })
    expect(out.warnings).toEqual([])
    expect(out.notices).toHaveLength(1)
    expect(out.notices[0]!.kind).toBe('trimmed')
    expect(out.notices[0]!.message).toContain('Chapter 2')
    expect(out.notices[0]!.message.match(/No claim says this/g)).toHaveLength(1)
  })

  it('keeps a blocking survivor blocking and says it was tried twice when it was sent in two revisions', () => {
    const out = settleChapter({
      ...base,
      final: true,
      after: 'The accounts were empty. Nobody looked. A year passed.',
      findings: [{ ...grounding('Nobody looked.'), tried: 2 }],
      recheck: [{ ...grounding('Nobody looked.'), tried: 2 }],
    })
    expect(out.warnings).toHaveLength(1)
    expect(out.warnings[0]!.message).toContain('(tried twice)')
    expect(severityOf(out.warnings[0]!)).toBe('blocking')
  })

  it('counts the revisions each finding was sent in, finding by finding', () => {
    const out = settleChapter({
      ...base,
      final: true,
      after: null,
      findings: [
        { ...grounding('Nobody looked.'), tried: 1 },
        { ...grounding('The accounts were empty.'), tried: 3 },
      ],
      recheck: null,
    })
    expect(out.warnings.map((w) => w.message)).toEqual([
      'No claim says this. (tried once)',
      'No claim says this. (tried 3 times)',
    ])
  })

  it('says a fixable finding no revision was sent was found in the last check', () => {
    const out = settleChapter({
      ...base,
      final: true,
      after: null,
      findings: [grounding('Nobody looked.'), length('The year was 2019.')],
      recheck: null,
    })
    expect(out.warnings.map((w) => w.message)).toEqual([
      'No claim says this. (found in the last check)',
      expect.stringMatching(/\(length\)$/),
    ])
  })

  it('gives no suffix to a survivor between rounds', () => {
    const out = settleChapter({
      ...base,
      after: 'Nobody looked.',
      findings: [grounding('Nobody looked.')],
      recheck: [grounding('Nobody looked.')],
    })
    expect(out.warnings[0]!.message).toBe('No claim says this.')
  })

  it('on a refusal keeps the findings and says why', () => {
    const out = settleChapter({
      ...base,
      after: null,
      refused: 'the revision added a figure',
      final: true,
      findings: [grounding('Nobody looked.')],
      recheck: null,
    })
    expect(out.warnings).toHaveLength(1)
    expect(out.warnings[0]!.message).toContain(
      '(the automatic fix was refused: the revision added a figure)',
    )
    expect(out.notices).toHaveLength(1)
    expect(out.notices[0]!.kind).toBe('stopped')
  })

  it('says a fixable finding was left as the owner wrote it when the chapter changed under the recheck', () => {
    const out = settleChapter({
      ...base,
      after: null,
      final: true,
      ownerChanged: true,
      findings: [grounding('Nobody looked.'), length('Nobody looked.')],
      recheck: null,
    })
    expect(out.warnings.map((warning) => warning.message)).toEqual([
      expect.stringMatching(/\(the chapter changed while rechecking; left as you wrote it\)$/),
      expect.stringMatching(/\(length\)$/),
    ])
  })

  const length = (sentence: string): ReviewFinding => ({
    warning: { kind: 'off-target-length', sentence, message: '82 words.' },
    source: 'lint',
  })

  it('labels findings the loop could not touch, classifying them itself', () => {
    const out = settleChapter({
      ...base,
      after: null,
      final: true,
      protectedSentences: new Set(['Nobody looked.']),
      findings: [grounding('Nobody looked.'), length('The year was 2019.')],
      recheck: null,
    })
    expect(out.warnings[0]!.message).toContain('(your edit; not changed automatically)')
    expect(out.warnings[1]!.message).toContain('(length)')
    expect(out.notices).toEqual([])
  })

  it('keeps a length finding labelled in the recheck, not tried twice', () => {
    const out = settleChapter({
      ...base,
      final: true,
      after: 'The accounts were empty. Nobody looked. The year was 2019.',
      protectedSentences: new Set(['Nobody looked.']),
      findings: [length('The year was 2019.'), grounding('Nobody looked.')],
      recheck: [length('The year was 2019.'), grounding('Nobody looked.')],
    })
    expect(out.warnings[0]!.message).toContain('(length)')
    expect(out.warnings[0]!.message).not.toContain('tried twice')
    expect(out.warnings[1]!.message).toContain('(your edit; not changed automatically)')
  })

  it('never lists an unfixable finding as fixed when its sentence was rewritten', () => {
    const out = settleChapter({
      ...base,
      after: 'The accounts were empty. Nobody looked. The year was 2020.',
      findings: [length('The year was 2019.')],
      recheck: null,
    })
    expect(out.notices[0]!.message).toBe('Chapter 2 revised in review.')
  })

  it('does not count a quote-style or whitespace-only change as a fix', () => {
    const out = settleChapter({
      ...base,
      before: 'He said “stop” now.   Nobody looked.',
      after: 'He said "stop" now. Nobody looked.',
      findings: [grounding('He said “stop” now.')],
      recheck: null,
    })
    expect(out.notices[0]!.message).toBe('Chapter 2 revised in review.')
    expect(out.warnings).toHaveLength(1)
  })

  it('does not count a repeated sentence as fixed when one copy remains', () => {
    const out = settleChapter({
      ...base,
      before: 'Nobody looked. The books shut. Nobody looked.',
      after: 'Nobody looked. The books shut.',
      findings: [grounding('Nobody looked.')],
      recheck: null,
    })
    expect(out.notices[0]!.message).toBe('Chapter 2 revised in review.')
    expect(out.warnings).toHaveLength(1)
  })

  it('caps a long refusal so the message stays within the gutter limit', () => {
    const out = settleChapter({
      ...base,
      after: null,
      refused: 'r'.repeat(600),
      final: true,
      findings: [grounding('Nobody looked.')],
      recheck: null,
    })
    expect(out.warnings[0]!.message.length).toBeLessThanOrEqual(500)
    expect(out.warnings[0]!.message).toContain('the automatic fix was refused:')
    expect(out.warnings[0]!.message).not.toContain('r'.repeat(250))
  })

  it('keeps the message within the gutter limit', () => {
    const long: ReviewFinding = {
      warning: { kind: 'unsourced-claim', sentence: 'Nobody looked.', message: 'x'.repeat(500) },
      source: 'self-check',
      tried: 2,
    }
    const out = settleChapter({
      ...base,
      final: true,
      after: 'Nobody looked.',
      findings: [long],
      recheck: [long],
    })
    expect(out.warnings[0]!.message.length).toBeLessThanOrEqual(500)
    expect(out.warnings[0]!.message).toContain('(tried twice)')
  })

  it('without a recheck, keeps findings whose sentence is still in the revision', () => {
    const out = settleChapter({
      ...base,
      final: true,
      after: 'Nobody looked.',
      findings: [grounding('Nobody looked.'), grounding('The accounts were empty.')],
      recheck: null,
    })
    expect(out.warnings.map((w) => w.sentence)).toEqual(['Nobody looked.'])
  })
})

describe('seamWarning survives settling', () => {
  it('keeps its own severity', () => {
    const w = seamWarning({ ...seam(0, 'Money vanished.'), kind: 'leak' })
    const out = settleChapter({
      chapterNumber: 1,
      before: 'Money vanished.',
      after: 'Money vanished.',
      refused: null,
      findings: [{ warning: w, source: 'seam' }],
      recheck: [{ warning: w, source: 'seam' }],
      final: true,
      protectedSentences: new Set<string>(),
    })
    expect(out.warnings[0]!.severity).toBe('blocking')
  })
})
