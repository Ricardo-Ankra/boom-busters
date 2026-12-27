import { FIRST_CHANNEL_IN_USE, SHORT_PHASES, ValidationError } from '@boom-busters/schemas'
import type { PointScript, TalkingPoint, TeaserScript } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { buildPointScriptRequest } from './point-script'
import {
  REWRITE_NOTE_MAX,
  buildShortRewriteRequest,
  mockShortRewrite,
  parsePointRewrite,
  parseTeaserRewrite,
  rewriteShapeIssue,
  tightenNote,
} from './short-rewrite'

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

const pointParagraphs = (word: string): PointScript['paragraphs'] =>
  SHORT_PHASES.map((phase, i) => ({
    phase,
    text:
      phase === 'hook'
        ? `A ${word} billion vanished. Nobody could say where.`
        : `This is the ${word} ${phase} paragraph of the Short, said plainly.`,
    chapterIndex: phase === 'bridge' ? 2 : i % 2,
  }))

const teaserBeats = (word: string): TeaserScript['paragraphs'] => [
  { text: `The ${word} cold open, mid-action and plain.`, chapterIndex: 0 },
  { text: `The ${word} escalation raises the stakes.`, chapterIndex: 1 },
  { text: `The ${word} cliffhanger leaves the question open?`, chapterIndex: 2 },
]

const answer = (paragraphs: readonly unknown[]) =>
  JSON.stringify({ title: 'The missing billion', paragraphs })

const base = buildPointScriptRequest({
  bible: FIRST_CHANNEL_IN_USE,
  caseTitle: 'The case',
  point,
  chapters,
})

describe('buildShortRewriteRequest', () => {
  it("keeps the writer's system prompt and adds the script, the note and the scope last", () => {
    const request = buildShortRewriteRequest({
      base,
      current: { title: 'Old title', paragraphs: pointParagraphs('old') },
      note: 'open on the billion',
      target: 1,
      keepShape: false,
    })
    expect(request.system).toBe(base.system)
    expect(request.maxTokens).toBe(base.maxTokens)
    expect(request.messages).toHaveLength(base.messages.length + 1)
    const last = request.messages.at(-1)!.content as string
    expect(last).toContain('A old billion vanished.')
    expect(last).toContain("The owner's note: open on the billion")
    expect(last).toContain('Rewrite only paragraph 2 (the stakes paragraph)')
    expect(last).toContain('every other paragraph exactly as it is')
  })

  it('asks for a fresh take when the note is empty', () => {
    const request = buildShortRewriteRequest({
      base,
      current: { title: 'Old', paragraphs: teaserBeats('old') },
      note: '   ',
      target: null,
      keepShape: true,
    })
    const last = request.messages.at(-1)!.content as string
    expect(last).toContain("The owner's note: none.")
    expect(last).toContain('Keep exactly 3 paragraphs')
  })

  it('lets a whole point rewrite restructure', () => {
    const request = buildShortRewriteRequest({
      base,
      current: { title: 'Old', paragraphs: pointParagraphs('old') },
      note: 'tighter',
      target: null,
      keepShape: false,
    })
    expect(request.messages.at(-1)!.content).toContain(
      'You may change how the paragraphs are divided',
    )
  })
})

