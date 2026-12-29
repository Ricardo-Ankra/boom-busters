import { z } from 'zod'
import { nameMatches } from './cast'
import type { CastMode } from './channels'
import { parseOccupants } from './sets'
import type { ShotBrief, StillBrief } from './visuals'

/**
 * The Director's Book (decision 252): the per-film layer of visual direction.
 *
 * The House Visual Bible (`providers/prompts/direction-craft.md`) is fixed and
 * decides everything that does not change between films: the register, the
 * shot grammar, the people rules. This document decides only what
 * legitimately varies for one film, and every chapter's shot-list call
 * receives it rendered as prose in the cacheable prefix, so eight chapters
 * planned by eight separate calls still read as one film.
 */

export const DEPICTIONS = ['likeness', 'anonymous', 'archival-only'] as const
export const DepictionSchema = z.enum(DEPICTIONS)
export type Depiction = z.infer<typeof DepictionSchema>

export const SHOT_FAMILIES = ['environment', 'document', 'human', 'data', 'map', 'object'] as const
export const ShotFamilySchema = z.enum(SHOT_FAMILIES)
export type ShotFamily = z.infer<typeof ShotFamilySchema>

/**
 * The book's limits (decision 292): one source for the schema, the prompt
 * that states them and the repair that trims to them.
 */
export const BOOK_TEXT_MAX = 600
export const BOOK_ERA_LOCKS_MAX = 6
export const BOOK_MOTIFS = 3
export const BOOK_LIST_MAX = 12

const line = z.string().trim().min(1).max(BOOK_TEXT_MAX)

export const PrincipalSchema = z.object({
  name: line,
  role: line,
  depiction: DepictionSchema,
  /** Pasted verbatim into every prompt that shows this person. */
  identityString: line,
  /** The per-person depiction rule, specific to what the claims establish. */
  guardrail: line,
})
export type Principal = z.infer<typeof PrincipalSchema>

/** People who belong to one room, held on its set (decision 549): a family at its table. */
export const BOOK_OCCUPANTS_MAX = 4

/** An invented stand-in the film follows (a viewer proxy, never a real person). */
export const BOOK_CHARACTERS_MAX = 8
/**
 * The cap when the channel's recurring character is cast (decision 544): it
 * does not count, so a film keeps its full cast of its own beside it.
 */
export const BOOK_CHARACTERS_WITH_PROTAGONIST_MAX = BOOK_CHARACTERS_MAX + 1

export const OccupantSchema = z.object({
  label: line,
  look: line,
})
export type Occupant = z.infer<typeof OccupantSchema>

export const CharacterSchema = z.object({
  name: line,
  role: line,
  /** Pasted verbatim into every prompt that shows this character. */
  identityString: line,
  guardrail: line,
})
export type Character = z.infer<typeof CharacterSchema>

export const ChapterDirectionSchema = z.object({
  /** 1-based position in the script, the numbering the prompt shows the model. */
  chapter: z.number().int().min(1),
  dominantShotFamily: ShotFamilySchema,
  moodShift: line,
  keyImage: line,
})
export type ChapterDirection = z.infer<typeof ChapterDirectionSchema>

export const DirectorsBookSchema = z.object({
  visualThesis: line,
  eraLocks: z
    .array(z.object({ span: line, rules: line }))
    .min(1)
    .max(BOOK_ERA_LOCKS_MAX),
  palette: z.object({
    accent: line,
    temperature: z.enum(['cold', 'neutral', 'warm']),
    note: line,
  }),
  motifs: z.array(line).length(BOOK_MOTIFS, 'a film has exactly three motifs'),
  anchorObject: line,
  neverShow: z.array(line).max(BOOK_LIST_MAX),
  principals: z.array(PrincipalSchema).max(BOOK_LIST_MAX),
  characters: z.array(CharacterSchema).max(BOOK_CHARACTERS_WITH_PROTAGONIST_MAX).default([]),
  locations: z
    .array(
      z.object({
        name: line,
        look: line,
        occupants: z.array(OccupantSchema).max(BOOK_OCCUPANTS_MAX).default([]),
      }),
    )
    .max(BOOK_LIST_MAX),
  chapters: z.array(ChapterDirectionSchema).min(1),
  finalImage: line,
})
export type DirectorsBook = z.infer<typeof DirectorsBookSchema>

/**
 * The book as prose sections, for the shot-list prompt's cacheable prefix.
 *
 * `sets`: the film's set names (decision 287), so a location that is also a
 * set is not listed twice: the set rules and its inventory already carry it,
 * and a prompt reading its look a second time under "Locations" argued with
 * the plates it was handed.
 */
export function renderDirectorsBook(
  book: DirectorsBook,
  options?: { sets?: readonly string[] },
): string {
  const setNames = new Set((options?.sets ?? []).map((name) => name.trim().toLowerCase()))
  const lines: string[] = [
    `Visual thesis: ${book.visualThesis}`,
    `Era locks: ${book.eraLocks.map((lock) => `${lock.span}: ${lock.rules}`).join(' | ')}`,
    // Light, not colour (decision 287): the compositor grades; hex codes in
    // a prompt became red props.
    `Light: this film's light runs ${book.palette.temperature}.`,
    `Motifs: ${book.motifs.join('; ')}`,
    `Anchor object: ${book.anchorObject}`,
  ]
  if (book.neverShow.length > 0) lines.push(`Never show: ${book.neverShow.join('; ')}`)
  if (book.principals.length > 0) {
    lines.push('Principals:')
    for (const person of book.principals) {
      lines.push(
        `- ${person.name} (${person.depiction}), ${person.role}. Identity: ${person.identityString}. ` +
          `Guardrail: ${person.guardrail}`,
      )
    }
  }
  if (book.characters.length > 0) {
    lines.push('Characters:')
    for (const character of book.characters) {
      lines.push(
        `- ${character.name}, ${character.role}. Look: ${character.identityString}. ` +
          `Guardrail: ${character.guardrail}`,
      )
    }
  }
  const places = book.locations.filter((place) => !setNames.has(place.name.trim().toLowerCase()))
  if (places.length > 0) {
    lines.push('Locations:')
    for (const place of places) lines.push(`- ${place.name}: ${place.look}`)
  }
  lines.push('Chapters:')
  for (const chapter of book.chapters) {
    lines.push(
      `- Chapter ${chapter.chapter}: leans towards ${chapter.dominantShotFamily} shots; ` +
        `${chapter.moodShift}; ` +
        `key image: ${chapter.keyImage}`,
    )
  }
  lines.push(`Final image: ${book.finalImage}`)
  return lines.join('\n')
}

