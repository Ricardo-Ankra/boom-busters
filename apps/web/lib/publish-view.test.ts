import { describe, expect, it } from 'vitest'
import type { TitleCandidateProp, TitlePlaceProp, VariantProp } from './line-up-model'
import { FILM_ID, filmItem, publishModelWith, SHORT_ID, shortItem } from './publish-item.fixture'
import type { DeepPartial } from './publish-item.fixture'
import type { PublishItemModel, PublishRecordProp, ThumbnailProp } from './publish-review'
import { opensFirst, viewOf } from './publish-view'

const NOW = new Date('2026-12-26T10:00:00.000Z')
const AHEAD = '2026-12-27T13:00:00.000Z'
const PAST = '2026-12-24T13:00:00.000Z'

function picture(id: string, over: Partial<ThumbnailProp> = {}): ThumbnailProp {
  return {
    id,
    position: 0,
    source: 'generated',
    state: 'ready',
    idea: null,
    angle: '',
    headline: 'GONE',
    highlight: '',
    textSide: 'left',
    depicts: [],
    warnings: [],
    error: null,
    url: null,
    hasImage: true,
    hasPicture: true,
    hasPrevious: false,
    subject: '',
    framing: '',
    inFlight: false,
    pairedTitleId: null,
    pairedTitle: null,
    inLineUp: false,
    locked: false,
    ...over,
  }
}

function title(id: string, over: Partial<TitleCandidateProp> = {}): TitleCandidateProp {
  return {
    id,
    text: `Title ${id}`,
    origin: 'search',
    score: 60,
    scored: true,
    slotMisses: [],
    pairedWith: null,
    inLineUp: false,
    place: null,
    locked: false,
    lateFigureMs: null,
    ...over,
  }
}

const pair = (place: number, titleId: string, thumbnailId: string): TitlePlaceProp => ({
  kind: 'pair',
  place,
  variantId: `v${place}`,
  titleId,
  thumbnailId,
  title: `Title ${titleId}`,
})
const waiting = (place: number, titleId: string): TitlePlaceProp => ({
  kind: 'waiting',
  place,
  titleId,
  title: `Title ${titleId}`,
})
const variant = (position: number, titleId: string, thumbnailId: string): VariantProp => ({
  id: `v${position}`,
  position,
  thumbnailId,
  titleId,
  title: `Title ${titleId}`,
  titleScore: 60,
  titleScored: true,
  thumbnailUrl: null,
  thumbnailNumber: position + 1,
  result: null,
  watchTimeShare: null,
  locked: false,
  onVideo: position === 0,
  warnings: [],
})

type RecordPatch = DeepPartial<PublishRecordProp>

/** A film ready to schedule: a title with a finished picture, and its own description. */
const readyFilm = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  filmItem({
    ...item,
    record: {
      title: 'Title a',
      descriptionBody: 'How it happened.',
      titles: [title('a', { place: 0 })],
      thumbnails: [picture('p1', { inLineUp: true })],
      lineUp: { places: [pair(0, 'a', 'p1')], variants: [variant(0, 'a', 'p1')] },
      ...record,
    },
  })

/** A Short ready to schedule. */
const readyShort = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  shortItem({
    ...item,
    record: { title: 'The signature', descriptionBody: 'EY would not sign.', ...record },
  })

const see = (item: PublishItemModel, others: PublishItemModel[] = [], patch = {}) =>
  viewOf(item, publishModelWith([item, ...others], patch), NOW)
const said = (item: PublishItemModel, others: PublishItemModel[] = []) => {
  const { words, atIso, tone, icon } = see(item, others).status
  return [words, atIso, tone, icon]
}
const running = { running: true, state: 'running' as const, step: 'Writing titles', error: '' }