describe('parsePointRewrite', () => {
  const current = pointParagraphs('old')

  it('takes only the target paragraph and keeps the rest word for word', () => {
    const given = pointParagraphs('new')
    const result = parsePointRewrite(answer(given), { current, target: 2, chapterCount: 3 })
    expect(result[2]!.text).toBe(given[2]!.text)
    expect(result.filter((_, index) => index !== 2)).toEqual(
      current.filter((_, index) => index !== 2),
    )
  })

  it('refuses a one-paragraph answer that changed the paragraph count', () => {
    const given = [...pointParagraphs('new'), { ...pointParagraphs('new')[2]! }]
    // Six paragraphs is a valid script, but not this rewrite.
    const reordered = [given[0], given[1], given[2], given[5], given[3], given[4]]
    expect(() =>
      parsePointRewrite(answer(reordered), { current, target: 0, chapterCount: 3 }),
    ).toThrow(/must keep the 5 paragraphs/)
  })

  it('accepts a whole rewrite that divides the paragraphs differently', () => {
    const given = pointParagraphs('new')
    const split = [
      given[0],
      given[1],
      given[2],
      { ...given[2]!, text: 'A second delivery paragraph, short.' },
      given[3],
      given[4],
    ]
    const result = parsePointRewrite(answer(split), { current, target: null, chapterCount: 3 })
    expect(result).toHaveLength(6)
  })

  it('refuses a target that is not in the script', () => {
    expect(() =>
      parsePointRewrite(answer(pointParagraphs('new')), { current, target: 9, chapterCount: 3 }),
    ).toThrow(ValidationError)
  })

  describe('the hook and the loop rules (decision 537)', () => {
    const withText = (phase: string, text: string) =>
      pointParagraphs('new').map((p) => (p.phase === phase ? { ...p, text } : p))

    it('checks the hook when the hook paragraph is the target', () => {
      expect(() =>
        parsePointRewrite(answer(withText('hook', 'Where did the billion go? Nobody knew.')), {
          current,
          target: 0,
          chapterCount: 3,
        }),
      ).toThrow(/is a question/)
    })

    it('does not check the hook when another paragraph is the target', () => {
      const given = withText(
        'hook',
        'In June 2023 the auditors found no money at all in the accounts.',
      )
      const result = parsePointRewrite(answer(given), { current, target: 2, chapterCount: 3 })
      expect(result[0]).toEqual(current[0])
    })

    it('checks the loop when the bridge paragraph is the target, and not otherwise', () => {
      const given = withText('bridge', 'The full story is on the channel, so tap the linked video.')
      expect(() =>
        parsePointRewrite(answer(given), { current, target: 4, chapterCount: 3 }),
      ).toThrow(/the loop points away from the Short/)
      expect(parsePointRewrite(answer(given), { current, target: 2, chapterCount: 3 })[4]).toEqual(
        current[4],
      )
    })

    describe('a whole rewrite keeps what the owner wrote', () => {
      const badHook = 'In 2023 the auditors found no money at all in the accounts.'
      const badLoop = 'The full story is on the channel, so tap the linked video.'
      const owned = pointParagraphs('old').map((p) =>
        p.phase === 'hook'
          ? { ...p, text: badHook }
          : p.phase === 'bridge'
            ? { ...p, text: badLoop }
            : p,
      )

      it('does not refuse a hook or loop it left word for word', () => {
        const given = pointParagraphs('new').map((p) =>
          p.phase === 'hook'
            ? { ...p, text: ` ${badHook} ` }
            : p.phase === 'bridge'
              ? { ...p, text: badLoop }
              : p,
        )
        const result = parsePointRewrite(answer(given), {
          current: owned,
          target: null,
          chapterCount: 3,
        })
        expect(result[0]!.text.trim()).toBe(badHook)
        expect(result[4]!.text).toBe(badLoop)
      })

      it('still refuses a hook or loop it changed into a bad one', () => {
        const changedHook = pointParagraphs('new').map((p) =>
          p.phase === 'hook' ? { ...p, text: 'In 2024 the auditors found nothing at all.' } : p,
        )
        expect(() =>
          parsePointRewrite(answer(changedHook), { current: owned, target: null, chapterCount: 3 }),
        ).toThrow(/the hook opens on a date/)
        const changedLoop = pointParagraphs('new').map((p) =>
          p.phase === 'bridge' ? { ...p, text: 'Watch the full video on the channel.' } : p,
        )
        expect(() =>
          parsePointRewrite(answer(changedLoop), { current: owned, target: null, chapterCount: 3 }),
        ).toThrow(/the loop points away from the Short/)
      })

      it('still checks a one-paragraph rewrite of that paragraph', () => {
        const same = pointParagraphs('new').map((p) =>
          p.phase === 'hook' ? { ...p, text: badHook } : p,
        )
        expect(() =>
          parsePointRewrite(answer(same), { current: owned, target: 0, chapterCount: 3 }),
        ).toThrow(/the hook opens on a date/)
      })
    })

    it('carries the hook rules into a hook rewrite and the loop rule into a bridge rewrite', () => {
      const ask = (target: number) =>
        buildShortRewriteRequest({
          base,
          current: { title: 'Old title', paragraphs: current },
          note: '',
          target,
          keepShape: false,
        }).messages.at(-1)!.content as string
      expect(ask(0)).toContain('The first sentence is 4 to 9 words')
      expect(ask(4)).toContain('its last words lead straight into the hook')
      expect(ask(2)).not.toContain('The first sentence is 4 to 9 words')
    })
  })

  describe('length (decision 500)', () => {
    /** Every paragraph `n` words long: 5n words in all. */
    const sized = (n: number): PointScript['paragraphs'] =>
      pointParagraphs('x').map((p) => ({
        ...p,
        text:
          p.phase === 'hook'
            ? `Words came first. ${Array(n - 3)
                .fill('word')
                .join(' ')}`
            : Array(n).fill('word').join(' '),
      }))

    it('refuses a whole rewrite over the ceiling', () => {
      expect(() =>
        parsePointRewrite(answer(sized(30)), { current, target: null, chapterCount: 3 }),
      ).toThrow(/the script is 150 words, too long for a Short of about 45 s/)
    })

    it('rewords one paragraph of an old long Short when it does not grow', () => {
      const long = sized(30)
      const given = sized(30).map((p, index) =>
        index === 2 ? { ...p, text: Array(25).fill('shorter').join(' ') } : p,
      )
      const result = parsePointRewrite(answer(given), {
        current: long,
        target: 2,
        chapterCount: 3,
      })
      expect(result[2]!.text).toContain('shorter')
    })

    it('refuses a one-paragraph rewrite that makes a long script longer', () => {
      const given = sized(30).map((p, index) =>
        index === 2 ? { ...p, text: Array(35).fill('longer').join(' ') } : p,
      )
      expect(() =>
        parsePointRewrite(answer(given), { current: sized(30), target: 2, chapterCount: 3 }),
      ).toThrow(/155 words/)
    })

    it('does not measure the paragraphs a one-paragraph rewrite keeps from the model', () => {
      // The model padded the paragraphs it was told to keep; only its target is used.
      const given = sized(40).map((p, index) =>
        index === 1 ? { ...p, text: 'The stakes, said short.' } : p,
      )
      const result = parsePointRewrite(answer(given), { current, target: 1, chapterCount: 3 })
      expect(result[1]!.text).toBe('The stakes, said short.')
    })
  })
})

