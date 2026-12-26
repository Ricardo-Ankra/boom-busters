'use client'

import { useRouter } from 'next/navigation'
import * as React from 'react'
import { cn } from '@/lib/cn'
import { barOf, questionFor } from '@/lib/publish-bar'
import type { BarInput, BarPress } from '@/lib/publish-bar'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { timeOffReason } from '@/lib/publish-slots'
import { keyOf, opensFirst, uploadWaiting, viewOf } from '@/lib/publish-view'
import type { StepId, VideoView } from '@/lib/publish-view'
import type { YoutubeTextComparison } from '@/lib/video-text'
import type { ActionResult } from '../../actions'
import { lineUpThePairs, markLineUpTestStarted } from '../line-up-actions'
import { useAction } from '../project-controls'
import type { ActionRunner } from '../project-controls'
import {
  publishNow,
  refreshAnalytics,
  reschedulePublish,
  retryPublish,
  savePublishDraft,
  schedulePublish,
} from '../publish-actions'
import { setShortRelatedLink } from '../shorts-actions'
import { writeVideoText } from '../text-actions'
import {
  generateThumbnailSet,
  recomposeThumbnail,
  regenerateThumbnailPicture,
} from '../thumbnail-actions'
import { compareWithYoutube, updateOnYoutube } from '../youtube-text-actions'
import { ActionBar, BarProvider, TONE } from './action-bar'
import type { Ask, Notice } from './action-bar'
import { AfterUpload, WentWrong } from './after-upload'
import { ScheduleStep } from './schedule-step'
import { Folded } from './step'
import type { StepProps } from './step'
import { TextStep } from './text-step'
import { ThumbnailsStep } from './thumbnails-step'
import { storedText, TypingProvider, unsavedHeadline, unsavedText, useTyping } from './typing'
import type { Typing } from './typing'
import { VideoList } from './video-list'
import { When } from './when'

/**
 * The Publish screen (design 2026-12-26, decision 583): the videos at the left,
 * the open one at the right as steps, and one bar that says what comes next.
 * What a video still needs is worked out in `lib/publish-view.ts`, the bar in
 * `lib/publish-bar.ts`; this holds what is open and runs the presses.
 */

interface Props {
  projectId: string
  model: PublishModel
  live: boolean
  /** The project's change token when the page was read. */
  pulse: string
  /** True while the project is ON the publish stage with nothing running. */
  canFinish?: boolean
}

export function PublishVideos(props: Props) {
  return (
    <TypingProvider>
      <Screen {...props} />
    </TypingProvider>
  )
}

const TICK_MS = 30_000

function useNow(): Date {
  const [now, setNow] = React.useState(() => new Date())
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), TICK_MS)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

/**
 * YouTube's answer to a refresh comes from a run of its own, minutes later. The
 * page looks for it this long, and reads itself again twice: new numbers alone
 * do not move the project's change token.
 */
const YOUTUBE_ANSWERS_MS = 120_000

function useYoutubeAsked() {
  const router = useRouter()
  const [presses, setPresses] = React.useState(0)
  const readAgain = React.useEffectEvent(() => router.refresh())
  React.useEffect(() => {
    if (presses === 0) return
    const half = window.setTimeout(readAgain, YOUTUBE_ANSWERS_MS / 2)
    const end = window.setTimeout(() => {
      readAgain()
      setPresses(0)
    }, YOUTUBE_ANSWERS_MS)
    return () => {
      window.clearTimeout(half)
      window.clearTimeout(end)
    }
  }, [presses])
  return { asked: presses > 0, ask: () => setPresses((count) => count + 1) }
}

/** What belongs to one video only, however late it arrives. */
interface Held<T> {
  key: string
  value: T
}

/** A late answer about another video never takes the place of the open one's. */
const holding =
  <T,>(key: string, value: T) =>
  (held: Held<T> | null): Held<T> =>
    held && held.key !== key ? held : { key, value }