describe('the status line', () => {
  it('a text run working', () => {
    expect(said(readyShort({ text: { job: running } }))).toEqual([
      'Writing its text',
      null,
      'plain',
      'busy',
    ])
  })
  it('no finished render', () => {
    expect(said(readyShort({}, { notReadyReason: 'No render' }))).toEqual([
      'Not rendered yet',
      null,
      'warning',
      'need',
    ])
  })
  it('no text, on a video with no record too', () => {
    expect(said(filmItem())[0]).toBe('Needs its text')
    expect(said(shortItem())[0]).toBe('Needs its text')
    // Its working title goes out, but the owner has not chosen one.
    expect(said(readyShort({ title: null }))[0]).toBe('Needs its text')
    expect(said(readyShort({ descriptionBody: '' }))[0]).toBe('Needs its text')
  })
  it('pictures being made', () => {
    const making = ['Making its thumbnails', null, 'plain', 'busy']
    expect(said(readyFilm({ planning: true }))).toEqual(making)
    expect(
      said(readyFilm({ thumbnails: [picture('p1', { state: 'painting', inFlight: true })] })),
    ).toEqual(making)
    // The first title waits, and a picture is on its way.
    expect(
      said(
        readyFilm({
          lineUp: { places: [waiting(0, 'a')], variants: [] },
          thumbnails: [picture('p1', { state: 'planned', inFlight: true })],
        }),
      ),
    ).toEqual(making)
  })
  it('a picture still being made for a test does not hold up the film', () => {
    expect(
      said(
        readyFilm({
          thumbnails: [
            picture('p1', { inLineUp: true }),
            picture('p2', { state: 'painting', inFlight: true }),
          ],
        }),
      )[0],
    ).toBe('Ready to schedule')
  })
  it('the title on the video has no finished picture', () => {
    const needs = ['Needs thumbnails', null, 'warning', 'need']
    expect(said(readyFilm({ lineUp: { places: [waiting(0, 'a')], variants: [] } }))).toEqual(needs)
    expect(said(readyFilm({ thumbnails: [picture('p1', { state: 'failed' })] }))).toEqual(needs)
  })
  it('nothing missing', () => {
    expect(said(readyFilm())).toEqual(['Ready to schedule', null, 'good', 'ok'])
    expect(said(readyShort())).toEqual(['Ready to schedule', null, 'good', 'ok'])
  })
  it('text over the limits, and a point Short with no film time, are not ready', () => {
    const tags = Array.from({ length: 50 }, (_, n) => `a long tag number ${n}`)
    expect(said(readyShort({ tags }))).toEqual([
      "Its text does not fit YouTube's limits",
      null,
      'warning',
      'need',
    ])
    expect(said(readyShort({}, { shortKind: 'point' }), [readyFilm()])).toEqual([
      "Waits for the full video's time",
      null,
      'warning',
      'need',
    ])
  })
  it('a time is saved and the upload starts by itself', () => {
    expect(
      said(readyFilm({ publishAtIso: AHEAD, uploadWaitsUntilIso: '2026-12-27T08:10:00.000Z' })),
    ).toEqual(['Waiting to upload, for', AHEAD, 'plain', 'busy'])
    expect(said(readyFilm({ publishAtIso: AHEAD }))[0]).toBe('Waiting to upload, for')
    // Publish now, waiting for tomorrow's uploads: the moment it was pressed says nothing.
    expect(
      said(readyFilm({ publishAtIso: PAST, uploadWaitsUntilIso: '2026-12-27T08:10:00.000Z' })),
    ).toEqual(['Waiting to upload', null, 'plain', 'busy'])
  })
  it('a time is saved and the upload was refused, or its time went by without one', () => {
    const refused = ['Upload did not start', null, 'danger', 'failed']
    expect(said(readyFilm({ publishAtIso: AHEAD, errorMessage: 'Refused.' }))).toEqual(refused)
    expect(said(readyFilm({ publishAtIso: PAST }))).toEqual(refused)
  })
  it('uploading, and YouTube finishing', () => {
    expect(said(readyFilm({ status: 'uploading' }))).toEqual(['Uploading', null, 'plain', 'busy'])
    expect(said(readyFilm({ status: 'uploaded' }))).toEqual([
      'Uploaded, YouTube is finishing it',
      null,
      'plain',
      'busy',
    ])
  })
  it('scheduled, before and after its time', () => {
    const up = { status: 'scheduled' as const, youtubeVideoId: 'abc' }
    expect(said(readyFilm({ ...up, publishAtIso: AHEAD }))).toEqual([
      'Goes out',
      AHEAD,
      'good',
      'ok',
    ])
    expect(said(readyFilm({ ...up, publishAtIso: PAST }))).toEqual([
      'Not public yet',
      null,
      'warning',
      'need',
    ])
  })
  it('live', () => {
    const live = { status: 'live' as const, youtubeVideoId: 'abc' }
    expect(said(readyFilm({ ...live, publishAtIso: PAST }))).toEqual([
      'Live since',
      PAST,
      'good',
      'ok',
    ])
    expect(said(readyFilm(live))).toEqual(['Live', null, 'good', 'ok'])
  })
  it('a failed upload', () => {
    expect(said(readyFilm({ status: 'failed', errorMessage: 'No.' }))).toEqual([
      'Upload failed',
      null,
      'danger',
      'failed',
    ])
  })
  it('the upload states win over what the text and pictures say', () => {
    expect(
      said(
        filmItem({
          notReadyReason: 'No render',
          record: { status: 'live', youtubeVideoId: 'x', text: { job: running } },
        }),
      )[0],
    ).toBe('Live')
  })
})