describe('tightenNote (decision 500)', () => {
  it('asks for the rule book length and says the count now', () => {
    const note = tightenNote([{ text: 'one two three' }, { text: 'four' }])
    expect(note).toBe(
      'Tighten this script to 95 to 125 words, so it runs about 45 seconds; it is 4 words now. ' +
        'Cut a whole beat from the delivery rather than trimming every sentence. Keep the hook, ' +
        'the payoff and the loop line, and keep every fact as the chapters give it.',
    )
    expect(note.length).toBeLessThanOrEqual(REWRITE_NOTE_MAX)
  })
})

describe('parseTeaserRewrite', () => {
  const current = teaserBeats('old')

  it('keeps the beats on their chapters with new words', () => {
    const result = parseTeaserRewrite(answer(teaserBeats('new')), {
      current,
      target: null,
      chapterCount: 3,
    })
    expect(result.map((beat) => beat.text)).toEqual(teaserBeats('new').map((beat) => beat.text))
    expect(result.map((beat) => beat.chapterIndex)).toEqual([0, 1, 2])
  })

  it('refuses a beat moved to another chapter', () => {
    const moved = teaserBeats('new').map((beat, index) =>
      index === 1 ? { ...beat, chapterIndex: 0 } : beat,
    )
    expect(() =>
      parseTeaserRewrite(answer(moved), { current, target: null, chapterCount: 3 }),
    ).toThrow(/must stay on chapter 1/)
  })
})

describe('rewriteShapeIssue', () => {
  it('checks only the target paragraph for a one-paragraph rewrite', () => {
    const current = pointParagraphs('old')
    const given = current.map((paragraph, index) =>
      index === 4 ? { ...paragraph, phase: 'hook' } : paragraph,
    )
    expect(rewriteShapeIssue(current, given, 0, false)).toBeNull()
    expect(rewriteShapeIssue(current, given, 4, false)).toMatch(/must stay the bridge paragraph/)
  })
})

describe('mockShortRewrite', () => {
  it('marks only the target, or every paragraph for a whole rewrite', () => {
    const current = teaserBeats('old')
    expect(mockShortRewrite(current, 1).map((beat) => beat.text.startsWith('MOCK'))).toEqual([
      false,
      true,
      false,
    ])
    expect(mockShortRewrite(current, null).every((beat) => beat.text.startsWith('MOCK'))).toBe(true)
  })
})

