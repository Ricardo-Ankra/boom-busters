import { z } from 'zod'
import { EXAMPLE_SLOT_IDS, type BibleInUse } from './bible-slots'
import { CastPhotoMimeSchema } from './cast'
import { FIRST_CHANNEL_EXAMPLES } from './first-channel-examples'
import { defaultFormat, FormatsSchema } from './formats'
import { UlidSchema } from './ids'
import { PUBLISH_DISCLAIMER } from './publish'
import { ResearchProfileKeySchema } from './research-profiles'
import type { BrandColors, GraphicGround } from './settings'

/** A channel slug: lower-case letters, digits and inner dashes, 1 to 40 characters. */
export const CHANNEL_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

/** Slugs that would collide with a top-level route. */
export const RESERVED_SLUGS = [
  'settings',
  'projects',
  'cases',
  'calendar',
  'costs',
  'new',
  'c',
  'api',
] as const

export const ChannelSlugSchema = z
  .string()
  .regex(CHANNEL_SLUG_PATTERN)
  .refine((slug) => !(RESERVED_SLUGS as readonly string[]).includes(slug), {
    message: 'That slug is reserved',
  })

/** Lower-case, runs of anything outside [a-z0-9] become one dash, trimmed, at most 40 characters. */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
}

/** Whether a channel's films show real named people or invented stand-ins for the viewer. */
export const MEDIUMS = ['photograph', 'painting'] as const
export type Medium = (typeof MEDIUMS)[number]
export const MediumSchema = z.enum(MEDIUMS)

/** The painted look in words that name qualities, never objects. Read only when the medium is painting. */
/** The longest painted style line the bible keeps. */
export const PAINTED_STYLE_LINE_MAX = 400

export const DEFAULT_PAINTED_STYLE_LINE =
  'A painted digital illustration with visible soft brushstrokes and a gentle canvas texture, no ink outlines, muted palette, the light carrying the mood.'

export const CAST_MODES = ['real', 'invented'] as const
export const CastModeSchema = z.enum(CAST_MODES)
export type CastMode = z.infer<typeof CastModeSchema>

/** The one picture a painted channel sends with every image it draws, stored in R2. */
export const StylePictureSchema = z.object({
  /** boom-busters/style/<channelId>/<contentHash>.<ext> */
  r2Key: z.string().min(1),
  contentHash: z.string().min(1),
  mimeType: CastPhotoMimeSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})
export type StylePicture = z.infer<typeof StylePictureSchema>

/**
 * The channel bible: the per-channel facts the prompts used to hard-code.
 * Every field defaults to empty so a new channel starts as a blank form.
 */
/** A slot id: kebab-case with at least one dash, as `script-opening-line`. */
export const SLOT_ID_PATTERN = /^[a-z]+(?:-[a-z0-9]+)+$/

/** One drafted hook, opening or title, with the videos it was drawn from. */
export const BibleExampleEntrySchema = z.object({
  text: z.string().min(1).max(2500),
  note: z.string().max(300),
  drawnFrom: z
    .array(z.object({ videoId: z.string(), channel: z.string(), title: z.string() }))
    .max(5),
})
export type BibleExampleEntry = z.infer<typeof BibleExampleEntrySchema>

/**
 * A BCP-47 style code, because it goes to YouTube and VidIQ as one: empty
 * (send none) or a language with optional subtags, never a name like "English".
 */
export const BibleLanguageSchema = z
  .string()
  .trim()
  .max(12)
  .regex(/^$|^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'Use a language code such as en or pt-BR')

/**
 * The channel bible: the per-channel facts the prompts used to hard-code.
 * Every field defaults to empty so a new channel starts as a blank form.
 * Strict: an unknown key is refused, so a typo in a draft fails loudly.
 */
