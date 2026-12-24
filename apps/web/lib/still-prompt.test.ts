import { describe, expect, it } from 'vitest'
import { DEFAULT_PAINTED_STYLE_LINE } from '@boom-busters/schemas'
import type { CastMember, ImageLook, ProjectSet } from '@boom-busters/schemas'
import {
  FULL_BLEED_LINE,
  PHOTOGRAPH_LINE,
  PLATE_PHOTOGRAPH_LINE,
  PORTRAIT_PHOTOGRAPH_LINE,
  TEASER_COMPOSITION,
} from './photograph-lines'
import { describeCamera, framingLead } from './set-plates'
import {
  assembleStillPrompt,
  depictedFrom,
  planStillReferences,
  referenceBudgets,
  REFERENCE_MARKER,
  referenceSentences,
  sceneOf,
  stillOccupants,
  STYLE_PICTURE_NAME,
  STYLE_PICTURE_SENTENCE,
} from './still-prompt'

const photo = (key: string) => ({
  r2Key: key,
  contentHash: key,
  mimeType: 'image/jpeg' as const,
  width: 800,
  height: 800,
  view: 'front' as const,
})
const plate = (view: 'north' | 'east' | 'south' | 'west') => ({
  r2Key: `plate/${view}`,
  contentHash: view,
  mimeType: 'image/png' as const,
  width: 1600,
  height: 900,
  view,
  origin: 'generated' as const,
})
const emad = { name: 'Emad Mostaque', photos: [photo('a'), photo('b')] } as unknown as CastMember
const boardroom = {
  name: 'The Stability AI Boardroom',
  look: 'A stark conference room.',
  layout:
    'North wall: glass windows.\nEast wall: acoustic panels.\nSouth wall: oak double door.\n' +
    'West wall: frosted glass.\nCentre: one long dark table, ten mesh chairs.\nLight: LED panels.',
  plates: [plate('north'), plate('east'), plate('south')],
} as unknown as ProjectSet

describe('planStillReferences', () => {
  it('spends people first and counts what travels', () => {
    const plan = planStillReferences([emad], boardroom, { characters: 3, objects: 2 }, 'south')
    expect(plan.people).toEqual([{ name: 'Emad Mostaque', photos: 2 }])
    expect(plan.setName).toBe('The Stability AI Boardroom')
    expect(plan.plates.map((p) => p.view)[0]).toBe('south')
    expect(plan.plates).toHaveLength(2)
  })

  it('names no set when no plate travels', () => {
    const plan = planStillReferences([], boardroom, { characters: 3, objects: 0 })
    expect(plan.setName).toBeNull()
    expect(plan.plates).toEqual([])
  })
})

const occupied = { ...plate('north'), r2Key: 'plate/occupied', contentHash: 'occupied' }
const kitchen = {
  name: 'Kitchen',
  look: 'A tight kitchen.',
  layout: 'North wall: window.',
  plates: [plate('north'), plate('east'), plate('south')],
  occupiedPlate: occupied,
  occupants: 'the father: 50s, grey beard\nthe mother: 40s',
} as unknown as ProjectSet

