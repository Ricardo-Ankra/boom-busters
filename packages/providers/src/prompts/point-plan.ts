import {
  CropFocusSchema,
  GRAPHIC_INTENT_REFS_MAX,
  POINT_GRAPHIC_IDEA_MAX,
  PointShotMotionSchema,
  SHORT_RULES,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  CropFocus,
  PointScript,
  PointShotMotion,
  ShortPictures,
  TimelineSlot,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots, literalBibleText } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { WHOLE_MEMORY_RULE } from './medium-swaps'
import { ignoreRepairs, trimText } from './repair'
import { peopleRules, referencesPrefix } from './shotlist'
import type { Note } from './repair'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * One point Short's shot plan (spec 4.2 to 4.5, 5.1 to 5.3): when each shot
 * starts, by word, how it is cropped and moved, and whether it reuses a shot
 * from the long form's numbered library or asks for new stock or a new still.
 */

/** One slot of the long form's master timeline, numbered for this one call (spec 5.1). */
export interface PlanLibraryEntry {
  ref: number
  type: TimelineSlot['type']
  payloadKind: string
  covered: string
  brief: string
  chapterIndex: number
}

export interface PlannedPointShot {
  startWord: number
  crop: CropFocus
  motion: PointShotMotion
  source:
    | { kind: 'library'; ref: number }
    | { kind: 'stock'; query: string }
    // `depicts` and `set` are present only in New for the Short; a film answer is `{ kind, prompt }`.
    | { kind: 'still'; prompt: string; depicts?: string[]; set?: string | null }
    | { kind: 'graphic'; idea: string; claims: number[]; fallback: string }
}

/** One member of the cast the Short's new stills may show (New for the Short). */
export interface PointPlanCast {
  name: string
  role: string
  look: string
  photographed: boolean
}

/** A library entry drawn in code: a designed graphic or a chart card. */
const isGraphicEntry = (e: Pick<PlanLibraryEntry, 'type' | 'payloadKind'>): boolean =>
  e.payloadKind === 'graphic-code' || e.type === 'chart'

/**
 * A film graphic a Graphics only Short may show: one designed in code, which is drawn again for
 * 9:16. A chart card is left out, since only the designed ones move with the words.
 */
const isDesignedEntry = (e: Pick<PlanLibraryEntry, 'payloadKind'>): boolean =>
  e.payloadKind === 'graphic-code'

/** Milliseconds as the seconds the prompt speaks in: 1500 as "1.5". */
const seconds = (ms: number): string => String(ms / 1000)

/** The pacing, graphic, hook and motion rules both modes share (the film text is unchanged byte for byte). */
function pacingRules(pictures: ShortPictures = 'film'): string {
  const R = SHORT_RULES
  const isNew = pictures === 'new'
  return `Pacing:
- A visual change every ${seconds(R.shotMinMs)} to ${seconds(R.shotTargetMaxMs)} seconds. No shot shorter than ${seconds(R.shotMinMs)} seconds and none longer than ${seconds(R.shotMaxMs)}, except a headline, social or chart card, which may hold up to ${seconds(R.cardShotMaxMs)} so it can be read, and a designed graphic (below).
- A shot runs from its first word to the next shot's first word, so choose the words by their times below.
- Cut where a phrase starts: on the first word of a sentence, or the word after a comma, colon or semicolon. Never cut in the middle of a phrase. The app moves a cut made mid-phrase to the nearest phrase start and folds a picture left under ${seconds(R.shotMinMs)} seconds into the shot before it.
${
  isNew
    ? '- A "change" is a new shot. Every still is new and shown once: a shot never brings back an earlier picture with a new crop or motion.'
    : '- A "change" is a new shot, or the same library photo, still or archival picture again with a new crop or motion. To keep up the pace without many pictures, show one such picture as a sequence: wide, then a punch-in on a detail.'
}
- Cuts only. No fades or dissolves.

${isNew ? 'Designed graphics, new ones and the library entries marked (graphic-code):' : 'Designed graphics, the library entries marked (graphic-code):'}
- A designed graphic animates in time with the words spoken over it: each figure lands as the narration says it. It needs those words under it to make sense.
- Start it on the word that brings in its first figure, and give it every sentence that speaks its figures, as one shot. Start the next shot on the word after its last figure; the app then keeps the graphic up ${seconds(R.graphicSettleMs + R.graphicHoldMs)} seconds longer so it can be read, taking that time from the next shot.
- Show each graphic once. Never split one across shots or bring it back with a new crop or motion: every new shot replays its animation from the start.
- A graphic shot has no longest time: it runs as long as its figures are being said, then its hold. Pick graphics whose figures the script actually says.

The hook:
- The first shot starts at word 0, and is the hook picture from the first frame. Give it the "punch" motion, which scales in within the first ${seconds(R.hookPunchByMs)} seconds. Use "punch" again only on an emphasis word.

Motion, one per shot: "kenburns-in" or "kenburns-out" for every photo, still and archival picture so none sits still; "punch" for the hook and for emphasis; "static" only for a code-drawn card (headline, social, chart, map, graphic) that is being read.`
}

