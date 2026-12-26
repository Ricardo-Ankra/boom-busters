import { PUBLISH_DISCLAIMER } from '@boom-busters/schemas'
import type { PublishItemModel, PublishModel, PublishRecordProp } from './publish-review'
import { EMPTY_TEXT_PROP } from './publish-text-prop'

/**
 * The Publish screen's data for tests: a film and a Short with nothing done,
 * changed by a patch. An object in the patch is merged, a list replaces the
 * list. `record: {...}` gives the video a draft record with those fields.
 */

export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

export const FILM_ID = '01J0000000000000000000000A'
export const SHORT_ID = '01HQ00000000000000000000S1'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function merged<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) return (patch === undefined ? base : patch) as T
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) out[key] = merged(out[key], value)
  return out as T
}

const RECORD: PublishRecordProp = {
  id: '01HQ00000000000000000000P1',
  status: 'draft',
  publishAtIso: null,
  youtubeVideoId: null,
  errorMessage: null,
  linkCommentStatus: null,
  linkCommentError: null,
  title: null,
  titleScoreNote: '',
  descriptionBody: null,
  bodyScriptVersion: null,
  bodyStale: false,
  chapterGlosses: {},
  hashtags: [],
  tags: [],
  searchTags: [],
  channelTags: [],
  channelTagsDropped: [],
  tagScores: {},
  tagScoreNote: '',
  thumbs: [],
  thumbnails: [],
  titles: [],
  lineUp: null,
  thumbnailCast: [],
  thumbnailDismissed: [],
  thumbnailSetNote: '',
  planning: false,
  text: EMPTY_TEXT_PROP,
  youtubeTextPending: false,
  uploadWaitsUntilIso: null,
  testStartedAtIso: null,
  testEndedAtIso: null,
}

const FILM: PublishItemModel = {
  targetType: 'master',
  targetId: FILM_ID,
  label: 'Wirecard: The 1.9 Billion Euro Lie',
  shortKind: null,
  durationMs: 900_000,
  notReadyReason: null,
  relatedLinkChecked: null,
  spokenText: null,
  textRunCredits: 60,
  record: null,
  syntheticLikenesses: [],
  inventedPeople: [],
  cohesion: null,
  thumbnailSetCostUsd: 0.4,
  pictureCostUsd: 0.13,
  freePictures: 3,
  studioUrl: null,
  styleReferencesLeftOut: null,
}

const SHORT: PublishItemModel = {
  ...FILM,
  targetType: 'short',
  targetId: SHORT_ID,
  label: 'EY refused to sign the accounts.',
  shortKind: 'excerpt',
  durationMs: null,
  relatedLinkChecked: false,
  spokenText: 'EY refused to sign the accounts.',
  textRunCredits: 25,
  thumbnailSetCostUsd: null,
  pictureCostUsd: null,
  freePictures: 0,
}

function item(
  base: PublishItemModel,
  record: PublishRecordProp,
  patch: DeepPartial<PublishItemModel>,
): PublishItemModel {
  const { record: recordPatch, ...rest } = patch
  return {
    ...merged(base, rest),
    record: recordPatch ? merged(record, recordPatch) : null,
  }
}

export function filmItem(patch: DeepPartial<PublishItemModel> = {}): PublishItemModel {
  return item(
    FILM,
    {
      ...RECORD,
      lineUp: { phase: 'open', variants: [], places: [], testType: null, heldResults: false },
    },
    patch,
  )
}

export function shortItem(patch: DeepPartial<PublishItemModel> = {}): PublishItemModel {
  return item(SHORT, { ...RECORD, id: '01HQ00000000000000000000P2' }, patch)
}

export function publishModelWith(
  items: PublishItemModel[],
  patch: Partial<PublishModel> = {},
): PublishModel {
  return {
    items,
    chapters: [
      { id: '01HQ0000000000000000000CH1', title: 'The rise', startMs: 0 },
      { id: '01HQ0000000000000000000CH2', title: 'The hole', startMs: 312_000 },
      { id: '01HQ0000000000000000000CH3', title: 'The fall', startMs: 771_000 },
    ],
    sources: [{ url: 'https://example.com/ft-report', label: null }],
    hook: 'On a June morning in 2020, 1.9 billion euros stopped existing.',
    scriptVersion: 4,
    musicAttribution: null,
    disclaimer: PUBLISH_DISCLAIMER,
    footer: '',
    titleScoreCredits: 5,
    tagScoreCredits: 5,
    shortTitleCount: 3,
    slots: [
      { kind: 'longform', weekday: 5, timeUtc: '15:00' },
      { kind: 'short', weekday: 6, timeUtc: '16:00' },
    ],
    channelTaken: [],
    apiAuditPassed: false,
    dailyUploadBudget: 4,
    uploadsToday: 1,
    uploadsResumeAtIso: null,
    masterDurationMs: 900_000,
    analytics: null,
    searchReports: { frozen: [], live: null, rankChecks: [], dismissed: [] },
    demandNow: null,
    ...patch,
  }
}
