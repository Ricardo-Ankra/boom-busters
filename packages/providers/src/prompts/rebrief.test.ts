import { AnswerDeclined, ShotBriefSchema, FIRST_CHANNEL_IN_USE } from '@boom-busters/schemas'
import type { ShotBrief } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { mockDirectorsBook } from './direction'
import { buildRebriefRequest, mockRebriefedBrief, parseRebriefedBrief } from './rebrief'
import { buildRetypeRequest } from './retype'
import { peopleRules, SCENE_ONLY_PROMPT } from './shotlist'

const stock: ShotBrief = {
  type: 'stock',
  coversText: 'By June, the auditors could not find the money.',
  description: 'Deserted open-plan office at dusk.',
  motion: { kind: 'static' },
  transition: 'cut',
  query: 'empty office dusk',
  rejectionCriteria: ['no watermarks'],
}

describe('buildRebriefRequest', () => {
  const request = buildRebriefRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Wirecard',
    brief: stock,
    guidance: 'Something with people in it, not another empty room.',
    direction: mockDirectorsBook({ caseTitle: 'Wirecard', chapterCount: 1 }),
  })

  it('asks for a different idea in the same format, on the shot-list task', () => {
    expect(request.task).toBe('shotlist')
    expect(request.system).toContain('DIFFERENT')
    // The format is not in question, so the prompt names the one it must keep.
    expect(request.system).toContain('"stock"')
    expect(request.system).toContain('# Direction craft')
  })

  it('carries the steer and the current brief, with the book in the prefix', () => {
    expect(request.cacheablePrefixMessages).toBe(1)
    expect(request.messages[0]?.content).toContain("Director's book:")
    expect(request.messages[1]?.content).toContain('empty office dusk')
    // The steer goes last, nearest the answer, so it is the thing the model
    // reads immediately before writing.
    expect(request.messages[request.messages.length - 1]?.content).toContain(
      'not another empty room',
    )
  })

  it('still asks without a steer, because "give me another" is an instruction', () => {
    const bare = buildRebriefRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      brief: stock,
      direction: null,
    })
    expect(bare.system).toContain('DIFFERENT')
    expect(bare.messages.some((message) => message.content.includes('producer'))).toBe(false)
  })

  it('offers no "pan": the renderer cannot do one', () => {
    expect(request.system).not.toContain('{"kind": "pan"')
    expect(request.system).toContain('Never "pan"')
  })
})

