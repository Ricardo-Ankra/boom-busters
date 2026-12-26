import { vi } from 'vitest'

/**
 * Stand-ins for every server action the Publish screen calls, one set for all
 * of its component tests. Each answers `{ ok: true }` until a test says
 * otherwise; `resetActions` puts that back.
 */

const names = <const N extends string>(...list: N[]) =>
  Object.fromEntries(list.map((name) => [name, vi.fn()])) as Record<N, ReturnType<typeof vi.fn>>

export const publishActions = names(
  'generateDescription',
  'markProjectDone',
  'publishNow',
  'refreshAnalytics',
  'removeThumbnail',
  'requestLinkCommentAction',
  'reschedulePublish',
  'retryPublish',
  'savePublishDraft',
  'schedulePublish',
  'scoreTags',
  'unlinkPublishRecord',
  'uploadThumbnail',
)
export const textActions = names('writeVideoText', 'chooseSearchPhrase')
export const titleActions = names(
  'addTitle',
  'chooseTitleAction',
  'editTitle',
  'removeTitle',
  'scoreAllTitles',
  'scoreTitle',
  'suggestTitles',
  'takeTitleOutAction',
)
export const lineUpActions = names(
  'addAsVariant',
  'lineUpThePairs',
  'markLineUpTestStarted',
  'moveVariantFirstAction',
  'recordLineUpResult',
  'removeVariantAction',
  'saveVariantAction',
)
export const thumbnailActions = names(
  'changeThumbnailPicture',
  'generateThumbnailSet',
  'recomposeThumbnail',
  'regenerateThumbnailPicture',
  'removeThumbnailAction',
  'saveThumbnail',
  'switchThumbnailPicture',
  'uploadThumbnailPicture',
)
export const youtubeTextActions = names('compareWithYoutube', 'updateOnYoutube')
export const shortsActions = names('setShortRelatedLink')
export const searchReportActions = names(
  'addTermToKeywordsAction',
  'checkRankAction',
  'dismissTermAction',
)
export const demandActions = names('recheckDemandAction')

export const actions = {
  ...publishActions,
  ...textActions,
  ...titleActions,
  ...lineUpActions,
  ...thumbnailActions,
  ...youtubeTextActions,
  ...shortsActions,
  ...searchReportActions,
  ...demandActions,
  ...names('addWinnerToReferences'),
}
export const refresh = vi.fn()
export const toast = vi.fn()

export function resetActions() {
  refresh.mockReset()
  toast.mockReset()
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue({ ok: true })
}
