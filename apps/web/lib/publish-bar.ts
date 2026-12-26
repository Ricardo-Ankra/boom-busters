import { SET_TITLE_CREDITS_MAX } from '@boom-busters/schemas'
import type { PublishItemModel, PublishModel } from './publish-review'
import { timeOffReason } from './publish-slots'
import { uploadWaiting } from './publish-view'
import type { MissingKey, StepId, Tone, VideoView } from './publish-view'
import { hasOwnDescription, titlesLocked } from './video-text'

/**
 * The bar under the open video: one sentence on what is missing or what comes
 * next, the one main button, and what a press asks before it runs. Pure. The
 * order of the checks is the order of the tables in the design document; the
 * first that applies wins.
 */

export type BarPress =
  | 'write-text'
  | 'save-text'
  | 'undo-text'
  | 'go-text'
  | 'go-thumbnails'
  | 'go-schedule'
  | 'go-film'
  | 'go-assembly'
  | 'go-shorts'
  | 'use-pictures'
  | 'make-set'
  | 'compose-again'
  | 'paint-again'
  | 'schedule'
  | 'publish-now'
  | 'start-again'
  | 'retry'
  | 'move'
  | 'stop-moving'
  | 'update-youtube'
  | 'refresh-youtube'
  | 'link-set'
  | 'test-started'

export interface BarButton {
  label: string
  press: BarPress
  off?: boolean
}

export interface Bar {
  sentence: string
  /** A moment the sentence ends with, written in the owner's time by the page. */
  atIso: string | null
  /** What follows the moment: warnings about the video going out. */
  more: string | null
  tone: Tone
  main: BarButton | null
  side: BarButton | null
}

export interface BarInput {
  item: PublishItemModel
  model: PublishModel
  view: VideoView
  step: StepId
  unsaved: boolean
  moving: boolean
  pickedIso: string | null
  now: Date
}

export interface Question {
  sentence: string
  atIso: string | null
  confirmLabel: string
}

const LEAVE = 'You can leave this page. It carries on.'
const COUNT = ['no', 'one', 'two', 'three']

/** "$0.42", as every price on this screen is written. */
export const dollars = (usd: number) => `$${usd.toFixed(2)}`

function say(sentence: string, over: Partial<Omit<Bar, 'sentence'>> = {}): Bar {
  return { sentence, atIso: null, more: null, tone: 'plain', main: null, side: null, ...over }
}

