import { FIRST_CHANNEL_IN_USE, OutlineSchema } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { buildChapterRequest } from './script'
import { HAND_OFF_RULE } from './script-craft'
import { buildReviewRevisionRequest } from './script-review-revision'

const outline = OutlineSchema.parse({
  centralQuestion: 'How did 1.9 billion euros never exist?',
  storylines: ['the money'],
  close: {
    answer: 'The money never existed; the signatures did.',
    echo: 'The auditors signed.',
    openThread: 'The trial has no date.',
  },
  chapters: [
    {
      title: 'The setup',
      beat: 'The auditors keep signing the accounts.',
      claims: [1],
      targetWords: 800,
    },
    {
      title: 'The turn',
      beat: 'The Manila accounts turn out empty.',
      claims: [2],
      targetWords: 900,
    },
  ],
})

const input = {
  bible: FIRST_CHANNEL_IN_USE,
  caseTitle: 'Wirecard',
  outline,
  chapterIndex: 1,
  previousChapters: [{ title: 'The setup', contentMd: 'Money vanished.' }],
  claims: [],
  draft: 'The accounts were empty.\n\nNobody looked.',
  findings: [
    { sentence: 'Nobody looked.', kind: 'grounding', message: 'No claim says this.' },
    { sentence: 'The accounts were empty.', kind: 'seam', message: 'It opens cold.' },
  ],
  protectedSentences: ['The accounts were empty.'],
}

describe('buildReviewRevisionRequest', () => {
  const request = buildReviewRevisionRequest(input)
  const last = request.messages.at(-1)!.content
  const all = `${request.system}\n${request.messages.map((m) => m.content).join('\n')}`

  it('carries the chapter contract', () => {
    const { draft: _d, findings: _f, protectedSentences: _p, ...chapterInput } = input
    const base = buildChapterRequest(chapterInput)
    expect(request.system).toBe(base.system)
    expect(request.messages.slice(0, -1)).toEqual(base.messages)
    expect(all).toContain('The Manila accounts turn out empty.')
    expect(all).toContain(HAND_OFF_RULE)
  })

  it('lists every finding with its sentence and kind', () => {
    expect(last).toContain('"Nobody looked." (grounding): No claim says this.')
    expect(last).toContain('"The accounts were empty." (seam): It opens cold.')
    expect(last).toContain('The draft:\n\nThe accounts were empty.\n\nNobody looked.')
  })

  it('lists the protected sentences', () => {
    expect(last).toContain('Keep these sentences exactly as they are:\n- The accounts were empty.')
  })

  it('states what a revision may and may not do', () => {
    expect(last).toContain("cut, move, reword, hedge or use the name the claim's quote prints")
    expect(last).toContain('Never add a figure, a date, a name, a quote or an event')
    expect(last).toContain('Keep the paragraph breaks')
  })

  it('says the chapter contract wins over a finding that forbids it', () => {
    expect(last).toContain(
      "Where a finding asks for something this chapter's contract forbids (revealing a withheld fact before its reveal chapter, moving the film's caveat, turning the opening's central question into a statement), the contract wins: leave that sentence as it is.",
    )
  })

  it('omits the protected list when there is none', () => {
    const bare = buildReviewRevisionRequest({ ...input, protectedSentences: undefined })
    expect(bare.messages.at(-1)!.content).not.toContain('Keep these sentences exactly')
  })

  it('has no em or en dash in its added text', () => {
    expect(last).not.toMatch(/[–—]/)
  })
})

describe('buildReviewRevisionRequest on a retry', () => {
  const lastOf = (previousRefusal?: string) =>
    String(
      buildReviewRevisionRequest({
        ...input,
        ...(previousRefusal ? { previousRefusal } : {}),
      }).messages.at(-1)!.content,
    )

  it('is unchanged without a refusal', () => {
    expect(lastOf()).not.toContain('previous revision')
  })

  it('names the added token and says to use only what the chapter, claims or scenes hold', () => {
    const text = lastOf('the revision added 1999')
    expect(text).toContain(
      'Your previous revision of this chapter was refused: the revision added 1999.',
    )
    expect(text).toContain('Do not add 1999')
    expect(text).toContain('claims, their quotes or the scenes')
    expect(text.indexOf('previous revision')).toBeLessThan(text.indexOf('The rules:'))
  })

  it('gives the length band for a length refusal', () => {
    expect(lastOf('the revision came back much shorter than the chapter')).toContain('70% to 130%')
    expect(lastOf('the revision came back much longer than the chapter')).toContain('70% to 130%')
  })

  it('asks for the protected sentences word for word', () => {
    expect(lastOf('the revision changed a sentence you edited')).toContain('word for word')
  })

  it('asks for plain text when no usable answer came back', () => {
    expect(lastOf('no usable revision came back (cut off)')).toContain('plain text')
  })
})

/**
 * Decision 555: "A sentence you cannot fix without adding something is cut"
 * would cut a return to the viewer that named no verdict, the fault the whole
 * decision exists to fix. In a film that explains, such a return is finished.
 */
describe('buildReviewRevisionRequest in a film that explains', () => {
  const science = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' as const },
  }
  const EXCEPTION =
    "The one exception is the viewer's own everyday scene, which is invented. A return to it that a finding calls unfinished is finished, not cut:"
  const rules = (over: Partial<Parameters<typeof buildReviewRevisionRequest>[0]>) =>
    buildReviewRevisionRequest({ ...input, ...over }).messages.at(-1)!.content

  it("lets a revision finish a return to the viewer's scene, adding no fact", () => {
    const last = rules({ bible: science })
    expect(last).toContain(EXCEPTION)
    expect(last).toContain('with no figure, date, name or quote added.')
    expect(last.indexOf(EXCEPTION)).toBeGreaterThan(
      last.indexOf('A sentence you cannot fix without adding something is cut.'),
    )
  })

  it('keeps the bare rule for every other film', () => {
    expect(rules({})).not.toContain('The one exception is')
    expect(rules({ bible: science, intent: 'calm' })).not.toContain('The one exception is')
  })
})
