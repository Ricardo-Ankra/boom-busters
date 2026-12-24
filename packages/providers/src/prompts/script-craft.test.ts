import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { buildChapterRequest, craftFor } from './script'
import {
  HAND_OFF_RULE,
  SCRIPT_CRAFT,
  SCRIPT_CRAFT_CALM,
  SCRIPT_CRAFT_SCIENCE,
} from './script-craft'

describe('HAND_OFF_RULE', () => {
  it('is the one definition of how a chapter ends, in the tension and science craft only', () => {
    expect(HAND_OFF_RULE).toBe(
      'A chapter ends on its hand-off: a statement, the fact or contrast that makes the next chapter\'s question feel inevitable. Never a question to the audience, never an announcement that more is coming ("that part comes later", "more on that soon").',
    )
    expect(HAND_OFF_RULE).not.toContain('\n')
    for (const craft of [SCRIPT_CRAFT, SCRIPT_CRAFT_SCIENCE]) {
      expect(craft).toContain(HAND_OFF_RULE)
      expect(craft).not.toContain('plant one open question of its own, early')
    }
    expect(SCRIPT_CRAFT_CALM).not.toContain(HAND_OFF_RULE)
  })

  it('is on one line of each markdown source', () => {
    for (const file of ['script-craft.md', 'script-craft-science.md']) {
      const markdown = readFileSync(
        join(dirname(fileURLToPath(import.meta.url)), file),
        'utf8',
      ).replace(/\r\n/g, '\n')
      expect(markdown.split('\n')).toContain(HAND_OFF_RULE)
    }
  })
})

/** The "## The first thirty seconds" section: from its heading to the next "## ". */
function openingSection(craft: string): string {
  const start = craft.indexOf('## The first thirty seconds')
  const end = craft.indexOf('\n## ', start + 1)
  return craft.slice(start, end)
}