export function buildPointPlanRequest(input: {
  bible: BibleInUse
  script: PointScript
  words: readonly { index: number; text: string; startMs: number }[]
  library: readonly PlanLibraryEntry[]
  sourceChapters: readonly number[]
  note: string | null
  pictures?: ShortPictures
  cast?: readonly PointPlanCast[]
  sets?: readonly { name: string; look: string; layout?: string }[]
  claims?: readonly { n: number; text: string }[]
  protagonist?: string
  /** Graphics only: the word the sign-off starts at, which the end card covers. */
  bridgeWord?: number
}): LLMTaskRequest {
  if (input.pictures === 'new') return buildNewPointPlanRequest(input)
  if (input.pictures === 'graphics') return buildGraphicsPointPlanRequest(input)
  const R = SHORT_RULES
  const libraryList = input.library
    .map(
      (e) =>
        `${e.ref}. ${e.type} (${e.payloadKind}), chapter ${e.chapterIndex}. Covered: ${e.covered} Brief: ${e.brief}`,
    )
    .join('\n')
  const wordList = input.words
    .map((w) => `${w.index} ${(w.startMs / 1000).toFixed(1)}s ${w.text}`)
    .join('\n')
  const last = input.words.length - 1
  // A painted channel has no stock footage (photographs would break the painting): the
  // plan offers new stills only. The photograph text below is unchanged byte for byte.
  const painted = input.bible.bible.medium === 'painting'
  const newPictureKinds = painted ? 'still' : 'stock and still together'
  const stockLine = painted
    ? ''
    : `- {"kind": "stock"} is a search query for stock footage or a photo.
`
  const memoryLine = painted ? `\n- ${WHOLE_MEMORY_RULE}` : ''
  const stockSource = painted ? '' : ` | {"kind": "stock", "query": string}`

  return {
    task: 'shotlist',
    system: fillSlots(
      `Plan the shots of one vertical 9:16 Short. You are given its script, its voiced words with the time each is spoken, and a numbered library of the pictures the full video already has.

${pacingRules()}

Reusing the library:
- Prefer pictures from chapters ${input.sourceChapters.join(', ')}, then the rest of the library.
- Use a library picture by its number, exactly as listed. Never invent a number.
- Code-drawn cards are re-laid out for 9:16 and can be used as they are.
- Photos, stills, archival pictures and footage are cover-cropped to 9:16. Give each a crop of "left", "centre" or "right" that keeps its subject in frame, and avoid a picture whose subject would be cut out. For a card, any crop will do.
- The same library picture may appear more than once with a different crop or motion.

New pictures:
- Ask for a new one only when the library has nothing that fits the moment, and at most ${R.newImagesMax} in all, ${newPictureKinds}. Prefer the library.
${stockLine}- {"kind": "still"} is a prompt for a generated image, which is made for a 9:16 vertical frame. Open the prompt with the framing and the main subject ("Vertical 9:16 close-up of ..."): the image model follows the opening words most. Name only what must be in the frame.${memoryLine}

Limits (the app checks them): startWord is a word number from the list below, 0 to ${last}, and each shot's startWord is greater than the one before.

Return exactly:
{"shots": [{"startWord": number, "crop": "left" | "centre" | "right", "motion": "static" | "kenburns-in" | "kenburns-out" | "punch", "source": {"kind": "library", "ref": number}${stockSource} | {"kind": "still", "prompt": string}}]}`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Title: ${input.script.title}`,
          input.script.paragraphs
            .map((p) => `${p.phase.toUpperCase()} (chapter ${p.chapterIndex}): ${p.text}`)
            .join('\n'),
          `Prefer source chapters ${input.sourceChapters.join(', ')}.`,
          `Library:\n${libraryList || '(empty: every shot is new)'}`,
          `Words (number, time, word):\n${wordList}`,
          ...(input.note ? [`Note from the owner: ${input.note}`] : []),
        ].join('\n\n'),
      },
    ],
    // A 20 to 30 shot plan with four still prompts runs 1 100 to 1 700 tokens, and the
    // shotlist model's thinking shares the budget; this is the cost estimate's 3 000.
    maxTokens: outputBudget(3000),
  }
}

/** The request in New for the Short: every still fresh for 9:16, graphics designed for the Short. */
function buildNewPointPlanRequest(
  input: Parameters<typeof buildPointPlanRequest>[0],
): LLMTaskRequest {
  const R = SHORT_RULES
  const cast = input.cast ?? []
  const sets = input.sets ?? []
  const claims = input.claims ?? []
  // Only code-drawn entries are offered; refs keep their master numbers.
  const libraryList = input.library
    .filter(isGraphicEntry)
    .map(
      (e) =>
        `${e.ref}. ${e.type} (${e.payloadKind}), chapter ${e.chapterIndex}. Covered: ${e.covered} Brief: ${e.brief}`,
    )
    .join('\n')
  const wordList = input.words
    .map((w) => `${w.index} ${(w.startMs / 1000).toFixed(1)}s ${w.text}`)
    .join('\n')
  const last = input.words.length - 1
  const castBlock =
    referencesPrefix(
      cast.filter((c) => c.photographed).map((c) => c.name),
      sets,
    ) +
    (cast.length > 0
      ? `\n\nCast (the people a still may show; list them in "depicts" exactly as written here):\n${cast
          .map((c) => `- ${c.name}, ${c.role}: ${c.look}`)
          .join('\n')}`
      : '')

  return {
    task: 'shotlist',
    system: fillSlots(
      `Plan the shots of one vertical 9:16 Short. You are given its script, its voiced words with the time each is spoken, the claims the script makes, and a numbered library of the designed graphics the full video already has.

${pacingRules('new')}

Pictures in this plan:
- Nothing is reused: every still is new, made for the 9:16 vertical frame. Nothing from the full video's photographs, stills, archival pictures or footage is reused: the library below holds only code-drawn graphics and charts.
- A library graphic is used by its number, exactly as listed. Never invent a number. Show each once.
- {"kind": "still"} is a prompt for a generated image. Open the prompt with the framing and the main subject ("Vertical 9:16 close-up of ..."): the image model follows the opening words most. Name only what must be in the frame. "depicts" lists the cast members shown, by name exactly as written in the cast below, or [] for none. "set" is one of the listed sets, or null. Give each still a crop of "left", "centre" or "right" that keeps its subject in frame.${
        input.bible.bible.medium === 'painting' ? `\n- ${WHOLE_MEMORY_RULE}` : ''
      }
- At most ${R.newStillsMax} new stills in all.
- A figure is a quantity the claims state: a number, percentage, ratio, fraction or count. A year, a date, an ordinal or an age used as a label is not a figure.
- Every figure the script says is shown by a graphic, a new one or one from the library, up to ${R.newGraphicsMax} graphics in all. A new graphic is {"kind": "graphic", "idea": string, "claims": [number], "fallback": string}: "idea" says what it must get across, "claims" lists the numbers of the claims below whose figures it draws, and "fallback" is a still prompt for the same moment, used if the graphic cannot be drawn.
${castBlock}

${literalBibleText(peopleRules(input.bible, input.protagonist))}
Limits (the app checks them): startWord is a word number from the list below, 0 to ${last}, and each shot's startWord is greater than the one before.

Return exactly:
{"shots": [{"startWord": number, "crop": "left" | "centre" | "right", "motion": "static" | "kenburns-in" | "kenburns-out" | "punch", "source": {"kind": "library", "ref": number} | {"kind": "still", "prompt": string, "depicts": [string], "set": string | null} | {"kind": "graphic", "idea": string, "claims": [number], "fallback": string}}], "figures": [string]}
"figures" lists, as the words are voiced, every figure the script says.`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Title: ${input.script.title}`,
          input.script.paragraphs
            .map((p) => `${p.phase.toUpperCase()} (chapter ${p.chapterIndex}): ${p.text}`)
            .join('\n'),
          `Claims (number, text):\n${claims.map((c) => `${c.n}. ${c.text}`).join('\n') || '(none)'}`,
          `Library:\n${libraryList || '(no graphics: every graphic is new)'}`,
          `Words (number, time, word):\n${wordList}`,
          ...(input.note ? [`Note from the owner: ${input.note}`] : []),
        ].join('\n\n'),
      },
    ],
    maxTokens: outputBudget(3000),
  }
}

