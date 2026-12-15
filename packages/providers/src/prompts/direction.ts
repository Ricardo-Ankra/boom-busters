import {
  BOOK_CHARACTERS_MAX,
  BOOK_ERA_LOCKS_MAX,
  BOOK_LIST_MAX,
  BOOK_MOTIFS,
  BOOK_TEXT_MAX,
  DirectorsBookSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { BibleInUse, CastKind, CastMode, DirectorsBook } from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots } from './bible'
import { directionCraft, directionRules } from './direction-craft-text'
import { formatIssues, parseJsonCompletion } from './json'
import { BOOK_PAINTING_SWAPS, forMedium } from './medium-swaps'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { claimList, type ScriptClaim } from './script'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * The Director's Book prompt (decision 252): one call per film, after voice
 * approval and before the chapter shot lists. It reads the outline's tension
 * fields, every chapter's paragraphs and the claim list, and decides only
 * what legitimately varies between films; the House Visual Bible in the
 * system prompt holds everything that does not.
 *
 * Routed to the `direction` task (Sonnet by default): the book is the
 * highest-leverage prompt in the picture department, and it runs once.
 */

/** A cast member (decision 253): photographed already, so the book names them by likeness. */
export interface DirectionCastInput {
  name: string
  role: string
  identityString: string
  /** A real person's photographs, or a character invented for the film. */
  kind: CastKind
}

/**
 * A set the project already holds (decision 535), live or removed. A redraft
 * that renamed one ("The dinner table" as "The family dinner table") seeded
 * the same room a second time, because sets are matched by exact name.
 */
export interface DirectionSetInput {
  name: string
  look: string
}

export interface DirectionChapterInput {
  title: string
  paragraphs: readonly string[]
  /** The open question this chapter plants, from the outline. */
  question?: string | undefined
  /** What this chapter deliberately withholds, from the outline. */
  withhold?: string | undefined
}

const bookShape = (mode: CastMode) => `Return JSON of this exact shape:
{
  "visualThesis": string (one or two sentences: what this film looks like, including its people, and why),
  "eraLocks": [{"span": "1995 to 2008", "rules": "period-correct objects, named"}],
  "palette": {"accent": "#hex", "temperature": "cold"|"neutral"|"warm", "note": string},
  "motifs": [string, string, string] (exactly three recurring visual motifs),
  "anchorObject": string,
  "neverShow": [string] (this story's exclusions, beyond the bible's),
  "principals": [{"name", "role", "depiction": "likeness"|"anonymous"|"archival-only",
                  "identityString": string, "guardrail": string}],
${mode === 'invented' ? '  "characters": [{"name", "role", "identityString", "guardrail"}],\n' : ''}  "locations": [{"name", "look"}],
  "chapters": [{"chapter": number (1-based, one entry per chapter, in order),
                "dominantShotFamily": "environment"|"document"|"human"|"data"|"map"|"object",
                "moodShift": string, "keyImage": string}],
  "finalImage": string
}

Limits (the app checks them): every text value at most ${BOOK_TEXT_MAX} characters;
1 to ${BOOK_ERA_LOCKS_MAX} era locks; exactly ${BOOK_MOTIFS} motifs; at most ${BOOK_LIST_MAX} never-shows,
${BOOK_LIST_MAX} principals and ${BOOK_LIST_MAX} locations${mode === 'invented' ? `, at most ${BOOK_CHARACTERS_MAX} characters` : ''}; one chapter entry per chapter, numbered as given.`

/** The leading rules of the book in real mode: the people are the real ones the claims name. */
const REAL_BOOK_RULES = `- Principals are the real people the claims name, and every one of them is
  "likeness": the film shows the actual person, by AI likeness, under an
  on-screen illustrative disclaimer. Never choose "archival-only" yourself;
  that is the producer's call after the book is drafted. "anonymous" is only
  for people the claims do not name.
- "identityString" begins with the full name and role, then the face as
  press photographs of the period show it: face shape, hair, beard or none,
  glasses or none, apparent age range, build, typical dress. It is what an
  image model reads when it has no photograph, so a job title and a jacket
  are not enough. Never a generic description that could be anyone.
- "guardrail" lists only that person's defamation and mockery exclusions:
  [[example:direction-guardrail-book]]; re-created scenes in ordinary settings are the
  point of the film.`

