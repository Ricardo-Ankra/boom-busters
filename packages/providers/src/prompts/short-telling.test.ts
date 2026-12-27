import { FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { PSYCHOLOGY_TEST_BIBLE } from './bible-mocks'
import { SCRIPT_CRAFT_SCIENCE } from './script-craft'
import { craftSection, shortTellingRules } from './short-telling'

const psychology = {
  ...FIRST_CHANNEL_IN_USE,
  bible: {
    ...PSYCHOLOGY_TEST_BIBLE,
    passages: [{ text: 'A PASSAGE ABOUT A T-SHIRT.', note: '', drawnFrom: [] }],
    scriptRulesMd: 'A CHANNEL RULE ABOUT CHAPTERS.',
  },
}

describe('craftSection', () => {
  it('takes one section, heading included, and stops at the next', () => {
    const section = craftSection(SCRIPT_CRAFT_SCIENCE, "In the viewer's words")
    expect(section.startsWith("## In the viewer's words\n")).toBe(true)
    expect(section).toContain('The viewer has never seen the claim list.')
    expect(section).not.toContain('## Bringing it home')
  })

  it('takes the last section, and throws for one that is not there', () => {
    expect(craftSection('## One\na\n\n## Two\nb\n', 'Two')).toBe('## Two\nb')
    expect(() => craftSection(SCRIPT_CRAFT_SCIENCE, 'No such part')).toThrow(/No such part/)
  })
})

describe('shortTellingRules', () => {
  for (const format of ['study', 'story'] as const) {
    it(`gives a ${format} Short the film's telling rules`, () => {
      const rules = shortTellingRules({ bible: psychology, format, readingLevel: 'grade-8-9' })
      expect(rules).toContain('Spell it out for the listener')
      expect(rules).toContain('## Reading level')
      expect(rules).toContain('A PASSAGE ABOUT A T-SHIRT.')
      expect(rules.split('When a source is named aloud')).toHaveLength(2)
      expect(rules).not.toContain('## Withholding')
    })
  }

  it("adds the viewer's words section to a study only", () => {
    const study = shortTellingRules({ bible: psychology, format: 'study' })
    const story = shortTellingRules({ bible: psychology, format: 'story' })
    expect(study).toContain("## In the viewer's words")
    expect(story).not.toContain("## In the viewer's words")
    expect(study).not.toContain('## Reading level')
  })
})