/** The request in Graphics only (decision 581): every shot a graphic designed for 9:16. */
function buildGraphicsPointPlanRequest(
  input: Parameters<typeof buildPointPlanRequest>[0],
): LLMTaskRequest {
  const R = SHORT_RULES
  const claims = input.claims ?? []
  // Only designed graphics are offered; refs keep their master numbers.
  const libraryList = input.library
    .filter(isDesignedEntry)
    .map(
      (e) =>
        `${e.ref}. ${e.type} (${e.payloadKind}), chapter ${e.chapterIndex}. Covered: ${e.covered} Brief: ${e.brief}`,
    )
    .join('\n')
  const wordList = input.words
    .map((w) => `${w.index} ${(w.startMs / 1000).toFixed(1)}s ${w.text}`)
    .join('\n')
  const last = input.words.length - 1
  const settle = seconds(R.graphicSettleMs)
  const bridgeLine =
    input.bridgeWord === undefined
      ? ''
      : `\n- No shot starts at word ${input.bridgeWord} or later: those words are the sign-off, and the end card covers them.`

  return {
    task: 'shotlist',
    system: fillSlots(
      `Plan the shots of one vertical 9:16 Short told entirely in motion graphics. You are given its script, its voiced words with the time each is spoken, the claims the script makes, and a numbered library of the designed graphics the full video already has.

Every shot is a designed graphic, from the first frame to the end card. There are no photographs, no footage and no generated pictures.

The opening:
- The first shot starts at word 0 and is what stops someone scrolling. It shows the Short's biggest number, large and moving from the first frame. When the script has no number, it shows the main claim as a drawn idea, never as a plain sentence. Give it the "punch" motion.
- Say in its "idea" what is already on screen in the first half second. It must never open on an empty frame.
- The opening graphic is the exception to the pacing below: its number is on screen from the start, before the voice says it. Do not stretch the shot to reach the sentence that says it; give it the opening line alone.

Pacing:
- A shot runs from its first word to the next shot's first word, so choose the words by their times below. Aim for 4 to 9 seconds a graphic, and never under 4: the app drops one too short to read. At most ${R.graphicsOnlyMax} graphics in all.
- Cut where a phrase starts: on the first word of a sentence, or the word after a comma, colon or semicolon. Never cut in the middle of a phrase.
- A graphic animates in time with the words spoken over it: each figure lands as the narration says it. Give it every sentence that speaks its figures, as one shot.
- The app keeps a graphic up ${settle} seconds after its last word so it can be read, taking that time from the next shot. So do not start a shot on a figure: leave a word or two before the first figure it draws.
- One idea to a graphic. When the idea changes, start a new graphic; when it builds, let the same graphic build.
- Show each graphic once. Never split one across shots or bring it back.
- Cuts only. No fades or dissolves.${bridgeLine}

The graphics:
- A library graphic is used by its number, exactly as listed. Never invent a number. Use one only when this script says what it draws; the app draws it again for the vertical frame.
- A new graphic is {"kind": "graphic", "idea": string, "claims": [number], "fallback": string}. "idea" says what it must get across and what is drawn: objects, quantities, a sequence, a comparison, a place on a map. Never ask for a page of text or a list of sentences; the captions already carry the words. Write it in at most ${POINT_GRAPHIC_IDEA_MAX} characters.
- "claims" lists the numbers of the claims below that it draws, at most ${GRAPHIC_INTENT_REFS_MAX}. A graphic that shows a figure cites the claim the figure comes from. A graphic over a line that states no figure may have an empty list, and then it shows no number at all.
- "fallback" is a prompt for a single generated picture of the same moment, used only if the graphic cannot be drawn. Open it with the framing and the main subject ("Vertical 9:16 close-up of ..."). It shows a place, an object or a document, never a person.${
        input.bible.bible.medium === 'painting' ? `\n- ${WHOLE_MEMORY_RULE}` : ''
      }
- Vary the graphics: no two in a row built the same way.
- A figure is a quantity the claims state: a number, percentage, ratio, fraction or count. A year, a date, an ordinal or an age used as a label is not a figure.

Motion: "punch" for the first shot, "static" for every other. Crop: "centre".

Limits (the app checks them): startWord is a word number from the list below, 0 to ${last}, and each shot's startWord is greater than the one before.

Return exactly:
{"shots": [{"startWord": number, "crop": "centre", "motion": "static" | "punch", "source": {"kind": "library", "ref": number} | {"kind": "graphic", "idea": string, "claims": [number], "fallback": string}}], "figures": [string]}
"figures" lists, as the words are voiced, every figure the script says.`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Title: ${input.script.title}`,
          input.script.paragraphs
            .map((p) => `${p.phase.toUpperCase()} (chapter ${p.chapterIndex}): ${p.text}`)
            .join('\n'),
          `Claims (number, text):\n${claims.map((c) => `${c.n}. ${c.text}`).join('\n') || '(none)'}`,
          `Library:\n${libraryList || '(no graphics: every graphic is new)'}`,
          `Words (number, time, word):\n${wordList}`,
          ...(input.note ? [`Note from the owner: ${input.note}`] : []),
        ].join('\n\n'),
      },
    ],
    maxTokens: outputBudget(3000),
  }
}

const PlanSchema = z.object({
  shots: z
    .array(
      z.object({
        startWord: z.number().int().min(0),
        crop: CropFocusSchema,
        motion: PointShotMotionSchema,
        source: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('library'), ref: z.number().int() }),
          z.object({ kind: z.literal('stock'), query: z.string().min(2).max(200) }),
          z.object({ kind: z.literal('still'), prompt: z.string().min(4).max(2000) }),
        ]),
      }),
    )
    .min(1)
    .max(40),
})

/** The most claims one pending graphic may cite (the `claimIds` cap in `PointPendingSchema`). */
const GRAPHIC_CLAIMS_MAX = 8

const NewPlanSchema = z.object({
  shots: z
    .array(
      z.object({
        startWord: z.number().int().min(0),
        crop: CropFocusSchema,
        motion: PointShotMotionSchema,
        source: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('library'), ref: z.number().int() }),
          z.object({
            kind: z.literal('still'),
            prompt: z.string().min(4).max(2000),
            depicts: z.array(z.string()).max(4).default([]),
            set: z.string().nullable().default(null),
          }),
          z.object({
            kind: z.literal('graphic'),
            idea: z.string().min(2).max(1000),
            // A repeated number is one claim; the stored graphic cites each once.
            claims: z.array(z.number().int()).transform((numbers) => [...new Set(numbers)]),
            fallback: z.string().min(4).max(2000),
          }),
        ]),
      }),
    )
    .min(1)
    .max(40),
  // Required (an empty list is fine): a model that forgot the field is asked again.
  figures: z.array(z.string()),
})

/** Lower case, punctuation stripped, "%" and "percent" as "per cent": the words as a token list. */
function figureTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replaceAll('%', ' per cent ')
    .replace(/percent/g, 'per cent')
    .replace(/(?<=\d)[.,](?=\d)/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t !== '')
}

/**
 * Finds a figure in the voiced words: the index of the word each occurrence starts at, none when
 * the words never say it, or null when the figure is only punctuation and says nothing to check.
 */
function figureFinder(words: readonly string[]): (figure: string) => number[] | null {
  // Voiced words as tokens, each remembering the word it came from.
  const tokens: string[] = []
  const owner: number[] = []
  words.forEach((w, index) => {
    for (const t of figureTokens(w)) {
      tokens.push(t)
      owner.push(index)
    }
  })
  return (figure) => {
    const phrase = figureTokens(figure)
    if (phrase.length === 0) return null
    const starts: number[] = []
    for (let i = 0; i + phrase.length <= tokens.length; i++) {
      if (phrase.every((t, k) => tokens[i + k] === t)) starts.push(owner[i]!)
    }
    return starts
  }
}

const norm = (name: string): string => name.trim().toLowerCase()

/**
 * New for the Short: the plan is checked whole and every issue is named in one error, so the
 * single re-ask can fix them together. Nothing is repaired: a dropped graphic would leave a
 * figure said over the wrong picture.
 */
function parseNewPointPlan(text: string, limits: NewPlanLimits): PlannedPointShot[] {
  const R = SHORT_RULES
  const raw = parseJsonCompletion(text, z.looseObject({}), 'point plan')
  const parsed = NewPlanSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ValidationError(`The point plan is malformed: ${formatIssues(parsed.error)}`, {
      field: 'point plan',
    })
  }
  const { shots, figures } = parsed.data
  const issues: string[] = []
  const { castNames, setNames } = limits
  const graphicRefs = new Set(limits.library.filter(isGraphicEntry).map((e) => e.ref))
  if (shots[0]!.startWord !== 0) issues.push('the first shot must start at word 0')

  let stills = 0
  let graphics = 0
  const isGraphicShot = shots.map((shot) => {
    const src = shot.source
    return src.kind === 'graphic' || (src.kind === 'library' && graphicRefs.has(src.ref))
  })
  shots.forEach((shot, at) => {
    const label = `shot ${at + 1}`
    const src = shot.source
    if (shot.startWord >= limits.wordCount) {
      issues.push(
        `${label} starts at word ${shot.startWord}, but the Short has ${limits.wordCount}`,
      )
    }
    if (at > 0 && shot.startWord <= shots[at - 1]!.startWord) {
      issues.push(`${label} does not start after the shot before it`)
    }
    if (src.kind === 'library') {
      if (src.ref < 0 || src.ref >= limits.libraryCount) {
        issues.push(
          `${label} uses library picture ${src.ref}, but the library runs 0 to ${limits.libraryCount - 1}`,
        )
      } else if (!graphicRefs.has(src.ref)) {
        issues.push(
          `${label} uses a film picture; New for the Short uses only graphics from the library`,
        )
      }
      if (isGraphicShot[at]) graphics++
    } else if (src.kind === 'still') {
      stills++
      for (const name of src.depicts) {
        if (!castNames.some((c) => norm(c) === norm(name))) {
          issues.push(
            `${label} depicts ${name}, who is not in the cast: ${castNames.join(', ') || '(no one)'}`,
          )
        }
      }
      if (src.set !== null && !setNames.some((n) => norm(n) === norm(src.set!))) {
        issues.push(
          `${label} is set in ${src.set}, which is not one of the sets: ${setNames.join(', ') || '(none)'}`,
        )
      }
    } else {
      graphics++
      if (src.claims.length === 0) {
        issues.push(`${label} is a graphic with no claim; it needs at least one claim number`)
      }
      if (src.claims.length > GRAPHIC_CLAIMS_MAX) {
        issues.push(`${label} cites more than ${GRAPHIC_CLAIMS_MAX} claims`)
      }
      for (const n of src.claims) {
        if (n < 1 || n > limits.claimCount) {
          issues.push(`${label} cites claim ${n}, but the claims run 1 to ${limits.claimCount}`)
        }
      }
    }
  })
  if (graphics > R.newGraphicsMax) {
    issues.push(`the plan has ${graphics} graphics, over the limit of ${R.newGraphicsMax}`)
  }
  if (stills > R.newStillsMax) {
    issues.push(`the plan has ${stills} new stills, over the limit of ${R.newStillsMax}`)
  }

  if (figures.length > 0) {
    const find = figureFinder(limits.words)
    const spans = shots.flatMap((shot, at) =>
      isGraphicShot[at]
        ? [{ from: shot.startWord, to: (shots[at + 1]?.startWord ?? limits.wordCount) - 1 }]
        : [],
    )
    for (const figure of figures) {
      const starts = find(figure)
      if (starts === null) continue
      if (starts.length === 0) {
        issues.push(`figure '${figure}' is not in the voiced words`)
      } else if (
        graphics < R.newGraphicsMax &&
        !starts.some((w) => spans.some((sp) => w >= sp.from && w <= sp.to))
      ) {
        issues.push(`figure '${figure}' has no graphic`)
      }
    }
  }
  if (issues.length > 0) {
    throw new ValidationError(
      `The point plan is not usable:\n${issues.map((i) => `- ${i}`).join('\n')}`,
      { field: 'point plan' },
    )
  }
  return shots.map((shot) => ({
    startWord: shot.startWord,
    crop: shot.crop,
    motion: shot.motion,
    source: shot.source,
  }))
}

/**
 * Graphics only (decision 581): checked whole, like New for the Short, with one repair. A graphic
 * planned over the sign-off is dropped, since the end card covers those words and its design
 * would be paid for and never seen.
 */
function parseGraphicsPointPlan(
  text: string,
  limits: GraphicsPlanLimits,
  note: Note,
): PlannedPointShot[] {
  const R = SHORT_RULES
  const raw = parseJsonCompletion(text, z.looseObject({}), 'point plan')
  const parsed = NewPlanSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ValidationError(`The point plan is malformed: ${formatIssues(parsed.error)}`, {
      field: 'point plan',
    })
  }
  const { figures } = parsed.data
  const issues: string[] = []
  const designed = new Set(limits.library.filter(isDesignedEntry).map((e) => e.ref))
  if (parsed.data.shots[0]!.startWord !== 0) issues.push('the first shot must start at word 0')

  const dropped: number[] = []
  const shots = parsed.data.shots.filter((shot, at) => {
    const { bridgeWord } = limits
    const overBridge =
      at > 0 &&
      bridgeWord !== undefined &&
      shot.startWord >= bridgeWord &&
      shot.startWord < limits.wordCount
    if (overBridge) dropped.push(at)
    return !overBridge
  })

  const shown = new Set<number>()
  shots.forEach((shot, at) => {
    const label = `shot ${at + 1}`
    const src = shot.source
    if (shot.startWord >= limits.wordCount) {
      issues.push(
        `${label} starts at word ${shot.startWord}, but the Short has ${limits.wordCount}`,
      )
    }
    if (at > 0 && shot.startWord <= shots[at - 1]!.startWord) {
      issues.push(`${label} does not start after the shot before it`)
    }
    if (src.kind === 'still') {
      issues.push(`${label} is a still; in Graphics only every shot is a graphic`)
    } else if (src.kind === 'library') {
      if (src.ref < 0 || src.ref >= limits.libraryCount) {
        issues.push(
          `${label} uses library picture ${src.ref}, but the library runs 0 to ${limits.libraryCount - 1}`,
        )
      } else if (!designed.has(src.ref)) {
        issues.push(
          `${label} uses library picture ${src.ref}, which is not one of the graphics listed`,
        )
      } else if (shown.has(src.ref)) {
        issues.push(`${label} shows library graphic ${src.ref} again; each is shown once`)
      }
      shown.add(src.ref)
    } else {
      if (src.claims.length > GRAPHIC_INTENT_REFS_MAX) {
        issues.push(`${label} cites more than ${GRAPHIC_INTENT_REFS_MAX} claims`)
      }
      for (const n of src.claims) {
        if (n < 1 || n > limits.claimCount) {
          issues.push(
            limits.claimCount === 0
              ? `${label} cites claim ${n}, but there are no claims; leave "claims" empty`
              : `${label} cites claim ${n}, but the claims run 1 to ${limits.claimCount}`,
          )
        }
      }
    }
  })
  if (shots.length > R.graphicsOnlyMax) {
    issues.push(`the plan has ${shots.length} graphics, over the limit of ${R.graphicsOnlyMax}`)
  }

  // Words from the sign-off on are under the end card, so no graphic draws a figure said there.
  const drawnTo = limits.bridgeWord ?? limits.wordCount
  const find = figureFinder(limits.words)
  for (const figure of figures) {
    const starts = find(figure)
    if (starts === null) continue
    if (starts.length === 0) {
      issues.push(`figure '${figure}' is not in the voiced words`)
      continue
    }
    // With no claims to cite, the design's own fact check is what holds a number back.
    if (limits.claimCount === 0) continue
    const over = shots.flatMap((shot, at) => {
      const to = Math.min(shots[at + 1]?.startWord ?? drawnTo, drawnTo)
      return starts.some((w) => w >= shot.startWord && w < to) ? [{ shot, at }] : []
    })
    // A figure said twice is drawn once: a later graphic that cites nothing shows no number.
    const cited = over.some(
      ({ shot }) => shot.source.kind !== 'graphic' || shot.source.claims.length > 0,
    )
    if (over[0] && !cited) {
      issues.push(`shot ${over[0].at + 1} draws '${figure}' but cites no claim for it`)
    }
  }
  if (issues.length > 0) {
    throw new ValidationError(
      `The point plan is not usable:\n${issues.map((i) => `- ${i}`).join('\n')}`,
      { field: 'point plan' },
    )
  }
  for (const at of dropped) {
    note({
      action: 'dropped',
      field: `shot ${at + 1}`,
      reason: 'a graphic over the sign-off, which the end card covers',
    })
  }
  return shots.map((shot, at) => {
    let { source } = shot
    // The stored plan holds a shorter idea than the answer may: a longer one would make the
    // whole plan unreadable once saved.
    if (source.kind === 'graphic' && source.idea.trim().length > POINT_GRAPHIC_IDEA_MAX) {
      source = { ...source, idea: trimText(source.idea, POINT_GRAPHIC_IDEA_MAX) }
      note({ action: 'trimmed', field: `shot ${at + 1}'s idea` })
    }
    return { startWord: shot.startWord, crop: shot.crop, motion: shot.motion, source }
  })
}

