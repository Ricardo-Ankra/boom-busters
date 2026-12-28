import { z } from 'zod'
import { GraphicSceneSchema } from './graphics'
import { GraphicCodeWordSchema } from './graphic-code'
import { UlidSchema } from './ids'
import { BrandKitTokensSchema } from './settings'
import { CropFocusSchema } from './short-rules'
import { ChartKindSchema, ChartSeriesSchema, MapLocationSchema, TransitionSchema } from './visuals'

/**
 * The timeline contract (build spec section 8.2) — the single JSON document
 * that turns an approved project into a render. A timeline uploaded to
 * storage plus the compositions bundle is a complete, reproducible render
 * definition: the compositions package consumes this schema and nothing else
 * (spec section 3: "a render must never touch the DB").
 *
 * Two rules with teeth, both enforced here rather than by convention:
 *
 * 1. **Storage keys, never URLs.** Presigned URLs expire, which would
 *    silently break the "any timeline is re-renderable forever" guarantee.
 *    The canonical stored timeline carries `r2Key`/`externalUrl` references
 *    only; the broker *materialises* a copy at invoke time — resolving every
 *    key to a fresh presigned URL in the `url` field — and passes THAT to
 *    the renderer. `canonicalTimelineIssues` is the guard the compiler and
 *    the broker both run.
 *
 * 2. **The brand is a snapshot, not a reference.** `brand` embeds the
 *    resolved Brand Kit tokens at compile time, so old projects re-render
 *    identically after a rebrand.
 */

export const TIMELINE_VERSION = 1

// ---------------------------------------------------------------------------
// Media references
// ---------------------------------------------------------------------------

/**
 * Where a piece of media lives. `r2Key` is the durable form — bytes in our
 * storage. `externalUrl` exists for chosen stock/archival media whose bytes
 * have not been ingested: a STABLE provider CDN URL (a Pexels file URL, a
 * Commons original), never a presigned or otherwise expiring one.
 *
 * `previewR2Key` is the browser's proxy: the provider's small variant of the
 * same clip, ingested beside the original. The render always uses the full
 * `r2Key`; the @remotion/player decodes in the moderator's browser, where a
 * 1080p+ source can outrun software decode — a 360p proxy plays anywhere.
 *
 * `url`/`previewUrl` are the materialised forms and are only ever present in
 * the copy written for one render or one preview; the canonical stored
 * timeline must not contain them (`canonicalTimelineIssues` enforces this).
 */
export const MediaRefSchema = z
  .object({
    r2Key: z.string().min(1).optional(),
    externalUrl: z.url().optional(),
    previewR2Key: z.string().min(1).optional(),
    url: z.url().optional(),
    previewUrl: z.url().optional(),
  })
  .refine((ref) => ref.r2Key !== undefined || ref.externalUrl !== undefined, {
    message: 'a media reference needs an r2Key or a stable externalUrl',
  })
export type MediaRef = z.infer<typeof MediaRefSchema>

// ---------------------------------------------------------------------------
// Narration, music, captions
// ---------------------------------------------------------------------------

export const NarrationSegmentSchema = z.object({
  r2Key: z.string().min(1),
  /** Materialised copies only — same contract as MediaRef.url. */
  url: z.url().optional(),
  startMs: z.number().int().min(0),
  durationMs: z.number().int().positive(),
  chapterId: UlidSchema,
  paragraphIndex: z.number().int().min(0),
  /** Where in the take this piece starts; absent means the take's start. */
  trimStartMs: z.number().int().min(0).optional(),
})
export type NarrationSegment = z.infer<typeof NarrationSegmentSchema>

/** One point on the music bed's gain envelope, in dB relative to full scale. */
export const DuckingPointSchema = z.object({
  tMs: z.number().int().min(0),
  gainDb: z.number().max(0),
})
export type DuckingPoint = z.infer<typeof DuckingPointSchema>

export const MusicCuePointSchema = z.object({
  tMs: z.number().int().min(0),
  /** What the moment is for — 'chapter', 'hit', 'outro'. Compositions may style it. */
  style: z.string().min(1),
})