export const ChannelBibleSchema = z
  .object({
    subject: z.string().max(2000).default(''),
    whatACaseIs: z.string().max(2000).default(''),
    subjectKind: z.string().max(2000).default(''),
    subjectNoun: z
      .object({
        singular: z.string().max(60).default(''),
        plural: z.string().max(60).default(''),
      })
      .default({ singular: '', plural: '' }),
    audience: z.string().max(2000).default(''),
    researchProfile: ResearchProfileKeySchema.default('investigation'),
    narrationRegister: z.string().max(2000).default(''),
    voiceDos: z.array(z.string().max(300)).max(12).default([]),
    voiceDonts: z.array(z.string().max(300)).max(12).default([]),
    hedgingRules: z.string().max(4000).default(''),
    visualRegister: z.string().max(2000).default(''),
    castMode: CastModeSchema.default('real'),
    medium: MediumSchema.default('photograph'),
    paintedStyleLine: z.string().max(PAINTED_STYLE_LINE_MAX).default(DEFAULT_PAINTED_STYLE_LINE),
    stylePicture: StylePictureSchema.nullable().default(null),
    examples: z.record(z.string().regex(SLOT_ID_PATTERN), z.string().max(6000)).default({}),
    hooks: z.array(BibleExampleEntrySchema).max(12).default([]),
    openings: z.array(BibleExampleEntrySchema).max(12).default([]),
    // Decision 537: formulas for a Short's first line, read by the Short writers.
    shortHooks: z.array(BibleExampleEntrySchema).max(12).default([]),
    // Decision 557: passages told the way the owner wants, read by every chapter draft.
    passages: z.array(BibleExampleEntrySchema).max(12).default([]),
    titles: z.array(BibleExampleEntrySchema).max(12).default([]),
    language: BibleLanguageSchema.default(''),
    country: z.string().max(2).default(''),
    channelTags: z.array(z.string().max(30)).max(15).default([]),
    channelHashtag: z
      .string()
      .regex(/^$|^[A-Za-z0-9]{1,30}$/, 'Letters and digits only, without #')
      .default(''),
    channelFooter: z.string().max(1000).default(''),
    formats: FormatsSchema.default(() => [defaultFormat()]),
    titleStyle: z.string().max(2000).default(''),
    ctaLine: z.string().max(2000).default(''),
    disclaimer: z.string().max(1000).default(''),
    youtubeCategoryId: z
      .string()
      .regex(/^\d{1,3}$/)
      .nullable()
      .default(null),
    auditionLine: z.string().max(400).default(''),
    caseCategories: z
      .array(
        z.object({
          key: z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/),
          label: z.string().min(1).max(40),
          keywords: z.array(z.string().trim().min(1).max(60)).max(6).default([]),
        }),
      )
      .default([]),
    scriptRulesMd: z.string().max(20000).default(''),
    directionRulesMd: z.string().max(20000).default(''),
  })
  .strict()
export type ChannelBible = z.infer<typeof ChannelBibleSchema>

/**
 * A stored bible written before formats: adds the one format its old
 * `keywordContext` named (else "Main"), gives each category an empty keyword
 * list, and drops `keywordContext`. A bible that has `formats` is returned as is.
 */
export function upgradeStoredBible(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw
  const stored = raw as Record<string, unknown>
  if ('formats' in stored) return raw
  const { keywordContext, ...rest } = stored
  const context = typeof keywordContext === 'string' ? keywordContext.trim() : ''
  const name = context ? context.charAt(0).toUpperCase() + context.slice(1) : 'Main'
  const categories = Array.isArray(rest.caseCategories)
    ? rest.caseCategories.map((c) =>
        typeof c === 'object' && c !== null && !('keywords' in c) ? { ...c, keywords: [] } : c,
      )
    : rest.caseCategories
  return {
    ...rest,
    ...(categories === undefined ? {} : { caseCategories: categories }),
    formats: [defaultFormat(name)],
  }
}

/**
 * Strict on write, strip on read: a stored version may carry a key the schema
 * has since dropped, and reading it must still work. Writes keep the strict one.
 * A version stored before formats is upgraded first.
 */
export const ChannelBibleReadSchema = z.preprocess(
  upgradeStoredBible,
  z.object({
    ...ChannelBibleSchema.shape,
    // A language written before the rule reads as empty, so the upload sends none.
    language: BibleLanguageSchema.catch('').default(''),
  }),
)

/** How a channel's images look: a photograph, or a painting with its style line. */
export type ImageLook =
  { medium: 'photograph' } | { medium: 'painting'; styleLine: string; stylePicture?: StylePicture }

/** The bible's image look; a painting with an empty line uses the default line. */
export function imageLookOf(bible: ChannelBible): ImageLook {
  if (bible.medium !== 'painting') return { medium: 'photograph' }
  return {
    medium: 'painting',
    styleLine: bible.paintedStyleLine.trim() || DEFAULT_PAINTED_STYLE_LINE,
    ...(bible.stylePicture ? { stylePicture: bible.stylePicture } : {}),
  }
}

/** FNV-1a, 32 bit, as 8 hex characters. Pure JS: this file is imported by client components. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * The style a portrait was drawn under: null for a photograph, else the style
 * picture's hash and the style line's hash. It changes when either changes.
 */