export interface WarnableSlot {
  brief: ShotBrief
  /**
   * The chapter this slot belongs to, in the words a note should use
   * ("chapter 3"). Groups the motif count; absent, the whole list is one
   * chapter.
   */
  chapter?: string | undefined
}

/**
 * The fields of a brief the craft rules read (decision 271). Narrow on
 * purpose, so the same rules run over a planned brief straight from the
 * model and a stored brief from the database.
 */
export interface FindingBrief {
  type: string
  shotSize?: string | undefined
  coversText: string
  description?: string | undefined
  prompt?: string | undefined
  query?: string | undefined
  depicts?: readonly string[] | undefined
  set?: string | undefined
  /** Where the camera stands in `set` (decision 275). */
  camera?: { facing: string; position: string } | undefined
  /** The shot shows its set's occupants (the planner's flag). */
  occupants?: boolean | undefined
}

export interface FindingSlot {
  brief: FindingBrief
  /** The chapter this slot belongs to, as a note says it ("chapter 3"). */
  chapter?: string | undefined
  /**
   * The slot shows another slot's picture (a reuse link). It carries no
   * finding: its picture is another slot's, so rewriting its words changes
   * nothing on screen, and retyping it would break the rule every retype
   * action enforces (`linkedSlotRefusal`). It still counts toward size runs
   * and set runs, because its picture is on screen.
   */
  linked?: boolean | undefined
}

/**
 * The head noun of a motif as a whole-word pattern that also takes the
 * plural (decision 260): "server racks" matches "rack" and "racks",
 * "reflections in dark glass" matches "glass" and "glasses". English noun
 * phrases are head-final, so the last word is the thing itself and the words
 * before it are modifiers a prompt may drop or vary. A heuristic, which is
 * why what it finds is a note and never a rejection.
 */
export function motifPattern(motif: string): RegExp | null {
  const words = motif.toLowerCase().match(/[a-z][a-z'-]*/g)
  const head = words ? words[words.length - 1] : undefined
  if (!head) return null
  const stem =
    head.endsWith('s') && !head.endsWith('ss') && head.length > 3 ? head.slice(0, -1) : head
  return new RegExp(`\\b${stem.replace(/[-']/g, '\\$&')}(?:s|es)?\\b`, 'i')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Whether `text` contains `phrase` as whole words, ignoring the width of the
 * whitespace between them and, unless asked otherwise, case (decision 271).
 * "Parker" is not in "Parkerton"; "data center" is in "the data  center".
 */
export function containsPhrase(
  text: string,
  phrase: string,
  options: { caseSensitive?: boolean } = {},
): boolean {
  const parts = phrase
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0)
  if (parts.length === 0) return false
  return new RegExp(
    `\\b${parts.map(escapeRegExp).join('\\s+')}\\b`,
    options.caseSensitive ? '' : 'i',
  ).test(text)
}

/**
 * Whether a phrase appears as a whole word that is not a possessive: "the
 * father's empty chair" shows a chair, not the father.
 */
function namesOutsidePossessive(text: string, phrase: string): boolean {
  const parts = phrase
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0)
  if (parts.length === 0) return false
  const pattern = new RegExp(`\\b${parts.map(escapeRegExp).join('\\s+')}\\b`, 'gi')
  for (const match of text.matchAll(pattern)) {
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 2)
    if (after !== "'s" && after !== '\u2019s') return true
  }
  return false
}

/** Name suffixes a surname sits in front of, as whole case-sensitive tokens. */
const NAME_SUFFIXES = new Set(['Jr.', 'Jr', 'Sr.', 'Sr', 'II', 'III', 'IV'])

/**
 * The word a sentence would use for a cast member: the last token of the
 * name, skipping a trailing suffix, so "Martin Luther King Jr." is "King".
 */
function surnameOf(name: string): string | undefined {
  const tokens = name.trim().split(/\s+/)
  while (tokens.length > 1 && NAME_SUFFIXES.has(tokens[tokens.length - 1]!)) tokens.pop()
  const last = tokens[tokens.length - 1]
  return last === undefined || last.length === 0 ? undefined : last
}

/** Set-name words too general to identify one room on their own. */
const GENERIC_SET_WORDS = new Set([
  'center',
  'centre',
  'room',
  'office',
  'building',
  'floor',
  'space',
  'area',
])

/**
 * The words a sentence would use for a set (decision 271): the name's last
 * word, or its last two when the last is too general to mean one room.
 * "Venture Capital Boardroom" is "boardroom"; "Cloud Computing Data Center" is
 * "data center", so "at the center of it" does not put a shot in the data
 * centre.
 */
export function setKeyNoun(name: string): string | null {
  const words = name.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? []
  const last = words[words.length - 1]
  if (last === undefined) return null
  const before = words[words.length - 2]
  return GENERIC_SET_WORDS.has(last) && before !== undefined ? `${before} ${last}` : last
}

/**
 * A brief's words with the book's era-lock lists taken out (decision 271).
 * The bible used to have every prompt paste the era lock verbatim, and an era
 * lock is a list of objects, so a motif noun inside it ("rack" in
 * "rack-mounted blade servers") counted as the motif in every still of the
 * film.
 */
function withoutEraLocks(text: string, eraLocks: readonly string[]): string {
  let out = text
  for (const rules of eraLocks) {
    const trimmed = rules.trim()
    if (trimmed.length > 0) out = out.replace(new RegExp(escapeRegExp(trimmed), 'gi'), ' ')
  }
  return out
}

/** The words of a brief a motif could hide in. Charts, maps and headlines have none. */
function motifText(brief: FindingBrief, eraLocks: readonly string[] = []): string | null {
  const words =
    brief.type === 'still' || brief.type === 'hero'
      ? `${brief.description ?? ''} ${brief.prompt ?? ''}`
      : brief.type === 'stock' || brief.type === 'archival'
        ? `${brief.description ?? ''} ${brief.query ?? ''}`
        : null
  return words === null ? null : withoutEraLocks(words, eraLocks)
}

/** The set a slot names, or null. Only picture briefs can name one. */
function slotSet(brief: FindingBrief): string | null {
  if (brief.type !== 'still' && brief.type !== 'hero') return null
  return brief.set?.trim() || null
}

