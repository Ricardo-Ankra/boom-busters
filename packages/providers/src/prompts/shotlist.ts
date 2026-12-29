import {
  figureDigitGroups,
  GRAPHIC_INTENT_MAX,
  GRAPHIC_INTENT_REFS_MAX,
  minShotSeconds,
  MAX_CHARACTER_REFERENCES,
  parseOccupants,
  HERO_SLOTS_ENABLED,
  PlannedSlotSchema,
  PlannedBriefSchema,
  renderDirectorsBook,
  splitSentences,
  STILL_GENERATIONS,
  ValidationError,
  castRealPeople,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  DirectorsBook,
  Medium,
  OpeningPace,
  PlannedBrief,
  PlannedSlot,
  ShotListOutput,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { claimList, type ScriptClaim } from './script'
import { fillSlots, literalBibleText } from './bible'
import { directionCraft, directionRules } from './direction-craft-text'
import {
  forMedium,
  PEOPLE_RULES_PAINTING_SWAPS,
  SCENE_ONLY_PAINTING_SWAPS,
  SET_RULES_PAINTING_SWAPS,
  SHOTLIST_PAINTING_SWAPS,
} from './medium-swaps'
import { minShotRule } from './min-shot-rule'
import { splitPhrases } from './phrases'
import { formatIssues, parseJsonCompletion } from './json'
import { outputBudget, SHOT_LIST_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * The shot-list prompt (build spec section 7.4): the approved script becomes
 * a timed visual plan, one Haiku call per chapter.
 *
 * Per chapter rather than whole-script for the same reasons the self-check
 * runs per chapter: the claim list is the shared cacheable prefix, one bad
 * output re-buys one chapter's plan rather than the whole board, and a
 * chapter's slots fan out to resolution the moment its plan lands.
 *
 * The model plans against paragraphs, never against milliseconds. It sees
 * each paragraph's narration length in seconds (real numbers — the voice
 * stage has already been approved, so every duration is a measured take, not
 * an estimate) and anchors each slot to a paragraph index. The runner turns
 * those anchors into start times deterministically; asking a language model
 * to do timeline arithmetic is asking for drift.
 */

/**
 * What a planned graphic is (decision 289): an intent and the claims it rests
 * on, never a design. The graphics designer writes the graphic afterwards
 * (as code since decision 295), so the shot list and the retype prompt share
 * these two pieces and cannot drift. The shape has no leading bullet and the
 * rules no leading dash, so each caller places them in its own list.
 */
export const GRAPHIC_INTENT_SHAPE = `{"type": "graphic", "coversText", "description", "motion", "transition",
   "intent": what the graphic must get across, in one or two sentences,
   "intentRefs": [claim numbers the beat rests on]}`

/** What the intent rules open with, and what a documentary's say instead. */
const ANY_BEAT = `A "graphic" is for any beat a motion designer could illustrate: a figure, a comparison, a
  timeline of dated moments, a diagram of who did what to whom, a flow or cycle of steps, a
  list, a contrast of two ideas, a simple diagram that illustrates what the narration describes,
  or the narration's own words set as kinetic type. A graphic needs no number and no claim.`
const EARNED_BEAT = `A "graphic" is for a beat a drawing explains better than a picture could: a comparison, a
  timeline of dated moments, a diagram of who did what to whom, a flow or cycle of steps, a
  contrast of two ideas. A graphic needs no number and no claim.`

const graphicIntentRules = (beat: string): string => `${beat}
  You do not design it: a designer writes it afterwards from your "intent" (what the viewer
  must take away, not how it looks) and the claims you list in "intentRefs".
  "intentRefs" lists at most ${GRAPHIC_INTENT_REFS_MAX} claim numbers: the claims the beat rests on, most important
  first, and is empty when the beat rests on none. "intent" is at most ${GRAPHIC_INTENT_MAX} characters.`

export const GRAPHIC_INTENT_RULES = graphicIntentRules(ANY_BEAT)
/** The same rules for a documentary, whose graphics never retype the narrator (decision 582). */
export const DOCUMENTARY_INTENT_RULES = graphicIntentRules(EARNED_BEAT)

/** The share of a documentary's narration its drawn shots should carry, and the most (decision 582). */
export const DRAWN_SHARE_AIM = 0.2
export const DRAWN_SHARE_MAX = 1 / 3

/**
 * A documentary's rules for what is on screen (decision 582). The review of
 * the Mistral film found the pictures repeating the narrator: drawn shots took
 * more than a third of it, many of them the spoken sentence set in type, and
 * the same few rooms came back all film.
 */
const DOCUMENTARY_PICTURE_RULES = `- A drawn shot ("chart", "map" or "graphic") earns its place only when it compares things, explains how something works, or reveals a turn the sentence alone cannot show.
  Together they carry about a fifth of the chapter's narration and never more than a third of it.
  One figure said in passing, a name, a date, a price or a product version is not a drawing: put it under a picture of the person or the place it is about.
- Never plan a graphic that sets the narrator's own sentence in type: the viewer is already hearing it. State in "intent" what the picture adds to the sentence. If it adds nothing, plan a picture instead.
- "map" only where a distance or a route is the point, at most one in a chapter. Each label is the place name alone, with no note in brackets and no description after a comma. Places so close that they would land on one spot are one location.
- The film's very first shot is a person or a place, never a chart, a map or a graphic: those build from an empty frame.
- The people carry the film. Where the sentence is about what someone did, said or decided, show that person doing it, or the place it happened. An empty office, a generic city or a screen of code says nothing about them.
- Do not repeat yourself. In one chapter no set carries more than three shots, no prop, screen or background carries more than two, and no two stock slots search for the same thing. When the story returns to a room, come back at a new distance with something changed in it.
- A new thought gets a new picture. Keep a shot past eight seconds only when something in it is still developing: a chart building, a route being drawn, a person we need to stay with.
- For "stock", describe the action so a moving clip answers it before a photograph does.
- Let a person be heard. Where a sentence introduces what someone said on camera, on a stage or
  before a committee, plan "archival" on that sentence: the producer can stop the narration there and
  play the clip with its own sound. "mustShow" names the person, the occasion and the words to find,
  as the claims give them. At most one in a chapter, and only for words the claims say were spoken
  aloud, never for a written statement or a post.`

/** The pre-documentary line: a chart or a map before another stock shot. */
const PREFER_DRAWN = `- Prefer "chart" wherever the narration cites numbers and "map" wherever it
  moves between places — these carry the story better than another stock shot.`

/**
 * The planner's own line between a graphic and a chart (decision 470). The
 * shot list alone says it: a retype to graphic is the producer's choice, and
 * this sentence there gave the model a reason to refuse it ("a value moving
 * through time belongs in a chart").
 */
export const GRAPHIC_NOT_A_CHART = `A graphic is never a chart with fewer points: a value moving through
  time is a "chart".`

export interface ShotParagraph {
  index: number
  text: string
  /** Measured narration length of this paragraph, from its approved take. */
  seconds: number
}

/**
 * Answer-token budget for a chapter's shot list, sized from its narration.
 *
 * The flat 8,000 the prompt shipped with was enough while a brief was a
 * query and a sentence. Under the Director's Book (decision 252) every brief
 * carries a shot size, and a still prompt carries the scene and an identity
 * string, so a slot runs 300 to 400 tokens and a six-minute chapter no
 * longer fits: the first live run cut off mid-JSON, three retries at full
 * price.
 *
 * Slots are at least 4 s, so narration seconds / 5 is a generous count of how
 * many the model could plan; 400 tokens each is the long end of a still.
 * Over-asking costs nothing (max_tokens is a ceiling, the ledger settles on
 * tokens produced); under-asking costs the whole call. `outputBudget` adds
 * thinking headroom and clamps to the provider ceiling.
 */
export const SHOT_LIST_FLOOR_TOKENS = 8000
const SECONDS_PER_PLANNED_SLOT = 5
const TOKENS_PER_SLOT = 400

/**
 * The paragraphs that start inside the opening window (by their `index`): a
 * paragraph starting at 85 s of a 90 s window is opening though it runs past
 * it; one starting at 90 s is body. `chapterStartSeconds` is the narration of
 * every earlier chapter.
 */
export function openingParagraphIndexes(
  paragraphs: readonly ShotParagraph[],
  chapterStartSeconds: number,
  opening: OpeningPace | null,
): Set<number> {
  const indexes = new Set<number>()
  if (!opening) return indexes
  let startMs = chapterStartSeconds * 1000
  for (const paragraph of paragraphs) {
    if (startMs < opening.windowMs) indexes.add(paragraph.index)
    startMs += paragraph.seconds * 1000
  }
  return indexes
}

export function shotListAnswerTokens(
  paragraphs: readonly ShotParagraph[],
  opening: OpeningPace | null = null,
  chapterStartSeconds = 0,
): number {
  const fast = openingParagraphIndexes(paragraphs, chapterStartSeconds, opening)
  const seconds = (wanted: boolean): number =>
    paragraphs
      .filter((paragraph) => fast.has(paragraph.index) === wanted)
      .reduce((sum, paragraph) => sum + paragraph.seconds, 0)
  // Opening narration is planned at the opening's shot length, the rest as before.
  const slots = opening
    ? Math.ceil(seconds(false) / SECONDS_PER_PLANNED_SLOT + seconds(true) / opening.shotSeconds)
    : Math.ceil(seconds(false) / SECONDS_PER_PLANNED_SLOT)
  return Math.max(SHOT_LIST_FLOOR_TOKENS, slots * TOKENS_PER_SLOT)
}

/**
 * Who the producer has photographed and which rooms the film holds, as the
 * planner and "Draft a different brief" both read them (decisions 253, 264,
 * 276). One source, so a redraft can put a person in a set exactly as the
 * plan does.
 */
export function referencesPrefix(
  photographed: readonly string[],
  sets: readonly { name: string; look: string; layout?: string; occupants?: string }[],
): string {
  return (
    (photographed.length > 0
      ? `\n\nPhotographed (the producer holds reference photographs of these people; ` +
        `their "Identity" line above is planning context for you and must never ` +
        `be written into a prompt):\n${photographed.map((name) => `- ${name}`).join('\n')}`
      : '') +
    (sets.length > 0
      ? `\n\nSets (the rooms this film returns to; the producer holds reference ` +
        `photographs of each, so naming one puts the shot in that exact room):\n` +
        sets
          .map((set) => {
            const inventory = (set.layout ?? '').trim()
            const people = parseOccupants(set.occupants ?? '')
            // The people who live in the room, by label and a short look, so the
            // planner can flag a shot that shows them.
            const occupantLine =
              people.length > 0
                ? `\n  Occupants: ${people
                    .map((person) =>
                      person.look === '' ? person.label : `${person.label} (${person.look})`,
                    )
                    .join('; ')}`
                : ''
            // One description per room (decision 287): the inventory once it
            // exists; the look only before. Naming both let a still's prompt
            // repeat furniture the inventory never counted.
            return inventory
              ? `- ${set.name}\n${inventory
                  .split(/\r?\n/)
                  .filter((line) => line.trim() !== '')
                  .map((line) => `  ${line.trim()}`)
                  .join('\n')}${occupantLine}`
              : `- ${set.name}: ${set.look}${occupantLine}`
          })
          .join('\n')
      : '')
  )
}

/**
 * The three kinds of people a still may show, and how each is written
 * (decision 253). Which unnamed people a channel's films carry is the
 * channel's own, so the rules are a function of the bible; the result goes
 * into a prompt whose own `fillSlots` leaves the owner's text as typed.
 */
export function peopleRules(
  inUse: BibleInUse,
  protagonist?: string,
  /** Real people the owner cast in an invented film (`castRealPeople`, decision 589). */
  ownerCast: readonly string[] = [],
): string {
  const invented = inUse.bible.castMode === 'invented'
  const template = invented ? INVENTED_PEOPLE_RULES_TEMPLATE : PEOPLE_RULES_TEMPLATE
  const rules = literalBibleText(
    fillSlots(
      forMedium(inUse.bible.medium, template, PEOPLE_RULES_PAINTING_SWAPS, 'people rules'),
      inUse,
    ),
  )
  // The channel's recurring character: shown for the viewer, nowhere else.
  const name = protagonist?.trim()
  if (!invented) return rules
  const exception = ownerCast.length > 0 ? ownerCastRule(ownerCast) : ''
  if (!name) return `${rules}${exception}`
  return `${rules}${exception}  Show ${name} only where the sentence addresses or describes the viewer; shots about other people, rooms, apparatus, a metaphor without a person, graphics and archive do not carry them. Where the sentence speaks of the viewer's partner, wife or husband, show the character the book makes ${name}'s wife or husband. Never show another character in ${name}'s place.\n`
}

/**
 * The exception to rule (c) for the real people the owner cast (decision 589).
 * It names them, so nobody else the claims mention is let in, and it keeps them
 * out of scenes the claims do not establish.
 */
function ownerCastRule(names: readonly string[]): string {
  const list = names.join(', ')
  return `  One exception to (c), and to every other rule that keeps real people out of
  stills, for these names only: ${list}. The producer has cast them, and they are
  written as (a) says. Show one only where the sentence is about them, in a plain
  portrait or at their own work, never doing something the claims do not say they
  did. Every other real person stays out.
`
}

const PEOPLE_RULES_TEMPLATE = `  People come in three kinds and they never mix:
  (a) A name in "Photographed" above. Name them by full name and role and
      write NO physical description of them whatever: no age, build, height,
      hair, beard, glasses, skin or face. The photograph is the likeness.
      Clothing, posture, place, light and what they are doing are yours.
      List them in "depicts" by name alone, never with the role after it.
  (b) A named person NOT in that list. Write their identity string from the
      book as one sentence; it already begins with their full name and role.
      List them in "depicts" by name alone.
  (c) Anyone unnamed: [[example:direction-background-people]], employees, staff, an aide, a driver, a
      crowd. No name and no identity string; the bible's People section says
      how they are written.
`

/**
 * The same rules for a channel whose recurring people are invented characters:
 * a real person the claims name is never generated, so the "named person not
 * photographed" kind becomes a character whose portrait is missing.
 */
const INVENTED_PEOPLE_RULES_TEMPLATE = `  People come in four kinds and they never mix:
  (a) A name in "Photographed" above. Name them by full name and role and
      write NO physical description of them whatever: no age, build, height,
      hair, beard, glasses, skin or face. The photograph is the likeness.
      Clothing, posture, place, light and what they are doing are yours.
      List them in "depicts" by name alone, never with the role after it.
  (b) A character from the book NOT in "Photographed" (their portrait is
      missing): write their look from the book as one sentence, beginning
      with their name; list them in "depicts" by name alone.
  (c) A real person the claims name: never in a still.
      Their beat is an archival slot or a redirect: the apparatus, the room, the paper, the result, or a character living the finding. Never in "depicts".
  (d) Anyone unnamed: [[example:direction-background-people]], employees, staff, an aide, a driver, a
      crowd. No name and no identity string; the bible's People section says
      how they are written.
`

/** How a still is put in one of the film's sets (decisions 264, 275). Sent only when sets exist. */
export const SET_RULES = `  Sets: when the sentence puts us in one of the rooms listed above, name it
  in "set" by name alone, name it in the prompt in the same words, and give
  the still a "camera". "facing" is the wall the camera looks at, by the
  inventory's compass; "position" is where it stands and how high ("the south
  doorway, seated eye height"); "lens" is the lens ("35mm", "85mm, shallow
  focus"). Choose the facing from what the sentence needs in frame, using the
  inventory, and vary facing and position across a chapter's shots of one
  room. The prompt never places the camera and never describes the room; the
  bible's set rules say why. A sentence that happens somewhere else names no set.
  Occupants: when the shot shows the people a room lists under "Occupants", set
  "occupants": true and refer to them by label in the prompt; never describe
  their faces or clothes, the room's occupants carry their own look. A shot of
  the empty room, or of cast members alone, leaves "occupants" out.
`

/**
 * How many cast members' faces a group shot may show clearly (only this many
 * cast reference images travel with a still): any further cast member is framed
 * away from the lens. Sent with or without sets. A room's occupants travel in
 * the occupied view, a separate allowance, so this rule never counts them.
 */
export const GROUP_FRAMING_RULE = (maxFaces: number): string =>
  `  Group shots: a still shows at most ${maxFaces} cast members' faces clearly. Any further
  cast member is turned away, out of focus or at the frame's edge, and the
  prompt says so.
`

/**
 * The planner's own first rule (decision 287 follow-up, task 10a): read
 * "coversText" and let it fill the fields. Decision 287 dropped this bullet
 * because the bible states it too, but the live plan harness followed it less
 * once only the bible said so — a chapter planned fewer sets and no cast
 * member it had shown before. The fields are the planner's own job (spec
 * 6.1), so it comes back here, and "Draft a different brief" shares this same
 * sentence rather than a paraphrase of it.
 */
export function fieldRule(hasSets: boolean): string {
  const setClause = hasSets
    ? `a sentence
  that puts us in one of the rooms listed above names it in "set"; `
    : ''
  return `- Read "coversText" before anything else and let it fill the fields: a sentence
  that names a person shows that person and lists them in "depicts"; ${setClause}an abstract
  sentence is staged with the people it concerns, never an object standing in
  for them.
`
}

/**
 * What "prompt" holds on a still brief, shared with a rebrief (decision 287
 * final review): the planner's own text said this once and the rebrief said
 * something else ("the full text-to-image prompt"), which told a redraft to
 * write the framing, the room and the house line the assembler already adds
 * — the wrong owner for wrong reasons, on the second call alone.
 */
export const SCENE_ONLY_PROMPT =
  '"prompt" is the scene alone: code adds the framing, the room, the references ' +
  'and the house photograph line; write none of them, and no palette, grade, grain or colour code.'

/** `SET_RULES` as a channel's medium reads it: a painted channel has no lens to name. */
export function setRules(medium: Medium): string {
  return forMedium(medium, SET_RULES, SET_RULES_PAINTING_SWAPS, 'set rules')
}

/** `SCENE_ONLY_PROMPT` as a channel's medium reads it. */
export function sceneOnlyPrompt(medium: Medium): string {
  return forMedium(medium, SCENE_ONLY_PROMPT, SCENE_ONLY_PAINTING_SWAPS, 'scene prompt')
}

/** A painted channel's planner is told, in words, that live action is off the menu. */
const NO_STOCK_RULE =
  '- Never emit type "stock". This channel is painted; live-action footage would break it.\n'

const STOCK_SHAPE = `- {"type": "stock", "coversText", "description", "shotSize", "motion", "transition",
   "query", "rejectionCriteria": [string]}
`

function slotShapes(hasSets: boolean, medium: Medium = 'photograph'): string {
  return `Every slot: {"paragraphIndex": number, "seconds": number, "brief": {...}}

Every brief carries "shotSize": "wide"|"medium"|"close"|"macro"|"aerial"|"graphic"
(charts and maps are "graphic").

"brief" is one of, by "type":
${medium === 'painting' ? '' : STOCK_SHAPE}- {"type": "archival", "coversText", "description", "shotSize", "motion", "transition",
   "query", "mustShow", "eraRange"? (ONE string like "1995–2008", never an array)}
- {"type": "still", "coversText", "description", "shotSize", "motion", "transition",
   "prompt", "negativePrompt"?, "depicts"?: [each real person shown by likeness, by
   full name alone: "Jane Doe", never "Jane Doe, chief executive"]${
     hasSets
       ? ',\n   "set"?: the exact name of one set listed above, alone' +
         ',\n   "camera"?: {"facing": "north"|"east"|"south"|"west", "position", "lens"?}' +
         ',\n   "occupants"?: true when the set\'s occupants are in the shot'
       : ''
   }}
- {"type": "hero", "coversText", "description", "shotSize", "motion", "transition",
   "prompt", "cameraMovement", "loop": boolean, "depicts"?} (only when hero is enabled)
- {"type": "chart", "coversText", "description", "motion", "transition",
   "chartKind": "line"|"area"|"bar"|"stacked"|"waterfall",
   "series": [{"label", "unit", "axis"?: "left"|"right",
               "points": [{"x": string, "y": number}]}],
   "dataRefs": [claim number], "takeaway",
   "annotations"?: [{"atX", "text"}], "reveal": "draw-on"|"none"}
Chart kind, chosen by what the data IS, not by habit:
- "line" for a value moving through time. The default for any series whose x
  axis is dates or years.
- "area" for one value through time where the SIZE of it is the point.
- "bar" for comparing separate things, or a handful of periods side by side.
- "stacked" for parts of a whole, where the total matters as much as the split.
- "waterfall" for a bridge from one total to another through named steps; the
  points are LEVELS, not the size of each step.
Never answer with a bar because it is the safe choice. If the producer names a
kind, use it.

Two measures that are not in the same unit ([[example:shotlist-two-units]]) need "axis": "left" on one series and "right" on the other.
On one scale the smaller series flattens onto the floor and is labelled in the
other's unit, which is a chart that lies.
- {"type": "map", "coversText", "description", "motion", "transition",
   "locations": [{"label", "lat": number, "lon": number}] (max 8),
   "route": boolean}
- {"type": "headline", "coversText", "description", "motion", "transition",
   "sourceRef": claim number}
- {"type": "social", "coversText", "description", "motion", "transition",
   "sourceRef": claim number}
- ${GRAPHIC_INTENT_SHAPE}

"motion" is {"kind": "static"} or {"kind": "kenburns", "direction": "in"|"out",
"speed": "slow"|"medium"|"fast"}. Never "pan": the renderer cannot do one.
"transition" is "cut" or "dissolve".`
}

export function buildShotListRequest(input: {
  /** The channel bible the project froze: the house look and the channel's own rules. */
  bible: BibleInUse
  caseTitle: string
  chapterTitle: string
  /** 1-based position in the script; names the Director's Book entry to follow. */
  chapterNumber?: number
  paragraphs: readonly ShotParagraph[]
  claims: readonly ScriptClaim[]
  /** The per-film Director's Book (decision 252). Absent on projects planned before it. */
  direction?: DirectorsBook
  /**
   * Exact names of cast members the producer has photographed (decision 253).
   * Their stills are generated FROM those photographs, so their prompts must
   * carry no physical description at all: the photograph decides the face and
   * a written one only argues with it.
   */
  photographed?: readonly string[]
  /**
   * The film's sets (decision 264): the rooms it returns to, each held as
   * reference photographs. A brief that names one is generated with those
   * photographs attached, so the room is the same room every time. Absent
   * on a project with no sets, and then no rule about them is sent.
   */
  sets?: readonly { name: string; look: string; layout?: string; occupants?: string }[]
  /**
   * Titles of the marks the logo library holds (decision 268, Plan B). A
   * graphic's "logo" may name anyone; naming one from this list means the
   * render finds the mark without an upload first.
   */
  logos?: readonly string[]
  /**
   * The name of the channel's recurring character, when the film's cast holds
   * one (invented mode only): shown only where the narration means "you".
   */
  protagonist?: string
  /** The format's shot hold, a multiplier on the minimums; absent means 1. */
  shotHold?: number
  /** The film tells a plot (`filmIsDocumentary`): its picture rules are sent (decision 582). */
  documentary?: boolean
  /** The format's fast opening; absent or null means the film is planned at one pace. */
  opening?: OpeningPace | null
  /** Narration seconds of every earlier chapter of the film: where this chapter starts on the clock. */
  chapterStartSeconds?: number
  /** The format's body shot length; named on body paragraphs when set. */
  bodyShotSeconds?: number | null
}): LLMTaskRequest {
  const fast = openingParagraphIndexes(
    input.paragraphs,
    input.chapterStartSeconds ?? 0,
    input.opening ?? null,
  )
  const paceNote = (paragraph: ShotParagraph): string =>
    fast.has(paragraph.index)
      ? `, OPENING: about one shot per ${input.opening!.shotSeconds} s`
      : input.bodyShotSeconds
        ? `, about one shot per ${input.bodyShotSeconds} s`
        : ''
  const paragraphList = input.paragraphs
    .map(
      (paragraph) =>
        `[paragraph ${paragraph.index} — ${Math.round(paragraph.seconds)}s of narration${paceNote(paragraph)}]\n${paragraph.text}`,
    )
    .join('\n\n')

  // The claim list and the book are the cacheable prefix: identical for every
  // chapter of one film, exactly like the drafting and self-check prompts.
  const photographed = (input.photographed ?? []).filter((name) => name.trim().length > 0)
  const sets = (input.sets ?? []).filter((set) => set.name.trim().length > 0)
  const logos = (input.logos ?? []).filter((title) => title.trim().length > 0)
  const prefix =
    `Case: ${input.caseTitle}\n\nClaims:\n${claimList(input.claims)}` +
    (input.direction
      ? `\n\nDirector's book:\n${renderDirectorsBook(input.direction, { sets: sets.map((set) => set.name) })}`
      : '') +
    referencesPrefix(photographed, sets) +
    (logos.length > 0
      ? `\n\nLogos (marks the producer holds; a graphic may show them):\n` +
        logos.map((title) => `- ${title}`).join('\n')
      : '')

  const chapterHead =
    input.direction && input.chapterNumber !== undefined
      ? `This is chapter ${input.chapterNumber} of the book: follow its entry.\n\n`
      : ''

  const medium = input.bible.bible.medium
  const planningRules = forMedium(
    medium,
    `Planning rules:
${fieldRule(sets.length > 0)}- Cover every paragraph. A slot runs ${fast.size > 0 ? 2 : 4}-${Math.ceil(15 * (input.shotHold ?? 1))} seconds ("seconds" is always a
  positive number); a paragraph's slots should add up to roughly its narration
  length.
${minShotRule(input.shotHold, fast.size > 0 ? (input.opening ?? null) : null)}
- Every sentence is quoted by exactly one slot: never start a slot's "coversText" inside the sentence another slot quotes.${
      fast.size > 0
        ? ' In an OPENING paragraph a slot may start at a phrase boundary inside a sentence (after a comma, semicolon, colon or dash, or before and, but, because, so, when); everywhere else a slot starts at a sentence.'
        : ''
    }
- Each brief is a full creative direction, not a keyword: subject, composition,
  era, mood and lighting in "description". "coversText" quotes
  the sentence(s) the slot plays under, EXACTLY as written.
${input.documentary ? DOCUMENTARY_PICTURE_RULES : PREFER_DRAWN}
- "chart" is the strictest type: every value in "series" must appear in the
  claim list below, verbatim — never estimate, interpolate or invent a number.
  "dataRefs" lists the claim NUMBERS (e.g. [3, 7]) the values come from. If the
  claims do not contain the numbers, do not make a chart. Every series needs at
  least two points — a single figure is not a chart; put it in a stock or still
  slot instead.
- "stock" queries are 2-5 concrete words; "rejectionCriteria" names what would
  make a result unusable (watermarks, wrong era, modern tech in a period
  segment, identifiable faces).
- "archival" is REAL footage or photographs of the actual subject — named
  buildings, events, people — that the producer sources and uploads by hand.
  Nothing is fetched for these slots (decision 214): "query" is guidance on
  where to look and what to search for, "mustShow" is the test the upload
  must pass. Plan one only where authenticity is the point; every archival
  slot is manual work for a human.
- "still" is an AI-GENERATED image. ${sceneOnlyPrompt(medium)} Write it as the
  bible's "What a still prompt must contain" says: prose, subject first, the
  detail the sentence names, the light of the moment, then lens and camera height
  (a still that names a set is the exception: its lens and camera height go in "camera" instead).
${peopleRules(input.bible, input.protagonist, castRealPeople(input.direction ?? null, photographed))}${GROUP_FRAMING_RULE(MAX_CHARACTER_REFERENCES)}${sets.length > 0 ? setRules(medium) : ''}  Never quote the guardrail:
  it decides what you plan, not what the image model reads, and a model
  reads [[example:shotlist-guardrail-negation]]. Put its concrete
  nouns in "negativePrompt" instead.
  ${STILL_GENERATIONS === 1 ? 'One image is' : `${STILL_GENERATIONS} variants are`} generated per prompt.
- "headline" puts a REAL news headline on screen, in the house clipping
  format. Plan one where the narration leans on what a publication reported:
  [[example:shotlist-headline-cue]].
  "sourceRef" is the NUMBER of the claim whose article it shows, and that
  claim must be marked NEWS ARTICLE in the list above; anything else has no
  article behind it to quote. You write NO part of the card: not the outlet,
  not the headline, not the byline, not the date. Those are read from the
  article itself, so inventing them is impossible rather than discouraged.
  AT MOST ONE headline shot per chapter, and never two in a row: it is a
  bright card in a dark film and it works by being rare.
- "social" puts a REAL post from X on screen as a card. Use a social shot where the narration quotes or refers to a post on X that a claim cites.
  Cite the claim NUMBER marked X POST in the list above; any other claim has no post behind it.
  Never write the post's words, the account's name, its handle or the date: the app reads them from the post.
- ${input.documentary ? DOCUMENTARY_INTENT_RULES : GRAPHIC_INTENT_RULES}
  ${GRAPHIC_NOT_A_CHART}
- Narration may contain bracketed tags — [pause], [sighs]. They are direction
  for the narrator, not content; never plan a visual around one and never quote
  one in "coversText".
${HERO_SLOTS_ENABLED ? '' : '- Never emit type "hero". It is disabled.\n'}${medium === 'painting' ? NO_STOCK_RULE : ''}`,
    SHOTLIST_PAINTING_SWAPS,
    'shot list',
  )

  return {
    task: 'shotlist',
    system: fillSlots(
      `You are planning the visuals for one chapter of a documentary about
[[example:direction-premise]]. The narration is already recorded; your slots are what is
on screen while it plays. The bible below is the house's fixed direction; the
Director's Book in the first message is this film's.

${directionCraft(input.bible.bible)}${directionRules(input.bible)}

Return JSON: {"slots": [...]}

${slotShapes(sets.length > 0, medium)}

${planningRules}`,
      input.bible,
    ),
    messages: [
      { role: 'user', content: prefix },
      {
        role: 'user',
        content: `${chapterHead}Chapter "${input.chapterTitle}":\n\n${paragraphList}`,
      },
    ],
    cacheablePrefixMessages: 1,
    maxTokens: outputBudget(
      shotListAnswerTokens(input.paragraphs, input.opening ?? null, input.chapterStartSeconds ?? 0),
      SHOT_LIST_THINKING_TOKENS,
    ),
  }
}

export interface ShotListParse {
  slots: PlannedSlot[]
  /** Slots dropped because their JSON matched no brief shape, with why. */
  malformed: { index: number; reason: string }[]
}

const ShotListEnvelopeSchema = z.object({
  slots: z.array(z.unknown()).min(1, 'a chapter with narration needs at least one slot'),
})

/**
 * Slot-by-slot rather than one strict parse of the whole list, learned from
 * the first real board: live Haiku's malformations are habits, not noise — a
 * one-point chart series, a zero-second slot — so a retry re-buys the whole
 * chapter's plan and gets the same habit back. Five retries on one chapter
 * failed that way, and the failed *chapter* killed the run. A malformed slot
 * costs a gap on the board that a card can repair; it is never worth the
 * chapter.
 *
 * The envelope stays strict: no JSON, or no slot array at all, is a broken
 * completion, and so is a list where *every* slot is malformed — those throw,
 * and the retry buys a genuinely fresh answer.
 */
export function parseShotList(text: string): ShotListParse {
  const envelope = parseJsonCompletion(text, ShotListEnvelopeSchema, 'shot list')

  const slots: PlannedSlot[] = []
  const malformed: { index: number; reason: string }[] = []
  for (const [index, raw] of envelope.slots.entries()) {
    const result = PlannedSlotSchema.safeParse(raw)
    if (result.success) slots.push(result.data)
    else malformed.push({ index, reason: formatIssues(result.error) })
  }

  if (slots.length === 0) {
    throw new ValidationError(
      `Every slot in the model's shot list was malformed: ${malformed
        .slice(0, 3)
        .map((slot) => `slot ${slot.index} — ${slot.reason}`)
        .join('; ')}`,
      { field: 'shot list' },
    )
  }

  return { slots, malformed }
}

// ---------------------------------------------------------------------------
// Repair (decision 271)
// ---------------------------------------------------------------------------

export interface ShotRepairTarget {
  /** The brief as it stands, in planned or stored form. */
  brief: unknown
  /** What is wrong with it, in the words the plan screen uses. */
  problems: readonly string[]
}

/**
 * One corrective call for the briefs a chapter's craft check flagged.
 *
 * Built on the chapter's own shot-list request: the system prompt and the
 * cacheable prefix (the claim list and the book) are carried unchanged, so the
 * repair is asked under exactly the rules the plan was, and the automatic pass
 * that follows a plan is served that prefix from cache. The answer is briefs,
 * never slots, so a repair can change what a slot shows and never when.
 */
export function buildShotRepairRequest(
  base: LLMTaskRequest,
  targets: readonly ShotRepairTarget[],
  options: {
    allowStockToStill: boolean
    /**
     * The bible the plan was built under. No text here is the channel's (the rules
     * above travel in `base.system`), but every builder takes one, so the
     * psychology sweep covers this one too.
     */
    bible: BibleInUse
  },
): LLMTaskRequest {
  const listing = targets
    .map(
      (target, at) =>
        `Brief ${at + 1}:\n${JSON.stringify(target.brief)}\nProblems:\n` +
        target.problems.map((problem) => `- ${problem}`).join('\n'),
    )
    .join('\n\n')
  const typeRule = options.allowStockToStill
    ? 'Keep each brief\'s "type", except that a "stock" brief whose problem names a person or a set may become a "still".'
    : 'Keep each brief\'s "type" exactly as it is.'
  return {
    ...base,
    messages: [
      ...base.messages,
      {
        role: 'user',
        content:
          'Some briefs in your plan for this chapter break the rules above. Rewrite ONLY ' +
          `these ${targets.length}, fixing every problem listed for each, and keep each ` +
          `brief's "coversText" exactly as it is.\n\n${listing}\n\n${typeRule}\n\n` +
          `Return JSON: {"briefs": [...]} holding exactly ${targets.length} brief ` +
          `object${targets.length === 1 ? '' : 's'}, one per brief above, in the same order.`,
      },
    ],
    maxTokens: outputBudget(
      Math.max(SHOT_LIST_FLOOR_TOKENS, targets.length * TOKENS_PER_SLOT),
      SHOT_LIST_THINKING_TOKENS,
    ),
  }
}

const ShotRepairEnvelopeSchema = z.object({ briefs: z.array(z.unknown()) })

/**
 * A sentence as two copies of it are compared: ends trimmed, whitespace runs
 * made one space, and typography folded (decision 277). A model echoing a
 * sentence often turns curly quotes straight, a dash into a hyphen or an
 * ellipsis into three dots, and a repair refused for that alone was kept
 * silently. The accepted reply still carries the original, exactly.
 */
function normaliseSentence(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .trim()
    .replace(/\s+/g, ' ')
}

/** Why a repair answer was not used; each is said to the producer as written. */
export type ShotRepairKept =
  | 'no answer came back for it'
  | 'the answer was not a valid brief'
  | 'the answer changed the sentence it covers'
  | 'the answer changed its format'

export type ShotRepairAnswer = { brief: PlannedBrief } | { kept: ShotRepairKept }

/**
 * The replacements, one per original, in order. `null` keeps the original:
 * a reply that is missing, malformed, changes a type the caller did not
 * allow, or answers a different sentence than the brief it sits against. A
 * repair can make a brief better and can never make one vanish or land on the
 * wrong slot: a model that skips a brief shifts every later answer up one,
 * and the sentence is how that shift shows, so a reply whose `coversText`
 * differs from the original's (beyond whitespace) is refused rather than
 * overwritten. An accepted reply carries the original `coversText` exactly,
 * because the board anchors a slot to its sentence by it.
 *
 * Stock may become a still only when the call allows it AND the original is
 * cleared for it (`mayBecomeStill`, from the schemas predicate of that name),
 * so the job never retypes more slots than the button disclosed.
 *
 * Throws on an answer that is not JSON at all; the caller decides whether
 * that keeps the plan (the automatic pass) or reports a failure (the button).
 */
export function parseShotRepair(
  text: string,
  originals: readonly { type: string; coversText: string; mayBecomeStill?: boolean }[],
  options: { allowStockToStill: boolean },
): (PlannedBrief | null)[] {
  return parseShotRepairAnswers(text, originals, options).map((answer) =>
    'brief' in answer ? answer.brief : null,
  )
}

/**
 * `parseShotRepair` with the reason each refused answer was kept (decision
 * 277), so the Fix button can say per slot what happened instead of leaving
 * the producer to find the same notes still on screen.
 *
 * An answer shaped as a planned slot (`{"paragraphIndex", "seconds",
 * "brief": {...}}`), which the planning prompt this request extends asks for,
 * is read for its brief.
 */
export function parseShotRepairAnswers(
  text: string,
  originals: readonly { type: string; coversText: string; mayBecomeStill?: boolean }[],
  options: { allowStockToStill: boolean },
): ShotRepairAnswer[] {
  const envelope = parseJsonCompletion(text, ShotRepairEnvelopeSchema, 'shot repair')
  return originals.map((original, at): ShotRepairAnswer => {
    const raw = envelope.briefs[at]
    if (raw === undefined || raw === null) return { kept: 'no answer came back for it' }
    const candidate =
      typeof raw === 'object' && !('type' in raw) && 'brief' in raw
        ? (raw as { brief: unknown }).brief
        : raw
    const parsed = PlannedBriefSchema.safeParse(candidate)
    if (!parsed.success) return { kept: 'the answer was not a valid brief' }
    if (normaliseSentence(parsed.data.coversText) !== normaliseSentence(original.coversText)) {
      return { kept: 'the answer changed the sentence it covers' }
    }
    const next = parsed.data.type
    const allowed =
      next === original.type ||
      (options.allowStockToStill &&
        original.type === 'stock' &&
        next === 'still' &&
        original.mayBecomeStill === true)
    return allowed
      ? { brief: { ...parsed.data, coversText: original.coversText } }
      : { kept: 'the answer changed its format' }
  })
}

// ---------------------------------------------------------------------------
// Mock mode
// ---------------------------------------------------------------------------

/**
 * The mock's stock brief, as the mock shot list and the mock stretch plan both
 * shape it. `index` alternates the shot size, so the plan lint has something
 * honest to read.
 */
export function mockStockBrief(coversText: string, index: number): PlannedBrief {
  return {
    type: 'stock',
    coversText,
    description:
      '[mock] Deserted open-plan office at dusk, cool blue grade, empty desks. ' +
      'No provider planned this slot.',
    shotSize: index % 2 === 0 ? 'wide' : 'medium',
    motion: { kind: 'kenburns', direction: 'in', speed: 'slow' },
    transition: 'cut',
    query: 'empty office dusk',
    rejectionCriteria: ['no watermarks', 'no identifiable faces'],
  }
}

/**
 * Mock shot list: one stock slot per paragraph, plus a chart on the first
 * paragraph when any claims exist and a map on the second when there is one.
 *
 * Every slot quotes its own sentence (the stretch re-plan design): the stock
 * slot takes its paragraph's first sentence and each extra takes the next free
 * one, moving on to a later paragraph when its own has none left. An extra that
 * finds no free sentence anywhere is not planned, since a second slot on a
 * sentence another already quotes is the fault the planning rules forbid. A
 * paragraph's seconds are shared equally between the slots on it.
 *
 * The chart and map are there for the same reason the mock self-check warns:
 * a mock that only ever emitted stock slots would let the chart error card,
 * the claim chips and the map preview all ship untested, and would teach the
 * reviewer that the board is a wall of photographs.
 */
export function mockShotList(input: {
  paragraphs: readonly ShotParagraph[]
  claimCount: number
  /**
   * 1-based positions of claims a headline card may cite (decision 257). The
   * mock cannot judge that itself, and a mock slot the runner then rejects
   * would make the offline board disagree with the live one.
   */
  newsClaimRefs?: readonly number[]
  /**
   * 1-based positions of claims an X post shot may cite (decision 284). Same
   * reasoning as `newsClaimRefs`: the mock cannot judge which claim carries a
   * post, so the caller decides and the mock only shapes the slot.
   */
  socialClaimRefs?: readonly number[]
  /** The claim list's text, in prompt order; the mock plans a graphic only when claim 1 carries a digit. */
  claimTexts?: readonly string[]
  /** Titles the logo library holds (decision 268, Plan B); accepted for callers, unused since decision 289. */
  logoTitles?: readonly string[]
  /** The format's shot hold, a multiplier on the minimums; absent means 1. */
  shotHold?: number
  /** The format's fast opening: its paragraphs are planned a phrase to a slot. */
  opening?: OpeningPace | null
  /** Narration seconds of every earlier chapter of the film. */
  chapterStartSeconds?: number
}): ShotListOutput {
  const fast = openingParagraphIndexes(
    input.paragraphs,
    input.chapterStartSeconds ?? 0,
    input.opening ?? null,
  )
  // Each paragraph as whole sentences, with where each one sits in the text
  // (so a quote is cut from the paragraph exactly as written) and its words.
  // An opening paragraph is cut finer, a phrase to a unit.
  const parts = input.paragraphs.map((paragraph) => {
    const locate = (units: readonly string[]) => {
      let cursor = 0
      return units.map((text) => {
        const start = paragraph.text.indexOf(text, cursor)
        if (start < 0) return null
        cursor = start + text.length
        return { start, end: cursor, words: text.split(/\s+/).filter(Boolean).length }
      })
    }
    const whole = splitSentences(paragraph.text)
    const finer = fast.has(paragraph.index) ? locate(whole.flatMap(splitPhrases)) : []
    // A phrase is found in the text as written; where whitespace differs, keep whole sentences.
    const sentences = (finer.length > 0 && !finer.includes(null) ? finer : locate(whole)) as {
      start: number
      end: number
      words: number
    }[]
    return { sentences, words: sentences.reduce((sum, sentence) => sum + sentence.words, 0) }
  })
  // What a run of sentences is on screen for: mock TTS spaces words evenly
  // over the take, so its share of the paragraph's words is its share of the
  // paragraph's seconds.
  const secondsOf = (at: number, from: number, to: number): number => {
    const paragraph = input.paragraphs[at] as ShotParagraph
    const part = parts[at]!
    const words = part.sentences.slice(from, to).reduce((sum, sentence) => sum + sentence.words, 0)
    return part.words === 0 ? paragraph.seconds : (words / part.words) * paragraph.seconds
  }
  // Every slot quotes consecutive whole sentences [start, end) of one
  // paragraph, enough of them to reach its type's minimum (the stretch re-plan
  // design). The stock slot's run comes first; an extra takes the next free
  // run, moves to a later paragraph when too little is left to reach its
  // minimum, and is dropped when no paragraph can hold it. A paragraph's last
  // slot keeps any sentences left over, so each sentence is quoted once.
  const planned: {
    at: number
    start: number
    end: number
    build: (coversText: string) => PlannedBrief
  }[] = []
  const nextFree = input.paragraphs.map(() => 0)

  const run = (at: number, minimum: number, whole: boolean): number | undefined => {
    const count = parts[at]!.sentences.length
    const start = nextFree[at] as number
    let end = start + 1
    while (end < count && secondsOf(at, start, end) < minimum) end += 1
    if (start >= count) return undefined
    if (secondsOf(at, start, end) < minimum && !whole) return undefined
    return end
  }

  input.paragraphs.forEach((paragraph, at) => {
    // An opening paragraph is a slot a phrase, each quoting that phrase exactly.
    // It takes every unit itself, so no chart or map is planned on it.
    const count = parts[at]!.sentences.length
    if (fast.has(paragraph.index) && count > 0) {
      for (let unit = 0; unit < count; unit += 1) {
        planned.push({
          at,
          start: unit,
          end: unit + 1,
          build: (coversText) => mockStockBrief(coversText, at + unit),
        })
      }
      nextFree[at] = count
      return
    }
    const end = run(at, minShotSeconds('stock', input.shotHold), true)
    if (end !== undefined) nextFree[at] = end
    planned.push({
      at,
      start: 0,
      end: end ?? 0,
      build: (coversText) => mockStockBrief(coversText || '[mock] empty paragraph', at),
    })
  })

  const extra = (
    from: number,
    type: PlannedBrief['type'],
    build: (coversText: string) => PlannedBrief,
  ): void => {
    for (let at = from; at < input.paragraphs.length; at += 1) {
      const start = nextFree[at] as number
      const end = run(at, minShotSeconds(type, input.shotHold), false)
      if (end === undefined) continue
      nextFree[at] = end
      planned.push({ at, start, end, build })
      return
    }
  }

  const [first, second, third] = input.paragraphs

  if (first && input.claimCount > 0) {
    extra(0, 'chart', (coversText) => ({
      type: 'chart',
      coversText,
      description: '[mock] Share-price collapse, drawn on in the accent colour.',
      shotSize: 'graphic',
      motion: { kind: 'static' },
      transition: 'dissolve',
      chartKind: 'line',
      series: [
        {
          label: '[mock] Share price',
          unit: 'EUR',
          points: [
            { x: '2020-06-17', y: 104.5 },
            { x: '2020-06-22', y: 14.44 },
            { x: '2020-06-26', y: 1.28 },
          ],
        },
      ],
      dataRefs: [1],
      takeaway: '[mock] The nine-day collapse.',
      reveal: 'draw-on',
    }))
  }

  if (second) {
    extra(1, 'map', (coversText) => ({
      type: 'map',
      coversText,
      description: '[mock] The money moves from Munich to Manila.',
      shotSize: 'graphic',
      motion: { kind: 'static' },
      transition: 'cut',
      locations: [
        { label: 'Munich', lat: 48.14, lon: 11.58 },
        { label: 'Manila', lat: 14.6, lon: 120.98 },
      ],
      route: true,
    }))
  }

  // A graphic intent in mock mode, so the board and the e2e run exercise it
  // too (decision 289). It cites claim 1, as the live planner would. A claim
  // with no digits still gets no graphic: the designer's figure must cite
  // digits the claim holds (`figureCitesClaim`), and a mock that planned a
  // graphic nothing could honestly design would only fail later.
  const graphicClaimText = input.claimTexts?.[0] ?? ''
  const graphicDigits = figureDigitGroups(graphicClaimText)[0]
  if (first && input.claimCount > 0 && graphicDigits !== undefined) {
    extra(0, 'graphic', (coversText) => ({
      type: 'graphic',
      coversText,
      description: '[mock] The figure, large, with the mark beside it.',
      shotSize: 'graphic',
      motion: { kind: 'static' },
      transition: 'cut',
      intent: '[mock] The figure, large, with the mark beside it.',
      intentRefs: [1],
    }))
  }

  // A headline card in mock mode, so the board and the e2e run have one to
  // show. Mirrors the real rule: it cites a claim, and nothing else.
  if (second && input.newsClaimRefs && input.newsClaimRefs.length > 0) {
    const sourceRef = input.newsClaimRefs[0] as number
    extra(1, 'headline', (coversText) => ({
      type: 'headline',
      coversText,
      description: '[mock] The morning the story broke.',
      shotSize: 'graphic',
      motion: { kind: 'static' },
      transition: 'cut',
      sourceRef,
    }))
  }

  // A social card in mock mode, so the board and the e2e run have one to
  // show. Mirrors the real rule: it cites a claim marked X POST, and nothing
  // else. Planned on the third paragraph, one paragraph past the headline
  // card, so a chapter with both never fights over the same paragraph.
  if (third && input.socialClaimRefs && input.socialClaimRefs.length > 0) {
    const sourceRef = input.socialClaimRefs[0] as number
    extra(2, 'social', (coversText) => ({
      type: 'social',
      coversText,
      description: '[mock] The post the narration quotes.',
      shotSize: 'graphic',
      motion: { kind: 'static' },
      transition: 'cut',
      sourceRef,
    }))
  }

  // A paragraph's last slot runs to its end, so no sentence is left unquoted.
  input.paragraphs.forEach((_, at) => {
    const last = planned.findLast((entry) => entry.at === at)
    if (last) last.end = parts[at]!.sentences.length
  })
  const slots: ShotListOutput['slots'] = planned.map(({ at, start, end, build }) => {
    const paragraph = input.paragraphs[at] as ShotParagraph
    const sentences = parts[at]!.sentences
    const quote =
      end > start ? paragraph.text.slice(sentences[start]!.start, sentences[end - 1]!.end) : ''
    return {
      paragraphIndex: paragraph.index,
      seconds: end > start ? secondsOf(at, start, end) : paragraph.seconds,
      brief: build(quote),
    }
  })

  return { slots }
}