const listed = (words: readonly string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

const ended = (sentence: string) => (/[.!?]$/.test(sentence) ? sentence : `${sentence}.`)

/** The picked time while it can still be used. */
function usablePick({ item, model, pickedIso, now }: BarInput): string | null {
  return pickedIso !== null && timeOffReason(item, model, now, pickedIso) === null
    ? pickedIso
    : null
}

/** Said when a time was picked and has since passed or been taken. */
function pickGone({ item, model, pickedIso, now }: BarInput): string | null {
  const off = pickedIso === null ? null : timeOffReason(item, model, now, pickedIso)
  return off === null ? null : `The time you picked is off now: ${off}.`
}

function pickAgain(input: BarInput): string | null {
  const gone = pickGone(input)
  return gone && `${gone} Pick another above.`
}

export const makeSetLabel = (free: number) =>
  free === 1 ? 'Make one picture' : free === 2 ? 'Make two pictures' : 'Make a set of three'

export function barOf(input: BarInput): Bar {
  const { item, view, step } = input
  if (view.stage === 'uploading') return say('The upload is running. You can leave this page.')

  const job = item.record?.text.job
  if (job?.running) return say(`${job.step || 'Writing the text'}. ${LEAVE}`)
  if (input.unsaved) {
    return say('You have text that is not saved.', {
      tone: 'warning',
      main: { label: 'Save the text', press: 'save-text' },
      side: { label: 'Undo my changes', press: 'undo-text' },
    })
  }
  if (view.stage === 'after') return afterBar(input)
  if (step === 'text') return textBar(input)
  if (step === 'thumbnails') return thumbnailsBar(input)
  return scheduleBar(input)
}

function textBar({ item, model, view }: BarInput): Bar {
  const next: BarButton =
    item.targetType === 'master'
      ? { label: 'Next: Thumbnails', press: 'go-thumbnails' }
      : { label: 'Next: Schedule', press: 'go-schedule' }
  if (view.steps[0]?.done) return say('The text is ready.', { tone: 'good', main: next })
  // Written, and only the choice is left: another run would spend credits on nothing.
  if (
    (item.record?.titles.length ?? 0) > 0 &&
    hasOwnDescription(item.record?.descriptionBody, model.hook)
  ) {
    return say('Choose a title above to finish the text.', { main: { ...next, off: true } })
  }
  return say(
    `At most ${item.textRunCredits} VidIQ credits. You confirm before anything is spent.`,
    { main: { label: 'Write title, description and tags', press: 'write-text' } },
  )
}

function thumbnailsBar({ item, view }: BarInput): Bar {
  const record = item.record
  const pictures = record?.thumbnails ?? []
  if (record?.planning || pictures.some((picture) => picture.inFlight)) {
    return say(`Making the pictures. ${LEAVE}`)
  }
  const places = record?.lineUp?.places ?? []
  if (places.length === 0) {
    const olderSet = pictures.some(
      (picture) => picture.state === 'ready' && picture.hasImage && picture.pairedTitleId !== null,
    )
    return olderSet
      ? say('These pictures are not in use yet.', {
          main: { label: 'Use these pictures', press: 'use-pictures' },
        })
      : say('Choose a title first. The pictures start from your titles.', {
          main: { label: makeSetLabel(item.freePictures), press: 'make-set', off: true },
          side: { label: 'Go to Text', press: 'go-text' },
        })
  }
  if (view.failedPicture) {
    return say('The picture for the title on the video did not finish.', {
      tone: 'warning',
      main: view.failedPicture.canRecompose
        ? { label: 'Compose again', press: 'compose-again' }
        : { label: 'Paint it again', press: 'paint-again' },
    })
  }
  if (!view.steps.find((s) => s.id === 'thumbnails')?.done) {
    if (item.freePictures === 0) {
      return say('All three pictures are held. Give this title one of them, or take one out.', {
        tone: 'warning',
      })
    }
    const price = item.thumbnailSetCostUsd
    return say(
      `${price === null ? '' : `About ${dollars(price)}. `}You confirm before anything is spent.`,
      { main: { label: makeSetLabel(item.freePictures), press: 'make-set' } },
    )
  }
  const ready = places.filter(
    (place) =>
      place.kind === 'pair' &&
      pictures.find((picture) => picture.id === place.thumbnailId)?.state === 'ready',
  ).length
  return say(
    ready === 1 ? 'One pair is ready.' : `${ready === 2 ? 'Two' : 'Three'} pairs are ready.`,
    {
      tone: 'good',
      main: { label: 'Next: Schedule', press: 'go-schedule' },
    },
  )
}

/** Where each missing thing is put right; what ends by itself has no button. */
function wayTo(key: MissingKey, item: PublishItemModel): BarButton | null {
  switch (key) {
    case 'render':
      return item.targetType === 'master'
        ? { label: 'Go to Assembly', press: 'go-assembly' }
        : { label: 'Go to the Shorts step', press: 'go-shorts' }
    case 'title':
    case 'description':
    case 'limits':
      return { label: 'Go to Text', press: 'go-text' }
    case 'picture':
      return { label: 'Go to Thumbnails', press: 'go-thumbnails' }
    case 'film-time':
      return { label: 'Go to the full video', press: 'go-film' }
    case 'writing':
    case 'painting':
      return null
  }
}

function scheduleBar(input: BarInput): Bar {
  const { item, model, view, now } = input
  const record = item.record
  const off: BarButton = { label: 'Schedule', press: 'schedule', off: true }

  if (view.missing.length > 0) {
    return say(`Missing: ${listed(view.missing.map((missing) => missing.words))}.`, {
      tone: 'warning',
      main: off,
      side: view.missing.map(({ key }) => wayTo(key, item)).find((way) => way !== null) ?? null,
    })
  }
  const pick = usablePick(input)
  if (pick) {
    return say('Going out', {
      atIso: pick,
      more: view.warnings.length > 0 ? view.warnings.join(' ') : null,
      tone: view.warnings.length > 0 ? 'warning' : 'plain',
      main: { label: 'Schedule', press: 'schedule' },
    })
  }
  // What the upload does follows; without this the picked time would only vanish.
  const first = (gone: string | null, sentence: string) => (gone ? `${gone} ${sentence}` : sentence)
  const again: BarButton = { label: 'Start the upload again', press: 'start-again' }
  if (uploadWaiting(item, now)) {
    const until = record?.uploadWaitsUntilIso ?? null
    if (until === null) {
      return say(first(pickAgain(input), 'The upload is starting.'), { main: again })
    }
    return say(
      first(
        pickAgain(input),
        model.uploadsResumeAtIso
          ? "Today's uploads are used up. This one starts by itself after"
          : 'The upload starts by itself after',
      ),
      { atIso: until, main: again },
    )
  }
  if (record && (record.status === 'failed' || record.publishAtIso !== null)) {
    const reason = ended(record.errorMessage ?? 'The upload did not start')
    if (record.publishAtIso && Date.parse(record.publishAtIso) > now.getTime()) {
      return say(first(pickAgain(input), reason), {
        tone: 'danger',
        main: record.status === 'failed' ? { label: 'Retry upload', press: 'retry' } : again,
      })
    }
    return say(first(pickGone(input), `${reason} Pick a new time above, or press Publish now.`), {
      tone: 'danger',
      main: off,
    })
  }
  return say(pickAgain(input) ?? 'Pick a time above.', { main: off })
}

function afterBar(input: BarInput): Bar {
  const { item, model, view, now } = input
  const record = item.record!
  if (input.moving) {
    const pick = usablePick(input)
    return say(pick ? 'New time:' : (pickAgain(input) ?? 'Pick a new time above.'), {
      atIso: pick,
      main: { label: 'Move', press: 'move', ...(pick ? {} : { off: true }) },
      side: { label: 'Keep the time it has', press: 'stop-moving' },
    })
  }
  switch (view.todo?.key) {
    case 'update-youtube': {
      const sendable =
        item.targetType === 'master' || hasOwnDescription(record.descriptionBody, model.hook)
      return say(
        `Your new text is not on YouTube yet.${
          sendable ? '' : ' This Short needs a description of its own first.'
        }`,
        {
          main: {
            label: 'Update on YouTube',
            press: 'update-youtube',
            ...(sendable ? {} : { off: true }),
          },
        },
      )
    }
    case 'make-public':
    case 'check-public':
      return say(
        view.todo.key === 'make-public'
          ? 'Make it public in Studio, then refresh.'
          : 'Its time has passed. Refresh to see that it is public.',
        { main: { label: 'Refresh from YouTube', press: 'refresh-youtube' } },
      )
    case 'set-link':
      return say("In Studio, set this Short's related video to the full film, then say so here.", {
        main: { label: 'The link is set', press: 'link-set' },
      })
    case 'start-test':
      return say('Set up Test & Compare in Studio with these pairs, then say so here.', {
        main: { label: 'I have started the test', press: 'test-started' },
      })
    case 'record-result':
      return say('The test is running. When Studio shows the result, record it above.')
  }
  const waitsToTest =
    record.status === 'scheduled' &&
    Date.parse(record.publishAtIso ?? '') > now.getTime() &&
    record.testStartedAtIso === null &&
    (record.lineUp?.variants.length ?? 0) >= 2
  return say(
    waitsToTest
      ? 'YouTube tests only a public video. Start the test once this one is public.'
      : 'Nothing left to do on this video.',
  )
}

/** In mock mode every question starts by saying that nothing happens for real. */
export function inMockWords(sentence: string, live: boolean): string {
  return live ? sentence : `Mock mode: nothing is spent or sent. ${sentence}`
}

/** What a press asks before it runs; null when one press is enough. */
export function questionFor(press: BarPress, input: BarInput, live: boolean): Question | null {
  const asked = questionInWords(press, input)
  return asked && { ...asked, sentence: inMockWords(asked.sentence, live) }
}

function questionInWords(press: BarPress, input: BarInput): Question | null {
  const { item, model } = input
  const record = item.record
  const ask = (sentence: string, confirmLabel: string, atIso: string | null = null): Question => ({
    sentence,
    atIso,
    confirmLabel,
  })

  switch (press) {
    case 'write-text': {
      const credits = item.textRunCredits
      const cost = credits > 0 ? `at most ${credits} VidIQ credits` : 'no VidIQ credits'
      const withTitles = !titlesLocked(item.targetType, record ?? undefined)
      const has = Boolean(record?.descriptionBody?.trim()) || (record?.titles.length ?? 0) > 0
      const replaces = has
        ? ` It replaces ${
            withTitles ? 'the titles you have not chosen and ' : ''
          }the description and tags it wrote before. What you typed stays.`
        : ''
      return ask(`It takes a few minutes and spends ${cost}.${replaces}`, 'Write it')
    }
    case 'make-set': {
      const free = item.freePictures
      const price =
        item.thumbnailSetCostUsd === null ? '' : ` for about ${dollars(item.thumbnailSetCostUsd)}`
      const replaces = record?.thumbnails.some(
        (picture) => picture.source === 'generated' && !picture.inLineUp,
      )
      return ask(
        `This paints ${COUNT[free] ?? free} ${free === 1 ? 'picture' : 'pictures'}${price}. ` +
          `New titles it writes are scored for at most ${SET_TITLE_CREDITS_MAX} VidIQ credits.` +
          (replaces ? ' The pictures not in use are replaced.' : ''),
        'Make them',
      )
    }
    case 'paint-again': {
      const price = item.pictureCostUsd
      return ask(
        `This paints a new picture${price === null ? '' : ` for about ${dollars(price)}`}.`,
        'Paint it',
      )
    }
    case 'schedule': {
      const pick = usablePick(input)
      if (!pick) return null
      const start = model.uploadsResumeAtIso
        ? "Today's uploads are used up, so the upload starts by itself when the daily limit resets."
        : model.apiAuditPassed
          ? 'The upload starts now.'
          : 'The upload starts now and stays private.'
      return ask(
        `${start} ${model.apiAuditPassed ? 'YouTube makes it public on' : 'Make it public in Studio on'}`,
        'Schedule it',
        pick,
      )
    }
    case 'publish-now': {
      // The bar has not said these: it was at another time, or at none.
      const warned = input.view.warnings.map((warning) => `${warning} `).join('')
      if (model.uploadsResumeAtIso) {
        return ask(
          `${warned}${
            model.apiAuditPassed
              ? 'It goes public as soon as YouTube finishes it.'
              : 'It stays private until you make it public in YouTube Studio.'
          } Today's uploads are used up, so it starts by itself after`,
          'Upload it then',
          model.uploadsResumeAtIso,
        )
      }
      return model.apiAuditPassed
        ? ask(
            `${warned}It uploads now and goes public as soon as YouTube finishes it. There is no time to move afterwards.`,
            'Upload and go public',
          )
        : ask(
            `${warned}It uploads now and stays private. You make it public in YouTube Studio.`,
            'Upload it now',
          )
    }
    case 'move': {
      const pick = usablePick(input)
      return pick ? ask('This changes the time on YouTube to', 'Move it', pick) : null
    }
    case 'update-youtube':
      return ask(
        'This replaces the description and tags on YouTube. The title and thumbnail stay as they are.',
        'Replace the text',
      )
    default:
      return null
  }
}
