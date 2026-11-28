'use client'

import * as React from 'react'
import { useToast } from '@/components/ui/toast'

/**
 * YouTube's own page colours, fixed: the previews stand for YouTube's page,
 * not for the console, so they are the one place the theme tokens do not apply.
 */
const YT_DARK = '#0f0f0f'
const YT_LIGHT = '#ffffff'

/** One variant's thumbnail and title as YouTube shows them, at two widths, on one page colour. */
export function PreviewGround({
  url,
  title,
  tone,
}: {
  url: string
  title: string
  tone: 'dark' | 'light'
}) {
  const ground =
    tone === 'dark'
      ? { backgroundColor: YT_DARK, color: YT_LIGHT }
      : { backgroundColor: YT_LIGHT, color: YT_DARK }
  return (
    <div
      data-testid={`preview-${tone}`}
      style={ground}
      className="flex shrink-0 flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-2"
    >
      {[320, 168].map((width) => (
        <div key={width} className="flex flex-col gap-1" style={{ width }}>
          {/* A presigned R2 URL, not an optimisable asset: plain img. */}
          <img
            src={url}
            alt=""
            width={width}
            className="aspect-video w-full rounded-[4px] object-cover"
          />
          <span className="text-[12px] leading-4 break-words">{title}</span>
        </div>
      ))}
    </div>
  )
}

/** A copy-to-clipboard handler that tells the owner how it went. */
export function useCopyTitle() {
  const { toast } = useToast()
  return React.useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text)
        toast({ title: 'Title copied' })
      } catch {
        toast({
          title: 'The title could not be copied',
          description: 'Select it and copy it by hand.',
          variant: 'error',
        })
      }
    },
    [toast],
  )
}
