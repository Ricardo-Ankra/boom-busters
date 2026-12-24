'use client'

import * as React from 'react'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { VideoText, YoutubeTextComparison } from '@/lib/video-text'
import { useAction } from './project-controls'
import { compareWithYoutube, updateOnYoutube } from './youtube-text-actions'

/**
 * "Update on YouTube" (decision 573): the first press reads the video and shows
 * its text beside the app's, the second replaces it. Two presses because the
 * text there may be an edit made in Studio that the app has never seen.
 */
export function UpdateOnYoutube({
  targetType,
  targetId,
  live,
  blockedReason,
}: {
  targetType: 'master' | 'short'
  targetId: string
  live: boolean
  /** Why the text cannot be sent right now, in words; null when it can. */
  blockedReason: string | null
}) {
  const { act, busy, pressed } = useAction()
  const [comparison, setComparison] = React.useState<YoutubeTextComparison | null>(null)
  const blocked = blockedReason !== null

  const compare = () =>
    act(
      async () => {
        const result = await compareWithYoutube(targetType, targetId)
        if (result.ok) setComparison(result.comparison)
        return result
      },
      'Compare the two texts below',
      'compare-youtube',
    )

  const send = async (shown: YoutubeTextComparison) => {
    const sent = await act(
      () => updateOnYoutube(targetType, targetId, { live: shown.live, next: shown.next }),
      'Text updated on YouTube',
      'update-youtube',
    )
    if (sent) setComparison(null)
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        variant="outline"
        busy={pressed === 'compare-youtube'}
        disabled={busy || blocked}
        onClick={() => void compare()}
      >
        <Upload aria-hidden className="h-4 w-4" />
        {live ? 'Update on YouTube' : 'Update on YouTube (mock)'}
      </Button>
      <p className="text-[12px] text-[var(--color-text-secondary)]">
        {blockedReason ??
          'Shows what YouTube has now beside this text. Nothing is sent until you confirm.'}
      </p>

      {comparison ? (
        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--color-border-strong)] p-3">
          <div className="grid gap-3 md:grid-cols-2">
            <TextColumn heading="On YouTube now" text={comparison.live} />
            <TextColumn heading="From the app" text={comparison.next} />
          </div>
          {comparison.warning ? (
            <p role="alert" className="text-[12px] text-[var(--color-warning)]">
              {comparison.warning}
            </p>
          ) : null}
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            {comparison.same
              ? 'YouTube already has this text.'
              : 'This replaces the description and tags on YouTube. The title and thumbnail stay as they are.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {comparison.same ? null : (
              <Button
                variant="primary"
                busy={pressed === 'update-youtube'}
                disabled={busy || blocked}
                onClick={() => void send(comparison)}
              >
                Replace the text on YouTube
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => setComparison(null)}>
              {comparison.same ? 'Close' : 'Cancel'}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function TextColumn({ heading, text }: { heading: string; text: VideoText }) {
  return (
    <section aria-label={heading} className="flex min-w-0 flex-col gap-1">
      <h4 className="text-[12px] font-semibold text-[var(--color-text-primary)]">{heading}</h4>
      <pre
        tabIndex={0}
        aria-label={`${heading}: description`}
        className="max-h-[320px] overflow-auto rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 font-sans text-[12px] whitespace-pre-wrap text-[var(--color-text-secondary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
      >
        {text.description === '' ? 'No description.' : text.description}
      </pre>
      <p className="text-[12px] break-words text-[var(--color-text-secondary)]">
        {text.tags.length === 0 ? 'No tags.' : `Tags: ${text.tags.join(', ')}`}
      </p>
    </section>
  )
}