/**
 * Whether a slot's own sentence puts it in this set (decision 271). A room
 * the sentence names is the right room however often it recurs, so this is
 * what separates a justified run of shots in one set from the "room on every
 * slot" mistake.
 */
function sentencePlacesIn(brief: FindingBrief, set: string): boolean {
  const key = setKeyNoun(set)
  return key !== null && containsPhrase(brief.coversText, key)
}

/** Briefs that are photographs of a kind, and so have a shot size a run can share. */
const PICTURE_TYPES = new Set(['still', 'hero', 'stock', 'archival'])

/**
 * The size a brief brings to a same-size run, or undefined when it breaks
 * one. A chart, map, headline or graphic is the "graphic" family and breaks a
 * run of photographs rather than joining one, whatever size it is tagged, and
 * so does a picture with no size.
 */
function runSize(brief: { type: string; shotSize?: string | undefined }): string | undefined {
  return PICTURE_TYPES.has(brief.type) ? brief.shotSize : undefined
}

/**
 * The cast members the book forgot (decision 253). A note for the plan
 * screen, never a rejection: the producer can redraft or add the principal
 * by hand, and a book that covers four of five people still plans four.
 */
export function castWarnings(
  book: {
    principals: readonly { name: string }[]
    characters?: readonly { name: string }[]
  } | null,
  castNames: readonly string[],
): string[] {
  if (!book) return []
  const named = new Set(
    [...book.principals, ...(book.characters ?? [])].map((person) =>
      person.name.trim().toLowerCase(),
    ),
  )
  return castNames
    .filter((name) => !named.has(name.trim().toLowerCase()))
    .map(
      (name) => `the book has no principal for ${name}; redraft the direction or add them by hand`,
    )
}

/**
 * A book written for a real cast, read under an invented-cast bible: the
 * project moved onto that bible after its book was drafted. Such a book has
 * no characters and draws the real people the claims name as likenesses,
 * which an invented film never does, so it is drafted again rather than
 * reused. An invented book names its characters and keeps every real person
 * archival-only; one the producer emptied of characters draws no likeness
 * either, so their edit is never thrown away.
 */
export function bookPredatesInventedCast(
  castMode: 'real' | 'invented' | undefined,
  book: {
    principals: readonly { depiction: string }[]
    characters?: readonly unknown[]
  } | null,
): boolean {
  if (castMode !== 'invented' || !book) return false
  return (
    (book.characters ?? []).length === 0 &&
    book.principals.some((person) => person.depiction === 'likeness')
  )
}

/**
 * References the producer holds that no brief calls on (the silent half of
 * decision 253 and 264).
 *
 * The whole reference system hangs on two optional fields the planner has to
 * volunteer: a still's `depicts` and its `set`. When they are absent
 * `generateStillCandidates` never even reads the cast or sets tables, so an
 * uploaded photograph conditions nothing and the still is generated plain.
 * Every existing note points the other way — the set-heavy finding fires when a
 * set is named too OFTEN, `castWarnings` when the book forgot a person — and a
 * film whose briefs name nothing at all drew no note of any kind. That is the
 * one case where the producer has paid for photographs and the run quietly
 * ignores them, which is exactly the case worth saying out loud.
 *
 * A note, never a rejection: a chapter of maps and charts legitimately names
 * nobody, and only the producer can tell that from a planner that forgot.
 */
export function referenceWarnings(
  slots: readonly WarnableSlot[],
  /** Cast members holding at least one photograph, by exact name. */
  photographed: readonly string[],
  /** Sets holding at least one plate, by exact name. */
  platedSets: readonly string[],
): string[] {
  const pictures = slots.filter((slot) => slot.brief.type === 'still' || slot.brief.type === 'hero')
  if (pictures.length === 0) return []
  if (photographed.length === 0 && platedSets.length === 0) return []

  const warnings: string[] = []

  const namesPerson = (name: string) =>
    pictures.some(
      (slot) =>
        (slot.brief.type === 'still' || slot.brief.type === 'hero') &&
        (slot.brief.depicts ?? []).some((entry) => nameMatches(entry, name)),
    )
  const namesSet = (name: string) =>
    pictures.some((slot) => {
      const named = slotSet(slot.brief)
      return named !== null && nameMatches(named, name)
    })

  const usedPeople = photographed.filter(namesPerson).length
  const usedSets = platedSets.filter(namesSet).length

  // The headline first, and only when NOTHING is used: one line that explains
  // a whole board of plain stills, before the per-reference notes below.
  if (usedPeople === 0 && usedSets === 0) {
    const held = [
      photographed.length > 0
        ? `${photographed.length} photographed cast member${photographed.length === 1 ? '' : 's'}`
        : null,
      platedSets.length > 0
        ? `${platedSets.length} photographed set${platedSets.length === 1 ? '' : 's'}`
        : null,
    ].filter((part): part is string => part !== null)
    warnings.push(
      `none of the ${pictures.length} picture briefs names a reference, so every one is ` +
        `generated without your ${held.join(' or ')}`,
    )
  }

  for (const name of photographed) {
    if (!namesPerson(name)) {
      warnings.push(`no brief depicts ${name}, so their photographs are never sent`)
    }
  }
  for (const name of platedSets) {
    if (!namesSet(name)) {
      warnings.push(`no brief names the set "${name}", so its plates are never sent`)
    }
  }

  return warnings
}

/**
 * The sets whose occupants are in flagged stills while no occupied view exists
 * to show them (set occupants). A note, never a rejection: the stills still
 * generate, from the occupant looks in words alone, which is the producer's call
 * to accept or to fix by generating the view.
 */
export function occupantWarnings(
  slots: readonly WarnableSlot[],
  sets: readonly { name: string; occupiedView: boolean }[],
): string[] {
  const warnings: string[] = []
  for (const set of sets) {
    if (set.occupiedView) continue
    const shots = slots.filter((slot) => {
      const brief = slot.brief
      if (brief.type !== 'still') return false
      const named = slotSet(brief)
      return brief.occupants === true && named !== null && nameMatches(named, set.name)
    }).length
    if (shots === 0) continue
    warnings.push(
      `${set.name} has no occupied view yet, so ${shots} shot${shots === 1 ? '' : 's'} show its occupants from words alone`,
    )
  }
  return warnings
}

// ---------------------------------------------------------------------------
// Graded findings (decision 271)
// ---------------------------------------------------------------------------