describe('to do after upload', () => {
  const LIVE = { status: 'live' as const, youtubeVideoId: 'abc', publishAtIso: PAST }
  const two = {
    phase: 'published' as const,
    places: [pair(0, 'a', 'p1'), pair(1, 'b', 'p2')],
    variants: [variant(0, 'a', 'p1'), variant(1, 'b', 'p2')],
  }
  const todo = (item: PublishItemModel, patch = {}) => see(item, [], patch).todo

  it('puts new text first, then going public', () => {
    const late = {
      status: 'scheduled' as const,
      youtubeVideoId: 'abc',
      publishAtIso: PAST,
    }
    expect(todo(readyFilm({ ...late, youtubeTextPending: true }))).toEqual({
      key: 'update-youtube',
      words: 'put the new text on YouTube',
    })
    expect(todo(readyFilm(late))).toEqual({
      key: 'make-public',
      words: 'make it public in Studio',
    })
    expect(todo(readyFilm(late), { apiAuditPassed: true })).toEqual({
      key: 'check-public',
      words: 'check that it is public',
    })
  })
  it('a Short needs its related video link', () => {
    expect(todo(readyShort({ ...LIVE, youtubeTextPending: true }))?.key).toBe('update-youtube')
    expect(todo(readyShort(LIVE))).toEqual({
      key: 'set-link',
      words: 'set the related video link',
    })
    expect(todo(readyShort(LIVE, { relatedLinkChecked: true }))).toBeNull()
  })
  it('a live film with two pairs needs its test, then its result', () => {
    expect(todo(readyFilm({ ...LIVE, lineUp: two }))).toEqual({
      key: 'start-test',
      words: 'start the title test',
    })
    const testing = {
      ...LIVE,
      testStartedAtIso: PAST,
      lineUp: { ...two, phase: 'testing' as const },
    }
    expect(todo(readyFilm(testing))).toEqual({
      key: 'record-result',
      words: 'record the test result',
    })
    // The text cannot go to YouTube while its test runs.
    expect(todo(readyFilm({ ...testing, youtubeTextPending: true }))?.key).toBe('record-result')
    expect(
      todo(
        readyFilm({
          ...testing,
          testEndedAtIso: PAST,
          lineUp: { ...two, phase: 'tested' as const },
        }),
      ),
    ).toBeNull()
  })
  it('nothing for a scheduled film, a live film with one pair, or before upload', () => {
    expect(
      todo(readyFilm({ ...LIVE, status: 'scheduled', publishAtIso: AHEAD, lineUp: two })),
    ).toBe(null)
    expect(todo(readyFilm(LIVE))).toBeNull()
    expect(todo(readyFilm())).toBeNull()
  })
})

describe('the steps', () => {
  it('a film has three, a Short two', () => {
    expect(see(filmItem()).steps).toEqual([
      { id: 'text', label: 'Text', done: false },
      { id: 'thumbnails', label: 'Thumbnails', done: false },
      { id: 'schedule', label: 'Schedule', done: null },
    ])
    expect(see(shortItem()).steps.map((step) => step.id)).toEqual(['text', 'schedule'])
  })
  it('opens on the first that is not done', () => {
    expect(see(filmItem()).firstOpenStep).toBe('text')
    expect(
      see(readyFilm({ lineUp: { places: [waiting(0, 'a')], variants: [] } })).firstOpenStep,
    ).toBe('thumbnails')
    expect(see(readyFilm()).firstOpenStep).toBe('schedule')
    expect(see(readyShort()).firstOpenStep).toBe('schedule')
  })
  it("Text is not done on the film's own opening", () => {
    const hook = publishModelWith([]).hook
    expect(see(readyShort({ descriptionBody: hook })).steps[0]!.done).toBe(false)
    expect(see(readyFilm({ descriptionBody: hook })).steps[0]!.done).toBe(false)
  })
})