export const MusicTrackSchema = z.object({
  r2Key: z.string().min(1),
  /** Materialised copies only — same contract as MediaRef.url. */
  url: z.url().optional(),
  /** Base bed gain, dB. Ducking points are absolute gains, not offsets. */
  gainDb: z.number().max(0),
  /**
   * The track's own length. A bed shorter than the film is looped, and the
   * renderer needs the length to overlap the copies instead of restarting the
   * file on its written fade-out (decision 256). Absent on a bed the library
   * never measured, and then the renderer plays it on a plain loop.
   */
  durationMs: z.number().int().positive().optional(),
  /** Piecewise-linear gain envelope, strictly ordered by tMs (compiler-enforced). */
  duckingCurve: z.array(DuckingPointSchema),
  cuePoints: z.array(MusicCuePointSchema),
})
export type MusicTrack = z.infer<typeof MusicTrackSchema>

/**
 * One word, in the `@remotion/captions` shape. Text is script ground truth;
 * timings come from alignment — the snap step guarantees a caption can never
 * contain a mistranscription (spec section 6).
 */
export const CaptionSchema = z.object({
  text: z.string().min(1),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  timestampMs: z.number().int().min(0).nullable(),
  confidence: z.number().min(0).max(1).nullable(),
})
export type Caption = z.infer<typeof CaptionSchema>

export const CaptionsSchema = z.object({
  words: z.array(CaptionSchema),
  style: z.enum(['karaoke', 'none']),
})
export type Captions = z.infer<typeof CaptionsSchema>

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/**
 * Renderer-facing motion. The board's `MotionSpec` is creative direction in
 * words; by compile time it has been resolved to parameters a composition
 * can execute deterministically.
 */
export const TimelineMotionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('static') }),
  z.object({
    kind: z.literal('kenburns'),
    direction: z.enum(['in', 'out']),
    /** Total scale change across the slot, e.g. 0.08 = 8%. */
    intensity: z.number().positive().max(0.5),
  }),
  z.object({ kind: z.literal('draw-on') }),
  /** A quick scale emphasis on a beat (point Shorts): in, then settle. */
  z.object({
    kind: z.literal('punch'),
    scale: z.number().gt(1).max(1.3),
    durationMs: z.number().int().min(50).max(1000),
  }),
  z.object({
    kind: z.literal('camera-path'),
    /** Waypoints the map camera visits, in order. */
    path: z
      .array(z.object({ lat: z.number(), lon: z.number(), zoom: z.number().positive() }))
      .min(2),
  }),
])
export type TimelineMotion = z.infer<typeof TimelineMotionSchema>

/** What the screen and the Shorts need to know about footage somebody else made (decision 582). */
const footageNote = {
  /** Printed small over the shot: "Source: France 2". */
  credit: z.string().min(1).max(100).optional(),
  /** Shown because the film discusses it. Shorts never lift it. */
  commentary: z.literal(true).optional(),
}

export const ImagePayloadSchema = z.object({
  kind: z.literal('image'),
  src: MediaRefSchema,
  ...footageNote,
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
})

export const VideoPayloadSchema = z.object({
  kind: z.literal('video'),
  src: MediaRefSchema,
  /** Offset into the source clip where playback starts. */
  trimStartMs: z.number().int().min(0).optional(),
  /** The clip under narration is silent: narration and music own the mix there. */
  muted: z.literal(true),
  /**
   * The one stretch that is heard (decision 582). The compiler has stopped the
   * narration for it and ducked the music under it.
   */
  heard: z
    .object({
      /** From the slot's start. */
      atMs: z.number().int().min(0),
      durationMs: z.number().int().positive(),
      /** Where in the source it begins. */
      fromMs: z.number().int().min(0),
      subtitle: z.string().min(1).optional(),
    })
    .optional(),
  ...footageNote,
})

