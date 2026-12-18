import {
  BOOK_CHARACTERS_MAX,
  BOOK_CHARACTERS_WITH_PROTAGONIST_MAX,
  BOOK_ERA_LOCKS_MAX,
  BOOK_LIST_MAX,
  BOOK_MOTIFS,
  BOOK_OCCUPANTS_MAX,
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
import { capList, dropItems, ignoreRepairs, trimField } from './repair'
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
  /** The unnamed people tied to this set, one per line as `label: look`, joined by "; ". */
  occupants?: string
}

export interface DirectionChapterInput {
  title: string
  paragraphs: readonly string[]
  /** The open question this chapter plants, from the outline. */
  question?: string | undefined
  /** What this chapter deliberately withholds, from the outline. */
  withhold?: string | undefined
}

const bookShape = (mode: CastMode, protagonist?: string) => `Return JSON of this exact shape:
{
  "visualThesis": string (one or two sentences: what this film looks like, including its people, and why),
  "eraLocks": [{"span": "1995 to 2008", "rules": "period-correct objects, named"}],
  "palette": {"accent": "#hex", "temperature": "cold"|"neutral"|"warm", "note": string},
  "motifs": [string, string, string] (exactly three recurring visual motifs),
  "anchorObject": string,
  "neverShow": [string] (this story's exclusions, beyond the bible's),
  "principals": [{"name", "role", "depiction": "likeness"|"anonymous"|"archival-only",
                  "identityString": string, "guardrail": string}],
${mode === 'invented' ? '  "characters": [{"name", "role", "identityString", "guardrail"}],\n' : ''}  "locations": [{"name", "look", "occupants"?: [{"label", "look"}]}],
  "chapters": [{"chapter": number (1-based, one entry per chapter, in order),
                "dominantShotFamily": "environment"|"document"|"human"|"data"|"map"|"object",
                "moodShift": string, "keyImage": string}],
  "finalImage": string
}

Limits (the app checks them): every text value at most ${BOOK_TEXT_MAX} characters;
1 to ${BOOK_ERA_LOCKS_MAX} era locks; exactly ${BOOK_MOTIFS} motifs; at most ${BOOK_LIST_MAX} never-shows,
${BOOK_LIST_MAX} principals and ${BOOK_LIST_MAX} locations (each with at most ${BOOK_OCCUPANTS_MAX} occupants)${mode === 'invented' ? characterLimit(protagonist) : ''}; one chapter entry per chapter, numbered as given.`

/** The character cap as the limits line says it: the cast protagonist does not count (decision 544). */
function characterLimit(protagonist?: string): string {
  return protagonist
    ? `, at most ${BOOK_CHARACTERS_WITH_PROTAGONIST_MAX} characters (${protagonist} and up to ${BOOK_CHARACTERS_MAX} others)`
    : `, at most ${BOOK_CHARACTERS_MAX} characters`
}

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

/**
 * The same slot in invented mode: the recurring people are characters made up
 * for the film. With the channel's recurring character cast (decision 544) the
 * first rule names them, so no other character can read as the viewer by
 * position, and they do not count toward the cap.
 */
const inventedBookRules = (protagonist?: string) => `${
  protagonist
    ? `- "characters" are the film's recurring invented people: ${protagonist} first, the protagonist already cast, who stands for "you" in the narration, then only people who appear in more than one location, as few as the story allows, at most ${BOOK_CHARACTERS_MAX} others. No other character stands for the viewer. Each
  other character has an ordinary invented first name, never a real or public person's
  name, unique within the film.
`
    : `- "characters" are the film's recurring invented people: only people who appear in
  more than one location, as few as the story allows, at most ${BOOK_CHARACTERS_MAX} characters, the
  first always the protagonist, who stands for "you" in the narration. Each
  has an ordinary invented first name, never a real or public person's
  name, unique within the film.
`
}- A character's "identityString" is the look: age range, build, hair, skin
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
  drop a cast member.
- A character close to the protagonist is the one their look makes
  realistic: a man's partner is his wife, a woman's partner is her husband.
  The role names the relation in those words ("Sam's wife", "Sam's
  husband"), never "partner" or "spouse", and the look matches it.`

/**
 * Who is cast and who is only furniture (the set-occupants change). A person
 * seen in more than one location is a character or a principal, so the film
 * can keep one face across rooms. An unnamed person who belongs to a single
 * place is that place's occupant: described once with the set, drawn the same
 * in every still there, never cast. Both cast modes share it.
 */
