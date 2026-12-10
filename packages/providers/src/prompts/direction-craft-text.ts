import type { BibleInUse, ChannelBible } from '@boom-busters/schemas'
import { channelRulesBlock, literalBibleText } from './bible'
import { DIRECTION_CRAFT, DIRECTION_PEOPLE_INVENTED } from './direction-craft'
import {
  applySwaps,
  CRAFT_INVENTED_PEOPLE_PAINTING_SWAPS,
  CRAFT_PAINTING_SWAPS,
  CRAFT_REAL_PEOPLE_PAINTING_SWAPS,
} from './medium-swaps'

/** Where direction-craft.md puts the channel's visual register: one line that stands for its whole bullet. */
const REGISTER_TOKEN = '- {{visualRegister}}\n'

/** The widest a wrapped line of the Register bullet may be, its `- ` or indent included. */
const REGISTER_WIDTH = 75

/**
 * The Register bullet of the house look, as direction-craft.md prints it: the
 * stored `visualRegister` is one line, the markdown wraps its bullet at 75
 * characters with a two-space indent on the continuation lines. A greedy wrap
 * reproduces the first channel's bullet byte for byte (the lift fixtures hold
 * it). An empty register has no bullet at all.
 */
export function registerBullet(visualRegister: string): string {
  const words = visualRegister.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''
  const lines: string[] = []
  let line = '- Register:'
  for (const word of words) {
    if (line.length + 1 + word.length > REGISTER_WIDTH) {
      lines.push(line)
      line = `  ${word}`
    } else {
      line += ` ${word}`
    }
  }
  lines.push(line)
  return `${lines.join('\n')}\n`
}

/**
 * The craft text with this channel's register in it. Its example slots are
 * left for the caller's one `fillSlots` over the composed prompt; the register
 * is owner-typed, so it goes in protected from that pass.
 */
export function directionCraft(bible: ChannelBible): string {
  return paintingCraft(peopleSection(DIRECTION_CRAFT, bible), bible).replace(REGISTER_TOKEN, () =>
    literalBibleText(registerBullet(bible.visualRegister)),
  )
}

/**
 * The painted medium's wording over the craft, after the people pass so the
 * two compose. Runs before the register is put in, which is owner-typed text.
 * A photograph channel's craft is returned untouched.
 */
function paintingCraft(craft: string, bible: ChannelBible): string {
  if (bible.medium !== 'painting') return craft
  const people =
    bible.castMode === 'invented'
      ? CRAFT_INVENTED_PEOPLE_PAINTING_SWAPS
      : CRAFT_REAL_PEOPLE_PAINTING_SWAPS
  return applySwaps(
    applySwaps(craft, CRAFT_PAINTING_SWAPS, 'direction craft'),
    people,
    'direction craft',
  )
}

const PEOPLE_HEADING = '## People\n'
const PRE_FLIGHT_HEADING = '## Pre-flight'

/**
 * The craft with its `## People` section (up to the Pre-flight heading)
 * replaced by the invented-cast one when the channel's recurring people are
 * invented characters. Real mode returns the text untouched.
 */
function peopleSection(craft: string, bible: ChannelBible): string {
  if (bible.castMode !== 'invented') return craft
  const start = craft.indexOf(PEOPLE_HEADING)
  const end = craft.indexOf(PRE_FLIGHT_HEADING)
  if (start < 0 || end < start) throw new Error('direction craft: People section not found')
  return inventedLines(craft.slice(0, start) + DIRECTION_PEOPLE_INVENTED + '\n' + craft.slice(end))
}

/**
 * Real-mode lines that tell the director to show a named person by likeness,
 * each with its invented-mode wording. Exact text: a swap that finds nothing
 * throws, so an edit to direction-craft.md can never silently leave a
 * contradiction of the invented People section in the prompt.
 */
const INVENTED_LINE_SWAPS: readonly (readonly [string, string])[] = [
  [
    'the person doing what the sentence says they did.',
    'a character or the evidence carrying what the sentence says, never a likeness of a real person.',
  ],
  [
    'A sentence that names a person or a place shows that person\n  or that place.',
    'A sentence that names a real person shows their apparatus, room, paper\n  or result, or a character living it; a sentence that names a place shows\n  that place.',
  ],
  [
    'a sentence that names a person or a place shows\n  that person or that place.',
    'a sentence that names a real person shows their apparatus, room, paper\n  or result, or a character living it; a sentence that names a place shows\n  that place.',
  ],
  [
    '- Add the full name and role of any person shown, and their identity\n  string ONLY when no photograph of them exists; where one does, the\n  photograph is the likeness and the identity string stays out of the\n  prompt.\n',
    '- Name a character shown by first name and role. Never add a physical\n  description of them; their portrait is the likeness.\n',
  ],
  [
    '- Every prompt showing a real person names them in full and lists them in\n  "depicts" by name alone, no role after it. It carries their identity\n  string only where no photograph of them exists; a photographed person\'s\n  prompt carries no physical description of them at all.\n',
    '- No prompt shows a real person, and none lists one in "depicts". A prompt\n  showing a character names them by first name and lists them in "depicts"\n  by name alone, no role after it; it carries no physical description of\n  them at all.\n',
  ],
]

function inventedLines(craft: string): string {
  let out = craft
  for (const [from, to] of INVENTED_LINE_SWAPS) {
    if (!out.includes(from)) {
      throw new Error(`direction craft: invented-mode swap source missing: ${from.slice(0, 50)}`)
    }
    out = out.replace(from, () => to)
  }
  return out
}

/** The channel's own direction rules, protected so `fillSlots` leaves their text as typed. */
export function directionRules(inUse: BibleInUse): string {
  return literalBibleText(channelRulesBlock(inUse.bible, 'direction'))
}
