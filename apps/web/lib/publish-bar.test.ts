import { describe, expect, it } from 'vitest'
import type { TitlePlaceProp } from './line-up-model'
import { barOf, inMockWords, questionFor } from './publish-bar'
import type { BarInput, BarPress } from './publish-bar'
import { filmItem, publishModelWith, shortItem } from './publish-item.fixture'
import type { DeepPartial } from './publish-item.fixture'
import type {
  PublishItemModel,
  PublishModel,
  PublishRecordProp,
  ThumbnailProp,
} from './publish-review'
import { viewOf } from './publish-view'
import type { StepId } from './publish-view'

const NOW = new Date('2026-12-26T10:00:00.000Z')
const AHEAD = '2026-12-27T13:00:00.000Z'
const PAST = '2026-12-24T13:00:00.000Z'
const RESUME = '2026-12-27T08:10:00.000Z'

type RecordPatch = DeepPartial<PublishRecordProp>

const picture = (id: string, over: Partial<ThumbnailProp> = {}): ThumbnailProp => ({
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
})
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
const variant = (position: number, titleId: string, thumbnailId: string) => ({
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
const written = { title: 'Title a', descriptionBody: 'How it happened.' }
const TWO = {
  thumbnails: [picture('p1', { inLineUp: true }), picture('p2', { inLineUp: true })],
  lineUp: {
    places: [pair(0, 'a', 'p1'), pair(1, 'b', 'p2')],
    variants: [variant(0, 'a', 'p1'), variant(1, 'b', 'p2')],
  },
}
const film = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  filmItem({ ...item, record: { ...written, ...TWO, ...record } })
const short = (record: RecordPatch = {}, item: DeepPartial<PublishItemModel> = {}) =>
  shortItem({
    ...item,
    record: { title: 'The signature', descriptionBody: 'EY would not sign.', ...record },
  })

function input(
  item: PublishItemModel,
  step: StepId,
  over: Partial<Omit<BarInput, 'item' | 'view' | 'model'>> = {},
  patch: Partial<PublishModel> = {},
  others: PublishItemModel[] = [],
): BarInput {
  const model = publishModelWith([item, ...others], patch)
  return {
    item,
    model,
    view: viewOf(item, model, NOW),
    step,
    unsaved: false,
    moving: false,
    pickedIso: null,
    now: NOW,
    ...over,
  }
}
/** The bar as [sentence, moment, what follows, main, side]; "off" marks a button that cannot be pressed. */
function bar(...args: Parameters<typeof input>) {
  const { sentence, atIso, more, main, side } = barOf(input(...args))
  const button = (b: typeof main) => (b ? [b.press, b.label, ...(b.off ? ['off'] : [])] : null)
  return [sentence, atIso, more, button(main), button(side)]
}
const running = {
  text: {
    job: { running: true, state: 'running' as const, step: 'Scoring the titles', error: '' },
  },
}
const UNSAVED = [
  'You have text that is not saved.',
  null,
  null,
  ['save-text', 'Save the text'],
  ['undo-text', 'Undo my changes'],
]
const LEAVE = 'You can leave this page. It carries on.'

describe('the bar before upload', () => {
  it('says the step a text run is on, before anything else', () => {
    const says = [`Scoring the titles. ${LEAVE}`, null, null, null, null]
    expect(bar(short(running), 'text', { unsaved: true })).toEqual(says)
    expect(bar(film(running), 'schedule', { pickedIso: AHEAD })).toEqual(says)
  })
  it('asks to save unsaved text on every step, before the text is called ready', () => {
    expect(bar(short(), 'text', { unsaved: true })).toEqual(UNSAVED)
    expect(bar(film(), 'thumbnails', { unsaved: true })).toEqual(UNSAVED)
    expect(bar(film(), 'schedule', { unsaved: true, pickedIso: AHEAD })).toEqual(UNSAVED)
  })
  it('offers to write what is not written', () => {
    const says = [
      'At most 60 VidIQ credits. You confirm before anything is spent.',
      null,
      null,
      ['write-text', 'Write title, description and tags'],
      null,
    ]
    expect(bar(filmItem(), 'text')).toEqual(says)
    expect(bar(film({ descriptionBody: null }), 'text')).toEqual(says)
  })
  it('asks for a choice, not another run, when all is written and nothing chosen', () => {
    const titles = [{ id: 'a', text: 'Title a' }] as unknown as PublishRecordProp['titles']
    expect(bar(short({ title: null, titles }), 'text')).toEqual([
      'Choose a title above to finish the text.',
      null,
      null,
      ['go-schedule', 'Next: Schedule', 'off'],
      null,
    ])
  })
  it('goes on from finished text', () => {
    expect(bar(film(), 'text')).toEqual([
      'The text is ready.',
      null,
      null,
      ['go-thumbnails', 'Next: Thumbnails'],
      null,
    ])
    expect(bar(short(), 'text')[3]).toEqual(['go-schedule', 'Next: Schedule'])
  })

  describe('on Thumbnails', () => {
    const none = { lineUp: { places: [], variants: [] } }
    it('waits for pictures being made', () => {
      const says = [`Making the pictures. ${LEAVE}`, null, null, null, null]
      expect(bar(film({ planning: true }), 'thumbnails')).toEqual(says)
      const thumbnails = [...TWO.thumbnails, picture('p3', { state: 'painting', inFlight: true })]
      expect(bar(film({ thumbnails }), 'thumbnails')).toEqual(says)
    })
    it('puts an older set to use, before it asks for a title', () => {
      expect(
        bar(film({ ...none, thumbnails: [picture('p1', { pairedTitleId: 'a' })] }), 'thumbnails'),
      ).toEqual([
        'These pictures are not in use yet.',
        null,
        null,
        ['use-pictures', 'Use these pictures'],
        null,
      ])
    })
    it('needs a title first', () => {
      const says = [
        'Choose a title first. The pictures start from your titles.',
        null,
        null,
        ['make-set', 'Make a set of three', 'off'],
        ['go-text', 'Go to Text'],
      ]
      expect(bar(filmItem(), 'thumbnails')).toEqual(says)
      // An own picture with no title of its own is not a set to put to use.
      expect(bar(film({ ...none, thumbnails: [picture('p1')] }), 'thumbnails')).toEqual(says)
    })
    it('repairs the picture the title on the video waits for', () => {
      const thumbnails = [picture('p1', { state: 'failed' })]
      const lineUp = { places: [pair(0, 'a', 'p1')], variants: [variant(0, 'a', 'p1')] }
      const says = 'The picture for the title on the video did not finish.'
      expect(bar(film({ thumbnails, lineUp }), 'thumbnails')).toEqual([
        says,
        null,
        null,
        ['compose-again', 'Compose again'],
        null,
      ])
      expect(
        bar(film({ thumbnails: [{ ...thumbnails[0]!, hasPicture: false }], lineUp }), 'thumbnails'),
      ).toEqual([says, null, null, ['paint-again', 'Paint it again'], null])
    })
    it('makes as many pictures as there are places', () => {
      const first = { thumbnails: [], lineUp: { places: [waiting(0, 'a')], variants: [] } }
      const main = (freePictures: number, thumbnailSetCostUsd: number | null = 0.42) =>
        bar(film(first, { freePictures, thumbnailSetCostUsd }), 'thumbnails')
      expect(main(3)).toEqual([
        'About $0.42. You confirm before anything is spent.',
        null,
        null,
        ['make-set', 'Make a set of three'],
        null,
      ])
      expect(main(2)[3]).toEqual(['make-set', 'Make two pictures'])
      expect(main(1)[3]).toEqual(['make-set', 'Make one picture'])
      expect(main(3, null)[0]).toBe('You confirm before anything is spent.')
      expect(main(0)).toEqual([
        'All three pictures are held. Give this title one of them, or take one out.',
        null,
        null,
        null,
        null,
      ])
    })
    it('goes on with the true number of pairs', () => {
      expect(bar(film(), 'thumbnails')).toEqual([
        'Two pairs are ready.',
        null,
        null,
        ['go-schedule', 'Next: Schedule'],
        null,
      ])
      expect(
        bar(
          film({ lineUp: { places: [pair(0, 'a', 'p1')], variants: [variant(0, 'a', 'p1')] } }),
          'thumbnails',
        )[0],
      ).toBe('One pair is ready.')
    })
  })

  describe('on Schedule', () => {
    const off = ['schedule', 'Schedule', 'off']
    it('names everything missing and goes to the first of it', () => {
      expect(bar(filmItem({ notReadyReason: 'x' }), 'schedule', { pickedIso: AHEAD })).toEqual([
        'Missing: a finished render, a title and a finished picture for the title on the video.',
        null,
        null,
        off,
        ['go-assembly', 'Go to Assembly'],
      ])
      const side = (item: PublishItemModel, others: PublishItemModel[] = []) =>
        bar(item, 'schedule', {}, {}, others)[4]
      expect(side(short({}, { notReadyReason: 'x' }))).toEqual([
        'go-shorts',
        'Go to the Shorts step',
      ])
      expect(side(shortItem())).toEqual(['go-text', 'Go to Text'])
      expect(side(film({ lineUp: { places: [waiting(0, 'a')], variants: [] } }))).toEqual([
        'go-thumbnails',
        'Go to Thumbnails',
      ])
      expect(side(film({ planning: true }))).toBeNull()
      expect(side(short({}, { shortKind: 'point' }), [film()])).toEqual([
        'go-film',
        'Go to the full video',
      ])
      const tags = Array.from({ length: 50 }, (_, n) => `a long tag number ${n}`)
      expect(side(short({ tags }))).toEqual(['go-text', 'Go to Text'])
    })
    it('schedules the picked time, with what to know about it', () => {
      const schedule = ['schedule', 'Schedule']
      expect(bar(short(), 'schedule', { pickedIso: AHEAD })).toEqual([
        'Going out',
        AHEAD,
        null,
        schedule,
        null,
      ])
      expect(bar(film({ descriptionBody: null }), 'schedule', { pickedIso: AHEAD })).toEqual([
        'Going out',
        AHEAD,
        "No description is written. It would go out with the script's opening.",
        schedule,
        null,
      ])
      // A new time for one that waits.
      expect(
        bar(short({ publishAtIso: RESUME, uploadWaitsUntilIso: RESUME }), 'schedule', {
          pickedIso: AHEAD,
        })[3],
      ).toEqual(schedule)
    })
    it('drops a picked time that has passed', () => {
      expect(bar(short(), 'schedule', { pickedIso: PAST })).toEqual([
        'The time you picked is off now: in the past. Pick another above.',
        null,
        null,
        off,
        null,
      ])
    })
    it('says that a picked time has gone, before what the upload does (decision 585)', () => {
      const gone = 'The time you picked is off now: in the past.'
      const waits = short({ publishAtIso: AHEAD, uploadWaitsUntilIso: RESUME })
      const again = ['start-again', 'Start the upload again']
      const says = (...args: Parameters<typeof input>) => bar(...args).slice(0, 4)
      expect(says(waits, 'schedule', { pickedIso: PAST }, { uploadsResumeAtIso: RESUME })).toEqual([
        `${gone} Pick another above. Today's uploads are used up. This one starts by itself after`,
        RESUME,
        null,
        again,
      ])
      expect(says(short({ publishAtIso: AHEAD }), 'schedule', { pickedIso: PAST })[0]).toBe(
        `${gone} Pick another above. The upload is starting.`,
      )
      const refused = { publishAtIso: AHEAD, errorMessage: 'The render is gone' }
      expect(says(short(refused), 'schedule', { pickedIso: PAST })).toEqual([
        `${gone} Pick another above. The render is gone.`,
        null,
        null,
        again,
      ])
      expect(
        says(short({ ...refused, status: 'failed' }), 'schedule', { pickedIso: PAST })[0],
      ).toBe(`${gone} Pick another above. The render is gone.`)
      // Asked for once: the sentence after it already asks for another time.
      expect(
        says(short({ ...refused, publishAtIso: PAST }), 'schedule', { pickedIso: PAST })[0],
      ).toBe(`${gone} The render is gone. Pick a new time above, or press Publish now.`)
    })
    it('says when a waiting upload starts', () => {
      const waits = short({ publishAtIso: AHEAD, uploadWaitsUntilIso: RESUME })
      const again = ['start-again', 'Start the upload again']
      expect(bar(waits, 'schedule', {}, { uploadsResumeAtIso: RESUME })).toEqual([
        "Today's uploads are used up. This one starts by itself after",
        RESUME,
        null,
        again,
        null,
      ])
      // A wait before another try: the day's uploads are not the reason.
      expect(bar(waits, 'schedule')[0]).toBe('The upload starts by itself after')
      expect(bar(short({ publishAtIso: AHEAD }), 'schedule')).toEqual([
        'The upload is starting.',
        null,
        null,
        again,
        null,
      ])
    })
    it('gives the reason of an upload that was refused or failed', () => {
      const refused = { publishAtIso: AHEAD, errorMessage: 'The render is gone' }
      expect(bar(short(refused), 'schedule')).toEqual([
        'The render is gone.',
        null,
        null,
        ['start-again', 'Start the upload again'],
        null,
      ])
      expect(bar(short({ ...refused, status: 'failed', errorMessage: 'No.' }), 'schedule')).toEqual(
        ['No.', null, null, ['retry', 'Retry upload'], null],
      )
      const passed = [
        'The upload did not start. Pick a new time above, or press Publish now.',
        null,
        null,
        off,
        null,
      ]
      expect(bar(short({ publishAtIso: PAST }), 'schedule')).toEqual(passed)
      expect(
        bar(short({ status: 'failed', publishAtIso: PAST, errorMessage: 'No.' }), 'schedule')[0],
      ).toBe('No. Pick a new time above, or press Publish now.')
    })
    it('waits for a time', () => {
      expect(bar(film(), 'schedule')).toEqual(['Pick a time above.', null, null, off, null])
    })
  })
})

describe('the bar while uploading', () => {
  it('has no button', () => {
    expect(bar(film({ status: 'uploading' }), 'schedule', { unsaved: true })).toEqual([
      'The upload is running. You can leave this page.',
      null,
      null,
      null,
      null,
    ])
  })
})

describe('the bar after upload', () => {
  const SCHEDULED = { status: 'scheduled' as const, youtubeVideoId: 'x', publishAtIso: AHEAD }
  const LIVE = { status: 'live' as const, youtubeVideoId: 'x', publishAtIso: PAST }
  const lineUp = (phase: 'published' | 'testing' | 'tested') => ({ ...TWO.lineUp, phase })

  it('a text run, then unsaved text', () => {
    expect(bar(film({ ...LIVE, ...running }), 'text', { unsaved: true })[0]).toBe(
      `Scoring the titles. ${LEAVE}`,
    )
    expect(bar(film({ ...LIVE, youtubeTextPending: true }), 'text', { unsaved: true })).toEqual(
      UNSAVED,
    )
  })
  it('moving, before the new text', () => {
    const item = film({ ...SCHEDULED, youtubeTextPending: true })
    const keep = ['stop-moving', 'Keep the time it has']
    expect(bar(item, 'schedule', { moving: true })).toEqual([
      'Pick a new time above.',
      null,
      null,
      ['move', 'Move', 'off'],
      keep,
    ])
    const later = '2026-12-28T13:00:00.000Z'
    expect(bar(item, 'schedule', { moving: true, pickedIso: later })).toEqual([
      'New time:',
      later,
      null,
      ['move', 'Move'],
      keep,
    ])
  })
  it('new text, before going public', () => {
    const late = { ...SCHEDULED, publishAtIso: PAST, youtubeTextPending: true }
    expect(bar(film(late), 'text')).toEqual([
      'Your new text is not on YouTube yet.',
      null,
      null,
      ['update-youtube', 'Update on YouTube'],
      null,
    ])
    expect(bar(short({ ...late, descriptionBody: '' }), 'text')).toEqual([
      'Your new text is not on YouTube yet. This Short needs a description of its own first.',
      null,
      null,
      ['update-youtube', 'Update on YouTube', 'off'],
      null,
    ])
  })
  it('its time has passed', () => {
    const late = film({ ...SCHEDULED, publishAtIso: PAST })
    const refresh = ['refresh-youtube', 'Refresh from YouTube']
    expect(bar(late, 'text')).toEqual([
      'Make it public in Studio, then refresh.',
      null,
      null,
      refresh,
      null,
    ])
    expect(bar(late, 'text', {}, { apiAuditPassed: true })).toEqual([
      'Its time has passed. Refresh to see that it is public.',
      null,
      null,
      refresh,
      null,
    ])
  })
  it("a Short's link", () => {
    expect(bar(short(LIVE), 'text')).toEqual([
      "In Studio, set this Short's related video to the full film, then say so here.",
      null,
      null,
      ['link-set', 'The link is set'],
      null,
    ])
  })
  it('the test, not started, running, and ended', () => {
    expect(bar(film({ ...LIVE, lineUp: lineUp('published') }), 'text')).toEqual([
      'Set up Test & Compare in Studio with these pairs, then say so here.',
      null,
      null,
      ['test-started', 'I have started the test'],
      null,
    ])
    expect(
      bar(film({ ...LIVE, testStartedAtIso: PAST, lineUp: lineUp('testing') }), 'text'),
    ).toEqual([
      'The test is running. When Studio shows the result, record it above.',
      null,
      null,
      null,
      null,
    ])
    expect(
      bar(
        film({
          ...LIVE,
          testStartedAtIso: PAST,
          testEndedAtIso: PAST,
          lineUp: lineUp('tested'),
        }),
        'text',
      )[0],
    ).toBe('Nothing left to do on this video.')
  })
  it('a scheduled film with pairs to test waits to be public; nothing else is left', () => {
    expect(bar(film({ ...SCHEDULED, lineUp: lineUp('published') }), 'text')).toEqual([
      'YouTube tests only a public video. Start the test once this one is public.',
      null,
      null,
      null,
      null,
    ])
    const done = ['Nothing left to do on this video.', null, null, null, null]
    expect(bar(short(SCHEDULED, { relatedLinkChecked: true }), 'text')).toEqual(done)
    expect(
      bar(
        film({
          ...LIVE,
          lineUp: { places: [pair(0, 'a', 'p1')], variants: [variant(0, 'a', 'p1')] },
        }),
        'text',
      ),
    ).toEqual(done)
  })
})

describe('what a press asks', () => {
  const ask = (
    press: BarPress,
    item: PublishItemModel,
    patch: Partial<PublishModel> = {},
    pickedIso: string | null = AHEAD,
  ) => questionFor(press, input(item, 'schedule', { pickedIso }, patch), true)

  it('writing says its credits, and what it replaces', () => {
    expect(ask('write-text', filmItem())).toEqual({
      sentence: 'It takes a few minutes and spends at most 60 VidIQ credits.',
      atIso: null,
      confirmLabel: 'Write it',
    })
    expect(ask('write-text', film())?.sentence).toBe(
      'It takes a few minutes and spends at most 60 VidIQ credits. It replaces the titles you have ' +
        'not chosen and the description and tags it wrote before. What you typed stays.',
    )
    expect(ask('write-text', short({ status: 'live' }, { textRunCredits: 0 }))?.sentence).toBe(
      'It takes a few minutes and spends no VidIQ credits. It replaces the description and tags it ' +
        'wrote before. What you typed stays.',
    )
  })
  it('pictures say their price', () => {
    expect(ask('make-set', film({ thumbnails: [] }, { thumbnailSetCostUsd: 0.42 }))).toEqual({
      sentence:
        'This paints three pictures for about $0.42. New titles it writes are scored for at most 15 VidIQ credits.',
      atIso: null,
      confirmLabel: 'Make them',
    })
    expect(
      ask('make-set', film({ thumbnails: [picture('p9')] }, { freePictures: 1 }))?.sentence,
    ).toMatch(
      /^This paints one picture for about \$0\.40\. .* The pictures not in use are replaced\.$/,
    )
    expect(ask('paint-again', film())).toEqual({
      sentence: 'This paints a new picture for about $0.13.',
      atIso: null,
      confirmLabel: 'Paint it',
    })
  })
  it('scheduling says what happens now and at the time', () => {
    expect(ask('schedule', short())).toEqual({
      sentence: 'The upload starts now and stays private. Make it public in Studio on',
      atIso: AHEAD,
      confirmLabel: 'Schedule it',
    })
    expect(ask('schedule', short(), { apiAuditPassed: true })?.sentence).toBe(
      'The upload starts now. YouTube makes it public on',
    )
    expect(ask('schedule', short(), { uploadsResumeAtIso: RESUME })?.sentence).toBe(
      "Today's uploads are used up, so the upload starts by itself when the daily limit resets. Make it public in Studio on",
    )
    expect(ask('schedule', short(), {}, null)).toBeNull()
  })
  it('publishing now says whether it goes public', () => {
    expect(ask('publish-now', short())).toEqual({
      sentence: 'It uploads now and stays private. You make it public in YouTube Studio.',
      atIso: null,
      confirmLabel: 'Upload it now',
    })
    expect(ask('publish-now', short(), { apiAuditPassed: true })).toEqual({
      sentence:
        'It uploads now and goes public as soon as YouTube finishes it. There is no time to move afterwards.',
      atIso: null,
      confirmLabel: 'Upload and go public',
    })
    expect(ask('publish-now', short(), { uploadsResumeAtIso: RESUME })).toEqual({
      sentence:
        "It stays private until you make it public in YouTube Studio. Today's uploads are used up, so it starts by itself after",
      atIso: RESUME,
      confirmLabel: 'Upload it then',
    })
  })
  it('moving, and replacing the text on YouTube', () => {
    expect(ask('move', film())).toEqual({
      sentence: 'This changes the time on YouTube to',
      atIso: AHEAD,
      confirmLabel: 'Move it',
    })
    expect(ask('update-youtube', film())).toEqual({
      sentence:
        'This replaces the description and tags on YouTube. The title and thumbnail stay as they are.',
      atIso: null,
      confirmLabel: 'Replace the text',
    })
  })
  it('free presses, and repeats of a confirmed one, ask nothing', () => {
    const free: BarPress[] = [
      'save-text',
      'undo-text',
      'go-text',
      'go-thumbnails',
      'go-schedule',
      'go-film',
      'go-assembly',
      'go-shorts',
      'use-pictures',
      'compose-again',
      'start-again',
      'retry',
      'stop-moving',
      'refresh-youtube',
      'link-set',
      'test-started',
    ]
    for (const press of free) expect(ask(press, film()), press).toBeNull()
  })
  it('mock mode asks the same and says nothing is spent', () => {
    expect(questionFor('paint-again', input(film(), 'thumbnails'), false)?.sentence).toBe(
      'Mock mode: nothing is spent or sent. This paints a new picture for about $0.13.',
    )
    expect(inMockWords('It posts.', true)).toBe('It posts.')
  })
})