export const CASTING_RULE = `- A person the claims name is always a principal, in one location or many.
  For every other recurring person, the test is the locations: one who
  appears in more than one location is cast (a character in an invented film,
  an anonymous principal in a real one). An unnamed person who belongs to
  one location (a family at its table, the staff of an office) is listed under
  that location's "occupants" instead, each with a label ("the father") and a
  one-line look (age range, build, hair, everyday clothing), at most ${BOOK_OCCUPANTS_MAX} per
  location. Passers-by and crowds stay anonymous and are never listed. An
  occupant is never a real person and never a cast member.`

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
    sets
      .map(
        (set) =>
          `- ${set.name}` +
          (set.look ? `. Look: ${set.look}` : '') +
          (set.occupants ? `. Occupants: ${set.occupants}` : ''),
      )
      .join('\n') +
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
      ? `- The protagonist is already cast: ${input.protagonist.name}, ${input.protagonist.role.trim().replace(/\.+$/, '')}. Use them for the viewer, the 'you' of the narration, and list them first under "characters" with that exact name and their look copied verbatim. Any other cast member whose role calls them the protagonist or the viewer is an extra now: keep them with a new role that says who they are to ${input.protagonist.name}. Never a second protagonist.\n`
      : ''
  const protagonistName =
    mode === 'invented' ? input.protagonist?.name.trim() || undefined : undefined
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
${mode === 'invented' ? inventedBookRules(protagonistName) : REAL_BOOK_RULES}
${CASTING_RULE}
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

${bookShape(mode, protagonistName)}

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

/** A value with no text in it: missing, not a string, or only spaces. */
function isBlank(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === ''
}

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
 * `BOOK_CHARACTERS_MAX`. With the channel's recurring character cast
 * (decision 544) that character is placed first and one more is kept, so
 * the cap never cuts them.
 */
export function repairDirectorsBook(
  raw: unknown,
  note: Note = ignoreRepairs,
  castMode: CastMode = 'real',
  protagonist?: BookProtagonist,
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
        ? list(
            protagonist
              ? placeProtagonist(raw['characters'], protagonist, note)
              : raw['characters'],
            protagonist ? BOOK_CHARACTERS_WITH_PROTAGONIST_MAX : BOOK_CHARACTERS_MAX,
            'characters',
            (person, at) => {
              if (!isRecord(person)) return person
              const who = called(person, `character ${at + 1}`)
              return {
                ...person,
                role: text(person['role'], `${who}'s role`),
                identityString: text(person['identityString'], `${who}'s look`),
                guardrail: text(person['guardrail'], `${who}'s guardrail`),
              }
            },
          )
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
            // Absent or null stays absent; one blank occupant is dropped, not the book.
            ...(place['occupants'] === undefined || place['occupants'] === null
              ? { occupants: undefined }
              : {
                  occupants: list(
                    dropItems(
                      place['occupants'],
                      (person) =>
                        isRecord(person) && (isBlank(person['label']) || isBlank(person['look']))
                          ? 'it had no label or no look'
                          : null,
                      (_person, index) =>
                        `${called(place, `location ${at + 1}`)}'s occupant ${index + 1}`,
                      note,
                    ),
                    BOOK_OCCUPANTS_MAX,
                    `${called(place, `location ${at + 1}`)}'s occupants`,
                    (person, index) =>
                      isRecord(person)
                        ? {
                            ...person,
                            label: text(
                              person['label'],
                              `${called(place, `location ${at + 1}`)}'s occupant ${index + 1}`,
                            ),
                            look: text(
                              person['look'],
                              `${called(place, `location ${at + 1}`)}'s occupant ${index + 1}'s look`,
                            ),
                          }
                        : person,
                  ),
                }),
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
  /** The channel's recurring character, already cast (decision 544): placed first, never cut. */
  protagonist?: BookProtagonist,
): DirectorsBook {
  // Cast coverage is reported by `castWarnings` on the plan screen rather
  // than enforced here: a book that covers four of five people plans four.
  const raw = parseJsonCompletion(text, Envelope, "director's book")
  const parsed = DirectorsBookSchema.safeParse(
    repairDirectorsBook(raw, note, castMode, castMode === 'invented' ? protagonist : undefined),
  )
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
  if (castMode !== 'invented') return parsed.data
  return { ...parsed.data, characters: checkCharacters(parsed.data.characters, note) }
}

/**
 * The channel's recurring character as the parser needs it (decision 544):
 * the cast's name, role, look and guardrail.
 */
export interface BookProtagonist {
  name: string
  role: string
  identityString: string
  guardrail?: string
}

/** A character's guardrail when neither the book nor the cast wrote one. */
const PROTAGONIST_GUARDRAIL = "Nothing beyond the bible's own people rules."

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

/**
 * The characters with the cast protagonist first (decision 544): moved there
 * when the book listed them later, added when it left them out, so the cap
 * after this never cuts them and no other character takes first place, the
 * place the craft reads as "you". The look is the cast's, verbatim: the
 * portrait was drawn from it. Anything but a list is left for the schema.
 */
function placeProtagonist(value: unknown, protagonist: BookProtagonist, note: Note): unknown {
  if (value !== undefined && !Array.isArray(value)) return value
  const list: unknown[] = Array.isArray(value) ? value : []
  const name = protagonist.name.trim()
  const key = name.toLowerCase()
  const at = list.findIndex(
    (item) => isRecord(item) && nonEmpty(item['name']) && item['name'].trim().toLowerCase() === key,
  )
  const found = at >= 0 && isRecord(list[at]) ? list[at] : {}
  const placed = {
    ...found,
    name,
    role: nonEmpty(found['role']) ? found['role'] : protagonist.role.trim() || 'the viewer',
    identityString: protagonist.identityString.trim() || found['identityString'],
    guardrail: nonEmpty(found['guardrail'])
      ? found['guardrail']
      : protagonist.guardrail?.trim() || PROTAGONIST_GUARDRAIL,
  }
  if (at !== 0) {
    note({
      action: 'noted',
      field: name,
      reason:
        at < 0
          ? 'added first under characters, as the protagonist already cast'
          : 'moved first under characters, as the protagonist already cast',
    })
  }
  return [placed, ...list.filter((_, index) => index !== at)]
}