export type CraftFindingKind =
  | 'size-run'
  | 'motif-repeat'
  | 'set-run'
  | 'set-heavy'
  | 'unknown-set'
  | 'banned-word'
  | 'ignored-person'
  | 'ignored-set'
  | 'shared-camera'
  | 'occupants-unflagged'
  | 'ghost'
  | 'real-person'

/**
 * Who may spend on fixing a finding. `auto`: the automatic repair after each
 * chapter is planned, and the Fix button. `manual`: only the Fix button,
 * because the fix is real but not clearly better unasked (it turns a free
 * slot into a paid still, or puts a real person on screen from a description
 * alone).
 */
export type RepairLevel = 'auto' | 'manual'

export interface CraftFinding {
  kind: CraftFindingKind
  /** Index into the slots passed in. */
  slotIndex: number
  /** What the producer reads, and what the repair call is told. */
  message: string
  repair: RepairLevel
}

export interface FindingContext {
  motifs: readonly string[]
  /** The book's era-lock `rules` strings, taken out before a motif is looked for. */
  eraLocks: readonly string[]
  /** Every cast member; `photographed` means at least one photograph is held. */
  cast: readonly { name: string; photographed: boolean }[]
  /** Every set the film holds, by name. */
  sets: readonly string[]
  /** Each set's occupant labels ("the father"), for the forgotten-flag check. */
  occupants: readonly { set: string; labels: readonly string[] }[]
  /**
   * Words a still prompt must not carry (the bible's list, passed in because
   * this package must not import the providers package that owns it).
   */
  bannedWords?: readonly string[]
  /** A painted film, where a remembered or reflected person is drawn as a ghost (decision 573). */
  painted?: boolean
  /** Real people the book never draws, whom no picture prompt may name (decision 574). */
  withheld?: readonly string[]
  /** Real people the owner cast and had painted, whom a picture must list to show (decision 589). */
  ownerCast?: readonly string[]
}

/** Words a painted channel's prompts may not carry, on top of the house list. */
export const PAINTING_BANNED_WORDS: readonly string[] = [
  'photograph',
  'photo',
  'photographic',
  'lens',
  'mm',
  'bokeh',
  'depth of field',
  'film still',
]

/** A lens figure ("35mm", "85 mm"): how "mm" is matched, never as a bare token. */
export const LENS_FIGURE_PATTERN = /\b\d+\s?mm\b/i

/**
 * Whether a prompt carries a banned word. A painting-only word matches whole
 * words ("summer" and "telephoto" are clean; a plural counts), with "mm" as a
 * lens figure. A house word keeps its plain substring match, as photograph
 * channels always had it.
 */
export function promptCarriesBannedWord(prompt: string, word: string): boolean {
  const lower = word.toLowerCase()
  if (!PAINTING_BANNED_WORDS.includes(lower)) return prompt.toLowerCase().includes(lower)
  if (lower === 'mm') return LENS_FIGURE_PATTERN.test(prompt)
  const phrase = lower.split(/\s+/).join('\\s+')
  return new RegExp(`\\b${phrase}s?\\b`, 'i').test(prompt)
}

/** A scene the prompt says is only in someone's head. "A memory test" is a real thing on a desk. */
const REMEMBERED =
  /\b(?:memory|memories)\b(?!\s+(?:tests?|tasks?|games?|cards?|experiments?|stud(?:y|ies)|labs?|sticks?|foam)\b)|\b(?:remembered|imagined)\b/i

/** A person who is not solid. */
const SEE_THROUGH =
  /\b(?:see-through|translucent|semi-transparent|transparent|ghostly|ghost-like|spectral|faint|glowing) (?:figures?|person|people|man|men|woman|women|silhouettes?|outlines?)\b|\bvisible through (?:him|her|them)\b/i

/** A person in glass. Light reflected off a table, or a lamp's reflection, is ordinary light. */
const REFLECTED =
  /\b(?:his|her|their)(?: \w+){0,2} reflections?\b|\breflections? (?:shows?|holds?)\b|\breflections? of (?!(?:\w+ ){0,2}(?:lights?|lamps?|bulbs?|windows?|sky|sun|streets?|rooms?|trees?|screens?)\b)|\b(?:face|figure|he|she|they) (?:is |are )?reflected in\b/i

/** "Ricardo's reflection": a name keeps its capital, so "the lamp's reflection" passes. */
const NAMED_REFLECTION = /\b[A-Z][a-z]+'s(?: \w+){0,2} reflections?\b/

/**
 * The words in a painted prompt that come back as a ghost (decision 573): a
 * memory drawn inside another scene, a see-through person, or a second person
 * hung in a window or a screen. Null when there are none. A sentence that is
 * itself about a mirror or a reflection may show one.
 */
export function ghostWords(brief: { coversText: string; prompt?: string }): string | null {
  const prompt = brief.prompt ?? ''
  const reflective = /\b(?:mirrors?|reflections?|reflected)\b/i.test(brief.coversText)
  for (const pattern of reflective
    ? [REMEMBERED, SEE_THROUGH]
    : [REMEMBERED, SEE_THROUGH, REFLECTED, NAMED_REFLECTION]) {
    const hit = pattern.exec(prompt)
    if (hit) return hit[0].trim()
  }
  return null
}

/** Surnames that are also everyday words: "Gray light fills the room" names nobody. */
const EVERYDAY_SURNAMES = new Set(
  (
    'banks bell black bridges brown bush church cook counts day field fields gray green grey hill ' +
    'hope king lane light little long may page park parks price rich rivers rose short small ' +
    'snow stone summers waters white winters wood woods young'
  ).split(' '),
)

/** The people one entry names, without their titles: "Dr. A Gray and B Hall" is two. */
function peopleNamed(entry: string): string[] {
  return entry
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+(?:and|&)\s+|\s*[,;/]\s*/)
    .map((name) =>
      name
        .replace(/^(?:(?:dr|prof|professor|mr|mrs|ms|sir)\b\.?\s+)+/i, '')
        .replace(/\s+(?:jr|sr|ii|iii|phd)\.?$/i, '')
        .trim(),
    )
}

/** Whether a name is written as one person's, and not as a group's ("The raters"). */
const isPersonName = (name: string) =>
  name.length > 2 && !/^the\s/i.test(name) && /^\p{Lu}(?:.*\s\p{Lu})?\S*$/u.test(name)

/**
 * The one person a cast entry is, without a title, or null when it names a
 * group or several people: one portrait cannot be the face of two.
 */