/** The same slot in invented mode: the recurring people are characters made up for the film. */
const INVENTED_BOOK_RULES = `- "characters" are the film's recurring invented people: one to ${BOOK_CHARACTERS_MAX}, the
  first always the protagonist, who stands for "you" in the narration. Each
  has an ordinary invented first name, never a real or public person's
  name, unique within the film.
- A character's "identityString" is the look: age range, build, hair, skin
  tone and everyday clothing, as an image model reads it to draw a
  portrait. Never compared to a named real person, and never a generic
  description that could be anyone.
- A character's "guardrail" lists only the topic exclusions specific to
  them: what they are never shown doing or wearing in this film.
- Every real person the claims name (a researcher, a historical subject) is
  a principal with depiction "archival-only"; a real person is never
  generated. Study participants, passers-by and crowds are "anonymous"
  principals.
- Every member listed under "Characters, already cast" is kept as a
  character with that exact name and its look copied verbatim where one is
  given. Add characters the cast does not cover only up to the limit; never
  drop a cast member.`

/** The closing cast rule of the real-mode book. */
const REAL_CAST_RULE = `- Every person listed under "Cast, already photographed" is a principal with
  that exact name, depiction "likeness", and the identity string copied
  verbatim where one is given. Add principals the cast does not cover when
  the claims name them; never drop a cast member.`

/** One cast line per member: name, role, and the look or identity under `label` where there is one. */
function castLines(members: readonly DirectionCastInput[], label: string): string {
  return members
    .map(
      (member) =>
        `- ${member.name}, ${member.role}` +
        (member.identityString ? `. ${label}: ${member.identityString}` : ''),
    )
    .join('\n')
}

/**
 * The cast part of the chapter message: the photographed people in real
 * mode, the already-cast characters in invented mode (a real person's photos
 * are never in an invented film's cast). Empty when there is no one to list.
 */
function castMessage(mode: CastMode, cast: readonly DirectionCastInput[]): string {
  if (mode === 'invented') {
    const characters = cast.filter((member) => member.kind === 'invented')
    if (characters.length === 0) return ''
    return (
      'Characters, already cast (one character each, exact name):\n' +
      castLines(characters, 'Look') +
      '\n\n'
    )
  }
  if (cast.length === 0) return ''
  return (
    'Cast, already photographed (one principal each, exact name, depiction "likeness"):\n' +
    castLines(cast, 'Identity') +
    '\n\n'
  )
}

/** The closing location rule, given only when the project already holds sets. */
const SETS_RULE = `- A place listed under "Sets, already built" keeps that exact name as its
  location whenever the film goes there, and its look may be refined. Add
  locations only for places the sets do not cover; never the same place
  again under another name.`

/** The sets part of the chapter message, ahead of the cast. Empty when there are none. */
function setsMessage(sets: readonly DirectionSetInput[]): string {
  if (sets.length === 0) return ''
  return (
    'Sets, already built (reuse the exact name for the same place):\n' +
    sets.map((set) => `- ${set.name}` + (set.look ? `. Look: ${set.look}` : '')).join('\n') +
    '\n\n'
  )
}

/**
 * A cast member the producer removed (decision 536). A redraft that renamed
 * one ("Helen" as "Hannah") cast a new person beside the removed one, because
 * the cast is matched by exact name. No look is given: the book writes it
 * afresh, and Restore from the book takes the book's look.
 */
export interface DirectionRemovedCastInput {
  name: string
  role: string
  kind: CastKind
}

/** The closing rule for removed people, given only when the list has someone in it. */
const REMOVED_CAST_RULE = `- A person listed under "Removed from the cast" is named exactly so
  whenever the film still needs them, never under another name or spelling,
  and their look is written afresh. Nobody is brought back only because they
  are listed.`

