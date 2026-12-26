import {
  composeDescription,
  DESCRIPTION_MAX_CHARS,
  PublishMetadataSchema,
  VARIANTS_MAX,
} from '@boom-busters/schemas'
import type { ComposedDescription } from '@boom-busters/schemas'
import type { PublishItemModel, PublishModel, ThumbnailProp } from './publish-review'
import { hasOwnDescription } from './video-text'

/**
 * Where a video stands, from the data the screen already has: its status line,
 * its steps, everything the server would refuse a schedule for, and what is
 * left after upload. Pure and safe for the client; the list, the steps and the
 * bar all read this one answer. The server stays the judge.
 */

export type StepId = 'text' | 'thumbnails' | 'schedule'
export type Tone = 'plain' | 'good' | 'warning' | 'danger' | 'muted'
export type MissingKey =
  'render' | 'title' | 'description' | 'picture' | 'writing' | 'painting' | 'limits' | 'film-time'
export type TodoKey =
  'update-youtube' | 'make-public' | 'check-public' | 'set-link' | 'start-test' | 'record-result'

export interface VideoStatus {
  words: string
  /** The moment the words end with, written in the owner's own time by the page. */
  atIso: string | null
  tone: Tone
  icon: 'ok' | 'need' | 'busy' | 'failed'
}

export interface VideoView {
  key: string
  name: string
  kind: string
  stage: 'before' | 'uploading' | 'after'
  status: VideoStatus
  todo: { key: TodoKey; words: string } | null
  /** `done` is null for Schedule, which shows its time instead. */
  steps: { id: StepId; label: string; done: boolean | null }[]
  firstOpenStep: StepId
  missing: { key: MissingKey; words: string }[]
  warnings: string[]
  /** Film only: the failed picture that the title on the video is waiting for. */
  failedPicture: { thumbnailId: string; canRecompose: boolean } | null
}

const MISSING_WORDS: Record<MissingKey, string> = {
  render: 'a finished render',
  title: 'a title',
  description: 'a description of its own',
  picture: 'a finished picture for the title on the video',
  writing: 'the text, which is still being written',
  painting: 'the pictures, which are still being made',
  limits: "text that fits YouTube's limits",
  'film-time': 'a time for the full video',
}

const TODO_WORDS: Record<TodoKey, string> = {
  'update-youtube': 'put the new text on YouTube',
  'make-public': 'make it public in Studio',
  'check-public': 'check that it is public',
  'set-link': 'set the related video link',
  'start-test': 'start the title test',
  'record-result': 'record the test result',
}

/** A saved time this long gone, with no upload and no reason stored, is an upload that never started. */
const START_GRACE_MS = 15 * 60 * 1000

export function keyOf(item: Pick<PublishItemModel, 'targetType' | 'targetId'>): string {
  return `${item.targetType}:${item.targetId}`
}

const isFilm = (item: PublishItemModel) => item.targetType === 'master'

/** The description as YouTube gets it, from what is saved or from what is being typed. */
export function uploadDescription(
  item: PublishItemModel,
  model: PublishModel,
  text: { body?: string; hashtags?: string[]; glosses?: Record<string, string> } = {},
): ComposedDescription {
  const record = item.record
  const glosses = text.glosses ?? record?.chapterGlosses ?? {}
  return composeDescription({
    body: (text.body ?? record?.descriptionBody ?? '').trim() || model.hook,
    chapters: isFilm(item)
      ? model.chapters.map((chapter) => ({ ...chapter, gloss: glosses[chapter.id] }))
      : [],
    sources: model.sources,
    musicAttribution: model.musicAttribution,
    ...(isFilm(item) ? { footer: model.footer } : {}),
    hashtags: text.hashtags ?? record?.hashtags ?? [],
    disclaimer: model.disclaimer,
  })
}

function overTheLimits(item: PublishItemModel, model: PublishModel): boolean {
  if (!item.record) return false
  const { description } = uploadDescription(item, model)
  return (
    description.length > DESCRIPTION_MAX_CHARS ||
    !PublishMetadataSchema.safeParse({
      title: item.record.title?.trim() || item.label.slice(0, 100) || 'title',
      description,
      tags: item.record.tags,
    }).success
  )
}

/** A picture that stopped short: it failed, or the run making it died. */
const didNotFinish = (picture: ThumbnailProp) => picture.state !== 'ready' && !picture.inFlight