/** What a film plan is checked against. */
export interface FilmPlanLimits {
  wordCount: number
  libraryCount: number
  pictures?: 'film'
}

/**
 * What a New for the Short plan is checked against. Every field is required, so a caller that
 * leaves one out (the figure check once ran on none) fails to compile.
 */
export interface NewPlanLimits {
  wordCount: number
  libraryCount: number
  pictures: 'new'
  /** The library entries, so a graphic can be told from a film picture. */
  library: readonly PlanLibraryEntry[]
  castNames: readonly string[]
  setNames: readonly string[]
  claimCount: number
  /** The voiced words in order, to check the answer's figures against. */
  words: readonly string[]
}

/** What a Graphics only plan is checked against. */
export interface GraphicsPlanLimits {
  wordCount: number
  libraryCount: number
  pictures: 'graphics'
  /** The library entries, so a designed graphic can be told from any other picture. */
  library: readonly PlanLibraryEntry[]
  claimCount: number
  /** The voiced words in order, to check the answer's figures against. */
  words: readonly string[]
  /** The word the sign-off starts at; absent when the narration has none. */
  bridgeWord?: number
}

export type PointPlanLimits = FilmPlanLimits | NewPlanLimits | GraphicsPlanLimits

/**
 * The plan as the model answered. A library number the list does not have, a
 * start word the Short does not have, or a start that does not move forward is
 * refused: clamping would put someone else's picture or words on screen. Only
 * new shots over the cap are repaired, dropped latest first (the shot before
 * simply runs on), so the picture count stays bounded without a re-ask.
 */