const dropping =
  (key: string) =>
  <H extends { key: string }>(held: H | null): H | null =>
    held?.key === key ? null : held

function Screen({ projectId, model, live, pulse, canFinish = false }: Props) {
  const base = useAction()
  const typing = useTyping()
  const now = useNow()

  const views = model.items.map((item) => viewOf(item, model, now))
  const [openKey, setOpenKey] = React.useState(() => opensFirst(model, now))
  const [steps, setSteps] = React.useState<Record<string, StepId>>(() => {
    const view = views.find(({ key }) => key === openKey)
    return view ? { [view.key]: view.firstOpenStep } : {}
  })
  const [picks, setPicks] = React.useState<Record<string, string | null>>({})
  const [movingKey, setMovingKey] = React.useState<string | null>(null)
  const [heldAsk, setAsk] = React.useState<Held<{ ask: Ask; typing: Typing }> | null>(null)
  const [heldComparison, setComparison] = React.useState<Held<YoutubeTextComparison> | null>(null)
  const [heldNotice, setNotice] = React.useState<Held<Notice> | null>(null)
  const youtube = useYoutubeAsked()

  const heading = React.useRef<HTMLHeadingElement>(null)
  const [focusHeading, setFocusHeading] = React.useState(false)
  React.useEffect(() => {
    if (!focusHeading) return
    setFocusHeading(false)
    heading.current?.focus()
  }, [focusHeading])

  const at = Math.max(
    model.items.findIndex((item) => keyOf(item) === openKey),
    0,
  )
  const item = model.items[at]
  const key = item ? keyOf(item) : ''
  // A question holds for the video, and for the words, it was asked about.
  const ask = heldAsk?.key === key && heldAsk.value.typing === typing ? heldAsk.value.ask : null
  const comparison = heldComparison?.key === key ? heldComparison.value : null
  const notice = heldNotice?.key === key ? heldNotice.value : null
  const askHere = (next: Ask) => setAsk(holding(key, { ask: next, typing }))

  const dropQuestion = () => {
    setAsk(dropping(key))
    setComparison(dropping(key))
  }
  const { act } = base
  // A refusal is said in the bar as well: a toast is gone before it is read.
  const runner: ActionRunner = {
    ...base,
    act: (run, success, press) =>
      act(
        async () => {
          setNotice(null)
          const result = await run()
          if (!result.ok) {
            setNotice(
              holding<Notice>(key, { words: result.error ?? 'That did not work.', bad: true }),
            )
          }
          return result
        },
        success,
        press,
      ),
  }

  const unsaved = new Set(
    model.items
      .filter((item) => {
        const typed = unsavedText(typing.text(keyOf(item)), storedText(item))
        return Object.keys(typed).length > 0
      })
      .map(keyOf),
  )

  // Saved words stay on screen as typed until the page has read them back:
  // cleared any sooner, the old text would show again for a moment.
  const [saved, setSaved] = React.useState<{ key: string; record: unknown } | null>(null)
  const { clearText } = typing
  React.useEffect(() => {
    if (!saved) return
    const read = model.items.find((candidate) => keyOf(candidate) === saved.key)
    if (read?.record === saved.record) return
    clearText(saved.key)
    setSaved(null)
  }, [saved, model, clearText])

  const view = views[at] && withTyping(views[at], unsavedHeadline(typing, model.items[at]!))
  if (!item || !view) {
    return (
      <p className="text-[13px] text-[var(--color-text-secondary)]">
        There is nothing to publish yet.
      </p>
    )
  }

  const step = steps[key] ?? view.firstOpenStep
  const after = view.stage === 'after'
  // A talking-point Short starts on its suggested time, until another is picked.
  const suggested =
    item.record?.publishAtIso == null && item.suggestedPublishAtIso
      ? timeOffReason(item, model, now, item.suggestedPublishAtIso) === null
        ? item.suggestedPublishAtIso
        : null
      : null
  const pickedIso = picks[key] ?? suggested
  const usable =
    pickedIso !== null && timeOffReason(item, model, now, pickedIso) === null ? pickedIso : null
  const moving = movingKey === key && item.record?.status === 'scheduled'
  const input: BarInput = {
    item,
    model,
    view,
    step,
    unsaved: unsaved.has(key),
    moving,
    pickedIso,
    now,
  }

  const current = barOf(input)

  const openStep = (next: StepId) => {
    dropQuestion()
    setNotice(null)
    setSteps((all) => ({ ...all, [key]: next }))
  }
  const openVideo = (next: string) => {
    const nextView = views.find((candidate) => candidate.key === next)
    if (!nextView) return
    dropQuestion()
    setNotice(null)
    setOpenKey(next)
    setSteps((all) => ({ ...all, [next]: all[next] ?? nextView.firstOpenStep }))
    setFocusHeading(true)
  }

  const type = item.targetType
  const id = item.targetId
  const record = item.record
  const pick = (iso: string | null) => {
    dropQuestion()
    setPicks((all) => ({ ...all, [key]: iso }))
  }
  const run = (press: BarPress, action: () => Promise<ActionResult>, success: string) =>
    runner.act(action, success, press)

  /** Both texts, side by side; `asks` when the bar then offers to send ours. */
  const compare = async (asks: boolean) => {
    await runner.act(
      async () => {
        const result = await compareWithYoutube(type, id)
        if (!result.ok) return result
        const { live: there, next, same } = result.comparison
        if (same) {
          setNotice(holding<Notice>(key, { words: 'YouTube already has this text.', bad: false }))
        }
        if (!asks || !same) setComparison(holding(key, result.comparison))
        const question = asks && !same ? questionFor('update-youtube', input, live) : null
        if (!question) return { ok: true }
        askHere({
          ...question,
          press: 'update-youtube',
          run: async () => {
            const sent = await run(
              'update-youtube',
              () => updateOnYoutube(type, id, { live: there, next }),
              'Text updated on YouTube',
            )
            setComparison(dropping(key))
            return sent
          },
        })
        return { ok: true }
      },
      'Compared with YouTube',
      asks ? 'update-youtube' : 'compare-youtube',
    )
  }

  /** What each press does once nothing is left to ask. */
  const perform = async (press: BarPress): Promise<boolean> => {
    switch (press) {
      case 'write-text':
        return run(press, () => writeVideoText(type, id), 'Writing the text')
      case 'save-text': {
        const stored = storedText(item)
        const typed = unsavedText(typing.text(key), stored)
        const done = await run(
          press,
          () =>
            savePublishDraft(type, id, {
              ...(typed.body !== undefined ? { descriptionBody: typed.body } : {}),
              ...(typed.tags !== undefined ? { tags: typed.tags } : {}),
              ...(typed.hashtags !== undefined ? { hashtags: typed.hashtags } : {}),
              ...(typed.glosses ? { chapterGlosses: { ...stored.glosses, ...typed.glosses } } : {}),
            }),
          'Text saved',
        )
        if (done) setSaved({ key, record })
        return done
      }
      case 'use-pictures':
        return run(press, () => lineUpThePairs(id), 'The pictures are in use')
      case 'make-set':
        return run(press, () => generateThumbnailSet('master', id), 'Making the pictures')
      case 'compose-again':
      case 'paint-again': {
        const failed = view.failedPicture
        if (!failed) return false
        return press === 'compose-again'
          ? run(press, () => recomposeThumbnail(failed.thumbnailId), 'Composing it again')
          : run(press, () => regenerateThumbnailPicture(failed.thumbnailId), 'Painting it again')
      }
      case 'schedule': {
        if (!pickedIso) return false
        const done = await run(press, () => schedulePublish(type, id, pickedIso), 'Scheduled')
        if (done) pick(null)
        return done
      }
      case 'publish-now': {
        const done = await run(press, () => publishNow(type, id), 'The upload is on its way')
        if (done) pick(null)
        return done
      }
      case 'start-again': {
        const saved = record?.publishAtIso
        if (!saved) return false
        return run(press, () => schedulePublish(type, id, saved), 'The upload is on its way')
      }
      case 'retry':
        return run(press, () => retryPublish(type, id), 'The upload is on its way')
      case 'move': {
        if (!pickedIso) return false
        const done = await run(press, () => reschedulePublish(type, id, pickedIso), 'Time changed')
        if (done) {
          pick(null)
          setMovingKey((held) => (held === key ? null : held))
        }
        return done
      }
      case 'refresh-youtube': {
        const done = await run(press, () => refreshAnalytics(projectId), 'Asking YouTube')
        if (done) youtube.ask()
        return done
      }
      case 'link-set':
        return run(press, () => setShortRelatedLink(id, true), 'Related link recorded')
      case 'test-started':
        return run(press, () => markLineUpTestStarted(id), 'Test recorded as started')
      default:
        return false
    }
  }

  const onPress = (pressed: BarPress) => {
    setNotice(null)
    // Its time has passed, so starting it again would publish it at once: that
    // is asked as Publish now, whatever was confirmed for the old time.
    const saved = record?.publishAtIso
    const press =
      pressed === 'start-again' && !(saved && Date.parse(saved) > Date.now())
        ? 'publish-now'
        : pressed
    switch (press) {
      case 'go-text':
        return openStep('text')
      case 'go-thumbnails':
        return openStep('thumbnails')
      case 'go-schedule':
        return openStep('schedule')
      case 'go-film': {
        const film = views.find(({ kind }) => kind === 'Full video')
        return film && openVideo(film.key)
      }
      case 'undo-text':
        return typing.clearText(key)
      case 'stop-moving':
        pick(null)
        return setMovingKey(null)
      case 'update-youtube':
        return void compare(true)
    }
    const question = questionFor(press, input, live)
    if (question) askHere({ ...question, press, run: () => perform(press) })
    else void perform(press)
  }

  const making = model.items.some(
    ({ record: other }) =>
      other?.text.job?.running ||
      other?.planning ||
      other?.thumbnails.some((picture) => picture.inFlight),
  )
  const awaited = view.todo?.key === 'make-public' || view.todo?.key === 'check-public'
  const sending = model.items.some(
    (other, index) => views[index]?.stage === 'uploading' || uploadWaiting(other, now),
  )

  const stepProps: StepProps = {
    item,
    model,
    view,
    live,
    runner,
    disabled: runner.busy || view.stage === 'uploading',
  }

  return (
    <div className="flex flex-col gap-4">
      {model.apiAuditPassed ? null : <PrivateForNow />}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <VideoList
          projectId={projectId}
          model={model}
          views={views}
          openKey={key}
          unsaved={unsaved}
          following={making || sending || youtube.asked}
          pulse={pulse}
          canFinish={canFinish}
          runner={runner}
          onOpen={openVideo}
        />
        <BarProvider onAsk={askHere} onPress={onPress}>
          <article
            key={key}
            aria-labelledby="open-video"
            className="flex min-w-0 flex-1 flex-col rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)]"
          >
            <header className="flex flex-col gap-3 border-b border-[var(--color-border)] px-5 py-4">
              <div>
                <p className="text-[13px] text-[var(--color-text-secondary)]">{view.kind}</p>
                <h2
                  id="open-video"
                  ref={heading}
                  tabIndex={-1}
                  className="text-[18px] font-semibold break-words text-[var(--color-text-primary)] outline-none"
                >
                  {view.name}
                </h2>
              </div>
              {after ? null : <Steps view={view} item={item} step={step} onOpen={openStep} />}
            </header>
            <div className="flex flex-col gap-6 p-5">
              {after ? (
                <AfterUpload
                  {...stepProps}
                  projectId={projectId}
                  now={now}
                  moving={moving}
                  onMove={() => {
                    dropQuestion()
                    setNotice(null)
                    setMovingKey(key)
                  }}
                  picked={usable}
                  onPick={pick}
                  offered={current.main?.press ?? null}
                  unsaved={unsaved.has(key)}
                  comparison={comparison}
                  onCompare={() => {
                    dropQuestion()
                    void compare(false)
                  }}
                  onCloseComparison={ask ? null : () => setComparison(dropping(key))}
                />
              ) : step === 'text' ? (
                <TextStep {...stepProps} projectId={projectId} />
              ) : step === 'thumbnails' ? (
                <ThumbnailsStep {...stepProps} />
              ) : (
                <ScheduleStep
                  {...stepProps}
                  now={now}
                  picked={usable}
                  onPick={pick}
                  moving={false}
                  unsaved={unsaved.has(key)}
                />
              )}
              {view.stage === 'before' ? <WentWrong {...stepProps} /> : null}
            </div>
            <ActionBar
              bar={current}
              ask={ask}
              notice={notice ?? (youtube.asked && awaited ? ASKED : null)}
              runner={runner}
              onPress={onPress}
              onDone={dropQuestion}
            />
          </article>
        </BarProvider>
      </div>
    </div>
  )
}