/** The film's first place and the state of its picture. */
function onTheVideo(item: PublishItemModel) {
  const record = item.record
  const pictures = record?.thumbnails ?? []
  const first = record?.lineUp?.places[0]
  const own =
    first?.kind === 'pair'
      ? pictures.find((picture) => picture.id === first.thumbnailId)
      : undefined
  const unused = pictures.filter((picture) => !picture.inLineUp)
  const waits = first?.kind === 'waiting'
  const painting =
    record !== null &&
    (record.planning ||
      own?.inFlight === true ||
      (first?.kind !== 'pair' && unused.some((picture) => picture.inFlight)))
  const stopped = unused.filter(didNotFinish)
  const failed = own
    ? didNotFinish(own)
      ? own
      : undefined
    : waits
      ? (stopped.find((picture) => picture.pairedTitleId === first.titleId) ?? stopped[0])
      : undefined
  return { first, painting, finished: own?.state === 'ready', failed }
}

function missingOf(item: PublishItemModel, model: PublishModel): MissingKey[] {
  const record = item.record
  const film = isFilm(item) ? onTheVideo(item) : null
  const filmTime = model.items.find(isFilm)?.record?.publishAtIso ?? null
  const checks: [MissingKey, boolean][] = [
    ['render', item.notReadyReason !== null],
    ['title', film !== null && film.first === undefined],
    ['description', film === null && !hasOwnDescription(record?.descriptionBody, model.hook)],
    ['picture', film !== null && !film.finished && !film.painting],
    ['writing', record?.text.job?.running === true],
    ['painting', film !== null && film.painting],
    ['limits', overTheLimits(item, model)],
    ['film-time', item.shortKind === 'point' && filmTime === null],
  ]
  return checks.filter(([, applies]) => applies).map(([key]) => key)
}

function warningsOf(item: PublishItemModel, model: PublishModel): string[] {
  const record = item.record
  const warnings: string[] = []
  if (isFilm(item) && !hasOwnDescription(record?.descriptionBody, model.hook)) {
    warnings.push("No description is written. It would go out with the script's opening.")
  }
  if (record?.bodyStale) {
    warnings.push('The opening of the description was written for an earlier script.')
  }
  if (!isFilm(item) && !record?.title?.trim()) {
    warnings.push('It goes out under its working title.')
  }
  for (const place of record?.lineUp?.places ?? []) {
    if (place.kind === 'waiting' && place.place > 0) {
      warnings.push(`"${place.title}" has no picture yet. It will not be in the test.`)
    }
  }
  return warnings
}

function statusOf(
  item: PublishItemModel,
  missing: readonly MissingKey[],
  textDone: boolean,
  now: Date,
): VideoStatus {
  const record = item.record
  const say = (
    words: string,
    tone: Tone,
    icon: VideoStatus['icon'],
    atIso: string | null = null,
  ): VideoStatus => ({ words, atIso, tone, icon })
  const at = record?.publishAtIso ?? null
  const ahead = at !== null && Date.parse(at) > now.getTime()

  switch (record?.status) {
    case 'failed':
      return say('Upload failed', 'danger', 'failed')
    case 'uploading':
      return say('Uploading', 'plain', 'busy')
    case 'uploaded':
      return say('Uploaded, YouTube is finishing it', 'plain', 'busy')
    case 'live':
      return at ? say('Live since', 'good', 'ok', at) : say('Live', 'good', 'ok')
    case 'scheduled':
      return ahead ? say('Goes out', 'good', 'ok', at) : say('Not public yet', 'warning', 'need')
  }
  if (record && at !== null) {
    if (!uploadComes(record, now)) return say('Upload did not start', 'danger', 'failed')
    return ahead
      ? say('Waiting to upload, for', 'plain', 'busy', at)
      : say('Waiting to upload', 'plain', 'busy')
  }
  if (missing.includes('writing')) return say('Writing its text', 'plain', 'busy')
  if (missing.includes('render')) return say('Not rendered yet', 'warning', 'need')
  if (!textDone) return say('Needs its text', 'warning', 'need')
  if (missing.includes('painting')) return say('Making its thumbnails', 'plain', 'busy')
  if (missing.includes('picture')) return say('Needs thumbnails', 'warning', 'need')
  if (missing.includes('limits')) {
    return say("Its text does not fit YouTube's limits", 'warning', 'need')
  }
  if (missing.includes('film-time')) {
    return say("Waits for the full video's time", 'warning', 'need')
  }
  return say('Ready to schedule', 'good', 'ok')
}