describe('an occupants shot (set occupants)', () => {
  it('stillOccupants reads the flag', () => {
    expect(stillOccupants({ occupants: true } as never)).toBe(true)
    expect(stillOccupants({} as never)).toBe(false)
  })

  it('raises the object budget by one only for an occupants shot', () => {
    expect(
      referenceBudgets({ characters: 4, objects: 10, styles: 0 }, { occupants: true }),
    ).toEqual({ characters: 3, objects: 3, styles: 0 })
    expect(referenceBudgets({ characters: 4, objects: 10, styles: 0 })).toEqual({
      characters: 3,
      objects: 2,
      styles: 0,
    })
    expect(
      referenceBudgets({ characters: 4, objects: 2, styles: 0 }, { occupants: true }).objects,
    ).toBe(2)
  })

  it('sends the occupied view first, then the wall the camera faces', () => {
    const plan = planStillReferences(
      [],
      kitchen,
      referenceBudgets({ characters: 4, objects: 10, styles: 0 }, { occupants: true }),
      'east',
      true,
    )
    expect(plan.plates.map((p) => p.contentHash)).toEqual([occupied.contentHash, 'east', 'south'])
    expect(plan.occupied).toBe(true)
    expect(plan.occupants.map((o) => o.label)).toEqual(['the father', 'the mother'])
  })

  it('keeps the occupied view and the camera wall on a model limited to two objects', () => {
    const plan = planStillReferences(
      [],
      kitchen,
      referenceBudgets({ characters: 3, objects: 2, styles: 0 }, { occupants: true }),
      'east',
      true,
    )
    expect(plan.plates.map((p) => p.contentHash)).toEqual([occupied.contentHash, 'east'])
  })

  it('sends only the occupied view at one object and nothing at zero', () => {
    const one = planStillReferences([], kitchen, { characters: 3, objects: 1 }, 'east', true)
    expect(one.plates.map((p) => p.contentHash)).toEqual([occupied.contentHash])
    expect(one.occupied).toBe(true)
    const none = planStillReferences([], kitchen, { characters: 3, objects: 0 }, 'east', true)
    expect(none.plates).toEqual([])
    expect(none.occupied).toBe(false)
    expect(none.setName).toBeNull()
  })

  it('never sends the occupied view to a shot without the flag', () => {
    const plan = planStillReferences(
      [],
      kitchen,
      referenceBudgets({ characters: 3, objects: 10, styles: 0 }),
      'east',
    )
    expect(plan.plates).not.toContain(occupied)
    expect(plan.occupied).toBe(false)
    expect(plan.occupants).toEqual([])
  })

  it('sends no occupied view when the set has no occupants left, whatever the flag says', () => {
    const plan = planStillReferences(
      [],
      { ...kitchen, occupants: '' },
      referenceBudgets({ characters: 3, objects: 10, styles: 0 }, { occupants: true }),
      'east',
      true,
    )
    expect(plan.plates.map((p) => p.contentHash)).not.toContain(occupied.contentHash)
    expect(plan.occupied).toBe(false)
    expect(plan.occupants).toEqual([])
    // The prompt goes quiet too: no occupants line, no occupied-image sentence.
    const text = referenceSentences([], { name: 'Kitchen', plates: 1 }, true, undefined, null)
    expect(text.join(' ')).not.toContain('occupants')
  })

  it('carries occupant looks as text when the set has no occupied view yet', () => {
    const plan = planStillReferences(
      [],
      { ...kitchen, occupiedPlate: null },
      { characters: 3, objects: 3 },
      'north',
      true,
    )
    expect(plan.occupied).toBe(false)
    expect(plan.occupants).toHaveLength(2)
  })

  it('says the occupied image is for the people only and names cast who are not in it', () => {
    const text = referenceSentences(
      [{ name: 'Helen', photos: 1 }],
      { name: 'Kitchen', plates: 1 },
      true,
      undefined,
      { labels: ['the father', 'the mother'], travelled: true },
    ).join(' ')
    expect(text).toContain('the father and the mother')
    expect(text).toContain('Helen is not in that')
    expect(text).toContain('apart from the occupants')
    expect(text).toContain('with its occupants is for the people only')
  })

  it('sends the walls and camera from the text when the occupied view is the only image', () => {
    const photo = referenceSentences([], { name: 'Kitchen', plates: 0 }, true, undefined, {
      labels: ['the father'],
      travelled: true,
    }).join(' ')
    expect(photo).toContain('come from the text above')
    expect(photo).not.toContain('other photographs')
    expect(photo).not.toContain('furniture, materials and light')
    const painted = referenceSentences(
      [],
      { name: 'Kitchen', plates: 0 },
      true,
      { medium: 'painting' } as never,
      { labels: ['the father'], travelled: true },
    ).join(' ')
    expect(painted).toContain('The reference image of Kitchen with its occupants')
    expect(painted).toContain('come from the text above')
  })

  it('uses painted nouns in the occupants sentence', () => {
    const text = referenceSentences(
      [],
      { name: 'Kitchen', plates: 1 },
      true,
      { medium: 'painting' } as never,
      { labels: ['the father'], travelled: true },
    ).join(' ')
    expect(text).toContain('The reference image of Kitchen with its occupants')
    expect(text).not.toContain('photograph')
  })

  it('stamps occupant looks into the assembled prompt without touching the stored scene', () => {
    const prompt = assembleStillPrompt({
      scene: 'The father passes the salt.',
      layout: '',
      people: [],
      set: { name: 'Kitchen', plates: 2 },
      occupants: [
        { label: 'the father', look: '50s, grey beard' },
        { label: 'the mother', look: '40s' },
      ],
      occupiedTravelled: true,
    })
    expect(prompt).toContain('Occupants: the father: 50s, grey beard; the mother: 40s.')
    expect(prompt.indexOf('Occupants:')).toBeGreaterThan(prompt.indexOf('The father passes'))
    expect(prompt.indexOf('Occupants:')).toBeLessThan(prompt.indexOf(REFERENCE_MARKER))
  })

  it('stamps a label-only occupant without a colon', () => {
    const prompt = assembleStillPrompt({
      scene: 'The father passes the salt.',
      layout: '',
      people: [],
      set: { name: 'Kitchen', plates: 2 },
      occupants: [
        { label: 'the father', look: '' },
        { label: 'the mother', look: '40s' },
      ],
      occupiedTravelled: true,
    })
    expect(prompt).toContain('Occupants: the father; the mother: 40s.')
    expect(prompt).not.toContain('the father:')
  })

  it('claims no occupied image when none travelled', () => {
    const prompt = assembleStillPrompt({
      scene: 'The father passes the salt.',
      layout: '',
      people: [],
      set: { name: 'Kitchen', plates: 2 },
      occupants: [{ label: 'the father', look: '50s, grey beard' }],
      occupiedTravelled: false,
    })
    expect(prompt).not.toContain('is for the people only')
    expect(prompt).toContain('the father: 50s, grey beard')
  })
})

