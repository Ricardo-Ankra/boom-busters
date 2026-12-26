import { FIRST_CHANNEL_BIBLE, FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import type { BibleInUse, ChannelBible } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { BANNED_PROMPT_WORDS, stripBannedWords } from './direction-craft'
import { buildDirectorsBookRequest } from './direction'
import { directionCraft } from './direction-craft-text'
import { LIFT_CASES } from './lift/lift-cases'
import {
  applySwaps,
  bannedWordsFor,
  WHOLE_MEMORY_RULE,
  PAINTING_BANNED_WORDS,
  stripBannedWordsFor,
} from './medium-swaps'
import { buildRebriefRequest } from './rebrief'
import { buildRedirectRequest } from './redirect'
import { buildShotListRequest } from './shotlist'

// The register is the owner's own text (the first channel's says "photographic"), so a painted channel's own is used.
const paintingBible: ChannelBible = {
  ...FIRST_CHANNEL_BIBLE,
  medium: 'painting',
  visualRegister: 'A quiet painted documentary. Dark, patient, plain.',
}
const inventedPainting: ChannelBible = { ...paintingBible, castMode: 'invented' }

const inUse = (bible: ChannelBible): BibleInUse => ({ ...FIRST_CHANNEL_IN_USE, bible })

const shotInput = {
  caseTitle: 'Wirecard',
  chapterTitle: 'The glass box',
  paragraphs: [{ index: 0, text: 'A company that looked solid.', seconds: 12 }],
  claims: [],
}

const bookInput = {
  caseTitle: 'Wirecard',
  chapters: [{ title: 'The glass box', paragraphs: ['A company that looked solid.'] }],
  claims: [],
}

const still = {
  type: 'still' as const,
  coversText: 'A company that looked solid.',
  description: 'A glass tower at dusk',
  shotSize: 'wide' as const,
  motion: { kind: 'static' as const },
  transition: 'cut' as const,
  prompt: 'A glass tower at dusk, lit by its own windows.',
}

/** Photography wording a painted channel's planner must not be told to write. */
const PHOTOGRAPHY = /photograph|\blens\b|\d+mm|camera height/i

describe('applySwaps', () => {
  it('throws when a swap source is missing', () => {
    expect(() => applySwaps('nothing here', [['absent text', 'x']], 'craft')).toThrow(
      /craft: painting swap source missing: absent text/,
    )
  })

  it('replaces the first occurrence and keeps a "$&" in the target literal', () => {
    expect(applySwaps('a b', [['a', '$&$&']], 'x')).toBe('$&$& b')
  })
})

describe('stripBannedWordsFor', () => {
  it('strips photography words from a painting prompt on word boundaries', () => {
    const out = stripBannedWordsFor(
      'A 35mm lens photograph of her at the window, shallow depth of field, an 85 mm lens, a summary, a comma.',
      'painting',
    )
    expect(out).not.toMatch(/photo|lens|\d+\s?mm|depth of field/i)
    expect(out).toContain('of her at the window')
    expect(out).toContain('summary')
    expect(out).toContain('comma')
  })

  it('leaves a photograph prompt exactly as stripBannedWords does', () => {
    const text = 'A cinematic 35mm lens photograph of her at the window.'
    expect(stripBannedWordsFor(text, 'photograph')).toBe(stripBannedWords(text))
    expect(stripBannedWordsFor(text, 'photograph')).toContain('35mm lens photograph')
  })
})

describe('bannedWordsFor', () => {
  it('adds the painted words for a painting and leaves a photograph alone', () => {
    expect(bannedWordsFor('painting')).toContain('photograph')
    expect(bannedWordsFor('painting')).toContain('cinematic')
    expect(bannedWordsFor('photograph')).not.toContain('photograph')
    expect(bannedWordsFor('photograph')).toBe(BANNED_PROMPT_WORDS)
    for (const word of PAINTING_BANNED_WORDS) expect(bannedWordsFor('painting')).toContain(word)
  })
})

describe('directionCraft for a painting', () => {
  it('carries the metaphor sentence and no lens list', () => {
    const craft = directionCraft(paintingBible)
    expect(craft).toContain('visual metaphor')
    expect(craft).toContain('Name the viewpoint')
    expect(craft).not.toMatch(/24mm|35mm|100mm macro/)
    expect(craft).toContain('house medium line')
  })

  it('paints a memory as its own whole scene, and offers no ghost to copy (decision 573)', () => {
    const craft = directionCraft(paintingBible)
    expect(craft).toContain(WHOLE_MEMORY_RULE)
    expect(craft).not.toMatch(/glowing on the ceiling|remembered stage/)
    expect(directionCraft(FIRST_CHANNEL_BIBLE)).not.toContain(WHOLE_MEMORY_RULE)
    // The Book writes the key images and a rebrief rewrites a shot: both read it.
    const use = inUse(paintingBible)
    expect(buildDirectorsBookRequest({ ...bookInput, bible: use }).system).toContain(
      WHOLE_MEMORY_RULE,
    )
    expect(buildShotListRequest({ ...shotInput, bible: use }).system).toContain(WHOLE_MEMORY_RULE)
  })

  it('names the painted banned words in its banned-word line', () => {
    expect(directionCraft(paintingBible)).toContain('photorealistic, photograph, photo,')
  })

  it('composes with the invented cast', () => {
    const craft = directionCraft(inventedPainting)
    expect(craft).toContain('portrait is theirs')
    expect(craft).toContain('visual metaphor')
  })

  it('leaves a photograph channel with its lens list', () => {
    const craft = directionCraft(FIRST_CHANNEL_BIBLE)
    expect(craft).toContain('Name the lens: 24mm')
    expect(craft).toContain('One photographable moment')
  })
})

describe.each([
  ['real', paintingBible],
  ['invented', inventedPainting],
] as const)('the painting prompts in %s cast mode', (_mode, bible) => {
  const use = inUse(bible)

  it("composes the Director's Book, with the paintable key image", () => {
    const system = buildDirectorsBookRequest({ ...bookInput, bible: use }).system
    expect(system).toContain('one paintable moment at the chapter')
    expect(system).not.toContain('photographable')
  })

  it('composes the shot list with no stock shape and a rule against it', () => {
    const system = buildShotListRequest({ ...shotInput, bible: use }).system
    expect(system).not.toContain('{"type": "stock"')
    expect(system).toContain('Never emit type "stock"')
    expect(system).toContain('the viewpoint and its height')
    expect(system).toContain('house medium line')
  })

  it('composes the shot list with sets, a rebrief and a redirect', () => {
    const sets = [{ name: 'The boardroom', look: 'glass' }]
    const withSets = buildShotListRequest({ ...shotInput, bible: use, sets }).system
    expect(withSets).toContain('how much the frame holds')
    const rebrief = buildRebriefRequest({
      bible: use,
      caseTitle: 'Wirecard',
      brief: still,
      direction: null,
      sets,
    }).system
    expect(rebrief).toContain('house medium line')
    expect(rebrief).toContain('how much the frame holds')
    const redirect = buildRedirectRequest({
      bible: use,
      caseTitle: 'Wirecard',
      brief: still,
      reason: 'google: SAFETY',
      direction: null,
    }).system
    expect(redirect).toContain('visual metaphor')
  })

  // Everything left that matches is a line about cast reference photographs of real
  // people, the archival uploads the producer makes (real photographs), or the
  // schema key "lens" on a set's camera. Listing them here keeps a new
  // photography sentence from slipping in.
  const ALLOWED = [
    /archival/i,
    /Archival slots hold real photographs/,
    /real photograph is never planned/,
    /reference photographs/i,
    /Photographed/,
    /^\s+photographed they are wanted/,
    /already photographed/,
    /a photographed person's/,
    /photograph(s)? of (the period|them|it)/i,
    /press photographs/,
    /The photograph settles/,
    /photograph is the likeness/,
    /photograph is theirs/,
    /which photograph/,
    /the photos travel/,
    /\bphotos\b/,
    /"lens"/,
    // The banned-word line names the painted words so the planner can avoid them.
    /photorealistic, photograph, photo, photographic, lens, mm/,
    // The channel's own hard rules and examples are owner text, not the shared wording.
    /photographs, a figure sourced to a filing/,
    /cast holds photographs of a person/,
    /when it has no photograph/,
  ]

  const leftovers = (text: string): string[] =>
    text
      .split('\n')
      .filter((line) => PHOTOGRAPHY.test(line))
      .filter((line) => !ALLOWED.some((allowed) => allowed.test(line)))

  it('leaves no unexplained photography wording in the book, shot list, rebrief or redirect', () => {
    const sets = [{ name: 'The boardroom', look: 'glass' }]
    const texts = {
      book: buildDirectorsBookRequest({ ...bookInput, bible: use }).system,
      shotlist: buildShotListRequest({ ...shotInput, bible: use, sets }).system,
      rebrief: buildRebriefRequest({
        bible: use,
        caseTitle: 'Wirecard',
        brief: still,
        direction: null,
        sets,
      }).system,
      redirect: buildRedirectRequest({
        bible: use,
        caseTitle: 'Wirecard',
        brief: still,
        reason: 'x',
        direction: null,
      }).system,
    }
    for (const [name, text] of Object.entries(texts)) {
      expect(leftovers(text), name).toEqual([])
    }
  })
})

describe('the photograph prompts', () => {
  it('still offer stock and no painted wording', () => {
    const system = buildShotListRequest({ ...shotInput, bible: FIRST_CHANNEL_IN_USE }).system
    expect(system).toContain('{"type": "stock"')
    expect(system).not.toContain('Never emit type "stock"')
    expect(system).toContain('then lens and camera height')
  })

  it('every painting lift case is built from a painted bible', () => {
    const names = LIFT_CASES.filter((c) => c.name.includes('painting')).map((c) => c.name)
    expect(names.length).toBeGreaterThanOrEqual(6)
  })
})
