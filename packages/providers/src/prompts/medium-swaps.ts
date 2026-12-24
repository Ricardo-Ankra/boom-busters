import { LENS_FIGURE_PATTERN, PAINTING_BANNED_WORDS, type Medium } from '@boom-busters/schemas'
import { BANNED_PROMPT_WORDS, stripBannedWords } from './direction-craft'

/** An exact-text swap: the photography wording, and what a painted channel reads instead. */
export type Swap = readonly [from: string, to: string]

/**
 * Apply every swap to `text`, in order. A source that is missing throws, so an
 * edit to the prompt text can never silently leave photography wording in a
 * painted channel's prompt (the `INVENTED_LINE_SWAPS` pattern).
 */
export function applySwaps(text: string, swaps: readonly Swap[], label: string): string {
  let out = text
  for (const [from, to] of swaps) {
    if (!out.includes(from)) {
      throw new Error(`${label}: painting swap source missing: ${from.slice(0, 50)}`)
    }
    out = out.replace(from, () => to)
  }
  return out
}

/** The text with the swaps applied when the medium is painting; photograph returns it untouched. */
export function forMedium(
  medium: Medium,
  text: string,
  swaps: readonly Swap[],
  label: string,
): string {
  return medium === 'painting' ? applySwaps(text, swaps, label) : text
}

/** Words a painted channel's prompts may not carry; the list lives with the finding that checks it. */
export { PAINTING_BANNED_WORDS }

/** Whole-word forms the painted strip removes. "mm" is a pattern below, never a bare token. */
const PAINTING_STRIP_WORDS: readonly string[] = [
  ...BANNED_PROMPT_WORDS,
  'photographs',
  'photograph',
  'photos',
  'photo',
  'photographic',
  'lens',
  'bokeh',
  'depth of field',
  'film still',
]

/**
 * A prompt with the house banned words removed and, for a painting, the
 * photography words too: lens figures ("35mm", "85 mm lens") as a pattern so
 * "mm" never eats part of a word ("comma", "summary"), then the whole words.
 * A photograph prompt goes through `stripBannedWords` exactly as before.
 */
export function stripBannedWordsFor(text: string, medium: Medium): string {
  if (medium !== 'painting') return stripBannedWords(text)
  const lensFigure = new RegExp(`${LENS_FIGURE_PATTERN.source}(\\s+lens\\b)?`, 'gi')
  return stripBannedWords(text.replace(lensFigure, ' '), PAINTING_STRIP_WORDS)
}

/** The banned list for a channel's medium: the house list, and for a painting the painted extension too. */
export function bannedWordsFor(medium: Medium): readonly string[] {
  return medium === 'painting'
    ? [...BANNED_PROMPT_WORDS, ...PAINTING_BANNED_WORDS]
    : BANNED_PROMPT_WORDS
}

/**
 * How a painted film shows a memory (decision 573). The rule names no example
 * on purpose: the line it replaced offered "a memory glowing on the ceiling",
 * and the planner copied it, so one film drew six people as ghosts in windows.
 */
export const WHOLE_MEMORY_RULE =
  'A memory, or a scene someone imagines, is painted as that moment itself: it fills the whole frame, in the place it happens, with its own light and time of day, and everyone in it is solid. The narration says it is remembered, so the prompt describes the moment and never calls it a memory. The person thinking back is a different still. Never put it inside another scene (in a window, a mirror, a screen, a picture frame or the air), and never paint a person faint, glowing, see-through or as a reflection, unless the sentence is about a reflection.'

/**
 * direction-craft.md for a painted channel. Every source sits in both cast
 * modes' text (the people pass runs first and leaves these lines alone).
 * Left as they are, on purpose: the lines about cast reference photographs of
 * real people and archival uploads, which ARE photographs.
 */