export function styleKeyOf(look: ImageLook): string | null {
  if (look.medium !== 'painting') return null
  return `${look.stylePicture?.contentHash ?? 'none'}:${fnv1a(look.styleLine)}`
}

export type StrokeRole = 'primary' | 'accent' | 'textPrimary' | 'textSecondary'

/** What a painted channel's motion graphics are drawn to match. */
export interface PaintedGraphics {
  styleLine: string | null
  paperGround: boolean
  strokeRole: StrokeRole | null
}

const STROKE_ROLES: readonly StrokeRole[] = ['textPrimary', 'textSecondary', 'primary', 'accent']

/** WCAG 2.1 relative luminance of a #rgb or #rrggbb colour. */
function luminanceOf(hex: string): number {
  let h = hex.replace('#', '')
  if (h.length === 3) h = [...h].map((c) => c + c).join('')
  const channel = (i: number): number => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

function contrastBetween(a: string, b: string): number {
  const [hi, lo] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * How a painted channel's graphics should look: its style line, a paper
 * ground, and the Brand Kit role to draw strokes in (the one that reads best on
 * the background). Null for a photographic channel on a flat ground.
 */
export function paintedGraphicsOf(
  bible: ChannelBible,
  look: { graphicGround?: GraphicGround },
  colors: BrandColors,
): PaintedGraphics | null {
  const image = imageLookOf(bible)
  const styleLine = image.medium === 'painting' ? image.styleLine : null
  const paperGround = look.graphicGround === 'paper'
  if (styleLine === null && !paperGround) return null
  let strokeRole: StrokeRole | null = null
  if (styleLine !== null) {
    let best = -1
    for (const role of STROKE_ROLES) {
      const c = contrastBetween(colors[role], colors.background)
      if (c > best) {
        best = c
        strokeRole = role
      }
    }
  }
  return { styleLine, paperGround, strokeRole }
}

export const EMPTY_BIBLE: ChannelBible = ChannelBibleSchema.parse({})

export type BibleSection =
  'identity' | 'formats' | 'voice' | 'look' | 'examples' | 'hooks' | 'search' | 'publishing'

/** The units the owner drafts, approves and redrafts. Every field sits in exactly one. */
export const BIBLE_SECTIONS: Record<BibleSection, readonly (keyof ChannelBible)[]> = {
  identity: [
    'subject',
    'whatACaseIs',
    'subjectKind',
    'subjectNoun',
    'caseCategories',
    'audience',
    'researchProfile',
  ],
  formats: ['formats'],
  voice: [
    'narrationRegister',
    'voiceDos',
    'voiceDonts',
    'hedgingRules',
    'scriptRulesMd',
    'passages',
  ],
  look: [
    'visualRegister',
    'castMode',
    'medium',
    'paintedStyleLine',
    'stylePicture',
    'directionRulesMd',
  ],
  examples: ['examples'],
  hooks: ['hooks', 'openings', 'shortHooks', 'titles'],
  search: ['language', 'country', 'channelTags', 'channelHashtag'],
  publishing: [
    'titleStyle',
    'ctaLine',
    'disclaimer',
    'youtubeCategoryId',
    'auditionLine',
    'channelFooter',
  ],
}

/**
 * What a bible still lacks to run, by field key (`examples.<slot-id>` for a
 * slot). Optional: the call to action, the two rules files, the voice lists,
 * hooks, openings, titles, every search field and the YouTube category.
 */
export function missingBibleFields(
  bible: ChannelBible,
  slotIds: readonly string[] = EXAMPLE_SLOT_IDS,
): string[] {
  const text: [string, string][] = [
    ['subject', bible.subject],
    ['whatACaseIs', bible.whatACaseIs],
    ['subjectKind', bible.subjectKind],
    ['audience', bible.audience],
    ['narrationRegister', bible.narrationRegister],
    ['visualRegister', bible.visualRegister],
    ['titleStyle', bible.titleStyle],
    ['subjectNoun.singular', bible.subjectNoun.singular],
    ['subjectNoun.plural', bible.subjectNoun.plural],
    ['hedgingRules', bible.hedgingRules],
    ['disclaimer', bible.disclaimer],
    ['auditionLine', bible.auditionLine],
  ]
  const missing = text.filter(([, value]) => value.trim().length === 0).map(([key]) => key)
  if (bible.caseCategories.length < 2) missing.push('caseCategories')
  for (const id of slotIds) {
    if ((bible.examples[id] ?? '').trim().length === 0) missing.push(`examples.${id}`)
  }
  return missing
}

/** Complete enough to run: nothing required is missing, and every slot in use has an entry. */
export function isBibleComplete(
  bible: ChannelBible,
  slotIds: readonly string[] = EXAMPLE_SLOT_IDS,
): boolean {
  return missingBibleFields(bible, slotIds).length === 0
}

export const FIRST_CHANNEL_ID = '01BB0000000000000000000001'
/** The first channel's version 1, fixed so the migration and `ensureFirstChannel` agree on it. */
export const FIRST_CHANNEL_BIBLE_ID = '01BB0000000000000000000002'
export const FIRST_CHANNEL_SLUG = 'boom-busters'
export const FIRST_CHANNEL_NAME = 'Boom & Busters'
export const FIRST_CHANNEL_HANDLE = '@BoomAndBusters'

export const FIRST_CHANNEL_BIBLE: ChannelBible = {
  subject: 'corporate collapses, frauds, meltdowns and turnarounds',
  whatACaseIs:
    'A good case has: a documented paper trail (court filings, regulator actions, major-outlet reporting), a clear turn where the story changes, and consequences that can be shown rather than described. A bad case is one where the only sources are other YouTube videos, or where the interesting part is speculation about what someone was thinking.',
  subjectKind: "the company's common name as Wikipedia titles it",
  audience: 'adults who watch long-form money documentaries',
  researchProfile: 'investigation',
  narrationRegister: 'plain, specific, unhurried',
  visualRegister:
    "the Netflix money documentary. Dark, patient, photographic realism. The people, in the rooms where it happened: principals at the table, in the corridor, at the podium, re-created with a reconstruction's restraint. Empty rooms, documents and objects are punctuation between them, not the film.",
  castMode: 'real',
  medium: 'photograph',
  paintedStyleLine: DEFAULT_PAINTED_STYLE_LINE,
  stylePicture: null,
  titleStyle: 'Sober, specific, curiosity-driven',
  ctaLine: 'The full story is on the channel',
  caseCategories: [
    { key: 'collapse', label: 'Collapse', keywords: [] },
    { key: 'con', label: 'Con', keywords: [] },
    { key: 'meltdown', label: 'Meltdown', keywords: [] },
    { key: 'turnaround', label: 'Turnaround', keywords: [] },
    { key: 'empire', label: 'Empire', keywords: [] },
  ],
  scriptRulesMd: '',
  directionRulesMd: '',
  subjectNoun: { singular: 'company', plural: 'companies' },
  voiceDos: [],
  voiceDonts: [],
  hedgingRules: `The hard rules:
- Assert nothing the claim list and the dossier's scenes do not support.
  Never invent figures, dates, quotes, names or actions by a real person.
- A claim marked ALLEGED is an accusation no court or regulator has ruled on.
  Where the narration states what that accusation says, carry the hedge
  inline: "alleged", "prosecutors say", "according to the complaint". A
  claim marked RULED is stated as the court or regulator found it. A claim
  with no marker is a fact of the record: state it plainly, with no hedge
  and no attribution unless the attribution is itself the point.
- Never a sentence of its own saying that nothing was proven, that no court
  has found, that the figures are unaudited, or that this is one reading.
  The one exception is the film's single such sentence, where a chapter's
  constraints ask for it.`,
  examples: FIRST_CHANNEL_EXAMPLES,
  hooks: [],
  openings: [],
  shortHooks: [],
  passages: [],
  titles: [],
  language: 'en',
  country: 'US',
  channelTags: [],
  channelHashtag: '',
  channelFooter: '',
  formats: [defaultFormat('Documentary')],
  disclaimer: PUBLISH_DISCLAIMER,
  youtubeCategoryId: null,
  auditionLine:
    'In June 2020, Wirecard admitted that roughly two billion euros of cash on its balance sheet ' +
    'probably did not exist. The auditors had signed the accounts for years.',
}

export const FIRST_CHANNEL_IN_USE: BibleInUse = {
  bible: FIRST_CHANNEL_BIBLE,
  slotIds: EXAMPLE_SLOT_IDS,
}

export const CreateChannelInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  handle: z.string().trim().max(40).nullable(),
  slug: ChannelSlugSchema,
  startFrom: z.union([z.literal('defaults'), z.object({ copyFromChannelId: UlidSchema })]),
})
export type CreateChannelInput = z.infer<typeof CreateChannelInputSchema>
