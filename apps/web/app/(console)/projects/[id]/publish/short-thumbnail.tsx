'use client'

import { Button } from '@/components/ui/button'
import { removeThumbnail } from '../publish-actions'
import { ThumbnailUploader } from '../thumbnail-upload'
import { Note } from './step'
import type { StepProps } from './step'

/** A Short's own thumbnail, which is optional (decision 232): an upload, and what is stored. */
export function ShortThumbnail({ item, runner, disabled }: StepProps) {
  const thumbs = item.record?.thumbs ?? []
  return (
    <ThumbnailUploader item={item} act={runner.act} disabled={disabled}>
      {/* The height of one tile is reserved: an upload changes pixels, never the layout. */}
      <div className="flex min-h-[109px] w-full flex-wrap items-start gap-2">
        {thumbs.length === 0 ? (
          <Note>None stored. YouTube takes a frame of the Short.</Note>
        ) : (
          thumbs.map((thumb, index) => (
            <div key={thumb.key} className="flex w-[100px] flex-col gap-1">
              {thumb.url ? (
                // A presigned R2 URL, not an optimisable asset: plain img.
                <img
                  src={thumb.url}
                  alt={`Thumbnail ${index + 1}`}
                  className="h-[45px] w-[80px] rounded-[4px] border border-[var(--color-border)] object-cover"
                />
              ) : (
                <span className="flex h-[45px] w-[80px] items-center justify-center rounded-[4px] border border-[var(--color-border)] text-[12px] text-[var(--color-text-secondary)]">
                  Picture
                </span>
              )}
              <span className="min-h-[16px] text-[12px] leading-[16px] whitespace-nowrap text-[var(--color-text-secondary)]">
                {index === 0 ? 'On the video' : 'For a test'}
              </span>
              <Button
                variant="outline"
                className="w-full px-2"
                busy={runner.pressed === `rm-${thumb.key}`}
                disabled={disabled}
                onClick={() =>
                  void runner.act(
                    () => removeThumbnail(item.targetType, item.targetId, thumb.key),
                    'Thumbnail removed',
                    `rm-${thumb.key}`,
                  )
                }
              >
                Remove
              </Button>
            </div>
          ))
        )}
      </div>
      <Note>
        Only the first goes to YouTube with the Short. Set up Test &amp; Compare with the others in
        YouTube Studio.
      </Note>
    </ThumbnailUploader>
  )
}