describe('SCRIPT_CRAFT', () => {
  it('is byte-identical to script-craft.md, the human-editable source', () => {
    const markdown = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'script-craft.md'),
      'utf8',
    )
    // Editing the markdown without re-embedding it here must fail CI —
    // otherwise the prompt that ships is silently the stale one. Line
    // endings are normalised so a CRLF checkout cannot fake a drift.
    expect(SCRIPT_CRAFT.replace(/\r\n/g, '\n')).toBe(markdown.replace(/\r\n/g, '\n'))
  })

  it('never overrides the hard rules, in its own words', () => {
    expect(SCRIPT_CRAFT).toContain('claim list does not')
    // The hedge kind is a slot now: the first channel's text lands in what is sent.
    const { system } = buildChapterRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Case',
      outline: { chapters: [{ title: 'One', beat: 'x'.repeat(30), targetWords: 300 }] },
      chapterIndex: 0,
      previousChapters: [],
      claims: [],
    })
    expect(system).toContain('legal hedges are never sacrificed')
    expect(SCRIPT_CRAFT).toContain('[[example:script-hedge-kind]] are never sacrificed')
  })

  /**
   * Decision 296: the Stability script told its cold open twice, re-explained
   * the paper in three chapters and opened chapter four on chapter three's
   * ending. The craft file now says, in so many words, what a callback is and
   * that a recap is never written, where a fact lives, and what the return to
   * the opening may say.
   */
  it('teaches callbacks, one home per fact, and the return to the cold open', () => {
    expect(SCRIPT_CRAFT).toContain('## One home per fact')
    expect(SCRIPT_CRAFT).toContain('## Callbacks, not recaps')
    expect(SCRIPT_CRAFT).toContain('The opening is never told twice.')
    expect(SCRIPT_CRAFT).toContain('Never open a chapter by restating the previous chapter')
    expect(SCRIPT_CRAFT).toContain('revealed in exactly one chapter')
    expect(SCRIPT_CRAFT).toContain('40 to 60 per cent of the runtime')
  })

  /**
   * Decision 299: the recap ban left the film with no ending (the Stability
   * script stopped on "has reached judgment"). The final chapter ends on the
   * close: the answer, an echo of the opening, the open thread. Never a recap.
   */
  it('gives the film a close, and keeps it apart from a recap', () => {
    expect(SCRIPT_CRAFT).toContain('## The close')
    expect(SCRIPT_CRAFT).toContain('The final chapter ends on the close')
    expect(SCRIPT_CRAFT).toContain('an echo of the opening')
    expect(SCRIPT_CRAFT).toContain('the open thread')
    expect(SCRIPT_CRAFT).toContain('except the final chapter')
  })

  /** The first thirty seconds: four beats, the same for every documentary channel. */
  it('teaches the four beats of the first thirty seconds', () => {
    for (const phrase of [
      '## The first thirty seconds',
      'The first sentence confirms the click.',
      'The tension.',
      'The question.',
      'The handover.',
      "Let's go back to the start",
      'the app places it here',
      "the story starts with the next chapter's first sentence.",
      'where an intro rule and the beats disagree on order or timing, the beats win',
      'except the question that ends the opening',
    ]) {
      expect(SCRIPT_CRAFT).toContain(phrase)
    }
    // The fixed opening line closes the opening chapter in both tension crafts.
    expect(SCRIPT_CRAFT_SCIENCE).toContain(
      "the story starts with the next chapter's first sentence.",
    )
  })

  it('keeps a hedge, a standing and an unverified ban on the opening figures, whole on one line', () => {
    const clause =
      "A figure from an ALLEGED claim keeps its hedge, a study's figure keeps its standing, and an UNVERIFIED figure never appears in the opening."
    for (const craft of [SCRIPT_CRAFT, SCRIPT_CRAFT_SCIENCE]) {
      expect(craft.split('\n').some((line) => line.trim() === clause)).toBe(true)
    }
    expect(SCRIPT_CRAFT).toContain('that ban holds, with the one exception below')
    expect(SCRIPT_CRAFT).toContain('These rules hold for all four beats:')
    // The science craft has its own beats and a second question exception (decision 555).
    expect(SCRIPT_CRAFT_SCIENCE).toContain('that ban holds, with the two exceptions below')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('These rules hold for the whole opening:')
  })

  it('keeps the new section channel-neutral', () => {
    expect(openingSection(SCRIPT_CRAFT).length).toBeGreaterThan(500)
    expect(openingSection(SCRIPT_CRAFT)).not.toMatch(/Rome|Boom|Psychology/)
  })
})

describe('SCRIPT_CRAFT_CALM', () => {
  it('is byte-identical to script-craft-calm.md, the human-editable source', () => {
    const markdown = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'script-craft-calm.md'),
      'utf8',
    )
    expect(SCRIPT_CRAFT_CALM.replace(/\r\n/g, '\n')).toBe(markdown.replace(/\r\n/g, '\n'))
  })

  it('keeps the hard rules the tension craft keeps', () => {
    expect(SCRIPT_CRAFT_CALM).toContain('claim list does not')
    expect(SCRIPT_CRAFT_CALM).toContain('[[example:script-hedge-kind]]')
    expect(SCRIPT_CRAFT_CALM).toContain('## One home per fact')
    expect(SCRIPT_CRAFT_CALM).toContain('## Callbacks, not recaps')
    expect(SCRIPT_CRAFT_CALM).toContain('[[example:script-legal-care]]')
  })

  it('swaps the tension mechanics for settling ones, and names no channel', () => {
    expect(SCRIPT_CRAFT_CALM).toContain('## Each chapter settles its own thread')
    expect(SCRIPT_CRAFT_CALM).toContain('## The close')
    expect(SCRIPT_CRAFT_CALM).toContain('[pause]')
    expect(SCRIPT_CRAFT_CALM).toContain('[long pause]')
    expect(SCRIPT_CRAFT_CALM).not.toContain('The question engine')
    expect(SCRIPT_CRAFT_CALM).not.toContain('## Withholding')
    expect(SCRIPT_CRAFT_CALM).not.toContain('## Escalation')
    expect(SCRIPT_CRAFT_CALM).not.toMatch(/Rome|Boom/i)
  })
})