export function parsePointPlan(
  text: string,
  limits: PointPlanLimits,
  note: Note = ignoreRepairs,
): PlannedPointShot[] {
  if (limits.pictures === 'new') return parseNewPointPlan(text, limits)
  if (limits.pictures === 'graphics') return parseGraphicsPointPlan(text, limits, note)
  const raw = parseJsonCompletion(text, z.looseObject({}), 'point plan')
  const parsed = PlanSchema.safeParse(raw)
  if (!parsed.success) {
    throw new ValidationError(`The point plan is malformed: ${formatIssues(parsed.error)}`, {
      field: 'point plan',
    })
  }
  let shots: PlannedPointShot[] = parsed.data.shots

  const issues: string[] = []
  if (shots[0]!.startWord !== 0) issues.push('the first shot must start at word 0')
  shots.forEach((shot, at) => {
    const label = `shot ${at + 1}`
    if (shot.startWord >= limits.wordCount) {
      issues.push(
        `${label} starts at word ${shot.startWord}, but the Short has ${limits.wordCount}`,
      )
    }
    if (at > 0 && shot.startWord <= shots[at - 1]!.startWord) {
      issues.push(`${label} does not start after the shot before it`)
    }
    if (
      shot.source.kind === 'library' &&
      (shot.source.ref < 0 || shot.source.ref >= limits.libraryCount)
    ) {
      issues.push(
        `${label} uses library picture ${shot.source.ref}, but the library runs 0 to ${limits.libraryCount - 1}`,
      )
    }
  })
  if (issues.length > 0) {
    throw new ValidationError(`The point plan is not usable: ${issues.join('; ')}`, {
      field: 'point plan',
    })
  }

  let fresh = shots.filter((s) => s.source.kind !== 'library').length
  if (fresh > SHORT_RULES.newImagesMax) {
    const keep = [...shots]
    for (let at = keep.length - 1; at > 0 && fresh > SHORT_RULES.newImagesMax; at--) {
      if (keep[at]!.source.kind === 'library') continue
      note({
        action: 'dropped',
        field: `shot ${at + 1}`,
        reason: `a new ${keep[at]!.source.kind} over the limit of ${SHORT_RULES.newImagesMax} new pictures`,
      })
      keep.splice(at, 1)
      fresh--
    }
    shots = keep
  }
  return shots
}

