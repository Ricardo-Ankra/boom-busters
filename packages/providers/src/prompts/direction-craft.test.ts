import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIRST_CHANNEL_BIBLE, FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { fillSlots, markersIn } from './bible'
import {
  BANNED_PROMPT_WORDS,
  DIRECTION_CRAFT,
  DIRECTION_PEOPLE_INVENTED,
  stripBannedWords,
  withoutBannedWords,
} from './direction-craft'
import { directionCraft, registerBullet } from './direction-craft-text'
import { PSYCHOLOGY_TEST_BIBLE } from './lift/psychology-bible'

// The craft as the first channel is sent it: its register and its example slots filled in.
const FIRST_CRAFT = fillSlots(directionCraft(FIRST_CHANNEL_BIBLE), FIRST_CHANNEL_IN_USE)

describe('DIRECTION_CRAFT', () => {
  it('is byte-identical to direction-craft.md, the human-editable source', () => {
    const markdown = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'direction-craft.md'),
      'utf8',
    )
    // Editing the markdown without re-embedding it here must fail CI, or the
    // prompt that ships is silently the stale one (the decision 216 pattern).
    expect(DIRECTION_CRAFT.replace(/\r\n/g, '\n')).toBe(markdown.replace(/\r\n/g, '\n'))
  })

  it('sits below the hard rules, in its own words', () => {
    expect(DIRECTION_CRAFT).toContain('claim list does not')
    // The hedge kind is a slot: the first channel's text lands in what is sent.
    expect(DIRECTION_CRAFT).toContain('[[example:script-hedge-kind]] are never sacrificed')
    expect(FIRST_CRAFT).toContain('legal hedges are never sacrificed')
  })

  it('names the people guardrail and the banned words', () => {
    expect(DIRECTION_CRAFT).toContain('shown by likeness, and the')
    expect(DIRECTION_CRAFT).toContain('a specific act the claims do not establish')
    // Slot text: asserted on the craft as the first channel is sent it.
    expect(FIRST_CRAFT).toContain('never fences a person away from ordinary')
    expect(DIRECTION_CRAFT).toContain('No guardrail text appears')
    expect(FIRST_CRAFT).toContain("A real company's own marks belong in frame")
    expect(DIRECTION_CRAFT).toContain('a generated wordmark is a wrong one')
    expect(DIRECTION_CRAFT).toContain('set by the compositor, never by the image model')
    expect(DIRECTION_CRAFT).toContain('by name alone, no role after it')
    expect(DIRECTION_CRAFT).toContain('the code tells the model which photograph is')
    expect(DIRECTION_CRAFT).toContain('no caricature')
    for (const word of BANNED_PROMPT_WORDS) expect(DIRECTION_CRAFT).toContain(word)
  })

  // Final review: the facing-things example contradicted the People section's
  // "never turned away as a device" a few lines down.
  it('never gives a face-hiding example in its own facing rule', () => {
    expect(DIRECTION_CRAFT).not.toContain('back to the camera')
  })

  it('never asks the renderer for a pan it cannot do', () => {
    expect(DIRECTION_CRAFT).toContain('Never plan a pan')
  })

  it('lists no props and pastes no house line (decision 287)', () => {
    expect(DIRECTION_CRAFT).not.toContain('a coffee ring')
    expect(DIRECTION_CRAFT).not.toContain('a half-drunk coffee')
    expect(DIRECTION_CRAFT).not.toContain('steam off a cup')
    expect(DIRECTION_CRAFT).not.toContain('Brand Kit anchors')
    expect(DIRECTION_CRAFT).not.toContain('no flat screen')
  })

  it('gives the grade to the compositor and states what code adds', () => {
    expect(DIRECTION_CRAFT).toContain(
      'A prompt never names a grade, grain, film stock or colour code.',
    )
    expect(DIRECTION_CRAFT).toContain('## What code adds')
  })

  it('asks for facings and counts', () => {
    expect(DIRECTION_CRAFT).toContain(
      'Every screen, seat and person in the frame faces someone or something the prompt names',
    )
    expect(DIRECTION_CRAFT).toContain("the room's one desk")
  })

  it('limits the avoid list to this frame', () => {
    expect(DIRECTION_CRAFT).toContain('a frame with a laptop never avoids screens')
  })

  // Review round 1, Important #1: the per-model recipes still told the
  // planner to paste a hex code, to reuse the (now-deleted) Brand Kit
  // anchors, or to write a physical description for a photographed person —
  // each one a live instruction that contradicted the rules above it.
  it('does not let the per-model recipes contradict the rules above them (decision 287)', () => {
    expect(DIRECTION_CRAFT).not.toContain('hex colours')
    expect(DIRECTION_CRAFT).not.toContain('same anchors')
    expect(DIRECTION_CRAFT).not.toContain('name the person, then the identity string')
  })

  // Review round 1, Important #2: these rules survive decision 287 (they are
  // never restated in the planner's own Planning rules), and each phrase sits
  // whole on one line of the markdown, so a re-wrap would fail this test
  // before it fails a live plan.
  it('states these surviving rules whole, on one line each', () => {
    expect(DIRECTION_CRAFT).toContain('Never in two adjacent slots')
    expect(DIRECTION_CRAFT).toContain('that is the goal, not a gap')
    expect(DIRECTION_CRAFT).toContain('never an object standing in for them')
    expect(DIRECTION_CRAFT).toContain('A sentence that names a person or a place shows that person')
    expect(DIRECTION_CRAFT).toContain('In a set, the light you write is what the moment adds')
    expect(DIRECTION_CRAFT).toContain('No prop or atmospheric device appears twice in a chapter')
    // Review round 2: this one had no assertion at all (the shotlist.test.ts
    // check re-commented for review round 1 asks for the room's NAME, which
    // is a different rule from what happens inside it).
    expect(DIRECTION_CRAFT).toContain(
      'write what happens inside it: the people, what they are doing, the light',
    )
  })

  it('bans the words that pull a prompt towards a render (decision 275)', () => {
    for (const word of [
      'ultra-detailed',
      '8k',
      '4k',
      '3d render',
      'cgi',
      'octane',
      'unreal engine',
      'hyperrealistic',
      'photorealistic',
    ]) {
      expect(BANNED_PROMPT_WORDS).toContain(word)
    }
    expect(stripBannedWords('A photorealistic, 8K boardroom')).toBe('A boardroom')
  })

  it('carries no dashes the house style forbids', () => {
    expect(DIRECTION_CRAFT).not.toMatch(/[\u2013\u2014]/)
  })

  it('puts the sentence before the checklist, and caps the motifs (decision 260)', () => {
    expect(DIRECTION_CRAFT).toContain('The sentence decides the frame')
    expect(DIRECTION_CRAFT).toContain('sound off')
    expect(DIRECTION_CRAFT).toContain('each motif at most once per chapter')
    expect(DIRECTION_CRAFT).toContain('the detail the sentence names')
    // The clause that put a motif into every still is gone.
    expect(DIRECTION_CRAFT).not.toContain('and one motif from the director')
    // The fallback no longer canonises one picture.
    expect(DIRECTION_CRAFT).not.toContain('(the empty chair,')
    expect(DIRECTION_CRAFT).toContain('A set is a room the film returns to')
    expect(DIRECTION_CRAFT).toContain('the inventory states them')
    expect(DIRECTION_CRAFT).toContain('A room on every slot is a motif on every slot')
  })

  it('moves the camera around a set, and puts people in it rather than on it (decision 273)', () => {
    expect(DIRECTION_CRAFT).toContain(
      'Every still in a set is a new photograph from its own camera.',
    )
    expect(DIRECTION_CRAFT).toContain('Two stills of the same room never share a camera position.')
    expect(DIRECTION_CRAFT).toContain('A person is photographed in the room, never pasted onto it')
  })

  it("places a set shot's camera physically, from the brief (decision 275)", () => {
    expect(DIRECTION_CRAFT).toContain(
      "The plates and the room inventory are the room; the camera is the brief's.",
    )
    expect(DIRECTION_CRAFT).toContain(
      'Place it by where it stands, how high, which way it faces and the lens, never by an angle name.',
    )
  })

  it('gives anonymous figures and extras realistic, visible faces (decision 273)', () => {
    expect(DIRECTION_CRAFT).toContain(
      'clothing, with natural, realistic faces, visible and in focus.',
    )
    expect(DIRECTION_CRAFT).toContain(
      'A face is never blurred, smeared, hidden or turned away as a device.',
    )
    expect(DIRECTION_CRAFT).not.toContain('face turned away or in shadow')
  })

  it('stages people in place rather than symbols, and drops the motif floor (decision 271)', () => {
    // The register is the channel's, so this one is asserted on the craft as the first channel is sent it.
    expect(FIRST_CRAFT).toContain('The people, in the rooms where it happened')
    expect(DIRECTION_CRAFT).not.toContain('Rooms after the people have left')
    expect(DIRECTION_CRAFT).not.toContain('never the face')
    expect(DIRECTION_CRAFT).toContain('An abstract sentence is staged, not symbolised.')
    expect(FIRST_CRAFT).toContain('the principals at the boardroom table')
    expect(DIRECTION_CRAFT).not.toContain('each chapter shows at least one of them')
    expect(DIRECTION_CRAFT).not.toContain('Every chapter shows at least one motif')
    expect(DIRECTION_CRAFT).not.toContain('may stand in for the third fact')
    expect(DIRECTION_CRAFT).toContain("Never copy the era lock's list into a prompt")
    expect(DIRECTION_CRAFT).not.toContain("Append the director's book invariants verbatim")
  })
})