describe('what is missing', () => {
  const missing = (item: PublishItemModel, others: PublishItemModel[] = []) =>
    see(item, others).missing.map((m) => m.key)

  it('names all that applies, on a film with nothing done', () => {
    expect(see(filmItem({ notReadyReason: 'No render' })).missing).toEqual([
      { key: 'render', words: 'a finished render' },
      { key: 'title', words: 'a title' },
      { key: 'picture', words: 'a finished picture for the title on the video' },
    ])
  })
  it("a Short's own description, and not its title", () => {
    expect(see(shortItem()).missing).toEqual([
      { key: 'description', words: 'a description of its own' },
    ])
  })
  it('text being written, and a picture being made', () => {
    expect(missing(readyShort({ text: { job: running } }))).toEqual(['writing'])
    expect(missing(readyFilm({ planning: true }))).toEqual(['painting'])
    expect(
      missing(readyFilm({ thumbnails: [picture('p1', { state: 'planned', inFlight: true })] })),
    ).toEqual(['painting'])
  })
  it('a picture that failed, or died, is missing', () => {
    expect(missing(readyFilm({ thumbnails: [picture('p1', { state: 'failed' })] }))).toEqual([
      'picture',
    ])
    expect(missing(readyFilm({ thumbnails: [picture('p1', { state: 'painting' })] }))).toEqual([
      'picture',
    ])
  })
  it("YouTube's limits: the tags, and the whole description", () => {
    const tags = Array.from({ length: 50 }, (_, n) => `a long tag number ${n}`)
    expect(missing(readyShort({ tags }))).toEqual(['limits'])
    expect(missing(readyFilm({ descriptionBody: 'word '.repeat(1000) }))).toEqual(['limits'])
  })
  it("a point Short needs the film's time", () => {
    const point = readyShort({}, { shortKind: 'point' })
    expect(missing(point, [readyFilm()])).toEqual(['film-time'])
    expect(missing(point, [readyFilm({ publishAtIso: AHEAD })])).toEqual([])
    expect(missing(readyShort({}, { shortKind: 'teaser' }), [readyFilm()])).toEqual([])
  })
})

describe('warnings', () => {
  const warnings = (item: PublishItemModel) => see(item).warnings

  it('none on a video that is right', () => {
    expect(warnings(readyFilm())).toEqual([])
    expect(warnings(readyShort())).toEqual([])
  })
  it('a film with no written description, and an old opening', () => {
    expect(warnings(readyFilm({ descriptionBody: null }))).toEqual([
      "No description is written. It would go out with the script's opening.",
    ])
    expect(warnings(readyFilm({ bodyStale: true }))).toEqual([
      'The opening of the description was written for an earlier script.',
    ])
  })
  it('a Short under its working title', () => {
    expect(warnings(readyShort({ title: null }))).toEqual(['It goes out under its working title.'])
  })
  it('a test title with no picture', () => {
    expect(
      warnings(
        readyFilm({
          lineUp: {
            places: [pair(0, 'a', 'p1'), waiting(1, 'b')],
            variants: [variant(0, 'a', 'p1')],
          },
        }),
      ),
    ).toEqual(['"Title b" has no picture yet. It will not be in the test.'])
    // The first title's missing picture blocks; it is not a warning too.
    expect(warnings(readyFilm({ lineUp: { places: [waiting(0, 'a')], variants: [] } }))).toEqual([])
  })
})