export const CRAFT_PAINTING_SWAPS: readonly Swap[] = [
  [
    'Charts and maps carry facts better than another photograph.',
    'Charts and maps carry facts better than another picture.',
  ],
  [
    'Stills and stock alternate; they do not cluster. Two AI stills in a row\n  is the ceiling.',
    'Stock is not offered on this channel, so stills carry the film: vary the\n  shot size, the viewpoint and the subject from one still to the next.',
  ],
  [
    'and the producer holds\n  photographs of it and a room inventory',
    'and the producer holds\n  painted views of it and a room inventory',
  ],
  [
    'Every still in a set is a new photograph from its own camera.',
    'Every still in a set is a new painting from its own viewpoint.',
  ],
  [
    'which way it faces and the lens, never by an angle name.',
    'which way it faces and how much the frame holds, never by an angle name.',
  ],
  [
    'One photographable moment. Not a montage, not a concept, not "the fall',
    `One paintable moment. ${WHOLE_MEMORY_RULE} An inner state may be shown as ONE visual metaphor made from the scene's own solid things, its light or the distance between people, never a collage or a split frame. Not a concept, not "the fall`,
  ],
  [
    'Nothing is added to make a frame look lived in: the house\n  photograph already asks for real use and wear.',
    'Nothing is added to make a frame look lived in.',
  ],
  [
    'then lens and camera height. Lead with the subject;',
    'then the viewpoint and its height. Lead with the subject;',
  ],
  [
    "- Name the lens: 24mm for a wide that breathes, 35mm for a documentary\n  medium, 50mm for a close human scale, 85mm for a portrait, 100mm macro\n  for texture. Name the camera's height as well: eye level, seated, low\n  to the floor, overhead. On a shot in a set both go in the camera, never\n  in the prompt.",
    '- Name the viewpoint and how much the frame holds: wide, medium, close or\n  detail. Name the height as well: eye level, seated, low to the floor,\n  overhead. No millimetres and no camera brands. On a shot in a set both go\n  in the camera, never in the prompt.',
  ],
  [
    'hyperrealistic, photorealistic. Banned too:',
    `hyperrealistic, photorealistic, ${PAINTING_BANNED_WORDS.join(', ')}. Banned too:`,
  ],
  [
    'what each reference photograph is for, and the\nhouse photograph line. Never write a photograph line,',
    'what each reference image is for, and the\nhouse medium line. Never write a medium line,',
  ],
  [
    'lens and proximity words\n  ("close-up", "35mm", "wide angle")',
    'proximity words\n  ("close-up", "wide angle")',
  ],
  ['shot size, lens\n  and ONE camera move', 'shot size, viewpoint\n  and ONE camera move'],
  [
    'A person is photographed in the room, never pasted',
    'A person is shown in the room, never pasted',
  ],
]

/** Real-cast People section only: the invented one has no identity-string paragraph. */
export const CRAFT_REAL_PEOPLE_PAINTING_SWAPS: readonly Swap[] = [
  [
    'does not need\n  to have been photographed to be shown.',
    'does not need\n  to have been recorded to be shown.',
  ],
  ['a photographic description of that person as press', 'a description of that person as press'],
]

/** Invented-cast People section only: its characters are painted, so their reference is a portrait. */
export const CRAFT_INVENTED_PEOPLE_PAINTING_SWAPS: readonly Swap[] = [
  ['photograph is theirs. The prompt varies', 'portrait is theirs. The prompt varies'],
]

/** The Director's Book rules, which both cast modes' text carry. */
export const BOOK_PAINTING_SWAPS: readonly Swap[] = [
  [
    "A chapter's key image is one photographable moment at the chapter's turn,",
    "A chapter's key image is one paintable moment at the chapter's turn,",
  ],
]

/**
 * The shot list's planning rules. The `stock` shape is dropped by
 * `slotShapes` itself in painting mode, and the rules gain the line that
 * refuses it.
 */
export const SHOTLIST_PAINTING_SWAPS: readonly Swap[] = [
  [
    'these carry the story better than another stock shot.',
    'these carry the story better than another still.',
  ],
  ['put it in a stock or still\n  slot instead.', 'put it in a still\n  slot instead.'],
  [
    '- "stock" queries are 2-5 concrete words; "rejectionCriteria" names what would\n  make a result unusable (watermarks, wrong era, modern tech in a period\n  segment, identifiable faces).\n',
    '',
  ],
  [
    'then lens and camera height\n  (a still that names a set is the exception: its lens and camera height go in "camera" instead).',
    'then the viewpoint and its height\n  (a still that names a set is the exception: its viewpoint and height go in "camera" instead).',
  ],
]

/** The rules of "how a still is put in a set", for the shot list and a rebrief alike. */
export const SET_RULES_PAINTING_SWAPS: readonly Swap[] = [
  [
    '"lens" is the lens ("35mm", "85mm, shallow\n  focus").',
    '"lens" is how much the frame holds ("wide", "close", "detail").',
  ],
]

/** The "prompt is the scene alone" sentence, shared by the shot list and a rebrief. */
export const SCENE_ONLY_PAINTING_SWAPS: readonly Swap[] = [
  ['and the house photograph line;', 'and the house medium line;'],
]

/** The people rules of the shot list and a rebrief: a painted likeness is a reference image. */
export const PEOPLE_RULES_PAINTING_SWAPS: readonly Swap[] = [
  ['The photograph is the likeness.', 'The reference image is the likeness.'],
]