/**
 * The removed people this mode would cast: invented characters in invented
 * mode, real people otherwise, as `castMessage` lists the live ones.
 */
function removedForMode(
  mode: CastMode,
  removed: readonly DirectionRemovedCastInput[],
): DirectionRemovedCastInput[] {
  return removed.filter((member) =>
    mode === 'invented' ? member.kind === 'invented' : member.kind === 'real',
  )
}

/** The removed part of the chapter message, after the cast. Empty when there is no one. */
function removedCastMessage(removed: readonly DirectionRemovedCastInput[]): string {
  if (removed.length === 0) return ''
  return (
    'Removed from the cast (reuse the exact name if the film still needs this person):\n' +
    removed.map((member) => `- ${member.name}, ${member.role}`).join('\n') +
    '\n\n'
  )
}

export function buildDirectorsBookRequest(input: {
  /** The channel bible the project froze: the house look and the channel's own rules. */
  bible: BibleInUse
  caseTitle: string
  centralQuestion?: string | undefined
  chapters: readonly DirectionChapterInput[]
  claims: readonly ScriptClaim[]
  /** The project's cast, if any; each becomes a likeness principal with the exact name. */
  cast?: readonly DirectionCastInput[]
  /**
   * The channel's recurring character, already cast in this film (invented
   * mode only). The book uses them for the viewer and writes at most two extras.
   */
  protagonist?: { name: string; role: string; identityString: string }
  /** Every set the project holds, live and removed (decision 535): reused by exact name. */
  sets?: readonly DirectionSetInput[]
  /** The people the producer removed (decision 536): named exactly if the film still needs them. */
  removedCast?: readonly DirectionRemovedCastInput[]
}): LLMTaskRequest {
  const mode = input.bible.bible.castMode
  const sets = input.sets ?? []
  const removed = removedForMode(mode, input.removedCast ?? [])
  const protagonistRule =
    mode === 'invented' && input.protagonist
      ? `- The protagonist is already cast: ${input.protagonist.name}, ${input.protagonist.role.trim().replace(/\.+$/, '')}. Use them for the viewer, the 'you' of the narration. Write zero to two further characters as extras, never a second protagonist.\n`
      : ''
  const cast = input.cast ?? []
  const castText = castMessage(mode, cast) + removedCastMessage(removed)
  // The closing rules after the chapter rule, one per line. The invented
  // block keeps its trailing newline, as it had before these rules existed.
  const closingRules = [
    mode === 'invented' ? protagonistRule.trimEnd() : REAL_CAST_RULE,
    removed.length > 0 ? REMOVED_CAST_RULE : '',
    sets.length > 0 ? SETS_RULE : '',
  ].filter((rule) => rule !== '')
  const closing =
    closingRules.join('\n') + (mode === 'invented' && closingRules.length > 0 ? '\n' : '')
  const chapterText = input.chapters
    .map((chapter, index) => {
      const head = [`Chapter ${index + 1}: ${chapter.title}`]
      if (chapter.question) head.push(`Plants: ${chapter.question}`)
      if (chapter.withhold) head.push(`Withholds: ${chapter.withhold}`)
      return `${head.join('\n')}\n\n${chapter.paragraphs.join('\n\n')}`
    })
    .join('\n\n---\n\n')

  // The painted medium's wording over the book's own rules, never over the craft
  // (already swapped) or the channel's rules. Both cast modes carry every source.
  const bookRules = forMedium(
    input.bible.bible.medium,
    `Rules for the book:
${mode === 'invented' ? INVENTED_BOOK_RULES : REAL_BOOK_RULES}
- "neverShow" is for this story's factual honesty: [[example:direction-never-show-examples]]. It is not a list of settings the principals may not appear in.
- Era locks name objects, not adjectives.
- Era locks constrain what a frame may contain; they are never the subject
  of a frame.
- Motifs are this story's own: an object, a place detail or a recurring
  situation the claims establish (the product itself, the lobby of the named
  building, a specific document type, a specific vehicle), each able to sit
  in the background of a frame whose subject is something else. They are
  never the house look's own furniture (empty chairs, screens, glass,
  corridors), which every film already has. A motif that could belong to [[example:direction-motif-generic]] is chosen again.
- The anchor object is one object the film returns to; it is never one of
  the motifs, and it is never the story's subject. The three motifs are
  three different objects, sharing no head noun with each other or with the
  anchor object. A film whose anchor, motifs and key images all show one
  thing has one image, not a book.
- The visual thesis describes how the film looks with its people in it. It
  never prescribes empty rooms, or one object, as what the film is made of.
- A chapter's key image is one photographable moment at the chapter's turn,
  led by the people and place the claims name for it. It is not a list of
  motifs, and it carries at most one.
- The palette's temperature is the film's light: cold, neutral or warm. The
  note says in words where the accent belongs in the story, and never
  carries a hex code, grain or grade.
- One chapter entry per chapter, numbered as given, in order.
${closing}`,
    BOOK_PAINTING_SWAPS,
    'director book',
  )

  return {
    task: 'direction',
    system: fillSlots(
      `You are the director of a documentary about [[example:direction-premise]], writing
the film's visual book before a single shot is planned. The narration is
recorded. Your book decides what varies for THIS film; the bible below decides
everything that does not.

${directionCraft(input.bible.bible)}${directionRules(input.bible)}

${bookShape(mode)}

${bookRules}`,
      input.bible,
    ),
    messages: [
      // The claim list is the cacheable prefix, like every script prompt.
      {
        role: 'user',
        content:
          `Case: ${input.caseTitle}\n` +
          (input.centralQuestion ? `Central question: ${input.centralQuestion}\n` : '') +
          `\nClaims:\n${claimList(input.claims)}`,
      },
      { role: 'user', content: setsMessage(sets) + castText + chapterText },
    ],
    cacheablePrefixMessages: 1,
    // The fixed parts of the book run to about 2,500 tokens; each chapter
    // entry (family, mood shift, key image) adds a few hundred more.
    maxTokens: outputBudget(3000 + 300 * input.chapters.length),
  }
}