describe('the failed picture the title on the video waits for', () => {
  const failed = (record: RecordPatch) => see(readyFilm(record)).failedPicture

  it("is the first pair's own", () => {
    expect(
      failed({
        thumbnails: [
          picture('p0', { state: 'failed' }),
          picture('p1', { state: 'failed', hasPicture: false }),
        ],
      }),
    ).toEqual({ thumbnailId: 'p1', canRecompose: false })
  })
  it('is the one made for a waiting first title, else the first that failed', () => {
    const lineUp = { places: [waiting(0, 'a')], variants: [] }
    const other = picture('p0', { state: 'failed', pairedTitleId: 'z' })
    const own = picture('p1', { state: 'painting', inFlight: false, pairedTitleId: 'a' })
    expect(failed({ lineUp, thumbnails: [other, own] })).toEqual({
      thumbnailId: 'p1',
      canRecompose: true,
    })
    expect(failed({ lineUp, thumbnails: [other] })?.thumbnailId).toBe('p0')
  })
  it('is none while it is being made, when it is finished, or with no title', () => {
    expect(failed({})).toBeNull()
    expect(
      failed({ thumbnails: [picture('p1', { state: 'painting', inFlight: true })] }),
    ).toBeNull()
    expect(
      failed({
        lineUp: { places: [], variants: [] },
        thumbnails: [picture('p1', { state: 'failed' })],
      }),
    ).toBeNull()
  })
})

describe('name, kind and stage', () => {
  it('takes the chosen title once there is one', () => {
    expect(see(filmItem())).toMatchObject({
      key: `master:${FILM_ID}`,
      name: 'Wirecard: The 1.9 Billion Euro Lie',
      kind: 'Full video',
      stage: 'before',
    })
    // A waiting title is on the video; the record still carries the first pair's.
    expect(
      see(
        readyFilm({
          title: 'Title b',
          lineUp: { places: [waiting(0, 'a'), pair(1, 'b', 'p1')] },
        }),
      ).name,
    ).toBe('Title a')
    expect(see(readyShort())).toMatchObject({ name: 'The signature', kind: 'Short' })
    expect(see(shortItem({ shortKind: 'teaser' }))).toMatchObject({
      key: `short:${SHORT_ID}`,
      kind: 'Teaser',
      name: 'EY refused to sign the accounts.',
    })
  })
  it('uploading, after, and a failure back to before', () => {
    const stage = (record: RecordPatch) => see(readyFilm(record)).stage
    expect(stage({ status: 'uploading' })).toBe('uploading')
    expect(stage({ status: 'uploaded', youtubeVideoId: 'x' })).toBe('uploading')
    expect(stage({ status: 'scheduled', youtubeVideoId: 'x' })).toBe('after')
    expect(stage({ status: 'live', youtubeVideoId: 'x' })).toBe('after')
    expect(stage({ status: 'failed', youtubeVideoId: 'x' })).toBe('before')
  })
})

describe('which video opens first', () => {
  const LIVE = { status: 'live' as const, youtubeVideoId: 'abc', publishAtIso: PAST }
  const liveFilm = readyFilm(LIVE)
  const opens = (...items: PublishItemModel[]) => opensFirst(publishModelWith(items), NOW)
  const short = (id: string, record: RecordPatch, item: DeepPartial<PublishItemModel> = {}) =>
    readyShort(record, { targetId: id, ...item })

  it('the film until it is on YouTube', () => {
    expect(opens(filmItem(), readyShort())).toBe(`master:${FILM_ID}`)
  })
  it('then the first Short that can go out or has failed', () => {
    expect(
      opens(
        liveFilm,
        short('s1', LIVE, { relatedLinkChecked: false }),
        short('s2', {}, { notReadyReason: 'No render' }),
        short('s3', { publishAtIso: AHEAD, uploadWaitsUntilIso: AHEAD }),
        short('s4', { descriptionBody: '' }),
      ),
    ).toBe('short:s4')
    expect(opens(liveFilm, short('s1', LIVE), short('s2', { status: 'failed' }))).toBe('short:s2')
  })
  it('then the first with something to do, then the film', () => {
    const done = { relatedLinkChecked: true }
    expect(opens(liveFilm, short('s1', LIVE, done), short('s2', LIVE))).toBe('short:s2')
    expect(opens(liveFilm, short('s1', LIVE, done))).toBe(`master:${FILM_ID}`)
  })
  it('nothing with no videos', () => {
    expect(opens()).toBeNull()
  })
})
