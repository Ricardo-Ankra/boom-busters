import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SEAM_ANNOUNCE_PHRASES, seamLint } from './seam-lint'
import { severityOf } from './script'

const fixture = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'embarrassing-v11.json'), 'utf8'),
) as { chapters: { index: number; title: string; contentMd: string }[] }
const chapter3 = fixture.chapters.find((c) => c.index === 3)!
const chapter4 = fixture.chapters.find((c) => c.index === 4)!

const OPTS = (openingAsksQuestion: boolean, finalIndex = 1) => ({
  openingAsksQuestion,
  openingIndex: 0,
  finalIndex,
})

const plain = (index: number, contentMd: string) => ({ index, contentMd })

describe('seamLint', () => {
  it('flags a chapter stored starting mid-sentence, on its first sentence', () => {
    const found = seamLint([chapter3, chapter4], OPTS(false, 4))
    const hit = found.find((f) => f.chapterIndex === 4 && /mid-sentence/.test(f.warning.message))
    expect(hit).toBeDefined()
    expect(hit!.warning.kind).toBe('seam')
    expect(hit!.warning.sentence).toBe('the first part.')
    expect(hit!.warning.message).toContain('starts mid-sentence')
  })

  it('passes a chapter that starts with a tag and then a capital', () => {
    const found = seamLint(
      [plain(0, 'Hello there.'), plain(1, '[pause] The loop begins. It runs.')],
      OPTS(false),
    )
    expect(found).toEqual([])
  })

  it('flags a non-final chapter ending in a question', () => {
    const found = seamLint(
      [plain(0, 'It starts.'), plain(1, 'Next up. What now?'), plain(2, 'Done.')],
      OPTS(true, 2),
    )
    expect(found).toHaveLength(1)
    expect(found[0]!.chapterIndex).toBe(1)
    expect(found[0]!.warning.sentence).toBe('What now?')
  })

  it('lets the opening chapter end in a question only when the opening asks one', () => {
    const chapters = [plain(0, 'A hook. Why?'), plain(1, 'Answer.')]
    expect(seamLint(chapters, OPTS(true))).toEqual([])
    expect(seamLint(chapters, OPTS(false))).toHaveLength(1)
  })

  it('flags an announcement of what comes later in a non-final chapter', () => {
    const found = seamLint([chapter3, chapter4], OPTS(false, 4))
    const hit = found.find(
      (f) => f.chapterIndex === 3 && f.warning.sentence.includes('comes later'),
    )
    expect(hit).toBeDefined()
    expect(hit!.warning.sentence).toContain('That part comes later.')
  })

  it('does not flag the same phrase in the final chapter', () => {
    const found = seamLint(
      [plain(0, 'Start here.'), plain(1, 'That part comes later.')],
      OPTS(false),
    )
    expect(found).toEqual([])
  })

  it('matches every announce phrase, case-insensitively, with either apostrophe', () => {
    expect(SEAM_ANNOUNCE_PHRASES).toEqual([
      'comes later',
      'more on that',
      "we'll get to",
      'we will get to',
      'more on this soon',
    ])
    for (const phrase of [
      'More on that in a moment.',
      'We’ll get to it.',
      "We'll get to it.",
      'We will get to it.',
      'More on this soon.',
    ]) {
      const found = seamLint([plain(0, `Opening. ${phrase}`), plain(1, 'End.')], OPTS(false))
      expect(found).toHaveLength(1)
    }
  })

  it('exempts and checks chapters by the options, not by the chapters passed', () => {
    const middle = plain(2, 'Some middle. What next? That part comes later.')
    const alone = seamLint([plain(2, 'Some middle. That part comes later. What next?')], {
      openingAsksQuestion: true,
      openingIndex: 0,
      finalIndex: 5,
    })
    expect(alone).toHaveLength(2)
    expect(
      seamLint([middle], { openingAsksQuestion: true, openingIndex: 0, finalIndex: 2 }),
    ).toEqual([])
    const opening = plain(0, 'A hook. Why?')
    expect(
      seamLint([opening], { openingAsksQuestion: true, openingIndex: 0, finalIndex: 3 }),
    ).toEqual([])
    expect(
      seamLint([opening], { openingAsksQuestion: false, openingIndex: 0, finalIndex: 3 }),
    ).toHaveLength(1)
    expect(
      seamLint([plain(1, 'A hook. Why?')], {
        openingAsksQuestion: true,
        openingIndex: 0,
        finalIndex: 3,
      }),
    ).toHaveLength(1)
  })

  it('flags a chapter that starts on mid-sentence punctuation', () => {
    for (const text of [
      ', And then it went on.',
      '; Next came it.',
      '... and so on.',
      '… and so on.',
      '— and so on.',
      ') Then it ended.',
    ]) {
      const found = seamLint([plain(0, text), plain(1, 'End.')], OPTS(false))
      expect(found.map((f) => f.warning.message)).toEqual([expect.stringContaining('mid-sentence')])
    }
  })

  it('passes an opening bracket or quote before a capital', () => {
    for (const text of [
      '(Later that year it ended.)',
      '"Why me?" she asked.',
      '“Why me?” she asked.',
    ]) {
      expect(seamLint([plain(0, text), plain(1, 'End.')], OPTS(true))).toEqual([])
    }
  })

  it('matches announce phrases on word boundaries', () => {
    for (const text of ['It becomes later than you think.', 'Nobody welcomes later arrivals.']) {
      expect(seamLint([plain(0, text), plain(1, 'End.')], OPTS(false))).toEqual([])
    }
    expect(seamLint([plain(0, 'That comes later.'), plain(1, 'End.')], OPTS(false))).toHaveLength(1)
  })

  it('does not treat a brand-style lower-case first word as mid-sentence', () => {
    for (const text of ['eBay changed that. It grew.', 'iPhone sales rose.']) {
      expect(seamLint([plain(0, text), plain(1, 'End.')], OPTS(false))).toEqual([])
    }
    expect(seamLint([plain(0, 'ueno bank grew.'), plain(1, 'End.')], OPTS(false))).toHaveLength(1)
  })

  it('gives a seam warning advisory severity when none is stored', () => {
    expect(severityOf({ kind: 'seam' })).toBe('advisory')
  })
})