const LEGACY_HOUSE =
  'An available-light documentary photograph, slight grain, mixed colour temperature from window daylight and warm practicals, real materials with wear: scuffed edges, cable runs, a coffee ring, papers out of line; people caught candid and mid-moment, never posing or acting for the camera.'
const LEGACY_ANCHORS =
  'subtle film grain; muted documentary colour grade anchored on #0f1115 and #ef4444 against #0a0a0b; sombre, photographic realism'

describe('sceneOf (decision 287)', () => {
  it('strips the house line and anchors the planner pasted', () => {
    expect(sceneOf(`Emad at the table, hands clasped. ${LEGACY_HOUSE} ${LEGACY_ANCHORS}`)).toBe(
      'Emad at the table, hands clasped.',
    )
  })

  it('strips the palette prefix and keeps the planner words after the anchors', () => {
    expect(
      sceneOf(
        `A laptop on a desk. ${LEGACY_HOUSE} accent #ef4444, cold; ${LEGACY_ANCHORS}. Eye level, 35mm lens.`,
      ),
    ).toBe('A laptop on a desk. Eye level, 35mm lens.')
  })

  it('strips the older house line that still named a lens', () => {
    const older =
      'An available-light documentary photograph, 35mm, eye level, slight grain, mixed colour temperature from window daylight and warm practicals, real materials with wear: scuffed edges, cable runs, a coffee ring, papers out of line.'
    expect(sceneOf(`A door. ${older}`)).toBe('A door.')
  })

  // Reviewer's probe: an unbounded gap let the house-line match start at
  // prose the planner wrote and run across full stops to the pasted line's
  // tail, losing the whole scene. Neither house-line variant has a full
  // stop before "real materials with wear", so the gap is bounded to one
  // sentence instead.
  it('stops the house-line gap at one sentence, so planner prose before it survives', () => {
    expect(
      sceneOf(
        `An available-light documentary photograph, dusk. Emad at the table, hands clasped. ${LEGACY_HOUSE}`,
      ),
    ).toBe('An available-light documentary photograph, dusk. Emad at the table, hands clasped.')
  })

  // A named accent reads exactly like prose that mentions an accent wall or
  // an accent colour, so it only strips in the shape it was actually pasted
  // in: immediately before the legacy anchors clause.
  it('strips a named, non-hex accent only when the anchors clause follows it', () => {
    const anchors =
      'subtle film grain; muted documentary colour grade anchored on #111 and #222 against #333; sombre, photographic realism'
    expect(sceneOf(`A desk. accent muted gold, cold; ${anchors} more.`)).toBe('A desk. more.')
  })

  // Re-reviewer's probes: prose that merely mentions an accent must survive,
  // because it never leads into the legacy anchors clause.
  it('leaves plain prose that merely mentions an accent alone', () => {
    const wall = "The room's accent wall is bold, cold; a draught crept under the door."
    const colour = 'He picked an accent colour, warm; she disagreed.'
    expect(sceneOf(wall)).toBe(wall)
    expect(sceneOf(colour)).toBe(colour)
  })

  it('leaves an ellipsis and an abbreviation’s punctuation alone', () => {
    expect(sceneOf('He waits... then signs.')).toBe('He waits... then signs.')
    expect(sceneOf('e.g., a ledger')).toBe('e.g., a ledger')
  })

  it('strips a clean-grain anchors line and the old teaser clause', () => {
    const anchors =
      'clean, no grain; muted documentary colour grade anchored on #111 and #222 against #333; sombre, photographic realism'
    const teaser =
      'Vertical 9:16 frame: subject in the centre third, headroom above for the hook text, nothing important in the bottom quarter where captions sit.'
    expect(sceneOf(`A podium. ${teaser} ${anchors}`)).toBe('A podium.')
  })

  it('cuts an old reference declaration an owner pasted back in', () => {
    expect(sceneOf(`Emad at a podium.\n\n${REFERENCE_MARKER} 2 photographs of Emad.`)).toBe(
      'Emad at a podium.',
    )
  })

  it('leaves a clean scene as it is, and is idempotent', () => {
    const clean = 'Four directors at a long table, dusk light from the windows.'
    expect(sceneOf(clean)).toBe(clean)
    const once = sceneOf(`A desk. ${LEGACY_HOUSE}`)
    expect(sceneOf(once)).toBe(once)
  })
})