const Envelope = z.looseObject({})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The book as the model answered it, repaired before it is validated
 * (decision 292): free text over the limit trimmed, lists over their caps
 * cut to their first items, a fourth motif dropped. Names, the accent, the
 * era spans, enums and chapter numbers are left as they are: they carry
 * facts, and a bad one is refused.
 *
 * Each repair is reported through `note` (decision 293) in the words the
 * Direction card shows: "era rule 2", "Emad Mostaque's identity", "Kept the
 * first 12 never-shows". Items are numbered as the model wrote the list; a
 * cap keeps the first items, so the numbers of those kept do not move.
 *
 * Characters belong to invented mode: a real-mode book drops any a model
 * volunteers, and an invented-mode book trims their text and keeps the first
 * `BOOK_CHARACTERS_MAX`.
 */
export function repairDirectorsBook(
  raw: unknown,
  note: Note = ignoreRepairs,
  castMode: CastMode = 'real',
): unknown {
  if (!isRecord(raw)) return raw
  const text = (value: unknown, field: string) => trimField(value, BOOK_TEXT_MAX, field, note)
  /** The first `max` items (a cut reported under `name`), each repaired by `fix`. */
  const list = (
    value: unknown,
    max: number,
    name: string,
    fix: (item: unknown, at: number) => unknown,
  ) => {
    const kept = capList(value, max, name, note)
    return Array.isArray(kept) ? kept.map(fix) : kept
  }
  /** A principal or a location by its name, or by its place when it has none. */
  const called = (item: Record<string, unknown>, fallback: string) =>
    typeof item['name'] === 'string' && item['name'].trim() !== '' ? item['name'].trim() : fallback
  return {
    ...raw,
    visualThesis: text(raw['visualThesis'], 'the visual thesis'),
    eraLocks: list(raw['eraLocks'], BOOK_ERA_LOCKS_MAX, 'era locks', (lock, at) =>
      isRecord(lock) ? { ...lock, rules: text(lock['rules'], `era rule ${at + 1}`) } : lock,
    ),
    palette: isRecord(raw['palette'])
      ? { ...raw['palette'], note: text(raw['palette']['note'], 'the palette note') }
      : raw['palette'],
    motifs: list(raw['motifs'], BOOK_MOTIFS, 'motifs', (motif, at) =>
      text(motif, `motif ${at + 1}`),
    ),
    anchorObject: text(raw['anchorObject'], 'the anchor object'),
    neverShow: list(raw['neverShow'], BOOK_LIST_MAX, 'never-shows', (item, at) =>
      text(item, `never-show ${at + 1}`),
    ),
    characters:
      castMode === 'invented'
        ? list(raw['characters'], BOOK_CHARACTERS_MAX, 'characters', (person, at) => {
            if (!isRecord(person)) return person
            const who = called(person, `character ${at + 1}`)
            return {
              ...person,
              role: text(person['role'], `${who}'s role`),
              identityString: text(person['identityString'], `${who}'s look`),
              guardrail: text(person['guardrail'], `${who}'s guardrail`),
            }
          })
        : [],
    principals: list(raw['principals'], BOOK_LIST_MAX, 'principals', (person, at) => {
      if (!isRecord(person)) return person
      const who = called(person, `principal ${at + 1}`)
      return {
        ...person,
        role: text(person['role'], `${who}'s role`),
        identityString: text(person['identityString'], `${who}'s identity`),
        guardrail: text(person['guardrail'], `${who}'s guardrail`),
      }
    }),
    locations: list(raw['locations'], BOOK_LIST_MAX, 'locations', (place, at) =>
      isRecord(place)
        ? {
            ...place,
            look: text(place['look'], `${called(place, `location ${at + 1}`)}'s look`),
          }
        : place,
    ),
    chapters: list(raw['chapters'], Number.POSITIVE_INFINITY, 'chapters', (chapter, at) =>
      isRecord(chapter)
        ? {
            ...chapter,
            moodShift: text(chapter['moodShift'], `chapter ${at + 1}'s mood shift`),
            keyImage: text(chapter['keyImage'], `chapter ${at + 1}'s key image`),
          }
        : chapter,
    ),
    finalImage: text(raw['finalImage'], 'the final image'),
  }
}

