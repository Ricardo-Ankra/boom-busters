import {
  AnswerDeclined,
  GRAPHIC_INTENT_MAX,
  GRAPHIC_INTENT_REFS_MAX,
  MAP_LOCATIONS_MAX,
  PlannedBriefSchema,
  resolvePlannedBrief,
  ValidationError,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  LogoIndex,
  PlanningClaim,
  ShotBrief,
  ShotSlotType,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { fillSlots } from './bible'
import { claimList, type ScriptClaim } from './script'
import { formatIssues, parseJsonCompletion } from './json'
import { capList, ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { DOCUMENTARY_INTENT_RULES, GRAPHIC_INTENT_RULES, GRAPHIC_INTENT_SHAPE } from './shotlist'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * Re-typing a slot into a STRUCTURED type (staged-visuals design,
 * 2026-08-26). Converting between the text-driven types is mechanical
 * (`convertBrief` in the schemas package); converting INTO chart or map
 * needs data no template can supply — series values that must come from the
 * dossier's claims, coordinates for named places. One small call on the
 * shot-list model drafts that brief; the schema validates it; the owner can
 * still edit it before anything is fetched.
 *
 * The model may refuse: a chart whose numbers are not in the claims is not
 * allowed to exist (spec section 7.4's anti-slop rule), and the refusal
 * message travels to the board as the action's error.
 */

/**
 * A retype to graphic is the producer's call (decision 470). The model may
 * still refuse a beat no claim supports, but never because another type
 * would suit it better: on the WeWork film both chart-to-graphic retypes came
 * back "a value moving through time belongs in a chart".
 */
export const GRAPHIC_IS_THE_PRODUCERS_CHOICE = `The producer chose a graphic for this beat, and the choice is theirs. A
series of values through time can be a graphic too: the figures counting
through their years, a before and after, a timeline of dated values. Never
refuse because another type, a chart included, would suit the beat better.`

export interface RetypeInput {
  /** The channel bible the project froze: its worked examples for charts and maps. */
  bible: BibleInUse
  caseTitle: string
  brief: ShotBrief
  targetType: Extract<ShotSlotType, 'chart' | 'map' | 'graphic'>
  claims: readonly ScriptClaim[]
  /**
   * The producer's steer (decision 258). Set when the call is a re-brief
   * rather than a re-type: a chart, map or graphic brief is data rather than
   * an idea, so asking for a different one comes back through this path and
   * its claim validation, with the target type being the one the slot
   * already has.
   */
  guidance?: string
  /**
   * Titles of the marks the logo library holds (decision 268, Plan B), listed
   * only when the target is "graphic": the designer, working from the drafted
   * intent, may show them.
   */
  logos?: readonly string[]
  /** The film tells a plot (`filmIsDocumentary`): its graphics never retype the narrator (decision 582). */
  documentary?: boolean
}

export function buildRetypeRequest(input: RetypeInput): LLMTaskRequest {
  const logos = (input.logos ?? []).filter((title) => title.trim().length > 0)

  const target =
    input.targetType === 'chart'
      ? `{"type": "chart", "coversText", "description", "motion", "transition",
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

Chart rules: every value in "series" must appear in the claim list below,
verbatim — never estimate, interpolate or invent a number. "dataRefs" lists
the claim NUMBERS (e.g. [3, 7]) the values come from. Every series needs at
least two points. If the claims do not contain usable numbers for this
slot's subject, do not make a chart — refuse instead.`
      : input.targetType === 'map'
        ? `{"type": "map", "coversText", "description", "motion", "transition",
   "locations": [{"label", "lat": number, "lon": number}] (1-${MAP_LOCATIONS_MAX} entries),
   "route": boolean}

Map rules: locations are the real places this slot's narration concerns,
with real coordinates. "route" is true only when the story MOVES between
them in order ([[example:shotlist-map-route-example]]).`
        : `${GRAPHIC_INTENT_SHAPE}

${input.documentary ? DOCUMENTARY_INTENT_RULES : GRAPHIC_INTENT_RULES}

${GRAPHIC_IS_THE_PRODUCERS_CHOICE}`

  return {
    task: 'shotlist',
    // No direction rules here: this pass carries no direction craft for them to amend.
    system: fillSlots(
      `You are re-planning ONE visual slot of a documentary. ${
        input.brief.type === input.targetType
          ? `The producer has rejected the current ${input.targetType} and wants a DIFFERENT
one for the same story beat. Do not restate the current brief in other words:
it was rejected, so a paraphrase of it is not an answer.`
          : `The slot
currently has a brief of type "${input.brief.type}"; the producer wants the
same story beat expressed as type "${input.targetType}" instead.`
      }

Return JSON: {"brief": {...}} — or {"error": "one sentence why"} ${
        input.targetType === 'graphic'
          ? 'only if no claim\nin the list supports what this beat says.'
          : `if this\nbeat cannot honestly be a ${input.targetType}.`
      }

The new brief keeps the slot's place in the film: reuse "coversText"
EXACTLY as given, keep "motion" and "transition" unless the new type makes
them impossible ("static" is always safe), and keep the intent of
"description".

The target shape:
${target}

"motion" is {"kind": "static"} or {"kind": "kenburns", "direction": "in"|"out",
"speed": "slow"|"medium"|"fast"}. Never "pan": the renderer cannot do one.
"transition" is "cut" or "dissolve".`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content:
          `Case: ${input.caseTitle}\n\nClaims:\n${claimList(input.claims)}` +
          (logos.length > 0
            ? `\n\nLogos (marks the producer holds; a graphic may show them):\n` +
              logos.map((title) => `- ${title}`).join('\n')
            : ''),
      },
      { role: 'user', content: `The current brief:\n${JSON.stringify(input.brief, null, 2)}` },
      // Last, nearest the answer, and only when there is one: an empty steer
      // must not read as an empty instruction to follow.
      ...(input.guidance
        ? [{ role: 'user' as const, content: `The producer's steer: ${input.guidance}` }]
        : []),
    ],
    cacheablePrefixMessages: 1,
    maxTokens: outputBudget(1500),
  }
}

const RetypeEnvelopeSchema = z.union([
  z.object({ brief: z.unknown() }),
  z.object({ error: z.string().min(1) }),
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The drafted brief, repaired before it is validated (decision 293): a
 * graphic's intent over its limit is trimmed at a sentence, and a graphic's
 * references or a map's places past their caps keep their first items, which
 * the prompt asks to come most important first. Claim numbers, coordinates
 * and labels are never edited: they carry facts, and a bad one is refused.
 * The labels are the owner's words on the slot card.
 */
function repairRetypedBrief(brief: unknown, note: Note): unknown {
  if (!isRecord(brief)) return brief
  if (brief['type'] === 'graphic') {
    return {
      ...brief,
      intent: trimField(brief['intent'], GRAPHIC_INTENT_MAX, "the graphic's intent", note),
      intentRefs: capList(
        brief['intentRefs'],
        GRAPHIC_INTENT_REFS_MAX,
        "of the graphic's references",
        note,
      ),
    }
  }
  if (brief['type'] === 'map') {
    return {
      ...brief,
      locations: capList(brief['locations'], MAP_LOCATIONS_MAX, "of the map's places", note),
    }
  }
  return brief
}

export function parseRetypedBrief(
  text: string,
  input: {
    targetType: RetypeInput['targetType']
    claims: readonly PlanningClaim[]
    /** The logo library's index (decision 268, Plan B), for a graphic's "logo" elements. */
    logos?: readonly LogoIndex[]
  },
  note: Note = ignoreRepairs,
): ShotBrief {
  const envelope = parseJsonCompletion(text, RetypeEnvelopeSchema, 'retyped brief')

  // The model's own "this beat cannot honestly be one" (decision 293): final,
  // and shown in its words, since asking again buys the same honest no.
  if ('error' in envelope) {
    throw new AnswerDeclined(envelope.error, { field: 'retyped brief' })
  }

  const parsed = PlannedBriefSchema.safeParse(repairRetypedBrief(envelope.brief, note))
  if (!parsed.success) {
    throw new ValidationError(`The retyped brief is malformed: ${formatIssues(parsed.error)}`, {
      field: 'retyped brief',
    })
  }
  if (parsed.data.type !== input.targetType) {
    throw new ValidationError(`Asked for a ${input.targetType} brief, got "${parsed.data.type}".`, {
      field: 'retyped brief',
    })
  }

  const resolved = resolvePlannedBrief(parsed.data, input.claims, input.logos ?? [])
  if (!resolved) {
    throw new ValidationError(
      `The retyped ${input.targetType} cites claim numbers that do not exist in this project.`,
      { field: 'retyped brief' },
    )
  }
  return resolved
}

// ---------------------------------------------------------------------------
// Mock mode
// ---------------------------------------------------------------------------

/** Deterministic conversion for `MOCK_PROVIDERS=1` — same shapes the mock shot list uses. */
export function mockRetypedBrief(input: {
  brief: ShotBrief
  targetType: RetypeInput['targetType']
  claimIds: readonly string[]
  /**
   * Present when this is a re-brief (decision 258). The mock must then differ
   * from the brief it replaces, or the offline path would prove nothing: the
   * whole point of that button is that the second answer is not the first.
   */
  guidance?: string
  /** The claim list's text, in prompt order; accepted for callers, unused since decision 289. */
  claimTexts?: readonly string[]
  /** Titles the logo library holds (decision 268, Plan B); accepted for callers, unused since decision 289. */
  logoTitles?: readonly string[]
}): ShotBrief {
  const common = {
    coversText: input.brief.coversText,
    description: input.brief.description,
    motion: { kind: 'static' } as const,
    transition: input.brief.transition,
  }

  if (input.targetType === 'chart') {
    const claimId = input.claimIds[0]
    if (!claimId) {
      throw new ValidationError(
        'A chart must cite the claims its numbers come from, and this project has none.',
        { field: 'retyped brief' },
      )
    }
    return {
      type: 'chart',
      ...common,
      chartKind: 'line',
      series: [
        {
          label: '[mock] Share price',
          unit: 'EUR',
          points: [
            { x: '2020-06-17', y: 104.5 },
            { x: '2020-06-26', y: 1.28 },
          ],
        },
      ],
      dataRefs: [claimId],
      takeaway: input.guidance
        ? '[mock] Drafted again: ' + input.guidance
        : '[mock] Retyped from a ' + input.brief.type + ' slot.',
      reveal: 'draw-on',
    }
  }

  if (input.targetType === 'graphic') {
    const claimId = input.claimIds[0]
    if (!claimId) {
      throw new ValidationError(
        'A graphic must cite the claim its figure comes from, and this project has none.',
        { field: 'retyped brief' },
      )
    }

    return {
      type: 'graphic',
      ...common,
      intent: input.guidance
        ? `[mock] Drafted again: ${input.guidance}`.slice(0, 300)
        : '[mock] The figure, large, with the mark beside it.',
      intentClaimIds: [claimId],
    }
  }

  return {
    type: 'map',
    ...common,
    ...(input.guidance ? { description: '[mock] Drafted again: ' + input.guidance } : {}),
    locations: [
      { label: 'Munich', lat: 48.14, lon: 11.58 },
      { label: 'Manila', lat: 14.6, lon: 120.98 },
    ],
    route: true,
  }
}