// Decision 276: "Emad Mostaque in the Stability AI Boardroom" as a steer came
// back with no "set", because the redraft neither asked for one nor knew the
// room was a set, so the room's plates never travelled.
describe('buildRebriefRequest for a still', () => {
  const still: ShotBrief = {
    type: 'still',
    coversText: 'Emad Mostaque faced the board alone.',
    description: 'Mostaque at a desk.',
    shotSize: 'medium',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'Emad Mostaque, founder, the person in the reference photo, at a desk.',
    depicts: ['Emad Mostaque'],
  }
  const references = {
    photographed: ['Emad Mostaque'],
    sets: [
      {
        name: 'Stability AI Boardroom',
        look: 'a long glass table',
        layout: 'North wall: a screen',
      },
    ],
  }
  const request = buildRebriefRequest({
    bible: FIRST_CHANNEL_IN_USE,
    caseTitle: 'Stability AI',
    brief: still,
    guidance: 'Emad Mostaque in the Stability AI Boardroom',
    direction: null,
    ...references,
  })

  it('lists the photographed cast and the sets by their inventories alone (decision 287)', () => {
    const prefix = request.messages[0]!.content
    expect(prefix).toContain('Photographed')
    expect(prefix).toContain('- Emad Mostaque')
    expect(prefix).toContain('- Stability AI Boardroom\n  North wall: a screen')
    expect(prefix).not.toContain('a long glass table')
  })

  it("asks for depicts, set and camera under the planner's people and set rules", () => {
    expect(request.system).toContain('"depicts"?:')
    expect(request.system).toContain('"set"?: the exact name of one set')
    expect(request.system).toContain('"camera"?:')
    expect(request.system).toContain(peopleRules(FIRST_CHANNEL_IN_USE))
    expect(request.system).toContain(
      'Sets: when the sentence puts us in one of the rooms listed above',
    )
    expect(request.system).not.toContain('Do not name or describe a real')
  })

  // Final review: the rebrief called the stored prompt "the full
  // text-to-image prompt", contradicting the planner and the bible — the
  // prompt is the scene alone, the same sentence `fieldRule` shares.
  it('calls "prompt" the scene alone, the same sentence the planner uses', () => {
    expect(request.system).not.toContain('full text-to-image prompt')
    expect(request.system).toContain(SCENE_ONLY_PROMPT)
  })

  it('offers no set when the film holds none', () => {
    const plain = buildRebriefRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Stability AI',
      brief: still,
      direction: null,
      photographed: ['Emad Mostaque'],
    })
    expect(plain.system).toContain('"depicts"?:')
    expect(plain.system).not.toContain('"set"?:')
    expect(plain.system).not.toContain('Sets:')
  })

  it('keeps the cast and sets out of a stock redraft', () => {
    const stockRequest = buildRebriefRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      brief: stock,
      direction: null,
      ...references,
    })
    expect(stockRequest.messages[0]!.content).not.toContain('Photographed')
    expect(stockRequest.system).not.toContain('"set"?:')
  })

  it('states the field rule first, with the set clause (decision 287 follow-up, task 10a)', () => {
    const normalised = request.system.replace(/\s+/g, ' ')
    expect(normalised).toContain(
      'a sentence that names a person shows that person and lists them in "depicts"',
    )
    expect(normalised).toContain('names it in "set"')
    // "first" means before PEOPLE_RULES, which this same shape carries too.
    const fieldRuleAt = request.system.indexOf('Read "coversText" before anything else')
    const peopleRulesAt = request.system.indexOf('People come in three kinds and they never mix')
    expect(fieldRuleAt).toBeGreaterThan(-1)
    expect(peopleRulesAt).toBeGreaterThan(-1)
    expect(fieldRuleAt).toBeLessThan(peopleRulesAt)
  })

  it('keeps the set and camera a new idea names', () => {
    const answer = JSON.stringify({
      brief: {
        ...still,
        prompt:
          'Emad Mostaque, founder, the person in the reference photo, in the Stability AI Boardroom.',
        set: 'Stability AI Boardroom',
        camera: { facing: 'north', position: 'the south doorway, standing height', lens: '35mm' },
      },
    })
    const parsed = parseRebriefedBrief(answer, still as Parameters<typeof parseRebriefedBrief>[1])
    expect(parsed).toMatchObject({
      set: 'Stability AI Boardroom',
      depicts: ['Emad Mostaque'],
      camera: { facing: 'north' },
    })
  })
})

describe('parseRebriefedBrief', () => {
  it('accepts a new idea that keeps the sentence and the format', () => {
    const next = mockRebriefedBrief(stock)
    const parsed = parseRebriefedBrief(JSON.stringify({ brief: next }), stock)
    expect(parsed.type).toBe('stock')
    expect(parsed.coversText).toBe(stock.coversText)
    expect(parsed.description).not.toBe(stock.description)
    expect(ShotBriefSchema.parse(parsed)).toBeTruthy()
  })

  it('refuses a draft that changed the format', () => {
    const wrong = { ...mockRebriefedBrief(stock), type: 'still', prompt: 'A room.' }
    expect(() => parseRebriefedBrief(JSON.stringify({ brief: wrong }), stock)).toThrow(/format/i)
  })

  it('refuses a draft that changed the sentence it covers', () => {
    const wrong = { ...mockRebriefedBrief(stock), coversText: 'Something else entirely.' }
    expect(() => parseRebriefedBrief(JSON.stringify({ brief: wrong }), stock)).toThrow(/covers/i)
  })

  it('passes the model’s own refusal through as a refusal, not a crash', () => {
    expect(() =>
      parseRebriefedBrief(JSON.stringify({ error: 'This beat has only one honest image.' }), stock),
    ).toThrow(/only one honest image/)
  })
})