/**
 * How long a heard clip waits on its first frame. The picture runs up to the
 * heard stretch in one piece, and where the source has less before it than the
 * narrator has left to say, it holds its first frame for the rest rather than
 * playing the same seconds twice.
 */
export function clipWaitMs(payload: z.infer<typeof VideoPayloadSchema>): number {
  if (payload.heard === undefined) return 0
  const leadMs = Math.max(0, payload.heard.fromMs - (payload.trimStartMs ?? 0))
  return Math.max(0, payload.heard.atMs - leadMs)
}

/** Chart data is embedded, with the claims it came from — auditable forever. */
export const ChartPayloadSchema = z.object({
  kind: z.literal('chart'),
  chartKind: ChartKindSchema,
  series: z.array(ChartSeriesSchema).min(1),
  dataRefs: z.array(UlidSchema).min(1),
  takeaway: z.string().min(1),
  annotations: z.array(z.object({ atX: z.string().min(1), text: z.string().min(1) })).optional(),
  reveal: z.enum(['draw-on', 'none']),
})

export const MapPayloadSchema = z.object({
  kind: z.literal('map'),
  locations: z.array(MapLocationSchema).min(1).max(8),
  route: z.boolean(),
})

/**
 * A cited news headline, embedded whole (decision 257).
 *
 * Every string the card shows is here, for the reason chart series are: a
 * timeline is a self-contained snapshot, and a render six months from now must
 * not depend on the article still being online, or on the stored record not
 * having been corrected since. `claimId` and `sourceUrl` are the audit trail
 * back to what the frame quotes.
 */
export const HeadlinePayloadSchema = z.object({
  kind: z.literal('headline'),
  outlet: z.string().min(1),
  headline: z.string().min(1),
  /** Day precision: the card shows a date, never a time. */
  publishedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a YYYY-MM-DD date'),
  /** Absent is a real answer: plenty of reporting carries no byline. */
  author: z.string().min(1).optional(),
  deck: z.string().min(1).optional(),
  emphasis: z.string().min(1).optional(),
  /** What the card prints bottom right, already elided to fit. */
  sourceLabel: z.string().min(1),
  sourceUrl: z.string().min(1),
  claimId: UlidSchema,
})
export type HeadlinePayload = z.infer<typeof HeadlinePayloadSchema>

/**
 * A real X post, embedded whole as a card (decision 284). Same reasoning as
 * a headline: every string and reference the card needs is here, so a
 * render six months from now does not depend on the post still being live,
 * or on the stored record not having changed since. `claimId` and
 * `sourceUrl` are the audit trail back to what the frame quotes.
 */
export const SocialPayloadSchema = z.object({
  kind: z.literal('social'),
  platform: z.literal('x'),
  authorName: z.string().min(1),
  handle: z.string().min(1),
  /** The text as shown: the excerpt when there is one, no ellipses (the card adds them). */
  text: z.string().min(1),
  cutBefore: z.boolean(),
  cutAfter: z.boolean(),
  postedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a YYYY-MM-DD date'),
  emphasis: z.string().min(1).optional(),
  avatar: MediaRefSchema.optional(),
  initials: z.string().min(1).max(3),
  media: MediaRefSchema.optional(),
  sourceLabel: z.string().min(1),
  sourceUrl: z.string().min(1),
  claimId: UlidSchema,
})
export type SocialPayload = z.infer<typeof SocialPayloadSchema>

/**
 * A composed graphic, embedded whole (decision 268, Plan B): the scene, the
 * logo bytes it draws keyed by element id, and every claim it cites for the
 * audit trail. Like a chart's series, a render never depends on anything
 * outside the timeline but the logo objects, which ride the still path.
 */
export const GraphicPayloadSchema = z.object({
  kind: z.literal('graphic'),
  scene: GraphicSceneSchema,
  logos: z.record(
    z.string(),
    MediaRefSchema.extend({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    }),
  ),
  claimIds: z.array(UlidSchema),
})
export type GraphicPayload = z.infer<typeof GraphicPayloadSchema>