/**
 * Whether a role says its character stands for the viewer: "the protagonist",
 * "the viewer", "the 'you' of the narration". "The viewer's sister" is a
 * relation to the viewer, not a claim.
 */
export function claimsTheViewer(role: string): boolean {
  return /\bprotagonist\b|\bthe viewer\b(?!['’]s)|\bthe\s+['"‘’“”]?you['"‘’“”]?\s+of the narration\b/i.test(
    role,
  )
}

type LookSex = 'man' | 'woman'

/** A man or a woman, as the look's first word for either says; null when it says neither. */
export function sexOfLook(look: string): LookSex | null {
  const match = /\b(man|male|gentleman|boy|woman|female|lady|girl)\b/i.exec(look)
  if (!match) return null
  return /^(man|male|gentleman|boy)$/i.test(match[1]!) ? 'man' : 'woman'
}

const PARTNER_WORDS = 'partner|spouse|wife|husband|girlfriend|boyfriend'

/** What the owner asked for (decision 544): a man's partner is his wife, a woman's her husband. */
const PARTNER_OF: Record<LookSex, { word: string; pronoun: string; looks: LookSex }> = {
  man: { word: 'wife', pronoun: 'his', looks: 'woman' },
  woman: { word: 'husband', pronoun: 'her', looks: 'man' },
}

/** The sex a relation word names; null for the neutral words, which are corrected. */
const PARTNER_SEX: Record<string, LookSex | null> = {
  partner: null,
  spouse: null,
  wife: 'woman',
  girlfriend: 'woman',
  husband: 'man',
  boyfriend: 'man',
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The characters checked against the protagonist, the first of them
 * (decision 544). Refused, so the book is asked once more with the reason: a
 * second character whose role claims the viewer, and a partner of the
 * protagonist who is not a man's wife or a woman's husband, or whose look
 * does not match. Corrected in place: "partner" or "spouse" in a role becomes
 * "wife" or "husband". Nothing is decided about a partner when the
 * protagonist's look says neither man nor woman.
 */
function checkCharacters(
  characters: DirectorsBook['characters'],
  note: Note,
): DirectorsBook['characters'] {
  const [protagonist, ...others] = characters
  if (!protagonist) return characters
  const name = protagonist.name.trim()
  for (const other of others) {
    if (claimsTheViewer(other.role)) {
      throw new ValidationError(
        `${other.name}'s role ("${other.role}") claims the viewer, but ${name} is the protagonist: give ${other.name} a role that says who they are to ${name}.`,
        { field: "director's book" },
      )
    }
  }
  const sex = sexOfLook(protagonist.identityString)
  if (!sex) return characters
  const expected = PARTNER_OF[sex]
  const who = escapeRegExp(name)
  const relation = new RegExp(
    `(\\b${who}['’]s\\s+)(${PARTNER_WORDS})\\b|\\b(${PARTNER_WORDS})(\\s+of\\s+${who})\\b`,
    'i',
  )
  return [
    protagonist,
    ...others.map((other) => {
      const match = relation.exec(other.role)
      if (!match) return other
      const word = (match[2] ?? match[3]!).toLowerCase()
      const wordSex = PARTNER_SEX[word] ?? null
      if (wordSex === sex) {
        throw new ValidationError(
          `${other.name} is written as ${name}'s ${word}, but ${name} is a ${sex}: cast ${expected.pronoun} ${expected.word}, with a ${expected.looks}'s look.`,
          { field: "director's book" },
        )
      }
      const relationWord = wordSex === null ? expected.word : word
      const role =
        wordSex !== null
          ? other.role
          : match[2] !== undefined
            ? other.role.replace(relation, `$1${expected.word}`)
            : other.role.replace(relation, `${expected.word}$4`)
      if (role !== other.role) {
        note({ action: 'corrected', field: `${other.name}'s role`, from: other.role, to: role })
      }
      if (sexOfLook(other.identityString) === sex) {
        throw new ValidationError(
          `${other.name}, ${name}'s ${relationWord}, has a ${sex}'s look: write a ${expected.looks}'s look for ${name}'s ${relationWord}.`,
          { field: "director's book" },
        )
      }
      return role === other.role ? other : { ...other, role }
    }),
  ]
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
    locations: locations.map((place) => ({ ...place, occupants: [] })),
    chapters: Array.from({ length: input.chapterCount }, (_, index) => ({
      chapter: index + 1,
      dominantShotFamily: families[index % families.length]!,
      moodShift: `[mock] chapter ${index + 1} tightens`,
      keyImage: `[mock] the key image of chapter ${index + 1}`,
    })),
    finalImage: '[mock] the headquarters at night, one floor lit',
  }
}
