'use client'

import * as React from 'react'
import type { VideoText, YoutubeTextComparison } from '@/lib/video-text'

/** What YouTube has now beside what the app would put there (decision 575). */
export function YoutubeTexts({ comparison }: { comparison: YoutubeTextComparison }) {
  // The press can come from the bar while this part is out of sight.
  const top = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    // In braces: newer browsers answer with a promise, which is no clean-up.
    top.current?.scrollIntoView?.({ block: 'start' })
  }, [])
  return (
    <div ref={top} className="flex scroll-mt-4 flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2">
        <TextColumn heading="On YouTube now" text={comparison.live} />
        <TextColumn heading="From the app" text={comparison.next} />
      </div>
      {comparison.warning ? (
        <p role="alert" className="text-[13px] text-[var(--color-warning)]">
          {comparison.warning}
        </p>
      ) : null}
    </div>
  )
}

function TextColumn({ heading, text }: { heading: string; text: VideoText }) {
  return (
    <section aria-label={heading} className="flex min-w-0 flex-col gap-1">
      <h3 className="text-[13px] font-semibold text-[var(--color-text-primary)]">{heading}</h3>
      <pre
        tabIndex={0}
        aria-label={`${heading}: description`}
        className="max-h-[320px] overflow-auto rounded-[8px] border border-[var(--color-border)] bg-[var(--color-background)] p-3 font-sans text-[13px] break-words whitespace-pre-wrap text-[var(--color-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
      >
        {text.description === '' ? 'No description.' : text.description}
      </pre>
      <p className="text-[13px] break-words text-[var(--color-text-secondary)]">
        {text.tags.length === 0 ? 'No tags.' : `Tags: ${text.tags.join(', ')}`}
      </p>
    </section>
  )
}