export function parseDirectorsBook(
  text: string,
  chapterCount: number,
  note: Note = ignoreRepairs,
  castMode: CastMode = 'real',
): DirectorsBook {
  // Cast coverage is reported by `castWarnings` on the plan screen rather
  // than enforced here: a book that covers four of five people plans four.
  const raw = parseJsonCompletion(text, Envelope, "director's book")
  const parsed = DirectorsBookSchema.safeParse(repairDirectorsBook(raw, note, castMode))
  if (!parsed.success) {
    throw new ValidationError(`The director's book is malformed: ${formatIssues(parsed.error)}`, {
      field: "director's book",
    })
  }
  const numbers = parsed.data.chapters.map((chapter) => chapter.chapter)
  const expected = Array.from({ length: chapterCount }, (_, index) => index + 1)
  if (numbers.join(',') !== expected.join(',')) {
    throw new ValidationError(
      `The director's book covers chapters [${numbers.join(', ')}] but the script has ${chapterCount}.`,
      { field: "director's book" },
    )
  }
  return parsed.data
}

// ---------------------------------------------------------------------------
// Mock mode
// ---------------------------------------------------------------------------

/**
 * Deterministic book for `MOCK_PROVIDERS=1`. One anonymous principal, so the
 * guardrail and identity fields are exercised on the plan screen without a
 * real name ever appearing in a fixture.
 */
/**
 * The mock book's characters in invented mode: the default protagonist first,
 * then the cast's invented members. A name already listed, in any case, is
 * listed once (the cast's version, so a redraft keeps its look), and the book
 * never exceeds the character limit.
 */
