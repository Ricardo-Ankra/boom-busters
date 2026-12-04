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

const plain = (index: number, contentMd: string) => ({ index, contentMd })

describe('seamLint', () => {
  it('flags a chapter stored starting mid-sentence, on its first sentence', () => {
    const found = seamLint([chapter3, chapter4], { openingAsksQuestion: false })
    const hit = found.find((f) => f.chapterIndex === 4 && /mid-sentence/.test(f.warning.message))
    expect(hit).toBeDefined()
    expect(hit!.warning.kind).toBe('seam')
    expect(hit!.warning.sentence).toBe('the first part.')
    expect(hit!.warning.message).toContain('starts mid-sentence')
  })

  it('passes a chapter that starts with a tag and then a capital', () => {
    const found = seamLint(
      [plain(0, 'Hello there.'), plain(1, '[pause] The loop begins. It runs.')],
      { openingAsksQuestion: false },
    )
    expect(found).toEqual([])
  })

  it('flags a non-final chapter ending in a question', () => {
    const found = seamLint(
      [plain(0, 'It starts.'), plain(1, 'Next up. What now?'), plain(2, 'Done.')],
      { openingAsksQuestion: true },
    )
    expect(found).toHaveLength(1)
    expect(found[0]!.chapterIndex).toBe(1)
    expect(found[0]!.warning.sentence).toBe('What now?')
  })

  it('lets the opening chapter end in a question only when the opening asks one', () => {
    const chapters = [plain(0, 'A hook. Why?'), plain(1, 'Answer.')]
    expect(seamLint(chapters, { openingAsksQuestion: true })).toEqual([])
    expect(seamLint(chapters, { openingAsksQuestion: false })).toHaveLength(1)
  })

  it('flags an announcement of what comes later in a non-final chapter', () => {
    const found = seamLint([chapter3, chapter4], { openingAsksQuestion: false })
    const hit = found.find(
      (f) => f.chapterIndex === 3 && f.warning.sentence.includes('comes later'),
    )
    expect(hit).toBeDefined()
    expect(hit!.warning.sentence).toContain('That part comes later.')
  })

  it('does not flag the same phrase in the final chapter', () => {
    const found = seamLint([plain(0, 'Start here.'), plain(1, 'That part comes later.')], {
      openingAsksQuestion: false,
    })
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
      const found = seamLint([plain(0, `Opening. ${phrase}`), plain(1, 'End.')], {
        openingAsksQuestion: false,
      })
      expect(found).toHaveLength(1)
    }
  })

  it('gives a seam warning advisory severity when none is stored', () => {
    expect(severityOf({ kind: 'seam' })).toBe('advisory')
  })
})
