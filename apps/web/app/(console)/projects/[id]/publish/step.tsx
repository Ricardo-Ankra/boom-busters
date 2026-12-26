'use client'

import { Plus } from 'lucide-react'
import * as React from 'react'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import type { VideoView } from '@/lib/publish-view'
import type { ActionRunner } from '../project-controls'

/** What every step of the open video gets, and the frames they share. */
export interface StepProps {
  item: PublishItemModel
  model: PublishModel
  view: VideoView
  live: boolean
  /** One runner for the whole screen, so one action runs at a time. */
  runner: ActionRunner
  disabled: boolean
}

/** A part that opens on a press; closed, it is one line. */
export function Folded({
  label,
  open,
  children,
}: {
  label: React.ReactNode
  open?: boolean
  children: React.ReactNode
}) {
  return (
    <details open={open} className="border-t border-[var(--color-border)]">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-[13px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] [&::-webkit-details-marker]:hidden">
        <Plus
          aria-hidden
          className="size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none [details[open]>summary>&]:rotate-45"
        />
        <span>{label}</span>
      </summary>
      <div className="flex flex-col gap-3 pt-1 pb-4">{children}</div>
    </details>
  )
}

export function PartHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-[14px] font-semibold text-[var(--color-text-primary)]">{children}</h3>
}

export function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-[var(--color-text-secondary)]">{children}</p>
}
