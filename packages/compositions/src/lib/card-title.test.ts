import { describe, expect, it } from 'vitest'
import { cardTitleLayout, highlightedWords } from './card-title'

const BOX = { width: 880, height: 470, maxPx: 128, glyphEm: 0.55, lineHeight: 1.1 }
const drawn = (title: string) => {
  const words = title.split(' ')
  const layout = cardTitleLayout(words, BOX)
  return { ...layout, text: layout.lines.map((line) => line.map((i) => words[i]).join(' ')) }
}

describe('cardTitleLayout', () => {
  it('keeps a short title on one line at full size', () => {
    expect(drawn('The trial')).toMatchObject({ text: ['The trial'], px: 128 })
  })

  it('breaks a longer title into even lines, so the type can run bigger', () => {
    const { text, px } = drawn('What the body gives away')
    expect(text.length).toBeGreaterThan(1)
    expect(px).toBeGreaterThan(880 / ('What the body gives away'.length * 0.55))
    const lengths = text.map((line) => line.length)
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(8)
  })

  it('takes a further line only while the type is still small', () => {
    expect(drawn("The Money That Wasn't There").text).toEqual(['The Money That', "Wasn't There"])
    expect(drawn('Agreeing is not the same as being right').text).toHaveLength(3)
    for (const title of ['Why it arrives before the thought', 'What the body gives away']) {
      expect(drawn(title).px).toBeGreaterThanOrEqual(96)
    }
  })

  it('never overruns the box, however long the title', () => {
    for (const title of [
      'Agreeing is not the same as being right',
      'Twenty Colours, One Photograph and Everything That a Stranger Reads Into It',
      'Counterintuitiveness',
    ]) {
      const { text, px } = drawn(title)
      expect(Math.max(...text.map((line) => line.length)) * px * 0.55).toBeLessThan(880.01)
      expect(text.length * px * 1.1).toBeLessThan(470.01)
      expect(text.join(' ')).toBe(title)
    }
  })

  it('answers an empty title without throwing', () => {
    expect(cardTitleLayout([], BOX).lines).toEqual([])
  })
})

describe('highlightedWords', () => {
  it('marks the last two words, on the last line only', () => {
    expect(
      highlightedWords([
        [0, 1, 2],
        [3, 4],
      ]),
    ).toEqual([3, 4])
    expect(highlightedWords([[0, 1, 2], [3]])).toEqual([3])
  })

  it('marks one word of a two-word title', () => {
    expect(highlightedWords([[0, 1]])).toEqual([1])
    expect(highlightedWords([])).toEqual([])
  })
})