/** Deterministic, so mock runs and the E2E suite get a stable plan: a shot every 5 words. */
export function mockPointPlan(
  words: readonly { index: number; text: string; startMs: number }[],
  library: readonly PlanLibraryEntry[],
  pictures?: ShortPictures,
  claimCount?: number,
): PlannedPointShot[] {
  if (pictures === 'new') return mockNewPointPlan(words, claimCount ?? 0)
  if (pictures === 'graphics') return mockGraphicsPointPlan(words, library, claimCount ?? 0)
  const crops: CropFocus[] = ['centre', 'left', 'right']
  const shots: PlannedPointShot[] = []
  // Every 8 words, about 3 s at the mock voice's pace: inside decision 475's
  // 2.5 to 4 s, so pacing keeps every mock shot, the new still included.
  for (let at = 0, n = 0; at < words.length; at += 8, n++) {
    const entry = library.length > 0 ? library[n % library.length]! : undefined
    // One generated still, on the second shot; a library of none makes the first shot one.
    const wantsStill = entry === undefined || (n === 1 && library.length > 0)
    shots.push({
      startWord: at,
      crop: crops[n % crops.length]!,
      motion: n === 0 ? 'punch' : 'kenburns-in',
      source: wantsStill
        ? { kind: 'still', prompt: 'MOCK vertical 9:16 frame, a stand-in picture' }
        : { kind: 'library', ref: n % library.length },
    })
  }
  return shots
}

