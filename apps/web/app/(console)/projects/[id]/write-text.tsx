'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Sparkles } from 'lucide-react'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { textLocked, titlesLocked } from '@/lib/video-text'
import { useAction } from './project-controls'
import { SearchPhraseField } from './search-phrase'
import { writeVideoText } from './text-actions'

const POLL_MS = 3000

/**
 * One press for a video's whole text (decision 579): a search phrase, titles
 * checked against the research and scored by VidIQ, then the description and
 * tags. The parts stay editable below, and each can still be written alone.
 */
export function WriteText({
  item,
  model,
  live,
}: {
  item: PublishItemModel
  model: PublishModel
  live: boolean
}) {
  const router = useRouter()
  const runner = useAction()
  const { act, busy, pressed } = runner
  const record = item.record
  const job = record?.text.job ?? null
  const running = job?.running ?? false
  const uploading = textLocked(record?.status)

  // The route is re-read while a run works. A run that died is not running.
  React.useEffect(() => {
    if (!running) return
    const timer = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [running, router])

  const withTitles = !record || !titlesLocked(item.targetType, record)
  const label = withTitles ? 'Write title, description and tags' : 'Write description and tags'
  const replaced =
    item.targetType === 'master'
      ? 'the opening, the chapter notes, the hashtags and the tags it wrote before'
      : 'the description, the hashtags and the tags it wrote before'
  const cost =
    item.textRunCredits > 0
      ? `It spends at most ${item.textRunCredits} VidIQ credits, against this month's cap.`
      : 'It spends no VidIQ credits.'
  const consequence = [
    'Save anything you are typing first, or it is lost.',
    'It takes a few minutes and a handful of small model calls.',
    cost,
    `It replaces ${withTitles ? 'the suggested titles you have not used, ' : ''}${replaced}. ${
      withTitles ? 'Titles and tags you typed stay.' : 'Tags you typed stay.'
    }`,
  ].join(' ')

  // What the last run said, once it is over. One that died never got to say it.
  const problem =
    !job || running
      ? ''
      : job.state === 'running'
        ? 'The last run did not finish. Press the button to run it again.'
        : job.error

  const start = () =>
    act(() => writeVideoText(item.targetType, item.targetId), 'Writing started', 'write-text')
  const icon = <Sparkles aria-hidden className="h-4 w-4" />

  return (
    <section
      className="flex flex-col gap-4 rounded-[8px] border border-[var(--color-border)] p-3"
      aria-label="Write the text"
    >
      <SearchPhraseField
        item={item}
        live={live}
        lookupCredits={model.tagScoreCredits}
        disabled={running || uploading}
        runner={runner}
      />
      <div className="flex flex-col items-start gap-2">
        {live ? (
          <ConfirmButton
            label={
              <>
                {icon}
                {label}
              </>
            }
            confirmLabel="Write them"
            consequence={consequence}
            confirmVariant="primary"
            busy={pressed === 'write-text'}
            disabled={busy || running || uploading}
            onConfirm={start}
          />
        ) : (
          <Button
            variant="outline"
            busy={pressed === 'write-text'}
            disabled={busy || running || uploading}
            onClick={() => void start()}
          >
            {icon}
            {label} (mock)
          </Button>
        )}
        {running ? (
          <p role="status" className="text-[13px] text-[var(--color-text-secondary)]">
            {job!.step || 'Working'}. You can leave this page; it carries on.
          </p>
        ) : null}
        {problem ? (
          <p role="alert" className="text-[13px] text-[var(--color-warning)]">
            {problem}
          </p>
        ) : null}
      </div>
    </section>
  )
}