// Taken before the formats: a Short with none is rewritten and tightened as it was.
describe('the prompts of a Short with no format', () => {
  const ask = (target: number | null) =>
    buildShortRewriteRequest({
      base,
      current: { title: 'Old title', paragraphs: pointParagraphs('old') },
      note: 'sharper',
      target,
      keepShape: false,
    }).messages.at(-1)!.content

  it('keeps the rewrite of the hook, of the bridge and of the whole script', () => {
    expect(ask(0)).toMatchSnapshot('hook')
    expect(ask(4)).toMatchSnapshot('bridge')
    expect(ask(null)).toMatchSnapshot('whole')
  })

  it('keeps the Tighten note', () => {
    expect(tightenNote(pointParagraphs('old'))).toMatchSnapshot()
  })
})

describe('a rewrite with a format', () => {
  const current = pointParagraphs('old')
  const ask = (format: 'study' | 'story', target: number) =>
    buildShortRewriteRequest({
      base,
      current: { title: 'Old title', paragraphs: current },
      note: '',
      target,
      keepShape: false,
      format,
    }).messages.at(-1)!.content as string

  it("carries the format's opening rules and last-part rules", () => {
    expect(ask('study', 0)).toContain('It says what was judged')
    expect(ask('study', 0)).toContain('It makes a stranger want to hear the rest.')
    expect(ask('story', 0)).toContain('The first sentence is 4 to 9 words')
    expect(ask('story', 0)).toContain('may take a second sentence')
    expect(ask('study', 4)).toContain('What it means')
    expect(ask('story', 4)).toContain('last line')
    for (const format of ['study', 'story'] as const) {
      expect(ask(format, 4)).not.toContain('lead straight into the hook')
      expect(ask(format, 2)).toContain('from the chapters and the claims')
    }
  })

  it("tightens to the format's length", () => {
    const long = [{ text: Array(200).fill('word').join(' ') }]
    expect(tightenNote(long, 'study')).toContain('135 to 160 words')
    expect(tightenNote(long, 'study')).toContain('about 55 seconds')
    expect(tightenNote(long, 'study')).not.toContain('loop line')
    expect(tightenNote(long, 'story')).toContain('110 to 140 words')
    expect(tightenNote(long, 'study').length).toBeLessThanOrEqual(REWRITE_NOTE_MAX)
  })

  const owned = current.map((p) =>
    p.phase === 'hook'
      ? { ...p, text: 'Their scores matched.' }
      : p.phase === 'bridge'
        ? { ...p, text: 'so the next time you' }
        : p,
  )

  it('does not refuse an opening or a last line the owner wrote and it left alone', () => {
    const result = parsePointRewrite(answer(owned), {
      current: owned,
      target: null,
      chapterCount: 3,
      format: 'study',
    })
    expect(result).toEqual(owned)
  })

  it('refuses a bad opening or last line the model wrote', () => {
    const parse = () =>
      parsePointRewrite(answer(owned), { current, target: null, chapterCount: 3, format: 'study' })
    expect(parse).toThrow(/what was judged/)
    expect(parse).toThrow(/complete sentence/)
  })
})

describe('a rewrite of an earlier bridge paragraph, with a format', () => {
  // Two bridge paragraphs; the owner's last one stops part-way.
  const owned: PointScript['paragraphs'] = [
    ...pointParagraphs('old').slice(0, 4),
    { phase: 'bridge', text: 'This is the earlier bridge paragraph.', chapterIndex: 2 },
    { phase: 'bridge', text: 'so the next time you', chapterIndex: 2 },
  ]
  const reworded = (text: string) => owned.map((p, at) => (at === 4 ? { ...p, text } : p))
  const rewrite = (text: string) =>
    parsePointRewrite(answer(reworded(text)), {
      current: owned,
      target: 4,
      chapterCount: 3,
      format: 'study',
    })
  const ask = (target: number) =>
    buildShortRewriteRequest({
      base,
      current: { title: 'Old title', paragraphs: owned },
      note: '',
      target,
      keepShape: false,
      format: 'study',
    }).messages.at(-1)!.content as string

  it("is not refused for the owner's unfinished last line", () => {
    expect(rewrite('A sharper earlier paragraph.')[4]!.text).toBe('A sharper earlier paragraph.')
  })

  it('is still refused for pointing away from the Short', () => {
    for (const text of [
      'The full story is on the channel.',
      'The details are in the description.',
      'See the link in the comments.',
    ]) {
      expect(() => rewrite(text)).toThrow(/points away from the Short/)
    }
  })

  it('is not called the last line', () => {
    expect(ask(4)).not.toContain('The rewritten paragraph is "What it means"')
    expect(ask(5)).toContain('The rewritten paragraph is "What it means"')
  })
})