/**
 * New for the Short: a fresh still every 8 words (never more than the stills cap) with nobody and no set, and one graphic on the
 * third shot when the script has a claim to draw it from.
 */
function mockNewPointPlan(
  words: readonly { index: number; text: string; startMs: number }[],
  claimCount: number,
): PlannedPointShot[] {
  const crops: CropFocus[] = ['centre', 'left', 'right']
  const shots: PlannedPointShot[] = []
  // Every 8 words, or fewer shots spread over the words when that would pass the stills cap.
  const step = Math.max(8, Math.ceil(words.length / SHORT_RULES.newStillsMax))
  for (let at = 0, n = 0; at < words.length; at += step, n++) {
    shots.push({
      startWord: at,
      crop: crops[n % crops.length]!,
      motion: n === 0 ? 'punch' : n === 2 ? 'static' : 'kenburns-in',
      source:
        n === 2 && claimCount >= 1
          ? {
              kind: 'graphic',
              idea: 'MOCK a graphic that shows the figure',
              claims: [1],
              fallback: 'MOCK vertical 9:16 frame, a stand-in picture',
            }
          : {
              kind: 'still',
              prompt: 'MOCK vertical 9:16 frame, a stand-in picture',
              depicts: [],
              set: null,
            },
    })
  }
  return shots
}

/**
 * Graphics only: a graphic every 12 words, or fewer spread over the words when that would pass
 * the cap. The second is a film graphic when the film has one, so a mock run covers both kinds.
 */
function mockGraphicsPointPlan(
  words: readonly { index: number; text: string; startMs: number }[],
  library: readonly PlanLibraryEntry[],
  claimCount: number,
): PlannedPointShot[] {
  const shots: PlannedPointShot[] = []
  const reused = library.find(isDesignedEntry)
  const step = Math.max(12, Math.ceil(words.length / SHORT_RULES.graphicsOnlyMax))
  for (let at = 0, n = 0; at < words.length; at += step, n++) {
    shots.push({
      startWord: at,
      crop: 'centre',
      motion: n === 0 ? 'punch' : 'static',
      source:
        n === 1 && reused !== undefined
          ? { kind: 'library', ref: reused.ref }
          : {
              kind: 'graphic',
              idea: 'MOCK a graphic that shows the figure',
              claims: claimCount >= 1 ? [1] : [],
              fallback: 'MOCK vertical 9:16 frame, a stand-in picture',
            },
    })
  }
  return shots
}