/** Whether an upload that has not started will start by itself. */
function uploadComes(record: NonNullable<PublishItemModel['record']>, now: Date): boolean {
  if (record.uploadWaitsUntilIso !== null) return true
  if (record.errorMessage !== null) return false
  return Date.parse(record.publishAtIso ?? '') + START_GRACE_MS > now.getTime()
}

/** Whether a time is saved and the upload has neither started nor been refused. */
export function uploadWaiting(item: PublishItemModel, now: Date): boolean {
  const record = item.record
  return record?.status === 'draft' && record.publishAtIso !== null && uploadComes(record, now)
}

function todoOf(item: PublishItemModel, model: PublishModel, now: Date): TodoKey | null {
  const record = item.record
  if (!record) return null
  const testing = record.testStartedAtIso !== null && record.testEndedAtIso === null
  // YouTube stops a test when the video changes, so its text waits for the result.
  if (record.youtubeTextPending && !testing) return 'update-youtube'
  if (
    record.status === 'scheduled' &&
    !(record.publishAtIso && Date.parse(record.publishAtIso) > now.getTime())
  ) {
    return model.apiAuditPassed ? 'check-public' : 'make-public'
  }
  if (!isFilm(item)) return item.relatedLinkChecked === false ? 'set-link' : null
  if (testing) return 'record-result'
  const pairs = record.lineUp?.variants.length ?? 0
  return record.status === 'live' &&
    record.testStartedAtIso === null &&
    pairs >= 2 &&
    pairs <= VARIANTS_MAX
    ? 'start-test'
    : null
}

export function viewOf(item: PublishItemModel, model: PublishModel, now: Date): VideoView {
  const record = item.record
  const film = isFilm(item)
  const stage =
    record?.status === 'uploading' || record?.status === 'uploaded'
      ? 'uploading'
      : (record?.status === 'scheduled' || record?.status === 'live') && record.youtubeVideoId
        ? 'after'
        : 'before'
  const first = film ? onTheVideo(item) : null
  const missing = missingOf(item, model)
  const chosen = film
    ? stage === 'before'
      ? (first?.first?.title ?? record?.title)
      : record?.title
    : record?.title
  const textDone =
    (film ? first?.first !== undefined : Boolean(record?.title?.trim())) &&
    hasOwnDescription(record?.descriptionBody, model.hook)

  const steps: VideoView['steps'] = [
    { id: 'text', label: 'Text', done: textDone },
    ...(film
      ? [{ id: 'thumbnails' as const, label: 'Thumbnails', done: first?.finished === true }]
      : []),
    { id: 'schedule', label: 'Schedule', done: null },
  ]
  const todo = stage === 'after' ? todoOf(item, model, now) : null

  return {
    key: keyOf(item),
    name: chosen?.trim() || item.label,
    kind: film ? 'Full video' : item.shortKind === 'teaser' ? 'Teaser' : 'Short',
    stage,
    status: statusOf(item, missing, textDone, now),
    todo: todo ? { key: todo, words: TODO_WORDS[todo] } : null,
    steps,
    firstOpenStep: steps.find((step) => step.done === false)?.id ?? 'schedule',
    missing: missing.map((key) => ({ key, words: MISSING_WORDS[key] })),
    warnings: warningsOf(item, model),
    failedPicture: first?.failed
      ? { thumbnailId: first.failed.id, canRecompose: first.failed.hasPicture }
      : null,
  }
}

/** The film until it is on YouTube, then the first Short to send, then the first thing to do. */
export function opensFirst(model: PublishModel, now: Date): string | null {
  const film = model.items.find(isFilm)
  if (film && viewOf(film, model, now).stage !== 'after') return keyOf(film)
  const short = model.items.find(
    (item) =>
      !isFilm(item) &&
      item.notReadyReason === null &&
      viewOf(item, model, now).stage === 'before' &&
      !uploadWaiting(item, now),
  )
  const next = short ?? model.items.find((item) => viewOf(item, model, now).todo) ?? film
  return next ? keyOf(next) : model.items[0] ? keyOf(model.items[0]) : null
}