describe('SCRIPT_CRAFT_SCIENCE', () => {
  it('is byte-identical to script-craft-science.md, the human-editable source', () => {
    const markdown = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'script-craft-science.md'),
      'utf8',
    )
    expect(SCRIPT_CRAFT_SCIENCE.replace(/\r\n/g, '\n')).toBe(markdown.replace(/\r\n/g, '\n'))
  })

  it('keeps the hard rules and the tension mechanics', () => {
    expect(SCRIPT_CRAFT_SCIENCE).toContain('claim list does not')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('[[example:script-hedge-kind]]')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## One home per fact')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## Callbacks, not recaps')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## The question engine')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## Withholding')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## Escalation')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## The close')
  })

  /**
   * Decision 497: the embarrassing-moments script ran one study per chapter,
   * in publication order, each told by its method and result and never by why
   * it happens. The science craft makes the why the spine and a study its evidence.
   */
  it('builds on the explanation, not the order of the studies, and names no channel', () => {
    expect(SCRIPT_CRAFT_SCIENCE).toContain('## The why is the spine')
    expect(SCRIPT_CRAFT_SCIENCE).toContain('never the order the')
    expect(SCRIPT_CRAFT_SCIENCE).toContain(
      "A study is evidence for a step, never a chapter's subject.",
    )
    expect(SCRIPT_CRAFT_SCIENCE).toContain('Say the mechanism in plain words')
    expect(SCRIPT_CRAFT_SCIENCE).not.toContain('Keep the chronological spine')
    expect(SCRIPT_CRAFT_SCIENCE).not.toMatch(/Rome|Boom|spotlight/i)
  })

  /**
   * Decision 555: the first-impressions film opened on how a study was run
   * ("Three clips, two seconds each, no sound") and the viewer's own moment
   * came after it with nothing to hang on. A science film opens on the viewer,
   * then a result, then the tension, one promise and the question.
   */
  it("opens on the viewer's moment, then a result, in its own first-thirty-seconds section", () => {
    const opening = openingSection(SCRIPT_CRAFT_SCIENCE)
    expect(opening).not.toBe('')
    expect(opening).not.toBe(openingSection(SCRIPT_CRAFT))
    const beats = [
      "- The viewer's moment.",
      '- The result.',
      '- The tension.',
      '- The promise.',
      '- The question.',
      '- The handover.',
    ]
    const places = beats.map((beat) => opening.indexOf(beat))
    expect(places.every((at) => at >= 0)).toBe(true)
    expect([...places].sort((a, b) => a - b)).toEqual(places)
    expect(opening).toContain('never a detail of how the study was run')
    expect(opening).toContain('It never withholds the result itself')
    expect(opening).toContain(
      'where an intro rule and the beats disagree on order or timing, the beats win',
    )
    expect(SCRIPT_CRAFT_SCIENCE).toContain('except the question that ends the opening')
    expect(SCRIPT_CRAFT_SCIENCE.indexOf('## The why is the spine')).toBeLessThan(
      SCRIPT_CRAFT_SCIENCE.indexOf('## The first thirty seconds'),
    )
  })

  /**
   * Decision 555: "By the second course you've decided." Decided what? A
   * return to the viewer names the scene, the verdict with its object and what
   * the finding means for it, around one anchor scene the outline plans.
   */
  it('teaches a return to the viewer that names the scene, the verdict and what the finding means', () => {
    for (const phrase of [
      '## Bringing it home',
      'The film has one anchor scene',
      'A return has three parts, in two to four sentences.',
      '"you\'ve decided he can\'t be trusted", never "you\'ve decided"',
      'Never refer to a scene the film has not shown as if the viewer had seen it.',
      'A return is not a recap.',
      'no real person, figure, date or quote goes in it',
    ]) {
      expect(SCRIPT_CRAFT_SCIENCE).toContain(phrase)
    }
    expect(SCRIPT_CRAFT).not.toContain('## Bringing it home')
    expect(SCRIPT_CRAFT_CALM).not.toContain('## Bringing it home')
  })

  /**
   * Decision 561: seven returns in one film opened "Think of / Go back to that
   * Monday meeting", each restating the full verdict; two correlations were
   * read with no scale; eight results were set up with "you'd expect".
   */
  it('varies how returns open, scales a correlation once and rations "you\'d expect"', () => {
    for (const phrase of [
      'The first return says the scene and the verdict in full.',
      'A return never announces itself.',
      'No "back to", "go back to", "think of", "picture" or "remember" before the scene',
      'No two returns open the same way.',
      'gives the scale in plain words: one would be a perfect match, zero no match at all.',
      'around point seven or above, a close match; around point four, a loose one; point two or under, a faint one.',
      'Every later correlation is placed against the scale the viewer already holds',
      'The scale a correlation runs on is not',
      '"You\'d expect", "you\'d think" and "you\'d guess" open at most two',
    ]) {
      expect(SCRIPT_CRAFT_SCIENCE).toContain(phrase)
    }
    expect(SCRIPT_CRAFT_SCIENCE).not.toContain('Never "back to" a scene')
    expect(SCRIPT_CRAFT).not.toContain('No two returns open the same way.')
  })

  it("speaks in the viewer's words: no record, a gap said once, a statistic said as what it means", () => {
    for (const phrase of [
      "## In the viewer's words",
      'Never say "the record", "the claims" or "the dossier" in narration.',
      'A gap in the research is said once in the whole film',
      'is said first as what it means',
      'a correlation is not a percentage',
      'The film answers what its title asks.',
      'The film never ends on what the research lacks.',
    ]) {
      expect(SCRIPT_CRAFT_SCIENCE).toContain(phrase)
    }
  })

  it('joins a cause to its effect, lets a chapter ask one question and take stock once', () => {
    for (const phrase of [
      'say both in one sentence, joined by so or because.',
      'The second is one question a chapter may ask aloud in its body and then answer',
      "It is never the chapter's own open question, which stays unasked for the next chapter",
      "never the chapter's last sentence",
      "It is the film's one stock-take, and no other chapter has one.",
      'Withhold a cause, never a result the film has already pointed at.',
      "A chapter's claims are its material, not a checklist.",
    ]) {
      expect(SCRIPT_CRAFT_SCIENCE).toContain(phrase)
    }
  })
})