export function soloPerson(entry: string): string | null {
  const named = peopleNamed(entry).filter((name) => name !== '' && !/^the\s/i.test(name))
  if (named.length === 1) return named[0]!
  // "Thomas Gilovich, psychologist" is one person and what they do.
  const people = named.filter(isPersonName)
  return people.length === 1 ? people[0]! : null
}

/**
 * The cast members whose portrait lifts the hold on them (decision 589): in an
 * invented film a real person is drawn only when the owner cast them, and the
 * portrait is that permission. A real-cast film lifts nobody here, because
 * "archival-only" there is the producer's own call, changed on the Direction card.
 */
export function ownerCastNames(
  castMode: CastMode | undefined,
  cast: readonly { name: string; photographed: boolean }[],
): string[] {
  return castMode === 'invented'
    ? cast
        .filter((member) => member.photographed && soloPerson(member.name) !== null)
        .map((member) => member.name)
    : []
}

/**
 * The real people the book keeps off the image model (decision 574): every
 * archival-only principal, one name each ("Kristin Stecher and Scott Counts"
 * is two people), without a character of the film's own and without anyone in
 * `ownerCast` (decision 589). A group ("The raters") is no one person and
 * holds nothing back.
 */
export function withheldPeople(
  direction: {
    principals?: readonly { name: string; depiction: string }[]
    characters?: readonly { name: string }[]
  } | null,
  ownerCast: readonly string[] = [],
): string[] {
  const characters = direction?.characters ?? []
  const names = (direction?.principals ?? [])
    .filter((person) => person.depiction === 'archival-only')
    .flatMap((person) => peopleNamed(person.name))
    .filter(isPersonName)
  const drawn = ownerCast.map(soloPerson).filter((name) => name !== null)
  return [...new Set(names)].filter(
    (name) =>
      !characters.some((character) => nameMatches(character.name, name)) &&
      !drawn.some((cast) => nameMatches(cast, name)),
  )
}

/**
 * Which of `photographed` are real people the book keeps off screen and the
 * owner has cast all the same (decision 589): whom the planner must be told it
 * may show. By the names the cast uses, since "depicts" carries those.
 */