describe('stripBannedWords (decision 271)', () => {
  it('removes a banned word and the comma it leaves behind', () => {
    expect(stripBannedWords('a stunning, cold room')).toBe('a cold room')
    expect(stripBannedWords('a cold, stunning room')).toBe('a cold room')
    expect(stripBannedWords('cold, stunning, quiet room')).toBe('cold, quiet room')
  })

  it('removes phrases, ignoring case', () => {
    expect(stripBannedWords('Dramatic Lighting over a desk, 50mm lens')).toBe(
      'over a desk, 50mm lens',
    )
  })

  it('leaves words that only contain a banned one', () => {
    expect(stripBannedWords('an unprofessional, moodily lit hall')).toBe(
      'an unprofessional, moodily lit hall',
    )
  })

  it('tidies the space a removal leaves before punctuation', () => {
    expect(stripBannedWords('the room, cinematic.')).toBe('the room.')
  })

  it('returns clean text unchanged', () => {
    expect(stripBannedWords('A boardroom at dusk, 35mm lens.')).toBe(
      'A boardroom at dusk, 35mm lens.',
    )
  })
})

describe('withoutBannedWords', () => {
  it('cleans a still prompt and leaves its description alone', () => {
    expect(
      withoutBannedWords({
        type: 'still',
        prompt: 'A cinematic boardroom',
        description: 'A cinematic moment',
      }),
    ).toEqual({ type: 'still', prompt: 'A boardroom', description: 'A cinematic moment' })
  })

  it('returns the same object when there is nothing to clean or no prompt', () => {
    const stock = { type: 'stock', query: 'cinematic office' }
    expect(withoutBannedWords(stock)).toBe(stock)
    const clean = { type: 'still', prompt: 'A boardroom' }
    expect(withoutBannedWords(clean)).toBe(clean)
  })
})