describe('the close in every craft', () => {
  it('never announces whose view the answer is, and never asks for it', () => {
    for (const craft of [SCRIPT_CRAFT, SCRIPT_CRAFT_CALM, SCRIPT_CRAFT_SCIENCE]) {
      expect(craft).toContain('- The close never announces whose view it is.')
      expect(craft).not.toMatch(/as this channel's reading/)
    }
  })
})

describe('craftFor', () => {
  it('picks the science craft for a tension format on a science channel, and only there', () => {
    expect(craftFor(undefined, { researchProfile: 'science' })).toBe(SCRIPT_CRAFT_SCIENCE)
    expect(craftFor('tension', { researchProfile: 'science' })).toBe(SCRIPT_CRAFT_SCIENCE)
    expect(craftFor('calm', { researchProfile: 'science' })).toBe(SCRIPT_CRAFT_CALM)
    expect(craftFor('tension', { researchProfile: 'investigation' })).toBe(SCRIPT_CRAFT)
    expect(craftFor('tension', {})).toBe(SCRIPT_CRAFT)
    expect(craftFor('tension')).toBe(SCRIPT_CRAFT)
  })

  it('reaches the chapter request through the bible', () => {
    const science = {
      ...FIRST_CHANNEL_IN_USE,
      bible: { ...FIRST_CHANNEL_IN_USE.bible, researchProfile: 'science' as const },
    }
    const input = {
      caseTitle: 'Case',
      outline: { chapters: [{ title: 'One', beat: 'x'.repeat(30), targetWords: 300 }] },
      chapterIndex: 0,
      previousChapters: [],
      claims: [],
    }
    expect(buildChapterRequest({ ...input, bible: science }).system).toContain(
      '# Script craft: how an explanation builds',
    )
    expect(buildChapterRequest({ ...input, bible: FIRST_CHANNEL_IN_USE }).system).toContain(
      '# Script craft: how the plot builds',
    )
  })
})
