'use client'

import { Button } from '@/components/ui/button'
import { requestLinkCommentAction } from '../publish-actions'
import { AskButton } from './action-bar'
import { Note } from './step'
import type { StepProps } from './step'

/**
 * The comment with the link to the full video on a Short (decision 538), by its
 * state. A comment that waits has no button: it posts by itself once both
 * videos are public.
 */
export function LinkComment({ item, live, runner, disabled }: StepProps) {
  const record = item.record
  if (!record?.youtubeVideoId) return null
  const status = record.linkCommentStatus
  if (status === 'pending') {
    return <Note>The link comment posts once this Short and the full video are both public.</Note>
  }
  if (status === 'posted') {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Note>The link comment is posted. Pin it so that it stays on top.</Note>
        <Button asChild variant="outline">
          <a
            href={`https://studio.youtube.com/video/${record.youtubeVideoId}/comments`}
            target="_blank"
            rel="noreferrer noopener"
          >
            Pin it in Studio
          </a>
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-start gap-2">
      {status === 'failed' && record.linkCommentError ? (
        <p className="text-[13px] text-[var(--color-danger)]">{record.linkCommentError}</p>
      ) : null}
      <AskButton
        live={live}
        runner={runner}
        press="link-comment"
        sentence="This posts a comment with the link to the full video under this Short, once both are public."
        confirmLabel="Post it"
        disabled={disabled}
        run={() =>
          runner.act(
            () => requestLinkCommentAction(item.targetId),
            'The link comment is on its way',
            'link-comment',
          )
        }
      >
        {status === 'failed' ? 'Post link comment again' : 'Post link comment'}
      </AskButton>
    </div>
  )
}