describe('the chart-kind rules (decision 259)', () => {
  it('tells the re-brief path what each kind is for, and how to split two units', () => {
    const request = buildRetypeRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'Wirecard',
      brief: stock,
      targetType: 'chart',
      claims: [
        { id: '01HQ00000000000000000000AA', text: 'x', sourceUrl: null, confidence: 'sourced' },
      ],
    })
    // The gap that made every chart a bar: the shape listed five kinds and
    // never said which was for what.
    expect(request.system).toContain('"line" for a value moving through time')
    expect(request.system).toContain('because it is the safe choice')
    expect(request.system).toContain('"axis": "left"')
  })
})

describe('a deliberate decline (decision 293)', () => {
  it("throws the model's own reason as a decline, which the answer helper takes as final", () => {
    const declining = () =>
      parseRebriefedBrief(JSON.stringify({ error: 'This beat has only one honest image.' }), stock)
    expect(declining).toThrow(AnswerDeclined)
    expect(declining).toThrow(/^This beat has only one honest image\.$/)
  })
})

describe('a rebriefed still and the channel character', () => {
  const invented = {
    ...FIRST_CHANNEL_IN_USE,
    bible: { ...FIRST_CHANNEL_IN_USE.bible, castMode: 'invented' as const },
  }
  const still: ShotBrief = {
    type: 'still',
    coversText: 'You open the door.',
    description: 'A hand on a door.',
    shotSize: 'medium',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'A hand on a door handle.',
  }
  const base = { bible: invented, caseTitle: 'Stanford', brief: still, direction: null }
  const rule =
    'Show Mara only where the sentence addresses or describes the viewer; shots about other people, rooms, apparatus, a metaphor without a person, graphics and archive do not carry them.'

  it('carries the you-only rule when a protagonist is given', () => {
    expect(buildRebriefRequest({ ...base, protagonist: 'Mara' }).system).toContain(rule)
  })

  it('is byte for byte unchanged without a protagonist', () => {
    expect(buildRebriefRequest(base)).toEqual(
      buildRebriefRequest({ ...base, protagonist: undefined }),
    )
    expect(buildRebriefRequest(base).system).not.toContain('addresses or describes the viewer')
  })

  it('may show a real person the owner cast, and nobody else real (decision 589)', () => {
    const direction = {
      ...mockDirectorsBook({ caseTitle: 'Stanford', chapterCount: 1 }),
      principals: [
        {
          name: 'Thomas Gilovich',
          role: 'psychologist',
          depiction: 'archival-only' as const,
          identityString: 'A man of about 45.',
          guardrail: 'None.',
        },
      ],
    }
    const exception = 'for these names only: Thomas Gilovich.'
    expect(
      buildRebriefRequest({ ...base, direction, photographed: ['Thomas Gilovich'] }).system,
    ).toContain(exception)
    expect(buildRebriefRequest({ ...base, direction }).system).not.toContain(exception)
  })

  it('does not apply to a stock brief or a real-cast channel', () => {
    expect(
      buildRebriefRequest({ ...base, brief: stock, protagonist: 'Mara' }).system,
    ).not.toContain(rule)
    expect(
      buildRebriefRequest({ ...base, bible: FIRST_CHANNEL_IN_USE, protagonist: 'Mara' }).system,
    ).not.toContain(rule)
  })
})

describe('a still rebrief and the occupants rules', () => {
  const still: ShotBrief = {
    type: 'still',
    coversText: 'The family sat down to eat.',
    description: 'A table.',
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    prompt: 'A family at a table.',
  }
  const build = (sets: { name: string; look: string; occupants?: string }[] | undefined) =>
    buildRebriefRequest({
      bible: FIRST_CHANNEL_IN_USE,
      caseTitle: 'c',
      brief: still,
      direction: null,
      ...(sets ? { sets } : {}),
    })

  it('offers the occupants field and keeps it, only when sets exist', () => {
    const withSets = build([{ name: 'Kitchen', look: 'x', occupants: 'the father: 50s' }]).system
    expect(withSets).toContain('"occupants"?: true when the set\'s occupants are in the shot')
    expect(withSets).toContain('"depicts", "set", "camera" and "occupants"')
    expect(build(undefined).system).not.toContain('"occupants"')
  })

  it('carries the group framing rule with or without sets', () => {
    for (const system of [
      build(undefined).system,
      build([{ name: 'Kitchen', look: 'x' }]).system,
    ]) {
      expect(system).toContain('at most 3 cast members')
    }
  })
})