describe('the channel register in the craft (the channel bible lift)', () => {
  // The Register bullet exactly as direction-craft.md printed it before the register moved into the bible.
  const FIRST_REGISTER_BULLET = `- Register: the Netflix money documentary. Dark, patient, photographic
  realism. The people, in the rooms where it happened: principals at the
  table, in the corridor, at the podium, re-created with a reconstruction's
  restraint. Empty rooms, documents and objects are punctuation between
  them, not the film.
`

  it("wraps the first channel's one-line register into the bullet it replaced, byte for byte", () => {
    expect(registerBullet(FIRST_CHANNEL_BIBLE.visualRegister)).toBe(FIRST_REGISTER_BULLET)
    expect(FIRST_CRAFT).toContain(`## The house look\n\n${FIRST_REGISTER_BULLET}- Restraint`)
  })

  it('wraps at 75 characters with a two-space indent, whatever the register', () => {
    const bullet = registerBullet('word '.repeat(60))
    const lines = bullet.trimEnd().split('\n')
    expect(lines.length).toBeGreaterThan(2)
    expect(lines[0]!.startsWith('- Register: word')).toBe(true)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(75)
    for (const line of lines.slice(1)) expect(line.startsWith('  word')).toBe(true)
  })

  it("puts a second channel's register in and none of the first's", () => {
    const craft = fillSlots(directionCraft(PSYCHOLOGY_TEST_BIBLE), {
      bible: PSYCHOLOGY_TEST_BIBLE,
      slotIds: [],
    })
    expect(craft).toContain(registerBullet(PSYCHOLOGY_TEST_BIBLE.visualRegister))
    expect(craft).not.toContain('Netflix')
    expect(craft).not.toContain('{{visualRegister}}')
  })

  it('drops the bullet of a channel that has no register', () => {
    const craft = directionCraft({ ...FIRST_CHANNEL_BIBLE, visualRegister: '  ' })
    expect(craft).not.toContain('- Register:')
    expect(craft).not.toContain('{{visualRegister}}')
    expect(craft).toContain('## The house look\n\n- Restraint over spectacle')
  })

  it('sends a register that looks like a marker as typed, never filled', () => {
    const craft = fillSlots(
      directionCraft({ ...FIRST_CHANNEL_BIBLE, visualRegister: 'quiet [[example:no-such-slot]]' }),
      FIRST_CHANNEL_IN_USE,
    )
    expect(craft).toContain('- Register: quiet [[example:no-such-slot]]')
  })

  it('swaps channel text only for slots the first channel holds', () => {
    for (const id of markersIn(DIRECTION_CRAFT)) {
      expect(FIRST_CHANNEL_BIBLE.examples[id], id).toBeDefined()
    }
  })
})