/** Words typed on a picture and not saved would not go out: said with the other warnings. */
const withTyping = (view: VideoView, headline: boolean): VideoView =>
  headline
    ? {
        ...view,
        warnings: [...view.warnings, 'The words on a picture are changed and not saved.'],
      }
    : view

function Steps({
  view,
  item,
  step,
  onOpen,
}: {
  view: VideoView
  item: PublishItemModel
  step: StepId
  onOpen: (step: StepId) => void
}) {
  const at = item.record?.publishAtIso
  return (
    <nav aria-label="Steps">
      <ol className="flex flex-wrap gap-2">
        {view.steps.map(({ id, label, done }, index) => (
          <li key={id}>
            <button
              type="button"
              aria-current={id === step ? 'step' : undefined}
              onClick={() => onOpen(id)}
              className={cn(
                'flex min-h-11 items-center gap-2 rounded-[8px] border px-3.5 text-[13px] font-semibold text-[var(--color-text-primary)]',
                'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]',
                id === step
                  ? 'border-[var(--color-accent-text)] bg-[var(--color-surface-raised)]'
                  : 'border-[var(--color-border-strong)] hover:bg-[var(--color-surface-raised)]',
              )}
            >
              <span>
                {index + 1} {label}
              </span>
              {done === null ? (
                at ? (
                  <span className={cn('font-normal', TONE.muted)}>
                    <When iso={at} />
                  </span>
                ) : null
              ) : (
                <span className={cn('font-normal', done ? TONE.good : TONE.warning)}>
                  {done ? 'Done' : 'To do'}
                </span>
              )}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

const ASKED: Notice = {
  words:
    'YouTube was asked. The answer can take a minute or two, and this page shows it by itself.',
  bad: false,
}

/** Until Google's audit of the app has passed, going public is done by hand. */
function PrivateForNow() {
  return (
    <div className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-4 [&>details]:border-t-0">
      <Folded
        label={
          <span className={TONE.warning}>
            Uploads stay private for now. You make each one public in YouTube Studio.
          </span>
        }
      >
        <ol className="flex list-decimal flex-col gap-1 pl-9 text-[13px] text-[var(--color-text-secondary)]">
          <li>Scheduling here uploads the video as private, with its text and thumbnail set.</li>
          <li>At its time, make it public in YouTube Studio.</li>
          <li>
            Once Google approves the app, mark the audit as passed in Settings, Publishing. YouTube
            then makes each video public by itself, and this line goes away.
          </li>
        </ol>
      </Folded>
    </div>
  )
}