/**
 * A graphic the designer wrote as code (decision 295), embedded whole: the
 * compiled component, the narration it was timed to, the logos it may draw
 * keyed by the entity the dossier names, and every claim it cites for the
 * audit trail. A chart slot carries one too, with its series in `data`.
 *
 * `version` names the sandbox contract the code was written against, and is
 * deliberately not pinned here: a renderer that does not know the version
 * draws the slot's title rather than misrendering, so the timeline must
 * still parse. Like a scene graphic, a render depends on nothing outside the
 * timeline but the logo objects.
 */
export const GraphicCodePayloadSchema = z.object({
  kind: z.literal('graphic-code'),
  version: z.number().int().positive(),
  compiled: z.string().min(1),
  title: z.string(),
  words: z.array(GraphicCodeWordSchema),
  durationMs: z.number().int().positive(),
  logos: z.record(
    z.string(),
    MediaRefSchema.extend({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    }),
  ),
  claimIds: z.array(UlidSchema),
  data: z
    .object({
      series: z.array(ChartSeriesSchema),
      takeaway: z.string(),
      annotations: z.array(z.object({ atX: z.string(), text: z.string() })).optional(),
    })
    .optional(),
})
export type GraphicCodePayload = z.infer<typeof GraphicCodePayloadSchema>

export const SlotPayloadSchema = z.discriminatedUnion('kind', [
  ImagePayloadSchema,
  VideoPayloadSchema,
  ChartPayloadSchema,
  MapPayloadSchema,
  HeadlinePayloadSchema,
  GraphicPayloadSchema,
  GraphicCodePayloadSchema,
  SocialPayloadSchema,
])
export type SlotPayload = z.infer<typeof SlotPayloadSchema>

export const TIMELINE_SLOT_TYPES = [
  'stock',
  'archival',
  'still',
  'upload',
  'chart',
  'map',
  'headline',
  'graphic',
  'social',
] as const
export type TimelineSlotType = (typeof TIMELINE_SLOT_TYPES)[number]

/**
 * Which payload kinds each slot type may carry. A graphic or a chart the
 * designer wrote as code (decision 295) keeps its slot type and carries a
 * `graphic-code` payload; the slot type is the audit trail back to its brief.
 */
export const SLOT_PAYLOAD_KINDS: Record<TimelineSlotType, readonly SlotPayload['kind'][]> = {
  stock: ['image', 'video'],
  archival: ['image', 'video'],
  still: ['image'],
  upload: ['image'],
  chart: ['chart', 'graphic-code'],
  map: ['map'],
  headline: ['headline'],
  graphic: ['graphic', 'graphic-code'],
  social: ['social'],
}

export const TimelineSlotSchema = z
  .object({
    /** The board slot type this came from — the audit trail back to a brief. */
    type: z.enum(TIMELINE_SLOT_TYPES),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    transition: TransitionSchema,
    motion: TimelineMotionSchema,
    /** Which part of a wide still a vertical frame keeps. Optional: stored timelines omit it. */
    crop: CropFocusSchema.optional(),
    payload: SlotPayloadSchema,
  })
  .superRefine((slot, ctx) => {
    if (!SLOT_PAYLOAD_KINDS[slot.type].includes(slot.payload.kind)) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'kind'],
        message: `a ${slot.type} slot cannot carry a ${slot.payload.kind} payload`,
      })
    }
  })
export type TimelineSlot = z.infer<typeof TimelineSlotSchema>

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

/**
 * Exemplar code for a chapter or title card, drawn by the same sandbox as a
 * graphic-code slot. Absent means the composition's built-in card.
 */
export const CardCodeSchema = z.object({
  version: z.number().int().positive(),
  compiled: z.string().min(1),
  title: z.string().min(1),
  words: z.array(GraphicCodeWordSchema),
  durationMs: z.number().int().positive(),
})
export type CardCode = z.infer<typeof CardCodeSchema>

/**
 * What the `picture` chapter card draws beside its title (decision 572).
 * `number` counts the film's cards, not its chapters: the opening chapter has
 * no card, so the first card a viewer sees says 1. `src` is a still from the
 * chapter; without one the card is the number and the title alone.
 */