describe('DIRECTION_PEOPLE_INVENTED', () => {
  it('holds the embedded invented People section identical to its markdown', () => {
    const md = readFileSync(new URL('./direction-people-invented.md', import.meta.url), 'utf8')
    expect(DIRECTION_PEOPLE_INVENTED.replace(/\r\n/g, '\n')).toBe(md.replace(/\r\n/g, '\n'))
  })

  it('swaps the People section in invented mode only', () => {
    const real = directionCraft({ ...FIRST_CHANNEL_BIBLE, castMode: 'real' })
    const invented = directionCraft({ ...FIRST_CHANNEL_BIBLE, castMode: 'invented' })
    expect(real).toContain('Every named public figure in the claims is shown by likeness')
    expect(invented).not.toContain('Every named public figure in the claims is shown by likeness')
    expect(invented).toContain(
      "Characters are fictional: invent an ordinary first name, never a real or public person's name, and a face that resembles no real or public person.",
    )
    expect(real).toContain('shows that person')
    expect(real).toContain('names them in full and lists them in')
    expect(invented).not.toContain('shows that person')
    expect(invented).not.toContain('names them in full and lists them in')
    expect(invented).not.toContain('the person doing what the sentence says they did')
    expect(invented).toContain('No prompt shows a real person, and none lists one in "depicts".')
    expect(invented).toContain('never a likeness of a real person.')
    expect(invented).toContain('## Pre-flight, before answering')
    expect(invented).toContain('## Per-model prompt recipes')
  })
})
