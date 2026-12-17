import { BrandColorsSchema, ValidationError } from '@boom-busters/schemas'
import type { BrandColors } from '@boom-busters/schemas'
import { z } from 'zod'
import { formatIssues, parseJsonCompletion } from './json'
import { ignoreRepairs, trimField } from './repair'
import type { Note } from './repair'
import { outputBudget } from '../llm/types'
import type { LLMTaskRequest, Msg, MsgImage } from '../llm/types'

/**
 * A painted channel's motion graphics, themed to match its painted stills: a
 * Brand Kit palette, fonts and a motion style guide proposed from one of the
 * channel's pictures. A vision call, so it routes to the `direction` task. The
 * answer is checked by `paletteIssues` (compositions) and the style guide's
 * length by the server function that wraps this prompt.
 */

/** The longest style guide the app accepts. */
const STYLE_GUIDE_MAX = 4000
const WHY_MAX = 1200
const WHY_LABEL = 'the reason for the theme'

export interface PaintedThemeFonts {
  heading: string
  title: string
  body: string
}

export interface PaintedThemeInput {
  picture: MsgImage
  styleLine: string
  colors: BrandColors
  fonts: PaintedThemeFonts
  styleGuideMd: string
  /** What was wrong with the last answer, when this is a second try. */
  rejection?: string
}

export interface PaintedThemeProposal {
  colors: BrandColors
  fonts: PaintedThemeFonts
  styleGuideMd: string
  why: string
}

const SYSTEM = [
  "You theme a painted video channel's motion graphics so they look like they belong to its painted pictures: the Brand Kit's colours and fonts, and the style guide the graphics designer and critic read.",
  'You are given one picture from the channel, a line describing how its pictures are drawn, and the current colours, fonts and style guide. Propose the whole theme, not a patch. Take the palette from the picture: the paper or ground it is painted on, its inks and its paints.',
  'Answer one JSON object and nothing else: {"colors": {...}, "fonts": {...}, "styleGuideMd": "...", "why": "..."}.',
  'The colours are "#rrggbb" strings. "colors" has these keys, and each one has a job:',
  '- "background": behind graphics, charts and cards. On a painted channel it is the paper the graphics are drawn on.',
  '- "surface": panels and boxes on the background. Close to the background, a touch different, as a second sheet.',
  '- "textPrimary": headings and figures.',
  '- "textSecondary": labels, sources and subtitles.',
  '- "primary": chapter cards and lower-third panels.',
  '- "accent": rules, highlights, the lead series.',
  '- "captionHighlight": the word being spoken.',
  '- "chartSeries": an ordered list of 3 to 12 colours for the bars, lines and slices of a chart, the lead series first. Keep them easy to tell apart, including for colour-blind viewers.',
  '- "semantic.collapse": the colour for loss and failure, sent as "semantic": {"collapse": "...", "recovery": "..."}.',
  '- "semantic.recovery": the colour for gain and recovery, in the same "semantic" object.',
  'Contrast rules the app checks, so meet them:',
  '- textPrimary reaches 4.5:1 on the background and on the paper edge, because the words are written in it. The paper edge is the background with its corners shaded a little darker, so textPrimary must read there too. Text on the surface also reaches 4.5:1 in textPrimary, the background colour or the surface colour.',
  '- Every semantic colour reaches 3:1 against the background.',
  '- On footage the text must reach 7:1 against black, so at least one of textPrimary, background and surface is a pale colour even on a light-paper channel.',
  '- Every chartSeries colour reaches 3:1 against the background.',
  '- Every pair of chartSeries colours is clearly apart: at least 37 apart in RGB (each channel 0 to 255, straight-line distance).',
  'A light or dark palette is fine. Choose what the picture is painted on.',
  '"fonts" has "heading", "title" and "body", each the name of a Google Fonts family (for example "Fraunces" or "Nunito"). The Google Fonts families must exist; choose faces whose letterforms suit the brush or pen in the picture. Nothing else is themed: numbers and captions keep their current faces.',
  `"styleGuideMd" is up to ${STYLE_GUIDE_MAX} characters of plain prose. Keep every motion rule of the current style guide: how things enter, exit, settle and change, and what is never done. Add how shapes are drawn on this channel: the edge of a line, how fills are laid, how a bar or a rule is made to look painted or inked, the grain of the paper. Do not shorten the motion rules to make room.`,
  `"why" is under ${WHY_MAX} characters: what in the picture led to the palette and the fonts.`,
  'Write plainly. Use no dash characters.',
].join('\n')

function themeMessage(input: PaintedThemeInput): string {
  return [
    `How the pictures are drawn: ${input.styleLine}`,
    `Current colours: ${JSON.stringify(input.colors)}`,
    `Current fonts: ${JSON.stringify(input.fonts)}`,
    `Current style guide (${input.styleGuideMd.length} characters):`,
    input.styleGuideMd,
    'Theme the channel to the picture attached.',
  ].join('\n')
}

export function buildPaintedThemeRequest(input: PaintedThemeInput): LLMTaskRequest {
  const messages: Msg[] = [{ role: 'user', content: themeMessage(input), images: [input.picture] }]
  if (input.rejection !== undefined) {
    messages.push({
      role: 'user',
      content: `Your last answer was refused: ${input.rejection}\nAnswer again with the whole theme, fixing exactly that.`,
    })
  }
  return { task: 'direction', system: SYSTEM, messages, maxTokens: outputBudget(2500) }
}

const FontsSchema = z.object({
  heading: z.string().trim().min(1),
  title: z.string().trim().min(1),
  body: z.string().trim().min(1),
})

const ProposalSchema = z.object({
  colors: BrandColorsSchema,
  fonts: FontsSchema,
  // No cap here: the server function that wraps this prompt checks the length.
  styleGuideMd: z.string().trim().min(1),
  why: z.string().trim().min(1),
})

/** The proposal as the model answered it; `why` is trimmed when over its limit. */
export function parsePaintedTheme(text: string, note: Note = ignoreRepairs): PaintedThemeProposal {
  const raw = parseJsonCompletion(text, z.looseObject({}), 'painted theme')
  const parsed = ProposalSchema.safeParse({
    ...raw,
    why: trimField(raw['why'], WHY_MAX, WHY_LABEL, note),
  })
  if (!parsed.success) {
    throw new ValidationError(`The theme answer was malformed: ${formatIssues(parsed.error)}`, {
      field: 'paintedTheme',
    })
  }
  return parsed.data
}

/** Deterministic stand-in for mock-provider mode; no picture is read. */
export function mockPaintedTheme(current: {
  colors: BrandColors
  fonts: PaintedThemeFonts
  styleGuideMd: string
}): PaintedThemeProposal {
  return {
    colors: {
      primary: '#3b2f25',
      accent: '#c8553d',
      background: '#f4efe4',
      surface: '#e8dfcc',
      textPrimary: '#2b2118',
      textSecondary: '#5c4d3c',
      chartSeries: ['#c8553d', '#2a7f8f', '#6b8f3a', '#8a5a9a', '#9a6b14'],
      captionHighlight: '#c8553d',
      semantic: { collapse: '#b23a2e', recovery: '#3f7d4e' },
    },
    fonts: { heading: 'Fraunces', title: 'Fraunces', body: 'Nunito' },
    styleGuideMd:
      `${current.styleGuideMd}\n\n[mock] Shapes are drawn with a dry brush: lines have a slightly uneven edge, fills are laid in flat washes and the paper grain shows through.`.slice(
        0,
        STYLE_GUIDE_MAX,
      ),
    why: '[mock] A warm paper palette with earth inks, in a serif and a rounded sans.',
  }
}