export const PictureCardSchema = z.object({
  number: z.number().int().min(1),
  total: z.number().int().min(1),
  src: MediaRefSchema.optional(),
})
export type PictureCard = z.infer<typeof PictureCardSchema>

/** What the `seal` chapter card draws beside its title (decision 587), counted as above. */
export const SealCardSchema = PictureCardSchema.pick({ number: true, total: true })
export type SealCard = z.infer<typeof SealCardSchema>

export const OverlaySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('lowerThird'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({ title: z.string().min(1), subtitle: z.string().optional() }),
  }),
  z.object({
    kind: z.literal('chapterCard'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({ index: z.number().int().min(1), title: z.string().min(1) }),
    code: CardCodeSchema.optional(),
    /** Present means the picture card draws this overlay, never `code`. */
    pictureCard: PictureCardSchema.optional(),
    /** Present means the seal card draws this overlay, never `code`. */
    sealCard: SealCardSchema.optional(),
  }),
  /** The film's title, shown once after the opening (`chapterMarking: 'title'`). */
  z.object({
    kind: z.literal('titleCard'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({ title: z.string().min(1) }),
    code: CardCodeSchema.optional(),
  }),
  z.object({
    kind: z.literal('watermark'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({}),
  }),
  /**
   * A Short's CTA ending card (spec section 5: `ending: loop|cta`). Only the
   * Short compiler emits it, over the final moments of a vertical timeline;
   * a loop ending is the ABSENCE of this overlay — the cut is chosen so the
   * last frame hands back to the first. Masters never carry it.
   */
  z.object({
    kind: z.literal('endCta'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({ text: z.string().min(1) }),
  }),
  /** A point Short's bridge: an arrow pointing at the related-video card. */
  z.object({
    kind: z.literal('relatedArrow'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({ label: z.string().min(1).max(40) }),
  }),
  /** A point Short's bridge: the channel name and handle as a subscribe badge. */
  z.object({
    kind: z.literal('subscribeBadge'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({ channelName: z.string().min(1).max(80), handle: z.string().max(80) }),
  }),
  /**
   * A point Short's bridge as a full-frame card (decision 479): the Short
   * shrinks into a 16:9 "full video" frame under the film's title, the
   * chapters the bridge promises, and the call to action with its arrow to
   * the related-video link. The composition draws the brand ground around
   * the shrinking shot and holds the captions back while it is up. Only the
   * Short compiler emits it, in place of `relatedArrow` and `subscribeBadge`.
   */
  z.object({
    kind: z.literal('endCard'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({
      channelName: z.string().min(1).max(80),
      title: z.string().min(1).max(140),
      /** The long form's chapters the bridge promises, numbered from 1 as the film shows them. */
      chapters: z
        .array(z.object({ number: z.number().int().min(1), title: z.string().min(1).max(120) }))
        .max(3),
      /** The long form's runtime, for the frame's time chip; null shows none. */
      runtimeMs: z.number().int().positive().nullable(),
      label: z.string().min(1).max(40),
    }),
  }),
  /**
   * The closing card (decision 479, trimmed by 481): the channel's mark, its
   * name and the prompt to YouTube's own Subscribe button, opaque and full
   * frame. The long form's closing graphic; no compiler emits it for a Short.
   */
  z.object({
    kind: z.literal('followCard'),
    startMs: z.number().int().min(0),
    durationMs: z.number().int().positive(),
    props: z.object({
      channelName: z.string().min(1).max(80),
    }),
  }),
])
export type Overlay = z.infer<typeof OverlaySchema>

// ---------------------------------------------------------------------------
// The timeline
// ---------------------------------------------------------------------------

/**
 * One chapter of the script, in script order. The preview screen reads chapter
 * titles here; a timeline compiled before decision 457 has no list.
 */
export const TimelineChapterSchema = z.object({ id: UlidSchema, title: z.string().min(1) })
export type TimelineChapter = z.infer<typeof TimelineChapterSchema>

export const TimelineSchema = z.object({
  version: z.literal(TIMELINE_VERSION),
  fps: z.number().int().positive(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Resolved snapshot, not a reference (spec section 8.2). */
  brand: BrandKitTokensSchema,
  narration: z.array(NarrationSegmentSchema).min(1),
  music: MusicTrackSchema.nullable(),
  captions: CaptionsSchema,
  slots: z.array(TimelineSlotSchema).min(1),
  overlays: z.array(OverlaySchema),
  /** Chapter titles in script order; absent on a timeline compiled earlier. */
  chapters: z.array(TimelineChapterSchema).optional(),
})
export type Timeline = z.infer<typeof TimelineSchema>

/** Total runtime: the end of the last narration segment or slot. */
export function timelineDurationMs(timeline: Timeline): number {
  const ends = [
    ...timeline.narration.map((segment) => segment.startMs + segment.durationMs),
    ...timeline.slots.map((slot) => slot.startMs + slot.durationMs),
  ]
  return Math.max(...ends)
}

/**
 * The bed's gain at time t, in dB — piecewise-linear over the ducking curve,
 * clamped to the first/last point outside it. This lives in the CONTRACT, not
 * in a package, because two independent consumers must agree on it exactly:
 * the preview screen's gain visualisation (via `packages/timeline`) and the
 * `MusicBed` composition (which may import only from schemas). One
 * interpolation, two importers, zero drift.
 */
export function gainAt(curve: readonly DuckingPoint[], tMs: number): number {
  if (curve.length === 0) return 0
  if (tMs <= curve[0]!.tMs) return curve[0]!.gainDb
  for (let index = 1; index < curve.length; index += 1) {
    const previous = curve[index - 1]!
    const current = curve[index]!
    if (tMs <= current.tMs) {
      const progress = (tMs - previous.tMs) / (current.tMs - previous.tMs)
      return previous.gainDb + (current.gainDb - previous.gainDb) * progress
    }
  }
  return curve[curve.length - 1]!.gainDb
}

/**
 * The canonical-form guard: a stored timeline must reference media by key,
 * never by materialised URL. Returns the offending paths (empty = clean),
 * so the compiler can assert and the broker can refuse before spending.
 */
export function canonicalTimelineIssues(timeline: Timeline): string[] {
  const issues: string[] = []
  timeline.narration.forEach((segment, index) => {
    if (segment.url !== undefined) issues.push(`narration.${index}.url`)
  })
  if (timeline.music?.url !== undefined) issues.push('music.url')
  timeline.slots.forEach((slot, index) => {
    if (slot.payload.kind === 'image' || slot.payload.kind === 'video') {
      if (slot.payload.src.url !== undefined) {
        issues.push(`slots.${index}.payload.src.url`)
      }
      if (slot.payload.src.previewUrl !== undefined) {
        issues.push(`slots.${index}.payload.src.previewUrl`)
      }
    }
    if (slot.payload.kind === 'social') {
      if (slot.payload.avatar?.url !== undefined) {
        issues.push(`slots.${index}.payload.avatar.url`)
      }
      if (slot.payload.avatar?.previewUrl !== undefined) {
        issues.push(`slots.${index}.payload.avatar.previewUrl`)
      }
      if (slot.payload.media?.url !== undefined) {
        issues.push(`slots.${index}.payload.media.url`)
      }
      if (slot.payload.media?.previewUrl !== undefined) {
        issues.push(`slots.${index}.payload.media.previewUrl`)
      }
    }
  })
  timeline.overlays.forEach((overlay, index) => {
    if (overlay.kind !== 'chapterCard') return
    if (overlay.pictureCard?.src?.url !== undefined) {
      issues.push(`overlays.${index}.pictureCard.src.url`)
    }
    if (overlay.pictureCard?.src?.previewUrl !== undefined) {
      issues.push(`overlays.${index}.pictureCard.src.previewUrl`)
    }
  })
  return issues
}