export function castRealPeople(
  direction: Parameters<typeof withheldPeople>[0],
  photographed: readonly string[],
): string[] {
  const held = withheldPeople(direction).length
  return photographed.filter((name) => withheldPeople(direction, [name]).length < held)
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The first of `people` a text names, by full name in any case, or by surname
 * (or a name held as one word) with its capital. A surname that is an everyday
 * word does not count where a sentence starts, since any word has a capital there.
 */
function personNamedIn(text: string, people: readonly string[]): string | null {
  for (const person of people) {
    const parts = person.split(/\s+/)
    const whole = new RegExp(`(?<!\\p{L})${escaped(person)}(?!\\p{L})`, 'iu')
    if (parts.length > 1 && whole.test(text)) return person
    const surname = parts.at(-1)!
    if (surname.length < 3) continue
    const everyday = EVERYDAY_SURNAMES.has(surname.toLowerCase())
    for (const hit of text.matchAll(new RegExp(`(?<!\\p{L})${escaped(surname)}(?!\\p{L})`, 'gu'))) {
      if (!everyday || !/(?:^|[.!?:]["”’)]*\s+|["“(])$/.test(text.slice(0, hit.index)))
        return person
    }
  }
  return null
}

/** The first of `people` a brief asks a picture of, by its prompt or its "depicts" list. */
export function withheldPersonIn(
  brief: { prompt?: string | undefined; depicts?: readonly string[] | undefined },
  people: readonly string[],
): string | null {
  return personNamedIn([brief.prompt ?? '', ...(brief.depicts ?? [])].join('\n'), people)
}

/**
 * The owner-cast real people a brief names without listing them in "depicts"
 * (decision 589). The list is what sends their portrait and what puts them in
 * Publish's record, so without it the model would invent the face after all.
 */
function unlistedCastIn(
  brief: { prompt?: string | undefined; depicts?: readonly string[] | undefined },
  ownerCast: readonly string[],
): string[] {
  return ownerCast.filter(
    (name) =>
      withheldPersonIn(brief, [soloPerson(name) ?? name]) !== null &&
      !(brief.depicts ?? []).some((entry) => nameMatches(entry, name)),
  )
}

/** What a picture check knows of the film's real people and its medium. */
export interface RealPeopleRules {
  /** Real people the film never draws. */
  withheld?: readonly string[]
  /** Real people it may draw, by the names the cast uses, when the picture lists them. */
  ownerCast?: readonly string[]
  painted?: boolean
}

/** A request for a picture that exists, which an image model can only make up. */
const REAL_PICTURE =
  /\b(?:genuine|real|actual|authentic|archival|archive) (?:\w+ )?(?:photographs?|photos?|pictures?|portraits?|footage)\b/i

/**
 * Why a prompt must not reach an image model (decision 574), or null: it names
 * a real person the book never draws, names one the owner cast without listing
 * them (so their portrait would stay behind), or, in a painted film, asks for a
 * real photograph. One rule for the plan's check, the format picker and the call
 * that would pay for the picture, so none of them can answer differently.
 */
export function realPersonIssue(
  brief: { prompt?: string | undefined; depicts?: readonly string[] | undefined },
  film: RealPeopleRules,
): string | null {
  const person = withheldPersonIn(brief, film.withheld ?? [])
  if (person !== null) return `${person} is a real person, and this film never draws them`
  const [unlisted] = unlistedCastIn(brief, film.ownerCast ?? [])
  if (unlisted !== undefined) {
    return `${unlisted} is a real person this shot names but does not list, so their portrait would not be used`
  }
  const asked = film.painted ? REAL_PICTURE.exec(brief.prompt ?? '') : null
  return asked ? `the prompt asks for a "${asked[0].toLowerCase()}", which would be made up` : null
}

/** A book's identity string that says how a person is kept off screen, not how they look. */
const NO_LOOK =
  /\b(?:archiv\w*|photographs?|footage|(?:never|not) (?:be )?(?:shown|seen|drawn|depicted|pictured|generated|on screen))\b/i

/**
 * The look a real person's portrait is painted from (decision 589): the book's
 * identity string, or their role alone where the book only says they are
 * archival. It guesses nothing else about them; the owner edits it on the card.
 */
export function realPersonLook(person: { role: string; identityString: string }): string {
  const look = person.identityString.trim()
  return look !== '' && !NO_LOOK.test(look)
    ? look
    : `${person.role.trim()}, an adult in everyday professional clothing`
}

/**
 * A held shot, once the owner has cast the person in it (decision 589). Its own
 * prompt is kept where naming the person was the only trouble. One that would
 * still be held (it asks for a real photograph, or names someone else the film
 * never draws) becomes a plain portrait of this person alone. `film` is the
 * rules with them cast, and `person.name` is the name the cast uses.
 */
export function paintedPersonBrief(
  brief: StillBrief,
  person: { name: string; role: string },
  film: RealPeopleRules,
): StillBrief {
  // Anyone else the owner has painted is listed too, so their portrait goes along.
  const listing = [...new Set([person.name, ...unlistedCastIn(brief, film.ownerCast ?? [])])]
  const missing = listing.filter(
    (name) => !(brief.depicts ?? []).some((entry) => nameMatches(entry, name)),
  )
  // An entry that says the person another way ("Gilovich") goes: the cast's name replaces it.
  const others = (brief.depicts ?? []).filter(
    (entry) =>
      !missing.some((name) => withheldPersonIn({ prompt: entry }, [soloPerson(name) ?? name])),
  )
  const kept: StillBrief = { ...brief, depicts: [...others, ...missing] }
  if (realPersonIssue(kept, film) === null) return kept
  const { set: _set, camera: _camera, occupants: _occupants, ...rest } = brief
  const portrait = (who: string): StillBrief => ({
    ...rest,
    shotSize: 'close',
    description: `A plain portrait of ${who}.`,
    prompt:
      `${who}, in a plain head and shoulders portrait, calm and facing the viewer, ` +
      'against a simple background in soft daylight.',
    depicts: [person.name],
  })
  const full = portrait(`${person.name}, ${person.role}`)
  // A role can name someone else ("Savitsky's co-author"); the name alone cannot.
  return realPersonIssue(full, film) === null ? full : portrait(person.name)
}

const LIKENESS_TYPES = new Set(['still', 'hero'])

/**
 * What a craft check needs to know about the film, read from the book, the
 * cast and the sets. One function so the automatic pass, the board and the
 * Fix button cannot read different motifs or era locks.
 *
 * A cast member the book depicts other than by likeness (archival-only or
 * anonymous) is left out of the cast the checks read. "Archival-only" is the
 * producer's legal call, and a finding that asks the repair to show that
 * person argues against it. A member with no principal entry is kept.
 */
export function findingContext(input: {
  direction:
    | (Pick<DirectorsBook, 'motifs' | 'eraLocks'> & {
        principals?: readonly { name: string; depiction: string }[]
        characters?: readonly { name: string }[]
      })
    | null
  cast: readonly { name: string; photographed: boolean }[]
  sets: readonly { name: string; occupants?: string }[]
  bannedWords?: readonly string[]
  painted?: boolean
  /** Whose people the film draws (decision 589); absent, no real person has been cast. */
  castMode?: CastMode | undefined
}): FindingContext {
  const principals = input.direction?.principals ?? []
  const ownerCast = castRealPeople(input.direction, ownerCastNames(input.castMode, input.cast))
  return {
    motifs: input.direction?.motifs ?? [],
    eraLocks: input.direction?.eraLocks.map((lock) => lock.rules) ?? [],
    cast: input.cast.filter(
      (member) =>
        !principals.some(
          (principal) =>
            principal.depiction !== 'likeness' && nameMatches(principal.name, member.name),
        ) &&
        // The book may carry a title the cast does not ("Dr. Thomas Gilovich").
        !ownerCast.includes(member.name),
    ),
    sets: input.sets.map((set) => set.name),
    occupants: input.sets
      .map((set) => ({
        set: set.name,
        labels: parseOccupants(set.occupants ?? '').map((person) => person.label),
      }))
      .filter((entry) => entry.labels.length > 0),
    bannedWords: input.bannedWords ?? [],
    painted: input.painted ?? false,
    withheld: withheldPeople(input.direction, ownerCast),
    ownerCast,
  }
}

/**
 * Whether a repair may turn this slot into a generated still: a stock slot
 * whose sentence names a person or a set it cannot show. One predicate, so
 * the button's "N become stills" and the job's permission are the same rule.
 */
export function mayBecomeStill(
  brief: Pick<FindingBrief, 'type'>,
  findings: readonly Pick<CraftFinding, 'kind'>[],
): boolean {
  return (
    brief.type === 'stock' &&
    findings.some((finding) => finding.kind === 'ignored-person' || finding.kind === 'ignored-set')
  )
}

/** "A", "A or B", "A, B or C". */
function orList(names: readonly string[]): string {
  return names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]!}`
}

/**
 * The problems in a plan a repair can act on, one finding per problem per
 * slot, graded by who may spend on fixing it. The plan screen lists these
 * findings as its per-slot notes (decision 277), so every such note is one the
 * Fix button acts on, by the same rule.
 *
 * Only picture briefs are ever flagged. A chart, map, headline or graphic
 * carries claim references that are validated elsewhere, and a repair has no
 * business rewriting them.
 */
export function craftFindings(
  slots: readonly FindingSlot[],
  context: FindingContext,
): CraftFinding[] {
  const findings: CraftFinding[] = []

  // Size runs: the photograph that makes a third in a row at one size, by
  // `runSize`, the rule the plan-screen note uses. The count restarts after a
  // flagged slot, because repairing it breaks the run there. A linked slot
  // cannot be repaired, so a run that reaches three on one is carried on and
  // the next slot of that size, which can be, is flagged instead.
  let run = 0
  let size: string | undefined
  for (const [index, { brief, linked }] of slots.entries()) {
    const here = runSize(brief)
    if (here === undefined) {
      run = 0
      size = undefined
      continue
    }
    run = here === size ? run + 1 : 1
    size = here
    if (run >= 3 && !linked) {
      const nth = ['third', 'fourth', 'fifth'][run - 3] ?? `${run}th`
      run = 0
      findings.push({
        kind: 'size-run',
        slotIndex: index,
        repair: 'auto',
        message: `this is the ${nth} "${here}" shot in a row; use a different shot size`,
      })
    }
  }

  // Motifs: every use after the first in a chapter, and the second of two
  // adjacent uses wherever they fall. Era-lock text is taken out first.
  const texts = slots.map((slot) => motifText(slot.brief, context.eraLocks))
  for (const motif of context.motifs) {
    const pattern = motifPattern(motif)
    if (!pattern) continue
    const usedIn = new Set<string>()
    let previous = -2
    for (const [index, slot] of slots.entries()) {
      const text = texts[index]
      if (text === null || text === undefined || !pattern.test(text)) continue
      const chapter = slot.chapter ?? ''
      const adjacent = previous === index - 1
      if (usedIn.has(chapter) || adjacent) {
        findings.push({
          kind: 'motif-repeat',
          slotIndex: index,
          repair: 'auto',
          message:
            `the motif "${motif}" is already used ` +
            `${adjacent ? 'in the slot before' : 'earlier in this chapter'}; ` +
            'show what the sentence says instead',
        })
      }
      usedIn.add(chapter)
      previous = index
    }
  }

  // Set runs: two adjacent shots in one room, unless the sentence puts this
  // one there (the ignored-set rule below would ask for exactly that room).
  for (let index = 1; index < slots.length; index += 1) {
    const brief = slots[index]!.brief
    const here = slotSet(brief)
    if (here && here === slotSet(slots[index - 1]!.brief) && !sentencePlacesIn(brief, here)) {
      findings.push({
        kind: 'set-run',
        slotIndex: index,
        repair: 'auto',
        message:
          `the shot before is also in "${here}" and this sentence does not put us there; ` +
          'set it where its sentence is, or in no set',
      })
    }
  }

  // Sets that carry most of a chapter (decision 277, the note of decision
  // 264 made fixable): a room on every slot is the new empty chair. Only the
  // shots whose own sentence does not put us there are flagged, the latest
  // first, and only as many as take the room back to half the chapter's
  // picture briefs; a room the sentence names is right however often.
  const byChapter = new Map<string, number[]>()
  for (const [index, { brief, chapter }] of slots.entries()) {
    if (brief.type !== 'still' && brief.type !== 'hero') continue
    const key = chapter ?? ''
    byChapter.set(key, [...(byChapter.get(key) ?? []), index])
  }
  for (const [chapter, pictures] of byChapter) {
    const counts = new Map<string, number[]>()
    for (const index of pictures) {
      const named = slotSet(slots[index]!.brief)
      if (named) counts.set(named, [...(counts.get(named) ?? []), index])
    }
    for (const [name, inRoom] of counts) {
      if (pictures.length < 2 || inRoom.length * 2 <= pictures.length) continue
      const excess = inRoom.length - Math.floor(pictures.length / 2)
      const movable = inRoom.filter(
        (index) => !slots[index]!.linked && !sentencePlacesIn(slots[index]!.brief, name),
      )
      for (const index of movable.slice(-excess)) {
        // The set run already asks this slot for the same move.
        if (findings.some((f) => f.kind === 'set-run' && f.slotIndex === index)) continue
        findings.push({
          kind: 'set-heavy',
          slotIndex: index,
          repair: 'auto',
          message:
            `"${name}" carries ${inRoom.length} of ${pictures.length} picture briefs` +
            `${chapter === '' ? '' : ` in ${chapter}`} and this sentence does not put us there; ` +
            'set it where its sentence is, or in no set',
        })
      }
    }
  }

  // A set the film does not hold conditions nothing: the shot is generated
  // plain, so the name is a promise the plates never keep.
  for (const [index, { brief }] of slots.entries()) {
    const named = slotSet(brief)
    if (!named || context.sets.some((name) => nameMatches(named, name))) continue
    findings.push({
      kind: 'unknown-set',
      slotIndex: index,
      repair: 'auto',
      message:
        context.sets.length === 0
          ? `the film has no sets, so "${named}" conditions nothing; drop "set"`
          : `the film has no set named "${named}"; name one of its sets (${orList(
              context.sets.map((name) => `"${name}"`),
            )}) or none`,
    })
  }

  // Banned words in a still's prompt, one finding per slot naming each word.
  for (const [index, { brief }] of slots.entries()) {
    if (brief.type !== 'still' && brief.type !== 'hero') continue
    const prompt = brief.prompt ?? ''
    const words = (context.bannedWords ?? []).filter((word) =>
      promptCarriesBannedWord(prompt, word),
    )
    if (words.length === 0) continue
    findings.push({
      kind: 'banned-word',
      slotIndex: index,
      repair: 'auto',
      message: `the prompt uses the banned word${words.length === 1 ? '' : 's'} ${orList(
        words.map((word) => `"${word}"`),
      )}; say it another way`,
    })
  }

  // Ghosts (decision 573). The message overrules the book, because a book
  // written before the rule can ask for the reflection itself.
  if (context.painted) {
    for (const [index, { brief }] of slots.entries()) {
      if (brief.type !== 'still' && brief.type !== 'hero') continue
      const words = ghostWords(brief)
      if (words === null) continue
      findings.push({
        kind: 'ghost',
        slotIndex: index,
        repair: 'auto',
        message:
          `"${words}" is drawn as a ghost; show one solid scene. A remembered or imagined ` +
          'moment fills the whole frame, in the place it happens, and nobody is see-through, ' +
          "glowing or reflected in glass, even where the director's book asks for it",
      })
    }
  }

  // Real people (decision 574). An image model asked for one invents a face
  // and gives it their name.
  for (const [index, { brief }] of slots.entries()) {
    if (brief.type !== 'still' && brief.type !== 'hero') continue
    const issue = realPersonIssue(brief, context)
    if (issue === null) continue
    findings.push({
      kind: 'real-person',
      slotIndex: index,
      repair: 'auto',
      message:
        withheldPersonIn(brief, context.withheld ?? []) === null &&
        unlistedCastIn(brief, context.ownerCast ?? []).length > 0
          ? `${issue}; list them in "depicts", or take the name out of the prompt`
          : `${issue}; show the place, the paper or the study instead, with no name in the prompt ` +
            'and no look-alike',
    })
  }

  // Shared cameras (decision 275): two stills in one room from the same place
  // facing the same way are the same picture twice. The later one moves. The
  // room is keyed without case, as the set list matches it; the message names
  // the earlier still by its sentence, since the planner has no slot numbers.
  const cameras = new Map<string, number>()
  for (const [index, { brief, linked }] of slots.entries()) {
    const set = slotSet(brief)
    if (!set || !brief.camera) continue
    const position = brief.camera.position.trim().toLowerCase()
    const key = `${set.toLowerCase()}|${brief.camera.facing}|${position}`
    const earlier = cameras.get(key)
    if (earlier !== undefined && !linked) {
      findings.push({
        kind: 'shared-camera',
        slotIndex: index,
        repair: 'auto',
        message: `the still covering "${slots[earlier]!.brief.coversText}" in "${set}" already stands at "${position}" facing ${brief.camera.facing}; move the camera`,
      })
      continue
    }
    if (!cameras.has(key)) cameras.set(key, index)
  }

  // A still in a room that names one of the room's occupants without the flag:
  // the occupied view and their looks only travel when the shot says it shows
  // them. The label matches without its leading article, as a whole word.
  for (const [index, { brief }] of slots.entries()) {
    // Heroes have no occupants field, so a finding there could never clear.
    if (brief.type !== 'still' || brief.occupants === true) continue
    const named = slotSet(brief)
    if (!named) continue
    const room = context.occupants.find((entry) => nameMatches(named, entry.set))
    if (!room) continue
    const text = `${brief.description ?? ''} ${brief.prompt ?? ''}`
    const label = room.labels.find((candidate) => {
      const word = candidate.trim().replace(/^(?:the|an?)\s+/i, '')
      return word.length > 0 && namesOutsidePossessive(text, word)
    })
    if (label === undefined) continue
    findings.push({
      kind: 'occupants-unflagged',
      slotIndex: index,
      repair: 'auto',
      message:
        `${label} is named here in "${named}" but the shot is not flagged as showing the ` +
        'occupants. If they are in the frame, set "occupants": true and refer to them by label; ' +
        'if the shot shows only their absence or belongings, leave the flag out',
    })
  }

  // People and rooms the sentence names but the shot leaves out.
  for (const [index, { brief }] of slots.entries()) {
    const likeness = LIKENESS_TYPES.has(brief.type)
    if (!likeness && brief.type !== 'stock') continue

    for (const member of context.cast) {
      // The surname matches WITH case, as the cast spells it. Surnames such
      // as Jobs, Lay, Gates, Cook and Page are ordinary lower-case words in a
      // money documentary, and automatic repair acts only where the problem
      // is unambiguous. Set key nouns stay case-insensitive.
      const surname = surnameOf(member.name)
      if (
        surname === undefined ||
        !containsPhrase(brief.coversText, surname, { caseSensitive: true })
      ) {
        continue
      }
      const shown =
        likeness && (brief.depicts ?? []).some((entry) => nameMatches(entry, member.name))
      if (shown) continue
      findings.push(
        !likeness
          ? {
              kind: 'ignored-person',
              slotIndex: index,
              repair: 'manual',
              message:
                `${member.name} is named here but the shot is stock; ` +
                `fixing makes it a generated still of ${member.name}`,
            }
          : member.photographed
            ? {
                kind: 'ignored-person',
                slotIndex: index,
                repair: 'auto',
                message:
                  `${member.name} is named here and photographed, but the shot does not ` +
                  `show ${member.name}; show ${member.name} and list the name in "depicts"`,
              }
            : {
                kind: 'ignored-person',
                slotIndex: index,
                repair: 'manual',
                message:
                  `${member.name} is named here but not shown; fixing puts ${member.name} ` +
                  'on screen from a description, with no photograph',
              },
      )
    }

    // Every held set the sentence could mean: two rooms can share a key noun
    // ("Stability AI Boardroom", "Coatue Boardroom"), and a shot in either
    // is in the sentence's room. One finding per slot, naming them all.
    const placed = context.sets.filter((name) => sentencePlacesIn(brief, name))
    if (placed.length > 0) {
      const named = slotSet(brief)
      const inOne = likeness && named !== null && placed.some((name) => nameMatches(named, name))
      if (!inOne) {
        const only = placed.length === 1 ? placed[0]! : null
        const where = orList(placed)
        const target = only === null ? 'one of them' : `"${only}"`
        findings.push(
          likeness
            ? {
                kind: 'ignored-set',
                slotIndex: index,
                repair: 'auto',
                message:
                  `the sentence is in ${where}, but the shot ` +
                  `${named === null ? 'names no set' : `is set in "${named}"`}; set it in ${target}`,
              }
            : {
                kind: 'ignored-set',
                slotIndex: index,
                repair: 'manual',
                message:
                  `the sentence is in ${where} but the shot is stock; ` +
                  `fixing makes it a generated still set in ${target}`,
              },
        )
      }
    }
  }

  // A linked slot carries no finding (see `FindingSlot.linked`); it has been
  // counted above for the runs its picture takes part in.
  return findings
    .filter((finding) => slots[finding.slotIndex]?.linked !== true)
    .sort((a, b) => a.slotIndex - b.slotIndex)
}

export interface RepairTarget {
  slotIndex: number
  findings: CraftFinding[]
}

/**
 * The slots a repair rewrites: each once, carrying every finding of the given
 * levels, in slot order. Once per slot matters: the repair answers one brief
 * per target, in order, so a slot sent twice would put one answer on the
 * wrong slot.
 */
export function repairTargets(
  findings: readonly CraftFinding[],
  levels: readonly RepairLevel[],
): RepairTarget[] {
  const bySlot = new Map<number, CraftFinding[]>()
  for (const finding of findings) {
    if (!levels.includes(finding.repair)) continue
    bySlot.set(finding.slotIndex, [...(bySlot.get(finding.slotIndex) ?? []), finding])
  }
  return [...bySlot.entries()]
    .sort(([a], [b]) => a - b)
    .map(([slotIndex, group]) => ({ slotIndex, findings: group }))
}

export interface RepairSummary {
  /** Distinct slots the Fix button would rewrite. */
  slots: number
  /** How many of them are stock slots whose fix makes them a generated, paid still. */
  becomeStills: number
  /** Distinct chapters among them: the button spends one call per chapter. */
  chapters: number
}

/** What the Fix button would do, for its label and its confirm step. */
export function repairSummary(
  slots: readonly FindingSlot[],
  findings: readonly CraftFinding[],
): RepairSummary {
  const targets = repairTargets(findings, ['auto', 'manual'])
  return {
    slots: targets.length,
    becomeStills: targets.filter((target) => {
      const slot = slots[target.slotIndex]
      return slot !== undefined && mayBecomeStill(slot.brief, target.findings)
    }).length,
    chapters: new Set(targets.map((target) => slots[target.slotIndex]?.chapter ?? '')).size,
  }
}