function mockCharacters(
  cast: readonly DirectionCastInput[],
  protagonist?: string,
): DirectorsBook['characters'] {
  const byName = new Map<string, DirectorsBook['characters'][number]>()
  const add = (character: DirectorsBook['characters'][number]) =>
    byName.set(character.name.trim().toLowerCase(), character)
  // The channel's own protagonist, when the film has one, stands for the viewer instead.
  if (!protagonist) {
    add({
      name: '[mock] Maya',
      role: '[mock] the viewer',
      identityString: '[mock] late twenties, grey hoodie',
      guardrail: '[mock] never mocked',
    })
  }
  for (const member of cast.filter((member) => member.kind === 'invented')) {
    add({
      name: member.name,
      role: member.role,
      identityString: member.identityString || `[mock] ${member.name}, ${member.role}`,
      guardrail: '[mock] never mocked',
    })
  }
  return [...byName.values()].slice(0, BOOK_CHARACTERS_MAX)
}

export function mockDirectorsBook(input: {
  caseTitle: string
  chapterCount: number
  cast?: readonly DirectionCastInput[]
  castMode?: CastMode
  /** The name of the channel's recurring character, when the film's cast holds one. */
  protagonist?: string
  /** The project's sets: reused by exact name, as the prompt asks (decision 535). */
  sets?: readonly DirectionSetInput[]
  /**
   * The removed people (decision 536): named again exactly, after the live
   * cast, as the prompt asks when the film still needs them. Their look is new.
   */
  removedCast?: readonly DirectionRemovedCastInput[]
}): DirectorsBook {
  const invented = input.castMode === 'invented'
  const removed = removedForMode(input.castMode ?? 'real', input.removedCast ?? []).map(
    (member) => ({ ...member, identityString: '' }),
  )
  const people = [...(input.cast ?? []), ...removed]
  const headquarters = {
    name: '[mock] Headquarters',
    look: '[mock] glass box on a business park, grey sky',
  }
  const known = (input.sets ?? []).map((set) => ({
    name: set.name,
    look: set.look || `[mock] ${set.name}`,
  }))
  const locations = [
    ...known,
    ...(known.some((set) => set.name.toLowerCase() === headquarters.name.toLowerCase())
      ? []
      : [headquarters]),
  ].slice(0, BOOK_LIST_MAX)
  const families = ['environment', 'document', 'human', 'data', 'map', 'object'] as const
  const castPrincipals = (invented ? [] : people).map((member) => ({
    name: member.name,
    role: member.role,
    depiction: 'likeness' as const,
    identityString: member.identityString || `[mock] ${member.name}, ${member.role}`,
    guardrail: '[mock] never handling cash; never in handcuffs; never mocked',
  }))
  return {
    visualThesis: `[mock] ${input.caseTitle}: a company that looked solid from the street and hollow from inside.`,
    eraLocks: [{ span: '2011 to 2020', rules: '[mock] flat screens, glass offices, smartphones' }],
    palette: {
      accent: '#c9a227',
      temperature: 'cold',
      note: '[mock] gold only on money and signatures',
    },
    motifs: [
      '[mock] reflections in dark glass',
      '[mock] empty chairs',
      '[mock] printed pages under lamplight',
    ],
    anchorObject: '[mock] a bound annual report',
    neverShow: ['[mock] cash in bags'],
    characters: invented ? mockCharacters(people, input.protagonist) : [],
    principals: [
      ...castPrincipals,
      {
        name: '[mock] The chief executive',
        role: 'chief executive',
        depiction: 'anonymous',
        identityString: '[mock] man in his forties, dark suit, face turned from camera',
        guardrail: '[mock] shown at podiums and in corridors; never at a desk with documents',
      },
    ],
    locations,
    chapters: Array.from({ length: input.chapterCount }, (_, index) => ({
      chapter: index + 1,
      dominantShotFamily: families[index % families.length]!,
      moodShift: `[mock] chapter ${index + 1} tightens`,
      keyImage: `[mock] the key image of chapter ${index + 1}`,
    })),
    finalImage: '[mock] the headquarters at night, one floor lit',
  }
}