describe('assembleStillPrompt (decision 287)', () => {
  const camera = { facing: 'south' as const, position: 'the north windows, seated', lens: '35mm' }
  const base = {
    scene: `Emad Mostaque seated at the long table, hands clasped. ${LEGACY_HOUSE} ${LEGACY_ANCHORS}`,
    shotSize: 'medium' as const,
    camera,
    layout: boardroom.layout,
    people: [{ name: 'Emad Mostaque', photos: 2 }],
    set: { name: 'The Stability AI Boardroom', plates: 2 },
  }

  it('puts full bleed, framing, camera, scene, references and the photograph line in that order', () => {
    const prompt = assembleStillPrompt(base)
    const at = (text: string) => prompt.indexOf(text)
    expect(at(FULL_BLEED_LINE)).toBe(0)
    expect(at('A medium shot')).toBe(FULL_BLEED_LINE.length + 2)
    expect(at('The camera stands at')).toBeGreaterThan(at('A medium shot'))
    expect(at('Emad Mostaque seated')).toBeGreaterThan(at('The camera stands at'))
    expect(at(REFERENCE_MARKER)).toBeGreaterThan(at('Emad Mostaque seated'))
    expect(prompt.endsWith(PHOTOGRAPH_LINE)).toBe(true)
  })

  it('names one lens, one camera, and no grain, hex code or listed prop', () => {
    const prompt = assembleStillPrompt(base)
    expect(prompt.match(/\d+\s?mm/g)).toEqual(['35mm'])
    expect(prompt.match(/The camera stands at/g)).toHaveLength(1)
    expect(prompt).not.toMatch(/grain|#[0-9a-f]{3,8}|coffee|cable runs/i)
  })

  it('frames a still with no camera from its shot size', () => {
    const prompt = assembleStillPrompt({
      scene: 'An invoice on a desk.',
      shotSize: 'close',
      layout: '',
      people: [],
      set: null,
    })
    expect(prompt.startsWith(`${FULL_BLEED_LINE}\n\nA close shot:`)).toBe(true)
  })

  it('gives a wide or unsized still no framing lead', () => {
    const prompt = assembleStillPrompt({
      scene: 'A data centre aisle.',
      layout: '',
      people: [],
      set: null,
    })
    expect(prompt.startsWith(`${FULL_BLEED_LINE}\n\nA data centre aisle.`)).toBe(true)
  })

  it('sends the camera for a set with an inventory but no plates, and promises no photographs', () => {
    const prompt = assembleStillPrompt({ ...base, people: [], set: null })
    expect(prompt).toContain('The camera stands at')
    expect(prompt).not.toContain(REFERENCE_MARKER)
  })

  it('says a set photograph is new without the edit wording, with or without a camera', () => {
    const withCamera = assembleStillPrompt(base)
    const without = assembleStillPrompt({ ...base, camera: undefined })
    for (const prompt of [withCamera, without]) {
      expect(prompt).toContain("show this room's furniture, materials and light")
      expect(prompt).not.toContain('never reproduce or edit the framing')
    }
  })

  it('builds a plate with no framing lead, no people clause and the plate line', () => {
    const prompt = assembleStillPrompt({
      scene:
        'The Stability AI Boardroom, empty of people: a wide photograph of the whole room facing east. A stark room.',
      camera: {
        facing: 'east',
        position: 'the middle of the west wall, at eye level',
        lens: '35mm',
      },
      layout: boardroom.layout,
      people: [],
      set: { name: 'The Stability AI Boardroom', plates: 1 },
      kind: 'plate',
    })
    expect(prompt.startsWith(`${FULL_BLEED_LINE}\n\nThe camera stands at`)).toBe(true)
    expect(prompt.endsWith(PLATE_PHOTOGRAPH_LINE)).toBe(true)
    expect(prompt).not.toContain('candid')
  })

  // Decision 571: the model now and then mounts a picture on white paper
  // inside a black rule. Said first, since the opening of a prompt wins, and
  // said positively, since a fixed line that names a thing gets it drawn.
  it('opens every still, plate, occupied view, teaser and Short with the full-bleed line', () => {
    for (const kind of ['still', 'plate', 'occupied', 'teaser', 'short'] as const) {
      const prompt = assembleStillPrompt({ ...base, kind })
      expect(prompt.startsWith(`${FULL_BLEED_LINE}\n\n`)).toBe(true)
      expect(prompt.match(/full-bleed/g)).toHaveLength(1)
    }
    expect(FULL_BLEED_LINE).not.toMatch(/border|frame line|margin|mat\b|white/i)
  })

  it('adds the teaser composition to a teaser', () => {
    const prompt = assembleStillPrompt({
      scene: 'Emad at a podium.',
      layout: '',
      people: [],
      set: null,
      kind: 'teaser',
    })
    expect(prompt).toContain(TEASER_COMPOSITION)
    expect(prompt).not.toContain('9:16')
  })

  it('gives a point Short’s still the same vertical composition as a teaser’s', () => {
    const input = { scene: 'Emad at a podium.', layout: '', people: [], set: null }
    expect(assembleStillPrompt({ ...input, kind: 'short' })).toBe(
      assembleStillPrompt({ ...input, kind: 'teaser' }),
    )
  })

  // The rule this guards: no named prop, no lens, no grain, anywhere the
  // assembler writes for itself rather than quoting the planner. Extended
  // (final review) to the framing lead with no camera and the reference
  // sentences, which say "photographed" but must name no prop either.
  it('keeps every fixed line, framing lead and reference sentence free of named props', () => {
    const forbidden = /coffee|cup|mug|cable|paper|laptop|monitor|dust|rain|grain|\d+\s?mm/i
    const lines = [
      PHOTOGRAPH_LINE,
      PLATE_PHOTOGRAPH_LINE,
      TEASER_COMPOSITION,
      framingLead(undefined, 'close'),
      framingLead(undefined, 'medium'),
      ...referenceSentences([{ name: 'X', photos: 1 }], { name: 'Room', plates: 1 }, true),
      ...referenceSentences([{ name: 'X', photos: 1 }], { name: 'Room', plates: 1 }, false),
    ]
    for (const line of lines) expect(line).not.toMatch(forbidden)
  })
})

describe("the 'occupied' kind (set occupants)", () => {
  const input = {
    scene: 'The Kitchen, with the people who belong in it: a wide photograph facing north.',
    shotSize: 'wide' as const,
    camera: { facing: 'north' as const, position: 'the middle of the south wall, at eye level' },
    layout: '',
    people: [],
    set: { name: 'The Kitchen', plates: 1 },
  }

  it('is assembled like a still: the scene line that allows people, never the plate line', () => {
    const occupiedPrompt = assembleStillPrompt({ ...input, kind: 'occupied' })
    expect(occupiedPrompt).toBe(assembleStillPrompt({ ...input, kind: 'still' }))
    expect(occupiedPrompt.endsWith(PHOTOGRAPH_LINE)).toBe(true)
    expect(occupiedPrompt).not.toContain(PLATE_PHOTOGRAPH_LINE)
  })
})

describe('portrait stills', () => {
  it('closes a portrait with the casting line and no framing lead', () => {
    const text = assembleStillPrompt({
      scene: 'Maya: late twenties, grey hoodie',
      layout: '',
      people: [],
      set: null,
      kind: 'portrait',
    })
    expect(text.endsWith(PORTRAIT_PHOTOGRAPH_LINE)).toBe(true)
    expect(text).not.toContain(PHOTOGRAPH_LINE)
    // A character sheet is a reference, never a frame in the film: no full-bleed line.
    expect(text.startsWith('Maya: late twenties')).toBe(true)
    expect(text).not.toContain(FULL_BLEED_LINE)
  })
})

describe('image look by medium', () => {
  const painting = { medium: 'painting', styleLine: DEFAULT_PAINTED_STYLE_LINE } as const
  const input = {
    scene: 'A woman reads a letter at a kitchen table.',
    layout: '',
    people: [],
    set: null,
  }
  it("photograph look is today's prompt byte for byte", () => {
    expect(assembleStillPrompt({ ...input, imageLook: { medium: 'photograph' } })).toBe(
      assembleStillPrompt(input),
    )
  })
  it('painting still carries the painted line and never says photograph', () => {
    const prompt = assembleStillPrompt({ ...input, imageLook: painting })
    expect(prompt).toContain(DEFAULT_PAINTED_STYLE_LINE)
    expect(prompt.toLowerCase()).not.toMatch(/photograph|\b\d+mm\b/)
  })
  it('painting strips photography words the planner or a steer wrote', () => {
    const prompt = assembleStillPrompt({
      ...input,
      scene:
        'A 35mm lens photograph of her at the window, shallow depth of field, a summary on the comma desk.',
      imageLook: painting,
    })
    const scene = prompt.slice(0, prompt.indexOf(DEFAULT_PAINTED_STYLE_LINE))
    expect(scene).not.toMatch(/photo|lens|\d+\s?mm|depth of field|bokeh|film still/i)
    expect(scene).toContain('of her at the window')
    expect(scene).toContain('summary')
    expect(scene).toContain('comma')
  })
  it('photograph mode keeps its photography words', () => {
    expect(
      assembleStillPrompt({ ...input, scene: 'A 35mm lens photograph of her at the window.' }),
    ).toContain('A 35mm lens photograph of her at the window.')
  })
  it('painting portrait asks for flat light and no patterned shadow', () => {
    expect(assembleStillPrompt({ ...input, kind: 'portrait', imageLook: painting })).toContain(
      'no patterned light or shadow',
    )
  })
  it('painting plate uses the room line', () => {
    expect(assembleStillPrompt({ ...input, kind: 'plate', imageLook: painting })).toContain(
      `${DEFAULT_PAINTED_STYLE_LINE} Light from the room's own sources.`,
    )
  })
  it('painting camera sentence words the lens as a view, no millimetres', () => {
    const text = describeCamera(
      { facing: 'north', position: 'the door', lens: '35mm' },
      '',
      'wide',
      painting,
    )
    expect(text).not.toMatch(/mm|camera/i)
    expect(text).toContain('The viewpoint is at the door, facing north, a medium view.')
  })
  it('maps the lens to a width word', () => {
    const at = (lens?: string) =>
      describeCamera(
        { facing: 'east', position: 'p', ...(lens ? { lens } : {}) },
        '',
        'wide',
        painting,
      )
    expect(at('24mm')).toContain('a wide view.')
    expect(at('85mm')).toContain('a close view.')
    expect(at('60mm')).toContain('a medium view.')
    expect(at()).toContain('facing east, a view.')
    expect(at('weird')).toContain('facing east, a view.')
  })
  it('painting close lead says soft, not out of focus', () => {
    expect(framingLead(undefined, 'close', painting)).not.toMatch(/focus/)
  })
  it('painting prompt with a cast reference and a set plate has no photograph or lens words', () => {
    const prompt = assembleStillPrompt({
      ...input,
      people: [{ name: 'Emad Mostaque', photos: 1 }],
      set: { name: 'The Boardroom', plates: 2 },
      camera: { facing: 'north', position: 'the door', lens: '35mm' },
      imageLook: painting,
    })
    expect(prompt).not.toMatch(/photograph/i)
    expect(prompt).not.toMatch(/\d+\s?mm/)
    expect(prompt).toContain('1 reference image of Emad Mostaque')
  })
})

describe('depictedFrom with the channel character', () => {
  const extra = (name: string) => ({ name, photos: [photo(name)] }) as unknown as CastMember
  const mara = {
    name: 'Mara',
    photos: [photo('mara')],
    channelCharacterId: 'chan-1',
  } as unknown as CastMember
  const brief = (depicts: string[]) => ({ type: 'still', depicts }) as never

  it('spends the channel character before extras, whatever the cast order', () => {
    const cast = [extra('Ben'), extra('Cleo'), extra('Dan'), mara]
    const from = depictedFrom(brief(['Ben', 'Cleo', 'Dan', 'Mara']), cast)
    expect(from.map((member) => member.name)).toEqual(['Mara', 'Ben', 'Cleo'])
  })

  it('keeps the cast order when no channel character is depicted', () => {
    const cast = [extra('Ben'), extra('Cleo')]
    expect(depictedFrom(brief(['Cleo', 'Ben']), cast).map((m) => m.name)).toEqual(['Ben', 'Cleo'])
  })
})

describe('the channel style picture', () => {
  const picture = {
    r2Key: 'style/a',
    contentHash: 'a',
    mimeType: 'image/png' as const,
    width: 1024,
    height: 1024,
  }
  const painted = { medium: 'painting', styleLine: DEFAULT_PAINTED_STYLE_LINE } as const
  const paintedWithPicture = { ...painted, stylePicture: picture } as ImageLook
  const base = { scene: 'A woman reads a letter.', layout: '', people: [], set: null }

  it('words a painted likeness as face only, redrawn in the channel style', () => {
    const one = referenceSentences([{ name: 'Ricardo', photos: 1 }], null, false, painted)
    expect(one).toContain(
      "The reference images of Ricardo give the face, hair, facial hair and glasses only, never their drawing style; clothing, pose and expression follow the text above, and Ricardo is redrawn in the channel's style.",
    )
    const two = referenceSentences(
      [
        { name: 'Ricardo', photos: 1 },
        { name: 'Teresa', photos: 1 },
      ],
      null,
      false,
      painted,
    )
    expect(two).toContain(
      "The reference images of Ricardo and Teresa give each face, hair, facial hair and glasses only, never their drawing style; clothing, pose and expression follow the text above, and each of them is redrawn in the channel's style.",
    )
  })

  it('keeps the photograph likeness sentence as it was', () => {
    const [, likeness] = referenceSentences([{ name: 'Ricardo', photos: 1 }], null, false)
    expect(likeness).toBe(
      'The photographs of Ricardo are for likeness only: match the face exactly, with its hair, facial hair and glasses, while clothing, pose and expression follow the text above.',
    )
  })

  it('counts the style picture in the inventory, last', () => {
    expect(STYLE_PICTURE_NAME).toBe("the channel's style picture")
    const [one] = referenceSentences(
      [{ name: 'Ricardo', photos: 1 }],
      null,
      false,
      painted,
      null,
      true,
    )
    expect(one).toBe(
      "References attached: 1 reference image of Ricardo and the channel's style picture.",
    )
    const [two] = referenceSentences(
      [{ name: 'Ricardo', photos: 1 }],
      { name: 'the Landing', plates: 2 },
      false,
      painted,
      null,
      true,
    )
    expect(two).toBe(
      "References attached: 1 reference image of Ricardo, 2 reference images of the Landing and the channel's style picture.",
    )
  })

  it('names only the style picture when it is the sole reference', () => {
    expect(referenceSentences([], null, false, painted, null, true)).toEqual([
      "References attached: the channel's style picture.",
    ])
    expect(referenceSentences([], null, false, painted, null, false)).toEqual([])
  })

  it('puts the style sentence in its own paragraph before the closing line', () => {
    const text = assembleStillPrompt({ ...base, imageLook: paintedWithPicture, styleTravels: true })
    const paragraphs = text.split('\n\n')
    expect(paragraphs[paragraphs.length - 2]).toBe(STYLE_PICTURE_SENTENCE)
    expect(paragraphs[paragraphs.length - 1]).toMatch(
      new RegExp(`^${DEFAULT_PAINTED_STYLE_LINE.slice(0, 20)}`),
    )
    expect(paragraphs).toContain("References attached: the channel's style picture.")
  })

  it('leaves the prompt as it was when the picture does not travel', () => {
    expect(assembleStillPrompt({ ...base, imageLook: paintedWithPicture })).toBe(
      assembleStillPrompt({ ...base, imageLook: painted }),
    )
    expect(assembleStillPrompt({ ...base, imageLook: paintedWithPicture })).not.toContain(
      STYLE_PICTURE_SENTENCE,
    )
  })

  it('puts the style sentence before the references in a portrait, closing line last', () => {
    const text = assembleStillPrompt({
      ...base,
      kind: 'portrait',
      people: [{ name: 'Ricardo', photos: 1 }],
      imageLook: paintedWithPicture,
      styleTravels: true,
    })
    const paragraphs = text.split('\n\n')
    const at = paragraphs.indexOf(STYLE_PICTURE_SENTENCE)
    expect(at).toBeGreaterThan(0)
    expect(paragraphs[at + 1]).toMatch(/^References attached:/)
    const closing = paragraphs[paragraphs.length - 1]
    expect(closing).not.toContain('even flat light')
    expect(closing).toContain("light, colour and finish as in the channel's style picture,")
    expect(closing).toContain('plain neutral background')
  })

  it('leaves the painted portrait line unchanged without a picture', () => {
    const text = assembleStillPrompt({ ...base, kind: 'portrait', imageLook: painted })
    expect(text).toContain('even flat light, plain neutral background')
  })

  it('plans the style reference only for a painting with a picture and a style budget', () => {
    const budgets = { characters: 3, objects: 2, styles: 1 }
    expect(planStillReferences([], null, budgets, undefined, paintedWithPicture).style).toBe(true)
    expect(
      planStillReferences([], null, { ...budgets, styles: 0 }, undefined, paintedWithPicture).style,
    ).toBe(false)
    expect(planStillReferences([], null, budgets, undefined, painted).style).toBe(false)
    expect(planStillReferences([], null, budgets, undefined, { medium: 'photograph' }).style).toBe(
      false,
    )
    expect(planStillReferences([], null, budgets).style).toBe(false)
  })

  it('caps the style budget at one', () => {
    expect(referenceBudgets({ characters: 4, objects: 10, styles: 3 }).styles).toBe(1)
    expect(referenceBudgets({ characters: 4, objects: 10, styles: 0 }).styles).toBe(0)
  })
})
